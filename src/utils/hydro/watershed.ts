/**
 * 集水区提取（Watershed / Basin）
 *
 * 模式 A（指定出水口）：给定像元位置（可先 snap 到周边累计值最大的像元），
 *   沿反向 D8 逆流追踪所有汇入该出水口的像元。
 * 模式 B（自动盆域）：出口不再取「所有流向边界的像元」，而是取
 *   「流向边界 / NoData 且汇流累积量 ≥ 阈值的像元」作为真实出口，
 *   再按累计值从大到小依次逆流划分 —— 这样嵌套出口会被下游大盆域吸收，
 *   不会把每个边界像元都算成一个盆域。
 */

import type { HydroGrid } from './hydroCore';
import { d8Step, D8_DIRS } from './hydroCore';
import { basinRowCounts, areaKm2OfRowCounts } from './hydroArea';

export interface WatershedResult {
  /** 集水区/盆域栅格（0 = 不属于任何集水区；≥1 为区域 id） */
  basin: Int32Array;
  /** 划分出的区域数量 */
  basinCount: number;
  /** 出水口像元（snap 后） */
  outlet: { row: number; col: number } | null;
  /** 各区域像元数 */
  areas: number[];
  /** 各区域投影平面面积（km²） */
  areaKm2: number[];
  /** 全部盆域面积合计（km²） */
  totalAreaKm2: number;
  /** 候选出口数（模式 B 中通过阈值筛选后的边界出口数量） */
  outletCount: number;
}

/**
 * 指定出水口提取集水区。
 * @param outletRow/Col 原始出水口位置（可越界，函数内部 snap）
 * @param snapRadius snap 搜索半径（像元），在窗口内选取累计值最大的像元
 */
export function extractWatershed(
  grid: HydroGrid,
  filled: Float32Array,
  direction: Uint8Array,
  accumulation: Uint32Array,
  outletRow: number,
  outletCol: number,
  snapRadius = 5,
  onProgress?: (percent: number) => void
): WatershedResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  // 1) snap：窗口内取累计值最大的有效像元
  let bestRow = -1;
  let bestCol = -1;
  let bestAcc = -1;
  for (let dr = -snapRadius; dr <= snapRadius; dr++) {
    for (let dc = -snapRadius; dc <= snapRadius; dc++) {
      const nr = outletRow + dr;
      const nc = outletCol + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const i = nr * cols + nc;
      if (isNoData(filled[i])) continue;
      if (accumulation[i] > bestAcc) {
        bestAcc = accumulation[i];
        bestRow = nr;
        bestCol = nc;
      }
    }
  }
  if (bestRow < 0) {
    return emptyResult(n);
  }

  // 2) 逆流 BFS：所有最终汇入出水口的像元
  const basin = new Int32Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const outletIdx = bestRow * cols + bestCol;
  basin[outletIdx] = 1;
  queue[tail++] = outletIdx;
  let count = 1;
  let lastPct = -1;

  while (head < tail) {
    const i = queue[head++];
    const row = (i / cols) | 0;
    const col = i - row * cols;

    for (const d of D8_DIRS) {
      const nr = row + d.dr;
      const nc = col + d.dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const j = nr * cols + nc;
      if (basin[j]) continue;
      if (isNoData(filled[j])) continue;
      const code = direction[j];
      if (code === 0) continue;
      const [jr, jc] = d8Step(code);
      if (nr + jr === row && nc + jc === col) {
        basin[j] = 1;
        queue[tail++] = j;
        count++;
      }
    }

    const pct = ((head / n) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  }

  const rowCounts = basinRowCounts(grid, basin, 1);
  const areaKm2 = [areaKm2OfRowCounts(grid, rowCounts[1])];

  return {
    basin,
    basinCount: 1,
    outlet: { row: bestRow, col: bestCol },
    areas: [count],
    areaKm2,
    totalAreaKm2: areaKm2[0],
    outletCount: 1,
  };
}

/**
 * 自动盆域划分。
 *
 * 出口定义：D8 流向指向图外或 NoData，且 accumulation ≥ thresholdCells。
 * 处理顺序：按出口的累计值从大到小；先处理下游大出口，嵌套的小出口
 * 因像元已被认领而自动跳过，因此不会出现「一个边界像元一个盆域」。
 *
 * @param thresholdCells 河网/出口最小汇水像元数（面积制换算后传入）
 * @param minBasinCells 最小盆域像元数，小于该值的盆域会被丢弃（0 表示不过滤）
 */
export function extractAllBasins(
  grid: HydroGrid,
  filled: Float32Array,
  direction: Uint8Array,
  accumulation: Uint32Array,
  thresholdCells: number,
  minBasinCells = thresholdCells,
  onProgress?: (percent: number) => void
): WatershedResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const basin = new Int32Array(n);
  const isNoData = (v: number) => v === noData || !Number.isFinite(v);
  const threshold = Math.max(1, Math.round(thresholdCells));

  // 1) 候选出口：流向边界/NoData 且累计量达标
  const outlets: number[] = [];
  let boundaryOutletTotal = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      if (isNoData(filled[i])) continue;
      const code = direction[i];
      if (code === 0) continue;
      const [dr, dc] = d8Step(code);
      const nr = row + dr;
      const nc = col + dc;
      const exits =
        nr < 0 || nr >= rows || nc < 0 || nc >= cols || isNoData(filled[nr * cols + nc]);
      if (!exits) continue;
      boundaryOutletTotal++;
      if (accumulation[i] >= threshold) outlets.push(i);
    }
  }

  // 2) 阈值过高导致 0 个出口时，退回「累计量最大的那个边界出口」
  if (outlets.length === 0 && boundaryOutletTotal > 0) {
    let best = -1;
    let bestAcc = -1;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col;
        if (isNoData(filled[i])) continue;
        const code = direction[i];
        if (code === 0) continue;
        const [dr, dc] = d8Step(code);
        const nr = row + dr;
        const nc = col + dc;
        const exits =
          nr < 0 || nr >= rows || nc < 0 || nc >= cols || isNoData(filled[nr * cols + nc]);
        if (!exits) continue;
        if (accumulation[i] > bestAcc) {
          bestAcc = accumulation[i];
          best = i;
        }
      }
    }
    if (best >= 0) outlets.push(best);
  }

  // 3) 按累计量降序，先处理下游大出口
  outlets.sort((a, b) => accumulation[b] - accumulation[a]);

  const queue = new Int32Array(n);
  const rawAreas: number[] = [];
  let nextBasin = 0;
  const minCells = Math.max(0, Math.round(minBasinCells));

  for (let oi = 0; oi < outlets.length; oi++) {
    const start = outlets[oi];
    if (basin[start]) continue; // 已被下游更大的盆域吸收
    nextBasin++;
    let head = 0;
    let tail = 0;
    basin[start] = nextBasin;
    queue[tail++] = start;
    let count = 1;

    while (head < tail) {
      const i = queue[head++];
      const row = (i / cols) | 0;
      const col = i - row * cols;
      for (const d of D8_DIRS) {
        const nr = row + d.dr;
        const nc = col + d.dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const j = nr * cols + nc;
        if (basin[j]) continue;
        if (isNoData(filled[j])) continue;
        const code = direction[j];
        if (code === 0) continue;
        const [jr, jc] = d8Step(code);
        if (nr + jr === row && nc + jc === col) {
          basin[j] = nextBasin;
          queue[tail++] = j;
          count++;
        }
      }
    }
    rawAreas.push(count);
    const pct = Math.round(((oi + 1) / outlets.length) * 100);
    if (onProgress) onProgress(pct);
  }

  // 4) 过滤过小盆域 + 重新编号
  const keep: number[] = [];
  for (let b = 1; b <= nextBasin; b++) {
    if (rawAreas[b - 1] >= minCells && rawAreas[b - 1] > 0) keep.push(b);
  }
  const remap = new Int32Array(nextBasin + 1);
  keep.forEach((oldId, idx) => {
    remap[oldId] = idx + 1;
  });
  if (keep.length !== nextBasin) {
    for (let i = 0; i < n; i++) {
      const id = basin[i];
      if (id > 0) basin[i] = remap[id];
    }
  }

  const areas = keep.map((oldId) => rawAreas[oldId - 1]);
  const finalCount = keep.length;
  const rowCounts = basinRowCounts(grid, basin, finalCount);
  const areaKm2: number[] = [];
  let totalAreaKm2 = 0;
  for (let b = 1; b <= finalCount; b++) {
    const km2 = areaKm2OfRowCounts(grid, rowCounts[b]);
    areaKm2.push(km2);
    totalAreaKm2 += km2;
  }

  if (onProgress) onProgress(100);

  return {
    basin,
    basinCount: finalCount,
    outlet: null,
    areas,
    areaKm2,
    totalAreaKm2,
    outletCount: outlets.length,
  };
}

function emptyResult(n: number): WatershedResult {
  return {
    basin: new Int32Array(n),
    basinCount: 0,
    outlet: null,
    areas: [],
    areaKm2: [],
    totalAreaKm2: 0,
    outletCount: 0,
  };
}
