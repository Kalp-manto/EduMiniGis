/**
 * App 级纯函数与常量（无状态、无 React 依赖，便于单测与复用）。
 */
import type { Feature } from 'geojson';
import type { Layer } from '../types';
import type { RasterGrid } from '../types/raster';
import { ACTION_META } from '../assistant/actionCatalog';
import type { ActionResult } from '../assistant/types';
import type { PanelBounds } from '../components/FloatingPanel';
import { runContourAsync } from '../analysis/tools/contourAsync';
import { gridFromDEM } from '../utils/raster/rasterGrid';

export function okResult(
  action: ActionResult['action'],
  summary: string,
  detail?: string,
  next?: string,
): ActionResult {
  return {
    status: 'ok',
    action,
    title: ACTION_META[action].label,
    summary,
    detail,
    next: next ?? ACTION_META[action].next,
    guideChapterId: ACTION_META[action].guideChapterId,
  };
}

export function failResult(action: ActionResult['action'], summary: string, error: string): ActionResult {
  return {
    status: 'fail',
    action,
    title: ACTION_META[action].label,
    summary,
    error,
    guideChapterId: ACTION_META[action].guideChapterId,
  };
}

/** 图层 → 可参与栅格运算的网格（DEM 通过 gridFromDEM 桥接） */
export function rasterGridOf(layer: Layer): RasterGrid | null {
  if (layer.rasterData) return layer.rasterData;
  if (layer.demData) return gridFromDEM(layer.demData, layer.name);
  return null;
}

export function layerNameMatches(layerName: string, query?: string): boolean {
  if (!query) return false;
  const q = query.toLowerCase().replace(/\s+/g, '').replace(/图层|数据/g, '');
  if (!q) return false;
  const name = layerName.toLowerCase().replace(/\s+/g, '');
  return name.includes(q) || q.includes(name);
}

/**
 * 由 DEM 生成等高线（新助手与旧自动动作共用，走通用等值线实现）
 * 大数据在 Worker 内计算，主线程只构建要素并分片让帧
 */
export async function createContoursFromDem(
  dem: Layer,
  interval?: number,
): Promise<{ interval: number; features: Feature[] } | null> {
  if (!dem.demData) return null;
  const contours = await runContourAsync(
    { kind: 'dem', dem: dem.demData },
    interval === undefined
      ? { intervalMode: 'auto' }
      : { intervalMode: 'manual', interval },
  );
  if (!contours.features.length) return null;
  return { interval: contours.interval, features: contours.features };
}

/** 水文工具对应的诊断事件 */
export const HYDRO_DIAGNOSIS_ACTION = {
  fill: 'HYDRO_FILL_SINKS',
  flowdir: 'HYDRO_FLOW_DIRECTION',
  flowacc: 'HYDRO_FLOW_ACCUMULATION',
  stream: 'HYDRO_STREAM_EXTRACT',
  watershed: 'HYDRO_WATERSHED_EXTRACT',
  stream2feature: 'HYDRO_STREAM_TO_FEATURE',
  hand: 'HYDRO_HAND',
  inundation: 'HYDRO_INUNDATION',
} as const;

/** 计算两个矩形重叠面积（无重叠返回 0） */
export function overlapArea(a: PanelBounds, b: PanelBounds): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}

/** 判断两个面板矩形是否「重合」（重叠面积达到较小面板面积的 40% 视为合并） */
export function rectanglesOverlap(a: PanelBounds, b: PanelBounds): boolean {
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 && overlapArea(a, b) / minArea >= 0.4;
}
