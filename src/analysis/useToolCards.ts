/**
 * 分析面板共用的「工具卡片槽」Hook
 *
 * 每个工具 key 拥有独立槽位（同页多工具互不串卡）：
 * 执行成功后 pushCard、失败时 pushFailure，同时写入统一历史；
 * 挂载时恢复各工具最近一次结果，并响应「定位到该工具」的聚焦请求。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalysisFailureModel,
  AnalysisResultCardModel,
  AnalysisToolKey,
} from './analysisGuides';
import {
  ANALYSIS_TOOL_PAGE,
  analysisResultStore,
  makeAnalysisRecordId,
  makeCardSummary,
  makeFailureSummary,
  type AnalysisRecord,
} from './analysisResultStore';
import { useAppSettings } from '../ui/appSettings';

export interface ToolCardSlot {
  recordId: string;
  /** 对应分析完成时间，用于判断是否属于本次开启结果卡后的新批次 */
  createdAt: number;
  card?: AnalysisResultCardModel;
  failure?: AnalysisFailureModel;
  collapsed: boolean;
  closed: boolean;
  summary: string;
  title: string;
}

export interface ToolCardMeta {
  /** 数据来源图层名 */
  layerName?: string;
  durationMs?: number;
  /** 参数摘要（默认取卡片 params） */
  params?: Array<{ label: string; value: string }>;
  /** 方法摘要（默认取卡片 method） */
  method?: string;
}

function toSlot(record: AnalysisRecord): ToolCardSlot {
  return {
    recordId: record.id,
    createdAt: record.createdAt,
    card: record.card,
    failure: record.failure,
    collapsed: false,
    closed: false,
    summary: record.summary,
    title: record.title,
  };
}

function buildSuccessRecord(
  model: AnalysisResultCardModel,
  meta: ToolCardMeta,
): AnalysisRecord {
  return {
    id: makeAnalysisRecordId(model.tool),
    tool: model.tool,
    toolPage: ANALYSIS_TOOL_PAGE[model.tool],
    status: 'success',
    createdAt: Date.now(),
    durationMs: Math.max(0, Math.round(meta.durationMs ?? 0)),
    layerName: meta.layerName ?? '—',
    title: model.title,
    summary: makeCardSummary(model),
    method: meta.method ?? model.method,
    params: meta.params ?? model.params,
    metrics: model.metrics,
    card: model,
  };
}

function buildFailureRecord(
  failure: AnalysisFailureModel,
  meta: ToolCardMeta,
): AnalysisRecord {
  return {
    id: makeAnalysisRecordId(failure.tool),
    tool: failure.tool,
    toolPage: ANALYSIS_TOOL_PAGE[failure.tool],
    status: 'failure',
    createdAt: Date.now(),
    durationMs: Math.max(0, Math.round(meta.durationMs ?? 0)),
    layerName: meta.layerName ?? '—',
    title: failure.title,
    summary: makeFailureSummary(failure),
    method: meta.method ?? '',
    params: meta.params ?? [],
    metrics: [],
    reason: failure.reason,
    fixes: failure.fixes,
    detail: failure.detail,
    failure,
  };
}

export interface UseToolCardsResult {
  slots: Partial<Record<AnalysisToolKey, ToolCardSlot>>;
  pushCard: (model: AnalysisResultCardModel, meta?: ToolCardMeta) => AnalysisRecord;
  pushFailure: (
    tool: AnalysisToolKey,
    title: string,
    reason: string,
    fixes: string[],
    detail?: string,
    meta?: ToolCardMeta,
  ) => AnalysisRecord;
  updateSlot: (tool: AnalysisToolKey, patch: Partial<ToolCardSlot>) => void;
}

export function useToolCards(
  tools: AnalysisToolKey[],
  options?: {
    /** 定位到该工具时的额外动作（如切到面板内部对应的子工具页） */
    onRestore?: (record: AnalysisRecord) => void;
  },
): UseToolCardsResult {
  const [slots, setSlots] = useState<Partial<Record<AnalysisToolKey, ToolCardSlot>>>({});
  const toolsKey = tools.join('|');
  const onRestoreRef = useRef(options?.onRestore);
  onRestoreRef.current = options?.onRestore;
  const { settings } = useAppSettings();
  const cardsEnabledRef = useRef(settings.analysisResultCardsEnabled);
  const enabledAtRef = useRef(settings.analysisCardsEnabledAt);
  cardsEnabledRef.current = settings.analysisResultCardsEnabled;
  enabledAtRef.current = settings.analysisCardsEnabledAt;

  const shouldShowRecord = useCallback((record: AnalysisRecord) => {
    const enabledAt = enabledAtRef.current;
    return (
      cardsEnabledRef.current &&
      enabledAt > 0 &&
      record.createdAt >= enabledAt &&
      (!!record.card || !!record.failure)
    );
  }, []);

  const pushCard = useCallback((model: AnalysisResultCardModel, meta: ToolCardMeta = {}) => {
    const record = buildSuccessRecord(model, meta);
    analysisResultStore.add(record);
    if (shouldShowRecord(record)) {
      setSlots((prev) => ({ ...prev, [model.tool]: toSlot(record) }));
    }
    return record;
  }, [shouldShowRecord]);

  const pushFailure = useCallback(
    (
      tool: AnalysisToolKey,
      title: string,
      reason: string,
      fixes: string[],
      detail?: string,
      meta: ToolCardMeta = {},
    ) => {
      const failure: AnalysisFailureModel = { tool, title, reason, fixes, detail };
      const record = buildFailureRecord(failure, meta);
      analysisResultStore.add(record);
      if (shouldShowRecord(record)) {
        setSlots((prev) => ({ ...prev, [tool]: toSlot(record) }));
      }
      return record;
    },
    [shouldShowRecord],
  );

  const updateSlot = useCallback((tool: AnalysisToolKey, patch: Partial<ToolCardSlot>) => {
    setSlots((prev) => {
      const cur = prev[tool];
      if (!cur) return prev;
      return { ...prev, [tool]: { ...cur, ...patch } };
    });
  }, []);

  // 挂载/工具集合变化时，只恢复本次开启之后的新结果；默认关闭时不加载历史卡。
  useEffect(() => {
    if (!settings.analysisResultCardsEnabled) return;
    setSlots((prev) => {
      const next = { ...prev };
      for (const tool of toolsKey.split('|') as AnalysisToolKey[]) {
        if (next[tool]) continue;
        const record = analysisResultStore.getLatestByTool(tool);
        if (record && shouldShowRecord(record)) next[tool] = toSlot(record);
      }
      return next;
    });
  }, [toolsKey, shouldShowRecord, settings.analysisCardsEnabledAt, settings.analysisResultCardsEnabled]);

  // 开关变化立即清空旧卡；重新开启后也不恢复开启前的结果。
  useEffect(() => {
    setSlots((prev) => {
      if (!settings.analysisResultCardsEnabled) return {};
      const next: Partial<Record<AnalysisToolKey, ToolCardSlot>> = {};
      for (const [tool, slot] of Object.entries(prev) as [AnalysisToolKey, ToolCardSlot | undefined][]) {
        if (slot && slot.createdAt >= settings.analysisCardsEnabledAt) next[tool] = slot;
      }
      return next;
    });
  }, [settings.analysisResultCardsEnabled, settings.analysisCardsEnabledAt, shouldShowRecord]);

  // 响应「定位到该工具」：只由拥有该工具的页面消费，避免多面板抢占
  useEffect(() => {
    const tryFocus = () => {
      const id = analysisResultStore.peekFocus();
      if (!id) return;
      const record = analysisResultStore.getById(id);
      if (!record || !toolsKey.split('|').includes(record.tool)) return;
      onRestoreRef.current?.(record);
      if (shouldShowRecord(record)) {
        setSlots((prev) => ({ ...prev, [record.tool]: toSlot(record) }));
      }
      analysisResultStore.clearFocus(id);
    };
    tryFocus();
    return analysisResultStore.subscribe(tryFocus);
  }, [toolsKey, shouldShowRecord]);

  return { slots, pushCard, pushFailure, updateSlot };
}
