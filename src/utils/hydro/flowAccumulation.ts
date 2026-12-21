/**
 * 汇流累计（Flow Accumulation）
 *
 * 按高程降序（拓扑序）遍历像元，将每个像元的累计值累加到其 D8 下游。
 * 输出为汇入该像元（含自身）的像元数。
 */

import type { HydroGrid } from './hydroCore';
import { d8Step } from './hydroCore';

export interface FlowAccumulationResult {
  /** 汇流累计栅格（像元数，≥1） */
  accumulation: Uint32Array;
  /** 最大累计值（≈流域面积上限） */
  maxAccumulation: number;
}

/**
 * @param filled 填洼后高程（用于拓扑排序）
 * @param direction D8 流向
 */
export function flowAccumulation(
  grid: HydroGrid,
  filled: Float32Array,
  direction: Uint8Array,
  onProgress?: (percent: number) => void
): FlowAccumulationResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const accumulation = new Uint32Array(n).fill(1);

  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  // 1) 有效像元索引按高程降序排序
  const valid: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!isNoData(filled[i])) valid.push(i);
  }
  valid.sort((a, b) => filled[b] - filled[a]);

  // 2) 降序遍历：上游先结算，把累计值推给下游
  let maxAccumulation = 0;
  let lastPct = -1;
  for (let k = 0; k < valid.length; k++) {
    const i = valid[k];
    const acc = accumulation[i];
    if (acc > maxAccumulation) maxAccumulation = acc;

    const code = direction[i];
    if (code === 0) continue;
    const row = (i / cols) | 0;
    const col = i - row * cols;
    const [dr, dc] = d8Step(code);
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue; // 流出边界
    const j = nr * cols + nc;
    if (!isNoData(filled[j])) {
      accumulation[j] += acc;
    }

    const pct = ((k / valid.length) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  }
  if (onProgress) onProgress(100);

  return { accumulation, maxAccumulation };
}
