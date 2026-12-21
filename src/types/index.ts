import type { Feature, FeatureCollection, Geometry, GeoJsonProperties, Point, LineString, Polygon } from 'geojson';
import type { RasterGrid, RasterCategory, RasterImportMeta, RasterRenderOptions } from './raster';

// ============= 降水分析类型 =============
export interface PrecipitationStation {
  lng: number;
  lat: number;
  value: number; // 降水量（mm）
  id?: string;
  name?: string;
}

export interface IDWOptions {
  power: number; // 幂指数，通常 2
  resolution: number; // 输出栅格分辨率（像素）
}

export interface InterpolationResult {
  width: number;
  height: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
  data: number[][]; // 插值结果矩阵
  minValue: number;
  maxValue: number;
  /** 距离计算所用的分析投影（米制平面） */
  epsg?: string;
}

export interface ZonalStatsResult {
  mean: number;
  min: number;
  max: number;
  count: number;
  area?: number;
}

export type DrawTool =
  | 'select'
  | 'point'
  | 'line'
  | 'polygon'
  | 'rectangle'
  | 'circle'
  | 'roi-rect'
  | 'roi-circle'
  | 'poi'
  | 'edit'
  | 'delete';

export type GeometryType = 'Point' | 'LineString' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon';

// ============= 符号系统 =============
export type SymbolType = 'marker' | 'line' | 'fill';

export interface MarkerSymbol {
  type: 'marker';
  size: number; // 外圆（边框圆）直径 px
  color: string;
  opacity: number;
  outlineColor: string;
  outlineWidth: number;
  shape: 'circle' | 'square' | 'triangle' | 'star' | 'cross';
  angle: number; // 旋转角度
  /** 内部填充圆直径 px；undefined/0 表示无内圆（单圆），max = size */
  innerSize?: number;
  /** 内部填充圆颜色，默认白色（经典针点样式） */
  innerColor?: string;
  /** 内圆是否覆盖在边框圆之上（默认 true）；false 时边框圆覆盖内圆 */
  innerOnTop?: boolean;
  /** emoji 图标（来自点样式库）；要素级 pointStyle 优先于该字段 */
  icon?: string;
}

export interface LineSymbol {
  type: 'line';
  color: string;
  width: number;
  opacity: number;
  style: 'solid' | 'dashed' | 'dotted';
  dashArray?: string;
  cap: 'round' | 'butt' | 'square';
  join: 'round' | 'bevel' | 'miter';
}

export interface FillSymbol {
  type: 'fill';
  outlineColor: string;
  outlineWidth: number;
  outlineStyle: 'solid' | 'dashed' | 'dotted';
  /** 描边独立透明度（0-1，缺省 1；与 fillOpacity 分离） */
  outlineOpacity?: number;
  fillColor: string;
  fillOpacity: number;
  pattern: 'solid' | 'horizontal' | 'vertical' | 'diagonal' | 'cross';
}

export type Symbol = MarkerSymbol | LineSymbol | FillSymbol;

/**
 * 图层符号化方式（QGIS/ArcGIS 的 renderer 概念）
 * - single：单一符号（等同于 Layer.symbol）
 * - categorized：按字段唯一值分类
 * - graduated：按数值字段分级
 *
 * 兼容策略：缺省/undefined 时回退 Layer.symbol，旧数据零迁移。
 */
export interface SymbologyCategory {
  /** 字段原始值（统一转字符串比较） */
  value: string;
  /** 图例显示名（空则用 value） */
  label: string;
  symbol: Symbol;
}

export interface SymbologyClass {
  min: number;
  max: number;
  symbol: Symbol;
  /** 可编辑类名（空则用区间文案） */
  label?: string;
}

/** 分级断点计算方法；manual = 采用用户手工断点 */
export type BreakMethod = 'equal' | 'jenks' | 'quantile' | 'manual';

/** 图标符号（属性图表做成地图符号）配置 */
export interface ChartSymbolConfig {
  type: 'pie' | 'bar';
  /** 分类字段（空则把所有数值字段当作一个系列的并列项） */
  labelField?: string;
  /** 数值字段（饼图扇区 / 柱状图系列） */
  valueFields: string[];
  /** 符号直径 px */
  size: number;
  /** 系列颜色（空则用图表同源代码色） */
  colors?: string[];
  showLabels?: boolean;
  background?: string;
}

/** 组合符号的一层（多符号叠加 / 多字段驱动） */
export interface CompositeSymbolLayer {
  id: string;
  symbol: Symbol;
  /** 像素偏移 [dx, dy]（仅点要素生效） */
  offset?: [number, number];
  opacity?: number;
  /** 按该字段值缩放本层尺寸 */
  sizeField?: string;
  sizeRange?: [number, number];
  /** 按该字段值映射本层颜色（取 rampId 色带） */
  colorField?: string;
  rampId?: string;
}

export type Symbology =
  | { kind: 'single'; field?: string }
  | {
      kind: 'categorized';
      field: string;
      categories: SymbologyCategory[];
      paletteId?: string;
      /** 未分类颜色：字段值为空或未匹配任何类别的要素使用该符号（点/面可用） */
      unclassifiedSymbol?: Symbol;
    }
  // 分级色彩（ArcGIS: Graduated Colors）
  | {
      kind: 'graduated';
      field: string;
      method: BreakMethod;
      classes: SymbologyClass[];
      /** k-1 个内断点（用户可改） */
      breaks?: number[];
      rampId?: string;
      baseSymbol?: Symbol;
    }
  // 分级符号（ArcGIS: Graduated Symbols）：按级改尺寸
  | {
      kind: 'graduatedSymbol';
      field: string;
      method: BreakMethod;
      classes: SymbologyClass[];
      breaks?: number[];
      sizeRange: [number, number];
      rampId?: string;
      baseSymbol: Symbol;
    }
  // 比例符号（ArcGIS: Proportional Symbols）：连续映射尺寸
  | {
      kind: 'proportional';
      field: string;
      baseSymbol: Symbol;
      sizeRange: [number, number];
      /** 生成时记录的数据范围，渲染时直接使用 */
      minValue?: number;
      maxValue?: number;
      normalization?: { field: string };
    }
  // 点密度（ArcGIS: Dot Density）：面内按数值撒点
  | {
      kind: 'dotDensity';
      fields: { field: string; weight?: number }[];
      dotValue: number;
      dotSize: number;
      dotColor: string;
      maxDotsPerFeature: number;
      seedSalt?: number;
    }
  // 图标符号（ArcGIS: Pie/Bar Chart Symbol）
  | { kind: 'chart'; field?: string; chart: ChartSymbolConfig }
  // 组合符号（ArcGIS: Multiple Attributes / Symbol Layers）
  | { kind: 'composite'; symbolLayers: CompositeSymbolLayer[] }
  // 热点图（点要素密度表面）：按点位置与可选权重绘制热力表面
  | {
      kind: 'heatmap';
      /** 权重字段（数值）；空则每点等权 */
      field?: string;
      /** 单点影响半径 px（随缩放固定像素） */
      radius: number;
      /** 模糊半径 px */
      blur: number;
      /** 热力表面整体不透明度 0-1 */
      opacity: number;
      /** 强度上限（归一化用，0 表示按数据自动） */
      maxIntensity: number;
      /** 渐变色（低→高） */
      gradient: string[];
      /** 生成时记录的数据权重范围 */
      minValue?: number;
      maxValue?: number;
    }
  // 按属性变更（线要素）：按字段唯一值或数值分级改变线宽与样式
  | {
      kind: 'lineAttribute';
      field: string;
      method: BreakMethod;
      /** 文本字段唯一值分类（与 classes 二选一） */
      categories?: SymbologyCategory[];
      /** 数值字段分级 */
      classes: SymbologyClass[];
      /** k-1 个内断点 */
      breaks?: number[];
      /** 线宽范围 [min, max] px */
      sizeRange: [number, number];
      baseSymbol: Symbol;
    };

// 默认符号
export const defaultMarkerSymbol: MarkerSymbol = {
  type: 'marker',
  size: 12,
  color: '#3388ff',
  opacity: 1,
  outlineColor: '#ffffff',
  outlineWidth: 2,
  shape: 'circle',
  angle: 0,
};

export const defaultLineSymbol: LineSymbol = {
  type: 'line',
  color: '#3388ff',
  width: 3,
  opacity: 1,
  style: 'solid',
  cap: 'round',
  join: 'round',
};

export const defaultFillSymbol: FillSymbol = {
  type: 'fill',
  outlineColor: '#3388ff',
  outlineWidth: 2,
  outlineStyle: 'solid',
  outlineOpacity: 1,
  fillColor: '#3388ff',
  fillOpacity: 1,
  pattern: 'solid',
};

// ============= 要素子图层系统（命名子图层） =============
export type SubsetType = 'point' | 'line' | 'polygon';
export type SelectionState = 'none' | 'partial' | 'full';

/**
 * 边框 / 透明度样式覆盖。
 * 与符号化（分类/分级配色）解耦：渲染时叠加到解析后的符号上，
 * 不改变色块颜色，只改变边框与透明度。
 */
export interface SymbolStyleOverride {
  outlineColor?: string;
  outlineWidth?: number;
  outlineStyle?: 'solid' | 'dashed' | 'dotted';
  outlineOpacity?: number;
  fillOpacity?: number;
}

export interface FeatureSubset {
  id: string; // 子图层唯一 ID（要素通过 properties.subLayerId 归属）
  name: string; // 子图层名称（同类型可多个命名不同的子图层）
  type: SubsetType;
  features: string[]; // 要素ID列表（引用）
  visible: boolean;
  locked: boolean;
  drawingOrder: number; // 0-100，数值越大越靠上渲染
  selectionState: SelectionState;
  selectedFeatureIds: string[]; // 当前选中的要素ID
  symbol?: Symbol; // 子图层符号（未设置时继承图层 symbol）
  /** 子图层级符号化（优先于图层符号化，仅作用于本子图层要素） */
  symbology?: Symbology;
  /** 子图层级边框/透明度覆盖（不改变符号化的色块颜色） */
  styleOverride?: SymbolStyleOverride;
}

// 子集类型默认名称与绘制顺序
export const SUBSET_TYPE_NAMES: Record<SubsetType, string> = {
  point: '点要素',
  line: '线要素',
  polygon: '面要素',
};

// 子集默认配置
export const defaultSubsetConfigs: Record<SubsetType, Omit<FeatureSubset, 'features' | 'selectedFeatureIds' | 'id' | 'name'>> = {
  point: {
    type: 'point',
    visible: true,
    locked: false,
    drawingOrder: 100, // 点要素默认在最上层
    selectionState: 'none',
  },
  line: {
    type: 'line',
    visible: true,
    locked: false,
    drawingOrder: 50, // 线要素在中间
    selectionState: 'none',
  },
  polygon: {
    type: 'polygon',
    visible: true,
    locked: false,
    drawingOrder: 0, // 面要素在最下层
    selectionState: 'none',
  },
};

// 生成子图层唯一 ID
export function createSubLayerId(type: SubsetType): string {
  return `sub-${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// 创建一个命名子图层
export function createSubLayer(type: SubsetType, name?: string, drawingOrder?: number): FeatureSubset {
  return {
    ...defaultSubsetConfigs[type],
    id: createSubLayerId(type),
    name: name && name.trim() ? name.trim() : SUBSET_TYPE_NAMES[type],
    features: [],
    selectedFeatureIds: [],
    ...(drawingOrder !== undefined ? { drawingOrder } : {}),
  };
}

// ============= 矢量标注 =============
/** 标注文字样式 */
export interface LayerLabelStyle {
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** 描边（光晕）颜色；空字符串表示不描边 */
  haloColor: string;
  /** 描边宽度 px */
  haloWidth: number;
  /** 旋转角度（度） */
  rotation: number;
  /** 相对锚点的像素偏移 [dx, dy] */
  offset: [number, number];
  opacity: number;
}

/** 一条矢量标注（文字标注） */
export interface LayerLabel {
  id: string;
  text: string;
  /** 放置位置 [lat, lng] */
  position: [number, number];
  /** 关联要素 id（可空：自由放置） */
  featureId?: string;
  style: LayerLabelStyle;
  visible: boolean;
  /** 来源：manual=手工放置 / auto=按字段自动生成 */
  source: 'manual' | 'auto';
}

export const defaultLabelStyle: LayerLabelStyle = {
  fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
  fontSize: 14,
  bold: true,
  italic: false,
  color: '#ffffff',
  haloColor: '#1f2937',
  haloWidth: 2,
  rotation: 0,
  offset: [0, 0],
  opacity: 1,
};

export function createLayerLabelId(): string {
  return `label-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 标注放置位置（相对要素符号） */
export type LabelPlacement = 'center' | 'top' | 'bottom' | 'left' | 'right';

/**
 * 图层级自动标注配置
 *
 * 与一次性生成的 LayerLabel 不同：配置保存「字段 + 模板 + 位置 + 样式」，
 * 渲染时按要素实时取值生成标注，因此要素增删或属性修改后标注始终同步。
 */
export interface LayerLabelConfig {
  /** 是否启用自动标注 */
  enabled: boolean;
  /** 取值字段名 */
  field: string;
  /** 标注模板：{value} 替换字段值，{field} 替换字段名，其余原样输出 */
  template: string;
  /** 放置位置（相对符号） */
  placement: LabelPlacement;
  /** 大小（字号缩放倍率，0.5–2.5） */
  sizeScale: number;
  /** 文字样式（字体/字号/颜色/描边/旋转/透明度/像素偏移） */
  style: LayerLabelStyle;
}

/** 创建默认自动标注配置（默认关闭，选定字段后再启用） */
export function createLabelConfig(field = ''): LayerLabelConfig {
  return {
    enabled: false,
    field,
    template: '{value}',
    placement: 'top',
    sizeScale: 1,
    style: { ...defaultLabelStyle },
  };
}

// ============= 字段元数据 =============
/**
 * 属性字段类型（对齐 ArcGIS 字段计算器的常用类型）
 * - text：文本，长度取 length
 * - short/long：短整型/长整型
 * - float/double：单精度/双精度，总位数取 length，小数位取 scale
 */
export type LayerFieldType = 'text' | 'short' | 'long' | 'float' | 'double';

export interface LayerField {
  name: string;
  type: LayerFieldType;
  /** 文本长度；数值类型为总位数（precision） */
  length?: number;
  /** 小数位数（仅 float/double） */
  scale?: number;
}

// ============= 图层 =============
export interface LayerBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

// 栅格数据元数据
export interface RasterMetadata {
  width: number;
  height: number;
  bbox: [number, number, number, number];
  bounds?: LayerBounds;
  noDataValue?: number;
  bands?: number;
  min?: number;
  max?: number;
  minValues?: number[];
  maxValues?: number[];
}

// DEM (数字高程模型) 数据
export interface DEMData {
  // 高程数据矩阵：rows[height] × cols[width]
  elevations: number[][];
  // 数据维度
  width: number;
  height: number;
  // 地理范围 [west, south, east, north]
  bbox: [number, number, number, number];
  // 像素分辨率
  cellSize: {
    x: number; // 经度方向（度/像素）
    y: number; // 纬度方向（度/像素）
  };
  // 无数据值
  noDataValue: number;
  // 高程统计
  stats: {
    min: number;
    max: number;
    mean: number;
    range: number;
    validCount: number;
  };
  // 数据来源格式
  format: 'geotiff' | 'asc' | 'hgt' | 'xyz' | 'erdas-img' | 'unknown';
  // 投影信息
  projection?: string;
  /**
   * 位置是否可信。手动指定源坐标系的数据为 false：
   * 核对位置前不参与坡度/坡向、水文面积等依赖真实空间尺度的分析。
   */
  crsVerified?: boolean;
  // 导入时的裁剪/降采样信息（未发生时为 undefined，即原始分辨率）
  importMeta?: RasterImportMeta;
}

// DEM 渲染样式
export type DEMRenderStyle = 'elevation' | 'hillshade' | 'slope' | 'aspect' | 'contour' | 'composite';

// DEM 配色方案
export type DEMColorScheme = 'terrain' | 'grayscale' | 'rainbow' | 'viridis' | 'redgreen' | 'earth';

export interface DEMRenderOptions {
  style: DEMRenderStyle;
  colorScheme: DEMColorScheme;
  // 等高线间距（米）
  contourInterval?: number;
  // 山体阴影方位角（度，0-360，默认 315）
  hillshadeAzimuth?: number;
  // 山体阴影高度角（度，0-90，默认 45）
  hillshadeAltitude?: number;
  // 垂直夸大系数
  verticalExaggeration?: number;
  // 预览渲染的最大边长（像元）；超过时按整数步长抽稀渲染，仅影响预览图，不动 demData
  previewMaxSize?: number;
  // 透明度
  opacity?: number;
}

// ============= ROI / POI =============
/**
 * 图层角色判别字段。
 * 不新增 Layer.type，ROI/POI 仍走 type:'vector'，仅在需要区分的分支读 role。
 */
export type LayerRole = 'roi' | 'poi';

export type RoiShapeKind = 'rect' | 'circle';

/**
 * ROI 的可编辑参数（真源）。
 * 地图上的多边形是由该参数派生的结果，不反向作为真源。
 */
export interface RoiSpec {
  version: 1;
  kind: RoiShapeKind;
  /** 中心 [lng, lat]，EPSG:4326 */
  center: [number, number];
  /** 矩形：东西向边长（米） */
  width?: number;
  /** 矩形：南北向边长（米） */
  height?: number;
  /** 圆形：半径（米） */
  radius?: number;
  /** 矩形：绕中心顺时针旋转角（度，0–360，默认 0） */
  rotation?: number;
}

/** POI 图层级配置（点要素级属性见 FeatureProperties） */
export interface PoiConfig {
  /** 新建 POI 时的默认类别 */
  defaultCategory?: string;
}

export interface Layer {
  id: string;
  name: string;
  /** 示例数据 ID（来自示例数据清单，用于情景任务识别已加载的数据，避免重复加载/清空重来） */
  sampleId?: string;
  type: 'vector' | 'raster' | 'dem';
  /** 图层角色：roi=感兴趣区域（每层一个面）/ poi=感兴趣点（一层多点）；缺省为普通矢量 */
  role?: LayerRole;
  /** ROI 参数（仅 role==='roi'） */
  roi?: RoiSpec;
  /** POI 图层配置（仅 role==='poi'） */
  poiConfig?: PoiConfig;
  visible: boolean;
  opacity: number;
  features: Feature[];
  /** 要素当前存储坐标系（缺省 EPSG:4326）。非 4326 的矢量图层按只读处理 */
  crs?: string;
  /** 坐标系识别来源 */
  crsSource?: 'prj' | 'wkt' | 'geokey' | 'guess' | 'manual' | 'default' | 'transform';
  /** 坐标系识别降级提示（直接展示给用户） */
  crsWarning?: string;
  /** 导入 / 重投影前的原始坐标系（元数据，回显用） */
  sourceCrs?: string;
  /** 位置是否可信；手动指定源坐标系时为 false（核对前限制米制分析） */
  crsVerified?: boolean;
  rasterUrl?: string;
  bounds?: LayerBounds;
  // 数值栅格矩阵（普通栅格图层分析用：降水插值/水文栅格等），Float32 行优先
  rasterData?: RasterGrid;
  // 栅格种类：连续数值（高程/降水/汇流）或类别栅格（土地利用等）
  rasterKind?: 'continuous' | 'categorical';
  // 类别栅格的码值→地类映射（仅 rasterKind==='categorical'）
  categories?: RasterCategory[];
  // 栅格渲染配置（色带/类别配色）
  rasterRenderOptions?: RasterRenderOptions;
  // DEM 数据（仅当 type === 'dem' 时存在）
  demData?: DEMData;
  // DEM 渲染配置
  demRenderOptions?: DEMRenderOptions;
  // 字段元数据（类型/长度）；缺省时按要素值推导，字段值仍存于 feature.properties
  fields?: LayerField[];
  // 符号系统
  symbol?: Symbol;
  // 图层符号化（分类/分级）；缺省时回退 symbol
  symbology?: Symbology;
  // 图层符号化作用的要素类型（混合类型图层用；缺省=作用于全部要素，兼容旧数据）
  symbologyType?: SubsetType;
  // 图层级边框/透明度覆盖（按要素类型分别保存，混合图层不串类型）
  styleOverrides?: Partial<Record<SubsetType, SymbolStyleOverride>>;
  // 混合模式
  blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten';
  // 要素子图层系统（仅矢量图层）：同一类型可有多个命名子图层
  featureSubsets?: FeatureSubset[];
  // 矢量标注（仅矢量图层）：手工放置/字段生成的文字标注
  labels?: LayerLabel[];
  // 矢量自动标注配置（仅矢量图层）：按字段实时生成数值标注
  labelConfig?: LayerLabelConfig;
}

export type FeatureProperties = GeoJsonProperties & {
  id?: string;
  name?: string;
  type?: string;
  layerId?: string;
  mapId?: string; // 所属地图ID
  value?: number;
  subLayerId?: string; // 所属子图层 ID（要素子图层归属）
  // 自定义符号覆盖
  symbolOverride?: Symbol;

  // ---- ROI 派生面 ----
  /** 要素角色，与图层 role 对应 */
  role?: LayerRole;
  /** 是否由 ROI 参数派生（只读，用户不可单独编辑几何） */
  derived?: boolean;
  /** ROI 形状类型 */
  roiShapeKind?: RoiShapeKind;
  /** ROI 面积（km²） */
  areaKm2?: number;

  // ---- POI 点 ----
  /** POI 类别（自由文本或预设） */
  category?: string;
  /** POI 备注 */
  note?: string;
  /** POI 创建/更新时间戳 */
  createdAt?: number;
  updatedAt?: number;

  [key: string]: unknown;
};

// ============= 地图/项目 =============
export interface MapProject {
  id: string;
  name: string;
  description?: string;
  layers: Layer[];
  createdAt: number;
  updatedAt: number;
  // 地图范围
  extent?: LayerBounds;
  // 空间参考
  spatialReference?: string;
}

// ============= 分析参数 =============
export interface BufferAnalysisParams {
  distance: number;
  unit: 'meters' | 'kilometers' | 'miles' | 'feet';
  style?: {
    fillColor: string;
    fillOpacity: number;
    color: string;
    weight: number;
    dashArray?: string;
    lineCap?: 'round' | 'butt' | 'square';
    lineJoin?: 'round' | 'bevel' | 'miter';
  };
  dissolve: boolean;
  side?: 'left' | 'right' | 'both';
  cap?: 'round' | 'square' | 'flat';
  join?: 'round' | 'bevel' | 'miter' | 'mitre';
  dissolveTolerance?: number;
}

export interface BufferPreset {
  name: string;
  distance: number;
  unit: BufferAnalysisParams['unit'];
  style: NonNullable<BufferAnalysisParams['style']>;
}

export interface InterpolationParams {
  method: 'idw' | 'kriging' | 'tin';
  cellSize: number;
  power?: number;
  searchRadius?: number;
}

export interface RasterCalcParams {
  operation: 'add' | 'subtract' | 'multiply' | 'divide' | 'ndvi' | 'custom';
  raster1?: string;
  raster2?: string;
  expression?: string;
}

export interface TransformParams {
  operation: 'rotate' | 'scale' | 'translate' | 'reflect';
  angle?: number;
  origin?: [number, number];
  scale?: [number, number];
  translation?: [number, number];
  axis?: 'x' | 'y';
}

export interface AnalysisResult {
  type: 'buffer' | 'intersect' | 'union' | 'clip' | 'spatial_interpolation' | 'raster_calc';
  input: Feature[];
  output: Feature | FeatureCollection;
  parameters: Record<string, unknown>;
  timestamp: number;
}

// ============= 工具函数 =============
export function getSymbolForGeometry(symbol?: Symbol, geometryType?: string): Symbol {
  if (!symbol) {
    if (geometryType?.startsWith('Point')) return defaultMarkerSymbol;
    if (geometryType === 'LineString') return defaultLineSymbol;
    if (geometryType === 'Polygon') return defaultFillSymbol;
    return defaultMarkerSymbol;
  }
  return symbol;
}

// ============= 子集辅助函数 =============

// 根据要素几何类型判断子集类型
export function getSubsetTypeFromGeometry(geometry: Geometry): SubsetType {
  if (geometry.type.startsWith('Point') || geometry.type.startsWith('MultiPoint')) {
    return 'point';
  }
  if (geometry.type.startsWith('LineString') || geometry.type.startsWith('MultiLineString')) {
    return 'line';
  }
  if (geometry.type.startsWith('Polygon') || geometry.type.startsWith('MultiPolygon')) {
    return 'polygon';
  }
  return 'point'; // 默认返回点
}

// 为图层初始化子图层（按几何类型分组，只为有要素的类型生成默认命名子图层）
export function initializeFeatureSubsets(features: Feature[]): FeatureSubset[] {
  const grouped: Record<SubsetType, string[]> = { point: [], line: [], polygon: [] };

  features.forEach(feature => {
    const featureId = (feature.properties as FeatureProperties)?.id || `feat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const subsetType = getSubsetTypeFromGeometry(feature.geometry);

    // 确保 feature 有 ID
    if (!feature.properties) feature.properties = {};
    if (!(feature.properties as FeatureProperties).id) {
      (feature.properties as FeatureProperties).id = featureId;
    }

    grouped[subsetType].push((feature.properties as FeatureProperties).id!);
  });

  const subsets: FeatureSubset[] = [];
  (['polygon', 'line', 'point'] as SubsetType[]).forEach(type => {
    if (grouped[type].length > 0) {
      const sub = createSubLayer(type); // 默认命名：面要素/线要素/点要素
      sub.features = grouped[type];
      subsets.push(sub);
    }
  });

  return subsets;
}

// 根据子集类型获取要素
export function getFeaturesBySubsetType(layer: Layer, subsetType: SubsetType): Feature[] {
  if (!layer.featureSubsets) return layer.features;
  
  const subset = layer.featureSubsets.find(s => s.type === subsetType);
  if (!subset) return [];
  
  return layer.features.filter(f => {
    const featureId = (f.properties as FeatureProperties)?.id;
    return featureId && subset.features.includes(featureId);
  });
}

// 根据绘制顺序排序子集（数值小的先渲染）
export function sortSubsetsByDrawingOrder(subsets: FeatureSubset[]): FeatureSubset[] {
  return [...subsets].sort((a, b) => a.drawingOrder - b.drawingOrder);
}

// 获取子集统计信息
export interface SubsetStats {
  pointCount: number;
  lineCount: number;
  polygonCount: number;
  totalSelected: number;
}

export function getSubsetStats(layer: Layer): SubsetStats {
  const stats: SubsetStats = {
    pointCount: 0,
    lineCount: 0,
    polygonCount: 0,
    totalSelected: 0,
  };

  if (!layer.featureSubsets) {
    layer.features.forEach(f => {
      const type = getSubsetTypeFromGeometry(f.geometry);
      if (type === 'point') stats.pointCount++;
      else if (type === 'line') stats.lineCount++;
      else stats.polygonCount++;
    });
    return stats;
  }

  layer.featureSubsets.forEach(subset => {
    stats[`${subset.type}Count`] = subset.features.length;
    stats.totalSelected += subset.selectedFeatureIds.length;
  });

  return stats;
}
