/**
 * 情景任务评分导出（纯本地，不联网）
 *
 * - CSV：一次成绩一行，适合汇总与表格统计（Excel 可直接打开）；
 * - JSON：完整记录（含三段逐项明细、行为摘要与 AI 评语），适合留档与二次分析。
 *
 * 导出范围默认是该案例的全部历史成绩（最多 20 次），便于教师查看学生多次练习的变化。
 */
import { GRADE_LABELS, TIER_LABELS } from './caseScoreTypes';
import type { CaseScoreRecord } from './caseScoreTypes';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function stamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function download(filename: string, content: string, mime: string, withBom: boolean): void {
  const blob = new Blob([withBom ? `\ufeff${content}` : content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 取某案例的导出范围：传入历史则整体导出，否则至少导出当前这条 */
export function resolveExportRecords(record: CaseScoreRecord, history: CaseScoreRecord[]): CaseScoreRecord[] {
  return history.length > 0 ? history : [record];
}

/** 导出评分 CSV（一次成绩一行，最新在前） */
export function buildCaseScoresCSV(records: CaseScoreRecord[]): string {
  const header = [
    '序号', '案例名称', '记录ID', '完成时间', '耗时(分钟)', '总分', '等级', '徽章',
    '小山问答', '任务完成度', '行为与规则',
    '提问总数', '答对题数', '首次答对', '答错次数',
    '完成任务动作', '达成里程碑', '错误次数', '返工次数', '标注条数', '是否跳过', 'AI评语',
  ];

  const rows = records.map((r, index) => {
    const sec = (id: string) => r.sections.find((s) => s.id === id);
    const answers = sec('answers');
    const completion = sec('completion');
    const behavior = sec('behavior');
    const s = r.summary;
    const milestonesMet = s.milestones.filter((m) => m.met).length;
    return [
      index + 1,
      r.caseName,
      r.id,
      fmtTime(r.finishedAt),
      (r.durationSec / 60).toFixed(1),
      r.total,
      GRADE_LABELS[r.grade],
      TIER_LABELS[r.tier],
      answers ? `${answers.score}/${answers.max}` : '',
      completion ? `${completion.score}/${completion.max}` : '',
      behavior ? `${behavior.score}/${behavior.max}` : '',
      s.questionsTotal,
      s.questionsCorrect,
      s.questionsFirstTry,
      s.wrongAnswers,
      `${s.actsDone}/${s.actsTotal}`,
      `${milestonesMet}/${s.milestones.length}`,
      s.errorCount,
      s.reworkCount,
      s.labelCount,
      r.summary.skipped ? '是' : '否',
      r.aiComment ?? '',
    ].map(csvCell).join(',');
  });

  return [header.join(','), ...rows].join('\r\n');
}

/** 导出评分 CSV */
export function exportCaseScoresCSV(records: CaseScoreRecord[]): void {
  const csv = buildCaseScoresCSV(records);
  download(`情景评分-${records[0]?.caseName ?? 'case'}-${stamp()}.csv`, csv, 'text/csv;charset=utf-8', true);
}

/** 导出评分 JSON（完整记录，含逐项明细） */
export function buildCaseScoresPayload(records: CaseScoreRecord[]) {
  return {
    exportedAt: new Date().toISOString(),
    caseSlug: records[0]?.caseSlug ?? '',
    caseName: records[0]?.caseName ?? '',
    count: records.length,
    records,
  };
}

/** 导出评分 JSON */
export function exportCaseScoresJSON(records: CaseScoreRecord[]): void {
  const payload = buildCaseScoresPayload(records);
  download(`情景评分-${payload.caseName || 'case'}-${stamp()}.json`, JSON.stringify(payload, null, 2), 'application/json', false);
}
