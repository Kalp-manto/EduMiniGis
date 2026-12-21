import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { GuideAnchorRef, GuideStep } from '../guide/steps';
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion';

export interface PlatformAnchorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  steps: GuideStep[];
  /** 平台上报的锚点（iframe 视口 CSS 像素） */
  anchors: Record<string, PlatformAnchorRect>;
  /** 平台 iframe 内部视口尺寸 */
  viewport: { w: number; h: number } | null;
  frameRef: RefObject<HTMLIFrameElement | null>;
  lastClick: { id: string; at: number } | null;
  presetDoneAt: number;
  onReveal: (anchorId: string) => void;
  onClose: () => void;
}

const CARD_WIDTH = 360;
const CARD_HEIGHT = 250;
const GAP = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 读教学站自身元素；隐藏、折叠、尺寸过小都视为不存在 */
function measureHostAnchor(id: string): Rect | null {
  const el = document.querySelector(`[data-guide-anchor="${CSS.escape(id)}"]`) as HTMLElement | null;
  if (!el) return null;
  if (el.closest('[inert]')) return null;
  const rects = el.getClientRects();
  if (!rects.length) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function intersects(a: Rect, b: Rect, margin: number): boolean {
  return !(
    a.left + a.width + margin <= b.left ||
    b.left + b.width + margin <= a.left ||
    a.top + a.height + margin <= b.top ||
    b.top + b.height + margin <= a.top
  );
}

function placeCard(hole: Rect | null, vw: number, vh: number, cw: number, ch: number): { left: number; top: number } {
  const candidates: Array<{ left: number; top: number }> = [];
  if (hole) {
    candidates.push({ left: hole.left, top: hole.top + hole.height + GAP });
    candidates.push({ left: hole.left, top: hole.top - ch - GAP });
    candidates.push({ left: hole.left + hole.width + GAP, top: hole.top });
    candidates.push({ left: hole.left - cw - GAP, top: hole.top });
  }
  candidates.push({ left: vw - cw - 20, top: vh - ch - 20 });
  candidates.push({ left: 20, top: vh - ch - 20 });
  candidates.push({ left: vw - cw - 20, top: 58 });
  candidates.push({ left: 20, top: 58 });

  for (const raw of candidates) {
    const left = clamp(raw.left, 12, vw - cw - 12);
    const top = clamp(raw.top, 12, vh - Math.min(ch, vh - 24) - 12);
    const box = { left, top, width: cw, height: Math.min(ch, vh - 24) };
    if (hole && intersects(box, hole, 8)) continue;
    return { left, top };
  }
  return { left: clamp(vw / 2 - cw / 2, 12, vw - cw - 12), top: 12 };
}

export function GuideOverlay({
  steps,
  anchors,
  viewport,
  frameRef,
  lastClick,
  presetDoneAt,
  onReveal,
  onClose,
}: Props) {
  const reduced = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [autoHit, setAutoHit] = useState(false);
  const [tick, setTick] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const startedAtRef = useRef(Date.now());
  const autoTimerRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [cardSize, setCardSize] = useState({ w: 0, h: 0 });

  // 实测卡片尺寸：内容随步骤/状态变化，排位前必须拿到真实高度
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setCardSize((prev) => (Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const step = steps[index];
  const isLast = index >= steps.length - 1;

  // 教学站自身元素也会被拖动/滚动/抽屉开合影响，持续重测
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 120);
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
  }, []);

  // 每一步重新计时，避免用上一步的点击/预置结果误判
  useEffect(() => {
    startedAtRef.current = Date.now();
    setAutoHit(false);
    if (autoTimerRef.current) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, [index]);

  const resolve = useCallback(
    (ref: GuideAnchorRef | undefined): Rect | null => {
      if (!ref) return null;
      if (ref.scope === 'host') return measureHostAnchor(ref.id);
      const frame = frameRef.current;
      const reported = anchors[ref.id];
      if (!frame || !reported || !viewport) return null;
      const fr = frame.getBoundingClientRect();
      if (fr.width < 2 || fr.height < 2 || viewport.w < 1 || viewport.h < 1) return null;
      const sx = fr.width / viewport.w;
      const sy = fr.height / viewport.h;
      const left = fr.left + reported.x * sx;
      const top = fr.top + reported.y * sy;
      const width = reported.w * sx;
      const height = reported.h * sy;
      if (width < 2 || height < 2) return null;
      // 锚点超出 iframe 可视范围时视为不可见，不画错位的框
      if (left + width < fr.left || top + height < fr.top || left > fr.right || top > fr.bottom) return null;
      return { left, top, width, height };
    },
    // tick 用于让教学站元素每 120ms 重算一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [anchors, frameRef, viewport, tick],
  );

  const hole = useMemo(() => resolve(step?.anchor), [resolve, step]);
  const missing = Boolean(step?.anchor) && !hole;
  // 目标未出现时给平台窗口留出恢复用洞口，让学生能展开/打开对应面板；
  // 这是恢复态，不是高亮态，界面上会明确提示。
  const recoveryHole = missing ? resolve({ scope: 'host', id: 'host-frame' }) : null;
  const cut = hole ?? recoveryHole;
  const isRecovery = !hole && Boolean(recoveryHole);

  const autoDone = useMemo(() => {
    if (!step?.auto) return false;
    const since = startedAtRef.current;
    if (step.auto.kind === 'preset-done') return presetDoneAt > since;
    if (step.auto.kind === 'anchor-click') {
      return Boolean(lastClick && lastClick.id === step.auto.anchor.id && lastClick.at >= since);
    }
    return Boolean(resolve(step.auto.anchor));
  }, [lastClick, presetDoneAt, resolve, step]);

  const goNext = useCallback(() => {
    if (autoTimerRef.current) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (isLast) {
      onClose();
      return;
    }
    setIndex((n) => Math.min(n + 1, steps.length - 1));
  }, [isLast, onClose, steps.length]);

  // 用 ref 保存 goNext，避免父组件重渲染导致 700ms 定时器被反复重置
  const goNextRef = useRef(goNext);
  useEffect(() => {
    goNextRef.current = goNext;
  }, [goNext]);

  useEffect(() => {
    if (!autoDone) return;
    setAutoHit(true);
    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      goNextRef.current();
    }, 700);
    return () => {
      if (autoTimerRef.current) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
    };
    // index 必须参与：相邻两步的自动条件可能同时为真（如面板已开），
    // 只依赖 autoDone 会因布尔值未变化而漏掉新一步的定时器。
  }, [autoDone, index]);

  // 目标在平台内部可滚动区域外时不画错位框，但要主动把它滚进可视区
  useEffect(() => {
    if (!step || step.anchor?.scope !== 'platform') return;
    const id = step.anchor.id;
    const t1 = window.setTimeout(() => onReveal(id), 180);
    const t2 = window.setTimeout(() => onReveal(id), 900);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [index, step, onReveal]);

  // Esc 随时退出
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 暗区滚轮不穿透到教学站页面
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (event: WheelEvent) => {
      if (cardRef.current?.contains(event.target as Node)) return;
      event.preventDefault();
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    cardRef.current?.focus();
  }, [index]);

  if (!step) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // 卡片内容长度随步骤变化，必须用实测宽高排位；否则固定估值会低估高度，
  // 卡片可能压在挖洞上，把「下一步要点的高亮区」挡住。
  const cardWidth = cardSize.w || Math.min(CARD_WIDTH, vw - 24);
  const cardHeight = cardSize.h || Math.min(CARD_HEIGHT, vh - 24);
  const cardPos = placeCard(cut, vw, vh, cardWidth, cardHeight);

  const cutLeft = cut ? clamp(cut.left, 0, vw) : 0;
  const cutTop = cut ? clamp(cut.top, 0, vh) : 0;
  const cutRight = cut ? clamp(cut.left + cut.width, 0, vw) : 0;
  const cutBottom = cut ? clamp(cut.top + cut.height, 0, vh) : 0;

  const darkRects: Rect[] = cut
    ? [
        { left: 0, top: 0, width: vw, height: cutTop },
        { left: 0, top: cutBottom, width: vw, height: Math.max(0, vh - cutBottom) },
        { left: 0, top: cutTop, width: cutLeft, height: Math.max(0, cutBottom - cutTop) },
        { left: cutRight, top: cutTop, width: Math.max(0, vw - cutRight), height: Math.max(0, cutBottom - cutTop) },
      ]
    : [{ left: 0, top: 0, width: vw, height: vh }];

  const statusText = (() => {
    if (!step.anchor) return '本步只需阅读，完成后结束引导。';
    if (isRecovery) {
      return '未检测到目标位置。请先在平台中打开或展开对应面板；目标出现后高亮会自动跟上。';
    }
    if (!step.auto) return '本步无法从界面事件可靠判定，请自行核对后点「下一步」。';
    if (autoHit) return '已检测到操作完成，正在进入下一步…';
    return '正在检测这一步是否完成…若长时间没有反应，可点「下一步」继续。';
  })();

  const anchorId = step.anchor?.scope === 'platform' ? step.anchor.id : null;

  return createPortal(
    <div
      ref={rootRef}
      className={`guide-overlay${reduced ? ' guide-no-motion' : ''}`}
      data-guide-overlay
    >
      {darkRects.map((r, i) =>
        r.width > 0 && r.height > 0 ? (
          <div
            key={i}
            className="guide-dark"
            style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        ) : null,
      )}

      {cut ? (
        <div
          className={`guide-ring${isRecovery ? ' guide-ring-recovery' : ''}`}
          style={{ left: cutLeft, top: cutTop, width: Math.max(0, cutRight - cutLeft), height: Math.max(0, cutBottom - cutTop) }}
        />
      ) : null}

      <div
        ref={cardRef}
        className="guide-card"
        role="dialog"
        aria-modal="true"
        aria-label={`操作引导：${step.title}`}
        tabIndex={-1}
        style={{
          left: cardPos.left,
          top: cardPos.top,
          width: cardWidth,
          maxHeight: vh - 24,
        }}
      >
        <div className="guide-card-head">
          <span className="guide-progress">
            操作引导 · {index + 1}/{steps.length}
          </span>
          <button type="button" className="guide-close" onClick={onClose} aria-label="退出引导（Esc）">
            ✕
          </button>
        </div>
        <div className="guide-card-label">{step.card}</div>
        <h3 className="guide-title">{step.title}</h3>
        <p className="guide-body">{step.body}</p>
        <div className="guide-basis">
          <strong>完成依据</strong>
          <span>{step.basis}</span>
        </div>
        {isRecovery && step.fallback ? <div className="guide-fallback">{step.fallback}</div> : null}
        <div className={`guide-status${autoHit ? ' is-done' : ''}${isRecovery ? ' is-warning' : ''}`}>
          {statusText}
        </div>
        <div className="guide-actions">
          <button type="button" className="guide-btn" onClick={() => setIndex((n) => Math.max(0, n - 1))} disabled={index === 0}>
            上一步
          </button>
          <button
            type="button"
            className="guide-btn"
            onClick={() => {
              setSkipped((n) => n + 1);
              goNext();
            }}
          >
            跳过本步
          </button>
          {isRecovery && anchorId ? (
            <button type="button" className="guide-btn guide-btn-ghost" onClick={() => onReveal(anchorId)}>
              让平台定位
            </button>
          ) : null}
          <button type="button" className="guide-btn guide-btn-primary" onClick={goNext}>
            {isLast ? '完成引导' : step.auto ? '下一步（手动）' : '下一步'}
          </button>
        </div>
        {skipped > 0 ? <div className="guide-skip-note">本次已跳过 {skipped} 步，可随时点「上一步」回看。</div> : null}
      </div>
    </div>,
    document.body,
  );
}
