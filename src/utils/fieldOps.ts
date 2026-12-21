/**
 * 字段级联操作：字段改名 / 重算后的符号化与图表配置同步。
 *
 * 原则：字段值始终存在 feature.properties，符号化与图表只保存字段名引用；
 * 这里负责把引用一起改掉，避免“字段改名后图例空白、符号失效”。
 */
import type { Feature } from 'geojson';
import type {
  Layer,
  LayerField,
  Symbology,
  Symbol,
  CompositeSymbolLayer,
} from '../types';
import { defaultFillSymbol, defaultLineSymbol, defaultMarkerSymbol } from '../types';
import {
  buildGraduatedSymbolSymbology,
  buildGraduatedSymbology,
  categoryPalette,
} from './symbols';
import { inferLayerFields } from './fieldCalculator';

function numericValues(layer: Layer, field: string): number[] {
  const out: number[] = [];
  for (const feature of layer.features ?? []) {
    const raw = feature.properties?.[field];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n)) out.push(n);
  }
  return out.sort((a, b) => a - b);
}

function withColor(symbol: Symbol, color: string): Symbol {
  return symbol.type === 'fill' ? { ...symbol, fillColor: color } : { ...symbol, color };
}

function baseSymbolFor(layer: Layer): Symbol {
  if (layer.symbol) return layer.symbol;
  const type = layer.features?.[0]?.geometry?.type;
  if (type === 'Point' || type === 'MultiPoint') return defaultMarkerSymbol;
  if (type === 'LineString' || type === 'MultiLineString') return defaultLineSymbol;
  return defaultFillSymbol;
}

/** 字段名是否已被占用（改名/新建前校验；返回错误文案，合法返回 null） */
export function validateFieldName(name: string, existing: string[]): string | null {
  const trimmed = name.trim();
  if (!trimmed) return '字段名不能为空';
  if (trimmed === 'id' || trimmed === 'layerId') return `「${trimmed}」是系统保留字段名`;
  if (/[[\]]/.test(trimmed)) return '字段名不能包含方括号';
  if (existing.includes(trimmed)) return `字段「${trimmed}」已存在`;
  return null;
}

function renameSymbologyFields(sy: Symbology, oldName: string, newName: string): Symbology {
  const rename = (name: string | undefined): string | undefined =>
    name === oldName ? newName : name;

  switch (sy.kind) {
    case 'single':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    case 'categorized':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    case 'graduated':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    case 'graduatedSymbol':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    case 'proportional':
      return {
        ...sy,
        field: rename(sy.field) ?? sy.field,
        normalization: sy.normalization
          ? { ...sy.normalization, field: rename(sy.normalization.field) ?? sy.normalization.field }
          : undefined,
      };
    case 'dotDensity':
      return {
        ...sy,
        fields: sy.fields.map((f) => ({ ...f, field: rename(f.field) ?? f.field })),
      };
    case 'chart': {
      const chart = sy.chart;
      return {
        ...sy,
        chart: {
          ...chart,
          labelField: rename(chart.labelField),
          valueFields: chart.valueFields.map((f) => rename(f) ?? f),
        },
      };
    }
    case 'composite':
      return {
        ...sy,
        symbolLayers: sy.symbolLayers.map((sl: CompositeSymbolLayer) => ({
          ...sl,
          sizeField: rename(sl.sizeField),
          colorField: rename(sl.colorField),
        })),
      };
    case 'heatmap':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    case 'lineAttribute':
      return sy.field === oldName ? { ...sy, field: newName } : sy;
    default:
      return sy;
  }
}

/**
 * 字段改名：要素属性、字段元数据、符号化、标注、布局图表配置一并更新。
 * 新字段名冲突时抛错（消息可直接展示）。
 */
export function renameFieldInLayer(layer: Layer, oldName: string, newName: string): Layer {
  const target = newName.trim();
  const existing = inferLayerFields(layer).map((f) => f.name).filter((n) => n !== oldName);
  const error = validateFieldName(target, existing);
  if (error) throw new Error(error);

  const features: Feature[] = (layer.features ?? []).map((feature) => {
    const props = feature.properties ?? {};
    if (!(oldName in props)) return feature;
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (key === oldName) next[target] = value;
      else next[key] = value;
    }
    return { ...feature, properties: next };
  });

  const fields: LayerField[] = inferLayerFields(layer).map((field) =>
    field.name === oldName ? { ...field, name: target } : field,
  );

  const symbology = layer.symbology
    ? renameSymbologyFields(layer.symbology, oldName, target)
    : undefined;

  const labelConfig =
    layer.labelConfig && layer.labelConfig.field === oldName
      ? { ...layer.labelConfig, field: target }
      : layer.labelConfig;

  // 子图层符号化同样引用字段，改名后需同步
  const featureSubsets = layer.featureSubsets?.map((s) =>
    s.symbology ? { ...s, symbology: renameSymbologyFields(s.symbology, oldName, target) } : s,
  );

  return {
    ...layer,
    features,
    fields,
    symbology,
    labelConfig,
    ...(featureSubsets ? { featureSubsets } : {}),
  };
}

/** 重算/改名后重算符号化的缓存统计（分级断点、比例符号值域、分类类别） */
export function refreshSymbologyAfterFieldChange(layer: Layer, fieldName: string): Layer {
  const sy = layer.symbology;
  if (!sy) return layer;

  if (sy.kind === 'categorized' && sy.field === fieldName) {
    const values = new Set<string>();
    for (const feature of layer.features ?? []) {
      const raw = feature.properties?.[fieldName];
      if (raw === null || raw === undefined || raw === '') continue;
      values.add(String(raw));
    }
    const sorted = [...values].sort((a, b) =>
      a.localeCompare(b, 'zh-Hans-CN', { numeric: true }),
    );
    const old = new Map(sy.categories.map((c) => [c.value, c]));
    const palette = categoryPalette(sorted.length);
    const fallback = sy.categories[0]?.symbol ?? baseSymbolFor(layer);
    const categories = sorted.map((value, i) => {
      const prev = old.get(value);
      return {
        value,
        label: prev?.label ?? value,
        symbol: prev?.symbol ?? withColor(fallback, palette[i % palette.length]!),
      };
    });
    return { ...layer, symbology: { ...sy, categories } };
  }

  if (sy.kind === 'graduated' && sy.field === fieldName) {
    const k = Math.max(2, sy.classes.length || 5);
    const next = buildGraduatedSymbology(layer, fieldName, k, sy.method, sy.baseSymbol ?? baseSymbolFor(layer), {
      rampId: sy.rampId,
      breaks: sy.method === 'manual' ? sy.breaks : undefined,
    });
    return { ...layer, symbology: next };
  }

  if (sy.kind === 'graduatedSymbol' && sy.field === fieldName) {
    const k = Math.max(2, sy.classes.length || 5);
    const next = buildGraduatedSymbolSymbology(
      layer,
      fieldName,
      k,
      sy.method,
      sy.baseSymbol,
      sy.sizeRange,
      { rampId: sy.rampId, breaks: sy.method === 'manual' ? sy.breaks : undefined },
    );
    return { ...layer, symbology: next };
  }

  if (sy.kind === 'proportional' && sy.field === fieldName) {
    const values = numericValues(layer, fieldName);
    return {
      ...layer,
      symbology: {
        ...sy,
        minValue: values.length ? values[0] : undefined,
        maxValue: values.length ? values[values.length - 1] : undefined,
      },
    };
  }

  return layer;
}

const LAYOUT_CONFIG_KEY = 'minigis:layout-config-v1';

/** 布局图表配置存在 localStorage，字段改名时尽量同步（失败静默，不影响计算） */
export function syncLayoutChartFieldRefs(layerId: string, oldName: string, newName: string): void {
  try {
    const raw = localStorage.getItem(LAYOUT_CONFIG_KEY);
    if (!raw) return;
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    if (cfg.chartLayerId !== layerId) return;
    let changed = false;
    if (cfg.chartLabelField === oldName) {
      cfg.chartLabelField = newName;
      changed = true;
    }
    if (Array.isArray(cfg.chartValueFields)) {
      const list = cfg.chartValueFields as unknown[];
      if (list.includes(oldName)) {
        cfg.chartValueFields = list.map((f) => (f === oldName ? newName : f));
        changed = true;
      }
    }
    if (cfg.chartValueField === oldName) {
      cfg.chartValueField = newName;
      changed = true;
    }
    if (changed) localStorage.setItem(LAYOUT_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // 隐私模式 / 配置损坏：忽略，字段本身已完成改名
  }
}

/** 供 UI 生成“字段是否被符号化/图表引用”的提示 */
export function fieldsUsedBySymbology(layer: Layer): string[] {
  const sy = layer.symbology;
  if (!sy) return [];
  switch (sy.kind) {
    case 'single':
      return sy.field ? [sy.field] : [];
    case 'categorized':
    case 'graduated':
    case 'graduatedSymbol':
      return [sy.field];
    case 'proportional':
      return [sy.field, ...(sy.normalization ? [sy.normalization.field] : [])];
    case 'dotDensity':
      return sy.fields.map((f) => f.field);
    case 'chart':
      return [
        ...(sy.chart.labelField ? [sy.chart.labelField] : []),
        ...sy.chart.valueFields,
      ];
    case 'composite':
      return sy.symbolLayers.flatMap((sl) =>
        [sl.sizeField, sl.colorField].filter((f): f is string => !!f),
      );
    default:
      return [];
  }
}
