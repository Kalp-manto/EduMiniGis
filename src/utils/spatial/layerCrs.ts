/**
 * 图层坐标系闸门
 *
 * 约定：`layer.features` 的坐标以 `layer.crs` 为准（缺省 EPSG:4326）。
 * 地图渲染、拾取、量算与既有分析统一经 `features4326(layer)` 取“显示坐标”，
 * 只转换一次（按 features 数组做 WeakMap 记忆化），避免每帧重复投影。
 *
 * 非 4326 的矢量图层是只读图层：禁止编辑、禁止作为其它分析的输入，
 * 从源头避免“把米当度算”的静默错误。
 */
import type { Feature, FeatureCollection } from 'geojson';
import type { Layer } from '../../types';
import { transformFeatures } from './reprojectService';

export const DEFAULT_CRS = 'EPSG:4326';

export function layerCrs(layer: Layer): string {
  return layer.crs ?? DEFAULT_CRS;
}

export function isLayerWgs84(layer: Layer): boolean {
  return layerCrs(layer) === DEFAULT_CRS;
}

const cache = new WeakMap<Feature[], { crs: string; out: Feature[] }>();

/** 图层要素的 WGS84 显示副本（非 4326 时转换，4326 直接返回原数组） */
export function features4326(layer: Layer): Feature[] {
  const crs = layerCrs(layer);
  if (crs === DEFAULT_CRS) return layer.features;
  const hit = cache.get(layer.features);
  if (hit && hit.crs === crs) return hit.out;
  const out = transformFeatures(layer.features, crs, DEFAULT_CRS);
  cache.set(layer.features, { crs, out });
  return out;
}

export function feature4326(layer: Layer, featureId: string): Feature | undefined {
  return features4326(layer).find((f) => (f.properties as Record<string, unknown> | null)?.id === featureId);
}

export interface EditableCheck {
  ok: boolean;
  reason?: string;
}

/** 编辑闸门：非 4326 图层禁止编辑（避免写回时单位错乱） */
export function canEditLayer(layer: Layer): EditableCheck {
  const crs = layerCrs(layer);
  if (crs === DEFAULT_CRS) return { ok: true };
  return {
    ok: false,
    reason: `该图层坐标存储为 ${crs}（投影坐标），编辑会破坏坐标单位。请先执行「重投影」转回 EPSG:4326 后再编辑。`,
  };
}

/** 分析输入闸门：非 4326 图层不能直接进入按经纬度实现的既有分析 */
export function canAnalyzeLayer(layer: Layer): EditableCheck {
  const crs = layerCrs(layer);
  if (crs === DEFAULT_CRS) return { ok: true };
  return {
    ok: false,
    reason: `该图层坐标存储为 ${crs}，与按经纬度实现的分析不兼容。请先转回 EPSG:4326。`,
  };
}

/** 供渲染层批量准备：非 4326 图层替换为 4326 显示副本（其余字段原样保留） */
export function layersForDisplay(layers: Layer[]): Layer[] {
  let changed = false;
  const out = layers.map((l) => {
    if (isLayerWgs84(l)) return l;
    changed = true;
    return { ...l, features: features4326(l) };
  });
  return changed ? out : layers;
}

export function featureCollection4326(layer: Layer): FeatureCollection {
  return { type: 'FeatureCollection', features: features4326(layer) };
}
