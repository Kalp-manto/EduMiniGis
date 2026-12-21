/**
 * 植物生态分析 —— 地形因子栅格生成（模型B）
 *
 * 从 DEM（DEMData）派生 海拔/坡度/坡向 三个数值栅格（RasterGrid，Float32Array 行优先）。
 * - 海拔：直接桥接 DEM 高程（gridFromDEM）。
 * - 坡度：3×3 邻域 Horn 算法（与 demRenderer 一致，含纬度 cos 修正、度→米换算）。
 * - 坡向：3×3 Horn 方向（度，正北=0，顺时针 0~360；平坦返回 -1），
 *         统一调用 terrain/aspect.ts 的 ESRI 标准实现，与 demRenderer 共用同一函数。
 */
import type { DEMData } from '../types';
import type { RasterGrid } from '../types/raster';
import { gridFromDEM, isNoData } from './raster/rasterGrid';
import { ASPECT_FLAT, aspectFromGradients } from './terrain/aspect';

/**
 * 手动指定坐标系 / 待核对的数据在核对位置前不允许做坡度/坡向。
 * 这类数据的 cellSize 单位未必是度，直接套 cos(lat) 换算会把结果放大 10⁵ 倍且看不出来。
 */
function assertMetricCrsVerified(verified: boolean | undefined, what: string): void {
  if (verified === false) {
    throw new Error(
      `${what}需要可信的地理位置：当前 DEM 的坐标系是手动指定或待核对的，` +
        '坡度/坡向会按经纬度换算，位置或单位不符时结果会明显偏大/偏小。' +
        '请先在地图上核对范围并确认坐标系后再计算。',
    );
  }
}

/** 由 DEM 生成海拔栅格（等价于 DEM 高程桥接） */
export function elevationRasterFromDEM(dem: DEMData, name = '海拔'): RasterGrid {
  return gridFromDEM(dem, name);
}

/**
 * 计算坡向（度，正北=0，顺时针 0~360；平坦=-1）。
 * 内部 3×3 Horn：aspect = atan2(dzdx, -dzdy) 变换为正北顺时针。
 */
function computeAspectValue(
  e: number[][],
  row: number,
  col: number,
  noDataValue: number,
  dx: number,
  dy: number
): number {
  const h = e.length;
  const w = e[0].length;
  if (row <= 0 || row >= h - 1 || col <= 0 || col >= w - 1) return -1;
  const vc = e[row][col];
  const get = (r: number, c: number): number =>
    e[r][c] === noDataValue ? vc : e[r][c];
  const a = get(row - 1, col - 1);
  const b = get(row - 1, col);
  const c0 = get(row - 1, col + 1);
  const d = get(row, col - 1);
  const f = get(row, col + 1);
  const g = get(row + 1, col - 1);
  const h0 = get(row + 1, col);
  const i = get(row + 1, col + 1);
  const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
  const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
  return aspectFromGradients(dzdx, dzdy);
}

/** 由 DEM 生成坡度栅格（单位：度） */
export function slopeRasterFromDEM(dem: DEMData, name = '坡度'): RasterGrid {
  assertMetricCrsVerified(dem.crsVerified, '坡度');
  const { width, height, bbox, cellSize, noDataValue, elevations } = dem;
  const data = new Float32Array(width * height);
  const latDeg = (bbox[3] + bbox[1]) / 2; // 中心纬度
  const mX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = 110540;
  const dx = cellSize.x * mX;
  const dy = cellSize.y * mY;
  const h = elevations.length;
  const w = width;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if (row <= 0 || row >= h - 1 || col <= 0 || col >= w - 1) {
        data[idx] = noDataValue;
        continue;
      }
      const vc = elevations[row][col];
      if (vc === noDataValue || Number.isNaN(vc)) {
        data[idx] = noDataValue;
        continue;
      }
      const get = (r: number, c: number): number =>
        elevations[r][c] === noDataValue ? vc : elevations[r][c];
      const a = get(row - 1, col - 1);
      const b = get(row - 1, col);
      const c0 = get(row - 1, col + 1);
      const d = get(row, col - 1);
      const f = get(row, col + 1);
      const g = get(row + 1, col - 1);
      const h0 = get(row + 1, col);
      const i = get(row + 1, col + 1);
      const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
      const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
      data[idx] = (Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * 180) / Math.PI;
    }
  }

  return { data, width, height, bbox, cellSize, noDataValue, format: 'dem-slope', name };
}

/** 由 DEM 生成坡向栅格（单位：度） */
export function aspectRasterFromDEM(dem: DEMData, name = '坡向'): RasterGrid {
  assertMetricCrsVerified(dem.crsVerified, '坡向');
  const { width, height, bbox, cellSize, noDataValue, elevations } = dem;
  const data = new Float32Array(width * height);
  const latDeg = (bbox[3] + bbox[1]) / 2;
  const mX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = 110540;
  const dx = cellSize.x * mX;
  const dy = cellSize.y * mY;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const v = computeAspectValue(elevations, row, col, noDataValue, dx, dy);
      data[idx] = v === -1 ? noDataValue : v;
    }
  }

  return { data, width, height, bbox, cellSize, noDataValue, format: 'dem-aspect', name };
}

/**
 * —— 基于 RasterGrid 的地形因子（供植物生态分析“统一分析网格”使用）——
 *
 * 说明：植物生态分析需求保证所有因子栅格的尺寸 / bbox / 分辨率一致，才能做格栅加权叠加。
 * DEM 全分辨率可达百万像元，气候因子经降采样到统一分析网格后，若地形因子仍用全分辨率，
 * 两者逐像元相加会错位（产生大片 NoData / 残影斑点）。因此这里提供直接吃 RasterGrid 的
 * 坡度 / 坡向版本，与气候因子同网格计算。
 *
 * 关键点：输出栅格的 noDataValue 统一设为 NaN。因为 DEM 的 noDataValue 常为 0，而“坡度=0”
 * 是真实有效值，若沿用 0 会被 isNoData(v,0) 误判成 NoData（导致大面积白色）。
 */

/** 由承载高程的 RasterGrid 派生坡度栅格（度，0~90；NoData/边缘 → NaN） */
export function slopeRasterFromGrid(grid: RasterGrid, name = '坡度'): RasterGrid {
  assertMetricCrsVerified(grid.crsVerified, '坡度');
  const { data, width, height, bbox, cellSize, noDataValue } = grid;
  const out = new Float32Array(width * height);
  const latDeg = (bbox[3] + bbox[1]) / 2; // 中心纬度
  const mX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = 110540;
  const dx = cellSize.x * mX;
  const dy = cellSize.y * mY;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      // 边缘像素使用 3×3 邻域时越界 → NaN
      if (row <= 0 || row >= height - 1 || col <= 0 || col >= width - 1) {
        out[idx] = NaN;
        continue;
      }
      const vc = data[idx] as number;
      if (isNoData(vc, noDataValue)) {
        out[idx] = NaN;
        continue;
      }
      // 邻域遇到 NoData 时以中心值代替（Horn），避免空洞扩散
      const get = (r: number, c: number): number =>
        isNoData(data[r * width + c] as number, noDataValue) ? vc : (data[r * width + c] as number);
      const a = get(row - 1, col - 1);
      const b = get(row - 1, col);
      const c0 = get(row - 1, col + 1);
      const d = get(row, col - 1);
      const f = get(row, col + 1);
      const g = get(row + 1, col - 1);
      const h0 = get(row + 1, col);
      const i = get(row + 1, col + 1);
      const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
      const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
      out[idx] = (Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * 180) / Math.PI;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: 'dem-slope', name };
}

/** 由承载高程的 RasterGrid 派生坡向栅格（度，正北=0 顺时针 0~360；平坦/NoData → NaN） */
export function aspectRasterFromGrid(grid: RasterGrid, name = '坡向'): RasterGrid {
  assertMetricCrsVerified(grid.crsVerified, '坡向');
  const { data, width, height, bbox, cellSize, noDataValue } = grid;
  const out = new Float32Array(width * height);
  const latDeg = (bbox[3] + bbox[1]) / 2;
  const mX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = 110540;
  const dx = cellSize.x * mX;
  const dy = cellSize.y * mY;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if (row <= 0 || row >= height - 1 || col <= 0 || col >= width - 1) {
        out[idx] = NaN;
        continue;
      }
      const vc = data[idx] as number;
      if (isNoData(vc, noDataValue)) {
        out[idx] = NaN;
        continue;
      }
      const get = (r: number, c: number): number =>
        isNoData(data[r * width + c] as number, noDataValue) ? vc : (data[r * width + c] as number);
      const a = get(row - 1, col - 1);
      const b = get(row - 1, col);
      const c0 = get(row - 1, col + 1);
      const d = get(row, col - 1);
      const f = get(row, col + 1);
      const g = get(row + 1, col - 1);
      const h0 = get(row + 1, col);
      const i = get(row + 1, col + 1);
      const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
      const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
      const aspect = aspectFromGradients(dzdx, dzdy);
      out[idx] = aspect === ASPECT_FLAT ? NaN : aspect;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: 'dem-aspect', name };
}