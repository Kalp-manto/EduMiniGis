/**
 * 通用选址分析引擎（Site Selection）
 *
 * 思路与城市设施选址通用流程一致：
 *   研究区裁剪 → 属性条件筛选 → 限制条件排除（缓冲区/禁建区擦除）
 *   → 适宜条件覆盖度与加权评分 → 面积阈值筛选 → 候选地块排序
 *
 * 设计约束：
 * - 与具体情景无关：图层、字段、缓冲距离、权重、面积阈值全部由调用方传入；
 * - 所有距离/面积均在米制分析投影下计算，避免经纬度平面直接量算；
 * - 保留每个候选地块的原始属性，并追加 site_rank / site_score / site_area_ha 等结果字段；
 * - 不修改输入图层，返回 EPSG:4326 的候选地块要素与统计摘要。
 */
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Point, Polygon, Position } from 'geojson';
import {
  analysisCrsForBbox,
  analysisCrsOf,
  bboxOfFeatures,
  planarAreaOfFeature,
  projectFeature,
  unprojectFeature,
  type AnalysisCrs,
} from './analysisCrs';
import { createBufferPro } from './bufferService';

export type SiteFilterOp = '=' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'in';

export interface SiteAttributeFilter {
  field: string;
  op: SiteFilterOp;
  value: string;
}

export interface SiteLayerInput {
  id: string;
  name: string;
  features: Feature[];
}

export interface SiteConstraintRule {
  id: string;
  label: string;
  layerId: string;
  /** 缓冲距离（米）；0 表示直接使用面图层作为限制区 */
  bufferMeters: number;
}

export interface SiteSuitabilityRule {
  id: string;
  label: string;
  layerId: string;
  /** 缓冲距离（米）；0 表示直接使用面图层作为适宜区 */
  bufferMeters: number;
  /** 权重（任意正数，最终按权重归一化到 0~100） */
  weight: number;
  /** 是否必须满足（覆盖度低于 minCoverage 时直接排除） */
  required?: boolean;
  /** 必需条件的最小覆盖度（0~1，默认 0.5） */
  minCoverage?: number;
}

export interface SiteSelectionConfig {
  parcels: SiteLayerInput;
  studyArea?: SiteLayerInput | null;
  constraints?: Array<{ rule: SiteConstraintRule; layer: SiteLayerInput }>;
  suitability?: Array<{ rule: SiteSuitabilityRule; layer: SiteLayerInput }>;
  attributeFilters?: SiteAttributeFilter[];
  minAreaHa: number;
  maxAreaHa?: number;
  /** 指定分析投影；缺省按全部输入范围自动选择 */
  analysisEpsg?: string;
}

export interface SiteRuleStat {
  id: string;
  label: string;
  layerName: string;
  bufferMeters: number;
  weight: number;
  required: boolean;
  minCoverage: number;
  /** 最终候选地块的平均覆盖度（0~1） */
  avgCoverage: number;
  /** 最终候选地块到该图层要素的平均最近距离（米；无数据时为 null） */
  avgDistanceM: number | null;
  /** 最终候选地块中覆盖度达到 minCoverage 的数量 */
  passCount: number;
}

export interface SiteSelectionSummary {
  inputCount: number;
  afterAttributeCount: number;
  afterStudyClipCount: number;
  afterConstraintCount: number;
  afterRequiredCount: number;
  afterAreaCount: number;
  finalCount: number;
  excludedByAttribute: number;
  excludedByConstraint: number;
  excludedByRequired: number;
  excludedByArea: number;
  topScore: number;
  averageScore: number;
  totalFinalAreaHa: number;
  analysisEpsg: string;
}

export interface SiteCandidateBrief {
  rank: number;
  name: string;
  areaHa: number;
  score: number;
  properties: Record<string, unknown>;
}

export interface SiteSelectionResult {
  features: Feature<Polygon | MultiPolygon>[];
  summary: SiteSelectionSummary;
  ruleStats: SiteRuleStat[];
  topSites: SiteCandidateBrief[];
  warnings: string[];
}

type PolyFeature = Feature<Polygon | MultiPolygon>;

const isPolygonal = (feature: Feature): feature is PolyFeature =>
  feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon';

const round = (value: number, digits = 3): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

function featureName(feature: Feature, rank: number): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidates = ['name', 'parcel_name', 'title', 'parcel_id', 'id', 'site_id'];
  for (const key of candidates) {
    const value = props[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value);
  }
  return `候选地块 ${rank}`;
}

function matchesFilter(props: Record<string, unknown>, filter: SiteAttributeFilter): boolean {
  const raw = props[filter.field];
  const op = filter.op;
  const expected = filter.value.trim();
  if (op === 'in') {
    const list = expected
      .split(/[,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!list.length) return true;
    return list.some((item) => String(raw ?? '').trim() === item);
  }
  if (op === 'contains') return String(raw ?? '').includes(expected);
  const numOps: SiteFilterOp[] = ['>', '>=', '<', '<='];
  if (numOps.includes(op)) {
    const a = Number(raw);
    const b = Number(expected);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (op === '>') return a > b;
    if (op === '>=') return a >= b;
    if (op === '<') return a < b;
    return a <= b;
  }
  const left = String(raw ?? '').trim();
  if (op === '!=') return left !== expected;
  return left === expected;
}

function unionFeatures(features: Feature[]): Feature | null {
  if (!features.length) return null;
  if (features.length === 1) return features[0]!;
  try {
    const merged = turf.union(turf.featureCollection(features as never));
    return (merged as Feature | null) ?? null;
  } catch {
    return null;
  }
}

/** 为规则/限制图层构造分析投影下的覆盖面（面集合） */
function buildCoveragePolys(
  layer: SiteLayerInput,
  bufferMeters: number,
  crs: AnalysisCrs,
  warnings: string[],
  label: string,
): PolyFeature[] {
  if (!layer.features.length) {
    warnings.push(`图层「${layer.name}」没有要素，${label}已跳过`);
    return [];
  }
  if (bufferMeters > 0) {
    try {
      const buffered = createBufferPro(layer.features, {
        distance: bufferMeters,
        unit: 'meters',
        dissolve: true,
        dissolveMethod: 'all',
        analysisEpsg: crs.epsg,
      });
      return buffered.features.map((f) => projectFeature(f, crs) as PolyFeature);
    } catch (error) {
      warnings.push(
        `图层「${layer.name}」缓冲失败（${error instanceof Error ? error.message : String(error)}），${label}已跳过`,
      );
      return [];
    }
  }
  const polygons = layer.features.filter(isPolygonal);
  if (polygons.length < layer.features.length) {
    warnings.push(`图层「${layer.name}」含非面要素且缓冲距离为 0，仅使用其中 ${polygons.length} 个面要素`);
  }
  if (!polygons.length) {
    warnings.push(`图层「${layer.name}」没有面要素且缓冲距离为 0，${label}已跳过`);
    return [];
  }
  return polygons.map((f) => projectFeature(f, crs) as PolyFeature);
}

/** 投影平面内点到线段的最近距离（米） */
function pointToSegmentDistance(p: Position, a: Position, b: Position): number {
  const px = p[0] as number;
  const py = p[1] as number;
  const ax = a[0] as number;
  const ay = a[1] as number;
  const bx = b[0] as number;
  const by = b[1] as number;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointToRingDistance(p: Position, ring: Position[]): number {
  let min = Infinity;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const d = pointToSegmentDistance(p, ring[i]!, ring[i + 1]!);
    if (d < min) min = d;
  }
  return min;
}

function pointInRing(p: Position, ring: Position[]): boolean {
  const x = p[0] as number;
  const y = p[1] as number;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i]![0] as number;
    const yi = ring[i]![1] as number;
    const xj = ring[j]![0] as number;
    const yj = ring[j]![1] as number;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointToGeometryDistance(point: Position, geometry: Feature['geometry']): number {
  if (!geometry) return Infinity;
  switch (geometry.type) {
    case 'Point':
      return Math.hypot(
        (point[0] as number) - (geometry.coordinates[0] as number),
        (point[1] as number) - (geometry.coordinates[1] as number),
      );
    case 'MultiPoint':
      return geometry.coordinates.reduce(
        (min, c) =>
          Math.min(
            min,
            Math.hypot((point[0] as number) - (c[0] as number), (point[1] as number) - (c[1] as number)),
          ),
        Infinity,
      );
    case 'LineString':
      return pointToRingDistance(point, geometry.coordinates as Position[]);
    case 'MultiLineString':
      return geometry.coordinates.reduce(
        (min, line) => Math.min(min, pointToRingDistance(point, line as Position[])),
        Infinity,
      );
    case 'Polygon': {
      const rings = geometry.coordinates as Position[][];
      if (rings[0] && pointInRing(point, rings[0])) return 0;
      return rings.reduce((min, ring) => Math.min(min, pointToRingDistance(point, ring)), Infinity);
    }
    case 'MultiPolygon': {
      let min = Infinity;
      for (const poly of geometry.coordinates as Position[][][]) {
        if (poly[0] && pointInRing(point, poly[0])) return 0;
        for (const ring of poly) min = Math.min(min, pointToRingDistance(point, ring));
      }
      return min;
    }
    default:
      return Infinity;
  }
}

function centroidOf(feature: Feature): Position {
  try {
    const c = turf.centroid(feature as never);
    return c.geometry.coordinates as Position;
  } catch {
    const bbox = turf.bbox(feature as never);
    return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  }
}

function nearestDistanceMeters(centroid: Position, projectedFeatures: Feature[]): number | null {
  let min = Infinity;
  for (const f of projectedFeatures) {
    const d = pointToGeometryDistance(centroid, f.geometry);
    if (d < min) min = d;
  }
  return Number.isFinite(min) ? min : null;
}

function intersectionAreaM2(parcel: PolyFeature, coverageUnion: Feature | null): number {
  if (!coverageUnion) return 0;
  try {
    const inter = turf.intersect(turf.featureCollection([parcel, coverageUnion] as never));
    if (!inter) return 0;
    return Math.max(0, planarAreaOfFeature(inter as Feature));
  } catch {
    return 0;
  }
}

function differenceParcel(parcel: PolyFeature, exclusionUnion: Feature): PolyFeature | null {
  try {
    const diff = turf.difference(turf.featureCollection([parcel, exclusionUnion] as never));
    if (!diff) return null;
    return { ...(diff as PolyFeature), properties: { ...(parcel.properties ?? {}) } };
  } catch {
    return null;
  }
}

/** 执行通用选址分析 */
export function runSiteSelection(config: SiteSelectionConfig): SiteSelectionResult {
  const warnings: string[] = [];
  const constraints = config.constraints ?? [];
  const suitability = config.suitability ?? [];
  const attributeFilters = (config.attributeFilters ?? []).filter((f) => f.field.trim() && f.value.trim());

  const parcelFeatures = config.parcels.features.filter(isPolygonal);
  if (!parcelFeatures.length) {
    throw new Error(`候选地块图层「${config.parcels.name}」没有有效面要素`);
  }
  if (parcelFeatures.length < config.parcels.features.length) {
    warnings.push(
      `候选地块图层含 ${config.parcels.features.length - parcelFeatures.length} 个非面要素，已忽略`,
    );
  }

  const allFeatures: Feature[] = [
    ...config.parcels.features,
    ...(config.studyArea?.features ?? []),
    ...constraints.flatMap((c) => c.layer.features),
    ...suitability.flatMap((s) => s.layer.features),
  ];
  const bbox = bboxOfFeatures(allFeatures);
  const crs: AnalysisCrs = config.analysisEpsg ? analysisCrsOf(config.analysisEpsg) : analysisCrsForBbox(bbox);

  // 1) 属性筛选
  const inputCount = parcelFeatures.length;
  const afterAttr = parcelFeatures.filter((feature) => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    return attributeFilters.every((filter) => matchesFilter(props, filter));
  });
  const excludedByAttribute = inputCount - afterAttr.length;

  // 2) 投影 + 研究区裁剪
  let working: Array<{ feature: PolyFeature; props: Record<string, unknown> }> = afterAttr.map((f) => ({
    feature: projectFeature(f, crs) as PolyFeature,
    props: { ...((f.properties ?? {}) as Record<string, unknown>) },
  }));

  if (config.studyArea && config.studyArea.features.length) {
    const studyPolys = config.studyArea.features
      .filter(isPolygonal)
      .map((f) => projectFeature(f, crs) as PolyFeature);
    const studyUnion = unionFeatures(studyPolys);
    if (!studyUnion) {
      warnings.push(`研究区图层「${config.studyArea.name}」无法合并，已跳过研究区裁剪`);
    } else {
      const clipped: typeof working = [];
      for (const item of working) {
        try {
          const inter = turf.intersect(turf.featureCollection([item.feature, studyUnion] as never));
          if (!inter) continue;
          clipped.push({
            feature: { ...(inter as PolyFeature), properties: item.props },
            props: item.props,
          });
        } catch {
          warnings.push('部分候选地块在研究区裁剪时失败，已跳过');
        }
      }
      working = clipped;
    }
  }
  const afterStudyClipCount = working.length;

  // 3) 限制条件排除
  for (const { rule, layer } of constraints) {
    if (!layer.features.length) {
      warnings.push(`限制图层「${layer.name}」为空，已跳过`);
      continue;
    }
    const polys = buildCoveragePolys(layer, Math.max(0, rule.bufferMeters), crs, warnings, '限制条件');
    if (!polys.length) continue;
    const exclusionUnion = unionFeatures(polys);
    if (!exclusionUnion) {
      warnings.push(`限制条件「${rule.label || layer.name}」无法合并，已跳过`);
      continue;
    }
    const next: typeof working = [];
    for (const item of working) {
      const diff = differenceParcel(item.feature, exclusionUnion);
      if (!diff) continue;
      const area = planarAreaOfFeature(diff);
      if (area <= 1e-6) continue;
      next.push({ feature: diff, props: item.props });
    }
    working = next;
  }
  const afterConstraintCount = working.length;
  const excludedByConstraint = afterStudyClipCount - afterConstraintCount;

  // 4) 适宜条件：计算覆盖度、距离与得分
  const suitabilityPrepared = suitability.map(({ rule, layer }) => {
    const polys = buildCoveragePolys(layer, Math.max(0, rule.bufferMeters), crs, warnings, '适宜条件');
    const union = unionFeatures(polys);
    const projectedFeatures = layer.features.map((f) => projectFeature(f, crs));
    return { rule, layer, union, projectedFeatures };
  });
  const totalWeight = suitabilityPrepared.reduce(
    (sum, item) => sum + (Number.isFinite(item.rule.weight) && item.rule.weight > 0 ? item.rule.weight : 0),
    0,
  );
  if (!suitabilityPrepared.length) warnings.push('未设置适宜性条件，所有候选地块得分为 0');
  else if (totalWeight <= 0) warnings.push('适宜性条件权重全部无效，所有候选地块得分为 0');

  interface Scored {
    feature: PolyFeature;
    props: Record<string, unknown>;
    areaHa: number;
    score: number;
    coverages: Record<string, number>;
    distances: Record<string, number | null>;
  }
  const scored: Scored[] = [];
  let excludedByRequired = 0;
  let excludedByArea = 0;

  for (const item of working) {
    const areaM2 = planarAreaOfFeature(item.feature);
    if (!Number.isFinite(areaM2) || areaM2 <= 0) continue;
    const centroid = centroidOf(item.feature);
    const coverages: Record<string, number> = {};
    const distances: Record<string, number | null> = {};
    let weightedSum = 0;
    let requiredOk = true;

    for (const { rule, layer, union, projectedFeatures } of suitabilityPrepared) {
      const interArea = intersectionAreaM2(item.feature, union);
      const coverage = clamp01(interArea / areaM2);
      coverages[rule.id] = coverage;
      distances[rule.id] = nearestDistanceMeters(centroid, projectedFeatures);
      const weight = Number.isFinite(rule.weight) && rule.weight > 0 ? rule.weight : 0;
      weightedSum += weight * coverage;
      if (rule.required && coverage < (rule.minCoverage ?? 0.5)) {
        requiredOk = false;
        warnings.push(
          `候选地块「${featureName(item.feature, 0)}」未满足必需条件「${rule.label || layer.name}」（覆盖度 ${(coverage * 100).toFixed(0)}% < ${((rule.minCoverage ?? 0.5) * 100).toFixed(0)}%）`,
        );
      }
    }

    if (!requiredOk) {
      excludedByRequired += 1;
      continue;
    }

    const areaHa = areaM2 / 10000;
    const minArea = Number.isFinite(config.minAreaHa) ? Math.max(0, config.minAreaHa) : 0;
    const maxArea = Number.isFinite(config.maxAreaHa) ? (config.maxAreaHa as number) : Infinity;
    if (areaHa < minArea || areaHa > maxArea) {
      excludedByArea += 1;
      continue;
    }

    const score = totalWeight > 0 ? (weightedSum / totalWeight) * 100 : 0;
    const props: Record<string, unknown> = {
      ...item.props,
      site_area_ha: round(areaHa, 3),
      site_area_m2: Math.round(areaM2),
      site_score: round(score, 1),
    };
    for (const { rule } of suitabilityPrepared) {
      props[`site_cov_${rule.id}`] = round(coverages[rule.id] ?? 0, 3);
      const dist = distances[rule.id];
      props[`site_dist_${rule.id}_m`] = dist === null || dist === undefined ? null : Math.round(dist);
    }
    scored.push({
      feature: { ...item.feature, properties: props },
      props,
      areaHa,
      score,
      coverages,
      distances,
    });
  }

  // 5) 排序与输出
  scored.sort((a, b) => b.score - a.score || b.areaHa - a.areaHa);
  const features: Feature<Polygon | MultiPolygon>[] = [];
  const topSites: SiteCandidateBrief[] = [];
  const ruleAccum = new Map<string, { coverage: number; distanceSum: number; distanceCount: number; pass: number }>();

  scored.forEach((item, index) => {
    const rank = index + 1;
    const props: Record<string, unknown> = { ...item.props, site_rank: rank };
    const projected: PolyFeature = { ...item.feature, properties: props };
    const output = unprojectFeature(projected, crs) as PolyFeature;
    const finalFeature: PolyFeature = { ...output, properties: props };
    features.push(finalFeature);
    const name = featureName(finalFeature, rank);
    if (rank <= 10) {
      topSites.push({ rank, name, areaHa: item.areaHa, score: item.score, properties: props });
    }
    for (const { rule } of suitabilityPrepared) {
      const entry = ruleAccum.get(rule.id) ?? { coverage: 0, distanceSum: 0, distanceCount: 0, pass: 0 };
      entry.coverage += item.coverages[rule.id] ?? 0;
      const d = item.distances[rule.id];
      if (d !== null && d !== undefined && Number.isFinite(d)) {
        entry.distanceSum += d;
        entry.distanceCount += 1;
      }
      if ((item.coverages[rule.id] ?? 0) >= (rule.minCoverage ?? 0.5)) entry.pass += 1;
      ruleAccum.set(rule.id, entry);
    }
  });

  const ruleStats: SiteRuleStat[] = suitabilityPrepared.map(({ rule, layer }) => {
    const acc = ruleAccum.get(rule.id);
    const count = scored.length || 1;
    return {
      id: rule.id,
      label: rule.label || layer.name,
      layerName: layer.name,
      bufferMeters: Math.max(0, rule.bufferMeters),
      weight: Number.isFinite(rule.weight) ? rule.weight : 0,
      required: !!rule.required,
      minCoverage: rule.minCoverage ?? 0.5,
      avgCoverage: acc ? round(acc.coverage / count, 3) : 0,
      avgDistanceM: acc && acc.distanceCount > 0 ? Math.round(acc.distanceSum / acc.distanceCount) : null,
      passCount: acc ? acc.pass : 0,
    };
  });

  const finalCount = scored.length;
  const topScore = finalCount ? round(Math.max(...scored.map((s) => s.score)), 1) : 0;
  const averageScore = finalCount
    ? round(scored.reduce((sum, s) => sum + s.score, 0) / finalCount, 1)
    : 0;
  const totalFinalAreaHa = round(scored.reduce((sum, s) => sum + s.areaHa, 0), 3);

  return {
    features,
    summary: {
      inputCount,
      afterAttributeCount: afterAttr.length,
      afterStudyClipCount,
      afterConstraintCount,
      afterRequiredCount: afterConstraintCount - excludedByRequired,
      afterAreaCount: finalCount,
      finalCount,
      excludedByAttribute,
      excludedByConstraint,
      excludedByRequired,
      excludedByArea,
      topScore,
      averageScore,
      totalFinalAreaHa,
      analysisEpsg: crs.epsg,
    },
    ruleStats,
    topSites,
    warnings,
  };
}
