/**
 * 通用等值线生成器
 * 支持任意数值栅格数据（DEM、降水、温度等）
 * 
 * 核心原则：
 * 1. 不影响现有 DEM 等高线功能
 * 2. 作为独立模块新增
 * 3. 先实现基础版本，不含平滑简化等高级功能
 */

import type { DEMData } from '../types';
import type { InterpolationResult } from '../types';
import type { RasterGrid } from '../types/raster';
import { buildStats } from './raster/rasterGrid';

// ============= 通用类型定义 =============

/**
 * 通用栅格数据接口
 * 统一 DEMData 和 InterpolationResult 的数据结构
 */
export interface GenericRasterData {
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  data: number[][]; // 数据矩阵，height × width
  noDataValue: number; // 无数据值
  minValue: number;
  maxValue: number;
  cellSize: { x: number; y: number }; // 像素分辨率（度/像素）
}

/**
 * 等值线生成选项
 */
export interface IsolineOptions {
  interval: number; // 等值线间隔
  fieldName: string; // 字段名，如 'elevation'、'precipitation'
  unit?: string; // 单位，如 'm'、'mm'
}

// ============= 适配器函数 =============

/**
 * 将 DEMData 转换为通用栅格数据格式
 * @param dem DEM 数据
 * @returns 通用栅格数据
 */
export function adaptDEMToGeneric(dem: DEMData): GenericRasterData {
  return {
    width: dem.width,
    height: dem.height,
    bbox: dem.bbox,
    data: dem.elevations,
    noDataValue: dem.noDataValue,
    minValue: dem.stats.min,
    maxValue: dem.stats.max,
    cellSize: dem.cellSize,
  };
}

/**
 * 将降水插值结果转换为通用栅格数据格式
 * @param precip 降水插值结果
 * @returns 通用栅格数据
 */
export function adaptPrecipToGeneric(precip: InterpolationResult): GenericRasterData {
  // 参数验证
  if (precip.width <= 1 || precip.height <= 1) {
    throw new Error('栅格数据尺寸无效：宽度和高度必须大于1');
  }
  
  const [west, south, east, north] = precip.bbox;
  const dx = (east - west) / (precip.width - 1);
  const dy = (north - south) / (precip.height - 1);
  
  return {
    width: precip.width,
    height: precip.height,
    bbox: precip.bbox,
    data: precip.data,
    noDataValue: NaN, // 降水插值使用 NaN 作为无数据值
    minValue: precip.minValue,
    maxValue: precip.maxValue,
    cellSize: { x: dx, y: dy },
  };
}

/**
 * 将统一数值栅格（RasterGrid，Float32 行优先）转换为通用栅格数据
 *
 * 只做逐行数值升位（float32 → number），不改变任何像元值，
 * 因此由 RasterGrid 生成的等值线与该栅格自身语义一致，没有额外量化。
 *
 * @param grid 统一数值栅格
 * @returns 通用栅格数据（number[][]）
 */
export function adaptGridToGeneric(grid: RasterGrid): GenericRasterData {
  if (grid.width <= 1 || grid.height <= 1) {
    throw new Error('栅格数据尺寸无效：宽度和高度必须大于1');
  }

  const stats = buildStats(grid);
  const data: number[][] = new Array(grid.height);
  for (let row = 0; row < grid.height; row++) {
    const line = new Array<number>(grid.width);
    const offset = row * grid.width;
    for (let col = 0; col < grid.width; col++) line[col] = grid.data[offset + col];
    data[row] = line;
  }

  return {
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    data,
    noDataValue: grid.noDataValue,
    minValue: stats.min,
    maxValue: stats.max,
    cellSize: grid.cellSize,
  };
}

// ============= 等值线生成核心函数 =============
//  marched squares 实现已迁入 src/analysis/tools/contour.ts（唯一实现入口 runContour），
//  本模块只保留数据适配（adaptDEMToGeneric / adaptPrecipToGeneric / adaptGridToGeneric）。

