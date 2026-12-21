/**
 * 底图配置
 *
 * 提供多种在线底图源，包括矢量街道与遥感影像。
 * 所有底图均采用懒加载策略，利用浏览器原生瓦片缓存。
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
  /** 最大缩放级 */
  maxZoom?: number;
  /** 最小缩放级 */
  minZoom?: number;
  /** 瓦片尺寸（默认 256） */
  tileSize?: number;
  /** 是否需要叠加注记图层（多用于天地图） */
  needsLabels?: boolean;
  /** 配套注记图层 ID */
  labelsLayerId?: string;
  /** 缩略图（用于切换器视觉预览） */
  thumbnail?: string;
  /** 是否需要外部 token（如天地图） */
  requireToken?: boolean;
}

/** 内置底图清单 */
export const BUILTIN_BASEMAPS: BasemapSource[] = [
  // ────── 矢量街道 ──────
  {
    id: 'none',
    name: '关闭底图',
    description: '只显示画布和已绘制的要素，不加载任何底图瓦片',
    category: 'vector',
    url: '',
    attribution: '',
  },
  {
    id: 'osm',
    name: 'OpenStreetMap',
    description: '开源矢量街道底图（部分网络可能无法访问）',
    category: 'vector',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  {
    id: 'carto-light',
    name: 'Carto 浅色',
    description: '极简浅灰矢量街道，适合数据叠加',
    category: 'vector',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    subdomains: ['a', 'b', 'c', 'd'],
    attribution: '&copy; OpenStreetMap, &copy; CARTO',
    maxZoom: 20,
  },
  {
    id: 'carto-dark',
    name: 'Carto 深色',
    description: '深色矢量街道，适合高对比可视化',
    category: 'vector',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    subdomains: ['a', 'b', 'c', 'd'],
    attribution: '&copy; OpenStreetMap, &copy; CARTO',
    maxZoom: 20,
  },
  {
    id: 'esri-street',
    name: 'Esri 街道',
    description: 'ArcGIS World Street Map，全球矢量街道（默认）',
    category: 'vector',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    maxZoom: 19,
  },

  // ────── 遥感影像 ──────
  {
    id: 'esri-imagery',
    name: 'Esri 卫星影像',
    description: '全球高分辨率遥感影像（推荐）',
    category: 'imagery',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
    needsLabels: true,
    labelsLayerId: 'esri-boundaries-labels',
  },
  {
    id: 'tianditu-img',
    name: '天地图卫星影像',
    description: '国家测绘地理信息局影像底图（中国合规推荐）',
    category: 'imagery',
    url: 'https://t{s}.tianditu.gov.cn/img_w/wmts?service=wmts&request=GetTile&version=1.0.0&LAYER=img&tileMatrixSet=w&TileMatrix={z}&TileRow={y}&TileCol={x}&style=default&format=tiles&tk=__TIANDITU_TOKEN__',
    subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'],
    attribution: '&copy; 天地图 GS（2023）3028号',
    maxZoom: 18,
    needsLabels: true,
    labelsLayerId: 'tianditu-img-labels',
    requireToken: true,
  },
  {
    id: 'google-satellite',
    name: 'Google 卫星影像',
    description: 'Google 全球高清卫星影像',
    category: 'imagery',
    url: 'https://mt{s}.google.com/vt/lyrs=s&hl=zh-CN&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    attribution: '&copy; Google',
    maxZoom: 20,
  },
  {
    id: 'arcgis-hybrid',
    name: 'Esri 影像混合',
    description: '影像 + 道路边界注记叠加',
    category: 'imagery',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19,
    needsLabels: true,
    labelsLayerId: 'esri-transportation-labels',
  },

  // ────── 地形渲染 ──────
  {
    id: 'esri-topo',
    name: 'Esri 地形',
    description: '带地形阴影的世界地形图',
    category: 'terrain',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19,
  },
  {
    id: 'opentopomap',
    name: 'OpenTopoMap',
    description: '开源地形等高线底图',
    category: 'terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution: 'Map data: &copy; OpenStreetMap, SRTM | Style: &copy; OpenTopoMap',
    maxZoom: 17,
  },
  {
    id: 'tianditu-ter',
    name: '天地图地形',
    description: '国家测绘地理信息局地形底图',
    category: 'terrain',
    url: 'https://t{s}.tianditu.gov.cn/ter_w/wmts?service=wmts&request=GetTile&version=1.0.0&LAYER=ter&tileMatrixSet=w&TileMatrix={z}&TileRow={y}&TileCol={x}&style=default&format=tiles&tk=__TIANDITU_TOKEN__',
    subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'],
    attribution: '&copy; 天地图',
    maxZoom: 14,
    requireToken: true,
  },
];

/** 注记/叠加图层清单（用于影像底图上方的地名注记） */
export const BUILTIN_LABEL_LAYERS: Record<string, BasemapSource> = {
  'esri-boundaries-labels': {
    id: 'esri-boundaries-labels',
    name: 'Esri 边界与地名',
    description: '行政边界与地名注记，叠加在影像底图之上',
    category: 'labels',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri',
    maxZoom: 19,
  },
  'esri-transportation-labels': {
    id: 'esri-transportation-labels',
    name: 'Esri 交通注记',
    description: '道路 + 边界注记叠加',
    category: 'labels',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri',
    maxZoom: 19,
  },
  'tianditu-img-labels': {
    id: 'tianditu-img-labels',
    name: '天地图影像注记',
    description: '天地图影像注记（cia 图层）',
    category: 'labels',
    url: 'https://t{s}.tianditu.gov.cn/cia_w/wmts?service=wmts&request=GetTile&version=1.0.0&LAYER=cia&tileMatrixSet=w&TileMatrix={z}&TileRow={y}&TileCol={x}&style=default&format=tiles&tk=__TIANDITU_TOKEN__',
    subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'],
    attribution: '&copy; 天地图',
    maxZoom: 18,
  },
};

/** 默认底图 ID */
// 说明：OSM/Carto 等 tile.openstreetmap.org 系源在国内网络普遍不可达（ERR_CONNECTION_TIMED_OUT），
// 实测 server.arcgisonline.com 稳定可达且与 WGS84 对齐，故默认底图改用 Esri 街道。
export const DEFAULT_BASEMAP_ID = 'esri-street';

/**
 * 替换 URL 中的天地图 token 占位符
 * @param url 原始 URL（可能含 __TIANDITU_TOKEN__）
 * @param token 用户提供的天地图 token；可为空
 */
export function applyToken(url: string, token: string | null | undefined): string {
  if (!url.includes('__TIANDITU_TOKEN__')) return url;
  return url.replace('__TIANDITU_TOKEN__', token || '');
}

/**
 * 按 ID 查找底图源
 */
export function getBasemapById(id: string): BasemapSource | undefined {
  return BUILTIN_BASEMAPS.find((b) => b.id === id);
}

/**
 * 按 ID 查找注记图层
 */
export function getLabelLayerById(id: string): BasemapSource | undefined {
  return BUILTIN_LABEL_LAYERS[id];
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
  imagery: '遥感影像',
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

/** 天地图 token 本地存储键 */
export const TIANDITU_TOKEN_STORAGE_KEY = 'gis_editor_tianditu_token';

export function getStoredTiandituToken(): string | null {
  try {
    return localStorage.getItem(TIANDITU_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredTiandituToken(token: string): void {
  try {
    localStorage.setItem(TIANDITU_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore
  }
}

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
