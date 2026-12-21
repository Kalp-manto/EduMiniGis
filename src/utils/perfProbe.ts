/**
 * 临时性能打点（默认关闭）
 *
 * 用途：定位「大量要素图层 + 打开分析坞卡顿」这类只在真实浏览器出现的长任务。
 * 默认完全静默：只有显式开启时才记录，开启方式：
 *   - URL 带 ?perfprobe=1
 *   - 或 localStorage.setItem('minigis:perfprobe', '1')
 * 读取：
 *   window.__minigisPerf.dump()    // 按 span 名聚合 + 最慢若干条 + 长任务列表
 *   window.__minigisPerf.reset()
 *
 * 只做「次数 + 耗时」记录，不改任何业务逻辑，也不写业务状态。
 */

interface Sample {
  seq: number;
  name: string;
  ms: number;
  t: number;
  meta?: Record<string, number>;
}

interface LongTask {
  seq: number;
  start: number;
  ms: number;
  /** 长任务开始时刻正在执行的 span 栈（由内到外） */
  stack: string[];
}

const KEY = 'minigis:perfprobe';
const RING = 600;
const LONG_TASK_MS = 50;

function detectEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (new URLSearchParams(window.location.search).has('perfprobe')) return true;
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export const perfProbeEnabled = detectEnabled();

const samples: Sample[] = [];
const longTasks: LongTask[] = [];
const stack: string[] = [];
let seq = 0;
let longTaskObserver: PerformanceObserver | null = null;

function push(s: Sample) {
  samples.push(s);
  if (samples.length > RING) samples.splice(0, samples.length - RING);
}

function initLongTasks() {
  if (!perfProbeEnabled || longTaskObserver || typeof PerformanceObserver === 'undefined') return;
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration < LONG_TASK_MS) continue;
        longTasks.push({ seq: seq++, start: entry.startTime, ms: entry.duration, stack: [...stack] });
        if (longTasks.length > RING) longTasks.splice(0, longTasks.length - RING);
      }
    });
    longTaskObserver.observe({ entryTypes: ['longtask'] });
  } catch {
    // 不支持 longtask 的浏览器：只保留 span 记录
  }
}

/** 只计数（用于 render 次数这类不需要耗时的点） */
export function probeCount(name: string, meta?: Record<string, number>) {
  if (!perfProbeEnabled) return;
  initLongTasks();
  push({ seq: seq++, name, ms: 0, t: performance.now(), meta });
}

export function probeBegin(): number {
  return perfProbeEnabled ? performance.now() : 0;
}

export function probeEnd(name: string, t0: number, meta?: Record<string, number>) {
  if (!perfProbeEnabled) return;
  initLongTasks();
  push({ seq: seq++, name, ms: performance.now() - t0, t: performance.now(), meta });
}

/** 包一段同步代码，记录耗时（异常也会记录，随后原样抛出） */
export function probeWrap<T>(name: string, fn: () => T, meta?: Record<string, number>): T {
  if (!perfProbeEnabled) return fn();
  const t0 = probeBegin();
  stack.push(name);
  try {
    return fn();
  } finally {
    stack.pop();
    probeEnd(name, t0, meta);
  }
}

export interface ProbeDump {
  enabled: boolean;
  spans: Array<{
    name: string;
    count: number;
    totalMs: number;
    avgMs: number;
    maxMs: number;
    lastMs: number;
  }>;
  slowest: Sample[];
  longTasks: LongTask[];
}

function dump(): ProbeDump {
  const byName = new Map<string, { count: number; totalMs: number; maxMs: number; lastMs: number }>();
  for (const s of samples) {
    const cur = byName.get(s.name) ?? { count: 0, totalMs: 0, maxMs: 0, lastMs: 0 };
    cur.count += 1;
    cur.totalMs += s.ms;
    if (s.ms > cur.maxMs) cur.maxMs = s.ms;
    cur.lastMs = s.ms;
    byName.set(s.name, cur);
  }
  const spans = [...byName.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      totalMs: +v.totalMs.toFixed(1),
      avgMs: +(v.totalMs / Math.max(1, v.count)).toFixed(2),
      maxMs: +v.maxMs.toFixed(1),
      lastMs: +v.lastMs.toFixed(1),
    }))
    .sort((a, b) => b.totalMs - a.totalMs);
  const slowest = [...samples]
    .filter((s) => s.ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 25)
    .map((s) => ({ ...s, ms: +s.ms.toFixed(1) }));
  return { enabled: perfProbeEnabled, spans, slowest, longTasks: longTasks.map((l) => ({ ...l, ms: +l.ms.toFixed(1) })) };
}

function reset() {
  samples.length = 0;
  longTasks.length = 0;
  seq = 0;
}

if (perfProbeEnabled && typeof window !== 'undefined') {
  initLongTasks();
  (window as unknown as { __minigisPerf: unknown }).__minigisPerf = { dump, reset };
}
