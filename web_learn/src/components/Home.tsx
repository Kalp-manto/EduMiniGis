import type { CSSProperties } from 'react';
import { BOOK } from '../content/book.ts';
import { FIGURES } from '../content/figures.ts';
import { OUTLINE } from '../content/outline.ts';
import type { SavedPosition } from '../lib/readingPosition.ts';
import { BrandMark } from './BrandMark.tsx';
import { HomeVisual } from './HomeVisual.tsx';

interface Props {
  saved: SavedPosition | null;
  onStart: (pageIndex: number) => void;
  onResume: () => void;
  onOpenFrontier: () => void;
  onOpenPlatform: () => void;
}

const Arrow = () => (
  <svg width="15" height="10" viewBox="0 0 15 10" fill="none" aria-hidden="true">
    <path d="M0 5h13M9 1l4 4-4 4" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

/** 首页：课程导览与入口。正文仍然是唯一内容来源，这里只做结构与引导。 */
export function Home({ saved, onStart, onResume, onOpenFrontier, onOpenPlatform }: Props) {
  const first = OUTLINE.sections[0]?.subsections[0];
  const pageNums = BOOK.chapterPages.match(/\d+/g)?.map(Number) ?? [];
  const textbookPages = pageNums.length >= 2 ? pageNums[pageNums.length - 1] - pageNums[0] + 1 : null;
  const textbookSections = OUTLINE.sections.filter((section) => section.kind !== 'scenario').length;
  const scenarioSections = OUTLINE.sections.filter((section) => section.kind === 'scenario').length;

  return (
    <div className="home">
      <div className="home-grid" aria-hidden="true" />
      <div className="home-corner home-corner-tl" aria-hidden="true" />
      <div className="home-corner home-corner-br" aria-hidden="true" />

      <header className="home-top">
        <span className="brand-mark">
          <BrandMark size={28} />
          <span className="brand-mark-copy">
            <strong>地理信息技术应用</strong>
            <small>MINIGIS · LEARNING ENVIRONMENT</small>
          </span>
        </span>
        <span className="home-top-note">
          <i className="status-square" aria-hidden="true" />
          教学站 / {BOOK.chapterNumber} / {BOOK.chapterPages}
        </span>
      </header>

      <section className="hero">
        <div className="hero-wash" aria-hidden="true" />
        <div className="hero-copy">
          <p className="eyebrow">
            <span>{BOOK.edition}</span>
          </p>
          <div className="hero-code" aria-hidden="true">CHAPTER 05 — GIS</div>
          <h1>
            数字时代的产物
            <span className="hero-line">
              <em>地理信息系统</em>
              <span className="hero-en">GIS</span>
            </span>
          </h1>
          <p className="hero-sub">
            把教材正文、原图与可操作原理图放在同一条阅读路径中。
            从地图数字化到空间分析，再到数据库与 WebGIS；需要动手时，
            可直接打开站内 MiniGIS 平台完成情景任务。
          </p>

          <div className="hero-actions">
            <button
              className="btn btn-primary"
              onClick={() => onStart(0)}
              disabled={!first}
            >
              <span>开始阅读</span>
              <Arrow />
            </button>
            <button className="btn btn-ghost home-platform-btn" onClick={onOpenPlatform}>
              打开 MiniGIS 平台
            </button>
            {saved && (
              <button className="btn btn-resume" onClick={onResume}>
                <span className="btn-resume-label">继续上次阅读</span>
                <span className="btn-resume-sub">{saved.title || '上次的位置'}</span>
              </button>
            )}
          </div>

          <dl className="hero-stats">
            <div>
              <dt>教材页</dt>
              <dd>{textbookPages ?? '—'}</dd>
            </div>
            <div>
              <dt>教材插图</dt>
              <dd>{FIGURES.length}</dd>
            </div>
            <div>
              <dt>学习小节</dt>
              <dd>{OUTLINE.totalSubsections}</dd>
            </div>
            <div>
              <dt>章节 / 情景</dt>
              <dd>{textbookSections}<em>+</em>{scenarioSections}</dd>
            </div>
          </dl>
        </div>

        <div className="hero-visual">
          <HomeVisual />
        </div>
      </section>

      <section className="home-process" aria-label="GIS 基本功能路径">
        <div className="home-process-title">
          <span>GIS WORKFLOW</span>
          <strong>从数据到地图</strong>
        </div>
        <ol>
          <li><span>01</span>数据输入与编辑</li>
          <li><span>02</span>存储与管理</li>
          <li><span>03</span>查询与分析</li>
          <li><span>04</span>制图与输出</li>
        </ol>
      </section>

      <section className="frontier-entry" aria-label="GIS 科创前沿拓展资料">
        <div className="frontier-entry-grid" aria-hidden="true" />
        <div className="frontier-entry-copy">
          <p><span />RESEARCH &amp; INNOVATION / 拓展资料</p>
          <h2>GIS 科创前沿</h2>
          <p>GeoAI、实景三维与数字孪生、云原生 GIS、实时感知网络。<br />用权威论文与官方资料，看见教材知识的研究现场。</p>
        </div>
        <div className="frontier-entry-topics" aria-hidden="true">
          <span>01 GEOAI</span>
          <span>02 DIGITAL TWIN</span>
          <span>03 CLOUD GIS</span>
          <span>04 SENSOR WEB</span>
        </div>
        <button className="frontier-entry-btn" onClick={onOpenFrontier}>
          <span>进入前沿课堂</span>
          <Arrow />
        </button>
      </section>

      <section className="section-index-head" aria-hidden="true">
        <span>COURSE INDEX / 课程目录</span>
        <span>选择章节进入阅读</span>
      </section>

      <section className="section-list" aria-label="章节">
        {OUTLINE.sections.map((section) => {
          const target = section.subsections[0];
          const count = section.subsections.length;
          return (
            <article
              className={`section-card${section.kind === 'scenario' ? ' is-scenario' : ''}`}
              key={section.id}
              style={{ '--sec': section.accent } as CSSProperties}
            >
              <span className="section-card-bar" aria-hidden="true" />
              <div className="section-card-head">
                <span className="section-index">{String(section.order).padStart(2, '0')}</span>
                <div>
                  <p className="section-type">
                    {section.kind === 'scenario' ? '情景任务 / FIELD WORK' : '教材章节 / TEXTBOOK'}
                  </p>
                  <h2>{section.heading}</h2>
                  <p className="section-pages">
                    {section.kind === 'scenario' ? '课外情景' : `教材 ${section.textbookPages}`}
                    <span className="section-dot">/</span>
                    {count} 个小节
                  </p>
                </div>
              </div>
              <p className="section-summary">{section.summary}</p>
              <div className="section-card-foot">
                <span className="section-coordinate" aria-hidden="true">
                  SEC.{String(section.order).padStart(2, '0')}
                </span>
                <button
                  className="btn btn-ghost"
                  onClick={() => target && onStart(target.pageIndex)}
                  disabled={!target}
                >
                  进入章节
                  <Arrow />
                </button>
              </div>
            </article>
          );
        })}
      </section>

      <footer className="home-footer">
        <p>
          内容依据：人教版《普通高中课程标准实验教科书·地理·选修7·地理信息技术应用》第五章，
          教材页 {BOOK.chapterPages}。文中页码均为教材印刷页码，教材插图裁切自教材原书；
          新增原理图为教学示意，不代表真实地区的分析结果。
        </p>
        <span className="home-footer-code">MINIGIS / GEOGRAPHIC INFORMATION SYSTEM</span>
      </footer>
    </div>
  );
}
