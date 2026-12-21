﻿import { useState, useEffect, useMemo } from 'react';
import type { Feature } from 'geojson';
import type {
  Symbol,
  MarkerSymbol,
  LineSymbol,
  FillSymbol,
  Layer,
  FeatureSubset,
  SubsetType,
  Symbology,
  SymbolStyleOverride,
  BreakMethod,
  CompositeSymbolLayer,
} from '../types';
import { defaultMarkerSymbol, defaultLineSymbol, defaultFillSymbol, getSubsetTypeFromGeometry } from '../types';
import {
  applyStyleOverride,
  buildSymbologyFromOptions,
  buildUnclassifiedSymbol,
  defaultCompositeLayers,
  layerFieldNames,
  styleOverrideFromSymbology,
} from '../utils/symbols';
import { CONTINUOUS_RAMPS } from '../utils/raster/colorRamps';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { POINT_STYLE_LIBRARY } from '../utils/pointStyleLibrary';

/** 符号编辑目标（图层/子图层）选项 */
export interface SymbolTargetOption {
  layerId: string;
  layerName: string;
  subLayers: { id: string; name: string; type: SubsetType }[];
}

interface SymbolEditorProps {
  /** 当前选中的单个要素（优先级高于子图层/图层的符号，但类型判定不优先于子图层） */
  selectedFeature: Feature | null;
  /** 当前选中的图层（编辑目标的整层兜底） */
  selectedLayer: Layer | null;
  /** 当前选中的命名子图层（若指定，则以其类型决定点/线/面编辑器） */
  selectedSubLayer?: FeatureSubset | null;
  /** 将当前符号应用到指定要素（featureId 为要素 id） */
  onApplyToFeature: (featureId: string, symbol: Symbol) => void;
  /** 将当前符号应用到整个图层（scope.subsetType 指定混合图层的作用类型） */
  onApplyToLayer: (symbol: Symbol, scope?: { subsetType?: SubsetType }) => void;
  /** 将当前符号应用到选中的子图层（不传则无此按钮） */
  onApplyToSubLayer?: (symbol: Symbol) => void;
  /** 面板内目标选择器：可选图层/子图层列表（用于切换编辑目标是整层还是某子图层） */
  symbolTargets?: SymbolTargetOption[];
  /** 目标选择器当前激活的图层 id */
  activeTargetLayerId?: string | null;
  /** 目标选择器当前激活的子图层 id（null 表示整层） */
  activeTargetSubLayerId?: string | null;
  /** 切换编辑目标：传入 layerId 与可选的 subLayerId（null = 整层） */
  onSelectTarget?: (layerId: string, subLayerId: string | null) => void;
  /** 应用符号化到当前编辑目标（null = 清除）；scope 指定子图层与要素类型 */
  onApplySymbology?: (
    symbology: Symbology | null,
    scope?: { subLayerId?: string | null; subsetType?: SubsetType },
  ) => void;
  onClose: () => void;
}

/** 符号类型与要素类型的对应关系 */
function symbolKindForSubset(type: SubsetType): Symbol['type'] {
  if (type === 'point') return 'marker';
  if (type === 'line') return 'line';
  return 'fill';
}

/** 把任意符号强制转换为目标要素类型可用的符号（颜色尽量沿用） */
function coerceSymbolForType(sym: Symbol | undefined | null, type: SubsetType): Symbol {
  const expected = symbolKindForSubset(type);
  if (sym && sym.type === expected) return { ...sym } as Symbol;
  if (type === 'point') {
    return {
      ...defaultMarkerSymbol,
      ...(sym ? { color: sym.type === 'fill' ? sym.fillColor : sym.color } : {}),
    };
  }
  if (type === 'line') {
    return {
      ...defaultLineSymbol,
      ...(sym ? { color: sym.type === 'fill' ? sym.outlineColor : sym.color } : {}),
    };
  }
  return {
    ...defaultFillSymbol,
    ...(sym
      ? { fillColor: sym.type === 'marker' ? sym.color : sym.type === 'line' ? sym.color : sym.fillColor }
      : {}),
  };
}

/** 子图层/要素类型的中文名 */
const SUBSET_LABEL: Record<SubsetType, string> = {
  point: '点要素',
  line: '线要素',
  polygon: '面要素',
};

/** 热点图渐变预设 */
const HEATMAP_GRADIENTS: Record<string, { name: string; colors: string[] }> = {
  classic: { name: '经典（蓝→红）', colors: ['#2b83ba', '#7fcdbb', '#ffffbf', '#fdae61', '#d7191c'] },
  thermal: { name: '热力（黑→红→黄）', colors: ['#000004', '#57106e', '#bc3754', '#f98e09', '#fcffa4'] },
  cool: { name: '冷色（青→紫）', colors: ['#0d0887', '#6a00a8', '#b12a90', '#e16462', '#fca636'] },
};

// 预设样式
const markerPresets = [
  { name: '蓝色点', symbol: { ...defaultMarkerSymbol, color: '#3388ff' } },
  { name: '红色警示', symbol: { ...defaultMarkerSymbol, color: '#ff4444' } },
  { name: '绿色公园', symbol: { ...defaultMarkerSymbol, color: '#00aa00' } },
  { name: '黄色警告', symbol: { ...defaultMarkerSymbol, color: '#ffaa00' } },
  { name: '紫色特殊', symbol: { ...defaultMarkerSymbol, color: '#9933ff' } },
  { name: '医院', symbol: { ...defaultMarkerSymbol, color: '#ff0000', shape: 'square' as const } },
  { name: '学校', symbol: { ...defaultMarkerSymbol, color: '#0066ff', shape: 'triangle' as const } },
];

const linePresets = [
  { name: '蓝色实线', symbol: { ...defaultLineSymbol, color: '#3388ff' } },
  { name: '红色警告', symbol: { ...defaultLineSymbol, color: '#ff4444' } },
  { name: '黄色道路', symbol: { ...defaultLineSymbol, color: '#ffaa00', width: 4 } },
  { name: '绿色慢行', symbol: { ...defaultLineSymbol, color: '#00aa00' } },
  { name: '虚线', symbol: { ...defaultLineSymbol, style: 'dashed' as const, dashArray: '10,5' } },
  { name: '点线', symbol: { ...defaultLineSymbol, style: 'dotted' as const, dashArray: '3,3' } },
];

const fillPresets = [
  { name: '蓝色实心（100%）', symbol: { ...defaultFillSymbol, fillColor: '#3388ff', fillOpacity: 1 } },
  { name: '蓝色透明', symbol: { ...defaultFillSymbol, fillColor: '#3388ff', fillOpacity: 0.3 } },
  { name: '红色警示', symbol: { ...defaultFillSymbol, fillColor: '#ff4444', fillOpacity: 0.4 } },
  { name: '绿色公园', symbol: { ...defaultFillSymbol, fillColor: '#00aa00', fillOpacity: 0.3 } },
  { name: '黄色建筑', symbol: { ...defaultFillSymbol, fillColor: '#ffaa00', fillOpacity: 0.35 } },
  { name: '透明填充', symbol: { ...defaultFillSymbol, fillColor: '#ffffff', fillOpacity: 0.1, outlineColor: '#3388ff' } },
  { name: '紫色特殊', symbol: { ...defaultFillSymbol, fillColor: '#9933ff', fillOpacity: 0.25 } },
];

export default function SymbolEditor({
  selectedFeature,
  selectedLayer,
  selectedSubLayer,
  onApplyToFeature,
  onApplyToLayer,
  onApplyToSubLayer,
  symbolTargets,
  activeTargetLayerId,
  activeTargetSubLayerId,
  onSelectTarget,
  onApplySymbology,
  onClose,
}: SymbolEditorProps) {
  // ===== 目标类型判定（严格按选中的编辑目标） =====
  // 优先级：命名子图层类型 > 面板内类型选择 > 属于当前图层的选中要素类型 > 图层唯一类型
  // 关键：只有确实属于当前图层的 selectedFeature 才参与判定，避免残留的异类型选中要素
  //      把面图层面板带成点编辑器（原 Bug）。
  const [typeOverride, setTypeOverride] = useState<SubsetType | null>(null);
  useEffect(() => {
    setTypeOverride(null);
  }, [selectedLayer?.id, selectedSubLayer?.id]);

  const layerTypes = useMemo(() => {
    const set = new Set<SubsetType>();
    for (const f of selectedLayer?.features ?? []) {
      if (f.geometry) set.add(getSubsetTypeFromGeometry(f.geometry));
    }
    return set;
  }, [selectedLayer]);

  const selectedFeatureInLayer = useMemo(() => {
    if (!selectedFeature || !selectedLayer) return null;
    const fid = selectedFeature.properties?.id;
    const inLayer =
      selectedLayer.features.includes(selectedFeature) ||
      (fid !== undefined && selectedLayer.features.some((f) => f.properties?.id === fid));
    return inLayer ? selectedFeature : null;
  }, [selectedFeature, selectedLayer]);

  const selectedFeatureType = selectedFeatureInLayer?.geometry
    ? getSubsetTypeFromGeometry(selectedFeatureInLayer.geometry)
    : null;

  const targetType: SubsetType =
    selectedSubLayer?.type ??
    (typeOverride && layerTypes.has(typeOverride) ? typeOverride : null) ??
    selectedFeatureType ??
    (layerTypes.size > 0 ? [...layerTypes][0]! : 'point');

  const geometryType =
    targetType === 'point' ? 'Point' : targetType === 'line' ? 'LineString' : 'Polygon';

  // 作用域要素：子图层优先；整层时按目标类型过滤，混合类型图层不会串类型
  const scopeFeatures = useMemo(() => {
    const features = selectedLayer?.features ?? [];
    if (!selectedLayer) return [];
    if (selectedSubLayer) {
      const ids = new Set(selectedSubLayer.features);
      return features.filter(
        (f) =>
          ids.has(String(f.properties?.id)) ||
          f.properties?.subLayerId === selectedSubLayer.id,
      );
    }
    return features.filter((f) => f.geometry && getSubsetTypeFromGeometry(f.geometry) === targetType);
  }, [selectedLayer, selectedSubLayer, targetType]);

  const scopeLayer = useMemo(
    () => (selectedLayer ? { ...selectedLayer, features: scopeFeatures } : null),
    [selectedLayer, scopeFeatures],
  );

  // 当前目标已存的符号化：子图层优先；整层回退需类型匹配
  const targetSymbology = useMemo<Symbology | undefined>(() => {
    if (selectedSubLayer?.symbology) {
      return selectedSubLayer.symbology.kind === 'single' ? undefined : selectedSubLayer.symbology;
    }
    const layerSy = selectedLayer?.symbology;
    if (!layerSy) return undefined;
    if (selectedLayer?.symbologyType && selectedLayer.symbologyType !== targetType) return undefined;
    return layerSy;
  }, [selectedLayer, selectedSubLayer, targetType]);

  // 目标生效的边框/透明度：显式覆盖 > 已应用符号化中烘焙的样式（保证应用后面板不回跳默认值）
  const targetStyleOverride: SymbolStyleOverride | undefined = selectedSubLayer
    ? (selectedSubLayer.styleOverride ??
       selectedLayer?.styleOverrides?.[targetType] ??
       styleOverrideFromSymbology(targetSymbology))
    : (selectedLayer?.styleOverrides?.[targetType] ?? styleOverrideFromSymbology(targetSymbology));

  const resolveTargetSymbol = (): Symbol => {
    if (selectedSubLayer) {
      return applyStyleOverride(
        coerceSymbolForType(selectedSubLayer.symbol ?? selectedLayer?.symbol, targetType),
        targetStyleOverride,
      );
    }
    const override = selectedFeatureInLayer?.properties?.symbolOverride as Symbol | undefined;
    if (override) return coerceSymbolForType(override, targetType);
    return applyStyleOverride(coerceSymbolForType(selectedLayer?.symbol, targetType), targetStyleOverride);
  };

  const [currentSymbol, setCurrentSymbol] = useState<Symbol>(resolveTargetSymbol);

  // 目标切换时：符号必须与目标类型一致，避免"点符号编辑面要素"
  useEffect(() => {
    setCurrentSymbol(resolveTargetSymbol());
    // resolveTargetSymbol 由下方依赖项完整覆盖
  }, [selectedLayer, selectedSubLayer, selectedFeatureInLayer, targetType]);

  const updateSymbol = (updates: Partial<Symbol>) => {
    setCurrentSymbol(prev => ({ ...prev, ...updates } as Symbol));
  };

  // ===== 图层符号化（作用于当前编辑目标：整个图层 / 子图层 / 指定要素类型） =====
  type SyMode =
    | 'single'
    | 'categorized'
    | 'graduated'
    | 'graduatedSymbol'
    | 'proportional'
    | 'dotDensity'
    | 'chart'
    | 'composite'
    | 'heatmap'
    | 'lineAttribute';
  const SY_MODE_LABEL: Record<SyMode, string> = {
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
  const [syMode, setSyMode] = useState<SyMode>('single');
  const [syField, setSyField] = useState('');
  const [syMethod, setSyMethod] = useState<BreakMethod>('jenks');
  const [syK, setSyK] = useState(5);
  const [syRamp, setSyRamp] = useState('viridis');
  const [syBreaks, setSyBreaks] = useState<number[]>([]);
  const [sySizeMin, setSySizeMin] = useState(6);
  const [sySizeMax, setSySizeMax] = useState(28);
  const [dotValue, setDotValue] = useState(100);
  const [dotSize, setDotSize] = useState(3);
  const [dotMax, setDotMax] = useState(300);
  const [dotColor, setDotColor] = useState('#37474f');
  const [chartType, setChartType] = useState<'pie' | 'bar'>('pie');
  const [chartFields, setChartFields] = useState<string[]>([]);
  const [chartSize, setChartSize] = useState(32);
  const [compositeLayers, setCompositeLayers] = useState<CompositeSymbolLayer[]>([]);
  // 未分类颜色（唯一值符号；点/面可用）
  const [useUnclassified, setUseUnclassified] = useState(false);
  const [unclassifiedColor, setUnclassifiedColor] = useState('#9e9e9e');
  // 热点图参数（点要素）
  const [heatField, setHeatField] = useState('');
  const [heatRadius, setHeatRadius] = useState(24);
  const [heatBlur, setHeatBlur] = useState(12);
  const [heatOpacity, setHeatOpacity] = useState(0.8);
  const [heatMaxIntensity, setHeatMaxIntensity] = useState(3);
  const [heatGradient, setHeatGradient] = useState('classic');

  const syFields = useMemo(
    () => (scopeLayer ? layerFieldNames(scopeLayer) : { all: [] as string[], numeric: [] as string[] }),
    [scopeLayer],
  );

  // 按属性变更的默认字段：优先数值字段；文本字段取唯一值最少的（避免几百个线宽等级）
  const lineCategoryField = useMemo(() => {
    let best = '';
    let bestCount = Infinity;
    for (const field of syFields.all) {
      const values = new Set<string>();
      for (const f of scopeFeatures) {
        const v = f.properties?.[field];
        if (v === null || v === undefined || v === '') continue;
        values.add(String(v));
      }
      if (values.size > 0 && values.size < bestCount) {
        best = field;
        bestCount = values.size;
      }
    }
    return best;
  }, [syFields, scopeFeatures]);

  // 面板可选的符号化类型：严格按当前目标要素类型过滤
  const symbologyModes = useMemo<{ value: SyMode; label: string }[]>(() => {
    const base: { value: SyMode; label: string }[] = [
      { value: 'single', label: '单一符号' },
      { value: 'categorized', label: '唯一值符号（字段分类）' },
      { value: 'graduated', label: '分级色彩（数值分级）' },
      { value: 'graduatedSymbol', label: '分级符号（按级改尺寸）' },
      { value: 'proportional', label: '比例符号（连续缩放）' },
    ];
    if (targetType === 'point') {
      return [
        ...base,
        { value: 'heatmap', label: '热点图（点密度表面）' },
        { value: 'chart', label: '图标符号（属性图表）' },
        { value: 'composite', label: '组合符号（多层叠加）' },
      ];
    }
    if (targetType === 'line') {
      return [
        ...base,
        { value: 'lineAttribute', label: '按属性变更（线宽随属性）' },
        { value: 'composite', label: '组合符号（多层叠加）' },
      ];
    }
    return [
      ...base,
      { value: 'dotDensity', label: '点密度（面内撒点）' },
      { value: 'chart', label: '图标符号（属性图表）' },
      { value: 'composite', label: '组合符号（多层叠加）' },
    ];
  }, [targetType]);

  // 目标类型切换后，若当前符号化类型不适用于该类型则回到单一符号
  useEffect(() => {
    if (!symbologyModes.some((m) => m.value === syMode)) {
      setSyMode('single');
      setSyField('');
      setSyBreaks([]);
    }
  }, [symbologyModes, syMode]);

  // 读取当前目标已存的符号化配置（子图层自己的优先，其次类型匹配的整层配置）
  useEffect(() => {
    const sy = targetSymbology;
    if (!sy || sy.kind === 'single') {
      setSyMode('single');
      setSyField('');
      setSyBreaks([]);
      setUseUnclassified(false);
      return;
    }
    setSyMode(sy.kind);
    if (sy.kind === 'categorized') {
      setSyField(sy.field);
      setUseUnclassified(!!sy.unclassifiedSymbol);
      setUnclassifiedColor(
        sy.unclassifiedSymbol
          ? sy.unclassifiedSymbol.type === 'fill'
            ? sy.unclassifiedSymbol.fillColor
            : sy.unclassifiedSymbol.color
          : '#9e9e9e',
      );
    }
    if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol' || sy.kind === 'proportional') {
      setSyField(sy.field);
    }
    if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol') {
      setSyMethod(sy.method);
      setSyK(sy.classes.length || 5);
      setSyBreaks(sy.breaks ?? []);
      setSyRamp(sy.rampId || 'viridis');
      setSySizeMin(sy.kind === 'graduatedSymbol' ? sy.sizeRange[0] : 6);
      setSySizeMax(sy.kind === 'graduatedSymbol' ? sy.sizeRange[1] : 28);
    }
    if (sy.kind === 'proportional') {
      setSySizeMin(sy.sizeRange[0]);
      setSySizeMax(sy.sizeRange[1]);
    }
    if (sy.kind === 'dotDensity') {
      setSyField(sy.fields[0]?.field || '');
      setDotValue(sy.dotValue);
      setDotSize(sy.dotSize);
      setDotMax(sy.maxDotsPerFeature);
      setDotColor(sy.dotColor || '#37474f');
    }
    if (sy.kind === 'chart') {
      setChartType(sy.chart.type);
      setChartFields(sy.chart.valueFields);
      setChartSize(sy.chart.size);
    }
    if (sy.kind === 'composite') setCompositeLayers(sy.symbolLayers);
    if (sy.kind === 'heatmap') {
      setHeatField(sy.field || '');
      setHeatRadius(sy.radius);
      setHeatBlur(sy.blur);
      setHeatOpacity(sy.opacity);
      setHeatMaxIntensity(sy.maxIntensity);
      const preset = Object.entries(HEATMAP_GRADIENTS).find(
        ([, g]) => g.colors.join() === sy.gradient.join(),
      );
      setHeatGradient(preset?.[0] ?? 'classic');
    }
    if (sy.kind === 'lineAttribute') {
      setSyField(sy.field);
      setSyMethod(sy.method);
      setSyK((sy.categories?.length || sy.classes.length) || 5);
      setSyBreaks(sy.breaks ?? []);
      setSySizeMin(sy.sizeRange[0]);
      setSySizeMax(sy.sizeRange[1]);
    }
  }, [targetSymbology]);

  const canSymbology = !!selectedLayer && selectedLayer.type === 'vector' && scopeFeatures.length > 0 && !!onApplySymbology;

  /**
   * 生成并应用符号化到当前目标。
   * methodOverride='manual' 时以 syBreaks 为准（面板改断点即时生效）。
   * 统一走 buildSymbologyFromOptions；构建数据限定为当前作用域要素，混合图层不串类型。
   */
  const applySymbology = (methodOverride?: BreakMethod, breaksOverride?: number[]) => {
    if (!scopeLayer || !onApplySymbology) return;
    const needsField =
      syMode !== 'chart' && syMode !== 'composite' && syMode !== 'heatmap';
    if (needsField && !syField) return;
    const method = methodOverride ?? syMethod;
    const breaks = breaksOverride ?? syBreaks;
    const sy = buildSymbologyFromOptions(scopeLayer, currentSymbol, {
      kind: syMode,
      field: syMode === 'heatmap' ? heatField : syField,
      method,
      classes: syK,
      breaks,
      rampId: syRamp,
      sizeRange: [sySizeMin, sySizeMax],
      dot: { value: dotValue, size: dotSize, color: dotColor, maxDots: dotMax },
      chart: {
        type: chartType,
        fields: chartFields.length ? chartFields : undefined,
        size: chartSize,
      },
      compositeLayers: compositeLayers.length ? compositeLayers : undefined,
      unclassifiedSymbol:
        syMode === 'categorized' && useUnclassified && targetType !== 'line'
          ? buildUnclassifiedSymbol(currentSymbol, unclassifiedColor)
          : undefined,
      heatmap: {
        field: heatField || undefined,
        radius: heatRadius,
        blur: heatBlur,
        opacity: heatOpacity,
        maxIntensity: heatMaxIntensity,
        gradient: (HEATMAP_GRADIENTS[heatGradient] ?? HEATMAP_GRADIENTS.classic!).colors,
      },
      lineAttr: {
        method,
        classes: syK,
        sizeRange: [sySizeMin, sySizeMax],
        breaks,
      },
    });
    if (!sy) return;
    onApplySymbology(sy, { subLayerId: selectedSubLayer?.id ?? null, subsetType: targetType });
    if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol' || sy.kind === 'lineAttribute') {
      setSyBreaks(sy.breaks ?? []);
    }
  };

  /** 清除当前目标的符号化（子图层清自己的；整层清整层并解除类型限定） */
  const clearSymbology = () => {
    onApplySymbology?.(null, { subLayerId: selectedSubLayer?.id ?? null, subsetType: targetType });
    setSyMode('single');
    setSyField('');
    setSyBreaks([]);
  };

  // 自定义颜色只允许在单一符号/图表符号下使用；设色方案的颜色由字段/色带决定
  const colorEditable = syMode === 'single' || syMode === 'chart';
  // 当前目标是否已有生效的符号化（应用按钮据此只叠加边框/透明度）
  const hasActiveSymbology = !!targetSymbology && targetSymbology.kind !== 'single';

  const getPresets = () => {
    if (geometryType.startsWith('Point')) return markerPresets;
    if (geometryType === 'LineString') return linePresets;
    return fillPresets;
  };

  /** 点符号编辑器：尺寸/颜色/不透明度/边框/内部填充圆（双圆结构）/形状/旋转角度 */
  const renderMarkerEditor = () => {
    if (currentSymbol.type !== 'marker') return null;
    const symbol = currentSymbol as MarkerSymbol;
    return (
      <div className="space-y-3">
        {/* Size */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">大小 (像素)</label>
          <input
            type="number"
            value={symbol.size}
            onChange={(e) => updateSymbol({ size: parseInt(e.target.value) || 12 })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            min="4"
            max="64"
          />
        </div>

        {/* Color：仅单一符号/图表符号可用；设色方案的颜色由字段/色带决定 */}
        {syMode === 'single' || syMode === 'chart' ? (
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">颜色</label>
            <div className="flex gap-2 items-center">
              <input
                type="color"
                value={symbol.color}
                onChange={(e) => updateSymbol({ color: e.target.value })}
                className="w-10 h-8 rounded cursor-pointer"
              />
              <input
                type="text"
                value={symbol.color}
                onChange={(e) => updateSymbol({ color: e.target.value })}
                className="flex-1 px-2 py-1 bg-surface-container rounded text-xs"
              />
            </div>
          </div>
        ) : (
          <div className="p-2 rounded bg-surface-container-low text-[10px] text-on-surface-variant leading-relaxed">
            颜色由当前「{SY_MODE_LABEL[syMode]}」控制，此处不修改色块颜色。下方边框与透明度可独立调整并应用到当前目标。
          </div>
        )}

        {/* Opacity */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">不透明度</label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={symbol.opacity}
            onChange={(e) => updateSymbol({ opacity: parseFloat(e.target.value) })}
            className="w-full"
          />
          <span className="text-xs text-on-surface-variant">{(symbol.opacity * 100).toFixed(0)}%</span>
        </div>

        {/* Outline */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">边框颜色</label>
            <input
              type="color"
              value={symbol.outlineColor}
              onChange={(e) => updateSymbol({ outlineColor: e.target.value })}
              className="w-full h-8 rounded cursor-pointer"
            />
          </div>
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">边框宽度</label>
            <input
              type="number"
              value={symbol.outlineWidth}
              onChange={(e) => updateSymbol({ outlineWidth: parseInt(e.target.value) || 1 })}
              className="w-full px-2 py-1 bg-surface-container rounded text-sm"
              min="0"
              max="10"
            />
          </div>
        </div>

        {/* Inner circle：双圆结构（内部填充圆） */}
        <div className="border-t border-outline-variant pt-2 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs text-on-surface-variant">内部填充圆</label>
            <button
              onClick={() =>
                updateSymbol({
                  innerSize: symbol.innerSize ? 0 : Math.round(symbol.size * 0.5),
                } as Partial<MarkerSymbol>)
              }
              className={`px-2 py-0.5 rounded text-[10px] transition-colors ${
                symbol.innerSize ? 'bg-primary text-primary-foreground' : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              {symbol.innerSize ? '已启用' : '未启用'}
            </button>
          </div>
          {symbol.innerSize ? (
            <>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">
                  内圆大小 (px，最大 {symbol.size})
                </label>
                <input
                  type="range"
                  min="2"
                  max={symbol.size}
                  step="1"
                  value={symbol.innerSize}
                  onChange={(e) => updateSymbol({ innerSize: parseInt(e.target.value) } as Partial<MarkerSymbol>)}
                  className="w-full"
                />
                <span className="text-xs text-on-surface-variant">{symbol.innerSize}px</span>
              </div>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">内圆颜色</label>
                <div className="flex gap-2 items-center">
                  <input
                    type="color"
                    value={symbol.innerColor || '#ffffff'}
                    onChange={(e) => updateSymbol({ innerColor: e.target.value } as Partial<MarkerSymbol>)}
                    className="w-10 h-8 rounded cursor-pointer"
                  />
                  <input
                    type="text"
                    value={symbol.innerColor || '#ffffff'}
                    onChange={(e) => updateSymbol({ innerColor: e.target.value } as Partial<MarkerSymbol>)}
                    className="flex-1 px-2 py-1 bg-surface-container rounded text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">覆盖关系（层级）</label>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={() => updateSymbol({ innerOnTop: true } as Partial<MarkerSymbol>)}
                    className={`py-1.5 rounded text-xs transition-colors ${
                      symbol.innerOnTop === false ? 'bg-surface-container text-on-surface-variant' : 'bg-primary text-primary-foreground'
                    }`}
                  >
                    内圆在上
                  </button>
                  <button
                    onClick={() => updateSymbol({ innerOnTop: false } as Partial<MarkerSymbol>)}
                    className={`py-1.5 rounded text-xs transition-colors ${
                      symbol.innerOnTop === false ? 'bg-primary text-primary-foreground' : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    内圆在下
                  </button>
                </div>
                <p className="text-[10px] text-on-surface-variant mt-1 leading-relaxed">
                  内圆在上：填充圆覆盖边框圆内部；内圆在下：边框圆覆盖内圆（外圆不透明度 &lt; 100% 时可见）
                </p>
              </div>
            </>
          ) : null}
        </div>

        {/* Shape */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">形状</label>
          <select
            value={symbol.shape}
            onChange={(e) => updateSymbol({ shape: e.target.value as MarkerSymbol['shape'] })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
          >
            <option value="circle">圆形</option>
            <option value="square">方形</option>
            <option value="triangle">三角形</option>
            <option value="star">星形</option>
            <option value="cross">十字</option>
          </select>
        </div>

        {/* Angle */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">旋转角度</label>
          <input
            type="number"
            value={symbol.angle}
            onChange={(e) => updateSymbol({ angle: parseInt(e.target.value) || 0 })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            min="0"
            max="360"
          />
        </div>
      </div>
    );
  };

  /** 线符号编辑器：颜色/线宽/不透明度/线型（实线/虚线/点线）/虚线样式/端点/连接点 */
  const renderLineEditor = () => {
    if (currentSymbol.type !== 'line') return null;
    const symbol = currentSymbol as LineSymbol;
    return (
      <div className="space-y-3">
        {/* Color：仅单一符号可用；按属性变更等设色的颜色由字段/色带决定 */}
        {syMode === 'single' ? (
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">颜色</label>
            <div className="flex gap-2 items-center">
              <input
                type="color"
                value={symbol.color}
                onChange={(e) => updateSymbol({ color: e.target.value })}
                className="w-10 h-8 rounded cursor-pointer"
              />
              <input
                type="text"
                value={symbol.color}
                onChange={(e) => updateSymbol({ color: e.target.value })}
                className="flex-1 px-2 py-1 bg-surface-container rounded text-xs"
              />
            </div>
          </div>
        ) : (
          <div className="p-2 rounded bg-surface-container-low text-[10px] text-on-surface-variant leading-relaxed">
            线颜色由当前「{SY_MODE_LABEL[syMode]}」控制，此处不修改线色。不透明度可独立调整并应用到当前目标。
          </div>
        )}

        {/* Width */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">线宽 (像素)</label>
          <input
            type="number"
            value={symbol.width}
            onChange={(e) => updateSymbol({ width: parseInt(e.target.value) || 1 })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            min="1"
            max="20"
          />
        </div>

        {/* Opacity */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">不透明度</label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={symbol.opacity}
            onChange={(e) => updateSymbol({ opacity: parseFloat(e.target.value) })}
            className="w-full"
          />
          <span className="text-xs text-on-surface-variant">{(symbol.opacity * 100).toFixed(0)}%</span>
        </div>

        {/* Style */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">线型</label>
          <select
            value={symbol.style}
            onChange={(e) => updateSymbol({ style: e.target.value as LineSymbol['style'] })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
          >
            <option value="solid">实线</option>
            <option value="dashed">虚线</option>
            <option value="dotted">点线</option>
          </select>
        </div>

        {/* Dash Array */}
        {symbol.style !== 'solid' && (
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">虚线样式</label>
            <select
              value={symbol.dashArray || '5,5'}
              onChange={(e) => updateSymbol({ dashArray: e.target.value })}
              className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            >
              <option value="10,5">长虚线</option>
              <option value="5,5">中等虚线</option>
              <option value="3,3">短虚线</option>
              <option value="10,5,3,5">点划线</option>
            </select>
          </div>
        )}

        {/* Cap & Join */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">端点</label>
            <select
              value={symbol.cap}
              onChange={(e) => updateSymbol({ cap: e.target.value as LineSymbol['cap'] })}
              className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            >
              <option value="round">圆头</option>
              <option value="butt">平头</option>
              <option value="square">方头</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">连接点</label>
            <select
              value={symbol.join}
              onChange={(e) => updateSymbol({ join: e.target.value as LineSymbol['join'] })}
              className="w-full px-2 py-1 bg-surface-container rounded text-sm"
            >
              <option value="round">圆角</option>
              <option value="bevel">斜角</option>
              <option value="miter">尖角</option>
            </select>
          </div>
        </div>
      </div>
    );
  };

  /** 面符号编辑器：填充颜色/填充不透明度/边框颜色与宽度/边框样式/填充图案 */
  const renderFillEditor = () => {
    if (currentSymbol.type !== 'fill') return null;
    const symbol = currentSymbol as FillSymbol;
    // 色块颜色由设色方案控制时不再允许自定义颜色（仅单一样式与图表符号可改）
    const fillColorLocked = syMode !== 'single' && syMode !== 'chart';
    return (
      <div className="space-y-3">
        {/* Fill Color：仅单一符号/图表符号可用 */}
        {!fillColorLocked ? (
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">填充颜色</label>
            <div className="flex gap-2 items-center">
              <input
                type="color"
                value={symbol.fillColor}
                onChange={(e) => updateSymbol({ fillColor: e.target.value })}
                className="w-10 h-8 rounded cursor-pointer"
              />
              <input
                type="text"
                value={symbol.fillColor}
                onChange={(e) => updateSymbol({ fillColor: e.target.value })}
                className="flex-1 px-2 py-1 bg-surface-container rounded text-xs"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-on-surface">边框与透明度（不影响设色）</div>
            <div className="p-2 rounded bg-surface-container-low text-[10px] text-on-surface-variant leading-relaxed">
              填充颜色由当前「{SY_MODE_LABEL[syMode]}」控制，此处不修改色块颜色。
              下方边框与透明度可独立调整并应用到当前目标。
            </div>
          </div>
        )}

        {/* Fill Opacity */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">填充不透明度</label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={symbol.fillOpacity}
            onChange={(e) => updateSymbol({ fillOpacity: parseFloat(e.target.value) })}
            className="w-full"
            data-guide-anchor="symbol-fill-opacity"
          />
          <span className="text-xs text-on-surface-variant">{(symbol.fillOpacity * 100).toFixed(0)}%</span>
        </div>

        {/* Outline */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">边框颜色</label>
            <input
              type="color"
              value={symbol.outlineColor}
              onChange={(e) => updateSymbol({ outlineColor: e.target.value })}
              className="w-full h-8 rounded cursor-pointer"
            />
          </div>
          <div>
            <label className="text-xs text-on-surface-variant block mb-1">边框宽度</label>
            <input
              type="number"
              value={symbol.outlineWidth}
              onChange={(e) => updateSymbol({ outlineWidth: parseInt(e.target.value) || 1 })}
              className="w-full px-2 py-1 bg-surface-container rounded text-sm"
              min="0"
              max="10"
            />
          </div>
        </div>

        {/* Outline Opacity（与填充透明度分离） */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">描边不透明度</label>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={symbol.outlineOpacity ?? 1}
            onChange={(e) => updateSymbol({ outlineOpacity: parseFloat(e.target.value) })}
            className="w-full"
          />
          <span className="text-xs text-on-surface-variant">{Math.round((symbol.outlineOpacity ?? 1) * 100)}%</span>
        </div>

        {/* Outline Style */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">边框样式</label>
          <select
            value={symbol.outlineStyle}
            onChange={(e) => updateSymbol({ outlineStyle: e.target.value as FillSymbol['outlineStyle'] })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
          >
            <option value="solid">实线</option>
            <option value="dashed">虚线</option>
            <option value="dotted">点线</option>
          </select>
        </div>

        {/* Pattern */}
        <div>
          <label className="text-xs text-on-surface-variant block mb-1">填充图案</label>
          <select
            value={symbol.pattern}
            onChange={(e) => updateSymbol({ pattern: e.target.value as FillSymbol['pattern'] })}
            className="w-full px-2 py-1 bg-surface-container rounded text-sm"
          >
            <option value="solid">纯色填充</option>
            <option value="horizontal">水平线</option>
            <option value="vertical">垂直线</option>
            <option value="diagonal">对角线</option>
            <option value="cross">十字线</option>
          </select>
        </div>
      </div>
    );
  };

  const renderPreview = () => {
    if (currentSymbol.type === 'marker') {
      const s = currentSymbol as MarkerSymbol;
      const innerSize = s.innerSize || 0;
      return (
        <div className="flex items-center justify-center h-20 bg-surface-container rounded">
          {s.icon ? (
            <div
              className="rounded-full bg-surface flex items-center justify-center text-xl border-2"
              style={{ width: 36, height: 36, borderColor: s.outlineColor || s.color }}
            >
              {s.icon}
            </div>
          ) : (
            <div
              className="rounded-full border-2 relative flex items-center justify-center"
              style={{
                width: Math.max(s.size, 12),
                height: Math.max(s.size, 12),
                backgroundColor: s.color,
                opacity: s.opacity,
                borderColor: s.outlineColor,
                borderWidth: s.outlineWidth,
                transform: `rotate(${s.angle}deg)`,
              }}
            >
              {innerSize > 0 && (
                <div
                  className="rounded-full"
                  style={{
                    width: innerSize,
                    height: innerSize,
                    backgroundColor: s.innerColor || '#ffffff',
                    zIndex: s.innerOnTop === false ? -1 : 1,
                  }}
                />
              )}
            </div>
          )}
        </div>
      );
    }
    if (currentSymbol.type === 'line') {
      const s = currentSymbol as LineSymbol;
      return (
        <div className="flex items-center justify-center h-20 bg-surface-container rounded">
          <div
            className="w-full h-4 mx-4"
            style={{
              backgroundColor: s.color,
              opacity: s.opacity,
              borderTopWidth: s.width,
              borderTopStyle: s.style === 'dashed' ? 'dashed' : s.style === 'dotted' ? 'dotted' : 'solid',
              borderTopColor: s.color,
            }}
          />
        </div>
      );
    }
    // fill
    const s = currentSymbol as FillSymbol;
    return (
      <div className="flex items-center justify-center h-20 bg-surface-container rounded">
        <div
          className="w-16 h-12 rounded"
          style={{
            backgroundColor: s.fillColor,
            opacity: s.fillOpacity,
            border: `${s.outlineWidth}px ${s.outlineStyle === 'dashed' ? 'dashed' : 'solid'} ${s.outlineColor}`,
          }}
        />
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-surface text-on-surface" data-guide-anchor="symbol-editor">
      {/* Header */}
      <div className="p-3 border-b border-outline-variant flex items-center justify-between">
        <h2 className="text-sm font-semibold">符号系统</h2>
        <button
          onClick={onClose}
          data-case-guide="symbol-close"
          className="text-on-surface-variant hover:text-on-surface"
        >
          ×
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Target selector：面板内直接选择编辑整个图层或某个子图层 */}
        {symbolTargets && symbolTargets.length > 0 && onSelectTarget && (
          <div>
            <h3 className="text-xs font-semibold text-on-surface-variant mb-2">选择编辑目标</h3>
            <select
              data-case-guide="symbol-target-select"
              value={
                activeTargetSubLayerId && activeTargetLayerId
                  ? `${activeTargetLayerId}:${activeTargetSubLayerId}`
                  : activeTargetLayerId || ''
              }
              onChange={(e) => {
                const [layerId, subId] = e.target.value.split(':');
                onSelectTarget(layerId, subId || null);
              }}
              className="w-full px-2 py-1.5 bg-surface-container rounded text-xs"
            >
              {symbolTargets.map((t) => (
                <optgroup key={t.layerId} label={t.layerName}>
                  <option value={t.layerId}>整个图层 - {t.layerName}</option>
                  {t.subLayers.map((s) => (
                    <option key={s.id} value={`${t.layerId}:${s.id}`}>
                      {s.name}（{s.type === 'point' ? '点' : s.type === 'line' ? '线' : '面'}）
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}

        {/* Target info：明确当前目标的类型与作用域 */}
        <div className="text-xs text-on-surface-variant bg-surface-container p-2 rounded space-y-2">
          <div>
            {selectedSubLayer ? (
              <span>
                正在编辑子图层 "{selectedSubLayer.name}"（{SUBSET_LABEL[targetType]}）
              </span>
            ) : selectedFeatureInLayer ? (
              <span>
                正在编辑选中要素的符号（{SUBSET_LABEL[targetType]}，优先级最高）
              </span>
            ) : selectedLayer ? (
              <span>
                正在编辑图层 "{selectedLayer.name}"（{SUBSET_LABEL[targetType]}
                {layerTypes.size > 1 ? ' · 混合图层按所选类型生效' : ''}）
              </span>
            ) : (
              <span>请先选择要素、子图层或图层</span>
            )}
          </div>
          {selectedLayer && layerTypes.size > 1 && !selectedSubLayer && (
            <div>
              <label className="text-[10px] block mb-1">
                要素类型（当前图层含 {layerTypes.size} 种类型，符号化只作用于所选类型）
              </label>
              <select
                value={targetType}
                onChange={(e) => setTypeOverride(e.target.value as SubsetType)}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
              >
                {([...layerTypes] as SubsetType[]).map((t) => (
                  <option key={t} value={t}>{SUBSET_LABEL[t]}</option>
                ))}
              </select>
            </div>
          )}
          {selectedSubLayer && (
            <div className="text-[10px] leading-relaxed">
              符号化只作用于该子图层，图层内其他类型要素不受影响。
            </div>
          )}
        </div>

        {/* 图层符号化：严格按当前目标的要素类型提供选项 */}
        {canSymbology && (
          <div>
            <h3 className="text-xs font-semibold text-on-surface-variant mb-2">
              图层符号化（
              {selectedSubLayer
                ? `子图层：${selectedSubLayer.name}`
                : layerTypes.size > 1
                  ? `${SUBSET_LABEL[targetType]}（整层所选类型）`
                  : '整层'}
              ）
            </h3>
            <div className="space-y-2 bg-surface-container p-2 rounded" data-guide-anchor="symbology-controls">
              <select
                value={syMode}
                onChange={(e) => {
                  const v = e.target.value as SyMode;
                  setSyMode(v);
                  setSyBreaks([]);
                  if (v === 'single') {
                    clearSymbology();
                    setSyField('');
                    return;
                  }
                  const numericMode =
                    v === 'graduated' || v === 'graduatedSymbol' || v === 'proportional' || v === 'dotDensity';
                  if (v === 'heatmap') {
                    setHeatField('');
                  } else if (v === 'lineAttribute') {
                    // 优先数值字段（分级改线宽），其次唯一值最少的文本字段
                    setSyField(syFields.numeric[0] || lineCategoryField || syFields.all[0] || '');
                    setSySizeMin(1);
                    setSySizeMax(8);
                  } else {
                    setSyField(numericMode ? syFields.numeric[0] || '' : syFields.all[0] || '');
                  }
                  if (v === 'chart' && chartFields.length === 0) setChartFields(syFields.numeric.slice(0, 3));
                }}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
                data-guide-anchor="symbology-mode"
              >
                {symbologyModes.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>

              {syMode !== 'single' && (
                <>
                  {syMode === 'heatmap' && (
                    <select
                      value={heatField}
                      onChange={(e) => setHeatField(e.target.value)}
                      className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
                    >
                      <option value="">权重字段：等权（可选）</option>
                      {syFields.numeric.map((f) => <option key={f} value={f}>{f}</option>)}
                    </select>
                  )}
                  {syMode !== 'chart' && syMode !== 'composite' && syMode !== 'heatmap' && (
                    <select
                      value={syField}
                      onChange={(e) => setSyField(e.target.value)}
                      className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
                      data-guide-anchor="symbology-field"
                    >
                      <option value="">
                        {syMode === 'categorized' || syMode === 'lineAttribute'
                          ? '选择字段…'
                          : '选择数值字段…'}
                      </option>
                      {(syMode === 'categorized' || syMode === 'lineAttribute'
                        ? syFields.all
                        : syFields.numeric
                      ).map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  )}

                  {(syMode === 'graduated' || syMode === 'graduatedSymbol') && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={syMethod}
                          onChange={(e) => setSyMethod(e.target.value as BreakMethod)}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                          data-guide-anchor="symbology-method"
                        >
                          <option value="jenks">Jenks 自然断点</option>
                          <option value="equal">等间距</option>
                          <option value="quantile">分位数</option>
                          {syMethod === 'manual' && <option value="manual">手工断点</option>}
                        </select>
                        <select
                          value={syK}
                          onChange={(e) => { setSyK(parseInt(e.target.value, 10)); setSyBreaks([]); }}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                          data-guide-anchor="symbology-classes"
                        >
                          {[2, 3, 4, 5, 6, 7, 8, 9].map((k) => (
                            <option key={k} value={k}>{k} 级</option>
                          ))}
                        </select>
                      </div>
                      {syMode === 'graduated' && (
                        <select
                          value={syRamp}
                          onChange={(e) => setSyRamp(e.target.value)}
                          className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
                          title="分级色带（地图与图例同源）"
                          data-guide-anchor="symbology-ramp"
                        >
                          {CONTINUOUS_RAMPS.map((r) => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      )}
                      {syBreaks.length > 0 && (
                        <div data-guide-anchor="symbology-breaks">
                          <div className="text-[10px] text-on-surface-variant mb-1">
                            断点（可改，失焦后按手工断点重新分级）
                          </div>
                          <div className="grid grid-cols-2 gap-1">
                            {syBreaks.map((b, i) => (
                              <input
                                key={i}
                                type="number"
                                value={b}
                                onChange={(e) => {
                                  const next = [...syBreaks];
                                  next[i] = Number(e.target.value);
                                  setSyBreaks(next);
                                }}
                                onBlur={() => applySymbology('manual', syBreaks)}
                                onKeyDown={(e) => { if (e.key === 'Enter') applySymbology('manual', syBreaks); }}
                                className="px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {(syMode === 'graduatedSymbol' || syMode === 'proportional') && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[10px] text-on-surface-variant">最小尺寸</div>
                        <input
                          type="number" value={sySizeMin} min={1} max={64}
                          onChange={(e) => setSySizeMin(Number(e.target.value) || 1)}
                          className="w-full px-1 py-0.5 bg-surface-container-high rounded text-xs"
                        />
                      </div>
                      <div>
                        <div className="text-[10px] text-on-surface-variant">最大尺寸</div>
                        <input
                          type="number" value={sySizeMax} min={2} max={96}
                          onChange={(e) => setSySizeMax(Number(e.target.value) || 2)}
                          className="w-full px-1 py-0.5 bg-surface-container-high rounded text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {syMode === 'categorized' && targetType !== 'line' && (
                    <div className="border-t border-outline-variant pt-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-on-surface-variant">未分类颜色</span>
                        <button
                          onClick={() => setUseUnclassified((v) => !v)}
                          className={`px-2 py-0.5 rounded text-[10px] transition-colors ${
                            useUnclassified
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-surface-container-high text-on-surface-variant'
                          }`}
                        >
                          {useUnclassified ? '已启用' : '未启用'}
                        </button>
                      </div>
                      {useUnclassified && (
                        <input
                          type="color"
                          value={unclassifiedColor}
                          onChange={(e) => setUnclassifiedColor(e.target.value)}
                          className="w-full h-7 rounded cursor-pointer"
                        />
                      )}
                      <p className="text-[10px] text-on-surface-variant leading-relaxed">
                        字段为空或值不在分类结果中的要素使用该颜色（点/面可用）。
                      </p>
                    </div>
                  )}

                  {syMode === 'lineAttribute' && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={syMethod}
                          onChange={(e) => setSyMethod(e.target.value as BreakMethod)}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                        >
                          <option value="jenks">Jenks 自然断点</option>
                          <option value="equal">等间距</option>
                          <option value="quantile">分位数</option>
                        </select>
                        <select
                          value={syK}
                          onChange={(e) => { setSyK(parseInt(e.target.value, 10)); setSyBreaks([]); }}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                        >
                          {[2, 3, 4, 5, 6, 7, 8, 9].map((k) => (
                            <option key={k} value={k}>{k} 级</option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="text-[10px] text-on-surface-variant">最小线宽</div>
                          <input
                            type="number" value={sySizeMin} min={1} max={20}
                            onChange={(e) => setSySizeMin(Number(e.target.value) || 1)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-xs"
                          />
                        </div>
                        <div>
                          <div className="text-[10px] text-on-surface-variant">最大线宽</div>
                          <input
                            type="number" value={sySizeMax} min={1} max={30}
                            onChange={(e) => setSySizeMax(Number(e.target.value) || 2)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-xs"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-on-surface-variant leading-relaxed">
                        数值字段按所选分级方法改变线宽；文本字段按唯一值顺序递增线宽，颜色沿用底符号。
                      </p>
                    </div>
                  )}

                  {syMode === 'heatmap' && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-3 gap-1">
                        <div>
                          <div className="text-[10px] text-on-surface-variant">半径</div>
                          <input
                            type="number" value={heatRadius} min={4} max={80}
                            onChange={(e) => setHeatRadius(Number(e.target.value) || 24)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                        <div>
                          <div className="text-[10px] text-on-surface-variant">模糊</div>
                          <input
                            type="number" value={heatBlur} min={0} max={40}
                            onChange={(e) => setHeatBlur(Number(e.target.value) || 0)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                        <div>
                          <div className="text-[10px] text-on-surface-variant">强度</div>
                          <input
                            type="number" value={heatMaxIntensity} min={0.2} max={10} step={0.2}
                            onChange={(e) => setHeatMaxIntensity(Number(e.target.value) || 1)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-on-surface-variant mb-1">
                          整体不透明度 {(heatOpacity * 100).toFixed(0)}%
                        </div>
                        <input
                          type="range" min={0.1} max={1} step={0.05} value={heatOpacity}
                          onChange={(e) => setHeatOpacity(parseFloat(e.target.value))}
                          className="w-full"
                        />
                      </div>
                      <select
                        value={heatGradient}
                        onChange={(e) => setHeatGradient(e.target.value)}
                        className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
                      >
                        {Object.entries(HEATMAP_GRADIENTS).map(([id, g]) => (
                          <option key={id} value={id}>{g.name}</option>
                        ))}
                      </select>
                      <p className="text-[10px] text-on-surface-variant leading-relaxed">
                        点几何不逐个绘制，由 Canvas 热力层按点密度与权重渲染；权重字段为空时等权。
                      </p>
                    </div>
                  )}

                  {syMode === 'dotDensity' && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-3 gap-1">
                        <div>
                          <div className="text-[10px] text-on-surface-variant">每点代表</div>
                          <input
                            type="number" value={dotValue} min={0.001}
                            onChange={(e) => setDotValue(Number(e.target.value) || 1)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                        <div>
                          <div className="text-[10px] text-on-surface-variant">点大小</div>
                          <input
                            type="number" value={dotSize} min={1} max={10}
                            onChange={(e) => setDotSize(Number(e.target.value) || 1)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                        <div>
                          <div className="text-[10px] text-on-surface-variant">单要素上限</div>
                          <input
                            type="number" value={dotMax} min={10} max={2000}
                            onChange={(e) => setDotMax(Number(e.target.value) || 300)}
                            className="w-full px-1 py-0.5 bg-surface-container-high rounded text-[10px]"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-on-surface-variant shrink-0">点颜色</span>
                        <input
                          type="color"
                          value={dotColor}
                          onChange={(e) => setDotColor(e.target.value)}
                          className="w-8 h-6 rounded cursor-pointer"
                        />
                        <input
                          type="text"
                          value={dotColor}
                          onChange={(e) => setDotColor(e.target.value)}
                          className="flex-1 px-2 py-0.5 bg-surface-container-high rounded text-[10px]"
                        />
                      </div>
                    </div>
                  )}

                  {syMode === 'chart' && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={chartType}
                          onChange={(e) => setChartType(e.target.value as 'pie' | 'bar')}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                        >
                          <option value="pie">饼图</option>
                          <option value="bar">柱状图</option>
                        </select>
                        <input
                          type="number" value={chartSize} min={12} max={96}
                          onChange={(e) => setChartSize(Number(e.target.value) || 32)}
                          className="px-2 py-1 bg-surface-container-high rounded text-xs"
                          title="符号尺寸 px"
                        />
                      </div>
                      <div className="text-[10px] text-on-surface-variant">数值字段（多选）</div>
                      <div className="grid grid-cols-2 gap-1 max-h-24 overflow-auto">
                        {syFields.numeric.map((f) => (
                          <label key={f} className="flex items-center gap-1 text-[10px] truncate">
                            <input
                              type="checkbox"
                              checked={chartFields.includes(f)}
                              onChange={() =>
                                setChartFields((prev) =>
                                  prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f],
                                )
                              }
                            />
                            <span className="truncate">{f}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {syMode === 'composite' && (
                    <div className="space-y-1">
                      {(compositeLayers.length ? compositeLayers : defaultCompositeLayers(currentSymbol)).map((cl, i, arr) => (
                        <div key={cl.id} className="bg-surface-container-high rounded p-1 space-y-1">
                          <div className="flex items-center justify-between text-[10px]">
                            <span>符号层 {i + 1}（{cl.symbol.type}）</span>
                            {arr.length > 1 && (
                              <button
                                onClick={() => {
                                  const base = compositeLayers.length ? compositeLayers : defaultCompositeLayers(currentSymbol);
                                  setCompositeLayers(base.filter((_, j) => j !== i));
                                }}
                                className="text-[10px] text-red-500"
                              >
                                删除
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1">
                            <select
                              value={cl.sizeField || ''}
                              onChange={(e) => {
                                const base = compositeLayers.length ? compositeLayers : defaultCompositeLayers(currentSymbol);
                                setCompositeLayers(base.map((x, j) =>
                                  j === i ? { ...x, sizeField: e.target.value || undefined } : x,
                                ));
                              }}
                              className="px-1 py-0.5 bg-surface-container rounded text-[10px]"
                            >
                              <option value="">不按字段改尺寸</option>
                              {syFields.numeric.map((f) => <option key={f} value={f}>{f}</option>)}
                            </select>
                            <select
                              value={cl.colorField || ''}
                              onChange={(e) => {
                                const base = compositeLayers.length ? compositeLayers : defaultCompositeLayers(currentSymbol);
                                setCompositeLayers(base.map((x, j) =>
                                  j === i ? { ...x, colorField: e.target.value || undefined } : x,
                                ));
                              }}
                              className="px-1 py-0.5 bg-surface-container rounded text-[10px]"
                            >
                              <option value="">不按字段改颜色</option>
                              {syFields.numeric.map((f) => <option key={f} value={f}>{f}</option>)}
                            </select>
                          </div>
                        </div>
                      ))}
                      <div className="flex gap-1">
                        <button
                          onClick={() => {
                            const base = compositeLayers.length ? compositeLayers : defaultCompositeLayers(currentSymbol);
                            setCompositeLayers([
                              ...base,
                              { id: `layer-${Date.now()}`, symbol: { ...currentSymbol } as Symbol },
                            ]);
                          }}
                          className="flex-1 py-1 bg-surface-container-high rounded text-[10px]"
                        >
                          添加当前符号为层
                        </button>
                        <button
                          onClick={() => setCompositeLayers(defaultCompositeLayers(currentSymbol))}
                          className="px-2 py-1 bg-surface-container-high rounded text-[10px]"
                        >
                          重置
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={() => applySymbology()}
                      disabled={
                        syMode !== 'chart' &&
                        syMode !== 'composite' &&
                        syMode !== 'heatmap' &&
                        !syField
                      }
                      className="flex-1 py-1.5 bg-primary text-primary-foreground rounded text-xs disabled:opacity-40"
                      data-guide-anchor="symbology-apply"
                    >
                      生成并应用到{selectedSubLayer ? '当前子图层' : '当前类型'}
                    </button>
                    <button
                      onClick={clearSymbology}
                      className="px-2 py-1.5 bg-surface-container-high rounded text-xs"
                    >
                      清除
                    </button>
                  </div>
                  <p className="text-[10px] text-on-surface-variant leading-tight">
                    符号化只作用于当前编辑目标（{selectedSubLayer?.name ?? SUBSET_LABEL[targetType]}）。当前符号作为底符号；分级色彩按色带着色，分级符号/比例符号改尺寸，点密度按数值撒点，热点图按点密度绘制表面，线要素按属性变更线宽，唯一值符号可为未分类值指定颜色。图例按符号类型展开，地图与图例同源。
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* Presets：设色方案下隐藏，避免填充色覆盖分类/分级颜色 */}
        {colorEditable && (
        <div>
          <h3 className="text-xs font-semibold text-on-surface-variant mb-2">预设样式</h3>
          <div className="grid grid-cols-3 gap-1">
            {getPresets().map((preset, idx) => (
              <button
                key={idx}
                onClick={() => {
                  setCurrentSymbol(preset.symbol);
                  diagnosisBus.emit({
                    projectId: 'project-1',
                    action: 'SYMBOL_PRESET_APPLY',
                    target: 'symbol_editor',
                    parameters: { presetName: preset.name },
                    metadata: { source: 'user' },
                  });
                }}
                className="p-2 bg-surface-container rounded text-xs hover:bg-surface-container-high transition-colors"
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>
        )}

        {/* Icon presets：点要素多样图标（POI emoji） */}
        {geometryType.startsWith('Point') && (
          <div>
            <h3 className="text-xs font-semibold text-on-surface-variant mb-2">图标样式</h3>
            <div className="grid grid-cols-6 gap-1">
              <button
                onClick={() => updateSymbol({ icon: '' } as Partial<MarkerSymbol>)}
                title="无图标（普通圆点）"
                className={`h-8 rounded text-xs transition-colors ${
                  !(currentSymbol as MarkerSymbol).icon
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface-container hover:bg-surface-container-high'
                }`}
              >
                无
              </button>
              {POINT_STYLE_LIBRARY.filter((st) => st.id !== 'default').map((st) => (
                <button
                  key={st.id}
                  title={st.name}
                  onClick={() => updateSymbol({ icon: st.emoji } as Partial<MarkerSymbol>)}
                  className={`h-8 rounded text-base leading-none transition-colors ${
                    (currentSymbol as MarkerSymbol).icon === st.emoji
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-container hover:bg-surface-container-high'
                  }`}
                >
                  {st.emoji}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Editor */}
        <div>
          <h3 className="text-xs font-semibold text-on-surface-variant mb-2">自定义设置</h3>
          {geometryType.startsWith('Point') && renderMarkerEditor()}
          {geometryType === 'LineString' && renderLineEditor()}
          {geometryType === 'Polygon' && renderFillEditor()}
        </div>

        {/* Preview */}
        <div>
          <h3 className="text-xs font-semibold text-on-surface-variant mb-2">预览</h3>
          {renderPreview()}
        </div>
      </div>

      {/* Actions */}
      <div className="p-3 border-t border-outline-variant space-y-2">
        {selectedSubLayer && onApplyToSubLayer && (
          <button
            onClick={() => onApplyToSubLayer(currentSymbol)}
            className="w-full py-2 bg-warning rounded text-sm text-primary-foreground hover:bg-warning/90"
          >
            {hasActiveSymbology
              ? `应用边框/透明度到子图层 "${selectedSubLayer.name}"`
              : `应用到子图层 "${selectedSubLayer.name}"`}
          </button>
        )}
        <button
          onClick={() => {
            const fid = selectedFeatureInLayer?.properties?.id;
            if (fid !== undefined) {
              onApplyToFeature(String(fid), currentSymbol);
            }
          }}
          disabled={!selectedFeatureInLayer?.properties?.id || selectedFeatureType !== targetType}
          className="w-full py-2 bg-primary rounded text-sm text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {selectedFeatureInLayer && selectedFeatureType !== targetType
            ? '应用到选中要素（类型不匹配）'
            : '应用到选中要素'}
        </button>
        <button
          onClick={() => {
            if (selectedLayer) {
              onApplyToLayer(currentSymbol, { subsetType: targetType });
            }
          }}
          disabled={!selectedLayer}
          data-case-guide="symbol-apply-layer"
          className="w-full py-2 bg-success rounded text-sm text-primary-foreground hover:bg-success/90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasActiveSymbology ? '应用边框/透明度到当前类型' : '应用到整个图层'}
        </button>
        <p className="text-[10px] text-on-surface-variant leading-relaxed">
          {hasActiveSymbology
            ? `当前「${SY_MODE_LABEL[targetSymbology!.kind]}」保持不变，按钮只应用边框与透明度；色块颜色仍由字段/色带决定。`
            : `提示：要素级符号 > 子图层符号化 > 子图层符号 > 图层符号化 > 图层符号。${
                layerTypes.size > 1 && !selectedSubLayer
                  ? ` 当前图层含多种要素类型："应用到整个图层"会作用于全部类型；若只想修改${SUBSET_LABEL[targetType]}，请选择对应子图层或使用上方符号化。`
                  : ' "应用到整个图层"不会覆盖子图层与要素的自定义符号。'
              }`}
        </p>
      </div>
    </div>
  );
}
