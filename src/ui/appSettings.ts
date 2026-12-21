/**
 * 界面偏好设置（与皮肤主题分离）
 *
 * 负责持久化以下「非业务」设置：
 * - AI 助手悬浮泡是否显示（默认关闭，助手入口固定在底部状态栏）
 * - 顶部菜单中可隐藏功能的启用状态（教学任务 / 3D 地球 / 标尺 / 模型编辑器）
 * - 主地图缩放是否吸附到整级（默认关闭，关闭时也不显示缩放等级）
 * - 分析面板结果卡是否显示（默认关闭；不影响学习诊断的历史结果）
 * - 情景任务按键指引（默认开启；关闭后隐藏每幕指引按钮并停止遮罩）
 *
 * 存储键：`minigis.appSettings`。读写失败（隐私模式等）时静默降级为默认值，
 * 不参与窗口开关、层级或地图渲染逻辑。
 */
import { useSyncExternalStore } from 'react';

export type AppFeatureKey = 'teachingTask' | 'globe' | 'ruler' | 'modelEditor';

export interface AppSettings {
  /** AI 助手悬浮泡；关闭时仅保留底部状态栏入口 */
  bubbleEnabled: boolean;
  /** 主地图缩放吸附：开启时滚轮吸附到整级并显示缩放等级 */
  zoomSnapEnabled: boolean;
  /** 分析面板内的结果/失败卡；关闭时分析结果仍写入学习诊断历史 */
  analysisResultCardsEnabled: boolean;
  /** 情景任务每幕的按键指引；默认开启，关闭后不显示按钮和遮罩 */
  caseGuideEnabled: boolean;
  /**
   * 最近一次“从关闭切换到开启”的时间。
   * 面板只展示不早于该时间的新结果，避免开启后回放旧操作卡片。
   */
  analysisCardsEnabledAt: number;
  /** 顶部菜单/地图功能的启用状态 */
  features: Record<AppFeatureKey, boolean>;
}

const STORAGE_KEY = 'minigis.appSettings';

const DEFAULT_SETTINGS: AppSettings = {
  bubbleEnabled: false,
  zoomSnapEnabled: false,
  analysisResultCardsEnabled: false,
  caseGuideEnabled: true,
  analysisCardsEnabledAt: 0,
  features: { teachingTask: true, globe: true, ruler: true, modelEditor: false },
};

let current: AppSettings | null = null;
const listeners = new Set<() => void>();

function normalize(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
  const obj = raw as Record<string, unknown>;
  const rawFeatures = (obj.features && typeof obj.features === 'object' ? obj.features : {}) as Record<string, unknown>;
  const readBool = (value: unknown, fallback: boolean): boolean =>
    typeof value === 'boolean' ? value : fallback;
  const analysisResultCardsEnabled = readBool(
    obj.analysisResultCardsEnabled,
    DEFAULT_SETTINGS.analysisResultCardsEnabled,
  );
  const storedEnabledAt =
    typeof obj.analysisCardsEnabledAt === 'number' && Number.isFinite(obj.analysisCardsEnabledAt)
      ? obj.analysisCardsEnabledAt
      : 0;
  return {
    bubbleEnabled: readBool(obj.bubbleEnabled, DEFAULT_SETTINGS.bubbleEnabled),
    zoomSnapEnabled: readBool(obj.zoomSnapEnabled, DEFAULT_SETTINGS.zoomSnapEnabled),
    // 旧配置没有该字段：按默认关闭处理，不恢复历史结果卡。
    analysisResultCardsEnabled,
    caseGuideEnabled: readBool(obj.caseGuideEnabled, DEFAULT_SETTINGS.caseGuideEnabled),
    // 兼容早期测试配置：若已开启但没有时间点，以本次读取作为新批次起点。
    analysisCardsEnabledAt: analysisResultCardsEnabled
      ? (storedEnabledAt > 0 ? storedEnabledAt : Date.now())
      : storedEnabledAt,
    features: {
      teachingTask: readBool(rawFeatures.teachingTask, DEFAULT_SETTINGS.features.teachingTask),
      globe: readBool(rawFeatures.globe, DEFAULT_SETTINGS.features.globe),
      ruler: readBool(rawFeatures.ruler, DEFAULT_SETTINGS.features.ruler),
      modelEditor: readBool(rawFeatures.modelEditor, DEFAULT_SETTINGS.features.modelEditor),
    },
  };
}

function readStored(): AppSettings {
  try {
    if (typeof window === 'undefined') return DEFAULT_SETTINGS;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function getSnapshot(): AppSettings {
  if (current === null) current = readStored();
  return current;
}

function persist(next: AppSettings): void {
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式等场景忽略持久化失败 */
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setBubbleEnabled(enabled: boolean): void {
  persist({ ...getSnapshot(), bubbleEnabled: enabled });
}

export function setZoomSnapEnabled(enabled: boolean): void {
  persist({ ...getSnapshot(), zoomSnapEnabled: enabled });
}

export function setAnalysisResultCardsEnabled(enabled: boolean): void {
  const s = getSnapshot();
  if (enabled === s.analysisResultCardsEnabled) return;
  persist({
    ...s,
    analysisResultCardsEnabled: enabled,
    // 每次重新开启都开启一个全新的结果批次；旧分析记录仍保留给学习诊断。
    analysisCardsEnabledAt: enabled ? Date.now() : s.analysisCardsEnabledAt,
  });
}

export function setCaseGuideEnabled(enabled: boolean): void {
  persist({ ...getSnapshot(), caseGuideEnabled: enabled });
}

export function setFeatureEnabled(key: AppFeatureKey, enabled: boolean): void {
  const s = getSnapshot();
  persist({ ...s, features: { ...s.features, [key]: enabled } });
}

/** 组件内订阅设置；所有实例共享同一个外部 store */
export function useAppSettings() {
  const settings = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_SETTINGS);
  return {
    settings,
    setBubbleEnabled,
    setZoomSnapEnabled,
    setAnalysisResultCardsEnabled,
    setCaseGuideEnabled,
    setFeatureEnabled,
  };
}
