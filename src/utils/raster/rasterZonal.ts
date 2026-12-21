import type { RasterGrid } from '../../types/raster';
import { buildStats, isNoData } from './rasterGrid';

/**
 * 栅格引擎 — 分区统计 / 分类计数
 */

/** 射线法判断点（lng, lat）是否在闭合环（[[lng,lat],...]）内 */
export function pointInRing(lng: number, lat: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 多边形（含外环 + 可选内环）内判定：在外环内且不在任一内环内 */
export function pointInPolygon(
  lng: number,
  lat: number,
  polygon: Array<Array<[number, number]>>
): boolean {
  if (!polygon.length) return false;
  if (!pointInRing(lng, lat, polygon[0]!)) return false;
  for (let i = 1; i < polygon.length; i++) {
    if (pointInRing(lng, lat, polygon[i]!)) return false;
  }
  return true;
}

export interface ZonalResult {
  min: number;
  max: number;
  mean: number;
  std: number;
  count: number;
  area: number; // 按像元数估算的覆盖像元数
}

/**
 * 多边形包围盒 → 需要扫描的像元窗口（行列闭区间）。
 *
 * 像元中心：lng = west + (c+0.5)*dx，lat = north - (r+0.5)*dy。
 * 窗口外不可能有「中心落在多边形内」的像元（多边形完全在其包围盒内），
 * 因此只扫窗口与全图遍历的统计值逐位一致；窗口四周再外扩 1 像素，
 * 防止浮点除法把贴着包围盒的像元算到窗口外（多算的像元仍走 pointInPolygon 判定）。
 */
export function zonalWindow(
  grid: RasterGrid,
  polygon: Array<Array<[number, number]>>
): { rowStart: number; rowEnd: number; colStart: number; colEnd: number } {
  const full = { rowStart: 0, rowEnd: grid.height - 1, colStart: 0, colEnd: grid.width - 1 };
  const { cellSize } = grid;
  if (!(cellSize.x > 0) || !(cellSize.y > 0)) return full;

  const [west, , , north] = grid.bbox;
  const { clippedBBox } = zonalBounds(grid, polygon);
  const [minLng, minLat, maxLng, maxLat] = clippedBBox;

  const colStart = Math.max(0, Math.ceil((minLng - west) / cellSize.x - 0.5) - 1);
  const colEnd = Math.min(grid.width - 1, Math.floor((maxLng - west) / cellSize.x - 0.5) + 1);
  const rowStart = Math.max(0, Math.ceil((north - maxLat) / cellSize.y - 0.5) - 1);
  const rowEnd = Math.min(grid.height - 1, Math.floor((north - minLat) / cellSize.y - 0.5) + 1);

  if (colStart > colEnd || rowStart > rowEnd) {
    // 包围盒与栅格不相交：没有任何像元可能落在多边形内
    return { rowStart: 0, rowEnd: -1, colStart: 0, colEnd: -1 };
  }
  return { rowStart, rowEnd, colStart, colEnd };
}

/**
 * 分区统计：统计多边形区域内栅格值的 min/max/mean/std/count。
 * 多边形为 GeoJSON 风格坐标环（经纬度）。
 *
 * 先取多边形包围盒（zonalBounds）限定扫描窗口，只遍历可能命中的像元；
 * 求和顺序仍是窗口内 row-major，与全图遍历逐位相同。
 */
export function zonalStats(
  grid: RasterGrid,
  polygon: Array<Array<[number, number]>>
): ZonalResult {
  if (grid.crsVerified === false) {
    throw new Error(
      '分区统计需要可信的地理位置：当前栅格的坐标系是手动指定或待核对的，' +
        '像元中心会按经纬度计算，位置偏移会导致统计到错误区域。' +
        '请先在地图上核对范围并确认坐标系后再执行。',
    );
  }
  const [west, , , north] = grid.bbox;
  const { cellSize } = grid;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sum2 = 0;
  let count = 0;
  const { rowStart, rowEnd, colStart, colEnd } = zonalWindow(grid, polygon);
  for (let r = rowStart; r <= rowEnd; r++) {
    const lat = north - (r + 0.5) * cellSize.y;
    const rowOffset = r * grid.width;
    for (let c = colStart; c <= colEnd; c++) {
      const lng = west + (c + 0.5) * cellSize.x;
      if (!pointInPolygon(lng, lat, polygon)) continue;
      const v = grid.data[rowOffset + c] as number;
      if (isNoData(v, grid.noDataValue)) continue;
      count++;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      sum2 += v * v;
    }
  }
  if (count === 0) {
    return { min: NaN, max: NaN, mean: NaN, std: NaN, count: 0, area: 0 };
  }
  const mean = sum / count;
  const variance = sum2 / count - mean * mean;
  return { min, max, mean, std: variance > 0 ? Math.sqrt(variance) : 0, count, area: count };
}

/** 分区统计：统计多边形及其包围盒内的栅格（返回 box 内的全局计数对比） */
export function zonalBounds(grid: RasterGrid, polygon: Array<Array<[number, number]>>) {
  const [west, south, east, north] = grid.bbox;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const ring of polygon) {
    for (const [lng, lat] of ring) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  const clipsTo = (lng: number) => Math.max(west, Math.min(east, lng));
  const clipt = (lat: number) => Math.max(south, Math.min(north, lat));
  return {
    bbox: [
      Math.min(minLng, maxLng),
      Math.min(minLat, maxLat),
      Math.max(minLng, maxLng),
      Math.max(minLat, maxLat),
    ] as [number, number, number, number],
    clippedBBox: [clipsTo(minLng), clipt(minLat), clipsTo(maxLng), clipt(maxLat)] as [
      number,
      number,
      number,
      number,
    ],
  };
}

/** 分类栅格唯一值频次统计（适用于重分类后的整数分值/土壤类型等） */
export function classifyCount(grid: RasterGrid): Array<{ value: number; count: number }> {
  const map = new Map<number, number>();
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i] as number;
    if (isNoData(v, grid.noDataValue)) continue;
    const k = Math.round(v * 1e6) / 1e6;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => a.value - b.value);
}

/** 统计构建（复用 buildStats）。 */
export { buildStats }; // re-export for convenience in zonal contexts