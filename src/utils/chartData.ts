/**
 * 属性图表数据聚合（布局要素用）
 *
 * 设计要点：
 * - 分类配色与地图"分类符号化"完全同一口径：同字段时直接取图层分类符号色，
 *   否则按 buildCategorizedSymbology 的排序 + 色板规则预生成，一旦把分类符号化
 *   应用到地图，图表、图例、地图三处颜色逐类一致（一条链）。
 * - 数值字段支持多个：一个字段出单系列，多个字段出分组柱状图，饼图取各分类合计。
 * - 分类字段为空 / 数值字段非数值的行不再静默丢弃，统一计入 skipped 返回给面板显示。
 */
import type { Layer, Symbol } from '../types';
import { categoryPalette } from './symbols';
import { CATEGORY_PALETTES } from './raster/colorRamps';

export interface ChartSeries {
  /** 数值字段名；空字符串表示"按记录计数" */
  field: string;
  label: string;
  color: string;
}

export interface ChartGroup {
  key: string;
  label: string;
  /** 与 series 一一对应的值 */
  values: number[];
  total: number;
  /** 分类配色（与地图图例同一颜色） */
  color: string;
}

export interface ChartDataResult {
  groups: ChartGroup[];
  series: ChartSeries[];
  /** 被跳过的要素数（分类字段为空，或所选数值字段不是有效数字） */
  skipped: number;
  /** 参与统计的要素数 */
  counted: number;
  totalFeatures: number;
  /** symbology=直接取自图层分类符号化；palette=按同一规则预生成，可一键同步到地图 */
  colorSource: 'symbology' | 'palette';
}

const COUNT_SERIES_COLOR = '#5c6bc0';
const OTHER_COLOR = '#9e9e9e';
const SERIES_COLORS = [
  '#3b6ea5', '#e07b39', '#4c9a52', '#b8464a', '#7b5ea7', '#3aa7a1',
  '#b08a2e', '#5a7d3a', '#8f5a8a', '#3a7f8f', '#a85a3a', '#6a6aa8',
];
const MAX_CATEGORIES_IN_SYMBOLOGY = 40;

/** 图表配色方案：取图层分类符号化，或指定分类色板 */
export interface ChartOptions {
  /** 最多展开的分类数（超出仍合并为「其他」）；默认 50 */
  maxSlices?: number;
  /** 'symbology' = 跟随图层分类符号化；其余为 CATEGORY_PALETTES 的 id */
  paletteId?: string;
}

function symbolColor(symbol: Symbol): string {
  return symbol.type === 'fill' ? symbol.fillColor : symbol.color;
}

/** 大数值转带单位文本：12345 → 1.23万，123456789 → 1.23亿 */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '-';
  const trim = (s: string) => s.replace(/\.0+$|(\.\d*?)0+$/, '$1');
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${trim((value / 1e8).toFixed(2))}亿`;
  if (abs >= 1e4) return `${trim((value / 1e4).toFixed(2))}万`;
  return Number.isInteger(value) ? String(value) : trim(value.toFixed(2));
}

function paletteColors(paletteId?: string): string[] | null {
  if (!paletteId || paletteId === 'symbology') return null;
  const palette = CATEGORY_PALETTES.find((p) => p.id === paletteId);
  return palette ? palette.colors : null;
}

/**
 * 分类值 → 颜色 的唯一映射。
 * 与 buildCategorizedSymbology 保持同一排序与取色规则，保证"图例 = 图表 = 地图"。
 */
export function categoryColorMap(
  layer: Layer | undefined,
  labelField: string,
): { colorOf: (value: string) => string | null; source: 'symbology' | 'palette' } {
  const sy = layer?.symbology;
  if (sy && sy.kind === 'categorized' && sy.field === labelField) {
    const byValue = new Map(sy.categories.map((c) => [c.value, symbolColor(c.symbol)]));
    return { colorOf: (v) => byValue.get(v) ?? null, source: 'symbology' };
  }

  const values = new Set<string>();
  for (const f of layer?.features || []) {
    const v = f.properties?.[labelField];
    if (v === null || v === undefined || v === '') continue;
    values.add(String(v));
  }
  const sortedValues = [...values]
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true }))
    .slice(0, MAX_CATEGORIES_IN_SYMBOLOGY);
  // 与 buildCategorizedSymbology 同口径：按类数选色板（>10 类用扩展 40 色）
  const colors = categoryPalette(sortedValues.length);
  const byValue = new Map<string, string>();
  sortedValues.forEach((v, i) => byValue.set(v, colors[i % colors.length]!));
  return { colorOf: (v) => byValue.get(v) ?? null, source: 'palette' };
}

function resolveGroupColor(
  colorMap: ReturnType<typeof categoryColorMap>,
  key: string,
  index: number,
  palette: string[] | null,
): string {
  if (palette && palette.length > 0) return palette[index % palette.length]!;
  const fromSy = colorMap.colorOf(key);
  if (fromSy) return fromSy;
  // 符号化未覆盖（超出 40 类等）：退到固定色带，保证仍有可区分颜色
  const fallback = CATEGORY_PALETTES[0]?.colors ?? categoryPalette();
  return fallback[index % fallback.length]!;
}

/**
 * 聚合图表数据。
 * @param valueFields 选中的数值字段；为空表示按记录计数。多个字段时 series 长度 > 1。
 * @param options.maxSlices 最多展示的分类数，其余合并为"其他"
 * @param options.paletteId 配色方案（'symbology' 或分类色板 id）
 */
export function buildChartData(
  layer: Layer | undefined,
  labelField: string,
  valueFields: string[],
  options: ChartOptions = {},
): ChartDataResult {
  const maxSlices = Math.max(1, options.maxSlices ?? 50);
  const palette = paletteColors(options.paletteId);
  const features = layer?.features || [];
  const fields = valueFields.filter((f) => !!f);
  const empty: ChartDataResult = {
    groups: [],
    series: [],
    skipped: 0,
    counted: 0,
    totalFeatures: features.length,
    colorSource: 'palette',
  };
  if (!layer || !labelField) return empty;

  const colorMap = categoryColorMap(layer, labelField);

  const series: ChartSeries[] = fields.length
    ? fields.map((f, i) => ({
        field: f,
        label: f,
        color: palette ? palette[i % palette.length]! : SERIES_COLORS[i % SERIES_COLORS.length]!,
      }))
    : [{ field: '', label: '记录数', color: palette ? palette[0]! : COUNT_SERIES_COLOR }];

  const acc = new Map<string, number[]>();
  let skipped = 0;
  let counted = 0;

  for (const f of features) {
    const rawLabel = f.properties?.[labelField];
    if (rawLabel === null || rawLabel === undefined || rawLabel === '') {
      skipped++;
      continue;
    }
    const key = String(rawLabel);
    if (fields.length === 0) {
      const arr = acc.get(key) ?? [0];
      arr[0] = (arr[0] || 0) + 1;
      acc.set(key, arr);
      counted++;
      continue;
    }
    const nums: number[] = [];
    let ok = true;
    for (const field of fields) {
      const raw = f.properties?.[field];
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (raw === null || raw === undefined || raw === '' || !Number.isFinite(n)) {
        ok = false;
        break;
      }
      nums.push(n);
    }
    if (!ok) {
      skipped++;
      continue;
    }
    const arr = acc.get(key) ?? new Array(fields.length).fill(0);
    nums.forEach((n, i) => { arr[i] = (arr[i] || 0) + n; });
    acc.set(key, arr);
    counted++;
  }

  const rows = [...acc.entries()]
    .map(([key, values]) => ({ key, values, total: values.reduce((s, v) => s + v, 0) }))
    .sort((a, b) => b.total - a.total);

  const top = rows.slice(0, maxSlices);
  const rest = rows.slice(maxSlices);

  const groups: ChartGroup[] = top.map((r, i) => ({
    key: r.key,
    label: r.key,
    values: r.values,
    total: r.total,
    color: resolveGroupColor(colorMap, r.key, i, palette),
  }));
  if (rest.length > 0) {
    const merged = new Array(series.length).fill(0) as number[];
    for (const r of rest) r.values.forEach((v, i) => { merged[i] = (merged[i] || 0) + v; });
    groups.push({
      key: '__other__',
      label: `其他（${rest.length} 类）`,
      values: merged,
      total: merged.reduce((s, v) => s + v, 0),
      color: palette ? palette[top.length % palette.length]! : OTHER_COLOR,
    });
  }

  return {
    groups,
    series,
    skipped,
    counted,
    totalFeatures: features.length,
    colorSource: palette ? 'palette' : colorMap.source,
  };
}
