/**
 * 「学习系统 → 结果分析」页签
 *
 * 按时间倒序展示分析工具写入的结果卡 / 失败卡历史（纵向时间轴 + 按日分组），
 * 支持工具/状态筛选、关键词搜索、统计、导出（JSON/CSV）与清空；
 * 每条可展开详情并「定位到该工具」或「打开指南第 13 章」。
 */
import { useEffect, useMemo, useState } from 'react';
import { ThemedIcon } from '../../ui/FlatIcon';
import {
  ANALYSIS_CATEGORY_LABEL,
  ANALYSIS_GUIDES,
  ANALYSIS_TOOL_CATEGORY,
  SPATIAL_GUIDE_CHAPTER_ID,
  type AnalysisToolCategory,
  type AnalysisToolKey,
} from '../../analysis/analysisGuides';
import {
  ANALYSIS_PAGE_LABEL,
  ANALYSIS_TOOL_SHORT,
  analysisResultStore,
  formatAnalysisDuration,
  keyMetricOf,
  MAX_ANALYSIS_RECORDS,
  type AnalysisRecord,
  type AnalysisRecordStatus,
} from '../../analysis/analysisResultStore';
import { getChainTemplate } from '../../chain/chains';
import { useChainStore } from '../../chain/chainStore';
import { useWorkflowStore } from '../../chain/workflowStore';
import { loadAll } from '../../chain/graph/persist';
import type { ChainId } from '../../chain/types';
import './analysisHistory.css';

interface AnalysisHistoryPanelProps {
  /** 定位到对应工具页并恢复该卡（由 App 打开分析面板并请求聚焦） */
  onLocateRecord?: (recordId: string) => void;
  /** 按该条记录保存的参数快照重跑（缓冲 / IDW） */
  onReplayRecord?: (recordId: string) => void;
  /** 空态“去分析面板跑一次 IDW” */
  onOpenAnalysis?: () => void;
  onOpenGuide?: (chapterId: string) => void;
}

const ALL_TOOL_KEYS = Object.keys(ANALYSIS_TOOL_SHORT) as AnalysisToolKey[];

const CATEGORY_FILTERS: Array<{ value: 'all' | AnalysisToolCategory; label: string }> = [
  { value: 'all', label: '全部分类' },
  ...(Object.keys(ANALYSIS_CATEGORY_LABEL) as AnalysisToolCategory[]).map((key) => ({
    value: key,
    label: ANALYSIS_CATEGORY_LABEL[key],
  })),
];

const TOOL_FILTERS: Array<{ value: 'all' | AnalysisToolKey; label: string }> = [
  { value: 'all', label: '全部工具' },
  ...ALL_TOOL_KEYS.map((key) => ({ value: key, label: ANALYSIS_TOOL_SHORT[key] })),
];

const STATUS_FILTERS: Array<{ value: 'all' | AnalysisRecordStatus; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'success', label: '仅成功' },
  { value: 'failure', label: '仅失败' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dayLabel(ts: number, now: Date): string {
  const d = new Date(ts);
  const today = dayKey(now.getTime());
  const yesterday = dayKey(now.getTime() - 86400000);
  const key = dayKey(ts);
  if (key === today) return '今天';
  if (key === yesterday) return '昨天';
  const md = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()} 年 ${md}`;
}

function timeLabel(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function recordHeadline(record: AnalysisRecord): string {
  if (record.status === 'failure') return record.reason ?? record.title;
  const metric = keyMetricOf(record.metrics);
  return metric ? `${metric.label}：${metric.value}` : record.title;
}

function searchHaystack(record: AnalysisRecord): string {
  return [
    record.title,
    record.summary,
    record.method,
    record.layerName,
    record.reason ?? '',
    record.detail ?? '',
    ANALYSIS_TOOL_SHORT[record.tool],
    ANALYSIS_PAGE_LABEL[record.toolPage],
    ANALYSIS_CATEGORY_LABEL[ANALYSIS_TOOL_CATEGORY[record.tool]],
    ...record.params.map((p) => `${p.label} ${p.value}`),
    ...record.metrics.map((m) => `${m.label} ${m.value}`),
    ...(record.fixes ?? []),
  ]
    .join(' ')
    .toLowerCase();
}

function csvCell(value: string | number): string {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function stamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

export function AnalysisHistoryPanel({
  onLocateRecord,
  onReplayRecord,
  onOpenAnalysis,
  onOpenGuide,
}: AnalysisHistoryPanelProps) {
  const [records, setRecords] = useState<AnalysisRecord[]>(() => analysisResultStore.getRecords());
  const [toolFilter, setToolFilter] = useState<'all' | AnalysisToolKey>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AnalysisToolCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AnalysisRecordStatus>('all');
  const [keyword, setKeyword] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(
    () => analysisResultStore.subscribe(() => setRecords(analysisResultStore.getRecords())),
    [],
  );

  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = dayKey(now.getTime());
    const today = records.filter((r) => dayKey(r.createdAt) === todayKey);
    return {
      total: records.length,
      todaySuccess: today.filter((r) => r.status === 'success').length,
      todayFailure: today.filter((r) => r.status === 'failure').length,
      todayTotal: today.length,
    };
  }, [records]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return records.filter((r) => {
      if (categoryFilter !== 'all' && ANALYSIS_TOOL_CATEGORY[r.tool] !== categoryFilter) return false;
      if (toolFilter !== 'all' && r.tool !== toolFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (kw && !searchHaystack(r).includes(kw)) return false;
      return true;
    });
  }, [records, categoryFilter, toolFilter, statusFilter, keyword]);

  const toolOptions = useMemo(() => {
    if (categoryFilter === 'all') return TOOL_FILTERS;
    return [
      { value: 'all' as const, label: '全部工具' },
      ...ALL_TOOL_KEYS.filter((key) => ANALYSIS_TOOL_CATEGORY[key] === categoryFilter).map((key) => ({
        value: key,
        label: ANALYSIS_TOOL_SHORT[key],
      })),
    ];
  }, [categoryFilter]);

  const groups = useMemo(() => {
    const now = new Date();
    const result: Array<{ key: string; label: string; items: AnalysisRecord[] }> = [];
    for (const record of filtered) {
      const key = dayKey(record.createdAt);
      const last = result[result.length - 1];
      if (last && last.key === key) {
        last.items.push(record);
      } else {
        result.push({ key, label: dayLabel(record.createdAt, now), items: [record] });
      }
    }
    return result;
  }, [filtered]);

  // 工作流记录的链标题 / 节点标题：内置链查模板，工作流查本地已保存的图
  const workflowGraphs = useMemo(() => {
    const map = new Map<string, { title: string; nodes: Map<string, string> }>();
    const collect = (g: { id: string; title: string; nodes: Array<{ id: string; title: string }> }) => {
      map.set(g.id, { title: g.title, nodes: new Map(g.nodes.map((n) => [n.id, n.title])) });
    };
    for (const g of loadAll()) collect(g);
    const current = useWorkflowStore.getState().graph;
    if (current) collect(current);
    return map;
  }, [records]);

  const chainLabelOf = (chainId: string, stepId?: string): { title: string; step?: string; builtin: boolean } => {
    const template = getChainTemplate(chainId as ChainId);
    if (template) {
      return {
        title: template.title,
        step: stepId ? template.steps.find((s) => s.id === stepId)?.title ?? stepId : undefined,
        builtin: true,
      };
    }
    const wf = workflowGraphs.get(chainId);
    return {
      title: wf?.title ?? chainId,
      step: stepId ? wf?.nodes.get(stepId) ?? stepId : undefined,
      builtin: false,
    };
  };

  const handleExportJson = () => {
    downloadFile(
      `分析结果历史-${stamp()}.json`,
      JSON.stringify(filtered, null, 2),
      'application/json;charset=utf-8',
    );
  };

  const handleExportCsv = () => {
    const header = ['时间', '分类', '工具', '工具页', '状态', '关键结论', '参数摘要', '数据来源图层', '耗时', '失败原因', '修复建议'];
    const rows = filtered.map((r) => [
      new Date(r.createdAt).toLocaleString('zh-CN'),
      ANALYSIS_CATEGORY_LABEL[ANALYSIS_TOOL_CATEGORY[r.tool]],
      ANALYSIS_TOOL_SHORT[r.tool],
      ANALYSIS_PAGE_LABEL[r.toolPage],
      r.status === 'success' ? '成功' : '失败',
      r.summary,
      r.method || r.params.map((p) => `${p.label}:${p.value}`).join('；'),
      r.layerName,
      r.durationMs > 0 ? formatAnalysisDuration(r.durationMs) : '—',
      r.reason ?? '',
      (r.fixes ?? []).join('；'),
    ]);
    const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
    downloadFile(`分析结果历史-${stamp()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleClear = () => {
    if (!records.length) return;
    const ok = window.confirm(`确定清空全部 ${records.length} 条分析历史？此操作不可撤销。`);
    if (!ok) return;
    analysisResultStore.clear();
    setExpandedId(null);
  };

  const toggleExpanded = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const renderDetails = (record: AnalysisRecord) => {
    const card = record.card;
    return (
      <div className="analysis-history__details">
        {record.params.length > 0 && (
          <div className="analysis-history__chips">
            {record.params.map((p) => (
              <span className="analysis-history__chip" key={`${p.label}-${p.value}`}>
                <em>{p.label}</em>
                {p.value}
              </span>
            ))}
          </div>
        )}
        {record.status === 'success' && record.metrics.length > 0 && (
          <div className="analysis-history__metrics">
            {record.metrics.map((m) => (
              <div className="analysis-history__metric" key={`${m.label}-${m.value}`}>
                <span className="analysis-history__metric-label">{m.label}</span>
                <span className="analysis-history__metric-value">{m.value}</span>
              </div>
            ))}
          </div>
        )}
        {record.status === 'failure' && (record.fixes?.length ?? 0) > 0 && (
          <ol className="analysis-history__fixes">
            {record.fixes!.map((fix) => (
              <li key={fix}>{fix}</li>
            ))}
          </ol>
        )}
        {card?.warnings && card.warnings.length > 0 && (
          <div className="analysis-history__warnings">
            {card.warnings.map((w) => (
              <p key={w}>
                <ThemedIcon name="warning" emoji="⚠️" size={12} className="inline-block align-[-1px] mr-1" />
                {w}
              </p>
            ))}
          </div>
        )}
        {record.method && <p className="analysis-history__method">{record.method}</p>}
        <div className="analysis-history__actions">
          {onReplayRecord && record.paramsSnapshot && record.paramsSnapshot.length > 0 && (
            <button
              type="button"
              className="analysis-history__action is-primary"
              onClick={() => onReplayRecord(record.id)}
              title="恢复这条记录保存的参数，并在当前选中图层上用同样参数重跑"
            >
              ↻ 用同样参数重跑
            </button>
          )}
          {onLocateRecord && (
            <button
              type="button"
              className="analysis-history__action is-primary"
              onClick={() => onLocateRecord(record.id)}
              title={`切到「${ANALYSIS_PAGE_LABEL[record.toolPage]}」页并恢复这张卡`}
            >
              ⌖ 定位到该工具
            </button>
          )}
          {onOpenGuide && (
            <button
              type="button"
              className="analysis-history__action"
              onClick={() => onOpenGuide(SPATIAL_GUIDE_CHAPTER_ID)}
              title="打开使用指南第 13 章「空间分析引导」"
            >
              <ThemedIcon name="guide" emoji="📖" size={13} className="inline-block align-[-2px] mr-1" />
              打开指南第 13 章
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="analysis-history">
      <div className="analysis-history__toolbar">
        <div className="analysis-history__stats">
          <span className="analysis-history__stat is-success">今日成功 {stats.todaySuccess}</span>
          <span className="analysis-history__stat is-failure">今日失败 {stats.todayFailure}</span>
          <span className="analysis-history__stat">今日共 {stats.todayTotal} 次</span>
          <span className="analysis-history__stat is-total">历史共 {stats.total} 条</span>
        </div>

        <div className="analysis-history__filters">
          <select
            className="analysis-history__select"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as 'all' | AnalysisToolCategory);
              setToolFilter('all');
            }}
            aria-label="按工具分类筛选"
          >
            {CATEGORY_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
          <select
            className="analysis-history__select"
            value={toolFilter}
            onChange={(e) => setToolFilter(e.target.value as 'all' | AnalysisToolKey)}
            aria-label="按具体工具筛选"
          >
            {toolOptions.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
          <select
            className="analysis-history__select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | AnalysisRecordStatus)}
            aria-label="按成功失败筛选"
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
          <input
            className="analysis-history__search"
            type="search"
            value={keyword}
            placeholder="搜索工具 / 图层 / 指标 / 错误"
            onChange={(e) => setKeyword(e.target.value)}
            aria-label="关键词搜索分析历史"
          />
          <button
            type="button"
            className="analysis-history__action"
            onClick={handleExportJson}
            disabled={!filtered.length}
            title="把当前筛选结果导出为 JSON"
          >
            导出 JSON
          </button>
          <button
            type="button"
            className="analysis-history__action"
            onClick={handleExportCsv}
            disabled={!filtered.length}
            title="把当前筛选结果导出为 CSV（Excel 可直接打开）"
          >
            导出 CSV
          </button>
          <button
            type="button"
            className="analysis-history__action is-danger"
            onClick={handleClear}
            disabled={!records.length}
            title="清空全部历史记录（二次确认）"
          >
            清空历史
          </button>
        </div>
        <p className="analysis-history__hint">
          按时间倒序 · 最多保留 {MAX_ANALYSIS_RECORDS} 条，超出自动淘汰最旧。
        </p>
      </div>

      <div className="analysis-history__scroll">
        {records.length === 0 ? (
          <div className="analysis-history__empty">
            <div className="analysis-history__empty-icon" aria-hidden="true">
              <ThemedIcon name="folder" emoji="🗂️" size={28} />
            </div>
            <p>还没有分析记录，去分析面板跑一次 IDW 试试。</p>
            {onOpenAnalysis && (
              <button type="button" className="analysis-history__action is-primary" onClick={onOpenAnalysis}>
                去分析面板
              </button>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="analysis-history__empty">
            <div className="analysis-history__empty-icon" aria-hidden="true">
              <ThemedIcon name="zoom" emoji="🔍" size={28} />
            </div>
            <p>没有匹配的记录，试着放宽筛选或清空搜索词。</p>
          </div>
        ) : (
          groups.map((group) => (
            <div className="analysis-history__group" key={group.key}>
              <div className="analysis-history__group-label">{group.label}</div>
              {group.items.map((record) => {
                const open = expandedId === record.id;
                const guide = ANALYSIS_GUIDES[record.tool];
                return (
                  <div className={`analysis-history__row${open ? ' is-open' : ''}`} key={record.id}>
                    <div className="analysis-history__rail" aria-hidden="true">
                      <span className={`analysis-history__dot is-${record.status}`} />
                    </div>
                    <div className="analysis-history__card">
                      <button
                        type="button"
                        className="analysis-history__summary"
                        onClick={() => toggleExpanded(record.id)}
                        aria-expanded={open}
                        title={open ? '收起详情' : '展开详情'}
                      >
                        <span className="analysis-history__top">
                          <span className="analysis-history__tool">
                            <ThemedIcon emoji={guide?.icon ?? '📊'} size={13} />
                            {ANALYSIS_TOOL_SHORT[record.tool]}
                          </span>
                          <span className="analysis-history__pill is-category">
                            {ANALYSIS_CATEGORY_LABEL[ANALYSIS_TOOL_CATEGORY[record.tool]]}
                          </span>
                          <span className={`analysis-history__pill is-${record.status}`}>
                            {record.status === 'success' ? '成功' : '失败'}
                          </span>
                          <span className="analysis-history__time">{timeLabel(record.createdAt)}</span>
                          <span className="analysis-history__caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
                        </span>
                        <span className="analysis-history__headline">{recordHeadline(record)}</span>
                        {record.params.length > 0 && (
                          <span className="analysis-history__params">
                            参数：{record.params.map((p) => `${p.label} ${p.value}`).join(' · ')}
                          </span>
                        )}
                        <span className="analysis-history__meta">
                          {record.chainId && (
                            <span
                              className="analysis-history__meta-item"
                              style={{ cursor: 'pointer', textDecoration: 'underline' }}
                              title={
                                chainLabelOf(record.chainId, record.stepId).builtin
                                  ? '打开模型构建器并定位到该步'
                                  : '打开工作流并定位到该节点'
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                const label = chainLabelOf(record.chainId!, record.stepId);
                                if (label.builtin) {
                                  const store = useChainStore.getState();
                                  store.openLauncherChain(record.chainId as ChainId);
                                  if (record.stepId) store.setActiveStep(record.stepId);
                                } else {
                                  useWorkflowStore
                                    .getState()
                                    .focusWorkflow(record.chainId!, record.stepId ?? null);
                                }
                              }}
                            >
                              链：{chainLabelOf(record.chainId, record.stepId).title}
                              {record.stepId ? ` · ${chainLabelOf(record.chainId, record.stepId).step}` : ''}
                            </span>
                          )}
                          <span className="analysis-history__meta-item">
                            图层：{record.layerName}
                          </span>
                          <span className="analysis-history__meta-item">
                            耗时 {record.durationMs > 0 ? formatAnalysisDuration(record.durationMs) : '—'}
                          </span>
                          <span className="analysis-history__meta-item">
                            {ANALYSIS_PAGE_LABEL[record.toolPage]}页
                          </span>
                        </span>
                      </button>
                      {open && renderDetails(record)}
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default AnalysisHistoryPanel;
