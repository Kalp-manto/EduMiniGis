/**
 * 矢量重投影服务
 *
 * 覆盖三条路径：GCS↔GCS、PCS↔PCS、GCS↔PCS（双向），并给出可复核的误差指标：
 * 往返最大误差、顶点数变化、变换前后范围、平面面积/长度与测地线对照。
 *
 * 不改变调用方的要素对象（返回新对象），不假设入参一定是 4326。
 */
import proj4 from 'proj4';
import * as turf from '@turf/turf';
import type { Feature, Geometry, Position } from 'geojson';
import { resolveCrs } from './crsRegistry';
import { planarAreaOfFeature, planarLengthOfFeature } from './analysisCrs';

export type LngLatBBox = [number, number, number, number];

export interface ReprojectOptions {
  from: string;
  to: string;
  /** 边界加密步长（源坐标系单位，度或米）；0 表示不加密 */
  densify?: number;
}

export interface ReprojectResult {
  features: Feature[];
  sourceBbox: LngLatBBox;
  targetBbox: LngLatBBox;
  sourceCrs: string;
  targetCrs: string;
  sourceType: 'GCS' | 'PCS';
  targetType: 'GCS' | 'PCS';
  vertexCount: number;
  densifiedVertexCount: number;
  /** 往返（from→to→from）最大偏离，单位与 from 一致 */
  roundTripMaxError: number;
}

const ensureDefs = (from: string, to: string): void => {
  resolveCrs(from);
  resolveCrs(to);
};

export function transformPosition(pos: Position, from: string, to: string): Position {
  const [x, y] = proj4(from, to, [pos[0] as number, pos[1] as number]) as [number, number];
  return pos.length > 2 ? [x, y, ...pos.slice(2)] : [x, y];
}

function transformCoords(coords: unknown, from: string, to: string): unknown {
  if (Array.isArray(coords) && typeof coords[0] === 'number') {
    return transformPosition(coords as Position, from, to);
  }
  return (coords as unknown[]).map((c) => transformCoords(c, from, to));
}

export function transformGeometry(geometry: Geometry, from: string, to: string): Geometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((g) => transformGeometry(g, from, to)),
    };
  }
  return { ...geometry, coordinates: transformCoords(geometry.coordinates, from, to) as never } as Geometry;
}

export function transformFeatures(features: Feature[], from: string, to: string): Feature[] {
  ensureDefs(from, to);
  if (from === to) return features;
  return features.map((f) => ({
    ...f,
    geometry: f.geometry ? transformGeometry(f.geometry, from, to) : f.geometry,
  }));
}

const segmentLength = (a: Position, b: Position): number =>
  Math.hypot((b[0] as number) - (a[0] as number), (b[1] as number) - (a[1] as number));

/** 按最大段长加密坐标串（只对线/面生效，点不动） */
function densifyRing(coords: Position[], step: number): Position[] {
  if (!(step > 0) || coords.length < 2) return coords;
  const out: Position[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segmentLength(a, b);
    const n = Math.floor(len / step);
    for (let k = 1; k <= n; k++) {
      const t = (k * step) / len;
      out.push([
        (a[0] as number) + ((b[0] as number) - (a[0] as number)) * t,
        (a[1] as number) + ((b[1] as number) - (a[1] as number)) * t,
      ]);
    }
    out.push(b);
  }
  return out;
}

export function densifyGeometry(geometry: Geometry, step: number): Geometry {
  if (!(step > 0)) return geometry;
  if (geometry.type === 'GeometryCollection') {
    return { ...geometry, geometries: geometry.geometries.map((g) => densifyGeometry(g, step)) };
  }
  if (geometry.type === 'LineString') {
    return { ...geometry, coordinates: densifyRing(geometry.coordinates, step) };
  }
  if (geometry.type === 'MultiLineString') {
    return { ...geometry, coordinates: geometry.coordinates.map((l) => densifyRing(l, step)) };
  }
  if (geometry.type === 'Polygon') {
    return { ...geometry, coordinates: geometry.coordinates.map((r) => densifyRing(r, step)) };
  }
  if (geometry.type === 'MultiPolygon') {
    return { ...geometry, coordinates: geometry.coordinates.map((p) => p.map((r) => densifyRing(r, step))) };
  }
  return geometry;
}

export function countVertices(features: Feature[]): number {
  let n = 0;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number') {
      n += 1;
      return;
    }
    for (const c of coords as unknown[]) visit(c);
  };
  for (const f of features) {
    if (!f.geometry) continue;
    if (f.geometry.type === 'GeometryCollection') {
      for (const g of f.geometry.geometries) {
        if (g.type !== 'GeometryCollection') visit(g.coordinates);
      }
    } else {
      visit(f.geometry.coordinates);
    }
  }
  return n;
}

export function bboxOf(features: Feature[]): LngLatBBox {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number') {
      const x = coords[0] as number;
      const y = coords[1] as number;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (x < west) west = x;
        if (x > east) east = x;
        if (y < south) south = y;
        if (y > north) north = y;
      }
      return;
    }
    for (const c of coords as unknown[]) visit(c);
  };
  for (const f of features) {
    if (!f.geometry) continue;
    if (f.geometry.type === 'GeometryCollection') {
      for (const g of f.geometry.geometries) {
        if (g.type !== 'GeometryCollection') visit(g.coordinates);
      }
    } else {
      visit(f.geometry.coordinates);
    }
  }
  if (!Number.isFinite(west)) return [NaN, NaN, NaN, NaN];
  return [west, south, east, north];
}

/** 往返（from→to→from）最大偏离，单位与 from 一致 */
export function roundTripMaxError(features: Feature[], from: string, to: string): number {
  ensureDefs(from, to);
  let max = 0;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number') {
      const src = [coords[0] as number, coords[1] as number] as [number, number];
      const mid = proj4(from, to, src) as [number, number];
      const back = proj4(to, from, mid) as [number, number];
      const err = Math.hypot(back[0] - src[0], back[1] - src[1]);
      if (err > max) max = err;
      return;
    }
    for (const c of coords as unknown[]) visit(c);
  };
  for (const f of features) {
    if (!f.geometry) continue;
    if (f.geometry.type === 'GeometryCollection') {
      for (const g of f.geometry.geometries) {
        if (g.type !== 'GeometryCollection') visit(g.coordinates);
      }
    } else {
      visit(f.geometry.coordinates);
    }
  }
  return max;
}

export function reprojectFeatures(features: Feature[], opts: ReprojectOptions): ReprojectResult {
  const { from, to } = opts;
  const source = resolveCrs(from);
  const target = resolveCrs(to);
  const step = opts.densify ?? 0;
  const prepared = step > 0 ? features.map((f) => ({
    ...f,
    geometry: f.geometry ? densifyGeometry(f.geometry, step) : f.geometry,
  })) : features;

  const sourceBbox = bboxOf(prepared);
  const out = transformFeatures(prepared, from, to);
  return {
    features: out,
    sourceBbox,
    targetBbox: bboxOf(out),
    sourceCrs: source.code,
    targetCrs: target.code,
    sourceType: source.type,
    targetType: target.type,
    vertexCount: countVertices(features),
    densifiedVertexCount: countVertices(prepared),
    roundTripMaxError: roundTripMaxError(prepared, from, to),
  };
}

/** 平面面积（要素按自身坐标系）；GCS 下该值没有物理意义，调用方应改用 geodesicArea */
export function planarArea(feature: Feature): number {
  return planarAreaOfFeature(feature);
}

export function planarLength(feature: Feature): number {
  return planarLengthOfFeature(feature);
}

/** 测地线面积（仅对经纬度要素有效） */
export function geodesicArea(feature: Feature): number {
  return turf.area(feature);
}

export function geodesicLength(feature: Feature): number {
  return turf.length(feature, { units: 'meters' });
}

/** 已知点对照用：单点正向/反向 */
export function projectPoint(point: [number, number], from: string, to: string): [number, number] {
  ensureDefs(from, to);
  return proj4(from, to, point) as [number, number];
}

// ---------------------------------------------------------------- 椭球参考值
// turf.area / turf.length 用平均地球半径（6371.0 km）球面近似，在高纬/中纬会比
// GRS80 椭球系统性偏小约 0.1%~0.2%。面积/长度的“理论值”必须用椭球公式，不能用球面。

const GRS80_A = 6378137;
const GRS80_E2 = 0.006694380022903416;

/** 纬圈方向（东-西）的椭球面弧长，米 */
export function ellipsoidParallelLength(latDeg: number, deltaLonDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const sin = Math.sin(phi);
  const n = GRS80_A / Math.sqrt(1 - GRS80_E2 * sin * sin);
  return n * Math.cos(phi) * ((deltaLonDeg * Math.PI) / 180);
}

/** 子午线方向（南-北）的椭球面弧长，米 */
export function ellipsoidMeridianLength(latDeg: number, deltaLatDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const sin = Math.sin(phi);
  const w = 1 - GRS80_E2 * sin * sin;
  const m = (GRS80_A * (1 - GRS80_E2)) / Math.pow(w, 1.5);
  return m * ((deltaLatDeg * Math.PI) / 180);
}

/** 小区域椭球面面积（M·N·cosφ·Δφ·Δλ），平方米 */
export function ellipsoidCellArea(latDeg: number, deltaLatDeg: number, deltaLonDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const sin = Math.sin(phi);
  const w = 1 - GRS80_E2 * sin * sin;
  const m = (GRS80_A * (1 - GRS80_E2)) / Math.pow(w, 1.5); // 子午曲率半径
  const n = GRS80_A / Math.sqrt(w); // 卯酉曲率半径
  return (
    m * n * Math.cos(phi) *
    ((deltaLatDeg * Math.PI) / 180) * ((deltaLonDeg * Math.PI) / 180)
  );
}
