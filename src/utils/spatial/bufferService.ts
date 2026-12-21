/**
 * 专业缓冲区（P0-1）
 *
 * 实现方式：把要素投影到米制分析平面后，由 bufferGeometry 自行构造缓冲环
 * （side / cap / join / miterLimit / 多环 / 分段数全部真实生效），
 * 再用 turf 只做“拆分自相交”和“融合”两件拓扑收尾工作。
 *
 * 与改造前的差异：
 * - 不再调用 turf.buffer，因此 side=left/right、cap=flat/square、join=bevel/miter 都有实际效果；
 * - 面积以投影平面量算为准，不再声明为球面测地线；
 * - 自相交、零长度线、闭合线、极小距离显式处理并给出警告。
 */
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import type { BufferAnalysisParams } from '../../types';
import {
  analysisCrsForBbox,
  analysisCrsOf,
  bboxOfFeatures,
  planarAreaOfFeature,
  projectFeature,
  snapFeatureToGrid,
  unprojectFeature,
  type AnalysisCrs,
} from './analysisCrs';
import {
  bufferPolygon,
  bufferPolyline,
  circleRing,
  type BufferCap,
  type BufferJoin,
  type BufferSide,
} from './bufferGeometry';

export interface ProfessionalBufferOptions extends BufferAnalysisParams {
  /** 整圆分段数，默认 128 */
  steps?: number;
  /** 指定分析投影（默认按要素范围自动选择） */
  analysisEpsg?: string;
  /** 融合吸附容差（米），默认 0.01 */
  dissolveTolerance?: number;
  /** 尖角限制（尖角长度 / 半径），默认 2 */
  miterLimit?: number;
  /** 最大偏离容差（米），0 表示只用 steps */
  maxDeviation?: number;
  /** 多环 / 分级环带 */
  multiRing?: boolean;
  /** 多个距离（数字数组或逗号/分号分隔的字符串），与 distance 二选一 */
  distances?: Array<number | string> | string;
  /** 融合方式：全部 / 按字段 / 不融合 */
  dissolveMethod?: 'all' | 'field' | 'none';
  dissolveField?: string;
}

export interface ProfessionalBufferResult {
  features: Feature<Polygon | MultiPolygon>[];
  distanceMeters: number;
  distancesMeters: number[];
  method: 'projected-planar';
  analysisEpsg: string;
  /** 投影平面面积合计（平方米） */
  areaM2: number;
  inputCount: number;
  failed: Array<{ index: number; reason: string }>;
  warnings: string[];
}

const UNIT_TO_METERS: Record<BufferAnalysisParams['unit'], number> = {
  meters: 1,
  kilometers: 1000,
  miles: 1609.344,
  feet: 0.3048,
};

const MIN_DISTANCE = 0.001;

/** 米制缓冲半径（对外统一） */
export function bufferDistanceInMeters(distance: number, unit: BufferAnalysisParams['unit']): number {
  return distance * (UNIT_TO_METERS[unit] ?? 1);
}

/** 解析多环距离：支持 "500,1000;2000" 或数字数组 */
export function resolveBufferDistances(params: ProfessionalBufferOptions): number[] {
  const unitFactor = UNIT_TO_METERS[params.unit] ?? 1;
  const raw = params.distances;
  const values: number[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) values.push(Number(item));
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const token of raw.split(/[,;，；\s]+/).filter(Boolean)) values.push(Number(token));
  }
  if (!values.length) values.push(params.distance);
  const meters = values
    .map((v) => v * unitFactor)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  const unique = meters.filter((v, i) => i === 0 || Math.abs(v - meters[i - 1]!) > 1e-9);
  if (!unique.length) throw new Error('缓冲距离必须大于 0');
  for (const d of unique) {
    if (d <= 0) throw new Error('缓冲距离必须大于 0');
    if (d < MIN_DISTANCE) {
      throw new Error(`缓冲距离 ${d} m 小于最小可解析距离 ${MIN_DISTANCE} m，请把距离调大或切换更小单位`);
    }
  }
  return unique;
}

type PolyFeature = Feature<Polygon | MultiPolygon>;

function normalizeCap(cap: BufferCap | undefined): BufferCap {
  return cap === 'flat' || cap === 'square' ? cap : 'round';
}

function normalizeJoin(join: ProfessionalBufferOptions['join']): BufferJoin {
  if (join === 'mitre' || join === 'miter') return 'miter';
  if (join === 'bevel') return 'bevel';
  return 'round';
}

function geometryKinds(features: Feature[]): { hasPoint: boolean; hasLine: boolean; hasPolygon: boolean } {
  let hasPoint = false;
  let hasLine = false;
  let hasPolygon = false;
  for (const f of features) {
    const t = f.geometry?.type;
    if (!t) continue;
    if (t === 'Point' || t === 'MultiPoint') hasPoint = true;
    else if (t === 'LineString' || t === 'MultiLineString') hasLine = true;
    else if (t === 'Polygon' || t === 'MultiPolygon') hasPolygon = true;
  }
  return { hasPoint, hasLine, hasPolygon };
}

/** 把自相交的环拆成简单多边形；拆出多块时做并集，避免重叠区域重复计面积 */
function finalizeRing(rings: Array<Array<[number, number]>>, warnings: string[]): PolyFeature | null {
  if (!rings.length) return null;
  const polygon: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: rings as Position[][] },
  };
  try {
    const unkinked = turf.unkinkPolygon(polygon);
    if (unkinked.features.length > 1) {
      warnings.push(`检测到几何自相交，已拆分为 ${unkinked.features.length} 个简单多边形并合并`);
      const merged = turf.union(turf.featureCollection(unkinked.features as PolyFeature[]));
      if (merged) return merged;
    }
    if (unkinked.features.length === 1) return unkinked.features[0] as PolyFeature;
  } catch {
    /* 拆解失败时退回原始环，交由后续面积/渲染处理 */
  }
  return polygon;
}

/** 对单个要素在指定距离上构造缓冲面 */
function bufferOne(
  feature: Feature,
  distance: number,
  opts: {
    side: BufferSide;
    cap: BufferCap;
    join: BufferJoin;
    steps: number;
    miterLimit: number;
    maxDeviation: number;
  },
  warnings: string[]
): PolyFeature[] {
  const geometry = feature.geometry;
  if (!geometry) return [];
  const planar = {
    distance,
    side: opts.side,
    cap: opts.cap,
    join: opts.join,
    steps: opts.steps,
    miterLimit: opts.miterLimit,
    maxDeviation: opts.maxDeviation,
  };
  const out: PolyFeature[] = [];
  const push = (rings: Array<Array<[number, number]>>, localWarnings: string[]) => {
    warnings.push(...localWarnings);
    const built = finalizeRing(rings, warnings);
    if (built) out.push(built);
  };
  /** 把同一多部件要素的多个缓冲面合并成一个 MultiPolygon，避免输出要素重复且属性 id 冲突 */
  const combineParts = (parts: PolyFeature[]): PolyFeature | null => {
    if (!parts.length) return null;
    if (parts.length === 1) return parts[0]!;
    const polygons: number[][][][] = [];
    for (const part of parts) {
      if (part.geometry.type === 'Polygon') polygons.push(part.geometry.coordinates as number[][][]);
      else polygons.push(...(part.geometry.coordinates as number[][][][]));
    }
    if (!polygons.length) return null;
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'MultiPolygon', coordinates: polygons },
    };
  };

  switch (geometry.type) {
    case 'Point': {
      push([circleRing(geometry.coordinates as [number, number], distance, opts.steps)], []);
      break;
    }
    case 'MultiPoint': {
      for (const c of geometry.coordinates) {
        push([circleRing(c as [number, number], distance, opts.steps)], []);
      }
      break;
    }
    case 'LineString': {
      const r = bufferPolyline(geometry.coordinates as Array<[number, number]>, planar);
      if (r.polygons.length) push(r.polygons[0]!, r.warnings);
      else warnings.push(...r.warnings);
      break;
    }
    case 'MultiLineString': {
      const parts: PolyFeature[] = [];
      for (const line of geometry.coordinates) {
        const r = bufferPolyline(line as Array<[number, number]>, planar);
        if (!r.polygons.length) {
          warnings.push(...r.warnings);
          continue;
        }
        warnings.push(...r.warnings);
        const built = finalizeRing(r.polygons[0]!, warnings);
        if (built) parts.push(built);
      }
      const combined = combineParts(parts);
      if (combined) out.push(combined);
      break;
    }
    case 'Polygon': {
      const r = bufferPolygon(geometry.coordinates as Array<Array<[number, number]>>, planar);
      if (r.polygons.length) push(r.polygons[0]!, r.warnings);
      else warnings.push(...r.warnings);
      break;
    }
    case 'MultiPolygon': {
      const parts: PolyFeature[] = [];
      for (const poly of geometry.coordinates) {
        const r = bufferPolygon(poly as Array<Array<[number, number]>>, planar);
        if (!r.polygons.length) {
          warnings.push(...r.warnings);
          continue;
        }
        warnings.push(...r.warnings);
        const built = finalizeRing(r.polygons[0]!, warnings);
        if (built) parts.push(built);
      }
      const combined = combineParts(parts);
      if (combined) out.push(combined);
      break;
    }
    default:
      warnings.push(`不支持的几何类型 ${geometry.type}，已跳过`);
  }
  return out;
}

/** 融合一组缓冲面（投影平面内） */
function unionAll(features: PolyFeature[], tolerance: number, warnings: string[]): PolyFeature | null {
  if (!features.length) return null;
  const prepared = tolerance > 0 ? features.map((f) => snapFeatureToGrid(f, tolerance) as PolyFeature) : features;
  if (prepared.length === 1) return prepared[0]!;
  try {
    const merged = turf.union(turf.featureCollection(prepared));
    if (merged) return merged as PolyFeature;
    warnings.push('融合结果为空，已返回未融合的缓冲面');
  } catch (error) {
    warnings.push(`融合失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return null;
}

function groupKey(feature: Feature, field: string): string {
  const value = feature.properties?.[field];
  return value === undefined || value === null ? '__empty__' : String(value);
}

export function createBufferPro(
  features: Feature[],
  params: ProfessionalBufferOptions
): ProfessionalBufferResult {
  if (!features.length) throw new Error('没有可缓冲的要素');
  const distances = resolveBufferDistances(params);
  const distanceMeters = distances[distances.length - 1]!;
  const warnings: string[] = [];
  const failed: Array<{ index: number; reason: string }> = [];

  const kinds = geometryKinds(features);
  let side: BufferSide = params.side ?? 'both';
  if (side !== 'both' && !kinds.hasLine) {
    warnings.push('单侧缓冲只对线要素有意义；当前输入没有线要素，已按双侧处理');
    side = 'both';
  } else if (side !== 'both' && kinds.hasPolygon) {
    warnings.push('输入包含面要素，面缓冲只能双侧；面要素按双侧处理');
  }
  const cap = normalizeCap(params.cap);
  if (cap !== 'round' && !kinds.hasLine) {
    warnings.push('端点类型只影响线要素端点；当前输入没有线要素，端点类型不生效');
  }
  const join = normalizeJoin(params.join);

  const bbox = bboxOfFeatures(features);
  const crs: AnalysisCrs = params.analysisEpsg
    ? analysisCrsOf(params.analysisEpsg)
    : analysisCrsForBbox(bbox);

  const steps = Math.max(8, Math.min(512, Math.floor(params.steps ?? 128)));
  const miterLimit = Math.max(1, params.miterLimit ?? 2);
  const maxDeviation = Math.max(0, params.maxDeviation ?? 0);
  const tolerance = Math.max(0, params.dissolveTolerance ?? 0.01);
  const dissolve = params.dissolve ?? false;
  const dissolveMethod = params.dissolveMethod ?? 'all';
  const dissolveField = (params.dissolveField ?? '').trim();
  const multiRing = !!params.multiRing && distances.length > 1;

  if (params.multiRing && distances.length <= 1) {
    warnings.push('多环已开启，但只提供了 1 个距离；请用逗号或分号分隔多个距离');
  }
  if (dissolve && dissolveMethod === 'field' && !dissolveField) {
    warnings.push('融合方式为“按字段融合”，但未填写字段名；已退回“全部融合”');
  }

  // 投影
  const projected: Array<{ feature: Feature; index: number }> = [];
  features.forEach((feature, index) => {
    if (!feature.geometry) {
      failed.push({ index, reason: '要素缺少几何' });
      return;
    }
    try {
      projected.push({ feature: projectFeature(feature, crs), index });
    } catch (error) {
      failed.push({ index, reason: error instanceof Error ? error.message : String(error) });
    }
  });
  if (!projected.length) {
    throw new Error(`缓冲全部失败：${failed.map((f) => `#${f.index} ${f.reason}`).join('；')}`);
  }

  /** 某一距离下按要素构造（未融合） */
  const buildAt = (distance: number) => {
    const items: Array<{ feature: PolyFeature; source: Feature; index: number }> = [];
    let partSeq = 0;
    for (const { feature, index } of projected) {
      const built = bufferOne(feature, distance, { side, cap, join, steps, miterLimit, maxDeviation }, warnings);
      if (!built.length) {
        failed.push({ index, reason: `缓冲距离 ${distance} m 未生成有效面` });
        continue;
      }
      for (const geom of built) {
        const srcProps = { ...(feature.properties ?? {}) } as Record<string, unknown>;
        const rawId = srcProps.id;
        const baseId =
          rawId !== undefined && rawId !== null && String(rawId).trim()
            ? String(rawId)
            : `feature-${index}`;
        // 缓冲结果必须拥有唯一 id：同一源要素可能输出多个面（如多部件/多环），
        // 否则地图按 feature.id 建索引时会互相覆盖，表现为“部分线条没有缓冲”。
        const uniqueId = `${baseId}__buf_${partSeq++}`;
        items.push({
          feature: { ...geom, properties: { ...srcProps, id: uniqueId } },
          source: feature,
          index,
        });
      }
    }
    return items;
  };

  const output: PolyFeature[] = [];
  let areaM2 = 0;

  if (multiRing) {
    let previous: PolyFeature | null = null;
    distances.forEach((distance, ringIndex) => {
      const items = buildAt(distance);
      const merged = unionAll(items.map((i) => i.feature), tolerance, warnings);
      if (!merged) return;
      let band: PolyFeature | null = merged;
      if (previous) {
        try {
          band = turf.difference(turf.featureCollection([merged, previous])) as PolyFeature | null;
        } catch (error) {
          warnings.push(`环带 ${ringIndex + 1} 差集失败：${error instanceof Error ? error.message : String(error)}`);
          band = null;
        }
      }
      previous = merged;
      if (!band) return;
      areaM2 += planarAreaOfFeature(band);
      output.push({
        ...band,
        properties: {
          buffer_distance_m: distance,
          ring_index: ringIndex + 1,
          ring_type: ringIndex === 0 ? 'inner' : 'band',
        },
      });
    });
  } else {
    const items = buildAt(distanceMeters);
    const shouldDissolve = dissolve && dissolveMethod !== 'none' && items.length > 1;
    if (shouldDissolve) {
      const groups = new Map<string, typeof items>();
      for (const item of items) {
        const key =
          dissolveMethod === 'field' && dissolveField ? groupKey(item.source, dissolveField) : '__all__';
        const bucket = groups.get(key) ?? [];
        bucket.push(item);
        groups.set(key, bucket);
      }
      for (const [key, bucket] of groups) {
        const merged = unionAll(bucket.map((b) => b.feature), tolerance, warnings);
        if (!merged) {
          for (const b of bucket) {
            areaM2 += planarAreaOfFeature(b.feature);
            output.push({
              ...b.feature,
              properties: { ...(b.feature.properties ?? {}), buffer_distance_m: distanceMeters },
            });
          }
          continue;
        }
        areaM2 += planarAreaOfFeature(merged);
        const props: Record<string, unknown> = { buffer_distance_m: distanceMeters };
        if (dissolveMethod === 'field' && dissolveField) props[dissolveField] = key === '__empty__' ? null : key;
        output.push({ ...merged, properties: props });
      }
      if (dissolveMethod === 'field' && dissolveField) {
        const values = new Set(items.map((i) => groupKey(i.source, dissolveField)));
        warnings.push(`按字段「${dissolveField}」融合：${items.length} 个缓冲面 -> ${values.size} 个要素`);
      }
    } else {
      for (const item of items) {
        areaM2 += planarAreaOfFeature(item.feature);
        output.push({
          ...item.feature,
          properties: { ...(item.feature.properties ?? {}), buffer_distance_m: distanceMeters },
        });
      }
    }
  }

  if (!output.length) {
    throw new Error(`缓冲全部失败：${failed.map((f) => `#${f.index} ${f.reason}`).join('；') || '未生成有效面'}`);
  }

  const unprojected = output.map((f) => unprojectFeature(f, crs) as PolyFeature);
  return {
    features: unprojected,
    distanceMeters,
    distancesMeters: distances,
    method: 'projected-planar',
    analysisEpsg: crs.epsg,
    areaM2,
    inputCount: features.length,
    failed,
    warnings,
  };
}

/**
 * 缓冲圆度检验（验收/自测用，不参与业务）：
 * 以质心为圆心，用球面测地距离统计顶点半径。
 */
export function radialErrorStats(
  feature: Feature<Polygon | MultiPolygon>,
  expectedRadiusMeters: number
): { min: number; max: number; maxAbsError: number; mean: number } {
  const center = turf.centerOfMass(feature);
  const rings: number[][][] =
    feature.geometry.type === 'Polygon' ? feature.geometry.coordinates : feature.geometry.coordinates.flat();
  const distances: number[] = [];
  for (const ring of rings) {
    for (const coord of ring) {
      distances.push(turf.distance(center, turf.point([coord[0]!, coord[1]!]), { units: 'meters' }));
    }
  }
  const min = Math.min(...distances);
  const max = Math.max(...distances);
  const mean = distances.reduce((s, d) => s + d, 0) / distances.length;
  return {
    min,
    max,
    maxAbsError: Math.max(Math.abs(min - expectedRadiusMeters), Math.abs(max - expectedRadiusMeters)),
    mean,
  };
}
