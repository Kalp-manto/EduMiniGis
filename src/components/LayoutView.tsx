/**
 * 布局视图（Layout View）- GIS 制图模式
 * 全屏制图界面：纸张画布 + 地图框（复用现有 Leaflet 实例，DOM 迁移）+
 * 指北针/比例尺/图例/经纬网/标题 等制图元素，支持打印与 PNG 导出
 */
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import L from 'leaflet';
import html2canvas from 'html2canvas';
import type { Layer, Symbology } from '../types';
import { getSymbolForGeometry } from '../types';
import { diagnosisBus, createThrottledEmit } from '../utils/diagnosisEventBus';
import type { DiagnosisAction } from '../types/diagnosis';
import { NorthArrow, NORTH_ARROW_STYLES, type NorthArrowStyle } from './layout/NorthArrow';
import { ScaleBar, SCALE_BAR_STYLES, SCALE_BAR_UNITS, type ScaleBarStyle, type ScaleBarUnit } from './layout/ScaleBar';
import { Legend, listLegendItems, DEFAULT_LEGEND_STYLE, type LegendStyle } from './layout/Legend';
import {
  AttributeChart,
  type ChartKind,
  type ChartLegendOrientation,
  type ChartBarDirection,
} from './layout/AttributeChart';
import { buildCategorizedSymbology, layerFieldNames } from '../utils/symbols';
import { buildChartData, formatCompactNumber } from '../utils/chartData';
import { CATEGORY_PALETTES } from '../utils/raster/colorRamps';
import {
  buildGrid,
  pickGraticuleStep,
  formatGridLabel,
  GRATICULE_STEPS,
  DEFAULT_GRID_STYLE,
  type GraticuleData,
  type GridStyle,
  type GridMode,
  type GridLabelFormat,
} from '../utils/graticule';
import { describeCrs, listProjectedCrs } from '../utils/spatial/crsRegistry';
import {
  LAYOUT_CONFIG_KEY,
  NO_DATA_LEGEND_PRESET,
  LEGEND_COLOR_OPTIONS,
  createLegendCustomEntry,
  normalizeLegendCustomEntries,
  type LegendCustomEntry,
} from '../utils/legendCustom';
import { TabletExportButton, type TabletExportBundle } from '../tabletBridge/TabletExportButton';
import { ThemedIcon } from '../ui/FlatIcon';
import { buildMapPayload, fileStamp } from '../tabletBridge/payload';
import { InsetMap } from './layout/InsetMap';

type CornerPos = 'tl' | 'tr' | 'bl' | 'br';
type FrameBorder = 'none' | 'thin' | 'thick' | 'double';

interface LayoutViewProps {
  layers: Layer[];
  /** 当前 Leaflet 地图实例（由 App 下传） */
  map: L.Map | null;
  onClose: () => void;
  /** 地图容器迁入/迁出布局地图框（App 同步给 MapComponent 以重算尺寸） */
  onLayoutModeChange: (on: boolean) => void;
  /** 框选缩放（放大镜）开关状态（与顶部菜单栏共用） */
  boxZoomOn: boolean;
  onToggleBoxZoom: (v: boolean) => void;
  /** 把分类符号化应用到指定图层（图例/图表/地图共用一套分类色） */
  onApplySymbology?: (layerId: string, symbology: Symbology | null) => void;
  /** 附图地图沿用当前底图 */
  basemapId?: string;
  basemapVisible?: boolean;
  tiandituToken?: string;
}

const CORNER_STYLES: Record<CornerPos, React.CSSProperties> = {
  tl: { top: 8, left: 8 },
  tr: { top: 8, right: 8 },
  bl: { bottom: 8, left: 8 },
  br: { bottom: 8, right: 8 },
};

const FRAME_BORDERS: Record<FrameBorder, string> = {
  none: 'none',
  thin: '1px solid #444',
  thick: '3px solid #222',
  double: '4px double #222',
};

/** 纸张预设（mm，纵向基准）。A4 = 210×297，横向时自动交换宽高 */
const PAPER_PRESETS: Array<{ id: string; name: string; w: number; h: number }> = [
  { id: 'A4', name: 'A4（210×297 mm）', w: 210, h: 297 },
  { id: 'A3', name: 'A3（297×420 mm）', w: 297, h: 420 },
  { id: 'A2', name: 'A2（420×594 mm）', w: 420, h: 594 },
  { id: 'A1', name: 'A1（594×841 mm）', w: 594, h: 841 },
  { id: 'A0', name: 'A0（841×1189 mm）', w: 841, h: 1189 },
  { id: 'Letter', name: 'Letter（216×279 mm）', w: 216, h: 279 },
  { id: 'Legal', name: 'Legal（216×356 mm）', w: 216, h: 356 },
];
const MM_TO_PX = 96 / 25.4;

/** 主刻度之间插入的次刻度数量（经纬网边缘标尺） */
const RULER_MINOR_DIVISIONS = 4;

function subdividePositions(positions: number[]): number[] {
  const sorted = [...positions].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    const gap = b - a;
    if (!Number.isFinite(gap) || gap < 16) continue;
    for (let k = 1; k <= RULER_MINOR_DIVISIONS; k += 1) {
      out.push(a + (gap * k) / (RULER_MINOR_DIVISIONS + 1));
    }
  }
  return out;
}

const SECTION_LABEL: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: '#333', margin: '10px 0 6px' };

/** 布局自由拖拽位置（相对地图框的百分比，随纸张/地图框尺寸自适应） */
export interface FreePos { x: number; y: number }

/** 布局配置持久化结构：布局内所有可编辑要素的落点（localStorage，单份） */
export interface LayoutConfig {
  titleEnabled?: boolean;
  titleText?: string;
  orientation?: 'landscape' | 'portrait';
  frameBorder?: FrameBorder;
  frameSize?: { w: number; h: number } | null;
  paperPreset?: string;
  /** 纸张宽高（mm，纵向基准；横向时自动交换） */
  paperWidth?: number;
  paperHeight?: number;
  /** 页面缩放百分比；0 = 适应窗口 */
  paperZoom?: number;
  northEnabled?: boolean;
  northStyle?: NorthArrowStyle;
  northPos?: CornerPos;
  scaleEnabled?: boolean;
  scaleStyle?: ScaleBarStyle;
  scalePos?: CornerPos;
  scaleFree?: FreePos | null;
  scaleWidth?: number;
  scaleSegments?: number;
  scaleColor?: string;
  scaleFontSize?: number;
  scaleUnit?: ScaleBarUnit;
  scaleBarHeight?: number;
  scaleTextOverrides?: Record<string, string>;
  legendEnabled?: boolean;
  legendPos?: CornerPos;
  legendFree?: FreePos | null;
  legendStyle?: LegendStyle;
  legendItemKeys?: string[];
  legendTitle?: string;
  legendSize?: { w: number; h: number } | null;
  legendTextOverrides?: Record<string, string>;
  /** 手动新增的图例条目（文字/符号/说明），随布局配置与工程文件持久化 */
  legendCustomEntries?: LegendCustomEntry[];
  // 属性图表（布局要素）
  chartEnabled?: boolean;
  chartLayerId?: string;
  chartKind?: ChartKind;
  chartLabelField?: string;
  /** 多数值字段（分组柱状图）；空数组 = 按记录计数 */
  chartValueFields?: string[];
  /** 旧版单数值字段，仅用于读取兼容 */
  chartValueField?: string;
  chartTitle?: string;
  chartWidth?: number;
  chartHeight?: number;
  chartFree?: FreePos | null;
  chartShowLegend?: boolean;
  chartBackground?: string;
  chartBorderColor?: string;
  chartLegendOrientation?: ChartLegendOrientation;
  chartBarDirection?: ChartBarDirection;
  chartPalette?: string;
  /** 不参与统计的分类键 */
  chartHiddenCategories?: string[];
  chartTextOverrides?: Record<string, string>;
  gratEnabled?: boolean;
  gratStep?: number;
  gratLabels?: boolean;
  gratRuler?: boolean;
  gratStyle?: GridStyle;
  gratMode?: GridMode;
  gratCrs?: string;
}

function readLayoutConfig(): LayoutConfig {
  try {
    const raw = localStorage.getItem(LAYOUT_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as LayoutConfig) : {};
  } catch {
    return {};
  }
}

function persistLayoutConfig(cfg: LayoutConfig): void {
  try {
    localStorage.setItem(LAYOUT_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // 隐私模式/配额不足：静默失败，不影响布局使用
  }
}

/** 小窗口独立存储键：与主布局配置分离，主窗口编辑不会覆盖小窗口内容 */
const LAYOUT_MINI_WINDOW_KEY = 'minigis:layout-mini-window-v1';

interface LayoutMiniWindowConfig {
  enabled: boolean;
  title: string;
  /** 附图中心 [lat, lng] */
  center: [number, number];
  /** 附图缩放级别 */
  zoom: number;
  /** null = 跟随图层自身 visible；数组 = 小窗口独立勾选的图层 id */
  visibleLayerIds: string[] | null;
  /** 相对纸张的百分比位置 */
  free: FreePos | null;
  width: number;
  height: number;
}

const DEFAULT_MINI_WINDOW: LayoutMiniWindowConfig = {
  enabled: false,
  title: '附图',
  center: [30.25, 119.72],
  zoom: 8,
  visibleLayerIds: null,
  free: { x: 58, y: 58 },
  width: 280,
  height: 200,
};

function readMiniWindowConfig(fallback?: { center: [number, number]; zoom: number }): LayoutMiniWindowConfig {
  const baseCenter = fallback?.center ?? DEFAULT_MINI_WINDOW.center;
  const baseZoom = fallback?.zoom ?? DEFAULT_MINI_WINDOW.zoom;
  try {
    const raw = localStorage.getItem(LAYOUT_MINI_WINDOW_KEY);
    if (!raw) return { ...DEFAULT_MINI_WINDOW, center: [...baseCenter] as [number, number], zoom: baseZoom };
    const obj = JSON.parse(raw) as Partial<LayoutMiniWindowConfig>;
    const readString = (v: unknown, fallbackValue: string): string => (typeof v === 'string' ? v : fallbackValue);
    const readNumber = (v: unknown, fallbackValue: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? v : fallbackValue;
    const free = obj.free;
    const rawCenter = obj.center;
    const center: [number, number] =
      Array.isArray(rawCenter) &&
      rawCenter.length === 2 &&
      Number.isFinite(rawCenter[0]) &&
      Number.isFinite(rawCenter[1])
        ? [rawCenter[0], rawCenter[1]]
        : ([...baseCenter] as [number, number]);
    const visibleLayerIds = Array.isArray(obj.visibleLayerIds)
      ? obj.visibleLayerIds.filter((id): id is string => typeof id === 'string')
      : null;
    return {
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_MINI_WINDOW.enabled,
      title: readString(obj.title, DEFAULT_MINI_WINDOW.title),
      center,
      zoom: readNumber(obj.zoom, baseZoom),
      visibleLayerIds,
      free:
        free && typeof free === 'object' && Number.isFinite((free as FreePos).x) && Number.isFinite((free as FreePos).y)
          ? { x: (free as FreePos).x, y: (free as FreePos).y }
          : DEFAULT_MINI_WINDOW.free,
      width: readNumber(obj.width, DEFAULT_MINI_WINDOW.width),
      height: readNumber(obj.height, DEFAULT_MINI_WINDOW.height),
    };
  } catch {
    return { ...DEFAULT_MINI_WINDOW, center: [...baseCenter] as [number, number], zoom: baseZoom };
  }
}

function persistMiniWindowConfig(cfg: LayoutMiniWindowConfig): void {
  try {
    localStorage.setItem(LAYOUT_MINI_WINDOW_KEY, JSON.stringify(cfg));
  } catch {
    // 隐私模式/配额不足：静默失败，不影响布局使用
  }
}

export default function LayoutView({
  layers,
  map,
  onClose,
  onLayoutModeChange,
  boxZoomOn,
  onToggleBoxZoom,
  onApplySymbology,
  basemapId,
  basemapVisible,
  tiandituToken,
}: LayoutViewProps) {
  const paperRef = useRef<HTMLDivElement>(null);
  const mapSlotRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const mapHostRef = useRef<{ node: HTMLElement; parent: HTMLElement } | null>(null);
  const graticuleLayerRef = useRef<L.LayerGroup | null>(null);

  // 读取一次持久化配置（布局内的制图设置退出后仍然保留）
  const saved = useMemo(readLayoutConfig, []);
  // 小窗口独立配置：使用单独的存储键，不进入主布局配置
  const [miniWindow, setMiniWindow] = useState<LayoutMiniWindowConfig>(() =>
    readMiniWindowConfig(
      map
        ? { center: [map.getCenter().lat, map.getCenter().lng] as [number, number], zoom: map.getZoom() }
        : undefined,
    ),
  );
  const [miniWindowEditorOpen, setMiniWindowEditorOpen] = useState(false);
  const [miniWindowDraft, setMiniWindowDraft] = useState<LayoutMiniWindowConfig>(() => miniWindow);
  const miniWindowDragRef = useRef<{ startX: number; startY: number; left: number; top: number } | null>(null);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number } | null>(saved.frameSize ?? null);
  const resizeRef = useRef<{ axis: 'w' | 'h' | 'wh'; startX: number; startY: number; w: number; h: number } | null>(null);

  // 纸张尺寸：预设 + 自定义宽高（mm），缩放百分比；0 = 适应窗口
  const [paperPreset, setPaperPreset] = useState(saved.paperPreset ?? 'A4');
  const [paperWidth, setPaperWidth] = useState(saved.paperWidth ?? 210);
  const [paperHeight, setPaperHeight] = useState(saved.paperHeight ?? 297);
  const [paperZoom, setPaperZoom] = useState(saved.paperZoom ?? 0);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasPx, setCanvasPx] = useState({ w: 1200, h: 800 });
  // 尺寸输入使用草稿值，失焦/回车才提交：避免输入法组合期每次按键都被 clamp 打断
  const [frameWDraft, setFrameWDraft] = useState(saved.frameSize ? String(saved.frameSize.w) : '');
  const [frameHDraft, setFrameHDraft] = useState(saved.frameSize ? String(saved.frameSize.h) : '');
  const [paperWDraft, setPaperWDraft] = useState(String(saved.paperWidth ?? 210));
  const [paperHDraft, setPaperHDraft] = useState(String(saved.paperHeight ?? 297));

  // 制图元素状态（初值来自持久化配置）
  const [titleEnabled] = useState(saved.titleEnabled ?? true);
  const [titleText, setTitleText] = useState(saved.titleText ?? '地图布局');
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>(saved.orientation ?? 'landscape');
  const [frameBorder, setFrameBorder] = useState<FrameBorder>(saved.frameBorder ?? 'thin');

  const [northEnabled, setNorthEnabled] = useState(saved.northEnabled ?? true);
  const [northStyle, setNorthStyle] = useState<NorthArrowStyle>(saved.northStyle ?? 'compassRose');
  const [northPos, setNorthPos] = useState<CornerPos>(saved.northPos ?? 'tl');

  const [scaleEnabled, setScaleEnabled] = useState(saved.scaleEnabled ?? true);
  const [scaleStyle, setScaleStyle] = useState<ScaleBarStyle>(saved.scaleStyle ?? 'alternating');
  const [scalePos, setScalePos] = useState<CornerPos>(saved.scalePos ?? 'bl');
  const [scaleFree, setScaleFree] = useState<FreePos | null>(saved.scaleFree ?? null);
  const [scaleWidth, setScaleWidth] = useState(saved.scaleWidth ?? 170);
  const [scaleSegments, setScaleSegments] = useState(saved.scaleSegments ?? 4);
  const [scaleColor, setScaleColor] = useState(saved.scaleColor ?? '#222222');
  const [scaleFontSize, setScaleFontSize] = useState(saved.scaleFontSize ?? 11);
  const [scaleUnit, setScaleUnit] = useState<ScaleBarUnit>(saved.scaleUnit ?? 'auto');
  const [scaleBarHeight, setScaleBarHeight] = useState(saved.scaleBarHeight ?? 10);
  const [scaleTextOverrides, setScaleTextOverrides] = useState<Record<string, string>>(saved.scaleTextOverrides ?? {});

  const [legendEnabled, setLegendEnabled] = useState(saved.legendEnabled ?? true);
  const [legendPos, setLegendPos] = useState<CornerPos>(saved.legendPos ?? 'tr');
  const [legendFree, setLegendFree] = useState<FreePos | null>(saved.legendFree ?? null);
  const [legendStyle, setLegendStyle] = useState<LegendStyle>(saved.legendStyle ?? DEFAULT_LEGEND_STYLE);
  const [legendTitle, setLegendTitle] = useState(saved.legendTitle ?? '图 例');
  const [legendSize, setLegendSize] = useState<{ w: number; h: number } | null>(saved.legendSize ?? null);
  const [legendTextOverrides, setLegendTextOverrides] = useState<Record<string, string>>(saved.legendTextOverrides ?? {});
  // 图例条目勾选集合（键与 Legend 条目键一致：栅格 `${layerId}-raster` / 子图层 `${layerId}-${subId}` / 几何类型 `${layerId}-${type}`）
  const [legendItemKeys, setLegendItemKeys] = useState<Set<string>>(
    () => new Set(saved.legendItemKeys ?? []),
  );
  const [legendCustomEntries, setLegendCustomEntries] = useState<LegendCustomEntry[]>(
    () => normalizeLegendCustomEntries(saved.legendCustomEntries),
  );

  // 属性图表（数据源 = 图层属性表字段）
  const [chartEnabled, setChartEnabled] = useState(saved.chartEnabled ?? false);
  const [chartLayerId, setChartLayerId] = useState(saved.chartLayerId ?? '');
  const [chartKind, setChartKind] = useState<ChartKind>(saved.chartKind ?? 'pie');
  const [chartLabelField, setChartLabelField] = useState(saved.chartLabelField ?? '');
  // 多数值字段：空数组 = 按记录计数；多个 = 分组柱状图
  const [chartValueFields, setChartValueFields] = useState<string[]>(() => {
    const list = saved.chartValueFields;
    if (Array.isArray(list)) return list.filter((f): f is string => typeof f === 'string');
    return saved.chartValueField ? [saved.chartValueField] : [];
  });
  const [chartTitle, setChartTitle] = useState(saved.chartTitle ?? '属性统计');
  const [chartWidth, setChartWidth] = useState(saved.chartWidth ?? 260);
  const [chartHeight, setChartHeight] = useState(saved.chartHeight ?? 190);
  const [chartFree, setChartFree] = useState<FreePos | null>(saved.chartFree ?? null);
  const [chartShowLegend, setChartShowLegend] = useState(saved.chartShowLegend ?? true);
  const [chartBackground, setChartBackground] = useState(saved.chartBackground ?? '#ffffff');
  const [chartBorderColor, setChartBorderColor] = useState(saved.chartBorderColor ?? '#9aa0a6');
  const [chartLegendOrientation, setChartLegendOrientation] = useState<ChartLegendOrientation>(saved.chartLegendOrientation ?? 'horizontal');
  const [chartBarDirection, setChartBarDirection] = useState<ChartBarDirection>(saved.chartBarDirection ?? 'horizontal');
  const [chartPalette, setChartPalette] = useState(saved.chartPalette ?? 'symbology');
  const [chartHiddenCategories, setChartHiddenCategories] = useState<Set<string>>(
    () => new Set(saved.chartHiddenCategories ?? []),
  );
  const [chartTextOverrides, setChartTextOverrides] = useState<Record<string, string>>(saved.chartTextOverrides ?? {});

  const chartLayers = useMemo(() => layers.filter((l) => l.type === 'vector' && (l.features?.length || 0) > 0), [layers]);
  const chartLayer = useMemo(() => layers.find((l) => l.id === chartLayerId), [layers, chartLayerId]);
  const chartFields = useMemo(() => (chartLayer ? layerFieldNames(chartLayer) : { all: [] as string[], numeric: [] as string[] }), [chartLayer]);

  // 图表图层/字段自动校正：切换图层后避免引用不存在的字段
  useEffect(() => {
    if (!chartEnabled) return;
    if (!chartLayerId || !chartLayers.some((l) => l.id === chartLayerId)) {
      const first = chartLayers[0];
      if (first) setChartLayerId(first.id);
    }
  }, [chartEnabled, chartLayers, chartLayerId]);

  useEffect(() => {
    if (!chartEnabled || !chartLayer) return;
    if (chartLabelField && !chartFields.all.includes(chartLabelField)) {
      setChartLabelField(chartFields.all[0] || '');
    }
    if (!chartLabelField && chartFields.all.length > 0) {
      setChartLabelField(chartFields.all[0]!);
    }
  }, [chartEnabled, chartLayer, chartFields, chartLabelField]);

  // 数值字段随图层切换自动剔除失效项
  useEffect(() => {
    if (chartValueFields.length === 0) return;
    const valid = chartValueFields.filter((f) => chartFields.numeric.includes(f));
    if (valid.length !== chartValueFields.length) setChartValueFields(valid);
  }, [chartFields, chartValueFields]);

  // 图表数据（分类色来自与地图分类符号化同一映射；palette 可强制换配色方案）
  const chartData = useMemo(
    () => buildChartData(chartLayer, chartLabelField, chartValueFields, { maxSlices: 50, paletteId: chartPalette }),
    [chartLayer, chartLabelField, chartValueFields, chartPalette],
  );
  // 参与统计项：被取消勾选的分类不进入图表，也不计入合计
  const visibleChartData = useMemo(
    () => ({ ...chartData, groups: chartData.groups.filter((g) => !chartHiddenCategories.has(g.key)) }),
    [chartData, chartHiddenCategories],
  );

  // 把图表分类色同步到地图：应用分类符号化后，地图要素/布局图例/图表三处逐类同色
  const applyChartCategoryColors = () => {
    if (!chartLayer || !chartLabelField || !onApplySymbology) return;
    const base = getSymbolForGeometry(chartLayer.symbol, chartLayer.features?.[0]?.geometry?.type);
    onApplySymbology(chartLayer.id, buildCategorizedSymbology(chartLayer, chartLabelField, base));
  };


  const [gratEnabled, setGratEnabled] = useState(saved.gratEnabled ?? false);
  const [gratStep, setGratStep] = useState(saved.gratStep ?? 0); // 0 = 自适应
  const [gratLabels, setGratLabels] = useState(saved.gratLabels ?? true);
  const [gratRuler, setGratRuler] = useState(saved.gratRuler ?? true);
  const [gratData, setGratData] = useState<GraticuleData | null>(null);
  // 经纬网样式（与地图级 GridStyle 共用一套字段）
  const [gratStyle, setGratStyle] = useState<GridStyle>(saved.gratStyle ?? DEFAULT_GRID_STYLE);
  const [gratMode, setGratMode] = useState<GridMode>(saved.gratMode ?? 'geo');
  const [gratCrs, setGratCrs] = useState(saved.gratCrs ?? 'EPSG:4549');
  const gratCrsOptions = useMemo(() => listProjectedCrs(), []);
  const [viewTick, setViewTick] = useState(0);
  const [exporting, setExporting] = useState(false);

  // ========== 地图容器 DOM 迁移 ==========
  useEffect(() => {
    const node = document.getElementById('gis-map-container');
    if (node && mapSlotRef.current && !mapHostRef.current) {
      mapHostRef.current = { node, parent: node.parentElement as HTMLElement };
      mapSlotRef.current.appendChild(node);
      onLayoutModeChange(true);
    }
    return () => {
      // 退出时移回原位置
      if (mapHostRef.current) {
        mapHostRef.current.parent.appendChild(mapHostRef.current.node);
        mapHostRef.current = null;
        onLayoutModeChange(false);
      }
    };
    // 只在挂载时执行一次：迁移地图容器并在退出时还原
  }, []);

  // ========== 图例条目默认勾选（首次仅勾选当前可见图层） ==========
  const legendInitializedRef = useRef(false);
  useEffect(() => {
    setLegendItemKeys((prev) => {
      const validKeys = new Set<string>();
      layers.forEach((l) => listLegendItems(l).forEach((i) => validKeys.add(i.key)));
      if (!legendInitializedRef.current) {
        // 图层尚未就绪（异步加载）：本轮不初始化，避免把已保存的勾选过滤成空集
        if (layers.length === 0) return prev;
        legendInitializedRef.current = true;
        // 优先恢复上次保存的勾选；仅保留仍然存在的条目键
        if (saved.legendItemKeys && saved.legendItemKeys.length > 0) {
          const restored = new Set(saved.legendItemKeys.filter((k) => validKeys.has(k)));
          if (restored.size > 0) return restored;
          // 条目键已整批换代（例如上次是单一符号、现在是分类符号）：退回当前可见条目
        }
        const init = new Set<string>();
        layers.forEach((l) => listLegendItems(l).forEach((i) => { if (i.visible) init.add(i.key); }));
        return init;
      }
      // 仅移除已不存在的条目键，保留用户手动选择（包括"全部取消"状态），避免自动恢复
      const next = new Set<string>();
      prev.forEach((k) => { if (validKeys.has(k)) next.add(k); });
      // 图层符号化切换（如单一→分类）会让条目键整批换代；此时按当前可见条目重建，
      // 否则布局图例会变成空图例
      if (prev.size > 0 && next.size === 0) {
        layers.forEach((l) => listLegendItems(l).forEach((i) => { if (i.visible) next.add(i.key); }));
      }
      return next;
    });
  }, [layers]);

  // ========== 自定义图例条目（手动新增，不进图层） ==========
  const addCustomLegendEntry = (preset?: Partial<LegendCustomEntry>) => {
    setLegendCustomEntries((prev) => [...prev, createLegendCustomEntry(preset)]);
  };
  const patchCustomLegendEntry = (id: string, patch: Partial<LegendCustomEntry>) => {
    setLegendCustomEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };
  const removeCustomLegendEntry = (id: string) => {
    setLegendCustomEntries((prev) => prev.filter((e) => e.id !== id));
  };
  const moveCustomLegendEntry = (id: string, dir: -1 | 1) => {
    setLegendCustomEntries((prev) => {
      const i = prev.findIndex((e) => e.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      const tmp = next[i]!;
      next[i] = next[j]!;
      next[j] = tmp;
      return next;
    });
  };

  // ========== 布局配置持久化（退出布局后仍保留，避免每次重设） ==========
  const buildLayoutConfig = (): LayoutConfig => ({
    titleEnabled, titleText, orientation, frameBorder, frameSize,
    paperPreset, paperWidth, paperHeight, paperZoom,
    northEnabled, northStyle, northPos,
    scaleEnabled, scaleStyle, scalePos, scaleFree, scaleWidth, scaleSegments, scaleColor, scaleFontSize,
    scaleUnit, scaleBarHeight, scaleTextOverrides,
    legendEnabled, legendPos, legendFree, legendStyle, legendItemKeys: [...legendItemKeys], legendCustomEntries,
    legendTitle, legendSize, legendTextOverrides,
    chartEnabled, chartLayerId, chartKind, chartLabelField, chartValueFields, chartTitle, chartWidth, chartHeight, chartFree, chartShowLegend,
    chartBackground, chartBorderColor, chartLegendOrientation, chartBarDirection, chartPalette,
    chartHiddenCategories: [...chartHiddenCategories], chartTextOverrides,
    gratEnabled, gratStep, gratLabels, gratRuler, gratStyle, gratMode, gratCrs,
  });
  // 卸载时的 flush 必须拿到"最后一次渲染"的配置，因此每次渲染刷新这个引用
  const buildConfigRef = useRef(buildLayoutConfig);
  buildConfigRef.current = buildLayoutConfig;
  const layoutDirtyRef = useRef(false);

  useEffect(() => {
    layoutDirtyRef.current = true;
    const timer = window.setTimeout(() => {
      persistLayoutConfig(buildConfigRef.current());
      layoutDirtyRef.current = false;
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    titleEnabled, titleText, orientation, frameBorder, frameSize,
    paperPreset, paperWidth, paperHeight, paperZoom,
    northEnabled, northStyle, northPos,
    scaleEnabled, scaleStyle, scalePos, scaleFree, scaleWidth, scaleSegments, scaleColor, scaleFontSize,
    scaleUnit, scaleBarHeight, scaleTextOverrides,
    legendEnabled, legendPos, legendFree, legendStyle, legendItemKeys, legendCustomEntries,
    legendTitle, legendSize, legendTextOverrides,
    chartEnabled, chartLayerId, chartKind, chartLabelField, chartValueFields, chartTitle, chartWidth, chartHeight, chartFree, chartShowLegend,
    chartBackground, chartBorderColor, chartLegendOrientation, chartBarDirection, chartPalette,
    chartHiddenCategories, chartTextOverrides,
    gratEnabled, gratStep, gratLabels, gratRuler, gratStyle, gratMode, gratCrs,
  ]);

  // 组件卸载（关闭布局）时同步 flush：防止 250ms 内的最后一次拖动/改参数被丢弃
  useEffect(() => () => {
    if (layoutDirtyRef.current) persistLayoutConfig(buildConfigRef.current());
  }, []);

  // ========== 小窗口（独立内容） ==========
  const patchMiniWindow = (patch: Partial<LayoutMiniWindowConfig>) =>
    setMiniWindow((prev) => ({ ...prev, ...patch }));

  // 小窗口使用独立存储键；主布局配置的自动写入不会覆盖附图范围与状态
  useEffect(() => {
    const timer = window.setTimeout(() => persistMiniWindowConfig(miniWindow), 250);
    return () => window.clearTimeout(timer);
  }, [miniWindow]);

  // 首次进入布局时把当前可见图层快照给小窗口；之后主图层的显隐变化不再影响它
  useEffect(() => {
    if (layers.length === 0) return;
    setMiniWindow((prev) =>
      prev.visibleLayerIds === null
        ? { ...prev, visibleLayerIds: layers.filter((l) => l.visible).map((l) => l.id) }
        : prev,
    );
  }, [layers]);

  const openMiniWindowEditor = () => {
    const resolvedVisible =
      miniWindow.visibleLayerIds ?? layers.filter((l) => l.visible).map((l) => l.id);
    setMiniWindowDraft({ ...miniWindow, enabled: true, visibleLayerIds: resolvedVisible });
    setMiniWindowEditorOpen(true);
    patchMiniWindow({ enabled: true, visibleLayerIds: resolvedVisible });
  };

  const saveMiniWindowEditor = () => {
    const next: LayoutMiniWindowConfig = {
      ...miniWindowDraft,
      enabled: true,
      title: miniWindowDraft.title.trim() || '附图',
      width: Math.max(160, Math.min(900, Math.round(miniWindowDraft.width))),
      height: Math.max(120, Math.min(700, Math.round(miniWindowDraft.height))),
    };
    setMiniWindow(next);
    persistMiniWindowConfig(next);
    setMiniWindowEditorOpen(false);
  };

  const beginMiniWindowDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const paper = paperRef.current;
    if (!paper) return;
    e.preventDefault();
    e.stopPropagation();
    miniWindowDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      left: miniWindow.free?.x ?? 58,
      top: miniWindow.free?.y ?? 58,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveMiniWindowDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniWindowDragRef.current;
    const paper = paperRef.current;
    if (!drag || !paper) return;
    const rect = paper.getBoundingClientRect();
    const x = Math.min(88, Math.max(0, drag.left + ((e.clientX - drag.startX) / rect.width) * 100));
    const y = Math.min(88, Math.max(0, drag.top + ((e.clientY - drag.startY) / rect.height) * 100));
    patchMiniWindow({ free: { x, y } });
  };

  const endMiniWindowDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    miniWindowDragRef.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };

  // 小窗口编辑窗：Esc 关闭（不保存草稿）
  useEffect(() => {
    if (!miniWindowEditorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMiniWindowEditorOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [miniWindowEditorOpen]);

  // ========== 图例/比例尺自由拖拽（百分比坐标，随地图框尺寸自适应） ==========
  const overlayDragRef = useRef<{
    kind: 'legend' | 'scale' | 'chart';
    startX: number;
    startY: number;
    startLeft: number;
    startTop: number;
  } | null>(null);
  // 长按 450ms 进入「尺寸编辑」模式；之后拖动右边/下边/角点调整大小
  const [resizeTarget, setResizeTarget] = useState<'legend' | 'scale' | null>(null);
  const longPressRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const overlayResizeRef = useRef<{
    kind: 'legend' | 'scale';
    axis: 'w' | 'h' | 'wh';
    startX: number;
    startY: number;
    w: number;
    h: number;
    barHeight: number;
  } | null>(null);

  const clearLongPress = () => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const beginOverlayDrag = (kind: 'legend' | 'scale' | 'chart', e: React.PointerEvent<HTMLDivElement>) => {
    // 从可编辑文字上按下时：不拖拽、不阻止默认行为（保留文本编辑/换行），
    // 但仍启动长按计时，使比例尺/图例在文字区域也能进入尺寸编辑。
    const onEditable = !!(e.target as HTMLElement | null)?.closest?.('[contenteditable="true"]');
    if (onEditable) {
      overlayDragRef.current = null;
      clearLongPress();
      if (kind !== 'chart') {
        longPressStartRef.current = { x: e.clientX, y: e.clientY };
        longPressRef.current = window.setTimeout(() => {
          longPressRef.current = null;
          longPressStartRef.current = null;
          setResizeTarget(kind);
        }, 450);
      }
      return;
    }
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const self = e.currentTarget.getBoundingClientRect();
    e.preventDefault();
    e.stopPropagation();
    overlayDragRef.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: ((self.left - rect.left) / rect.width) * 100,
      startTop: ((self.top - rect.top) / rect.height) * 100,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    clearLongPress();
    if (kind !== 'chart') {
      longPressStartRef.current = { x: e.clientX, y: e.clientY };
      longPressRef.current = window.setTimeout(() => {
        longPressRef.current = null;
        longPressStartRef.current = null;
        // 长按后停止拖拽，切换为尺寸编辑模式
        overlayDragRef.current = null;
        setResizeTarget(kind);
      }, 450);
    }
  };

  const moveOverlayDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = overlayDragRef.current;
    const frame = frameRef.current;
    if (!drag) {
      // 文字编辑路径下的长按：一旦移动（选择文字）就取消，避免误触尺寸编辑
      const start = longPressStartRef.current;
      if (start && (Math.abs(e.clientX - start.x) > 6 || Math.abs(e.clientY - start.y) > 6)) {
        clearLongPress();
      }
      return;
    }
    if (!frame) return;
    if (longPressRef.current !== null && (Math.abs(e.clientX - drag.startX) > 4 || Math.abs(e.clientY - drag.startY) > 4)) {
      clearLongPress();
    }
    const rect = frame.getBoundingClientRect();
    const x = Math.min(92, Math.max(0, drag.startLeft + ((e.clientX - drag.startX) / rect.width) * 100));
    const y = Math.min(92, Math.max(0, drag.startTop + ((e.clientY - drag.startY) / rect.height) * 100));
    if (drag.kind === 'legend') setLegendFree({ x, y });
    else if (drag.kind === 'scale') setScaleFree({ x, y });
    else setChartFree({ x, y });
  };

  const endOverlayDrag = () => {
    clearLongPress();
    overlayDragRef.current = null;
  };

  // 尺寸拖拽：图例改宽高；比例尺改宽度与条形厚度
  const startOverlayResize = (kind: 'legend' | 'scale', axis: 'w' | 'h' | 'wh', e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.closest('.layout-overlay') as HTMLElement | null;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    e.preventDefault();
    e.stopPropagation();
    overlayResizeRef.current = {
      kind,
      axis,
      startX: e.clientX,
      startY: e.clientY,
      w: rect.width,
      h: rect.height,
      barHeight: scaleBarHeight,
    };
    if (kind === 'legend') setLegendSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveOverlayResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = overlayResizeRef.current;
    if (!r) return;
    const dw = e.clientX - r.startX;
    const dh = e.clientY - r.startY;
    if (r.kind === 'legend') {
      const w = r.axis === 'h' ? r.w : Math.max(70, Math.round(r.w + dw));
      const h = r.axis === 'w' ? r.h : Math.max(40, Math.round(r.h + dh));
      setLegendSize({ w, h });
      return;
    }
    if (r.axis !== 'h') setScaleWidth(Math.max(60, Math.min(800, Math.round(r.w + dw))));
    if (r.axis !== 'w') setScaleBarHeight(Math.max(4, Math.min(60, Math.round(r.barHeight + dh))));
  };

  const endOverlayResize = (e: React.PointerEvent<HTMLDivElement>) => {
    overlayResizeRef.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };

  // 点击尺寸编辑区域以外时退出编辑模式
  useEffect(() => {
    if (!resizeTarget) return;
    const onDown = (ev: PointerEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t?.closest('.layout-resize-handle') || t?.closest('.layout-overlay')) return;
      setResizeTarget(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [resizeTarget]);

  // 图表尺寸拖拽（右下角手柄）
  const chartResizeRef = useRef<{ startX: number; startY: number; w: number; h: number } | null>(null);
  const startChartResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    chartResizeRef.current = { startX: e.clientX, startY: e.clientY, w: chartWidth, h: chartHeight };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveChartResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = chartResizeRef.current;
    if (!r) return;
    setChartWidth(Math.max(160, Math.min(640, Math.round(r.w + (e.clientX - r.startX)))));
    setChartHeight(Math.max(120, Math.min(480, Math.round(r.h + (e.clientY - r.startY)))));
  };
  const endChartResize = () => {
    chartResizeRef.current = null;
  };

  /** 悬浮要素定位：自由拖拽优先，否则用四角定位 */
  const overlayStyleOf = (free: FreePos | null, corner: CornerPos): React.CSSProperties =>
    free
      ? { left: `${free.x}%`, top: `${free.y}%`, right: 'auto', bottom: 'auto' }
      : CORNER_STYLES[corner];

  // ========== 经纬网格 ==========
  const rebuildGraticule = useCallback(() => {
    if (!map || !gratEnabled) return;
    if (!graticuleLayerRef.current) {
      graticuleLayerRef.current = L.layerGroup();
    }
    // 独立低层 pane：经纬网位于瓦片之上、矢量要素之下，且不受添加顺序影响
    if (!map.getPane('graticule-pane')) {
      const pane = map.createPane('graticule-pane');
      pane.style.zIndex = '350';
      pane.style.pointerEvents = 'none';
    }
    const renderer = L.svg({ pane: 'graticule-pane' });
    const group = graticuleLayerRef.current;
    group.clearLayers();
    let data: GraticuleData;
    try {
      data = buildGrid(map, { mode: gratMode, crs: gratCrs, step: gratStep });
    } catch {
      // 方里网坐标系不覆盖视野等情况：清空网格并提示，不静默画错
      setGratData(null);
      return;
    }
    for (const line of data.lines) {
      L.polyline(line.coords, {
        color: gratStyle.color,
        weight: gratStyle.weight,
        dashArray: gratStyle.dash,
        opacity: gratStyle.opacity,
        interactive: false,
        renderer,
      }).addTo(group);
    }
    group.addTo(map);
    setGratData(data);
  }, [map, gratEnabled, gratStep, gratMode, gratCrs, gratStyle]);

  useEffect(() => {
    if (!map) return;
    rebuildGraticule();
    const handler = () => {
      rebuildGraticule();
      setViewTick((t) => t + 1);
    };
    map.on('moveend', handler);
    map.on('zoomend', handler);
    const dragHandler = () => {
      throttledMapDrag({ projectId: 'layout', action: 'LAYOUT_MAPFRAME_DRAG', target: 'layout_mapframe', parameters: {}, metadata: { source: 'user' } });
    };
    map.on('moveend', dragHandler);
    return () => {
      map.off('moveend', handler);
      map.off('zoomend', handler);
      map.off('moveend', dragHandler);
      if (graticuleLayerRef.current) {
        map.removeLayer(graticuleLayerRef.current);
        graticuleLayerRef.current = null;
      }
      setGratData(null);
    };
  }, [map, rebuildGraticule, gratEnabled]);

  useEffect(() => {
    if (map && gratEnabled) rebuildGraticule();
  }, [gratStep, map, gratEnabled, rebuildGraticule]);

  // ========== 地图框尺寸变化后重算地图尺寸 ==========
  // （放在 paperDisplay 之后，纸张缩放/尺寸变化同样触发地图重算）

  // ========== 地图框尺寸 / 纸张尺寸草稿与画布量测 ==========
  useEffect(() => {
    setFrameWDraft(frameSize ? String(frameSize.w) : '');
    setFrameHDraft(frameSize ? String(frameSize.h) : '');
  }, [frameSize]);

  useEffect(() => {
    setPaperWDraft(String(paperWidth));
    setPaperHDraft(String(paperHeight));
  }, [paperWidth, paperHeight]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setCanvasPx({ w: Math.max(240, r.width), h: Math.max(240, r.height) });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    window.addEventListener('resize', read);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', read);
    };
  }, []);

  // 纵向基准 → 当前方向尺寸；缩放 0 表示适应窗口
  const orientedPaper = useMemo(() => {
    const w = Math.max(10, paperWidth);
    const h = Math.max(10, paperHeight);
    return orientation === 'landscape'
      ? { w: Math.max(w, h), h: Math.min(w, h) }
      : { w: Math.min(w, h), h: Math.max(w, h) };
  }, [paperWidth, paperHeight, orientation]);

  const paperDisplay = useMemo(() => {
    const naturalW = orientedPaper.w * MM_TO_PX;
    const naturalH = orientedPaper.h * MM_TO_PX;
    const fit = Math.min(
      100,
      ((canvasPx.w - 56) / Math.max(1, naturalW)) * 100,
      ((canvasPx.h - 56) / Math.max(1, naturalH)) * 100,
    );
    const zoom = paperZoom > 0 ? paperZoom : Math.max(10, fit);
    return {
      w: Math.max(120, Math.round(naturalW * (zoom / 100))),
      h: Math.max(120, Math.round(naturalH * (zoom / 100))),
      zoom: Math.round(zoom),
    };
  }, [orientedPaper, paperZoom, canvasPx]);

  // 地图框 / 纸张尺寸变化后重算 Leaflet 容器尺寸
  useEffect(() => {
    if (!map) return;
    const id = window.setTimeout(() => map.invalidateSize(), 80);
    return () => window.clearTimeout(id);
  }, [map, frameSize, paperDisplay.w, paperDisplay.h]);

  // ========== 打印纸张方向 ==========
  useEffect(() => {
    const el = document.createElement('style');
    el.id = 'layout-print-page';
    const preset = PAPER_PRESETS.find((p) => p.id === paperPreset);
    const pageName = preset
      ? (preset.id === 'Letter' ? 'letter' : preset.id === 'Legal' ? 'legal' : preset.id)
      : 'A4';
    const pageSize = paperPreset === 'custom'
      ? `${orientedPaper.w}mm ${orientedPaper.h}mm`
      : `${pageName} ${orientation}`;
    el.textContent = `@page { size: ${pageSize}; margin: 8mm; }`;
    document.head.appendChild(el);
    return () => {
      el.remove();
    };
  }, [orientation, paperPreset, orientedPaper.w, orientedPaper.h]);

  // ========== 导出 ==========
  const handlePrint = () => {
    diagnosisBus.emit({
      projectId: 'layout',
      action: 'LAYOUT_EXPORT',
      target: 'layout_print',
      parameters: { format: 'print' },
      metadata: { source: 'user' },
    });
    window.print();
  };

  /** 把纸张渲染为 canvas（PNG 导出与「导出到平板」共用） */
  const renderPaperCanvas = async (): Promise<HTMLCanvasElement | null> => {
    if (!paperRef.current) return null;
    return html2canvas(paperRef.current, { useCORS: true, backgroundColor: '#ffffff', scale: 2, logging: false });
  };

  const handleExportPng = async () => {
    if (!paperRef.current || exporting) return;
    setExporting(true);
    try {
      const canvas = await renderPaperCanvas();
      if (!canvas) return;
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${titleText || '地图布局'}-${Date.now()}.png`;
      a.click();
      diagnosisBus.emit({
        projectId: 'layout',
        action: 'LAYOUT_EXPORT',
        target: 'layout_png',
        parameters: { format: 'png' },
        metadata: { source: 'user' },
      });
    } catch {
      alert('PNG 导出失败（在线底图可能存在跨域限制）。请使用"打印"功能，浏览器中可另存为 PDF/图片。');
    } finally {
      setExporting(false);
    }
  };

  /** 「导出布局到平板」：JPEG 压缩（长边 ≤1600）+ 视图元数据（不触发 LAYOUT_EXPORT，避免计入评分行为） */
  const buildTabletMapBundle = async (): Promise<TabletExportBundle | null> => {
    const canvas = await renderPaperCanvas();
    if (!canvas) return null;

    const maxEdge = 1600;
    const longEdge = Math.max(canvas.width, canvas.height);
    let dataUrl: string;
    let width = canvas.width;
    let height = canvas.height;
    if (longEdge > maxEdge) {
      const ratio = maxEdge / longEdge;
      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.round(canvas.width * ratio));
      off.height = Math.max(1, Math.round(canvas.height * ratio));
      const ctx = off.getContext('2d');
      if (!ctx) throw new Error('canvas context unavailable');
      ctx.drawImage(canvas, 0, 0, off.width, off.height);
      dataUrl = off.toDataURL('image/jpeg', 0.85);
      width = off.width;
      height = off.height;
    } else {
      dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    }

    const center = map ? map.getCenter() : null;
    const bounds = map ? map.getBounds() : null;
    const payload = buildMapPayload(
      { dataUrl, width, height },
      {
        title: titleText || '地图布局',
        zoom: map ? map.getZoom() : null,
        center: center ? [center.lat, center.lng] : null,
        bounds: bounds
          ? [
              [bounds.getSouth(), bounds.getWest()],
              [bounds.getNorth(), bounds.getEast()],
            ]
          : null,
        layers: layers.map((l) => ({ id: l.id, name: l.name, type: l.type, visible: l.visible })),
      },
    );

    return {
      payload,
      filename: `GIS地图布局-${titleText || '地图布局'}-${fileStamp()}.jpg`,
      imageDataUrl: dataUrl,
    };
  };

  // ========== 渲染 ==========
  const autoStep = map ? pickGraticuleStep(map) : 1;
  // 自适应间隔描述：经纬网用度，方里网用米（取实际渲染出的间隔）
  const autoStepText = gratMode === 'proj' ? `${gratData?.step ?? autoStep} m` : `${autoStep}°`;
  const gratLabelList: Array<{ key: string; x: number; y: number; text: string; cls: string }> = [];
  // 开启边缘标尺时，转角标注由标尺统一绘制，避免与旧标注重叠
  if (gratEnabled && gratLabels && gratData && !gratRuler) {
    for (const m of gratData.meridianLabels) {
      gratLabelList.push({ key: `m-${m.value}`, x: m.x, y: m.y, text: formatGridLabel(m.value, 'meridian', gratData, gratStyle.labelFormat), cls: 'grat-label-top' });
    }
    for (const p of gratData.parallelLabels) {
      gratLabelList.push({ key: `p-${p.value}`, x: p.x, y: p.y, text: formatGridLabel(p.value, 'parallel', gratData, gratStyle.labelFormat), cls: 'grat-label-left' });
    }
  }
  // 经纬网边缘标尺：主刻度=网格线，次刻度=当前间隔的 1/5（下一级细分）
  const rulerMajorX = (gratEnabled && gratRuler && gratData)
    ? gratData.meridianLabels.map((m) => ({ x: m.x, text: formatGridLabel(m.value, 'meridian', gratData, gratStyle.labelFormat) }))
    : [];
  const rulerMajorY = (gratEnabled && gratRuler && gratData)
    ? gratData.parallelLabels.map((p) => ({ y: p.y, text: formatGridLabel(p.value, 'parallel', gratData, gratStyle.labelFormat) }))
    : [];
  const rulerMinorX = subdividePositions(rulerMajorX.map((m) => m.x));
  const rulerMinorY = subdividePositions(rulerMajorY.map((p) => p.y));

  const emitLayout = (action: DiagnosisAction, params: Record<string, unknown>) => {
    diagnosisBus.emit({
      projectId: 'layout',
      action,
      target: `layout_${action.toLowerCase()}`,
      parameters: params,
      metadata: { source: 'user' },
    });
  };

  /** 网格样式修改（同时写入诊断历史） */
  const patchGridStyle = (patch: Partial<GridStyle>) => {
    setGratStyle((s) => ({ ...s, ...patch }));
    emitLayout('LAYOUT_GRATICULE_CHANGE', { ...patch, mode: gratMode, crs: gratCrs });
  };

  /** 图例样式修改 */
  const patchLegendStyle = (patch: Partial<LegendStyle>) => {
    setLegendStyle((s) => ({ ...s, ...patch }));
    emitLayout('LAYOUT_LEGEND_TOGGLE', { stylePatch: patch });
  };

  const posSelector = (value: CornerPos, onChange: (v: CornerPos) => void, posAction?: DiagnosisAction) => (
    <select
      value={value}
      onChange={(e) => {
        const v = e.target.value as CornerPos;
        onChange(v);
        if (posAction) emitLayout(posAction, { position: v });
      }}
      className="layout-input"
    >
      <option value="tl">左上</option>
      <option value="tr">右上</option>
      <option value="bl">左下</option>
      <option value="br">右下</option>
    </select>
  );

  // 地图框平移/缩放（节流，避免高频）
  const throttledMapDrag = createThrottledEmit(1200);

  // ========== 地图框尺寸自定义（拖拽 / 数值输入）==========
  // 限制在纸张内容区内，避免地图框溢出纸张
  const clampFrame = (w: number, h: number) => {
    const paper = paperRef.current;
    const maxW = paper ? Math.max(240, paper.clientWidth - 44) : 2000;
    const maxH = paper ? Math.max(160, paper.clientHeight - 96) : 2000;
    return { w: Math.min(Math.max(160, Math.round(w)), Math.round(maxW)), h: Math.min(Math.max(120, Math.round(h)), Math.round(maxH)) };
  };

  const startResize = (e: React.PointerEvent, axis: 'w' | 'h' | 'wh') => {
    const frame = frameRef.current;
    if (!frame) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frame.getBoundingClientRect();
    resizeRef.current = { axis, startX: e.clientX, startY: e.clientY, w: Math.round(rect.width), h: Math.round(rect.height) };
    setFrameSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onResizeMove = (e: React.PointerEvent) => {
    const r = resizeRef.current;
    if (!r) return;
    const w = r.axis === 'h' ? r.w : r.w + (e.clientX - r.startX);
    const h = r.axis === 'w' ? r.h : r.h + (e.clientY - r.startY);
    setFrameSize(clampFrame(w, h));
  };

  const endResize = (e: React.PointerEvent) => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
    emitLayout('LAYOUT_MAPFRAME_DRAG', { resized: true });
  };

  const applyFrameInput = (patch: { w?: number; h?: number }) => {
    const base = frameSize ?? { w: frameRef.current?.clientWidth || 600, h: frameRef.current?.clientHeight || 400 };
    const next = clampFrame(patch.w ?? base.w, patch.h ?? base.h);
    setFrameSize(next);
  };

  /** 地图框宽/高输入：失焦或回车才提交，兼容输入法组合期 */
  const commitFrameDraft = (axis: 'w' | 'h', raw: string) => {
    if (!raw.trim()) {
      setFrameSize(null);
      setFrameWDraft('');
      setFrameHDraft('');
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      setFrameSize(frameSize);
      return;
    }
    applyFrameInput(axis === 'w' ? { w: n } : { h: n });
  };

  const applyPaperPreset = (id: string) => {
    setPaperPreset(id);
    const preset = PAPER_PRESETS.find((p) => p.id === id);
    if (preset) {
      setPaperWidth(preset.w);
      setPaperHeight(preset.h);
      setPaperZoom(0);
      emitLayout('LAYOUT_PAPER_CHANGE', { preset: id, width: preset.w, height: preset.h });
    }
  };

  /** 纸张宽/高输入（mm）：失焦或回车提交，输入法组合期间不 clamp */
  const commitPaperDraft = (axis: 'w' | 'h', raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      setPaperWDraft(String(paperWidth));
      setPaperHDraft(String(paperHeight));
      return;
    }
    const v = Math.max(20, Math.min(2000, Math.round(n)));
    if (axis === 'w') setPaperWidth(v);
    else setPaperHeight(v);
    setPaperPreset('custom');
    emitLayout('LAYOUT_PAPER_CHANGE', { width: axis === 'w' ? v : paperWidth, height: axis === 'h' ? v : paperHeight });
  };

  return (
    <div className="layout-root" role="dialog" aria-label="布局视图" data-guide-anchor="layout-view">
      {/* 顶部工具栏 */}
      <div className="layout-header no-print">
        <div style={{ fontWeight: 700, fontSize: 15 }}>布局视图</div>
        <div className="layout-header-actions">
          <button
            className={`layout-btn ${boxZoomOn ? 'layout-btn-active' : ''}`}
            onClick={() => onToggleBoxZoom(!boxZoomOn)}
            title="框选缩放：开启后在地图框内拖拽矩形，即可放大到该范围"
          >
            <ThemedIcon name="zoom" emoji="🔍" size={13} className="inline-block align-[-2px] mr-1" />
            框选缩放{boxZoomOn ? '·开' : ''}
          </button>
          <button className="layout-btn" data-case-guide="layout-print" onClick={handlePrint} title="打印（浏览器可另存为 PDF）">
            <ThemedIcon name="print" emoji="🖨" size={13} className="inline-block align-[-2px] mr-1" />
            打印
          </button>
          <button className="layout-btn" data-testid="layout-export-png" onClick={handleExportPng} disabled={exporting} title="导出当前布局为 PNG 图片">
            <ThemedIcon name="image" emoji="🖼" size={13} className="inline-block align-[-2px] mr-1" />
            {exporting ? '导出中…' : '导出 PNG'}
          </button>
          {/* 内嵌于虚拟实验平台且握手成功后，才出现「导出布局到平板」 */}
          <TabletExportButton
            kind="map"
            label="导出布局到平板"
            className="layout-btn"
            buildPayload={buildTabletMapBundle}
          />
          <button className="layout-btn layout-btn-exit" data-case-guide="layout-exit" onClick={onClose}>
            <ThemedIcon name="close" emoji="✕" size={13} className="inline-block align-[-2px] mr-1" />
            退出布局
          </button>
        </div>
      </div>

      <div className="layout-body">
        {/* 属性面板 */}
        <aside className="layout-panel no-print">
          <div style={SECTION_LABEL}>图纸</div>
          <div className="layout-field">
            <label>标题</label>
            <input className="layout-input" value={titleText} onChange={(e) => { setTitleText(e.target.value); emitLayout('LAYOUT_TITLE_EDIT', { text: e.target.value }); }} />
          </div>
          <div className="layout-field">
            <label>纸张预设</label>
            <select className="layout-input" value={paperPreset} onChange={(e) => applyPaperPreset(e.target.value)}>
              {PAPER_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value="custom">自定义尺寸</option>
            </select>
          </div>
          <div className="layout-field">
            <label>宽 (mm)</label>
            <input
              type="number"
              className="layout-input"
              min={20}
              max={2000}
              value={paperWDraft}
              onChange={(e) => setPaperWDraft(e.target.value)}
              onBlur={(e) => commitPaperDraft('w', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </div>
          <div className="layout-field">
            <label>高 (mm)</label>
            <input
              type="number"
              className="layout-input"
              min={20}
              max={2000}
              value={paperHDraft}
              onChange={(e) => setPaperHDraft(e.target.value)}
              onBlur={(e) => commitPaperDraft('h', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </div>
          <div className="layout-field">
            <label>方向</label>
            <select className="layout-input" value={orientation} onChange={(e) => { const v = e.target.value as 'landscape' | 'portrait'; setOrientation(v); emitLayout('LAYOUT_PAPER_CHANGE', { orientation: v }); }}>
              <option value="landscape">横向</option>
              <option value="portrait">纵向</option>
            </select>
          </div>
          <div className="layout-field">
            <label>页面缩放 {paperZoom > 0 ? `${paperZoom}%` : `适应 ${paperDisplay.zoom}%`}</label>
            <input
              type="range"
              min={10}
              max={200}
              step={1}
              className="layout-input"
              data-testid="layout-page-zoom"
              value={paperDisplay.zoom}
              onChange={(e) => setPaperZoom(parseInt(e.target.value, 10))}
            />
          </div>
          <div className="layout-field" style={{ gap: 4 }}>
            <button className="layout-btn" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => setPaperZoom(0)}>适应窗口</button>
            <button className="layout-btn" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => setPaperZoom(100)}>100%</button>
            <button className="layout-btn" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => setPaperZoom(50)}>50%</button>
          </div>
          <div className="layout-field">
            <span style={{ fontSize: 11, color: '#777' }}>纸张超出可视范围时，可滚动画布或降低页面缩放继续编辑</span>
          </div>
          <div className="layout-field">
            <label>地图框边框</label>
            <select className="layout-input" value={frameBorder} onChange={(e) => { const v = e.target.value as FrameBorder; setFrameBorder(v); emitLayout('LAYOUT_BORDER_STYLE_CHANGE', { border: v }); }}>
              <option value="none">无</option>
              <option value="thin">细线</option>
              <option value="thick">粗线</option>
              <option value="double">双线</option>
            </select>
          </div>

          <div style={SECTION_LABEL}>地图框尺寸</div>
          <div className="layout-field">
            <label>宽 (px)</label>
            <input
              type="number"
              className="layout-input"
              min={160}
              value={frameWDraft}
              placeholder="自适应"
              onChange={(e) => setFrameWDraft(e.target.value)}
              onBlur={(e) => commitFrameDraft('w', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </div>
          <div className="layout-field">
            <label>高 (px)</label>
            <input
              type="number"
              className="layout-input"
              min={120}
              value={frameHDraft}
              placeholder="自适应"
              onChange={(e) => setFrameHDraft(e.target.value)}
              onBlur={(e) => commitFrameDraft('h', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </div>
          <div className="layout-field">
            <span style={{ fontSize: 11, color: '#777' }}>也可拖动地图框边缘调整</span>
            <button
              className="layout-input"
              style={{ cursor: 'pointer', maxWidth: 96 }}
              onClick={() => setFrameSize(null)}
              title="恢复为自适应纸张大小"
            >
              自适应纸张
            </button>
          </div>

          <div style={SECTION_LABEL}>附图（内嵌地图）</div>
          <div className="layout-field">
            <label>
              <input
                type="checkbox"
                checked={miniWindow.enabled}
                data-testid="layout-mini-window-enabled"
                onChange={(e) => patchMiniWindow({ enabled: e.target.checked })}
              /> 显示附图
            </label>
            <button
              className="layout-btn"
              style={{ fontSize: 11, padding: '2px 8px' }}
              onClick={openMiniWindowEditor}
              data-testid="layout-mini-window-edit"
            >
              编辑附图
            </button>
          </div>
          <div className="layout-field">
            <button
              className="layout-btn"
              style={{ fontSize: 11, padding: '2px 8px' }}
              onClick={() => patchMiniWindow({ enabled: false })}
              data-testid="layout-mini-window-close"
              disabled={!miniWindow.enabled}
            >
              关闭附图
            </button>
          </div>
          <div className="layout-field">
            <span style={{ fontSize: 11, color: '#777' }}>
              内嵌的独立地图：拥有自己的中心、缩放和图层显示，可单独平移/缩放；主图框移动不会影响它，内容单独保存。
            </span>
          </div>

          <div style={SECTION_LABEL}>指北针</div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={northEnabled} onChange={(e) => { setNorthEnabled(e.target.checked); emitLayout('LAYOUT_NORTH_ARROW_CHANGE', { enabled: e.target.checked, position: northPos, style: northStyle }); }} /> 显示
            </label>
            {posSelector(northPos, setNorthPos, 'LAYOUT_NORTH_ARROW_CHANGE')}
          </div>
          <div className="layout-style-grid">
            {NORTH_ARROW_STYLES.map((s) => (
              <button
                key={s.id}
                className={`layout-style-item ${northStyle === s.id ? 'active' : ''}`}
                onClick={() => { setNorthStyle(s.id); setNorthEnabled(true); emitLayout('LAYOUT_NORTH_ARROW_CHANGE', { style: s.id, enabled: true }); }}
                title={s.name}
              >
                <NorthArrow style={s.id} size={40} />
                <span>{s.name}</span>
              </button>
            ))}
          </div>

          <div style={SECTION_LABEL}>比例尺</div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={scaleEnabled} onChange={(e) => { setScaleEnabled(e.target.checked); emitLayout('LAYOUT_SCALE_BAR_CHANGE', { enabled: e.target.checked, position: scalePos, style: scaleStyle }); }} /> 显示
            </label>
            {posSelector(scalePos, (v) => { setScalePos(v); setScaleFree(null); }, 'LAYOUT_SCALE_BAR_CHANGE')}
          </div>
          <div className="layout-field">
            <span style={{ fontSize: 11, color: '#777' }}>直接拖动移动位置；长按比例尺开启边长拖动</span>
          </div>
          <div className="layout-field">
            <label>宽度 (px)</label>
            <input
              type="number"
              className="layout-input"
              min={60}
              max={800}
              value={scaleWidth}
              onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setScaleWidth(Math.max(60, Math.min(800, n))); }}
            />
          </div>
          <div className="layout-field">
            <label>高度 (px)</label>
            <input
              type="number"
              className="layout-input"
              min={4}
              max={60}
              value={scaleBarHeight}
              onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setScaleBarHeight(Math.max(4, Math.min(60, n))); }}
            />
          </div>
          <div className="layout-field">
            <label>单位</label>
            <select className="layout-input" value={scaleUnit} onChange={(e) => setScaleUnit(e.target.value as ScaleBarUnit)}>
              {SCALE_BAR_UNITS.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div className="layout-field">
            <label>分段数</label>
            <select className="layout-input" value={scaleSegments} onChange={(e) => setScaleSegments(parseInt(e.target.value, 10))}>
              {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="layout-field">
            <label>线条/文字色</label>
            <input type="color" className="layout-input" value={scaleColor} onChange={(e) => setScaleColor(e.target.value)} />
          </div>
          <div className="layout-field">
            <label>字号 (px)</label>
            <input
              type="number"
              className="layout-input"
              min={1}
              max={72}
              value={scaleFontSize}
              onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setScaleFontSize(Math.max(1, Math.min(72, n))); }}
            />
          </div>
          <div className="layout-style-grid">
            {SCALE_BAR_STYLES.map((s) => (
              <button
                key={s.id}
                className={`layout-style-item ${scaleStyle === s.id ? 'active' : ''}`}
                onClick={() => { setScaleStyle(s.id); setScaleEnabled(true); emitLayout('LAYOUT_SCALE_BAR_CHANGE', { style: s.id, enabled: true }); }}
                title={s.name}
              >
                <span style={{ fontSize: 11 }}>{s.name}</span>
              </button>
            ))}
          </div>

          <div style={SECTION_LABEL}>图例</div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={legendEnabled} onChange={(e) => { setLegendEnabled(e.target.checked); emitLayout('LAYOUT_LEGEND_TOGGLE', { enabled: e.target.checked, position: legendPos }); }} /> 显示
            </label>
            {posSelector(legendPos, (v) => { setLegendPos(v); setLegendFree(null); }, 'LAYOUT_LEGEND_TOGGLE')}
          </div>
          <div className="layout-field">
            <span style={{ fontSize: 11, color: '#777' }}>直接拖动移动位置；长按图例开启边长拖动</span>
          </div>
          <div className="layout-field">
            <label>图例标题</label>
            <input className="layout-input" value={legendTitle} onChange={(e) => setLegendTitle(e.target.value)} />
          </div>
          <div className="layout-field">
            <label>背景色</label>
            <input type="color" className="layout-input" value={legendStyle.background} onChange={(e) => patchLegendStyle({ background: e.target.value })} />
          </div>
          <div className="layout-field">
            <label>背景不透明度</label>
            <input type="range" min={0} max={1} step={0.05} className="layout-input" value={legendStyle.backgroundOpacity} onChange={(e) => patchLegendStyle({ backgroundOpacity: parseFloat(e.target.value) })} />
          </div>
          <div className="layout-field">
            <label>边框色</label>
            <input type="color" className="layout-input" value={legendStyle.borderColor} onChange={(e) => patchLegendStyle({ borderColor: e.target.value })} />
          </div>
          <div className="layout-field">
            <label>边框宽</label>
            <input type="number" min={0} max={6} className="layout-input" value={legendStyle.borderWidth} onChange={(e) => patchLegendStyle({ borderWidth: Math.max(0, Math.min(6, parseInt(e.target.value, 10) || 0)) })} />
          </div>
          <div className="layout-field">
            <label>圆角</label>
            <input type="number" min={0} max={20} className="layout-input" value={legendStyle.borderRadius} onChange={(e) => patchLegendStyle({ borderRadius: Math.max(0, Math.min(20, parseInt(e.target.value, 10) || 0)) })} />
          </div>
          <div className="layout-field">
            <label>内边距</label>
            <input type="number" min={0} max={24} className="layout-input" value={legendStyle.padding} onChange={(e) => patchLegendStyle({ padding: Math.max(0, Math.min(24, parseInt(e.target.value, 10) || 0)) })} />
          </div>
          <div className="layout-field">
            <label>正文字号</label>
            <input type="number" min={1} max={72} className="layout-input" value={legendStyle.fontSize} onChange={(e) => patchLegendStyle({ fontSize: Math.max(1, Math.min(72, parseInt(e.target.value, 10) || 11)) })} />
          </div>
          <div className="layout-field">
            <label>标题字号</label>
            <input type="number" min={1} max={72} className="layout-input" value={legendStyle.titleFontSize} onChange={(e) => patchLegendStyle({ titleFontSize: Math.max(1, Math.min(72, parseInt(e.target.value, 10) || 13)) })} />
          </div>
          <div className="layout-field">
            <label>文字色</label>
            <input type="color" className="layout-input" value={legendStyle.color} onChange={(e) => patchLegendStyle({ color: e.target.value, titleColor: e.target.value })} />
          </div>
          <div className="layout-legend-checks">
            {layers.map((l: Layer) => {
              const items = listLegendItems(l);
              if (items.length === 0) return null;
              const allKeys = items.map((i) => i.key);
              const setKey = (key: string, on: boolean) => {
                setLegendItemKeys((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(key); else next.delete(key);
                  return next;
                });
              };
              // 栅格/DEM：单行（名称即图层名）
              if (l.type !== 'vector') {
                const item = items[0];
                return (
                  <label key={item.key} className="layout-check-item">
                    <input
                      type="checkbox"
                      checked={legendItemKeys.has(item.key)}
                      onChange={(e) => {
                        setKey(item.key, e.target.checked);
                        emitLayout('LAYOUT_LEGEND_TOGGLE', { layer: l.name, enabled: e.target.checked });
                      }}
                    />
                    <span title={l.name}>{l.name}</span>
                  </label>
                );
              }
              // 矢量：父行（图层，三态）+ 子行（子图层/几何类型）
              const selectedCount = allKeys.filter((k) => legendItemKeys.has(k)).length;
              const allChecked = selectedCount === allKeys.length;
              const someChecked = selectedCount > 0 && !allChecked;
              return (
                <div key={l.id}>
                  <label className="layout-check-item">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      ref={(el) => { if (el) el.indeterminate = someChecked; }}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setLegendItemKeys((prev) => {
                          const next = new Set(prev);
                          allKeys.forEach((k) => { if (on) next.add(k); else next.delete(k); });
                          return next;
                        });
                        emitLayout('LAYOUT_LEGEND_TOGGLE', { layer: l.name, enabled: on });
                      }}
                    />
                    <span title={l.name} style={{ fontWeight: 600 }}>{l.name}</span>
                  </label>
                  {items.map((item) => (
                    <label key={item.key} className={`layout-check-item${item.isSub ? ' is-sub' : ''}`}>
                      <input
                        type="checkbox"
                        checked={legendItemKeys.has(item.key)}
                        onChange={(e) => {
                          setKey(item.key, e.target.checked);
                          emitLayout('LAYOUT_LEGEND_TOGGLE', { sub: item.name, enabled: e.target.checked });
                        }}
                      />
                      <span title={item.name}>{item.name}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>

          <div style={SECTION_LABEL}>自定义图例条目</div>
          <div className="layout-field" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="layout-btn" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => addCustomLegendEntry()}>
              ＋ 新增条目
            </button>
            <button className="layout-btn" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => addCustomLegendEntry(NO_DATA_LEGEND_PRESET)} title="插入系统灰色的「无数据」条目">
              ＋ 无数据（灰）
            </button>
          </div>
          {legendCustomEntries.length === 0 ? (
            <div className="layout-field">
              <span style={{ fontSize: 11, color: '#999' }}>用于补充图层里不存在的类别（如「无数据」）。条目会跟随图例样式并进入导出。</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 6 }}>
              {legendCustomEntries.map((entry, index) => (
                <div key={entry.id} style={{ border: '1px solid #ddd', borderRadius: 4, padding: 6, background: '#fafafa' }}>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input
                      value={entry.label}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { label: e.target.value })}
                      placeholder="条目文字"
                      style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '2px 4px' }}
                    />
                    <button
                      className="layout-btn"
                      style={{ fontSize: 11, padding: '1px 5px' }}
                      title="上移"
                      disabled={index === 0}
                      onClick={() => moveCustomLegendEntry(entry.id, -1)}
                    >↑</button>
                    <button
                      className="layout-btn"
                      style={{ fontSize: 11, padding: '1px 5px' }}
                      title="下移"
                      disabled={index === legendCustomEntries.length - 1}
                      onClick={() => moveCustomLegendEntry(entry.id, 1)}
                    >↓</button>
                    <button
                      className="layout-btn"
                      style={{ fontSize: 11, padding: '1px 5px' }}
                      title="删除"
                      onClick={() => removeCustomLegendEntry(entry.id)}
                    >
                      <ThemedIcon name="close" emoji="✕" size={11} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 4 }}>
                    <select
                      value={entry.geometry}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { geometry: e.target.value as LegendCustomEntry['geometry'] })}
                      style={{ fontSize: 11, padding: '1px 2px' }}
                    >
                      <option value="polygon">面</option>
                      <option value="line">线</option>
                      <option value="point">点</option>
                    </select>
                    <input
                      type="color"
                      value={entry.color}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { color: e.target.value })}
                      title="符号颜色"
                      style={{ width: 28, height: 22, padding: 0, border: '1px solid #ccc', background: 'transparent' }}
                    />
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) patchCustomLegendEntry(entry.id, { color: e.target.value });
                      }}
                      title="从现有色带取色"
                      style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '1px 2px' }}
                    >
                      <option value="">从色带取色…</option>
                      {Array.from(new Set(LEGEND_COLOR_OPTIONS.map((o) => o.group))).map((group) => (
                        <optgroup key={group} label={group}>
                          {LEGEND_COLOR_OPTIONS.filter((o) => o.group === group).map((o) => (
                            <option key={`${group}-${o.color}`} value={o.color}>{o.label}</option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <input
                      type="color"
                      value={entry.outlineColor || '#666666'}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { outlineColor: e.target.value })}
                      title="描边/点边框颜色"
                      style={{ width: 28, height: 22, padding: 0, border: '1px solid #ccc', background: 'transparent' }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 4 }}>
                    <input
                      value={entry.note ?? ''}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { note: e.target.value })}
                      placeholder="说明（可选）"
                      style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '2px 4px' }}
                    />
                    {entry.geometry === 'point' && (
                      <input
                        type="number"
                        min={4}
                        max={20}
                        value={entry.size ?? 10}
                        onChange={(e) => patchCustomLegendEntry(entry.id, { size: Math.max(4, Math.min(20, parseInt(e.target.value, 10) || 10)) })}
                        title="点直径（px）"
                        style={{ width: 48, fontSize: 11, padding: '1px 2px' }}
                      />
                    )}
                    {entry.geometry === 'line' && (
                      <input
                        type="number"
                        min={1}
                        max={6}
                        value={entry.width ?? 3}
                        onChange={(e) => patchCustomLegendEntry(entry.id, { width: Math.max(1, Math.min(6, parseInt(e.target.value, 10) || 3)) })}
                        title="线宽（px）"
                        style={{ width: 48, fontSize: 11, padding: '1px 2px' }}
                      />
                    )}
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={entry.opacity ?? 1}
                      onChange={(e) => patchCustomLegendEntry(entry.id, { opacity: parseFloat(e.target.value) })}
                      title="不透明度"
                      style={{ width: 64 }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={SECTION_LABEL}>属性图表</div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={chartEnabled} onChange={(e) => setChartEnabled(e.target.checked)} /> 显示图表
            </label>
          </div>
          {chartEnabled && (
            <>
              {chartLayers.length === 0 ? (
                <div className="layout-field">
                  <span style={{ fontSize: 11, color: '#999' }}>当前没有含要素的矢量图层，导入或绘制后再试</span>
                </div>
              ) : (
                <>
                  <div className="layout-field">
                    <label>数据图层</label>
                    <select
                      className="layout-input"
                      value={chartLayerId}
                      onChange={(e) => {
                        setChartLayerId(e.target.value);
                        setChartLabelField('');
                        setChartValueFields([]);
                      }}
                    >
                      <option value="">选择图层…</option>
                      {chartLayers.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}（{l.features.length}）</option>
                      ))}
                    </select>
                  </div>
                  <div className="layout-field">
                    <label>图表类型</label>
                    <select className="layout-input" value={chartKind} onChange={(e) => setChartKind(e.target.value as ChartKind)}>
                      <option value="pie">饼图</option>
                      <option value="bar">柱状图</option>
                    </select>
                  </div>
                  <div className="layout-field">
                    <label>分类字段</label>
                    <select className="layout-input" value={chartLabelField} onChange={(e) => setChartLabelField(e.target.value)}>
                      <option value="">选择字段…</option>
                      {chartFields.all.map((f) => <option key={f} value={f}>{f}</option>)}
                    </select>
                  </div>
                  <div className="layout-field" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 3 }}>
                    <label style={{ fontWeight: 600 }}>数值字段（多选 = 分组柱状图）</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 108, overflowY: 'auto', width: '100%' }}>
                      {chartFields.numeric.length === 0 && (
                        <span style={{ fontSize: 11, color: '#999' }}>该图层没有可数值化字段，只能按记录计数</span>
                      )}
                      {chartFields.numeric.map((f) => (
                        <label key={f} style={{ fontSize: 11 }}>
                          <input
                            type="checkbox"
                            checked={chartValueFields.includes(f)}
                            onChange={(e) => {
                              setChartValueFields((prev) => {
                                if (e.target.checked) return prev.includes(f) ? prev : [...prev, f];
                                return prev.filter((x) => x !== f);
                              });
                            }}
                          />{' '}
                          {f}
                        </label>
                      ))}
                    </div>
                    <span style={{ fontSize: 11, color: '#777' }}>
                      {chartValueFields.length === 0
                        ? '未选数值字段：按记录计数'
                        : chartValueFields.length === 1
                          ? `单系列：${chartValueFields[0]}`
                          : `分组：${chartValueFields.length} 个字段`}
                    </span>
                  </div>
                  <div className="layout-field" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
                    <span style={{ fontSize: 11, color: '#555' }}>
                      参与统计 {chartData.counted} / {chartData.totalFeatures} 条
                      {chartData.skipped > 0 && (
                        <span style={{ color: '#b4463f' }}>，已跳过 {chartData.skipped} 条（分类为空或数值非数字）</span>
                      )}
                    </span>
                    <span style={{ fontSize: 11, color: chartData.colorSource === 'symbology' ? '#14532d' : '#777' }}>
                      配色：{chartPalette !== 'symbology'
                        ? `自定义色板（${CATEGORY_PALETTES.find((p) => p.id === chartPalette)?.name ?? chartPalette}）`
                        : chartData.colorSource === 'symbology'
                          ? '取自图层分类符号化（与地图同色）'
                          : '按分类色板预生成（与地图尚未联动）'}
                    </span>
                    {chartData.colorSource !== 'symbology' && !!onApplySymbology && (
                      <button
                        type="button"
                        className="layout-btn"
                        style={{ padding: '3px 10px', fontSize: 11 }}
                        disabled={!chartLabelField}
                        onClick={applyChartCategoryColors}
                      >
                        按「{chartLabelField || '分类字段'}」同步分类配色到地图
                      </button>
                    )}
                  </div>
                  <div className="layout-field">
                    <label>图表标题</label>
                    <input className="layout-input" value={chartTitle} onChange={(e) => setChartTitle(e.target.value)} />
                  </div>
                  <div className="layout-field">
                    <label>宽度 (px)</label>
                    <input
                      type="number"
                      className="layout-input"
                      min={160}
                      max={640}
                      value={chartWidth}
                      onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setChartWidth(Math.max(160, Math.min(640, n))); }}
                    />
                  </div>
                  <div className="layout-field">
                    <label>高度 (px)</label>
                    <input
                      type="number"
                      className="layout-input"
                      min={120}
                      max={480}
                      value={chartHeight}
                      onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) setChartHeight(Math.max(120, Math.min(480, n))); }}
                    />
                  </div>
                  <div className="layout-field">
                    <label>
                      <input type="checkbox" checked={chartShowLegend} onChange={(e) => setChartShowLegend(e.target.checked)} /> 显示图表图例
                    </label>
                  </div>
                  <div className="layout-field">
                    <label>图例排列</label>
                    <select className="layout-input" value={chartLegendOrientation} onChange={(e) => setChartLegendOrientation(e.target.value as ChartLegendOrientation)}>
                      <option value="horizontal">横向</option>
                      <option value="vertical">竖向</option>
                    </select>
                  </div>
                  {chartKind === 'bar' && (
                    <div className="layout-field">
                      <label>柱状方向</label>
                      <select className="layout-input" value={chartBarDirection} onChange={(e) => setChartBarDirection(e.target.value as ChartBarDirection)}>
                        <option value="horizontal">横向</option>
                        <option value="vertical">纵向</option>
                      </select>
                    </div>
                  )}
                  <div className="layout-field">
                    <label>背景色</label>
                    <input
                      type="color"
                      className="layout-input"
                      value={chartBackground === 'none' ? '#ffffff' : chartBackground}
                      onChange={(e) => setChartBackground(e.target.value)}
                    />
                  </div>
                  <div className="layout-field">
                    <label>
                      <input type="checkbox" checked={chartBackground !== 'none'} onChange={(e) => setChartBackground(e.target.checked ? '#ffffff' : 'none')} /> 显示背景
                    </label>
                  </div>
                  <div className="layout-field">
                    <label>边框色</label>
                    <input
                      type="color"
                      className="layout-input"
                      value={chartBorderColor === 'none' ? '#9aa0a6' : chartBorderColor}
                      onChange={(e) => setChartBorderColor(e.target.value)}
                    />
                  </div>
                  <div className="layout-field">
                    <label>
                      <input type="checkbox" checked={chartBorderColor !== 'none'} onChange={(e) => setChartBorderColor(e.target.checked ? '#9aa0a6' : 'none')} /> 显示边框
                    </label>
                  </div>
                  <div className="layout-field">
                    <label>配色方案</label>
                    <select className="layout-input" value={chartPalette} onChange={(e) => setChartPalette(e.target.value)}>
                      <option value="symbology">跟随图层分类符号化</option>
                      {CATEGORY_PALETTES.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}（{p.colors.length} 色）</option>
                      ))}
                    </select>
                  </div>
                  <div className="layout-field" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 3 }}>
                    <label style={{ fontWeight: 600 }}>参与统计项</label>
                    <label style={{ fontSize: 11 }}>
                      <input
                        type="checkbox"
                        checked={chartData.groups.length > 0 && chartData.groups.every((g) => !chartHiddenCategories.has(g.key))}
                        onChange={(e) => {
                          setChartHiddenCategories(e.target.checked
                            ? new Set()
                            : new Set(chartData.groups.map((g) => g.key)));
                        }}
                      /> 全选
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 120, overflowY: 'auto', width: '100%' }}>
                      {chartData.groups.map((g) => (
                        <label key={g.key} style={{ fontSize: 11 }}>
                          <input
                            type="checkbox"
                            checked={!chartHiddenCategories.has(g.key)}
                            onChange={(e) => {
                              setChartHiddenCategories((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.delete(g.key); else next.add(g.key);
                                return next;
                              });
                            }}
                          />{' '}
                          <span style={{ display: 'inline-block', width: 8, height: 8, background: g.color, borderRadius: 1, marginRight: 3 }} />
                          {g.label}（{formatCompactNumber(g.total)}）
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="layout-field">
                    <span style={{ fontSize: 11, color: '#777' }}>可在地图框内拖动图表，右下角方块缩放；数值文字双击即可编辑</span>
                  </div>
                </>
              )}
            </>
          )}

          <div style={SECTION_LABEL}>经纬网 / 方里网</div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={gratEnabled} onChange={(e) => { setGratEnabled(e.target.checked); emitLayout('LAYOUT_GRATICULE_CHANGE', { enabled: e.target.checked, labels: gratLabels, step: gratStep }); }} /> 显示
            </label>
            <label>
              <input type="checkbox" checked={gratLabels} onChange={(e) => { setGratLabels(e.target.checked); emitLayout('LAYOUT_GRATICULE_CHANGE', { labels: e.target.checked, enabled: gratEnabled, step: gratStep }); }} /> 标注
            </label>
          </div>
          <div className="layout-field">
            <label>
              <input type="checkbox" checked={gratRuler} onChange={(e) => setGratRuler(e.target.checked)} /> 边缘标尺（含次级刻度）
            </label>
          </div>
          <div className="layout-field">
            <label>网格类型</label>
            <select
              className="layout-input"
              value={gratMode}
              onChange={(e) => {
                const v = e.target.value as GridMode;
                setGratMode(v);
                setGratStep(0);
                emitLayout('LAYOUT_GRATICULE_CHANGE', { mode: v, crs: gratCrs, step: 0 });
              }}
            >
              <option value="geo">经纬网（度）</option>
              <option value="proj">方里网（米）</option>
            </select>
          </div>
          {gratMode === 'proj' && (
            <div className="layout-field">
              <label>投影坐标系</label>
              <select
                className="layout-input"
                value={gratCrs}
                onChange={(e) => {
                  const v = e.target.value;
                  setGratCrs(v);
                  setGratStep(0);
                  emitLayout('LAYOUT_GRATICULE_CHANGE', { crs: v, mode: gratMode, step: 0 });
                }}
              >
                {gratCrsOptions.map((o) => (
                  <option key={o.code} value={o.code}>{o.code} · {o.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="layout-field">
            <label>线色</label>
            <input type="color" className="layout-input" style={{ padding: 0, height: 26 }} value={gratStyle.color} onChange={(e) => patchGridStyle({ color: e.target.value })} />
          </div>
          <div className="layout-field">
            <label>线宽 {gratStyle.weight}px</label>
            <input type="range" min={0.5} max={3} step={0.5} value={gratStyle.weight} onChange={(e) => patchGridStyle({ weight: parseFloat(e.target.value) })} style={{ width: 96 }} />
          </div>
          <div className="layout-field">
            <label>线型</label>
            <select className="layout-input" value={gratStyle.dash} onChange={(e) => patchGridStyle({ dash: e.target.value })}>
              <option value="">实线</option>
              <option value="5,4">虚线</option>
              <option value="2,2">点线</option>
              <option value="10,3,2,3">点划线</option>
            </select>
          </div>
          <div className="layout-field">
            <label>透明度 {Math.round(gratStyle.opacity * 100)}%</label>
            <input type="range" min={0.1} max={1} step={0.05} value={gratStyle.opacity} onChange={(e) => patchGridStyle({ opacity: parseFloat(e.target.value) })} style={{ width: 96 }} />
          </div>
          <div className="layout-field">
            <label>标注色</label>
            <input type="color" className="layout-input" style={{ padding: 0, height: 26 }} value={gratStyle.labelColor} onChange={(e) => patchGridStyle({ labelColor: e.target.value })} />
          </div>
          <div className="layout-field">
            <label>标注字号</label>
            <input
              type="number"
              className="layout-input"
              min={8}
              max={16}
              value={gratStyle.labelFontSize}
              onChange={(e) => patchGridStyle({ labelFontSize: Math.min(16, Math.max(8, parseInt(e.target.value, 10) || 10)) })}
            />
          </div>
          <div className="layout-field">
            <label>标注底色</label>
            <input
              type="checkbox"
              checked={gratStyle.labelBackground !== 'transparent'}
              onChange={(e) => patchGridStyle({ labelBackground: e.target.checked ? 'rgba(255,255,255,0.88)' : 'transparent' })}
            />
          </div>
          {gratMode === 'geo' && (
            <div className="layout-field">
              <label>标注格式</label>
              <select className="layout-input" value={gratStyle.labelFormat} onChange={(e) => patchGridStyle({ labelFormat: e.target.value as GridLabelFormat })}>
                <option value="decimal">十进制度</option>
                <option value="dms">度分秒</option>
              </select>
            </div>
          )}
          <div className="layout-field">
            <label>间隔</label>
            <select className="layout-input" value={gratStep} onChange={(e) => { const v = Number(e.target.value); setGratStep(v); emitLayout('LAYOUT_GRATICULE_CHANGE', { step: v, enabled: gratEnabled, labels: gratLabels }); }}>
              <option value={0}>自适应（当前 {autoStepText}）</option>
              {(gratMode === 'proj' ? [100, 200, 500, 1000, 2000, 5000, 10000] : GRATICULE_STEPS).map((s) => (
                <option key={s} value={s}>{s}{gratMode === 'proj' ? ' m' : '°'}</option>
              ))}
            </select>
          </div>
        </aside>

        {/* 画布区 */}
        <main ref={canvasRef} className="layout-canvas" data-viewtick={viewTick}>
          {boxZoomOn && (
            <div className="layout-zoom-hint no-print">
              <ThemedIcon name="zoom" emoji="🔍" size={12} className="inline-block align-[-1px] mr-1" />
              框选缩放已开启：在地图框内按住并拖拽矩形，松开后即放大到该范围
            </div>
          )}
          <div
            ref={paperRef}
            className={`layout-paper ${orientation === 'portrait' ? 'portrait' : 'landscape'}`}
            style={{ width: paperDisplay.w, height: paperDisplay.h, maxHeight: 'none', flex: '0 0 auto' }}
          >
            {titleEnabled && (
              <div className="layout-paper-title" contentEditable suppressContentEditableWarning>
                {titleText}
              </div>
            )}
            <div
              ref={frameRef}
              className="layout-map-frame"
              style={{
                border: FRAME_BORDERS[frameBorder],
                ...(frameSize ? { width: frameSize.w, height: frameSize.h, flex: '0 0 auto', margin: 'auto' } : null),
              }}
            >
              {/* 地图容器将被迁移至此 */}
              <div ref={mapSlotRef} className="layout-map-slot" />
              {/* 经纬网边缘标尺：主刻度标注网格值，次刻度细分到下一级 */}
              {gratEnabled && gratRuler && (
                <>
                  <div className="layout-grat-ruler layout-grat-ruler-h" aria-hidden="true">
                    {rulerMinorX.map((x, i) => (
                      <span key={`rx-${i}`} className="layout-grat-minor layout-grat-minor-x" style={{ left: x }} />
                    ))}
                    {rulerMajorX.map((m) => (
                      <span key={`rmx-${m.x}`} className="layout-grat-major layout-grat-major-x" style={{ left: m.x }}>
                        <b style={{ color: gratStyle.labelColor, fontSize: gratStyle.labelFontSize }}>{m.text}</b>
                      </span>
                    ))}
                  </div>
                  <div className="layout-grat-ruler layout-grat-ruler-v" aria-hidden="true">
                    {rulerMinorY.map((y, i) => (
                      <span key={`ry-${i}`} className="layout-grat-minor layout-grat-minor-y" style={{ top: y }} />
                    ))}
                    {rulerMajorY.map((p) => (
                      <span key={`rmy-${p.y}`} className="layout-grat-major layout-grat-major-y" style={{ top: p.y }}>
                        <b style={{ color: gratStyle.labelColor, fontSize: gratStyle.labelFontSize }}>{p.text}</b>
                      </span>
                    ))}
                  </div>
                </>
              )}
              {/* 经纬网标注 overlay */}
              {gratLabelList.map((lb) => (
                <span
                  key={lb.key}
                  className={`grat-label ${lb.cls}`}
                  style={{
                    left: lb.x,
                    top: lb.y,
                    color: gratStyle.labelColor,
                    fontSize: gratStyle.labelFontSize,
                    background: gratStyle.labelBackground === 'transparent' ? 'transparent' : gratStyle.labelBackground,
                    boxShadow: gratStyle.labelBackground === 'transparent' ? 'none' : undefined,
                  }}
                >
                  {lb.text}
                </span>
              ))}
              {/* 指北针 */}
              {northEnabled && (
                <div className="layout-overlay" style={CORNER_STYLES[northPos]}>
                  <NorthArrow style={northStyle} size={56} />
                </div>
              )}
              {/* 比例尺 */}
              {scaleEnabled && map && (
                <div
                  className={`layout-overlay layout-scale-overlay${resizeTarget === 'scale' ? ' is-resizing' : ''}`}
                  style={{ ...overlayStyleOf(scaleFree, scalePos), cursor: resizeTarget === 'scale' ? 'default' : 'move', touchAction: 'none' }}
                  title="直接拖动移动位置；长按开启边长拖动"
                  onPointerDown={(e) => beginOverlayDrag('scale', e)}
                  onPointerMove={moveOverlayDrag}
                  onPointerUp={endOverlayDrag}
                  onPointerCancel={endOverlayDrag}
                >
                  <ScaleBar
                    map={map}
                    style={scaleStyle}
                    width={scaleWidth}
                    segments={scaleSegments}
                    color={scaleColor}
                    fontSize={scaleFontSize}
                    unit={scaleUnit}
                    barHeight={scaleBarHeight}
                    textOverrides={scaleTextOverrides}
                    onTextChange={(id, text) => setScaleTextOverrides((prev) => ({ ...prev, [id]: text }))}
                  />
                  {resizeTarget === 'scale' && (
                    <>
                      <div className="layout-resize-handle h-e" title="拖动调整宽度" onPointerDown={(e) => startOverlayResize('scale', 'w', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                      <div className="layout-resize-handle h-s" title="拖动调整高度" onPointerDown={(e) => startOverlayResize('scale', 'h', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                      <div className="layout-resize-handle h-se" title="拖动调整宽高" onPointerDown={(e) => startOverlayResize('scale', 'wh', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                    </>
                  )}
                </div>
              )}
              {/* 图例 */}
              {legendEnabled && (
                <div
                  className={`layout-overlay layout-legend-overlay${resizeTarget === 'legend' ? ' is-resizing' : ''}`}
                  style={{ ...overlayStyleOf(legendFree, legendPos), cursor: resizeTarget === 'legend' ? 'default' : 'move', touchAction: 'none' }}
                  title="直接拖动移动位置；长按开启边长拖动"
                  onPointerDown={(e) => beginOverlayDrag('legend', e)}
                  onPointerMove={moveOverlayDrag}
                  onPointerUp={endOverlayDrag}
                  onPointerCancel={endOverlayDrag}
                >
                  <Legend
                    layers={layers}
                    selectedKeys={legendItemKeys}
                    customEntries={legendCustomEntries}
                    style={legendStyle}
                    title={legendTitle}
                    onTitleChange={setLegendTitle}
                    textOverrides={legendTextOverrides}
                    onTextChange={(id, text) => setLegendTextOverrides((prev) => ({ ...prev, [id]: text }))}
                    width={legendSize?.w ?? null}
                    height={legendSize?.h ?? null}
                  />
                  {resizeTarget === 'legend' && (
                    <>
                      <div className="layout-resize-handle h-e" title="拖动调整宽度" onPointerDown={(e) => startOverlayResize('legend', 'w', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                      <div className="layout-resize-handle h-s" title="拖动调整高度" onPointerDown={(e) => startOverlayResize('legend', 'h', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                      <div className="layout-resize-handle h-se" title="拖动调整宽高" onPointerDown={(e) => startOverlayResize('legend', 'wh', e)} onPointerMove={moveOverlayResize} onPointerUp={endOverlayResize} onPointerCancel={endOverlayResize} />
                    </>
                  )}
                </div>
              )}
              {/* 属性图表（内联 SVG/DOM，可拖拽与缩放，进入导出） */}
              {chartEnabled && chartLayer && chartLabelField && (
                <div
                  className="layout-overlay layout-chart-overlay"
                  style={{ ...overlayStyleOf(chartFree, 'br'), cursor: 'move', touchAction: 'none' }}
                  title="按住拖拽调整图表位置；拖动右下角方块缩放"
                  onPointerDown={(e) => beginOverlayDrag('chart', e)}
                  onPointerMove={moveOverlayDrag}
                  onPointerUp={endOverlayDrag}
                  onPointerCancel={endOverlayDrag}
                >
                  <AttributeChart
                    kind={chartKind}
                    title={chartTitle}
                    width={chartWidth}
                    height={chartHeight}
                    showLegend={chartShowLegend}
                    data={visibleChartData}
                    background={chartBackground}
                    borderColor={chartBorderColor}
                    legendOrientation={chartLegendOrientation}
                    barDirection={chartBarDirection}
                    textOverrides={chartTextOverrides}
                    onTextChange={(id, text) => setChartTextOverrides((prev) => ({ ...prev, [id]: text }))}
                    onTitleChange={setChartTitle}
                    emptyHint={
                      !chartLabelField
                        ? '请选择分类字段'
                        : chartData.totalFeatures === 0
                          ? '该图层没有要素'
                          : '所选字段无可用数值'
                    }
                  />
                  <div
                    title="拖动缩放图表"
                    onPointerDown={startChartResize}
                    onPointerMove={moveChartResize}
                    onPointerUp={endChartResize}
                    onPointerCancel={endChartResize}
                    style={{
                      position: 'absolute',
                      right: -5,
                      bottom: -5,
                      width: 11,
                      height: 11,
                      background: '#3388ff',
                      border: '1.5px solid #fff',
                      borderRadius: 2,
                      cursor: 'nwse-resize',
                    }}
                  />
                </div>
              )}
              {/* 拖拽调整地图框大小的手柄（悬停地图框时显现） */}
              <div className="layout-frame-handle handle-e" onPointerDown={(e) => startResize(e, 'w')} onPointerMove={onResizeMove} onPointerUp={endResize} onPointerCancel={endResize} />
              <div className="layout-frame-handle handle-s" onPointerDown={(e) => startResize(e, 'h')} onPointerMove={onResizeMove} onPointerUp={endResize} onPointerCancel={endResize} />
              <div className="layout-frame-handle handle-se" onPointerDown={(e) => startResize(e, 'wh')} onPointerMove={onResizeMove} onPointerUp={endResize} onPointerCancel={endResize} />
            </div>
            {/* 小窗口：纸张上的独立覆盖层，内容使用独立存储，不进入主布局配置 */}
            {miniWindow.enabled && (
              <div
                className="layout-mini-window"
                data-testid="layout-mini-window"
                style={{
                  left: `${miniWindow.free?.x ?? 58}%`,
                  top: `${miniWindow.free?.y ?? 58}%`,
                  width: miniWindow.width,
                  height: miniWindow.height,
                }}
              >
                <div
                  className="layout-mini-window-header"
                  title="按住拖动小窗口"
                  onPointerDown={beginMiniWindowDrag}
                  onPointerMove={moveMiniWindowDrag}
                  onPointerUp={endMiniWindowDrag}
                  onPointerCancel={endMiniWindowDrag}
                >
                  <span className="layout-mini-window-title">{miniWindow.title || '附图'}</span>
                  <span
                    className="layout-mini-window-actions no-print"
                    data-html2canvas-ignore="true"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button type="button" title="编辑附图设置" onClick={openMiniWindowEditor}>编辑</button>
                    <button type="button" title="关闭附图（范围与状态保留，可再次打开）" onClick={() => patchMiniWindow({ enabled: false })}>✕</button>
                  </span>
                </div>
                <div
                  className="layout-mini-window-map"
                  data-testid="layout-mini-window-map"
                  data-center={miniWindow.center.join(',')}
                  data-zoom={miniWindow.zoom}
                >
                  <InsetMap
                    layers={layers}
                    visibleLayerIds={miniWindow.visibleLayerIds}
                    center={miniWindow.center}
                    zoom={miniWindow.zoom}
                    basemapId={basemapId}
                    basemapVisible={basemapVisible}
                    tiandituToken={tiandituToken}
                    onViewChange={(center, zoom) => patchMiniWindow({ center, zoom })}
                  />
                </div>
              </div>
            )}
            <div className="layout-paper-footer">
              <span title={gratEnabled && gratMode === 'proj' ? describeCrs(gratCrs) : undefined}>
                坐标系：{gratEnabled
                  ? gratMode === 'proj'
                    ? `方里网 ${gratCrs}（投影坐标系）`
                    : '经纬网（EPSG:4326）'
                  : 'WGS 84 / Web Mercator (EPSG:3857)'}
              </span>
              <span>生产日期：{new Date().toLocaleDateString('zh-CN')}</span>
            </div>
          </div>
        </main>
      </div>

      {/* 小窗口编辑窗：草稿只在点「保存」时提交，关闭/取消不改动已保存内容 */}
      {miniWindowEditorOpen && (
        <div
          className="fixed inset-0 flex items-center justify-center bg-black/40"
          style={{ zIndex: 3000 }}
          data-testid="layout-mini-window-editor"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMiniWindowEditorOpen(false);
          }}
        >
          <div className="bg-surface text-on-surface rounded-xl border border-outline-variant shadow-dialog w-[420px] max-w-[94vw] max-h-[86vh] flex flex-col overflow-hidden select-none">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-outline-variant bg-surface-container">
              <span className="text-sm font-semibold">编辑附图</span>
              <button
                type="button"
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-surface-container-high leading-none"
                title="关闭（不保存本次修改）"
                onClick={() => setMiniWindowEditorOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto">
              <label className="block text-xs">
                <span className="block mb-1 opacity-70">标题</span>
                <input
                  className="w-full rounded border border-outline-variant bg-surface-container px-2 py-1 text-xs"
                  data-testid="layout-mini-window-title"
                  value={miniWindowDraft.title}
                  onChange={(e) => setMiniWindowDraft((prev) => ({ ...prev, title: e.target.value }))}
                />
              </label>
              <div className="rounded border border-outline-variant bg-surface-container px-2 py-2 text-[11px] leading-relaxed">
                <div>中心：{miniWindowDraft.center[0].toFixed(5)}, {miniWindowDraft.center[1].toFixed(5)}</div>
                <div>缩放：{miniWindowDraft.zoom.toFixed(2)}</div>
                <div className="opacity-60 mt-1">
                  附图是一张独立地图：可直接在小窗口内滚轮缩放、拖动平移，保存后固定此范围。
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="block">
                  <span className="block mb-1 opacity-70">宽 (px)</span>
                  <input
                    type="number"
                    min={160}
                    max={900}
                    className="w-full rounded border border-outline-variant bg-surface-container px-2 py-1 text-xs"
                    value={miniWindowDraft.width}
                    onChange={(e) => setMiniWindowDraft((prev) => ({ ...prev, width: parseInt(e.target.value, 10) || 0 }))}
                  />
                </label>
                <label className="block">
                  <span className="block mb-1 opacity-70">高 (px)</span>
                  <input
                    type="number"
                    min={120}
                    max={700}
                    className="w-full rounded border border-outline-variant bg-surface-container px-2 py-1 text-xs"
                    value={miniWindowDraft.height}
                    onChange={(e) => setMiniWindowDraft((prev) => ({ ...prev, height: parseInt(e.target.value, 10) || 0 }))}
                  />
                </label>
              </div>
              <div className="text-xs">
                <span className="block mb-1 opacity-70">图层显示（小窗口独立控制）</span>
                <div className="max-h-36 overflow-y-auto rounded border border-outline-variant bg-surface-container p-2 space-y-1">
                  {layers.length === 0 ? (
                    <span className="opacity-60">暂无图层</span>
                  ) : (
                    layers.map((layer) => {
                      const checked = miniWindowDraft.visibleLayerIds
                        ? miniWindowDraft.visibleLayerIds.includes(layer.id)
                        : layer.visible;
                      return (
                        <label key={layer.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={checked}
                            data-testid={`layout-mini-window-layer-${layer.id}`}
                            onChange={(e) => {
                              setMiniWindowDraft((prev) => {
                                const base =
                                  prev.visibleLayerIds ?? layers.filter((l) => l.visible).map((l) => l.id);
                                const set = new Set(base);
                                if (e.target.checked) set.add(layer.id);
                                else set.delete(layer.id);
                                return { ...prev, visibleLayerIds: Array.from(set) };
                              });
                            }}
                          />
                          <span className="truncate" title={layer.name}>{layer.name}</span>
                          <span className="ml-auto opacity-50">
                            {layer.type === 'vector' ? '矢量' : layer.type === 'dem' ? 'DEM' : '栅格'}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
              <p className="text-[10px] leading-relaxed opacity-60">
                保存后写入独立存储（与主布局配置分开）。附图拥有自己的中心、缩放和图层显示，主图框移动或主界面改图层显隐都不会覆盖它。
              </p>
            </div>
            <div className="px-4 py-2.5 border-t border-outline-variant bg-surface-container flex items-center justify-between">
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg border border-outline-variant text-xs"
                data-testid="layout-mini-window-cancel"
                onClick={() => setMiniWindowEditorOpen(false)}
              >
                关闭
              </button>
              <button
                type="button"
                className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90"
                data-testid="layout-mini-window-save"
                onClick={saveMiniWindowEditor}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
