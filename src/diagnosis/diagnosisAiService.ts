﻿/**
 * AI 诊断专家「析言」服务
 *
 * 与 GIS 教学助手（chatService）、山核桃 NPC 小山（npcService）相互独立：
 * 本服务只向 /api/diagnosis/* 发送聚合诊断数据，由服务端注入专家人设，
 * 浏览器端不持有任何模型密钥（旧版本地直连配置仅作为高级选项保留）。
 */
import type { DiagnosisContextPayload } from './diagnosisContext';
import { LlmClientError, readApiFailure } from '../services/llmErrors';
import { aiAccessHeaders } from '../utils/aiAccess';

/** 专家身份信息（头像为 public 下的静态资源） */
export const DIAGNOSIS_EXPERT = {
  name: '析言',
  title: '行为诊断与评价专家',
  avatar: '/diagnosis/expert-avatar.jpg',
  intro: '我只看你的操作过程与评分依据，帮你想清楚「为什么是这个结果、下一步怎么改」。',
};

/** 4 条快捷问题（用户已确认沿用） */
export const QUICK_QUESTIONS = [
  '帮我解读一下这次的诊断结果',
  '我哪些操作习惯最拖后腿？',
  '情景任务的分数为什么是这个水平？',
  '下一步我该重点练什么？',
];

/** 结构化评语（服务端默认模型生成，失败时用本地模板兜底） */
export interface DiagnosisFeedback {
  summary: string;
  highlights: string[];
  suggestions: string[];
  overall: string;
  scenarioInsight: string;
}

export interface DiagnosisChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

/** 保留最近 15 轮（30 条）对话上下文 */
const MAX_CONTEXT_MESSAGES = 30;
/** 单次回答最多 400 字（前端兜底截断，服务端提示词同时约束） */
const MAX_REPLY_CHARS = 400;

/**
 * 请求结构化评语。
 * 服务端未配置模型（503）或返回异常时抛出，由调用方决定是否回退到旧本地 LLM / 模板。
 */
export async function requestDiagnosisFeedback(
  payload: DiagnosisContextPayload
): Promise<DiagnosisFeedback> {
  const response = await fetch('/api/diagnosis/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await readApiFailure(response);
  }

  const data = (await response.json()) as { success?: boolean; result?: Partial<DiagnosisFeedback> };
  const result = data.result ?? {};
  const feedback: DiagnosisFeedback = {
    summary: typeof result.summary === 'string' ? result.summary : '',
    highlights: Array.isArray(result.highlights) ? result.highlights.filter(Boolean) : [],
    suggestions: Array.isArray(result.suggestions) ? result.suggestions.filter(Boolean) : [],
    overall: typeof result.overall === 'string' ? result.overall : '',
    scenarioInsight: typeof result.scenarioInsight === 'string' ? result.scenarioInsight : '',
  };

  if (!feedback.summary && !feedback.overall) {
    throw new Error('diagnosis evaluate returned empty feedback');
  }
  return feedback;
}

/**
 * 流式对话：逐段回调 onDelta，返回完整文本。
 * 失败时抛出，调用方用 buildLocalChatReply 兜底。
 */
export async function streamDiagnosisChat(
  messages: DiagnosisChatMessage[],
  payload: DiagnosisContextPayload,
  onDelta: (delta: string) => void
): Promise<string> {
  const history = messages
    .filter((m) => m.content.trim())
    .slice(-MAX_CONTEXT_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 500) }));

  const response = await fetch('/api/diagnosis/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
    body: JSON.stringify({ messages: history, context: payload }),
  });

  if (!response.ok) {
    throw await readApiFailure(response);
  }
  if (!response.body) {
    throw new LlmClientError('llm_empty_response', '诊断接口没有返回可读流');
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
      const text = line.slice(5).trim();
      if (!text || text === '[DONE]') continue;
      let parsed: { content?: string; error?: string; code?: string; status?: number } | null = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue; // 仅忽略无法解析的 SSE 行（心跳/注释）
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
        onDelta(parsed.content);
      }
    }
  }

  if (!acc.trim()) {
    throw new LlmClientError('llm_empty_response', '诊断助手返回 200 但没有内容');
  }
  return acc.trim();
}

/** 本地兜底：结构化评语（服务端模型不可用且未启用高级选项时） */
export function buildLocalFeedback(payload: DiagnosisContextPayload): DiagnosisFeedback {
  const { aggregate, caseRecord } = payload;
  const topActions = aggregate.actionTop.slice(0, 3).map((a) => `${a.label} ${a.count} 次`);
  const topDimension = aggregate.dimensions[0];
  const topRule = aggregate.rules.find((r) => r.delta > 0);

  const summary = `本次会话共 ${aggregate.totalEvents} 次操作，覆盖 ${aggregate.uniqueActions} 类工具，用时约 ${aggregate.sessionMinutes} 分钟。`;

  const highlights: string[] = [];
  if (topActions.length) highlights.push(`高频操作集中在：${topActions.join('、')}。`);
  if (topDimension && topDimension.score > 0) {
    highlights.push(`「${topDimension.label}」维度得分 ${topDimension.score}，是当前最扎实的方面。`);
  }
  if (topRule) highlights.push(`规则「${topRule.name}」正向触发 ${topRule.count} 次。`);
  if (caseRecord) highlights.push(`山核桃情景任务得分 ${caseRecord.total}/100（${caseRecord.grade}）。`);
  if (!highlights.length) highlights.push('操作记录还比较少，建议再完成几个完整的小任务。');

  const suggestions: string[] = [];
  if (caseRecord?.gaps.length) {
    suggestions.push(`优先补情景任务里的短板：${caseRecord.gaps.slice(0, 3).join('、')}。`);
  }
  if (aggregate.uniqueActions < 5) {
    suggestions.push('尝试更多类型的工具（绘制、分析、标注），把操作面铺开。');
  } else {
    suggestions.push('把常用操作串成完整链路：导入数据 → 分析 → 出图，减少零散点击。');
  }
  suggestions.push('每次分析前先明确目标，再选择工具，减少反复缩放与返工。');

  return {
    summary,
    highlights: highlights.slice(0, 4),
    suggestions: suggestions.slice(0, 3),
    overall: caseRecord
      ? `整体处于「${caseRecord.grade}」水平，行为数据与情景评分基本吻合；把上面列出的短板补上，分数会明显提升。`
      : '当前还没有情景任务成绩，建议先完整走一遍山核桃任务，再回来看诊断结果会更准确。',
    scenarioInsight: caseRecord
      ? `情景任务「${caseRecord.caseName}」总分 ${caseRecord.total}/100，用时 ${caseRecord.durationMin} 分钟；强项在 ${
          caseRecord.strengths.slice(0, 3).join('、') || '基础操作'
        }，短板集中在 ${caseRecord.gaps.slice(0, 3).join('、') || '细节规范'}。`
      : '',
  };
}

/** 本地兜底：对话回复（服务端不可用时） */
export function buildLocalChatReply(payload: DiagnosisContextPayload): string {
  const feedback = buildLocalFeedback(payload);
  return `暂时连不上诊断模型，先给你一份基于本地数据的判断：${feedback.summary}${feedback.suggestions[0] ?? ''}`.slice(
    0,
    MAX_REPLY_CHARS
  );
}

export { MAX_REPLY_CHARS };
