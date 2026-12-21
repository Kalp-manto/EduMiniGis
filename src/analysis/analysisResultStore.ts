/**
 * 空间分析结果历史存储
 *
 * 结果卡 / 失败卡每次执行后写入一条记录（localStorage 持久化）：
 * 同样的记录 id 只保留一条，最多 200 条，超出按时间淘汰最旧；
 * 「学习系统」的「结果分析」页签与「定位到该工具」都从这里读取。
 */
import type {
  AnalysisFailureModel,
  AnalysisResultCardModel,
  AnalysisToolKey,
  ResultCardMetric,
} from './analysisGuides';
import type { ParamSnapshotEntry } from './paramSpecs';
import type { Expect, Covers } from '../types/staticAssert';
import { diagnosisBus } from '../utils/diagnosisEventBus';

/** 分析面板内的工具页 key（卡片作用域按此判断，不使用“全局最新一条”） */
export type AnalysisToolPage =
  | 'geometry'
  | 'buffer'
  | 'transform'
  | 'georef'
  | 'interpolation'
  | 'contour'
  | 'raster'
  | 'measure'
  | 'dem'
  | 'terrain'
  | 'precipitation'
  | 'plant'
  | 'hydrology'
  | 'disaster';

/** 分析工具 → 它产生卡片的那个工具页 */
export const ANALYSIS_TOOL_PAGE: Record<AnalysisToolKey, AnalysisToolPage> = {
  idw: 'interpolation',
  tin: 'interpolation',
  contour: 'contour',
  buffer: 'buffer',
  'project-check': 'transform',
  reproject: 'transform',
  georef: 'georef',
  raster: 'raster',
  'dem-render': 'dem',
  'dem-contour': 'dem',
  'dem-profile': 'dem',
  slope: 'terrain',
  aspect: 'terrain',
  'precip-idw': 'precipitation',
  'precip-isoline': 'precipitation',
  'plant-factors': 'plant',
  'plant-zoning': 'plant',
  'raster-reclass': 'raster',
  'raster-grade': 'raster',
  'raster-overlay': 'raster',
  'raster-mask': 'raster',
  'raster-clip': 'raster',
  'raster-resample': 'raster',
  'zonal-stats': 'raster',
  'hydro-fill': 'hydrology',
  'hydro-flowdir': 'hydrology',
  'hydro-flowacc': 'hydrology',
  'hydro-stream': 'hydrology',
  'hydro-watershed': 'hydrology',
  'hydro-stream2feature': 'hydrology',
  'hydro-hand': 'hydrology',
  'hydro-inundation': 'hydrology',
  'flood-hydrology': 'disaster',
  'flood-hand': 'disaster',
  'flood-inundation': 'disaster',
  'flood-depth-class': 'disaster',
  'flood-risk-zoning': 'disaster',
};

/**
 * 工具页 → 右侧面板 id（「定位到该工具」时 App 据此打开独立面板）；
 * analysis / transform / disaster 是三个并列的一级入口。
 */
export const ANALYSIS_PAGE_PANEL: Record<
  AnalysisToolPage,
  'analysis' | 'transform' | 'disaster' | 'dem' | 'terrain' | 'precipitation' | 'raster' | 'plant' | 'hydrology'
> = {
  geometry: 'analysis',
  buffer: 'analysis',
  transform: 'transform',
  georef: 'transform',
  interpolation: 'analysis',
  contour: 'analysis',
  raster: 'raster',
  measure: 'analysis',
  dem: 'dem',
  terrain: 'terrain',
  precipitation: 'precipitation',
  plant: 'plant',
  hydrology: 'hydrology',
  disaster: 'disaster',
};

/** 卡片摘要里用的短名（工具名 · 结论 · 状态） */
export const ANALYSIS_TOOL_SHORT: Record<AnalysisToolKey, string> = {
  idw: 'IDW 插值',
  tin: 'TIN 三角网',
  contour: '等值线',
  buffer: '缓冲',
  'project-check': '投影校验',
  reproject: '重投影',
  georef: '配准',
  raster: '栅格处理',
  'dem-render': 'DEM 渲染',
  'dem-contour': '等高线',
  'dem-profile': '地形剖面',
  slope: '坡度',
  aspect: '坡向',
  'precip-idw': '降水插值',
  'precip-isoline': '等降水量线',
  'plant-factors': '生态因子',
  'plant-zoning': '适宜性区划',
  'raster-reclass': '重分类',
  'raster-grade': '栅格分级',
  'raster-overlay': '加权叠加',
  'raster-mask': '栅格掩膜',
  'raster-clip': '栅格裁剪',
  'raster-resample': '重采样',
  'zonal-stats': '栅格分区统计',
  'hydro-fill': '填洼',
  'hydro-flowdir': '流向',
  'hydro-flowacc': '汇流累积',
  'hydro-stream': '河网提取',
  'hydro-watershed': '集水区',
  'hydro-stream2feature': '河网转矢量',
  'hydro-hand': 'HAND 距河高差',
  'hydro-inundation': '淹没模拟',
  'flood-hydrology': '洪水-水文预处理',
  'flood-hand': '洪水-HAND',
  'flood-inundation': '洪水-淹没模拟',
  'flood-depth-class': '洪水-深度分级',
  'flood-risk-zoning': '洪水-风险区划',
};

/**
 * 编译期完备性自检（不产生运行时代码）：结果卡的两张映射表必须覆盖全部工具 key。
 * 新增工具时漏补任一张，tsc 会在这里与对应 Record 处同时报错。
 */
export type AnalysisToolMapCheck = [
  Expect<Covers<AnalysisToolKey, keyof typeof ANALYSIS_TOOL_PAGE>>,
  Expect<Covers<AnalysisToolKey, keyof typeof ANALYSIS_TOOL_SHORT>>,
  Expect<Covers<keyof typeof ANALYSIS_TOOL_PAGE, AnalysisToolKey>>,
  Expect<Covers<keyof typeof ANALYSIS_TOOL_SHORT, AnalysisToolKey>>,
];

export const ANALYSIS_PAGE_LABEL: Record<AnalysisToolPage, string> = {
  geometry: '几何',
  buffer: '缓冲',
  transform: '变换 / 投影',
  georef: '配准',
  interpolation: '插值',
  contour: '等值线',
  raster: '栅格',
  measure: '量算',
  dem: 'DEM 与地形',
  terrain: '坡度坡向',
  precipitation: '降水分析',
  plant: '植物生态',
  hydrology: '水文分析',
  disaster: '灾害评估',
};

export type AnalysisRecordStatus = 'success' | 'failure';

export interface AnalysisRecord {
  id: string;
  tool: AnalysisToolKey;
  toolPage: AnalysisToolPage;
  status: AnalysisRecordStatus;
  createdAt: number;
  durationMs: number;
  /** 数据来源图层名 */
  layerName: string;
  title: string;
  /** 折叠后的一行摘要：工具名 · 状态 · 关键结论 */
  summary: string;
  /** 分析参数摘要 */
  method: string;
  params: Array<{ label: string; value: string }>;
  metrics: ResultCardMetric[];
  /** 失败原因 / 修复建议 */
  reason?: string;
  fixes?: string[];
  detail?: string;
  /** 完整卡片模型，供「定位到该工具」恢复原卡 */
  card?: AnalysisResultCardModel;
  failure?: AnalysisFailureModel;
  /** 任务链来源（可选）：用于历史回溯到所属链与步骤 */
  chainId?: string;
  stepId?: string;
  /** 本次执行参数快照（含默认值来源），用于「按同样参数重跑」 */
  paramsSnapshot?: ParamSnapshotEntry[];
  /** 方法标识（如 buffer / idw），重跑时定位工具分支 */
  methodKey?: string;
}

const STORAGE_KEY = 'analysis_results_v1';
export const MAX_ANALYSIS_RECORDS = 200;

const KEY_METRIC_PATTERNS: Array<{ re: RegExp; short: string }> = [
  { re: /LOO RMSE/i, short: 'RMSE' },
  { re: /淹没面积/, short: '淹没面积' },
  { re: /风险区面积/, short: '风险区面积' },
  { re: /最大水深/, short: '最大水深' },
  { re: /投影平面面积/, short: '面积' },
  { re: /平均坡度/, short: '平均坡度' },
  { re: /主导坡向/, short: '主导坡向' },
  { re: /等高线条数/, short: '等高线' },
  { re: /等高距/, short: '等高距' },
  { re: /集水区数/, short: '集水区' },
  { re: /盆域数量/, short: '集水区' },
  { re: /河段要素数|河段数/, short: '河段' },
  { re: /填洼像元/, short: '填洼像元' },
  { re: /三角形数/, short: '三角形' },
  { re: /网格尺寸|网格与像元/, short: '网格' },
  { re: /级数/, short: '级数' },
  { re: /保留像元/, short: '保留像元' },
  { re: /输出尺寸/, short: '尺寸' },
  { re: /各类面积占比/, short: '占比' },
  { re: /参与因子/, short: '参与因子' },
  { re: /有效像元占比/, short: '有效占比' },
  { re: /高程区间/, short: '高程' },
  { re: /宽 × 高/, short: '宽高' },
  { re: /输出要素/, short: '要素' },
  { re: /值域/, short: '值域' },
];

/** 耗时类指标有独立的展示位，不能再被选成摘要里的关键指标（否则「耗时」出现两次） */
const TIME_METRIC = /^(总)?耗时$|^用时$|^生成耗时$/;

/** 取结果卡里最有代表性的一条指标（用于折叠摘要） */
export function keyMetricOf(metrics: ResultCardMetric[]): ResultCardMetric | undefined {
  const usable = metrics.filter((m) => !TIME_METRIC.test(m.label));
  for (const { re } of KEY_METRIC_PATTERNS) {
    const hit = usable.find((m) => re.test(m.label));
    if (hit) return hit;
  }
  return usable[0];
}

function keyMetricText(metric: ResultCardMetric | undefined): string {
  if (!metric) return '';
  const short = KEY_METRIC_PATTERNS.find((p) => p.re.test(metric.label))?.short ?? metric.label;
  return `${short} ${metric.value}`.trim();
}

/** 结果卡摘要：IDW 插值 · 成功 · RMSE 409.00 mm */
export function makeCardSummary(card: AnalysisResultCardModel): string {
  const short = ANALYSIS_TOOL_SHORT[card.tool];
  const key = keyMetricText(keyMetricOf(card.metrics));
  return `${short} · 成功${key ? ` · ${key}` : ''}`;
}

function shortReason(reason: string): string {
  const cleaned = reason.replace(/\s+/g, ' ').trim();
  const cut = cleaned.split(/[：:，,。；;]/)[0] ?? cleaned;
  return cut.length > 22 ? `${cut.slice(0, 21)}…` : cut;
}

/** 失败卡摘要：缓冲 · 失败 · 距离无效 */
export function makeFailureSummary(failure: AnalysisFailureModel): string {
  return `${ANALYSIS_TOOL_SHORT[failure.tool]} · 失败 · ${shortReason(failure.reason)}`;
}

export function makeAnalysisRecordId(tool: AnalysisToolKey): string {
  return `${tool}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 耗时展示：<1s 用毫秒，其余保留一位小数秒 */
export function formatAnalysisDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function load(): AnalysisRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed
      .filter((item): item is AnalysisRecord => !!item && typeof item.id === 'string' && typeof item.createdAt === 'number')
      .sort((a, b) => b.createdAt - a.createdAt)
      // 按 id 去重：多标签页/重复渲染写入时只保留最新一条
      .filter((record) => {
        if (seen.has(record.id)) return false;
        seen.add(record.id);
        return true;
      })
      .slice(0, MAX_ANALYSIS_RECORDS);
  } catch {
    return [];
  }
}

interface StoreSnapshot {
  records: AnalysisRecord[];
  /** 「定位到该工具」的待处理记录；AnalysisPanel 挂载或订阅时消费 */
  focusId: string | null;
  /** 「按同样参数重跑」的待处理记录 */
  replayId: string | null;
  version: number;
}

class AnalysisResultStore {
  private snapshot: StoreSnapshot = { records: load(), focusId: null, replayId: null, version: 0 };
  private listeners: Set<() => void> = new Set();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot.records));
    } catch (error) {
      console.warn('[analysisResultStore] 历史持久化失败:', error);
    }
  }

  /** 新 → 旧 */
  getRecords(): AnalysisRecord[] {
    return this.snapshot.records;
  }

  getById(id: string): AnalysisRecord | null {
    return this.snapshot.records.find((r) => r.id === id) ?? null;
  }

  /** 某工具页最近一条仍可恢复的卡片记录 */
  latestForPage(page: AnalysisToolPage): AnalysisRecord | null {
    return this.snapshot.records.find((r) => r.toolPage === page && (r.card || r.failure)) ?? null;
  }

  getLatestByTool(tool: AnalysisToolKey): AnalysisRecord | null {
    return this.snapshot.records.find((r) => r.tool === tool) ?? null;
  }

  /** 写入一条记录：同 id 覆盖，其余按时间倒序并截断到上限 */
  add(record: AnalysisRecord): void {
    const next = [record, ...this.snapshot.records.filter((r) => r.id !== record.id)]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_ANALYSIS_RECORDS);
    this.snapshot = { ...this.snapshot, records: next, version: this.snapshot.version + 1 };
    this.persist();
    this.notify();
    reportBehavior(record);
  }

  clear(): void {
    this.snapshot = { ...this.snapshot, records: [], version: this.snapshot.version + 1 };
    this.persist();
    this.notify();
  }

  /** 请求把某条历史记录恢复到对应工具页 */
  requestFocus(id: string): void {
    this.snapshot = { ...this.snapshot, focusId: id, version: this.snapshot.version + 1 };
    this.notify();
  }

  /** 查看待定位 id，不清理：让“真正拥有该工具的页面”自行消费，避免多面板抢占 */
  peekFocus(): string | null {
    return this.snapshot.focusId;
  }

  /** 仅当 id 匹配时清理，防止误清其他页面正在处理的定位请求 */
  clearFocus(id?: string): void {
    if (!this.snapshot.focusId) return;
    if (id && this.snapshot.focusId !== id) return;
    this.snapshot = { ...this.snapshot, focusId: null };
  }

  /** 取出并清空待定位 id（不触发通知，避免循环） */
  consumeFocus(): string | null {
    const id = this.snapshot.focusId;
    if (id) this.snapshot = { ...this.snapshot, focusId: null };
    return id;
  }

  /** 请求按某条历史记录的参数重跑 */
  requestReplay(id: string): void {
    this.snapshot = { ...this.snapshot, replayId: id, version: this.snapshot.version + 1 };
    this.notify();
  }

  peekReplay(): string | null {
    return this.snapshot.replayId;
  }

  clearReplay(id?: string): void {
    if (!this.snapshot.replayId) return;
    if (id && this.snapshot.replayId !== id) return;
    this.snapshot = { ...this.snapshot, replayId: null };
  }
}

/** 上一次执行摘要：用于判定参数改动、重试与错误恢复（仅内存，不落盘） */
const lastRunByTool = new Map<AnalysisToolKey, { status: AnalysisRecordStatus; signature: string }>();

/** 参数签名：只用于本地比较，不上报具体值 */
function signatureOf(record: AnalysisRecord): string {
  const snapshot = record.paramsSnapshot?.map((p) => `${p.key}=${p.value}`).join('|') ?? '';
  const params = record.params.map((p) => `${p.label}=${p.value}`).join('|');
  return snapshot || params;
}

function changedKeyCount(prevSig: string, nextSig: string): number {
  const toSet = (sig: string) => new Set(sig.split('|').filter(Boolean));
  const prev = toSet(prevSig);
  const next = toSet(nextSig);
  let changed = 0;
  next.forEach((item) => {
    if (!prev.has(item)) changed++;
  });
  prev.forEach((item) => {
    if (!next.has(item)) changed++;
  });
  return changed;
}

/**
 * 分析工具过程事件：所有工具（包括情景任务链里执行的工具）都经 add() 统一记录，
 * 因此这里一处接入即可覆盖 36 个工具；只记工具/状态/耗时与参数改动条数，不记参数原文。
 */
function reportBehavior(record: AnalysisRecord): void {
  const prev = lastRunByTool.get(record.tool);
  const signature = signatureOf(record);

  diagnosisBus.emit({
    projectId: '',
    action: 'ANALYSIS_TOOL_RESULT',
    target: `tool_${record.tool}`,
    parameters: {
      tool: record.tool,
      status: record.status,
      durationMs: record.durationMs,
      chainId: record.chainId ?? '',
      stepId: record.stepId ?? '',
    },
    metadata: { source: 'system', duration: record.durationMs },
  });

  // 常规层：一次功能执行（只加发射，不参与任何计算，也不改记录字段）
  // 深度：失败→重试成功=3；改参后再成功=2；单次成功=1；失败=0
  const featureDepth =
    record.status === 'success'
      ? prev?.status === 'failure'
        ? 3
        : prev && prev.signature !== signature
          ? 2
          : 1
      : 0;
  diagnosisBus.emitFeatureRun({
    feature: record.tool,
    outcome: record.status === 'success' ? 'success' : 'failure',
    durationMs: record.durationMs,
    depth: featureDepth,
  });

  if (prev) {
    if (prev.signature !== signature) {
      diagnosisBus.emit({
        projectId: '',
        action: 'ANALYSIS_PARAM_CHANGE',
        target: `tool_${record.tool}`,
        parameters: { tool: record.tool, changedKeys: changedKeyCount(prev.signature, signature) },
        metadata: { source: 'user' },
      });
    }
    if (prev.status === 'failure') {
      diagnosisBus.emit({
        projectId: '',
        action: 'ANALYSIS_RUN_RETRY',
        target: `tool_${record.tool}`,
        parameters: { tool: record.tool },
        metadata: { source: 'user' },
      });
      if (record.status === 'success') {
        diagnosisBus.emit({
          projectId: '',
          action: 'ANALYSIS_ERROR_RECOVERED',
          target: `tool_${record.tool}`,
          parameters: { tool: record.tool },
          metadata: { source: 'system' },
        });
      }
    }
  }

  lastRunByTool.set(record.tool, { status: record.status, signature });
}

export const analysisResultStore = new AnalysisResultStore();
