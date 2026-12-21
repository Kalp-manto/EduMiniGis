/**
 * 感叹号提问步骤的解锁判定
 *
 * 规则（“循序渐进、逐个出现”）：
 * 1. 本步的 afterGoals 全部达成（例如土地利用数据已加载）；
 * 2. 同系列中排在它前面的步骤都已答对；
 * 两条同时满足才解锁，因此同系列永远只有一个"当前问题"。
 */
import type { NpcStepScript } from './types';

export function resolveUnlockedSteps(
  steps: NpcStepScript[],
  metGoalIds: string[],
  answeredStepIds: string[]
): NpcStepScript[] {
  const answered = new Set(answeredStepIds);
  const met = new Set(metGoalIds);
  const unlocked: NpcStepScript[] = [];

  steps.forEach((step, index) => {
    const depsOk = (step.afterGoals ?? []).every((g) => met.has(g));
    if (!depsOk) return;
    // 同系列前序步骤必须全部答对
    const prevOk = steps
      .slice(0, index)
      .filter((s) => s.series === step.series)
      .every((s) => answered.has(s.id));
    if (prevOk) unlocked.push(step);
  });

  return unlocked;
}

/** 当前仍需作答的步骤（已答对的不再显示感叹号） */
export function resolvePendingSteps(
  steps: NpcStepScript[],
  metGoalIds: string[],
  answeredStepIds: string[]
): NpcStepScript[] {
  const answered = new Set(answeredStepIds);
  return resolveUnlockedSteps(steps, metGoalIds, answeredStepIds).filter((s) => !answered.has(s.id));
}
