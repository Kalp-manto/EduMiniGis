import { useEffect, useRef, useState } from 'react';
import type { Figure } from '../../content/types.ts';
import { FIGURE_MAP } from '../../content/figures.ts';
import { RichText } from '../Term.tsx';
import { ZoomableImage } from '../ImageLightbox.tsx';
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.ts';

function Missing({ id }: { id: string }) {
  return (
    <figure className="flow-figure flow-figure-missing">
      <div className="flow-figure-empty">插图待核对（{id}）</div>
      <figcaption>
        <p className="flow-figure-caption">该插图尚未完成提取，正文先保留位置。</p>
      </figcaption>
    </figure>
  );
}

interface FigureCardProps {
  figureId: string;
  /** 版式位：正文栏 / 跨栏 / 出血 / 窄栏侧图 / 三联图中的一格 / 图文分栏右图 */
  variant?: 'main' | 'wide' | 'bleed' | 'side' | 'plate' | 'split';
}

export function FigureCard({ figureId, variant = 'main' }: FigureCardProps) {
  const fig = FIGURE_MAP[figureId];
  if (!fig) return <Missing id={figureId} />;

  return (
    <figure className={`flow-figure is-${variant} reveal`}>
      <div className="flow-figure-media">
        <ZoomableImage
          src={`/figures/${fig.file}`}
          alt={`${fig.title}（教材 ${fig.textbookPage}）`}
          caption={`${fig.title} · 教材 ${fig.textbookPage}`}
          loading="lazy"
          decoding="async"
        />
      </div>
      <figcaption>
        <div className="flow-figure-head">
          <span className="flow-figure-title">{fig.title}</span>
          <span className="flow-figure-src">教材 {fig.textbookPage}</span>
        </div>
        <p className="flow-figure-caption">
          <RichText text={fig.caption} />
        </p>
      </figcaption>
    </figure>
  );
}

interface CarouselProps {
  figureIds: string[];
}

/** 教材插图轮播：按钮、圆点与键盘都能切换；不自动播放，避免课堂上抢注意力。 */
export function FigureCarousel({ figureIds }: CarouselProps) {
  const figures = figureIds.map((id) => FIGURE_MAP[id]).filter(Boolean) as Figure[];
  const [index, setIndex] = useState(0);
  const reduced = usePrefersReducedMotion();
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIndex(0);
  }, [figureIds.join(',')]);

  if (figures.length === 0) return <Missing id={figureIds[0] ?? ''} />;

  const current = figures[index];
  const go = (next: number) => setIndex((next + figures.length) % figures.length);
  const single = figures.length === 1;

  return (
    <div
      className="flow-carousel reveal"
      role="group"
      aria-roledescription="插图轮播"
      aria-label="教材插图对照"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          go(index + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          go(index - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          e.stopPropagation();
          go(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          e.stopPropagation();
          go(figures.length - 1);
        }
      }}
    >
      <div className="flow-carousel-stage" ref={stageRef}>
        {figures.map((fig, i) => (
          <div
            key={fig.id}
            className={`flow-carousel-slide${i === index ? ' is-active' : ''}`}
            aria-hidden={i !== index}
          >
            <ZoomableImage
              src={`/figures/${fig.file}`}
              alt={`${fig.title}（教材 ${fig.textbookPage}）`}
              caption={`${fig.title} · 教材 ${fig.textbookPage}`}
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
            />
          </div>
        ))}

        <span className="flow-carousel-badge">教材插图 · 可切换</span>

        {!single && (
          <>
            <button
              type="button"
              className="flow-carousel-arrow is-prev"
              onClick={() => go(index - 1)}
              aria-label="上一张插图"
            >
              ←
            </button>
            <button
              type="button"
              className="flow-carousel-arrow is-next"
              onClick={() => go(index + 1)}
              aria-label="下一张插图"
            >
              →
            </button>
            <div className="flow-carousel-dots" role="tablist" aria-label="选择插图">
              {figures.map((fig, i) => (
                <button
                  key={fig.id}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={`第 ${i + 1} 张：${fig.title}`}
                  className={`flow-carousel-dot${i === index ? ' is-active' : ''}`}
                  onClick={() => go(i)}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <div
        key={current.id}
        className={`flow-carousel-caption${reduced ? ' no-motion' : ''}`}
      >
        <div className="flow-figure-head">
          <span className="flow-figure-title">{current.title}</span>
          <span className="flow-figure-src">教材 {current.textbookPage}</span>
        </div>
        <p className="flow-figure-caption">
          <RichText text={current.caption} />
        </p>
        {!single && (
          <p className="flow-carousel-hint">
            第 {index + 1} / {figures.length} 张 · 点箭头或按左右方向键切换
          </p>
        )}
      </div>
    </div>
  );
}
