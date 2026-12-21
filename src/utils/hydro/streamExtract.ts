/**
 * 河网提取（Stream Network / Stream Link）
 *
 * 按汇流累计阈值二值化提取河网，并用 Stream Link 把连续河段编号，
 * 供矢量化（每段一条折线）与河网分析使用。
 */

import type { HydroGrid } from './hydroCore';
import { d8Step } from './hydroCore';

export interface StreamExtractResult {
  /** 河网二值栅格（1 = 河流像元） */
  stream: Uint8Array;
  /** 河段编号栅格（0 = 非河网；≥1 为河段 id） */
  streamLink: Int32Array;
  /** 河段数量 */
  segmentCount: number;
  /** 河网像元数 */
  streamCells: number;
}

/**
 * @param direction D8 流向
 * @param accumulation 汇流累计
 * @param threshold 阈值（像元数），累计 ≥ 阈值 判定为河流
 */
export function streamExtract(
  grid: HydroGrid,
  filled: Float32Array,
  direction: Uint8Array,
  accumulation: Uint32Array,
  threshold: number,
  onProgress?: (percent: number) => void
): StreamExtractResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const stream = new Uint8Array(n);
  const streamLink = new Int32Array(n);

  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  let streamCells = 0;
  for (let i = 0; i < n; i++) {
    if (!isNoData(filled[i]) && accumulation[i] >= threshold) {
      stream[i] = 1;
      streamCells++;
    }
  }

  // Stream Link：按高程降序（上游→下游）编号。
  // 上游河网邻居恰好 1 个 → 继承其 link；否则（源头/汇流点）开新段。
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    if (stream[i]) order.push(i);
  }
  order.sort((a, b) => filled[b] - filled[a]);

  let nextLink = 0;
  let lastPct = -1;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    const row = (i / cols) | 0;
    const col = i - row * cols;

    // 统计上游河网邻居（邻居 j 的流向指向 i）
    let upstreamCount = 0;
    let upstreamLink = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = row + dr;
        const nc = col + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const j = nr * cols + nc;
        if (!stream[j]) continue;
        const code = direction[j];
        if (code === 0) continue;
        const [sjr, sjc] = d8Step(code);
        if (nr + sjr === row && nc + sjc === col) {
          upstreamCount++;
          if (streamLink[j] > 0) upstreamLink = streamLink[j];
        }
      }
    }

    if (upstreamCount === 1 && upstreamLink > 0) {
      streamLink[i] = upstreamLink;
    } else {
      nextLink++;
      streamLink[i] = nextLink;
    }

    const pct = ((k / order.length) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  }

  return { stream, streamLink, segmentCount: nextLink, streamCells };
}
