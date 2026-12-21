import type { RasterGrid, ReclassRange } from '../../types/raster';
import { createRaster, isNoData } from './rasterGrid';

/**
 * 栅格引擎 — 单因子重分类（分级赋值）
 *
 * 把连续栅格按预置区间映射为统一的分级分值，是 MCDA 适宜性分析中
 * "单因子标准化"的核心步骤（后续植物区划 Y=ΣP·X 的前置）。
 */

/**
 * 按区间列表重分类：值命中第一个 [min, max) 区间则映射为 score，否则 elseValue。
 * NoData 保持 NoData。
 */
export function reclassify(
  grid: RasterGrid,
  ranges: ReclassRange[],
  opts: { elseValue?: number; name?: string } = {}
): RasterGrid {
  const out = createRaster({
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    fill: opts.elseValue ?? NaN,
    format: `reclass:${grid.format ?? 'grid'}`,
    name: opts.name ?? '重分类',
  });
  const { data, noDataValue, width } = grid;
  const outData = out.data as Float32Array;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) {
      outData[i] = NaN;
      continue;
    }
    let matched = false;
    for (const r of ranges) {
      if (v >= r.min && v < r.max) {
        outData[i] = r.score;
        matched = true;
        break;
      }
    }
    if (!matched) outData[i] = opts.elseValue ?? NaN;
  }
  void width;
  return out;
}

/**
 * 分类栅格 -> 类目分值映射（如土壤类型代号 -> 适宜性分值）。
 * map: { [className]: score }，未命中类目 -> elseValue。
 */
export function remapByClass(
  grid: RasterGrid,
  map: Record<number, number>,
  opts: { elseValue?: number; name?: string } = {}
): RasterGrid {
  const out = createRaster({
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    fill: opts.elseValue ?? NaN,
    format: `remap:${grid.format ?? 'grid'}`,
    name: opts.name ?? '类目重映射',
  });
  const { data, noDataValue } = grid;
  const outData = out.data as Float32Array;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) {
      outData[i] = NaN;
      continue;
    }
    outData[i] = (map[v] as number | undefined) ?? opts.elseValue ?? NaN;
  }
  return out;
}

/** 线性归一化到 [0,1]（NoData 保持 NaN） */
export function normalizeGrid(grid: RasterGrid, opts: { name?: string } = {}): RasterGrid {
  const out = createRaster({
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    format: `norm:${grid.format ?? 'grid'}`,
    name: opts.name ?? '归一化',
  });
  const { data, noDataValue } = grid;
  const outData = out.data as Float32Array;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue) || span === 0) {
      outData[i] = NaN;
      continue;
    }
    outData[i] = (v - min) / span;
  }
  return out;
}

export type ScaleMethod = 'minmax' | 'quantile';

/**
 * 把连续因子标准化到统一分值区间（默认 1–5），供易发性加权叠加使用。
 * - minmax：按全图最小/最大值线性映射（易受极端值影响）；
 * - quantile（默认）：按 2% / 98% 分位截断后线性映射，抑制离群值。
 * 常数栅格统一取 minScore。
 */
export function normalizeToScale(
  grid: RasterGrid,
  minScore = 1,
  maxScore = 5,
  opts: { method?: ScaleMethod; name?: string } = {}
): RasterGrid {
  const method = opts.method ?? 'quantile';
  const out = createRaster({
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    format: `scale:${grid.format ?? 'grid'}`,
    name: opts.name ?? `标准化(${minScore}-${maxScore})`,
  });
  const { data, noDataValue } = grid;
  const outData = out.data as Float32Array;

  // 抽样统计（上限 20 万，避免大栅格排序开销）
  const stride = Math.max(1, Math.floor(data.length / 200000));
  const samples: number[] = [];
  for (let i = 0; i < data.length; i += stride) {
    const v = data[i] as number;
    if (!isNoData(v, noDataValue)) samples.push(v);
  }
  if (!samples.length) return out;

  let lo: number;
  let hi: number;
  if (method === 'minmax') {
    lo = Infinity;
    hi = -Infinity;
    for (const v of samples) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  } else {
    samples.sort((a, b) => a - b);
    lo = samples[Math.floor(samples.length * 0.02)] as number;
    hi = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.98))] as number;
  }
  const span = hi - lo;

  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) continue;
    if (span <= 0) {
      outData[i] = minScore;
      continue;
    }
    const t = Math.min(1, Math.max(0, (v - lo) / span));
    outData[i] = minScore + t * (maxScore - minScore);
  }
  return out;
}