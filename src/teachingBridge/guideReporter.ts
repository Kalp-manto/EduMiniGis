/**
 * 引导锚点上报器（平台侧唯一新增的运行时能力）
 *
 * 只做两件事：
 *   1. 引导开启期间，把带 data-guide-anchor 的元素的实际视口矩形上报给宿主；
 *   2. 把锚点上的点击事件上报给宿主，供宿主判断步骤完成。
 *
 * 不改变任何分析、符号、布局与任务链行为；不在 iframe 内或宿主关闭引导时完全不工作。
 * 位置是实时测量的：定时轮询 + pointermove/wheel/scroll/resize/MutationObserver 触发，
 * 因此页面滚动、窗口缩放、面板开合、地图平移缩放、可拖动窗口移动都会在下一帧更新。
 */
import {
  MSG_GUIDE_ANCHORS,
  MSG_GUIDE_CLICK,
  MSG_GUIDE_START,
  MSG_GUIDE_REVEAL,
  TEACH_BRIDGE_VERSION,
  isGuideControlMessage,
  isGuideRevealMessage,
  type GuideAnchorRect,
  type GuideAnchorsMessage,
  type GuideClickMessage,
} from './protocol';
import { isAllowedHostOrigin, isTeachingBridgeEnabled, teachingHostOrigins } from './config';

/** 轮询间隔：覆盖地图拖动、面板过渡等没有 DOM 变化但位置在变的情况 */
const POLL_MS = 150;
/** 面板动画结束前后补发几次，避免首帧位置不准 */
const BURST_DELAYS = [0, 120, 360, 800];

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[inert]')) return false;
  const rects = el.getClientRects();
  if (!rects.length) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  return true;
}

class GuideAnchorReporter {
  private installed = false;
  private active = false;
  private seq = 0;
  private timer: number | null = null;
  private burstTimers: number[] = [];
  private raf = 0;
  private lastSignature = '';
  private observer: MutationObserver | null = null;

  install(): void {
    if (this.installed || typeof window === 'undefined') return;
    if (window.self === window.top) return;
    if (!isTeachingBridgeEnabled()) return;
    this.installed = true;
    window.addEventListener('message', this.handleMessage);
  }

  uninstall(): void {
    if (!this.installed) return;
    this.installed = false;
    this.stop();
    window.removeEventListener('message', this.handleMessage);
  }

  private handleMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent) return;
    if (!isAllowedHostOrigin(event.origin)) return;
    const data = event.data as { type?: string; version?: number } | null;
    if (!data || typeof data !== 'object') return;

    if (isGuideControlMessage(data)) {
      if (data.type === MSG_GUIDE_START) this.start();
      else this.stop();
      return;
    }
    if (isGuideRevealMessage(data)) {
      this.reveal(data.id);
    }
  };

  private start(): void {
    if (this.active) return;
    this.active = true;
    this.lastSignature = '';
    window.addEventListener('scroll', this.requestMeasure, true);
    window.addEventListener('resize', this.requestMeasure, true);
    window.addEventListener('pointermove', this.requestMeasure, true);
    window.addEventListener('wheel', this.requestMeasure, true);
    document.addEventListener('click', this.handleClick, true);
    this.observer = new MutationObserver(this.requestMeasure);
    this.observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'data-guide-anchor'],
    });
    this.timer = window.setInterval(() => this.measure(false), POLL_MS);
    BURST_DELAYS.forEach((delay) => {
      this.burstTimers.push(window.setTimeout(() => this.measure(false), delay));
    });
    this.measure(true);
  }

  private stop(): void {
    if (!this.active) return;
    this.active = false;
    window.removeEventListener('scroll', this.requestMeasure, true);
    window.removeEventListener('resize', this.requestMeasure, true);
    window.removeEventListener('pointermove', this.requestMeasure, true);
    window.removeEventListener('wheel', this.requestMeasure, true);
    document.removeEventListener('click', this.handleClick, true);
    this.observer?.disconnect();
    this.observer = null;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.burstTimers.forEach((id) => window.clearTimeout(id));
    this.burstTimers = [];
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  /**
   * 外部触发一次测量（例如地图 move/zoom）。
   * 只影响测量时机，不改变上报内容与业务行为。
   */
  poke(): void {
    this.requestMeasure();
  }

  private requestMeasure = (): void => {
    if (!this.active || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.measure(false);
    });
  };

  private handleClick = (event: MouseEvent): void => {
    if (!this.active) return;
    const target = event.target as Element | null;
    const el = target?.closest?.('[data-guide-anchor]') as HTMLElement | null;
    if (!el) return;
    const id = el.getAttribute('data-guide-anchor');
    if (!id) return;
    const payload: GuideClickMessage = {
      type: MSG_GUIDE_CLICK,
      version: TEACH_BRIDGE_VERSION,
      id,
      at: Date.now(),
    };
    this.post(payload);
    // 点击后界面可能展开/跳转，补测两次
    window.setTimeout(() => this.measure(true), 80);
    window.setTimeout(() => this.measure(true), 320);
  };

  private reveal(id: string): void {
    const el = document.querySelector(`[data-guide-anchor="${CSS.escape(id)}"]`) as HTMLElement | null;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    } catch {
      el.scrollIntoView();
    }
    window.setTimeout(() => this.measure(true), 180);
    window.setTimeout(() => this.measure(true), 520);
  }

  private measure(force: boolean): void {
    if (!this.active) return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-guide-anchor]'));
    const anchors: GuideAnchorRect[] = [];
    for (const el of nodes) {
      const id = el.getAttribute('data-guide-anchor');
      if (!id) continue;
      if (!isElementVisible(el)) continue;
      const r = el.getBoundingClientRect();
      anchors.push({
        id,
        x: Math.round(r.left * 10) / 10,
        y: Math.round(r.top * 10) / 10,
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
      });
    }
    const viewport = { w: window.innerWidth, h: window.innerHeight };
    const signature = `${viewport.w}x${viewport.h}|${anchors
      .map((a) => `${a.id}:${a.x},${a.y},${a.w},${a.h}`)
      .join(';')}`;
    if (!force && signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.seq += 1;
    const payload: GuideAnchorsMessage = {
      type: MSG_GUIDE_ANCHORS,
      version: TEACH_BRIDGE_VERSION,
      seq: this.seq,
      viewport,
      anchors,
      at: Date.now(),
    };
    this.post(payload);
  }

  private post(payload: unknown): void {
    teachingHostOrigins().forEach((origin) => {
      try {
        window.parent.postMessage(payload, origin);
      } catch {
        /* origin 不匹配时浏览器直接忽略 */
      }
    });
  }
}

export const guideAnchorReporter = new GuideAnchorReporter();
