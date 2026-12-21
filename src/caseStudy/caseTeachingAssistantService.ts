/**
 * 情景任务 · 独立教学助手前端服务
 *
 * 只请求 /api/case/teaching-chat，不经过 chatService / NPC / 意图动作执行器。
 * - 有访问码：调用服务端模型；
 * - 未配置、网络或模型故障：明确标记后使用本任务知识库的本地检索回答；
 * - 前端再次校验参考文献标识，模型输出目录外 DOI/URL 时不直接展示。
 */
import { aiAccessHeaders } from '../utils/aiAccess';
import { readApiFailure, describeLlmFailure } from '../services/llmErrors';
import {
  createLocalTeachingAnswer,
  findUnsupportedIdentifiers,
  getCaseTeachingProfile,
  listTeachingSources,
  type CaseTeachingCitation,
  type CaseTeachingChatTurn,
} from './caseTeachingKnowledge';

export interface TeachingAssistantResult {
  answer: string;
  sourceIds: string[];
  mode: 'ai' | 'local' | 'curated';
  notice?: string;
}

interface RequestPayload {
  slug: string;
  question: string;
  citation: CaseTeachingCitation | null;
  history: CaseTeachingChatTurn[];
}

export async function askCaseTeachingAssistant(
  payload: RequestPayload,
  signal?: AbortSignal,
): Promise<TeachingAssistantResult> {
  const profile = getCaseTeachingProfile(payload.slug);
  if (!profile) throw new Error('未找到该情景任务的教学资料');

  const local = () => {
    const answer = createLocalTeachingAnswer(payload.slug, payload.question, payload.citation);
    return { ...answer, mode: 'local' as const };
  };

  try {
    const response = await fetch('/api/case/teaching-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
    if (!response.ok) {
      const failure = await readApiFailure(response);
      // 401/403 是访问码问题，交给界面处理，不伪装成模型回答。
      if (failure.status === 401 || failure.status === 403) throw failure;
      const info = describeLlmFailure(failure);
      const fallback = local();
      return {
        ...fallback,
        notice: `AI 模型未接通（${info.label}），以下为本地教学资料检索回答，不是模型生成。`,
      };
    }

    const data = (await response.json()) as {
      answer?: string;
      sourceIds?: string[];
      mode?: string;
    };
    const answer = (data.answer ?? '').trim();
    if (!answer) {
      const fallback = local();
      return {
        ...fallback,
        notice: 'AI 返回为空，以下为本地教学资料检索回答，不是模型生成。',
      };
    }
    const unsupported = findUnsupportedIdentifiers(profile, answer);
    if (unsupported.length > 0) {
      const fallback = local();
      return {
        ...fallback,
        notice:
          'AI 回答中包含未纳入本任务核验目录的文献或链接，已拦截该段回答并改用本地教学资料。' +
          `（${unsupported.slice(0, 2).join('，')}）`,
      };
    }
    const allowedIds = new Set(listTeachingSources(profile).map((source) => source.id));
    const sourceIds = (data.sourceIds ?? ['task-lesson']).filter((id) => allowedIds.has(id));
    return {
      answer,
      sourceIds: sourceIds.length ? sourceIds : ['task-lesson'],
      mode: data.mode === 'local' || data.mode === 'curated' ? data.mode : 'ai',
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    const info = describeLlmFailure(error);
    if (info.status === 401 || info.status === 403) throw error;
    const fallback = local();
    return {
      ...fallback,
      notice: `无法连接教学 AI（${info.label}），以下为本地教学资料检索回答，不是模型生成。`,
    };
  }
}
