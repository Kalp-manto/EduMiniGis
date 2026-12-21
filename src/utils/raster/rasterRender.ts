import type { RasterGrid } from '../../types/raster';
import { buildStats, isNoData } from './rasterGrid';
import { hexToRgb, lerpStops } from './colorInterp';

/**
 * 栅格引擎 — 通用栅格渲染（canvas → dataURL）
 * 从降水 / DEM 渲染抽出的统一渲染路径，支持渐变配色、透明度、NoData 透明。
 */

export interface ColorStop {
  /** 0~1 归一化位置 */
  t: number;
  color: string;
}

export interface RenderOptions {
  stops?: ColorStop[];
  /** 自定义着色函数（优先于 stops） */
  colorFn?: (v: number, min: number, max: number) => string | null;
  opacity?: number;
  /** 输出图像最大边长（超宽则等比例抽样，避免巨额 canvas 卡顿） */
  maxDim?: number;
  /** NoData / 背景填充色（默认透明） */
  noDataColor?: string | null;
}

const DEFAULT_STOPS: ColorStop[] = [
  { t: 0.0, color: '#1a237e' },
  { t: 0.25, color: '#0d7fb8' },
  { t: 0.5, color: '#43d17a' },
  { t: 0.75, color: '#f6e04b' },
  { t: 1.0, color: '#e3351b' },
];

function lerpColor(stops: ColorStop[], t: number): string {
  // 与图例/符号共用一份色标插值实现，避免两处算法漂移
  return lerpStops(stops, t);
}

/** 将栅格渲染为 PNG dataURL（纯前端，跨域安全）。失败返回 null。 */
export function renderGridToImage(grid: RasterGrid, opts: RenderOptions = {}): string | null {
  const { stops: rawStops = DEFAULT_STOPS, opacity = 1, maxDim = 1024, colorFn, noDataColor } = opts;
  // 色标可能被用户拖动成乱序：先排序一次，避免插值跳段（C8）
  const stops = rawStops.length > 1 ? [...rawStops].sort((a, b) => a.t - b.t) : rawStops;
  const st = buildStats(grid);
  if (st.validCount === 0) return null;
  const min = st.min;
  const max = st.max;
  const span = max - min || 1;

  // 超大栅格抽取，限制输出分辨率
  let step = 1;
  if (Math.max(grid.width, grid.height) > maxDim) {
    step = Math.ceil(Math.max(grid.width, grid.height) / maxDim);
  }
  const w = Math.max(1, Math.ceil(grid.width / step));
  const h = Math.max(1, Math.ceil(grid.height / step));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const data = img.data as Uint8ClampedArray;

  const noData = noDataColor ?? null;
  const ndRgb = noData ? hexToRgb(noData) : null;

  const alpha255 = Math.round(Math.min(1, Math.max(0, opacity)) * 255);

  for (let r = 0; r < h; r++) {
    const sr = Math.min(grid.height - 1, r * step);
    for (let c = 0; c < w; c++) {
      const sc = Math.min(grid.width - 1, c * step);
      const v = grid.data[sr * grid.width + sc] as number;
      const idx = (r * w + c) * 4;
      let rgb: [number, number, number] | null = null;
      if (isNoData(v, grid.noDataValue)) {
        if (ndRgb) rgb = ndRgb;
      } else {
        const t = (v - min) / span;
        const color = colorFn ? colorFn(v, min, max) : lerpColor(stops, t);
        rgb = color ? hexToRgb(color) : null;
      }
      if (rgb) {
        data[idx] = rgb[0]!;
        data[idx + 1] = rgb[1]!;
        data[idx + 2] = rgb[2]!;
        data[idx + 3] = ndRgb && isNoData(v, grid.noDataValue) ? alpha255 : alpha255;
      } else {
        data[idx + 3] = 0; // 透明
      }
      // NoData 透明（无 noDataColor 时 alpha 0 已在 fallback 分支处理）
      if (rgb && ndRgb && isNoData(v, grid.noDataValue)) {
        data[idx + 3] = alpha255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** viridis 风格渐变（通用） */
export const VIRIDIS_STOPS: ColorStop[] = [
  { t: 0, color: '#440154' },
  { t: 0.25, color: '#3b528b' },
  { t: 0.5, color: '#21918c' },
  { t: 0.75, color: '#5ec962' },
  { t: 1, color: '#fde725' },
];

/** 蓝-白-红 渐变（如需正负对称） */
export const DIVERGING_STOPS: ColorStop[] = [
  { t: 0, color: '#2166ac' },
  { t: 0.5, color: '#f7f7f7' },
  { t: 1, color: '#b2182b' },
];

/** 高程地形风（复用 DEM 感观） */
export const TERRAIN_STOPS: ColorStop[] = [
  { t: 0, color: '#2c7a3d' },
  { t: 0.4, color: '#7fb160' },
  { t: 0.65, color: '#d8c08a' },
  { t: 0.85, color: '#9c7a4f' },
  { t: 1, color: '#ffffff' },
];

/** 坡向循环色带（色相环，正北=0° 顺时针返回红色，0°/360° 首尾闭合同色） */
export const ASPECT_STOPS: ColorStop[] = [
  { t: 0, color: '#e63946' }, // 北 0°  红
  { t: 0.125, color: '#f4a261' }, // 北东 45° 橙
  { t: 0.25, color: '#f4d35e' }, // 东 90°  黄
  { t: 0.375, color: '#90be6d' }, // 东南 135° 黄绿
  { t: 0.5, color: '#43aa8b' }, // 南 180° 绿
  { t: 0.625, color: '#00b4d8' }, // 西南 225° 青
  { t: 0.75, color: '#0077b6' }, // 西 270° 蓝
  { t: 0.875, color: '#8338ec' }, // 西北 315° 紫
  { t: 1, color: '#e63946' }, // 北 360° 红（与 0° 闭合）
];

export const PRESETS: Record<string, ColorStop[]> = {
  viridis: VIRIDIS_STOPS,
  diverging: DIVERGING_STOPS,
  terrain: TERRAIN_STOPS,
  aspect: ASPECT_STOPS,
  default: DEFAULT_STOPS,
};