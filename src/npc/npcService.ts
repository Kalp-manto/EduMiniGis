﻿/**
 * NPC 对话服务（独立于 GIS 教学助手 chatService）
 *
 * 固定剧本不经过这里；本服务只负责「玩家自由提问」：
 *   - 把最近几轮对话与当前幕上下文发给服务端 `/api/npc/chat`；
 *   - 服务端注入小山人设与知识边界（前端不能自定义 system prompt）；
 *   - SSE 流式回填到 npcStore；失败时用本地兜底话术，不影响主线任务。
 */
import { npcStore } from './npcStore';
import { aiAccessHeaders } from '../utils/aiAccess';
import {
  LlmClientError,
  appendFailureNotice,
  describeLlmFailure,
  readApiFailure,
} from '../services/llmErrors';

export interface NpcChatContext {
  /** 当前幕标题 */
  actTitle?: string;
  /** 当前幕 NPC 提问 */
  question?: string;
  /** 当前幕尚未完成的操作目标（用于引导，不直接给操作步骤） */
  goalText?: string;
}

/** 把消息发到服务端并流式写入 store。fallback 为失败时的本地话术。 */
export async function sendNpcMessage(
  text: string,
  ctx: NpcChatContext,
  fallback: string
): Promise<void> {
  const content = text.trim();
  if (!content) return;

  npcStore.push('user', content, 'chat');
  npcStore.addChatTurn('user', content);

  const placeholder = npcStore.pushPlaceholder('npc');
  npcStore.setPending(true);

  try {
    const history = npcStore.getChatHistory();
    const response = await fetch('/api/npc/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
      body: JSON.stringify({
        messages: history.map((m) => ({ role: m.role, content: m.content })),
        actTitle: ctx.actTitle ?? '',
        question: ctx.question ?? '',
        goalText: ctx.goalText ?? '',
      }),
    });

    if (!response.ok || !response.body) {
      if (response.ok) throw new LlmClientError('llm_empty_response', '小山助手接口没有返回可读流');
      throw await readApiFailure(response);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let acc = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;

        // 只忽略「解析失败」的行；上游 error 事件必须抛出，避免被当成正常流结束
        let parsed: { content?: string; error?: string; code?: string; status?: number } | null = null;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }
        if (parsed?.error) {
          throw new LlmClientError(
            (parsed.code as LlmClientError['code']) ?? 'llm_error',
            parsed.error,
            parsed.status,
          );
        }
        if (parsed?.content) {
          acc += parsed.content;
          npcStore.appendToMessage(placeholder.id, parsed.content);
        }
      }
    }

    if (!acc.trim()) {
      throw new LlmClientError('llm_empty_response', '小山助手返回 200 但没有内容');
    }

    const finalText = acc.trim();
    npcStore.replaceMessage(placeholder.id, finalText);
    npcStore.addChatTurn('assistant', finalText);
  } catch (err) {
    const info = describeLlmFailure(err);
    console.error(`[npcService] 小山助手模型未接通（${info.code}）：${info.detail}`);
    // 保留人设语气，但在末尾明确标注这是预设回复，避免被误认为模型输出
    const fallbackText = appendFailureNotice(fallback, info);
    npcStore.replaceMessage(placeholder.id, fallbackText);
    npcStore.addChatTurn('assistant', fallbackText);
  } finally {
    npcStore.setPending(false);
  }
}
