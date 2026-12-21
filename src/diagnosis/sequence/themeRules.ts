/**
 * 序列层：主题规则表
 *
 * 主题不是猜出来的，而是「功能族命中 + 族间转移 + 阈值」打分选出来的：
 * - families：把事件名归到功能族，并给该族一个权重（越核心权重越高）；
 * - requiredAny：必须命中其中至少一个族（或事件模式），否则不参与评选；
 * - transitions：两族在本窗口内先后出现，额外加分（体现「联动」而不是「都点过」）；
 * - minScore：低于该分不判定为主题。
 *
 * 新增主题：加一条规则即可，不改判定代码。
 */
export interface ThemeFamily {
  weight: number;
  /** 事件名模式，支持 * 通配 */
  patterns: string[];
}

export interface ThemeTransition {
  from: string;
  to: string;
  bonus: number;
}

export interface ThemeRule {
  id: string;
  label: string;
  families: Record<string, ThemeFamily>;
  /** 家族名或事件模式；命中任一才可入选 */
  requiredAny: string[];
  transitions: ThemeTransition[];
  minScore: number;
}

/** 主题判定阈值：最高分低于该值 → 不成主题 */
export const THEME_MIN_SCORE = 0.45;
/** 最高分与次高分之差小于该值 → 记为复合主题 */
export const THEME_COMPOSITE_GAP = 0.15;

export const THEME_RULES: ThemeRule[] = [
  {
    id: 'dem-contour-cartography',
    label: '高程分析与等高线出图',
    families: {
      dem: { weight: 1.0, patterns: ['DEM_*', 'dem-render', 'dem-contour', 'dem-profile', 'dem-probe'] },
      symbol: { weight: 0.8, patterns: ['SYMBOL_*', 'symbol'] },
      label: { weight: 0.6, patterns: ['LAYER_LABEL_*', 'LABEL_FONT_IMPORT', 'label'] },
      cartography: { weight: 0.6, patterns: ['LAYOUT_*', 'layout'] },
    },
    requiredAny: ['dem'],
    transitions: [
      { from: 'dem', to: 'symbol', bonus: 0.5 },
      { from: 'symbol', to: 'cartography', bonus: 0.4 },
      { from: 'dem', to: 'cartography', bonus: 0.3 },
    ],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'hydro-pipeline',
    label: '水文分析全流程',
    families: {
      hydro: { weight: 1.0, patterns: ['HYDRO_*', 'hydro-*'] },
      cartography: { weight: 0.5, patterns: ['LAYOUT_*', 'layout', 'SYMBOL_*'] },
    },
    requiredAny: ['hydro'],
    transitions: [{ from: 'hydro', to: 'cartography', bonus: 0.4 }],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'precip-interpolation',
    label: '降水插值与等值线',
    families: {
      precip: { weight: 1.0, patterns: ['PRECIP_*', 'ISOLINE_GENERATE', 'precip-idw', 'precip-isoline'] },
      raster: { weight: 0.5, patterns: ['raster*', 'zonal-stats'] },
    },
    requiredAny: ['precip'],
    transitions: [{ from: 'precip', to: 'raster', bonus: 0.3 }],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'plant-suitability',
    label: '植被适宜性评价',
    families: {
      plant: { weight: 1.0, patterns: ['PLANT_*', 'plant-*'] },
      raster: { weight: 0.5, patterns: ['raster*', 'zonal-stats', 'raster-mask'] },
      attribute: { weight: 0.4, patterns: ['ATTRIBUTE_*', 'attribute'] },
    },
    requiredAny: ['plant'],
    transitions: [{ from: 'plant', to: 'raster', bonus: 0.4 }],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'vector-analysis',
    label: '矢量空间分析',
    families: {
      vector: { weight: 1.0, patterns: ['ANALYSIS_BUFFER', 'ANALYSIS_UNION', 'ANALYSIS_INTERSECT', 'ANALYSIS_DIFFERENCE', 'ANALYSIS_AREA', 'ANALYSIS_LENGTH', 'ANALYSIS_SIMPLIFY', 'ANALYSIS_CENTROID', 'buffer'] },
      data: { weight: 0.4, patterns: ['ATTRIBUTE_*', 'DATA_EXPORT'] },
    },
    requiredAny: ['vector'],
    transitions: [{ from: 'vector', to: 'data', bonus: 0.3 }],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'raster-processing',
    label: '栅格处理与分区统计',
    families: {
      raster: { weight: 1.0, patterns: ['raster*', 'zonal-stats', 'RASTER_PANEL_OPEN'] },
      dem: { weight: 0.4, patterns: ['DEM_*'] },
    },
    requiredAny: ['raster'],
    transitions: [{ from: 'raster', to: 'dem', bonus: 0.2 }],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'cartography-output',
    label: '专题制图与出图',
    families: {
      cartography: { weight: 1.0, patterns: ['LAYOUT_*', 'layout'] },
      symbol: { weight: 0.6, patterns: ['SYMBOL_*', 'symbol'] },
      label: { weight: 0.5, patterns: ['LAYER_LABEL_*', 'label'] },
    },
    requiredAny: ['cartography'],
    transitions: [
      { from: 'symbol', to: 'cartography', bonus: 0.5 },
      { from: 'label', to: 'cartography', bonus: 0.4 },
    ],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'guided-help',
    label: '查阅指南与求助',
    families: {
      support: { weight: 1.0, patterns: ['L1_GUIDE_OPEN', 'L1_AI_TURN', 'AI_QUERY'] },
      any: { weight: 0.3, patterns: ['*'] },
    },
    requiredAny: ['support'],
    transitions: [],
    minScore: THEME_MIN_SCORE,
  },
  {
    id: 'exploration',
    label: '底图与数据浏览',
    families: {
      explore: { weight: 1.0, patterns: ['MAP_*', 'BASEMAP_SWITCH', 'LAYER_SELECT', 'LAYER_TOGGLE_VISIBILITY', 'DATA_IMPORT', 'DEM_LOAD', 'PROJECT_OPEN'] },
    },
    requiredAny: ['explore'],
    transitions: [],
    minScore: THEME_MIN_SCORE,
  },
];
