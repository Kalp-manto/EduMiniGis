/**
 * 通用栅格装配（批次 2 · 第 2 项）
 *
 * 背景（代码级结论）：alignTo / weightedSum / applyMask 三个算法本身**已经是单份实现**
 * （rasterTransform.ts L226、rasterAlgebra.ts L25 / L120），不存在第二份算法。
 * 真正重复的是包在它们外面的「装配」：谁对齐到谁、掩膜地图怎么建、掩膜区间怎么给、
 * 掩膜前后的有效像元怎么统计。本模块只把这些装配收口，算法仍原样调用旧实现。
 *
 * 本模块不重写任何遍历逻辑，全部直接转调：
 *   runOverlay → weightedSum
 *   runMask    → applyMask
 *   buildLanduseMaskGrid → alignTo + remapByClass（合并原有 3 份同构装配）
 *
 * 数值语义锁死点（改动即回归）：
 *   1. buildLanduseMaskGrid 的保留码集合统一为 `keepCodes ?? MASK_KEEP_CODES`，
 *      有 / 无 categories 两个分支必须一致（D1 修复，2026-11-12）；
 *      有 categories 时再叠加 MASK_EXCLUDED_CLASSES 的按名排除。
 *   2. buildLanduseMaskGrid 的命名固定为 `${layer.name}（掩膜二值）`、elseValue 固定 0。
 *   3. 掩膜区间与结果命名仍由调用方传入，本模块不补默认文案。
 */

import type { Layer } from '../../types';
import type { RasterGrid } from '../../types/raster';
import type { AnalysisToolKey } from '../analysisGuides';
import { alignTo } from '../../utils/raster/rasterTransform';
import { applyMask, weightedSum } from '../../utils/raster/rasterAlgebra';
import { remapByClass } from '../../utils/raster/rasterReclass';
import { MASK_EXCLUDED_CLASSES, MASK_KEEP_CODES } from '../../utils/plantTemplates';

export interface RasterAssemblyOptions {
  name?: string;
  /** 结果卡归属，由调用方传入；工具内部不猜，保证历史 / 学习系统分类不变 */
  cardTool?: AnalysisToolKey;
}

/** 加权叠加（直接转调 weightedSum） */
export function runOverlay(
  grids: RasterGrid[],
  weights: number[],
  options: RasterAssemblyOptions = {}
): RasterGrid {
  return weightedSum(grids, weights, options.name ? { name: options.name } : {});
}

/** 掩膜（直接转调 applyMask） */
export function runMask(
  grid: RasterGrid,
  mask: RasterGrid,
  options: { min?: number; max?: number; name?: string; cardTool?: AnalysisToolKey } = {}
): RasterGrid {
  return applyMask(grid, mask, options);
}

export interface LanduseMaskOptions {
  /** 保留码值集合；不传时用 MASK_KEEP_CODES。有 / 无 categories 两个分支都生效 */
  keepCodes?: readonly number[];
  /** 额外剔除的类别名；不传时用 MASK_EXCLUDED_CLASSES（仅在有 categories 时可判定） */
  excludedNames?: readonly string[];
}

/**
 * 土地利用类别栅格 → 二值掩膜（1 保留 / 0 剔除）。
 *
 * 原三份同构装配：
 *   PlantAnalysisPanel.buildLanduseMask（L151-166）
 *   plantSuitabilityService.buildLanduseMask（L117-132）
 *   App.tsx raster-mask 分支内联（L1470-1482，多一个 slots.maskKeepCodes 覆盖）
 * 三者合并为此函数；App 的覆盖通过 keepCodes 传入。
 */
export function buildLanduseMaskGrid(
  layer: Layer,
  target: RasterGrid,
  options: LanduseMaskOptions = {}
): RasterGrid | null {
  if (!layer.rasterData) return null;
  const aligned = alignTo(target, layer.rasterData);
  const keep = new Set(options.keepCodes ?? MASK_KEEP_CODES);
  const excluded = new Set(options.excludedNames ?? MASK_EXCLUDED_CLASSES);
  const map: Record<number, number> = {};
  const cats = layer.categories ?? [];
  if (cats.length) {
    for (const c of cats) {
      map[c.code] = keep.has(c.code) && !excluded.has(c.name) ? 1 : 0;
    }
  } else {
    // D1 修复：无类别表时同样服从调用方的 keepCodes，不再固定回落常量表
    for (const code of keep) map[code] = 1;
  }
  return remapByClass(aligned, map, { elseValue: 0, name: `${layer.name}（掩膜二值）` });
}


