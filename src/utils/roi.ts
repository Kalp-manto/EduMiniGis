import * as turf from '@turf/turf';
import type { Feature, Point as GeoPoint, Polygon } from 'geojson';
import type { FeatureProperties, RoiSpec } from '../types';

/**
 * ROI（感兴趣区域）/ POI（感兴趣点）纯函数工具集。
 *
 * 设计约定：
 * - ROI 的真源是 `RoiSpec` 参数，地图上的面由 `roiDerivedFeature` 派生，只读；
 * - POI 只做点位定位与周边检索，不参与任何区域统计；
 * - 全部使用 turf 球面计算，不引入自定义平面近似。
 */

/** 圆形 ROI 的折线近似步数（与 turf.circle 默认一致，面积偏差约 -0.16%） */
export const ROI_CIRCLE_STEPS = 64;
/** ROI 最小边长 / 半径（米） */
export const ROI_MIN_SIZE_M = 1;
/** ROI 最大边长 / 半径（米） */
export const ROI_MAX_SIZE_M = 2_000_000;

type LngLat = [number, number];

/** 归一化旋转角到 [0, 360) */
export function normalizeRotation(deg?: number): number {
  const d = typeof deg === 'number' && Number.isFinite(deg) ? deg : 0;
  return ((d % 360) + 360) % 360;
}

/** 校验 ROI 参数，返回错误文案（null 表示合法） */
export function validateRoiSpec(spec: RoiSpec): string | null {
  const [lng, lat] = spec.center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return '中心经纬度必须是数字';
  if (lng < -180 || lng > 180) return '中心经度需在 -180 ~ 180 之间';
  if (lat < -90 || lat > 90) return '中心纬度需在 -90 ~ 90 之间';
  if (spec.kind === 'circle') {
    const r = spec.radius ?? 0;
    if (!Number.isFinite(r) || r < ROI_MIN_SIZE_M) return `半径需 ≥ ${ROI_MIN_SIZE_M} m`;
    if (r > ROI_MAX_SIZE_M) return `半径需 ≤ ${ROI_MAX_SIZE_M} m`;
    return null;
  }
  const w = spec.width ?? 0;
  const h = spec.height ?? 0;
  if (!Number.isFinite(w) || w < ROI_MIN_SIZE_M) return `宽度需 ≥ ${ROI_MIN_SIZE_M} m`;
  if (!Number.isFinite(h) || h < ROI_MIN_SIZE_M) return `高度需 ≥ ${ROI_MIN_SIZE_M} m`;
  if (w > ROI_MAX_SIZE_M || h > ROI_MAX_SIZE_M) return `宽高需 ≤ ${ROI_MAX_SIZE_M} m`;
  return null;
}

/** 规范化参数：补齐缺省值、把旋转角收敛到 [0,360) */
export function normalizeRoiSpec(spec: RoiSpec): RoiSpec {
  const center: LngLat = [Number(spec.center[0]), Number(spec.center[1])];
  if (spec.kind === 'circle') {
    return {
      version: 1,
      kind: 'circle',
      center,
      radius: Math.max(ROI_MIN_SIZE_M, Number(spec.radius) || 0),
    };
  }
  return {
    version: 1,
    kind: 'rect',
    center,
    width: Math.max(ROI_MIN_SIZE_M, Number(spec.width) || 0),
    height: Math.max(ROI_MIN_SIZE_M, Number(spec.height) || 0),
    rotation: normalizeRotation(spec.rotation),
  };
}

/**
 * 矩形 4 角（从东北角开始顺时针）。
 *
 * 每个角点用「东偏 / 北偏」分别求方位角与球面距离；不能用一个基准角 + 90° 步进，
 * 因为只有正方形时四角才等角分布（宽高不等时会退化成菱形）。
 */
export function roiRectCorners(spec: RoiSpec): LngLat[] {
  const halfW = Math.max(0, spec.width ?? 0) / 2;
  const halfH = Math.max(0, spec.height ?? 0) / 2;
  const dist = Math.hypot(halfW, halfH);
  if (dist <= 0) return [];
  const rotation = normalizeRotation(spec.rotation);
  const center = turf.point(spec.center);
  // [东偏, 北偏]：东北 → 东南 → 西南 → 西北（顺时针）
  const offsets: Array<[number, number]> = [
    [halfW, halfH],
    [halfW, -halfH],
    [-halfW, -halfH],
    [-halfW, halfH],
  ];
  return offsets.map(([east, north]) => {
    const bearing = (Math.atan2(east, north) * 180) / Math.PI + rotation;
    const p = turf.destination(center, dist, bearing, { units: 'meters' });
    const [lng, lat] = p.geometry.coordinates;
    return [lng, lat] as LngLat;
  });
}

/** ROI 派生几何（圆 → 64 边形；矩形 → 4 角闭合环） */
export function roiToPolygon(spec: RoiSpec): Polygon {
  if (spec.kind === 'circle') {
    const circle = turf.circle(
      spec.center,
      Math.max(0, spec.radius ?? 0),
      { steps: ROI_CIRCLE_STEPS, units: 'meters' },
    );
    return circle.geometry;
  }
  const corners = roiRectCorners(spec);
  if (corners.length === 0) {
    return { type: 'Polygon', coordinates: [[spec.center, spec.center, spec.center, spec.center]] };
  }
  return { type: 'Polygon', coordinates: [[...corners, corners[0]]] };
}

/** ROI 面积（m²） */
export function roiAreaM2(spec: RoiSpec): number {
  return turf.area(turf.feature(roiToPolygon(spec)));
}

/** 生成 ROI 派生面要素（固定 id = `${layerId}_roi`，供地图按 layerId-featureId 去重） */
export function roiDerivedFeature(layerId: string, spec: RoiSpec, name?: string): Feature<Polygon> {
  const properties: FeatureProperties = {
    id: `${layerId}_roi`,
    layerId,
    ...(name ? { name } : {}),
    role: 'roi',
    derived: true,
    roiShapeKind: spec.kind,
    areaKm2: roiAreaM2(spec) / 1e6,
  };
  return { type: 'Feature', properties, geometry: roiToPolygon(spec) };
}

/** 参数指纹：仅当指纹变化时才重建派生要素，避免地图来回抖动 */
export function roiFingerprint(spec: RoiSpec): string {
  const c = `${spec.center[0].toFixed(7)},${spec.center[1].toFixed(7)}`;
  if (spec.kind === 'circle') return `circle|${c}|${(spec.radius ?? 0).toFixed(2)}`;
  return `rect|${c}|${(spec.width ?? 0).toFixed(2)}|${(spec.height ?? 0).toFixed(2)}|${normalizeRotation(spec.rotation).toFixed(2)}`;
}

/** 参数的可读描述（图层行副标题） */
export function describeRoi(spec: RoiSpec): string {
  if (spec.kind === 'circle') {
    return `圆形 · 半径 ${Math.round(spec.radius ?? 0)} m`;
  }
  const rotation = normalizeRotation(spec.rotation);
  const base = `矩形 · ${Math.round(spec.width ?? 0)} × ${Math.round(spec.height ?? 0)} m`;
  return rotation > 0 ? `${base} · 旋转 ${Math.round(rotation * 10) / 10}°` : base;
}

/** 由包围盒反解矩形参数（地图拉框创建用；不支持跨 180° 经线） */
export function roiSpecFromBounds(bounds: {
  north: number;
  south: number;
  east: number;
  west: number;
}): RoiSpec {
  const centerLng = (bounds.west + bounds.east) / 2;
  const centerLat = (bounds.south + bounds.north) / 2;
  const width = turf.distance(turf.point([bounds.west, centerLat]), turf.point([bounds.east, centerLat]), {
    units: 'meters',
  });
  const height = turf.distance(turf.point([centerLng, bounds.south]), turf.point([centerLng, bounds.north]), {
    units: 'meters',
  });
  return normalizeRoiSpec({ version: 1, kind: 'rect', center: [centerLng, centerLat], width, height, rotation: 0 });
}

/** 由中心与半径构造圆形参数 */
export function roiSpecFromCenterRadius(center: LngLat, radiusM: number): RoiSpec {
  return normalizeRoiSpec({ version: 1, kind: 'circle', center, radius: radiusM });
}

// ============= POI =============

/** POI 输入（新建 / 编辑时使用） */
export interface PoiInput {
  name: string;
  category?: string;
  note?: string;
  lng: number;
  lat: number;
}

/** POI 的扁平表示（列表、检索、任务链共用） */
export interface PoiRecord {
  id: string;
  layerId: string;
  name: string;
  category?: string;
  note?: string;
  lng: number;
  lat: number;
}

/** 从 Point 要素解析 POI；非点要素返回 null */
export function poiFromFeature(feature: Feature, layerId: string): PoiRecord | null {
  if (feature.geometry?.type !== 'Point') return null;
  const props = (feature.properties || {}) as FeatureProperties;
  const [lng, lat] = feature.geometry.coordinates as number[];
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return {
    id: (props.id as string) || `${layerId}-${lng}-${lat}`,
    layerId,
    name: (props.name as string) || '未命名点',
    ...(props.category ? { category: props.category as string } : {}),
    ...(props.note ? { note: props.note as string } : {}),
    lng,
    lat,
  };
}

function createPoiId(): string {
  return `poi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 生成 POI 点要素 */
export function createPoiFeature(layerId: string, input: PoiInput, id?: string): Feature<GeoPoint> {
  const now = Date.now();
  const properties: FeatureProperties = {
    id: id || createPoiId(),
    layerId,
    role: 'poi',
    name: input.name,
    ...(input.category ? { category: input.category } : {}),
    ...(input.note ? { note: input.note } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Point', coordinates: [input.lng, input.lat] },
  };
}

/** 两点测地距离（米） */
export function poiDistanceMeters(from: LngLat, to: LngLat): number {
  return turf.distance(turf.point(from), turf.point(to), { units: 'meters' });
}

/** 方位角（度，正北 0，顺时针 0–360） */
export function poiBearingDeg(from: LngLat, to: LngLat): number {
  const bearing = turf.bearing(turf.point(from), turf.point(to));
  return ((bearing % 360) + 360) % 360;
}

export interface NearbyPoi extends PoiRecord {
  distanceM: number;
  bearingDeg: number;
}

/** 周边检索：按测地距离升序返回半径内的 POI（纯本地计算） */
export function nearbyPois(
  center: LngLat,
  pois: PoiRecord[],
  radiusM: number,
  options: { excludeId?: string; limit?: number } = {},
): NearbyPoi[] {
  const { excludeId, limit } = options;
  const result: NearbyPoi[] = [];
  for (const poi of pois) {
    if (excludeId && poi.id === excludeId) continue;
    const distanceM = poiDistanceMeters(center, [poi.lng, poi.lat]);
    if (distanceM > radiusM) continue;
    result.push({
      ...poi,
      distanceM,
      bearingDeg: distanceM === 0 ? 0 : poiBearingDeg(center, [poi.lng, poi.lat]),
    });
  }
  result.sort((a, b) => a.distanceM - b.distanceM);
  return typeof limit === 'number' && limit > 0 ? result.slice(0, limit) : result;
}

/** 距离的可读格式 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
}
