/**
 * 情景任务成绩存储（localStorage 持久化 + 订阅快照）
 *
 * 一局任务只在结算时写入一条记录；同一案例保留最近 20 次，
 * 供徽章页展示本次评价、学习诊断「情景评价」浏览历史与成绩差异。
 */
import { diffRecords, makeScoreId } from './caseScoreTypes';
import type { CaseScoreDiff, CaseScoreRecord } from './caseScoreTypes';

const KEY = 'case_scores_v1';
const MAX_PER_CASE = 20;

interface StoredData {
  recordsByCase: Record<string, CaseScoreRecord[]>;
}

export interface CaseScoreSnapshot extends StoredData {
  version: number;
}

function load(): StoredData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { recordsByCase: {} };
    const parsed = JSON.parse(raw) as Partial<StoredData>;
    return parsed.recordsByCase && typeof parsed.recordsByCase === 'object'
      ? { recordsByCase: parsed.recordsByCase }
      : { recordsByCase: {} };
  } catch {
    return { recordsByCase: {} };
  }
}

class CaseScoreStore {
  private snapshot: CaseScoreSnapshot = { ...load(), version: 0 };
  private listeners: Set<() => void> = new Set();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  private persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ recordsByCase: this.snapshot.recordsByCase }));
    } catch (error) {
      console.warn('[caseScoreStore] 成绩持久化失败:', error);
    }
  }

  getSnapshot(): CaseScoreSnapshot {
    return { ...this.snapshot, recordsByCase: { ...this.snapshot.recordsByCase } };
  }

  /** 按案例取成绩（新→旧） */
  getRecords(caseSlug: string): CaseScoreRecord[] {
    return this.snapshot.recordsByCase[caseSlug] ?? [];
  }

  getLatest(caseSlug: string): CaseScoreRecord | null {
    return this.getRecords(caseSlug)[0] ?? null;
  }

  /** 写入一条成绩（同一 finishedAt 视为同一局，覆盖） */
  save(record: CaseScoreRecord): void {
    const prev = this.getRecords(record.caseSlug).filter((r) => r.id !== record.id);
    const next = [record, ...prev].sort((a, b) => b.finishedAt - a.finishedAt).slice(0, MAX_PER_CASE);
    this.snapshot = {
      recordsByCase: { ...this.snapshot.recordsByCase, [record.caseSlug]: next },
      version: this.snapshot.version + 1,
    };
    this.persist();
    this.notify();
  }

  /** 回填 AI 评语 */
  updateComment(id: string, caseSlug: string, comment: string): void {
    const list = this.getRecords(caseSlug);
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const updated: CaseScoreRecord = { ...list[idx], aiComment: comment, aiCommentAt: Date.now() };
    const next = [...list];
    next[idx] = updated;
    this.snapshot = {
      recordsByCase: { ...this.snapshot.recordsByCase, [caseSlug]: next },
      version: this.snapshot.version + 1,
    };
    this.persist();
    this.notify();
  }

  /** 取某次成绩（无则 null） */
  find(caseSlug: string, id: string): CaseScoreRecord | null {
    return this.getRecords(caseSlug).find((r) => r.id === id) ?? null;
  }

  /** 两次成绩差异（prev → next） */
  diff(prevId: string, nextId: string, caseSlug: string): CaseScoreDiff | null {
    const prev = this.find(caseSlug, prevId);
    const next = this.find(caseSlug, nextId);
    if (!prev || !next) return null;
    return diffRecords(prev, next);
  }

  clear(caseSlug?: string): void {
    if (caseSlug) {
      const { [caseSlug]: _removed, ...rest } = this.snapshot.recordsByCase;
      this.snapshot = { recordsByCase: rest, version: this.snapshot.version + 1 };
    } else {
      this.snapshot = { recordsByCase: {}, version: this.snapshot.version + 1 };
    }
    this.persist();
    this.notify();
  }
}

export const caseScoreStore = new CaseScoreStore();

export { makeScoreId as makeCaseScoreId };
