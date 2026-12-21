/**
 * 最近一次综合区划快照（内存态）
 *
 * 植物生态分析面板每次「综合区划」成功后写入一次；「导出到平板」时随评价包一起发送。
 * 仅存活于当前页面会话，不写 localStorage（避免污染既有存储键）。
 */
import type { ZoningSnapshot } from './protocol';

let latest: ZoningSnapshot | null = null;

export function setLatestZoning(snapshot: ZoningSnapshot): void {
  latest = snapshot;
}

export function getLatestZoning(): ZoningSnapshot | null {
  return latest;
}

export function clearLatestZoning(): void {
  latest = null;
}
