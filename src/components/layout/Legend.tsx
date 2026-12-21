/**
 * 布局视图 - 图例组件
 * 矢量图层按「命名子图层」生成条目（每个子图层一条，样本按其要素类型渲染）；
 * 无子图层结构的图层按几何类型分组回退（点/线/面均能识别）。
 * DEM/栅格图层显示色带样本。
 */
import type {
  Layer,
  SubsetType,
  FeatureSubset,
  Symbol,
  SymbolStyleOverride,
  MarkerSymbol,
  LineSymbol,
  FillSymbol,
  Symbology,
} from '../../types';
import { useLayoutEffect, useRef, useState } from 'react';
import { applyStyleOverride } from '../../utils/symbols';
import { SUBSET_TYPE_NAMES } from '../../types';
import type { Feature } from 'geojson';
import { getPointStyle, isDefaultPointStyle } from '../../utils/pointStyleLibrary';
import { layerRampCss } from '../../utils/raster/colorRamps';
import { categoryPalette, formatClassRange, withSize } from '../../utils/symbols';
import { formatCompactNumber } from '../../utils/chartData';
import type { LegendCustomEntry } from '../../utils/legendCustom';
import { EditableText } from './EditableText';

/** 自动生成的图例文字：数值型字段值转成带单位（万/亿），避免一长串数字撑大图例 */
function formatLegendText(value: string): string {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) return value;
  return formatCompactNumber(n);
}

export type EntryKind = SubsetType | 'dem' | 'raster';

export interface LegendEntry {
  key: string;
  name: string;
  kind: EntryKind;
  count: number;
  poiEmoji?: string; // 点样本：POI 图标（优先）或圆点
  symbol?: Symbol; // 样式来源：子图层符号 > 图层符号（旧数据回退）
  /** 纯色块样本（图标符号的系列色） */
  color?: string;
  /** 点密度样本：画一组小点 */
  dots?: boolean;
  /** 附注（1 点 = X / 尺寸范围等） */
  note?: string;
}

/** 侧栏「图例」勾选面板使用的可选条目（勾选键与 buildLegendEntries 的 key 一致） */
export interface LegendItem {
  key: string;
  name: string;
  kind: EntryKind;
  count: number;
  parentLayerId: string;
  /** 是否为子图层条目（非子图层则按几何类型/栅格归类） */
  isSub: boolean;
  /** 该条目当前是否可见（用于默认勾选：仅可见条目默认选中） */
  visible: boolean;
}

// 几何类型 -> 子图层类型
function geometryKind(f: Feature): SubsetType {
  const t = f.geometry?.type;
  if (t === 'Point' || t === 'MultiPoint') return 'point';
  if (t === 'LineString' || t === 'MultiLineString') return 'line';
  if (t === 'Polygon' || t === 'MultiPolygon') return 'polygon';
  return 'point';
}

// 从子图层（要素 id 列表）中查找第一个 POI 图标 emoji
// 与地图渲染一致：仅非默认点样式（真正的 POI）才显示 emoji，默认样式圆点走色点分支
function poiEmojiFor(layer: Layer, featureIds: string[]): string | undefined {
  if (!featureIds || featureIds.length === 0) return undefined;
  const idSet = new Set(featureIds);
  const poi = (layer.features || []).find((f) => {
    const sid = f.properties?.pointStyle;
    return (
      idSet.has(String(f.properties?.id)) &&
      typeof sid === 'string' &&
      sid.length > 0 &&
      !isDefaultPointStyle(sid)
    );
  });
  if (poi && poi.properties) {
    return getPointStyle(String(poi.properties.pointStyle)).emoji;
  }
  return undefined;
}

/** 把边框/透明度覆盖同步到图例样本，保证图例与地图一致 */
function applyOverrideToEntries(
  entries: LegendEntry[],
  override?: SymbolStyleOverride,
): LegendEntry[] {
  if (!override) return entries;
  return entries.map((e) => (e.symbol ? { ...e, symbol: applyStyleOverride(e.symbol, override) } : e));
}

/** 符号化配置 → 图例条目（图层级/子图层级共用，保证与地图同源） */
function legendEntriesForSymbology(
  sy: Symbology,
  features: Feature[],
  kind: EntryKind,
  keyPrefix: string,
): LegendEntry[] {
  if (sy.kind === 'categorized') {
    const entries: LegendEntry[] = sy.categories.map((c, i) => {
      const count = features.filter((f) => String(f.properties?.[sy.field] ?? '') === c.value).length;
      return {
        key: `${keyPrefix}-${i}`,
        name: `${formatLegendText(c.label || c.value)}（${count}）`,
        kind,
        count,
        symbol: c.symbol,
      };
    });
    if (sy.unclassifiedSymbol) {
      const count = features.filter((f) => {
        const raw = f.properties?.[sy.field];
        if (raw === null || raw === undefined || raw === '') return true;
        return !sy.categories.some((c) => c.value === String(raw));
      }).length;
      entries.push({
        key: `${keyPrefix}-unclassified`,
        name: `未分类（${count}）`,
        kind,
        count,
        symbol: sy.unclassifiedSymbol,
      });
    }
    return entries;
  }

  if (sy.kind === 'proportional') {
    const vals = features
      .map((f) => Number(f.properties?.[sy.field]))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    const min = sy.minValue ?? vals[0] ?? 0;
    const max = sy.maxValue ?? vals[vals.length - 1] ?? min;
    const picks = max > min ? [min, (min + max) / 2, max] : [min];
    const fmt = (v: number) => formatCompactNumber(v);
    return picks.map((v, i) => {
      const t = max > min ? (v - min) / (max - min) : 0.5;
      const size = sy.sizeRange[0] + t * (sy.sizeRange[1] - sy.sizeRange[0]);
      return {
        key: `${keyPrefix}-${i}`,
        name: fmt(v),
        kind,
        count: 0,
        symbol: withSize(sy.baseSymbol, size),
        note: `${Math.round(size)} px`,
      };
    });
  }

  if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol') {
    return sy.classes.map((c, i) => {
      const count = features.filter((f) => {
        const n = Number(f.properties?.[sy.field]);
        const isLast = i === sy.classes.length - 1;
        return Number.isFinite(n) && n >= c.min && (n < c.max || (isLast && n <= c.max));
      }).length;
      return {
        key: `${keyPrefix}-${i}`,
        name: formatLegendText(c.label || formatClassRange(c, i, sy.classes.length)),
        kind,
        count,
        symbol: c.symbol,
      };
    });
  }

  if (sy.kind === 'lineAttribute') {
    if (sy.categories) {
      return sy.categories.map((c, i) => ({
        key: `${keyPrefix}-${i}`,
        name: formatLegendText(c.label || c.value),
        kind,
        count: features.filter((f) => String(f.properties?.[sy.field] ?? '') === c.value).length,
        symbol: c.symbol,
      }));
    }
    return sy.classes.map((c, i) => {
      const count = features.filter((f) => {
        const n = Number(f.properties?.[sy.field]);
        const isLast = i === sy.classes.length - 1;
        return Number.isFinite(n) && n >= c.min && (n < c.max || (isLast && n <= c.max));
      }).length;
      return {
        key: `${keyPrefix}-${i}`,
        name: formatLegendText(formatClassRange(c, i, sy.classes.length)),
        kind,
        count,
        symbol: c.symbol,
        note: '线宽随属性',
      };
    });
  }

  if (sy.kind === 'dotDensity') {
    const names = sy.fields.map((f) => f.field).join(' + ');
    return [{
      key: `${keyPrefix}-dot`,
      name: names || '点密度',
      kind,
      count: features.length,
      dots: true,
      note: `1 点 = ${formatCompactNumber(sy.dotValue)}`,
    }];
  }

  if (sy.kind === 'chart') {
    const colors = sy.chart.colors && sy.chart.colors.length
      ? sy.chart.colors
      : categoryPalette(sy.chart.valueFields.length);
    return sy.chart.valueFields.map((f, i) => ({
      key: `${keyPrefix}-chart-${i}`,
      name: f,
      kind,
      count: 0,
      color: colors[i % colors.length]!,
      note: sy.chart.type === 'pie' ? '饼图扇区' : '柱状系列',
    }));
  }

  if (sy.kind === 'heatmap') {
    return [{
      key: `${keyPrefix}-heat`,
      name: '热点图',
      kind,
      count: features.length,
      dots: true,
      note: `${sy.field ? `权重 ${sy.field}` : '等权'} · 半径 ${sy.radius}px`,
    }];
  }

  if (sy.kind === 'composite') {
    return sy.symbolLayers.map((sl, i) => ({
      key: `${keyPrefix}-${i}`,
      name: `符号层 ${i + 1}${sl.sizeField ? ` · ${sl.sizeField}` : ''}${sl.colorField ? ` · ${sl.colorField}` : ''}`,
      kind,
      count: 0,
      symbol: sl.symbol,
    }));
  }

  return [];
}

/**
 * 单个子图层（点/线/面要素）当前生效的样式条目。
 * 有符号化（分级设色/比例符号/唯一值等）时按符号化展开为多条，
 * 否则返回一条单一符号条目。图层列表的样式预览与布局图例共用本函数。
 */
export function buildSubsetLegendEntries(layer: Layer, subset: FeatureSubset): LegendEntry[] {
  if (subset.features.length === 0) return [];
  const features = layer.features || [];
  const subFeatures = features.filter(
    (f) => subset.features.includes(String(f.properties?.id)) || f.properties?.subLayerId === subset.id,
  );
  // 子图层自己的符号化优先；未配置时继承类型匹配的整层符号化（single = 显式退出）
  const sy = subset.symbology
    ? (subset.symbology.kind === 'single' ? undefined : subset.symbology)
    : layer.symbologyType
      ? (layer.symbologyType === subset.type ? layer.symbology : undefined)
      : layer.symbology;
  // 边框/透明度覆盖：子图层覆盖优先，其次图层按类型覆盖
  const override = subset.styleOverride ?? layer.styleOverrides?.[subset.type];
  if (sy && sy.kind !== 'single' && subFeatures.length > 0) {
    return applyOverrideToEntries(
      legendEntriesForSymbology(sy, subFeatures, subset.type, `${layer.id}-${subset.id}`),
      override,
    );
  }
  return [{
    key: `${layer.id}-${subset.id}`,
    name: subset.name,
    kind: subset.type,
    count: subset.features.length,
    poiEmoji:
      subset.type === 'point'
        ? (subset.symbol?.type === 'marker' && subset.symbol.icon
            ? subset.symbol.icon
            : poiEmojiFor(layer, subset.features))
        : undefined,
    symbol: subset.symbol ? applyStyleOverride(subset.symbol, override) : undefined,
  }];
}

// 为图层构建图例条目
function buildLegendEntries(layer: Layer): LegendEntry[] {
  if (layer.type === 'dem' || layer.type === 'raster') {
    return [{ key: `${layer.id}-raster`, name: layer.name, kind: layer.type, count: 0 }];
  }
  if (layer.type !== 'vector') return [];

  const features = layer.features || [];
  const subsets: FeatureSubset[] | undefined = layer.featureSubsets;

  // 有子图层结构：每个子图层按自己的符号化展开；无符号化时保持单条
  if (subsets && subsets.length > 0) {
    const entries: LegendEntry[] = [];
    for (const s of [...subsets].sort((a, b) => a.drawingOrder - b.drawingOrder)) {
      entries.push(...buildSubsetLegendEntries(layer, s));
    }
    return entries;
  }

  // 无子图层：整层符号化（混合类型按 symbologyType 限定）
  const sy = layer.symbology;
  if (sy && sy.kind !== 'single' && features.length > 0) {
    const scoped = layer.symbologyType
      ? features.filter((f) => geometryKind(f) === layer.symbologyType)
      : features;
    if (scoped.length > 0) {
      const kind = layer.symbologyType ?? geometryKind(scoped[0]!);
      return applyOverrideToEntries(
        legendEntriesForSymbology(sy, scoped, kind, `${layer.id}-sy`),
        layer.styleOverrides?.[kind],
      );
    }
  }

  // 无子图层结构（旧数据）：按几何类型分组
  const grouped: Record<SubsetType, Feature[]> = { point: [], line: [], polygon: [] };
  for (const f of features) grouped[geometryKind(f)].push(f);
  const entries: LegendEntry[] = [];
  (['polygon', 'line', 'point'] as SubsetType[]).forEach((t) => {
    if (grouped[t].length > 0) {
      entries.push({
        key: `${layer.id}-${t}`,
        name: SUBSET_TYPE_NAMES[t],
        kind: t,
        count: grouped[t].length,
        poiEmoji: t === 'point' ? poiEmojiFor(layer, grouped[t].map((f) => String(f.properties?.id))) : undefined,
        symbol: layer.symbol
          ? applyStyleOverride(layer.symbol, layer.styleOverrides?.[t])
          : undefined,
      });
    }
  });
  return entries;
}

/**
 * 枚举某图层可作为「图例条目」的选项（供布局视图侧栏勾选面板使用）。
 * 键与 buildLegendEntries 完全一致，保证勾选与渲染一致。
 */
export function listLegendItems(layer: Layer): LegendItem[] {
  const subsets = layer.featureSubsets || [];
  const isVectorWithSubsets = layer.type === 'vector' && subsets.length > 0;
  const subVisible = new Map(subsets.map((s) => [`${layer.id}-${s.id}`, s.visible]));
  return buildLegendEntries(layer).map((e) => ({
    key: e.key,
    name: e.name,
    kind: e.kind,
    count: e.count,
    parentLayerId: layer.id,
    isSub: isVectorWithSubsets && subVisible.has(e.key),
    visible: layer.visible && (subVisible.get(e.key) ?? true),
  }));
}

// 样本渲染（按条目类型单一渲染，避免 if/else 链吞掉线/面）
// 样式优先级：子图层 symbol > 图层 symbol（旧数据）> 默认色
export function EntrySwatch({ layer, entry }: { layer: Layer; entry: LegendEntry }) {
  const box: React.CSSProperties = {
    width: 26, height: 15, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: '1px solid rgba(0,0,0,0.15)', background: '#fff',
  };

  if (entry.kind === 'dem' || entry.kind === 'raster') {
    // 优先用图层当前色带（DEM 配色 / 类别配色 / 自定义色带），无可用配置时用默认渐变
    const css = layerRampCss(layer) || 'linear-gradient(90deg, #e8e0c9, #8ec6c5)';
    return <div style={{ ...box, width: 40, background: css }} />;
  }

  // 图标符号 / 系列色：纯色块
  if (entry.color) {
    return (
      <div style={box}>
        <span style={{ width: 13, height: 13, borderRadius: 2, background: entry.color, border: '1px solid rgba(0,0,0,0.2)' }} />
      </div>
    );
  }

  // 点密度：以点阵示意
  if (entry.dots) {
    return (
      <div
        style={{
          ...box,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 3px)',
          gap: 2,
          justifyContent: 'center',
          alignContent: 'center',
        }}
      >
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} style={{ width: 3, height: 3, borderRadius: '50%', background: '#37474f' }} />
        ))}
      </div>
    );
  }

  if (entry.kind === 'point') {
    const s = (entry.symbol && entry.symbol.type === 'marker' ? entry.symbol : undefined) as MarkerSymbol | undefined;
    // emoji：要素级 POI 优先，其次 symbol.icon（图标样式）
    const emoji = entry.poiEmoji || s?.icon || undefined;
    if (emoji) {
      return <div style={{ ...box, fontSize: 11, lineHeight: '13px' }}><span>{emoji}</span></div>;
    }
    const color = s?.color || '#3388ff';
    // 分级符号/比例符号需要看出尺寸差：上限放宽到 20px（C10）
    const size = Math.max(4, Math.min(s?.size || 9, 20));
    const outline = s?.outlineColor || 'transparent';
    // 双圆结构：内圆被边框圆覆盖（innerOnTop=false）时样本只显示外圆
    const innerSize = Math.min(s?.innerSize || 0, size - 3);
    const showInner = innerSize > 0 && s?.innerOnTop !== false;
    return (
      <div style={{ ...box, height: 22 }}>
        <span
          style={{
            width: size, height: size, borderRadius: '50%', background: color,
            opacity: s?.opacity ?? 1, border: `1.5px solid ${outline}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {showInner && (
            <span style={{ width: innerSize, height: innerSize, borderRadius: '50%', background: s?.innerColor || '#ffffff' }} />
          )}
        </span>
      </div>
    );
  }

  if (entry.kind === 'line') {
    const s = (entry.symbol && entry.symbol.type === 'line' ? entry.symbol : undefined) as LineSymbol | undefined;
    const color = s?.color || '#ff7800';
    const width = Math.min(s?.width || 3, 5);
    const dash = s?.style === 'dashed' ? '5,3' : s?.style === 'dotted' ? '2,2' : undefined;
    return (
      <div style={box}>
        <svg width={24} height={15} style={{ display: 'block' }}>
          <line x1={1} y1={7.5} x2={23} y2={7.5} stroke={color} strokeWidth={width} strokeDasharray={dash} opacity={s?.opacity ?? 1} strokeLinecap={s?.cap || 'round'} />
        </svg>
      </div>
    );
  }

  // polygon：填充与描边各自独立透明度（与地图渲染口径一致）
  const s = (entry.symbol && entry.symbol.type === 'fill' ? entry.symbol : undefined) as FillSymbol | undefined;
  const fill = s?.fillColor || '#00aa00';
  const op = s?.fillOpacity ?? 1;
  const stroke = s?.outlineColor || '#006600';
  const strokeWidth = Math.min(s?.outlineWidth ?? 2, 3);
  const strokeOp = s?.outlineOpacity ?? 1;
  const dash = s?.outlineStyle === 'dashed' ? '5,4' : s?.outlineStyle === 'dotted' ? '2,2' : undefined;
  return (
    <div style={box}>
      <svg width={24} height={13} style={{ display: 'block' }}>
        <rect
          x={1}
          y={1}
          width={22}
          height={11}
          fill={fill}
          fillOpacity={op}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeOpacity={strokeOp}
          strokeDasharray={dash}
        />
      </svg>
    </div>
  );
}

const KIND_TEXT: Record<EntryKind, string> = {
  point: '点',
  line: '线',
  polygon: '面',
  dem: 'DEM 栅格',
  raster: '栅格影像',
};

/** 自定义条目样本：与自动条目共用同一 26×15 尺寸，保证图例对齐 */
function CustomEntrySwatch({ entry }: { entry: LegendCustomEntry }) {
  const box: React.CSSProperties = {
    width: 26, height: 15, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: '1px solid rgba(0,0,0,0.15)', background: '#fff',
  };
  const opacity = entry.opacity ?? 1;

  if (entry.geometry === 'point') {
    const size = Math.max(4, Math.min(entry.size ?? 10, 20));
    return (
      <div style={{ ...box, height: 20 }}>
        <span
          style={{
            width: size, height: size, borderRadius: '50%', background: entry.color,
            opacity, border: `1.5px solid ${entry.outlineColor || 'transparent'}`,
          }}
        />
      </div>
    );
  }

  if (entry.geometry === 'line') {
    return (
      <div style={box}>
        <svg width={24} height={15} style={{ display: 'block' }}>
          <line
            x1={1} y1={7.5} x2={23} y2={7.5}
            stroke={entry.color}
            strokeWidth={Math.max(1, Math.min(entry.width ?? 3, 6))}
            opacity={opacity}
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <div style={box}>
      <svg width={24} height={13} style={{ display: 'block' }}>
        <rect
          x={1} y={1} width={22} height={11}
          fill={entry.color}
          fillOpacity={opacity}
          stroke={entry.outlineColor || 'rgba(0,0,0,0.35)'}
          strokeWidth={1.5}
        />
      </svg>
    </div>
  );
}

export interface LegendStyle {
  /** 背景色（hex） */
  background: string;
  /** 背景不透明度 0-1（不影响文字） */
  backgroundOpacity: number;
  borderColor: string;
  borderWidth: number;
  borderRadius: number;
  padding: number;
  fontSize: number;
  titleFontSize: number;
  color: string;
  titleColor: string;
}

export const DEFAULT_LEGEND_STYLE: LegendStyle = {
  background: '#ffffff',
  backgroundOpacity: 0.94,
  borderColor: '#8a8a8a',
  borderWidth: 1,
  borderRadius: 3,
  padding: 8,
  fontSize: 11,
  titleFontSize: 13,
  color: '#222222',
  titleColor: '#111111',
};

/** hex → rgba（用于背景单独透明度，避免整块图例（含文字）一起变淡） */
function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function Legend({
  layers,
  selectedKeys,
  customEntries,
  className,
  style,
  title = '图 例',
  onTitleChange,
  textOverrides,
  onTextChange,
  width,
  height,
}: {
  layers: Layer[];
  selectedKeys: Set<string>;
  /** 手动新增的图例条目，渲染在自动条目之后，跟随同一套图例样式 */
  customEntries?: LegendCustomEntry[];
  className?: string;
  style?: LegendStyle;
  /** 图例标题（可直接编辑） */
  title?: string;
  onTitleChange?: (text: string) => void;
  /** 用户改写的图例文字（条目键 → 文本） */
  textOverrides?: Record<string, string>;
  onTextChange?: (id: string, text: string) => void;
  /** 拖动尺寸后的固定宽高（null = 自适应） */
  width?: number | null;
  height?: number | null;
}) {
  const st = style || DEFAULT_LEGEND_STYLE;
  const boxRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  // 仅渲染被用户勾选为图例的条目（与图层/子图层 visible 解耦）
  const groups = layers
    .map((l) => ({ layer: l, entries: buildLegendEntries(l).filter((e) => selectedKeys.has(e.key)) }))
    .filter((g) => g.entries.length > 0);
  const custom = customEntries ?? [];
  const contentKey = [
    title,
    st.fontSize,
    st.titleFontSize,
    groups.map((g) => `${g.layer.name}:${g.entries.map((e) => e.name).join('|')}`).join(';'),
    custom.map((c) => `${c.label}:${c.note || ''}`).join(';'),
  ].join('##');

  // 内容超出固定矩形时逐步缩小字号；尺寸/内容变化后重新从 100% 评估
  const sizeKey = `${width ?? 'auto'}x${height ?? 'auto'}|${contentKey}`;
  const lastSizeKeyRef = useRef(sizeKey);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (lastSizeKeyRef.current !== sizeKey) {
      lastSizeKeyRef.current = sizeKey;
      if (fit !== 1) {
        setFit(1);
        return;
      }
    }
    if (!width && !height) return;
    const overflow = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    if (overflow && fit > 0.4) {
      setFit((f) => Math.max(0.4, Number((f - 0.06).toFixed(2))));
    }
  }, [fit, sizeKey, width, height]);

  const fs = Math.max(1, st.fontSize * fit);
  const titleFs = Math.max(1, st.titleFontSize * fit);
  const subFs = Math.max(1, fs - 2);
  const pad = Math.max(0, Math.round(st.padding * fit));
  const rootStyle: React.CSSProperties = {
    background: hexToRgba(st.background, st.backgroundOpacity),
    border: st.borderWidth > 0 ? `${st.borderWidth}px solid ${st.borderColor}` : 'none',
    borderRadius: st.borderRadius,
    padding: pad,
    fontSize: fs,
    color: st.color,
    ...(width ? { width, minWidth: 0, maxWidth: 'none' } : null),
    ...(height ? { height, minHeight: 0, maxHeight: 'none' } : null),
    overflow: 'hidden',
  };
  const titleStyle: React.CSSProperties = { fontSize: titleFs, color: st.titleColor };
  const editStyle: React.CSSProperties = {
    whiteSpace: 'pre-wrap',
    overflow: 'visible',
    textOverflow: 'clip',
    maxWidth: 'none',
    minWidth: 0,
  };
  const titleText = textOverrides?.['legend-title'] ?? title;

  if (groups.length === 0 && custom.length === 0) {
    return (
      <div ref={boxRef} className={`layout-legend ${className || ''}`} style={rootStyle}>
        <div className="layout-legend-title" style={titleStyle}>
          <EditableText id="legend-title" text={titleText} onCommit={(_id, text) => onTitleChange?.(text)} />
        </div>
        <div style={{ fontSize: Math.max(1, fs - 1), color: '#777', padding: '2px 0 4px' }}>图例未选择任何要素</div>
      </div>
    );
  }

  return (
    <div ref={boxRef} className={`layout-legend ${className || ''}`} style={rootStyle}>
      <div className="layout-legend-title" style={titleStyle}>
        <EditableText id="legend-title" text={titleText} onCommit={(_id, text) => onTitleChange?.(text)} />
      </div>
      {groups.map(({ layer: l, entries }) => {
        const isGrouped = l.type === 'vector' && entries.length > 0;
        return (
          <div key={l.id} className="mb-1">
            {/* 图层分组标题（矢量多子图层时显示） */}
            {isGrouped && (
              <div className="layout-legend-name" style={{ fontWeight: 600, marginBottom: 2, fontSize: fs, color: st.titleColor, ...editStyle }} title={l.name}>
                <EditableText
                  id={`legend-layer-${l.id}`}
                  text={textOverrides?.[`legend-layer-${l.id}`] ?? l.name}
                  onCommit={onTextChange}
                  style={{ fontWeight: 600, fontSize: fs, color: st.titleColor }}
                />
              </div>
            )}
            {entries.map((entry) => (
              <div key={entry.key} className="layout-legend-item">
                <EntrySwatch layer={l} entry={entry} />
                <div style={{ minWidth: 0 }}>
                  <div className="layout-legend-name" style={{ fontSize: fs, color: st.color, ...editStyle }} title={entry.name}>
                    <EditableText
                      id={entry.key}
                      text={textOverrides?.[entry.key] ?? entry.name}
                      onCommit={onTextChange}
                      style={{ fontSize: fs, color: st.color }}
                    />
                  </div>
                  <div className="layout-legend-type" style={{ fontSize: subFs }}>
                    {entry.count > 0 ? `${KIND_TEXT[entry.kind]} · ${entry.count} 项` : KIND_TEXT[entry.kind]}
                    {entry.note ? ` · ${entry.note}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
      {custom.length > 0 && (
        <div className="mb-1">
          {custom.map((entry) => (
            <div key={entry.id} className="layout-legend-item">
              <CustomEntrySwatch entry={entry} />
              <div style={{ minWidth: 0 }}>
                <div className="layout-legend-name" style={{ fontSize: fs, color: st.color, ...editStyle }} title={entry.label}>
                  <EditableText
                    id={`legend-custom-${entry.id}`}
                    text={textOverrides?.[`legend-custom-${entry.id}`] ?? entry.label}
                    onCommit={onTextChange}
                    style={{ fontSize: fs, color: st.color }}
                  />
                </div>
                <div className="layout-legend-type" style={{ fontSize: subFs }}>
                  {entry.note ? entry.note : (entry.geometry === 'point' ? '点' : entry.geometry === 'line' ? '线' : '面')}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
