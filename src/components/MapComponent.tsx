import { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw';
import 'leaflet-draw/dist/leaflet.draw.css';
import type { Feature, FeatureCollection } from 'geojson';
import type {
  Layer,
  DrawTool,
  Symbol,
  LabelPlacement,
  LayerLabelStyle,
  RoiSpec,
  MarkerSymbol,
  CompositeSymbolLayer,
  Symbology,
} from '../types';
import { getSubsetTypeFromGeometry } from '../types';
import { roiSpecFromBounds, roiSpecFromCenterRadius } from '../utils/roi';
import {
  applyStyleOverride,
  effectiveSymbologyFor,
  markerSymbolSvg,
  styleOverrideFor,
  symbolToLeafletOptions,
  symbologySymbolFor,
  withSize,
} from '../utils/symbols';
import { featureDotCount, sampleDotsInFeature } from '../utils/dotDensity';
import { chartSymbolSvg, chartSymbolValues } from '../utils/chartSymbol';
import { getRamp, lerpRampColor } from '../utils/raster/colorRamps';
import * as turf from '@turf/turf';
import { diagnosisBus, createThrottledEmit } from '../utils/diagnosisEventBus';
import { renderDEMToImage, sampleElevation } from '../utils/demRenderer';
import {
  getBasemapById,
  getLabelLayerById,
  applyToken,
  isImageryBasemap,
  DEFAULT_BASEMAP_ID,
} from '../utils/basemaps';
import { createPointMarkerIcon, createPlainDotIcon, isDefaultPointStyle } from '../utils/pointStyleLibrary';
import { buildGrid, formatGridLabel, type GridMode, type GridLabelFormat, type GraticuleData } from '../utils/graticule';
import { formatDms } from '../utils/coordinateFormat';
import { guideAnchorReporter } from '../teachingBridge/guideReporter';
import { probeCount, probeBegin, probeEnd } from '../utils/perfProbe';
import {
  FastLineCanvasLayer,
  isLargeLineFeatureSet,
  toFastLineStyle,
} from './FastLineCanvasLayer';

/** 部分浏览器在兼容鼠标事件上标记来源为触摸；TS 标准库尚未包含该实验字段。 */
function isTouchMouseEvent(ev: MouseEvent): boolean {
  return (ev as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null })
    .sourceCapabilities?.firesTouchEvents === true;
}

/** 标注文字转义（避免用户输入破坏 divIcon 结构） */
function escapeLabelText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 单个图层自动标注的渲染上限（避免要素过多时卡顿） */
const MAX_AUTO_LABELS = 2000;

/** 取要素标注锚点（点=坐标，线/面=中心） */
function labelAnchorOf(feature: Feature): [number, number] | null {
  const g = feature.geometry;
  if (!g) return null;
  if (g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
  if (g.type === 'MultiPoint') return [g.coordinates[0][1], g.coordinates[0][0]];
  try {
    const c = turf.center(feature);
    return [c.geometry.coordinates[1], c.geometry.coordinates[0]];
  } catch {
    return null;
  }
}

/** 字段值 → 标注文本片段（数值最多保留 3 位小数） */
function formatLabelValue(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 1000) / 1000);
  }
  if (typeof raw === 'object') return null;
  return String(raw);
}

/** 套用标注模板：{value} → 字段值，{field} → 字段名 */
function applyLabelTemplate(template: string, value: string, field: string): string {
  const tpl = template && template.trim() ? template : '{value}';
  return tpl.replace(/\{value\}/g, value).replace(/\{field\}/g, field);
}

/** 放置位置 → CSS translate（相对符号锚点） */
function placementTransform(placement: LabelPlacement | undefined, dx: number, dy: number): string {
  switch (placement) {
    case 'top':
      return `translate(calc(-50% + ${dx}px), calc(-100% + ${dy - 4}px))`;
    case 'bottom':
      return `translate(calc(-50% + ${dx}px), calc(0% + ${dy + 4}px))`;
    case 'left':
      return `translate(calc(-100% + ${dx - 4}px), calc(-50% + ${dy}px))`;
    case 'right':
      return `translate(calc(0% + ${dx + 4}px), calc(-50% + ${dy}px))`;
    default:
      return `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
}

/** 标注 span 的内联样式（字体/字号/颜色/描边/旋转/透明度） */
function labelTextStyle(s: LayerLabelStyle, transform: string, scale = 1): string {
  const halo =
    s.haloWidth > 0 && s.haloColor
      ? `text-shadow:0 0 ${s.haloWidth}px ${s.haloColor},0 0 ${s.haloWidth * 1.6}px ${s.haloColor};`
      : '';
  return (
    `font-family:${s.fontFamily};font-size:${s.fontSize * scale}px;` +
    `font-weight:${s.bold ? 700 : 400};font-style:${s.italic ? 'italic' : 'normal'};` +
    `color:${s.color};opacity:${s.opacity};${halo}` +
    `transform:${transform} rotate(${s.rotation}deg);`
  );
}

interface HeatmapPoint {
  lat: number;
  lng: number;
  weight: number;
}

interface HeatmapLayerOptions {
  points: HeatmapPoint[];
  radius: number;
  blur: number;
  opacity: number;
  maxIntensity: number;
  gradient: string[];
  pane?: string;
}

function hexToRgb(hex: string): [number, number, number] {
  const raw = hex.replace('#', '').trim();
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 渐变 → 256 级颜色查找表（热点图 alpha 着色用） */
function buildHeatLut(gradient: string[]): Uint8ClampedArray {
  const colors = (gradient.length ? gradient : ['#2b83ba', '#d7191c']).map(hexToRgb);
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (colors.length - 1);
    const lo = Math.floor(t);
    const hi = Math.min(colors.length - 1, lo + 1);
    const f = t - lo;
    for (let c = 0; c < 3; c++) {
      lut[i * 3 + c] = colors[lo]![c]! + (colors[hi]![c]! - colors[lo]![c]!) * f;
    }
  }
  return lut;
}

/**
 * 热点图 Canvas 图层（点要素密度表面）。
 * 独立于要素渲染：要素本身不画点，由本层累积 alpha 后按渐变着色。
 */
class HeatmapCanvasLayer extends L.Layer {
  private opts: HeatmapLayerOptions;
  private canvas: HTMLCanvasElement | null = null;
  private mapRef: L.Map | null = null;
  private frame = 0;

  constructor(options: HeatmapLayerOptions) {
    super();
    this.opts = options;
  }

  onAdd(map: L.Map): this {
    this.mapRef = map;
    const canvas = L.DomUtil.create('canvas', 'gis-heatmap-layer') as HTMLCanvasElement;
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.opacity = String(this.opts.opacity);
    canvas.style.filter = this.opts.blur > 0 ? `blur(${this.opts.blur}px)` : '';
    const pane = this.opts.pane ? map.getPane(this.opts.pane) : undefined;
    (pane ?? map.getContainer()).appendChild(canvas);
    this.canvas = canvas;
    map.on('moveend zoomend resize', this.redraw, this);
    this.redraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend resize', this.redraw, this);
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }
    this.mapRef = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    return this;
  }

  private redraw = () => {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  };

  private paint() {
    const map = this.mapRef;
    const canvas = this.canvas;
    if (!map || !canvas) return;
    const size = map.getSize();
    const w = Math.max(1, Math.round(size.x));
    const h = Math.max(1, Math.round(size.y));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const pts = this.opts.points;
    if (!pts.length) return;

    let maxWeight = 0;
    for (const p of pts) if (p.weight > maxWeight) maxWeight = p.weight;
    if (maxWeight <= 0) maxWeight = 1;
    const boost = this.opts.maxIntensity > 0 ? this.opts.maxIntensity : 1;
    const radius = Math.max(4, this.opts.radius);

    ctx.globalCompositeOperation = 'lighter';
    for (const p of pts) {
      const cp = map.latLngToContainerPoint([p.lat, p.lng]);
      if (cp.x < -radius || cp.y < -radius || cp.x > w + radius || cp.y > h + radius) continue;
      const intensity = Math.min(1, (p.weight / maxWeight) * boost);
      if (intensity <= 0) continue;
      const g = ctx.createRadialGradient(cp.x, cp.y, 0, cp.x, cp.y, radius);
      g.addColorStop(0, `rgba(255,255,255,${intensity.toFixed(3)})`);
      g.addColorStop(0.45, `rgba(255,255,255,${(intensity * 0.45).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    const lut = buildHeatLut(this.opts.gradient);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]!;
      if (a === 0) continue;
      const base = a * 3;
      data[i] = lut[base]!;
      data[i + 1] = lut[base + 1]!;
      data[i + 2] = lut[base + 2]!;
    }
    ctx.putImageData(img, 0, 0);
  }
}

interface MapComponentProps {
  layers: Layer[];
  activeTool: DrawTool;
  /** 注册“完成当前线/面绘制”命令给外层工具条（平板无右键时使用） */
  onRegisterCompleteShape?: (fn: (() => boolean) | null) => void;
  selectedLayerId: string | null;
  zoomToLayerId?: string | null;
  projectId?: string | null;
  basemapId?: string;
  /** 底图瓦片是否显示（顶栏「底图」单击开关；不影响底图类型记忆） */
  basemapVisible?: boolean;
  tiandituToken?: string;
  /** 当前点绘制样式 id（点样式库） */
  pointDrawStyle?: string;
  /** 当前激活的子图层 ID（新绘制要素归属该子图层） */
  activeSubLayerId?: string | null;
  onFeatureCreated: (feature: Feature, layerId: string) => void;
  onFeatureUpdated: (featureId: string, feature: Feature, layerId: string) => void;
  onFeatureDeleted: (featureId: string, layerId: string) => void;
  onFeatureSelected: (feature: Feature | null) => void;
  onMapMove: (center: [number, number], zoom: number) => void;
  center: [number, number];
  zoom: number;
  /** 布局视图：地图容器已迁入布局地图框，需重算尺寸 */
  layoutMode?: boolean;
  /** 主地图缩放吸附：开启时吸附整级并显示缩放等级；布局视图内始终关闭吸附 */
  zoomSnapEnabled?: boolean;
  /** 布局视图：地图实例就绪回调（供经纬网/比例尺使用） */
  onMapReady?: (map: L.Map) => void;
  /** 布局视图：地图实例销毁回调 */
  onMapDestroy?: () => void;
  /** 地图级经纬线配置（非布局视图也显示） */
  graticule?: {
    enabled: boolean;
    color?: string;
    dash?: string;
    weight?: number;
    opacity?: number;
    interval?: number;
    /** 网格类型：经纬网 / 方里网 */
    mode?: GridMode;
    /** 方里网使用的投影坐标系 */
    crs?: string;
    /** 标注样式 */
    labelColor?: string;
    labelFontSize?: number;
    labelBackground?: string;
    labelFormat?: GridLabelFormat;
  };
  /** 框选缩放（放大镜）模式：光标变放大镜，长按拖拽矩形，松手后地图放大到该范围 */
  boxZoomActive?: boolean;
  /** 地图单击拾取模式：单击回传坐标（用于像元点查） */
  pickMode?: boolean;
  onCoordinatePick?: (lat: number, lng: number) => void;
  /** 退出拾取模式（平板可点浮层按钮，桌面也可右键/Esc） */
  onCancelCoordinatePick?: () => void;
  /** 属性表高亮叠加层：仅高亮某一类像元，其余透明 */
  highlightOverlay?: {
    url: string;
    bounds: [[number, number], [number, number]];
    opacity?: number;
    /** 高亮期间需要压暗的底图栅格图层 id */
    dimLayerId?: string;
  } | null;
  /** 在地图中心显示准星 */
  centerCrosshair?: boolean;
  /** 地图画完 ROI：回传参数（由 store 建 ROI 图层） */
  onRoiCreated?: (spec: RoiSpec) => void;
  /** 地图画完 POI：回传经纬度 */
  onPoiCreated?: (lng: number, lat: number) => void;
  /** 拖动 ROI 中心手柄 */
  onRoiCenterMoved?: (layerId: string, center: [number, number]) => void;
  /** 拖动 POI 标记 */
  onPoiMoved?: (layerId: string, featureId: string, lng: number, lat: number) => void;
  /** 定位请求（变化的 nonce 触发 flyTo） */
  locateRequest?: { lng: number; lat: number; zoom?: number; nonce: number } | null;
  /** 周边检索指引虚线（仅可视化） */
  nearbyLinks?: { from: [number, number]; to: [number, number] }[];
}

/**
 * 缩放结束时（zoom 事件）Leaflet 会立刻清理旧缩放层的瓦片；平板触屏网络较慢时，
 * 新层瓦片往往仍在加载，旧层被清掉后底图会短暂空白，肉眼即“瓦片闪烁”。
 * 这里在当前层尚未加载完成时保留旧层瓦片，等当前层 load（或全部失败）后再清理，
 * 使新旧瓦片叠加过渡，避免缩放结束瞬间露出空白。
 */
function retainPrevTilesWhileLoading(tileLayer: L.TileLayer): void {
  type GridTile = { coords: { z: number }; loaded?: number };
  type PrunableGridLayer = {
    _pruneTiles?: () => void;
    _tiles?: Record<string, GridTile>;
    _tileZoom?: number;
  };
  const layer = tileLayer as unknown as PrunableGridLayer;
  const originalPrune = layer._pruneTiles;
  if (typeof originalPrune !== 'function') return;
  let pending = false;
  layer._pruneTiles = function (this: PrunableGridLayer) {
    const currentZoom = this._tileZoom;
    const currentTiles = this._tiles
      ? Object.values(this._tiles).filter((t) => t.coords.z === currentZoom)
      : [];
    // 当前缩放层还有瓦片未加载完：先保留旧层，待 load 后再清理
    if (currentTiles.length > 0 && currentTiles.some((t) => !t.loaded)) {
      if (!pending) {
        pending = true;
        tileLayer.once('load', () => {
          pending = false;
          originalPrune.call(layer);
        });
      }
      return;
    }
    originalPrune.call(this);
  };
}

const defaultIcon = L.icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

L.Marker.prototype.options.icon = defaultIcon;

const styleMap: Record<string, L.PathOptions> = {
  // 默认点符号用蓝色：卫星影像下比深绿更醒目（与点样式库 / 绘制预览的 #3388ff 对齐）
  point: { color: '#3388ff', fillColor: '#3388ff', weight: 2, fillOpacity: 0.8 },
  line: { color: '#8a5a2b', fillColor: '#8a5a2b', weight: 3, fillOpacity: 0.6 },
  polygon: { color: '#2f7d4f', fillColor: '#2f7d4f', weight: 2, fillOpacity: 1 },
};

export default function MapComponent({
  layers,
  activeTool,
  onRegisterCompleteShape,
  selectedLayerId,
  zoomToLayerId,
  projectId,
  basemapId = DEFAULT_BASEMAP_ID,
  basemapVisible = true,
  tiandituToken,
  pointDrawStyle = 'default',
  activeSubLayerId = null,
  onFeatureCreated,
  onFeatureUpdated,
  onFeatureDeleted,
  onFeatureSelected,
  center,
  zoom,
  onMapMove,
  layoutMode = false,
  zoomSnapEnabled = false,
  onMapReady,
  onMapDestroy,
  graticule,
  boxZoomActive = false,
  pickMode = false,
  onCoordinatePick,
  onCancelCoordinatePick,
  highlightOverlay = null,
  centerCrosshair = false,
  onRoiCreated,
  onPoiCreated,
  onRoiCenterMoved,
  onPoiMoved,
  locateRequest = null,
  nearbyLinks = [],
}: MapComponentProps) {
  probeCount('map.render');
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  // 地图初始化时读取当前吸附开关；后续变化由下方 effect 同步到 Leaflet options
  const zoomSnapEnabledRef = useRef(zoomSnapEnabled);
  zoomSnapEnabledRef.current = zoomSnapEnabled;
  // 最新图层列表（长按右键读高程时按需取 DEM）
  const layersRef = useRef(layers);
  layersRef.current = layers;
  // 大要素线图层点击回调需要读取最新工具与回调，避免矢量渲染 effect 因工具切换重建
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const onFeatureSelectedRef = useRef(onFeatureSelected);
  onFeatureSelectedRef.current = onFeatureSelected;
  const onFeatureDeletedRef = useRef(onFeatureDeleted);
  onFeatureDeletedRef.current = onFeatureDeleted;
  /** 大要素线图层（等高线等）走独立高性能 Canvas 渲染，不逐要素创建 Leaflet 图层 */
  const fastLineLayersRef = useRef<
    Map<
      string,
      {
        layer: FastLineCanvasLayer;
        features: Feature[];
        symbol: Layer['symbol'];
        symbology: Layer['symbology'];
        featureSubsets: Layer['featureSubsets'];
        styleFn: unknown;
        paneName: string;
      }
    >
  >(new Map());

  // 底图与注记图层
  const basemapLayerRef = useRef<L.TileLayer | null>(null);
  const labelsLayerRef = useRef<L.TileLayer | null>(null);

  // 编辑图层组 - 所有可编辑要素都在这里
  const drawnItemsRef = useRef<L.FeatureGroup>(new L.FeatureGroup());

  // ROI / POI 专用图层组：不进入编辑组，避免 leaflet-draw 直接改派生几何
  const roiPoiGroupRef = useRef<L.FeatureGroup | null>(null);
  
  // 栅格图层管理
  const rasterLayersRef = useRef<Map<string, L.ImageOverlay>>(new Map());
  // DEM 动态渲染缓存：仅当 DEM 数据或渲染配置变化时才重建，避免图层闪烁
  const demDataRefsRef = useRef<Map<string, unknown>>(new Map());
  const demRenderSigRef = useRef<Map<string, string>>(new Map());
  // 普通栅格渲染指纹（rasterUrl）：色带修改后 rasterUrl 变化，需要重建 ImageOverlay
  const rasterSigRef = useRef<Map<string, string>>(new Map());
  
  // Leaflet 图层到要素ID的映射
  const layerToFeatureMapRef = useRef<Map<L.Layer, { featureId: string; layerId: string; fp?: string }>>(new Map());

  // 标记程序化移动，避免与用户拖拽形成反馈环路
  const isProgrammaticMoveRef = useRef(false);
  
  // 要素ID到Leaflet图层的映射
  const featureToLayerMapRef = useRef<Map<string, L.Layer>>(new Map());

  // 热点图 Canvas 图层（每次矢量渲染重建）
  const heatmapLayersRef = useRef<L.Layer[]>([]);
  
  const drawControlRef = useRef<L.Control.Draw | null>(null);
  /** 当前线/面绘制 handler：供工具条“完成当前图形”和平板长按调用 */
  const completeActiveShapeRef = useRef<((() => boolean) | null)>(null);
  const [isReady, setIsReady] = useState(false);

  // 拾取模式 / 回调：用 ref 保存，避免地图事件在初始化时被闭包固化
  const pickModeRef = useRef(pickMode);
  const onCoordinatePickRef = useRef(onCoordinatePick);
  const onCancelCoordinatePickRef = useRef(onCancelCoordinatePick);
  useEffect(() => {
    pickModeRef.current = pickMode;
  }, [pickMode]);
  useEffect(() => {
    onCoordinatePickRef.current = onCoordinatePick;
  }, [onCoordinatePick]);
  useEffect(() => {
    onCancelCoordinatePickRef.current = onCancelCoordinatePick;
  }, [onCancelCoordinatePick]);

  // 地图级经纬线
  const mapGraticuleLayerRef = useRef<L.LayerGroup | null>(null);
  const mapGraticuleLabelsRef = useRef<HTMLDivElement | null>(null);

  // 解析要素的生效符号（优先级：要素 symbolOverride > 子图层 symbol > 图层 symbol > 默认 null）
  const resolveFeatureSymbol = useCallback((feature: Feature, layer?: Layer): Symbol | null => {
    if (feature.properties?._bufferStyle) return null; // buffer 有专有样式
    const symbolOverride = feature.properties?.symbolOverride;
    if (symbolOverride) return symbolOverride;
    // 边框/透明度覆盖独立于设色：叠加在解析结果上，不改色块颜色
    const styleOverride = styleOverrideFor(layer, feature);
    // 分类/分级符号化优先于子图层/图层单一符号
    const sySymbol = symbologySymbolFor(layer, feature);
    if (sySymbol) return applyStyleOverride(sySymbol, styleOverride);
    const subLayerId = feature.properties?.subLayerId as string | undefined;
    if (layer?.featureSubsets?.length && subLayerId) {
      const sub = layer.featureSubsets.find(s => s.id === subLayerId);
      if (sub?.symbol) return applyStyleOverride(sub.symbol, styleOverride);
    }
    if (layer?.symbol) return applyStyleOverride(layer.symbol, styleOverride);
    return null;
  }, []);

  // 符号指纹：symbol 内容变化时触发点要素重建（双圆层级/内圆等结构变化无法 setStyle）
  const symbolFingerprint = useCallback((feature: Feature, layer?: Layer): string => {
    const sym = resolveFeatureSymbol(feature, layer);
    // 子图层/图层符号化按要素生效；点密度/图标/组合符号结构由配置决定，必须进入指纹
    const sy = effectiveSymbologyFor(layer, feature);
    const structural =
      sy && (sy.kind === 'dotDensity' || sy.kind === 'chart' || sy.kind === 'composite')
        ? JSON.stringify(sy)
        : '';
    return (sym ? JSON.stringify(sym) : 'default') + structural;
  }, [resolveFeatureSymbol]);

  // Get feature style
  const getFeatureStyle = useCallback((feature: Feature, layer?: Layer): L.PathOptions => {
    // Check if this is a buffer with custom style
    const bufferStyle = feature.properties?._bufferStyle;
    if (bufferStyle) {
      return {
        color: bufferStyle.color,
        fillColor: bufferStyle.fillColor,
        weight: bufferStyle.weight,
        fillOpacity: bufferStyle.fillOpacity,
        dashArray: bufferStyle.dashArray,
        lineCap: bufferStyle.lineCap,
        lineJoin: bufferStyle.lineJoin,
      };
    }

    const resolved = resolveFeatureSymbol(feature, layer);
    if (resolved) {
      return symbolToLeafletOptions(resolved) as L.PathOptions;
    }

    // Default styles based on geometry type
    const geomType = feature.geometry.type;
    if (geomType.startsWith('Point')) {
      return styleMap.point;
    } else if (geomType === 'LineString') {
      return styleMap.line;
    } else if (geomType === 'Polygon') {
      return styleMap.polygon;
    }
    return styleMap.polygon;
  }, [symbolToLeafletOptions, resolveFeatureSymbol]);

  /**
   * 点符号 → Leaflet 图层。
   * 圆形单圆用 canvas circleMarker（性能好）；形状/旋转/双圆/偏移用内联 SVG divIcon，
   * 与图例样本共用 markerSymbolSvg（C9）。
   */
  const createSymbolPointLayer = useCallback(
    (symbol: MarkerSymbol, latlng: L.LatLng, pane: string, offset?: [number, number]): L.Layer => {
      const hasOffset = !!offset && (offset[0] !== 0 || offset[1] !== 0);
      const complex =
        symbol.shape !== 'circle' || (symbol.angle || 0) !== 0 || (symbol.innerSize || 0) > 0 || hasOffset;
      if (complex) {
        const size = Math.max(4, Math.round(symbol.size));
        return L.marker(latlng, {
          icon: L.divIcon({
            className: 'gis-symbol-svg-icon',
            html: markerSymbolSvg(symbol),
            iconSize: [size, size],
            iconAnchor: [size / 2 + (offset?.[0] ?? 0), size / 2 + (offset?.[1] ?? 0)],
          }),
          pane,
          keyboard: false,
          interactive: true,
        });
      }
      return L.circleMarker(latlng, {
        pane,
        radius: symbol.size / 2,
        fillColor: symbol.color,
        fillOpacity: symbol.opacity,
        color: symbol.outlineColor,
        weight: symbol.outlineWidth,
      });
    },
    [],
  );

  /** 组合符号单层：按 sizeField / colorField 驱动尺寸与颜色 */
  const compositeLayerSymbol = useCallback(
    (sl: CompositeSymbolLayer, feature: Feature, stats: Map<string, { min: number; max: number }>): Symbol => {
      let sym = sl.symbol;
      if (sl.sizeField && sl.sizeRange) {
        const st = stats.get(sl.sizeField);
        const n = Number(feature.properties?.[sl.sizeField]);
        if (st && Number.isFinite(n) && st.max > st.min) {
          const t = Math.max(0, Math.min(1, (n - st.min) / (st.max - st.min)));
          sym = withSize(sym, sl.sizeRange[0] + t * (sl.sizeRange[1] - sl.sizeRange[0]));
        }
      }
      if (sl.colorField) {
        const st = stats.get(sl.colorField);
        const n = Number(feature.properties?.[sl.colorField]);
        if (st && Number.isFinite(n)) {
          const t = st.max > st.min ? Math.max(0, Math.min(1, (n - st.min) / (st.max - st.min))) : 0.5;
          const color = lerpRampColor(getRamp(sl.rampId || 'spectral').stops, t);
          sym = sym.type === 'fill' ? { ...sym, fillColor: color } : { ...sym, color };
        }
      }
      if (sl.opacity !== undefined && sl.opacity !== null) {
        sym = sym.type === 'fill' ? { ...sym, fillOpacity: sl.opacity } : { ...sym, opacity: sl.opacity };
      }
      return sym;
    },
    [],
  );

  /** 面/线要素的图表锚点 */
  const featureAnchor = useCallback((feature: Feature): L.LatLng | null => {
    const g = feature.geometry;
    if (g.type === 'Point') return L.latLng(g.coordinates[1]!, g.coordinates[0]!);
    try {
      const c = turf.center(feature as never);
      return L.latLng(c.geometry.coordinates[1]!, c.geometry.coordinates[0]!);
    } catch {
      return null;
    }
  }, []);

  // Initialize map
  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    const map = L.map(mapRef.current, {
      center: center,
      zoom: zoom,
      preferCanvas: true,
      zoomControl: false,
      // 默认关闭吸附（连续缩放）；布局视图内由下方 effect 强制关闭
      zoomSnap: zoomSnapEnabledRef.current ? 1 : 0,
      // 不限制缩放与拖动范围：影像之外显示空白区域，可自由拖动查看
      // （只显示一幅影像由底图 noWrap 保证，不在此处限制地图）
    });

    // 底图由 basemap useEffect 单独初始化与切换，避免硬编码

    // 教学引导：地图平移/缩放/尺寸变化后触发锚点重测（只影响位置上报时机）
    map.on('move zoom moveend zoomend resize', () => guideAnchorReporter.poke());


    // 编辑图层组添加到地图
    drawnItemsRef.current.addTo(map);

    // 地图移动事件 - 仅响应用户操作，跳过程序化移动
    map.on('moveend', () => {
      if (isProgrammaticMoveRef.current) {
        isProgrammaticMoveRef.current = false;
        return;
      }
      const c = map.getCenter();
      onMapMove([c.lat, c.lng], map.getZoom());
    });

    // ========== 诊断埋点 ==========
    
    // 节流发送函数（高频事件用）
    const throttledDiagEmit = createThrottledEmit(1000);
    
    // 地图点击探索
    map.on('click', (e: L.LeafletMouseEvent) => {
      // 像元拾取模式：单击回传坐标，不触发常规地图点击
      if (pickModeRef.current) {
        onCoordinatePickRef.current?.(e.latlng.lat, e.latlng.lng);
        return;
      }
      diagnosisBus.emit({
        projectId: projectId || 'unknown',
        action: 'MAP_CLICK_EXPLORE',
        target: 'map_canvas',
        parameters: {
          lat: e.latlng.lat,
          lng: e.latlng.lng,
          zoom: map.getZoom(),
        },
        metadata: { source: 'user' },
      });
    });

    // 地图缩放
    map.on('zoomend', () => {
      const newZoom = map.getZoom();
      throttledDiagEmit({
        projectId: projectId || 'unknown',
        action: 'MAP_ZOOM',
        target: 'map_view',
        parameters: {
          zoom: newZoom,
          center: { lat: map.getCenter().lat, lng: map.getCenter().lng },
        },
        metadata: { source: 'user' },
      });
    });

    // 地图平移（节流）
    map.on('moveend', () => {
      const c = map.getCenter();
      throttledDiagEmit({
        projectId: projectId || 'unknown',
        action: 'MAP_PAN',
        target: 'map_view',
        parameters: {
          center: { lat: c.lat, lng: c.lng },
          zoom: map.getZoom(),
        },
        metadata: { source: 'user' },
      });
    });

    // ========== 诊断埋点结束 ==========

    mapInstanceRef.current = map;
    // 调试句柄：供诊断脚本精确读取地图状态与 hook 视野方法
    if (typeof window !== 'undefined') {
      (window as unknown as Record<string, unknown>).__gisMap = map;
    }
    // 向父组件上报地图实例（布局视图等模块使用）
    onMapReady?.(map);
    setIsReady(true);

    return () => {
      onMapDestroy?.();
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [projectId]);

  // 缩放吸附开关：主地图按设置生效，布局视图内始终关闭（自由缩放）
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;
    const snapOn = zoomSnapEnabled && !layoutMode;
    map.options.zoomSnap = snapOn ? 1 : 0;
    if (snapOn) {
      // 重新开启吸附时把当前连续缩放等级归整，避免显示与瓦片层级不一致
      const z = map.getZoom();
      const snapped = Math.round(z);
      if (Math.abs(snapped - z) > 1e-6) map.setZoom(snapped, { animate: false });
    }
  }, [zoomSnapEnabled, layoutMode, isReady]);

  // 拾取模式：光标改为十字准线
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;
    const el = map.getContainer();
    el.style.cursor = pickMode ? 'crosshair' : '';
    return () => {
      el.style.cursor = '';
    };
  }, [pickMode, isReady]);

  // 拾取模式：平板没有 Esc/右键，提供可见的“取消拾取”按钮；桌面右键同样可退出。
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady || !pickMode) return;
    const container = map.getContainer();
    const bar = document.createElement('div');
    bar.className = 'gis-pick-cancel';
    const hint = document.createElement('span');
    hint.className = 'gis-pick-cancel-hint';
    hint.textContent = '单击地图取点';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '取消拾取';
    button.dataset.testid = 'gis-pick-cancel-button';
    let touchHandled = false;
    const cancel = (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
      onCancelCoordinatePickRef.current?.();
    };
    const onTouchEnd = (ev: TouchEvent) => {
      touchHandled = true;
      window.setTimeout(() => { touchHandled = false; }, 700);
      cancel(ev);
    };
    const onClick = (ev: MouseEvent) => {
      if (touchHandled || isTouchMouseEvent(ev)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      cancel(ev);
    };
    button.addEventListener('touchend', onTouchEnd, { passive: false });
    button.addEventListener('click', onClick);
    bar.append(hint, button);
    const stopPropagation = (ev: Event) => ev.stopPropagation();
    bar.addEventListener('pointerdown', stopPropagation);
    bar.addEventListener('touchstart', stopPropagation, { passive: true });
    bar.addEventListener('touchend', stopPropagation);
    bar.addEventListener('click', stopPropagation);
    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      onCancelCoordinatePickRef.current?.();
    };
    container.appendChild(bar);
    container.addEventListener('contextmenu', onContextMenu, true);
    return () => {
      button.removeEventListener('touchend', onTouchEnd);
      button.removeEventListener('click', onClick);
      container.removeEventListener('contextmenu', onContextMenu, true);
      bar.remove();
    };
  }, [pickMode, isReady]);

  // 属性表高亮叠加层：只显示所选类别的像元，其余透明
  const highlightLayerRef = useRef<L.ImageOverlay | null>(null);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;
    if (highlightLayerRef.current) {
      map.removeLayer(highlightLayerRef.current);
      highlightLayerRef.current = null;
    }
    if (!highlightOverlay || !highlightOverlay.url) return;
    // 压暗原栅格，让所选类别（原色图层）在图中跳出来
    const dimTarget = highlightOverlay.dimLayerId
      ? rasterLayersRef.current.get(highlightOverlay.dimLayerId) ?? null
      : null;
    const prevOpacity = dimTarget?.options.opacity ?? 1;
    dimTarget?.setOpacity(0.3);
    const overlay = L.imageOverlay(highlightOverlay.url, L.latLngBounds(highlightOverlay.bounds), {
      opacity: highlightOverlay.opacity ?? 1,
      zIndex: 460,
      interactive: false,
    });
    overlay.addTo(map);
    highlightLayerRef.current = overlay;
    return () => {
      dimTarget?.setOpacity(prevOpacity);
      if (highlightLayerRef.current) {
        map.removeLayer(highlightLayerRef.current);
        highlightLayerRef.current = null;
      }
    };
  }, [highlightOverlay, isReady]);

  // 地图中心准星
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady || !centerCrosshair) return;
    const icon = L.divIcon({
      className: 'gis-center-crosshair',
      html:
        '<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">' +
        '<circle cx="14" cy="14" r="5" fill="none" stroke="#14532d" stroke-width="1.6"/>' +
        '<path d="M14 0v8M14 20v8M0 14h8M20 14h8" stroke="#14532d" stroke-width="1.6"/>' +
        '</svg>',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    const marker = L.marker(map.getCenter(), { icon, interactive: false, keyboard: false }).addTo(map);
    const sync = () => marker.setLatLng(map.getCenter());
    map.on('move', sync);
    return () => {
      map.off('move', sync);
      map.removeLayer(marker);
    };
  }, [centerCrosshair, isReady]);

  // 桌面：按住右键显示坐标/高程，保持右键并单击左键复制。
  // 平板：单指长按显示读数，松手后保留浮层，可点“复制坐标”；无需左右键组合。
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;
    const drawing = ['point', 'line', 'polygon', 'rectangle', 'circle'].includes(activeTool);
    if (drawing || boxZoomActive || pickMode) return;

    const container = map.getContainer();
    const readout = document.createElement('div');
    readout.className = 'gis-coord-readout';
    readout.style.display = 'none';
    container.appendChild(readout);
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'gis-coord-copy';
    copyButton.textContent = '复制坐标';
    copyButton.style.display = 'none';
    readout.appendChild(copyButton);

    let holdTimer = 0;
    let resetTimer = 0;
    let touchHoldTimer = 0;
    let touchStart: { id: number; x: number; y: number } | null = null;
    let touchLatLng: L.LatLng | null = null;
    let touchReadoutPinned = false;
    let suppressTouchClick = false;
    let suppressClickResetTimer = 0;
    let active = false;
    let lastLatLng: L.LatLng | null = null;

    /** 从含 DEM 的图层采样高程；不在任何 DEM 覆盖范围内返回 null */
    const sampleDem = (lat: number, lng: number): { value: number; layerName: string } | null => {
      for (const layer of layersRef.current) {
        if (!layer.demData) continue;
        const value = sampleElevation(layer.demData, lng, lat);
        if (value !== null) return { value, layerName: layer.name };
      }
      return null;
    };

    /** 读数两行：坐标 + 高程（无 DEM 覆盖时只显示坐标）；保留复制按钮节点 */
    const paint = (latLng: L.LatLng, elev: { value: number; layerName: string } | null) => {
      const coord = `${formatDms(latLng.lat, 'lat')}, ${formatDms(latLng.lng, 'lng')}`;
      let text = readout.querySelector('.gis-coord-text') as HTMLDivElement | null;
      if (!text) {
        text = document.createElement('div');
        text.className = 'gis-coord-text';
        readout.insertBefore(text, copyButton);
      }
      text.innerHTML = elev
        ? `<div>${coord}</div><div class="gis-coord-elev">高程 ${Math.round(elev.value)} m · ${escapeLabelText(elev.layerName)}</div>`
        : `<div>${coord}</div>`;
    };

    const emitElevationQuery = (latLng: L.LatLng) => {
      const elev = sampleDem(latLng.lat, latLng.lng);
      if (!elev) return;
      diagnosisBus.emit({
        projectId: projectId || 'unknown',
        action: 'DEM_QUERY_ELEVATION',
        target: 'map_view',
        parameters: {
          lat: latLng.lat,
          lng: latLng.lng,
          elevation: Math.round(elev.value),
          layerName: elev.layerName,
        },
        metadata: { source: 'user' },
      });
    };

    const placeReadout = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      const maxLeft = Math.max(8, rect.width - 230);
      const maxTop = Math.max(8, rect.height - 105);
      readout.style.left = `${Math.min(maxLeft, Math.max(8, clientX - rect.left + 14))}px`;
      readout.style.top = `${Math.min(maxTop, Math.max(8, clientY - rect.top + 12))}px`;
    };

    const hide = () => {
      active = false;
      touchReadoutPinned = false;
      readout.style.display = 'none';
      copyButton.style.display = 'none';
      window.clearTimeout(resetTimer);
    };

    const updateFromEvent = (ev: MouseEvent) => {
      placeReadout(ev.clientX, ev.clientY);
      lastLatLng = map.mouseEventToLatLng(ev);
      paint(lastLatLng, sampleDem(lastLatLng.lat, lastLatLng.lng));
    };

    const onMouseDown = (ev: MouseEvent) => {
      // 触摸长按后浏览器可能补发兼容 mousedown；不能把它当成“右键按住 + 左键复制”。
      if (isTouchMouseEvent(ev) || suppressTouchClick) return;
      if ((ev.target as HTMLElement | null)?.closest?.('.gis-coord-readout')) return;
      if (ev.button === 2) {
        window.clearTimeout(holdTimer);
        updateFromEvent(ev);
        holdTimer = window.setTimeout(() => {
          active = true;
          readout.style.display = 'block';
          if (!lastLatLng) return;
          const elev = sampleDem(lastLatLng.lat, lastLatLng.lng);
          paint(lastLatLng, elev);
          // 仅当该点落在含高程数据的图层上时上报读高程事件
          if (elev) emitElevationQuery(lastLatLng);
        }, 420);
      } else if (ev.button === 0 && active) {
        // 保持右键按住时单击左键：复制当前坐标到剪贴板，并抑制地图点击
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (lastLatLng) {
          const text = `${lastLatLng.lat.toFixed(6)}, ${lastLatLng.lng.toFixed(6)}`;
          void navigator.clipboard?.writeText(text).catch(() => undefined);
          let textNode = readout.querySelector('.gis-coord-text');
          if (!textNode) {
            textNode = document.createElement('div');
            textNode.className = 'gis-coord-text';
            readout.insertBefore(textNode, copyButton);
          }
          textNode.textContent = `已复制 ${text} ✓`;
          window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            if (lastLatLng) paint(lastLatLng, sampleDem(lastLatLng.lat, lastLatLng.lng));
          }, 900);
        }
      }
    };

    const onMouseMove = (ev: MouseEvent) => {
      // 触摸后浏览器补发的兼容 mousemove 不应把长按读数移动到手指/按钮位置。
      if (isTouchMouseEvent(ev)) return;
      if (active) updateFromEvent(ev);
      else if (ev.buttons === 2) updateFromEvent(ev);
    };

    const onMouseUp = (ev: MouseEvent) => {
      if (ev.button === 2) {
        window.clearTimeout(holdTimer);
        hide();
      }
    };

    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
    };

    // ---- 触摸长按读数（与地图平移/双指缩放互斥） ----
    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length !== 1) {
        window.clearTimeout(touchHoldTimer);
        touchStart = null;
        return;
      }
      const touch = ev.touches[0];
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.('.leaflet-control, .gis-coord-readout, button, input, a')) return;
      if (touchReadoutPinned) hide();
      const rect = container.getBoundingClientRect();
      touchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
      touchLatLng = map.containerPointToLatLng([touch.clientX - rect.left, touch.clientY - rect.top]);
      window.clearTimeout(touchHoldTimer);
      touchHoldTimer = window.setTimeout(() => {
        if (!touchStart || !touchLatLng) return;
        touchReadoutPinned = true;
        suppressTouchClick = true;
        active = true;
        placeReadout(touchStart.x, touchStart.y);
        paint(touchLatLng, sampleDem(touchLatLng.lat, touchLatLng.lng));
        readout.style.display = 'block';
        copyButton.style.display = 'inline-block';
        // 抑制状态在手指抬起时再开始计时，避免长按超过 800ms 后提前失效。
        suppressTouchClick = true;
        emitElevationQuery(touchLatLng);
        try { navigator.vibrate?.(12); } catch { /* ignore */ }
      }, 560);
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (!touchStart || ev.touches.length !== 1) return;
      const touch = ev.touches[0];
      if (Math.abs(touch.clientX - touchStart.x) > 10 || Math.abs(touch.clientY - touchStart.y) > 10) {
        window.clearTimeout(touchHoldTimer);
        touchStart = null;
      }
    };

    const onTouchEnd = () => {
      window.clearTimeout(touchHoldTimer);
      touchStart = null;
      if (touchReadoutPinned) {
        // 兼容 touchend 后延迟约 300ms 才到来的合成 click；若浏览器未派发 click，
        // 稍后自动解除，避免吞掉下一次正常点选。
        window.clearTimeout(suppressClickResetTimer);
        suppressClickResetTimer = window.setTimeout(() => { suppressTouchClick = false; }, 800);
      } else {
        active = false;
      }
    };

    const legacyCopy = (text: string) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      ta.remove();
      return copied;
    };

    const onCopyTouchCoordinate = async (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!touchLatLng && !lastLatLng) return;
      const point = touchLatLng ?? lastLatLng!;
      const text = `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
      // touchend/click 仍处于用户手势中，先尝试兼容性最好的同步复制；
      // 失败再使用 Clipboard API（部分浏览器仅允许安全上下文）。
      let copied = legacyCopy(text);
      if (!copied && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          copied = false;
        }
      }
      const textNode = readout.querySelector('.gis-coord-text');
      if (textNode) textNode.textContent = copied ? `已复制 ${text} ✓` : `复制失败，请长按选择读数`;
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        if (touchLatLng) paint(touchLatLng, sampleDem(touchLatLng.lat, touchLatLng.lng));
        else if (lastLatLng) paint(lastLatLng, sampleDem(lastLatLng.lat, lastLatLng.lng));
      }, 1800);
    };
    let copyTouchHandled = false;
    const onCopyTouchEnd = (ev: TouchEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      copyTouchHandled = true;
      window.setTimeout(() => { copyTouchHandled = false; }, 700);
      void onCopyTouchCoordinate(ev);
    };
    const onCopyClick = (ev: MouseEvent) => {
      // touchend 已直接执行过，忽略随后的兼容 click，避免重复复制。
      if (copyTouchHandled || isTouchMouseEvent(ev)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      void onCopyTouchCoordinate(ev);
    };
    copyButton.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    copyButton.addEventListener('touchstart', (ev) => ev.stopPropagation(), { passive: true });
    copyButton.addEventListener('touchend', onCopyTouchEnd, { passive: false });
    copyButton.addEventListener('click', onCopyClick);

    // 复制用的左键单击不应触发地图点击事件
    const onClickCapture = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.('.gis-coord-readout')) return;
      if (suppressTouchClick) {
        suppressTouchClick = false;
        window.clearTimeout(suppressClickResetTimer);
        suppressClickResetTimer = 0;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      if (active && !touchReadoutPinned && ev.button === 0) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') hide();
    };

    container.addEventListener('mousedown', onMouseDown, true);
    container.addEventListener('mousemove', onMouseMove);
    container.addEventListener('mouseup', onMouseUp);
    container.addEventListener('contextmenu', onContextMenu);
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });
    container.addEventListener('click', onClickCapture, true);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(resetTimer);
      window.clearTimeout(touchHoldTimer);
      window.clearTimeout(suppressClickResetTimer);
      copyButton.removeEventListener('touchend', onCopyTouchEnd);
      copyButton.removeEventListener('click', onCopyClick);
      container.removeEventListener('mousedown', onMouseDown, true);
      container.removeEventListener('mousemove', onMouseMove);
      container.removeEventListener('mouseup', onMouseUp);
      container.removeEventListener('contextmenu', onContextMenu);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
      container.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDown);
      readout.remove();
    };
  }, [activeTool, isReady, boxZoomActive, pickMode, projectId]);

  // 容器尺寸同步：Leaflet 只监听 window resize，容器自身尺寸变化（布局模式迁移 DOM、
  // 面板/侧栏布局变化等）不会自动重算 map._size。一旦过期，瓦片就只在旧尺寸范围内请求，
  // 表现为底图只覆盖一部分且缩放、切换底图都无法恢复（_size 挂在 map 实例上）。
  useEffect(() => {
    const el = mapRef.current;
    const map = mapInstanceRef.current;
    if (!el || !map || !isReady) return;
    let timer: number | null = null;
    const syncSize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        // 宿主以 display:none 隐藏 iframe 时容器尺寸读作 0：此时重算会把 map._size 写成 0，
        // 恢复显示后 Leaflet 不会自行纠正（表现为底图只铺一部分），必须跳过等真正可见再算。
        if (!el.clientWidth || !el.clientHeight) return;
        map.invalidateSize({ animate: false });
      }, 120);
    };
    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    // 显隐切换兜底：部分浏览器 display:none 不会派发 0 尺寸的 ResizeObserver 回调，
    // 恢复可见时（visibilitychange）主动补算一次尺寸。
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncSize();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    // 建图后补算一次，修正首次挂载时容器尺寸尚未稳定的情况
    syncSize();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [isReady]);

  // 布局模式切换（含退出）：DOM 迁入/迁出布局地图框后立即重算一次尺寸
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const t = window.setTimeout(() => mapInstanceRef.current?.invalidateSize({ animate: false }), 80);
    return () => window.clearTimeout(t);
  }, [layoutMode]);

  // 底图初始化与切换
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const basemap = getBasemapById(basemapId) || getBasemapById(DEFAULT_BASEMAP_ID);
    if (!basemap) return;

    const token = tiandituToken || '';

    // 切换底图前校正视口尺寸：若此前尺寸缓存已过期，新底图也能立即铺满整个容器
    map.invalidateSize({ animate: false });

    // 移除旧底图与注记
    if (basemapLayerRef.current) {
      map.removeLayer(basemapLayerRef.current);
      basemapLayerRef.current = null;
    }
    if (labelsLayerRef.current) {
      map.removeLayer(labelsLayerRef.current);
      labelsLayerRef.current = null;
    }
    // 为画布添加/移除 basemap-imagery 类用于样式适配
    if (basemapId !== 'none' && (basemap.category === 'imagery')) {
      mapRef.current?.classList.add('basemap-imagery');
    } else {
      mapRef.current?.classList.remove('basemap-imagery');
    }

    // 特殊选项：关闭底图 / 手动隐藏底图
    if (!basemapVisible || basemapId === 'none') {
      return;
    }

    // 添加新底图
    const url = applyToken(basemap.url, token);
    const tileLayer = L.tileLayer(url, {
      attribution: basemap.attribution,
      maxZoom: basemap.maxZoom ?? 19,
      minZoom: basemap.minZoom ?? 0,
      subdomains: basemap.subdomains || 'abc',
      tileSize: basemap.tileSize ?? 256,
      // 禁止经度方向世界副本平铺，避免缩小后出现多个水平拼接的重复影像
      noWrap: true,
      // 利用浏览器缓存与瓦片复用
      keepBuffer: 2,
      updateWhenIdle: true,
      updateWhenZooming: false,
    });
    // 平板触屏缩放结束后保留旧层瓦片直到新层加载完成，避免空白闪烁
    retainPrevTilesWhileLoading(tileLayer);
    tileLayer.addTo(map);
    // 置于最底层，避免覆盖矢量与栅格
    tileLayer.bringToBack();
    basemapLayerRef.current = tileLayer;

    // 影像底图叠加注记
    if (basemap.needsLabels && basemap.labelsLayerId) {
      const labelSrc = getLabelLayerById(basemap.labelsLayerId);
      if (labelSrc) {
        const labelUrl = applyToken(labelSrc.url, token);
        const labelLayer = L.tileLayer(labelUrl, {
          attribution: labelSrc.attribution,
          maxZoom: labelSrc.maxZoom ?? 19,
          subdomains: labelSrc.subdomains || 'abc',
          noWrap: true,
          pane: 'overlayPane',
        });
        retainPrevTilesWhileLoading(labelLayer);
        labelLayer.addTo(map);
        labelsLayerRef.current = labelLayer;
      }
    }

    // 影像模式下为容器加 class，便于矢量要素自动加深描边
    if (isImageryBasemap(basemap.id)) {
      mapRef.current?.classList.add('basemap-imagery');
    } else {
      mapRef.current?.classList.remove('basemap-imagery');
    }
  }, [basemapId, basemapVisible, tiandituToken]);

  // ========== 地图级经纬线（非布局视图也可开启） ==========
  const rebuildMapGraticule = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const cfg = graticule;
    const enabled = !!cfg?.enabled && !layoutMode;
    // 清理旧图层与标注
    if (mapGraticuleLayerRef.current) {
      map.removeLayer(mapGraticuleLayerRef.current);
      mapGraticuleLayerRef.current = null;
    }
    if (mapGraticuleLabelsRef.current) {
      mapGraticuleLabelsRef.current.remove();
      mapGraticuleLabelsRef.current = null;
    }
    if (!enabled) return;

    // 独立 pane（与布局视图共用 graticule-pane，位于瓦片之上、要素之下）
    if (!map.getPane('graticule-pane')) {
      const pane = map.createPane('graticule-pane');
      pane.style.zIndex = '350';
      pane.style.pointerEvents = 'none';
    }
    const renderer = L.svg({ pane: 'graticule-pane' });
    const group = (mapGraticuleLayerRef.current = L.layerGroup());

    const color = cfg?.color || '#3d3d3d';
    const dash = cfg?.dash ?? '5,4';
    const weight = cfg?.weight ?? 1;
    const opacity = cfg?.opacity ?? 0.6;
    const mode: GridMode = cfg?.mode === 'proj' ? 'proj' : 'geo';
    const labelColor = cfg?.labelColor || color;
    const labelFontSize = cfg?.labelFontSize ?? 10;
    const labelBackground = cfg?.labelBackground ?? 'rgba(255,255,255,0.88)';
    const labelFormat: GridLabelFormat = cfg?.labelFormat ?? 'decimal';

    // 方里网依赖投影坐标系；构建失败（坐标系不覆盖视野等）时清空并退出，不静默画错网格
    let data: GraticuleData;
    try {
      data = buildGrid(map, { mode, crs: cfg?.crs, step: cfg?.interval || 0 });
    } catch {
      return;
    }

    for (const line of data.lines) {
      L.polyline(line.coords, {
        color,
        weight,
        dashArray: dash,
        opacity,
        interactive: false,
        renderer,
      }).addTo(group);
    }
    group.addTo(map);

    // 边缘网格标注（绝对定位标注覆盖在地图容器上）
    const container = map.getContainer();
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:400;overflow:hidden;';
    const labelCss = (extra: string) =>
      `position:absolute;${extra};background:${labelBackground};color:${labelColor};font-size:${labelFontSize}px;` +
      'line-height:1;padding:1px 3px;border-radius:3px;box-shadow:0 0 0 1px rgba(0,0,0,0.15);';
    for (const m of data.meridianLabels) {
      const el = document.createElement('div');
      el.textContent = formatGridLabel(m.value, 'meridian', data, labelFormat);
      el.style.cssText = labelCss(`left:${m.x}px;top:${m.y + 3}px;transform:translate(-50%,0)`);
      overlay.appendChild(el);
    }
    for (const p of data.parallelLabels) {
      const el = document.createElement('div');
      el.textContent = formatGridLabel(p.value, 'parallel', data, labelFormat);
      el.style.cssText = labelCss(`left:${p.x + 3}px;top:${p.y}px;transform:translate(0,-50%)`);
      overlay.appendChild(el);
    }
    container.appendChild(overlay);
    mapGraticuleLabelsRef.current = overlay;
  }, [graticule, layoutMode]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    rebuildMapGraticule();
    const handler = () => rebuildMapGraticule();
    map.on('moveend', handler);
    map.on('zoomend', handler);
    return () => {
      map.off('moveend', handler);
      map.off('zoomend', handler);
      if (mapGraticuleLayerRef.current) {
        map.removeLayer(mapGraticuleLayerRef.current);
        mapGraticuleLayerRef.current = null;
      }
      if (mapGraticuleLabelsRef.current) {
        mapGraticuleLabelsRef.current.remove();
        mapGraticuleLabelsRef.current = null;
      }
    };
  }, [rebuildMapGraticule]);

  // Render vector layers - 将所有矢量要素添加到编辑层
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady) return;

    const perfT0 = probeBegin();
    let perfVisited = 0;
    let perfCreated = 0;
    let perfUpdated = 0;
    let perfRemoved = 0;
    const map = mapInstanceRef.current;
    const currentFeatureKeys = new Set<string>();
    const currentFastLayerIds = new Set<string>();

    // 热点图是独立的 Canvas 图层：每轮矢量渲染先清空，再按当前配置重建
    heatmapLayersRef.current.forEach((l) => map.removeLayer(l));
    heatmapLayersRef.current = [];

    // ROI / POI 图层单独成组，不进入可编辑组
    const getRoleGroup = () => {
      if (!roiPoiGroupRef.current) {
        roiPoiGroupRef.current = L.featureGroup().addTo(map);
      }
      return roiPoiGroupRef.current;
    };
    const removeRendered = (l: L.Layer) => {
      drawnItemsRef.current.removeLayer(l);
      roiPoiGroupRef.current?.removeLayer(l);
    };

    layers.forEach((layer, layerIdx) => {
      if (layer.type !== 'vector' || !layer.visible) return;
      const isRoleLayer = layer.role === 'roi' || layer.role === 'poi';
      const targetGroup = isRoleLayer ? getRoleGroup() : drawnItemsRef.current;

      // 每个矢量图层独立 pane：后加载/后排序的图层绘制在其上（对应 QGIS 图层顺序）
      // 起始 360 高于经纬线 pane(350)，步长 5 保证 40 层以内仍低于标注 pane(600)
      const paneName = `layer-pane-${layer.id}`;
      let pane = map.getPane(paneName);
      if (!pane) pane = map.createPane(paneName);
      pane.style.zIndex = String(360 + layerIdx * 5);
      // 图层透明度：矢量图层此前只有栅格走 setOpacity，滑条对矢量无效；这里按图层 pane 统一生效
      pane.style.opacity = layer.opacity == null || layer.opacity >= 1 ? '' : String(Math.max(0, layer.opacity));

      // 子图层可见性判断：隐藏子图层（或无归属且同类型默认子图层隐藏）的要素不渲染
      const isFeatureVisible = (feature: Feature): boolean => {
        const subsets = layer.featureSubsets;
        if (!subsets || subsets.length === 0) return true;
        const fSubLayerId = (feature.properties as Record<string, unknown> | undefined)?.subLayerId as string | undefined;
        let sub = fSubLayerId ? subsets.find(s => s.id === fSubLayerId) : undefined;
        if (!sub) {
          // 兼容旧数据：按几何类型回退到同类型第一个子图层
          sub = subsets.find(s => s.type === getSubsetTypeFromGeometry(feature.geometry));
        }
        if (!sub) return true;
        return sub.visible;
      };

      // 大要素线图层（等高线 / 等值线等）：整层交给高性能 Canvas 渲染，
      // 不逐要素创建 L.Polyline，避免上万条线在建层与缩放重绘时卡顿。
      const hasSpecialSymbology =
        (layer.symbology &&
          ['heatmap', 'dotDensity', 'chart', 'composite'].includes(layer.symbology.kind)) ||
        (layer.featureSubsets ?? []).some(
          (sub) =>
            sub.symbology &&
            ['heatmap', 'dotDensity', 'chart', 'composite'].includes(sub.symbology.kind)
        );
      if (!isRoleLayer && !hasSpecialSymbology && isLargeLineFeatureSet(layer.features)) {
        currentFastLayerIds.add(layer.id);
        const features = layer.features;
        const clickHandler = (feature: Feature) => {
          const tool = activeToolRef.current;
          if (
            ['point', 'line', 'polygon', 'rectangle', 'circle', 'roi-rect', 'roi-circle', 'poi'].includes(
              tool
            )
          ) {
            return;
          }
          if (tool === 'delete') {
            const fid = (feature.properties as Record<string, unknown> | undefined)?.id as
              | string
              | undefined;
            if (fid) onFeatureDeletedRef.current(fid, layer.id);
            return;
          }
          onFeatureSelectedRef.current(feature);
        };
        const prev = fastLineLayersRef.current.get(layer.id);
        const same =
          prev &&
          prev.features === features &&
          prev.symbol === layer.symbol &&
          prev.symbology === layer.symbology &&
          prev.featureSubsets === layer.featureSubsets &&
          prev.styleFn === getFeatureStyle &&
          prev.paneName === paneName;
        if (same && prev) {
          prev.layer.setClickHandler(clickHandler);
        } else {
          if (prev) {
            map.removeLayer(prev.layer);
            fastLineLayersRef.current.delete(layer.id);
          }
          const fastLayer = new FastLineCanvasLayer(features, {
            pane: paneName,
            layerId: layer.id,
            styleOf: (feature) => toFastLineStyle(getFeatureStyle(feature, layer)),
            filter: isFeatureVisible,
            onFeatureClick: clickHandler,
          });
          map.addLayer(fastLayer);
          fastLineLayersRef.current.set(layer.id, {
            layer: fastLayer,
            features,
            symbol: layer.symbol,
            symbology: layer.symbology,
            featureSubsets: layer.featureSubsets,
            styleFn: getFeatureStyle,
            paneName,
          });
        }
        return;
      }

      // 组合符号的字段驱动范围：整层预计算一次，避免逐要素扫描。
      // 图层符号化与各子图层符号化都可能配置组合符号，需全部纳入统计。
      const compositeStats = new Map<string, { min: number; max: number }>();
      const compositeSources: Extract<Symbology, { kind: 'composite' }>[] = [];
      if (layer.symbology?.kind === 'composite') compositeSources.push(layer.symbology);
      for (const sub of layer.featureSubsets || []) {
        if (sub.symbology?.kind === 'composite') compositeSources.push(sub.symbology);
      }
      for (const sy of compositeSources) {
        for (const sl of sy.symbolLayers) {
          for (const fld of [sl.sizeField, sl.colorField]) {
            if (!fld || compositeStats.has(fld)) continue;
            let min = Infinity;
            let max = -Infinity;
            for (const ft of layer.features || []) {
              const n = Number(ft.properties?.[fld]);
              if (Number.isFinite(n)) {
                if (n < min) min = n;
                if (n > max) max = n;
              }
            }
            if (Number.isFinite(min)) compositeStats.set(fld, { min, max });
          }
        }
      }

      // 热点图按「生效的符号化对象」聚合点集（图层级/各子图层级互不混淆）
      const heatmapScopes = new Map<Symbology, HeatmapPoint[]>();

      layer.features?.forEach((feature, idx) => {
        // 隐藏子图层的要素不进入 currentFeatureKeys，由清理阶段从地图移除
        if (!isFeatureVisible(feature)) return;
        perfVisited += 1;

        const featureSy = effectiveSymbologyFor(layer, feature);
        const featureId = feature.properties?.id || `feature-${layer.id}-${idx}`;

        // 热点图：单个点几何不落图，收集坐标后由 Canvas 图层统一绘制密度表面
        if (featureSy?.kind === 'heatmap') {
          const geom = feature.geometry;
          let weight = 1;
          if (featureSy.field) {
            const n = Number(feature.properties?.[featureSy.field]);
            if (Number.isFinite(n)) weight = Math.max(0, n);
          }
          if (geom?.type === 'Point') {
            const list = heatmapScopes.get(featureSy) ?? [];
            list.push({ lng: geom.coordinates[0], lat: geom.coordinates[1], weight });
            heatmapScopes.set(featureSy, list);
          } else if (geom?.type === 'MultiPoint') {
            const list = heatmapScopes.get(featureSy) ?? [];
            for (const [lng, lat] of geom.coordinates) list.push({ lat, lng, weight });
            heatmapScopes.set(featureSy, list);
          }
          return;
        }

        // 要素键必须带 layerId：不同图层的要素 id 可能相同，只用 featureId 会互相覆盖
        const featureKey = `${layer.id}-${featureId}`;
        const fp = symbolFingerprint(feature, layer);
        const key = `${featureKey}-${fp}`;
        currentFeatureKeys.add(key);

        // 如果要素已存在，检查是否需要更新
        const existingLayer = featureToLayerMapRef.current.get(featureKey);
        if (existingLayer) {
          const existingInfo = layerToFeatureMapRef.current.get(existingLayer);
          // 符号内容变化（双圆层级/内圆/图标等结构变化无法 setStyle）：移除旧渲染走重建
          if (existingInfo && existingInfo.fp !== undefined && existingInfo.fp !== fp) {
            removeRendered(existingLayer);
            layerToFeatureMapRef.current.delete(existingLayer);
            featureToLayerMapRef.current.delete(featureKey);
          } else {
            // 更新样式
            const style = getFeatureStyle(feature, layer);
            if (existingLayer instanceof L.LayerGroup) {
              // 双圆点结构（边框圆+内圆）：fp 未变说明符号内容未变，渲染已正确。
              // 禁止对 LayerGroup 统一 setStyle——外层 path options 会覆盖内圆的
              // 独立样式（innerColor/stroke:false/小半径），导致双圆视觉退化为单圆
              // （fp 变化的结构更新已在上方重建分支处理）
            } else if (existingLayer instanceof L.Path) {
              existingLayer.setStyle(style);
            }
            perfUpdated += 1;
            return;
          }
        }

        // 创建新的 Leaflet 图层
        const style = getFeatureStyle(feature, layer);
        const geojsonLayer = L.geoJSON(feature, {
          style,
          pane: paneName,
          pointToLayer: (feat: Feature, latlng: L.LatLng) => {
            // 0) POI 图层：可拖拽定位标记，拖动写回经纬度
            if (layer.role === 'poi') {
              const marker = L.marker(latlng, {
                icon: createPointMarkerIcon('default'),
                draggable: true,
                keyboard: false,
                pane: paneName,
                zIndexOffset: 500,
              });
              const fid = (feat.properties as Record<string, unknown> | undefined)?.id as string | undefined;
              marker.on('dragend', () => {
                if (!fid) return;
                const p = marker.getLatLng();
                onPoiMoved?.(layer.id, fid, p.lng, p.lat);
              });
              return marker;
            }
            // 1) 要素级 POI 样式（点样式库，非默认）渲染为 POI 图标标记
            const poiStyleId = feature.properties?.pointStyle as string | undefined;
            if (poiStyleId && !isDefaultPointStyle(poiStyleId)) {
              return L.marker(latlng, { icon: createPointMarkerIcon(poiStyleId), pane: paneName });
            }
            // 2) 图标符号：把属性图表画在要素锚点（按要素生效的符号化，支持子图层）
            const sy = featureSy;
            if (sy && sy.kind === 'chart') {
              const sz = Math.max(12, Math.round(sy.chart.size));
              const values = chartSymbolValues(feat, sy.chart);
              return L.marker(latlng, {
                icon: L.divIcon({
                  className: 'gis-chart-symbol',
                  html: chartSymbolSvg(values, sy.chart.type, sz, sy.chart.showLabels),
                  iconSize: [sz, sz],
                  iconAnchor: [sz / 2, sz / 2],
                }),
                pane: paneName,
                keyboard: false,
                interactive: true,
              });
            }
            // 3) 符号中的 emoji 图标（symbol.icon）
            const resolved = resolveFeatureSymbol(feature, layer);
            const markerSym = resolved?.type === 'marker' ? resolved : null;
            if (markerSym?.icon) {
              return L.marker(latlng, {
                icon: createPointMarkerIcon(markerSym.icon, markerSym.outlineColor || markerSym.color),
                pane: paneName,
              });
            }
            // 4) 普通点：圆/方/三角/星形/十字 + 旋转 + 双圆，统一由 createSymbolPointLayer 处理
            const st = style as Record<string, unknown>;
            const size = markerSym?.size ?? (((st.radius as number) || 4) * 2);
            const fallback: MarkerSymbol = markerSym ?? {
              type: 'marker',
              size,
              color: (st.fillColor as string) || '#3388ff',
              opacity: (st.fillOpacity as number) ?? 1,
              outlineColor: (st.color as string) || '#ffffff',
              outlineWidth: (st.weight as number) ?? 2,
              shape: 'circle',
              angle: 0,
            };
            return createSymbolPointLayer(fallback, latlng, paneName);
          },
        });

        // 点密度 / 图标符号（面）/ 组合符号：一个要素对应一个图层组
        const sySpecial = featureSy;
        if (
          sySpecial &&
          (sySpecial.kind === 'dotDensity' || sySpecial.kind === 'chart' || sySpecial.kind === 'composite')
        ) {
          // FeatureGroup：子图层事件会冒泡到组上，且整组一次增删，避免子图层残留
          const group = L.featureGroup();
          const attach = (l: L.Layer) => {
            group.addLayer(l);
          };

          if (sySpecial.kind === 'composite') {
            for (const sl of sySpecial.symbolLayers) {
              const sym = compositeLayerSymbol(sl, feature, compositeStats);
              const gl = L.geoJSON(feature, {
                pane: paneName,
                style: symbolToLeafletOptions(sym) as L.PathOptions,
                pointToLayer: (_f: Feature, ll: L.LatLng) =>
                  sym.type === 'marker'
                    ? createSymbolPointLayer(sym, ll, paneName, sl.offset)
                    : L.circleMarker(ll, { pane: paneName, radius: 4 }),
              });
              gl.eachLayer(attach);
            }
          } else {
            // 点密度几何本身透明；图表保留默认几何作为承载
            geojsonLayer.eachLayer(attach);
            if (sySpecial.kind === 'dotDensity') {
              const count = featureDotCount(
                feature,
                sySpecial.fields,
                sySpecial.dotValue,
                sySpecial.maxDotsPerFeature,
              );
              const pts = sampleDotsInFeature(feature, count, sySpecial.seedSalt ?? 0);
              const dotColor = sySpecial.dotColor || '#37474f';
              for (const [lat, lng] of pts) {
                attach(
                  L.circleMarker([lat, lng], {
                    pane: paneName,
                    radius: Math.max(1, sySpecial.dotSize / 2),
                    fillColor: dotColor,
                    fillOpacity: 0.9,
                    color: dotColor,
                    weight: 0.4,
                  }),
                );
              }
            } else {
              // 点要素的图表已由 pointToLayer 生成，这里只补面/线的锚点图表，
              // 否则同一要素会叠两个饼图（曾实测 12 点渲染成 24 个图标）
              const isPointGeom = feature.geometry?.type === 'Point' || feature.geometry?.type === 'MultiPoint';
              const anchor = isPointGeom ? null : featureAnchor(feature);
              if (anchor) {
                const sz = Math.max(12, Math.round(sySpecial.chart.size));
                const values = chartSymbolValues(feature, sySpecial.chart);
                attach(
                  L.marker(anchor, {
                    icon: L.divIcon({
                      className: 'gis-chart-symbol',
                      html: chartSymbolSvg(values, sySpecial.chart.type, sz, sySpecial.chart.showLabels),
                      iconSize: [sz, sz],
                      iconAnchor: [sz / 2, sz / 2],
                    }),
                    pane: paneName,
                    keyboard: false,
                    interactive: true,
                  }),
                );
              }
            }
          }

          group.on('click', () => onFeatureSelected(feature));
          targetGroup.addLayer(group);
          layerToFeatureMapRef.current.set(group, { featureId, layerId: layer.id, fp });
          featureToLayerMapRef.current.set(featureKey, group);
          perfCreated += 1;
          return;
        }

        // 获取创建的图层（geoJSON 可能创建多个子图层）
        geojsonLayer.eachLayer((l: L.Layer) => {
          // 添加到目标组（ROI/POI 进独立组，其余进可编辑组）
          targetGroup.addLayer(l);
          
          // 存储映射关系
          layerToFeatureMapRef.current.set(l, { featureId, layerId: layer.id, fp });
          featureToLayerMapRef.current.set(featureKey, l);
          
          // 点击选择
          l.on('click', () => {
            onFeatureSelected(feature);
          });
        });
        perfCreated += 1;
      });

      // 为本图层收集到的热点图创建 Canvas 图层（按符号化作用域分组）
      heatmapScopes.forEach((points, sy) => {
        if (sy.kind !== 'heatmap' || points.length === 0) return;
        const heat = new HeatmapCanvasLayer({
          points,
          radius: sy.radius,
          blur: sy.blur,
          opacity: sy.opacity,
          maxIntensity: sy.maxIntensity,
          gradient: sy.gradient,
          pane: paneName,
        });
        heat.addTo(map);
        heatmapLayersRef.current.push(heat);
      });
    });

    // 移除不存在的要素：键必须与上面 add 时完全一致（曾因多了 layerIdx 导致每轮都删光自己）
    layerToFeatureMapRef.current.forEach((info, l) => {
      const key = `${info.layerId}-${info.featureId}-${info.fp ?? 'default'}`;
      if (!currentFeatureKeys.has(key)) {
        removeRendered(l);
        layerToFeatureMapRef.current.delete(l);
        featureToLayerMapRef.current.delete(`${info.layerId}-${info.featureId}`);
        perfRemoved += 1;
      }
    });

    // 移除不再使用高性能路径 / 已隐藏 / 已删除的线图层
    fastLineLayersRef.current.forEach((entry, layerId) => {
      if (currentFastLayerIds.has(layerId)) return;
      map.removeLayer(entry.layer);
      fastLineLayersRef.current.delete(layerId);
    });

    probeEnd('map.effect.vector', perfT0, {
      layers: layers.length,
      visited: perfVisited,
      created: perfCreated,
      updated: perfUpdated,
      removed: perfRemoved,
    });
  }, [layers, isReady, getFeatureStyle, symbolToLeafletOptions, onFeatureSelected, onPoiMoved]);

  // ROI 中心拖拽手柄：派生几何只读，地图侧只允许平移中心
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;
    const group = L.layerGroup().addTo(map);
    layers.forEach((layer) => {
      if (layer.type !== 'vector' || !layer.visible || layer.role !== 'roi' || !layer.roi) return;
      const [lng, lat] = layer.roi.center;
      const icon = L.divIcon({
        className: '',
        html:
          '<div style="width:18px;height:18px;border-radius:50%;background:#f59e0b;border:2px solid #fff;' +
          'box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;' +
          'font-size:10px;line-height:1;color:#fff;cursor:move">✥</div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      const marker = L.marker([lat, lng], {
        icon,
        draggable: true,
        autoPan: true,
        keyboard: false,
        zIndexOffset: 900,
      }).addTo(group);
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        onRoiCenterMoved?.(layer.id, [p.lng, p.lat]);
      });
    });
    return () => {
      map.removeLayer(group);
    };
  }, [layers, isReady, onRoiCenterMoved]);

  // POI 定位：nonce 变化时飞入并闪一个高亮环
  const locateNonceRef = useRef(-1);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady || !locateRequest) return;
    if (locateNonceRef.current === locateRequest.nonce) return;
    locateNonceRef.current = locateRequest.nonce;
    map.flyTo([locateRequest.lat, locateRequest.lng], locateRequest.zoom ?? 16, { duration: 0.8 });
    const ring = L.circleMarker([locateRequest.lat, locateRequest.lng], {
      radius: 18,
      color: '#ef4444',
      weight: 2,
      fill: false,
      dashArray: '4 4',
      interactive: false,
    }).addTo(map);
    const timer = window.setTimeout(() => map.removeLayer(ring), 2500);
    return () => window.clearTimeout(timer);
  }, [locateRequest, isReady]);

  // 周边检索指引虚线（仅可视化，不参与任何统计）
  const nearbyLinksSig = nearbyLinks.map((l) => `${l.from.join(',')}|${l.to.join(',')}`).join(';');
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady || !nearbyLinksSig) return;
    const group = L.layerGroup().addTo(map);
    nearbyLinksSig.split(';').forEach((pair) => {
      const [fromStr, toStr] = pair.split('|');
      const from = fromStr.split(',').map(Number) as [number, number];
      const to = toStr.split(',').map(Number) as [number, number];
      L.polyline(
        [
          [from[1], from[0]],
          [to[1], to[0]],
        ],
        { color: '#ef4444', weight: 1.5, dashArray: '6 6', opacity: 0.9, interactive: false },
      ).addTo(group);
    });
    return () => {
      map.removeLayer(group);
    };
  }, [nearbyLinksSig, isReady]);

  // 渲染矢量图层标注（手工 LayerLabel + 按字段配置实时生成的自动标注）
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isReady) return;

    const group = L.layerGroup().addTo(map);

    layers.forEach((layer) => {
      if (layer.type !== 'vector' || !layer.visible) return;

      // 1) 手工放置 / 旧版一次性生成的标注（静态坐标）
      (layer.labels ?? []).forEach((label) => {
        if (!label.visible) return;
        const s = label.style;
        const dx = s.offset?.[0] ?? 0;
        const dy = s.offset?.[1] ?? 0;
        const icon = L.divIcon({
          className: 'layer-label-wrap',
          html:
            `<span class="layer-label-text" style="` +
            labelTextStyle(s, placementTransform('center', dx, dy)) +
            `">${escapeLabelText(label.text)}</span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker(label.position, {
          icon,
          interactive: false,
          keyboard: false,
          zIndexOffset: 700,
        }).addTo(group);
      });

      // 2) 字段配置：按要素实时取值生成标注（要素增删/属性变更后自动同步）
      const config = layer.labelConfig;
      if (!config || !config.enabled || !config.field) return;
      const s = config.style;
      const scale = config.sizeScale ?? 1;
      const dx = s.offset?.[0] ?? 0;
      const dy = s.offset?.[1] ?? 0;
      const transform = placementTransform(config.placement, dx, dy);

      let placed = 0;
      for (const feature of layer.features) {
        if (placed >= MAX_AUTO_LABELS) break;
        const anchor = labelAnchorOf(feature);
        if (!anchor) continue;
        const raw = (feature.properties as Record<string, unknown> | undefined)?.[config.field];
        const value = formatLabelValue(raw);
        if (value === null) continue;
        const text = applyLabelTemplate(config.template, value, config.field);
        if (!text) continue;
        const icon = L.divIcon({
          className: 'layer-label-wrap',
          html:
            `<span class="layer-label-text" style="` +
            labelTextStyle(s, transform, scale) +
            `">${escapeLabelText(text)}</span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker(anchor, {
          icon,
          interactive: false,
          keyboard: false,
          zIndexOffset: 700,
        }).addTo(group);
        placed += 1;
      }
    });

    return () => {
      map.removeLayer(group);
    };
  }, [layers, isReady]);

  // Handle drawing and editing tools
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady) return;

    const map = mapInstanceRef.current;

    // Remove existing draw control
    if (drawControlRef.current) {
      map.removeControl(drawControlRef.current);
      drawControlRef.current = null;
    }

    map.off('draw:created');
    map.off('draw:edited');
    map.off('draw:deleted');

    // L.Circle.toGeoJSON() 只产 Point（radius 丢失），circle 工具会退化为点。
    // 统一用 turf.circle（米）把圆重建为近似 Polygon，保留地理圆形语义。
    const toGeoJSONSafe = (l: L.Layer): Feature => {
      if (l instanceof L.Circle) {
        const latlng = l.getLatLng();
        const radiusMeters = l.getRadius();
        return turf.circle([latlng.lng, latlng.lat], radiusMeters, {
          steps: 64,
          units: 'meters',
        }) as unknown as Feature;
      }
      return (l as any).toGeoJSON() as Feature;
    };

    const isDrawMode = ['point', 'line', 'polygon', 'rectangle', 'circle', 'roi-rect', 'roi-circle', 'poi'].includes(activeTool);
    const isEditMode = activeTool === 'edit';
    const isDeleteMode = activeTool === 'delete';

    // 绘制模式：直接实例化并启用 L.Draw.* handler
    // （L.Control.Draw 仅渲染工具栏按钮，不会自动启用 handler，导致点击地图无反应）
    if (isDrawMode) {
      const markerOpts: L.DrawOptions.MarkerOptions = {
        // 默认点样式：普通无图标圆点（与符号编辑器预设一致）；emoji 样式仍用 POI 图标
        icon: isDefaultPointStyle(pointDrawStyle)
          ? createPlainDotIcon()
          : createPointMarkerIcon(pointDrawStyle),
        // 连续绘制：每完成一个要素后自动重新启用 handler，无需重新点击工具
        repeatMode: true,
      };
      const drawMap = map as unknown as L.DrawMap;
      const drawHandler: L.Handler =
        activeTool === 'point' || activeTool === 'poi'
          ? new L.Draw.Marker(drawMap, { ...markerOpts, repeatMode: activeTool === 'poi' })
          : activeTool === 'line'
            ? new L.Draw.Polyline(drawMap, { repeatMode: true })
            : activeTool === 'polygon'
              ? new L.Draw.Polygon(drawMap, { repeatMode: true })
              : activeTool === 'roi-rect'
                ? new L.Draw.Rectangle(drawMap, { repeatMode: false })
                : activeTool === 'roi-circle'
                  ? new L.Draw.Circle(drawMap, { repeatMode: false })
                  : activeTool === 'rectangle'
                    ? new L.Draw.Rectangle(drawMap, { repeatMode: true })
                    : new L.Draw.Circle(drawMap, { repeatMode: true });
      drawHandler.enable();

      const shapeHandler = drawHandler as unknown as {
        completeShape?: () => void;
        _finishShape?: () => void;
        deleteLastVertex?: () => void;
        _markers?: unknown[];
        _shapeIsValid?: () => boolean;
        _mouseDownOrigin?: unknown;
        _clickHandled?: boolean | null;
        _touchHandled?: boolean | null;
      };
      const originalFinishShape = shapeHandler._finishShape?.bind(shapeHandler);
      if (originalFinishShape && (activeTool === 'line' || activeTool === 'polygon')) {
        // Leaflet Draw 的“触摸点到末点自动结束”路径不检查线要素至少需要 2 点；
        // 只有一个顶点时会产生非法的 1 点 LineString。与完成按钮统一加上有效性门槛。
        shapeHandler._finishShape = () => {
          const count = shapeHandler._markers?.length ?? 0;
          if (count < 2 || shapeHandler._shapeIsValid?.() === false) return;
          return originalFinishShape();
        };
      }
      const finishActiveShape = (suppressFollowupPointer = false) => {
        // 顶点不足或面不足 3 点时 completeShape 会静默返回；明确返回 false，
        // 供工具条提示，避免平板用户以为“完成”按钮失效。
        if (typeof shapeHandler.completeShape !== 'function') return false;
        if (!shapeHandler._markers || shapeHandler._markers.length < 2 || shapeHandler._shapeIsValid?.() === false) {
          return false;
        }
        shapeHandler.completeShape();
        if (suppressFollowupPointer) {
          // 右键/长按完成时，当前这一次按下/抬起尚未结束；阻止尾随后续事件补落首点。
          // 工具条按钮是独立的新点按，不应开启这段抑制，否则会吞掉下一次地图落点。
          shapeHandler._mouseDownOrigin = null;
          shapeHandler._clickHandled = true;
          shapeHandler._touchHandled = true;
          window.clearTimeout(followupPointerResetTimer);
          followupPointerResetTimer = window.setTimeout(() => {
            shapeHandler._clickHandled = null;
            shapeHandler._touchHandled = null;
          }, 700);
        }
        return true;
      };
      if (activeTool === 'line' || activeTool === 'polygon') {
        completeActiveShapeRef.current = finishActiveShape;
      }

      // 右键单击完成当前线/面：在捕获阶段拦截右键 mousedown 并立即完成。
      // 兼容两种浏览器事件顺序（Chrome: mousedown→contextmenu→mouseup；Firefox: mousedown→mouseup→contextmenu），
      // 并阻断 leaflet-draw 对右键的处理，避免残留按下状态导致“下一次绘制”多落一个点。
      // completeShape() 完成后因 repeatMode 自动重新启用，不退出绘制状态，可继续左键连续绘制。
      const onRightMouseDown = (ev: MouseEvent) => {
        if (ev.button !== 2) return;
        finishActiveShape(true);
        ev.preventDefault();
        ev.stopPropagation();
      };

      // 平板：线/面绘制时单指长按完成当前图形。移动超过容差则视为平移地图并取消。
      let drawTouch: {
        id: number;
        x: number;
        y: number;
        timer: number;
        fired: boolean;
        moved: boolean;
        vertexCount: number;
      } | null = null;
      let drawTouchActive = false;
      let suppressCompatMouseUntil = 0;
      let followupPointerResetTimer = 0;
      const clearDrawTouch = () => {
        if (drawTouch) window.clearTimeout(drawTouch.timer);
        drawTouch = null;
      };
      const onDrawTouchCancel = () => {
        const hold = drawTouch;
        if (hold) {
          const currentCount = shapeHandler._markers?.length ?? hold.vertexCount;
          if (currentCount > hold.vertexCount) shapeHandler.deleteLastVertex?.();
          shapeHandler._mouseDownOrigin = null;
        }
        drawTouchActive = false;
        suppressCompatMouseUntil = performance.now() + 700;
        clearDrawTouch();
      };
      // Leaflet Draw 同时监听 touchstart 与 mousedown/mouseup。触摸后浏览器补发的
      // 兼容鼠标事件会让一次点按落两个顶点，甚至点到新建末点而意外结束图形。
      // 绘制期间吞掉这些派生事件；真实鼠标（尤其右键完成）不受影响。
      const suppressTouchCompatMouse = (ev: MouseEvent) => {
        if (ev.button === 2) return;
        const fromTouch =
          !!isTouchMouseEvent(ev) ||
          drawTouchActive ||
          performance.now() < suppressCompatMouseUntil;
        if (!fromTouch) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
      };
      // capture 阶段先于 Leaflet Draw 记录指数；它会在 touchstart 时按普通点按
      // 添加一个顶点。若随后判定为长按，撤销这个由长按位置产生的临时顶点。
      const onDrawTouchStart = (ev: TouchEvent) => {
        if (activeTool !== 'line' && activeTool !== 'polygon') return;
        // 新的主动触摸代表上一轮“完成”的收尾已经结束，立即解除旧抑制。
        window.clearTimeout(followupPointerResetTimer);
        shapeHandler._clickHandled = null;
        shapeHandler._touchHandled = null;
        if (ev.touches.length !== 1) {
          const hold = drawTouch;
          if (hold) {
            const currentCount = shapeHandler._markers?.length ?? hold.vertexCount;
            if (currentCount > hold.vertexCount) shapeHandler.deleteLastVertex?.();
            shapeHandler._mouseDownOrigin = null;
          }
          drawTouchActive = false;
          clearDrawTouch();
          return;
        }
        const touch = ev.touches[0];
        const target = ev.target as HTMLElement | null;
        if (target?.closest?.('.leaflet-control, button, input, a, .floating-panel')) return;
        clearDrawTouch();
        drawTouchActive = true;
        suppressCompatMouseUntil = 0;
        const vertexCount = shapeHandler._markers?.length ?? 0;
        const timer = window.setTimeout(() => {
          if (!drawTouch || drawTouch.id !== touch.identifier) return;
          drawTouch.fired = true;
          const currentCount = shapeHandler._markers?.length ?? vertexCount;
          if (currentCount > vertexCount) shapeHandler.deleteLastVertex?.();
          shapeHandler._mouseDownOrigin = null;
          finishActiveShape(true);
          try { navigator.vibrate?.(15); } catch { /* ignore */ }
        }, 600);
        drawTouch = {
          id: touch.identifier,
          x: touch.clientX,
          y: touch.clientY,
          timer,
          fired: false,
          moved: false,
          vertexCount,
        };
      };
      const onDrawTouchMove = (ev: TouchEvent) => {
        if (!drawTouch || ev.touches.length !== 1) return;
        const touch = ev.touches[0];
        if (Math.abs(touch.clientX - drawTouch.x) > 10 || Math.abs(touch.clientY - drawTouch.y) > 10) {
          drawTouch.moved = true;
          window.clearTimeout(drawTouch.timer);
        }
      };
      const onDrawTouchEnd = (ev: TouchEvent) => {
        const hold = drawTouch;
        drawTouchActive = false;
        suppressCompatMouseUntil = performance.now() + 700;
        if (hold?.fired || hold?.moved) {
          // 长按完成或拖动平移后的 touchstart 临时顶点不应保留。
          const currentCount = shapeHandler._markers?.length ?? hold.vertexCount;
          if (currentCount > hold.vertexCount) shapeHandler.deleteLastVertex?.();
          shapeHandler._mouseDownOrigin = null;
          ev.preventDefault();
          ev.stopPropagation();
        }
        clearDrawTouch();
      };
      // 绘制状态下抑制浏览器右键菜单（右键已用作“完成绘制”）
      const onContextMenuSuppress = (ev: MouseEvent) => {
        ev.preventDefault();
      };
      const containerEl = map.getContainer();
      const clearMouseFollowupGuard = (ev: MouseEvent) => {
        if (ev.button !== 0) return;
        window.clearTimeout(followupPointerResetTimer);
        shapeHandler._clickHandled = null;
        shapeHandler._touchHandled = null;
      };
      containerEl.addEventListener('mousedown', clearMouseFollowupGuard, true);
      containerEl.addEventListener('mousedown', onRightMouseDown, true);
      containerEl.addEventListener('mousedown', suppressTouchCompatMouse, true);
      containerEl.addEventListener('mouseup', suppressTouchCompatMouse, true);
      containerEl.addEventListener('click', suppressTouchCompatMouse, true);
      // capture：必须先于 Leaflet Draw 的 touchstart 记录顶点数，才能撤销长按临时点。
      containerEl.addEventListener('touchstart', onDrawTouchStart, { passive: true, capture: true });
      containerEl.addEventListener('touchmove', onDrawTouchMove, { passive: true });
      containerEl.addEventListener('touchend', onDrawTouchEnd, true);
      containerEl.addEventListener('touchcancel', onDrawTouchCancel);
      containerEl.addEventListener('contextmenu', onContextMenuSuppress);

      const onDrawCreated = (e: L.LeafletEvent) => {
        const event = e as L.DrawEvents.Created;
        const layer = event.layer;

        // ROI / POI 绘制：不走普通要素路径，直接反解参数回传给 store 建专用图层
        if (activeTool === 'roi-rect') {
          const b = (layer as L.Rectangle).getBounds();
          onRoiCreated?.(
            roiSpecFromBounds({ north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() }),
          );
          return;
        }
        if (activeTool === 'roi-circle') {
          const c = (layer as L.Circle).getLatLng();
          onRoiCreated?.(roiSpecFromCenterRadius([c.lng, c.lat], (layer as L.Circle).getRadius()));
          return;
        }
        if (activeTool === 'poi') {
          const p = (layer as L.Marker).getLatLng();
          onPoiCreated?.(p.lng, p.lat);
          return;
        }

        // H3 修复：未选择目标图层时，不产生幽灵图形，直接移除并提示
        const targetLayerId = selectedLayerId;
        if (!targetLayerId) {
          drawnItemsRef.current.addLayer(layer);
          drawnItemsRef.current.removeLayer(layer);
          alert('请先在左侧「地图管理器」选择或创建一个图层，再进行绘制。');
          return;
        }

        // H2 修复：circle 工具经 toGeoJSONSafe 转成 Polygon，保留圆形语义（radius 不丢失）
        const feature = toGeoJSONSafe(layer);
        const newFeatureId = `feature-${Date.now()}`;
        feature.properties = {
          ...feature.properties,
          id: newFeatureId,
          layerId: targetLayerId,
        };
        // 点绘制：仅非默认样式记录 pointStyle（渲染为 POI 图标）；默认为普通无图标圆点
        if (feature.geometry.type === 'Point' && !isDefaultPointStyle(pointDrawStyle)) {
          feature.properties.pointStyle = pointDrawStyle;
        }
        // 要素归属当前激活的子图层（无激活子图层时由 store 按几何类型自动归类）
        if (activeSubLayerId) {
          feature.properties.subLayerId = activeSubLayerId;
        }

        // 添加到编辑组
        drawnItemsRef.current.addLayer(layer);
        
        // 存储映射
        layerToFeatureMapRef.current.set(layer, {
          featureId: newFeatureId,
          layerId: targetLayerId,
          fp: 'created',
        });
        featureToLayerMapRef.current.set(`${targetLayerId}-${newFeatureId}`, layer);

        // 诊断埋点：绘制完成
        diagnosisBus.emit({
          projectId: projectId || 'unknown',
          action: 'DRAW_COMPLETE',
          target: `tool_${activeTool}`,
          parameters: {
            featureId: newFeatureId,
            layerId: targetLayerId,
            geometryType: feature.geometry.type,
            tool: activeTool,
            pointStyle: feature.geometry.type === 'Point' ? pointDrawStyle : undefined,
          },
          metadata: { source: 'user' },
        });

        onFeatureCreated(feature, targetLayerId);
      };

      map.on('draw:created', onDrawCreated);

      return () => {
        drawHandler.disable();
        clearDrawTouch();
        window.clearTimeout(followupPointerResetTimer);
        if (completeActiveShapeRef.current === finishActiveShape) completeActiveShapeRef.current = null;
        containerEl.removeEventListener('mousedown', clearMouseFollowupGuard, true);
        containerEl.removeEventListener('mousedown', onRightMouseDown, true);
        containerEl.removeEventListener('mousedown', suppressTouchCompatMouse, true);
        containerEl.removeEventListener('mouseup', suppressTouchCompatMouse, true);
        containerEl.removeEventListener('click', suppressTouchCompatMouse, true);
        containerEl.removeEventListener('touchstart', onDrawTouchStart, true);
        containerEl.removeEventListener('touchmove', onDrawTouchMove);
        containerEl.removeEventListener('touchend', onDrawTouchEnd, true);
        containerEl.removeEventListener('touchcancel', onDrawTouchCancel);
        containerEl.removeEventListener('contextmenu', onContextMenuSuppress);
        map.off('draw:created', onDrawCreated);
      };
    }

    // 编辑模式 - 使用简化的编辑控制
    if (isEditMode) {
      try {
        // 检查是否有可编辑的要素
        const editableLayers = drawnItemsRef.current.getLayers();
        if (editableLayers.length === 0) {
          console.warn('No editable features available');
          return;
        }

        const editOptions: any = {
          position: 'topleft',
          draw: false,
          edit: {
            featureGroup: drawnItemsRef.current,
            remove: false,
          },
        };

        const editControl = new L.Control.Draw(editOptions);
        map.addControl(editControl);
        drawControlRef.current = editControl;

        const onDrawEdited = (e: L.LeafletEvent) => {
          const event = e as L.DrawEvents.Edited;
          const editedCount = event.layers.getLayers().length;
          
          // 诊断埋点：编辑完成
          diagnosisBus.emit({
            projectId: projectId || 'unknown',
            action: 'EDIT_COMPLETE',
            target: 'edit_tool',
            parameters: {
              editedFeatureCount: editedCount,
            },
            metadata: { source: 'user' },
          });
          
          event.layers.eachLayer((l: L.Layer) => {
            const info = layerToFeatureMapRef.current.get(l);
            if (info) {
              const updatedFeature = toGeoJSONSafe(l);
              updatedFeature.properties = {
                ...updatedFeature.properties,
                id: info.featureId,
                layerId: info.layerId,
              };
              onFeatureUpdated(info.featureId, updatedFeature, info.layerId);
            }
          });
        };

        map.on('draw:edited', onDrawEdited);

        return () => {
          if (drawControlRef.current) {
            map.removeControl(drawControlRef.current);
            drawControlRef.current = null;
          }
          map.off('draw:edited', onDrawEdited);
        };
      } catch (err) {
        console.error('Failed to enable edit mode:', err);
        return;
      }
    }

    // 删除模式
    if (isDeleteMode) {
      try {
        const editableLayers = drawnItemsRef.current.getLayers();
        if (editableLayers.length === 0) {
          console.warn('No deletable features available');
          return;
        }

        const deleteOptions: any = {
          position: 'topleft',
          draw: false,
          edit: {
            featureGroup: drawnItemsRef.current,
            remove: true,
          },
        };

        const deleteControl = new L.Control.Draw(deleteOptions);
        map.addControl(deleteControl);
        drawControlRef.current = deleteControl;

        const onDrawDeleted = (e: L.LeafletEvent) => {
          const event = e as L.DrawEvents.Deleted;
          const deletedCount = event.layers.getLayers().length;
          
          // 诊断埋点：删除完成
          diagnosisBus.emit({
            projectId: projectId || 'unknown',
            action: 'DELETE_START',
            target: 'delete_tool',
            parameters: {
              deletedFeatureCount: deletedCount,
            },
            metadata: { source: 'user' },
          });
          
          event.layers.eachLayer((l: L.Layer) => {
            const info = layerToFeatureMapRef.current.get(l);
            if (info) {
              // 清理映射
              layerToFeatureMapRef.current.delete(l);
              featureToLayerMapRef.current.delete(`${info.layerId}-${info.featureId}`);
              onFeatureDeleted(info.featureId, info.layerId);
            }
          });
        };

        map.on('draw:deleted', onDrawDeleted);

        return () => {
          if (drawControlRef.current) {
            map.removeControl(drawControlRef.current);
            drawControlRef.current = null;
          }
          map.off('draw:deleted', onDrawDeleted);
        };
      } catch (err) {
        console.error('Failed to enable delete mode:', err);
        return;
      }
    }

  }, [activeTool, selectedLayerId, isReady, activeSubLayerId, pointDrawStyle, onFeatureCreated, onFeatureUpdated, onFeatureDeleted, onRoiCreated, onPoiCreated]);

  // Render raster layers
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady) return;

    const map = mapInstanceRef.current;
    const currentRasterIds = new Set<string>();
    // 栅格/DEM 专用 pane：位于底图之上、经纬线(350)与矢量图层(360+)之下，避免遮挡等高线等矢量结果
    if (!map.getPane('raster-overlay-pane')) {
      const pane = map.createPane('raster-overlay-pane');
      pane.style.zIndex = '250';
    }

    layers.forEach(layer => {
      const isRaster = layer.type === 'raster' || layer.type === 'dem';
      if (!isRaster || !layer.visible) return;

      // DEM 图层：有 demData 时动态渲染 dataUrl，否则用 rasterUrl
      const useDataUrl = layer.type === 'dem' && layer.demData;

      // 仅当 DEM 数据或渲染配置真正变化时才重建，避免每次 layers 变化都移除+重渲染导致闪烁
      if (useDataUrl) {
        const optsSig = JSON.stringify(layer.demRenderOptions || null);
        const dataChanged = demDataRefsRef.current.get(layer.id) !== layer.demData;
        const optsChanged = demRenderSigRef.current.get(layer.id) !== optsSig;
        if (dataChanged || optsChanged) {
          demDataRefsRef.current.set(layer.id, layer.demData);
          demRenderSigRef.current.set(layer.id, optsSig);
          if (rasterLayersRef.current.has(layer.id)) {
            const existingLayer = rasterLayersRef.current.get(layer.id);
            if (existingLayer) {
              map.removeLayer(existingLayer);
              rasterLayersRef.current.delete(layer.id);
            }
          }
        }
      } else {
        // 普通栅格：rasterUrl 变化（如色带/分类配色调整）时同样需要重建 overlay
        const sig = layer.rasterUrl || '';
        if (rasterSigRef.current.get(layer.id) !== sig) {
          rasterSigRef.current.set(layer.id, sig);
          const existingLayer = rasterLayersRef.current.get(layer.id);
          if (existingLayer) {
            map.removeLayer(existingLayer);
            rasterLayersRef.current.delete(layer.id);
          }
        }
      }

      currentRasterIds.add(layer.id);

      if (!rasterLayersRef.current.has(layer.id)) {
        let finalUrl = layer.rasterUrl || '';

        if (useDataUrl) {
          // 动态渲染 DEM 为 PNG 数据 URL
          try {
            finalUrl = renderDEMToImage(layer.demData!, {
              style: layer.demRenderOptions?.style || 'composite',
              colorScheme: layer.demRenderOptions?.colorScheme || 'terrain',
              previewMaxSize: 1024,
              ...layer.demRenderOptions,
            });
          } catch (err) {
            console.warn('Failed to render DEM, falling back to rasterUrl', err);
          }
        }

        if (!finalUrl) return;

        const img = new Image();
        img.onload = () => {
          const imgWidth = img.naturalWidth;
          const imgHeight = img.naturalHeight;
          const aspectRatio = imgWidth / imgHeight;
          const defaultHeight = 0.2;
          const defaultWidth = defaultHeight * aspectRatio;

          let bounds: L.LatLngBounds;
          if (layer.bounds) {
            bounds = L.latLngBounds([
              [layer.bounds.south, layer.bounds.west],
              [layer.bounds.north, layer.bounds.east],
            ]);
          } else if (layer.demData?.bbox) {
            bounds = L.latLngBounds([
              [layer.demData!.bbox[1], layer.demData!.bbox[0]],
              [layer.demData!.bbox[3], layer.demData!.bbox[2]],
            ]);
          } else {
            bounds = L.latLngBounds([
              [center[0] - defaultHeight / 2, center[1] - defaultWidth / 2],
              [center[0] + defaultHeight / 2, center[1] + defaultWidth / 2],
            ]);
          }

          if (!rasterLayersRef.current.has(layer.id)) {
            const imageOverlay = L.imageOverlay(finalUrl, bounds, {
              opacity: layer.opacity,
              pane: 'raster-overlay-pane',
            });
            imageOverlay.addTo(map);
            rasterLayersRef.current.set(layer.id, imageOverlay);
          }
        };
        img.onerror = () => {
          const defaultHeight = 0.2;
          const defaultWidth = 0.2;
          const bounds = L.latLngBounds([
            [center[0] - defaultHeight / 2, center[1] - defaultWidth / 2],
            [center[0] + defaultHeight / 2, center[1] + defaultWidth / 2],
          ]);

          if (!rasterLayersRef.current.has(layer.id) && finalUrl) {
            const imageOverlay = L.imageOverlay(finalUrl, bounds, {
              opacity: layer.opacity,
              pane: 'raster-overlay-pane',
            });
            imageOverlay.addTo(map);
            rasterLayersRef.current.set(layer.id, imageOverlay);
          }
        };
        img.src = finalUrl;
      } else {
        const existing = rasterLayersRef.current.get(layer.id);
        if (existing) {
          existing.setOpacity(layer.opacity);
        }
      }
    });

    rasterLayersRef.current.forEach((layer, id) => {
      if (!currentRasterIds.has(id)) {
        map.removeLayer(layer);
        rasterLayersRef.current.delete(id);
        rasterSigRef.current.delete(id);
      }
    });

  }, [layers, isReady]);

  // Zoom to specific layer
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady || !zoomToLayerId) return;

    const map = mapInstanceRef.current;
    const layer = layers.find(l => l.id === zoomToLayerId);

    if (!layer) return;

    isProgrammaticMoveRef.current = true;

    // 行为埋点：缩放到图层（只发事件，不影响视图计算）
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'LAYER_ZOOM_TO',
      target: `layer_${zoomToLayerId}`,
      parameters: { layerType: layer.type },
      metadata: { source: 'user' },
    });

    if (layer.type === 'vector' && layer.features && layer.features.length > 0) {
      const allFeatures = layer.features;
      const featureCollection: FeatureCollection = {
        type: 'FeatureCollection',
        features: allFeatures,
      };

      const bbox = turf.bbox(featureCollection);
      const bounds: L.LatLngBounds = L.latLngBounds(
        [[bbox[1], bbox[0]], [bbox[3], bbox[2]]]
      );

      if (bounds.isValid()) {
        console.info('[MapView] fitBounds <- zoomToLayerId:', zoomToLayerId);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
      }
    } else if (layer.type === 'raster' || layer.type === 'dem') {
      if (layer.bounds) {
        const bounds: L.LatLngBounds = L.latLngBounds([
          [layer.bounds.south, layer.bounds.west],
          [layer.bounds.north, layer.bounds.east],
        ]);
        console.info('[MapView] fitBounds <- zoomToLayerId (raster/dem):', zoomToLayerId);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
      } else {
        map.setView([39.909, 116.397], 12);
      }
    }
  }, [zoomToLayerId, layers, isReady]);

  // 响应 center/zoom prop 变化（如重置视图按钮）
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady) return;
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    isProgrammaticMoveRef.current = true;
    mapInstanceRef.current.setView(center, zoom);
  }, [center, zoom, isReady]);

  // 视野自动适配：仅针对“图层级”变化触发（初始数据、导入文件/示例数据产生的新图层）。
  // 用户向已有图层绘制要素不会触发，修复“绘制第一个点时地图被强行放大到该点”的 bug。
  const seenLayerIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!mapInstanceRef.current || !isReady) return;

    if (seenLayerIdsRef.current === null) {
      // 首次：记录挂载时已存在的图层，并对初始矢量数据做一次适配
      seenLayerIdsRef.current = new Set(layers.map(l => l.id));
      const hasVectorData = layers.some(
        l => l.type === 'vector' && l.features && l.features.length > 0
      );
      if (!hasVectorData) return;
      const bounds = drawnItemsRef.current.getBounds();
      if (bounds.isValid()) {
        console.info('[MapView] fitBounds <- 初始数据适配');
        mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
      }
      return;
    }

    // 后续：先记录所有新出现的图层 id（无论是否有要素），
    // 仅对其中含要素的矢量图层做视野适配。
    // 修复：空图层若不记入 seen，用户在其上绘制第一个要素时会被误判为"新图层"而触发适配放大。
    const seen = seenLayerIdsRef.current;
    const newLayers = layers.filter(l => !seen.has(l.id));
    newLayers.forEach(l => seen.add(l.id));

    const newVectorLayers = newLayers.filter(
      l => l.type === 'vector' && l.features && l.features.length > 0
    );
    if (newVectorLayers.length === 0) return;

    const allNewFeatures = newVectorLayers.flatMap(l => l.features ?? []);
    if (allNewFeatures.length === 0) return;
    const bounds = L.geoJSON(allNewFeatures).getBounds();
    if (bounds.isValid()) {
      console.info('[MapView] fitBounds <- 新图层适配:', newVectorLayers.map(l => l.name).join(', '));
      mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [layers, isReady]);

  // 向绘制工具条注册/注销“完成当前线面”命令。
  useEffect(() => {
    onRegisterCompleteShape?.(() => completeActiveShapeRef.current?.() ?? false);
    return () => onRegisterCompleteShape?.(null);
  }, [activeTool, onRegisterCompleteShape, isReady]);

  // ========== 框选缩放（放大镜）==========
  useEffect(() => {
    const el = mapRef.current;
    const map = mapInstanceRef.current;
    if (!el || !map) return;

    // 放大镜/框选矩形 overlay
    let overlay: HTMLDivElement | null = null;
    let startX = 0;
    let startY = 0;
    let dragging = false;

    const removeOverlay = () => {
      overlay?.remove();
      overlay = null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      // 命中交互控件（float 面板/工具区）不触发
      if ((e.target as HTMLElement)?.closest?.('.leaflet-control, .floating-panel, button, input, select, textarea')) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      removeOverlay();
      overlay = document.createElement('div');
      overlay.className = 'box-zoom-rect';
      overlay.style.position = 'absolute';
      document.body.appendChild(overlay);
      el.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || !overlay) return;
      const left = Math.min(startX, e.clientX);
      const top = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      overlay.style.left = `${left}px`;
      overlay.style.top = `${top}px`;
      overlay.style.width = `${w}px`;
      overlay.style.height = `${h}px`;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      removeOverlay();
      try {
        el.releasePointerCapture?.(e.pointerId);
      } catch { /* ignore */ }
      if (w < 8 || h < 8) return; // 过于微小视为误触
      const rect = el.getBoundingClientRect();
      const left = Math.min(startX, e.clientX) - rect.left;
      const right = Math.max(startX, e.clientX) - rect.left;
      const top = Math.min(startY, e.clientY) - rect.top;
      const bottom = Math.max(startY, e.clientY) - rect.top;
      // 容器坐标 → 屏幕坐标（Leaflet 用容器坐标）
      const northWest = map.containerPointToLatLng([left, top]);
      const southEast = map.containerPointToLatLng([right, bottom]);
      map.fitBounds(L.latLngBounds(northWest, southEast));
    };

    if (boxZoomActive) {
      el.style.cursor = 'zoom-in';
      el.addEventListener('pointerdown', onPointerDown);
      el.addEventListener('pointermove', onPointerMove);
      el.addEventListener('pointerup', onPointerUp);
    }
    return () => {
      el.style.cursor = '';
      removeOverlay();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
    };
  }, [boxZoomActive, isReady]);

  return <div ref={mapRef} id="gis-map-container" className="w-full h-full" data-guide-anchor="map-canvas" />;
}
