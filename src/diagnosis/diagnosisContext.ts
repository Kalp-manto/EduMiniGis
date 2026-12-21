/**
 * 学习诊断上下文构建器
 *
 * 把「行为埋点 / 规则触发 / 维度得分 / 教学任务 / 情景评分」聚合成一份精简上下文，
 * 供 AI 诊断专家「析言」生成评语与多轮问答使用。
 *
 * 设计原则：
 * - 只上传聚合统计 + 最近 30 条关键事件，不上传原始参数与个人信息；
 * - 输出的字段名与服务端 /api/diagnosis/* 的解析保持一致；
 * - 纯函数式入口，面板负责提供事件与规则结果，其余数据从单例读取。
 */
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { taskManager } from '../utils/taskManager';
import { getAllTaskSets } from '../utils/taskDefinitions';
import { caseScoreStore } from '../caseStudy/caseScoreStore';
import { HICKORY_SLUG } from '../caseStudy/hickoryScoring';
import { ACTION_LABELS } from '../utils/statsAggregator';
import type { DiagnoseEvent } from '../types/diagnosis';
import type { DiagnosisResult } from '../types/ruleEngine';

/** 上传的最近关键事件条数 */
export const RECENT_EVENT_LIMIT = 30;

export interface DiagnosisActionStat {
  label: string;
  count: number;
}

export interface DiagnosisDimensionStat {
  label: string;
  score: number;
}

export interface DiagnosisRuleStat {
  name: string;
  count: number;
  delta: number;
}

export interface DiagnosisTaskStat {
  name: string;
  attempts: number;
  best: number;
  latest: number;
}

export interface DiagnosisAggregate {
  totalEvents: number;
  uniqueActions: number;
  sessionMinutes: number;
  actionTop: DiagnosisActionStat[];
  dimensions: DiagnosisDimensionStat[];
  rules: DiagnosisRuleStat[];
  tasks: DiagnosisTaskStat[];
}

export interface DiagnosisCaseSnapshot {
  caseName: string;
  total: number;
  grade: string;
  durationMin: number;
  sections: { label: string; score: number; max: number }[];
  strengths: string[];
  gaps: string[];
  aiComment: string;
}

export interface DiagnosisEventDigest {
  at: string;
  action: string;
  target: string;
}

export interface DiagnosisContextPayload {
  aggregate: DiagnosisAggregate;
  recentEvents: DiagnosisEventDigest[];
  caseRecord: DiagnosisCaseSnapshot | null;
}

const GRADE_LABELS: Record<string, string> = {
  excellent: '优秀',
  good: '良好',
  pass: '合格',
  improve: '待改进',
};

function formatClock(timestamp: number): string {
  const d = new Date(timestamp);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

function buildActionTop(events: DiagnoseEvent[]): DiagnosisActionStat[] {
  const counts = new Map<string, number>();
  for (const event of events) {
    counts.set(event.action, (counts.get(event.action) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([action, count]) => ({ label: ACTION_LABELS[action] ?? action, count }));
}

function buildRuleStats(results: DiagnosisResult[]): DiagnosisRuleStat[] {
  const map = new Map<string, DiagnosisRuleStat>();
  for (const result of results) {
    const name = result.ruleName || result.ruleId;
    const item = map.get(name) ?? { name, count: 0, delta: 0 };
    item.count += 1;
    item.delta += result.scoreDelta ?? 0;
    map.set(name, item);
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((item) => ({ ...item, delta: Math.round(item.delta * 10) / 10 }));
}

function buildTaskStats(): DiagnosisTaskStat[] {
  const histories = taskManager.getAllHistories();
  const sets = getAllTaskSets();
  const stats: DiagnosisTaskStat[] = [];
  for (const set of sets) {
    for (const subTask of set.subTasks) {
      const records = histories.get(subTask.id)?.records ?? [];
      if (!records.length) continue;
      const totals = records.map((r) => r.score.total);
      stats.push({
        name: subTask.name,
        attempts: records.length,
        best: Math.max(...totals),
        latest: records[0].score.total,
      });
    }
  }
  return stats.sort((a, b) => b.latest - a.latest).slice(0, 6);
}

function buildCaseSnapshot(): DiagnosisCaseSnapshot | null {
  const latest = caseScoreStore.getLatest(HICKORY_SLUG);
  if (!latest) return null;

  const strengths: string[] = [];
  const gaps: string[] = [];
  for (const section of latest.sections) {
    for (const item of section.items) {
      if (item.state === 'full') strengths.push(item.label);
      else gaps.push(item.detail ? `${item.label}（${item.detail}）` : item.label);
    }
  }

  return {
    caseName: latest.caseName,
    total: Math.round(latest.total),
    grade: GRADE_LABELS[latest.grade] ?? latest.grade,
    durationMin: Math.round(latest.durationSec / 60),
    sections: latest.sections.map((s) => ({ label: s.label, score: s.score, max: s.max })),
    strengths: strengths.slice(0, 6),
    gaps: gaps.slice(0, 6),
    aiComment: latest.aiComment ?? '',
  };
}

/** 构建诊断上下文（仅供本次请求使用，不做持久化） */
export function buildDiagnosisContext(
  events: DiagnoseEvent[],
  diagnosisResults: DiagnosisResult[]
): DiagnosisContextPayload {
  const context = diagnosisBus.getContext();
  const sessionStart = context.startTime || (events[0]?.timestamp ?? Date.now());
  const sessionMinutes = Math.max(1, Math.round((Date.now() - sessionStart) / 60000));

  const dimensionScores = diagnosisBus.getDimensionScores() ?? {};
  const dimensions = Object.entries(dimensionScores)
    .map(([label, score]) => ({ label, score: Math.round(score * 10) / 10 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const actionTop = buildActionTop(events);
  const uniqueActions = new Set(events.map((e) => e.action)).size;
  const recentEvents = events.slice(-RECENT_EVENT_LIMIT).map((event) => ({
    at: formatClock(event.timestamp),
    action: ACTION_LABELS[event.action] ?? event.action,
    target: String(event.target ?? '').slice(0, 40),
  }));

  return {
    aggregate: {
      totalEvents: events.length,
      uniqueActions,
      sessionMinutes,
      actionTop,
      dimensions,
      rules: buildRuleStats(diagnosisResults),
      tasks: buildTaskStats(),
    },
    recentEvents,
    caseRecord: buildCaseSnapshot(),
  };
}
