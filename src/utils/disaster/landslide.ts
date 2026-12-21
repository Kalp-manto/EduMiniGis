/**
 * 地质灾害（滑坡）易发性因子与分析模型
 *
 * 与洪水链并列的第二条评估链：把地形、岩性、植被等因子统一标准化到 1–5 分，
 * 按权重加权叠加得到易发性得分，再分级输出等级栅格与结论。
 *
 * 说明：这是「启发式易发性」，不等价于基于历史灾害样本的统计/机器学习模型；
 * 缺少岩性、断层、NDVI、历史灾害点数据时，结论只能作为教学演示。
 */
import type { RasterGrid } from '../../types/raster';
import type { Feature } from 'geojson';
import type { PrecipitationStation } from '../../types';
import { createRaster, isNoData } from '../raster/rasterGrid';
import { remapByClass, normalizeToScale } from '../raster/rasterReclass';
import { runOverlay } from '../../analysis/tools/rasterComposite';
import { idwRaster } from '../spatial/idw';
import type { IdwDiagnostics } from '../spatial/idw';

/** 默认岩性易损性查表（代号 → 1–5 分，分值越高越易失稳） */
export const DEFAULT_LITHOLOGY_VULNERABILITY: Record<number, number> = {
  1: 1, // 花岗岩、玄武岩等硬质岩
  2: 2, // 砂岩、砾岩
  3: 3, // 泥岩、页岩互层
  4: 4, // 千枚岩、片岩等变质软岩
  5: 5, // 松散堆积体、强风化层
};

/** 岩性栅格 → 易损性分值（1–5），未命中类目取 3 */
export function lithologyVulnerability(
  grid: RasterGrid,
  table: Record<number, number> = DEFAULT_LITHOLOGY_VULNERABILITY,
  opts: { elseValue?: number; name?: string } = {}
): RasterGrid {
  return remapByClass(grid, table, {
    elseValue: opts.elseValue ?? 3,
    name: opts.name ?? '岩性易损性',
  });
}

/**
 * NDVI = (NIR - Red) / (NIR + Red)，截断到 [-1, 1]。
 * 两幅栅格需同尺寸；任一为 NoData 或分母为 0 时输出 NaN。
 */
export function ndviRaster(red: RasterGrid, nir: RasterGrid, name = 'NDVI'): RasterGrid {
  if (red.width !== nir.width || red.height !== nir.height) {
    throw new Error('红光与近红外栅格尺寸不一致，无法计算 NDVI');
  }
  const out = createRaster({
    width: red.width,
    height: red.height,
    bbox: red.bbox,
    noDataValue: NaN,
    format: 'ndvi',
    name,
  });
  const dst = out.data as Float32Array;
  for (let i = 0; i < dst.length; i++) {
    const r = red.data[i] as number;
    const n = nir.data[i] as number;
    if (isNoData(r, red.noDataValue) || isNoData(n, nir.noDataValue)) continue;
    const denom = n + r;
    dst[i] = denom === 0 ? Number.NaN : Math.max(-1, Math.min(1, (n - r) / denom));
  }
  return out;
}

export interface SusceptibilityFactor {
  grid: RasterGrid;
  /** 权重（任意正数，内部归一化） */
  weight: number;
  /** 因子名，用于结论文本 */
  label?: string;
}

export interface SusceptibilityOptions {
  /** 分级数，默认 5（极低/低/中/高/极高） */
  levels?: number;
  name?: string;
}

export interface SusceptibilityResult {
  /** 易发性等级栅格（1…levels 的整数） */
  grid: RasterGrid;
  /** 加权叠加的连续得分（1…levels 量纲，取决于输入是否已标准化） */
  scoreGrid: RasterGrid;
  /** 归一化后的权重（与输入顺序一致） */
  weights: number[];
  /** 分级断点（长度 = levels - 1，右开区间上界） */
  breaks: number[];
  /** 等级名称 */
  levelNames: string[];
  /** 未标准化输入的提示（存在 >levels 的值时） */
  normalizedInputs: boolean;
}

const LEVEL_NAMES_5 = ['极低', '低', '中', '高', '极高'];

/**
 * 易发性加权叠加 + 等距分级。
 *
 * 输入因子应先用 `normalizeToScale(grid, 1, 5)` 标准化；若检测到取值超出 1–levels，
 * 说明未标准化，这里会自动补做标准化并置 `normalizedInputs = true`。
 */
export function landslideSusceptibility(
  factors: SusceptibilityFactor[],
  options: SusceptibilityOptions = {}
): SusceptibilityResult {
  if (!factors.length) throw new Error('至少需要一个易发性因子');
  const levels = Math.max(2, Math.floor(options.levels ?? 5));

  for (const f of factors) {
    if (!Number.isFinite(f.weight) || f.weight <= 0) {
      throw new Error(`因子「${f.label ?? '未命名'}」权重必须是正数`);
    }
  }
  const weightSum = factors.reduce((s, f) => s + f.weight, 0);
  const weights = factors.map((f) => f.weight / weightSum);

  // 统一量纲：未标准化（超出 1..levels）的因子补做标准化
  let normalizedInputs = false;
  const grids = factors.map((f) => {
    if (maxOf(f.grid) > levels + 1e-6) {
      normalizedInputs = true;
      return normalizeToScale(f.grid, 1, levels, { name: `${f.label ?? '因子'}标准化` });
    }
    return f.grid;
  });

  const scoreGrid = runOverlay(grids, weights, { name: options.name ?? '易发性得分' });

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < scoreGrid.data.length; i++) {
    const v = scoreGrid.data[i] as number;
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new Error('所有因子均为空，无法计算易发性');
  }

  const step = (max - min) / levels;
  const breaks: number[] = [];
  for (let k = 1; k < levels; k++) breaks.push(min + step * k);

  const out = createRaster({
    width: scoreGrid.width,
    height: scoreGrid.height,
    bbox: scoreGrid.bbox,
    noDataValue: NaN,
    format: 'landslide-susceptibility',
    name: options.name ?? '易发性等级',
  });
  const dst = out.data as Float32Array;
  for (let i = 0; i < dst.length; i++) {
    const v = scoreGrid.data[i] as number;
    if (!Number.isFinite(v)) continue;
    if (step <= 0) {
      dst[i] = Math.ceil(levels / 2);
      continue;
    }
    let level = Math.floor((v - min) / step) + 1;
    if (level > levels) level = levels; // 最大值归入最高级
    dst[i] = level;
  }

  return {
    grid: out,
    scoreGrid,
    weights,
    breaks,
    levelNames: levels === 5 ? LEVEL_NAMES_5 : Array.from({ length: levels }, (_, i) => `第${i + 1}级`),
    normalizedInputs,
  };
}

function maxOf(grid: RasterGrid): number {
  let max = -Infinity;
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i] as number;
    if (!isNoData(v, grid.noDataValue) && v > max) max = v;
  }
  return max;
}

export interface SusceptibilityLevelStat {
  level: number;
  name: string;
  cells: number;
  areaKm2: number;
  ratio: number;
}

export interface SusceptibilitySummary {
  totalAreaKm2: number;
  levels: SusceptibilityLevelStat[];
  /** 高 + 极高易发区面积占比 */
  highRiskRatio: number;
  conclusion: string;
}

/**
 * 易发性等级统计与结论生成（对应洪水链的 buildFloodSummary）。
 * @param levelGrid `landslideSusceptibility().grid`
 */
export function susceptibilitySummary(
  levelGrid: RasterGrid,
  opts: { levelNames?: string[]; name?: string } = {}
): SusceptibilitySummary {
  const { width, height, bbox, cellSize, data, noDataValue } = levelGrid;
  const latDeg = (bbox[3] + bbox[1]) / 2;
  const cellAreaKm2 =
    ((cellSize.x * 111320 * Math.cos((latDeg * Math.PI) / 180)) * (cellSize.y * 110540)) / 1e6;

  const buckets = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (!Number.isFinite(v) || isNoData(v, noDataValue)) continue;
    const lv = Math.round(v);
    buckets.set(lv, (buckets.get(lv) ?? 0) + 1);
    total++;
  }
  if (!total) throw new Error('易发性等级栅格为空，无法统计');

  const names = opts.levelNames ?? LEVEL_NAMES_5;
  const levels: SusceptibilityLevelStat[] = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([level, cells]) => ({
      level,
      name: names[level - 1] ?? `第${level}级`,
      cells,
      areaKm2: cells * cellAreaKm2,
      ratio: cells / total,
    }));

  const highRiskRatio = levels
    .filter((l) => l.level >= 4)
    .reduce((s, l) => s + l.ratio, 0);
  const dominant = levels.reduce((a, b) => (a.ratio >= b.ratio ? a : b));
  const highArea = levels.filter((l) => l.level >= 4).reduce((s, l) => s + l.areaKm2, 0);

  const conclusion =
    `研究区易发性以「${dominant.name}」为主（${(dominant.ratio * 100).toFixed(1)}%）；` +
    `高与极高易发区合计 ${(highRiskRatio * 100).toFixed(1)}%（${highArea.toFixed(2)} km²）` +
    (highRiskRatio > 0.3 ? '，建议优先核查该范围内的居民点与道路。' : '，整体风险可控。');

  return {
    totalAreaKm2: total * cellAreaKm2,
    levels,
    highRiskRatio,
    conclusion,
  };
}

// ---------------------------------------------------------------- 降雨与灾害点因子

/** 目标网格像元上限（超过则拒绝，避免同步插值卡死主线程） */
const MAX_FACTOR_CELLS = 4_000_000;

export interface RainfallGridOptions {
  /** 目标网格（通常是 DEM）：给出时按同范围、同行列数插值，便于逐像元加权 */
  target?: RasterGrid;
  /** 未给 target 时使用：插值范围 */
  bbox?: [number, number, number, number];
  /** 未给 target 时使用：像元边长（米），默认 500 */
  cellSizeMeters?: number;
  /** 站点值字段名，默认自动尝试 value / precip_mm / rainfall 等 */
  valueField?: string;
  power?: number;
  k?: number;
  searchRadiusMeters?: number;
  name?: string;
}

export interface RainfallGridResult {
  grid: RasterGrid;
  /** 留一法交叉验证等诊断信息，可直接展示给用户 */
  diagnostics: IdwDiagnostics;
}

function toPointFeatures(stations: PrecipitationStation[] | Feature[]): Feature[] {
  if (!stations.length) return [];
  const first = stations[0] as Feature | PrecipitationStation;
  if ('geometry' in first) return stations as Feature[];
  return (stations as PrecipitationStation[]).map((s) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
    properties: { value: s.value, name: s.name ?? s.id ?? '' },
  }));
}

/**
 * 站点降雨 → IDW 降雨栅格（包装 `idwRaster`）。
 * 给出 `target` 时输出与目标网格完全同规格，可直接参与易发性加权叠加。
 */
export function rainfallGridFromStations(
  stations: PrecipitationStation[] | Feature[],
  opts: RainfallGridOptions = {}
): RainfallGridResult {
  const points = toPointFeatures(stations);
  if (!points.length) throw new Error('没有降雨站点，无法插值');
  const bbox = opts.bbox ?? opts.target?.bbox;
  if (!bbox) throw new Error('需要目标网格或 bbox 才能插值');

  const width = opts.target?.width;
  const height = opts.target?.height;
  if (width && height && width * height > MAX_FACTOR_CELLS) {
    throw new Error(
      `目标网格 ${width}×${height} 像元过大，降雨插值会阻塞界面；请先对 DEM 做均值降采样`
    );
  }

  const result = idwRaster(points, {
    bbox,
    width,
    height,
    cellSizeMeters: width && height ? undefined : (opts.cellSizeMeters ?? 500),
    power: opts.power ?? 2,
    k: opts.k,
    searchRadiusMeters: opts.searchRadiusMeters,
    valueField: opts.valueField,
    name: opts.name ?? '降雨量插值',
    maxCells: width && height ? width * height : 250_000,
  });
  return { grid: result.grid, diagnostics: result.diagnostics };
}

export interface PointDensityOptions {
  /** 核半径（米），默认 5 倍像元边长 */
  radiusMeters?: number;
  /** 权重字段（如灾害点规模），缺省每点权重 1 */
  weightField?: string;
  name?: string;
}

export interface PointDensityResult {
  /** 单位：点 / km² */
  grid: RasterGrid;
  /** 参与计算的点数 */
  count: number;
  radiusMeters: number;
}

/**
 * 灾害点核密度（Quartic 核，单位 点/km²）。
 * 用于把历史灾害编录点转成连续密度因子；无点区域为 0 而非 NoData。
 */
export function disasterPointDensity(
  base: RasterGrid,
  points: Feature[],
  opts: PointDensityOptions = {}
): PointDensityResult {
  const { width, height, bbox } = base;
  const [west, south, east, north] = bbox;
  if (!(width > 0 && height > 0) || !(east > west && north > south)) {
    throw new Error('目标网格范围无效，无法计算点密度');
  }
  const latMid = (south + north) / 2;
  const cellWidthM = ((east - west) * 111320 * Math.cos((latMid * Math.PI) / 180)) / width;
  const cellHeightM = ((north - south) * 110540) / height;
  const radius = opts.radiusMeters ?? 5 * Math.max(cellWidthM, cellHeightM);
  if (!(radius > 0)) throw new Error('核半径必须大于 0');

  const out = createRaster({
    width,
    height,
    bbox,
    noDataValue: NaN,
    format: 'point-density',
    name: opts.name ?? '灾害点密度',
  });
  const dst = out.data as Float32Array;
  const r2 = radius * radius;
  // 二维 Quartic 核归一化系数：3 / (π r²)，再乘 1e6 换成每平方公里
  const norm = (3 / (Math.PI * r2)) * 1e6;

  let used = 0;
  for (const feature of points) {
    if (feature.geometry?.type !== 'Point') continue;
    const [lng, lat] = feature.geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const weight = readPointWeight(feature, opts.weightField);
    if (!(weight > 0)) continue;
    used++;

    const px = ((lng - west) * 111320 * Math.cos((latMid * Math.PI) / 180)) / cellWidthM;
    const py = ((north - lat) * 110540) / cellHeightM;
    const spanX = Math.ceil(radius / cellWidthM);
    const spanY = Math.ceil(radius / cellHeightM);
    const c0 = Math.max(0, Math.floor(px - spanX));
    const c1 = Math.min(width - 1, Math.ceil(px + spanX));
    const r0 = Math.max(0, Math.floor(py - spanY));
    const r1 = Math.min(height - 1, Math.ceil(py + spanY));

    for (let row = r0; row <= r1; row++) {
      const dy = (row + 0.5 - py) * cellHeightM;
      for (let col = c0; col <= c1; col++) {
        const dx = (col + 0.5 - px) * cellWidthM;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const k = 1 - d2 / r2;
        dst[row * width + col] += weight * norm * k * k;
      }
    }
  }
  return { grid: out, count: used, radiusMeters: radius };
}

function readPointWeight(feature: Feature, field?: string): number {
  if (!field) return 1;
  const raw = (feature.properties ?? {})[field];
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

