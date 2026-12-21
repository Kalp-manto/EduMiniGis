/**
 * 水文面积/体积换算（按投影平面像元面积）
 *
 * 本项目 DEM 只接受 EPSG:4326（见 rasterCrs），因此以像元中心纬度
 * 做等距圆柱局部投影换算：经向米数随纬度收缩，纬向米数基本恒定。
 * 逐行计算像元面积，避免「像元数 × 名义分辨率」在南北跨度大的栅格上偏大。
 */

import type { HydroGrid } from './hydroCore';

const DEG = Math.PI / 180;

/** 手动指定坐标系的数据在核对位置前不允许做米制面积/体积换算 */
function assertCrsVerified(grid: HydroGrid, what: string): void {
  if (grid.crsVerified === false) {
    throw new Error(
      `${what}需要可信的地理位置：当前 DEM 的坐标系是手动指定或待核对的，` +
        '直接按经纬度换米可能算错。请先在地图上核对范围并确认坐标系后再执行。',
    );
  }
}

/** 像元中心纬度（度），row 为 0-based */
export function rowLatitude(grid: HydroGrid, row: number): number {
  return grid.bbox[3] - (row + 0.5) * Math.abs(grid.cellSizeY);
}

/** 该纬度处 1° 经度对应的米数 */
export function metersPerDegLon(latDeg: number): number {
  const phi = latDeg * DEG;
  return 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
}

/** 该纬度处 1° 纬度对应的米数 */
export function metersPerDegLat(latDeg: number): number {
  const phi = latDeg * DEG;
  return 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi) - 0.0023 * Math.cos(6 * phi);
}

/** 第 row 行单个像元的面积（m²） */
export function rowCellAreaM2(grid: HydroGrid, row: number): number {
  assertCrsVerified(grid, '水文面积/体积');
  const lat = rowLatitude(grid, row);
  const w = Math.abs(grid.cellSizeX) * metersPerDegLon(lat);
  const h = Math.abs(grid.cellSizeY) * metersPerDegLat(lat);
  return Math.abs(w * h);
}

/** 中间纬度处的像元面积（m²），用于阈值换算等不需要逐行精度的场合 */
export function meanCellAreaM2(grid: HydroGrid): number {
  const midRow = (grid.rows - 1) / 2;
  return rowCellAreaM2(grid, midRow);
}

/** 像元面积 km²（中间纬度） */
export function meanCellAreaKm2(grid: HydroGrid): number {
  return meanCellAreaM2(grid) / 1_000_000;
}

/** 按行累加像元计数得到面积（km²） */
export function areaKm2OfRowCounts(grid: HydroGrid, rowCounts: ArrayLike<number>): number {
  let m2 = 0;
  for (let row = 0; row < grid.rows; row++) {
    const c = rowCounts[row] ?? 0;
    if (c) m2 += c * rowCellAreaM2(grid, row);
  }
  return m2 / 1_000_000;
}

/** 统计每个 basin id 的逐行像元数（用于精确面积） */
export function basinRowCounts(grid: HydroGrid, basin: Int32Array, basinCount: number): number[][] {
  const counts: number[][] = Array.from({ length: basinCount + 1 }, () => new Array(grid.rows).fill(0));
  for (let row = 0; row < grid.rows; row++) {
    const base = row * grid.cols;
    for (let col = 0; col < grid.cols; col++) {
      const id = basin[base + col];
      if (id > 0 && id <= basinCount) counts[id][row]++;
    }
  }
  return counts;
}
