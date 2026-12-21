/**
 * NPC 对话共享状态（模块级单例）
 *
 * 与 caseStudyStore 同样的 subscribe/getSnapshot 快照模式，供地图图标（未读红点）
 * 与对话面板共享状态；不依赖组件树，避免组件级 store 隔离问题。
 */
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { caseStepTracker } from '../diagnosis/module/caseTiming';
import type { NpcActScript, NpcMessage, NpcOption, NpcStepScript } from './types';

export interface NpcAnswerRecord {
  optionId: string;
  verdict: NpcOption['verdict'];
  attempts: number;
  correct: boolean;
}

export interface NpcSnapshot {
  /** 面板是否展开 */
  open: boolean;
  /** 未读消息数（面板关闭时累计） */
  unread: number;
  /** 当前幕 id */
  stageActId: string | null;
  /** 已答对的幕 id */
  answeredActIds: string[];
  /** 各幕已尝试答题次数 */
  attempts: Record<string, number>;
  /** 对话消息（含固定剧本与自由对话） */
  messages: NpcMessage[];
  /** 是否等待 LLM 回复 */
  pending: boolean;
  /** 当前激活的感叹号提问步骤 id */
  activeStepId: string | null;
  /** 已答对的步骤 id（持久化） */
  answeredStepIds: string[];
  /** 各步骤尝试次数（持久化） */
  stepAttempts: Record<string, number>;
  /** 最近一次作答记录（含幕与步骤），供教学站同步进度与反馈 */
  answerRecords: Record<string, NpcAnswerRecord>;
}

/** 步骤进度持久化（跨刷新保留，供感叹号与门禁恢复） */
const STEP_STATE_KEY = 'npc_step_state_v1';

interface PersistedStepState {
  answeredStepIds: string[];
  stepAttempts: Record<string, number>;
  stepAnswerRecords: Record<string, NpcAnswerRecord>;
}

function loadPersistedStepState(): PersistedStepState {
  try {
    const raw = localStorage.getItem(STEP_STATE_KEY);
    if (!raw) return { answeredStepIds: [], stepAttempts: {}, stepAnswerRecords: {} };
    const parsed = JSON.parse(raw) as Partial<PersistedStepState>;
    return {
      answeredStepIds: Array.isArray(parsed.answeredStepIds) ? parsed.answeredStepIds : [],
      stepAttempts: parsed.stepAttempts && typeof parsed.stepAttempts === 'object' ? parsed.stepAttempts : {},
      stepAnswerRecords:
        parsed.stepAnswerRecords && typeof parsed.stepAnswerRecords === 'object' ? parsed.stepAnswerRecords : {},
    };
  } catch {
    return { answeredStepIds: [], stepAttempts: {}, stepAnswerRecords: {} };
  }
}

const EMPTY: NpcSnapshot = {
  open: false,
  unread: 0,
  stageActId: null,
  answeredActIds: [],
  attempts: {},
  messages: [],
  pending: false,
  activeStepId: null,
  answeredStepIds: [],
  stepAttempts: {},
  answerRecords: {},
};

const PERSISTED_STEP_STATE = loadPersistedStepState();
const INITIAL: NpcSnapshot = {
  ...EMPTY,
  answeredStepIds: PERSISTED_STEP_STATE.answeredStepIds,
  stepAttempts: PERSISTED_STEP_STATE.stepAttempts,
  answerRecords: PERSISTED_STEP_STATE.stepAnswerRecords,
};


class NpcStore {
  private snapshot: NpcSnapshot = { ...INITIAL };
  private listeners: Set<() => void> = new Set();
  /** 已推送过台词的幕，避免重复 */
  private scriptedActs: Set<string> = new Set();
  /** 已推送过台词的步骤，避免重复 */
  private scriptedSteps: Set<string> = new Set();
  /** 自由对话历史（仅 user/assistant 文本，供 LLM 上下文） */
  private chatHistory: { role: 'user' | 'assistant'; content: string }[] = [];

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  getSnapshot(): NpcSnapshot {
    return { ...this.snapshot };
  }

  setOpen(open: boolean): void {
    const clearStep =
      !open && !!this.snapshot.activeStepId && this.snapshot.answeredStepIds.includes(this.snapshot.activeStepId);
    this.snapshot = {
      ...this.snapshot,
      open,
      unread: open ? 0 : this.snapshot.unread,
      activeStepId: clearStep ? null : this.snapshot.activeStepId,
    };
    this.notify();
  }

  toggle(): void {
    this.setOpen(!this.snapshot.open);
  }

  setPending(pending: boolean): void {
    this.snapshot = { ...this.snapshot, pending };
    this.notify();
  }

  /** 追加一条消息（面板关闭时计未读） */
  push(role: NpcMessage['role'], content: string, kind: NpcMessage['kind'] = 'chat'): NpcMessage {
    const text = content.trim();
    const msg: NpcMessage = {
      id: `npc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      content: text,
      timestamp: Date.now(),
      kind,
    };
    if (!text) return msg;
    this.snapshot = {
      ...this.snapshot,
      messages: [...this.snapshot.messages, msg],
      unread: role === 'npc' && !this.snapshot.open ? this.snapshot.unread + 1 : this.snapshot.unread,
    };
    this.notify();
    return msg;
  }

  /** 追加一条空占位消息（流式回复先占位，随后 appendToMessage 填充）；不计未读 */
  pushPlaceholder(role: NpcMessage['role']): NpcMessage {
    const msg = this.buildMsg(role, '', 'chat');
    this.snapshot = { ...this.snapshot, messages: [...this.snapshot.messages, msg] };
    this.notify();
    return msg;
  }

  /** 流式追加：更新指定消息内容 */
  appendToMessage(id: string, delta: string): void {
    this.snapshot = {
      ...this.snapshot,
      messages: this.snapshot.messages.map((m) => (m.id === id ? { ...m, content: m.content + delta } : m)),
    };
    this.notify();
  }

  /** 更新指定消息完整内容（用于兜底替换） */
  replaceMessage(id: string, content: string): void {
    this.snapshot = {
      ...this.snapshot,
      messages: this.snapshot.messages.map((m) => (m.id === id ? { ...m, content } : m)),
    };
    this.notify();
  }

  /** 进入某一幕：推送固定台词与提问（同一幕只推一次） */
  enterStage(script: NpcActScript): void {
    const prev = this.snapshot.stageActId;
    this.snapshot = { ...this.snapshot, stageActId: script.actId };
    if (prev !== script.actId) {
      // 幕切换时清空自由对话上下文，避免跨幕串味
      this.chatHistory = [];
    }
    const alreadyScripted = this.scriptedActs.has(script.actId);
    if (!alreadyScripted) {
      this.scriptedActs.add(script.actId);
      const introMsgs = script.intro.map((line) => this.buildMsg('npc', line, 'script'));
      const questionMsg = this.buildMsg('npc', script.question, 'script');
      this.snapshot = {
        ...this.snapshot,
        messages: [...this.snapshot.messages, ...introMsgs, questionMsg],
        unread: !this.snapshot.open
          ? this.snapshot.unread + introMsgs.length + 1
          : this.snapshot.unread,
      };
    }
    this.notify();
  }

  /**
   * 无固定剧本的幕（提问全部由感叹号步骤提出）：只同步幕 id 并清空自由对话上下文。
   */
  setStageOnly(actId: string): void {
    if (this.snapshot.stageActId === actId) return;
    this.snapshot = { ...this.snapshot, stageActId: actId, activeStepId: null };
    this.chatHistory = [];
    this.notify();
  }

  private buildMsg(role: NpcMessage['role'], content: string, kind: NpcMessage['kind']): NpcMessage {
    return {
      id: `npc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role,
      content,
      timestamp: Date.now(),
      kind,
    };
  }

  isAnswered(actId: string): boolean {
    return this.snapshot.answeredActIds.includes(actId);
  }

  /**
   * 提交选项：确定性判分 → 追加反馈 → 广播 CASE_ANSWER 诊断事件。
   * best 才计为答对并可解锁门禁；partial/wrong 可重试。
   */
  submitAnswer(script: NpcActScript, option: NpcOption): { verdict: NpcOption['verdict']; attempts: number } {
    const attempts = (this.snapshot.attempts[script.actId] ?? 0) + 1;
    const correct = option.verdict === 'best';
    const answered = correct && !this.snapshot.answeredActIds.includes(script.actId)
      ? [...this.snapshot.answeredActIds, script.actId]
      : this.snapshot.answeredActIds;

    const userMsg = this.buildMsg('user', option.text, 'feedback');
    const npcMsg = this.buildMsg('npc', option.reply, 'feedback');
    const extra: NpcMessage[] = [];
    if (!correct && attempts >= 2 && script.hint) {
      extra.push(this.buildMsg('npc', `我再说透点：${script.hint}`, 'feedback'));
    }

    this.snapshot = {
      ...this.snapshot,
      attempts: { ...this.snapshot.attempts, [script.actId]: attempts },
      answeredActIds: answered,
      answerRecords: {
        ...this.snapshot.answerRecords,
        [script.actId]: { optionId: option.id, verdict: option.verdict, attempts, correct },
      },
      messages: [...this.snapshot.messages, userMsg, npcMsg, ...extra],
      unread: !this.snapshot.open ? this.snapshot.unread + 1 + extra.length : this.snapshot.unread,
    };
    this.notify();

    diagnosisBus.emit({
      projectId: '',
      action: 'CASE_ANSWER',
      target: 'npc_dialog',
      parameters: {
        npcId: 'tech-xiaoshan',
        actId: script.actId,
        optionId: option.id,
        verdict: option.verdict,
        correct: correct ? 'true' : 'false',
        attempt: attempts,
      },
    });

    // 模块层：回填当前步的作答尝试与问答轮次（topic 只取白名单内的系列名，缺省记「其他」）
    caseStepTracker.noteAttempt(attempts);
    caseStepTracker.noteNpcAsk(typeof script.actId === 'string' ? script.actId : '其他', attempts);

    return { verdict: option.verdict, attempts };
  }

  /** 答对后追加一句表扬（由面板在 best 时调用） */
  pushPraise(script: { praise: string }): void {
    this.push('npc', script.praise, 'feedback');
  }

  /* ---------------- 感叹号提问步骤 ---------------- */

  /** 点击地图感叹号：激活该步骤并推送台词与提问（同一步骤只推一次） */
  openStep(step: NpcStepScript): void {
    this.snapshot = { ...this.snapshot, open: true, unread: 0, activeStepId: step.id };
    if (!this.scriptedSteps.has(step.id)) {
      this.scriptedSteps.add(step.id);
      const introMsgs = step.intro.map((line) => this.buildMsg('npc', line, 'script'));
      const questionMsg = this.buildMsg('npc', step.question, 'script');
      this.snapshot = {
        ...this.snapshot,
        messages: [...this.snapshot.messages, ...introMsgs, questionMsg],
      };
    }
    this.notify();

    diagnosisBus.emit({
      projectId: '',
      action: 'NPC_STEP_OPEN',
      target: 'npc_dialog',
      parameters: { npcId: 'tech-xiaoshan', stepId: step.id, series: step.series },
    });
  }

  isStepAnswered(stepId: string): boolean {
    return this.snapshot.answeredStepIds.includes(stepId);
  }

  /** 幕或步骤是否已答对（供情景门禁在刷新恢复后判定） */
  isAnsweredAny(id: string): boolean {
    return this.snapshot.answeredActIds.includes(id) || this.snapshot.answeredStepIds.includes(id);
  }

  /** 提交步骤选项：确定性判分 → 广播 CASE_ANSWER（actId = stepId） */
  submitStepAnswer(
    step: NpcStepScript,
    option: NpcOption
  ): { verdict: NpcOption['verdict']; attempts: number } {
    const attempts = (this.snapshot.stepAttempts[step.id] ?? 0) + 1;
    const correct = option.verdict === 'best';
    const answeredStepIds =
      correct && !this.snapshot.answeredStepIds.includes(step.id)
        ? [...this.snapshot.answeredStepIds, step.id]
        : this.snapshot.answeredStepIds;

    const userMsg = this.buildMsg('user', option.text, 'feedback');
    const npcMsg = this.buildMsg('npc', option.reply, 'feedback');
    const extra: NpcMessage[] = [];
    if (!correct && attempts >= 2 && step.hint) {
      extra.push(this.buildMsg('npc', `我再说透点：${step.hint}`, 'feedback'));
    }

    this.snapshot = {
      ...this.snapshot,
      activeStepId: step.id,
      stepAttempts: { ...this.snapshot.stepAttempts, [step.id]: attempts },
      answeredStepIds,
      answerRecords: {
        ...this.snapshot.answerRecords,
        [step.id]: { optionId: option.id, verdict: option.verdict, attempts, correct },
      },
      messages: [...this.snapshot.messages, userMsg, npcMsg, ...extra],
    };
    this.persistStepState();
    this.notify();

    diagnosisBus.emit({
      projectId: '',
      action: 'CASE_ANSWER',
      target: 'npc_dialog',
      parameters: {
        npcId: 'tech-xiaoshan',
        actId: step.id,
        stepId: step.id,
        series: step.series,
        optionId: option.id,
        verdict: option.verdict,
        correct: correct ? 'true' : 'false',
        attempt: attempts,
      },
    });

    // 模块层：回填当前步的作答尝试与问答轮次（topic 只取白名单内的系列名，缺省记「其他」）
    caseStepTracker.noteAttempt(attempts);
    caseStepTracker.noteNpcAsk(typeof step.series === 'string' ? step.series : '其他', attempts);

    return { verdict: option.verdict, attempts };
  }

  private persistStepState(): void {
    try {
      const stepIds = new Set([
        ...this.snapshot.answeredStepIds,
        ...Object.keys(this.snapshot.stepAttempts),
      ]);
      const stepAnswerRecords: Record<string, NpcAnswerRecord> = {};
      stepIds.forEach((id) => {
        const record = this.snapshot.answerRecords[id];
        if (record) stepAnswerRecords[id] = record;
      });
      localStorage.setItem(
        STEP_STATE_KEY,
        JSON.stringify({
          answeredStepIds: this.snapshot.answeredStepIds,
          stepAttempts: this.snapshot.stepAttempts,
          stepAnswerRecords,
        } satisfies PersistedStepState)
      );
    } catch {
      /* 存储不可用时忽略 */
    }
  }

  /* ---------------- 自由对话历史（供 LLM 上下文） ---------------- */

  addChatTurn(role: 'user' | 'assistant', content: string): void {
    if (!content.trim()) return;
    this.chatHistory = [...this.chatHistory, { role, content }].slice(-8);
  }

  getChatHistory(): { role: 'user' | 'assistant'; content: string }[] {
    return [...this.chatHistory];
  }

  reset(): void {
    this.snapshot = { ...EMPTY };
    this.scriptedActs.clear();
    this.scriptedSteps.clear();
    this.chatHistory = [];
    try {
      localStorage.removeItem(STEP_STATE_KEY);
    } catch {
      /* 忽略 */
    }
    this.notify();
  }
}

export const npcStore = new NpcStore();
