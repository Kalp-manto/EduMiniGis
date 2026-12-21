import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ThemedIcon } from '../ui/FlatIcon';
import { useUiTheme } from '../ui/uiTheme';
import { GUIDE_CHAPTERS, GUIDE_TOTAL_IMAGES, type GuideToolId } from '../guide/guideData';
import '../guide/guide.css';
import { Z } from '../utils/zLayers';
import { diagnosisBus } from '../utils/diagnosisEventBus';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
  /** 深链：打开时定位到指定章节（无效时回退首页） */
  initialChapterId?: string | null;
  /** 指南内「去打开该工具」：直接切换到右侧工具面板 */
  onOpenTool?: (tool: GuideToolId) => void;
}

/**
 * 应用内「使用指南」弹窗：左侧章节导航 + 右侧图文步骤。
 * 独立组件，不依赖对话面板与助手逻辑，可被 iframe 场景直接复用。
 */
export default function GuideModal({ open, onClose, initialChapterId, onOpenTool }: GuideModalProps) {
  const { theme } = useUiTheme();
  const [activeId, setActiveId] = useState(GUIDE_CHAPTERS[0].id);
  const contentRef = useRef<HTMLElement | null>(null);

  /** 蓝白皮肤下指南正文不出现 emoji（保持与扁平图标一致） */
  const plain = (s: string) =>
    theme === 'flat'
      ? s
          .replace(/(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}|\u{200D})/gu, '')
          .replace(/「\s+/g, '「')
          .replace(/\s+」/g, '」')
          .replace(/\s{2,}/g, ' ')
      : s;

  // 深链定位：仅在传入章节 id 时切换，未传时保持上次浏览章节
  useEffect(() => {
    if (!open || !initialChapterId) return;
    const exists = GUIDE_CHAPTERS.some((c) => c.id === initialChapterId);
    setActiveId(exists ? initialChapterId : GUIDE_CHAPTERS[0].id);
  }, [open, initialChapterId]);

  // 行为埋点：只要指南被打开就记一条（覆盖顶栏、结果卡深链、助手等全部入口）
  useEffect(() => {
    if (!open) return;
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'L1_GUIDE_OPEN',
      target: 'guide_modal',
      parameters: { chapterId: initialChapterId ?? 'index' },
      metadata: { source: 'user' },
    });
  }, [open, initialChapterId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeId, open]);

  if (!open) return null;

  const index = Math.max(
    0,
    GUIDE_CHAPTERS.findIndex((c) => c.id === activeId)
  );
  const chapter = GUIDE_CHAPTERS[index];
  const goTo = (id: string) => setActiveId(id);

  return createPortal(
    <div
      className="guide-overlay"
      style={{ zIndex: Z.MODAL + 10 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="guide-dialog" role="dialog" aria-modal="true" aria-label="MiniGIS 使用指南">
        <header className="guide-header">
          <div className="guide-brand">
            <span className="guide-logo" aria-hidden="true">
              <ThemedIcon name="guide" emoji="📖" size={18} />
            </span>
            <div>
              <h2>MiniGIS 使用指南</h2>
              <p>功能入口与操作步骤 · 共 {GUIDE_CHAPTERS.length} 章 / {GUIDE_TOTAL_IMAGES} 张界面截图</p>
            </div>
          </div>
          <div className="guide-header-actions">
            <span className="guide-count">图文教程</span>
            <button type="button" className="guide-close" onClick={onClose} title="关闭指南" aria-label="关闭指南">
              <ThemedIcon name="close" emoji="✕" size={15} />
            </button>
          </div>
        </header>

        <div className="guide-body">
          <nav className="guide-nav" aria-label="指南章节">
            {GUIDE_CHAPTERS.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={`guide-nav-item${c.id === chapter.id ? ' is-active' : ''}`}
                onClick={() => goTo(c.id)}
                aria-current={c.id === chapter.id ? 'true' : undefined}
                title={plain(c.title)}
              >
                <span className="guide-nav-icon" aria-hidden="true">
                  <ThemedIcon emoji={c.icon} size={16} />
                </span>
                <span className="guide-nav-text">
                  <span className="guide-nav-title">{plain(c.title)}</span>
                  <span className="guide-nav-sub">{plain(c.summary)}</span>
                </span>
                <span className="guide-nav-num">{String(i + 1).padStart(2, '0')}</span>
              </button>
            ))}
          </nav>

          <main className="guide-content" ref={contentRef}>
            <section className="guide-chapter" aria-labelledby={`guide-chapter-${chapter.id}`}>
              <div className="guide-chapter-head">
                <span className="guide-chapter-index">第 {index + 1} 章</span>
                <h3 id={`guide-chapter-${chapter.id}`}>
                  <ThemedIcon emoji={chapter.icon} size={16} className="inline-block align-[-2px] mr-1" />
                  {plain(chapter.title)}
                </h3>
                <p>{plain(chapter.summary)}</p>
              </div>

              {chapter.table && (
                <div className="guide-table-wrap">
                  <table className="guide-table">
                    <thead>
                      <tr>
                        {chapter.table.head.map((head) => (
                          <th key={head} scope="col">
                            {plain(head)}
                          </th>
                        ))}
                        {chapter.table.rows.some((row) => row.tool) && <th scope="col">操作</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {chapter.table.rows.map((row, rowIndex) => (
                        <tr key={`${chapter.id}-row-${rowIndex}`}>
                          {row.cells.map((cell, cellIndex) => (
                            <td key={`${chapter.id}-cell-${rowIndex}-${cellIndex}`}>{plain(cell)}</td>
                          ))}
                          {chapter.table?.rows.some((r) => r.tool) && (
                            <td className="guide-table__action">
                              {row.tool && onOpenTool ? (
                                <button
                                  type="button"
                                  className="guide-tool-btn"
                                  onClick={() => onOpenTool(row.tool as GuideToolId)}
                                >
                                  打开
                                </button>
                              ) : null}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="guide-steps">
                {chapter.steps.map((step, i) => (
                  <div className="guide-step" key={`${chapter.id}-${i}`}>
                    <span className="guide-step-num" aria-hidden="true">
                      {i + 1}
                    </span>
                    <div>
                      <div className="guide-step-title">{plain(step.title)}</div>
                      <div className="guide-step-detail">{plain(step.detail)}</div>
                      {step.tool && onOpenTool && (
                        <button
                          type="button"
                          className="guide-tool-btn"
                          onClick={() => onOpenTool(step.tool as GuideToolId)}
                        >
                          去打开该工具 →
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {chapter.images.map((img) => (
                <figure className="guide-figure" key={img.src}>
                  <img src={img.src} alt={plain(img.caption)} loading="lazy" decoding="async" />
                  <figcaption>{plain(img.caption)}</figcaption>
                </figure>
              ))}

              {chapter.tips && (
                <div className="guide-tip">
                  <ThemedIcon name="info" emoji="💡" size={15} />
                  <div>{plain(chapter.tips)}</div>
                </div>
              )}

              <div className="guide-pager">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => goTo(GUIDE_CHAPTERS[index - 1].id)}
                >
                  ← 上一章
                </button>
                <span>
                  {index + 1} / {GUIDE_CHAPTERS.length}
                </span>
                <button
                  type="button"
                  disabled={index === GUIDE_CHAPTERS.length - 1}
                  onClick={() => goTo(GUIDE_CHAPTERS[index + 1].id)}
                >
                  下一章 →
                </button>
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>,
    document.body
  );
}
