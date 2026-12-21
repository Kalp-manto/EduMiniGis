/**
 * dataExporter.ts - 诊断数据导出层
 *
 * 把聚合后的 DiagnosisReport 打包为一个 ZIP 文件并提供一键下载：
 *   - 诊断报告.json   （完整聚合报告，结构版本化）
 *   - 事件明细.json    （原始行为埋点事件流）
 *   - 各维度 CSV       （Excel 可直接打开）
 *   - 数据图表.png     （由报告数据在本地确定性生成 SVG→PNG，无网络依赖、不会因截图挂起）
 *
 * 可扩展性设计：
 *   - CSV 采用「构建器注册表」csvBuilders：以后新增一张表只需 push 一条
 *     { filename, build }，无需改导出主流程。
 *   - 图表 PNG 由 buildChartSvg(report) 从结构化数据渲染，新增图表/评分区块时
 *     只需在 SVG 构建器里追加区块即可。
 *   - 预留「外部同步位」：后续接入 Supabase / 飞书归档时，可在打包前后
 *     插入回调（参考下方 SYNC_HOOK 注释结构）。
 */
import JSZip from 'jszip';
import type { DiagnosisReport } from '../types/report';
import { ACTION_LABELS } from './statsAggregator';

// ---------------------------------------------------------------------------
// CSV 基础工具
// ---------------------------------------------------------------------------

/** 转义单个 CSV 单元格 */
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 拼接 CSV（含表头） */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')];
  rows.forEach((r) => lines.push(r.map(csvCell).join(',')));
  return lines.join('\n');
}

/** 文件时间戳 */
function stamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ---------------------------------------------------------------------------
// CSV 构建器
// ---------------------------------------------------------------------------

function eventsCsv(r: DiagnosisReport): string {
  return toCsv(
    ['时间', '动作', '动作名', '目标', '会话', '用户', '模块'],
    r.events.map((e) => [
      new Date(e.timestamp).toLocaleString('zh-CN'),
      e.action,
      ACTION_LABELS[e.action] ?? e.action,
      e.target,
      e.sessionId,
      e.userId,
      e.page ?? (e.parameters?.from as string) ?? '',
    ]),
  );
}

function dimensionsCsv(r: DiagnosisReport): string {
  return toCsv(['维度', '得分'], r.dimensionScores.map((d) => [d.dimension, d.score]));
}

function aiCsv(r: DiagnosisReport): string {
  return toCsv(
    ['主题', '总分', '提问次数', '单次基分', '关联规则', '最近时间'],
    r.aiScores.map((s) => [
      s.topic,
      s.totalScore,
      s.count,
      s.baseScore,
      s.matchedRuleId ?? '',
      s.lastAt ? new Date(s.lastAt).toLocaleString('zh-CN') : '',
    ]),
  );
}

function rulesCsv(r: DiagnosisReport): string {
  return toCsv(
    ['规则ID', '规则名', '教学维度', '触发次数'],
    r.rules.map((x) => [x.ruleId, x.ruleName, x.dimension, x.triggerCount]),
  );
}

function actionsCsv(r: DiagnosisReport): string {
  return toCsv(
    ['动作', '动作名', '次数', '占比', '总时长(秒)', '关联维度', '对应得分'],
    r.actions.map((a) => [
      a.action,
      ACTION_LABELS[a.action] ?? a.action,
      a.count,
      (a.ratio * 100).toFixed(1) + '%',
      a.durationSeconds,
      a.dimensions.map((d) => `${d.dimension}(${d.score})`).join('；'),
      a.totalScore,
    ]),
  );
}

function tasksCsv(r: DiagnosisReport): string {
  return toCsv(
    ['任务集', '子任务', '状态', '总分', '顺序/60', '自由/20', '效率/8', '重复/6', '功能/6', '完成次数', '最近完成时间'],
    r.tasks.map((t) => [
      t.taskSetName,
      t.subTaskName,
      t.status === 'completed' ? '已完成' : t.status === 'in_progress' ? '进行中' : '未完成',
      t.totalScore ?? '',
      t.sequential ?? '',
      t.free ?? '',
      t.efficiency ?? '',
      t.repeat ?? '',
      t.featureUsage ?? '',
      t.attemptCount,
      t.latestCompletedAt ? new Date(t.latestCompletedAt).toLocaleString('zh-CN') : '',
    ]),
  );
}

/** CSV 构建器注册表：新增表格只需在此追加 */
const csvBuilders: { filename: string; build: (r: DiagnosisReport) => string }[] = [
  { filename: '事件明细.csv', build: eventsCsv },
  { filename: '维度得分.csv', build: dimensionsCsv },
  { filename: 'AI提问得分.csv', build: aiCsv },
  { filename: '规则触发.csv', build: rulesCsv },
  { filename: '行为统计.csv', build: actionsCsv },
  { filename: '任务得分.csv', build: tasksCsv },
];

// ---------------------------------------------------------------------------
// 图表 PNG：由报告数据本地确定性生成 SVG → PNG（不依赖 html2canvas/网络）
// ---------------------------------------------------------------------------

interface BarData {
  label: string;
  value: number;
}

/** 生成单个条形图区块的 SVG 片段 */
function barChartSection(
  title: string,
  rows: BarData[],
  color: string,
  startY: number,
): { svg: string; height: number } {
  const barX = 210;
  const barWidth = 460;
  const rowH = 28;
  const max = Math.max(1, ...rows.map((r) => r.value));
  let svg = `<text x="24" y="${startY + 16}" font-size="16" font-weight="700" fill="#1f2937">${title}</text>`;
  let y = startY + 34;
  const n = Math.min(rows.length, 8);
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    const w = Math.max(3, (row.value / max) * barWidth);
    const label = row.label.length > 16 ? row.label.slice(0, 15) + '…' : row.label;
    svg += `<text x="24" y="${y + 13}" font-size="13" fill="#374151">${label}</text>`;
    svg += `<rect x="${barX}" y="${y}" width="${barWidth}" height="14" rx="3" fill="#f3f4f6"/>`;
    svg += `<rect x="${barX}" y="${y}" width="${w.toFixed(1)}" height="14" rx="3" fill="${color}"/>`;
    svg += `<text x="${barX + barWidth + 10}" y="${y + 13}" font-size="13" font-weight="700" fill="#111827">${row.value}</text>`;
    y += rowH;
  }
  return { svg, height: y - startY };
}

/** 依据报告构建整张图表 SVG */
export function buildChartSvg(r: DiagnosisReport): string {
  const W = 760;
  const pad = 24;
  const titleH = 64;
  let y = titleH;

  const sections: string[] = [];
  const push = (title: string, rows: BarData[], color: string) => {
    const s = barChartSection(title, rows, color, y);
    sections.push(s.svg);
    y += s.height + 24;
  };

  push('教学维度得分', r.dimensionScores.map((d) => ({ label: d.dimension, value: d.score })), '#6366f1');
  push('AI 提问得分(按主题)', r.aiScores.map((a) => ({ label: a.topic, value: a.totalScore })), '#0ea5e9');
  push('行为操作分布(Top 8)', r.actions.slice(0, 8).map((a) => ({ label: ACTION_LABELS[a.action] ?? a.action, value: a.count })), '#10b981');
  push(
    '行为总时长 Top 8(秒)',
    r.actions.slice(0, 8).map((a) => ({ label: ACTION_LABELS[a.action] ?? a.action, value: a.durationSeconds })),
    '#f59e0b',
  );

  const H = y + 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <text x="${pad}" y="30" font-size="22" font-weight="800" fill="#1f2937">GIS 数据诊断报告</text>
  <text x="${W - pad}" y="30" text-anchor="end" font-size="12" fill="#9ca3af">行为埋点 · 规则评分 · 教学任务</text>
  <line x1="${pad}" y1="48" x2="${W - pad}" y2="48" stroke="#e5e7eb" stroke-width="1"/>
  ${sections.join('')}
</svg>`;
}

/** SVG 字符串 → PNG Blob（本地画布转换，无网络） */
export function svgToPngBlob(svgXml: string, width: number, height: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('canvas 2d context unavailable'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('SVG image load failed'));
    };
    img.src = url;
  });
}

// ---------------------------------------------------------------------------
// 主导出函数
// ---------------------------------------------------------------------------

export interface ExportOptions {
  /** 预留：是否跳过图表 PNG（默认 включ） */
  includeChart?: boolean;
}

/**
 * 一键导出：构建 ZIP 并触发浏览器下载。
 * 纯本地实现（Blob + URL.createObjectURL），不发送任何网络请求。
 * 图表 PNG 由 report 数据本地生成，失败仅降级跳过，不影响 ZIP 下载。
 */
export async function exportReport(
  report: DiagnosisReport,
  options: ExportOptions = {},
): Promise<void> {
  const zip = new JSZip();
  const includeChart = options.includeChart !== false;

  // JSON 报告
  zip.file('诊断报告.json', JSON.stringify(report, null, 2));
  zip.file('事件明细.json', JSON.stringify(report.events, null, 2));

  // CSV 表格
  csvBuilders.forEach((spec) => zip.file(spec.filename, spec.build(report)));

  // 图表 PNG（本地 SVG→PNG，失败降级跳过，不影响导出）
  if (includeChart) {
    try {
      const svgXml = buildChartSvg(report);
      const dim = /width="(\d+)" height="(\d+)"/.exec(svgXml);
      const width = dim ? Number(dim[1]) : 760;
      const height = dim ? Number(dim[2]) : 400;
      const pngBlob = await svgToPngBlob(svgXml, width, height);
      zip.file('数据图表.png', pngBlob);
    } catch (err) {
      console.warn('[DataExporter] 图表 PNG 生成失败，已跳过该文件', err);
    }
  }

  // TODO(SYNC_HOOK): 后续接入 Supabase/飞书归档时，在此处把 zip blob 交给同步导出能力
  const blob = await zip.generateAsync({ type: 'blob' });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `诊断数据导出-${stamp()}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}