/**
 * 山核桃情景任务 · 小山问答与进度同步（平台侧）
 *
 * - buildHickoryProgress：把平台当前的小山答题记录、九幕进度与成绩整理成可序列化快照，
 *   供教学站显示「已完成」与平台任务进度；
 * - applyHickoryAnswer：接收教学站提交的选项，复用 npcStore 的确定性判分与 CASE_ANSWER 诊断事件，
 *   让教学站作答也能在平台内解锁门禁、计入评分。
 */
import { TECH_XIAOSHAN } from '../npc/techXiaoshan';
import { npcStore } from '../npc/npcStore';
import { caseStudyStore } from '../caseStudy/caseStudyStore';
import { caseScoreStore } from '../caseStudy/caseScoreStore';
import { HICKORY_SLUG } from '../caseStudy/hickoryScoring';
import {
  MSG_HICKORY_PROGRESS,
  TEACH_BRIDGE_VERSION,
  type HickoryAnswerRecord,
  type HickoryProgressMessage,
} from './protocol';

export interface HickoryAnswerOutcome {
  ok: boolean;
  questionId: string;
  optionId?: string;
  verdict?: 'best' | 'partial' | 'wrong';
  correct?: boolean;
  attempts?: number;
  reply?: string;
  praise?: string;
  alreadyAnswered?: boolean;
  message: string;
}

export function buildHickoryProgress(): HickoryProgressMessage {
  const caseSnap = caseStudyStore.getSnapshot();
  const npc = npcStore.getSnapshot();
  const isHickory = caseSnap.caseSlug === HICKORY_SLUG;
  const latestScore = caseScoreStore.getLatest(HICKORY_SLUG);
  const answeredQuestionIds = Array.from(new Set([...npc.answeredActIds, ...npc.answeredStepIds]));
  return {
    type: MSG_HICKORY_PROGRESS,
    version: TEACH_BRIDGE_VERSION,
    slug: HICKORY_SLUG,
    active: isHickory && caseSnap.active,
    completed: isHickory && caseSnap.completed,
    currentActId: isHickory ? caseSnap.currentActId : null,
    completedActIds: isHickory ? [...caseSnap.completedActIds] : [],
    metGoalIds: isHickory ? [...caseSnap.metGoalIds] : [],
    answeredQuestionIds,
    answerRecords: { ...(npc.answerRecords as Record<string, HickoryAnswerRecord>) },
    attempts: { ...npc.attempts, ...npc.stepAttempts },
    score: latestScore
      ? { total: latestScore.total, grade: latestScore.grade, finishedAt: latestScore.finishedAt }
      : null,
    at: Date.now(),
  };
}

export function applyHickoryAnswer(questionId: string, optionId: string): HickoryAnswerOutcome {
  const act = TECH_XIAOSHAN.acts.find((item) => item.actId === questionId);
  const step = TECH_XIAOSHAN.steps?.find((item) => item.id === questionId);
  if (!act && !step) {
    return { ok: false, questionId, optionId, message: `未知问题：${questionId}` };
  }
  const script = act ?? step!;
  const option = script.options.find((item) => item.id === optionId);
  if (!option) {
    return { ok: false, questionId, optionId, message: `未知选项：${optionId}` };
  }

  const snapshot = npcStore.getSnapshot();
  if (npcStore.isAnsweredAny(questionId)) {
    const record = snapshot.answerRecords[questionId];
    const answeredOption = record ? script.options.find((item) => item.id === record.optionId) : option;
    return {
      ok: true,
      questionId,
      optionId: record?.optionId ?? optionId,
      verdict: 'best',
      correct: true,
      attempts: record?.attempts ?? snapshot.attempts[questionId] ?? snapshot.stepAttempts[questionId] ?? 1,
      reply: answeredOption?.reply ?? option.reply,
      alreadyAnswered: true,
      message: '该问题已答对，无需重复作答',
    };
  }

  const result = act
    ? npcStore.submitAnswer(act, option)
    : npcStore.submitStepAnswer(step!, option);
  let praise: string | undefined;
  if (result.verdict === 'best') {
    npcStore.pushPraise(script);
    praise = script.praise;
    if (step?.tipAfter) npcStore.push('npc', step.tipAfter, 'feedback');
  }
  return {
    ok: true,
    questionId,
    optionId,
    verdict: result.verdict,
    correct: result.verdict === 'best',
    attempts: result.attempts,
    reply: option.reply,
    praise,
    message:
      result.verdict === 'best'
        ? '回答正确，已同步到平台'
        : result.verdict === 'partial'
          ? '回答部分正确，可继续尝试'
          : '回答不正确，可再试一次',
  };
}
