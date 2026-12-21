/**
 * 洪水淹没模拟（HAND + 分区水位 + 水文连通性）
 *
 * 水位模式：
 * - 'depth'：给定河道水深 d0，像元水面高程 = 汇入河道基准高程 drainElev + d0；
 * - 'wse'  ：给定绝对水面高程 H0，所有像元共用同一水面。
 * 深度：depth = 水面高程 − 原始 DEM 高程（必须用原始 DEM，不能用填洼面）。
 * 连通性：从河道像元出发在候选淹没像元内做 8 邻域 BFS，只有与河道连通的像元才保留，
 *        用于剔除远离河道、地形更低的内陆洼地（山区 bathtub 误判的主因）。
 *
 * 面积/体积全部按投影平面像元面积逐行累加。
 */

import type { HydroGrid } from '../hydroCore';
import { D8_DIRS } from '../hydroCore';
import { rowCellAreaM2, areaKm2OfRowCounts } from '../hydroArea';

export type WaterLevelMode = 'depth' | 'wse';

export interface InundationOptions {
  mode: WaterLevelMode;
  /** 河道水深（m），mode='depth' 时必填（提供 channelDepthGrid 时作为退化值） */
  channelDepth?: number;
  /**
   * 逐像元河槽水深（m），mode='depth' 时优先于 channelDepth。
   * 由 `buildChannelDepthGrid`（分河段水位）生成，NaN 表示该像元不汇入河网。
   */
  channelDepthGrid?: Float32Array;
  /** 绝对水面高程（m），mode='wse' 时必填 */
  waterSurfaceElev?: number;
  /** 是否启用连通性过滤，默认 true */
  connectivity?: boolean;
}

export interface InundationResult {
  /** 1 = 淹没 */
  mask: Uint8Array;
  /** 水深（m），未淹没为 0 */
  depth: Float32Array;
  floodedCells: number;
  /** 淹没面积（km²，投影平面） */
  areaKm2: number;
  /** 水体体积（m³） */
  volumeM3: number;
  maxDepth: number;
  meanDepth: number;
  /** 连通淹没区域数 */
  components: number;
  waterLevelMode: WaterLevelMode;
  /** 实际使用的水位参数（depth 模式为 d0，wse 模式为 H0；逐像元模式为平均 d0） */
  waterLevelValue: number;
  /** 逐像元模式下的河槽水深范围（m），标量模式缺省 */
  channelDepthRange?: [number, number];
  /** 连通性过滤剔除的候选像元数 */
  excludedIsolatedCells: number;
}

export function simulateInundation(
  grid: HydroGrid,
  zOrig: Float32Array,
  hand: Float32Array,
  drainElev: Float32Array,
  streamMask: Uint8Array,
  options: InundationOptions,
  onProgress?: (percent: number) => void
): InundationResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  const mode = options.mode;
  const d0 = Math.max(0, options.channelDepth ?? 0);
  const d0Grid = mode === 'depth' ? options.channelDepthGrid : undefined;
  const wseAbs = options.waterSurfaceElev ?? 0;
  const useConnectivity = options.connectivity !== false;

  const mask = new Uint8Array(n);
  const depth = new Float32Array(n);
  const candidate = new Uint8Array(n);
  let candidateCells = 0;
  let d0Sum = 0;
  let d0Count = 0;
  let d0Min = Infinity;
  let d0Max = -Infinity;

  for (let i = 0; i < n; i++) {
    if (isNoData(zOrig[i])) continue;
    if (!Number.isFinite(hand[i]) || !Number.isFinite(drainElev[i])) continue;
    const d0i = d0Grid ? (d0Grid[i] as number) : d0;
    if (!Number.isFinite(d0i) || d0i < 0) continue;
    if (d0Grid) {
      d0Sum += d0i;
      d0Count++;
      if (d0i < d0Min) d0Min = d0i;
      if (d0i > d0Max) d0Max = d0i;
    }
    if (mode === 'depth' && !(hand[i] < d0i)) continue;
    const wse = mode === 'depth' ? drainElev[i] + d0i : wseAbs;
    const d = wse - zOrig[i];
    if (d > 0) {
      candidate[i] = 1;
      depth[i] = d;
      candidateCells++;
    }
  }

  const queue = new Int32Array(n);
  let excludedIsolatedCells = 0;

  if (useConnectivity) {
    // 从河道像元出发在候选集合内 BFS
    let head = 0;
    let tail = 0;
    for (let i = 0; i < n; i++) {
      if (candidate[i] && streamMask[i]) {
        mask[i] = 1;
        queue[tail++] = i;
      }
    }
    while (head < tail) {
      const i = queue[head++];
      const row = (i / cols) | 0;
      const col = i - row * cols;
      for (const d of D8_DIRS) {
        const nr = row + d.dr;
        const nc = col + d.dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const j = nr * cols + nc;
        if (mask[j] || !candidate[j]) continue;
        mask[j] = 1;
        queue[tail++] = j;
      }
    }
    // 未被连通的候选像元清掉深度
    for (let i = 0; i < n; i++) {
      if (candidate[i] && !mask[i]) {
        depth[i] = 0;
        excludedIsolatedCells++;
      }
    }
  } else {
    mask.set(candidate);
  }

  // 统计：面积、体积、深度极值（逐行像元面积）
  let floodedCells = 0;
  let volumeM3 = 0;
  let maxDepth = 0;
  let sumDepth = 0;
  const rowCounts = new Float64Array(rows);
  for (let row = 0; row < rows; row++) {
    const base = row * cols;
    const cellArea = rowCellAreaM2(grid, row);
    for (let col = 0; col < cols; col++) {
      const i = base + col;
      if (!mask[i]) continue;
      floodedCells++;
      rowCounts[row]++;
      const d = depth[i];
      volumeM3 += d * cellArea;
      sumDepth += d;
      if (d > maxDepth) maxDepth = d;
    }
  }
  const areaKm2 = areaKm2OfRowCounts(grid, rowCounts);

  // 连通区域数
  let components = 0;
  if (floodedCells > 0) {
    const visited = new Uint8Array(n);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < n; i++) {
      if (!mask[i] || visited[i]) continue;
      components++;
      visited[i] = 1;
      queue[tail++] = i;
      while (head < tail) {
        const c = queue[head++];
        const row = (c / cols) | 0;
        const col = c - row * cols;
        for (const d of D8_DIRS) {
          const nr = row + d.dr;
          const nc = col + d.dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const j = nr * cols + nc;
          if (!mask[j] || visited[j]) continue;
          visited[j] = 1;
          queue[tail++] = j;
        }
      }
    }
  }

  if (onProgress) onProgress(100);

  return {
    mask,
    depth,
    floodedCells,
    areaKm2,
    volumeM3,
    maxDepth,
    meanDepth: floodedCells > 0 ? sumDepth / floodedCells : 0,
    components,
    waterLevelMode: mode,
    waterLevelValue: d0Grid ? (d0Count > 0 ? d0Sum / d0Count : d0) : mode === 'depth' ? d0 : wseAbs,
    ...(d0Grid && d0Count > 0
      ? { channelDepthRange: [d0Min, d0Max] as [number, number] }
      : {}),
    excludedIsolatedCells,
  };
}
