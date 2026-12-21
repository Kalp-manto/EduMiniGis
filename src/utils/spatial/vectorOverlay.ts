/**
 * 矢量叠加与裁剪（P0-3）
 *
 * - 在分析投影（米制）下做拓扑运算，避免在经纬度平面直接计算。
 * - 输入先 cleanCoords，退化/自相交面用 unkinkPolygon 拆分；按容差吸附后再运算。
 * - 支持 求交 / 并集 / 差集 / 用面裁剪；输出回到 EPSG:4326。
 * - 面积统计使用投影平面 shoelace，避免 turf.area 与拓扑结果口径不一致。
 */
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import {
  analysisCrsForBbox,
  analysisCrsOf,
  bboxOfFeatures,
  planarAreaOfFeature,
  projectFeature,
  snapFeatureToGrid,
  unprojectFeature,
} from './analysisCrs';

export type OverlayOperation = 'intersect' | 'union' | 'difference' | 'clip';

export interface OverlayOptions {
  /** 容差（米），默认 0.01 */
  toleranceMeters?: number;
  analysisEpsg?: string;
  /** 连接属性：只保留 A 侧，或把 B 侧字段以 b_ 前缀回填 */
  joinAttributes?: 'index-only' | 'all';
  /** 输出几何类型；面 × 面由本模块处理，非面组合见 vectorTopology */
  outputGeometry?: 'polygon' | 'line' | 'point';
  /** 两组不相交时是否保留 A 侧空几何要素 */
  keepEmpty?: boolean;
}

export interface OverlayResult {
  features: Feature<Polygon | MultiPolygon>[];
  operation: OverlayOperation;
  analysisEpsg: string;
  areaA_m2: number;
  areaB_m2: number;
  areaOut_m2: number;
  warnings: string[];
}

type PolyFeature = Feature<Polygon | MultiPolygon>;

const isPolygonal = (feature: Feature): boolean =>
  feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon';

/** 清理一个面要素：去重坐标 + 拆分自相交，返回一个或多个面。 */
function sanitize(feature: Feature): PolyFeature[] {
  if (!isPolygonal(feature)) return [];
  let cleaned: Feature;
  try {
    cleaned = turf.cleanCoords(feature);
  } catch {
    cleaned = feature;
  }
  const out: PolyFeature[] = [];
  if (cleaned.geometry?.type === 'Polygon') {
    try {
      const unkinked = turf.unkinkPolygon(cleaned as Feature<Polygon>);
      for (const part of unkinked.features) out.push(part as PolyFeature);
    } catch {
      out.push(cleaned as PolyFeature);
    }
  } else {
    out.push(cleaned as PolyFeature);
  }
  return out;
}

interface Prepared {
  features: PolyFeature[];
  crs: ReturnType<typeof analysisCrsOf>;
  warnings: string[];
  dropped: number;
}

function prepare(input: Feature[], options: OverlayOptions, fallbackEpsg?: string): Prepared {
  const warnings: string[] = [];
  let dropped = 0;
  const polys = input.filter((f) => {
    if (isPolygonal(f)) return true;
    dropped += 1;
    return false;
  });
  if (dropped) warnings.push(`${dropped} 个非面要素已跳过（叠加/裁剪仅支持面）`);
  const bbox = bboxOfFeatures(input);
  const crs = options.analysisEpsg
    ? analysisCrsOf(options.analysisEpsg)
    : fallbackEpsg
      ? analysisCrsOf(fallbackEpsg)
      : analysisCrsForBbox(bbox);
  const tol = Math.max(0, options.toleranceMeters ?? 0.01);
  const features: PolyFeature[] = [];
  for (const f of polys) {
    for (const part of sanitize(projectFeature(f, crs) as Feature)) {
      features.push(part as PolyFeature);
    }
  }
  const snapped = features.map((f) => (tol > 0 ? (snapFeatureToGrid(f, tol) as PolyFeature) : f));
  return { features: snapped, crs, warnings, dropped };
}

const sumArea = (features: Feature[]): number => features.reduce((s, f) => s + planarAreaOfFeature(f), 0);

function emptyResult(op: OverlayOperation, crs: string, areaA: number, areaB: number, warnings: string[]): OverlayResult {
  return { features: [], operation: op, analysisEpsg: crs, areaA_m2: areaA, areaB_m2: areaB, areaOut_m2: 0, warnings };
}

/** 同一组面要素合并（并集）。用于“合并要素”和缓冲溶解。 */
export function unionPolygons(features: Feature[], options: OverlayOptions = {}): OverlayResult {
  const prep = prepare(features, options);
  const areaA = sumArea(prep.features);
  if (!prep.features.length) return emptyResult('union', prep.crs.epsg, 0, 0, prep.warnings);
  let merged: Feature<Polygon | MultiPolygon> | null = null;
  try {
    merged =
      prep.features.length === 1
        ? (prep.features[0] as Feature<Polygon | MultiPolygon>)
        : turf.union(turf.featureCollection(prep.features));
  } catch (error) {
    prep.warnings.push(`并集运算失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!merged) {
    return { ...emptyResult('union', prep.crs.epsg, areaA, 0, prep.warnings), warnings: [...prep.warnings, '并集结果为空'] };
  }
  const output = unprojectFeature(merged, prep.crs) as PolyFeature;
  return {
    features: [output],
    operation: 'union',
    analysisEpsg: prep.crs.epsg,
    areaA_m2: areaA,
    areaB_m2: 0,
    areaOut_m2: planarAreaOfFeature(merged),
    warnings: prep.warnings,
  };
}

/** 两组面要素之间的拓扑运算（A 为主，B 为参照）。 */
export function overlayPolygons(
  a: Feature[],
  b: Feature[],
  operation: OverlayOperation,
  options: OverlayOptions = {}
): OverlayResult {
  if (!a.length || !b.length) throw new Error('叠加需要两组面要素');
  const prepA = prepare(a, options);
  const prepB = prepare(b, { ...options, analysisEpsg: prepA.crs.epsg });
  const warnings = [...prepA.warnings, ...prepB.warnings];
  if (options.outputGeometry && options.outputGeometry !== 'polygon') {
    warnings.push(`输出几何类型 ${options.outputGeometry} 暂不支持（需额外拓扑引擎），已按面输出`);
  }
  const areaA = sumArea(prepA.features);
  const areaB = sumArea(prepB.features);

  if (!prepA.features.length || !prepB.features.length) {
    return emptyResult(operation, prepA.crs.epsg, areaA, areaB, [...warnings, '有效面要素为空']);
  }

  // 先把每组内部合并成一个（不相邻会得到 MultiPolygon）；单要素无需 union
  const mergedA =
    prepA.features.length === 1
      ? (prepA.features[0] as Feature<Polygon | MultiPolygon>)
      : turf.union(turf.featureCollection(prepA.features));
  const mergedB =
    prepB.features.length === 1
      ? (prepB.features[0] as Feature<Polygon | MultiPolygon>)
      : turf.union(turf.featureCollection(prepB.features));
  if (!mergedA || !mergedB) {
    return emptyResult(operation, prepA.crs.epsg, areaA, areaB, [...warnings, '输入面合并失败']);
  }

  let output: Feature<Polygon | MultiPolygon> | null = null;
  try {
    if (operation === 'intersect' || operation === 'clip') {
      output = turf.intersect(turf.featureCollection([mergedA, mergedB]));
      if (!output) warnings.push('两组面没有相交区域');
    } else if (operation === 'difference') {
      output = turf.difference(turf.featureCollection([mergedA, mergedB]));
      if (!output) warnings.push('差集为空（A 可能完全被 B 覆盖）');
    } else {
      output = turf.union(turf.featureCollection([mergedA as PolyFeature, mergedB as PolyFeature]));
    }
  } catch (error) {
    warnings.push(`拓扑运算失败：${error instanceof Error ? error.message : String(error)}`);
  }

  if (!output) {
    if (options.keepEmpty) {
      // 保留 A 侧要素但几何为空，便于下游知道“执行过但没有交集”
      const empty = a.map((f) => ({
        ...f,
        geometry: { type: 'Polygon' as const, coordinates: [] as number[][][] },
      })) as Feature<Polygon>[];
      return {
        features: empty,
        operation,
        analysisEpsg: prepA.crs.epsg,
        areaA_m2: areaA,
        areaB_m2: areaB,
        areaOut_m2: 0,
        warnings: [...warnings, '两组没有相交区域；已按“保留空几何”返回 A 侧要素'],
      };
    }
    return emptyResult(operation, prepA.crs.epsg, areaA, areaB, warnings);
  }

  // 拓扑函数会丢掉属性；按“A 为主”的语义把 A 的来源属性带回结果
  const preserved = { ...(mergedA.properties ?? {}) };
  if (Object.keys(preserved).length > 0) {
    output = { ...output, properties: { ...preserved, ...(output.properties ?? {}) } };
  }
  if (options.joinAttributes === 'all') {
    // 把 B 侧字段以 b_ 前缀回填（同一字段取首个非空值；重名不覆盖 A）
    const joined: Record<string, unknown> = { ...(output.properties ?? {}) };
    for (const feature of b) {
      for (const [key, value] of Object.entries(feature.properties ?? {})) {
        const target = key.startsWith('b_') ? key : `b_${key}`;
        if (joined[target] === undefined && value !== undefined && value !== null) joined[target] = value;
      }
    }
    output = { ...output, properties: joined };
  }

  return {
    features: [unprojectFeature(output, prepA.crs) as PolyFeature],
    operation,
    analysisEpsg: prepA.crs.epsg,
    areaA_m2: areaA,
    areaB_m2: areaB,
    areaOut_m2: planarAreaOfFeature(output),
    warnings,
  };
}

/** 以面集合裁剪（只保留 A 落在 B 内的部分），语义与 clip 一致。 */
export function clipPolygons(a: Feature[], b: Feature[]): OverlayResult {
  return overlayPolygons(a, b, 'clip');
}

/** 对外：把 GeoJSON 要素统一转成 FeatureCollection（保留 properties） */
export function toFeatureCollection(features: Feature[]): FeatureCollection {
  return turf.featureCollection(features) as FeatureCollection;
}
