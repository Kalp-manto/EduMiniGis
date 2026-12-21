/**
 * 植物因子装配（批次 2 · 第 3 项）
 *
 * 背景（代码级结论）：PlantAnalysisPanel 与 plantSuitabilityService 各自复制了
 * 同一条「对齐 → 重采样 → 标准化」流水线，逐字比对后只有以下差异：
 *   - 面板的 buildRawFactor 用 `if (!key) return null`，服务用三元表达式，语义相同；
 *   - 其余常量（MAX_GRID / CLIMATE_KEY / ELSE_BY_FACTOR / 三个匹配正则）完全一致。
 *
 * 本模块只把这条流水线收口，算法仍原样调用旧实现：
 *   analysisGridFromDem → gridFromDEM + scaleBy（重采样）
 *   buildSoilFactorGrid → alignTo + remapByClass（对齐 + 类别映射）
 *   standardizeFactorGrid → reclassify（按阈值标准化为 1/2/3）
 *
 * 数值语义锁死点（改动即回归）：
 *   1. 分析网格上限仍是 600，缩放比例仍是 MAX_GRID / max(width, height)。
 *   2. 土壤类别映射只接受论文表3明确列出的类别；未列类别保持 NoData，不再默认赋 1。
 *   3. 标准化 elseValue 取 f.fallbackScore ?? ELSE_BY_FACTOR[f.id] ?? 1（C7 坡向“其他”=2）。
 */

import type { DEMData, Layer } from '../../types';
import type { RasterGrid } from '../../types/raster';
import type { PlantFactor, RegionModel } from '../../types/plant';
import { buildStats, gridFromDEM } from '../../utils/raster/rasterGrid';
import { alignTo, scaleBy } from '../../utils/raster/rasterTransform';
import { reclassify, remapByClass } from '../../utils/raster/rasterReclass';
import { buildClimateTrendRaster } from '../../utils/plantClimate';
import { aspectRasterFromGrid, slopeRasterFromGrid } from '../../utils/plantFactors';
import { FACTOR_FALLBACK_SCORES, factorFallbackScore } from '../../utils/plantTemplates';

/** 分析网格最大边长：超大数据 DEM 先降采样到该尺寸再计算，避免卡死 */
export const PLANT_MAX_GRID = 600;

/** C1..C4 指标 => 地区模型回归式 key */
export const CLIMATE_KEY: Record<string, 'temp' | 'precip' | 'sunshine' | 'flowering'> = {
  C1: 'temp',
  C2: 'precip',
  C3: 'sunshine',
  C4: 'flowering',
};

/** 兼容旧测试/调用的兜底表；单一事实来源在 plantTemplates。 */
export const ELSE_BY_FACTOR: Readonly<Record<string, 1 | 2 | 3>> = FACTOR_FALLBACK_SCORES;

/** 类别图层名称关键字：用于自动匹配土壤类型 / 土壤质地 / 土地利用 */
export const SOIL_TYPE_RE = /土壤类型|soil[_-]?type/i;
export const SOIL_TEXTURE_RE = /土壤质地|soil[_-]?texture/i;
export const LANDUSE_RE = /土地利用|土地覆盖|地表覆盖|land[_-]?use|landcover|globeland30/i;

/** 把 DEM 统一到一个可控的分析网格（超限则按最大边等比缩放） */
export function analysisGridFromDem(
  dem: DEMData,
  name: string,
  maxGrid: number = PLANT_MAX_GRID
): RasterGrid {
  const full = gridFromDEM(dem, name);
  const m = Math.max(full.width, full.height);
  if (m <= maxGrid) return full;
  return scaleBy(full, maxGrid / m, { name: `${name}（分析网格）` });
}

/**
 * 分类因子（C8/C9）：把所选类别栅格按「类别名称 → 分值」映射为 1/2/3 栅格。
 * 先 alignTo 到统一分析网格，保证与其它因子逐像元对齐。
 * 只映射论文表3明确列出的类别；未列类别保持 NoData，不能擅自按“不适宜=1”处理。
 */
export function buildSoilFactorGrid(
  f: PlantFactor,
  target: RasterGrid,
  layer: Layer
): RasterGrid | null {
  if (!layer.rasterData) return null;
  const aligned = alignTo(target, layer.rasterData);
  const map: Record<number, number> = {};
  for (const c of layer.categories ?? []) {
    const score = f.classify?.[c.name];
    if (score !== undefined) map[c.code] = score;
  }
  // 未列类别 = 无论文评分依据，保持 NoData；只有论文明确列为不适宜的类别才映射为 1。
  const remapped = remapByClass(aligned, map, {
    elseValue: Number.NaN,
    name: `${f.name}（分级1/2/3）`,
  });
  // 整层没有任何可评分像元（全部未列、源无数据或与 DEM 不重叠）时视同未提供该因子，
  // 由上层按既有“缺因子权重归一化”处理，避免一个空因子让全区都无法评分。
  return buildStats(remapped).validCount > 0 ? remapped : null;
}

/**
 * 计算某因子的原始连续栅格（未分级）。土壤因子由所选类别图层单独构建，这里返回 null。
 */
export function buildRawFactorGrid(
  f: PlantFactor,
  demGrid: RasterGrid,
  region: RegionModel
): RasterGrid | null {
  switch (f.source) {
    case 'climate-regression': {
      const key = CLIMATE_KEY[f.id];
      if (!key) return null;
      return buildClimateTrendRaster(region, key, demGrid);
    }
    case 'dem-elevation':
      return demGrid;
    case 'dem-slope':
      return slopeRasterFromGrid(demGrid, f.name);
    case 'dem-aspect':
      return aspectRasterFromGrid(demGrid, f.name);
    default:
      return null;
  }
}

/** 连续 → 分级（1/2/3；论文坡向“其他=适宜=2”，优先使用因子显式配置） */
export function standardizeFactorGrid(raw: RasterGrid, f: PlantFactor): RasterGrid {
  return reclassify(raw, f.thresholds ?? [], {
    elseValue: factorFallbackScore(f),
  });
}
