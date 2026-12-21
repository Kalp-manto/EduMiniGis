/**
 * 经纬网格（Graticule）工具
 * 地图视图与布局视图共用：自适应间隔 + 样式 + 边缘标注位置计算
 *
 * 坐标系分支：
 * - GCS（地理坐标系）→ 经纬网，间隔单位「度」，标注为度 / 度分秒
 * - PCS（投影坐标系）→ 方里网，间隔单位「米」，标注为米（实现见 spatial/gridNet.ts）
 */
import L from 'leaflet';
import { formatDms } from './coordinateFormat';
import { buildProjGrid } from './spatial/gridNet';

/** 候选经纬间隔（度） */
export const GRATICULE_STEPS = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30] as const;

/** 网格类型：经纬网 / 方里网 */
export type GridMode = 'geo' | 'proj';

/** 地理坐标标注格式 */
export type GridLabelFormat = 'decimal' | 'dms';

/** 网格样式（地图级与布局级共用） */
export interface GridStyle {
  /** 线色 */
  color: string;
  /** 线宽（px） */
  weight: number;
  /** 线型 dashArray，'' 表示实线 */
  dash: string;
  /** 线透明度 0.1~1 */
  opacity: number;
  /** 标注文字色 */
  labelColor: string;
  /** 标注字号（px） */
  labelFontSize: number;
  /** 标注底色，'transparent' 表示无底色 */
  labelBackground: string;
  /** 地理坐标标注格式（投影网格固定为米制，不受此项影响） */
  labelFormat: GridLabelFormat;
}

export const DEFAULT_GRID_STYLE: GridStyle = {
  color: '#3d3d3d',
  weight: 1,
  dash: '5,4',
  opacity: 0.65,
  labelColor: '#3d3d3d',
  labelFontSize: 10,
  labelBackground: 'rgba(255,255,255,0.88)',
  labelFormat: 'decimal',
};

export interface GraticuleLine {
  /** 经线（竖线）：lng；纬线（横线）：lat */
  value: number;
  /** 折线顶点（经纬网为两端点；方里网为采样后的多点折线） */
  coords: L.LatLngExpression[];
  kind: 'meridian' | 'parallel';
}

export interface GraticuleData {
  lines: GraticuleLine[];
  /** 实际采用的间隔（度 或 米，由 unit 决定） */
  step: number;
  /** 网格类型 */
  mode: GridMode;
  /** 间隔单位 */
  unit: 'degree' | 'metre';
  /** 每条经线在地图框上边缘的标注（x 为容器像素） */
  meridianLabels: Array<{ value: number; x: number; y: number }>;
  /** 每条纬线在地图框左边缘的标注（y 为容器像素） */
  parallelLabels: Array<{ value: number; x: number; y: number }>;
}

/**
 * 根据当前地图视野自适应选择经纬间隔：
 * 目标让相邻网格线的屏幕间距约 130px
 */
export function pickGraticuleStep(map: L.Map, preferred?: number): number {
  if (preferred && preferred > 0) return preferred;
  const b = map.getBounds();
  const size = map.getSize();
  const west = b.getWest();
  const east = b.getEast();
  // 跨日期变更线时 span 取 360 兜底
  const lngSpan = east > west ? east - west : 360;
  const degPerPx = lngSpan / Math.max(size.x, 1);
  const raw = degPerPx * 130;
  for (const s of GRATICULE_STEPS) {
    if (s >= raw) return s;
  }
  return 30;
}

/** 格式化经纬度标注文本（带方向字母） */
export function formatGraticuleLabel(
  value: number,
  kind: 'meridian' | 'parallel',
  format: GridLabelFormat = 'decimal',
): string {
  if (format === 'dms') return formatDms(value, kind === 'meridian' ? 'lng' : 'lat');
  const v = Math.abs(value);
  const text = Number.isInteger(v) ? String(v) : v.toFixed(v < 1 ? 2 : 1).replace(/\.?0+$/, '');
  if (kind === 'meridian') return `${text}${value < 0 ? '°W' : value > 0 ? '°E' : '°'}`;
  return `${text}${value < 0 ? '°S' : value > 0 ? '°N' : '°'}`;
}

/** 格式化方里网标注（米，取整；超过 1 km 用 km 简写） */
export function formatMetreLabel(value: number): string {
  const v = Math.round(value);
  if (Math.abs(v) >= 10000 && v % 1000 === 0) return `${v / 1000} km`;
  return `${v}`;
}

/** 统一标注入口：按网格类型选择格式化方式 */
export function formatGridLabel(
  value: number,
  kind: 'meridian' | 'parallel',
  data: Pick<GraticuleData, 'mode' | 'unit'>,
  format: GridLabelFormat = 'decimal',
): string {
  if (data.mode === 'proj' || data.unit === 'metre') return formatMetreLabel(value);
  return formatGraticuleLabel(value, kind, format);
}

/**
 * 生成经纬网格数据（含标注像素位置）
 * @param map Leaflet 地图实例
 * @param step 间隔（度），0 表示自适应
 */
export function buildGraticule(map: L.Map, step = 0): GraticuleData {
  const effStep = pickGraticuleStep(map, step > 0 ? step : undefined);
  const b = map.getBounds().pad(0.15);
  const south = Math.max(b.getSouth(), -85);
  const north = Math.min(b.getNorth(), 85);
  const west = b.getWest();
  const east = b.getEast();

  const lines: GraticuleLine[] = [];
  const meridianLabels: GraticuleData['meridianLabels'] = [];
  const parallelLabels: GraticuleData['parallelLabels'] = [];

  // 经线（竖）
  const startLng = Math.ceil(west / effStep) * effStep;
  for (let lng = startLng; lng <= east; lng += effStep) {
    const v = Math.round(lng * 10000) / 10000;
    lines.push({
      value: v,
      kind: 'meridian',
      coords: [
        [south, v],
        [north, v],
      ],
    });
    const p = map.latLngToContainerPoint([north, v]);
    meridianLabels.push({ value: v, x: p.x, y: p.y });
  }

  // 纬线（横）
  const startLat = Math.ceil(south / effStep) * effStep;
  for (let lat = startLat; lat <= north; lat += effStep) {
    const v = Math.round(lat * 10000) / 10000;
    lines.push({
      value: v,
      kind: 'parallel',
      coords: [
        [v, west],
        [v, east],
      ],
    });
    const p = map.latLngToContainerPoint([v, west]);
    parallelLabels.push({ value: v, x: p.x, y: p.y });
  }

  return { lines, step: effStep, mode: 'geo', unit: 'degree', meridianLabels, parallelLabels };
}

/**
 * 统一网格构建：按 mode 分派到经纬网 / 方里网
 * @param step 间隔，0 表示自适应（geo 单位为度，proj 单位为米）
 */
export function buildGrid(
  map: L.Map,
  opts: { mode: GridMode; crs?: string; step?: number },
): GraticuleData {
  if (opts.mode === 'proj' && opts.crs) {
    return buildProjGrid(map, opts.crs, opts.step ?? 0);
  }
  return buildGraticule(map, opts.step ?? 0);
}
