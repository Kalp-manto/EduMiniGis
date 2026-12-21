import type { DEMData } from '../../types';
import type { RasterGrid, RasterStats, RasterHistogram, RasterCellSize } from '../../types/raster';

/**
 * 数值栅格引擎 — 核心：构建 / 坐标映射 / 像元访问 / 统计 / 直方图
 * 所有函数为纯函数，可在 Web Worker 内安全调用。
 */

/** 判断是否为 NoData（NaN 或等于 noDataValue） */
export const isNoData = (v: number, noDataValue: number): boolean => {
  if (Number.isNaN(v)) return true;
  if (noDataValue !== undefined && v === noDataValue) return true;
  return false;
};

/**
 * 根据 bbox 与维度计算像元分辨率（度/像元）
 *
 * 约定：bbox 是栅格外边框（与 GeoTIFF / DEM 链路一致），
 * 因此真实像元尺寸 = 跨度 / 像元数，而不是 跨度 / (像元数-1)。
 * 除数少 1 会让 1529×1206 的网格单位像元面积偏大 0.13%，
 * 且裁剪/缩放产生的子网格会层层累积偏移。
 */
export function cellSizeFrom(width: number, height: number, bbox: [number, number, number, number]): RasterCellSize {
  const [west, south, east, north] = bbox;
  return {
    x: width > 0 ? (east - west) / width : 0,
    y: height > 0 ? (north - south) / height : 0,
  };
}

/** 由元数据新建空白栅格 */
export function createRaster(opts: {
  width: number;
  height: number;
  bbox: [number, number, number, number];
  noDataValue?: number;
  fill?: number;
  format?: string;
  name?: string;
}): RasterGrid {
  const { width, height, bbox, noDataValue = NaN, fill = NaN, format, name } = opts;
  const data = new Float32Array(width * height);
  if (Number.isFinite(fill)) data.fill(fill);
  return {
    data,
    width,
    height,
    bbox,
    cellSize: cellSizeFrom(width, height, bbox),
    noDataValue,
    format,
    name,
  };
}

/** 从二维数值矩阵（number[][], 行优先）构建 Float32 栅格 */
export function gridFrom2DArray(
  matrix: number[][],
  opts: {
    bbox: [number, number, number, number];
    noDataValue?: number;
    format?: string;
    name?: string;
  }
): RasterGrid {
  const height = matrix.length;
  if (height === 0) throw new Error('矩阵不能为空');
  const width = matrix[0].length;
  const data = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const r = matrix[row];
    for (let col = 0; col < width; col++) {
      data[row * width + col] = r[col] as number;
    }
  }
  return {
    data,
    width,
    height,
    bbox: opts.bbox,
    cellSize: cellSizeFrom(width, height, opts.bbox),
    noDataValue: opts.noDataValue ?? NaN,
    format: opts.format,
    name: opts.name,
  };
}

/**
 * 桥接 DEM → RasterGrid（不迁移 DEM 链路，供统一分析临时取用）。
 * 返回的网格与 DEM 共享同一份数组的拷贝（原样复制，避免改动源数据）。
 */
export function gridFromDEM(dem: DEMData, name?: string): RasterGrid {
  const grid = gridFrom2DArray(dem.elevations, {
    bbox: dem.bbox,
    noDataValue: dem.noDataValue,
    format: `dem:${dem.format}`,
    name: name ?? dem.format,
  });
  if (dem.importMeta) grid.importMeta = dem.importMeta;
  return grid;
}

/** 从任意数值型数组（Float32/Uint32/Uint16/Uint8/Int32…）构建 Float32 栅格 */
export function gridFromTypedArray(
  data: ArrayLike<number>,
  meta: {
    width: number;
    height: number;
    bbox: [number, number, number, number];
    noDataValue?: number;
    format?: string;
    name?: string;
  }
): RasterGrid {
  const f32 = Float32Array.from(data);
  return {
    data: f32,
    width: meta.width,
    height: meta.height,
    bbox: meta.bbox,
    cellSize: cellSizeFrom(meta.width, meta.height, meta.bbox),
    noDataValue: meta.noDataValue ?? NaN,
    format: meta.format,
    name: meta.name,
  };
}

/** 栅格内行列是否有效 */
export const isInside = (grid: RasterGrid, row: number, col: number): boolean =>
  row >= 0 && row < grid.height && col >= 0 && col < grid.width;

/** 经纬度 → 行列（命中像元，越界返回 -1 表示无效） */
export function rowColFromLngLat(
  grid: RasterGrid,
  lng: number,
  lat: number
): { row: number; col: number; valid: boolean } {
  const [west, south, east, north] = grid.bbox;
  const dx = grid.cellSize.x;
  const dy = grid.cellSize.y;
  if (!(dx > 0) || !(dy > 0)) return { row: -1, col: -1, valid: false };
  // bbox 是外边框，像元按 [i*dx, (i+1)*dx) 半开区间划分；
  // 东/北边界恰好落在最后一个像元上，用 min 收敛避免越界。
  const col = Math.min(grid.width - 1, Math.max(0, Math.floor((lng - west) / dx)));
  const row = Math.min(grid.height - 1, Math.max(0, Math.floor((north - lat) / dy)));
  if (lng < west || lng > east || lat < south || lat > north) {
    return { row: -1, col: -1, valid: false };
  }
  return { row, col, valid: true };
}

/** 行列 → 经纬度（像元中心） */
export function lngLatFromRowCol(
  grid: RasterGrid,
  row: number,
  col: number
): { lng: number; lat: number; valid: boolean } {
  if (!isInside(grid, row, col)) return { lng: 0, lat: 0, valid: false };
  const [west, , , north] = grid.bbox;
  const lng = west + (col + 0.5) * grid.cellSize.x;
  const lat = north - (row + 0.5) * grid.cellSize.y;
  return { lng, lat, valid: true };
}

/** 读取指定行列像元值（越界返回 NaN） */
export function getCell(grid: RasterGrid, row: number, col: number): number {
  if (!isInside(grid, row, col)) return NaN;
  return grid.data[row * grid.width + col] as number;
}

/** 读取同网格的一维数组指定像元值 */
export function getCellIndexed(grid: RasterGrid, index: number): number {
  return grid.data[index] as number;
}

/**
 * 经纬度点查值（最近像元）。返回 { value, row, col, valid, noData }。
 * value 取原始值；stat 由 buildStats 提供（可选，避免重复求值）。
 */
export function sampleValue(
  grid: RasterGrid,
  lng: number,
  lat: number
): { value: number; row: number; col: number; valid: boolean; noData: boolean } {
  const rc = rowColFromLngLat(grid, lng, lat);
  if (!rc.valid) return { value: NaN, row: -1, col: -1, valid: false, noData: true };
  const value = getCell(grid, rc.row, rc.col);
  return { value, row: rc.row, col: rc.col, valid: true, noData: isNoData(value, grid.noDataValue) };
}

/** 计算栅格基础统计（全量遍历，结果带缓存） */
export function buildStats(grid: RasterGrid): RasterStats {
  if (grid.stats) return grid.stats;
  const { data, noDataValue } = grid;
  const n = data.length;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sum2 = 0;
  let validCount = 0;
  let missingCount = 0;
  const valid: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) {
      missingCount++;
      continue;
    }
    validCount++;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sum2 += v * v;
    valid.push(v);
  }
  const mean = validCount > 0 ? sum / validCount : NaN;
  const variance = validCount > 0 ? sum2 / validCount - mean * mean : NaN;
  const std = variance > 0 ? Math.sqrt(variance) : 0;
  let median = NaN;
  if (validCount > 0) {
    valid.sort((a, b) => a - b);
    const mid = valid.length >> 1;
    median = valid.length % 2 === 0 ? (valid[mid]! + valid[mid - 1]!) / 2 : valid[mid]!;
  }
  const stats: RasterStats = {
    min: validCount ? min : NaN,
    max: validCount ? max : NaN,
    mean,
    median,
    std,
    validCount,
    missingCount,
  };
  grid.stats = stats;
  return stats;
}

/** 直方图：把有效值线性划分为 bins 个区间 */
export function histogram(grid: RasterGrid, bins = 32): RasterHistogram {
  const st = buildStats(grid);
  const edges: number[] = [];
  const counts: number[] = new Array(bins).fill(0) as number[];
  let total = 0;
  if (st.validCount === 0 || st.min === st.max) {
    for (let i = 0; i <= bins; i++) edges.push(st.min);
    return { counts, edges, bins, total };
  }
  const step = (st.max - st.min) / bins;
  for (let i = 0; i <= bins; i++) edges.push(st.min + i * step);
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i] as number;
    if (isNoData(v, grid.noDataValue)) continue;
    let b = Math.floor((v - st.min) / step);
    if (b >= bins) b = bins - 1;
    counts[b] = (counts[b] as number) + 1;
    total++;
  }
  return { counts, edges, bins, total };
}

/** 抽样统计（用于超大栅格预览时快速估算，全量统计见 buildStats） */
export function estimateStats(grid: RasterGrid, sampleMax = 100_000): RasterStats {
  const { data, noDataValue } = grid;
  const n = data.length;
  if (n <= sampleMax) return buildStats(grid);
  const stride = Math.max(1, Math.floor(n / sampleMax));
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sum2 = 0;
  let validCount = 0;
  for (let i = 0; i < n; i += stride) {
    const v = data[i] as number;
    if (isNoData(v, noDataValue)) continue;
    validCount++;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sum2 += v * v;
  }
  const mean = validCount > 0 ? sum / validCount : NaN;
  const variance = validCount > 0 ? sum2 / validCount - mean * mean : NaN;
  return {
    min: validCount ? min : NaN,
    max: validCount ? max : NaN,
    mean,
    median: mean,
    std: variance > 0 ? Math.sqrt(variance) : 0,
    validCount,
    missingCount: n - validCount,
  };
}

/** 栅格尺寸摘要 */
export const gridSizeOf = (grid: RasterGrid): string => `${grid.width} × ${grid.height} 像元`;