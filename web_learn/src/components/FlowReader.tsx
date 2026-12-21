import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { BOOK } from '../content/book.ts';
import { PAGES } from '../content/pages.ts';
import {
  OUTLINE,
  findSubsectionByOrdinal,
  findSubsectionByTextbookPage,
  type SectionNode,
  type SubsectionNode,
} from '../content/outline.ts';
import { loadPosition, savePosition } from '../lib/readingPosition.ts';
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion.ts';
import { Blocks } from './flow/Blocks.tsx';
import { ChapterCover } from './flow/Cover.tsx';
import { AiPanel, AI_MAX_WIDTH, AI_MIN_WIDTH } from './AiPanel.tsx';
import { PlatformWindow } from './PlatformWindow.tsx';

interface Props {
  /** 进入阅读器时要定位的小节；-1 表示接着上次的位置 */
  initialIndex: number;
  resume: boolean;
  onHome: () => void;
}

const SECTION_ORDER = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const AI_WIDTH_KEY = 'learn.aiWidth';

/** 顶部栏高度：读取 CSS 变量，保证吸附落点与顶栏一致 */
function topBarHeight(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--flow-top');
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 64;
}

export function FlowReader({ initialIndex, resume, onHome }: Props) {
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  /** 从山核桃问答卡打开平台时固定小节为 s8，避免概览卡较高导致当前小节判定漂移 */
  const [platformPinnedSection, setPlatformPinnedSection] = useState<string | null>(null);
  const [aiWidth, setAiWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem(AI_WIDTH_KEY));
      if (saved >= AI_MIN_WIDTH && saved <= AI_MAX_WIDTH) return saved;
    } catch {
      /* 隐私模式下读不到，用默认宽度 */
    }
    return 420;
  });
  const [winW, setWinW] = useState(() => window.innerWidth);
  const [platformW, setPlatformW] = useState(0);
  const [platformOccupied, setPlatformOccupied] = useState(false);
  const [jump, setJump] = useState('');
  const [activeId, setActiveId] = useState('');
  const [percent, setPercent] = useState(0);
  const [toast, setToast] = useState('');

  const reduced = usePrefersReducedMotion();
  const articleEls = useRef(new Map<string, HTMLElement>());
  const jumpRef = useRef<HTMLInputElement>(null);
  const readingAnchorRef = useRef<{ id: string; top: number } | null>(null);

  /** 抽屉与 AI 面板都按真实占位扣减；抽屉过渡期间由 ResizeObserver 持续更新。 */
  const docked = platformOccupied && winW >= 1181;
  const platformSpace = docked ? platformW : 0;
  const availW = winW - platformSpace - (aiOpen ? aiWidth : 0);
  const cols: 1 | 2 | 3 = availW >= 1240 ? 3 : availW >= 880 ? 2 : 1;
  const compact = docked && availW < 900;
  const dense = docked && availW < 680;
  const minimum = docked && availW < 500;

  /* 记住 AI 面板宽度 */
  useEffect(() => {
    try {
      window.localStorage.setItem(AI_WIDTH_KEY, String(aiWidth));
    } catch {
      /* 存不了就只在本次有效 */
    }
  }, [aiWidth]);

  /* 关闭动画期间继续保留紧凑布局，动画结束后再恢复，避免二次重排。 */
  useEffect(() => {
    if (platformOpen) {
      setPlatformOccupied(true);
      return;
    }
    const timer = window.setTimeout(() => setPlatformOccupied(false), reduced ? 0 : 300);
    return () => window.clearTimeout(timer);
  }, [platformOpen, reduced]);

  /* 抽屉宽度由 CSS 按视口约束；实测它，而不是把 64vw 当作最终宽度。 */
  useEffect(() => {
    const drawer = document.getElementById('platform-drawer');
    if (!drawer) return;
    const update = () => setPlatformW(Math.round(drawer.getBoundingClientRect().width));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(drawer);
    return () => observer.disconnect();
  }, []);

  /* 视口变化（缩放/窗口调整）时重新分栏 */
  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setWinW(window.innerWidth);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  const toggleAi = useCallback(() => {
    setAiOpen((open) => {
      if (!open) {
        setPlatformOpen(false);
        setOutlineOpen(false);
      }
      return !open;
    });
  }, []);

  const togglePlatform = useCallback(() => {
    const article = activeId ? document.getElementById(activeId) : null;
    readingAnchorRef.current = article
      ? { id: activeId, top: article.getBoundingClientRect().top }
      : null;
    setPlatformOpen((open) => {
      if (!open) {
        setAiOpen(false);
        setOutlineOpen(false);
      }
      return !open;
    });
  }, [activeId]);

  /* 山核桃问答卡上的「打开 MiniGIS 平台」按钮通过全局事件拉起平台抽屉；
     与 togglePlatform 一样记录当前阅读锚点，避免抽屉展开后当前小节漂移。 */
  const activeIdRef = useRef(activeId);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(() => {
    const onOpenPlatform = () => {
      const currentId = activeIdRef.current;
      const article = currentId ? document.getElementById(currentId) : null;
      readingAnchorRef.current = article
        ? { id: currentId, top: article.getBoundingClientRect().top }
        : null;
      setPlatformPinnedSection('s8');
      setPlatformOpen(true);
      setAiOpen(false);
      setOutlineOpen(false);
    };
    window.addEventListener('learn:open-platform', onOpenPlatform);
    return () => window.removeEventListener('learn:open-platform', onOpenPlatform);
  }, []);
  useEffect(() => {
    if (!platformOpen) setPlatformPinnedSection(null);
  }, [platformOpen]);

  /* 宽度过渡、字体降档和图片重排会连续改变文档高度；
     在过渡期内反复校正同一锚点，结束后再做一次最终校正。 */
  useEffect(() => {
    const anchor = readingAnchorRef.current;
    if (!anchor) return;
    let raf = 0;
    const startedAt = performance.now();
    const restore = () => {
      const el = document.getElementById(anchor.id);
      if (!el) return;
      const next = el.getBoundingClientRect().top + window.scrollY - anchor.top;
      window.scrollTo({ top: Math.max(0, next), behavior: 'auto' });
      if (performance.now() - startedAt < 420) {
        raf = requestAnimationFrame(restore);
      }
    };
    raf = requestAnimationFrame(restore);
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(raf);
      restore();
      readingAnchorRef.current = null;
    }, 480);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
    // 只由开合与实际布局宽度触发，不能依赖 activeId/percent 等滚动状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platformOpen, platformW, cols]);

  const flat = useMemo(() => OUTLINE.sections.flatMap((s) => s.subsections), []);
  const activeSub = flat.find((s) => s.id === activeId) ?? null;
  const activeSection =
    OUTLINE.sections.find((s) => s.id === activeSub?.sectionId) ?? OUTLINE.sections[0];
  const activePage = activeSub ? PAGES[activeSub.pageIndex] : OUTLINE.cover;

  const scrollToY = useCallback(
    (top: number, smooth = true) => {
      window.scrollTo({
        top: Math.max(0, top),
        behavior: smooth && !reduced ? 'smooth' : 'auto',
      });
    },
    [reduced],
  );

  const scrollToId = useCallback(
    (id: string, offset = 0, smooth = true) => {
      if (id === 'cover') {
        scrollToY(0, smooth);
        return;
      }
      const el = document.getElementById(id);
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY + offset - (topBarHeight() + 10);
      scrollToY(top, smooth);
    },
    [scrollToY],
  );

  const goToSection = useCallback(
    (section: SectionNode) => {
      const first = section.subsections[0];
      if (first) scrollToId(first.id);
      setOutlineOpen(false);
    },
    [scrollToId],
  );

  const step = useCallback(
    (delta: 1 | -1) => {
      const index = flat.findIndex((s) => s.id === activeSub?.id);
      const next = flat[index + delta];
      if (next) scrollToId(next.id);
    },
    [activeSub?.id, flat, scrollToId],
  );

  /* 进入时定位：续读上次位置，或从指定小节开始 */
  useEffect(() => {
    const saved = resume ? loadPosition() : null;
    const target = saved?.anchor ?? (initialIndex > 0 ? PAGES[initialIndex]?.id : null);
    if (!target) return;

    if (saved) {
      setToast(`接着上次读到的地方：${saved.title}`);
      const timer = window.setTimeout(() => setToast(''), 3600);
      const t1 = window.setTimeout(() => scrollToId(saved.anchor, saved.offset, false), 60);
      const t2 = window.setTimeout(() => scrollToId(saved.anchor, saved.offset, false), 460);
      return () => {
        window.clearTimeout(timer);
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }

    const timer = window.setTimeout(() => scrollToId(target, 0, false), 60);
    return () => window.clearTimeout(timer);
    // 只在进入时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 滚动进度、当前小节、当前屏与阅读位置记忆 */
  useEffect(() => {
    let frame = 0;
    let lastSave = 0;

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        const nextPercent = max > 0 ? Math.min(100, Math.max(0, (y / max) * 100)) : 0;
        setPercent(nextPercent);

        const offset = topBarHeight() + 10;

        const line = window.innerHeight * 0.34;
        let current: SubsectionNode | null = null;
        let currentEl: HTMLElement | null = null;
        for (const sub of flat) {
          const el = articleEls.current.get(sub.id);
          if (!el) continue;
          if (el.getBoundingClientRect().top <= line) {
            current = sub;
            currentEl = el;
          } else {
            break;
          }
        }
        if (!current || !currentEl) {
          setActiveId('');
          return;
        }

        setActiveId(current.id);

        const now = Date.now();
        if (now - lastSave > 700 && y > 140) {
          lastSave = now;
          savePosition({
            anchor: current.id,
            offset: Math.max(0, -currentEl.getBoundingClientRect().top + offset),
            percent: nextPercent,
            title: current.title,
            sectionTitle:
              OUTLINE.sections.find((section) => section.id === current?.sectionId)?.title ?? '',
            updatedAt: now,
          });
        }
      });
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    /* 切换面板会改变栏宽与文档高度，补一次刷新让进度保持准确 */
    const mutations = new MutationObserver(() => onScroll());
    const doc = document.querySelector('.flow-doc');
    if (doc) mutations.observe(doc, { childList: true, subtree: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      mutations.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [flat]);

  /* 标题、插图、卡片进入视口时浮起；正文是挂载后才渲染的，用 MutationObserver 补挂 */
  useEffect(() => {
    const all = () => document.querySelectorAll<HTMLElement>('.reveal:not(.is-in)');
    if (!('IntersectionObserver' in window)) {
      all().forEach((node) => node.classList.add('is-in'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    );
    const observeAll = () => all().forEach((node) => observer.observe(node));
    observeAll();
    const watcher = new MutationObserver(observeAll);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      watcher.disconnect();
    };
  }, []);

  /* 按视口滚动：每次前进/后退约 0.88 屏，保留上一行作视觉锚点 */
  const viewportStep = useCallback(
    (dir: 1 | -1) => {
      const span = Math.round(window.innerHeight * 0.88);
      scrollToY(window.scrollY + dir * span, true);
    },
    [scrollToY],
  );

  /* 键盘：上下/空格按视口滚动，左右切小节，Home 回章首、End 到结尾；输入框与轮播内部不抢键 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOutlineOpen(false);
        setAiOpen(false);
        setPlatformOpen(false);
        return;
      }
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || el?.isContentEditable) return;
      if (platformOpen) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        viewportStep(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        viewportStep(-1);
      } else if (e.key === ' ') {
        if (el?.closest('button, a, [role="button"], .flow-carousel')) return;
        e.preventDefault();
        viewportStep(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
      } else if (e.key === 'End') {
        e.preventDefault();
        window.scrollTo({
          top: document.documentElement.scrollHeight,
          behavior: reduced ? 'auto' : 'smooth',
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [platformOpen, reduced, step, viewportStep]);

  /* 目录打开时锁住背景滚动 */
  useEffect(() => {
    if (!outlineOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [outlineOpen]);

  const submitJump = () => {
    const raw = jump.trim().toLowerCase().replace(/^p/, '');
    let target: SubsectionNode | null = null;

    if (/^\d+\.\d+$/.test(raw)) {
      target = findSubsectionByOrdinal(raw);
    } else {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) {
        if (n >= 55 && n <= 82) target = findSubsectionByTextbookPage(n);
        else if (n <= flat.length) target = flat[n - 1];
      }
    }

    if (target) scrollToId(target.id);
    setJump('');
    jumpRef.current?.blur();
  };

  const sun = (page: string) => page.replace(/^p/, '');

  return (
    <div
      className="flow"
      data-cols={cols}
      data-ai={aiOpen ? 'on' : 'off'}
      data-platform={docked ? 'on' : 'off'}
      data-compact={compact ? 'on' : 'off'}
      data-dense={dense ? 'on' : 'off'}
      data-minimum={minimum ? 'on' : 'off'}
      style={{
        '--ai-w': `${aiOpen ? aiWidth : 0}px`,
        '--platform-w': `${platformOpen ? platformW : 0}px`,
        '--available-w': `${Math.max(0, availW)}px`,
      } as CSSProperties}
    >
      <div className="flow-progress" aria-hidden="true">
        <span
          style={{
            width: `${percent}%`,
            background: activeSection?.accent ?? 'var(--accent)',
          }}
        />
      </div>

      <header className="flow-top">
        <div className="flow-top-brand">
          <button className="flow-brand" onClick={onHome} title="返回课程首页">
            <span className="flow-brand-dot" />
            <span className="flow-brand-text">地理信息技术应用</span>
          </button>
          <span className="flow-top-chapter">
            {BOOK.chapterNumber} · 连续阅读
          </span>
        </div>

        <button className="flow-top-current" onClick={() => setOutlineOpen(true)}>
          <span
            className="flow-top-current-dot"
            style={{ background: activeSection?.accent }}
          />
          <span className="flow-top-current-text">
            {activeSub ? activeSection?.title : '章首页'}
          </span>
          <span className="flow-top-current-sub">
            {activeSub ? `${activeSub.ordinal} ${activeSub.title}` : '学习目标 · 关键词'}
          </span>
          <span className="flow-top-percent">{Math.round(percent)}%</span>
        </button>

        <div className="flow-top-actions">
          <label className="flow-jump">
            <span className="flow-jump-label">跳到</span>
            <input
              ref={jumpRef}
              value={jump}
              inputMode="text"
              placeholder="p58 / 1.2"
              aria-label="输入教材页码或小节号直达"
              onChange={(e) => setJump(e.target.value.slice(0, 8))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') submitJump();
              }}
            />
          </label>
          <button className="flow-tool" onClick={() => setOutlineOpen(true)}>
            目录
          </button>
          <button
            className={`flow-tool${aiOpen ? ' is-active' : ''}`}
            onClick={toggleAi}
            aria-pressed={aiOpen}
          >
            问 AI
          </button>
          <button
            className={`flow-tool${platformOpen ? ' is-active' : ''}`}
            onClick={togglePlatform}
            aria-pressed={platformOpen}
          >
            打开平台
          </button>
        </div>
      </header>

      <nav className="flow-rail" aria-label="章节进度">
        {OUTLINE.sections.map((section) => {
          const active = !!activeSub && section.id === activeSection?.id;
          return (
            <button
              key={section.id}
              className={`flow-rail-item${active ? ' is-active' : ''}`}
              onClick={() => goToSection(section)}
              title={section.title}
              aria-current={active ? 'true' : undefined}
            >
              <span className="flow-rail-label">{section.heading}</span>
              <span className="flow-rail-num">{String(section.order).padStart(2, '0')}</span>
              <span
                className="flow-rail-dot"
                style={{ background: active ? section.accent : undefined }}
              />
            </button>
          );
        })}
        <button
          className="flow-rail-top"
          onClick={() => window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })}
          title="回到章首"
        >
          回到开头
        </button>
      </nav>

      <main className="flow-doc">
        <ChapterCover
          cover={OUTLINE.cover}
          sectionCount={OUTLINE.sections.length}
          subsectionCount={OUTLINE.totalSubsections}
        />

        {OUTLINE.sections.map((section) => {
          const sectionIndex = OUTLINE.sections.findIndex((s) => s.id === section.id);
          const prev = OUTLINE.sections[sectionIndex - 1];
          const next = OUTLINE.sections[sectionIndex + 1];

          return (
            <section
              key={section.id}
              id={`sec-${section.id}`}
              className="flow-section"
              style={{ '--sec': section.accent } as CSSProperties}
            >
              <header className="flow-section-head reveal">
                <div className="flow-section-number">
                  <span>{String(section.order).padStart(2, '0')}</span>
                  <i />
                </div>
                <div className="flow-section-copy">
                  <p className="flow-section-kicker">
                    第{SECTION_ORDER[sectionIndex] ?? section.order}节
                    <span className="flow-dot">·</span>
                    {section.kind === 'scenario'
                      ? '课外情景 · 非教材页'
                      : `教材 ${section.textbookPages}`}
                    <span className="flow-dot">·</span>
                    {section.subsections.length} 个小节
                  </p>
                  <h2>{section.heading}</h2>
                  <p className="flow-section-summary">{section.summary}</p>
                </div>
              </header>

              {section.subsections.map((sub) => {
                const page = PAGES[sub.pageIndex];
                if (!page) return null;
                return (
                  <article
                    key={sub.id}
                    id={sub.id}
                    className="flow-article"
                    ref={(el) => {
                      if (el) articleEls.current.set(sub.id, el);
                      else articleEls.current.delete(sub.id);
                    }}
                  >
                    <Blocks
                      blocks={page.blocks}
                      cols={cols}
                      head={
                        <header className="flow-article-head reveal">
                          <span className="flow-ordinal">{sub.ordinal}</span>
                          <div className="flow-article-titles">
                            <p className="flow-article-meta">
                              {section.kind === 'scenario'
                                ? `课外情景 · ${sub.textbookPages}`
                                : `教材 ${sun(sub.textbookPages)}`}
                            </p>
                            <h3>{sub.title}</h3>
                          </div>
                        </header>
                      }
                    />
                  </article>
                );
              })}

              <footer className="flow-section-foot">
                {prev ? (
                  <button className="flow-step-btn" onClick={() => goToSection(prev)}>
                    <span className="flow-step-dir">← 上一节</span>
                    <span className="flow-step-title">{prev.heading}</span>
                  </button>
                ) : (
                  <span className="flow-step-ghost" />
                )}
                {next ? (
                  <button className="flow-step-btn is-next" onClick={() => goToSection(next)}>
                    <span className="flow-step-dir">下一节 →</span>
                    <span className="flow-step-title">{next.heading}</span>
                  </button>
                ) : (
                  <button
                    className="flow-step-btn is-next"
                    onClick={() =>
                      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
                    }
                  >
                    <span className="flow-step-dir">本章读完</span>
                    <span className="flow-step-title">回到章首 ↑</span>
                  </button>
                )}
              </footer>
            </section>
          );
        })}

        <footer className="flow-end">
          <p className="flow-end-eyebrow">第五章 · 读完</p>
          <h2>把地图从纸上搬进计算机</h2>
          <p className="flow-end-text">
            教材正文到 p82 结束，后面两节是课外情景任务，不占教材页码。
            想再核对某一节，用目录或直接输入教材页码跳回去；需要动手时，打开平台按任务卡自己操作。
          </p>
          <ul className="flow-end-recap">
            {OUTLINE.sections.map((section) => (
              <li key={section.id}>
                <button onClick={() => goToSection(section)}>
                  <span className="flow-end-recap-num">
                    {String(section.order).padStart(2, '0')}
                  </span>
                  <span className="flow-end-recap-body">
                    <span className="flow-end-recap-title">{section.heading}</span>
                    <span className="flow-end-recap-meta">
                      {section.kind === 'scenario' ? '课外情景' : `教材 ${section.textbookPages}`} ·{' '}
                      {section.subsections.length} 个小节
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flow-end-actions">
            <button
              className="flow-btn-primary"
              onClick={() => window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })}
            >
              回到章首 ↑
            </button>
            <button className="flow-btn-ghost" onClick={onHome}>
              返回课程首页
            </button>
            <button className="flow-btn-ghost" onClick={toggleAi}>
              问 AI
            </button>
          </div>
        </footer>
      </main>

      <div className="flow-dock">
        <button className="flow-dock-arrow" onClick={() => step(-1)} aria-label="上一个小节">
          ←
        </button>
        <button className="flow-dock-status" onClick={() => setOutlineOpen(true)}>
          <span className="flow-dock-ordinal" style={{ color: activeSection?.accent }}>
            {activeSub?.ordinal ?? '章'}
          </span>
          <span className="flow-dock-title">{activeSub?.title ?? '章首页'}</span>
          <span className="flow-dock-percent">{Math.round(percent)}%</span>
        </button>
        <button className="flow-dock-arrow" onClick={() => step(1)} aria-label="下一个小节">
          →
        </button>
      </div>

      <div className={`flow-toast${toast ? ' is-show' : ''}`} role="status">
        {toast}
      </div>

      <div
        className={`flow-outline-backdrop${outlineOpen ? ' is-open' : ''}`}
        onClick={() => setOutlineOpen(false)}
        aria-hidden="true"
      />

      <aside className={`flow-outline${outlineOpen ? ' is-open' : ''}`} aria-hidden={!outlineOpen}>
        <header className="flow-outline-head">
          <div>
            <p className="flow-outline-eyebrow">章节目录</p>
            <h3>{BOOK.chapterNumber} · {BOOK.chapterTitle}</h3>
          </div>
          <button className="flow-outline-close" onClick={() => setOutlineOpen(false)}>
            收起
          </button>
        </header>

        <div className="flow-outline-scroll">
          <button
            className={`flow-outline-cover${!activeSub ? ' is-active' : ''}`}
            onClick={() => {
              scrollToId('cover');
              setOutlineOpen(false);
            }}
          >
            <span>章首页</span>
            <span>学习目标 · 关键词</span>
          </button>

          {OUTLINE.sections.map((section) => (
            <div key={section.id} className="flow-outline-group">
              <button
                className="flow-outline-section"
                onClick={() => goToSection(section)}
                style={{ '--sec': section.accent } as CSSProperties}
              >
                <span className="flow-outline-num">{String(section.order).padStart(2, '0')}</span>
                <span className="flow-outline-name">{section.heading}</span>
                <span className="flow-outline-pages">
                  {section.kind === 'scenario' ? '课外情景' : `教材 ${section.textbookPages}`}
                </span>
              </button>
              <ul>
                {section.subsections.map((sub) => {
                  const active = sub.id === activeSub?.id;
                  return (
                    <li key={sub.id}>
                      <button
                        className={`flow-outline-sub${active ? ' is-active' : ''}`}
                        onClick={() => {
                          scrollToId(sub.id);
                          setOutlineOpen(false);
                        }}
                      >
                        <span className="flow-outline-ordinal">{sub.ordinal}</span>
                        <span>{sub.title}</span>
                        <span className="flow-outline-page">{sun(sub.textbookPages)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <footer className="flow-outline-foot">
          阅读位置会自动记住，下次打开可以接着读。
        </footer>
      </aside>

      <AiPanel
        page={activePage}
        chapter={
          activeSub
            ? `${BOOK.chapterNumber} ${activeSection?.title ?? ''}`
            : `${BOOK.chapterNumber} ${BOOK.chapterTitle}`
        }
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        width={aiWidth}
        onWidthChange={setAiWidth}
      />

      <PlatformWindow
        open={platformOpen}
        sectionId={platformPinnedSection ?? activePage.sectionId}
        onOpen={togglePlatform}
        onClose={togglePlatform}
      />
    </div>
  );
}
