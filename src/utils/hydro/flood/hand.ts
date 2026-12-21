/**
 * HAND（Height Above Nearest Drainage，距最近河道的高差）
 *
 * 沿 D8 下游逐级累积「相对下游的高差」，直到最近的河道像元。
 * 物理含义：该像元比它最终汇入的河道水面高出多少米。
 * 淹没模拟用它把「河道水深 d0」转换成每个像元的水面高程基准。
 *
 * 关键约定：
 * - 拓扑排序必须用「填洼后高程 zFill」（ε 填洼保证下游严格更低）；
 * - 河道基准高程 drainElev 用「原始高程 zOrig」，避免填洼导致系统性低估水深；
 * - 无法汇入河网（流向出界/NoData/下游无效）的像元 hand/drainElev 为 NaN，不参与淹没。
 */

import type { HydroGrid } from '../hydroCore';
import { d8Step } from '../hydroCore';
import { rowLatitude, metersPerDegLat, metersPerDegLon } from '../hydroArea';

export interface HandResult {
  /** 距最近河道高差（m），NaN = 不汇入河网 */
  hand: Float32Array;
  /** 汇入河道的基准高程（m，原始 DEM），NaN = 无效 */
  drainElev: Float32Array;
  /** 沿 D8 到河道的平面距离（m），NaN = 无效 */
  flowDist: Float32Array;
  /** 有 HAND 值的像元数 */
  validCells: number;
  /** 河道像元数 */
  streamCells: number;
  /** 有 HAND 值的像元统计（m） */
  minHand: number;
  maxHand: number;
  meanHand: number;
}

/**
 * @param zFill 填洼后高程（仅用于拓扑排序与相对高差）
 * @param zOrig 原始高程（用于河道基准高程，保证水深不被低估）
 * @param direction D8 流向
 * @param streamMask 河道掩膜（1 = 河道）
 */
export function computeHand(
  grid: HydroGrid,
  zFill: Float32Array,
  zOrig: Float32Array,
  direction: Uint8Array,
  streamMask: Uint8Array,
  onProgress?: (percent: number) => void
): HandResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  const hand = new Float32Array(n).fill(Number.NaN);
  const drainElev = new Float32Array(n).fill(Number.NaN);
  const flowDist = new Float32Array(n).fill(Number.NaN);

  // 1) 有效像元按填洼高程升序（下游更低，先算下游）
  const valid: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!isNoData(zFill[i])) valid.push(i);
  }
  valid.sort((a, b) => zFill[a] - zFill[b]);

  // 每行像元的米制步长（东向 / 南向），用于 flowDist
  const stepE = new Float32Array(rows);
  const stepS = new Float32Array(rows);
  const dyM = Math.abs(grid.cellSizeY) * metersPerDegLat(rowLatitude(grid, 0));
  for (let row = 0; row < rows; row++) {
    stepE[row] = Math.abs(grid.cellSizeX) * metersPerDegLon(rowLatitude(grid, row));
    stepS[row] = dyM;
  }

  let streamCells = 0;
  let validCells = 0;
  let minHand = Infinity;
  let maxHand = -Infinity;
  let sumHand = 0;
  let lastPct = -1;

  for (let k = 0; k < valid.length; k++) {
    const i = valid[k];
    const row = (i / cols) | 0;
    const col = i - row * cols;

    if (streamMask[i]) {
      hand[i] = 0;
      drainElev[i] = zOrig[i];
      flowDist[i] = 0;
      streamCells++;
      validCells++;
      if (0 < minHand) minHand = 0;
      if (0 > maxHand) maxHand = 0;
      continue;
    }

    const code = direction[i];
    if (code === 0) continue;
    const [dr, dc] = d8Step(code);
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
    const j = nr * cols + nc;
    if (isNoData(zFill[j])) continue;
    if (!Number.isFinite(drainElev[j])) continue; // 下游也不汇入河网

    const rise = zFill[i] - zFill[j];
    hand[i] = hand[j] + (rise > 0 ? rise : 0);
    drainElev[i] = drainElev[j];
    const dx = dc !== 0 ? stepE[row] : 0;
    const dy = dr !== 0 ? stepS[row] : 0;
    flowDist[i] = flowDist[j] + Math.sqrt(dx * dx + dy * dy);

    validCells++;
    const h = hand[i];
    if (h < minHand) minHand = h;
    if (h > maxHand) maxHand = h;
    sumHand += h;

    const pct = ((k / valid.length) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  }
  if (onProgress) onProgress(100);

  return {
    hand,
    drainElev,
    flowDist,
    validCells,
    streamCells,
    minHand: Number.isFinite(minHand) ? minHand : 0,
    maxHand: Number.isFinite(maxHand) ? maxHand : 0,
    meanHand: validCells > 0 ? sumHand / validCells : 0,
  };
}
