/**
 * 底图配置
 *
 * 开源版只提供以下底图，全部不含国界、省界、行政区划边界、道路地名注记或边界注记层：
 * - 关闭底图；
 * - Esri World Imagery 卫星影像（纯影像，不叠加 Esri 边界/地名参考层）；
 * - NASA GIBS Blue Marble 自然色与地形晕渲影像；
 * - Esri World Shaded Relief / World Hillshade 地形晕渲（纯地形，无行政界线）；
 * - Esri World Transportation 道路网（透明道路线，无行政界线与地名注记）。
 *
 * 明确不使用的底图：
 * - OpenStreetMap 标准瓦片：国界/省界已绘制在瓦片内，无法通过参数关闭；
 * - Esri World Street Map / World Topo Map / World Boundaries and Places：
 *   瓦片内置边界或地名注记，无法在保留底图的同时去掉行政界线。
 */

export type BasemapCategory = 'vector' | 'imagery' | 'terrain' | 'labels';

export interface BasemapSource {
  /** 唯一 ID */
  id: string;
  /** 显示名称 */
  name: string;
  /** 简短描述 */
  description: string;
  /** 类别 */
  category: BasemapCategory;
  /** 瓦片 URL 模板 */
  url: string;
  /** 叠加瓦片 URL 模板（如地形底图上的透明道路网） */
  overlayUrl?: string;
  /** 叠加瓦片版权信息 */
  overlayAttribution?: string;
  /** 子域（{s} 占位） */
  subdomains?: string[];
  /** 版权信息 */
  attribution: string;
  /** 最大显示缩放级 */
  maxZoom?: number;
  /** 瓦片源实际提供的最大缩放级；超过时由浏览器放大显示 */
  maxNativeZoom?: number;
  /** 最小缩放级 */
  minZoom?: number;
  /** 瓦片尺寸（默认 256） */
  tileSize?: number;
}

const ESRI_IMAGERY_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_SHADED_RELIEF_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}';
const ESRI_HILLSHADE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}';
const ESRI_TRANSPORTATION_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';

/** 内置底图清单 */
export const BUILTIN_BASEMAPS: BasemapSource[] = [
  {
    id: 'none',
    name: '关闭底图',
    description: '只显示画布和已绘制的要素，不加载任何底图瓦片',
    category: 'vector',
    url: '',
    attribution: '',
  },

  // ────── 卫星影像 ──────
  {
    id: 'esri-imagery',
    name: 'Esri 卫星影像',
    description: 'World Imagery 纯卫星影像，不叠加行政界线与地名注记（默认）',
    category: 'imagery',
    url: ESRI_IMAGERY_URL,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
  },
  {
    id: 'nasa-blue-marble',
    name: 'NASA 蓝色弹珠（自然色）',
    description: '全球自然色卫星影像，无行政界线与地名注记',
    category: 'imagery',
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',
    attribution: 'Imagery &copy; NASA EOSDIS GIBS / Blue Marble',
    maxZoom: 18,
    maxNativeZoom: 8,
  },
  {
    id: 'nasa-blue-marble-relief',
    name: 'NASA 蓝色弹珠（地形晕渲）',
    description: '全球地形晕渲与海底地形影像，无行政界线与地名注记',
    category: 'imagery',
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',
    attribution: 'Imagery &copy; NASA EOSDIS GIBS / Blue Marble',
    maxZoom: 18,
    maxNativeZoom: 8,
  },

  // ────── 街道 / 道路 ──────
  {
    id: 'esri-roads',
    name: 'Esri 道路图（无行政界线）',
    description: '地形晕渲叠加透明道路网，无国界、省界与地名注记',
    category: 'vector',
    url: ESRI_SHADED_RELIEF_URL,
    overlayUrl: ESRI_TRANSPORTATION_URL,
    attribution: 'Tiles &copy; Esri &mdash; World Shaded Relief / World Transportation',
    overlayAttribution: 'Roads &copy; Esri',
    maxZoom: 18,
    maxNativeZoom: 13,
  },

  // ────── 地形渲染 ──────
  {
    id: 'esri-shaded-relief',
    name: 'Esri 地形晕渲',
    description: 'World Shaded Relief 纯地形晕渲，无行政界线与地名注记',
    category: 'terrain',
    url: ESRI_SHADED_RELIEF_URL,
    attribution: 'Tiles &copy; Esri &mdash; World Shaded Relief',
    maxZoom: 18,
    maxNativeZoom: 13,
  },
  {
    id: 'esri-hillshade',
    name: 'Esri 山体阴影',
    description: 'World Hillshade 纯地形阴影，无行政界线与地名注记',
    category: 'terrain',
    url: ESRI_HILLSHADE_URL,
    attribution: 'Tiles &copy; Esri &mdash; World Hillshade',
    maxZoom: 18,
    maxNativeZoom: 13,
  },
];

/** 默认底图 ID */
export const DEFAULT_BASEMAP_ID = 'esri-imagery';

/**
 * 按 ID 查找底图源
 */
export function getBasemapById(id: string): BasemapSource | undefined {
  return BUILTIN_BASEMAPS.find((b) => b.id === id);
}

/**
 * 按类别分组底图
 */
export function groupBasemapsByCategory(): Record<BasemapCategory, BasemapSource[]> {
  return BUILTIN_BASEMAPS.reduce(
    (acc, b) => {
      if (!acc[b.category]) acc[b.category] = [];
      acc[b.category].push(b);
      return acc;
    },
    { vector: [], imagery: [], terrain: [], labels: [] } as Record<BasemapCategory, BasemapSource[]>,
  );
}

/** 类别中文名 */
export const CATEGORY_NAMES: Record<BasemapCategory, string> = {
  vector: '街道 / 道路',
  imagery: '卫星影像',
  terrain: '地形地貌',
  labels: '注记叠加',
};

/** 类别图标（用于切换器） */
export const CATEGORY_ICONS: Record<BasemapCategory, string> = {
  vector: '🛣️',
  imagery: '🛰️',
  terrain: '⛰️',
  labels: '🏷️',
};

/** 当前底图本地存储键 */
export const CURRENT_BASEMAP_STORAGE_KEY = 'gis_editor_current_basemap';

export function getStoredBasemapId(): string | null {
  try {
    return localStorage.getItem(CURRENT_BASEMAP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredBasemapId(id: string): void {
  try {
    localStorage.setItem(CURRENT_BASEMAP_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}

/**
 * 判断底图是否为影像类（用于触发要素样式自动调整）
 */
export function isImageryBasemap(id: string): boolean {
  const basemap = getBasemapById(id);
  if (!basemap) return false;
  return basemap.category === 'imagery';
}
