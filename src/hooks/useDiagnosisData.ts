/**
 * useDiagnosisData - 诊断数据全局状态管理
 *
 * 事件与诊断结果在应用启动时即全局订阅事件总线持续累积，
 * 不依赖面板是否打开、也不随面板开关而清空。
 * 会话开始时间取自事件总线（页面加载即初始化），因此实时且非 0。
 */
import { create } from 'zustand';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import type { DiagnoseEvent } from '../types/diagnosis';
import type { DiagnosisResult } from '../types/ruleEngine';

// 最大保留事件 / 结果数（仅防止内存无限增长，不清空历史）
const MAX_EVENTS = 500;
const MAX_RESULTS = 200;

// 状态结构
export interface DiagnosisState {
  // 事件数据
  events: DiagnoseEvent[];
  selectedEventId: string | null;

  // 统计信息
  stats: {
    totalEvents: number;
    uniqueActions: number;
    sessionStart: number | null;
    actionCounts: Record<string, number>;
    timeDistribution: Array<{ time: string; count: number }>;
  };

  // 诊断结果
  diagnosisResults: DiagnosisResult[];

  // 面板状态
  isPanelOpen: boolean;
  isPaused: boolean;
  activeTab: 'events' | 'stats' | 'results' | 'feedback' | 'tasks';
}

// 计算时间分布（按分钟）
function computeTimeDistribution(events: DiagnoseEvent[]): Array<{ time: string; count: number }> {
  const minuteCounts: Record<string, number> = {};

  events.forEach((event) => {
    const date = new Date(event.timestamp);
    const timeKey = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    minuteCounts[timeKey] = (minuteCounts[timeKey] || 0) + 1;
  });

  return Object.entries(minuteCounts)
    .map(([time, count]) => ({ time, count }))
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(-10); // 最多显示最近 10 分钟
}

// 计算各动作计数
function computeActionCounts(events: DiagnoseEvent[]): Record<string, number> {
  const actionCounts: Record<string, number> = {};
  events.forEach((e) => {
    actionCounts[e.action] = (actionCounts[e.action] || 0) + 1;
  });
  return actionCounts;
}

// 会话开始时间：优先取事件总线的会话起始时间（页面加载即初始化，实时非 0）
function getSessionStart(): number | null {
  try {
    return diagnosisBus.getContext().startTime ?? Date.now();
  } catch {
    return Date.now();
  }
}

// 初始统计
function createInitialStats() {
  return {
    totalEvents: 0,
    uniqueActions: 0,
    sessionStart: getSessionStart(),
    actionCounts: {},
    timeDistribution: [],
  };
}

// ============================================================================
// 全局 Store
// ============================================================================

interface DiagnosisStore extends DiagnosisState {
  addEvent: (event: DiagnoseEvent) => void;
  addResult: (result: DiagnosisResult) => void;
  selectEvent: (eventId: string | null) => void;
  togglePanel: () => void;
  setPanelOpen: (open: boolean) => void;
  togglePause: () => void;
  clearEvents: () => void;
  clearResults: () => void;
  setActiveTab: (tab: 'events' | 'stats' | 'results' | 'feedback' | 'tasks') => void;
}

export const useDiagnosisStore = create<DiagnosisStore>()((set, get) => ({
  events: [],
  selectedEventId: null,
  stats: createInitialStats(),
  diagnosisResults: [],
  isPanelOpen: false,
  isPaused: false,
  activeTab: 'events',

  addEvent: (event) => {
    if (get().isPaused) return;

    const events = [event, ...get().events].slice(0, MAX_EVENTS);
    const stats = get().stats;

    set({
      events,
      stats: {
        totalEvents: stats.totalEvents + 1,
        uniqueActions: Object.keys(computeActionCounts(events)).length,
        sessionStart: stats.sessionStart ?? event.timestamp,
        actionCounts: computeActionCounts(events),
        timeDistribution: computeTimeDistribution(events),
      },
    });
  },

  addResult: (result) => {
    set({
      diagnosisResults: [result, ...get().diagnosisResults].slice(0, MAX_RESULTS),
    });
  },

  selectEvent: (eventId) => set({ selectedEventId: eventId }),

  togglePanel: () => set({ isPanelOpen: !get().isPanelOpen }),
  setPanelOpen: (open) => set({ isPanelOpen: open }),
  togglePause: () => set({ isPaused: !get().isPaused }),

  clearEvents: () =>
    set({
      events: [],
      selectedEventId: null,
      stats: createInitialStats(),
      diagnosisResults: [],
    }),

  clearResults: () => set({ diagnosisResults: [] }),

  setActiveTab: (tab) => set({ activeTab: tab }),
}));

// ============================================================================
// 全局订阅初始化（应用启动时执行一次，持续累积，不随面板开关而失效）
// ============================================================================

let initialized = false;

export function initDiagnosisStore(): void {
  if (initialized) return;
  initialized = true;

  // 订阅事件总线：逐条入列，不做丢弃式“防抖”，避免连续操作被吞掉
  diagnosisBus.on((event: DiagnoseEvent) => {
    useDiagnosisStore.getState().addEvent(event);
  });

  // 订阅诊断结果
  diagnosisBus.addResultListener((result: DiagnosisResult) => {
    useDiagnosisStore.getState().addResult(result);
  });
}

// 应用启动即全局订阅（模块加载时执行一次）
initDiagnosisStore();

// ============================================================================
// Hook（兼容原有调用方式）
// ============================================================================

export function useDiagnosisData() {
  const state = useDiagnosisStore();

  return {
    state,
    togglePanel: () => useDiagnosisStore.getState().togglePanel(),
    setPanelOpen: (open: boolean) => useDiagnosisStore.getState().setPanelOpen(open),
    togglePause: () => useDiagnosisStore.getState().togglePause(),
    clearEvents: () => useDiagnosisStore.getState().clearEvents(),
    selectEvent: (eventId: string | null) => useDiagnosisStore.getState().selectEvent(eventId),
    setActiveTab: (tab: 'events' | 'stats' | 'results' | 'feedback' | 'tasks') =>
      useDiagnosisStore.getState().setActiveTab(tab),
    exportData: () => {
      const s = useDiagnosisStore.getState();
      const data = {
        exportedAt: new Date().toISOString(),
        sessionId: s.events[0]?.sessionId || 'unknown',
        eventCount: s.events.length,
        events: s.events,
        stats: s.stats,
        diagnosisResults: s.diagnosisResults,
      };

      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `diagnosis-data-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    },
  };
}

// ============================================================================
// 工具函数
// ============================================================================

// 格式化相对时间
export function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 1000) return '刚刚';
  if (diff < 60000) return `${Math.floor(diff / 1000)}秒前`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;

  return new Date(timestamp).toLocaleString('zh-CN');
}

// 格式化会话时长
export function formatSessionDuration(sessionStart: number | null): string {
  if (!sessionStart) return '0秒';

  const diff = Date.now() - sessionStart;

  if (diff < 60000) return `${Math.floor(diff / 1000)}秒`;
  if (diff < 3600000) {
    const minutes = Math.floor(diff / 60000);
    const seconds = Math.floor((diff % 60000) / 1000);
    return `${minutes}分${seconds}秒`;
  }

  const hours = Math.floor(diff / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  return `${hours}时${minutes}分`;
}

// 获取动作类型的颜色
export function getActionColor(action: string): string {
  const colorMap: Record<string, string> = {
    // 地图操作
    'MAP_CLICK_EXPLORE': '#3B82F6',
    'MAP_ZOOM': '#10B981',
    'MAP_PAN': '#10B981',

    // 图层操作
    'PROJECT_CREATE': '#8B5CF6',
    'PROJECT_DELETE': '#EF4444',
    'LAYER_ADD': '#8B5CF6',
    'LAYER_REMOVE': '#EF4444',
    'LAYER_TOGGLE_VISIBILITY': '#F59E0B',

    // 要素操作
    'FEATURE_ADD': '#06B6D4',
    'FEATURE_UPDATE': '#06B6D4',
    'FEATURE_DELETE': '#EF4444',

    // 绘制操作
    'DRAW_START': '#EC4899',
    'DRAW_COMPLETE': '#EC4899',
    'EDIT_START': '#F97316',
    'EDIT_COMPLETE': '#F97316',
    'DELETE_START': '#DC2626',
    'DELETE_COMPLETE': '#DC2626',

    // 分析操作
    'ANALYSIS_BUFFER': '#14B8A6',
    'ANALYSIS_UNION': '#14B8A6',
    'ANALYSIS_AREA': '#14B8A6',

    // 数据操作
    'DATA_IMPORT': '#6366F1',
    'DATA_EXPORT': '#6366F1',

    // 工具操作
    'TOOL_SELECT': '#A855F7',
  };

  return colorMap[action] || '#6B7280';
}