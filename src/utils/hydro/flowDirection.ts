/**
 * D8 流向（Flow Direction）
 *
 * 最陡下降法：对每个像元在 8 邻域中寻找 (dz / dist) 最大的下降方向。
 * 输出 ESRI 编码：1=E 2=SE 4=S 8=SW 16=W 32=NW 64=N 128=NE，0 = 无流向（内部汇点）。
 *
 * 边界处理（P0-1 修复）：
 * - 只有「格内 8 邻域没有任何真实下坡」时，才把出界 / NoData 方向当作边界出口；
 * - 出界方向不再用 slope=|z|/dist 伪造坡度，因此不会再压过真实下坡把边界像元全部拉向图外；
 * - 若既无格内下坡、也不邻接边界/NoData，则该像元标记为内部汇点（direction=0）。
 */

import type { HydroGrid } from './hydroCore';
import { D8_DIRS } from './hydroCore';

export interface FlowDirectionResult {
  /** D8 编码栅格（0 = 无流向） */
  direction: Uint8Array;
  /** 无法确定流向的像元数（内部汇点，理论上 ε 填洼后应为 0） */
  undefinedCells: number;
  /** 流向边界的像元数（真实边界汇，含流向 NoData 的像元） */
  edgeOutCells: number;
  /** 边界像元中仍向格内下坡流的像元数（用于说明“不再逼边界朝外流”） */
  edgeInwardCells: number;
  /** 内部像元中因无下坡而流向 NoData 的像元数（NoData 孔洞出口） */
  noDataOutletCells: number;
}

/**
 * @param filled 填洼后高程（若传入原始高程，平坦/洼地处流向可能为 0）
 */
export function flowDirection(
  grid: HydroGrid,
  filled: Float32Array,
  onProgress?: (percent: number) => void
): FlowDirectionResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const direction = new Uint8Array(n);

  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  let undefinedCells = 0;
  let edgeOutCells = 0;
  let edgeInwardCells = 0;
  let noDataOutletCells = 0;
  let lastPct = -1;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      const z = filled[i];
      if (isNoData(z)) continue;

      let bestSlope = 0;
      let bestCode = 0;
      /** 出界 / NoData 方向的候选出口（仅在没有真实下坡时启用） */
      let outCode = 0;
      let outIsNoData = false;

      for (const d of D8_DIRS) {
        const nr = row + d.dr;
        const nc = col + d.dc;

        // 出边界：只记录候选出口，不参与坡度比较
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) {
          if (outCode === 0) outCode = d.code;
          continue;
        }

        const nz = filled[nr * cols + nc];
        if (isNoData(nz)) {
          // NoData 邻居同样只作为候选出口
          if (outCode === 0) {
            outCode = d.code;
            outIsNoData = true;
          }
          continue;
        }

        // 真实下坡：signed 高程差，避免负高程时符号错误
        const dz = z - nz;
        if (dz <= 0) continue;
        const slope = dz / d.dist;
        if (slope > bestSlope) {
          bestSlope = slope;
          bestCode = d.code;
        }
      }

      let code = bestCode;
      if (code === 0 && outCode !== 0) {
        // 无真实下坡且邻接边界/NoData：作为边界汇流出
        code = outCode;
        edgeOutCells++;
        if (outIsNoData) {
          const onEdge = row === 0 || row === rows - 1 || col === 0 || col === cols - 1;
          if (!onEdge) noDataOutletCells++;
        }
      }
      if (code === 0) undefinedCells++;

      direction[i] = code;
    }

    const pct = (((row + 1) / rows) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  }

  // 统计边界像元中仍向格内流（真实下坡）的数量
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const onEdge = row === 0 || row === rows - 1 || col === 0 || col === cols - 1;
      if (!onEdge) continue;
      const i = row * cols + col;
      if (isNoData(filled[i])) continue;
      const code = direction[i];
      if (code === 0) continue;
      const d = D8_DIRS.find((x) => x.code === code);
      if (!d) continue;
      const nr = row + d.dr;
      const nc = col + d.dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !isNoData(filled[nr * cols + nc])) {
        edgeInwardCells++;
      }
    }
  }

  return { direction, undefinedCells, edgeOutCells, edgeInwardCells, noDataOutletCells };
}
