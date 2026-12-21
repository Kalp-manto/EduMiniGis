/**
 * 判定规则（数据）
 *
 * 只描述「什么情况下给出什么判定」，不含执行逻辑；
 * 由 `src/rules/judgment.ts` 的 judge() 统一消费。
 * 规则与现有链校验（R1–R13）、图校验（R14–R15）、情景门禁、诊断规则共用同一入口。
 */

import type { RuleJudgment } from '../types/ruleEngine';

/** 判定来源：与平台四类对象对齐 */
export type JudgmentSource = 'chain' | 'graph' | 'case' | 'diagnosis';

/** 校验/门禁问题的最小结构（复用 chain / graph 的 issue） */
export interface JudgmentIssueLike {
  level: 'error' | 'warn' | 'info';
  rule?: string;
  message?: string;
}

/** 情景目标最小结构 */
export interface JudgmentGoalLike {
  id: string;
  label: string;
  met: boolean;
}

export interface JudgmentRuleWhen {
  /** 存在该级别的问题 */
  issueLevel?: 'error' | 'warn';
  /** 存在未达成目标 */
  pendingGoals?: boolean;
  /** 目标全部达成（且至少有一个目标） */
  allGoalsMet?: boolean;
  /** 没有任何问题 */
  noIssues?: boolean;
  /** 诊断结果中出现该判定 */
  diagnosisJudgment?: RuleJudgment;
}

export interface JudgmentRule {
  id: string;
  source: JudgmentSource;
  when: JudgmentRuleWhen;
  verdict: RuleJudgment;
  message: string;
}

export const JUDGMENT_RULES: JudgmentRule[] = [
  // ---- 任务链 ----
  {
    id: 'J-CHAIN-BLOCK',
    source: 'chain',
    when: { issueLevel: 'error' },
    verdict: 'block',
    message: '模型构建器校验未通过，请先修正输入或参数。',
  },
  {
    id: 'J-CHAIN-HINT',
    source: 'chain',
    when: { issueLevel: 'warn' },
    verdict: 'hint',
    message: '模型构建器存在提醒项，请确认后再继续。',
  },
  {
    id: 'J-CHAIN-ADVANCE',
    source: 'chain',
    when: { noIssues: true },
    verdict: 'advance',
    message: '本步骤条件已满足，可以执行。',
  },

  // ---- 图编辑器 ----
  {
    id: 'J-GRAPH-BLOCK',
    source: 'graph',
    when: { issueLevel: 'error' },
    verdict: 'block',
    message: '图校验未通过，请先修正连线或节点参数。',
  },
  {
    id: 'J-GRAPH-HINT',
    source: 'graph',
    when: { issueLevel: 'warn' },
    verdict: 'hint',
    message: '图存在提醒项，请确认后再编译。',
  },
  {
    id: 'J-GRAPH-ADVANCE',
    source: 'graph',
    when: { noIssues: true },
    verdict: 'advance',
    message: '图校验通过，可以编译执行。',
  },

  // ---- 情景任务 ----
  {
    id: 'J-CASE-BLOCK',
    source: 'case',
    when: { pendingGoals: true },
    verdict: 'block',
    message: '请先完成当前任务目标。',
  },
  {
    id: 'J-CASE-HINT',
    source: 'case',
    when: { pendingGoals: true },
    verdict: 'hint',
    message: '当前幕还有未达成目标，完成后再推进。',
  },
  {
    id: 'J-CASE-ADVANCE',
    source: 'case',
    when: { allGoalsMet: true },
    verdict: 'advance',
    message: '当前任务已达成，可以推进。',
  },

  // ---- 诊断规则 ----
  {
    id: 'J-DIAG-BLOCK',
    source: 'diagnosis',
    when: { diagnosisJudgment: 'block' },
    verdict: 'block',
    message: '诊断规则判定需要阻断当前操作。',
  },
  {
    id: 'J-DIAG-HINT',
    source: 'diagnosis',
    when: { diagnosisJudgment: 'hint' },
    verdict: 'hint',
    message: '诊断规则给出提示，请检查当前操作。',
  },
  {
    id: 'J-DIAG-ADVANCE',
    source: 'diagnosis',
    when: { diagnosisJudgment: 'advance' },
    verdict: 'advance',
    message: '诊断规则判定可以继续。',
  },
];
