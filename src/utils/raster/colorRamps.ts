/**
 * 栅格色带预设与渲染色工具（连续色带 + 类别配色）
 *
 * 设计：
 * - 连续色带统一用「色标数组（t: 0~1 → color）」表达，既可用于 canvas 渲染（colorFn），
 *   也可直接生成 CSS 渐变（地图管理器色带条 / 布局视图图例样本）。
 * - 类别栅格用「码值 → 颜色」表达，色带条按类别等宽分块显示。
 * - DEM 图层的色彩仍由 demRenderOptions.colorScheme 决定，这里提供 scheme → 色带 的映射，
 *   保证 DEM 色带条与色带弹窗和 DEM 分析面板双向一致。
 */
import type { Layer, DEMColorScheme } from '../../types';
import type { RasterCategory, RasterColorStop, RasterGrid, RasterRenderOptions } from '../../types/raster';
import { renderGridToImage } from './rasterRender';
import { lerpStops } from './colorInterp';

export interface RampDef {
  id: string;
  name: string;
  stops: RasterColorStop[];
}

/** 连续色带预设（terrain/earth/viridis/rainbow/redgreen/grayscale 与 DEM 配色对齐） */
export const CONTINUOUS_RAMPS: RampDef[] = [
  {
    id: 'terrain',
    name: '地形',
    stops: [
      { t: 0, color: '#467eb4' },
      { t: 0.15, color: '#aac8ff' },
      { t: 0.4, color: '#46e637' },
      { t: 0.7, color: '#fab419' },
      { t: 0.9, color: '#966423' },
      // 末端不再用纯白：避免高值区与白色底图融为一体（C4）
      { t: 1, color: '#f5f1ec' },
    ],
  },
  {
    id: 'earth',
    name: '大地色',
    stops: [
      { t: 0, color: '#006400' },
      { t: 0.3, color: '#789646' },
      { t: 0.6, color: '#b49664' },
      { t: 0.85, color: '#966446' },
      { t: 1, color: '#f5f1ec' },
    ],
  },
  {
    id: 'viridis',
    name: 'Viridis',
    stops: [
      { t: 0, color: '#440154' },
      { t: 0.25, color: '#3b528b' },
      { t: 0.5, color: '#21918d' },
      { t: 0.75, color: '#5ec962' },
      { t: 1, color: '#fde725' },
    ],
  },
  {
    id: 'rainbow',
    name: '彩虹',
    stops: [
      { t: 0, color: '#0000ff' },
      { t: 0.25, color: '#00ffff' },
      { t: 0.5, color: '#00ff00' },
      { t: 0.75, color: '#ffff00' },
      { t: 1, color: '#ff0000' },
    ],
  },
  {
    id: 'redgreen',
    name: '红绿',
    stops: [
      { t: 0, color: '#00ff00' },
      { t: 0.5, color: '#ffff00' },
      { t: 1, color: '#ff0000' },
    ],
  },
  {
    id: 'grayscale',
    name: '灰度',
    stops: [
      { t: 0, color: '#000000' },
      { t: 1, color: '#ffffff' },
    ],
  },
  {
    id: 'blues',
    name: '蓝色系',
    stops: [
      { t: 0, color: '#f7fbff' },
      { t: 0.5, color: '#6baed6' },
      { t: 1, color: '#08306b' },
    ],
  },
  {
    id: 'heat',
    name: '热力',
    stops: [
      { t: 0, color: '#1a237e' },
      { t: 0.25, color: '#0d7fb8' },
      { t: 0.5, color: '#43d17a' },
      { t: 0.75, color: '#f6e04b' },
      { t: 1, color: '#e3351b' },
    ],
  },
  // 分级符号 / 分级色彩补充色带（单色顺序型，类间可辨且末端不过白）
  {
    id: 'oranges',
    name: '橙色系',
    stops: [
      { t: 0, color: '#fff5eb' },
      { t: 0.5, color: '#fd8d3c' },
      { t: 1, color: '#7f2704' },
    ],
  },
  {
    id: 'greens',
    name: '绿色系',
    stops: [
      { t: 0, color: '#f7fcf5' },
      { t: 0.5, color: '#74c476' },
      { t: 1, color: '#00441b' },
    ],
  },
  {
    id: 'purples',
    name: '紫色系',
    stops: [
      { t: 0, color: '#fcfbfd' },
      { t: 0.5, color: '#9e9ac8' },
      { t: 1, color: '#3f007d' },
    ],
  },
  {
    id: 'spectral',
    name: '光谱',
    stops: [
      { t: 0, color: '#5e4fa2' },
      { t: 0.25, color: '#3288bd' },
      { t: 0.5, color: '#66c2a5' },
      { t: 0.75, color: '#fdae61' },
      { t: 1, color: '#9e0142' },
    ],
  },
];

/** DEM 配色方案 → 连续色带 id（双向一致：DEM 分析面板改 colorScheme，色带条跟随） */
export const DEM_SCHEME_TO_RAMP: Record<DEMColorScheme, string> = {
  terrain: 'terrain',
  earth: 'earth',
  viridis: 'viridis',
  rainbow: 'rainbow',
  redgreen: 'redgreen',
  grayscale: 'grayscale',
};

/** GlobeLand30 官方地类配色（类别栅格默认配色） */
export const GLOBELAND30_COLORS: Record<number, string> = {
  10: '#ffd600',
  20: '#2b8c40',
  30: '#7cd260',
  40: '#b4dc96',
  50: '#00afd7',
  60: '#0050ff',
  70: '#969696',
  80: '#ff5a5a',
  90: '#d2b48c',
  100: '#ffffff',
  255: '#c8dcf0',
};

function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(100, s)) / 100;
  const ll = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const pad = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${pad((r + m) * 255)}${pad((g + m) * 255)}${pad((b + m) * 255)}`;
}

/**
 * 生成分类色：色相均匀分布 + 明度交替，避免相邻类同色。
 * 分类色不追求顺序可读，只要任意两类可区分（对比度审计脚本会校验）。
 */
function buildHuePalette(n: number, startHue: number, hueSpan: number): string[] {
  return Array.from({ length: n }, (_, i) => {
    const h = startHue + (i * hueSpan) / n;
    return i % 2 === 0 ? hslToHex(h, 82, 40) : hslToHex(h, 62, 67);
  });
}

/**
 * 扩展 40 色：4 圈（明度/饱和度分档）× 10 个色相，色相圈间错开 12°。
 * 实测两两最小 ΔE≈12.5、相邻序列最小 ΔE≈16.2、40 色无重复。
 */
function buildExtendedPalette(): string[] {
  const lightness = [32, 46, 60, 74];
  const saturation = [92, 82, 70, 58];
  const out: string[] = [];
  for (let ring = 0; ring < 4; ring++) {
    for (let i = 0; i < 10; i++) {
      out.push(hslToHex(i * 36 + ring * 12, saturation[ring]!, lightness[ring]!));
    }
  }
  return out;
}

/** 类别配色预设（按出现顺序取色） */
export const CATEGORY_PALETTES: { id: string; name: string; colors: string[] }[] = [
  {
    id: 'contrast',
    name: '高对比',
    colors: ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'],
  },
  {
    id: 'warm',
    name: '暖色分类',
    // 替换原暖色顺序带（相邻 ΔE 仅 5.2、含近白色）：改为红橙黄区间的高对比分类色
    colors: buildHuePalette(12, 350, 130),
  },
  {
    id: 'cool',
    name: '冷色分类',
    colors: buildHuePalette(12, 175, 150),
  },
  {
    id: 'extended40',
    name: '扩展 40 色',
    // >10 类时的分类色：4 圈明度分档 × 10 色相，无重复色
    colors: buildExtendedPalette(),
  },
  {
    id: 'vivid24',
    name: '鲜艳 24 色',
    // 大类别数场景：24 色相均匀分布，明度交替，避免同类合并成灰色「其他」
    colors: buildHuePalette(24, 0, 360),
  },
  {
    id: 'pastel20',
    name: '柔和 20 色',
    colors: buildHuePalette(20, 20, 340),
  },
  {
    id: 'earth15',
    name: '大地 15 色',
    colors: [
      '#8c5a2b', '#c98e4a', '#e6c17c', '#6f8f3a', '#a9c46c', '#3f7f6a',
      '#7fb3a3', '#3a6e8f', '#79a9c9', '#5d4f8b', '#9a86c4', '#a34b4b',
      '#d17878', '#7a6a55', '#b8a98f',
    ],
  },
];

const DEFAULT_RAMP = CONTINUOUS_RAMPS[0]!;

export function getRamp(id: string | undefined): RampDef {
  return CONTINUOUS_RAMPS.find((r) => r.id === id) ?? DEFAULT_RAMP;
}

/** 按色标插值取色（t 为 0~1） */
export function lerpRampColor(stops: RasterColorStop[], t: number): string {
  // 实现收敛到 colorInterp，渲染与图例共用同一份插值
  return lerpStops(stops, t);
}

/** 生成 renderGridToImage 用的 colorFn（可选反向） */
export function rampColorFn(stops: RasterColorStop[], reverse = false) {
  return (v: number, min: number, max: number): string => {
    // 常量栅格（min=max）：取色带中点，避免整层压在最左端颜色（C5）
    if (max === min) return lerpRampColor(stops, 0.5);
    const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
    return lerpRampColor(stops, reverse ? 1 - t : t);
  };
}

/** 色标数组 → CSS 横向渐变（用于色带条 / 图例样本） */
export function stopsToCss(stops: RasterColorStop[], reverse = false): string {
  if (stops.length === 0) return 'linear-gradient(90deg, #ffffff, #ffffff)';
  const sorted = [...stops].sort((a, b) => a.t - b.t);
  const list = sorted.map((s) => `${s.color} ${((reverse ? 1 - s.t : s.t) * 100).toFixed(2)}%`);
  return `linear-gradient(90deg, ${list.join(', ')})`;
}

/** 类别 → CSS 横向分块渐变（等宽分块） */
export function categoriesToCss(categories: RasterCategory[], classColors?: Record<number, string>, reverse = false): string {
  if (categories.length === 0) return 'linear-gradient(90deg, #ffffff, #ffffff)';
  const list = reverse ? [...categories].reverse() : categories;
  const n = list.length;
  const parts: string[] = [];
  list.forEach((c, i) => {
    const color = classColors?.[c.code] ?? c.color;
    parts.push(`${color} ${(i / n * 100).toFixed(2)}% ${((i + 1) / n * 100).toFixed(2)}%`);
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/** 某个图层当前的色带 CSS（DEM 走 colorScheme，栅格走 rasterRenderOptions/categories） */
export function layerRampCss(layer: Layer): string | null {
  if (layer.type === 'dem') {
    const scheme = layer.demRenderOptions?.colorScheme ?? 'terrain';
    return stopsToCss(getRamp(DEM_SCHEME_TO_RAMP[scheme]).stops);
  }
  if (layer.type !== 'raster') return null;
  const opts = layer.rasterRenderOptions;
  if (layer.rasterKind === 'categorical' && layer.categories?.length) {
    return categoriesToCss(layer.categories, opts?.classColors, opts?.reverse);
  }
  const stops = opts?.stops ?? getRamp(opts?.presetId).stops;
  return stopsToCss(stops, opts?.reverse);
}

/** 图层数值范围（连续栅格用，用于色带条两端标注） */
export function layerRampRange(layer: Layer): { min: number; max: number } | null {
  if (layer.type === 'dem' && layer.demData?.stats) {
    return { min: layer.demData.stats.min, max: layer.demData.stats.max };
  }
  if (layer.rasterData?.stats) {
    return { min: layer.rasterData.stats.min, max: layer.rasterData.stats.max };
  }
  return null;
}

/**
 * 按当前渲染配置重渲染栅格图层（连续色带 / 类别配色）→ dataURL。
 * 类别栅格用「类别固定色」，连续栅格用「色带插值 + 可选反向」。
 * 返回 null 表示渲染失败（调用方保留原图）。
 */
export function renderRasterUrl(
  grid: RasterGrid,
  categories: RasterCategory[] | undefined,
  opts: RasterRenderOptions,
): string | null {
  if (opts.kind === 'categorical' && categories && categories.length > 0) {
    const colorMap = new Map<number, string>();
    categories.forEach((c) => colorMap.set(c.code, opts.classColors?.[c.code] ?? c.color));
    return renderGridToImage(grid, {
      noDataColor: null,
      colorFn: (v) => colorMap.get(Math.round(v)) ?? null,
    });
  }
  const stops = opts.stops ?? getRamp(opts.presetId).stops;
  return renderGridToImage(grid, {
    noDataColor: null,
    colorFn: rampColorFn(stops, opts.reverse),
  });
}
