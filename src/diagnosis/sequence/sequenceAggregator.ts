/**
 * 序列层：聚合器
 *
 * 职责：把会话内的 L1 事件按时间窗切成「一段行为」，识别主题，并产出两条 L2 事件：
 * - L2_SESSION_WINDOW：这一段的时长 / 事件数 / 错误数 / 成果数 / 主导功能
 * - L2_THEME：这一段的主题（含判定证据）
 *
 * 设计约束：
 * - 纯注入式（getEvents / emit 由调用方给），不直接 import 事件总线，避免循环依赖；
 * - 计算放在浏览器空闲时间（requestIdleCallback），不阻塞交互；
 * - 页面隐藏 / 卸载时补跑一次，避免关页丢窗口；
 * - 同一窗口只产出一次（内存去重），刷新后由本机环形缓冲保证历史仍在。
 */
import type { DiagnoseEvent } from '../../types/diagnosis';
import { featureOfEvent } from '../featureDepth';
import { detectTheme } from './themeDetector';
import { SEQUENCE_CONFIG, segmentWindows, type SequenceConfig } from './windowBuffer';

/** 成果落地动作（与常规层深度 4 口径一致） */
const OUTCOME_ACTIONS = ['LAYOUT_EXPORT', 'DATA_EXPORT', 'PLANT_ZONING_EXPORT'];

export interface SequenceAggregatorDeps {
  /** 读取当前会话的已脱敏事件（应包含 L1 与 L3，聚合器内部只用 L1） */
  getEvents: () => DiagnoseEvent[];
  /** 发射 L2 事件 */
  emit: (event: Omit<DiagnoseEvent, 'sessionId' | 'userId' | 'timestamp'>) => void;
  /** 是否启用（默认启用） */
  isEnabled?: () => boolean;
}

/** 定时检查间隔（真正的计算在空闲时执行） */
const CHECK_INTERVAL_MS = 60_000;

export class SequenceAggregator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private emitted = new Set<string>();
  private started = false;

  constructor(
    private deps: SequenceAggregatorDeps,
    private config: SequenceConfig = SEQUENCE_CONFIG
  ) {}

  getConfig(): SequenceConfig {
    return { ...this.config };
  }

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.timer = setInterval(() => this.scheduleFlush(false), CHECK_INTERVAL_MS);

    // 页面隐藏 / 卸载：补跑一次，避免关页丢当前窗口
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageHide);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
    }
    this.started = false;
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') this.scheduleFlush(true);
  };

  private onPageHide = (): void => {
    this.flush(true);
  };

  /** 放到空闲时间执行，避免与交互抢主线程 */
  private scheduleFlush(force: boolean): void {
    if (!this.isEnabled()) return;
    const run = () => this.flush(force);
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
      .requestIdleCallback;
    if (typeof ric === 'function') ric(run, { timeout: 2000 });
    else setTimeout(run, 0);
  }

  private isEnabled(): boolean {
    const gate = this.deps.isEnabled;
    return gate ? gate() : true;
  }

  /**
   * 计算并产出尚未上报的窗口。
   * force=true 时（页面隐藏/卸载）把当前未满窗口之外的所有可成段窗口都算出来。
   */
  flush(force = false): void {
    if (!this.isEnabled()) return;
    let events: DiagnoseEvent[] = [];
    try {
      events = this.deps.getEvents();
    } catch {
      return;
    }
    if (!events.length) return;

    // 序列层只看常规层事件，模块层有自己的推进口径
    const l1 = events.filter((e) => !String(e.action ?? '').startsWith('L2_') && (e.layer ?? 'L1') === 'L1');
    if (l1.length < this.config.MIN_EVENTS) return;

    const windows = segmentWindows(l1, this.config);
    for (const win of windows) {
      if (this.emitted.has(win.id)) continue;
      // 非强制模式下，只处理「已经结束」的窗口：结束时间必须早于最新事件
      const latest = l1[l1.length - 1].timestamp;
      if (!force && win.end >= latest) continue;
      this.emitted.add(win.id);

      const theme = detectTheme(win.events);
      const outcomeCount = win.events.filter(
        (e) => OUTCOME_ACTIONS.includes(String(e.action ?? '')) || e.parameters?.landed === true
      ).length;
      const errorCount = win.events.filter(
        (e) => Boolean(e.metadata?.error) || e.parameters?.outcome === 'failure' || e.parameters?.status === 'failure'
      ).length;

      const featureCounts = new Map<string, number>();
      for (const event of win.events) {
        const id = featureOfEvent(event);
        if (id) featureCounts.set(id, (featureCounts.get(id) ?? 0) + 1);
      }
      const dominantFeature =
        [...featureCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

      this.deps.emit({
        projectId: '',
        layer: 'L2',
        action: 'L2_SESSION_WINDOW',
        target: `window_${win.id}`,
        parameters: {
          windowId: win.id,
          durationMs: Math.max(0, win.end - win.start),
          eventCount: win.events.length,
          errorCount,
          outcomeCount,
          dominantFeature,
          themeId: theme?.themeId ?? '',
        },
        metadata: { source: 'system' },
      });

      if (theme) {
        this.deps.emit({
          projectId: '',
          layer: 'L2',
          action: 'L2_THEME',
          target: `theme_${theme.themeId}`,
          parameters: {
            windowId: win.id,
            themeId: theme.themeId,
            label: theme.label,
            score: theme.score,
            composite: theme.composite,
            durationMs: Math.max(0, win.end - win.start),
            eventCount: win.events.length,
            errorCount,
            outcomeCount,
            evidence: theme.evidence,
          },
          metadata: { source: 'system' },
        });
      }
    }

    // 已上报窗口过多时收敛（只保留最近 200 个 id）
    if (this.emitted.size > 200) {
      const keep = [...this.emitted].slice(-200);
      this.emitted = new Set(keep);
    }
  }
}
