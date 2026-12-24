/**
 * 平台内情景按键指引遮罩。
 *
 * 单一全屏暗层用 luminance mask 挖出所有允许操作区域的并集；暗层不接收指针，
 * document capture 再拦截目标区域之外的鼠标、滚轮与键盘，防止只靠视觉遮罩绕过。
 * 主目标与附加允许区域分开记录：后者保持明亮，但金色轮廓只强调当前主目标。
 * 本组件不调用任何业务 action，也不写入完成事件。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CaseAct, CaseDef } from './types';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import type { DiagnoseEvent } from '../types/diagnosis';
import { buildCaseGuideSteps, type CaseGuideStep } from './caseGuide';
import { useAppSettings } from '../ui/appSettings';
import { useChainStore } from '../chain/chainStore';

interface Rect { left: number; top: number; width: number; height: number }

interface Props {
  def: CaseDef;
  act: CaseAct;
  goalMet: Record<string, boolean>;
  onClose: () => void;
}

const GAP = 6;
const CARD_WIDTH = 370;

function queryTargets(selectors: string[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const selector of selectors) {
    let nodes: NodeListOf<HTMLElement>;
    try {
      nodes = document.querySelectorAll<HTMLElement>(selector);
    } catch {
      continue;
    }
    nodes.forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      out.push(el);
    });
  }
  return out;
}

function visibleRect(el: HTMLElement): Rect | null {
  if (!el.isConnected || el.closest('[aria-hidden="true"]') || el.closest('[inert]')) return null;
  const rects = el.getClientRects();
  if (!rects.length) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 3 || r.height < 3) return null;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
  const left = Math.max(0, r.left - GAP);
  const top = Math.max(0, r.top - GAP);
  const right = Math.min(window.innerWidth, r.right + GAP);
  const bottom = Math.min(window.innerHeight, r.bottom + GAP);
  if (right - left < 3 || bottom - top < 3) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function intersects(a: Rect, b: Rect, pad = 8): boolean {
  return !(a.left + a.width + pad <= b.left || b.left + b.width + pad <= a.left ||
    a.top + a.height + pad <= b.top || b.top + b.height + pad <= a.top);
}

function placeCard(holes: Rect[], vw: number, vh: number, size: { w: number; h: number }): Rect {
  const w = Math.min(size.w || CARD_WIDTH, vw - 24);
  const h = Math.min(size.h || 240, vh - 24);
  const primary = holes[0];
  const candidates: Rect[] = [];
  if (primary) {
    candidates.push(
      { left: primary.left, top: primary.top + primary.height + 14, width: w, height: h },
      { left: primary.left, top: primary.top - h - 14, width: w, height: h },
      { left: primary.left + primary.width + 14, top: primary.top, width: w, height: h },
      { left: primary.left - w - 14, top: primary.top, width: w, height: h },
    );
  }
  candidates.push(
    { left: vw - w - 18, top: vh - h - 58, width: w, height: h },
    { left: 18, top: vh - h - 58, width: w, height: h },
    { left: vw - w - 18, top: 64, width: w, height: h },
    { left: 18, top: 64, width: w, height: h },
  );
  for (const raw of candidates) {
    const left = Math.max(12, Math.min(raw.left, vw - w - 12));
    const top = Math.max(12, Math.min(raw.top, vh - h - 12));
    const box = { left, top, width: w, height: h };
    if (!holes.some((hole) => intersects(box, hole))) return box;
  }
  return { left: Math.max(12, (vw - w) / 2), top: 18, width: w, height: Math.min(h, vh - 36) };
}

function exactMatches(event: DiagnoseEvent, exact?: Record<string, string | number>): boolean {
  if (!exact) return true;
  return Object.entries(exact).every(([key, expected]) => {
    const actual = event.parameters?.[key];
    return String(actual) === String(expected);
  });
}

export function CaseGuideOverlay({ def, act, goalMet, onClose }: Props) {
  const { settings } = useAppSettings();
  // 本次指引期间即使开启模型编辑器，也保持步骤列表稳定；重开指引后再读取新状态。
  const [initialOptions] = useState(() => ({ modelEditorEnabled: settings.features.modelEditor }));
  const steps = useMemo(
    () => buildCaseGuideSteps(def, act, initialOptions),
    [def, act, initialOptions],
  );
  return <CaseGuideRunner key={`${def.slug}-${act.id}`} steps={steps} goalMet={goalMet} onClose={onClose} />;
}

interface RunnerProps {
  steps: CaseGuideStep[];
  goalMet: Record<string, boolean>;
  onClose: () => void;
}

function CaseGuideRunner({ steps, goalMet, onClose }: RunnerProps) {
  const [index, setIndex] = useState(0);
  const [holes, setHoles] = useState<Rect[]>([]);
  const [targetHoles, setTargetHoles] = useState<Rect[]>([]);
  const [tick, setTick] = useState(0);
  const [cardSize, setCardSize] = useState({ w: CARD_WIDTH, h: 0 });
  const [warn, setWarn] = useState('');
  const chainRuntime = useChainStore((s) => s.runtime);
  const activeChainId = useChainStore((s) => s.chainId);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const indexRef = useRef(index);
  const advancingRef = useRef(false);
  const absentGraceUntilRef = useRef(0);
  const lastScrollAtRef = useRef(0);
  const eventCountRef = useRef(0);
  indexRef.current = index;
  const step = steps[Math.min(index, steps.length - 1)];

  const selectors = useMemo(() => {
    if (!step) return [];
    return [...(step.target ? [step.target] : []), ...(step.allow ?? [])];
  }, [step]);

  const measure = useCallback(() => {
    const els = queryTargets(selectors);
    const rects = els.map(visibleRect).filter((r): r is Rect => !!r);
    const primaryRects = step?.target
      ? queryTargets([step.target]).map(visibleRect).filter((r): r is Rect => !!r)
      : [];
    const sameRects = (prev: Rect[], next: Rect[]) =>
      prev.length === next.length && prev.every((r, i) =>
        Math.abs(r.left - next[i]!.left) < 0.5 && Math.abs(r.top - next[i]!.top) < 0.5 &&
        Math.abs(r.width - next[i]!.width) < 0.5 && Math.abs(r.height - next[i]!.height) < 0.5);
    setHoles((prev) => (sameRects(prev, rects) ? prev : rects));
    setTargetHoles((prev) => (sameRects(prev, primaryRects) ? prev : primaryRects));
    // 目标已挂载但位于滚动容器外时，定时把它滚入视野；节流避免平滑滚动互相打断。
    const first = queryTargets(selectors)[0];
    if (first && !visibleRect(first) && performance.now() - lastScrollAtRef.current > 900) {
      lastScrollAtRef.current = performance.now();
      try { first.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); } catch { /* noop */ }
    }
    // 即使矩形不变也推进 tick：visible/dom-change 完成条件需要周期重评。
    setTick((n) => (n + 1) % 1_000_000);
  }, [selectors, step?.target]);

  useEffect(() => {
    advancingRef.current = false;
    indexRef.current = index;
    absentGraceUntilRef.current = performance.now() + 450;
    eventCountRef.current = 0;
    setWarn('');
    measure();
    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 420);
    const t3 = window.setTimeout(measure, 900);
    const first = queryTargets(selectors)[0];
    if (first) {
      try { first.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } catch { /* noop */ }
    }
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); };
  }, [index, selectors, measure]);

  useEffect(() => {
    const timer = window.setInterval(measure, 150);
    const onResize = () => { setTick((n) => n + 1); measure(); };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [measure]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.min(CARD_WIDTH, window.innerWidth - 24);
      const h = el.offsetHeight;
      setCardSize((prev) => Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index]);

  const advance = useCallback(() => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    if (indexRef.current >= steps.length - 1) {
      onClose();
      return;
    }
    indexRef.current += 1;
    setIndex(indexRef.current);
  }, [onClose, steps.length]);

  // 已完成目标对应的“打开 NPC/回答”步骤整段跳过。
  useEffect(() => {
    if (step?.skipIfGoalMet && goalMet[step.skipIfGoalMet]) advance();
  }, [step, goalMet, advance]);

  // goal / visible / chain / dom 自动完成。tick 每 150ms 主动重评，
  // 不依赖 store 更新是否触发 React 渲染，也不依赖 holes 是否变化。
  useEffect(() => {
    if (!step) return;
    const c = step.completion;
    let done = false;
    if (c.kind === 'goal') done = !!goalMet[c.goalId];
    else if (c.kind === 'chain-done') {
      const status = chainRuntime?.steps[c.stepId]?.status;
      const row = queryTargets([`[data-testid="chain-step-${c.stepId}"]`])[0];
      done = activeChainId === c.chainId && (status === 'done' || row?.getAttribute('data-status') === 'done');
    } else if (c.kind === 'chain-param') {
      const value = chainRuntime?.params[`${c.stepId}:${c.paramKey}`];
      done = activeChainId === c.chainId && value !== undefined && String(value) !== '2';
    } else if (c.kind === 'chain-slot') {
      const slot = chainRuntime?.slots[`${c.stepId}:${c.reqId}`];
      const select = queryTargets([`[data-testid="chain-slot-${c.stepId}-${c.reqId}"]`])[0] as HTMLSelectElement | undefined;
      done = activeChainId === c.chainId && ((!!slot && slot.state !== 'empty') || !!select?.value);
    } else if (c.kind === 'visible') {
      const el = queryTargets([c.target])[0];
      const blockedBy = c.absent ? queryTargets([c.absent]).some((node) => !!visibleRect(node)) : false;
      done = !!el && !!visibleRect(el) && !blockedBy;
    } else if (c.kind === 'absent') {
      const absentSelectors = [c.target, ...(c.alsoAbsent ? [c.alsoAbsent] : [])];
      done = performance.now() >= absentGraceUntilRef.current
        && !queryTargets(absentSelectors).some((el) => !!visibleRect(el));
    } else if (c.kind === 'dom-change') {
      const el = queryTargets([c.target])[0] as HTMLInputElement | HTMLSelectElement | undefined;
      done = !!el && el.value === c.value;
    } else if (c.kind === 'nonempty-value') {
      const el = queryTargets([c.target])[0] as HTMLInputElement | HTMLSelectElement | undefined;
      done = !!el && !!el.value;
    }
    if (!done || advancingRef.current) return;
    advance();
  }, [step, goalMet, tick, advance, chainRuntime, activeChainId]);

  // 诊断事件完成判定（仅监听进入本步之后的新事件；历史目标由 goalMet 处理）。
  useEffect(() => {
    if (!step || step.completion.kind !== 'event') return;
    const c = step.completion;
    const actions = Array.isArray(c.action) ? c.action : [c.action];
    const needed = c.count ?? 1;
    const unsub = diagnosisBus.on((ev) => {
      if (!actions.includes(ev.action) || !exactMatches(ev, c.exact)) return;
      eventCountRef.current += 1;
      if (eventCountRef.current >= needed) advance();
    });
    return unsub;
  }, [step, advance]);

  const allowedElements = useCallback(() => {
    const els = queryTargets(selectors);
    if (cardRef.current) els.push(cardRef.current);
    return els;
  }, [selectors]);

  const isAllowedTarget = useCallback((target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    return allowedElements().some((el) => el === target || el.contains(target));
  }, [allowedElements]);

  // 仅“点击即完成”的步骤在捕获阶段推进；不 preventDefault，业务按钮仍收到真实点击。
  // visible 步骤必须等目标界面真实出现，不能在点击菜单的同一事件中跳步：
  // 否则下一步可能把尚未关闭的旧面板误认为目标面板，随后被新弹窗遮挡。
  useEffect(() => {
    if (!step) return;
    const c = step.completion;
    if (c.kind !== 'click') return;
    const targetSelector = c.target;
    if (!targetSelector) return;
    const onClick = (ev: MouseEvent) => {
      const target = ev.target as Element | null;
      if (target?.closest?.(targetSelector)) advance();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [step, advance]);

  // 全局防绕过：暗区外的指针/滚轮/键盘均不进入业务界面。
  useEffect(() => {
    const blockOutside = (ev: Event) => {
      if (isAllowedTarget(ev.target)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.type === 'wheel') setWarn('请先在高亮区域内操作，或退出按键指引。');
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
        return;
      }
      if (ev.key === 'Tab') {
        ev.preventDefault();
        ev.stopPropagation();
        const focusables = allowedElements().flatMap((root) =>
          Array.from(root.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          )),
        ).filter((el) => !!visibleRect(el));
        if (cardRef.current && !focusables.includes(cardRef.current)) focusables.unshift(cardRef.current);
        if (!focusables.length) return;
        const current = focusables.indexOf(document.activeElement as HTMLElement);
        const next = ev.shiftKey
          ? (current <= 0 ? focusables.length - 1 : current - 1)
          : (current < 0 || current >= focusables.length - 1 ? 0 : current + 1);
        focusables[next]?.focus();
        return;
      }
      if (!isAllowedTarget(ev.target) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    };
    document.addEventListener('pointerdown', blockOutside, true);
    document.addEventListener('mousedown', blockOutside, true);
    document.addEventListener('click', blockOutside, true);
    document.addEventListener('wheel', blockOutside, { capture: true, passive: false });
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', blockOutside, true);
      document.removeEventListener('mousedown', blockOutside, true);
      document.removeEventListener('click', blockOutside, true);
      document.removeEventListener('wheel', blockOutside, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isAllowedTarget, onClose, allowedElements]);

  // 表单值变化会改变 DOM 状态；input/change 后立即重新评估并处理链槽。
  useEffect(() => {
    const onForm = (ev: Event) => {
      setTick((n) => n + 1);
      const c = step?.completion;
      if (!c) return;
      if (c.kind === 'chain-slot' && ev.target instanceof HTMLSelectElement) {
        if (ev.target.value) advance();
      }
      if (c.kind === 'dom-change' && ev.target instanceof HTMLSelectElement && ev.target.value === c.value) advance();
      if (c.kind === 'nonempty-value' && ev.target instanceof HTMLSelectElement && ev.target.value) advance();
    };
    document.addEventListener('input', onForm, true);
    document.addEventListener('change', onForm, true);
    return () => {
      document.removeEventListener('input', onForm, true);
      document.removeEventListener('change', onForm, true);
    };
  }, [step, advance]);

  if (!step) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardPos = placeCard(holes, vw, vh, cardSize);
  const targetExists = !!step.target && queryTargets([step.target]).some((el) => el.isConnected);
  const targetVisible = !step.target || queryTargets([step.target]).some((el) => !!visibleRect(el));
  // 仅“目标尚未挂载”才算缺失；已挂载但在滚动容器外时，measure 会先尝试滚动到它。
  const missing = !!step.target && !targetExists;
  const targetOffscreen = !!step.target && targetExists && !targetVisible;
  const waitingText = missing
    ? '未检测到高亮目标。请按任务提示先打开对应面板；若目标确实不存在，可暂时跳过此段指引，任务门禁不会被跳过。'
    : targetOffscreen
      ? '目标已找到但不在可视区域，正在尝试滚动到目标位置；也可在已开放的面板内滚动查找高亮控件。'
      : step.completion.kind === 'manual'
      ? '核对完成后点击下方按钮继续。'
      : '正在等待本步操作完成；完成后会自动进入下一步。';

  return createPortal(
    <div className="case-guide-root" data-case-guide-overlay>
      <svg
        className="case-guide-visual"
        width={vw}
        height={vh}
        viewBox={`0 0 ${vw} ${vh}`}
        aria-hidden="true"
      >
        <defs>
          {/* 蒙版中的黑色区域只会持续“挖空”，不会像 evenodd clip-path 那样，
              在面板与其内部按钮重叠时因二次计数把按钮重新填黑。 */}
          <mask
            id="case-guide-cutout-mask"
            maskUnits="userSpaceOnUse"
            x={0}
            y={0}
            width={vw}
            height={vh}
          >
            <rect x={0} y={0} width={vw} height={vh} fill="#ffffff" />
            {holes.map((r, i) => (
              <rect
                key={`mask-${i}-${Math.round(r.left)}-${Math.round(r.top)}`}
                data-case-guide-hole="true"
                x={r.left}
                y={r.top}
                width={r.width}
                height={r.height}
                fill="#000000"
              />
            ))}
          </mask>
          {/* SourceAlpha 是所有矩形的并集；膨胀后减去原并集，只保留外轮廓，
              因而嵌套面板 / 按钮之间不会出现一圈圈重复边框。 */}
          <filter
            id="case-guide-outline-filter"
            filterUnits="userSpaceOnUse"
            x={0}
            y={0}
            width={vw}
            height={vh}
          >
            <feMorphology in="SourceAlpha" operator="dilate" radius="2.5" result="expanded" />
            <feComposite in="expanded" in2="SourceAlpha" operator="out" result="outline" />
            <feFlood floodColor={missing ? '#d99a4e' : '#f2c14e'} floodOpacity="0.96" result="color" />
            <feComposite in="color" in2="outline" operator="in" />
          </filter>
        </defs>
        <rect
          x={0}
          y={0}
          width={vw}
          height={vh}
          fill="#080f0c"
          fillOpacity={0.66}
          mask="url(#case-guide-cutout-mask)"
        />
        <g filter="url(#case-guide-outline-filter)" pointerEvents="none">
          {(targetHoles.length > 0 ? targetHoles : holes).map((r, i) => (
            <rect
              key={`outline-${i}-${Math.round(r.left)}-${Math.round(r.top)}`}
              x={r.left}
              y={r.top}
              width={r.width}
              height={r.height}
              fill="#ffffff"
            />
          ))}
        </g>
      </svg>
      <div
        ref={cardRef}
        className="case-guide-card"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={`按键指引：${step.title}`}
        data-case-guide-step={step.id}
        style={{ left: cardPos.left, top: cardPos.top, width: cardPos.width, maxHeight: cardPos.height }}
      >
        <div className="case-guide-head">
          <span>按键指引 · {index + 1}/{steps.length}</span>
          <button type="button" onClick={onClose} aria-label="退出按键指引">×</button>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className={`case-guide-status${missing ? ' is-warn' : ''}`}>{warn || waitingText}</div>
        <div className="case-guide-actions">
          <button type="button" className="case-guide-primary" onClick={advance}>
            {index >= steps.length - 1 ? '结束本幕指引' : '已完成，下一步'}
          </button>
          {missing && (
            <button type="button" className="case-guide-secondary" onClick={advance}>
              暂时跳过此段指引
            </button>
          )}
          {!missing && step.allowManual && step.completion.kind !== 'manual' && (
            <button type="button" className="case-guide-secondary" onClick={advance}>
              {step.manualLabel ?? '我已完成，继续'}
            </button>
          )}
          {step.completion.kind === 'manual' && (
            <button type="button" className="case-guide-primary" onClick={advance}>
              {step.manualLabel ?? '我已完成，继续'}
            </button>
          )}
          <button type="button" className="case-guide-exit" onClick={onClose}>退出指引（Esc）</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
