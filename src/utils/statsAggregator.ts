/**
 * statsAggregator.ts - 诊断数据聚合层
 *
 * 将各类运行时数据（行为埋点事件、规则引擎评分、教学任务进度）汇总为一份
 * 结构化的 DiagnosisReport 对象。该对象「一次聚合，多处复用」：
 *   展示层用它渲染表格/图表，导出层用它生成 JSON / CSV。
 *
 * 设计为「纯函数 + 显式输入」：不直接依赖全局单例，方便复用、测试与扩展。
 * 后续新增数据区块（如画布交互、工具使用排行等）只需：
 *   1. 在 report.ts 的 DiagnosisReport 增加区块
 *   2. 在 AggregatorInput 增加输入
 *   3. 在 buildReport 内补一个区块构建函数
 */
import type { DiagnoseEvent, SessionContext } from '../types/diagnosis';
import type {
  DiagnosisReport,
  ReportMeta,
  ReportSession,
  ReportDimensionScore,
  ReportAiScore,
  ReportRuleStat,
  ReportActionStat,
  ReportActionDimension,
  ReportTaskScore,
} from '../types/report';
import type { TaskSet, SubTaskState, SubTaskHistory } from '../types/task';
import type { RuleCondition, ConditionGroup } from '../types/ruleEngine';
import { getPresetRules } from './presetRules';

export const REPORT_VERSION = 1;
export const APP_NAME = 'GIS Editor';

/** 聚合层输入：由调用方（诊断面板）从各单例/状态中收集 */
export interface AggregatorInput {
  /** 行为埋点事件列表 */
  events: DiagnoseEvent[];
  /** 会话上下文（含 sessionId/userId/startTime） */
  context: SessionContext | null;
  /** 页面标识 */
  page?: string;
  /** 维度得分（key=维度名） */
  dimensionScores: Record<string, number>;
  /** AI 提问得分（key=主题） */
  aiScores: Record<string, {
    topic: string;
    totalScore: number;
    count: number;
    matchedRuleId?: string;
    baseScore: number;
    lastAt: number;
  }>;
  /** 规则触发次数（key=ruleId） */
  ruleTriggerCounts: Record<string, number>;
  /** 任务集定义 */
  taskSets: TaskSet[];
  /** 任务历史 */
  taskHistories: Map<string, SubTaskHistory>;
  /** 当前进行中的子任务 */
  activeSubTask: SubTaskState | null;
}

/** 动作类型 → 中文显示名（供行为统计表/图表用） */
export const ACTION_LABELS: Record<string, string> = {
  'MAP_CLICK_EXPLORE': '地图点击',
  'MAP_ZOOM': '地图缩放',
  'MAP_PAN': '地图平移',
  'PROJECT_CREATE': '创建项目',
  'PROJECT_DELETE': '删除项目',
  'PROJECT_SWITCH': '切换项目',
  'PROJECT_RENAME': '重命名项目',
  'PROJECT_OPEN': '打开工程',
  'ATTRIBUTE_EXPORT': '导出属性表',
  'LAYER_ADD': '添加图层',
  'LAYER_REMOVE': '删除图层',
  'LAYER_TOGGLE_VISIBILITY': '切换可见性',
  'LAYER_RENAME': '重命名图层',
  'LAYER_REORDER': '图层排序',
  'LAYER_ZOOM_TO': '定位图层',
  'LAYER_SELECT': '选择图层',
  'FEATURE_ADD': '添加要素',
  'FEATURE_EDIT': '编辑要素',
  'FEATURE_DELETE': '删除要素',
  'FEATURE_SELECT': '选择要素',
  'DRAW_START': '开始绘制',
  'DRAW_COMPLETE': '完成绘制',
  'EDIT_START': '开始编辑',
  'DELETE_START': '开始删除',
  'ANALYSIS_BUFFER': '缓冲区分析',
  'ANALYSIS_UNION': '合并分析',
  'ANALYSIS_INTERSECT': '相交分析',
  'ANALYSIS_DIFFERENCE': '相减分析',
  'ANALYSIS_SIMPLIFY': '简化',
  'ANALYSIS_CENTROID': '质心',
  'ANALYSIS_AREA': '面积计算',
  'ANALYSIS_LENGTH': '长度计算',
  'ANALYSIS_INTERPOLATION': '空间插值',
  'ANALYSIS_PANEL_OPEN': '打开分析',
  'DATA_IMPORT': '数据导入',
  'DATA_EXPORT': '数据导出',
  'DATA_LOAD_ERROR': '数据加载错误',
  'TOOL_SELECT': '选择工具',
  'TOOL_HOVER': '悬停工具',
  'AI_QUERY': 'AI 提问',
  'SYMBOL_CHANGE': '符号修改',
  'SYMBOL_PRESET_APPLY': '应用预设符号',
  'SYMBOL_PANEL_OPEN': '打开符号面板',
  'DEM_LOAD': '加载 DEM',
  'DEM_CONTOUR_GENERATE': '生成等高线',
  'DEM_PROFILE_GENERATE': '生成剖面',
  'DEM_SLOPE_CALCULATE': '坡度计算',
  'DEM_ASPECT_CALCULATE': '坡向计算',
  'BASEMAP_SWITCH': '底图切换',
  'SUBLAYER_CREATE': '创建子图层',
  'LAYOUT_OPEN': '打开布局',
  'LAYOUT_EXPORT': '布局导出',
  'TASK_START': '开始任务',
  'TASK_END': '结束任务',
  'TASK_STEP_COMPLETE': '任务步骤完成',
  'ATTRIBUTE_EDIT': '属性编辑',
  'HYDRO_FILL_SINKS': '水文填洼',
  'HYDRO_FLOW_DIRECTION': '水文流向',
  'HYDRO_FLOW_ACCUMULATION': '水文汇流',
  'HYDRO_STREAM_EXTRACT': '河网提取',
  'HYDRO_WATERSHED_EXTRACT': '集水区划分',
  'PRECIP_INTERPOLATE': '降水插值',
  'ISOLINE_GENERATE': '等值线生成',
};

/** 会话概览区块 */
function buildSession(
  events: DiagnoseEvent[],
  context: SessionContext | null,
  page?: string,
): ReportSession {
  const actionCounts = new Set<string>();
  events.forEach((e) => actionCounts.add(e.action));
  const sessionStartMs = context?.startTime ?? (events.length ? events[0].timestamp : null);
  return {
    sessionId: context?.sessionId ?? events[0]?.sessionId ?? 'unknown',
    userId: context?.userId ?? 'anonymous',
    page: page ?? 'main',
    totalEvents: events.length,
    uniqueActions: actionCounts.size,
    sessionStartMs,
    durationSeconds: sessionStartMs ? Math.max(0, Math.round((Date.now() - sessionStartMs) / 1000)) : 0,
  };
}

/** 维度得分区块 */
function buildDimensionScores(input: AggregatorInput): ReportDimensionScore[] {
  return Object.entries(input.dimensionScores).map(([dimension, score]) => ({
    dimension,
    score,
  }));
}

/** AI 提问得分区块 */
function buildAiScores(input: AggregatorInput): ReportAiScore[] {
  return Object.values(input.aiScores)
    .map((s) => ({
      topic: s.topic,
      totalScore: s.totalScore,
      count: s.count,
      baseScore: s.baseScore,
      lastAt: s.lastAt,
      matchedRuleId: s.matchedRuleId,
    }))
    .sort((a, b) => b.totalScore - a.totalScore);
}

/** 规则触发统计区块：把触发次数与规则元数据（名称/维度）拼合 */
function buildRules(input: AggregatorInput): ReportRuleStat[] {
  const ruleMeta = new Map<string, { name: string; dimension: string }>();
  getPresetRules().forEach((r) => {
    ruleMeta.set(r.ruleId, { name: r.name, dimension: r.teachingDimension });
  });
  return Object.entries(input.ruleTriggerCounts)
    .map(([ruleId, triggerCount]) => {
      const meta = ruleMeta.get(ruleId);
      return {
        ruleId,
        ruleName: meta?.name ?? ruleId,
        dimension: meta?.dimension ?? '',
        triggerCount,
      };
    })
    .sort((a, b) => b.triggerCount - a.triggerCount);
}

/**
 * 递归收集规则条件中所有叶子事件类型（含通配符，如 'LAYER_*'）。
 * 覆盖 event / count / sequence / aggregate.filter / and·or·not 分组。
 */
function collectEventTypes(cond: RuleCondition): string[] {
  const out: string[] = [];
  const walk = (x: RuleCondition): void => {
    if (!x) return;
    switch (x.type) {
      case 'event':
        out.push(x.eventType);
        break;
      case 'count':
        walk(x.condition);
        break;
      case 'sequence':
        x.events.forEach(walk);
        break;
      case 'aggregate':
        if (x.filter) walk(x.filter);
        break;
      case 'and':
      case 'or':
      case 'not':
        (x as ConditionGroup).conditions.forEach(walk);
        break;
      default:
        break;
    }
  };
  walk(cond);
  return out;
}

/** 正则转义 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 通配符匹配：'LAYER_*' → 'LAYER_TOGGLE_VISIBILITY' */
function matchesPattern(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return pattern === value;
  const re = new RegExp('^' + pattern.split('*').map(escapeRegExp).join('.*') + '$');
  return re.test(value);
}

/** 依据规则引擎预设规则，判定某动作关联的教学维度及得分（去重缓存） */
function getActionDimensions(action: string): ReportActionDimension[] {
  const dimMap = new Map<string, { score: number; rules: { ruleId: string; ruleName: string }[] }>();
  getPresetRules().forEach((r) => {
    if (!r.enabled) return;
    const matched = collectEventTypes(r.condition).some((p) => matchesPattern(p, action));
    if (!matched) return;
    const entry = dimMap.get(r.teachingDimension) ?? { score: 0, rules: [] };
    entry.score += r.output?.scoreDelta ?? 0;
    entry.rules.push({ ruleId: r.ruleId, ruleName: r.name });
    dimMap.set(r.teachingDimension, entry);
  });
  return [...dimMap.entries()].map(([dimension, v]) => ({ dimension, score: v.score, rules: v.rules }));
}

const actionDimCache = new Map<string, ReportActionDimension[]>();
function cachedActionDimensions(action: string): ReportActionDimension[] {
  if (!actionDimCache.has(action)) actionDimCache.set(action, getActionDimensions(action));
  return actionDimCache.get(action)!;
}

/** 相邻事件时间差上限（ms）：避免把长时间未操作的空档归咎到单个动作 */
const DWELL_CAP_MS = 60_000;

/**
 * 行为统计区块：按 action 分组频次 + 占比 + 总时长 + 维度分类/得分。
 * 时长归因：优先取事件自带的 duration 参数；否则按「该事件到下一事件的间隔」计为停留时长，长空档截断。
 */
function buildActions(events: DiagnoseEvent[]): ReportActionStat[] {
  const counts: Record<string, number> = {};
  const durations: Record<string, number> = {};
  const sorted = [...events].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  sorted.forEach((e, i) => {
    counts[e.action] = (counts[e.action] ?? 0) + 1;
    let dur: number;
    const explicit = e.parameters?.duration;
    if (typeof explicit === 'number' && explicit > 0) {
      dur = explicit;
    } else if (i + 1 < sorted.length) {
      dur = Math.min(Math.max(0, (sorted[i + 1].timestamp ?? 0) - (e.timestamp ?? 0)), DWELL_CAP_MS);
    } else {
      dur = 0;
    }
    durations[e.action] = (durations[e.action] ?? 0) + dur;
  });

  const total = events.length || 1;
  return Object.keys(counts)
    .map((action) => {
      const dimensions = cachedActionDimensions(action);
      return {
        action,
        count: counts[action],
        ratio: counts[action] / total,
        durationSeconds: Math.round((durations[action] ?? 0) / 1000),
        dimensions,
        totalScore: dimensions.reduce((s, d) => s + d.score, 0),
      };
    })
    .sort((a, b) => b.count - a.count);
}

/** 教学任务区块 */
function buildTasks(input: AggregatorInput): ReportTaskScore[] {
  const activeDefId = input.activeSubTask?.definitionId;
  const rows: ReportTaskScore[] = [];
  input.taskSets.forEach((ts) => {
    ts.subTasks.forEach((st) => {
      const history = input.taskHistories.get(st.id);
      const records = history?.records ?? [];
      const latest = records.length > 0 ? records[records.length - 1] : null;
      const status: ReportTaskScore['status'] =
        st.id === activeDefId ? 'in_progress' : records.length > 0 ? 'completed' : 'pending';
      rows.push({
        taskSetId: ts.id,
        taskSetName: ts.name,
        subTaskId: st.id,
        subTaskName: st.name,
        status,
        totalScore: latest?.score.total ?? null,
        sequential: latest?.score.sequential ?? null,
        free: latest?.score.free ?? null,
        efficiency: latest?.score.efficiency ?? null,
        repeat: latest?.score.repeat ?? null,
        featureUsage: latest?.score.featureUsage ?? null,
        attemptCount: records.length,
        latestCompletedAt: latest?.completedAt ?? null,
      });
    });
  });
  return rows;
}

/**
 * 聚合入口：把 Input 汇总为 DiagnosisReport
 */
export function buildReport(input: AggregatorInput): DiagnosisReport {
  const meta: ReportMeta = {
    version: REPORT_VERSION,
    exportedAt: new Date().toISOString(),
    app: APP_NAME,
    appVersion: '1.0.0',
  };
  return {
    meta,
    session: buildSession(input.events, input.context, input.page),
    dimensionScores: buildDimensionScores(input),
    aiScores: buildAiScores(input),
    rules: buildRules(input),
    actions: buildActions(input.events),
    tasks: buildTasks(input),
    events: input.events,
  };
}