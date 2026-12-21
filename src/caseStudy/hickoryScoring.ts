/**
 * 山核桃情景任务评分器（独立于通用规则引擎 presetRules）
 *
 * 总分 100 = 小山问答 30 + 任务完成度 30 + 行为与规则 40。
 * 纯函数：输入一局任务的运行快照（完成幕、门禁目标、小山答题、诊断事件、图层），
 * 输出可持久化的 CaseScoreRecord；不修改任何全局状态。
 */
import type { DiagnoseEvent } from '../types/diagnosis';
import type { Layer } from '../types';
import type { NpcSnapshot } from '../npc/npcStore';
import { HICKORY_CASE } from './hickoryCase';
import { gradeOf, makeScoreId, tierOf } from './caseScoreTypes';
import type {
  CaseScoreItem,
  CaseScoreRecord,
  CaseScoreSection,
  CaseScoreSummary,
} from './caseScoreTypes';

export const HICKORY_SLUG = HICKORY_CASE.slug;

const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** 小山的 15 个提问（9 幕题 + 6 感叹号题），单题 1.8 分 */
export const HICKORY_QUESTIONS: { id: string; label: string; kind: 'act' | 'step' }[] = [
  { id: 'hickory-prepare', label: '备图识区 · 地形与土地利用是否一致', kind: 'act' },
  { id: 'hickory-elevation', label: '高程 · 海拔高就一定不适宜吗', kind: 'act' },
  { id: 'hickory-slope', label: '坡度 · 陡坡的限制条件', kind: 'act' },
  { id: 'hickory-aspect', label: '坡向 · 阴坡一定比阳坡好吗', kind: 'act' },
  { id: 'hickory-climate', label: '气候 · 多年平均与单次强降雨能否混用', kind: 'act' },
  { id: 'hickory-rules', label: '评价规则 · C1 年平均气温适宜区间', kind: 'act' },
  { id: 'hickory-soil', label: '土壤 · 如何影响适宜性', kind: 'act' },
  { id: 'hickory-zoning', label: '综合区划 · 得分与三级区划怎么读', kind: 'act' },
  { id: 'hickory-finale', label: '成果提交 · 评价依据链', kind: 'act' },
  { id: 'dem-q1', label: '高程颜色判读', kind: 'step' },
  { id: 'aspect-q1', label: '坡向 · 阳坡与阴坡的水热差别', kind: 'step' },
  { id: 'climate-q1', label: '气候因子来源与时间尺度', kind: 'step' },
  { id: 'rules-q1', label: '分级阈值能否随手改动', kind: 'step' },
  { id: 'landuse-q1', label: '土地利用配色分类', kind: 'step' },
  { id: 'landuse-q2', label: '不可种植地类判定与剔除', kind: 'step' },
];

/** 单题满分：27 分按 15 题摊分，留 3 分给「全部答对」奖励 */
const QUESTION_FULL = r1(27 / HICKORY_QUESTIONS.length);
const ANSWER_MAX = 30;
const COMPLETION_MAX = 30;
const BEHAVIOR_MAX = 40;

/** 核心里程碑：4 项 × 3 分 */
const MILESTONES: { id: string; label: string; goals: string[] }[] = [
  { id: 'elevation-read', label: '长按地图/右键读取 ≥2 个点的高程', goals: ['dem-query'] },
  { id: 'rules-view', label: '查阅评价指标依据表', goals: ['rules-view'] },
  { id: 'mask', label: '土地利用掩膜剔除不可种植地类', goals: ['mask'] },
  { id: 'zoning-export', label: '区划运行并把成果加入地图', goals: ['zoning', 'export'] },
];

/** 关键操作：9 项 × 2 分 */
const KEY_ACTIONS: { id: string; label: string; test: (ev: DiagnoseEvent, labelCount: number) => boolean }[] = [
  {
    id: 'boundary-load',
    label: '加载天目山调查区边界',
    test: (ev) => ev.action === 'DATA_IMPORT' && ev.parameters?.sampleId === 'tianmu-study-area',
  },
  {
    id: 'dem-load',
    label: '加载天目山 DEM',
    test: (ev) =>
      (ev.action === 'DATA_IMPORT' || ev.action === 'DEM_LOAD') &&
      ev.parameters?.sampleId === 'dem-hangzhou-tianmu',
  },
  {
    id: 'landuse-load',
    label: '加载天目山土地利用类型',
    test: (ev) => ev.action === 'DATA_IMPORT' && ev.parameters?.sampleId === 'tianmu-landuse-2020',
  },
  { id: 'elevation-query', label: '长按地图/右键查询高程', test: (ev) => ev.action === 'DEM_QUERY_ELEVATION' },
  { id: 'slope', label: '计算坡度', test: (ev) => ev.action === 'DEM_SLOPE_CALCULATE' },
  { id: 'aspect', label: '计算坡向', test: (ev) => ev.action === 'DEM_ASPECT_CALCULATE' },
  { id: 'factors', label: '生成 9 项评价因子', test: (ev) => ev.action === 'PLANT_FACTORS_GENERATE' },
  { id: 'mask', label: '应用土地利用掩膜', test: (ev) => ev.action === 'PLANT_MASK_APPLY' },
  { id: 'zoning', label: '区划成果入图层', test: (ev) => ev.action === 'PLANT_ZONING_EXPORT' },
];

/** 工具广度分类（用到 5 类即满分 10 分） */
const TOOL_CATEGORIES: { id: string; label: string; test: (a: string) => boolean }[] = [
  { id: 'data', label: '数据导入/导出', test: (a) => a === 'DATA_IMPORT' || a === 'DATA_EXPORT' },
  { id: 'layer', label: '图层管理', test: (a) => a.startsWith('LAYER_') && !a.startsWith('LAYER_LABEL_') },
  { id: 'dem', label: 'DEM 分析', test: (a) => a.startsWith('DEM_') },
  { id: 'analysis', label: '空间分析', test: (a) => a.startsWith('ANALYSIS_') },
  { id: 'label', label: '矢量标注', test: (a) => a.startsWith('LAYER_LABEL_') || a === 'LABEL_FONT_IMPORT' },
  { id: 'plant', label: '植物生态分析', test: (a) => a.startsWith('PLANT_') },
  { id: 'layout', label: '布局制图', test: (a) => a.startsWith('LAYOUT_') },
];

/** 基准时长（分钟）：25 分钟以内不扣效率分 */
const BASELINE_MIN = 25;

export interface HickoryScoreInput {
  startedAt: number | null;
  finishedAt: number | null;
  completedActIds: string[];
  metGoalIds: string[];
  npc: NpcSnapshot;
  events: DiagnoseEvent[];
  layers: Layer[];
  /** 是否使用了「直接跳到结局」 */
  skipped: boolean;
}

function countEvents(events: DiagnoseEvent[], action: string, predicate?: (ev: DiagnoseEvent) => boolean): number {
  return events.filter((ev) => ev.action === action && (!predicate || predicate(ev))).length;
}

/** 图层上（或事件中）已放置的手工标注条数 */
function countLabels(layers: Layer[], events: DiagnoseEvent[]): number {
  const inLayers = layers.reduce((n, l) => n + (l.labels?.length ?? 0), 0);
  const inEvents = countEvents(events, 'LAYER_LABEL_ADD');
  return Math.max(inLayers, inEvents);
}

/** 小山问答段（30 分）：单题 1.8 分，首次答对满分，重试递减；全部答对另有 3 分奖励 */
function scoreAnswers(npc: NpcSnapshot, events: DiagnoseEvent[]): CaseScoreSection {
  const items: CaseScoreItem[] = [];
  let allAnswered = true;

  HICKORY_QUESTIONS.forEach((q) => {
    const attempts = q.kind === 'act' ? npc.attempts[q.id] ?? 0 : npc.stepAttempts[q.id] ?? 0;
    const answered =
      npc.answeredActIds.includes(q.id) || npc.answeredStepIds.includes(q.id);
    const hadPartial = events.some(
      (ev) =>
        ev.action === 'CASE_ANSWER' &&
        ev.parameters?.actId === q.id &&
        ev.parameters?.verdict === 'partial'
    );
    let score = 0;
    let detail = '未作答';
    if (answered) {
      if (attempts <= 1) {
        score = QUESTION_FULL;
        detail = '首次答对';
      } else if (attempts === 2) {
        score = r1(QUESTION_FULL * 0.8);
        detail = `第 2 次答对（80%）`;
      } else {
        score = r1(QUESTION_FULL * 0.6);
        detail = `第 ${attempts} 次答对（60%）`;
      }
    } else {
      allAnswered = false;
      if (hadPartial) {
        score = r1(QUESTION_FULL * 0.5);
        detail = '只答到部分正确（50%）';
      }
    }
    items.push({
      id: q.id,
      label: q.label,
      score,
      max: QUESTION_FULL,
      state: answered ? 'full' : score > 0 ? 'partial' : 'miss',
      detail,
    });
  });

  if (allAnswered) {
    items.push({
      id: 'answer-bonus',
      label: '15 问全部答对',
      score: 3,
      max: 3,
      state: 'full',
      detail: '完成小山的全部提问',
    });
  }

  const score = r1(items.reduce((s, i) => s + i.score, 0));
  return { id: 'answers', label: '小山问答', score: clamp(score, 0, ANSWER_MAX), max: ANSWER_MAX, items };
}

/** 任务完成度段（30 分）：9 幕 × 2 分 + 4 项核心里程碑 × 3 分 */
function scoreCompletion(
  completedActIds: string[],
  metGoalIds: string[],
  skipped: boolean
): CaseScoreSection {
  const items: CaseScoreItem[] = [];
  const doneSet = new Set(completedActIds);

  HICKORY_CASE.acts.forEach((act, idx) => {
    const done = doneSet.has(act.id);
    const score = done ? (skipped ? r1(2 * 0.7) : 2) : 0;
    items.push({
      id: `act-${idx + 1}`,
      label: `${act.title}`,
      score,
      max: 2,
      state: done ? (skipped ? 'partial' : 'full') : 'miss',
      detail: done ? (skipped ? '跳至结局按 70% 计' : '已完成') : '未完成',
    });
  });

  const goals = new Set(metGoalIds);
  MILESTONES.forEach((m) => {
    const met = m.goals.every((g) => goals.has(g));
    items.push({
      id: `milestone-${m.id}`,
      label: m.label,
      score: met ? 3 : 0,
      max: 3,
      state: met ? 'full' : 'miss',
      detail: met ? '已达成' : '未达成',
    });
  });

  const score = r1(items.reduce((s, i) => s + i.score, 0));
  return { id: 'completion', label: '任务完成度', score: clamp(score, 0, COMPLETION_MAX), max: COMPLETION_MAX, items };
}

/** 行为与规则段（40 分）：关键操作 18 + 工具广度 10 + 操作质量 12（含效率） */
function scoreBehavior(
  events: DiagnoseEvent[],
  layers: Layer[],
  metGoalIds: string[],
  durationSec: number
): CaseScoreSection {
  const labelCount = countLabels(layers, events);
  const goals = new Set(metGoalIds);

  // C1 关键操作 9 × 2
  const keyItems: CaseScoreItem[] = KEY_ACTIONS.map((k) => {
    let met = events.some((ev) => k.test(ev, labelCount));
    if (!met && k.id === 'mask') met = goals.has('mask');
    if (!met && k.id === 'zoning') met = goals.has('export');
    return {
      id: k.id,
      label: k.label,
      score: met ? 2 : 0,
      max: 2,
      state: met ? 'full' : 'miss',
      detail: met ? '已操作' : '未操作',
    };
  });

  // C2 工具广度：用到 5 类即满分
  const usedActions = new Set(events.map((ev) => ev.action));
  const usedCategories = TOOL_CATEGORIES.filter((c) => [...usedActions].some((a) => c.test(a)));
  const breadthScore = r1(clamp(usedCategories.length / 5, 0, 1) * 10);
  const breadthItem: CaseScoreItem = {
    id: 'breadth',
    label: `工具广度（${usedCategories.map((c) => c.label).join('、') || '无'}）`,
    score: breadthScore,
    max: 10,
    state: usedCategories.length >= 5 ? 'full' : usedCategories.length > 0 ? 'partial' : 'miss',
    detail: `使用 ${usedCategories.length} 类功能（5 类满分）`,
  };

  // C3 操作质量 12 分起评，含效率扣分
  const errorCount = countEvents(events, 'DATA_LOAD_ERROR');
  const wrongAnswers = events.filter(
    (ev) => ev.action === 'CASE_ANSWER' && ev.parameters?.verdict === 'wrong'
  ).length;
  const reworkCount =
    countEvents(events, 'LAYER_REMOVE') + countEvents(events, 'FEATURE_DELETE') + countEvents(events, 'LAYER_LABEL_REMOVE');

  const errorDeduct = Math.min(6, errorCount * 2);
  const wrongDeduct = Math.min(4, r1(wrongAnswers * 0.5));
  const reworkDeduct = Math.min(2, r1(Math.max(0, reworkCount - 2) * 0.5));
  const minutes = durationSec / 60;
  const efficiencyDeduct = minutes <= BASELINE_MIN ? 0 : minutes <= 40 ? 1 : minutes <= 60 ? 2 : 3;
  const totalDeduct = Math.min(12, errorDeduct + wrongDeduct + reworkDeduct + efficiencyDeduct);
  const qualityScore = r1(clamp(12 - totalDeduct, 0, 12));

  const deductParts = [
    errorDeduct > 0 ? `加载错误 ${errorCount} 次 -${errorDeduct}` : '',
    wrongDeduct > 0 ? `答错 ${wrongAnswers} 次 -${wrongDeduct}` : '',
    reworkDeduct > 0 ? `返工 ${reworkCount} 次 -${reworkDeduct}` : '',
    efficiencyDeduct > 0 ? `耗时 ${Math.round(minutes)} 分钟 -${efficiencyDeduct}` : '',
  ].filter(Boolean);

  const qualityItem: CaseScoreItem = {
    id: 'quality',
    label: '操作质量与效率',
    score: qualityScore,
    max: 12,
    state: totalDeduct === 0 ? 'full' : qualityScore > 0 ? 'partial' : 'miss',
    detail: totalDeduct === 0 ? '无扣分项' : `扣 ${totalDeduct} 分：${deductParts.join('；')}`,
  };

  const items = [...keyItems, breadthItem, qualityItem];
  const score = r1(keyItems.reduce((s, i) => s + i.score, 0) + breadthScore + qualityScore);
  return { id: 'behavior', label: '行为与规则', score: clamp(score, 0, BEHAVIOR_MAX), max: BEHAVIOR_MAX, items };
}

function buildSummary(
  sections: CaseScoreSection[],
  events: DiagnoseEvent[],
  durationSec: number,
  skipped: boolean,
  completedActIds: string[],
  metGoalIds: string[],
  labelCount: number
): CaseScoreSummary {
  const answers = sections.find((s) => s.id === 'answers');
  const questionItems = answers?.items.filter((i) => i.id !== 'answer-bonus') ?? [];
  const goals = new Set(metGoalIds);

  const keyActions = KEY_ACTIONS.map((k) => ({
    id: k.id,
    label: k.label,
    met: !!sections
      .find((s) => s.id === 'behavior')
      ?.items.find((i) => i.id === k.id && i.score > 0),
  }));

  const usedActions = new Set(events.map((ev) => ev.action));
  const categories = TOOL_CATEGORIES.filter((c) => [...usedActions].some((a) => c.test(a))).map((c) => c.label);

  const actionCounts = new Map<string, number>();
  events.forEach((ev) => actionCounts.set(ev.action, (actionCounts.get(ev.action) ?? 0) + 1));
  const topActions = [...actionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([a, n]) => `${a}×${n}`);

  const wrongAnswers = events.filter(
    (ev) => ev.action === 'CASE_ANSWER' && ev.parameters?.verdict === 'wrong'
  ).length;

  return {
    questionsTotal: questionItems.length,
    questionsCorrect: questionItems.filter((i) => i.state === 'full').length,
    questionsFirstTry: questionItems.filter((i) => i.detail === '首次答对').length,
    wrongAnswers,
    actsDone: completedActIds.length,
    actsTotal: HICKORY_CASE.acts.length,
    milestones: MILESTONES.map((m) => ({
      id: m.id,
      label: m.label,
      met: m.goals.every((g) => goals.has(g)),
    })),
    keyActions,
    toolCategories: categories,
    errorCount: countEvents(events, 'DATA_LOAD_ERROR'),
    reworkCount:
      countEvents(events, 'LAYER_REMOVE') + countEvents(events, 'FEATURE_DELETE') + countEvents(events, 'LAYER_LABEL_REMOVE'),
    labelCount,
    durationSec,
    skipped,
    behaviorNotes: [
      `任务总耗时 ${Math.round(durationSec / 60)} 分钟`,
      `诊断事件 ${events.length} 条`,
      `高频操作：${topActions.join('，') || '无'}`,
      `工具类别：${categories.join('、') || '无'}`,
      `要素标注 ${labelCount} 条`,
    ],
  };
}

/** 结算一局山核桃任务，输出评分记录 */
export function computeHickoryScore(input: HickoryScoreInput): CaseScoreRecord {
  const durationSec =
    input.startedAt && input.finishedAt
      ? Math.max(0, Math.round((input.finishedAt - input.startedAt) / 1000))
      : 0;

  const answers = scoreAnswers(input.npc, input.events);
  const completion = scoreCompletion(input.completedActIds, input.metGoalIds, input.skipped);
  const behavior = scoreBehavior(input.events, input.layers, input.metGoalIds, durationSec);
  const total = r1(answers.score + completion.score + behavior.score);
  const finishedAt = input.finishedAt ?? Date.now();
  const labelCount = countLabels(input.layers, input.events);

  return {
    id: makeScoreId(HICKORY_SLUG, finishedAt),
    caseSlug: HICKORY_SLUG,
    caseName: HICKORY_CASE.title,
    finishedAt,
    durationSec,
    total,
    grade: gradeOf(total),
    tier: tierOf(total),
    sections: [answers, completion, behavior],
    summary: buildSummary(
      [answers, completion, behavior],
      input.events,
      durationSec,
      input.skipped,
      input.completedActIds,
      input.metGoalIds,
      labelCount
    ),
  };
}
