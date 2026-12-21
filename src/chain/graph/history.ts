/**
 * 撤销重做（纯函数，快照式）
 *
 * - 栈里存整图快照（structuredClone），不存 diff。
 * - 上限 50 步，超出丢弃最旧。
 * - 连续同类型编辑的参数合并策略由调用方（workflowStore）决定，这里只负责快照语义。
 * - 一致性判据：JSON.stringify 逐字符相等。
 */
import type { WorkflowGraph } from './types';

export const MAX_HISTORY = 50;

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export function createHistory<T>(present: T): HistoryState<T> {
  return { past: [], present, future: [] };
}

export function snapshot<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : (JSON.parse(JSON.stringify(value)) as T);
}

/** 提交一步；与当前快照 JSON 完全相同时不入栈，返回原对象引用 */
export function commit<T>(state: HistoryState<T>, next: T, limit = MAX_HISTORY): HistoryState<T> {
  if (JSON.stringify(next) === JSON.stringify(state.present)) return state;
  const past = [...state.past, state.present];
  while (past.length > limit) past.shift();
  return { past, present: next, future: [] };
}

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  if (!state.past.length) return state;
  const past = [...state.past];
  const present = past.pop() as T;
  return { past, present, future: [state.present, ...state.future] };
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  if (!state.future.length) return state;
  const [present, ...future] = state.future;
  return { past: [...state.past, state.present], present, future };
}

export const canUndo = <T>(state: HistoryState<T>): boolean => state.past.length > 0;
export const canRedo = <T>(state: HistoryState<T>): boolean => state.future.length > 0;

/** 用于验收：图快照的逐字符 JSON */
export function graphJson(graph: WorkflowGraph): string {
  return JSON.stringify(graph);
}
