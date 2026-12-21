/**
 * TIN（不规则三角网）共享实现
 *
 * 从 AnalysisPanel 内联逻辑原样抽取，供分析面板与任务链执行器共用：
 * - 0.5 m 分析投影平面去重（turf.tin 没有 zTolerance，重合点会退化成零面积三角形）；
 * - a / b / c 顶点值与三站均值写回三角形属性；
 * - 5 档均值配色（symbolOverride）与图例；
 * - 退化三角形、平均/最大边长、值域等诊断。
 *
 * 这里只搬运既有算法，不改变三角化方式。
 */
import * as turf from '@turf/turf';
import type { Feature, Point, Position } from 'geojson';
import type { FillSymbol } from '../../types';
import type { ResultCardLegendItem } from '../analysisGuides';
import { analysisCrsForBbox, projectPosition } from '../../utils/spatial/analysisCrs';

const RESERVED_PROP_KEYS = new Set([
  'id',
  'name',
  'type',
  'layerId',
  'mapId',
  'subLayerId',
  'symbolOverride',
  'pointStyle',
  '_bufferStyle',
  'mean',
]);

/** 与 IDW 自动识别顺序一致：猜测当前图层最可能的数值字段 */
const VALUE_FIELD_CANDIDATES = ['value', 'z', 'precip_mm', 'elevation', 'precip', 'rainfall'];

/** 宽松地把属性值转成有限数值（空串、布尔、null 不算） */
export function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** 扫描图层属性，返回至少 2 个要素带有效数值的字段名 */
export function numericFieldsOf(features: Feature[]): string[] {
  const counts = new Map<string, number>();
  for (const feature of features) {
    const props = feature.properties ?? {};
    for (const key of Object.keys(props)) {
      if (RESERVED_PROP_KEYS.has(key)) continue;
      if (toFiniteNumber(props[key]) === undefined) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .filter(([, count]) => count >= 2)
    .map(([key]) => key);
}

export function guessValueField(features: Feature[]): string {
  for (const feature of features) {
    const props = feature.properties ?? {};
    for (const key of VALUE_FIELD_CANDIDATES) {
      if (toFiniteNumber(props[key]) !== undefined) return key;
    }
    for (const key of Object.keys(props)) {
      if (RESERVED_PROP_KEYS.has(key)) continue;
      if (toFiniteNumber(props[key]) !== undefined) return key;
    }
  }
  return '';
}

/** 按字段名推断单位（仅提示，不改变数值） */
export function unitHintForField(field: string): string {
  const name = field.toLowerCase();
  if (/precip|rain|rainfall|water|降水|雨量/.test(name)) return 'mm';
  if (/temp|气温|温度/.test(name)) return '°C';
  if (/elev|dem|height|altitude|高程|海拔/.test(name) || name === 'z') return 'm';
  return '源字段单位';
}

/** 小于等于该点数时保留原来的两两比较（小图层行为逐位不变） */
const SPACING_BRUTE_FORCE_MAX = 64;

interface KdNode {
  idx: number;
  axis: 0 | 1 | 2;
  left: KdNode | null;
  right: KdNode | null;
}

/** 三维 kd 树：坐标为单位球上的点（弦长与球面距离单调等价，最近邻等价） */
function buildKd(order: number[], xyz: Float64Array, depth: number): KdNode | null {
  if (order.length === 0) return null;
  const axis = (depth % 3) as 0 | 1 | 2;
  order.sort((a, b) => xyz[a * 3 + axis] - xyz[b * 3 + axis]);
  const mid = order.length >> 1;
  return {
    idx: order[mid],
    axis,
    left: buildKd(order.slice(0, mid), xyz, depth + 1),
    right: buildKd(order.slice(mid + 1), xyz, depth + 1),
  };
}

/** 最近邻搜索（跳过自身与重合点，即弦长必须 > 0） */
function searchNearest(
  node: KdNode | null,
  xyz: Float64Array,
  q: number,
  state: { best: number; idx: number },
): void {
  if (!node) return;
  const dx = xyz[q * 3] - xyz[node.idx * 3];
  const dy = xyz[q * 3 + 1] - xyz[node.idx * 3 + 1];
  const dz = xyz[q * 3 + 2] - xyz[node.idx * 3 + 2];
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > 0 && d2 < state.best) {
    state.best = d2;
    state.idx = node.idx;
  }
  const diff = node.axis === 0 ? dx : node.axis === 1 ? dy : dz;
  const near = diff < 0 ? node.left : node.right;
  const far = diff < 0 ? node.right : node.left;
  searchNearest(near, xyz, q, state);
  // 分割面到查询点的距离仍可能更近时才需要搜另一侧
  if (diff * diff < state.best) searchNearest(far, xyz, q, state);
}

/**
 * 收集弦长平方 ≤ radius2 的候选点。
 * 规则格网这类数据里「最近」经常并列，不同并列点在 turf.distance 下的最后几位可能不同，
 * 必须把所有并列点都取出来按原数组顺序比较，才能与两两比较逐位一致。
 */
function collectWithin(
  node: KdNode | null,
  xyz: Float64Array,
  q: number,
  radius2: number,
  out: number[],
): void {
  if (!node) return;
  const dx = xyz[q * 3] - xyz[node.idx * 3];
  const dy = xyz[q * 3 + 1] - xyz[node.idx * 3 + 1];
  const dz = xyz[q * 3 + 2] - xyz[node.idx * 3 + 2];
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > 0 && d2 <= radius2) out.push(node.idx);
  const diff = node.axis === 0 ? dx : node.axis === 1 ? dy : dz;
  const near = diff < 0 ? node.left : node.right;
  const far = diff < 0 ? node.right : node.left;
  collectWithin(near, xyz, q, radius2, out);
  // 分割面到查询点的距离仍可能进入半径时才搜另一侧
  if (diff * diff <= radius2) collectWithin(far, xyz, q, radius2, out);
}

/**
 * 平均最近邻间距（km），用于提示站点稀疏程度
 *
 * 语义：对每个点取「非零」最近邻距离，再对有效点取平均。
 * n 很小时走原来的两两比较（逐位保持既有行为）；n 较大时改用三维 kd 树求**精确**最近邻，
 * 再对同一对点调用 turf.distance，因此数值与两两比较完全一致。
 * 背景：3 万点两两比较是 9 亿次 turf.distance，实测单次渲染约 160 s，会卡死分析坞。
 */
export function nearestSpacingKm(points: Feature<Point>[]): number | null {
  if (points.length < 2) return null;

  if (points.length <= SPACING_BRUTE_FORCE_MAX) {
    let sum = 0;
    let count = 0;
    for (const point of points) {
      let nearest = Infinity;
      for (const other of points) {
        if (other === point) continue;
        const d = turf.distance(point, other, { units: 'kilometers' });
        if (d > 0 && d < nearest) nearest = d;
      }
      if (Number.isFinite(nearest)) {
        sum += nearest;
        count += 1;
      }
    }
    return count ? sum / count : null;
  }

  const n = points.length;
  const xyz = new Float64Array(n * 3);
  const valid: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = points[i].geometry?.coordinates;
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const lon = (c[0] * Math.PI) / 180;
    const lat = (c[1] * Math.PI) / 180;
    const cosLat = Math.cos(lat);
    xyz[i * 3] = cosLat * Math.cos(lon);
    xyz[i * 3 + 1] = cosLat * Math.sin(lon);
    xyz[i * 3 + 2] = Math.sin(lat);
    valid.push(i);
  }
  if (valid.length < 2) return null;

  const tree = buildKd(valid.slice(), xyz, 0);
  let sum = 0;
  let count = 0;
  const candidates: number[] = [];
  for (const i of valid) {
    const state = { best: Infinity, idx: -1 };
    searchNearest(tree, xyz, i, state);
    if (state.idx < 0) continue;
    // 并列最近的点全部取回，按原数组顺序用 turf.distance 比较 —— 复刻两两比较的取值与顺序
    candidates.length = 0;
    collectWithin(tree, xyz, i, state.best * (1 + 1e-9), candidates);
    candidates.sort((a, b) => a - b);
    let nearest = Infinity;
    for (const j of candidates) {
      if (j === i) continue;
      const d = turf.distance(points[i], points[j], { units: 'kilometers' });
      if (d > 0 && d < nearest) nearest = d;
    }
    if (!Number.isFinite(nearest)) continue;
    sum += nearest;
    count += 1;
  }
  return count ? sum / count : null;
}

/** TIN 5 档色带与图例（低 → 高） */
export function buildTinScale(
  min: number,
  max: number
): {
  legend: ResultCardLegendItem[];
  colorFor: (value: number) => string;
} {
  const colors = ['#0f766e', '#4b9a86', '#d8a94a', '#b7791f', '#7c2d12'];
  const span = max - min || 1;
  const legend = colors.map((color, i) => ({
    color,
    label: `${(min + (span * i) / 5).toFixed(1)} – ${(min + (span * (i + 1)) / 5).toFixed(1)}`,
  }));
  const colorFor = (value: number) => {
    const idx = Math.floor(((value - min) / span) * 5);
    return colors[Math.max(0, Math.min(4, idx))];
  };
  return { legend, colorFor };
}

export interface TinStats {
  inputCount: number;
  usedCount: number;
  vertexCount: number;
  triangleCount: number;
  avgEdgeKm: number;
  maxEdgeKm: number;
  degenerate: number;
  minValue: number;
  maxValue: number;
  unit: string;
  spacingKm: number | null;
}

export interface TinSuccess {
  ok: true;
  triangles: Feature[];
  stats: TinStats;
  warnings: string[];
  legend?: ResultCardLegendItem[];
}

export interface TinFailure {
  ok: false;
  message: string;
  fixes: string[];
}

export type TinRunResult = TinSuccess | TinFailure;

export interface TinRunOptions {
  /** 数值字段；留空表示只生成拓扑 */
  valueField?: string;
}

/**
 * 执行 TIN：入参为点要素（分析面板已转为 4326）。
 * 失败返回 ok:false，由调用方决定呈现方式（面板失败卡 / 执行器 invalid-param）。
 */
export function runTin(points: Feature<Point>[], options: TinRunOptions = {}): TinRunResult {
  if (points.length < 3) {
    return {
      ok: false,
      message: `当前图层只有 ${points.length} 个点要素，至少需要 3 个。`,
      fixes: ['补足或导入至少 3 个点要素', '确认图层几何类型为「点」而不是线 / 面', '若站点共线，请补充不共线的站点'],
    };
  }

  const field = (options.valueField ?? '').trim();
  const validPoints = field
    ? points.filter((p) => toFiniteNumber((p.properties ?? {})[field]) !== undefined)
    : points;
  if (field && validPoints.length < 3) {
    const numericFields = numericFieldsOf(points);
    return {
      ok: false,
      message: `字段「${field}」只有 ${validPoints.length} 个有效数值，至少需要 3 个。`,
      fixes: [
        `换一个数值字段（如 ${numericFields.join(' / ') || 'value'}）`,
        '补足带数值的站点',
        '检查该字段是否存在空值或文本值',
      ],
    };
  }

  const bbox = turf.bbox(turf.featureCollection(validPoints) as never) as [number, number, number, number];
  const tinCrs = analysisCrsForBbox(bbox);
  const seen = new Set<string>();
  const tinPoints = validPoints.filter((p) => {
    const [x, y] = projectPosition([p.geometry.coordinates[0], p.geometry.coordinates[1]], tinCrs);
    const key = `${Math.round(x / 0.5)}:${Math.round(y / 0.5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (tinPoints.length < 3) {
    return {
      ok: false,
      message: `去重后只剩 ${tinPoints.length} 个不重合点，至少需要 3 个。`,
      fixes: ['删除重复坐标或合并近重合站点', '补足不共线的站点', '检查字段是否导致大量点为同一位置'],
    };
  }

  const tin = field
    ? turf.tin(turf.featureCollection(tinPoints) as never, field)
    : turf.tin(turf.featureCollection(tinPoints) as never);
  const triangles = tin.features as Feature[];

  let edgeSum = 0;
  let edgeCount = 0;
  let maxEdge = 0;
  let degenerate = 0;
  const means: Array<number | undefined> = [];

  for (const tri of triangles) {
    const props = (tri.properties ?? {}) as Record<string, unknown>;
    const a = toFiniteNumber(props.a);
    const b = toFiniteNumber(props.b);
    const c = toFiniteNumber(props.c);
    const mean = a !== undefined && b !== undefined && c !== undefined ? (a + b + c) / 3 : undefined;
    means.push(mean);

    const ring = tri.geometry.type === 'Polygon' ? (tri.geometry as { coordinates: Position[][] }).coordinates[0] : [];
    const edgeLengths: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const pa = ring[i];
      const pb = ring[(i + 1) % 3];
      if (!pa || !pb) continue;
      const d = turf.distance(turf.point([pa[0]!, pa[1]!]), turf.point([pb[0]!, pb[1]!]), {
        units: 'kilometers',
      });
      edgeLengths.push(d);
      edgeSum += d;
      edgeCount += 1;
      maxEdge = Math.max(maxEdge, d);
    }
    const areaM2 = turf.area(tri);
    if (areaM2 < 1 || (edgeLengths.length && Math.min(...edgeLengths) < 0.001)) degenerate += 1;
  }

  const values = means.filter((v): v is number => v !== undefined);
  const minValue = values.length ? Math.min(...values) : NaN;
  const maxValue = values.length ? Math.max(...values) : NaN;
  const scale = values.length > 0 ? buildTinScale(minValue, maxValue) : null;

  if (scale) {
    triangles.forEach((tri, i) => {
      const mean = means[i];
      if (mean === undefined) return;
      const symbol: FillSymbol = {
        type: 'fill',
        fillColor: scale.colorFor(mean),
        fillOpacity: 0.68,
        outlineColor: '#334155',
        outlineWidth: 0.6,
        outlineStyle: 'solid',
        pattern: 'solid',
      };
      tri.properties = { ...(tri.properties ?? {}), mean: Number(mean.toFixed(2)), symbolOverride: symbol };
    });
  }

  const vertexSet = new Set<string>();
  for (const p of tinPoints) {
    const [x, y] = p.geometry.coordinates;
    vertexSet.add(`${x.toFixed(7)},${y.toFixed(7)}`);
  }
  const avgEdge = edgeCount ? edgeSum / edgeCount : 0;
  const unit = field ? unitHintForField(field) : '';
  const warnings: string[] = [];
  if (!field) warnings.push('当前未选择数值字段：只生成三角网拓扑，不能读值。');
  if (degenerate > 0) warnings.push(`检测到 ${degenerate} 个退化三角形（极短边或零面积），先清理重复点再重跑。`);
  if (values.length > 0 && maxEdge > Math.max(avgEdge * 3, 50)) {
    warnings.push(
      `最大边长 ${maxEdge.toFixed(1)} km，明显大于平均 ${avgEdge.toFixed(1)} km，外围站点稀疏，边缘三角形不可信。`
    );
  }

  return {
    ok: true,
    triangles,
    stats: {
      inputCount: points.length,
      usedCount: tinPoints.length,
      vertexCount: vertexSet.size,
      triangleCount: triangles.length,
      avgEdgeKm: avgEdge,
      maxEdgeKm: maxEdge,
      degenerate,
      minValue,
      maxValue,
      unit,
      spacingKm: nearestSpacingKm(tinPoints),
    },
    warnings,
    legend: scale?.legend,
  };
}
