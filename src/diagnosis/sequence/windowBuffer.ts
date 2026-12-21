/**
 * 序列层：时间窗切分
 *
 * 口径（可调常量，见 SEQUENCE_CONFIG）：
 * - 相邻事件间隔 > IDLE_GAP_MS 视为「离开了」，断开成新段；
 * - 每段按 WINDOW_MS 切块，块内事件数 < MIN_EVENTS 不成段（避免把一次点击当成行为）；
 * - 单块最多 MAX_EVENTS 条，超出截断（防止长时间挂机产生超大块）。
 *
 * 纯函数，不读时钟以外的外部状态。
 */
import type { DiagnoseEvent } from '../../types/diagnosis';

export interface SequenceConfig {
  /** 时间窗长度 */
  WINDOW_MS: number;
  /** 活动间隔超过该值即断开（等价于空闲阈值） */
  IDLE_GAP_MS: number;
  /** 成段最少事件数 */
  MIN_EVENTS: number;
  /** 单窗口最大事件数 */
  MAX_EVENTS: number;
}

/** 默认参数：10 分钟窗口 / 5 分钟空闲断开 / ≥3 条事件成段 */
export const SEQUENCE_CONFIG: SequenceConfig = {
  WINDOW_MS: 10 * 60 * 1000,
  IDLE_GAP_MS: 5 * 60 * 1000,
  MIN_EVENTS: 3,
  MAX_EVENTS: 200,
};

export interface BehaviorWindow {
  /** 稳定 id：同一窗口重复计算不会重复产出 */
  id: string;
  start: number;
  end: number;
  events: DiagnoseEvent[];
}

/** 把事件切成行为窗口；输入需已按时间升序或不排序（内部会排序） */
export function segmentWindows(
  events: DiagnoseEvent[],
  config: SequenceConfig = SEQUENCE_CONFIG
): BehaviorWindow[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);

  // 1) 按空闲间隔切成连续段
  const runs: DiagnoseEvent[][] = [];
  let current: DiagnoseEvent[] = [];
  for (const event of sorted) {
    const last = current[current.length - 1];
    if (last && event.timestamp - last.timestamp > config.IDLE_GAP_MS) {
      if (current.length) runs.push(current);
      current = [];
    }
    current.push(event);
  }
  if (current.length) runs.push(current);

  // 2) 每段按窗口长度切块
  const windows: BehaviorWindow[] = [];
  for (const run of runs) {
    const origin = run[0].timestamp;
    const buckets = new Map<number, DiagnoseEvent[]>();
    for (const event of run) {
      const idx = Math.floor((event.timestamp - origin) / config.WINDOW_MS);
      const list = buckets.get(idx) ?? [];
      if (list.length < config.MAX_EVENTS) list.push(event);
      buckets.set(idx, list);
    }
    for (const [idx, list] of buckets) {
      if (list.length < config.MIN_EVENTS) continue;
      const start = origin + idx * config.WINDOW_MS;
      const end = list[list.length - 1].timestamp;
      windows.push({ id: `w_${start}_${end}`, start, end, events: list });
    }
  }

  return windows.sort((a, b) => a.start - b.start);
}
