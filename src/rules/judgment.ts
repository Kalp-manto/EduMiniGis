/**
 * 统一判定入口 judge()
 *
 * 输出契约只有三种：hint（提示）/ advance（推进）/ block（阻断）。
 * 输入只携带「已经算好的事实」——链/图校验的 issues、情景目标达成情况、
 * 诊断规则结果；本函数不重复执行校验，也不直接改动任何业务状态。
 *
 * 调用方：
 * - 任务链：src/chain/chainStore.ts 的 runSingleStep
 * - 图编辑器：src/chain/workflowStore.ts 的 prepareCompiled
 * - 情景任务：src/caseStudy/useCaseStudy.ts 的 next
 * - 诊断：src/utils/diagnosisEventBus.ts 的 processWithRuleEngine
 */

import type { DiagnosisResult, RuleJudgment } from '../types/ruleEngine';
import {
  JUDGMENT_RULES,
  type JudgmentGoalLike,
  type JudgmentIssueLike,
  type JudgmentSource,
} from './judgmentRules';

export type { JudgmentGoalLike, JudgmentIssueLike, JudgmentSource };

export interface JudgmentRequest {
  /** 判定来源 */
  source: JudgmentSource;
  /** 判定对象：链 ID / 图 ID / 情景 slug / 会话 ID */
  subjectId: string;
  /** 步骤 ID（任务链/图节点可选） */
  stepId?: string;
  /** 已经算好的校验问题（来自 validateStep / validateGraph） */
  issues?: JudgmentIssueLike[];
  /** 已经算好的情景目标 */
  goals?: JudgmentGoalLike[];
  /** 诊断规则结果（来自 ruleEngine） */
  diagnosisResults?: Array<Pick<DiagnosisResult, 'ruleId' | 'judgment' | 'feedbackTemplates'>>;
}

export interface JudgmentAction {
  kind: RuleJudgment;
  ruleId: string;
  message: string;
}

export interface JudgmentResult {
  /** 最终判定：block 优先，其次 hint，最后 advance */
  verdict: RuleJudgment;
  /** 命中的全部判定动作（可能同时有 block 与 hint） */
  actions: JudgmentAction[];
  /** 命中的规则 ID（去重） */
  matchedRuleIds: string[];
  /** 可直接展示的原因文案 */
  reasons: string[];
}

/**
 * 判定入口。
 *
 * 规则优先级：block > hint > advance。
 * 没有命中任何规则时：情景任务有目标则 block（保守），其余来源 advance。
 */
export function judge(request: JudgmentRequest): JudgmentResult {
  const issues = request.issues ?? [];
  const goals = request.goals ?? [];
  const diagnosisResults = request.diagnosisResults ?? [];

  const hasError = issues.some((i) => i.level === 'error');
  const hasWarn = issues.some((i) => i.level === 'warn');
  const pendingGoals = goals.filter((g) => !g.met);
  const allGoalsMet = goals.length > 0 && pendingGoals.length === 0;

  const actions: JudgmentAction[] = [];

  for (const rule of JUDGMENT_RULES) {
    if (rule.source !== request.source) continue;
    const when = rule.when;

    if (when.issueLevel === 'error' && !hasError) continue;
    if (when.issueLevel === 'warn' && !hasWarn) continue;
    if (when.pendingGoals && pendingGoals.length === 0) continue;
    if (when.allGoalsMet && !allGoalsMet) continue;
    if (when.noIssues && issues.length > 0) continue;
    if (
      when.diagnosisJudgment &&
      !diagnosisResults.some((r) => r.judgment === when.diagnosisJudgment)
    ) {
      continue;
    }

    actions.push({ kind: rule.verdict, ruleId: rule.id, message: rule.message });
  }

  // 诊断规则的原始结果也进入统一动作列表，保留规则号与反馈文案
  for (const result of diagnosisResults) {
    if (!result.judgment) continue;
    actions.push({
      kind: result.judgment,
      ruleId: result.ruleId,
      message: result.feedbackTemplates?.[0] ?? '',
    });
  }

  let verdict: RuleJudgment;
  if (actions.some((a) => a.kind === 'block')) verdict = 'block';
  else if (actions.some((a) => a.kind === 'hint')) verdict = 'hint';
  else if (actions.some((a) => a.kind === 'advance')) verdict = 'advance';
  else verdict = request.source === 'case' && pendingGoals.length > 0 ? 'block' : 'advance';

  const matchedRuleIds = Array.from(new Set(actions.map((a) => a.ruleId).filter(Boolean)));
  const reasons = actions.map((a) => a.message).filter(Boolean);

  return { verdict, actions, matchedRuleIds, reasons };
}
