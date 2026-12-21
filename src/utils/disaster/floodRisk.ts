/**
 * 洪水灾害评估：深度分级、风险区划、土地利用影响与汇总结论
 *
 * 只做「编排 + 统计」，算法内核复用现有淹没结果（depth/mask）与
 * 土地利用类别栅格；面积一律按投影平面逐行像元面积累加。
 */

import type { HydroGrid } from '../hydro/hydroCore';
import type { Feature } from 'geojson';
import { cellCenter } from '../hydro/hydroCore';
import { rowCellAreaM2, areaKm2OfRowCounts } from '../hydro/hydroArea';
import { jenksBreaks } from '../jenks';
import type { RasterCategory, RasterGrid } from '../../types/raster';
import { alignTo } from '../raster/rasterTransform';

export type DepthClassMethod = 'equal' | 'jenks' | 'quantile';

export interface DepthClassStat {
  /** 1 起 */
  level: number;
  lower: number;
  upper: number;
  cells: number;
  areaKm2: number;
  /** 0~1，相对淹没总面积 */
  ratio: number;
  color: string;
}

export interface DepthClassifyResult {
  /** 0 = 未淹没，1..levels */
  classes: Uint8Array;
  levels: number;
  /** 长度 levels+1，首项为 0、末项为最大水深 */
  breaks: number[];
  stats: DepthClassStat[];
  totalAreaKm2: number;
  totalCells: number;
  maxDepth: number;
  method: DepthClassMethod;
}

export const DEPTH_CLASS_COLORS = [
  '#bae6fd',
  '#60a5fa',
  '#2563eb',
  '#1e40af',
  '#1e3a8a',
  '#312e81',
  '#4c1d95',
  '#111827',
  '#0f766e',
  '#b45309',
  '#9d174d',
  '#3f3f46',
];

export const LANDUSE_NAMES: Record<number, string> = {
  10: '耕地',
  20: '林地',
  30: '草地',
  40: '灌木地',
  50: '湿地',
  60: '水体',
  70: '水体',
  80: '人造地表',
  90: '裸地',
  100: '冰川/永久积雪',
  110: '海域',
  255: '海域',
};

/** 教学假设的洪涝易损性默认值（0~1），UI 可编辑并注明来源 */
export const DEFAULT_VULNERABILITY: Record<number, number> = {
  10: 0.85,
  20: 0.35,
  30: 0.45,
  40: 0.4,
  50: 0.7,
  60: 0.2,
  70: 0.2,
  80: 0.95,
  90: 0.6,
  100: 0.5,
  110: 0.2,
  255: 0.2,
};

export const VULNERABILITY_SOURCE =
  '参考土地利用洪涝易损性经验排序的教学假设，未经本地灾损资料率定，可编辑';

export function landuseName(code: number): string {
  return LANDUSE_NAMES[code] ?? `地类 ${code}`;
}

export function landuseVulnerability(code: number, table: Record<number, number>): number {
  const v = table[code];
  return Number.isFinite(v) ? (v as number) : 0.5;
}

/** 结果卡/图例用的深度分级类别 */
export function depthClassCategories(result: DepthClassifyResult): RasterCategory[] {
  return result.stats.map((s) => ({
    code: s.level,
    name:
      s.level === result.levels
        ? `> ${s.lower.toFixed(2)} m`
        : `${s.lower.toFixed(2)}–${s.upper.toFixed(2)} m`,
    color: s.color,
  }));
}

function sanitizeBreaks(raw: number[], levels: number, maxDepth: number): number[] {
  const breaks = new Array<number>(levels + 1).fill(0);
  const safeMax = maxDepth > 0 ? maxDepth : 1;
  for (let i = 1; i <= levels; i++) {
    const value = raw[i];
    const prev = breaks[i - 1]!;
    breaks[i] = Number.isFinite(value) ? Math.max(value, prev + safeMax * 1e-9) : prev + safeMax / levels;
  }
  // 末项对齐最大值，避免最后一级为空
  breaks[levels] = Math.max(safeMax, breaks[levels - 1]! + safeMax * 1e-9);
  // 保证严格递增且不出现负断点
  for (let i = 1; i <= levels; i++) {
    if (!(breaks[i]! > breaks[i - 1]!)) breaks[i] = breaks[i - 1]! + safeMax * 1e-9;
  }
  return breaks;
}

/**
 * 深度分级
 * @param disjoint 自定义断点（不含 0，长度应为 levels；提供时优先于 method）
 */
export function classifyDepth(
  grid: HydroGrid,
  depth: Float32Array,
  mask: Uint8Array,
  levels: number,
  method: DepthClassMethod,
  customBreaks?: number[]
): DepthClassifyResult {
  const lv = Math.round(levels);
  if (!Number.isFinite(lv) || lv < 2 || lv > 12) {
    throw new Error(`分级级数必须是 2–12 的整数，当前为 ${levels}`);
  }
  const n = grid.cols * grid.rows;
  let maxDepth = 0;
  let totalCells = 0;
  const values: number[] = [];
  const stride = Math.max(1, Math.floor(n / 6000));
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const d = depth[i]!;
    if (!(d > 0)) continue;
    totalCells++;
    if (d > maxDepth) maxDepth = d;
    if (i % stride === 0) values.push(d);
  }
  if (totalCells === 0) throw new Error('没有淹没像元，无法分级；请先完成淹没模拟');
  values.sort((a, b) => a - b);

  let raw: number[];
  if (customBreaks && customBreaks.length > 0) {
    if (customBreaks.length !== lv) {
      throw new Error(`自定义断点数量应为 ${lv} 个（不含 0），当前 ${customBreaks.length} 个`);
    }
    for (let i = 1; i < customBreaks.length; i++) {
      if (!(customBreaks[i]! > customBreaks[i - 1]!)) {
        throw new Error('自定义断点必须严格递增');
      }
    }
    raw = [0, ...customBreaks, maxDepth];
  } else if (method === 'jenks') {
    const ranges = jenksBreaks(values, lv);
    const edges = ranges.map((r) => r.max);
    raw = [0, ...edges];
    raw[lv] = maxDepth;
  } else if (method === 'quantile') {
    raw = [0];
    for (let k = 1; k < lv; k++) {
      const pos = Math.min(values.length - 1, Math.max(0, Math.floor((values.length * k) / lv)));
      raw.push(values[pos]!);
    }
    raw.push(maxDepth);
  } else {
    raw = [0];
    for (let k = 1; k < lv; k++) raw.push((maxDepth * k) / lv);
    raw.push(maxDepth);
  }

  const breaks = sanitizeBreaks(raw, lv, maxDepth);
  const classes = new Uint8Array(n);
  const cells = new Array<number>(lv + 1).fill(0);
  const m2 = new Array<number>(lv + 1).fill(0);
  for (let row = 0; row < grid.rows; row++) {
    const base = row * grid.cols;
    const cellArea = rowCellAreaM2(grid, row);
    for (let col = 0; col < grid.cols; col++) {
      const i = base + col;
      if (!mask[i]) continue;
      const d = depth[i]!;
      if (!(d > 0)) continue;
      let level = 1;
      while (level < lv && d >= breaks[level]!) level++;
      classes[i] = level;
      cells[level]++;
      m2[level] += cellArea;
    }
  }

  let totalM2 = 0;
  for (let k = 1; k <= lv; k++) totalM2 += m2[k]!;
  const stats: DepthClassStat[] = [];
  for (let k = 1; k <= lv; k++) {
    stats.push({
      level: k,
      lower: k === 1 ? 0 : breaks[k - 1]!,
      upper: breaks[k]!,
      cells: cells[k]!,
      areaKm2: m2[k]! / 1_000_000,
      ratio: totalM2 > 0 ? m2[k]! / totalM2 : 0,
      color: DEPTH_CLASS_COLORS[(k - 1) % DEPTH_CLASS_COLORS.length]!,
    });
  }

  return {
    classes,
    levels: lv,
    breaks,
    stats,
    totalAreaKm2: totalM2 / 1_000_000,
    totalCells,
    maxDepth,
    method: customBreaks?.length ? 'equal' : method,
  };
}

// ---------------------------------------------------------------- 土地利用影响

export interface LanduseImpactRow {
  code: number;
  name: string;
  color: string;
  cells: number;
  areaKm2: number;
  /** 0~1，相对淹没总面积 */
  ratio: number;
  meanDepth: number;
}

export interface LanduseImpactResult {
  rows: LanduseImpactRow[];
  totalAreaKm2: number;
  floodedCells: number;
}

function categoryColor(categories: RasterCategory[] | undefined, code: number): string {
  return categories?.find((c) => c.code === code)?.color ?? '#94a3b8';
}

/** 把土地利用栅格按最近邻对齐到水文网格（尺寸/范围不同也能逐像元统计） */
export function alignLanduse(grid: HydroGrid, landuse: RasterGrid): RasterGrid {
  const target: RasterGrid = {
    data: new Float32Array(grid.cols * grid.rows),
    width: grid.cols,
    height: grid.rows,
    bbox: grid.bbox,
    cellSize: { x: grid.cellSizeX, y: grid.cellSizeY },
    noDataValue: grid.noData,
  };
  // 源栅格与水文网格的像元尺寸约定必须一致：bbox 为外边框，
  // 真实像元尺寸 = 跨度 / 像元数。这里显式按该定义取值，
  // 避免历史数据或外部栅格带入 (width-1) 约定导致上千列后累计偏移一个像元。
  const [west, south, east, north] = landuse.bbox;
  const source: RasterGrid = {
    ...landuse,
    cellSize:
      landuse.width > 0 && landuse.height > 0
        ? { x: (east - west) / landuse.width, y: (north - south) / landuse.height }
        : landuse.cellSize,
  };
  return alignTo(target, source);
}

/**
 * 淹没 × 土地利用影响统计
 * @param landuseData 已对齐到水文网格的地类码值（NaN 视为无数据）
 */
export function landuseImpact(
  grid: HydroGrid,
  depth: Float32Array,
  mask: Uint8Array,
  landuseData: Float32Array,
  categories?: RasterCategory[]
): LanduseImpactResult {
  const n = grid.cols * grid.rows;
  const acc = new Map<number, { cells: number; m2: number; depthSum: number }>();
  let totalM2 = 0;
  let floodedCells = 0;
  for (let row = 0; row < grid.rows; row++) {
    const base = row * grid.cols;
    const cellArea = rowCellAreaM2(grid, row);
    for (let col = 0; col < grid.cols; col++) {
      const i = base + col;
      if (!mask[i]) continue;
      const d = depth[i]!;
      if (!(d > 0)) continue;
      const rawCode = landuseData[i]!;
      const code = Number.isFinite(rawCode) ? Math.round(rawCode) : 0;
      const cur = acc.get(code) ?? { cells: 0, m2: 0, depthSum: 0 };
      cur.cells++;
      cur.m2 += cellArea;
      cur.depthSum += d;
      acc.set(code, cur);
      totalM2 += cellArea;
      floodedCells++;
    }
  }
  const rows: LanduseImpactRow[] = Array.from(acc.entries())
    .map(([code, stat]) => ({
      code,
      name: code > 0 ? landuseName(code) : '无数据',
      color: categoryColor(categories, code),
      cells: stat.cells,
      areaKm2: stat.m2 / 1_000_000,
      ratio: totalM2 > 0 ? stat.m2 / totalM2 : 0,
      meanDepth: stat.cells > 0 ? stat.depthSum / stat.cells : 0,
    }))
    .sort((a, b) => b.areaKm2 - a.areaKm2);
  return { rows, totalAreaKm2: totalM2 / 1_000_000, floodedCells };
}

// ---------------------------------------------------------------- 风险区划

export const RISK_LABELS = ['低', '中', '高', '极高'];
export const RISK_COLORS = ['#22c55e', '#eab308', '#f97316', '#dc2626'];

export interface RiskLevelStat {
  level: number;
  label: string;
  color: string;
  cells: number;
  areaKm2: number;
  ratio: number;
  dominantLanduse: string;
}

export interface RiskZoningResult {
  /** 0 = 未淹没，1..4 风险等级 */
  zones: Uint8Array;
  stats: RiskLevelStat[];
  totalAreaKm2: number;
  vulnerability: Record<number, number>;
}

export function riskCategories(): RasterCategory[] {
  return RISK_LABELS.map((label, i) => ({ code: i + 1, name: label, color: RISK_COLORS[i]! }));
}

/**
 * 风险值 → 等级（1..4）。
 *
 * 断点固定为 1.0 / 2.0 / 3.2，但风险值 = 危险度(由深度分级决定) × 易损性，
 * 水位、深度分级方法/级数、易损性权重任一变化都会改变等级，
 * 因此这是**情景内相对等级，跨情景不可比**。
 */
export function riskLevelOf(value: number): number {
  if (!(value > 0)) return 0;
  if (value < 1.0) return 1;
  if (value < 2.0) return 2;
  if (value < 3.2) return 3;
  return 4;
}

/**
 * 风险区划：危险度（深度分级归一化）× 易损性（土地利用权重）
 * @param vulnerability 地类码 → 易损性（0~1）
 */
export function zoneFloodRisk(
  grid: HydroGrid,
  depth: Float32Array,
  mask: Uint8Array,
  depthClasses: DepthClassifyResult,
  landuseData: Float32Array,
  vulnerability: Record<number, number>
): RiskZoningResult {
  const n = grid.cols * grid.rows;
  const zones = new Uint8Array(n);
  const cells = new Array<number>(5).fill(0);
  const m2 = new Array<number>(5).fill(0);
  const byLanduse = new Map<string, number>();
  let totalM2 = 0;
  const levels = depthClasses.levels;
  const levelFactor = levels > 1 ? 4 / (levels - 1) : 0;

  for (let row = 0; row < grid.rows; row++) {
    const base = row * grid.cols;
    const cellArea = rowCellAreaM2(grid, row);
    for (let col = 0; col < grid.cols; col++) {
      const i = base + col;
      if (!mask[i]) continue;
      const d = depth[i]!;
      if (!(d > 0)) continue;
      const depthLevel = depthClasses.classes[i]!;
      if (!depthLevel) continue;
      const hazard = 1 + (depthLevel - 1) * levelFactor;
      const rawCode = landuseData[i]!;
      const code = Number.isFinite(rawCode) ? Math.round(rawCode) : 0;
      const vul = landuseVulnerability(code, vulnerability);
      const level = riskLevelOf(hazard * vul);
      if (!level) continue;
      zones[i] = level;
      cells[level]++;
      m2[level] += cellArea;
      totalM2 += cellArea;
      const luKey = `${level}:${code}`;
      byLanduse.set(luKey, (byLanduse.get(luKey) ?? 0) + cellArea);
    }
  }

  const stats: RiskLevelStat[] = [];
  for (let level = 1; level <= 4; level++) {
    let dominant = '—';
    let dominantArea = 0;
    for (const [key, area] of byLanduse.entries()) {
      const [lvText, codeText] = key.split(':');
      if (Number(lvText) !== level) continue;
      if (area > dominantArea) {
        dominantArea = area;
        dominant = landuseName(Number(codeText));
      }
    }
    stats.push({
      level,
      label: RISK_LABELS[level - 1]!,
      color: RISK_COLORS[level - 1]!,
      cells: cells[level]!,
      areaKm2: m2[level]! / 1_000_000,
      ratio: totalM2 > 0 ? m2[level]! / totalM2 : 0,
      dominantLanduse: dominant,
    });
  }

  return { zones, stats, totalAreaKm2: totalM2 / 1_000_000, vulnerability };
}

// ---------------------------------------------------------------- 汇总结论

export interface FloodSummaryInput {
  grid: HydroGrid;
  depth: Float32Array;
  mask: Uint8Array;
  inundation: {
    areaKm2: number;
    volumeM3: number;
    maxDepth: number;
    meanDepth: number;
    components: number;
    excludedIsolatedCells: number;
    waterLevelMode: 'depth' | 'wse';
    waterLevelValue: number;
  };
  depthClass?: DepthClassifyResult;
  risk?: RiskZoningResult;
  impact?: LanduseImpactResult;
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

/** 生成「哪里淹得最深、影响多少耕地/建设用地、哪级风险最大」的判断句 */
export function buildFloodSummary(input: FloodSummaryInput): string[] {
  const { grid, depth, mask, inundation, depthClass, risk, impact } = input;
  const lines: string[] = [];
  const n = grid.cols * grid.rows;

  let maxIdx = -1;
  let maxD = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const d = depth[i]!;
    if (d > maxD) {
      maxD = d;
      maxIdx = i;
    }
  }
  const totalAreaKm2 = impact?.totalAreaKm2 ?? 0;
  const areaText = inundation.areaKm2.toFixed(3);
  const areaRatio = totalAreaKm2 > 0 && Math.abs(totalAreaKm2 - inundation.areaKm2) > 1e-9
    ? `，约占受影响范围地类面积的 ${pct(inundation.areaKm2 / totalAreaKm2)}`
    : '';
  let deepest = '';
  if (maxIdx >= 0) {
    const row = Math.floor(maxIdx / grid.cols);
    const col = maxIdx - row * grid.cols;
    const [lng, lat] = cellCenter(grid, row, col);
    deepest = `，最深 ${maxD.toFixed(2)} m 出现在 ${lng.toFixed(5)}, ${lat.toFixed(5)} 附近`;
  }
  const levelText =
    inundation.waterLevelMode === 'depth'
      ? `河槽以上水深 d0 = ${inundation.waterLevelValue.toFixed(2)} m`
      : `绝对水面高程 H0 = ${inundation.waterLevelValue.toFixed(2)} m`;
  lines.push(`按 ${levelText} 模拟，淹没 ${areaText} km²${areaRatio}${deepest}。`);

  if (impact && impact.rows.length > 0) {
    const top = impact.rows[0]!;
    const farmland = impact.rows.find((r) => r.code === 10);
    const built = impact.rows.find((r) => r.code === 80);
    const parts: string[] = [`受影响最大的地类是${top.name}（${top.areaKm2.toFixed(3)} km²，占淹没区 ${pct(top.ratio)}）`];
    if (farmland) parts.push(`耕地 ${farmland.areaKm2.toFixed(3)} km²`);
    if (built) parts.push(`建设用地 ${built.areaKm2.toFixed(3)} km²`);
    lines.push(`${parts.join('，')}。`);
  }

  if (risk) {
    const top = [...risk.stats].sort((a, b) => b.areaKm2 - a.areaKm2)[0]!;
    if (top && top.areaKm2 > 0) {
      lines.push(
        `风险以「${top.label}」级面积最大，共 ${top.areaKm2.toFixed(3)} km²（占 ${pct(top.ratio)}），主要落在${top.dominantLanduse}。`
      );
    }
  }

  const volumeWan = inundation.volumeM3 / 10_000;
  const isolated =
    inundation.components > 1
      ? `，形成 ${inundation.components} 个连通淹没片，存在与主河道不连通的孤立片，建议实地核查`
      : '，淹没区与河道保持连通';
  lines.push(
    `估算水体体积约 ${volumeWan.toFixed(1)} 万 m³，平均水深 ${inundation.meanDepth.toFixed(2)} m${isolated}。`
  );
  if (depthClass) {
    const maxClass = [...depthClass.stats].sort((a, b) => b.areaKm2 - a.areaKm2)[0]!;
    lines.push(
      `深度分级共 ${depthClass.levels} 级，面积最大的是 ${maxClass.lower.toFixed(2)}–${maxClass.upper.toFixed(2)} m 一级（${maxClass.areaKm2.toFixed(3)} km²，${pct(maxClass.ratio)}）。`
    );
  }
  lines.push('以上为基于 DEM 的情景模拟，未经实测水文资料率定，仅供教学与相对比较，不能作为洪水预报或法定评估结论。');
  return lines;
}

/** 便捷：把 0/1 掩膜累计成逐行计数（供外部校验面积） */
export function areaOfMask(grid: HydroGrid, mask: Uint8Array): number {
  const rowCounts = new Float64Array(grid.rows);
  for (let row = 0; row < grid.rows; row++) {
    const base = row * grid.cols;
    for (let col = 0; col < grid.cols; col++) if (mask[base + col]) rowCounts[row]++;
  }
  return areaKm2OfRowCounts(grid, rowCounts);
}

// ---------------------------------------------------------------------------
// 受淹承灾体统计（矢量 × 淹没掩膜）
// ---------------------------------------------------------------------------

export type ExposureKind = 'point' | 'line' | 'polygon';

export interface ExposureRow {
  name: string;
  kind: ExposureKind;
  /** 要素总数 */
  total: number;
  /** 落入淹没区的点数 / 线要素数 / 面要素数 */
  floodedCount: number;
  /** 线：受淹长度（km） */
  floodedLengthKm?: number;
  /** 线：总长度（km） */
  totalLengthKm?: number;
  /** 面：受淹面积（km²） */
  floodedAreaKm2?: number;
  /** 受淹比例 0~1 */
  floodedRatio: number;
}

export interface VectorExposureResult {
  rows: ExposureRow[];
  floodedPointCount: number;
  floodedLengthKm: number;
  floodedAreaKm2: number;
  /** 可直接展示的结论句 */
  summary: string[];
}

interface RingLike {
  type: string;
  coordinates: unknown;
}

function ringList(geometry: RingLike): number[][][] {
  if (geometry.type === 'Polygon') return geometry.coordinates as number[][][];
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as number[][][][]).flat();
  }
  return [];
}

/** 奇偶规则点在面内（支持多环/洞） */
function pointInRings(rings: number[][][], lng: number, lat: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i]![0] as number;
      const yi = ring[i]![1] as number;
      const xj = ring[j]![0] as number;
      const yj = ring[j]![1] as number;
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function cellIndexOf(grid: HydroGrid, lng: number, lat: number): number {
  const col = Math.floor((lng - grid.bbox[0]) / grid.cellSizeX);
  const row = Math.floor((grid.bbox[3] - lat) / grid.cellSizeY);
  if (row < 0 || row >= grid.rows || col < 0 || col >= grid.cols) return -1;
  return row * grid.cols + col;
}

function floodedAt(grid: HydroGrid, mask: Uint8Array, lng: number, lat: number): boolean {
  const idx = cellIndexOf(grid, lng, lat);
  return idx >= 0 && mask[idx] === 1;
}

function metersPerDegree(lat: number): { mx: number; my: number } {
  return { mx: 111320 * Math.cos((lat * Math.PI) / 180), my: 110540 };
}

function cellAreaKm2(grid: HydroGrid, lat: number): number {
  const { mx, my } = metersPerDegree(lat);
  return (grid.cellSizeX * mx * grid.cellSizeY * my) / 1e6;
}

/** 线段落在淹没区的长度（m），按半像元步长采样估算 */
function floodedLengthOfLine(
  grid: HydroGrid,
  mask: Uint8Array,
  coords: Array<[number, number]>
): { total: number; flooded: number } {
  let total = 0;
  let flooded = 0;
  const latMid = coords.length ? coords[0]![1] : (grid.bbox[1] + grid.bbox[3]) / 2;
  const { mx, my } = metersPerDegree(latMid);
  const stepM = Math.max(1, (Math.min(grid.cellSizeX * mx, grid.cellSizeY * my)) / 2);

  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1]!;
    const [lng2, lat2] = coords[i]!;
    const lenM = Math.hypot((lng2 - lng1) * mx, (lat2 - lat1) * my);
    if (lenM <= 0) continue;
    total += lenM;
    const samples = Math.max(1, Math.ceil(lenM / stepM));
    let hit = 0;
    for (let k = 0; k <= samples; k++) {
      const t = k / samples;
      if (floodedAt(grid, mask, lng1 + (lng2 - lng1) * t, lat1 + (lat2 - lat1) * t)) hit++;
    }
    flooded += (lenM * hit) / (samples + 1);
  }
  return { total, flooded };
}

/** 面落在淹没区的面积（km²） */
function floodedAreaOfPolygon(
  grid: HydroGrid,
  mask: Uint8Array,
  rings: number[][][]
): { total: number; flooded: number } {
  const flat = rings.flat();
  if (!flat.length) return { total: 0, flooded: 0 };
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of flat) {
    if (lng! < west) west = lng!;
    if (lng! > east) east = lng!;
    if (lat! < south) south = lat!;
    if (lat! > north) north = lat!;
  }
  const c0 = Math.max(0, Math.floor((west - grid.bbox[0]) / grid.cellSizeX));
  const c1 = Math.min(grid.cols - 1, Math.floor((east - grid.bbox[0]) / grid.cellSizeX));
  const r0 = Math.max(0, Math.floor((grid.bbox[3] - north) / grid.cellSizeY));
  const r1 = Math.min(grid.rows - 1, Math.floor((grid.bbox[3] - south) / grid.cellSizeY));
  if (c1 < c0 || r1 < r0) return { total: 0, flooded: 0 };

  const latMean = (south + north) / 2;
  const cellKm2 = cellAreaKm2(grid, latMean);
  let totalCells = 0;
  let floodedCells = 0;
  for (let r = r0; r <= r1; r++) {
    const lat = grid.bbox[3] - (r + 0.5) * grid.cellSizeY;
    for (let c = c0; c <= c1; c++) {
      const lng = grid.bbox[0] + (c + 0.5) * grid.cellSizeX;
      if (!pointInRings(rings, lng, lat)) continue;
      totalCells++;
      if (mask[r * grid.cols + c] === 1) floodedCells++;
    }
  }
  return { total: totalCells * cellKm2, flooded: floodedCells * cellKm2 };
}

/**
 * 受淹承灾体统计：把矢量要素（居民点/道路/耕地等）与淹没掩膜叠加，
 * 给出受淹数量、受淹长度、受淹面积与比例。
 */
export function vectorExposureStats(
  grid: HydroGrid,
  mask: Uint8Array,
  features: Feature[],
  opts: { label?: string } = {}
): VectorExposureResult {
  const label = opts.label ?? '承灾体';
  const rows: ExposureRow[] = [];
  let floodedPointCount = 0;
  let floodedLengthKm = 0;
  let floodedAreaKm2 = 0;

  for (const feature of features) {
    const g = feature.geometry;
    if (!g) continue;
    const name =
      (feature.properties?.name as string | undefined) ??
      (feature.properties?.NAME as string | undefined) ??
      `${label}${rows.length + 1}`;

    if (g.type === 'Point' || g.type === 'MultiPoint') {
      const pts = (g.type === 'Point' ? [g.coordinates] : g.coordinates) as Array<[number, number]>;
      const hit = pts.filter((p) => floodedAt(grid, mask, p[0], p[1])).length;
      floodedPointCount += hit;
      rows.push({
        name,
        kind: 'point',
        total: pts.length,
        floodedCount: hit,
        floodedRatio: pts.length ? hit / pts.length : 0,
      });
    } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as Array<
        Array<[number, number]>
      >;
      let total = 0;
      let flooded = 0;
      for (const line of lines) {
        const r = floodedLengthOfLine(grid, mask, line);
        total += r.total;
        flooded += r.flooded;
      }
      floodedLengthKm += flooded / 1000;
      rows.push({
        name,
        kind: 'line',
        total: lines.length,
        floodedCount: flooded > 0 ? 1 : 0,
        totalLengthKm: total / 1000,
        floodedLengthKm: flooded / 1000,
        floodedRatio: total > 0 ? flooded / total : 0,
      });
    } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const r = floodedAreaOfPolygon(grid, mask, ringList(g as unknown as RingLike));
      floodedAreaKm2 += r.flooded;
      rows.push({
        name,
        kind: 'polygon',
        total: 1,
        floodedCount: r.flooded > 0 ? 1 : 0,
        floodedAreaKm2: r.flooded,
        floodedRatio: r.total > 0 ? r.flooded / r.total : 0,
      });
    }
  }

  const summary: string[] = [];
  const pointRows = rows.filter((r) => r.kind === 'point');
  const lineRows = rows.filter((r) => r.kind === 'line');
  const polyRows = rows.filter((r) => r.kind === 'polygon');
  if (pointRows.length) {
    const total = pointRows.reduce((s, r) => s + r.total, 0);
    summary.push(`受淹点要素 ${floodedPointCount} / ${total} 个（${ratioText(floodedPointCount, total)}）。`);
  }
  if (lineRows.length) {
    const totalKm = lineRows.reduce((s, r) => s + (r.totalLengthKm ?? 0), 0);
    summary.push(`受淹线要素合计 ${floodedLengthKm.toFixed(2)} / ${totalKm.toFixed(2)} km。`);
  }
  if (polyRows.length) {
    summary.push(`受淹面要素合计 ${floodedAreaKm2.toFixed(2)} km²。`);
  }
  if (!summary.length) summary.push('未识别到可统计的承灾体要素（需点/线/面图层）。');

  return { rows, floodedPointCount, floodedLengthKm, floodedAreaKm2, summary };
}

function ratioText(a: number, b: number): string {
  return b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '0%';
}
