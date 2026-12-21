/**
 * 矢量数值字段等值线编排（通用等值线入口 · 矢量侧）
 *
 * 关键约束：
 * 1. 不重写 marching squares，也不改动 runContour 的签名；
 *    本模块只做「矢量字段 → 代表点 → IDW 栅格 → runContour」的编排，
 *    等值线抽取仍然唯一走 src/analysis/tools/contour.ts。
 * 2. DEM 面板 / 降水面板 / 任务链执行器 / 智能体现有调用链保持不变。
 * 3. 点要素直接作为站点；线 / 面按质心取代表点（IDW 只接受点），
 *    因此线与面的结果只表达趋势，UI 与指南必须写明这一点。
 */
import * as turf from '@turf/turf';
import type { Feature, Point } from 'geojson';
import type { LineSymbol } from '../../types';
import type { RasterGrid } from '../../types/raster';
import { buildStats } from '../../utils/raster/rasterGrid';
import { suggestIdwCellSize } from '../../utils/spatial/idw';
import type { IdwDiagnostics } from '../../utils/spatial/idw';
import { runIdw } from '../../utils/spatial/idwService';
import { suggestContourInterval } from '../../utils/demRenderer';
import { runContourAsync } from './contourAsync';
import { numericFieldsOf, toFiniteNumber } from './tin';

/** 多字段各自的线色（按字段顺序循环），保证同屏可区分 */
const FIELD_COLORS = [
  '#1d4ed8',
  '#b91c1c',
  '#047857',
  '#7c3aed',
  '#b45309',
  '#0e7490',
  '#be185d',
  '#4d7c0f',
];

/** 矢量等值线的 IDW 默认参数（均为现有实现已有能力，不新增算法参数） */
export const VECTOR_CONTOUR_IDW_DEFAULTS = {
  /** 反距离平方，GIS 通用默认 */
  power: 2,
  /** 不限制搜索半径，与降水面板一致 */
  searchRadiusMeters: 0,
  /** 最近 12 站，沿用 IDW 面板默认 */
  k: 12,
  /** 有站即插值，与改造前一致 */
  minStations: 1,
  /** 25 万像元是现有内存上限 */
  maxCells: 250_000,
  /** 抽线不需要留一法指标，避免逐字段重复计算 */
  crossValidate: false,
} as const;

export interface VectorContourOptions {
  /** 要逐字段生成等值线的数值字段；为空时由调用方先校验 */
  valueFields: string[];
  /** 等值距；省略时按字段值域取 suggestContourInterval */
  interval?: number;
  /** 覆盖 IDW 默认值（智能体/高级调用可传） */
  power?: number;
  searchRadiusMeters?: number;
  k?: number;
  minStations?: number;
  maxCells?: number;
  /** 输出图层名前缀，缺省用「矢量」 */
  layerNamePrefix?: string;
}

export interface FieldContourResult {
  field: string;
  layerName: string;
  features: Feature[];
  interval: number;
  featureCount: number;
  nodeCount: number;
  stationCount: number;
  skippedCount: number;
  gridWidth: number;
  gridHeight: number;
  minValue: number;
  maxValue: number;
  color: string;
  diagnostics: IdwDiagnostics;
}

export interface FieldContourError {
  field: string;
  reason: string;
  fixes: string[];
  /** 建议等值距（能算出来时给出，便于 UI 直接提示） */
  suggestedInterval?: number;
}

export interface VectorContourOutcome {
  ok: boolean;
  results: FieldContourResult[];
  errors: FieldContourError[];
}

/** 取要素代表点：点直接使用，多点展开，线/面取质心 */
function representativePoints(features: Feature[]): Feature<Point>[] {
  const points: Feature<Point>[] = [];
  for (const feature of features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    if (geometry.type === 'Point') {
      points.push(feature as Feature<Point>);
      continue;
    }
    if (geometry.type === 'MultiPoint') {
      for (const coordinates of geometry.coordinates) {
        points.push({
          type: 'Feature',
          properties: feature.properties,
          geometry: { type: 'Point', coordinates },
        });
      }
      continue;
    }
    const center = turf.centroid(feature);
    points.push({
      type: 'Feature',
      properties: feature.properties,
      geometry: center.geometry,
    });
  }
  return points;
}

/** 字段值域（只统计可解析的有限数值） */
export function fieldValueRange(features: Feature[], field: string): { min: number; max: number; count: number } {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (const feature of features) {
    const value = toFiniteNumber((feature.properties ?? {})[field]);
    if (value === undefined) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
    count += 1;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max, count } : { min: NaN, max: NaN, count: 0 };
}

/** 字段默认等值距：沿用 DEM 面板「约 10 条线」的建议规则 */
export function suggestIntervalForField(features: Feature[], field: string): number | null {
  const { min, max, count } = fieldValueRange(features, field);
  if (count < 2 || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  return suggestContourInterval(max - min);
}

/** bbox 外扩 5%，避免插值面在站点处贴边（与插值页签一致） */
function paddedBbox(points: Feature<Point>[]): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const point of points) {
    const [lng, lat] = point.geometry.coordinates;
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const padX = (east - west) * 0.05;
  const padY = (north - south) * 0.05;
  return [west - padX, south - padY, east + padX, north + padY];
}

function lineSymbol(color: string): LineSymbol {
  return {
    type: 'line',
    color,
    width: 1.4,
    opacity: 0.95,
    style: 'solid',
    cap: 'round',
    join: 'round',
  };
}

function gridRange(grid: RasterGrid): { min: number; max: number } {
  const stats = grid.stats ?? buildStats(grid);
  return { min: stats.min, max: stats.max };
}

/**
 * 逐字段从矢量图层生成等值线。
 *
 * 每个字段独立完成：代表点 → IDW → runContour，返回可用于入库的要素与统计。
 * 单个字段失败不阻断其他字段，失败原因写入 errors；全部失败时 ok=false。
 */
export async function runContourFromVectorFields(
  features: Feature[],
  options: VectorContourOptions
): Promise<VectorContourOutcome> {
  const results: FieldContourResult[] = [];
  const errors: FieldContourError[] = [];
  const prefix = options.layerNamePrefix ?? '矢量';
  const samples = representativePoints(features);

  for (let index = 0; index < options.valueFields.length; index++) {
    const field = options.valueFields[index];
    const color = FIELD_COLORS[index % FIELD_COLORS.length];

    const validPoints = samples.filter(
      (point) => toFiniteNumber((point.properties ?? {})[field]) !== undefined
    );
    if (validPoints.length < 3) {
      errors.push({
        field,
        reason: `字段「${field}」只有 ${validPoints.length} 个可参与插值的有效值，至少需要 3 个`,
        fixes: ['换一个数值字段', '补足带数值的要素', '检查该字段是否有空值或文本值'],
      });
      continue;
    }

    const bbox = paddedBbox(validPoints);
    const maxCells = options.maxCells ?? VECTOR_CONTOUR_IDW_DEFAULTS.maxCells;
    const cellSizeMeters = suggestIdwCellSize(bbox, maxCells);

    let grid: RasterGrid;
    let diagnostics: IdwDiagnostics;
    let skippedCount = 0;
    try {
      const idw = await runIdw(validPoints, {
        bbox,
        cellSizeMeters,
        power: options.power ?? VECTOR_CONTOUR_IDW_DEFAULTS.power,
        searchRadiusMeters: options.searchRadiusMeters ?? VECTOR_CONTOUR_IDW_DEFAULTS.searchRadiusMeters,
        k: options.k ?? VECTOR_CONTOUR_IDW_DEFAULTS.k,
        minStations: options.minStations ?? VECTOR_CONTOUR_IDW_DEFAULTS.minStations,
        maxCells,
        crossValidate: VECTOR_CONTOUR_IDW_DEFAULTS.crossValidate,
        valueField: field,
        name: `${prefix}·${field}`,
      });
      grid = idw.grid;
      diagnostics = idw.diagnostics;
      skippedCount = idw.skipped.length;
    } catch (error) {
      errors.push({
        field,
        reason: error instanceof Error ? error.message : String(error),
        fixes: ['把像元上限调大或缩小研究区', '检查字段是否为数值', '减少参与插值的要素数量'],
      });
      continue;
    }

    const { min, max } = gridRange(grid);
    const range = max - min;
    const interval = options.interval ?? suggestContourInterval(range);
    if (!Number.isFinite(interval) || interval <= 0) {
      errors.push({
        field,
        reason: `字段「${field}」值域无效（${min} ~ ${max}），无法确定等值距`,
        fixes: ['换一个取值有差异的字段', '检查字段单位与空值'],
      });
      continue;
    }

    let contour;
    try {
      contour = await runContourAsync(
        { kind: 'grid', grid },
        { intervalMode: 'manual', interval, fieldName: field }
      );
    } catch (error) {
      errors.push({
        field,
        reason: error instanceof Error ? error.message : String(error),
        fixes: ['调整等值距后重试', '检查插值网格是否有效'],
        suggestedInterval: suggestContourInterval(range),
      });
      continue;
    }

    if (contour.features.length === 0) {
      const suggested = suggestContourInterval(range);
      errors.push({
        field,
        reason: `等值距 ${interval} 大于字段值域（${range.toFixed(3)}），没有生成任何等值线`,
        fixes: [`把等值距改为建议值 ${suggested} 后重试`],
        suggestedInterval: suggested,
      });
      continue;
    }

    const symbol = lineSymbol(color);
    for (const feature of contour.features) {
      feature.properties = { ...(feature.properties ?? {}), symbolOverride: symbol };
    }

    results.push({
      field,
      layerName: `${prefix}·${field} 等值线`,
      features: contour.features,
      interval,
      featureCount: contour.features.length,
      nodeCount: contour.nodeCountAfter,
      stationCount: diagnostics.usedStationCount,
      skippedCount,
      gridWidth: grid.width,
      gridHeight: grid.height,
      minValue: min,
      maxValue: max,
      color,
      diagnostics,
    });
  }

  return { ok: results.length > 0, results, errors };
}

/**
 * 可作为等值线输入的数值字段：
 * 在 numericFieldsOf 基础上排除标识/标志类字段（adcode、id、has_data 等），
 * 否则会生成「行政区代码等值线」这类无意义图层。
 */
const NON_MEASURE_FIELDS = new Set([
  'adcode',
  'id',
  'fid',
  'gid',
  'objectid',
  'osm_id',
  'code',
  'has_data',
  // 等值线折线自带的层级序号（不是量测值，避免对等高线图层再生成「层级等值线」）
  'levelindex',
]);

export function contourFieldCandidates(features: Feature[]): string[] {
  return numericFieldsOf(features).filter(
    (field) => !NON_MEASURE_FIELDS.has(field.toLowerCase())
  );
}
