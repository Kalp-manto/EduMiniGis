/**
 * 等高线异步入口：大数据移出主线程
 *
 * 使用规则：
 * - 像元数 < WORKER_MIN_CELLS 且估算工作量较小时，直接走同步 runContour（行为不变）
 * - 超过阈值时把「扁平高程缓冲」transfer 给 Worker，Worker 内做（可选）预平滑 + 逐层
 *   marching squares + 合并连续折线 + （可选）矢量平滑/简化，返回每层扁平折线批次（零拷贝）
 * - 主线程只做要素对象构建，并按时间片让帧，避免出现 10 s 级单个长任务
 *
 * 等价性：核心算法只有 computeContourSegments / mergeContourSegments / transformPolylineBatch
 * 一份（Worker 与主线程共用），要素顺序仍是「层级升序 → row-major → 折线序」，与同步实现逐要素一致。
 */

import type { Feature } from 'geojson';
import {
  buildPolylineFeatures,
  contourCellArea,
  flattenRasterValues,
  hasContourProcessing,
  normalizeContourProcessing,
  resolveContourInterval,
  runContour,
  type ContourParams,
  type ContourPolylineBatch,
  type ContourResult,
  type ContourSource,
  type ContourWorkerRequest,
  type ContourWorkerResponse,
  type MarchGrid,
  type PolylineTransformOptions,
} from './contour';
import { adaptGridToGeneric } from '../../utils/isolineGenerator';
import { buildStats } from '../../utils/raster/rasterGrid';

/** 像元数达到该量级才值得启 Worker：再小同步更快，没有让帧收益 */
export const CONTOUR_WORKER_MIN_CELLS = 250_000;

/** 估算工作量达到该量级也启 Worker（小网格 + 极小等高距同样会产生大量层级） */
const WORKER_MIN_ESTIMATED_WORK = 2_000_000;

/** Worker 超时：超时后终止并回退主线程（结果仍正确，只是会阻塞） */
const WORKER_TIMEOUT_MS = 600_000;

/** 主线程构建要素的时间片：超过该毫秒数让一帧 */
const YIELD_AFTER_MS = 16;

const EMPTY_COORDS = new Float64Array(0);
const EMPTY_COUNTS = new Int32Array(0);
const EMPTY_CLOSED = new Uint8Array(0);

let requestSeq = 0;

function cellCount(source: ContourSource): number {
  if (source.kind === 'dem') return source.dem.width * source.dem.height;
  if (source.kind === 'grid') return source.grid.width * source.grid.height;
  return source.raster.width * source.raster.height;
}

function estimatedWork(source: ContourSource, interval: number): number {
  const cells = cellCount(source);
  let levels = 1;
  if (source.kind === 'dem') {
    levels = Math.max(1, Math.ceil(source.dem.stats.range / interval));
  } else if (source.kind === 'raster') {
    levels = Math.max(1, Math.ceil((source.raster.maxValue - source.raster.minValue) / interval));
  } else {
    const stats = source.grid.stats ?? buildStats(source.grid);
    levels = Math.max(1, Math.ceil((stats.max - stats.min) / interval));
  }
  return cells * levels;
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * 生成等高线（优先 Worker）
 *
 * 结果与 runContour 逐要素一致；大数据时主线程只在构建要素上分片工作。
 */
export async function runContourAsync(
  source: ContourSource,
  params: ContourParams = {}
): Promise<ContourResult> {
  if (typeof Worker === 'undefined') {
    return runContour(source, params);
  }

  // 先解析等值距：非法参数（如栅格自动等值距）直接按 runContour 的口径抛错
  const interval = resolveContourInterval(source, params);
  const cells = cellCount(source);
  if (cells < CONTOUR_WORKER_MIN_CELLS && estimatedWork(source, interval) < WORKER_MIN_ESTIMATED_WORK) {
    return runContour(source, params);
  }

  try {
    return await runContourViaWorker(source, params);
  } catch (error) {
    // Worker 不可用/超时：退回同步实现，结果口径不变，只是会占用主线程
    console.warn('[contour] Worker 执行失败，回退主线程同步计算', error);
    return runContour(source, params);
  }
}

async function runContourViaWorker(
  source: ContourSource,
  params: ContourParams
): Promise<ContourResult> {
  const fieldName = params.fieldName ?? (source.kind === 'dem' ? 'elevation' : 'value');
  const base = { fieldName, unit: params.unit, cardTool: params.cardTool };

  if (source.kind === 'dem') {
    const dem = source.dem;
    const interval = resolveContourInterval(source, params);
    const usedProcessing = hasContourProcessing(params);
    const processing = usedProcessing
      ? normalizeContourProcessing({
          preSmoothing: params.preSmoothing,
          vectorSmoothing: params.vectorSmoothing,
          simplification: params.simplification,
        })
      : null;

    const grid: MarchGrid = {
      values: flattenRasterValues(dem.elevations, dem.width, dem.height),
      width: dem.width,
      height: dem.height,
      bbox: dem.bbox,
      minValue: dem.stats.min,
      maxValue: dem.stats.max,
      interval,
      noDataValue: dem.noDataValue,
      nanAwareNoData: false,
    };

    const transforms: PolylineTransformOptions | undefined = processing
      ? {
          vectorSmoothing: processing.vectorSmoothing,
          simplification: {
            ...processing.simplification,
            areaUnit: contourCellArea(dem.width, dem.height, dem.bbox),
          },
        }
      : undefined;

    const payload = await runInWorker(
      grid,
      processing?.preSmoothing.enabled
        ? { kernelSize: processing.preSmoothing.kernelSize }
        : undefined,
      transforms
    );

    const polylines = payload.polylines ?? [];
    const features = await buildPolylineFeaturesAsync(polylines, 'dem', 'elevation');
    const nodeCountBefore = payload.nodeCountBefore ?? 0;

    return {
      ...base,
      features,
      interval,
      usedProcessing,
      nodeCountBefore,
      nodeCountAfter: payload.nodeCountAfter ?? nodeCountBefore,
    };
  }

  if (hasContourProcessing(params)) {
    throw new Error('栅格等值线暂不支持平滑 / 简化后处理');
  }
  const interval = resolveContourInterval(source, params);
  const raster = source.kind === 'grid' ? adaptGridToGeneric(source.grid) : source.raster;

  const grid: MarchGrid = {
    values: flattenRasterValues(raster.data, raster.width, raster.height),
    width: raster.width,
    height: raster.height,
    bbox: raster.bbox,
    minValue: raster.minValue,
    maxValue: raster.maxValue,
    interval,
    noDataValue: raster.noDataValue,
    // 栅格历史语义：NaN 也算 NoData
    nanAwareNoData: true,
  };

  const payload = await runInWorker(grid, undefined, undefined);
  const polylines = payload.polylines ?? [];
  const features = await buildPolylineFeaturesAsync(polylines, 'raster', fieldName, params.unit);
  const nodeCountBefore = payload.nodeCountBefore ?? 0;

  return {
    ...base,
    features,
    interval,
    usedProcessing: false,
    nodeCountBefore,
    nodeCountAfter: payload.nodeCountAfter ?? nodeCountBefore,
  };
}

/** 逐层构建折线要素（合并路径）：与同步路径同一构建函数，只是按层让帧并释放已用缓冲 */
async function buildPolylineFeaturesAsync(
  polylines: ContourPolylineBatch[],
  kind: 'dem' | 'raster',
  fieldName: string,
  unit?: string
): Promise<Feature[]> {
  let total = 0;
  for (const batch of polylines) total += batch.count;
  const features: Feature[] = new Array(total);

  let index = 0;
  let lastYield = performance.now();
  for (let levelIndex = 0; levelIndex < polylines.length; levelIndex++) {
    const batch = polylines[levelIndex];
    const part = buildPolylineFeatures([batch], kind, fieldName, unit, levelIndex);
    for (let i = 0; i < part.length; i++) features[index++] = part[i];
    // 要素已拷贝坐标，释放当前层的扁平缓冲，降低平板峰值内存
    batch.coords = EMPTY_COORDS;
    batch.counts = EMPTY_COUNTS;
    batch.closed = EMPTY_CLOSED;
    if (performance.now() - lastYield > YIELD_AFTER_MS) {
      await yieldToMain();
      lastYield = performance.now();
    }
  }

  return features;
}

/** Worker 返回：折线批次 + 后处理前后顶点数 */
interface ContourWorkerPayload {
  polylines?: ContourPolylineBatch[];
  nodeCountBefore?: number;
  nodeCountAfter?: number;
}

/** 启动一次性 Worker，转移扁平高程缓冲，收齐各层折线批次 */
function runInWorker(
  grid: MarchGrid,
  preSmoothing: { kernelSize: 3 | 5 | 7 } | undefined,
  transforms: PolylineTransformOptions | undefined
): Promise<ContourWorkerPayload> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../../workers/contour.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (error) {
      reject(error);
      return;
    }

    const id = ++requestSeq;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error('等高线 Worker 超时')));
    }, WORKER_TIMEOUT_MS);

    worker.onmessage = (event: MessageEvent<ContourWorkerResponse>) => {
      const data = event.data;
      if (!data || data.id !== id) return;
      finish(() => {
        if (!data.ok) {
          reject(new Error(data.message || '等高线 Worker 执行失败'));
          return;
        }
        resolve({
          polylines: data.polylines ?? [],
          nodeCountBefore: data.nodeCountBefore,
          nodeCountAfter: data.nodeCountAfter,
        });
      });
    };

    worker.onerror = (event) => {
      finish(() => reject(new Error(event.message || '等高线 Worker 崩溃')));
    };

    const message: ContourWorkerRequest = { id, grid, preSmoothing, transforms };
    // 扁平缓冲转移（零拷贝），转移后主线程不再持有该副本
    worker.postMessage(message, [grid.values.buffer as ArrayBuffer]);
  });
}
