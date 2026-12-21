/**
 * 情景任务评分数据模型
 *
 * 一局任务完成时结算一次，按「小山问答 30 + 任务完成度 30 + 行为与规则 40」三段计分，
 * 结果持久化在 localStorage，供徽章页与学习诊断「情景评价」共用。
 */

/** 等级：优秀 / 良好 / 合格 / 待改进 */
export type CaseScoreGrade = 'excellent' | 'good' | 'pass' | 'improve';

/** 徽章档位（按总分划分，无档位时沿用原徽章） */
export type CaseBadgeTier = 'gold' | 'silver' | 'bronze' | 'none';

export type CaseScoreState = 'full' | 'partial' | 'miss';

/** 单个评分细项 */
export interface CaseScoreItem {
  id: string;
  label: string;
  score: number;
  max: number;
  state: CaseScoreState;
  /** 得分/扣分说明 */
  detail?: string;
}

/** 三大评分段落 */
export interface CaseScoreSection {
  id: 'answers' | 'completion' | 'behavior';
  label: string;
  score: number;
  max: number;
  items: CaseScoreItem[];
}

/** 行为摘要：既供页面展示，也作为 AI 评语的输入 */
export interface CaseScoreSummary {
  questionsTotal: number;
  questionsCorrect: number;
  questionsFirstTry: number;
  wrongAnswers: number;
  actsDone: number;
  actsTotal: number;
  milestones: { id: string; label: string; met: boolean }[];
  keyActions: { id: string; label: string; met: boolean }[];
  toolCategories: string[];
  errorCount: number;
  reworkCount: number;
  labelCount: number;
  durationSec: number;
  skipped: boolean;
  behaviorNotes: string[];
}

/** 一次完整评分记录 */
export interface CaseScoreRecord {
  id: string;
  caseSlug: string;
  caseName: string;
  finishedAt: number;
  durationSec: number;
  total: number;
  grade: CaseScoreGrade;
  tier: CaseBadgeTier;
  sections: CaseScoreSection[];
  summary: CaseScoreSummary;
  /** AI 评语（智谱免费模型生成，失败时用本地模板兜底） */
  aiComment?: string;
  aiCommentAt?: number;
}

/** 两次成绩的差异（用于「成绩差异浏览」） */
export interface CaseScoreDiff {
  total: number;
  sections: { id: CaseScoreSection['id']; label: string; delta: number }[];
}

export const GRADE_LABELS: Record<CaseScoreGrade, string> = {
  excellent: '优秀',
  good: '良好',
  pass: '合格',
  improve: '待改进',
};

export const GRADE_COLORS: Record<CaseScoreGrade, string> = {
  excellent: '#10b981',
  good: '#3b82f6',
  pass: '#f59e0b',
  improve: '#ef4444',
};

export const TIER_LABELS: Record<CaseBadgeTier, string> = {
  gold: '金质徽章',
  silver: '银质徽章',
  bronze: '铜质徽章',
  none: '完成徽章',
};

export function gradeOf(total: number): CaseScoreGrade {
  if (total >= 90) return 'excellent';
  if (total >= 80) return 'good';
  if (total >= 70) return 'pass';
  return 'improve';
}

export function tierOf(total: number): CaseBadgeTier {
  if (total >= 90) return 'gold';
  if (total >= 80) return 'silver';
  if (total >= 70) return 'bronze';
  return 'none';
}

export function makeScoreId(caseSlug: string, finishedAt: number): string {
  return `${caseSlug}-${finishedAt}`;
}

/** 按分段计算差异 */
export function diffRecords(prev: CaseScoreRecord, next: CaseScoreRecord): CaseScoreDiff {
  const sections: CaseScoreDiff['sections'] = next.sections.map((ns) => {
    const ps = prev.sections.find((s) => s.id === ns.id);
    return { id: ns.id, label: ns.label, delta: Math.round((ns.score - (ps?.score ?? 0)) * 10) / 10 };
  });
  return { total: Math.round((next.total - prev.total) * 10) / 10, sections };
}
