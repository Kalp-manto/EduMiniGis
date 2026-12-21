/**
 * 底图配置
 *
 * 开源版只提供“关闭底图”和 NASA GIBS 卫星影像底图：
 * - 不含任何矢量街道底图、影像混合底图或注记图层；
 * - 不含国界、省界、行政区划边界、道路或地名注记；
 * - 所有底图均采用懒加载策略，利用浏览器原生瓦片缓存。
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

/** 内置底图清单：仅保留无行政界线的卫星影像与关闭底图 */
export const BUILTIN_BASEMAPS: BasemapSource[] = [
  {
    id: 'none',
    name: '关闭底图',
    description: '只显示画布和已绘制的要素，不加载任何底图瓦片',
    category: 'vector',
    url: '',
    attribution: '',
  },
  {
    id: 'nasa-landsat',
    name: 'NASA Landsat 卫星影像',
    description: 'Landsat 年度真彩色卫星影像，无行政界线与地名注记（默认）',
    category: 'imagery',
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpg',
    attribution: 'Imagery &copy; NASA EOSDIS GIBS / Landsat',
    maxZoom: 18,
    maxNativeZoom: 12,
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
];

/** 默认底图 ID */
export const DEFAULT_BASEMAP_ID = 'nasa-landsat';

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
  vector: '矢量街道',
  imagery: '卫星影像',
  terrain: '地形地貌',
  labels: '注记叠加',
};

/** 类别图标（用于切换器） */
export const CATEGORY_ICONS: Record<BasemapCategory, string> = {
  vector: '🗺️',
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
