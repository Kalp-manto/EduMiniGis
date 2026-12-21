import * as THREE from 'three';
import { R, latLngToVector3 } from './geo';
import type { FeatureCollection, Geometry } from 'geojson';

/** 从 GeoJSON 取出所有折线段（Polygon 含内外环），坐标源 [lng,lat] */
function collectRings(fc: FeatureCollection): number[][][] {
  const rings: number[][][] = [];
  for (const f of fc.features) {
    const geom = f.geometry as Geometry | null;
    if (!geom) continue;
    if (geom.type === 'LineString') rings.push(geom.coordinates);
    else if (geom.type === 'MultiLineString') for (const c of geom.coordinates) rings.push(c);
    else if (geom.type === 'Polygon') for (const c of geom.coordinates) rings.push(c);
    else if (geom.type === 'MultiPolygon') for (const poly of geom.coordinates) for (const c of poly) rings.push(c);
  }
  return rings;
}

export interface BoundaryLayerOptions {
  color: number;
  opacity: number;
  /** 细分步长（度）。越小越平滑（贴合球面），默认 0.35° */
  step?: number;
  /** 贴合半径（略大于地表） */
  radius?: number;
}

/**
 * 把 GeoJSON 边界渲染为紧贴球面的折线（LineSegments）。
 * 采用地理坐标逐段细分 → latLngToVector3（点始终落在球面上），
 * 并对跨日期变更线(反子午线)的线段做 -360/+360 展开，避免穿过球体内部。
 */
export function buildBoundaryLayer(fc: FeatureCollection, opts: BoundaryLayerOptions): THREE.LineSegments {
  const { color, opacity } = opts;
  const step = opts.step ?? 0.35;
  const radius = opts.radius ?? R * 1.002;

  const positions: number[] = [];
  const rings = collectRings(fc);
  for (const ring of rings) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < ring.length; i++) {
      const [lng, lat] = ring[i];
      pts.push(latLngToVector3(lat, lng, radius));
    }
    // 逐段细分：相邻顶点间按最短角路径加密并展开经度
    for (let i = 0; i < pts.length - 1; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      let dLng = b[0] - a[0];
      while (dLng > 180) dLng -= 360;
      while (dLng < -180) dLng += 360;
      const dLat = b[1] - a[1];
      const subs = Math.max(1, Math.ceil(Math.max(Math.abs(dLat), Math.abs(dLng)) / step));
      for (let s = 0; s < subs; s++) {
        const t0 = s / subs;
        const t1 = (s + 1) / subs;
        push(positions, geoPoint(a, b, dLng, t0, radius));
        push(positions, geoPoint(a, b, dLng, t1, radius));
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  return new THREE.LineSegments(geo, mat);
}

/** 在经度差 dLng（已展开的最短路径）上按 t 线性插值并转球面点（始终在半径球面上） */
function geoPoint(a: number[], b: number[], dLng: number, t: number, radius: number): THREE.Vector3 {
  const lat = a[1] + (b[1] - a[1]) * t;
  let lng = a[0] + dLng * t;
  if (lng > 180) lng -= 360;
  if (lng < -180) lng += 360;
  return latLngToVector3(lat, lng, radius);
}

function push(arr: number[], v: THREE.Vector3): void {
  arr.push(v.x, v.y, v.z);
}

/** 加载并构建国家 + 省级边界 */
export async function loadBoundaries(): Promise<{ countries: FeatureCollection; admin1: FeatureCollection }> {
  const [c, a] = await Promise.all([
    fetch('/globe/countries.geojson').then((r) => r.json()),
    fetch('/globe/admin1.geojson').then((r) => r.json()),
  ]);
  return { countries: c, admin1: a };
}