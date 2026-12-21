/**
 * 情景任务 · 右侧 AI 教学助教
 *
 * 独立会话、独立消息缓存；不调用 chatService、NPC、意图执行器或诊断事件。
 * 教学页通过 pendingQuote 把步骤/应用/研究方向引用到输入区，用户确认后再发送。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearAiAccessCode,
  setAiAccessCode,
} from '../utils/aiAccess';
import {
  getAiConfigLabel,
  isAiConfigComplete,
  useAiConfig,
} from '../utils/aiConfig';
import { LlmClientError } from '../services/llmErrors';
import { askCaseTeachingAssistant } from './caseTeachingAssistantService';
import {
  citationText,
  createLocalTeachingAnswer,
  getCaseTeachingProfile,
  listTeachingSources,
  type CaseTeachingCitation,
} from './caseTeachingKnowledge';

export interface CaseTeachingQuoteRequest {
  citation: CaseTeachingCitation;
  nonce: number;
}

interface Props {
  slug: string;
  open: boolean;
  onToggle: () => void;
  pendingQuote: CaseTeachingQuoteRequest | null;
}

interface TeachingMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: 'ai' | 'local' | 'curated';
  notice?: string;
  sourceIds?: string[];
  citation?: CaseTeachingCitation;
}

const SESSION_CACHE = new Map<string, TeachingMessage[]>();
let messageSeq = 0;

function nextId(): string {
  messageSeq += 1;
  return `teaching-msg-${Date.now()}-${messageSeq}`;
}

function welcomeMessage(slug: string): TeachingMessage {
  return {
    id: `welcome-${slug}`,
    role: 'assistant',
    content:
      '我是本任务的专属教学助教。可以问我具体操作、每一步的意义、生活与工作应用，或研究方向。\n\n点击左侧任意内容的“引用问 AI”，就能把它带到这里。我不会替你操作地图，也不会改动任务进度。',
    mode: 'local',
    sourceIds: ['task-lesson'],
  };
}

function quoteLabel(citation: CaseTeachingCitation): string {
  return citation.kind === 'step'
    ? `操作步骤 ${citation.index + 1}`
    : citation.kind === 'application'
      ? `生活应用 ${citation.index + 1}`
      : citation.kind === 'research'
        ? `研究方向 ${citation.index + 1}`
        : `结论边界 ${citation.index + 1}`;
}

function suggestedQuestion(citation: CaseTeachingCitation): string {
  switch (citation.kind) {
    case 'step':
      return '请解释这一步的具体操作和意义。';
    case 'application':
      return '这项应用如何对应本任务的 GIS 流程？实际使用要注意什么？';
    case 'research':
      return '请展开这个研究方向，并说明有哪些可核验的文献依据。';
    default:
      return '为什么有这个结论边界？实际使用时应怎样避免误读？';
  }
}

export function CaseTeachingAssistant({ slug, open, onToggle, pendingQuote }: Props) {
  const profile = getCaseTeachingProfile(slug);
  const [messages, setMessages] = useState<TeachingMessage[]>(
    () => SESSION_CACHE.get(slug) ?? [welcomeMessage(slug)],
  );
  const [draft, setDraft] = useState('');
  const [quote, setQuote] = useState<CaseTeachingCitation | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aiConfig = useAiConfig();
  const hasUserConfig = isAiConfigComplete(aiConfig);
  const hasAccessCode = Boolean(aiConfig.accessCode);
  const accessRequired = hasUserConfig ? aiConfig.accessCodeEnabled && !hasAccessCode : !hasAccessCode;
  const [accessDraft, setAccessDraft] = useState('');
  const [showAccessInput, setShowAccessInput] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<{
    question: string;
    citation: CaseTeachingCitation | null;
    forceLocal?: boolean;
  } | null>(null);

  useEffect(() => {
    SESSION_CACHE.set(slug, messages);
  }, [slug, messages]);

  useEffect(() => {
    if (!pendingQuote) return;
    setQuote(pendingQuote.citation);
    setDraft(suggestedQuestion(pendingQuote.citation));
    setError(null);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [pendingQuote]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, sending, open]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const sourcesFor = useCallback(
    (ids?: string[]) => (profile ? listTeachingSources(profile, ids) : []),
    [profile],
  );

  const appendLocal = useCallback(
    (question: string, citation: CaseTeachingCitation | null) => {
      if (!profile) return;
      const local = createLocalTeachingAnswer(slug, question, citation);
      setMessages((previous) => [
        ...previous,
        {
          id: nextId(),
          role: 'assistant',
          content: local.answer,
          mode: 'local',
          sourceIds: local.sourceIds,
          notice: '当前为本地教学资料检索回答，不是模型生成。',
        },
      ]);
    },
    [profile, slug],
  );

  const send = useCallback(
    async (forceLocal = false, retry = false) => {
      const question = draft.trim();
      if ((!question && !quote) || sending || !profile) return;
      if (!forceLocal && accessRequired) {
        setShowAccessInput(true);
        setError(
          hasUserConfig
            ? '访问码验证已开启，请先输入访问码；也可以点击“仅查本地资料”。'
            : '请先在界面设置填写 AI API/KEY/模型，或输入访问码；也可以点击“仅查本地资料”。',
        );
        return;
      }

      const citation = quote;
      const userContent = question || suggestedQuestion(citation!);
      const history = messages
        .filter((message) => message.id !== `welcome-${slug}` && !message.notice)
        .slice(-8)
        .map((message) => ({ role: message.role, content: message.content }));
      lastRequestRef.current = { question: userContent, citation, forceLocal };

      if (!retry) {
        setMessages((previous) => [
          ...previous,
          { id: nextId(), role: 'user', content: userContent, citation: citation ?? undefined },
        ]);
      }
      setDraft('');
      setQuote(null);
      setError(null);
      setSending(true);

      if (forceLocal) {
        appendLocal(userContent, citation);
        setSending(false);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), 60_000);
      try {
        const result = await askCaseTeachingAssistant(
          { slug, question: userContent, citation, history },
          controller.signal,
        );
        setMessages((previous) => [
          ...previous,
          {
            id: nextId(),
            role: 'assistant',
            content: result.answer,
            mode: result.mode,
            notice: result.notice,
            sourceIds: result.sourceIds,
          },
        ]);
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === 'AbortError') {
          setError('请求已取消或超时，可重试；也可以改用本地资料回答。');
        } else if (caught instanceof LlmClientError && (caught.status === 401 || caught.status === 403)) {
          setShowAccessInput(true);
          setError(
            hasUserConfig
              ? 'AI 请求被拒绝（401/403）：请检查「界面设置 → AI 模型与密钥」中的 API Key、模型或访问码。'
              : '访问码无效或缺失。请重新输入后重试，或仅查本地资料。',
          );
        } else {
          setError('教学 AI 请求失败，可重试或改用本地资料回答。');
        }
        // 保留最后一次问题，便于重试；用户消息已在对话中，不重复添加。
        setDraft(userContent);
        setQuote(citation);
      } finally {
        window.clearTimeout(timeout);
        abortRef.current = null;
        setSending(false);
      }
    },
    [appendLocal, accessRequired, draft, hasUserConfig, messages, profile, quote, sending, slug],
  );

  const saveAccessCode = () => {
    const code = accessDraft.trim();
    if (!code) return;
    setAiAccessCode(code);
    setShowAccessInput(false);
    setAccessDraft('');
    setError(null);
  };

  const clearAccess = () => {
    clearAiAccessCode();
    setShowAccessInput(true);
  };

  const allSources = useMemo(() => sourcesFor(), [sourcesFor]);
  if (!profile) return null;

  if (!open) {
    return (
      <aside className="case-teaching-rail" data-case-teaching-rail={slug}>
        <button
          type="button"
          className="case-teaching-rail-button"
          onClick={onToggle}
          title="打开本任务 AI 教学助教"
          aria-label="打开 AI 教学助教"
          data-case-teaching-open={slug}
        >
          <span aria-hidden>AI</span>
          <span className="case-teaching-rail-text">教学助教 · 引用提问</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="case-teaching-assistant" data-case-teaching-assistant={slug} aria-label="本任务 AI 教学助教">
      <div className="case-teaching-head">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="case-teaching-ai-badge">AI</span>
            <h3 className="truncate text-sm font-semibold text-on-surface">任务教学助教</h3>
          </div>
          <p className="mt-0.5 truncate text-[10px] text-on-surface-variant" title={profile.scope}>
            仅讨论：{profile.scope}
          </p>
        </div>
        <button type="button" className="case-icon-btn shrink-0" onClick={onToggle} title="收起 AI 助教" aria-label="收起 AI 助教">
          »
        </button>
      </div>

      <div className="case-teaching-security">
        <span className="min-w-0 flex-1 truncate">独立会话 · 不执行地图操作 · 不影响任务评分</span>
        <span className="flex shrink-0 items-center gap-2">
          {hasUserConfig && !accessRequired && (
            <span className="truncate text-[10px] text-primary" data-case-teaching-memory-ai={slug}>
              内存 AI：{getAiConfigLabel(aiConfig)}
            </span>
          )}
          {hasAccessCode ? (
            <button type="button" className="shrink-0 text-[10px] text-on-surface-variant hover:text-primary" onClick={clearAccess}>
              清除访问码
            </button>
          ) : null}
        </span>
      </div>

      {(showAccessInput || accessRequired) && (
        <div className="case-teaching-access">
          <p className="text-[11px] leading-5 text-on-surface-variant">
            {hasUserConfig
              ? accessRequired
                ? '访问码验证已开启，请输入访问码（仅保存在当前页面内存）。'
                : '访问码可能已失效，请重新输入。'
              : hasAccessCode
                ? '访问码可能已失效，请重新输入。'
                : '输入 AI 访问码后使用真实模型；也可以先到「界面设置 → AI 模型与密钥」填写自己的 API。'}
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <input
              type="password"
              value={accessDraft}
              onChange={(event) => setAccessDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveAccessCode();
              }}
              placeholder="AI 访问码"
              aria-label="AI 访问码"
              className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-2 py-1 text-xs outline-none focus:border-primary"
            />
            <button type="button" className="case-teaching-small-primary" onClick={saveAccessCode}>
              保存
            </button>
          </div>
        </div>
      )}

      <div ref={scrollRef} className="case-teaching-messages" aria-live="polite">
        {messages.map((message) => (
          <div key={message.id} className={`case-teaching-message is-${message.role}`} data-teaching-message-role={message.role}>
            {message.citation && (
              <div className="case-teaching-message-quote">
                <span>{quoteLabel(message.citation)}</span>
                {citationText(profile, message.citation).slice(0, 140)}
                {citationText(profile, message.citation).length > 140 ? '…' : ''}
              </div>
            )}
            <div className="case-teaching-bubble">
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
              {message.role === 'assistant' && (
                <div className="case-teaching-message-meta">
                  <span>
                    {message.mode === 'ai'
                      ? 'AI 模型回答'
                      : message.mode === 'curated'
                        ? '核验教学内容'
                        : '本地资料回答'}
                  </span>
                  {message.notice && <span className="case-teaching-notice">{message.notice}</span>}
                </div>
              )}
            </div>
            {message.role === 'assistant' && message.sourceIds?.length ? (
              <div className="case-teaching-message-sources">
                {sourcesFor(message.sourceIds).map((source) =>
                  source.url ? (
                    <a key={source.id} href={source.url} target="_blank" rel="noreferrer" title={source.note}>
                      {source.doi ? `DOI ${source.doi}` : source.title}
                    </a>
                  ) : (
                    <span key={source.id}>依据：{source.title}</span>
                  ),
                )}
              </div>
            ) : null}
          </div>
        ))}
        {sending && (
          <div className="case-teaching-thinking" role="status">
            <span /> <span /> <span /> 正在依据本任务资料生成回答…
          </div>
        )}
      </div>

      <details className="case-teaching-references">
        <summary>本任务参考资料（{allSources.length}）· 非实时文献检索</summary>
        <ul>
          {allSources.map((source) => (
            <li key={source.id}>
              {source.url ? (
                <a href={source.url} target="_blank" rel="noreferrer">
                  {source.title}
                </a>
              ) : (
                <span>{source.title}</span>
              )}
              {source.year ? `（${source.year}）` : ''}
              {source.doi ? ` · ${source.doi}` : ''}
            </li>
          ))}
        </ul>
      </details>

      {error && (
        <div className="case-teaching-error" role="alert">
          <span>{error}</span>
          {lastRequestRef.current && (
            <button type="button" onClick={() => void send(lastRequestRef.current?.forceLocal ?? false, true)} disabled={sending}>
              重试
            </button>
          )}
        </div>
      )}

      <div className="case-teaching-composer">
        {quote && (
          <div className="case-teaching-quote">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-primary">已引用 · {quoteLabel(quote)}</span>
              <button type="button" onClick={() => setQuote(null)} title="移除引用" aria-label="移除引用">
                ✕
              </button>
            </div>
            <p>{citationText(profile, quote).slice(0, 220)}{citationText(profile, quote).length > 220 ? '…' : ''}</p>
          </div>
        )}
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send(false);
            }
          }}
          rows={3}
          maxLength={1000}
          placeholder="询问本任务的操作、意义、应用或研究依据…"
          aria-label="输入本任务教学问题"
          className="case-teaching-input"
        />
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <button type="button" className="text-[10px] text-on-surface-variant hover:text-primary" onClick={() => void send(true)} disabled={sending}>
            仅查本地资料
          </button>
          <button
            type="button"
            className="case-teaching-send"
            onClick={() => void send(false)}
            disabled={sending || (!draft.trim() && !quote)}
            data-case-teaching-send={slug}
          >
            {sending ? '回答中…' : !accessRequired ? '发送给 AI' : '发送（需访问码）'}
          </button>
        </div>
      </div>
    </aside>
  );
}
