/**
 * 矢量拓扑扩展：面 × 点、面 × 线、线 × 线的叠加与裁剪。
 *
 * - 面 × 面仍走 vectorOverlay.overlayPolygons，面积口径与既有实现完全一致。
 * - 点 / 线作为“被裁剪对象”时在分析投影（米制）平面内判定，输出回到 EPSG:4326。
 * - 点保留原属性；线会按面边界切分后逐段判内外；线 × 线只做求交（输出交点）。
 * - 容差只作用于作为掩膜的面边界，避免把线坐标吸附变形。
 */
import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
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
import { overlayPolygons, type OverlayOperation } from './vectorOverlay';

export type TopologyGeometry = 'polygon' | 'line' | 'point';

export interface VectorTopologyOptions {
  toleranceMeters?: number;
  analysisEpsg?: string;
  joinAttributes?: 'index-only' | 'all';
  keepEmpty?: boolean;
  /** auto：按输入自动推断；显式指定时必须是输入能产出的类型 */
  outputGeometry?: 'auto' | TopologyGeometry;
}

export interface VectorTopologyResult {
  features: Feature[];
  geometry: TopologyGeometry;
  analysisEpsg: string;
  areaA_m2: number;
  areaB_m2: number;
  areaOut_m2: number;
  lengthOut_m: number;
  inputA: number;
  inputB: number;
  warnings: string[];
}

type PolyFeature = Feature<Polygon | MultiPolygon>;
type LineFeature = Feature<LineString | MultiLineString>;

const EPS = 1e-9;

export function geometryKindOf(feature: Feature): TopologyGeometry | null {
  const type = feature.geometry?.type;
  if (type === 'Polygon' || type === 'MultiPolygon') return 'polygon';
  if (type === 'LineString' || type === 'MultiLineString') return 'line';
  if (type === 'Point' || type === 'MultiPoint') return 'point';
  return null;
}

/** 按要素数量判定图层主几何类型；混合图层取占比最高的一种。 */
export function layerKindOf(features: Feature[]): TopologyGeometry | null {
  const counts: Record<TopologyGeometry, number> = { polygon: 0, line: 0, point: 0 };
  for (const f of features) {
    const kind = geometryKindOf(f);
    if (kind) counts[kind] += 1;
  }
  const entries = (Object.entries(counts) as [TopologyGeometry, number][]).sort((x, y) => y[1] - x[1]);
  return entries[0][1] > 0 ? entries[0][0] : null;
}

const pickByKind = (features: Feature[], kind: TopologyGeometry): Feature[] =>
  features.filter((f) => geometryKindOf(f) === kind);

const joinWarnings = (warnings: string[]): string[] => Array.from(new Set(warnings.filter(Boolean)));

function sumArea(features: Feature[]): number {
  return features.reduce((sum, f) => sum + planarAreaOfFeature(f), 0);
}

/** 按长度取折线真正的中点，避免用顶点代替中点造成跨边界误判。 */
function midpointOfCoords(coords: Position[]): Position {
  const total = coordsLength(coords);
  let acc = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const len = segmentLength(coords[i - 1], coords[i]);
    if (acc + len >= total / 2) {
      const t = len > EPS ? (total / 2 - acc) / len : 0;
      return interpolate(coords[i - 1], coords[i], Math.max(0, Math.min(1, t)));
    }
    acc += len;
  }
  return coords[coords.length - 1];
}

interface MaskEntry {
  feature: PolyFeature;
  bbox: [number, number, number, number];
}

/** 把掩膜面投影并按容差吸附，同时预算包围盒用于快速排除。 */
function prepareMask(
  features: Feature[],
  crs: AnalysisCrs,
  tolerance: number
): { entries: MaskEntry[]; features: PolyFeature[]; warnings: string[] } {
  const warnings: string[] = [];
  const polygons = pickByKind(features, 'polygon') as PolyFeature[];
  const skipped = features.length - polygons.length;
  if (skipped > 0) warnings.push(`掩膜图层中 ${skipped} 个非面要素已跳过`);
  const projected = polygons.map((f) => {
    const p = projectFeature(f, crs) as PolyFeature;
    return tolerance > 0 ? (snapFeatureToGrid(p, tolerance) as PolyFeature) : p;
  });
  const entries: MaskEntry[] = projected.map((feature) => ({
    feature,
    bbox: turf.bbox(feature) as [number, number, number, number],
  }));
  return { entries, features: projected, warnings };
}

function insideMask(position: Position, mask: MaskEntry[]): boolean {
  const [x, y] = position;
  const point = turf.point(position);
  return mask.some(({ feature, bbox }) => {
    if (x < bbox[0] - EPS || x > bbox[2] + EPS || y < bbox[1] - EPS || y > bbox[3] + EPS) return false;
    try {
      return turf.booleanPointInPolygon(point, feature);
    } catch {
      return false;
    }
  });
}

/** B 侧属性以 b_ 前缀回填（与面叠加口径一致）。 */
function joinMaskProperties(
  properties: Record<string, unknown>,
  maskFeatures: Feature[],
  prefix: 'a' | 'b'
): Record<string, unknown> {
  const joined: Record<string, unknown> = { ...properties };
  for (const feature of maskFeatures) {
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      const target = key.startsWith(`${prefix}_`) ? key : `${prefix}_${key}`;
      if (joined[target] === undefined && value !== undefined && value !== null) joined[target] = value;
    }
  }
  return joined;
}

// ---------- 线切分 ----------

function segmentLength(a: Position, b: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.hypot(dx, dy);
}

function coordsLength(coords: Position[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) total += segmentLength(coords[i - 1], coords[i]);
  return total;
}

/** 把交点换算成沿线距离；投影平面内取最近点，避免浮点误差漏切。 */
function distanceAlong(coords: Position[], target: Position): number | null {
  let acc = 0;
  let best: number | null = null;
  let bestPerp = Number.POSITIVE_INFINITY;
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segmentLength(a, b);
    if (len < EPS) continue;
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const t = ((target[0] - a[0]) * vx + (target[1] - a[1]) * vy) / (len * len);
    const clamped = Math.max(0, Math.min(1, t));
    const px = a[0] + vx * clamped;
    const py = a[1] + vy * clamped;
    const perp = Math.hypot(target[0] - px, target[1] - py);
    if (perp < bestPerp) {
      bestPerp = perp;
      best = acc + clamped * len;
    }
    acc += len;
  }
  return best;
}

function interpolate(a: Position, b: Position, t: number): Position {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** 按沿线距离切分折线，切点落在原坐标之间，不改变剩余顶点。 */
function splitCoordsAt(coords: Position[], cuts: number[]): Position[][] {
  const total = coordsLength(coords);
  const sorted = Array.from(new Set(cuts.map((d) => Number(d.toFixed(6)))))
    .filter((d) => d > EPS && d < total - EPS)
    .sort((x, y) => x - y);
  if (!sorted.length) return coords.length >= 2 ? [coords] : [];
  const parts: Position[][] = [];
  let current: Position[] = [coords[0]];
  let acc = 0;
  let ci = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segmentLength(a, b);
    if (len < EPS) continue;
    while (ci < sorted.length && sorted[ci] <= acc + len + EPS) {
      const t = (sorted[ci] - acc) / len;
      const cut = interpolate(a, b, Math.max(0, Math.min(1, t)));
      const last = current[current.length - 1];
      if (!last || segmentLength(last, cut) > EPS) current.push(cut);
      if (current.length >= 2) parts.push(current);
      current = [cut];
      ci += 1;
    }
    current.push(b);
    acc += len;
  }
  if (current.length >= 2) parts.push(current);
  return parts.filter((part) => coordsLength(part) > EPS);
}

function boundaryLines(mask: PolyFeature[]): LineFeature[] {
  const out: LineFeature[] = [];
  for (const polygon of mask) {
    try {
      const converted = turf.polygonToLine(polygon);
      const list = converted.type === 'FeatureCollection' ? converted.features : [converted];
      for (const feature of list) {
        const geometry = feature.geometry;
        if (!geometry) continue;
        if (geometry.type === 'LineString') {
          out.push(feature as Feature<LineString>);
        } else if (geometry.type === 'MultiLineString') {
          // 多部件边界（含洞）拆成单线，避免部分求交实现不支持 MultiLineString
          for (const coords of geometry.coordinates) {
            out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
          }
        }
      }
    } catch {
      // 退化面没有可切分边界时跳过，交给内外判定兜底
    }
  }
  return out;
}

/** 把线要素拆成单条 LineString，保证逐条求交。 */
function lineStringsOf(feature: LineFeature): LineString[] {
  const geometry = feature.geometry;
  return geometry.type === 'LineString'
    ? [geometry]
    : geometry.coordinates.map((coords) => ({ type: 'LineString' as const, coordinates: coords }));
}

function linePartsOf(feature: LineFeature): Position[][] {
  return feature.geometry.type === 'LineString'
    ? [feature.geometry.coordinates]
    : feature.geometry.coordinates;
}

function cutPointsOf(line: Feature<LineString>, boundaries: LineFeature[], cuts: number[]): void {
  for (const boundary of boundaries) {
    let intersections: FeatureCollection<Point>;
    try {
      intersections = turf.lineIntersect(line, boundary as Feature<LineString>) as FeatureCollection<Point>;
    } catch {
      continue;
    }
    for (const point of intersections.features) {
      const distance = distanceAlong(line.geometry.coordinates, point.geometry.coordinates);
      if (distance !== null) cuts.push(distance);
    }
  }
}

/** 按掩膜边界切分线，并按“段中点是否在掩膜内”筛选。 */
function clipLines(
  subject: LineFeature[],
  mask: MaskEntry[],
  keepInside: boolean,
  crs: AnalysisCrs,
  joinAll: boolean,
  maskSide: 'a' | 'b'
): { features: Feature<LineString>[]; warnings: string[]; skipped: number; length_m: number } {
  const warnings: string[] = [];
  const maskFeatures = mask.map((entry) => entry.feature);
  const boundaries = boundaryLines(maskFeatures);
  const features: Feature<LineString>[] = [];
  let skipped = 0;
  let length_m = 0;
  for (const input of subject) {
    const baseProps = input.properties ?? {};
    for (const coords of linePartsOf(input)) {
      if (coords.length < 2) continue;
      const line = turf.lineString(coords) as Feature<LineString>;
      const cuts: number[] = [];
      cutPointsOf(line, boundaries, cuts);
      const pieces = splitCoordsAt(coords, cuts);
      for (const piece of pieces) {
        const midpoint = midpointOfCoords(piece);
        const inside = insideMask(midpoint, mask);
        if (inside !== keepInside) continue;
        length_m += coordsLength(piece);
        let props: Record<string, unknown> = { ...baseProps };
        if (joinAll) props = joinMaskProperties(props, maskFeatures, maskSide);
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: piece.map((p) => [...p]) },
          properties: props,
        });
      }
    }
    if (!features.length) skipped += 1;
  }
  if (!features.length) warnings.push('线在掩膜内没有产生有效分段');
  const output = features.map((f) => unprojectFeature(f, crs) as Feature<LineString>);
  return { features: output, warnings, skipped, length_m };
}

// ---------- 主入口 ----------

export function overlayVector(
  a: Feature[],
  b: Feature[],
  operation: OverlayOperation,
  options: VectorTopologyOptions = {}
): VectorTopologyResult {
  if (!a.length || !b.length) throw new Error('叠加需要两组要素');
  const kindA = layerKindOf(a);
  const kindB = layerKindOf(b);
  if (!kindA || !kindB) throw new Error('图层没有可用几何');

  const tolerance = Math.max(0, options.toleranceMeters ?? 0.01);
  const joinAll = options.joinAttributes === 'all';
  const want = options.outputGeometry ?? 'auto';
  const bbox = bboxOfFeatures([...a, ...b]);
  const crs = options.analysisEpsg
    ? analysisCrsOf(options.analysisEpsg)
    : analysisCrsForBbox(bbox);

  // 面 × 面：完全沿用既有引擎，只额外支持把结果转成边界线
  if (kindA === 'polygon' && kindB === 'polygon') {
    const polygonResult = overlayPolygons(a, b, operation, {
      toleranceMeters: tolerance,
      analysisEpsg: options.analysisEpsg,
      joinAttributes: options.joinAttributes,
      keepEmpty: options.keepEmpty,
    });
    if (want === 'line') {
      const lines: Feature[] = [];
      for (const feature of polygonResult.features) {
        try {
          const converted = turf.polygonToLine(feature as PolyFeature);
          const list = converted.type === 'FeatureCollection' ? converted.features : [converted];
          for (const item of list) {
            lines.push({ ...item, properties: { ...(feature.properties ?? {}) } } as Feature);
          }
        } catch {
          // 空几何不产出边界线
        }
      }
      return {
        features: lines,
        geometry: 'line',
        analysisEpsg: polygonResult.analysisEpsg,
        areaA_m2: polygonResult.areaA_m2,
        areaB_m2: polygonResult.areaB_m2,
        areaOut_m2: polygonResult.areaOut_m2,
        lengthOut_m: lines.reduce((sum, f) => sum + turf.length(f as Feature<LineString>, { units: 'meters' }), 0),
        inputA: a.length,
        inputB: b.length,
        warnings: joinWarnings([...polygonResult.warnings, '输出了叠加结果面的边界线']),
      };
    }
    if (want !== 'auto' && want !== 'polygon') {
      throw new Error(`输入为两个面图层，无法输出${want === 'point' ? '点' : '线'}几何`);
    }
    return {
      features: polygonResult.features,
      geometry: 'polygon',
      analysisEpsg: polygonResult.analysisEpsg,
      areaA_m2: polygonResult.areaA_m2,
      areaB_m2: polygonResult.areaB_m2,
      areaOut_m2: polygonResult.areaOut_m2,
      lengthOut_m: 0,
      inputA: a.length,
      inputB: b.length,
      warnings: polygonResult.warnings,
    };
  }

  if (operation === 'union') {
    throw new Error('并集只支持两个面图层，点 / 线请改用求交或裁剪');
  }

  // 线 × 线：只做求交，输出交点
  if (kindA === 'line' && kindB === 'line') {
    if (operation === 'difference') throw new Error('线差集没有教学意义，请改用面掩膜做裁剪');
    if (operation !== 'intersect') throw new Error('线 × 线只支持求交（输出交点）');
    if (want !== 'auto' && want !== 'point') throw new Error('线 × 线求交只能输出点');
    const linesA = pickByKind(a, 'line').map((f) => projectFeature(f, crs) as LineFeature);
    const linesB = pickByKind(b, 'line').map((f) => projectFeature(f, crs) as LineFeature);
    const features: Feature<Point>[] = [];
    for (const featureA of linesA) {
      for (const featureB of linesB) {
        for (const partA of lineStringsOf(featureA)) {
          for (const partB of lineStringsOf(featureB)) {
            let intersections: FeatureCollection<Point>;
            try {
              intersections = turf.lineIntersect(
                turf.lineString(partA.coordinates),
                turf.lineString(partB.coordinates)
              ) as FeatureCollection<Point>;
            } catch {
              continue;
            }
            for (const point of intersections.features) {
              const props = joinAll
                ? joinMaskProperties({ ...(featureA.properties ?? {}) }, [featureB], 'b')
                : { ...(featureA.properties ?? {}) };
              features.push(
                unprojectFeature({ ...point, properties: props } as Feature, crs) as Feature<Point>
              );
            }
          }
        }
      }
    }
    return {
      features,
      geometry: 'point',
      analysisEpsg: crs.epsg,
      areaA_m2: 0,
      areaB_m2: 0,
      areaOut_m2: 0,
      lengthOut_m: 0,
      inputA: a.length,
      inputB: b.length,
      warnings: features.length ? [] : ['两条线没有交点'],
    };
  }

  // 其余组合必须一侧是面（掩膜），另一侧是点或线
  const maskIsB = kindB === 'polygon';
  const maskFeatures = maskIsB ? b : a;
  const subjectFeatures = maskIsB ? a : b;
  const subjectKind = maskIsB ? kindA : kindB;
  if (!maskIsB && kindA !== 'polygon') {
    throw new Error('点 / 线叠加需要其中一组是面图层作为掩膜');
  }
  if (subjectKind === 'polygon') throw new Error('面图层之间请直接使用面叠加');
  if (operation === 'clip' && !maskIsB) {
    throw new Error('裁剪要求 B 侧为面边界，A 侧为待裁剪的点 / 线');
  }
  if (want !== 'auto' && want !== subjectKind) {
    throw new Error(`输入为面 × ${subjectKind === 'point' ? '点' : '线'}，输出只能是${subjectKind === 'point' ? '点' : '线'}`);
  }

  const preparedMask = prepareMask(maskFeatures, crs, tolerance);
  if (!preparedMask.features.length) throw new Error('掩膜图层没有有效面要素');
  const warnings = [...preparedMask.warnings];
  if (joinAll) warnings.push(`B/A 侧属性以 ${maskIsB ? 'b_' : 'a_'} 前缀回填`);

  const keepInside = operation !== 'difference';
  const projectedSubject = subjectFeatures
    .filter((f) => geometryKindOf(f) === subjectKind)
    .map((f) => projectFeature(f, crs));

  if (subjectKind === 'point') {
    const points: Feature<Point>[] = [];
    for (const feature of projectedSubject) {
      const geometry = feature.geometry;
      if (!geometry) continue;
      const positions: Position[] =
        geometry.type === 'Point'
          ? [geometry.coordinates]
          : (geometry as { coordinates: Position[] }).coordinates;
      for (const position of positions) {
        if (insideMask(position, preparedMask.entries) !== keepInside) continue;
        const props = joinAll
          ? joinMaskProperties({ ...(feature.properties ?? {}) }, preparedMask.features, maskIsB ? 'b' : 'a')
          : { ...(feature.properties ?? {}) };
        points.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [...position] },
          properties: props,
        });
      }
    }
    return {
      features: points.map((f) => unprojectFeature(f, crs) as Feature<Point>),
      geometry: 'point',
      analysisEpsg: crs.epsg,
      areaA_m2: kindA === 'polygon' ? sumArea(pickByKind(a, 'polygon').map((f) => projectFeature(f, crs))) : 0,
      areaB_m2: kindB === 'polygon' ? sumArea(pickByKind(b, 'polygon').map((f) => projectFeature(f, crs))) : 0,
      areaOut_m2: 0,
      lengthOut_m: 0,
      inputA: a.length,
      inputB: b.length,
      warnings: joinWarnings([
        ...warnings,
        points.length ? '' : `${keepInside ? '没有点落在掩膜内' : '所有点都在掩膜内，差集为空'}`,
      ]),
    };
  }

  const clipped = clipLines(
    projectedSubject as LineFeature[],
    preparedMask.entries,
    keepInside,
    crs,
    joinAll,
    maskIsB ? 'b' : 'a'
  );
  return {
    features: clipped.features,
    geometry: 'line',
    analysisEpsg: crs.epsg,
    areaA_m2: kindA === 'polygon' ? sumArea(pickByKind(a, 'polygon').map((f) => projectFeature(f, crs))) : 0,
    areaB_m2: kindB === 'polygon' ? sumArea(pickByKind(b, 'polygon').map((f) => projectFeature(f, crs))) : 0,
    areaOut_m2: 0,
    lengthOut_m: clipped.length_m,
    inputA: a.length,
    inputB: b.length,
    warnings: joinWarnings([...warnings, ...clipped.warnings]),
  };
}
