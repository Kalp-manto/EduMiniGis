import type { Feature, Position } from 'geojson';

/** 简单确定性 PRNG（mulberry32），保证同一要素每次撒点位置一致 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 计算单一要素应撒的点数：各字段值 × 权重 / 每点代表值，受上限约束 */
export function featureDotCount(
  feature: Feature,
  fields: { field: string; weight?: number }[],
  dotValue: number,
  maxDots: number,
): number {
  let total = 0;
  for (const f of fields) {
    const n = Number(feature.properties?.[f.field]);
    if (Number.isFinite(n) && n > 0) total += n * (f.weight ?? 1);
  }
  if (!(total > 0)) return 0;
  const count = Math.round(total / Math.max(1e-9, dotValue));
  return Math.max(0, Math.min(maxDots, count));
}

function ringContains(ring: Position[], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!, yi = ring[i]![1]!;
    const xj = ring[j]![0]!, yj = ring[j]![1]!;
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 点是否在（多）面内（含洞） */
function pointInPolygon(polygon: Position[][], lng: number, lat: number): boolean {
  if (!polygon.length) return false;
  if (!ringContains(polygon[0]!, lng, lat)) return false;
  for (let i = 1; i < polygon.length; i++) {
    if (ringContains(polygon[i]!, lng, lat)) return false;
  }
  return true;
}

function featurePolygons(feature: Feature): Position[][][] {
  const g = feature.geometry;
  if (g.type === 'Polygon') return [g.coordinates as Position[][]];
  if (g.type === 'MultiPolygon') return g.coordinates as Position[][][];
  return [];
}

function bbox(polygons: Position[][][]): [number, number, number, number] | null {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const poly of polygons) {
    for (const ring of poly) {
      for (const [lng, lat] of ring) {
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
  }
  return Number.isFinite(west) ? [west, south, east, north] : null;
}

/**
 * 在面要素内确定性撒点（拒绝采样）。
 * 返回 [lat, lng] 列表；同一要素 + 同一 salt 结果稳定。
 */
export function sampleDotsInFeature(
  feature: Feature,
  count: number,
  salt = 0,
): [number, number][] {
  const polygons = featurePolygons(feature);
  if (!polygons.length || count <= 0) return [];
  const box = bbox(polygons);
  if (!box) return [];
  const [west, south, east, north] = box;
  const seed = hashString(String(feature.properties?.id ?? JSON.stringify(feature.properties) ?? 'f')) ^ (salt * 2654435761);
  const rand = mulberry32(seed || 1);
  const out: [number, number][] = [];
  const maxAttempts = count * 40;
  for (let attempt = 0; attempt < maxAttempts && out.length < count; attempt++) {
    const lng = west + rand() * (east - west);
    const lat = south + rand() * (north - south);
    if (polygons.some((poly) => pointInPolygon(poly, lng, lat))) out.push([lat, lng]);
  }
  return out;
}
