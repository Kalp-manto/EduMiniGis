/**
 * 水文分析管理器（全局单例，同 diagnosisBus / taskManager 模式）
 *
 * - 持有当前 DEM 网格与各步骤结果缓存（TypedArray，不进 React state）
 * - runTool 自动级联前置步骤（如直接点"流量"会先自动跑"填洼→流向"）
 * - 算法优先在 Web Worker 执行（不阻塞 UI），Worker 不可用时降级主线程
 * - 通知订阅者刷新 UI
 */

import type { HydroGrid } from './hydroCore';
import { demToGrid, elevationRange } from './hydroCore';
import { fillSinks } from './fillSinks';
import { flowDirection } from './flowDirection';
import { flowAccumulation } from './flowAccumulation';
import { streamExtract } from './streamExtract';
import { extractWatershed, extractAllBasins } from './watershed';
import { streamToFeature } from './streamToFeature';
import { meanCellAreaKm2 } from './hydroArea';
import { computeHand } from './flood/hand';
import type { HandResult } from './flood/hand';
import { simulateInundation } from './flood/inundation';
import type { InundationOptions, WaterLevelMode } from './flood/inundation';
import { buildChannelDepthGrid } from './flood/waterProfile';
import type { WaterProfileBasis } from './flood/waterProfile';
import * as hydroRender from './hydroRender';
import { gridFromTypedArray } from '../raster/rasterGrid';
import type { RasterGrid } from '../../types/raster';

export type HydroToolId =
  | 'fill'
  | 'flowdir'
  | 'flowacc'
  | 'stream'
  | 'watershed'
  | 'stream2feature'
  | 'hand'
  | 'inundation';

/** 建议河网阈值：由最大汇流量推出（accumulation 不可用时的默认值 1000） */
function thresholdHint(accumulation: Uint32Array | null): number {
  if (!accumulation) return 1000;
  let maxAcc = 0;
  for (let i = 0; i < accumulation.length; i += 1) {
    if (accumulation[i] > maxAcc) maxAcc = accumulation[i];
  }
  return Math.max(50, Math.round(maxAcc / 200));
}

export interface HydroProgress {
  tool: HydroToolId;
  stage: string;
  percent: number;
}

export interface HydroRunSummary {
  tool: HydroToolId;
  message: string;
  stats: Array<{ label: string; value: string }>;
}

export interface HydroLayerOutput {
  kind: 'raster';
  name: string;
  dataUrl: string;
  bbox: [number, number, number, number];
  /** 数值栅格矩阵（供栅格引擎属性查看/分析），可选 */
  grid?: RasterGrid;
}

export interface HydroFeatureOutput {
  kind: 'geojson';
  name: string;
  geojson: GeoJSON.FeatureCollection<GeoJSON.LineString>;
}

export type HydroOutput = HydroLayerOutput | HydroFeatureOutput;

export interface HydroRunParams {
  threshold?: number;
  outlet?: { row: number; col: number } | null;
  autoBasins?: boolean;
  simplifyTolerance?: number;
  /** 自动盆域/河网出口的最小汇水像元数，默认沿用 threshold */
  minBasinCells?: number;
  /** 淹没：水位模式 */
  waterLevelMode?: WaterLevelMode;
  /** 淹没：河道水深 d0（m），depth 模式使用 */
  channelDepth?: number;
  /** 淹没：绝对水面高程 H0（m），wse 模式使用 */
  waterSurfaceElev?: number;
  /** 淹没：分河段水位——河源河槽水深（m），与 downstreamDepth 同时给出时启用 */
  upstreamDepth?: number;
  /** 淹没：分河段水位——出口河槽水深（m） */
  downstreamDepth?: number;
  /** 淹没：分河段水位的插值基准，默认按汇流累积量 */
  profileBasis?: WaterProfileBasis;
  /** 淹没：是否启用连通性过滤，默认 true */
  connectivity?: boolean;
}

export interface HydroDemDescriptor {
  elevations: number[][];
  width: number;
  height: number;
  bbox: [number, number, number, number];
  cellSize: { x: number; y: number };
  noDataValue: number;
}

type Listener = () => void;

/** DEM 太小直接主线程跑，省去 Worker 启停开销 */
const MAIN_THREAD_CELLS = 60_000;

/** Worker 执行超时（超时后强制降级主线程，避免永久卡死） */
const WORKER_TIMEOUT_MS = 120_000;

class HydroManager {
  grid: HydroGrid | null = null;
  demLayerId: string | null = null;
  demLayerName: string | null = null;

  /** 各步骤缓存 */
  filled: Float32Array | null = null;
  direction: Uint8Array | null = null;
  accumulation: Uint32Array | null = null;
  stream: Uint8Array | null = null;
  streamLink: Int32Array | null = null;
  segmentCount = 0;
  threshold = 1000;
  basin: Int32Array | null = null;
  basinCount = 0;

  /** HAND 结果（P0-3） */
  hand: Float32Array | null = null;
  drainElev: Float32Array | null = null;
  flowDist: Float32Array | null = null;
  handStats: HandResult | null = null;

  /** 最近一次淹没结果（P0-3） */
  floodMask: Uint8Array | null = null;
  floodDepth: Float32Array | null = null;
  floodStats: {
    floodedCells: number;
    areaKm2: number;
    volumeM3: number;
    maxDepth: number;
    meanDepth: number;
    components: number;
    excludedIsolatedCells: number;
    waterLevelMode: WaterLevelMode;
    waterLevelValue: number;
  } | null = null;

  /** 最近一次运行摘要（per tool） */
  summaries: Partial<Record<HydroToolId, HydroRunSummary>> = {};
  /** 最近一次错误 */
  lastError: string | null = null;

  /** 运行状态 */
  running: HydroToolId | null = null;
  progress: HydroProgress | null = null;

  private listeners = new Set<Listener>();
  private worker: Worker | null = null;
  private workerBroken = false;
  /**
   * 零拷贝握手状态：输入栅格 transfer 给 Worker 期间，主线程的视图是 detached 的。
   * 正常回包会用同一块内存重建视图；Worker 崩溃 / 超时则缓冲随 Worker 一起释放，
   * 必须显式报错并清空中间结果，绝不能拿 detached 数组去跑主线程兜底（会静默产生空结果）。
   */
  private transferInFlight = false;
  private transferLost = false;
  /** DEM 高程范围缓存：fill 期间 grid.elevations 会被 transfer 走，demStats 不能现场读 */
  private demRangeCache: { min: number; max: number } | null = null;
  /** 汇流阈值建议缓存：同上，accumulation 在部分步骤会被 transfer 走 */
  private accumHint = 1000;
  /** DEM 代数：loadDem 时自增，用于废弃跨 DEM 切换的异步结果，并让界面派生结果失效 */
  generation = 0;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  /** 载入 DEM（图层切换 / 数据更新时调用） */
  loadDem(dem: HydroDemDescriptor, layerId: string, layerName?: string): void {
    this.generation += 1;
    this.grid = demToGrid(dem);
    this.demRangeCache = elevationRange(this.grid);
    this.demLayerId = layerId;
    this.demLayerName = layerName ?? null;
    this.resetResults();
    this.notify();
  }

  /** 清空结果缓存（DEM 变更时） */
  resetResults(): void {
    this.filled = null;
    this.direction = null;
    this.accumulation = null;
    this.stream = null;
    this.streamLink = null;
    this.segmentCount = 0;
    this.basin = null;
    this.basinCount = 0;
    this.hand = null;
    this.drainElev = null;
    this.flowDist = null;
    this.handStats = null;
    this.floodMask = null;
    this.floodDepth = null;
    this.floodStats = null;
    this.summaries = {};
    this.progress = null;
    this.running = null;
    this.lastError = null;
    this.accumHint = 1000;
  }

  hasResult(tool: HydroToolId): boolean {
    switch (tool) {
      case 'fill':
        return this.filled !== null;
      case 'flowdir':
        return this.direction !== null;
      case 'flowacc':
        return this.accumulation !== null;
      case 'stream':
        return this.stream !== null;
      case 'watershed':
        return this.basin !== null;
      case 'stream2feature':
        return this.streamLink !== null;
      case 'hand':
        return this.hand !== null;
      case 'inundation':
        return this.floodMask !== null;
      default:
        return false;
    }
  }

  /** DEM 统计摘要 */
  demStats(): Array<{ label: string; value: string }> {
    if (!this.grid) return [];
    const g = this.grid;
    // fill 步骤会把 grid.elevations transfer 给 Worker，期间不能现场遍历（视图已 detach）
    const { min, max } = this.demRangeCache ?? elevationRange(g);
    return [
      { label: '网格', value: `${g.cols} × ${g.rows}` },
      { label: '像元数', value: (g.cols * g.rows).toLocaleString() },
      { label: '分辨率', value: `${Math.abs(g.cellSizeX).toFixed(6)}° / ${Math.abs(g.cellSizeY).toFixed(6)}°` },
      { label: '高程范围', value: `${min.toFixed(1)} ~ ${max.toFixed(1)} m` },
    ];
  }

  /** 建议（河网阈值等） */
  suggestThreshold(): number {
    // 阈值只由 accumulation 决定，改为在赋值时算好并缓存：
    // 部分步骤会把 accumulation transfer 给 Worker，此时现场遍历会得到空数组。
    return this.accumHint;
  }

  /**
   * 运行工具（自动级联前置步骤），返回运行摘要。
   * 产出（栅格/要素图层）通过 onOutput 回调交由应用层入库。
   */
  async runTool(
    tool: HydroToolId,
    params: HydroRunParams = {},
    onOutput?: (output: HydroOutput) => void
  ): Promise<HydroRunSummary> {
    if (this.running) throw new Error('已有分析任务在运行，请稍候');
    if (!this.grid) throw new Error('请先选择 DEM 图层');

    const grid = this.grid;
    const gen = this.generation;
    const checkGen = () => {
      if (gen !== this.generation) {
        throw new Error('DEM 已切换，本次分析已取消');
      }
    };
    this.lastError = null;
    this.running = tool;
    this.notify();

    const setProgress = (stage: string, percent: number) => {
      this.progress = { tool, stage, percent };
      this.notify();
    };

    try {
      // ---------- 级联 1：填洼 ----------
      if (!this.filled) {
        setProgress('填洼（Priority-Flood）', 0);
        const payload = await this.runJob(
          'fill',
          grid.elevations,
          {},
          setProgress,
          () => {
            const r = fillSinks(grid, undefined, (p) => setProgress('填洼（Priority-Flood）', p));
            return { payload: { ...r } };
          }
        );
        checkGen();
        this.filled = payload.filled as Float32Array;
        this.summaries.fill = {
          tool: 'fill',
          message: '填洼完成',
          stats: [
            { label: '填洼像元', value: Number(payload.filledCells ?? 0).toLocaleString() },
            { label: '总填洼量', value: Number(payload.totalFillVolume ?? 0).toFixed(1) },
            { label: '最大填洼深度', value: Number(payload.maxFillDepth ?? 0).toFixed(2) },
          ],
        };
      }

      // ---------- 级联 2：流向 ----------
      if (tool !== 'fill' && !this.direction) {
        setProgress('D8 流向计算', 0);
        const payload = await this.runJob(
          'flowdir',
          this.filled!,
          {},
          setProgress,
          () => {
            const r = flowDirection(grid, this.filled!, (p) => setProgress('D8 流向计算', p));
            return { payload: { ...r } };
          }
        );
        checkGen();
        this.direction = payload.direction as Uint8Array;
        this.summaries.flowdir = {
          tool: 'flowdir',
          message: '流向计算完成',
          stats: [
            { label: '边界流出像元', value: Number(payload.edgeOutCells ?? 0).toLocaleString() },
            { label: '边界内流像元', value: Number(payload.edgeInwardCells ?? 0).toLocaleString() },
            { label: '未定流向像元', value: Number(payload.undefinedCells ?? 0).toLocaleString() },
          ],
        };
      }

      // ---------- 级联 3：汇流累计 ----------
      if (
        (tool === 'flowacc' ||
          tool === 'stream' ||
          tool === 'watershed' ||
          tool === 'stream2feature' ||
          tool === 'hand' ||
          tool === 'inundation') &&
        !this.accumulation
      ) {
        setProgress('汇流累计', 0);
        const payload = await this.runJob(
          'flowacc',
          this.filled!,
          { direction: this.direction! },
          setProgress,
          () => {
            const r = flowAccumulation(grid, this.filled!, this.direction!, (p) =>
              setProgress('汇流累计', p)
            );
            return { payload: { ...r } };
          }
        );
        checkGen();
        this.accumulation = payload.accumulation as Uint32Array;
        this.accumHint = thresholdHint(this.accumulation);
        this.summaries.flowacc = {
          tool: 'flowacc',
          message: '汇流累计完成',
          stats: [
            { label: '最大累计', value: Number(payload.maxAccumulation ?? 0).toLocaleString() },
          ],
        };
      }

      // ---------- 按工具执行产出 ----------
      switch (tool) {
        case 'fill': {
          onOutput?.({
            kind: 'raster',
            name: '填洼深度',
            dataUrl: hydroRender.renderFillDepthImage(grid, grid.elevations, this.filled!).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.filled!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: grid.noData,
              format: 'hydro:fill',
              name: '填洼深度',
            }),
          });
          break;
        }
        case 'flowdir': {
          onOutput?.({
            kind: 'raster',
            name: 'D8 流向',
            dataUrl: hydroRender.renderFlowDirectionImage(grid, this.direction!).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.direction!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: grid.noData,
              format: 'hydro:flowdir',
              name: 'D8 流向',
            }),
          });
          break;
        }
        case 'flowacc': {
          onOutput?.({
            kind: 'raster',
            name: '汇流累计',
            dataUrl: hydroRender.renderAccumulationImage(grid, this.accumulation!).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.accumulation!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: grid.noData,
              format: 'hydro:flowacc',
              name: '汇流累计',
            }),
          });
          break;
        }
        case 'stream': {
          const threshold = Math.max(1, Math.round(params.threshold ?? this.threshold));
          this.threshold = threshold;
          const payload = await this.ensureStream(threshold, setProgress);
          checkGen();
          onOutput?.({
            kind: 'raster',
            name: `河网（阈值 ${threshold}）`,
            dataUrl: hydroRender.renderStreamImage(grid, this.stream!).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.stream!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: 0,
              format: 'hydro:stream',
              name: `河网（阈值 ${threshold}）`,
            }),
          });
          break;
        }
        case 'watershed': {
          setProgress('集水区提取', 0);
          const cellAreaKm2 = meanCellAreaKm2(grid);
          if (params.autoBasins || !params.outlet) {
            const basinThreshold = Math.max(
              1,
              Math.round(params.minBasinCells ?? params.threshold ?? this.threshold)
            );
            const payload = await this.runJob(
              'basins',
              this.filled!,
              { direction: this.direction!, accumulation: this.accumulation!, threshold: basinThreshold },
              setProgress,
              () => {
                const r = extractAllBasins(
                  grid,
                  this.filled!,
                  this.direction!,
                  this.accumulation!,
                  basinThreshold,
                  basinThreshold,
                  (p) => setProgress('自动盆域划分', p)
                );
                return { payload: { ...r } };
              }
            );
            checkGen();
            this.basin = payload.basin as Int32Array;
            this.basinCount = Number(payload.basinCount ?? 0);
            const areaKm2 = (payload.areaKm2 as number[]) ?? [];
            let maxAreaKm2 = 0;
            let minAreaKm2 = Infinity;
            let sumArea = 0;
            for (let k = 0; k < areaKm2.length; k++) {
              const a = areaKm2[k] ?? 0;
              if (a > maxAreaKm2) maxAreaKm2 = a;
              if (a < minAreaKm2) minAreaKm2 = a;
              sumArea += a;
            }
            if (!Number.isFinite(minAreaKm2)) minAreaKm2 = 0;
            const meanArea = areaKm2.length > 0 ? sumArea / areaKm2.length : 0;
            const totalAreaKm2 = Number(payload.totalAreaKm2 ?? 0);
            this.summaries.watershed = {
              tool: 'watershed',
              message: '自动盆域划分完成（基于汇流阈值出口）',
              stats: [
                { label: '盆域数量', value: String(this.basinCount) },
                { label: '出口阈值', value: `${basinThreshold} 像元` },
                { label: '对应出口数', value: String(payload.outletCount ?? 0) },
                { label: '最大盆域', value: `${maxAreaKm2.toFixed(2)} km²` },
                { label: '最小盆域', value: `${minAreaKm2.toFixed(2)} km²` },
                { label: '平均盆域', value: `${meanArea.toFixed(2)} km²` },
                { label: '盆域总面积', value: `${totalAreaKm2.toFixed(1)} km²` },
              ],
            };
          } else {
            const payload = await this.runJob(
              'watershed',
              this.filled!,
              { direction: this.direction!, accumulation: this.accumulation!, outlet: params.outlet, snapRadius: 5 },
              setProgress,
              () => {
                const r = extractWatershed(
                  grid,
                  this.filled!,
                  this.direction!,
                  this.accumulation!,
                  params.outlet!.row,
                  params.outlet!.col,
                  5,
                  (p) => setProgress('集水区追踪', p)
                );
                return { payload: { ...r } };
              }
            );
            checkGen();
            this.basin = payload.basin as Int32Array;
            this.basinCount = Number(payload.basinCount ?? 1);
            const area = ((payload.areas as number[]) ?? [])[0] ?? 0;
            const outlet = payload.outlet as { row: number; col: number } | null;
            this.summaries.watershed = {
              tool: 'watershed',
              message: '集水区提取完成',
              stats: [
                { label: '出水口', value: outlet ? `行 ${outlet.row} / 列 ${outlet.col}（已捕捉）` : '未找到' },
                { label: '集水区像元', value: area.toLocaleString() },
                { label: '集水面积（近似）', value: `${(area * cellAreaKm2).toFixed(1)} km²` },
              ],
            };
          }
          onOutput?.({
            kind: 'raster',
            name: params.autoBasins || !params.outlet ? '盆域划分' : '集水区',
            dataUrl: hydroRender.renderBasinImage(grid, this.basin!).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.basin!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: 0,
              format: 'hydro:basin',
              name: params.autoBasins || !params.outlet ? '盆域划分' : '集水区',
            }),
          });
          break;
        }
        case 'hand': {
          setProgress('HAND 计算', 0);
          await this.ensureStream(Math.max(1, Math.round(params.threshold ?? this.threshold)), setProgress);
          checkGen();
          await this.ensureHand(setProgress);
          checkGen();
          const h = this.handStats!;
          this.summaries.hand = {
            tool: 'hand',
            message: 'HAND（距最近河道高差）计算完成',
            stats: [
              { label: '有效像元', value: h.validCells.toLocaleString() },
              { label: '河道像元', value: h.streamCells.toLocaleString() },
              { label: 'HAND 最小值', value: `${h.minHand.toFixed(2)} m` },
              { label: 'HAND 最大值', value: `${h.maxHand.toFixed(2)} m` },
              { label: 'HAND 平均值', value: `${h.meanHand.toFixed(2)} m` },
            ],
          };
          onOutput?.({
            kind: 'raster',
            name: 'HAND 距河高差',
            dataUrl: hydroRender.renderHandImage(grid, this.hand!, h.maxHand).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.hand!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: Number.NaN,
              format: 'flood:hand',
              name: 'HAND 距河高差',
            }),
          });
          break;
        }
        case 'inundation': {
          setProgress('淹没模拟', 0);
          await this.ensureStream(Math.max(1, Math.round(params.threshold ?? this.threshold)), setProgress);
          checkGen();
          await this.ensureHand(setProgress);
          checkGen();
          const mode: WaterLevelMode = params.waterLevelMode ?? 'depth';
          let channelDepthGrid: Float32Array | undefined;
          if (
            Number.isFinite(params.upstreamDepth) &&
            Number.isFinite(params.downstreamDepth) &&
            this.direction
          ) {
            channelDepthGrid = buildChannelDepthGrid(
              grid,
              this.direction,
              this.stream!,
              {
                upstreamDepth: params.upstreamDepth!,
                downstreamDepth: params.downstreamDepth!,
                basis: params.profileBasis,
              },
              grid.elevations,
              this.accumulation ? Float32Array.from(this.accumulation) : undefined
            ).channelDepth;
          }
          const options: InundationOptions = {
            mode,
            channelDepth: params.channelDepth ?? 2,
            waterSurfaceElev: params.waterSurfaceElev,
            connectivity: params.connectivity !== false,
            channelDepthGrid,
          };
          const payload = await this.runJob(
            'inundation',
            grid.elevations,
            {
              hand: this.hand!,
              drainElev: this.drainElev!,
              streamMask: this.stream!,
              options,
            },
            setProgress,
            () => {
              const r = simulateInundation(
                grid,
                grid.elevations,
                this.hand!,
                this.drainElev!,
                this.stream!,
                options,
                (p) => setProgress('淹没模拟', p)
              );
              return { payload: { ...r } };
            }
          );
          checkGen();
          this.floodMask = payload.mask as Uint8Array;
          this.floodDepth = payload.depth as Float32Array;
          const stats = {
            floodedCells: Number(payload.floodedCells ?? 0),
            areaKm2: Number(payload.areaKm2 ?? 0),
            volumeM3: Number(payload.volumeM3 ?? 0),
            maxDepth: Number(payload.maxDepth ?? 0),
            meanDepth: Number(payload.meanDepth ?? 0),
            components: Number(payload.components ?? 0),
            excludedIsolatedCells: Number(payload.excludedIsolatedCells ?? 0),
            waterLevelMode: (payload.waterLevelMode as WaterLevelMode) ?? mode,
            waterLevelValue: Number(payload.waterLevelValue ?? options.channelDepth ?? 0),
          };
          this.floodStats = stats;
          this.summaries.inundation = {
            tool: 'inundation',
            message: '淹没模拟完成（原始 DEM 算深度 + 连通性过滤）',
            stats: [
              {
                label: '水位设定',
                value:
                  stats.waterLevelMode === 'depth'
                    ? `河道水深 d0 = ${stats.waterLevelValue.toFixed(2)} m`
                    : `水面高程 H0 = ${stats.waterLevelValue.toFixed(2)} m`,
              },
              { label: '淹没像元', value: stats.floodedCells.toLocaleString() },
              { label: '淹没面积', value: `${stats.areaKm2.toFixed(3)} km²` },
              { label: '最大水深', value: `${stats.maxDepth.toFixed(2)} m` },
              { label: '平均水深', value: `${stats.meanDepth.toFixed(2)} m` },
              { label: '水体体积', value: `${(stats.volumeM3 / 10_000).toFixed(1)} 万 m³` },
              { label: '连通区域数', value: String(stats.components) },
              { label: '剔除内陆洼地', value: `${stats.excludedIsolatedCells.toLocaleString()} 像元` },
            ],
          };
          onOutput?.({
            kind: 'raster',
            name: '淹没深度',
            dataUrl: hydroRender.renderInundationImage(
              grid,
              this.floodDepth!,
              this.floodMask!,
              stats.maxDepth
            ).dataUrl,
            bbox: grid.bbox,
            grid: gridFromTypedArray(this.floodDepth!, {
              width: grid.cols,
              height: grid.rows,
              bbox: grid.bbox,
              noDataValue: 0,
              format: 'flood:depth',
              name: '淹没深度',
            }),
          });
          break;
        }
        case 'stream2feature': {
          if (!this.streamLink) {
            // 静默级联：自动按当前阈值提取河网（不产出河网栅格图层）
            await this.ensureStream(Math.max(1, Math.round(params.threshold ?? this.threshold)), setProgress);
            checkGen();
          }
          const streamLink = this.streamLink;
          if (!streamLink) throw new Error('河网提取失败');
          const tol = params.simplifyTolerance ?? 0;
          setProgress('栅格河网矢量化', 0);
          const r = streamToFeature(grid, this.direction!, streamLink, this.segmentCount, tol, (p) =>
            setProgress('栅格河网矢量化', p)
          );
          this.summaries.stream2feature = {
            tool: 'stream2feature',
            message: '河网矢量化完成',
            stats: [
              { label: '河段数', value: String(r.lineCount) },
              { label: '顶点数', value: r.totalVertices.toLocaleString() },
              { label: '简化容差', value: tol > 0 ? `${tol}°` : '未简化' },
            ],
          };
          onOutput?.({ kind: 'geojson', name: '河网矢量', geojson: r.geojson });
          break;
        }
        default:
          throw new Error('未知工具');
      }

      const summary = this.summaries[tool]!;
      this.progress = { tool, stage: '完成', percent: 100 };
      return summary;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.running = null;
      this.notify();
    }
  }

  // ---------------------------------------------------------------- Worker

  /**
   * 执行单个算法步骤：小网格主线程直跑（省 Worker 开销），大网格走 Worker，
   * Worker 失败时自动降级主线程。
   */
  private async runJob(
    job: 'fill' | 'flowdir' | 'flowacc' | 'stream' | 'watershed' | 'basins' | 'hand' | 'inundation',
    surface: Float32Array,
    jobParams: {
      direction?: Uint8Array;
      accumulation?: Uint32Array;
      threshold?: number;
      outlet?: { row: number; col: number } | null;
      snapRadius?: number;
      zOrig?: Float32Array;
      streamMask?: Uint8Array;
      hand?: Float32Array;
      drainElev?: Float32Array;
      options?: InundationOptions;
    },
    onProgress: (stage: string, percent: number) => void,
    fallback: () => { payload: Record<string, unknown> }
  ): Promise<Record<string, unknown>> {
    const grid = this.grid!;
    const cells = grid.cols * grid.rows;
    if (cells <= MAIN_THREAD_CELLS || this.workerBroken) {
      return fallback().payload;
    }
    try {
      return await this.runInWorker(job, { ...grid, elevations: surface }, jobParams, onProgress);
    } catch (error) {
      this.workerBroken = true;
      if (this.transferLost) {
        // 输入缓冲已随 Worker 释放（崩溃 / 超时），主线程视图已 detach。
        // 此时跑主线程兜底只会得到空数组，必须显式失败并清空中间结果，让用户重跑。
        this.transferLost = false;
        this.resetResults();
        throw new Error(
          '水文 Worker 崩溃或超时，中间栅格已随 Worker 释放（零拷贝传输不会保留副本）。' +
            '请重新运行该步骤；DEM 与已出图层不受影响。'
        );
      }
      return fallback().payload;
    }
  }

  /** 确保河网已提取（按给定阈值），供 stream / hand / inundation 复用 */
  private async ensureStream(
    threshold: number,
    setProgress: (stage: string, percent: number) => void
  ): Promise<{ streamCells: number }> {
    // 阈值未变则直接复用已有河网，避免每步重复提取
    if (this.stream && this.threshold === threshold) {
      let streamCells = 0;
      for (let i = 0; i < this.stream.length; i++) if (this.stream[i]) streamCells++;
      return { streamCells };
    }
    // 阈值变化：河网被替换，所有依赖河网的下游结果（HAND / 淹没）必须失效，
    // 否则会用旧河网算出的 HAND 冒充新阈值的淹没结果。
    if (this.stream && this.threshold !== threshold) {
      this.hand = null;
      this.drainElev = null;
      this.flowDist = null;
      this.handStats = null;
      this.floodMask = null;
      this.floodDepth = null;
      this.floodStats = null;
      delete this.summaries.hand;
      delete this.summaries.inundation;
    }
    this.threshold = threshold;
    const grid = this.grid!;
    setProgress('河网提取', 0);
    const payload = await this.runJob(
      'stream',
      this.filled!,
      { direction: this.direction!, accumulation: this.accumulation!, threshold },
      setProgress,
      () => {
        const r = streamExtract(grid, this.filled!, this.direction!, this.accumulation!, threshold, (p) =>
          setProgress('河网提取', p)
        );
        return { payload: { ...r } };
      }
    );
    this.stream = payload.stream as Uint8Array;
    this.streamLink = payload.streamLink as Int32Array;
    this.segmentCount = Number(payload.segmentCount ?? 0);
    const streamCells = Number(payload.streamCells ?? 0);
    this.summaries.stream = {
      tool: 'stream',
      message: '河网提取完成',
      stats: [
        { label: '阈值', value: `${threshold} 像元` },
        { label: '河网像元', value: streamCells.toLocaleString() },
        { label: '河段数', value: String(this.segmentCount) },
      ],
    };
    return { streamCells };
  }

  /** 确保 HAND 已计算（原始高程算基准，填洼面算相对高差） */
  private async ensureHand(
    setProgress: (stage: string, percent: number) => void
  ): Promise<void> {
    if (this.hand && this.drainElev && this.flowDist && this.handStats) return;
    if (!this.stream) throw new Error('河网尚未提取，无法计算 HAND');
    const grid = this.grid!;
    setProgress('HAND 计算', 0);
    const payload = await this.runJob(
      'hand',
      this.filled!,
      { direction: this.direction!, zOrig: grid.elevations, streamMask: this.stream },
      setProgress,
      () => {
        const r = computeHand(
          grid,
          this.filled!,
          grid.elevations,
          this.direction!,
          this.stream!,
          (p) => setProgress('HAND 计算', p)
        );
        return { payload: { ...r } };
      }
    );
    this.hand = payload.hand as Float32Array;
    this.drainElev = payload.drainElev as Float32Array;
    this.flowDist = payload.flowDist as Float32Array;
    // HAND 变化意味着旧淹没结果失效，避免后续分级/风险引用旧网格
    this.floodMask = null;
    this.floodDepth = null;
    this.floodStats = null;
    delete this.summaries.inundation;
    this.handStats = {
      hand: this.hand,
      drainElev: this.drainElev,
      flowDist: this.flowDist,
      validCells: Number(payload.validCells ?? 0),
      streamCells: Number(payload.streamCells ?? 0),
      minHand: Number(payload.minHand ?? 0),
      maxHand: Number(payload.maxHand ?? 0),
      meanHand: Number(payload.meanHand ?? 0),
    };
  }

  private ensureWorker(): Worker | null {
    if (this.workerBroken) return null;
    if (this.worker) return this.worker;
    try {
      this.worker = new Worker(new URL('./hydroWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      this.workerBroken = true;
      this.worker = null;
    }
    return this.worker;
  }

  private runInWorker(
    job: 'fill' | 'flowdir' | 'flowacc' | 'stream' | 'watershed' | 'basins' | 'hand' | 'inundation',
    grid: HydroGrid,
    params: {
      direction?: Uint8Array;
      accumulation?: Uint32Array;
      threshold?: number;
      outlet?: { row: number; col: number } | null;
      snapRadius?: number;
      zOrig?: Float32Array;
      streamMask?: Uint8Array;
      hand?: Float32Array;
      drainElev?: Float32Array;
      options?: InundationOptions;
    },
    onProgress: (stage: string, percent: number) => void
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const worker = this.ensureWorker();
      if (!worker) {
        reject(new Error('worker unavailable'));
        return;
      }
      const w: Worker = worker;

      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let onMessage: ((e: MessageEvent) => void) | null = null;
      let onError: ((e: ErrorEvent) => void) | null = null;

      const cleanup = () => {
        if (timer !== null) clearTimeout(timer);
        if (onMessage !== null && onError !== null) {
          w.removeEventListener('message', onMessage);
          w.removeEventListener('error', onError);
        }
      };

      const breakWorker = () => {
        this.workerBroken = true;
        this.worker?.terminate();
        this.worker = null;
      };

      /**
       * 零拷贝：输入栅格 transfer 给 Worker（不再整网格结构化克隆），
       * Worker 只读这些数组，并在 done 回包里原样 transfer 回来。
       * `sent` 记录「参数名 → 主线程原数组」，回包后用同一块内存重建视图。
       */
      const sent: Record<string, Float32Array | Uint8Array | Uint32Array | undefined> = {};
      const transfers: ArrayBuffer[] = [];
      const seen = new Set<ArrayBuffer>();
      const addInput = (key: string, value?: Float32Array | Uint8Array | Uint32Array | null) => {
        if (!value || !value.buffer) return;
        sent[key] = value;
        const buffer = value.buffer as ArrayBuffer;
        if (!seen.has(buffer)) {
          seen.add(buffer);
          transfers.push(buffer);
        }
      };
      addInput('elevations', grid.elevations);
      addInput('direction', params.direction);
      addInput('accumulation', params.accumulation);
      addInput('zOrig', params.zOrig);
      addInput('streamMask', params.streamMask);
      addInput('hand', params.hand);
      addInput('drainElev', params.drainElev);

      // 缓冲一旦转移，失败时无法在主线程兜底：标记为丢失，由调用方显式报错
      const markLost = () => {
        if (transfers.length > 0) this.transferLost = true;
        this.transferInFlight = false;
      };

      onMessage = (e: MessageEvent) => {
        const msg = e.data as {
          type: string;
          job: string;
          stage?: string;
          percent?: number;
          payload?: Record<string, unknown>;
          message?: string;
          inputs?: Record<string, Float32Array | Uint8Array | Uint32Array>;
        };
        if (msg.type === 'progress') {
          onProgress(msg.stage ?? '', msg.percent ?? 0);
        } else if (msg.type === 'done' && msg.job === job) {
          if (settled) return;
          settled = true;
          cleanup();
          this.restoreTransferred(sent, msg.payload?.inputs as Record<string, Float32Array | Uint8Array | Uint32Array> | undefined);
          this.transferInFlight = false;
          resolve(msg.payload ?? {});
        } else if (msg.type === 'error' && msg.job === job) {
          if (settled) return;
          settled = true;
          cleanup();
          if (msg.inputs) {
            // 算法/参数错误：输入已随回包还回来，视图恢复正常，可以继续兜底或重试
            this.restoreTransferred(sent, msg.inputs);
            this.transferInFlight = false;
          } else {
            markLost();
          }
          reject(new Error(msg.message ?? 'worker 执行失败'));
        }
      };

      onError = (e: ErrorEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        breakWorker();
        markLost();
        reject(new Error(e.message || 'worker 崩溃'));
      };

      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        breakWorker();
        markLost();
        reject(new Error('worker 执行超时'));
      }, WORKER_TIMEOUT_MS);

      w.addEventListener('message', onMessage!);
      w.addEventListener('error', onError!);
      this.transferInFlight = true;
      w.postMessage({ job, grid, params }, transfers);
    });
  }

  /**
   * Worker 把输入缓冲原样 transfer 回来 → 用同一块内存重建主线程字段的视图。
   * 期间若 DEM 代数变了（loadDem 换网格），旧数组已不在任何字段上，按身份比对自然跳过。
   */
  private restoreTransferred(
    sent: Record<string, Float32Array | Uint8Array | Uint32Array | undefined>,
    inputs?: Record<string, Float32Array | Uint8Array | Uint32Array>
  ): void {
    if (!inputs) return;
    const grid = this.grid;
    const slots: Array<[unknown, (value: any) => void]> = [
      [this.filled, (v) => { this.filled = v; }],
      [this.direction, (v) => { this.direction = v; }],
      [this.accumulation, (v) => { this.accumulation = v; }],
      [this.stream, (v) => { this.stream = v; }],
      [this.hand, (v) => { this.hand = v; }],
      [this.drainElev, (v) => { this.drainElev = v; }],
      [this.flowDist, (v) => { this.flowDist = v; }],
      [grid?.elevations, (v) => { if (grid) grid.elevations = v; }],
    ];
    for (const key of Object.keys(sent)) {
      const original = sent[key];
      const returned = inputs[key];
      if (!original || !returned || returned === original) continue;
      for (const [ref, set] of slots) {
        if (ref === original) {
          set(returned);
          break;
        }
      }
    }
  }
}

export const hydroManager = new HydroManager();
