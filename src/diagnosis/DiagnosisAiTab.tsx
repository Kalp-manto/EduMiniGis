/**
 * 智能评语页签（AI 诊断专家「析言」）
 *
 * - 手动生成结构化评语：默认走服务端智谱免费模型，失败时回退本地模板；
 * - 内嵌「情景任务评价解析」：复用山核桃评分记录里的 aiComment（一份评语两处显示）；
 * - 多轮对话：流式输出，仅保存在当前页面内存，刷新即清；保留最近 15 轮上下文；
 * - 本地 API 配置折叠进「高级选项」，默认不展开，密钥不回显为明文、不写日志。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { caseScoreStore } from '../caseStudy/caseScoreStore';
import { CaseScoreCard } from '../caseStudy/CaseScoreCard';
import { requestCaseComment } from '../caseStudy/caseEvaluationService';
import { HICKORY_SLUG } from '../caseStudy/hickoryScoring';
import type { CaseScoreRecord } from '../caseStudy/caseScoreTypes';
import { getLLMConfig, saveLLMConfig, generateFeedback, convertToDiagnosisResult } from '../services/llmService';
import type { DiagnoseEvent } from '../types/diagnosis';
import type { DiagnosisResult } from '../types/ruleEngine';
import { buildDiagnosisContext } from './diagnosisContext';
import { ThemedIcon } from '../ui/FlatIcon';
import {
  DIAGNOSIS_EXPERT,
  QUICK_QUESTIONS,
  buildLocalChatReply,
  buildLocalFeedback,
  requestDiagnosisFeedback,
  streamDiagnosisChat,
  MAX_REPLY_CHARS,
} from './diagnosisAiService';
import type { DiagnosisChatMessage, DiagnosisFeedback } from './diagnosisAiService';

interface Props {
  events: DiagnoseEvent[];
  diagnosisResults: DiagnosisResult[];
}

let msgSeq = 0;
function nextId(prefix: string): string {
  msgSeq += 1;
  return `${prefix}-${Date.now()}-${msgSeq}`;
}

export function DiagnosisAiTab({ events, diagnosisResults }: Props) {
  const [feedback, setFeedback] = useState<DiagnosisFeedback | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [sourceTip, setSourceTip] = useState('');

  const [messages, setMessages] = useState<DiagnosisChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const [llmConfig, setLlmConfig] = useState(getLLMConfig);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [records, setRecords] = useState<CaseScoreRecord[]>(() => caseScoreStore.getRecords(HICKORY_SLUG));
  const [commentGenerating, setCommentGenerating] = useState(false);

  useEffect(() => {
    return caseScoreStore.subscribe(() => setRecords(caseScoreStore.getRecords(HICKORY_SLUG)));
  }, []);

  const latestCase = records[0] ?? null;

  // 新消息到达 / 正在输出时滚到底部
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  const payload = useMemo(
    () => buildDiagnosisContext(events, diagnosisResults),
    [events, diagnosisResults]
  );

  const handleSaveConfig = (patch: Partial<ReturnType<typeof getLLMConfig>>) => {
    const updated = { ...llmConfig, ...patch };
    setLlmConfig(updated);
    saveLLMConfig(updated);
  };

  /** 服务端模型 → 本地高级选项 → 本地模板，三级回退 */
  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setSourceTip('');
    try {
      const result = await requestDiagnosisFeedback(payload);
      setFeedback(result);
      setSourceTip('由服务端诊断模型生成');
      return;
    } catch {
      // 继续尝试本地高级选项
    }

    try {
      const legacy = getLLMConfig();
      if (legacy.enabled && legacy.apiKey) {
        const out = await generateFeedback(convertToDiagnosisResult(diagnosisResults, events));
        setFeedback({
          summary: out.summary,
          highlights: out.highlights,
          suggestions: out.suggestions,
          overall: out.overallFeedback,
          scenarioInsight: buildLocalFeedback(payload).scenarioInsight,
        });
        setSourceTip('服务端不可用，已使用本地 API 配置生成');
        return;
      }
    } catch {
      // 继续回退到本地模板
    }

    setFeedback(buildLocalFeedback(payload));
    setSourceTip('服务端模型暂不可用，已使用本地模板生成');
  };

  /** 发送一轮对话（流式） */
  const sendMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || pending) return;

      const userMessage: DiagnosisChatMessage = { id: nextId('u'), role: 'user', content: text };
      const placeholder: DiagnosisChatMessage = { id: nextId('a'), role: 'assistant', content: '' };
      const history = [...messages, userMessage];

      setMessages([...history, placeholder]);
      setInput('');
      setPending(true);

      try {
        let acc = '';
        await streamDiagnosisChat(history, payload, (delta) => {
          if (acc.length >= MAX_REPLY_CHARS) return;
          acc = (acc + delta).slice(0, MAX_REPLY_CHARS);
          setMessages((prev) =>
            prev.map((m) => (m.id === placeholder.id ? { ...m, content: acc } : m))
          );
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === placeholder.id
              ? { ...m, content: acc || buildLocalChatReply(payload) }
              : m
          )
        );
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === placeholder.id ? { ...m, content: buildLocalChatReply(payload) } : m
          )
        );
      } finally {
        setPending(false);
      }
    },
    [messages, pending, payload]
  );

  const handleSend = () => {
    void sendMessage(input);
  };

  /** 重新生成情景任务评语（复用评分记录，一处生成两处显示） */
  const handleRegenerateComment = useCallback(async () => {
    if (!latestCase || commentGenerating) return;
    setCommentGenerating(true);
    try {
      const comment = await requestCaseComment(latestCase);
      caseScoreStore.updateComment(latestCase.id, latestCase.caseSlug, comment);
    } finally {
      setCommentGenerating(false);
    }
  }, [latestCase, commentGenerating]);

  return (
    <div className="p-4 space-y-4">
      {/* 专家身份 */}
      <div className="flex items-start gap-3 p-3 rounded-lg bg-primary-container border border-outline-variant">
        {avatarFailed ? (
          <span className="w-11 h-11 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-lg font-bold flex-shrink-0">
            析
          </span>
        ) : (
          <img
            src={DIAGNOSIS_EXPERT.avatar}
            alt={DIAGNOSIS_EXPERT.name}
            className="w-11 h-11 rounded-full object-cover border-2 border-surface shadow-card flex-shrink-0"
            onError={() => setAvatarFailed(true)}
          />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-on-surface">{DIAGNOSIS_EXPERT.name}</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-surface text-primary">
              {DIAGNOSIS_EXPERT.title}
            </span>
          </div>
          <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">{DIAGNOSIS_EXPERT.intro}</p>
        </div>
      </div>

      {/* 快捷问题 */}
      <div>
        <div className="text-xs font-medium text-on-surface-variant mb-2">快捷提问</div>
        <div className="flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((question) => (
            <button
              key={question}
              onClick={() => void sendMessage(question)}
              disabled={pending}
              className="px-2.5 py-1 rounded-full text-xs bg-surface border border-outline-variant text-primary hover:bg-primary-container transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {question}
            </button>
          ))}
        </div>
      </div>

      {/* 对话区 */}
      <div className="rounded-lg border border-outline-variant bg-surface-container overflow-hidden">
        <div className="flex items-center justify-between px-3 py-2 bg-surface border-b border-outline-variant">
          <span className="text-xs font-medium text-on-surface-variant">行为诊断对话</span>
          <button
            onClick={() => setMessages([])}
            disabled={!messages.length || pending}
            className="text-xs text-on-surface-variant hover:text-on-surface disabled:opacity-40"
          >
            清空对话
          </button>
        </div>
        <div ref={bodyRef} className="max-h-60 overflow-y-auto px-3 py-3 space-y-2">
          {messages.length === 0 ? (
            <div className="text-center py-6 text-on-surface-variant">
              <p className="text-xs">问点什么吧，比如「这次为什么扣分」</p>
              <p className="text-[11px] mt-1 text-on-surface-variant">对话只保存在本页，刷新即清</p>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`flex items-end gap-2 ${m.role === 'user' ? 'justify-end' : ''}`}>
                {m.role === 'assistant' && (
                  <span className="w-6 h-6 rounded-full bg-primary text-primary-foreground text-[10px] flex items-center justify-center flex-shrink-0">
                    析
                  </span>
                )}
                <div
                  className={`max-w-[82%] px-2.5 py-1.5 rounded-xl text-xs leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground rounded-br-sm'
                      : 'bg-surface border border-outline-variant text-on-surface rounded-bl-sm'
                  }`}
                >
                  {m.content || (pending ? '…' : '')}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex items-center gap-2 px-3 py-2 bg-surface border-t border-outline-variant">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSend();
            }}
            placeholder="向析言提问，回答不超过 400 字…"
            className="flex-1 px-2.5 py-1.5 text-xs border border-outline-variant rounded-lg focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            onClick={handleSend}
            disabled={pending || !input.trim()}
            className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            发送
          </button>
        </div>
      </div>

      {/* 结构化评语（手动生成） */}
      <div className="rounded-lg border border-outline-variant bg-surface p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-medium text-on-surface">结构化评语</div>
          <button
            onClick={handleGenerate}
            disabled={isGenerating}
            className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isGenerating ? '生成中…' : feedback ? '重新生成' : '生成评语'}
          </button>
        </div>

        {feedback ? (
          <div className="space-y-2">
            <div className="p-2.5 rounded-lg bg-primary-container border border-outline-variant text-xs text-primary">
              {feedback.summary}
            </div>
            {feedback.highlights.length > 0 && (
              <div>
                <div className="text-xs font-medium text-on-surface-variant mb-1 flex items-center gap-1">
                  <ThemedIcon name="sparkle" emoji="✨" size={12} />
                  亮点
                </div>
                <ul className="space-y-1">
                  {feedback.highlights.map((item, i) => (
                    <li key={i} className="text-xs text-on-surface pl-3 relative before:content-['•'] before:absolute before:left-0 before:text-success">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {feedback.suggestions.length > 0 && (
              <div>
                <div className="text-xs font-medium text-on-surface-variant mb-1 flex items-center gap-1">
                  <ThemedIcon name="info" emoji="💡" size={12} />
                  建议
                </div>
                <ul className="space-y-1">
                  {feedback.suggestions.map((item, i) => (
                    <li key={i} className="text-xs text-on-surface pl-3 relative before:content-['•'] before:absolute before:left-0 before:text-warning">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="p-2.5 rounded-lg bg-surface-container border border-outline-variant">
              <div className="text-xs font-medium text-on-surface-variant mb-1 flex items-center gap-1">
                <ThemedIcon name="target" emoji="🎯" size={12} />
                总体评价
              </div>
              <p className="text-xs text-on-surface leading-relaxed">{feedback.overall}</p>
            </div>
            {feedback.scenarioInsight && (
              <div className="p-2.5 rounded-lg bg-warning/10 border border-warning/30">
                <div className="text-xs font-medium text-warning mb-1 flex items-center gap-1">
                  <ThemedIcon name="leaf" emoji="🌰" size={12} />
                  情景任务解读
                </div>
                <p className="text-xs text-warning leading-relaxed">{feedback.scenarioInsight}</p>
              </div>
            )}
            {sourceTip && <p className="text-[11px] text-on-surface-variant">{sourceTip}</p>}
          </div>
        ) : (
          <p className="text-xs text-on-surface-variant">
            进入本页不会自动生成，点击「生成评语」后由服务端诊断模型基于行为数据与情景评分给出评语。
          </p>
        )}
      </div>

      {/* 情景任务评价解析（复用评分记录中的 aiComment） */}
      <div className="rounded-lg border border-warning/30 bg-warning/10 p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-medium text-on-surface flex items-center gap-1.5">
            <ThemedIcon name="target" emoji="🎯" size={13} />
            情景任务评价解析
          </div>
          <span className="text-[11px] text-on-surface-variant">山核桃种植规划</span>
        </div>
        {latestCase ? (
          <CaseScoreCard
            record={latestCase}
            variant="light"
            title="本次任务评分"
            generating={commentGenerating}
            onRegenerate={() => void handleRegenerateComment()}
          />
        ) : (
          <p className="text-xs text-on-surface-variant">
            暂无情景任务成绩。完成山核桃任务后，这里的评分解析与「情景评价」页签共用同一份评语。
          </p>
        )}
      </div>

      {/* 高级选项：本地 API 配置（默认折叠，仅本机使用） */}
      <details className="rounded-lg border border-outline-variant bg-surface-container">
        <summary className="px-3 py-2 text-xs text-on-surface-variant cursor-pointer select-none">
          高级选项：本地 API 配置（可选，默认使用服务端模型）
        </summary>
        <div className="px-3 pb-3 space-y-2.5">
          <label className="flex items-center justify-between">
            <span className="text-xs text-on-surface-variant">启用本地直连 LLM（仅作服务端不可用时的兜底）</span>
            <input
              type="checkbox"
              checked={llmConfig.enabled}
              onChange={(e) => handleSaveConfig({ enabled: e.target.checked })}
              className="accent-primary"
            />
          </label>
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">API Key</label>
            <input
              type="password"
              autoComplete="off"
              value={llmConfig.apiKey}
              onChange={(e) => handleSaveConfig({ apiKey: e.target.value })}
              className="w-full px-2 py-1.5 text-xs border border-outline-variant rounded"
              placeholder="仅保存在当前页面内存，刷新即清"
            />
          </div>
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">Model</label>
            <input
              type="text"
              value={llmConfig.model}
              onChange={(e) => handleSaveConfig({ model: e.target.value })}
              className="w-full px-2 py-1.5 text-xs border border-outline-variant rounded"
            />
          </div>
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">Base URL（可选）</label>
            <input
              type="text"
              value={llmConfig.baseUrl ?? ''}
              onChange={(e) => handleSaveConfig({ baseUrl: e.target.value || undefined })}
              className="w-full px-2 py-1.5 text-xs border border-outline-variant rounded"
            />
          </div>
          <p className="text-[11px] text-on-surface-variant leading-relaxed">
            密钥只保存在当前页面内存，刷新或关闭页面即清除；不会写入浏览器存储，也不会出现在导出的数据报告中。
            日常使用建议直接在「界面设置 → AI 模型与密钥」中配置。
          </p>
        </div>
      </details>
    </div>
  );
}
