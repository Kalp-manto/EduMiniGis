/**
 * 空间分析坐标基准（P0-1）
 *
 * 目标：所有“米制”分析（缓冲、叠加、裁剪、面积/长度量算、IDW）都有明确的分析投影，
 * 不再把 WGS84 经纬度当成平面坐标直接算面积/距离。
 *
 * - 分析投影选择：中国范围优先 CGCS2000 3° 高斯-克吕格（横轴墨卡托，米制），
 *   其余范围退回 WGS84 / UTM。
 * - 面积/长度：投影平面量算（shoelace / 折线长度），同时保留 turf 的测地线值用于对照。
 * - 仅做“平面投影下的量算”，不改变原始数据的存储坐标系（数据仍是 EPSG:4326）。
 */
import proj4 from 'proj4';
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { CHINA_PROJECTIONS } from '../projections';

export interface AnalysisCrs {
  epsg: string;
  name: string;
  def: string;
  /** 是否为地理坐标（度） */
  geographic: boolean;
  /** 是否为米制平面坐标 */
  metric: boolean;
  /** 中央经线（度），仅高斯/UTM 有值 */
  centralMeridian?: number;
}

export type LngLatBBox = [number, number, number, number];

/** 1 “度”对应的米数（球面近似，用于把米换算成度做容差/网格估算） */
export const METERS_PER_DEGREE = 111319.49079327358;

const normalizeEpsg = (code: string): string => {
  const digits = code.trim().replace(/^EPSG:/i, '');
  return `EPSG:${digits}`;
};

function crsFromDefinition(epsg: string, fallbackName: string, def: string, centralMeridian?: number): AnalysisCrs {
  const geographic = /\+proj=longlat/i.test(def);
  const metric = !geographic && /\+units=m\b/i.test(def);
  return {
    epsg,
    name: CHINA_PROJECTIONS[epsg]?.name ?? fallbackName,
    def,
    geographic,
    metric,
    centralMeridian,
  };
}

/** 取某个 EPSG 的分析坐标系描述；未知 EPSG 会尝试按 EPSG 号注册 UTM。 */
export function analysisCrsOf(epsg: string): AnalysisCrs {
  const code = normalizeEpsg(epsg);
  const known = CHINA_PROJECTIONS[code];
  if (known) {
    const def = known.def;
    const central = /\+lon_0=([-\d.]+)/i.exec(def)?.[1];
    return crsFromDefinition(code, known.name, def, central ? Number(central) : undefined);
  }
  const existing = (proj4.defs(code) as { projName?: string } | undefined) ?? undefined;
  if (existing) {
    const def = proj4.defs(code) as unknown as string;
    return crsFromDefinition(code, code, typeof def === 'string' ? def : '');
  }
  const digits = Number(code.replace('EPSG:', ''));
  if (Number.isFinite(digits) && (digits >= 32601 && digits <= 32660 || digits >= 32701 && digits <= 32760)) {
    const zone = digits % 100;
    const south = digits >= 32700;
    const def = `+proj=utm +zone=${zone} ${south ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
    proj4.defs(code, def);
    return crsFromDefinition(code, `WGS84 / UTM ${zone}${south ? 'S' : 'N'}`, def, zone * 6 - 183);
  }
  throw new Error(`未知的 EPSG 定义：${epsg}`);
}

/**
 * 为给定经纬度范围挑选分析投影。
 * - 中国境内（73°E~136°E）优先 CGCS2000 3° 分带（需有对应 EPSG 定义）
 * - 其它范围使用 WGS84 / UTM
 */
export function analysisCrsForBbox(bbox: LngLatBBox, preferredEpsg?: string): AnalysisCrs {
  if (preferredEpsg) return analysisCrsOf(preferredEpsg);
  const lon = (bbox[0] + bbox[2]) / 2;
  const lat = (bbox[1] + bbox[3]) / 2;
  if (Number.isFinite(lon) && Number.isFinite(lat)) {
    if (lon >= 73 && lon <= 136 && lat >= 3 && lat <= 54) {
      const zone = Math.min(45, Math.max(25, Math.round(lon / 3)));
      const code = `EPSG:${4509 + zone}`;
      if (CHINA_PROJECTIONS[code]) return analysisCrsOf(code);
    }
    const zone = Math.max(1, Math.min(60, Math.floor((lon + 180) / 6) + 1));
    const digits = (lat < 0 ? 32700 : 32600) + zone;
    return analysisCrsOf(`EPSG:${digits}`);
  }
  return analysisCrsOf('EPSG:3857');
}

/** 合并要素/要素集合的经纬度 bbox（不用 turf，避免大对象额外开销） */
export function bboxOfFeatures(features: Feature[]): LngLatBBox {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (coords: unknown): void => {
    if (Array.isArray(coords) && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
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
    if (Array.isArray(coords)) for (const c of coords) visit(c);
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
  if (!Number.isFinite(west)) return [-180, -90, 180, 90];
  return [west, south, east, north];
}

/** 单点投影（供逐像元计算距离使用） */
export function projectPosition(pos: Position, crs: AnalysisCrs, from = 'EPSG:4326'): [number, number] {
  return transformPosition(pos, from, crs.epsg).slice(0, 2) as [number, number];
}

const transformPosition = (pos: Position, from: string, to: string): Position => {
  const src: [number, number] = [pos[0], pos[1]];
  const [x, y] = proj4(from, to, src);
  return pos.length > 2 ? [x, y, ...pos.slice(2)] : [x, y];
};

const transformCoords = (coords: unknown, from: string, to: string): unknown => {
  if (Array.isArray(coords) && typeof coords[0] === 'number') {
    return transformPosition(coords as Position, from, to);
  }
  return (coords as unknown[]).map((c) => transformCoords(c, from, to));
};

/** 把几何从 from 投影到 to（深拷贝，不修改入参） */
export function projectGeometry(geometry: Geometry, crs: AnalysisCrs, from = 'EPSG:4326'): Geometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((g) => projectGeometry(g, crs, from)),
    };
  }
  return {
    ...geometry,
    coordinates: transformCoords(geometry.coordinates, from, crs.epsg) as never,
  } as Geometry;
}

export function projectFeature(feature: Feature, crs: AnalysisCrs, from = 'EPSG:4326'): Feature {
  return {
    ...feature,
    geometry: feature.geometry ? projectGeometry(feature.geometry, crs, from) : feature.geometry,
  };
}

export function projectFeatureCollection(
  fc: FeatureCollection,
  crs: AnalysisCrs,
  from = 'EPSG:4326'
): FeatureCollection {
  return { ...fc, features: fc.features.map((f) => projectFeature(f, crs, from)) };
}

/** 从分析投影回到 EPSG:4326 */
export function unprojectFeature(feature: Feature, crs: AnalysisCrs, to = 'EPSG:4326'): Feature {
  return projectFeature(feature, analysisCrsOf(to), crs.epsg);
}

/** 分析投影下的平面面积（平方米）。Polygon/MultiPolygon 才有效，其它返回 0。 */
export function planarAreaOfFeature(feature: Feature): number {
  const ringArea = (ring: Position[]): number => {
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      sum += (ring[j][0] as number) * (ring[i][1] as number) - (ring[i][0] as number) * (ring[j][1] as number);
    }
    return Math.abs(sum) / 2;
  };
  const polyArea = (rings: Position[][]): number => {
    if (!rings.length) return 0;
    return Math.max(0, ringArea(rings[0]) - rings.slice(1).reduce((s, r) => s + ringArea(r), 0));
  };
  const g = feature.geometry;
  if (!g) return 0;
  if (g.type === 'Polygon') return polyArea(g.coordinates);
  if (g.type === 'MultiPolygon') return g.coordinates.reduce((s, p) => s + polyArea(p), 0);
  return 0;
}

/** 分析投影下的平面长度（米）：线取折线长，面取周长。 */
export function planarLengthOfFeature(feature: Feature): number {
  const lineLength = (coords: Position[]): number => {
    let sum = 0;
    for (let i = 1; i < coords.length; i++) {
      const dx = (coords[i][0] as number) - (coords[i - 1][0] as number);
      const dy = (coords[i][1] as number) - (coords[i - 1][1] as number);
      sum += Math.hypot(dx, dy);
    }
    return sum;
  };
  const g = feature.geometry;
  if (!g) return 0;
  if (g.type === 'LineString') return lineLength(g.coordinates);
  if (g.type === 'MultiLineString') return g.coordinates.reduce((s, l) => s + lineLength(l), 0);
  if (g.type === 'Polygon') return g.coordinates.reduce((s, r) => s + lineLength(r), 0);
  if (g.type === 'MultiPolygon') {
    return g.coordinates.reduce((s, p) => s + p.reduce((rs, r) => rs + lineLength(r), 0), 0);
  }
  return 0;
}

export interface Measurement {
  value: number;
  unit: 'm²' | 'm';
  method: 'projected-planar' | 'geodesic';
  epsg: string;
}

/** 面积量算：默认投影平面，附加测地线对照值。 */
export function measureArea(feature: Feature, epsg?: string): { projected: Measurement; geodesic: Measurement } {
  const crs = epsg ? analysisCrsOf(epsg) : analysisCrsForBbox(bboxOfFeatures([feature]));
  const projected = crs.metric
    ? planarAreaOfFeature(projectFeature(feature, crs))
    : planarAreaOfFeature(projectFeature(feature, analysisCrsOf('EPSG:3857')));
  return {
    projected: {
      value: projected,
      unit: 'm²',
      method: 'projected-planar',
      epsg: crs.metric ? crs.epsg : 'EPSG:3857',
    },
    geodesic: { value: turf.area(feature), unit: 'm²', method: 'geodesic', epsg: 'EPSG:4326' },
  };
}

/** 长度量算：默认投影平面，附加测地线对照值。 */
export function measureLength(feature: Feature, epsg?: string): { projected: Measurement; geodesic: Measurement } {
  const crs = epsg ? analysisCrsOf(epsg) : analysisCrsForBbox(bboxOfFeatures([feature]));
  const projected = crs.metric
    ? planarLengthOfFeature(projectFeature(feature, crs))
    : planarLengthOfFeature(projectFeature(feature, analysisCrsOf('EPSG:3857')));
  return {
    projected: {
      value: projected,
      unit: 'm',
      method: 'projected-planar',
      epsg: crs.metric ? crs.epsg : 'EPSG:3857',
    },
    geodesic: { value: turf.length(feature, { units: 'meters' }), unit: 'm', method: 'geodesic', epsg: 'EPSG:4326' },
  };
}

/** 把要素坐标按给定步长吸附到格网（用于 union 前的容差处理，单位与要素坐标一致） */
export function snapFeatureToGrid(feature: Feature, step: number): Feature {
  if (!(step > 0)) return feature;
  const snapCoords = (coords: unknown): unknown => {
    if (Array.isArray(coords) && typeof coords[0] === 'number') {
      return [Math.round((coords[0] as number) / step) * step, Math.round((coords[1] as number) / step) * step];
    }
    return (coords as unknown[]).map((c) => snapCoords(c));
  };
  if (!feature.geometry) return feature;
  if (feature.geometry.type === 'GeometryCollection') {
    return {
      ...feature,
      geometry: {
        ...feature.geometry,
        geometries: feature.geometry.geometries.map(
          (g) => snapGeometryToGrid(g, step),
        ),
      },
    };
  }
  return {
    ...feature,
    geometry: { ...feature.geometry, coordinates: snapCoords(feature.geometry.coordinates) as never } as Geometry,
  };
}

function snapGeometryToGrid(geometry: Geometry, step: number): Geometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((g) => snapGeometryToGrid(g, step)),
    };
  }
  const snapCoords = (coords: unknown): unknown => {
    if (Array.isArray(coords) && typeof coords[0] === 'number') {
      return [
        Math.round((coords[0] as number) / step) * step,
        Math.round((coords[1] as number) / step) * step,
      ];
    }
    return (coords as unknown[]).map((c) => snapCoords(c));
  };
  return { ...geometry, coordinates: snapCoords(geometry.coordinates) as never } as Geometry;
}
