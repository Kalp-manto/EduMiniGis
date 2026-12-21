/**
 * 情景任务 · 开始前 GIS 教学弹窗
 *
 * 用可滚动的长页说明本任务的操作顺序、每一步的意义、真实应用与研究导读。
 * 右侧可展开独立 AI 教学助教；点击内容的“引用问 AI”只填充对话，不执行地图操作。
 * 教学展示与问答均不参与情景门禁，也不自动加载或修改任何数据。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaseDef } from './types';
import {
  getCaseTeachingProfile,
  type CaseTeachingCitation,
} from './caseTeachingKnowledge';
import {
  CaseTeachingAssistant,
  type CaseTeachingQuoteRequest,
} from './CaseTeachingAssistant';

interface Props {
  def: CaseDef;
  /** 是否同时展示“进入任务”语义；回顾时为 false */
  atTaskStart?: boolean;
  onClose: () => void;
}

export function CaseGisLessonModal({ def, atTaskStart = false, onClose }: Props) {
  const lesson = def.gisLesson;
  const profile = getCaseTeachingProfile(def.slug);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [pendingQuote, setPendingQuote] = useState<CaseTeachingQuoteRequest | null>(null);
  const quoteNonce = useRef(0);

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (assistantOpen) setAssistantOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assistantOpen, onClose]);

  const quote = useCallback((citation: CaseTeachingCitation) => {
    quoteNonce.current += 1;
    setPendingQuote({ citation, nonce: quoteNonce.current });
    setAssistantOpen(true);
  }, []);

  if (!lesson || !profile) return null;

  const quoteButton = (citation: CaseTeachingCitation, label = '引用问 AI') => (
    <button
      type="button"
      className="case-teaching-quote-btn"
      onClick={() => quote(citation)}
      data-case-teaching-quote={`${citation.kind}-${citation.index}`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="case-story-overlay"
      data-case-gis-lesson-overlay="true"
      onClick={onClose}
    >
      <div
        className={`case-story-modal case-gis-lesson-modal${assistantOpen ? ' has-teaching-assistant' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="case-gis-lesson-title"
        data-case-gis-lesson={def.slug}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="case-story-head">
          <span className="case-story-step">GIS 教学</span>
          <div className="min-w-0 flex-1">
            <h2 id="case-gis-lesson-title" className="case-story-title">
              {def.title} · 操作流程与实际应用
            </h2>
            <p className="mt-0.5 text-[11px] text-on-surface-variant">
              点击任意内容的“引用问 AI”，可在右侧单独追问；本页可滚动阅读，关闭后可从任务面板顶部再次打开。
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="case-icon-btn"
            onClick={onClose}
            title="关闭 GIS 教学"
            aria-label="关闭 GIS 教学"
          >
            ✕
          </button>
        </div>

        <div className="case-gis-lesson-workspace">
          <div className="case-gis-lesson-body">
            <section className="case-gis-lesson-intro">
              <h3 className="case-gis-lesson-section-title">这张任务图要解决什么问题？</h3>
              <p className="mt-1.5 text-[13px] leading-7 text-on-surface">{lesson.intro}</p>
            </section>

            <section className="mt-5">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <h3 className="case-gis-lesson-section-title">操作流程与每一步的意义</h3>
                <span className="text-[11px] text-on-surface-variant">每一步都可单独引用追问</span>
              </div>
              <ol className="mt-3 space-y-3">
                {lesson.steps.map((step, index) => (
                  <li
                    key={`${step.title}-${index}`}
                    className="case-gis-lesson-step"
                    data-gis-lesson-step={index + 1}
                  >
                    <div className="case-gis-lesson-step-no">{index + 1}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-semibold text-on-surface">{step.title}</h4>
                        {quoteButton({ kind: 'step', index })}
                      </div>
                      <p className="mt-1.5 text-xs leading-6 text-on-surface-variant">
                        <span className="font-semibold text-primary">怎么做 · </span>
                        {step.operation}
                      </p>
                      <p className="mt-1 text-xs leading-6 text-on-surface-variant">
                        <span className="font-semibold text-secondary">为什么 · </span>
                        {step.meaning}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section className="mt-5">
              <h3 className="case-gis-lesson-section-title">这些方法在生活与工作中的应用</h3>
              <div className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
                {lesson.applications.map((application, index) => (
                  <div key={application} className="case-gis-lesson-application">
                    <span className="mt-0.5 shrink-0 text-success" aria-hidden>
                      ✓
                    </span>
                    <span className="min-w-0 flex-1">{application}</span>
                    {quoteButton({ kind: 'application', index }, '追问')}
                  </div>
                ))}
              </div>
            </section>

            {lesson.cautions && lesson.cautions.length > 0 && (
              <section className="mt-5">
                <h3 className="case-gis-lesson-section-title">读图与结论边界</h3>
                <ul className="mt-2 space-y-1.5">
                  {lesson.cautions.map((caution, index) => (
                    <li key={caution} className="case-gis-lesson-caution">
                      <span className="shrink-0 text-warning" aria-hidden>
                        !
                      </span>
                      <span className="min-w-0 flex-1">{caution}</span>
                      {quoteButton({ kind: 'caution', index }, '追问')}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="mt-5" data-case-research-section={def.slug}>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <h3 className="case-gis-lesson-section-title">科研前沿导读</h3>
                <span className="text-[11px] text-on-surface-variant">
                  人工精选方向与文献，非实时检索；不代表本平台已实现这些研究方法
                </span>
              </div>
              <div className="mt-2.5 space-y-2.5">
                {profile.researchTopics.map((topic, index) => (
                  <article key={topic.title} className="case-gis-research-topic">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-semibold text-on-surface">{topic.title}</h4>
                      {quoteButton({ kind: 'research', index }, '引用问研究依据')}
                    </div>
                    <p className="mt-1 text-xs leading-6 text-on-surface-variant">{topic.summary}</p>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      {topic.sourceIds.map((id) => {
                        const source = profile.sources.find((item) => item.id === id);
                        if (!source) return null;
                        return source.url ? (
                          <a key={id} href={source.url} target="_blank" rel="noreferrer" className="case-teaching-source-link">
                            {source.title} ↗
                          </a>
                        ) : (
                          <span key={id}>{source.title}</span>
                        );
                      })}
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section className="mt-5">
              <details className="case-gis-lesson-sources">
                <summary>本任务参考资料与数据口径（{profile.sources.length}）</summary>
                <ul>
                  {profile.sources.map((source) => (
                    <li key={source.id}>
                      {source.url ? (
                        <a href={source.url} target="_blank" rel="noreferrer">
                          {source.title} ↗
                        </a>
                      ) : (
                        <span>{source.title}</span>
                      )}
                      <span className="ml-1 text-on-surface-variant">
                        {source.publisher}
                        {source.year ? `，${source.year}` : ''}
                        {source.doi ? ` · DOI ${source.doi}` : ''}
                      </span>
                      <span className="mt-0.5 block text-on-surface-variant/80">{source.note}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          </div>

          <CaseTeachingAssistant
            slug={def.slug}
            open={assistantOpen}
            onToggle={() => setAssistantOpen((value) => !value)}
            pendingQuote={pendingQuote}
          />
        </div>

        <div className="case-story-foot case-gis-lesson-foot">
          <span className="mr-auto hidden text-[11px] leading-5 text-on-surface-variant sm:block">
            教学说明不替代真实数据核验；AI 回答仅限本任务资料库，文献可在上方直接核验。
          </span>
          <button type="button" className="case-btn-primary" onClick={onClose}>
            {atTaskStart ? '我已了解，进入任务' : '关闭教学'}
          </button>
        </div>
      </div>
    </div>
  );
}
