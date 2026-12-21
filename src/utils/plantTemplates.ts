/**
 * 植物生态分析 —— 内置数据模板
 *
 * 从论文《基于GIS的浙江山核桃栽植综合区划》整理的内置常量：
 *   - 四个气候回归式（模型A，论文表2）
 *   - 9 个 AHP 权重（模型B，权重和≈1.0001，CR=0.0024）
 *   - 9 个指标分级阈值（表3）
 *   - 默认掩膜 / Jenks 分级等 GIS 默认参数
 *
 * 约定：
 *   - 分级阈值采用 ReclassRange（左闭右开、最适宜优先），score ∈ {1,2,3}。
 *   - 见下方多处 【待补充】注释 —— 标记论文/工程尚未提供、需用户上传或后续更准数据的位置。
 */
import type {
  ClimateRegression,
  PlantFactor,
  PlantTemplate,
  RegionModel,
} from '../types/plant';
import type { ReclassRange } from '../types/raster';

/* ------------------------------------------------------------------ */
/* 1. 气候多元回归式（模型A，论文表2，浙江本地系数）                     */
/*    说明：T 含 h² 项；R/S/t 仅含 h 项。                                     */
/* ------------------------------------------------------------------ */

/** 年平均气温 T（°C）：T = 56.831 - 0.650φ - 0.170λ - 0.0031h - 0.00000178h² */
const REG_TEMP: ClimateRegression = {
  indicator: '年平均气温',
  constant: 56.831,
  phi: -0.65,
  lambda: -0.17,
  h: -0.0031,
  h2: -0.00000178,
};

/** 年降水量 R（mm）：R = 12632.353 - 111.964φ - 65.774λ + 0.228h */
const REG_PRECIP: ClimateRegression = {
  indicator: '年降水量',
  constant: 12632.353,
  phi: -111.964,
  lambda: -65.774,
  h: 0.228,
};

/** 年日照时数 S（h）：S = -4723.340 + 46.770φ + 42.827λ + 0.0357h */
const REG_SUNSHINE: ClimateRegression = {
  indicator: '年日照时数',
  constant: -4723.34,
  phi: 46.77,
  lambda: 42.827,
  h: 0.0357,
};

/** 开花期晴天数 t（d）：t = -60.451 + 1.396φ + 0.253λ - 0.000947h */
const REG_FLOWERING: ClimateRegression = {
  indicator: '开花期晴天数',
  constant: -60.451,
  phi: 1.396,
  lambda: 0.253,
  h: -0.000947,
};

/** 浙江地区内置模型（4 个回归式齐全） */
export const ZHEJIANG_REGION: RegionModel = {
  id: 'zhejiang',
  name: '浙江',
  builtIn: true,
  regressions: {
    temp: REG_TEMP,
    precip: REG_PRECIP,
    sunshine: REG_SUNSHINE,
    flowering: REG_FLOWERING,
  },
  notes: '论文表2浙江72气象站拟合系数，可直接代入使用。',
};

/** 预置地区模型库：每个用户可新增其他地区（系数留空待填） */
export const BUILTIN_REGIONS: RegionModel[] = [ZHEJIANG_REGION];

/* ------------------------------------------------------------------ */
/* 2. 9 个指标分级阈值（模型B，论文表3）                                */
/* ------------------------------------------------------------------ */

// C1 年平均气温（°C）：最适 14~16，适 12~14 或 16~18，不宜 <12 或 >=18
const TH_TEMP: ReclassRange[] = [
  { min: 14, max: 16, score: 3 }, // 最适宜
  { min: 12, max: 14, score: 2 }, // 适宜
  { min: 16, max: 18, score: 2 }, // 适宜
  // <12 与 >=18 由 reclassify 的 elseValue=1 兜底（不适宜）
];

// C2 年降水量（mm）：最适 1400~1600，适 1000~1400 或 1600~1800，不宜其余
const TH_PRECIP: ReclassRange[] = [
  { min: 1400, max: 1600, score: 3 },
  { min: 1000, max: 1400, score: 2 },
  { min: 1600, max: 1800, score: 2 },
  // 其余由 elseValue=1 兜底
];

// C3 年日照时数（h）：最适 1600~1800，适 1500~1600 或 1800~1900，不宜其余
const TH_SUNSHINE: ReclassRange[] = [
  { min: 1600, max: 1800, score: 3 },
  { min: 1500, max: 1600, score: 2 },
  { min: 1800, max: 1900, score: 2 },
  // 其余由 elseValue=1 兜底
];

// C4 开花期晴天数（d）：最适 >=15，适 10~15，不宜 <10
const TH_FLOWERING: ReclassRange[] = [
  { min: 15, max: Number.POSITIVE_INFINITY, score: 3 },
  { min: 10, max: 15, score: 2 },
  // <10 由 elseValue=1 兜底
];

// C5 海拔（m）：最适 300~700，适 700~1100 或 50~300，不宜 <50 或 >=1100
const TH_ELEV: ReclassRange[] = [
  { min: 300, max: 700, score: 3 },
  { min: 700, max: 1100, score: 2 },
  { min: 50, max: 300, score: 2 },
  // <50 或 >=1100 由 elseValue=1 兜底
];

// C6 坡度（°）：最适 5~25，适 25~40，不宜 <5 或 >=40
const TH_SLOPE: ReclassRange[] = [
  { min: 5, max: 25, score: 3 },
  { min: 25, max: 40, score: 2 },
  // <5 或 >=40 由 elseValue=1 兜底
];

/** C7 坡向（°，正北0顺时针）：北/东北/西北 最适宜=3（方位 292.5~67.5 跨正北），其余=2 */
const TH_ASPECT: ReclassRange[] = [
  // 坡向有效值为 [0,360)；上界用 +∞ 承接手工输入的 360°（与 0° 同为正北）。
  { min: 292.5, max: Number.POSITIVE_INFINITY, score: 3 },
  { min: 0, max: 67.5, score: 3 },
  // 其余方位（67.5~292.5）由 elseValue=2 兜底（论文“其他=适宜”）
];

/**
 * 9 个指标的「最适宜=3」区间 —— 用于快速落地首版链路。
 *
 * 说明：
 * 1) 每个指标“适宜=2”与“不适宜=1”的区间按论文表3 补齐（见上方各处注释）。
 * 2) C7 坡向：论文只列了 北/东北/西北 = 最适宜，其余按适宜=2 处理。
 * 3) C8 土壤类型 / C9 土壤质地为分类因子，映射见 CLASSIFY_SOIL_TYPE / CLASSIFY_SOIL_TEXTURE。
 * 4) 正式应用前建议做敏感性分析（论文缺省提示）。
 */
export const BUILTIN_FACTOR_THRESHOLDS: Record<string, ReclassRange[]> = {
  temp: TH_TEMP,
  precip: TH_PRECIP,
  sunshine: TH_SUNSHINE,
  flowering: TH_FLOWERING,
  elev: TH_ELEV,
  slope: TH_SLOPE,
  aspect: TH_ASPECT,
};

/** 未显式配置 fallbackScore 时的论文特例；其余连续因子的区间外值为不适宜=1。 */
export const FACTOR_FALLBACK_SCORES: Readonly<Record<string, 1 | 2 | 3>> = { C7: 2 };

/** 依据表与重分类共用同一兜底等级，避免展示和计算不一致。 */
export function factorFallbackScore(f: Pick<PlantFactor, 'id' | 'fallbackScore'>): 1 | 2 | 3 {
  return f.fallbackScore ?? FACTOR_FALLBACK_SCORES[f.id] ?? 1;
}

/* ------------------------------------------------------------------ */
/* 2.1 土壤分类因子映射（C8 / C9）与土地利用掩膜类别                     */
/* ------------------------------------------------------------------ */

/**
 * C8 土壤类型 → 适宜性分值（严格限定为论文表3列出的 10 个土类名称）。
 * 石灰岩土 / 钙质黑色土 / 钙质紫砂土 = 3，红壤 / 黄壤 / 潮土 / 水稻土 / 粗骨土 / 棕壤 = 2，
 * 滨海盐土 = 1。
 * 黄红壤、棕红壤、黄壤性土、山地草甸土、紫色土、渗育水稻土等未在表3列出的名称
 * 不得按“所属土类”自行类推分值；上层对未列类别保持 NoData（无评价依据，而非不适宜）。
 */
export const CLASSIFY_SOIL_TYPE: Readonly<Record<string, 1 | 2 | 3>> = {
  石灰岩土: 3,
  钙质黑色土: 3,
  钙质紫砂土: 3,
  红壤: 2,
  黄壤: 2,
  潮土: 2,
  水稻土: 2,
  粗骨土: 2,
  棕壤: 2,
  滨海盐土: 1,
};

/**
 * C9 土壤质地 → 适宜性分值（论文表3列出的 7 类）。
 * 黏壤土 / 壤土 / 砂质壤土 = 3，砾质土 / 壤质砂土 = 2，黏土 / 壤质黏土 = 1。
 * 未列出的质地名称同样保持 NoData，不自动等同于“黏土”或“不适宜”。
 */
export const CLASSIFY_SOIL_TEXTURE: Readonly<Record<string, 1 | 2 | 3>> = {
  黏壤土: 3,
  壤土: 3,
  砂质壤土: 3,
  砾质土: 2,
  壤质砂土: 2,
  黏土: 1,
  壤质黏土: 1,
};

/** 土地利用掩膜：参与评价的可种植地类（GlobeLand30 码） */
export const MASK_KEEP_CODES: number[] = [10, 20, 30, 40, 90];

/** 土地利用掩膜：剔除的地类名称（与模板 mask.excludedClasses 保持一致） */
export const MASK_EXCLUDED_CLASSES: string[] = ['水体', '湿地', '人造地表', '未覆盖'];

/* ------------------------------------------------------------------ */
/* 3. 山核桃·浙江 完整模板                                              */
/* ------------------------------------------------------------------ */

/** 9 个 AHP 权重（论文表 3 权重列，和≈1.0001） */
const WEIGHTS = {
  temp: 0.0874,
  precip: 0.0607,
  sunshine: 0.0413,
  flowering: 0.0607,
  elev: 0.1747,
  slope: 0.1019,
  aspect: 0.0534,
  soilType: 0.2814,
  soilTexture: 0.1386,
};

/**
 * 内置「山核桃 · 浙江」模板。
 *
 * 覆盖：
 *   - C1..C4 气候（回归趋势面生成）
 *   - C5..C7 地形（DEM 派生：海拔/坡度/坡向）
 *   - C8..C9 土壤（分类因子，按类别名称映射 1/2/3，未选图层时不参与）
 *
 * 阈值区间按论文表3 补齐；C8/C9 采用 CLASSIFY_SOIL_TYPE / CLASSIFY_SOIL_TEXTURE。
 */
export const SHAN_HE_TAO_ZHEJIANG: PlantTemplate = {
  id: 'shanhetao-zhejiang',
  cropName: '山核桃·浙江',
  regionId: 'zhejiang',
  weightSum: 1.0001,
  consistencyRatio: 0.0024,
  factors: [
    {
      id: 'C1',
      name: '年平均气温',
      group: 'climate',
      source: 'climate-regression',
      weight: WEIGHTS.temp,
      thresholds: TH_TEMP,
      fallbackScore: 1,
      fallbackText: '<12 或 ≥18',
    },
    {
      id: 'C2',
      name: '年降水量',
      group: 'climate',
      source: 'climate-regression',
      weight: WEIGHTS.precip,
      thresholds: TH_PRECIP,
      fallbackScore: 1,
      fallbackText: '<1000 或 ≥1800',
    },
    {
      id: 'C3',
      name: '年日照时数',
      group: 'climate',
      source: 'climate-regression',
      weight: WEIGHTS.sunshine,
      thresholds: TH_SUNSHINE,
      fallbackScore: 1,
      fallbackText: '<1500 或 ≥1900',
    },
    {
      id: 'C4',
      name: '开花期晴天数',
      group: 'climate',
      source: 'climate-regression',
      weight: WEIGHTS.flowering,
      thresholds: TH_FLOWERING,
      fallbackScore: 1,
      fallbackText: '<10',
    },
    {
      id: 'C5',
      name: '海拔高度',
      group: 'terrain',
      source: 'dem-elevation',
      weight: WEIGHTS.elev,
      thresholds: TH_ELEV,
      fallbackScore: 1,
      fallbackText: '<50 或 ≥1100',
    },
    {
      id: 'C6',
      name: '坡度',
      group: 'terrain',
      source: 'dem-slope',
      weight: WEIGHTS.slope,
      thresholds: TH_SLOPE,
      fallbackScore: 1,
      fallbackText: '<5 或 ≥40',
    },
    {
      id: 'C7',
      name: '坡向',
      group: 'terrain',
      source: 'dem-aspect',
      weight: WEIGHTS.aspect,
      thresholds: TH_ASPECT,
      fallbackScore: 2,
      fallbackText: '其他坡向',
      gradeText: { 3: '北坡、东北坡、西北坡' },
    },
    {
      id: 'C8',
      name: '土壤类型',
      group: 'soil',
      source: 'soil-vector',
      weight: WEIGHTS.soilType,
      classify: CLASSIFY_SOIL_TYPE,
    },
    {
      id: 'C9',
      name: '土壤质地',
      group: 'soil',
      source: 'soil-vector',
      weight: WEIGHTS.soilTexture,
      classify: CLASSIFY_SOIL_TEXTURE,
    },
  ],
  ecology: {
    // 【待补充】Y 综合分级阈值论文未给，默认由 Jenks 三分类自动求；可按面积比例校准（26.31/33.39/40.30）
    yBreaks: [],
  },
  mask: {
    // 土地利用掩膜：剔除水体/湿地/人造地表/未覆盖，仅保留耕地/林地/草地/灌木地/裸地
    excludedClasses: MASK_EXCLUDED_CLASSES,
  },
  notes: '山核桃·浙江模板：气候+地形+土壤 9 项因子可参与加权叠加，并支持土地利用掩膜后分区。',
};

/** 已内置模板库 */
export const BUILTIN_TEMPLATES: PlantTemplate[] = [SHAN_HE_TAO_ZHEJIANG];