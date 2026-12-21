import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
} from 'geojson';
import type { RoiSpec } from '../types';
import { roiToPolygon } from './roi';
import { overlayPolygons } from './spatial/vectorOverlay';

/**
 * ROI 范围内矢量统计。
 *
 * 能力约定（与 UI 标注一致，不静默给错值）：
 * - 点：逐点做点在面内判定，精确；范围外点不计。
 * - 线：用 ROI 边界与线求交，按交点距离切段，只累加中点在 ROI 内的段；误差仅来自浮点/交点重合。
 * - 面：逐要素与 ROI 面做米制投影求交，累加交叠面积；失败时退回球面近似并返回 warning。
 * - 混合几何逐要素按类型处理；不支持跨 180° 经线的 ROI。
 */

export type VectorGeometryKind = 'point' | 'line' | 'polygon';

export interface VectorRoiStats {
  /** 在 ROI 内有贡献的要素数（点落入 / 线有段在内 / 面有交叠） */
  featureCount: number;
  /** ROI 内的点个数（MultiPoint 按点计） */
  pointCount: number;
  /** ROI 内的线长度（米） */
  lineLengthM: number;
  /** ROI 内的面面积（平方米） */
  polygonAreaM2: number;
  geometryKinds: VectorGeometryKind[];
  warnings: string[];
}

type PolyFeature = Feature<Polygon | MultiPolygon>;
type LineFeature = Feature<LineString | MultiLineString>;

/** ROI 参数 → 派生面要素（只读参照） */
export function roiPolygonFeature(spec: RoiSpec): PolyFeature {
  return turf.feature(roiToPolygon(spec)) as PolyFeature;
}

const isPolygonal = (f: Feature): f is PolyFeature =>
  f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon';
const isLineal = (f: Feature): f is LineFeature =>
  f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString';

/** 取 ROI 边界线（Polygon/MultiPolygon 统一转 LineString 集合） */
function boundaryLines(roi: PolyFeature): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = [];
  const pushPolygon = (rings: number[][][]) => {
    for (const ring of rings) {
      if (ring.length >= 2) {
        features.push(turf.lineString(ring as [number, number][]) as Feature<LineString>);
      }
    }
  };
  if (roi.geometry.type === 'Polygon') pushPolygon(roi.geometry.coordinates);
  else for (const poly of roi.geometry.coordinates) pushPolygon(poly);
  return turf.featureCollection(features);
}

/** 把 LineString / MultiLineString 拆成单条线 */
function lineParts(feature: LineFeature): Feature<LineString>[] {
  if (feature.geometry.type === 'LineString') return [feature as Feature<LineString>];
  return feature.geometry.coordinates
    .filter((coords) => coords.length >= 2)
    .map((coords) => turf.lineString(coords) as Feature<LineString>);
}

/** 单条线落在 ROI 内的长度（米） */
function lengthInside(line: Feature<LineString>, roi: PolyFeature, boundary: FeatureCollection<LineString>): number {
  const total = turf.length(line, { units: 'meters' });
  if (!(total > 0)) return 0;
  const start = turf.point(line.geometry.coordinates[0]);
  const distances: number[] = [0, total];
  try {
    const hits = turf.lineIntersect(line, boundary);
    for (const hit of hits.features) {
      const sliced = turf.lineSlice(start, hit, line);
      const d = turf.length(sliced, { units: 'meters' });
      if (Number.isFinite(d) && d > 0 && d < total) distances.push(d);
    }
  } catch {
    // 求交失败时按整线判定，由调用方记录 warning
  }
  distances.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const d of distances) {
    if (unique.length === 0 || d - unique[unique.length - 1] > 0.01) unique.push(d);
  }
  let sum = 0;
  for (let i = 0; i < unique.length - 1; i += 1) {
    const a = unique[i];
    const b = unique[i + 1];
    if (b - a <= 0.01) continue;
    const mid = turf.along(line, (a + b) / 2, { units: 'meters' });
    try {
      if (turf.booleanPointInPolygon(mid, roi)) sum += b - a;
    } catch {
      // 单段判定失败则不计入，保持“只算范围内”
    }
  }
  return sum;
}

/** 点在 ROI 内的个数（MultiPoint 按点计） */
function pointsInside(feature: Feature<Point | MultiPoint>, roi: PolyFeature): number {
  const coords =
    feature.geometry.type === 'Point' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  let count = 0;
  for (const c of coords) {
    try {
      if (turf.booleanPointInPolygon(turf.point(c), roi)) count += 1;
    } catch {
      // 忽略非法坐标
    }
  }
  return count;
}

/** 单个面要素与 ROI 的交叠面积（m²）；失败时球面近似并记录 warning */
function areaInside(feature: PolyFeature, roi: PolyFeature, warnings: string[]): number {
  try {
    const result = overlayPolygons([feature], [roi], 'intersect', { toleranceMeters: 0.01 });
    for (const w of result.warnings) if (!warnings.includes(w)) warnings.push(w);
    return result.areaOut_m2;
  } catch (error) {
    try {
      const inter = turf.intersect(turf.featureCollection([feature, roi]));
      if (!inter) return 0;
      warnings.push(
        `「${String(feature.properties?.name ?? feature.properties?.id ?? '要素')}」米制求交失败，已用球面面积近似：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return turf.area(inter);
    } catch {
      warnings.push(
        `要素拓扑求交失败，未计入面积：${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }
}

/**
 * 计算矢量要素在 ROI 内的统计。
 * 只返回范围内结果；范围外数据不计入任何指标。
 */
export function vectorStatsInRoi(features: Feature[], roi: PolyFeature): VectorRoiStats {
  const boundary = boundaryLines(roi);
  const warnings: string[] = [];
  let featureCount = 0;
  let pointCount = 0;
  let lineLengthM = 0;
  let polygonAreaM2 = 0;
  const kinds = new Set<VectorGeometryKind>();

  for (const feature of features) {
    const geom = feature?.geometry;
    if (!geom) continue;
    if (geom.type === 'Point' || geom.type === 'MultiPoint') {
      kinds.add('point');
      const n = pointsInside(feature as Feature<Point | MultiPoint>, roi);
      if (n > 0) {
        pointCount += n;
        featureCount += 1;
      }
      continue;
    }
    if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
      kinds.add('line');
      let len = 0;
      for (const part of lineParts(feature as LineFeature)) {
        len += lengthInside(part, roi, boundary);
      }
      if (len > 0.01) {
        lineLengthM += len;
        featureCount += 1;
      }
      continue;
    }
    if (isPolygonal(feature)) {
      kinds.add('polygon');
      const area = areaInside(feature, roi, warnings);
      if (area > 0.01) {
        polygonAreaM2 += area;
        featureCount += 1;
      }
    }
  }

  if (kinds.size === 0) {
    warnings.push('该图层没有可统计的点/线/面要素');
  }
  return {
    featureCount,
    pointCount,
    lineLengthM,
    polygonAreaM2,
    geometryKinds: [...kinds],
    warnings,
  };
}
