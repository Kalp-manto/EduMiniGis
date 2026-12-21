import type { RasterGrid, RasterOperator } from '../../types/raster';
import { createRaster, isNoData, rowColFromLngLat } from './rasterGrid';
import { isAligned } from './rasterTransform';

/**
 * 栅格引擎 — 栅格代数 / 加权叠加 / 掩膜
 *
 * Multi-Criteria 加权叠加（Y = Σ P_i · X_i）是植物/适宜性分析的核心数学模型，
 * 这里以通用、可扩展的方式实现。
 */

/** 基于基准网格（base）读取某个源网格在该像元处的值（优先直接索引，否则地理采样） */
function cellValueOf(grid: RasterGrid, base: RasterGrid, r: number, c: number): number {
  if (isAligned(grid, base)) return grid.data[r * base.width + c] as number;
  const lng = base.bbox[0] + (c + 0.5) * base.cellSize.x;
  const lat = base.bbox[3] - (r + 0.5) * base.cellSize.y;
  const rc = rowColFromLngLat(grid, lng, lat);
  return rc.valid ? (grid.data[rc.row * grid.width + rc.col] as number) : NaN;
}

/**
 * 多栅格加权叠加：Y_i = Σ w_j · X_j(i)
 * 任一源像元为 NoData 时该像元结果为 NoData。以 grids[0] 的地范/尺寸为基准。
 */
export function weightedSum(
  grids: RasterGrid[],
  weights: number[],
  opts: { name?: string } = {}
): RasterGrid {
  if (!grids.length) throw new Error('至少需要一个栅格');
  if (weights.length !== grids.length) throw new Error('权重数量与栅格数量不一致');
  const base = grids[0]!;
  const out = createRaster({
    width: base.width,
    height: base.height,
    bbox: base.bbox,
    noDataValue: base.noDataValue,
    format: 'weighted-sum',
    name: opts.name ?? '加权叠加',
  });
  const dst = out.data as Float32Array;
  for (let r = 0; r < base.height; r++) {
    for (let c = 0; c < base.width; c++) {
      let sum = 0;
      let ok = true;
      for (let i = 0; i < grids.length; i++) {
        const grid = grids[i]!;
        const v = cellValueOf(grid, base, r, c);
        // 每个输入栅格的 NoData 可能不同，按各自定义判断
        if (isNoData(v, grid.noDataValue)) {
          ok = false;
          break;
        }
        sum += (weights[i] as number) * v;
      }
      dst[r * base.width + c] = ok ? sum : NaN;
    }
  }
  return out;
}

/**
 * 通用栅格代数（逐像元对多栅格应用操作符）。
 * - add: 求和 | subtract: 首栅格减其余 | multiply: 连乘 | divide: 首栅格除以其余连乘
 * - max / min / avg
 * 任一源 NoData → NaN；divide 遇分母为 0 → NaN。
 */
export function rasterAlgebra(
  grids: RasterGrid[],
  op: RasterOperator,
  opts: { name?: string } = {}
): RasterGrid {
  if (!grids.length) throw new Error('至少需要一个栅格');
  const base = grids[0]!;
  const out = createRaster({
    width: base.width,
    height: base.height,
    bbox: base.bbox,
    noDataValue: base.noDataValue,
    format: `algebra:${op}`,
    name: opts.name ?? `代数运算(${op})`,
  });
  const dst = out.data as Float32Array;
  for (let r = 0; r < base.height; r++) {
    for (let c = 0; c < base.width; c++) {
      const vals: number[] = [];
      let ok = true;
      for (let i = 0; i < grids.length; i++) {
        const grid = grids[i]!;
        const v = cellValueOf(grid, base, r, c);
        // 每个输入栅格的 NoData 可能不同，按各自定义判断
        if (isNoData(v, grid.noDataValue)) {
          ok = false;
          break;
        }
        vals.push(v);
      }
      let result = NaN;
      if (ok && vals.length) {
        if (op === 'add') result = vals.reduce((a, b) => a + b, 0);
        else if (op === 'subtract') result = vals.reduce((a, b) => a - b);
        else if (op === 'multiply') result = vals.reduce((a, b) => a * b, 1);
        else if (op === 'divide') {
          const denom = vals.slice(1).reduce((a, b) => a * b, 1);
          result = denom === 0 ? NaN : vals[0]! / denom;
        } else if (op === 'max') result = Math.max(...vals);
        else if (op === 'min') result = Math.min(...vals);
        else if (op === 'avg') result = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      dst[r * base.width + c] = isNoData(result, base.noDataValue) ? NaN : result;
    }
  }
  return out;
}

/**
 * 掩膜：保留 mask 值落在 [min, max] 范围内的像元（其余置 NoData）。
 * 通过 maskNoData 可选传入自定义 NoData 判断值。
 */
export function applyMask(
  grid: RasterGrid,
  mask: RasterGrid,
  opts: { min?: number; max?: number; name?: string } = {}
): RasterGrid {
  const base = grid;
  const out = createRaster({
    width: base.width,
    height: base.height,
    bbox: base.bbox,
    noDataValue: base.noDataValue,
    format: `mask:${grid.format ?? 'grid'}`,
    name: opts.name ?? '掩膜',
  });
  const dst = out.data as Float32Array;
  const lo = opts.min ?? -Infinity;
  const hi = opts.max ?? Infinity;
  for (let r = 0; r < base.height; r++) {
    for (let c = 0; c < base.width; c++) {
      const src = cellValueOf(base, base, r, c);
      const mv = cellValueOf(mask, base, r, c);
      // NoData 必须按各自栅格的 noDataValue 判断，不能用基准栅格的
      const keep = !isNoData(mv, mask.noDataValue) && mv >= lo && mv <= hi;
      dst[r * base.width + c] = keep && !isNoData(src, base.noDataValue) ? src : NaN;
    }
  }
  return out;
}

/** 双栅格条件选择：mask 满足条件时取 a 值，否则取 b 值。 */
export function conditional(
  mask: RasterGrid,
  a: RasterGrid,
  b: RasterGrid,
  opts: { min?: number; max?: number; name?: string } = {}
): RasterGrid {
  const base = mask;
  const out = createRaster({
    width: base.width,
    height: base.height,
    bbox: base.bbox,
    noDataValue: base.noDataValue,
    format: 'conditional',
    name: opts.name ?? '条件选择',
  });
  const dst = out.data as Float32Array;
  const lo = opts.min ?? -Infinity;
  const hi = opts.max ?? Infinity;
  for (let r = 0; r < base.height; r++) {
    for (let c = 0; c < base.width; c++) {
      const mv = cellValueOf(mask, base, r, c);
      // NoData 必须按 mask 自身的 noDataValue 判断
      const useA = !isNoData(mv, mask.noDataValue) && mv >= lo && mv <= hi;
      dst[r * base.width + c] = useA
        ? cellValueOf(a, base, r, c)
        : cellValueOf(b, base, r, c);
    }
  }
  return out;
}