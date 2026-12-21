/**
 * AssistantConversation -- 可复用的 AI 对话区（消息流 + 输入栏）
 *
 * 只依赖 chatService 单例：主面板悬浮球与任务链面板内嵌入口共用同一段会话，
 * 从主面板被引导到任务链面板时，历史消息与待确认动作都不会丢。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { chatService, type ChatMessage } from '../../services/chatService';
import type { ChatAttachment } from '../../assistant/types';
import { matchAiTopics } from '../../utils/aiTopicMap';
import { diagnosisBus } from '../../utils/diagnosisEventBus';
import { ThemedIcon } from '../../ui/FlatIcon';
import { clearAiAccessCode, setAiAccessCode } from '../../utils/aiAccess';
import {
  getAiConfigLabel,
  isAiConfigComplete,
  resetAiConfig,
  useAiConfig,
} from '../../utils/aiConfig';

export interface AssistantConversationProps {
  onOpenGuide?: (chapterId: string) => void;
  /** 外层尺寸由调用方控制，这里只负责 flex 布局 */
  className?: string;
  placeholder?: string;
  emptyHint?: string;
  /** 输入控件测试 id 前缀，例如 chain-ai */
  testIdPrefix?: string;
  autoFocus?: boolean;
}

export function AssistantConversation({
  onOpenGuide,
  className,
  placeholder = '输入问题...',
  emptyHint = '你好！我是 GIS 助手，直接说需求即可。',
  testIdPrefix = 'assistant',
  autoFocus = false,
}: AssistantConversationProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const aiConfig = useAiConfig();
  const hasUserConfig = isAiConfigComplete(aiConfig);
  const hasAccessCode = Boolean(aiConfig.accessCode);
  // 填写了自己的 API 时，关闭访问码验证即可直接使用；否则沿用服务端共享模型 + 访问码流程。
  const accessRequired = hasUserConfig ? aiConfig.accessCodeEnabled && !hasAccessCode : !hasAccessCode;
  const [accessCodeDraft, setAccessCodeDraft] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 订阅共享会话
  useEffect(() => {
    const sync = () => {
      setMessages(chatService.getMessages());
      setIsLoading(false);
    };
    const unsubscribe = chatService.subscribe(sync);
    sync();
    return unsubscribe;
  }, []);

  // 自动滚动到底部
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => inputRef.current?.focus(), 100);
    return () => clearTimeout(t);
  }, [autoFocus]);

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;

    setInput('');
    setIsLoading(true);
    try {
      // 求助埋点：每次提问都记一条（此前只在关键词命中时记录，会低估提问次数）。
      // 主题只取白名单枚举，映射不上记为「其他」；用户原文一律不入库。
      const matches = matchAiTopics(trimmed);
      const topics = matches.map((m) => m.topic);
      diagnosisBus.emit({
        projectId: '',
        action: 'L1_AI_TURN',
        target: 'ai_assistant',
        parameters: {
          topics: topics.length ? topics : ['其他'],
          topicCount: matches.length,
        },
        metadata: { source: 'user' },
      });

      // 兼容既有规则：命中主题时仍发 AI_QUERY（供 AI 提问得分累计），不携带原文
      matches.forEach((m) => {
        diagnosisBus.emit({
          projectId: '',
          action: 'AI_QUERY',
          target: 'ai_assistant',
          parameters: { topic: m.topic, matchedRuleId: m.ruleId ?? undefined },
        });
      });

      // 优先走本地意图引擎（可执行动作/指南问答/明确不支持）；仅概念型问题回退 LLM
      const outcome = await chatService.runAssistantCommand(trimmed);
      if (outcome === 'llm') {
        await chatService.sendMessage(trimmed);
      }
    } catch (err) {
      console.error('[AssistantConversation] send failed:', err);
      setIsLoading(false);
    }
  }, [input, isLoading]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  return (
    <div className={`flex min-h-0 flex-col ${className ?? ''}`} data-testid={`${testIdPrefix}-conversation`}>
      {/* 访问码提示：未设置时引导输入，避免 AI 静默降级 */}
      {accessRequired && (
        <div className="shrink-0 border-b border-outline-variant bg-surface-container/50 px-3 py-2">
          <p className="mb-1 text-[11px] text-on-surface-variant flex items-center gap-1">
            <ThemedIcon name="lock" emoji="🔐" size={11} />
            {hasUserConfig
              ? '访问码验证已开启，请输入访问码'
              : '使用 AI 前请先输入访问码，或在「界面设置 → AI 模型与密钥」填写自己的 API'}
          </p>
          <div className="flex items-center gap-1.5">
            <input
              type="password"
              value={accessCodeDraft}
              onChange={(e) => setAccessCodeDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && accessCodeDraft.trim()) {
                  setAiAccessCode(accessCodeDraft.trim());
                  setAccessCodeDraft('');
                }
              }}
              placeholder={hasUserConfig ? '请输入访问码' : '访问码，或先在界面设置填写 API'}
              className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-2 py-1 text-xs text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none"
            />
            <button
              onClick={() => {
                if (!accessCodeDraft.trim()) return;
                setAiAccessCode(accessCodeDraft.trim());
                setAccessCodeDraft('');
              }}
              className="rounded bg-primary px-2 py-1 text-xs text-white transition-colors hover:bg-primary/90"
            >
              确定
            </button>
          </div>
        </div>
      )}
      {!accessRequired && hasUserConfig && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-outline-variant px-3 py-1">
          <span className="truncate text-[10px] text-on-surface-variant flex items-center gap-1" data-testid={`${testIdPrefix}-memory-ai`}>
            <ThemedIcon name="sparkle" emoji="✨" size={10} />
            内存 AI 配置：{getAiConfigLabel(aiConfig)}（刷新即清）
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {aiConfig.accessCodeEnabled && hasAccessCode && (
              <button
                onClick={() => clearAiAccessCode()}
                className="text-[10px] text-on-surface-variant hover:text-primary"
              >
                清除访问码
              </button>
            )}
            <button
              onClick={() => resetAiConfig()}
              className="text-[10px] text-on-surface-variant hover:text-primary"
            >
              清除配置
            </button>
          </span>
        </div>
      )}
      {!accessRequired && !hasUserConfig && hasAccessCode && (
        <div className="flex shrink-0 items-center justify-between border-b border-outline-variant px-3 py-1">
          <span className="text-[10px] text-on-surface-variant flex items-center gap-1">
            <ThemedIcon name="lock" emoji="🔐" size={10} />
            AI 访问码已启用（仅本页内存）
          </span>
          <button
            onClick={() => clearAiAccessCode()}
            className="text-[10px] text-on-surface-variant hover:text-primary"
          >
            清除
          </button>
        </div>
      )}

      {/* 消息列表 */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {messages.length === 0 && (
          <div className="mt-6 text-center text-xs text-on-surface-variant">
            <p>{emptyHint}</p>
          </div>
        )}
        {messages.map((msg) => (
          <MessageBubble key={msg.id} message={msg} onOpenGuide={onOpenGuide} />
        ))}
        {isLoading && (
          <div className="flex justify-start">
            <div className="rounded-lg bg-surface-container px-3 py-2 text-xs text-on-surface-variant">
              <span className="inline-flex gap-1">
                <span className="animate-bounce" style={{ animationDelay: '0ms' }}>
                  .
                </span>
                <span className="animate-bounce" style={{ animationDelay: '150ms' }}>
                  .
                </span>
                <span className="animate-bounce" style={{ animationDelay: '300ms' }}>
                  .
                </span>
              </span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* 输入栏 */}
      <div className="shrink-0 border-t border-outline-variant px-3 py-2">
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="flex-1 rounded-lg border border-outline-variant bg-surface-container px-3 py-1.5 text-sm text-on-surface placeholder:text-on-surface-variant transition-colors focus:border-primary focus:outline-none"
            disabled={isLoading}
            data-testid={`${testIdPrefix}-input`}
          />
          <button
            onClick={handleSend}
            disabled={!input.trim() || isLoading}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-primary/40"
            data-testid={`${testIdPrefix}-send`}
          >
            <svg className="h-4 w-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 消息气泡子组件
// ============================================================================

function MessageBubble({
  message,
  onOpenGuide,
}: {
  message: ChatMessage;
  onOpenGuide?: (chapterId: string) => void;
}) {
  const isUser = message.role === 'user';

  // 兼容旧字段：指南/确认按钮统一渲染到气泡下方的附件行
  const legacy: ChatAttachment[] = [
    ...(message.guideLinks ?? []).map((l) => ({
      type: 'guide' as const,
      label: l.label,
      chapterId: l.chapterId,
    })),
    ...(message.actions ?? []).map((a) => ({
      type: 'confirm' as const,
      label: a.label,
      confirmAction: a.id,
    })),
  ];
  const chips: ChatAttachment[] = [];
  for (const a of [...(message.attachments ?? []), ...legacy]) {
    if (!a.label || chips.some((c) => c.label === a.label)) continue;
    chips.push(a);
    if (chips.length >= 2) break;
  }

  const handleChip = (a: ChatAttachment) => {
    if (a.type === 'guide' && a.chapterId) {
      onOpenGuide?.(a.chapterId);
      return;
    }
    chatService.handleAttachment(a);
  };

  const chipClass = (a: ChatAttachment) => {
    if (a.type === 'guide') {
      return 'bg-jade/10 text-jade border-jade/30 hover:bg-jade/20';
    }
    if (a.type === 'result') {
      return 'bg-primary/10 text-primary border-primary/30 hover:bg-primary/20';
    }
    if (a.type === 'confirm') {
      return 'bg-secondary text-white border-secondary hover:bg-secondary/90';
    }
    return 'bg-surface-container text-on-surface border-outline-variant hover:border-primary hover:text-primary';
  };

  return (
    <div className={`flex min-w-0 flex-col ${isUser ? 'items-end' : 'items-start'}`}>
      <div
        className={`min-w-0 max-w-[80%] break-words rounded-lg px-3 py-1.5 text-xs leading-relaxed ${
          isUser ? 'bg-primary text-primary-foreground' : 'bg-surface-container text-on-surface'
        } ${message.kind === 'progress' ? 'opacity-70' : ''}`}
      >
        {message.content.split('\n').map((line, i) => (
          <p key={i} className={i > 0 ? 'mt-1' : ''}>
            {line}
          </p>
        ))}
      </div>

      {/* 附件行：与正文分离，最多 2 个 */}
      {!isUser && chips.length > 0 && (
        <div className="mt-1 flex max-w-[85%] min-w-0 flex-wrap gap-1">
          {chips.map((a, i) => (
            <button
              key={`${a.type}-${a.label}-${i}`}
              type="button"
              onClick={() => handleChip(a)}
              title={a.label}
              className={`max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] transition-colors ${chipClass(a)}`}
            >
              {a.type === 'guide' && (
                <ThemedIcon name="guide" emoji="📖" size={10} className="inline-block align-[-1px] mr-0.5" />
              )}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default AssistantConversation;
