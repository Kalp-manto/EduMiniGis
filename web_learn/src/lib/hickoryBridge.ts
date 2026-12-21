/**
 * 山核桃情景任务 · 教学站侧双向同步存储
 *
 * 职责：
 *   - 保存教学站本地的作答记录（localStorage，刷新后仍可显示已完成）；
 *   - 向平台 iframe 发送作答（tms:hickory-answer），平台返回判定并计入小山问答；
 *   - 接收平台推送的进度（tms:hickory-progress），把平台中的小山问答与完成幕数合并到本页；
 *   - 平台未连接时先把作答排队，平台就绪后自动补发并请求一次全量同步。
 */
import { useSyncExternalStore } from 'react';
import { HICKORY_QUESTIONS, type HickoryVerdict } from '../content/hickory.ts';

export const HICKORY_BRIDGE_VERSION = 1;
export const MSG_HICKORY_SYNC_REQUEST = 'tms:hickory-sync-request';
export const MSG_HICKORY_PROGRESS = 'tms:hickory-progress';
export const MSG_HICKORY_ANSWER = 'tms:hickory-answer';
export const MSG_HICKORY_ANSWER_RESULT = 'tms:hickory-answer-result';

export interface HickoryAnswerRecord {
  optionId: string;
  verdict: HickoryVerdict;
  attempts: number;
  correct: boolean;
}

export interface HickoryPlatformProgress {
  slug: string;
  active: boolean;
  completed: boolean;
  currentActId: string | null;
  completedActIds: string[];
  metGoalIds: string[];
  answeredQuestionIds: string[];
  answerRecords: Record<string, HickoryAnswerRecord>;
  attempts: Record<string, number>;
  score: { total: number; grade: string; finishedAt: number } | null;
  at: number;
}

export interface PendingAnswer {
  questionId: string;
  optionId: string;
}

export interface HickoryBridgeSnapshot {
  answers: Record<string, HickoryAnswerRecord>;
  pending: PendingAnswer[];
  platformReady: boolean;
  synced: boolean;
  platform: HickoryPlatformProgress | null;
  lastError: string;
  updatedAt: number;
}

const STORAGE_KEY = 'learn.hickoryProgress.v1';
const ANSWER_TIMEOUT_MS = 8000;

type Sender = (message: unknown) => boolean;

interface PendingRequest {
  id: string;
  questionId: string;
  optionId: string;
  timer: number;
}

function loadStored(): Pick<HickoryBridgeSnapshot, 'answers' | 'pending'> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { answers: {}, pending: [] };
    const parsed = JSON.parse(raw) as Partial<Pick<HickoryBridgeSnapshot, 'answers' | 'pending'>>;
    const answers: Record<string, HickoryAnswerRecord> = {};
    if (parsed.answers && typeof parsed.answers === 'object') {
      Object.entries(parsed.answers).forEach(([id, record]) => {
        if (!HICKORY_QUESTIONS[id] || !record || typeof record !== 'object') return;
        const verdict = record.verdict === 'best' || record.verdict === 'partial' || record.verdict === 'wrong'
          ? record.verdict
          : 'best';
        answers[id] = {
          optionId: typeof record.optionId === 'string' ? record.optionId : '',
          verdict,
          attempts: Number.isFinite(Number(record.attempts)) ? Math.max(1, Number(record.attempts)) : 1,
          correct: Boolean(record.correct),
        };
      });
    }
    const pending = Array.isArray(parsed.pending)
      ? parsed.pending
          .filter(
            (item): item is PendingAnswer =>
              !!item &&
              typeof item === 'object' &&
              typeof (item as PendingAnswer).questionId === 'string' &&
              typeof (item as PendingAnswer).optionId === 'string' &&
              !!HICKORY_QUESTIONS[(item as PendingAnswer).questionId],
          )
          .map((item) => ({ questionId: item.questionId, optionId: item.optionId }))
      : [];
    return { answers, pending };
  } catch {
    return { answers: {}, pending: [] };
  }
}

function makeId(): string {
  return `hickory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

class HickoryBridgeStore {
  private snapshot: HickoryBridgeSnapshot;
  private listeners = new Set<() => void>();
  private sender: Sender | null = null;
  private pendingRequests = new Map<string, PendingRequest>();
  private flushing = false;
  private readyRequested = false;
  private focusRequested = false;

  constructor() {
    this.snapshot = {
      ...loadStored(),
      platformReady: false,
      synced: false,
      platform: null,
      lastError: '',
      updatedAt: Date.now(),
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): HickoryBridgeSnapshot => this.snapshot;

  private emit(patch: Partial<HickoryBridgeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, updatedAt: Date.now() };
    this.persist();
    this.listeners.forEach((listener) => listener());
  }

  private persist(): void {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ answers: this.snapshot.answers, pending: this.snapshot.pending }),
      );
    } catch {
      /* 存储不可用时仅本次有效 */
    }
  }

  /** 由 PlatformWindow 注册向 iframe 发消息的通道；传 null 表示平台视图卸载 */
  attachPlatform(sender: Sender | null): void {
    this.sender = sender;
    if (!sender) {
      this.pendingRequests.forEach((request) => window.clearTimeout(request.timer));
      this.pendingRequests.clear();
      this.flushing = false;
      this.readyRequested = false;
      const waiter = this.resolveWaiter;
      this.resolveWaiter = null;
      waiter?.();
      this.emit({ platformReady: false, lastError: '' });
      return;
    }
    if (this.readyRequested) this.startPlatformSession();
  }

  /** 从山核桃问答卡打开平台时标记：平台就绪后先切到山核桃情景 */
  requestPlatformFocus(): void {
    this.focusRequested = true;
  }

  /** 读取并清除「需要切到山核桃情景」的标记 */
  consumePlatformFocus(): boolean {
    const requested = this.focusRequested;
    this.focusRequested = false;
    return requested;
  }

  /** 收到平台 tms:teach-ready：开始同步并补发离线期间的教学站作答 */
  onPlatformReady(): void {
    this.readyRequested = true;
    if (!this.sender) return;
    this.startPlatformSession();
  }

  private startPlatformSession(): void {
    if (!this.sender) return;
    this.emit({ platformReady: true, lastError: '' });
    this.requestSync();
    void this.flushPending();
  }

  private requestSync(): void {
    this.sender?.({
      type: MSG_HICKORY_SYNC_REQUEST,
      version: HICKORY_BRIDGE_VERSION,
      id: makeId(),
    });
  }

  /** 教学站作答：先本地记录与反馈，再排队同步到平台 */
  submitAnswer(questionId: string, optionId: string): void {
    const question = HICKORY_QUESTIONS[questionId];
    const option = question?.options.find((item) => item.id === optionId);
    if (!question || !option) return;
    if (this.snapshot.answers[questionId]?.correct) return;

    const prev = this.snapshot.answers[questionId];
    const attempts = (prev?.attempts ?? 0) + 1;
    const record: HickoryAnswerRecord = {
      optionId,
      verdict: option.verdict,
      attempts,
      correct: option.verdict === 'best',
    };
    const pending = [...this.snapshot.pending, { questionId, optionId }];
    this.emit({
      answers: { ...this.snapshot.answers, [questionId]: record },
      pending,
      lastError: '',
    });
    if (this.snapshot.platformReady) void this.flushPending();
  }

  private async flushPending(): Promise<void> {
    if (this.flushing || !this.sender || !this.snapshot.platformReady) return;
    const next = this.snapshot.pending[0];
    if (!next) return;
    this.flushing = true;
    const id = makeId();
    try {
      const sent = this.sender({
        type: MSG_HICKORY_ANSWER,
        version: HICKORY_BRIDGE_VERSION,
        id,
        questionId: next.questionId,
        optionId: next.optionId,
      });
      if (!sent) {
        this.flushing = false;
        return;
      }
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          this.pendingRequests.delete(id);
          this.resolveWaiter = null;
          this.emit({ lastError: '平台暂时没有回应，稍后会自动重试同步。' });
          resolve();
        }, ANSWER_TIMEOUT_MS);
        this.pendingRequests.set(id, {
          id,
          questionId: next.questionId,
          optionId: next.optionId,
          timer,
        });
        // 等待 receiveAnswerResult 触发时由 resolve 释放
        this.resolveWaiter = resolve;
      });
    } finally {
      this.flushing = false;
      if (this.snapshot.platformReady && this.snapshot.pending.length > 0) {
        const last = this.snapshot.lastError;
        if (!last) void this.flushPending();
      }
    }
  }

  private resolveWaiter: (() => void) | null = null;

  /** 平台返回单题判定 */
  receiveAnswerResult(message: {
    id?: string;
    ok?: boolean;
    questionId?: string;
    optionId?: string;
    verdict?: string;
    correct?: boolean;
    attempts?: number;
    message?: string;
  }): void {
    if (typeof message.id !== 'string') return;
    const request = this.pendingRequests.get(message.id);
    if (!request) return;
    window.clearTimeout(request.timer);
    this.pendingRequests.delete(message.id);
    const questionId = typeof message.questionId === 'string' ? message.questionId : request.questionId;
    const optionId = typeof message.optionId === 'string' ? message.optionId : request.optionId;
    const pending = this.snapshot.pending.filter(
      (item, index) =>
        !(item.questionId === request.questionId && item.optionId === request.optionId && index === 0),
    );
    const answers = { ...this.snapshot.answers };
    if (message.ok && HICKORY_QUESTIONS[questionId]) {
      const verdict: HickoryVerdict =
        message.verdict === 'partial' || message.verdict === 'wrong' || message.verdict === 'best'
          ? message.verdict
          : 'best';
      const prev = answers[questionId];
      answers[questionId] = {
        optionId,
        verdict,
        attempts: Number.isFinite(Number(message.attempts))
          ? Math.max(1, Number(message.attempts))
          : prev?.attempts ?? 1,
        correct: typeof message.correct === 'boolean' ? message.correct : verdict === 'best',
      };
      this.emit({
        answers,
        pending,
        lastError: '',
      });
    } else {
      this.emit({
        answers,
        pending,
        lastError: message.message || '平台未能记录这次作答。',
      });
    }
    const waiter = this.resolveWaiter;
    this.resolveWaiter = null;
    waiter?.();
  }

  /** 收到平台进度快照：合并小山问答记录、已完成幕数与评分 */
  receiveProgress(progress: HickoryPlatformProgress): void {
    if (!progress || typeof progress !== 'object') return;
    const answers = { ...this.snapshot.answers };
    const answered = new Set(progress.answeredQuestionIds ?? []);

    Object.entries(progress.answerRecords ?? {}).forEach(([id, record]) => {
      if (!HICKORY_QUESTIONS[id] || !record) return;
      const prev = answers[id];
      if (!prev || record.correct || record.attempts >= prev.attempts) {
        answers[id] = {
          optionId: typeof record.optionId === 'string' ? record.optionId : prev?.optionId ?? '',
          verdict: record.verdict,
          attempts: Math.max(1, Number(record.attempts) || 1),
          correct: Boolean(record.correct),
        };
      }
    });

    answered.forEach((id) => {
      if (!HICKORY_QUESTIONS[id]) return;
      const prev = answers[id];
      if (prev?.correct) return;
      answers[id] = {
        optionId: prev?.optionId ?? '',
        verdict: 'best',
        attempts: prev?.attempts ?? (Number(progress.attempts?.[id]) || 1),
        correct: true,
      };
    });

    const pending = this.snapshot.pending.filter((item) => !answered.has(item.questionId));
    this.emit({
      answers,
      pending,
      synced: true,
      platform: progress,
      lastError: '',
    });
  }

  clearLocalRecords(): void {
    this.pendingRequests.forEach((request) => window.clearTimeout(request.timer));
    this.pendingRequests.clear();
    this.emit({ answers: {}, pending: [], lastError: '' });
  }
}

export const hickoryBridge = new HickoryBridgeStore();

export function useHickoryBridge(): HickoryBridgeSnapshot {
  return useSyncExternalStore(
    hickoryBridge.subscribe,
    hickoryBridge.getSnapshot,
    hickoryBridge.getSnapshot,
  );
}
