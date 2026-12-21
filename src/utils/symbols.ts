/**
 * 符号系统唯一转换出口
 *
 * 作用：
 * - 把项目内的 Symbol（marker/line/fill）转换成 Leaflet PathOptions；
 * - 保证地图渲染与图例/预览使用同一套口径，避免"两份实现漂移"。
 *
 * 历史背景：types/index.ts 与 MapComponent 曾各有一份 symbolToLeafletOptions，
 * types 版漏了 dotted 与 rotationAngle，现统一收敛到本文件。
 */
import type { Feature } from 'geojson';
import type {
  BreakMethod,
  ChartSymbolConfig,
  CompositeSymbolLayer,
  FeatureSubset,
  Layer,
  MarkerSymbol,
  SubsetType,
  Symbol,
  SymbolStyleOverride,
  Symbology,
  SymbologyCategory,
  SymbologyClass,
} from '../types';
import { jenksBreaks } from './jenks';
import { CATEGORY_PALETTES, getRamp, lerpRampColor } from './raster/colorRamps';

/** 面描边的 dashArray（把线型换算成 Leaflet 虚线数组） */
export function strokeDashArray(style: 'solid' | 'dashed' | 'dotted' | undefined): string | undefined {
  if (style === 'dashed') return '5,5';
  if (style === 'dotted') return '3,3';
  return undefined;
}

/**
 * 图层/子图层未设置符号时，地图按要素类型使用的默认外观。
 * 与 MapComponent 的 styleMap 保持一致，供图层列表样式预览复用（预览 = 实际渲染）。
 */
export function defaultSymbolForSubset(type: SubsetType): Symbol {
  if (type === 'point') {
    return {
      type: 'marker', size: 12, color: '#3388ff', opacity: 0.8,
      outlineColor: '#3388ff', outlineWidth: 2, shape: 'circle', angle: 0,
    };
  }
  if (type === 'line') {
    return {
      type: 'line', color: '#8a5a2b', width: 3, opacity: 0.6,
      style: 'solid', cap: 'round', join: 'round',
    };
  }
  return {
    type: 'fill', outlineColor: '#2f7d4f', outlineWidth: 2, outlineStyle: 'solid',
    outlineOpacity: 1, fillColor: '#2f7d4f', fillOpacity: 1, pattern: 'solid',
  };
}

/**
 * Symbol → Leaflet PathOptions。
 * 注意：面符号的 `opacity` 只作用于描边，`fillOpacity` 只作用于填充，
 * 两者分离后即可实现"半透明填充 + 不透明描边"的制图观感。
 */
export function symbolToLeafletOptions(symbol: Symbol, geometryType?: string): Record<string, unknown> {
  if (symbol.type === 'marker') {
    return {
      radius: symbol.size / 2,
      fillColor: symbol.color,
      fillOpacity: symbol.opacity,
      color: symbol.outlineColor,
      weight: symbol.outlineWidth,
      rotationAngle: symbol.angle,
    };
  }
  if (symbol.type === 'line') {
    return {
      color: symbol.color,
      weight: symbol.width,
      opacity: symbol.opacity,
      dashArray: symbol.dashArray,
      lineCap: symbol.cap,
      lineJoin: symbol.join,
    };
  }
  // fill symbol：描边透明度与填充透明度独立
  return {
    color: symbol.outlineColor,
    opacity: symbol.outlineOpacity ?? 1,
    weight: symbol.outlineWidth,
    fillColor: symbol.fillColor,
    fillOpacity: symbol.fillOpacity,
    dashArray: strokeDashArray(symbol.outlineStyle),
  };
}

/**
 * 点符号 → 内联 SVG（形状/旋转/双圆）。
 * 地图（L.divIcon）与图例样本共用本函数，保证预览/地图/图例一致（C9）。
 */
export function markerSymbolSvg(symbol: MarkerSymbol, pixelSize?: number): string {
  const size = Math.max(4, Math.round(pixelSize ?? symbol.size));
  const sw = Math.max(0, symbol.outlineWidth);
  const c = size / 2;
  const r = Math.max(1, c - sw / 2);
  const stroke = `stroke="${symbol.outlineColor}" stroke-width="${sw}"`;
  let shape = '';
  switch (symbol.shape) {
    case 'square':
      shape = `<rect x="${sw / 2}" y="${sw / 2}" width="${size - sw}" height="${size - sw}" rx="1.5" fill="${symbol.color}" ${stroke}/>`;
      break;
    case 'triangle':
      shape = `<polygon points="${c},${sw / 2} ${size - sw / 2},${size - sw / 2} ${sw / 2},${size - sw / 2}" fill="${symbol.color}" ${stroke}/>`;
      break;
    case 'star': {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? r : r * 0.42;
        pts.push(`${(c + rad * Math.cos(ang)).toFixed(2)},${(c + rad * Math.sin(ang)).toFixed(2)}`);
      }
      shape = `<polygon points="${pts.join(' ')}" fill="${symbol.color}" ${stroke}/>`;
      break;
    }
    case 'cross': {
      const a = size * 0.32;
      const p = [
        `${c - a / 2},${sw / 2}`, `${c + a / 2},${sw / 2}`, `${c + a / 2},${c - a / 2}`,
        `${size - sw / 2},${c - a / 2}`, `${size - sw / 2},${c + a / 2}`, `${c + a / 2},${c + a / 2}`,
        `${c + a / 2},${size - sw / 2}`, `${c - a / 2},${size - sw / 2}`, `${c - a / 2},${c + a / 2}`,
        `${sw / 2},${c + a / 2}`, `${sw / 2},${c - a / 2}`, `${c - a / 2},${c - a / 2}`,
      ].join(' ');
      shape = `<polygon points="${p}" fill="${symbol.color}" ${stroke}/>`;
      break;
    }
    default:
      shape = `<circle cx="${c}" cy="${c}" r="${r}" fill="${symbol.color}" ${stroke}/>`;
  }
  const innerSize = symbol.innerSize && symbol.innerSize > 0 ? Math.min(symbol.innerSize, size) : 0;
  const inner = innerSize
    ? `<circle cx="${c}" cy="${c}" r="${Math.max(0.5, innerSize / 2 - sw / 2)}" fill="${symbol.innerColor || '#ffffff'}"/>`
    : '';
  const body = symbol.innerOnTop === false ? inner + shape : shape + inner;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(${symbol.angle || 0}deg);opacity:${symbol.opacity}">${body}</svg>`;
}

// ============= 分类 / 分级符号化 =============

/** 用同一颜色替换符号主色（面=填充色，线/点=主色），其余属性保留 */
function withColor(base: Symbol, color: string): Symbol {
  if (base.type === 'fill') return { ...base, fillColor: color };
  return { ...base, color };
}

function featureValue(feature: Feature, field: string): unknown {
  return feature.properties?.[field];
}

function toNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** 要素几何类型 → 子图层类型 */
export function subsetTypeOfFeature(feature: Feature): SubsetType {
  const t = feature.geometry?.type || '';
  if (t.startsWith('Point') || t.startsWith('MultiPoint')) return 'point';
  if (t.startsWith('LineString') || t.startsWith('MultiLineString')) return 'line';
  return 'polygon';
}

/** 查找要素归属的命名子图层（优先 subLayerId，旧数据按几何类型回退） */
export function featureSubsetOf(layer: Layer | undefined, feature: Feature): FeatureSubset | undefined {
  const subsets = layer?.featureSubsets;
  if (!subsets || subsets.length === 0) return undefined;
  const sid = feature.properties?.subLayerId as string | undefined;
  const byId = sid ? subsets.find((s) => s.id === sid) : undefined;
  if (byId) return byId;
  const type = subsetTypeOfFeature(feature);
  return subsets.find((s) => s.type === type);
}

/**
 * 要素生效的符号化配置。
 * 优先级：子图层 symbology > 图层 symbology（且要素类型匹配 symbologyType）。
 * 子图层符号化天然只作用于本子图层，混合类型图层不会串类型。
 */
export function effectiveSymbologyFor(layer: Layer | undefined, feature: Feature): Symbology | undefined {
  const sub = featureSubsetOf(layer, feature);
  // 子图层显式配置（含 single）优先生效；single 表示该子图层不参与图层级符号化
  if (sub?.symbology) return sub.symbology.kind === 'single' ? undefined : sub.symbology;
  const sy = layer?.symbology;
  if (!sy || sy.kind === 'single') return undefined;
  if (layer?.symbologyType && layer.symbologyType !== subsetTypeOfFeature(feature)) return undefined;
  return sy;
}

/** 要素生效的边框/透明度覆盖：子图层覆盖 > 图层按类型覆盖 */
export function styleOverrideFor(
  layer: Layer | undefined,
  feature: Feature,
): SymbolStyleOverride | undefined {
  const sub = featureSubsetOf(layer, feature);
  if (sub?.styleOverride) return sub.styleOverride;
  return layer?.styleOverrides?.[subsetTypeOfFeature(feature)];
}

/** 把边框/透明度覆盖叠加到符号上（不改变色块/主色，避免破坏符号化配色） */
export function applyStyleOverride(
  symbol: Symbol,
  override: SymbolStyleOverride | undefined,
): Symbol {
  if (!override) return symbol;
  if (symbol.type === 'fill') {
    return {
      ...symbol,
      ...(override.outlineColor !== undefined ? { outlineColor: override.outlineColor } : {}),
      ...(override.outlineWidth !== undefined ? { outlineWidth: override.outlineWidth } : {}),
      ...(override.outlineStyle !== undefined ? { outlineStyle: override.outlineStyle } : {}),
      ...(override.outlineOpacity !== undefined ? { outlineOpacity: override.outlineOpacity } : {}),
      ...(override.fillOpacity !== undefined ? { fillOpacity: override.fillOpacity } : {}),
    };
  }
  if (symbol.type === 'marker') {
    return {
      ...symbol,
      ...(override.outlineColor !== undefined ? { outlineColor: override.outlineColor } : {}),
      ...(override.outlineWidth !== undefined ? { outlineWidth: override.outlineWidth } : {}),
      ...(override.fillOpacity !== undefined ? { opacity: override.fillOpacity } : {}),
    };
  }
  // 线符号：只覆盖整体透明度，避免破坏"按属性变更"的线宽/颜色
  return {
    ...symbol,
    ...(override.fillOpacity !== undefined ? { opacity: override.fillOpacity } : {}),
  };
}

/** 从当前符号提取边框/透明度（应用到目标时只取这几项，不取填充色） */
export function styleOverrideFromSymbol(symbol: Symbol): SymbolStyleOverride {
  if (symbol.type === 'fill') {
    return {
      outlineColor: symbol.outlineColor,
      outlineWidth: symbol.outlineWidth,
      outlineStyle: symbol.outlineStyle,
      outlineOpacity: symbol.outlineOpacity ?? 1,
      fillOpacity: symbol.fillOpacity,
    };
  }
  if (symbol.type === 'marker') {
    return {
      outlineColor: symbol.outlineColor,
      outlineWidth: symbol.outlineWidth,
      fillOpacity: symbol.opacity,
    };
  }
  return { fillOpacity: symbol.opacity };
}

/** 从已应用的符号化中提取边框/透明度（用于面板回显，避免应用后跳回默认值） */
export function styleOverrideFromSymbology(
  sy: Symbology | undefined,
): SymbolStyleOverride | undefined {
  if (!sy || sy.kind === 'single' || sy.kind === 'dotDensity' || sy.kind === 'chart' || sy.kind === 'heatmap') {
    return undefined;
  }
  if (sy.kind === 'categorized') {
    return sy.categories[0]?.symbol
      ? styleOverrideFromSymbol(sy.categories[0].symbol)
      : sy.unclassifiedSymbol
        ? styleOverrideFromSymbol(sy.unclassifiedSymbol)
        : undefined;
  }
  if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol') {
    return sy.classes[0]?.symbol ? styleOverrideFromSymbol(sy.classes[0].symbol) : undefined;
  }
  if (sy.kind === 'proportional') return styleOverrideFromSymbol(sy.baseSymbol);
  if (sy.kind === 'lineAttribute') {
    const s = sy.categories?.[0]?.symbol ?? sy.classes[0]?.symbol;
    return s ? styleOverrideFromSymbol(s) : undefined;
  }
  if (sy.kind === 'composite') {
    return sy.symbolLayers[0]?.symbol ? styleOverrideFromSymbol(sy.symbolLayers[0].symbol) : undefined;
  }
  return undefined;
}

/**
 * 按符号化配置解析要素符号。
 * 返回 null 表示"未配置分类/分级"或由特殊渲染器接管，
 * 调用方继续走子图层/图层单一符号回退。
 */
export function symbologySymbolWith(sy: Symbology | undefined, feature: Feature): Symbol | null {
  if (!sy || sy.kind === 'single') return null;

  // 点密度：几何本身隐藏，点由地图层按密度撒出
  if (sy.kind === 'dotDensity') return TRANSPARENT_FILL;
  // 图标符号 / 组合符号 / 热点图由地图层单独渲染
  if (sy.kind === 'chart' || sy.kind === 'composite' || sy.kind === 'heatmap') return null;

  const raw = featureValue(feature, sy.field);

  if (sy.kind === 'categorized') {
    if (raw === null || raw === undefined || raw === '') return sy.unclassifiedSymbol ?? null;
    const key = String(raw);
    return sy.categories.find((c) => c.value === key)?.symbol ?? sy.unclassifiedSymbol ?? null;
  }

  if (raw === null || raw === undefined || raw === '') return null;

  if (sy.kind === 'lineAttribute' && sy.categories) {
    return sy.categories.find((c) => c.value === String(raw))?.symbol ?? null;
  }

  const n = toNumber(raw);
  if (n === null) return null;

  if (sy.kind === 'proportional') {
    const min = sy.minValue ?? 0;
    const max = sy.maxValue ?? min;
    const span = max - min;
    const t = span <= 0 ? 0.5 : Math.max(0, Math.min(1, (n - min) / span));
    const size = sy.sizeRange[0] + t * (sy.sizeRange[1] - sy.sizeRange[0]);
    return withSize(sy.baseSymbol, size);
  }

  // graduated / graduatedSymbol / lineAttribute 共用区间查找
  for (let i = 0; i < sy.classes.length; i++) {
    const c = sy.classes[i]!;
    const isLast = i === sy.classes.length - 1;
    if (n >= c.min && (n < c.max || (isLast && n <= c.max))) return c.symbol;
  }
  return null;
}

/** 按图层符号化解析要素符号（自动识别子图层与类型限定） */
export function symbologySymbolFor(layer: Layer | undefined, feature: Feature): Symbol | null {
  return symbologySymbolWith(effectiveSymbologyFor(layer, feature), feature);
}

/** 点密度/隐藏几何用的透明面符号 */
const TRANSPARENT_FILL: Symbol = {
  type: 'fill',
  outlineColor: '#000000',
  outlineWidth: 0,
  outlineStyle: 'solid',
  outlineOpacity: 0,
  fillColor: '#000000',
  fillOpacity: 0,
  pattern: 'solid',
};

/** 用同一尺寸替换符号的"大小"语义（点=直径，线=线宽，面=描边宽） */
export function withSize(base: Symbol, size: number): Symbol {
  const s = Math.max(0, Math.round(size * 10) / 10);
  if (base.type === 'marker') return { ...base, size: s };
  if (base.type === 'line') return { ...base, width: s };
  return { ...base, outlineWidth: s };
}

/** 图层可用字段（all=去重全部字段，numeric=其中可数值化的字段） */
export function layerFieldNames(layer: Layer): { all: string[]; numeric: string[] } {
  const all = new Set<string>();
  const numeric = new Set<string>();
  for (const f of layer.features || []) {
    const props = f.properties || {};
    for (const key of Object.keys(props)) {
      if (key.startsWith('_') || key === 'symbolOverride' || key === 'pointStyle') continue;
      const v = props[key];
      if (v === null || v === undefined || typeof v === 'object') continue;
      all.add(key);
      if (toNumber(v) !== null) numeric.add(key);
    }
  }
  return { all: [...all], numeric: [...numeric] };
}

const FALLBACK_PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#ffe119', '#008080', '#9a6324'];

/**
 * 分类色板（图表与地图共用同一函数，保证"图例 = 图表 = 地图"取色一致）。
 * 类数 >10 时切到扩展 40 色板，避免 10 色循环导致第 1/11 类同色（C6）。
 */
export function categoryPalette(count = 10): string[] {
  const contrast = CATEGORY_PALETTES.find((p) => p.id === 'contrast')?.colors;
  if (count <= 10 && contrast && contrast.length >= 4) return contrast;
  const extended = CATEGORY_PALETTES.find((p) => p.id === 'extended40')?.colors;
  return extended ?? contrast ?? FALLBACK_PALETTE;
}

/** 分类符号化：按字段唯一值生成类别（每类一个符号） */
export function buildCategorizedSymbology(
  layer: Layer,
  field: string,
  base: Symbol,
  unclassifiedSymbol?: Symbol,
): Symbology {
  const values = new Set<string>();
  for (const f of layer.features || []) {
    const v = featureValue(f, field);
    if (v === null || v === undefined || v === '') continue;
    values.add(String(v));
  }
  const sortedValues = [...values]
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }))
    .slice(0, 40);
  const colors = categoryPalette(sortedValues.length);
  const categories: SymbologyCategory[] = sortedValues.map((value, i) => ({
    value,
    label: value,
    symbol: withColor(base, colors[i % colors.length]!),
  }));
  return {
    kind: 'categorized',
    field,
    categories,
    ...(unclassifiedSymbol ? { unclassifiedSymbol } : {}),
  };
}

/**
 * 未分类颜色：字段为空或值不在分类结果内的要素使用的符号。
 * 仅点/面支持（线要素按属性变更走 lineAttribute）。
 */
export function buildUnclassifiedSymbol(base: Symbol, color: string): Symbol {
  return withColor(base, color);
}

function sortedNumbers(layer: Layer, field: string): number[] {
  const out: number[] = [];
  for (const f of layer.features || []) {
    const n = toNumber(featureValue(f, field));
    if (n !== null) out.push(n);
  }
  return out.sort((a, b) => a - b);
}

/** 分位数断开点（返回 k-1 个内断点） */
function quantileCuts(values: number[], k: number): number[] {
  const cuts: number[] = [];
  for (let i = 1; i < k; i++) {
    const pos = (values.length - 1) * (i / k);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    const v = lo === hi ? values[lo]! : values[lo]! + (values[hi]! - values[lo]!) * (pos - lo);
    cuts.push(v);
  }
  return cuts;
}

function equalCuts(values: number[], k: number): number[] {
  const min = values[0]!;
  const max = values[values.length - 1]!;
  const step = (max - min) / k;
  return Array.from({ length: Math.max(0, k - 1) }, (_, i) => min + step * (i + 1));
}

/**
 * 断点计算：等距 / Jenks / 分位数 / 手工。
 * 返回 k-1 个严格升序内断点（剔除越界、重复与等于数据最大值的退化断点）。
 */
export function computeBreaks(
  values: number[],
  method: BreakMethod,
  k: number,
  manual?: number[],
): number[] {
  if (values.length === 0) return [];
  const count = Math.max(2, Math.min(9, Math.round(k)));
  const dataMin = values[0]!;
  const dataMax = values[values.length - 1]!;
  let cuts: number[];
  if (method === 'manual' && manual && manual.length > 0) {
    cuts = [...manual];
  } else if (method === 'jenks') {
    cuts = jenksBreaks(values, count).slice(0, -1).map((r) => r.max);
  } else if (method === 'quantile') {
    cuts = quantileCuts(values, count);
  } else {
    cuts = equalCuts(values, count);
  }
  cuts = [...new Set(cuts.filter((c) => Number.isFinite(c) && c > dataMin && c < dataMax))].sort(
    (a, b) => a - b,
  );
  if (cuts.length === 0 && dataMax > dataMin) {
    cuts = equalCuts(values, count).filter((c) => c > dataMin && c < dataMax);
  }
  return cuts;
}

/** 由断点生成"按色带取色"的分级类 */
function colorClasses(
  values: number[],
  cuts: number[],
  rampId: string,
  base: Symbol,
): SymbologyClass[] {
  const bounds = [values[0]!, ...cuts, values[values.length - 1]!];
  const ramp = getRamp(rampId).stops;
  const n = bounds.length - 1;
  return Array.from({ length: n }, (_, i) => ({
    min: bounds[i]!,
    max: bounds[i + 1]!,
    symbol: withColor(base, lerpRampColor(ramp, n === 1 ? 0.5 : i / (n - 1))),
  }));
}

/** 由断点生成"按级改尺寸"的分级类 */
function sizeClasses(
  values: number[],
  cuts: number[],
  sizeRange: [number, number],
  base: Symbol,
): SymbologyClass[] {
  const bounds = [values[0]!, ...cuts, values[values.length - 1]!];
  const n = bounds.length - 1;
  return Array.from({ length: n }, (_, i) => ({
    min: bounds[i]!,
    max: bounds[i + 1]!,
    symbol: withSize(base, sizeRange[0] + ((sizeRange[1] - sizeRange[0]) * i) / Math.max(1, n - 1)),
  }));
}

export interface GraduatedOptions {
  rampId?: string;
  breaks?: number[];
}

/** 分级色彩：按数值字段生成 k 级，颜色取同一色带（默认 Viridis） */
export function buildGraduatedSymbology(
  layer: Layer,
  field: string,
  k: number,
  method: BreakMethod,
  base: Symbol,
  opts?: GraduatedOptions,
): Symbology {
  const values = sortedNumbers(layer, field);
  const rampId = opts?.rampId ?? 'viridis';
  if (values.length === 0) {
    return { kind: 'graduated', field, method, classes: [], breaks: [], rampId, baseSymbol: base };
  }
  const cuts = computeBreaks(values, method, k, opts?.breaks);
  return {
    kind: 'graduated',
    field,
    method,
    classes: colorClasses(values, cuts, rampId, base),
    breaks: cuts,
    rampId,
    baseSymbol: base,
  };
}

/** 分级符号：断点与分级色彩一致，类间只改变符号尺寸 */
export function buildGraduatedSymbolSymbology(
  layer: Layer,
  field: string,
  k: number,
  method: BreakMethod,
  base: Symbol,
  sizeRange: [number, number],
  opts?: GraduatedOptions,
): Symbology {
  const values = sortedNumbers(layer, field);
  if (values.length === 0) {
    return {
      kind: 'graduatedSymbol',
      field,
      method,
      classes: [],
      breaks: [],
      sizeRange,
      rampId: opts?.rampId,
      baseSymbol: base,
    };
  }
  const cuts = computeBreaks(values, method, k, opts?.breaks);
  return {
    kind: 'graduatedSymbol',
    field,
    method,
    classes: sizeClasses(values, cuts, sizeRange, base),
    breaks: cuts,
    sizeRange,
    rampId: opts?.rampId,
    baseSymbol: base,
  };
}

/** 比例符号：记录数据范围，渲染时按值连续缩放尺寸 */
export function buildProportionalSymbology(
  layer: Layer,
  field: string,
  base: Symbol,
  sizeRange: [number, number],
  normalizationField?: string,
): Symbology {
  const values = sortedNumbers(layer, field);
  return {
    kind: 'proportional',
    field,
    baseSymbol: base,
    sizeRange,
    minValue: values.length ? values[0] : 0,
    maxValue: values.length ? values[values.length - 1] : 1,
    ...(normalizationField ? { normalization: { field: normalizationField } } : {}),
  };
}

/** 点密度：面内按字段值 / 每点代表值撒点 */
export function buildDotDensitySymbology(
  fields: { field: string; weight?: number }[],
  dotValue: number,
  dotSize: number,
  dotColor: string,
  maxDotsPerFeature = 300,
): Symbology {
  return {
    kind: 'dotDensity',
    fields,
    dotValue: Math.max(1e-9, dotValue),
    dotSize,
    dotColor,
    maxDotsPerFeature,
  };
}

/** 图标符号：属性图表贴到要素锚点 */
export function buildChartSymbology(field: string | undefined, chart: ChartSymbolConfig): Symbology {
  return { kind: 'chart', ...(field ? { field } : {}), chart };
}

/** 组合符号：多符号层叠加（可带尺寸/颜色字段驱动） */
export function buildCompositeSymbology(symbolLayers: CompositeSymbolLayer[]): Symbology {
  return { kind: 'composite', symbolLayers };
}

/** 组合符号默认两层：当前符号 + 半透明放大/变色叠加层（面板与任务链共用） */
export function defaultCompositeLayers(base: Symbol): CompositeSymbolLayer[] {
  const second: Symbol =
    base.type === 'marker'
      ? { ...base, size: Math.max(10, Math.round(base.size * 1.8)), opacity: 0.25 }
      : base.type === 'line'
        ? { ...base, width: Math.max(1, base.width + 3), opacity: 0.3, style: 'dashed', dashArray: '6,4' }
        : { ...base, fillColor: '#f59e0b', fillOpacity: 0.22 };
  return [
    { id: 'layer-1', symbol: { ...base } },
    { id: 'layer-2', symbol: second },
  ];
}

export interface HeatmapOptions {
  field?: string;
  radius?: number;
  blur?: number;
  opacity?: number;
  maxIntensity?: number;
  gradient?: string[];
}

/** 热点图：点要素密度表面（可选权重字段） */
export function buildHeatmapSymbology(layer: Layer, options: HeatmapOptions = {}): Symbology {
  const field = options.field;
  let minValue: number | undefined;
  let maxValue: number | undefined;
  if (field) {
    let min = Infinity;
    let max = -Infinity;
    for (const f of layer.features || []) {
      const n = toNumber(featureValue(f, field));
      if (n === null) continue;
      if (n < min) min = n;
      if (n > max) max = n;
    }
    if (Number.isFinite(min)) {
      minValue = min;
      maxValue = max;
    }
  }
  return {
    kind: 'heatmap',
    ...(field ? { field } : {}),
    radius: Math.max(4, options.radius ?? 24),
    blur: Math.max(0, options.blur ?? 12),
    opacity: Math.max(0, Math.min(1, options.opacity ?? 0.8)),
    maxIntensity: Math.max(0, options.maxIntensity ?? 3),
    gradient: options.gradient?.length
      ? options.gradient
      : ['#2b83ba', '#7fcdbb', '#ffffbf', '#fdae61', '#d7191c'],
    ...(minValue !== undefined ? { minValue } : {}),
    ...(maxValue !== undefined ? { maxValue } : {}),
  };
}

export interface LineAttributeOptions {
  method?: BreakMethod;
  classes?: number;
  sizeRange?: [number, number];
  breaks?: number[];
}

/**
 * 按属性变更（线要素）：按属性改变线宽。
 * - 数值字段：按分级方法生成宽度等级（jenks/equal/quantile/手工断点）
 * - 文本字段：按唯一值顺序在宽度范围内递增
 * 颜色沿用底符号，避免与"唯一值符号"的配色语义混淆。
 */
export function buildLineAttributeSymbology(
  layer: Layer,
  field: string,
  base: Symbol,
  options: LineAttributeOptions = {},
): Symbology {
  const sizeRange = options.sizeRange ?? [1, 8];
  const method = options.method ?? 'jenks';
  const k = Math.max(2, Math.min(9, options.classes ?? 5));
  const widthAt = (i: number, n: number) =>
    sizeRange[0] + ((sizeRange[1] - sizeRange[0]) * i) / Math.max(1, n - 1);

  const rawValues: unknown[] = [];
  const numericValues: number[] = [];
  let nonEmpty = 0;
  for (const f of layer.features || []) {
    const v = featureValue(f, field);
    if (v === null || v === undefined || v === '') continue;
    nonEmpty += 1;
    rawValues.push(v);
    const n = toNumber(v);
    if (n !== null) numericValues.push(n);
  }

  const numeric = nonEmpty > 0 && numericValues.length === nonEmpty;
  const lineBase: Symbol = base.type === 'line' ? base : { ...defaultLineSymbolFor(base) };

  if (!numeric) {
    const unique = [...new Set(rawValues.map(String))]
      .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }))
      .slice(0, 40);
    const categories: SymbologyCategory[] = unique.map((value, i) => ({
      value,
      label: value,
      symbol: withSize(lineBase, widthAt(i, unique.length)),
    }));
    return {
      kind: 'lineAttribute',
      field,
      method,
      categories,
      classes: [],
      sizeRange,
      baseSymbol: lineBase,
    };
  }

  numericValues.sort((a, b) => a - b);
  const cuts = computeBreaks(numericValues, method, k, options.breaks);
  return {
    kind: 'lineAttribute',
    field,
    method,
    classes: sizeClasses(numericValues, cuts, sizeRange, lineBase),
    breaks: cuts,
    sizeRange,
    baseSymbol: lineBase,
  };
}

/** 线要素底符号兜底：把其他类型的颜色/宽度迁移到线符号 */
function defaultLineSymbolFor(base: Symbol): Symbol {
  const color = base.type === 'marker' ? base.color : base.type === 'line' ? base.color : base.outlineColor;
  return {
    type: 'line',
    color: color || '#3388ff',
    width: 3,
    opacity: 1,
    style: 'solid',
    cap: 'round',
    join: 'round',
  };
}

/** 符号化类型中文名（结果卡、指标、图例共用） */
export const SYMBOLOGY_KIND_LABEL: Record<Symbology['kind'], string> = {
  single: '单一符号',
  categorized: '唯一值符号',
  graduated: '分级色彩',
  graduatedSymbol: '分级符号',
  proportional: '比例符号',
  dotDensity: '点密度',
  chart: '图标符号',
  composite: '组合符号',
  heatmap: '热点图',
  lineAttribute: '按属性变更',
};

/**
 * 八类符号的统一构建入口。
 *
 * 面板与任务链执行器都必须走这里，保证「面板里配完」与「链里配完」
 * 产出同一套 Symbology 结构；差异只允许出现在 base 符号与参数取值上。
 */
export interface SymbologyBuildOptions {
  kind: Symbology['kind'];
  field?: string;
  method?: BreakMethod;
  classes?: number;
  breaks?: number[];
  rampId?: string;
  sizeRange?: [number, number];
  dot?: { value: number; size: number; color?: string; maxDots?: number };
  chart?: { type: 'pie' | 'bar'; fields?: string[]; size?: number };
  compositeLayers?: CompositeSymbolLayer[];
  /** 分类符号化的未分类颜色符号（点/面） */
  unclassifiedSymbol?: Symbol;
  /** 热点图参数（点要素） */
  heatmap?: HeatmapOptions;
  /** 按属性变更参数（线要素） */
  lineAttr?: LineAttributeOptions;
}

export function buildSymbologyFromOptions(
  layer: Layer,
  base: Symbol,
  options: SymbologyBuildOptions
): Symbology | null {
  const field = options.field ?? '';
  const method = options.method ?? 'jenks';
  const k = options.classes ?? 5;
  const rampId = options.rampId ?? 'viridis';
  const sizeRange = options.sizeRange ?? [4, 28];

  switch (options.kind) {
    case 'single':
      return { kind: 'single', ...(field ? { field } : {}) };
    case 'categorized':
      return buildCategorizedSymbology(layer, field, base, options.unclassifiedSymbol);
    case 'graduated':
      return buildGraduatedSymbology(layer, field, k, method, base, {
        rampId,
        breaks: options.breaks,
      });
    case 'graduatedSymbol':
      return buildGraduatedSymbolSymbology(layer, field, k, method, base, sizeRange, {
        rampId,
        breaks: options.breaks,
      });
    case 'proportional':
      return buildProportionalSymbology(layer, field, base, sizeRange);
    case 'dotDensity':
      return buildDotDensitySymbology(
        [{ field }],
        options.dot?.value ?? 100,
        options.dot?.size ?? 3,
        options.dot?.color ?? '#37474f',
        options.dot?.maxDots ?? 300
      );
    case 'chart':
      return buildChartSymbology(undefined, {
        type: options.chart?.type ?? 'pie',
        valueFields: options.chart?.fields?.length
          ? options.chart.fields
          : layerFieldNames(layer).numeric.slice(0, 3),
        size: options.chart?.size ?? 32,
      });
    case 'composite':
      return buildCompositeSymbology(
        options.compositeLayers?.length
          ? options.compositeLayers
          : defaultCompositeLayers(base)
      );
    case 'heatmap':
      return buildHeatmapSymbology(layer, options.heatmap);
    case 'lineAttribute':
      return buildLineAttributeSymbology(layer, field, base, options.lineAttr);
    default:
      return null;
  }
}

/** 图例用区间文案：保留 3 位有效小数 */
export function formatClassRange(c: SymbologyClass, index: number, total: number): string {
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));
  return index === total - 1 ? `≥ ${fmt(c.min)}` : `${fmt(c.min)} – ${fmt(c.max)}`;
}
