﻿/**
 * 情景任务·AI 评价服务
 *
 * 把评分依据（三段得分、逐项明细、行为摘要）发给服务端 /api/case/evaluate，
 * 由服务端用智谱免费模型（glm-4-flash）生成兼顾「情景知识」与「操作过程」的评语。
 * 未配置模型或调用失败时，回退为本地模板评语，保证离线可用。
 */
import { GRADE_LABELS } from './caseScoreTypes';
import { aiAccessHeaders } from '../utils/aiAccess';
import type { CaseScoreRecord } from './caseScoreTypes';
import {
  LlmClientError,
  describeLlmFailure,
  readApiFailure,
  withFailureNotice,
} from '../services/llmErrors';

/** 本地兜底评语：突出最高/最低分段与关键行为 */
export function buildFallbackComment(record: CaseScoreRecord): string {
  const sorted = [...record.sections].sort((a, b) => b.score / b.max - a.score / a.max);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const s = record.summary;
  const parts = [
    `本次任务总分 ${record.total} 分，评级${GRADE_LABELS[record.grade]}。`,
    best ? `表现最扎实的是「${best.label}」（${best.score}/${best.max}）。` : '',
    worst && worst.id !== best?.id ? `相对薄弱的是「${worst.label}」（${worst.score}/${worst.max}）。` : '',
    `小山提问答对 ${s.questionsCorrect}/${s.questionsTotal}，其中 ${s.questionsFirstTry} 问首次答对`,
    s.labelCount >= 3 ? `图上手工标注 ${s.labelCount} 条` : '',
    `全程耗时约 ${Math.round(s.durationSec / 60)} 分钟`,
    s.errorCount > 0 ? `过程中有 ${s.errorCount} 次数据加载错误` : '',
  ].filter(Boolean);
  return `${parts.join('；')}。建议再回看一遍薄弱环节，把操作链路走顺。`;
}

/** 请求服务端生成 AI 评语 */
export async function requestCaseComment(record: CaseScoreRecord): Promise<string> {
  try {
    const response = await fetch('/api/case/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
      body: JSON.stringify({
        caseName: record.caseName,
        total: record.total,
        grade: record.grade,
        durationSec: record.durationSec,
        sections: record.sections.map((sec) => ({
          label: sec.label,
          score: sec.score,
          max: sec.max,
          items: sec.items.map((i) => ({
            label: i.label,
            score: i.score,
            max: i.max,
            detail: i.detail,
          })),
        })),
        summary: record.summary,
      }),
    });

    if (!response.ok) throw await readApiFailure(response);
    const data = (await response.json()) as { comment?: string };
    const comment = (data.comment ?? '').trim();
    if (!comment) throw new LlmClientError('llm_empty_response', '评语接口返回空内容');
    return comment;
  } catch (error) {
    // 故障不再伪装成正常评语：日志带错误码，文案明确标注为本地模板
    const info = describeLlmFailure(error);
    console.error(`[caseEvaluation] AI 评语未接通（${info.code}）：${info.detail}`);
    return withFailureNotice(buildFallbackComment(record), info);
  }
}
