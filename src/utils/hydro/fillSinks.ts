/**
 * 填洼（Fill Sinks）—— Priority-Flood + ε 增量算法（Wang & Liu 2006 / Barnes 2014）
 *
 * 从边界像元向内淹没：保证每个像元都有一个不升高的下游路径到达边界，
 * 从而消除洼地与平坦区（ε 微坡度），为 D8 流向分析提供无洼地表面。
 * 复杂度 O(n log n)，二叉堆实现，无外部依赖。
 */

import type { HydroGrid } from './hydroCore';
import { D8_DIRS } from './hydroCore';

export interface FillSinksResult {
  /** 填洼后高程 */
  filled: Float32Array;
  /** 被填洼的像元数量 */
  filledCells: number;
  /** 总填洼量（高程增量之和，单位与 DEM 一致） */
  totalFillVolume: number;
  /** 最大单点填洼量 */
  maxFillDepth: number;
}

/** 简易二叉最小堆（存像元索引，按 elevations 键值比较） */
class MinHeap {
  private heap: Int32Array;
  private keys: Float32Array;
  private size = 0;

  constructor(capacity: number, private keyOf: Float32Array) {
    this.heap = new Int32Array(capacity);
    this.keys = new Float32Array(capacity);
  }

  push(item: number): void {
    let i = this.size++;
    this.heap[i] = item;
    this.keys[i] = this.keyOf[item];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= this.keys[i]) break;
      this.swap(parent, i);
      i = parent;
    }
  }

  pop(): number {
    const top = this.heap[0];
    this.size--;
    if (this.size > 0) {
      this.heap[0] = this.heap[this.size];
      this.keys[0] = this.keyOf[this.heap[0]];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.size && this.keys[l] < this.keys[smallest]) smallest = l;
        if (r < this.size && this.keys[r] < this.keys[smallest]) smallest = r;
        if (smallest === i) break;
        this.swap(smallest, i);
        i = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    const t = this.heap[a];
    this.heap[a] = this.heap[b];
    this.heap[b] = t;
    const k = this.keys[a];
    this.keys[a] = this.keys[b];
    this.keys[b] = k;
  }

  get length(): number {
    return this.size;
  }
}

/**
 * 执行填洼。
 * @param grid 输入网格（不修改原数据）
 * @param epsilon 微坡度增量；默认按高程范围自动取值（range / 1e6）
 * @param onProgress 进度回调（0-100）
 */
export function fillSinks(
  grid: HydroGrid,
  epsilon?: number,
  onProgress?: (percent: number) => void
): FillSinksResult {
  const { cols, rows, noData, elevations } = grid;
  const n = cols * rows;

  // ε：保证 float32 下相邻像元可比，且不显著改变地表
  let eps = epsilon;
  if (!eps || eps <= 0) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = elevations[i];
      if (v === noData || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = min + 1;
    eps = (max - min) / 1e6;
    if (eps <= 0) eps = 1e-6;
    // float32 精度保护：ε 过小时在高程值上会被舍入吞掉，产生大片等高平地导致流向断裂。
    // 机器精度 ≈ |z| * 2^-23，取 4 倍保证加法后严格递增。
    const floatGuard = Math.max(Math.abs(max), Math.abs(min)) * 4 * 1.19e-7;
    if (eps < floatGuard) eps = floatGuard;
  }

  const filled = new Float32Array(elevations); // 复制
  const closed = new Uint8Array(n);
  const heap = new MinHeap(n, filled);

  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  // 1) 边界像元入堆（含与 NoData 相邻的内陆像元——NoData 视为流出边界）
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      if (isNoData(filled[i])) continue;
      const onEdge =
        row === 0 || row === rows - 1 || col === 0 || col === cols - 1;
      if (onEdge) {
        closed[i] = 1;
        heap.push(i);
        continue;
      }
      // 检查 NoData 邻接
      for (const d of D8_DIRS) {
        const nr = row + d.dr;
        const nc = col + d.dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        if (isNoData(filled[nr * cols + nc])) {
          closed[i] = 1;
          heap.push(i);
          break;
        }
      }
    }
  }

  // 2) Priority-Flood：由低到高淹没
  let processed = 0;
  const total = Math.max(1, n);
  let lastPct = -1;

  while (heap.length > 0) {
    const c = heap.pop();
    const crow = (c / cols) | 0;
    const ccol = c - crow * cols;
    processed++;

    if (onProgress) {
      const pct = ((processed / total) * 100) | 0;
      if (pct !== lastPct) {
        lastPct = pct;
        onProgress(pct);
      }
    }

    for (const d of D8_DIRS) {
      const nr = crow + d.dr;
      const nc = ccol + d.dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const ni = nr * cols + nc;
      if (closed[ni]) continue;
      if (isNoData(filled[ni])) {
        closed[ni] = 1;
        continue;
      }
      // 洼地/平坦：抬升至当前水位 + ε
      if (filled[ni] <= filled[c]) {
        filled[ni] = filled[c] + eps;
      }
      closed[ni] = 1;
      heap.push(ni);
    }
  }

  // 3) 统计
  let filledCells = 0;
  let totalFillVolume = 0;
  let maxFillDepth = 0;
  for (let i = 0; i < n; i++) {
    if (isNoData(filled[i])) continue;
    const diff = filled[i] - elevations[i];
    if (diff > 1e-9) {
      filledCells++;
      totalFillVolume += diff;
      if (diff > maxFillDepth) maxFillDepth = diff;
    }
  }

  return { filled, filledCells, totalFillVolume, maxFillDepth };
}
