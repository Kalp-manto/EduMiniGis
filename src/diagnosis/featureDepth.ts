/**
 * 常规层（L1）功能画像
 *
 * 目的：把「用了什么功能、做得多深、是否出错、最终成果、联动关系」算成可解释的画像，
 * 明确**不使用**「功能种类越多分越高」的算法：
 * - 主分只由「深度 + 熟悉度 + 联动强度」构成；
 * - 功能广度只作为独立标签（low/medium/high），且加分封顶 +2，不进入主分。
 *
 * 本模块是纯函数，不读 React 状态、不写存储、不影响任何分析计算。
 */
import type { DiagnoseEvent } from '../types/diagnosis';
import type { AnalysisToolKey } from '../analysis/analysisGuides';
import type { Expect, Covers } from '../types/staticAssert';

/** 功能定义：一个功能 = 学生认知上的「一件事」，不是一条 UI 通道 */
export interface FeatureDef {
  id: string;
  label: string;
  family: string;
  /** 匹配的事件名（支持 * 通配）；带 parameters.tool / parameters.feature 的事件优先按工具键命中 */
  patterns: readonly string[];
}

/** 功能表（按分析面板与常用操作盘点）；新增工具时加一行即可进入画像 */
export const FEATURE_DEFS = [
  { id: 'dem-render', label: 'DEM 渲染', family: 'dem', patterns: ['DEM_STYLE_CHANGE', 'DEM_COLOR_SCHEME_CHANGE'] },
  { id: 'dem-contour', label: '等高线', family: 'dem', patterns: ['DEM_CONTOUR_*', 'dem-contour'] },
  { id: 'dem-profile', label: '地形剖面', family: 'dem', patterns: ['DEM_PROFILE_*', 'dem-profile'] },
  { id: 'dem-probe', label: '高程查询', family: 'dem', patterns: ['DEM_QUERY_ELEVATION'] },
  { id: 'slope', label: '坡度', family: 'terrain', patterns: ['DEM_SLOPE_CALCULATE'] },
  { id: 'aspect', label: '坡向', family: 'terrain', patterns: ['DEM_ASPECT_CALCULATE'] },
  { id: 'precip-idw', label: '降水插值', family: 'precip', patterns: ['PRECIP_INTERPOLATE'] },
  { id: 'precip-isoline', label: '等降水量线', family: 'precip', patterns: ['ISOLINE_GENERATE'] },
  { id: 'hydro-fill', label: '填洼', family: 'hydro', patterns: ['HYDRO_FILL_SINKS', 'hydro-fill'] },
  { id: 'hydro-flowdir', label: '流向', family: 'hydro', patterns: ['HYDRO_FLOW_DIRECTION', 'hydro-flowdir'] },
  { id: 'hydro-flowacc', label: '汇流累积', family: 'hydro', patterns: ['HYDRO_FLOW_ACCUMULATION', 'hydro-flowacc'] },
  { id: 'hydro-stream', label: '河网提取', family: 'hydro', patterns: ['HYDRO_STREAM_EXTRACT', 'hydro-stream'] },
  { id: 'hydro-watershed', label: '集水区', family: 'hydro', patterns: ['HYDRO_WATERSHED_EXTRACT', 'hydro-watershed'] },
  { id: 'hydro-stream2feature', label: '河网矢量化', family: 'hydro', patterns: ['HYDRO_STREAM_TO_FEATURE', 'hydro-stream2feature'] },
  { id: 'hydro-hand', label: 'HAND', family: 'hydro', patterns: ['HYDRO_HAND', 'hydro-hand'] },
  { id: 'hydro-inundation', label: '淹没模拟', family: 'hydro', patterns: ['HYDRO_INUNDATION', 'hydro-inundation'] },
  { id: 'plant-factors', label: '生态因子', family: 'plant', patterns: ['PLANT_FACTORS_GENERATE'] },
  { id: 'plant-zoning', label: '适宜性区划', family: 'plant', patterns: ['PLANT_ZONING_RUN'] },
  { id: 'plant-mask', label: '土地利用掩膜', family: 'plant', patterns: ['PLANT_MASK_APPLY', 'raster-mask'] },
  { id: 'plant-export', label: '区划结果入图层', family: 'plant', patterns: ['PLANT_ZONING_EXPORT'] },
  { id: 'vector-buffer', label: '缓冲区', family: 'vector', patterns: ['ANALYSIS_BUFFER', 'buffer'] },
  { id: 'vector-overlay', label: '叠加分析', family: 'vector', patterns: ['ANALYSIS_UNION', 'ANALYSIS_INTERSECT', 'ANALYSIS_DIFFERENCE'] },
  { id: 'vector-measure', label: '面积/长度量算', family: 'vector', patterns: ['ANALYSIS_AREA', 'ANALYSIS_LENGTH'] },
  { id: 'vector-simplify', label: '简化/质心', family: 'vector', patterns: ['ANALYSIS_SIMPLIFY', 'ANALYSIS_CENTROID'] },
  { id: 'site-selection', label: '选址分析', family: 'vector', patterns: ['SITE_SELECTION_*'] },
  { id: 'interpolation', label: '插值建模', family: 'raster', patterns: ['ANALYSIS_INTERPOLATION', 'idw', 'tin', 'contour'] },
  { id: 'raster-tools', label: '栅格处理', family: 'raster', patterns: ['raster', 'raster-*'] },
  { id: 'zonal-stats', label: '分区统计', family: 'raster', patterns: ['zonal-stats'] },
  { id: 'transform', label: '投影变换/配准', family: 'transform', patterns: ['reproject', 'georef', 'project-check'] },
  { id: 'flood', label: '洪水评估', family: 'disaster', patterns: ['flood-*'] },
  { id: 'symbol', label: '符号化', family: 'style', patterns: ['SYMBOL_*'] },
  { id: 'label', label: '矢量标注', family: 'style', patterns: ['LAYER_LABEL_*', 'LABEL_FONT_IMPORT'] },
  { id: 'layout', label: '布局出图', family: 'cartography', patterns: ['LAYOUT_*'] },
  { id: 'attribute', label: '属性表', family: 'data', patterns: ['ATTRIBUTE_*'] },
  { id: 'field-calc', label: '字段计算', family: 'data', patterns: ['FIELD_CALC_*', 'field-calc'] },
  { id: 'guide', label: '指南查阅', family: 'support', patterns: ['L1_GUIDE_OPEN'] },
  { id: 'ai', label: 'AI 求助', family: 'support', patterns: ['L1_AI_TURN', 'AI_QUERY'] },
] as const satisfies readonly FeatureDef[];

/**
 * 未在 FEATURE_DEFS 里单列 id 的工具 key（画像里沿用「原始 key 作 label、family=other」的既有口径）。
 *
 * 加这个清单只为把「新增工具在深度统计里的落点」变成编译期必须回答的问题：
 * 新增工具后必须二选一 —— 在 FEATURE_DEFS 加一行，或加到这里；
 * 两者都没做时 tsc 会报错，避免它在画像里以不可读的原始 key 悄悄出现。
 * 注意：本清单不改变任何现有统计口径，列在这里的工具 key 输出与之前完全一致。
 */
export const RAW_TOOL_KEY_FEATURES = [
  'idw',
  'tin',
  'contour',
  'buffer',
  'project-check',
  'reproject',
  'georef',
  'raster',
  'raster-reclass',
  'raster-grade',
  'raster-overlay',
  'raster-mask',
  'raster-clip',
  'raster-resample',
  'flood-hydrology',
  'flood-hand',
  'flood-inundation',
  'flood-depth-class',
  'flood-risk-zoning',
] as const satisfies readonly AnalysisToolKey[];

/** 编译期完备性自检：每个工具 key 必须「有 FEATURE_DEFS 行」或「在 RAW 清单里」且只属于一边 */
type DefId = (typeof FEATURE_DEFS)[number]['id'];
type RawToolKey = (typeof RAW_TOOL_KEY_FEATURES)[number];
export type FeatureDepthToolCheck = [
  Expect<Covers<AnalysisToolKey, DefId | RawToolKey>>,
  Expect<Covers<Extract<AnalysisToolKey, DefId & RawToolKey>, never>>,
];

/** 参数调整事件（用于深度 2） */
const PARAM_CHANGE_PATTERNS = [
  'ANALYSIS_PARAM_CHANGE',
  'HYDRO_PARAM_CHANGE',
  'CHAIN_PARAM_CHANGE',
  'GRAPH_PARAM_CHANGE',
];

/** 成果落地事件（用于深度 4）：导出、入图层、进入布局 */
const OUTCOME_PATTERNS = ['LAYOUT_EXPORT', 'DATA_EXPORT', 'PLANT_ZONING_EXPORT'];

/** 联动配对窗口：两件功能在这段时间内先后成功，视为一次联动 */
export const LINK_WINDOW_MS = 3 * 60 * 1000;

/** 熟悉度达到满分所需的成功次数 */
const FAMILIAR_RUNS = 5;

function wildcardMatch(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return pattern === value;
  const escaped = pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`).test(value);
}

function matchesAny(action: string, patterns: string[]): boolean {
  return patterns.some((p) => wildcardMatch(p, action));
}

/** 事件命中的功能 id（未命中返回 null） */
export function featureOfEvent(event: DiagnoseEvent): string | null {
  const action = String(event.action ?? '');
  const tool = event.parameters?.feature ?? event.parameters?.tool;
  // 统一过程事件带工具键：直接按工具键归功能（避免 36 个工具各造 action）
  if (typeof tool === 'string' && tool && (action === 'L1_FEATURE_RUN' || action.startsWith('ANALYSIS_'))) {
    return tool;
  }
  for (const def of FEATURE_DEFS) {
    if (def.patterns.some((p) => wildcardMatch(p, action))) return def.id;
  }
  return null;
}

export interface FeatureLink {
  featureId: string;
  label: string;
  /** 联动次数 */
  count: number;
}

export interface FeatureProfile {
  featureId: string;
  label: string;
  family: string;
  runs: number;
  failures: number;
  paramChanges: number;
  /** 深度 0–4：0 仅打开 / 1 单次成功 / 2 改参后再成功 / 3 失败后重试成功 / 4 成果落地 */
  depth: number;
  /** 使用倾向：0–1，占全部加权活跃的份额（不是种类计数） */
  tendency: number;
  /** 熟悉度：0–1 */
  familiarity: number;
  /** 联动强度：0–1 */
  linkage: number;
  links: FeatureLink[];
  /** 功能主分：2*深度 + 2*熟悉度 + 1*联动强度（不含广度） */
  usageScore: number;
}

export interface FeatureBreadth {
  distinctFeatures: number;
  level: 'low' | 'medium' | 'high';
  /** 广度加分：封顶 +2，且不进入主分 */
  bonus: number;
}

export interface FeatureSummary {
  profiles: FeatureProfile[];
  breadth: FeatureBreadth;
  /** 全部功能主分的均值（不含广度） */
  mainScore: number;
}

/** 功能 → 定义（未知功能按工具键原样展示） */
export function featureDef(id: string): FeatureDef {
  return FEATURE_DEFS.find((d) => d.id === id) ?? { id, label: id, family: 'other', patterns: [] };
}

/**
 * 计算常规层画像。
 * 输入为已脱敏的事件；只读不写，可安全用于面板展示与报表导出。
 */
export function buildFeatureSummary(events: DiagnoseEvent[]): FeatureSummary {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);

  // 兼容口径：新数据有 L1_FEATURE_RUN；旧会话只有结果卡的 ANALYSIS_TOOL_RESULT。
  // 同一功能两者都在时只认 L1_FEATURE_RUN，避免一次执行被计两遍。
  const withFeatureRun = new Set<string>();
  for (const event of sorted) {
    if (String(event.action ?? '') !== 'L1_FEATURE_RUN') continue;
    const id = featureOfEvent(event);
    if (id) withFeatureRun.add(id);
  }

  interface Bucket {
    runs: number;
    failures: number;
    paramChanges: number;
    recovered: number;
    outcomes: number;
  }
  const stat = new Map<string, Bucket>();
  const pairCount = new Map<string, number>();
  let prev: { id: string; at: number } | null = null;

  for (const event of sorted) {
    const action = String(event.action ?? '');
    const id = featureOfEvent(event);
    if (!id) continue;
    if (action === 'ANALYSIS_TOOL_RESULT' && withFeatureRun.has(id)) continue;

    const cur = stat.get(id) ?? { runs: 0, failures: 0, paramChanges: 0, recovered: 0, outcomes: 0 };
    if (action === 'ANALYSIS_ERROR_RECOVERED') cur.recovered += 1;
    if (matchesAny(action, PARAM_CHANGE_PATTERNS)) cur.paramChanges += 1;
    if (matchesAny(action, OUTCOME_PATTERNS) || event.parameters?.landed === true) cur.outcomes += 1;

    const outcome = event.parameters?.outcome ?? event.parameters?.status;
    const isSuccess = outcome === undefined ? !event.metadata?.error : outcome === 'success';
    const isFailure = outcome === undefined ? Boolean(event.metadata?.error) : outcome === 'failure';

    if (isSuccess && !matchesAny(action, PARAM_CHANGE_PATTERNS) && !matchesAny(action, OUTCOME_PATTERNS)) {
      cur.runs += 1;
      if (prev && prev.id !== id && event.timestamp - prev.at <= LINK_WINDOW_MS) {
        const key = `${prev.id}>${id}`;
        pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
      }
      prev = { id, at: event.timestamp };
    } else if (isFailure) {
      cur.failures += 1;
    }
    stat.set(id, cur);
  }

  const raw = [...stat.entries()].map(([id, s]) => {
    let depth = 0;
    if (s.runs > 0) depth = 1;
    if (depth >= 1 && s.paramChanges > 0) depth = 2;
    if (s.recovered > 0) depth = 3;
    if (s.outcomes > 0) depth = 4;
    return {
      id,
      s,
      depth,
      familiarity: Math.min(1, s.runs / FAMILIAR_RUNS),
      weight: s.runs * (1 + 0.5 * depth),
    };
  });

  const totalWeight = raw.reduce((sum, r) => sum + r.weight, 0) || 1;

  const profiles: FeatureProfile[] = raw
    .map((r) => {
      const links: FeatureLink[] = [];
      let bestPair = 0;
      for (const [key, count] of pairCount.entries()) {
        const [from, to] = key.split('>');
        if (from !== r.id) continue;
        links.push({ featureId: to, label: featureDef(to).label, count });
        bestPair = Math.max(bestPair, count);
      }
      links.sort((a, b) => b.count - a.count);
      const linkage = Math.min(1, bestPair / 3);
      const def = featureDef(r.id);
      return {
        featureId: r.id,
        label: def.label,
        family: def.family,
        runs: r.s.runs,
        failures: r.s.failures,
        paramChanges: r.s.paramChanges,
        depth: r.depth,
        tendency: r.weight / totalWeight,
        familiarity: r.familiarity,
        linkage,
        links: links.slice(0, 5),
        usageScore: Math.round((2 * r.depth + 2 * r.familiarity + linkage) * 100) / 100,
      };
    })
    .sort((a, b) => b.usageScore - a.usageScore || b.runs - a.runs);

  const distinctFeatures = profiles.length;
  const breadth: FeatureBreadth = {
    distinctFeatures,
    level: distinctFeatures >= 7 ? 'high' : distinctFeatures >= 3 ? 'medium' : 'low',
    bonus: Math.min(2, Math.floor(distinctFeatures / 3)),
  };

  const mainScore =
    profiles.length > 0
      ? Math.round((profiles.reduce((s, p) => s + p.usageScore, 0) / profiles.length) * 100) / 100
      : 0;

  return { profiles, breadth, mainScore };
}
