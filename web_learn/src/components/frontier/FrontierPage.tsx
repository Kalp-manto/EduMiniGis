import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DIRECTIONS,
  FRONTIER_UPDATED,
  RESEARCH_TASKS,
  SOURCES,
} from '../../content/frontier.ts';
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.ts';
import { BrandMark } from '../BrandMark.tsx';
import { CitationLinks, DirectionDiagram, FrontierGlobe } from './FrontierVisuals.tsx';
import { ZoomableImage } from '../ImageLightbox.tsx';

interface Props {
  onHome: () => void;
  onReadTextbook: () => void;
  onOpenPlatform: () => void;
}

/** 将资料文本中的 [1] 渲染为页内引用链接。 */
function citedText(text: string): ReactNode[] {
  const parts = text.split(/(\[\d+\])/g);
  return parts.map((part, index) => {
    const match = /^\[(\d+)\]$/.exec(part);
    if (!match) return <span key={index}>{part}</span>;
    const id = Number(match[1]);
    const source = SOURCES.find((item) => item.index === id);
    if (!source) return <span key={index}>{part}</span>;
    return (
      <a key={index} className="inline-citation" href={`#source-${id}`} aria-label={`参考资料 ${id}`}>
        [{id}]
      </a>
    );
  });
}

function ArrowIcon() {
  return (
    <svg width="16" height="11" viewBox="0 0 16 11" fill="none" aria-hidden="true">
      <path d="M0 5.5h14M10 1l4.5 4.5L10 10" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function FrontierPage({ onHome, onReadTextbook, onOpenPlatform }: Props) {
  const [activeTask, setActiveTask] = useState(RESEARCH_TASKS[0].id);
  const [caseMotion, setCaseMotion] = useState(true);
  const [activeDirection, setActiveDirection] = useState(DIRECTIONS[0].id);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (reducedMotion) setCaseMotion(false);
  }, [reducedMotion]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible?.target.id) setActiveDirection(visible.target.id.replace('frontier-', ''));
      },
      { rootMargin: '-18% 0px -62% 0px', threshold: 0 },
    );
    DIRECTIONS.forEach((direction) => {
      const element = document.getElementById(`frontier-${direction.id}`);
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, []);

  const task = useMemo(
    () => RESEARCH_TASKS.find((item) => item.id === activeTask) ?? RESEARCH_TASKS[0],
    [activeTask],
  );

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className="frontier-page" id="frontier-page-top">
      <div className="frontier-bg-grid" aria-hidden="true" />
      <header className="frontier-topbar">
        <button className="frontier-brand" onClick={onHome} title="返回课程首页">
          <BrandMark size={27} />
          <span>
            <strong>地理信息技术应用</strong>
            <small>GIS RESEARCH FRONTIER</small>
          </span>
        </button>
        <nav className="frontier-topnav" aria-label="前沿页面导航">
          <button onClick={() => scrollTo('frontier-directions')}>前沿方向</button>
          <button onClick={() => scrollTo('frontier-research')}>研究任务</button>
          <button onClick={() => scrollTo('frontier-sources')}>参考文献</button>
        </nav>
        <div className="frontier-top-actions">
          <button className="frontier-text-btn" onClick={onOpenPlatform}>打开平台</button>
          <button className="frontier-text-btn" onClick={onReadTextbook}>返回教材阅读</button>
          <button className="frontier-home-btn" onClick={onHome}>课程首页</button>
        </div>
      </header>

      <main className="frontier-main">
        <section className="frontier-hero">
          <div className="frontier-hero-copy">
            <p className="frontier-eyebrow"><span />拓展资料 / RESEARCH &amp; INNOVATION</p>
            <div className="frontier-hero-code">BEYOND THE TEXTBOOK · 2026</div>
            <h1>
              GIS <em>科创前沿</em>
            </h1>
            <p className="frontier-hero-sub">
              从 GeoAI、实景三维与数字孪生，到云原生时空数据和实时感知网络：
              看教材中的图层、栅格、数据库与空间分析，如何连接正在发生的研究和应用。
            </p>
            <div className="frontier-hero-note">
              <strong>阅读原则</strong>
              <span>区分论文结果、建设目标与课堂示意；每项技术都保留证据链和适用边界。</span>
            </div>
            <div className="frontier-hero-actions">
              <button className="frontier-cta" onClick={() => scrollTo('frontier-directions')}>
                开始探索 <ArrowIcon />
              </button>
              <button className="frontier-secondary-btn" onClick={() => scrollTo('frontier-sources')}>
                查看 13 条资料
              </button>
            </div>
            <dl className="frontier-stats">
              <div><dt>前沿方向</dt><dd>04</dd></div>
              <div><dt>参考资料</dt><dd>{String(SOURCES.length).padStart(2, '0')}</dd></div>
              <div><dt>研究任务</dt><dd>{String(RESEARCH_TASKS.length).padStart(2, '0')}</dd></div>
              <div><dt>资料核验</dt><dd>2026.12</dd></div>
            </dl>
          </div>
          <FrontierGlobe />
        </section>

        <div className="frontier-ticker" aria-label="前沿主题">
          <div className="frontier-ticker-track">
            {['GEOSPATIAL AI', '遥感基础模型', 'REAL-SCENE 3D', '数字孪生', 'CLOUD-NATIVE GIS', 'STAC', 'SENSORTHINGS', '实时空间感知'].map((item) => (
              <span key={item}>{item}<i aria-hidden="true" /></span>
            ))}
          </div>
        </div>

        <section className="frontier-literacy" aria-label="阅读前的三个坐标">
          <div className="frontier-section-kicker"><span>00</span>先建立三个阅读坐标</div>
          <div className="literacy-grid">
            <article><span>01 / SPACE</span><h3>空间显式</h3><p>位置、距离、邻接、尺度与空间异质性，是地理数据区别于普通表格的关键。</p></article>
            <article><span>02 / TIME</span><h3>时序变化</h3><p>同一地点的多期观测比单张地图更能揭示过程，但必须核对季节、传感器与预处理。</p></article>
            <article><span>03 / EVIDENCE</span><h3>证据与边界</h3><p>模型准确率、模拟画面和建设规划都有适用条件；结论要能追溯到数据、方法和来源。</p></article>
          </div>
        </section>

        <section id="frontier-directions" className="frontier-directions">
          <header className="frontier-section-head">
            <div>
              <p className="frontier-section-kicker"><span>01</span>四个方向 / RESEARCH MAP</p>
              <h2>技术如何从教材长出来</h2>
            </div>
            <p>每个方向都连接教材知识点，并给出真实研究、常见误读与可执行的课堂任务。</p>
          </header>

          <nav className="frontier-direction-nav" aria-label="前沿方向跳转">
            {DIRECTIONS.map((direction) => (
              <button
                key={direction.id}
                className={activeDirection === direction.id ? 'is-active' : ''}
                onClick={() => scrollTo(`frontier-${direction.id}`)}
              >
                <span>{direction.number}</span>{direction.title.split('：')[0]}
              </button>
            ))}
          </nav>

          {DIRECTIONS.map((direction, index) => (
            <article
              key={direction.id}
              id={`frontier-${direction.id}`}
              className={`frontier-direction${index % 2 === 1 ? ' is-reverse' : ''}`}
            >
              <header className="direction-head">
                <span className="direction-number">{direction.number}</span>
                <div>
                  <p className="direction-en">{direction.en}</p>
                  <h3>{direction.title}</h3>
                  <p className="direction-subtitle">{direction.subtitle}</p>
                </div>
                <CitationLinks ids={direction.citations} />
              </header>

              <div className="direction-grid">
                <div className="direction-narrative">
                  <p className="direction-lead">{citedText(direction.lead)}</p>
                  <div className="direction-points">
                    {direction.points.map((point, pointIndex) => (
                      <section key={point.title}>
                        <span>{String(pointIndex + 1).padStart(2, '0')}</span>
                        <div>
                          <h4>{point.title}</h4>
                          <p>{citedText(point.text)}</p>
                        </div>
                      </section>
                    ))}
                  </div>
                  <aside className="direction-example">
                    <span>{direction.example.label}</span>
                    <p>
                      {citedText(direction.example.text)}
                      <a className="inline-citation" href={`#source-${direction.example.citation}`} aria-label={`参考资料 ${direction.example.citation}`}>
                        [{direction.example.citation}]
                      </a>
                    </p>
                  </aside>
                  <aside className="direction-myth">
                    <strong>常见误读</strong>
                    <p>{direction.myth}</p>
                  </aside>
                  <p className="direction-textbook">{direction.textbook}</p>
                </div>

                <div className="direction-visuals">
                  <DirectionDiagram kind={direction.diagram} />
                  {direction.image && (
                    <figure className="frontier-photo">
                      <div className="frontier-photo-media">
                        <ZoomableImage
                          src={
                            direction.id === 'geoai' && !reducedMotion && !caseMotion
                              ? '/frontier/geoai-amazon-poster.webp'
                              : direction.image.src
                          }
                          alt={direction.image.alt}
                          caption={direction.image.caption}
                          loading="lazy"
                          decoding="async"
                        />
                        <span>SOURCE IMAGE / {direction.number}</span>
                        {direction.id === 'geoai' && !reducedMotion && (
                          <button
                            type="button"
                            className="case-motion-toggle"
                            onClick={() => setCaseMotion((value) => !value)}
                          >
                            {caseMotion ? '暂停案例动图' : '播放案例动图'}
                          </button>
                        )}
                      </div>
                      <figcaption>
                        <p>{direction.image.caption}</p>
                        <div className="photo-credit">
                          <span>{direction.image.credit}</span>
                          <a href={direction.image.sourceUrl} target="_blank" rel="noreferrer">图片原始页面 ↗</a>
                        </div>
                        <details className="photo-license">
                          <summary>使用说明与署名</summary>
                          <p>{direction.image.license}</p>
                        </details>
                      </figcaption>
                    </figure>
                  )}
                  {direction.id === 'cloud' && (
                    <div className="standard-mark">
                      <ZoomableImage
                        src="/frontier/stac-official.webp"
                        alt="STAC 官方标识"
                        caption="STAC 官方标识"
                        loading="lazy"
                      />
                      <p>STAC 官方标识。规范用于统一描述时空资产；标识本身不代表本站获得 STAC 项目背书。<a href="https://stacspec.org/en" target="_blank" rel="noreferrer">来源</a></p>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </section>

        <section id="frontier-research" className="frontier-research">
          <header className="frontier-section-head">
            <div>
              <p className="frontier-section-kicker"><span>02</span>课堂研究 / INQUIRY LAB</p>
              <h2>把前沿话题变成可核验的小课题</h2>
            </div>
            <p>不要求中学生训练大模型或部署云平台；先练习数据记录、样本复核、来源引用与不确定性表达。</p>
          </header>

          <div className="research-shell">
            <div className="research-tabs" role="tablist" aria-label="研究任务">
              {RESEARCH_TASKS.map((item) => (
                <button
                  key={item.id}
                  role="tab"
                  aria-selected={activeTask === item.id}
                  className={activeTask === item.id ? 'is-active' : ''}
                  onClick={() => setActiveTask(item.id)}
                >
                  <span>{item.tag.split(' / ')[0]}</span>
                  <strong>{item.title}</strong>
                  <i aria-hidden="true">→</i>
                </button>
              ))}
            </div>
            <div className="research-panel" role="tabpanel" key={task.id}>
              <p className="research-tag">{task.tag}</p>
              <h3>{task.title}</h3>
              <p className="research-question">{task.question}</p>
              <ol className="research-steps">
                {task.steps.map((step, index) => (
                  <li key={step}><span>{String(index + 1).padStart(2, '0')}</span>{step}</li>
                ))}
              </ol>
              <div className="research-output"><span>提交成果</span><p>{task.output}</p></div>
              <div className="research-sources">
                <span>资料依据</span>
                <CitationLinks ids={task.sourceIds} />
              </div>
            </div>
          </div>
        </section>

        <section id="frontier-sources" className="frontier-sources">
          <header className="frontier-section-head">
            <div>
              <p className="frontier-section-kicker"><span>03</span>资料来源 / REFERENCES</p>
              <h2>论文、标准与官方资料</h2>
            </div>
            <p>检索与核验日期：{FRONTIER_UPDATED}。优先使用原始论文、标准文本和发布机构页面；链接在新窗口打开。</p>
          </header>

          <ol className="source-list">
            {SOURCES.map((source) => (
              <li key={source.id} id={`source-${source.index}`} className="source-item">
                <span className="source-index">[{source.index}]</span>
                <div className="source-body">
                  <div className="source-meta">
                    <span className={`source-type type-${source.type}`}>{source.type}</span>
                    <span>{source.year}</span>
                    {source.doi && <span>DOI {source.doi}</span>}
                  </div>
                  <h3>
                    <a href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a>
                  </h3>
                  <p className="source-author">{source.author}</p>
                  <p className="source-used">本页用于：{source.usedFor}</p>
                </div>
                {source.id === 'stac' && (
                  <ZoomableImage
                    className="source-thumb"
                    src="/frontier/stac-official.webp"
                    alt="STAC 标识"
                    caption="STAC 标识"
                    loading="lazy"
                  />
                )}
              </li>
            ))}
          </ol>

          <div className="frontier-disclaimer">
            <strong>引用与图片说明</strong>
            <p>
              本页为高中地理教学拓展材料，不是对任何商业软件或技术路线的推荐。外部图片版权归原作者或机构所有，
              均保留原始来源；除明确开放许可的资料外，再次复制、发布或用于其他宣传用途前，应复核相应网站的使用条款。
              页内结构图为教学示意，不表示真实系统架构、实时数据或分析精度。
            </p>
          </div>
        </section>

        <footer className="frontier-footer">
          <span>GIS RESEARCH FRONTIER / 教学拓展资料</span>
          <p>教材知识提供坐标，证据与方法决定我们能走多远。</p>
          <div>
            <button onClick={onReadTextbook}>回到教材阅读</button>
            <button onClick={onHome}>返回课程首页</button>
            <button onClick={() => scrollTo('frontier-page-top')}>回到顶部 ↑</button>
          </div>
        </footer>
      </main>
    </div>
  );
}
