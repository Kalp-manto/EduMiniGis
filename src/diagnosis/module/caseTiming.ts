/**
 * 模块层：情景任务的单步计时与纠错计数
 *
 * 解决的问题：此前只有整幕时长（CASE_ADVANCE.durationMs），
 * 看不到「某一步卡了多久、被门禁拦了几次、改了几次答案」。
 *
 * 只记计数与时长，不记自由文本；话题走白名单枚举。
 */
import { diagnosisBus } from '../../utils/diagnosisEventBus';
import { MODULE_EVENT } from './moduleEvents';

export interface CaseStepState {
  slug: string;
  actId: string;
  stepIndex: number;
  enteredAt: number;
  /** 门禁拦截次数（CASE_STEP_BLOCKED） */
  blockedCount: number;
  /** 该步内的作答尝试次数（CASE_ANSWER attempt 最大值） */
  attempts: number;
  /** 该步达成 / 总目标数 */
  goalMet: number;
  goalTotal: number;
  /** 该步内 NPC 问答轮次 */
  npcAsks: number;
}

class CaseStepTracker {
  private state: CaseStepState | null = null;

  /** 进入某一步：先结算上一步，再记当前步 */
  enter(slug: string, actId: string, stepIndex: number): void {
    if (this.state) this.exit();
    this.state = {
      slug,
      actId,
      stepIndex,
      enteredAt: Date.now(),
      blockedCount: 0,
      attempts: 0,
      goalMet: 0,
      goalTotal: 0,
      npcAsks: 0,
    };
    diagnosisBus.emit({
      projectId: '',
      layer: 'L3',
      action: MODULE_EVENT.caseStepEnter,
      target: 'case_study',
      parameters: { slug, actId, stepIndex },
      metadata: { source: 'system' },
    });
  }

  /** 记一次门禁拦截 */
  noteBlocked(): void {
    if (this.state) this.state.blockedCount += 1;
  }

  /** 记一次作答尝试（取最大值，避免重复调用累加虚高） */
  noteAttempt(attempt: number): void {
    if (this.state) this.state.attempts = Math.max(this.state.attempts, attempt);
  }

  /** 记一次 NPC 问答（topic 为白名单枚举） */
  noteNpcAsk(topic: string, attempt: number): void {
    if (!this.state) return;
    this.state.npcAsks += 1;
    diagnosisBus.emit({
      projectId: '',
      layer: 'L3',
      action: MODULE_EVENT.npcAsk,
      target: 'npc_dialog',
      parameters: { slug: this.state.slug, actId: this.state.actId, topic, attempt },
      metadata: { source: 'user' },
    });
  }

  /** 更新目标达成情况（由门禁计算后回填） */
  setGoals(met: number, total: number): void {
    if (!this.state) return;
    this.state.goalMet = met;
    this.state.goalTotal = total;
  }

  /** 结束当前步并产出计时事件（幂等：重复调用不会重复发） */
  exit(): void {
    const s = this.state;
    if (!s) return;
    this.state = null;
    const durationMs = Math.max(0, Date.now() - s.enteredAt);
    diagnosisBus.emit({
      projectId: '',
      layer: 'L3',
      action: MODULE_EVENT.caseStepExit,
      target: 'case_study',
      parameters: {
        slug: s.slug,
        actId: s.actId,
        stepIndex: s.stepIndex,
        durationMs,
        blockedCount: s.blockedCount,
        attempts: s.attempts,
        goalMet: s.goalMet,
        goalTotal: s.goalTotal,
        npcAsks: s.npcAsks,
      },
      metadata: { source: 'system', duration: durationMs },
    });
  }

  current(): CaseStepState | null {
    return this.state ? { ...this.state } : null;
  }

  reset(): void {
    this.state = null;
  }
}

export const caseStepTracker = new CaseStepTracker();
