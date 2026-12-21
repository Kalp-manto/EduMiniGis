/**
 * 情景案例·共享快照存储（模块级单例，避免组件级 useAppStore 的隔离问题）
 *
 * 供“任务数据”面板展示情景案例分析：useCaseStudy 在状态变化时写入最新进度，
 * SimpleDiagnosisPanel 通过 subscribe 订阅并渲染。所有字段均为可序列化快照。
 */
export type CaseRunSnapshot = {
  /** 案例是否处于运行中（含封面/进行/结局） */
  active: boolean;
  /** 是否已完成（有结尾） */
  completed: boolean;
  /** 当前案例标识与名称（供「情景评价」区分配置） */
  caseSlug: string | null;
  caseName: string | null;
  /** 当前幕 id / 名称 */
  currentActId: string | null;
  currentActName: string | null;
  /** 总体进度 0~100 */
  progressPct: number;
  /** 已完成幕 id 列表 */
  completedActIds: string[];
  /** 全案例已达成的门禁目标 id（供小山感叹号按前置顺序解锁） */
  metGoalIds: string[];
  /** 坐标校验交互 */
  coordAttempts: number;
  coordSolved: boolean;
  /** 时间戳 */
  startedAt: number | null;
  finishedAt: number | null;
};

const EMPTY: CaseRunSnapshot = {
  active: false,
  completed: false,
  caseSlug: null,
  caseName: null,
  currentActId: null,
  currentActName: null,
  progressPct: 0,
  completedActIds: [],
  metGoalIds: [],
  coordAttempts: 0,
  coordSolved: false,
  startedAt: null,
  finishedAt: null,
};

class CaseStudyStore {
  private snapshot: CaseRunSnapshot = { ...EMPTY };
  private listeners: Set<() => void> = new Set();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  getSnapshot(): CaseRunSnapshot {
    return { ...this.snapshot };
  }

  update(patch: Partial<CaseRunSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.notify();
  }

  reset(): void {
    this.snapshot = { ...EMPTY };
    this.notify();
  }
}

/** 全局单例 */
export const caseStudyStore = new CaseStudyStore();