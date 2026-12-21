import type { Block } from '../../content/types.ts';
import type { LearnPage } from '../../content/types.ts';
import { BOOK } from '../../content/book.ts';
import { FIGURE_MAP } from '../../content/figures.ts';
import { RichText } from '../Term.tsx';
import { ZoomableImage } from '../ImageLightbox.tsx';

interface Props {
  cover: LearnPage;
  sectionCount: number;
  subsectionCount: number;
}

/**
 * 章首页：代替原先的「第 1 页」。
 * 只用 cover 页里已有的导语、学习目标、关键词与章首页插图，不新增教材结论。
 */
export function ChapterCover({ cover, sectionCount, subsectionCount }: Props) {
  const lead = cover.blocks.find((b) => b.kind === 'lead');
  const objectives = cover.blocks.find(
    (b): b is Extract<Block, { kind: 'list' }> => b.kind === 'list',
  );
  const keywords = cover.blocks.find(
    (b): b is Extract<Block, { kind: 'note' }> => b.kind === 'note' && /关键词/.test(b.title),
  );
  const figure = cover.blocks.find(
    (b): b is Extract<Block, { kind: 'figure' }> => b.kind === 'figure',
  );
  const fig = figure ? FIGURE_MAP[figure.figureId] : null;

  const keywordList = keywords
    ? keywords.text.split(/　+/).map((k) => k.trim()).filter(Boolean)
    : [];

  return (
    <header className="flow-cover" id="cover">
      <div className="flow-cover-wash" aria-hidden="true" />

      <div className="flow-cover-inner">
        <p className="flow-cover-eyebrow">
          {BOOK.edition}
          <span className="flow-cover-dot">·</span>
          {BOOK.chapterNumber}
        </p>

        <h1 className="flow-cover-title">
          <span>数字时代的产物</span>
          <span className="flow-cover-dash" aria-hidden="true" />
          <span>地理信息系统（GIS）</span>
        </h1>

        {lead && (
          <p className="flow-cover-lead">
            <RichText text={lead.text} />
          </p>
        )}

        <div className="flow-cover-meta">
          <span>教材 {BOOK.chapterPages}</span>
          <span>{sectionCount} 节</span>
          <span>{subsectionCount} 个小节</span>
          <span>插图取自教材原书</span>
        </div>

        {fig && (
          <figure className="flow-cover-visual">
            <ZoomableImage
              src={`/figures/${fig.file}`}
              alt={`${fig.title}（教材 ${fig.textbookPage}）`}
              caption={`${fig.title} · 教材 ${fig.textbookPage}`}
            />
            <figcaption>
              <span className="flow-figure-title">{fig.title}</span>
              <span className="flow-figure-src">教材 {fig.textbookPage}</span>
              <p>
                <RichText text={fig.caption} />
              </p>
            </figcaption>
          </figure>
        )}

        <div className="flow-cover-columns">
          {objectives && (
            <section className="flow-cover-objectives" aria-label="本章学习目标">
              <h2>
                <span className="flow-cover-index">01</span>
                本章学习目标
              </h2>
              <ol>
                {objectives.items.map((item, i) => (
                  <li key={i}>
                    <span className="flow-cover-num">{String(i + 1).padStart(2, '0')}</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {keywordList.length > 0 && (
            <section className="flow-cover-keywords" aria-label="本章关键词">
              <h2>
                <span className="flow-cover-index">02</span>
                关键词
              </h2>
              <ul>
                {keywordList.map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul>
              <p className="flow-cover-keywords-hint">正文里带虚线的词，悬停或点一下就有课堂解释。</p>
            </section>
          )}
        </div>

        <p className="flow-cover-scroll">
          <span className="flow-cover-scroll-line" aria-hidden="true" />
          向下阅读 · {BOOK.sections[0]?.title ?? '第一节'}
        </p>
      </div>
    </header>
  );
}
