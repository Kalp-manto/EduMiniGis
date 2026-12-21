/**
 * 通用等值线工具（P0 样板）
 *
 * 唯一实现入口：降水面板、DEM 面板、App.tsx 智能体动作、任务链执行器
 * 全部调用 runContour，不再各自装配算法。
 *
 * 约束（见 specs/workflow-editor/algorithm-extraction-plan.md）：
 * 1. 不重写 marching squares，只把参数分派到既有三份实现：
 *    generateContours / generateContoursWithProcessing / generateIsolines。
 * 2. 规范数据容器取 GenericRasterData（number[][]，double 精度）。
 *    不用 RasterGrid 作为规范容器：RasterGrid.data 是 Float32Array，
 *    降水这类 double 数据转 Float32 会改变交点坐标与顶点数，违背「行为不变」。
 *    RasterGrid 来源通过 adaptGridToGeneric 无损升位后进入同一路径。
 * 3. 结果卡归属（历史 / 学习系统分类）由调用方传 cardTool，工具内部不猜。
 */

import type { Feature } from 'geojson';
import type { DEMData } from '../../types';
import type { RasterGrid } from '../../types/raster';
import type { AnalysisToolKey } from '../analysisGuides';
import {
  suggestContourInterval,
  type ContourProcessingOptions,
} from '../../utils/demRenderer';
import {
  adaptGridToGeneric,
  type GenericRasterData,
} from '../../utils/isolineGenerator';
import {
  applyGaussianSmoothingFlat,
  chaikinSmoothFlat,
  countTotalNodes,
  visvalingamSimplifyFlat,
} from '../../utils/geoProcessing';

/** 等值线数据来源：DEM 图层 / 通用栅格 / 统一数值栅格 */
export type ContourSource =
  | { kind: 'dem'; dem: DEMData }
  | { kind: 'raster'; raster: GenericRasterData }
  | { kind: 'grid'; grid: RasterGrid };

/** 等值线参数（面板 state、链步骤参数、图节点参数共用这一份结构） */
export interface ContourParams {
  /** 自动等高距（dem）或使用传入 interval；栅格来源只支持 manual */
  intervalMode?: 'auto' | 'manual';
  /** 等值距，unit 由调用方决定（m / mm） */
  interval?: number;
  /** 以下三项只在 DEM 来源生效，原样透传给 generateContoursWithProcessing */
  preSmoothing?: ContourProcessingOptions['preSmoothing'];
  vectorSmoothing?: ContourProcessingOptions['vectorSmoothing'];
  simplification?: ContourProcessingOptions['simplification'];
  /** 输出属性名，降水为 'precipitation'；DEM 路径固定写 elevation */
  fieldName?: string;
  /** 单位，仅用于卡片文案 */
  unit?: string;
  /** 结果卡归属，由调用方传入，保证历史 / 学习系统分类不变 */
  cardTool?: AnalysisToolKey;
}

export interface ContourResult {
  features: Feature[];
  /** 实际生效的等值距（自动模式下为建议值） */
  interval: number;
  /** 是否走了带后处理的实现（DEM 高级入口） */
  usedProcessing: boolean;
  /** 顶点数：处理后路径取处理前/后两个值，其余路径两者相同 */
  nodeCountBefore: number;
  nodeCountAfter: number;
  fieldName: string;
  unit?: string;
  cardTool?: AnalysisToolKey;
}

/** 只要传入了任一后处理分组（即使 enabled=false）就走带处理实现，与面板原行为一致 */
export function hasContourProcessing(params: ContourParams): boolean {
  return Boolean(params.preSmoothing || params.vectorSmoothing || params.simplification);
}

export function resolveContourInterval(source: ContourSource, params: ContourParams): number {
  const mode = params.intervalMode ?? (source.kind === 'dem' ? 'auto' : 'manual');
  const manual = params.interval;

  if (mode === 'auto') {
    if (source.kind !== 'dem') {
      // 栅格来源没有「建议等值距」的既有实现，显式失败而不是悄悄换一个间隔
      throw new Error('栅格等值线不支持自动等值距，请传入 interval');
    }
    return suggestContourInterval(source.dem.stats.range);
  }

  if (manual === undefined || !Number.isFinite(manual) || manual <= 0) {
    throw new Error('等值线间隔必须大于0');
  }
  return manual;
}

/* ────────────────────────────────────────────────────────────────────────────
 * 以下三份 marching squares 实现自 utils 迁入本模块（逐字搬移，零数值改动）：
 *   - generateContours / generateContoursWithProcessing：来自 utils/demRenderer.ts
 *   - generateIsolines：来自 utils/isolineGenerator.ts
 * 迁入后 src/** 内每个算法只剩这一份实现。
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * number[][] → 行优先 Float64Array。
 * double 全量保留（NaN 仍是 NaN、-0 仍是 -0），因此后续按 stride 读取与逐格读
 * `matrix[row][col]` 的数值完全相同。
 */
export function flattenRasterValues(data: number[][], width: number, height: number): Float64Array {
  const flat = new Float64Array(width * height);
  for (let r = 0; r < height; r++) {
    const row = data[r];
    const off = r * width;
    for (let c = 0; c < width; c++) flat[off + c] = row[c];
  }
  return flat;
}

/** 单层 marching squares 的输出：每 4 个 double 为一段（x1, y1, x2, y2） */
export interface ContourSegmentBatch {
  level: number;
  coords: Float64Array;
  /** 有效段数；coords 末尾可能留有余量（扩容翻倍产生），不参与使用 */
  count: number;
  /**
   * 每个段两个端点所在的网格边编号（2 * count 个）。
   * 合并折线时用它判断「相邻」，而不是比较坐标：
   * 同一条边被左右/上下两格各算一次时，坐标是同一表达式的结果（逐位相同），
   * 但反过来「坐标相同的点」未必是同一条边（角点退化），边编号是精确的拓扑键。
   * 只在 withEdges 时分配。
   */
  edges?: Int32Array;
}

/**
 * 单层折线批次：同层相邻线段合并后的结果。
 *
 * 顶点扁平存储（x0,y0,x1,y1,...），`counts[i]` 为第 i 条折线的顶点数；
 * 闭合环在末尾重复首点（GeoJSON 习惯），closed=1。
 */
export interface ContourPolylineBatch {
  level: number;
  coords: Float64Array;
  counts: Int32Array;
  closed: Uint8Array;
  count: number;
}

/** 等值线核心计算的附加选项 */
export interface ContourComputeOptions {
  /** 同时输出每个段端点的网格边编号（合并折线需要）；不请求时不分配该数组 */
  withEdges?: boolean;
}

/** marching squares 输入（DEM / 栅格共用；差异只在 NoData 判定与属性名） */
export interface MarchGrid {
  values: Float64Array;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  minValue: number;
  maxValue: number;
  interval: number;
  noDataValue: number;
  /**
   * true：NaN 也视为 NoData（栅格历史语义）
   * false：严格 === noDataValue（DEM 历史语义，NaN 值不当 NoData）
   */
  nanAwareNoData: boolean;
}

interface SegmentAccumulator {
  data: Float64Array;
  /** 与 data 同步扩容的网格边编号缓冲；不合并折线时为 null */
  edgeData: Int32Array | null;
  count: number;
}

/** 折线后处理选项（矢量平滑 / 简化，作用于合并后的连续折线） */
export interface PolylineTransformOptions {
  vectorSmoothing?: { enabled: boolean; iterations: 1 | 2 | 3 };
  /**
   * 简化阈值：epsilon 为相对强度，areaUnit 为面积基准（DEM 路径传像元面积 dx*dy，
   * 使 ε=0.5 表示移除面积不超过 0.5 个像元面积的小折点，不随经纬度单位失真）
   */
  simplification?: { enabled: boolean; epsilon: number; areaUnit?: number };
}

/** 等高线 Worker 协议：类型放这里，主线程与 Worker 共用，主包不会因此 import Worker 文件 */
export interface ContourWorkerRequest {
  id: number;
  grid: MarchGrid;
  /** 只做高程预平滑时传核大小；平滑在 Worker 内完成，避免主线程整网格遍历 */
  preSmoothing?: { kernelSize: 3 | 5 | 7 };
  /** 合并折线后的矢量平滑 / 简化；省略表示不做后处理 */
  transforms?: PolylineTransformOptions;
}

export interface ContourWorkerResponse {
  id: number;
  ok: boolean;
  /** 合并后的折线结果（始终为连续折线，一条折线一个要素） */
  polylines?: ContourPolylineBatch[];
  /** 后处理前 / 后的顶点数（由 Worker 直接统计，避免主线程重复遍历） */
  nodeCountBefore?: number;
  nodeCountAfter?: number;
  message?: string;
}

/** 追加一段到扁平缓冲（扩容翻倍），避免每像元创建数组 / 闭包 */
function pushSegment(
  acc: SegmentAccumulator,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  e1: number,
  e2: number
): void {
  const offset = acc.count * 4;
  if (offset >= acc.data.length) {
    const grown = new Float64Array(acc.data.length * 2);
    grown.set(acc.data);
    acc.data = grown;
    if (acc.edgeData) {
      // 段容量翻倍 → 边编号容量 = 段数 * 2
      const grownEdges = new Int32Array(grown.length >> 1);
      grownEdges.set(acc.edgeData);
      acc.edgeData = grownEdges;
    }
  }
  const d = acc.data;
  d[offset] = x1;
  d[offset + 1] = y1;
  d[offset + 2] = x2;
  d[offset + 3] = y2;
  const edges = acc.edgeData;
  if (edges) {
    const eo = acc.count * 2;
    edges[eo] = e1;
    edges[eo + 1] = e2;
  }
  acc.count += 1;
}

/**
 * 栅格 NoData 判定（与原 isNoData 等价）：
 * - noDataValue 为 NaN → 只跳 NaN
 * - 否则 → 等于 noDataValue 或 NaN 都跳
 * 合并成 `v === nd || isNaN(v)` 在两种情况下都等价。
 */
function isNoDataValue(value: number, noDataValue: number): boolean {
  return value === noDataValue || Number.isNaN(value);
}

/**
 * 逐层 marching squares 核心。
 *
 * 与重构前逐字实现的对应关系（数值必须逐位一致）：
 * - 层级：startLevel = ceil(min/interval)*interval，endLevel = floor(max/interval)*interval，level += interval
 * - 扫描：row-major，cols 0..width-2
 * - 索引位序：tl=8, tr=4, br=2, bl=1
 * - 交点参数：a === b ? 0.5 : (level - a) / (b - a)
 * - 坐标：x = minX + colParam * dx，y = maxY - rowParam * dy（dx/dy 与本函数一致）
 * - 段内顶点顺序与原始 switch 完全一致（如 case 1 是 left→bottom）
 *
 * 差异只在实现形式：不再为每个像元创建 interp/top/right/bottom/left 五个闭包，
 * 交点坐标直接写入扁平 Float64Array，每层一批，可整体 transfer 给 Worker。
 */
export function computeContourSegments(
  grid: MarchGrid,
  options: ContourComputeOptions = {}
): ContourSegmentBatch[] {
  const { values, width, height, bbox, minValue, maxValue, interval, noDataValue, nanAwareNoData } = grid;
  const minX = bbox[0];
  const maxX = bbox[2];
  const maxY = bbox[3];
  const dx = width > 1 ? (maxX - minX) / (width - 1) : 0;
  const dy = height > 1 ? (maxY - bbox[1]) / (height - 1) : 0;
  const startLevel = Math.ceil(minValue / interval) * interval;
  const endLevel = Math.floor(maxValue / interval) * interval;

  // 先按原有 level += interval 的累加方式生成层级数组：
  // 既保留原始 level 数值（浮点累加结果一致），又供「按格元一次扫描、跨层写入」使用。
  const levels: number[] = [];
  for (let level = startLevel; level <= endLevel; level += interval) levels.push(level);
  const levelCount = levels.length;
  if (levelCount === 0) return [];

  const withEdges = options.withEdges === true;
  // 竖直边按 (行段, 列) 编号：(height-1)*width 条；水平边紧随其后
  const verticalEdgeCount = width * (height - 1);
  // 每层一个累加器，按需创建：每层内部仍按 row-major 顺序追加，因此每层输出顺序与逐层扫描完全一致
  const accs: Array<SegmentAccumulator | null> = new Array(levelCount).fill(null);
  const createAcc = (): SegmentAccumulator => ({
    data: new Float64Array(1024),
    edgeData: withEdges ? new Int32Array(512) : null,
    count: 0,
  });

  for (let row = 0; row < height - 1; row++) {
    const rowOffset = row * width;
    const nextOffset = rowOffset + width;
    for (let col = 0; col < width - 1; col++) {
      const tl = values[rowOffset + col];
      const tr = values[rowOffset + col + 1];
      const bl = values[nextOffset + col];
      const br = values[nextOffset + col + 1];

      // 跳过 NoData（DEM 严格 ===；栅格 NaN 感知）
      if (nanAwareNoData) {
        if (
          isNoDataValue(tl, noDataValue) ||
          isNoDataValue(tr, noDataValue) ||
          isNoDataValue(bl, noDataValue) ||
          isNoDataValue(br, noDataValue)
        ) continue;
      } else if (
        tl === noDataValue || tr === noDataValue ||
        bl === noDataValue || br === noDataValue
      ) continue;

      // 只扫描「穿过本格」的层级（cellMin < level <= cellMax），不再对每个层级重扫整幅网格。
      // 极端情况（DEM 严格模式下的 NaN 角点）退回全层级扫描，保证与旧实现逐位一致。
      let k0 = 0;
      let k1 = levelCount - 1;
      if (
        Number.isFinite(tl) && Number.isFinite(tr) &&
        Number.isFinite(bl) && Number.isFinite(br)
      ) {
        let cellMin = tl;
        let cellMax = tl;
        if (tr < cellMin) cellMin = tr; else if (tr > cellMax) cellMax = tr;
        if (bl < cellMin) cellMin = bl; else if (bl > cellMax) cellMax = bl;
        if (br < cellMin) cellMin = br; else if (br > cellMax) cellMax = br;
        if (cellMin === cellMax) continue;

        k0 = Math.floor((cellMin - startLevel) / interval) + 1;
        k1 = Math.floor((cellMax - startLevel) / interval);
        if (k0 < 0) k0 = 0; else if (k0 > levelCount) k0 = levelCount;
        if (k1 < -1) k1 = -1; else if (k1 >= levelCount) k1 = levelCount - 1;
        // 浮点误差微调（正常只需比较 0~1 次）
        while (k0 > 0 && levels[k0 - 1] > cellMin) k0 -= 1;
        while (k0 < levelCount && levels[k0] <= cellMin) k0 += 1;
        while (k1 + 1 < levelCount && levels[k1 + 1] <= cellMax) k1 += 1;
        while (k1 >= 0 && levels[k1] > cellMax) k1 -= 1;
        if (k0 > k1 || k0 >= levelCount || k1 < 0) continue;
      }

      // 本格四条边的编号（合并折线时的拓扑键）。相邻两格共用一条边时编号相同，
      // 且交点坐标是同一表达式的同一结果，所以「边相同 ⇔ 点相同」在本算法内成立。
      const eLeft = row * width + col;
      const eRight = eLeft + 1;
      const eTop = verticalEdgeCount + row * (width - 1) + col;
      const eBottom = eTop + (width - 1);
      const leftX = minX + col * dx;
      const rightX = minX + (col + 1) * dx;
      const topY = maxY - row * dy;
      const bottomY = maxY - (row + 1) * dy;

      for (let k = k0; k <= k1; k++) {
        const level = levels[k];
        // 二进制索引
        const idx =
          (tl >= level ? 8 : 0) +
          (tr >= level ? 4 : 0) +
          (br >= level ? 2 : 0) +
          (bl >= level ? 1 : 0);
        if (idx === 0 || idx === 15) continue;

        let acc = accs[k];
        if (!acc) {
          acc = createAcc();
          accs[k] = acc;
        }

        // 交点坐标内联计算，顺序与原始 left/top/right/bottom 调用一致
        switch (idx) {
          case 1: case 14: {
            // [left, bottom]
            const tL = tl === bl ? 0.5 : (level - tl) / (bl - tl);
            const tB = bl === br ? 0.5 : (level - bl) / (br - bl);
            pushSegment(
              acc,
              leftX,
              maxY - (row + tL) * dy,
              minX + (col + tB) * dx,
              bottomY,
              eLeft,
              eBottom
            );
            break;
          }
          case 2: case 13: {
            // [bottom, right]
            const tB = bl === br ? 0.5 : (level - bl) / (br - bl);
            const tR = tr === br ? 0.5 : (level - tr) / (br - tr);
            pushSegment(
              acc,
              minX + (col + tB) * dx,
              bottomY,
              rightX,
              maxY - (row + tR) * dy,
              eBottom,
              eRight
            );
            break;
          }
          case 3: case 12: {
            // [left, right]
            const tL = tl === bl ? 0.5 : (level - tl) / (bl - tl);
            const tR = tr === br ? 0.5 : (level - tr) / (br - tr);
            pushSegment(
              acc,
              leftX,
              maxY - (row + tL) * dy,
              rightX,
              maxY - (row + tR) * dy,
              eLeft,
              eRight
            );
            break;
          }
          case 4: case 11: {
            // [top, right]
            const tT = tl === tr ? 0.5 : (level - tl) / (tr - tl);
            const tR = tr === br ? 0.5 : (level - tr) / (br - tr);
            pushSegment(
              acc,
              minX + (col + tT) * dx,
              topY,
              rightX,
              maxY - (row + tR) * dy,
              eTop,
              eRight
            );
            break;
          }
          case 5: {
            // [left, top] + [bottom, right]
            const tL = tl === bl ? 0.5 : (level - tl) / (bl - tl);
            const tT = tl === tr ? 0.5 : (level - tl) / (tr - tl);
            const tB = bl === br ? 0.5 : (level - bl) / (br - bl);
            const tR = tr === br ? 0.5 : (level - tr) / (br - tr);
            pushSegment(
              acc,
              leftX,
              maxY - (row + tL) * dy,
              minX + (col + tT) * dx,
              topY,
              eLeft,
              eTop
            );
            pushSegment(
              acc,
              minX + (col + tB) * dx,
              bottomY,
              rightX,
              maxY - (row + tR) * dy,
              eBottom,
              eRight
            );
            break;
          }
          case 6: case 9: {
            // [top, bottom]
            const tT = tl === tr ? 0.5 : (level - tl) / (tr - tl);
            const tB = bl === br ? 0.5 : (level - bl) / (br - bl);
            pushSegment(
              acc,
              minX + (col + tT) * dx,
              topY,
              minX + (col + tB) * dx,
              bottomY,
              eTop,
              eBottom
            );
            break;
          }
          case 7: case 8: {
            // [left, top]
            const tL = tl === bl ? 0.5 : (level - tl) / (bl - tl);
            const tT = tl === tr ? 0.5 : (level - tl) / (tr - tl);
            pushSegment(
              acc,
              leftX,
              maxY - (row + tL) * dy,
              minX + (col + tT) * dx,
              topY,
              eLeft,
              eTop
            );
            break;
          }
          case 10: {
            // [left, bottom] + [top, right]
            const tL = tl === bl ? 0.5 : (level - tl) / (bl - tl);
            const tB = bl === br ? 0.5 : (level - bl) / (br - bl);
            const tT = tl === tr ? 0.5 : (level - tl) / (tr - tl);
            const tR = tr === br ? 0.5 : (level - tr) / (br - tr);
            pushSegment(
              acc,
              leftX,
              maxY - (row + tL) * dy,
              minX + (col + tB) * dx,
              bottomY,
              eLeft,
              eBottom
            );
            pushSegment(
              acc,
              minX + (col + tT) * dx,
              topY,
              rightX,
              maxY - (row + tR) * dy,
              eTop,
              eRight
            );
            break;
          }
        }
      }
    }
  }

  const batches: ContourSegmentBatch[] = [];
  for (let k = 0; k < levelCount; k++) {
    const acc = accs[k];
    if (!acc || acc.count === 0) continue;
    const coordLen = acc.count * 4;
    const edgeLen = acc.count * 2;
    batches.push({
      level: levels[k],
      coords: acc.data.length === coordLen ? acc.data : acc.data.slice(0, coordLen),
      count: acc.count,
      edges: acc.edgeData
        ? acc.edgeData.length === edgeLen
          ? acc.edgeData
          : acc.edgeData.slice(0, edgeLen)
        : undefined,
    });
    accs[k] = null;
  }
  return batches;
}

/**
 * 同一层的相邻线段 → 折线。
 *
 * 规则（几何必须逐位不变，只改变要素粒度）：
 * 1. 只在传入的这一层内部合并，不跨层。
 * 2. 连接判定用「网格边编号」而不是坐标数值：同一条边被相邻两格各算一次时坐标逐位相同，
 *    但角点退化时不同边可能算出相同坐标，用边编号能保证不会误连。
 * 3. 度为 1 的端点（网格边界 / NoData 截断）和度 ≠ 2 的节点（交叉、断点）都是断点：
 *    只有度为 2 的节点才继续往下走，所以绝不跨不连续分支。
 * 4. 顶点坐标直接取自原段，不做任何运算，逐位不变；闭合环末尾重复首点，首尾逐位相同。
 */
export function mergeContourSegments(batch: ContourSegmentBatch): ContourPolylineBatch {
  const { level, coords, count, edges } = batch;
  if (!edges) throw new Error('合并折线需要网格边编号（computeContourSegments 传 withEdges）');
  if (count === 0) {
    return {
      level,
      coords: new Float64Array(0),
      counts: new Int32Array(0),
      closed: new Uint8Array(0),
      count: 0,
    };
  }

  // 节点 = 网格边。用「边编号 → 紧凑节点号」的开放寻址哈希，
  // 容量按实际端点数分配（不按网格边总数），大网格（7.84M 像元）不会为每层分配 6000 万字节。
  const endpointCount = count * 2;
  let capacity = 1;
  while (capacity < endpointCount * 2) capacity <<= 1;
  const hashKeys = new Int32Array(capacity); // edgeId + 1，0 表示空槽
  const hashVals = new Int32Array(capacity);
  const mask = capacity - 1;
  const nodeIds = new Int32Array(endpointCount);
  let nodeCount = 0;

  for (let i = 0; i < endpointCount; i++) {
    const key = edges[i] + 1;
    let slot = (Math.imul(key, 0x9e3779b1) >>> 0) & mask;
    for (;;) {
      const k = hashKeys[slot];
      if (k === 0) {
        hashKeys[slot] = key;
        hashVals[slot] = nodeCount;
        nodeIds[i] = nodeCount;
        nodeCount++;
        break;
      }
      if (k === key) {
        nodeIds[i] = hashVals[slot];
        break;
      }
      slot = (slot + 1) & mask;
    }
  }

  // 邻接：每个节点挂一个段端点链表；degree 只用于判断「是否度为 2」
  const head = new Int32Array(nodeCount).fill(-1);
  const degree = new Uint8Array(nodeCount);
  const nextEntry = new Int32Array(endpointCount);
  const entrySeg = new Int32Array(endpointCount); // seg * 2 + side

  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = a + 1;
    const n0 = nodeIds[a];
    const n1 = nodeIds[b];
    entrySeg[a] = i * 2;
    entrySeg[b] = i * 2 + 1;
    nextEntry[a] = head[n0];
    head[n0] = a;
    degree[n0]++;
    nextEntry[b] = head[n1];
    head[n1] = b;
    degree[n1]++;
  }

  const visited = new Uint8Array(count);
  // 顶点总数 = 段数 + 折线条数 ≤ 2 * 段数
  const outCoords = new Float64Array(count * 4);
  const counts = new Int32Array(count);
  const closedFlags = new Uint8Array(count);
  let write = 0; // outCoords 写入位置（double）
  let chains = 0;

  const otherNode = (seg: number, side: number): number =>
    side === 0 ? nodeIds[seg * 2 + 1] : nodeIds[seg * 2];

  const writeVertex = (seg: number, side: number): void => {
    outCoords[write++] = coords[seg * 4 + side * 2];
    outCoords[write++] = coords[seg * 4 + side * 2 + 1];
  };

  /** 从 (startSeg, startSide) 一端出发走一条链；closedLoop 时在回到 startNode 处闭合 */
  const trace = (
    startSeg: number,
    startSide: number,
    startNode: number,
    closedLoop: boolean
  ): void => {
    let seg = startSeg;
    let side = startSide;
    let vertices = 0;
    let node = startNode;

    visited[seg] = 1;
    writeVertex(seg, side);
    vertices++;
    node = otherNode(seg, side);
    writeVertex(seg, side ^ 1);
    vertices++;

    while (node !== startNode) {
      // 只沿度为 2 的节点继续；度为 1（边界/NoData 截断）或 >2（交叉）处断开
      if (degree[node] !== 2) break;
      let entry = -1;
      for (let e = head[node]; e !== -1; e = nextEntry[e]) {
        const s = entrySeg[e] >> 1;
        if (s === seg || visited[s] === 1) continue;
        entry = e;
        break;
      }
      if (entry === -1) break;
      seg = entrySeg[entry] >> 1;
      side = entrySeg[entry] & 1;
      visited[seg] = 1;
      node = otherNode(seg, side);
      writeVertex(seg, side ^ 1);
      vertices++;
    }

    counts[chains] = vertices;
    closedFlags[chains] = closedLoop && node === startNode && vertices > 2 ? 1 : 0;
    chains++;
  };

  // 第一遍：从所有非度 2 节点出发，处理开放折线
  for (let node = 0; node < nodeCount; node++) {
    const d = degree[node];
    if (d === 0 || d === 2) continue;
    for (let e = head[node]; e !== -1; e = nextEntry[e]) {
      const s = entrySeg[e] >> 1;
      if (visited[s] === 1) continue;
      trace(s, entrySeg[e] & 1, node, false);
    }
  }

  // 第二遍：剩下的都是环（全为度 2）
  for (let s = 0; s < count; s++) {
    if (visited[s] === 1) continue;
    trace(s, 0, nodeIds[s * 2], true);
  }

  return {
    level,
    coords: outCoords.slice(0, write),
    counts: counts.slice(0, chains),
    closed: closedFlags.slice(0, chains),
    count: chains,
  };
}

/** 折线批次内的顶点总数 */
export function countPolylineBatchVertices(batch: ContourPolylineBatch): number {
  let total = 0;
  for (let i = 0; i < batch.count; i++) total += batch.counts[i];
  return total;
}

/** 折线批次集合的顶点总数 */
export function countPolylineVertices(batches: ContourPolylineBatch[]): number {
  let total = 0;
  for (const batch of batches) total += countPolylineBatchVertices(batch);
  return total;
}

/**
 * 对合并后的连续折线做后处理（矢量平滑 → 简化）。
 *
 * 在「一条连续折线」上做 Chaikin / Visvalingam：
 * - 要素数保持为折线条数，不会退化成一段一要素的大量两顶点碎片；
 * - 平滑不会在相邻段之间产生断口，闭合环仍保持闭合；
 * - 使用扁平数组实现，避免为每个顶点创建 JS 对象/数组，内存与耗时都大幅下降。
 */
export function transformPolylineBatch(
  batch: ContourPolylineBatch,
  opts: PolylineTransformOptions
): ContourPolylineBatch {
  const smooth = opts.vectorSmoothing?.enabled ? opts.vectorSmoothing : null;
  const simplify = opts.simplification?.enabled ? opts.simplification : null;
  if (!smooth && !simplify) return batch;

  const simplifyThreshold = simplify
    ? simplify.epsilon * (simplify.areaUnit && simplify.areaUnit > 0 ? simplify.areaUnit : 1)
    : 0;
  const { level, coords, counts, closed, count } = batch;
  const parts: Array<{ coords: Float64Array; count: number }> = new Array(count);
  let total = 0;
  let vertexOffset = 0;
  for (let i = 0; i < count; i++) {
    const n = counts[i];
    let lineCoords = coords.subarray(vertexOffset * 2, (vertexOffset + n) * 2);
    let lineCount = n;
    if (smooth) {
      const r = chaikinSmoothFlat(lineCoords, lineCount, closed[i] === 1, smooth.iterations);
      lineCoords = r.coords;
      lineCount = r.count;
    }
    if (simplify) {
      const r = visvalingamSimplifyFlat(lineCoords, lineCount, simplifyThreshold);
      lineCoords = r.coords;
      lineCount = r.count;
    }
    parts[i] = { coords: lineCoords, count: lineCount };
    total += lineCount;
    vertexOffset += n;
  }

  const outCoords = new Float64Array(total * 2);
  const outCounts = new Int32Array(count);
  let w = 0;
  for (let i = 0; i < count; i++) {
    const part = parts[i];
    outCoords.set(part.coords, w);
    w += part.coords.length;
    outCounts[i] = part.count;
  }
  return {
    level,
    coords: outCoords,
    counts: outCounts,
    closed: closed.slice(0, count),
    count,
  };
}

/** 折线批次 → GeoJSON 要素；属性写入所属层级（levelIndex）、高程/字段值与闭合状态 */
export function buildPolylineFeatures(
  batches: ContourPolylineBatch[],
  kind: 'dem' | 'raster',
  fieldName: string,
  unit?: string,
  levelIndexBase = 0
): Feature[] {
  let total = 0;
  for (const batch of batches) total += batch.count;
  const features: Feature[] = new Array(total);
  let index = 0;
  let levelIndex = levelIndexBase;

  for (const batch of batches) {
    const { coords, counts, closed, count, level } = batch;
    const base: Record<string, unknown> =
      kind === 'dem'
        ? { elevation: level, contour: true, levelIndex }
        : unit
          ? { [fieldName]: level, isoline: true, unit, levelIndex }
          : { [fieldName]: level, isoline: true, levelIndex };

    let offset = 0;
    for (let i = 0; i < count; i++) {
      const n = counts[i];
      const coordinates: number[][] = new Array(n);
      for (let k = 0; k < n; k++) {
        coordinates[k] = [coords[offset], coords[offset + 1]];
        offset += 2;
      }
      features[index++] = {
        type: 'Feature',
        // 每条要素独立属性对象：属性表 / 字段计算器会按要素修改
        properties: { ...base, closed: closed[i] === 1 },
        geometry: { type: 'LineString', coordinates },
      } as Feature;
    }
    levelIndex++;
  }

  return features;
}

/**
 * 段批次 → GeoJSON 要素（所有调用点的唯一入口）。
 *
 * merge 默认 true：同层相邻段合并成折线（要素数大幅下降，几何逐位不变），
 * 属性额外写 levelIndex（所属层级）与 closed（闭合/开放）。
 * merge=false：保持历史「一段一要素」与历史属性，仅用于等价性验证脚本的几何对照；
 * 生产路径（含高级后处理）统一先合并为连续折线，再在连续折线上做平滑 / 简化。
 */
export function buildContourFeatures(
  batches: ContourSegmentBatch[],
  kind: 'dem' | 'raster',
  fieldName: string,
  unit?: string,
  options: { merge?: boolean } = {}
): Feature[] {
  if (options.merge !== false) {
    return buildPolylineFeatures(
      batches.map((batch) => mergeContourSegments(batch)),
      kind,
      fieldName,
      unit
    );
  }

  let total = 0;
  for (const batch of batches) total += batch.count;
  const features: Feature[] = new Array(total);
  let index = 0;

  for (const batch of batches) {
    const { coords, count, level } = batch;
    // DEM 历史上固定写 elevation / contour；栅格写 fieldName / isoline（可选 unit）
    const properties: Record<string, unknown> =
      kind === 'dem'
        ? { elevation: level, contour: true }
        : unit
          ? { [fieldName]: level, isoline: true, unit }
          : { [fieldName]: level, isoline: true };

    for (let i = 0; i < count; i++) {
      const o = i * 4;
      features[index++] = {
        type: 'Feature',
        // 每条要素独立属性对象：属性表 / 字段计算器会按要素修改
        properties: { ...properties },
        geometry: {
          type: 'LineString',
          coordinates: [
            [coords[o], coords[o + 1]],
            [coords[o + 2], coords[o + 3]],
          ],
        },
      } as Feature;
    }
  }

  return features;
}

/**
 * DEM 高程矩阵 → 等高线要素（DEM 路径：严格 === NoData）
 *
 * merge=false 时保持一段一要素，仅用于等价性验证脚本对照历史口径。
 */
function demContourFeatures(
  dem: DEMData,
  interval: number,
  elevations?: Float64Array,
  merge = true
): Feature[] {
  const values = elevations ?? flattenRasterValues(dem.elevations, dem.width, dem.height);
  const batches = computeContourSegments(
    {
      values,
      width: dem.width,
      height: dem.height,
      bbox: dem.bbox,
      minValue: dem.stats.min,
      maxValue: dem.stats.max,
      interval,
      noDataValue: dem.noDataValue,
      nanAwareNoData: false,
    },
    { withEdges: merge }
  );
  return buildContourFeatures(batches, 'dem', 'elevation', undefined, { merge });
}

/** 单个像元的经纬度面积（dx*dy），用于把简化强度 ε 换算为面积阈值 */
export function contourCellArea(
  width: number,
  height: number,
  bbox: [number, number, number, number]
): number {
  if (width <= 1 || height <= 1) return 1;
  const dx = Math.abs(bbox[2] - bbox[0]) / (width - 1);
  const dy = Math.abs(bbox[3] - bbox[1]) / (height - 1);
  const area = dx * dy;
  return Number.isFinite(area) && area > 0 ? area : 1;
}

/** 后处理分组归一化（未传分组时保持历史默认值，enabled 一律 false） */
export interface NormalizedContourProcessing {
  preSmoothing: { enabled: boolean; kernelSize: 3 | 5 | 7 };
  vectorSmoothing: { enabled: boolean; iterations: 1 | 2 | 3 };
  simplification: { enabled: boolean; epsilon: number };
}

export function normalizeContourProcessing(
  options?: ContourProcessingOptions
): NormalizedContourProcessing {
  return {
    preSmoothing: { enabled: false, kernelSize: 3, ...options?.preSmoothing },
    vectorSmoothing: { enabled: false, iterations: 2, ...options?.vectorSmoothing },
    simplification: { enabled: false, epsilon: 0.5, ...options?.simplification },
  };
}

function generateContoursWithProcessing(
  dem: DEMData,
  interval: number,
  options?: ContourProcessingOptions
) {
  const opts = normalizeContourProcessing(options);

  // 高程统一先转扁平 double 缓冲，平滑也在扁平缓冲上做
  let values = flattenRasterValues(dem.elevations, dem.width, dem.height);

  if (opts.preSmoothing.enabled) {
    // flat 版与 applyGaussianSmoothing 逐位一致（等价脚本有逐元素断言）
    values = applyGaussianSmoothingFlat(
      values,
      dem.width,
      dem.height,
      opts.preSmoothing.kernelSize,
      dem.noDataValue
    );
  }

  const batches = computeContourSegments(
    {
      values,
      width: dem.width,
      height: dem.height,
      bbox: dem.bbox,
      minValue: dem.stats.min,
      maxValue: dem.stats.max,
      interval,
      noDataValue: dem.noDataValue,
      nanAwareNoData: false,
    },
    { withEdges: true }
  );

  // 先合并为连续折线，再在连续折线上做矢量平滑 / 简化：
  // 避免「一段一要素」产生大量两顶点碎片，也避免逐段平滑在段间留下断口。
  const polylines: ContourPolylineBatch[] = new Array(batches.length);
  let nodeCountBefore = 0;
  for (let i = 0; i < batches.length; i++) {
    const merged = mergeContourSegments(batches[i]);
    nodeCountBefore += countPolylineBatchVertices(merged);
    polylines[i] = merged;
  }
  const transformed = polylines.map((batch) =>
    transformPolylineBatch(batch, {
      vectorSmoothing: opts.vectorSmoothing,
      simplification: {
        ...opts.simplification,
        areaUnit: contourCellArea(dem.width, dem.height, dem.bbox),
      },
    })
  );
  const nodeCountAfter = countPolylineVertices(transformed);
  const features = buildPolylineFeatures(transformed, 'dem', 'elevation');

  return {
    featureCollection: { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection,
    nodeCountBefore,
    nodeCountAfter,
  };
}

function generateIsolines(
  raster: GenericRasterData,
  options: { interval: number; fieldName: string; unit?: string }
): GeoJSON.FeatureCollection {
  // 参数验证
  if (options.interval <= 0) {
    throw new Error('等值线间隔必须大于0');
  }
  if (!raster || raster.width <= 1 || raster.height <= 1) {
    throw new Error('无效的栅格数据：宽度和高度必须大于1');
  }

  const { width, height, data, noDataValue, minValue, maxValue, bbox } = raster;
  const { interval, fieldName, unit } = options;

  const values = flattenRasterValues(data, width, height);
  const batches = computeContourSegments(
    {
      values,
      width,
      height,
      bbox,
      minValue,
      maxValue,
      interval,
      noDataValue,
      // 栅格历史语义：NaN 也算 NoData
      nanAwareNoData: true,
    },
    { withEdges: true }
  );

  return {
    type: 'FeatureCollection',
    features: buildContourFeatures(batches, 'raster', fieldName, unit) as GeoJSON.Feature[],
  };
}

/**
 * 生成等值线（唯一实现入口）
 *
 * 分派规则：
 * - dem + 无后处理分组 → demContourFeatures（DEM 面板「生成等高线」、链执行器、App 动作）
 * - dem + 有后处理分组 → generateContoursWithProcessing（DEM 面板「带后处理生成」）
 * - raster / grid → generateIsolines（降水面板「生成等降水量线」）
 *
 * 大数据不要直接调用本函数（会占满主线程）：用 contourAsync 的 runContourAsync，
 * 它在像元数超过阈值时把同一套核心放到 Worker 里跑，输出逐要素一致。
 */
export function runContour(source: ContourSource, params: ContourParams = {}): ContourResult {
  const fieldName = params.fieldName ?? (source.kind === 'dem' ? 'elevation' : 'value');
  const base = {
    fieldName,
    unit: params.unit,
    cardTool: params.cardTool,
  };

  if (source.kind === 'dem') {
    const interval = resolveContourInterval(source, params);
    if (hasContourProcessing(params)) {
      const processed = generateContoursWithProcessing(source.dem, interval, {
        preSmoothing: params.preSmoothing,
        vectorSmoothing: params.vectorSmoothing,
        simplification: params.simplification,
      });
      return {
        ...base,
        features: (processed.featureCollection.features ?? []) as Feature[],
        interval,
        usedProcessing: true,
        nodeCountBefore: processed.nodeCountBefore,
        nodeCountAfter: processed.nodeCountAfter,
      };
    }
    const features = demContourFeatures(source.dem, interval);
    const nodes = countTotalNodes({ type: 'FeatureCollection', features });
    return {
      ...base,
      features,
      interval,
      usedProcessing: false,
      nodeCountBefore: nodes,
      nodeCountAfter: nodes,
    };
  }

  if (hasContourProcessing(params)) {
    throw new Error('栅格等值线暂不支持平滑 / 简化后处理');
  }
  const interval = resolveContourInterval(source, params);
  const raster = source.kind === 'grid' ? adaptGridToGeneric(source.grid) : source.raster;
  const collection = generateIsolines(raster, { interval, fieldName, unit: params.unit });
  const nodes = countTotalNodes(collection);
  return {
    ...base,
    features: collection.features as Feature[],
    interval,
    usedProcessing: false,
    nodeCountBefore: nodes,
    nodeCountAfter: nodes,
  };
}
