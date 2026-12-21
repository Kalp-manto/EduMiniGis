/**
 * 课堂问答抽屉
 *
 * 边界：
 *   - 只调本机 /api/chat，不直连模型网关，前端包里没有任何密钥；
 *   - 每次提问都带上「当前章节 + 当前页 + 本页专业词 + 本页插图」，
 *     学生问「这一节的图怎么看」时能对上正在读的这一页；
 *   - 学生可见文案不出现内部 ID 与英文参数名。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { LearnPage } from '../content/types.ts';
import { FIGURE_MAP } from '../content/figures.ts';
import { GLOSSARY } from '../content/glossary.ts';
import { AiSettingsModal } from './AiSettingsModal.tsx';
import {
  getAiConfigLabel,
  getAiRequestHeaders,
  isAiConfigComplete,
  resetAiConfig,
  setAiConfig,
  useAiConfig,
} from '../utils/aiConfig.ts';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface Props {
  page: LearnPage;
  chapter: string;
  open: boolean;
  onClose: () => void;
  /** 面板宽度（px），由阅读页统一管理并记住上次宽度 */
  width: number;
  onWidthChange: (width: number) => void;
}

export const AI_MIN_WIDTH = 320;
export const AI_MAX_WIDTH = 720;

interface Status {
  configured: boolean;
  gate: boolean;
  model: string;
}

const TERM_RE = /\[\[([a-zA-Z][\w-]*)(?:\|([^\]]+))?\]\]/g;

/** 从页面块里抽出术语与插图，作为提问上下文 */
function useContext(page: LearnPage) {
  return useMemo(() => {
    const texts: string[] = [];
    const figureIds: string[] = [];
    for (const block of page.blocks) {
      if (block.kind === 'figure') figureIds.push(block.figureId);
      else if (block.kind === 'carousel') figureIds.push(...block.figureIds);
      else if (block.kind === 'list') texts.push(...block.items);
      else if (block.kind === 'table') texts.push(...block.head, ...block.rows.flat());
      else if (block.kind === 'timeline') texts.push(...block.items.map((i) => `${i.time}${i.title}${i.text ?? ''}`));
      else if (block.kind === 'dialogue') texts.push(block.speaker, ...block.lines);
      else if (block.kind !== 'concept' && block.kind !== 'hickory-overview' && block.kind !== 'hickory-question') {
        texts.push(block.text);
      }
    }

    const keys = new Set<string>();
    for (const text of texts) {
      for (const match of text.matchAll(TERM_RE)) keys.add(match[1]);
    }

    return {
      terms: [...keys]
        .map((k) => GLOSSARY[k])
        .filter(Boolean)
        .map((t) => ({ term: t.term, explanation: t.explain })),
      figures: figureIds
        .map((id) => FIGURE_MAP[id])
        .filter(Boolean)
        .map((f) => ({ title: f.title, caption: f.caption })),
    };
  }, [page]);
}

export function AiPanel({ page, chapter, open, onClose, width, onWidthChange }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const aiConfig = useAiConfig();
  const localReady = isAiConfigComplete(aiConfig);
  const code = aiConfig.accessCode;
  const configured = localReady || Boolean(status?.configured);
  const gateRequired = localReady ? aiConfig.accessCodeEnabled : Boolean(status?.gate);
  const accessReady = localReady
    ? !aiConfig.accessCodeEnabled || Boolean(code.trim())
    : !status?.gate || Boolean(code.trim());
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const context = useContext(page);

  const maxWidth = () => Math.max(AI_MIN_WIDTH, Math.min(AI_MAX_WIDTH, window.innerWidth - 360));
  const clampWidth = (value: number) => Math.round(Math.min(Math.max(value, AI_MIN_WIDTH), maxWidth()));

  /* 拖动左边缘改宽：面板右贴边，向左拖变宽，向右拖变窄 */
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const start = dragRef.current;
      if (!start) return;
      onWidthChange(clampWidth(start.width + (start.x - e.clientX)));
    };
    const stop = () => {
      setDragging(false);
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    // clampWidth 只依赖窗口宽度，随拖动事件重算即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, onWidthChange]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch('/api/ai-status')
      .then((r) => r.json())
      .then((data: { configured?: boolean; gate?: boolean; model?: string }) => {
        if (alive) {
          setStatus({
            configured: Boolean(data.configured),
            gate: Boolean(data.gate),
            model: data.model ?? '',
          });
        }
      })
      .catch(() => {
        if (alive) setStatus({ configured: false, gate: false, model: '' });
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || pending) return;
    if (!configured) {
      setError('尚未配置 AI：请点击右上角「AI 设置」填写 API 地址、API Key 和模型，或让老师在服务端配置。');
      return;
    }
    if (!accessReady) {
      setError(
        localReady && aiConfig.accessCodeEnabled
          ? '访问码验证已开启，请先在上方输入访问码。'
          : '请先输入访问码。',
      );
      return;
    }

    setError('');
    const history: Message[] = [...messages, { role: 'user', content: text }];
    setMessages([...history, { role: 'assistant', content: '' }]);
    setDraft('');
    setPending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAiRequestHeaders(),
        },
        body: JSON.stringify({
          messages: history,
          context: {
            chapter,
            pageTitle: page.title,
            textbookPages: page.textbookPages,
            terms: context.terms,
            figures: context.figures,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        const errorCode = (data as { code?: string } | null)?.code;
        setError(
          errorCode === 'llm_not_configured'
            ? localReady
              ? 'API 配置不完整或不可用，请检查「AI 设置」中的 API 地址、API Key 和模型。'
              : '这台电脑还没有配置模型密钥，先让老师配置后就能提问，或点击「AI 设置」填写自己的 API。'
            : errorCode === 'llm_invalid_config'
              ? 'API 地址格式不正确或不被允许，请在「AI 设置」中检查。'
              : errorCode === 'ai_access_denied'
                ? '访问码不对，请确认后重新输入。'
                : errorCode === 'ai_rate_limited'
                  ? '提问有点快，歇一会儿再问。'
                  : `回答暂时没接上（${res.status}），请稍后再试。`,
        );
        setMessages(history);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let answer = '';

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const evt = JSON.parse(payload) as { type: string; text?: string; message?: string };
            if (evt.type === 'delta' && evt.text) {
              answer += evt.text;
              setMessages([...history, { role: 'assistant', content: answer }]);
            } else if (evt.type === 'error') {
              setError(evt.message || '回答中断了，请重试。');
            }
          } catch {
            /* 上游偶发非 JSON 行，忽略 */
          }
        }
      }

      if (!answer.trim()) {
        setMessages(history);
        setError('这次没有生成回答，请换个问法再试。');
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError('网络断了，回答没有收到。');
      }
      setMessages((prev) => (prev[prev.length - 1]?.content ? prev : prev.slice(0, -1)));
    } finally {
      setPending(false);
      abortRef.current = null;
    }
  };

  const suggestions = [
    '这一节主要讲了什么？',
    context.figures.length > 0 ? '这一页的图怎么看？' : '这一页的重点是什么？',
    context.terms.length > 0 ? `用一句话解释「${context.terms[0].term}」` : '这部分和前面的内容有什么联系？',
  ];

  if (!open) return null;

  return (
    <aside
      className={`ai-panel${dragging ? ' is-dragging' : ''}`}
      aria-label="课堂问答"
      style={{ '--ai-w': `${width}px` } as CSSProperties}
    >
      <div
        className="ai-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整问答面板宽度"
        aria-valuemin={AI_MIN_WIDTH}
        aria-valuemax={AI_MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        title="拖动改变问答面板宽度"
        onPointerDown={(e) => {
          e.preventDefault();
          dragRef.current = { x: e.clientX, width };
          setDragging(true);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onWidthChange(clampWidth(width + 40));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onWidthChange(clampWidth(width - 40));
          }
        }}
      >
        <span className="ai-resize-grip" aria-hidden="true" />
        <span className="ai-resize-tip">{dragging ? `宽度 ${width}px` : '拖动调宽'}</span>
      </div>

      <header className="ai-head">
        <div>
          <p className="ai-eyebrow">课堂助手</p>
          <h3 className="ai-title">问一问这节课</h3>
        </div>
        <div className="ai-head-actions">
          <button
            type="button"
            className="ai-settings-btn"
            onClick={() => setSettingsOpen(true)}
            data-testid="ai-settings-open"
          >
            AI 设置
          </button>
          <button className="ai-close" onClick={onClose} aria-label="收起问答">
            收起
          </button>
        </div>
      </header>

      <p className="ai-context">
        正在读：{page.title}
        <span className="ai-context-dot">·</span>
        {page.kind === 'scenario' ? `课外情景 · ${page.textbookPages}` : `教材 ${page.textbookPages}`}
      </p>

      {localReady ? (
        <div className="ai-config-badge">
          <span data-testid="ai-config-active">
            浏览器内存配置：{getAiConfigLabel(aiConfig)}（刷新即清）
          </span>
          <button type="button" onClick={() => resetAiConfig()}>
            清除配置
          </button>
        </div>
      ) : status?.configured ? (
        <div className="ai-config-badge">
          <span>服务端模型：{status.model || '已配置'}</span>
        </div>
      ) : null}

      {gateRequired && (
        <div className="ai-gate">
          <input
            type="password"
            data-testid="ai-access-code"
            value={code}
            placeholder={localReady ? '访问码（已开启验证）' : '访问码（由老师提供）'}
            onChange={(e) => setAiConfig({ accessCode: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <span className="ai-gate-hint">仅保存在当前页面内存，刷新即清</span>
        </div>
      )}

      <div className="ai-messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="ai-empty">
            <p>可以问课本里的概念，也可以指着这一页的图问怎么看。</p>
            <p className="ai-empty-hint">助手只讲教材里有的内容，教材没写的地方会直接说明。</p>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`ai-msg ai-msg-${m.role}`}>
            {m.content || (pending && i === messages.length - 1 ? '正在想……' : '')}
          </div>
        ))}

        {error && <p className="ai-error">{error}</p>}
      </div>

      <div className="ai-suggest">
        {suggestions.map((s) => (
          <button key={s} className="ai-chip" onClick={() => void ask(s)} disabled={pending}>
            {s}
          </button>
        ))}
      </div>

      <form
        className="ai-input"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
        }}
      >
        <textarea
          value={draft}
          rows={2}
          placeholder="写下你的问题，回车发送"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask(draft);
            }
          }}
        />
        <button className="btn btn-ai" type="submit" disabled={pending || !draft.trim()}>
          {pending ? '回答中' : '发送'}
        </button>
      </form>
      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </aside>
  );
}
