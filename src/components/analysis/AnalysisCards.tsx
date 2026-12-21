/**
 * 空间分析共用卡片：结果解读卡（固定四块）与失败提示卡。
 * 支持折叠（默认展开，折叠后保留一行摘要）与关闭（仅移出当前工具页，不删历史）。
 * 章节跳转通过 onOpenGuide 回调；工具面板与后续分析工具复用。
 */
import { useId } from 'react';
import type {
  AnalysisFailureModel,
  AnalysisResultCardModel,
} from '../../analysis/analysisGuides';
import { ANALYSIS_GUIDES, SPATIAL_GUIDE_CHAPTER_ID } from '../../analysis/analysisGuides';
import { ThemedIcon } from '../../ui/FlatIcon';
// 复用 App 注册的全局布局入口（与顶栏「布局」、任务链 openLayout 同一实现，避免另造渲染/页面）
import { useChainStore } from '../../chain/chainStore';
import './analysisCards.css';

interface CommonProps {
  onOpenGuide?: (chapterId: string) => void;
}

/** 卡片外壳操作：折叠 / 关闭 / 折叠后摘要 */
interface CardChrome {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onClose?: () => void;
  /** 折叠后的一行摘要：工具名 · 状态 · 关键结论 */
  summary?: string;
}

function GuideButton({ onOpenGuide }: CommonProps) {
  if (!onOpenGuide) return null;
  return (
    <button
      type="button"
      className="analysis-card__guide"
      onClick={() => onOpenGuide(SPATIAL_GUIDE_CHAPTER_ID)}
    >
      <ThemedIcon name="guide" emoji="📖" size={12} className="inline-block align-[-1px] mr-1" />
      打开指南第 13 章
    </button>
  );
}

/**
 * 结果卡 → 布局制图入口。
 * 布局页复用主地图（栅格/矢量均已渲染），这里只负责跳转，不再造一套渲染。
 */
function LayoutButton() {
  return (
    <button
      type="button"
      className="analysis-card__guide"
      onClick={() => useChainStore.getState().openLayout()}
      title="按当前地图与图层进入布局视图（栅格成果会随图层一起进入图例与地图框）"
    >
      <ThemedIcon name="layout" emoji="🧩" size={12} className="inline-block align-[-1px] mr-1" />
      进入布局制图
    </button>
  );
}

function CardActions({
  collapsed,
  bodyId,
  title,
  onToggleCollapse,
  onClose,
}: CardChrome & { bodyId: string; title: string }) {
  if (!onToggleCollapse && !onClose) return null;
  return (
    <div className="analysis-card__actions">
      {onToggleCollapse && (
        <button
          type="button"
          className="analysis-card__action"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          title={collapsed ? '展开卡片' : '折叠卡片'}
          aria-label={`${collapsed ? '展开' : '折叠'}${title}`}
        >
          <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
        </button>
      )}
      {onClose && (
        <button
          type="button"
          className="analysis-card__action analysis-card__action--close"
          onClick={onClose}
          title="关闭卡片（学习系统中的历史记录仍保留）"
          aria-label={`关闭${title}（历史记录仍保留）`}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}

export function AnalysisResultCard({
  card,
  onOpenGuide,
  collapsed = false,
  onToggleCollapse,
  onClose,
  summary,
}: CommonProps & CardChrome & { card: AnalysisResultCardModel }) {
  const guide = ANALYSIS_GUIDES[card.tool];
  const bodyId = `analysis-card-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <div
      className={`analysis-card analysis-card--${card.tool}${collapsed ? ' is-collapsed' : ''}`}
      role="group"
      aria-label={card.title}
    >
      <div className="analysis-card__head">
        <span className="analysis-card__icon" aria-hidden="true">
          <ThemedIcon emoji={guide?.icon ?? '📊'} size={15} />
        </span>
        <div className="analysis-card__titles">
          {onToggleCollapse ? (
            <button
              type="button"
              className="analysis-card__titles-toggle"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              title={collapsed ? '展开卡片' : '折叠卡片'}
            >
              <span className="analysis-card__title">{card.title}</span>
              <span className="analysis-card__sub">
                {collapsed && summary ? summary : guide?.title ?? '空间分析结果'}
              </span>
            </button>
          ) : (
            <>
              <div className="analysis-card__title">{card.title}</div>
              <div className="analysis-card__sub">
                {collapsed && summary ? summary : guide?.title ?? '空间分析结果'}
              </div>
            </>
          )}
        </div>
        <CardActions
          collapsed={collapsed}
          bodyId={bodyId}
          title={card.title}
          onToggleCollapse={onToggleCollapse}
          onClose={onClose}
        />
      </div>

      <div className={`analysis-card__body${collapsed ? ' is-collapsed' : ''}`} id={bodyId}>
        <div className="analysis-card__body-inner">
          <section className="analysis-card__block">
            <h4 className="analysis-card__block-title"><span>①</span>我做了什么</h4>
            <p className="analysis-card__method">{card.method}</p>
            {card.params.length > 0 && (
              <div className="analysis-card__chips">
                {card.params.map((p) => (
                  <span className="analysis-card__chip" key={`${p.label}-${p.value}`}>
                    <em>{p.label}</em>
                    {p.value}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="analysis-card__block">
            <h4 className="analysis-card__block-title"><span>②</span>关键数字</h4>
            {card.metrics.length > 0 && (
              <div className="analysis-card__metrics">
                {card.metrics.map((m) => (
                  <div
                    className={`analysis-card__metric${m.tone === 'warn' ? ' is-warn' : ''}`}
                    key={`${m.label}-${m.value}`}
                    title={m.hint}
                  >
                    <span className="analysis-card__metric-label">{m.label}</span>
                    <span className="analysis-card__metric-value">{m.value}</span>
                    {m.hint && <span className="analysis-card__metric-hint">{m.hint}</span>}
                  </div>
                ))}
              </div>
            )}
            {card.legend && card.legend.length > 0 && (
              <div className="analysis-card__legend" aria-label="图例">
                {card.legend.map((item) => (
                  <span className="analysis-card__legend-item" key={item.label}>
                    <span className="analysis-card__swatch" style={{ background: item.color }} />
                    {item.label}
                  </span>
                ))}
              </div>
            )}
          </section>

          {(card.read.length > 0 || (card.warnings && card.warnings.length > 0)) && (
            <section className="analysis-card__block">
              <h4 className="analysis-card__block-title"><span>③</span>怎么看这张图</h4>
              {card.read.length > 0 && (
                <ul className="analysis-card__list">
                  {card.read.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
              {card.warnings && card.warnings.length > 0 && (
                <div className="analysis-card__warnings">
                  {card.warnings.map((w) => (
                    <p key={w}>
                      <ThemedIcon name="warning" emoji="⚠️" size={12} className="inline-block align-[-1px] mr-1" />
                      {w}
                    </p>
                  ))}
                </div>
              )}
            </section>
          )}

          {card.next.length > 0 && (
            <section className="analysis-card__block analysis-card__block--next">
              <h4 className="analysis-card__block-title"><span>④</span>下一步</h4>
              <ul className="analysis-card__list">
                {card.next.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
              <GuideButton onOpenGuide={onOpenGuide} />
              <LayoutButton />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export function AnalysisFailureCard({
  failure,
  onOpenGuide,
  collapsed = false,
  onToggleCollapse,
  onClose,
  summary,
}: CommonProps & CardChrome & { failure: AnalysisFailureModel }) {
  const guide = ANALYSIS_GUIDES[failure.tool];
  const bodyId = `analysis-failure-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <div
      className={`analysis-failure${collapsed ? ' is-collapsed' : ''}`}
      role="alert"
    >
      <div className="analysis-failure__head">
        <span className="analysis-failure__icon" aria-hidden="true">
          <ThemedIcon emoji={guide?.icon ?? '⚠️'} size={15} />
        </span>
        <div className="analysis-failure__titles">
          {onToggleCollapse ? (
            <button
              type="button"
              className="analysis-card__titles-toggle analysis-card__titles-toggle--failure"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              title={collapsed ? '展开失败提示' : '折叠失败提示'}
            >
              <span className="analysis-failure__title">{failure.title}</span>
              <span className="analysis-failure__reason">
                {collapsed && summary ? summary : failure.reason}
              </span>
            </button>
          ) : (
            <>
              <div className="analysis-failure__title">{failure.title}</div>
              <div className="analysis-failure__reason">{failure.reason}</div>
            </>
          )}
        </div>
        <CardActions
          collapsed={collapsed}
          bodyId={bodyId}
          title={failure.title}
          onToggleCollapse={onToggleCollapse}
          onClose={onClose}
        />
      </div>

      <div className={`analysis-card__body${collapsed ? ' is-collapsed' : ''}`} id={bodyId}>
        <div className="analysis-card__body-inner">
          {failure.fixes.length > 0 && (
            <>
              <h4 className="analysis-failure__fix-title">可以这样修复</h4>
              <ol className="analysis-failure__fixes">
                {failure.fixes.map((fix) => (
                  <li key={fix}>{fix}</li>
                ))}
              </ol>
            </>
          )}
          {failure.detail && <p className="analysis-failure__detail">{failure.detail}</p>}
          <GuideButton onOpenGuide={onOpenGuide} />
        </div>
      </div>
    </div>
  );
}
