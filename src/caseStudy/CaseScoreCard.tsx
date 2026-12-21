/**
 * 情景任务评分卡（徽章页与学习诊断「情景评价」共用）
 *
 * - 总分 + 等级 + 三段得分条 + 逐项明细；
 * - AI 评语（可重新生成）；
 * - 多次成绩历史与差异对比（选择两次成绩后展示分差）。
 */
import { useMemo, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import { GRADE_COLORS, GRADE_LABELS, TIER_LABELS, diffRecords } from './caseScoreTypes';
import type { CaseScoreRecord } from './caseScoreTypes';
import { exportCaseScoresCSV, exportCaseScoresJSON, resolveExportRecords } from './caseScoreExport';

interface Props {
  record: CaseScoreRecord;
  history?: CaseScoreRecord[];
  /** 是否展示历史成绩与差异对比 */
  showHistory?: boolean;
  /** 深色（情景面板）或浅色（诊断面板） */
  variant?: 'dark' | 'light';
  onRegenerate?: () => void;
  generating?: boolean;
  /** 徽章页自定义标题（如「本次任务评价」） */
  title?: string;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function CaseScoreCard({
  record,
  history = [],
  showHistory = false,
  variant = 'dark',
  onRegenerate,
  generating = false,
  title = '本次任务评价',
}: Props) {
  const [prevId, setPrevId] = useState<string>(() => history[1]?.id ?? '');
  const [nextId, setNextId] = useState<string>(() => history[0]?.id ?? record.id);

  const diff = useMemo(() => {
    if (!showHistory || history.length < 2) return null;
    const prev = history.find((r) => r.id === prevId) ?? history[1];
    const next = history.find((r) => r.id === nextId) ?? history[0];
    if (!prev || !next || prev.id === next.id) return null;
    return diffRecords(prev, next);
  }, [showHistory, history, prevId, nextId]);

  return (
    <div className={`case-score case-score-${variant}`}>
      <div className="case-score-head">
        <span className="case-score-title">{title}</span>
        <span className="case-score-tier">{TIER_LABELS[record.tier]}</span>
      </div>

      <div className="case-score-total">
        <span className="case-score-num" style={{ color: GRADE_COLORS[record.grade] }}>
          {record.total}
        </span>
        <span className="case-score-max">/ 100</span>
        <span className="case-score-grade" style={{ background: GRADE_COLORS[record.grade] }}>
          {GRADE_LABELS[record.grade]}
        </span>
        <span className="case-score-time">{fmtTime(record.finishedAt)} · {Math.round(record.durationSec / 60)} 分钟</span>
      </div>

      {/* 三段得分 */}
      <div className="case-score-sections">
        {record.sections.map((sec) => (
          <details key={sec.id} className="case-score-section">
            <summary>
              <span className="case-score-sec-label">{sec.label}</span>
              <span className="case-score-sec-score">
                {sec.score} / {sec.max}
              </span>
              <span className="case-score-bar">
                <span style={{ width: `${Math.max(2, (sec.score / sec.max) * 100)}%` }} />
              </span>
            </summary>
            <ul className="case-score-items">
              {sec.items.map((item) => (
                <li key={item.id} className={`case-score-item is-${item.state}`}>
                  <span className="case-score-item-label">{item.label}</span>
                  {item.detail && <span className="case-score-item-detail">{item.detail}</span>}
                  <span className="case-score-item-score">{item.score}/{item.max}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>

      {/* AI 评语 */}
      <div className="case-score-comment">
        <div className="case-score-comment-head">
          <span className="flex items-center gap-1">
            <ThemedIcon name="analysis" emoji="🤖" size={13} />
            AI 评语
          </span>
          {onRegenerate && (
            <button className="case-score-regen" onClick={onRegenerate} disabled={generating}>
              {generating ? '生成中…' : record.aiComment ? '重新生成' : '生成评语'}
            </button>
          )}
        </div>
        <p>{record.aiComment ?? (generating ? '正在结合操作过程生成评语…' : '尚未生成评语。')}</p>
      </div>

      {/* 成绩历史与差异 */}
      {showHistory && history.length > 0 && (
        <div className="case-score-history">
          <div className="case-score-history-head flex items-center gap-1">
            <ThemedIcon name="chart" emoji="📈" size={13} />
            成绩记录（共 {history.length} 次）
          </div>
          <ul className="case-score-history-list">
            {history.slice(0, 6).map((r) => (
              <li key={r.id}>
                <span>{fmtTime(r.finishedAt)}</span>
                <span style={{ color: GRADE_COLORS[r.grade] }}>{r.total} 分 · {GRADE_LABELS[r.grade]}</span>
              </li>
            ))}
          </ul>
          {history.length >= 2 && (
            <>
              <div className="case-score-diff">
                <label>
                  对比
                  <select value={prevId} onChange={(e) => setPrevId(e.target.value)}>
                    {history.map((r) => (
                      <option key={r.id} value={r.id}>{fmtTime(r.finishedAt)} · {r.total}分</option>
                    ))}
                  </select>
                </label>
                <span className="case-score-diff-arrow">→</span>
                <label>
                  本次
                  <select value={nextId} onChange={(e) => setNextId(e.target.value)}>
                    {history.map((r) => (
                      <option key={r.id} value={r.id}>{fmtTime(r.finishedAt)} · {r.total}分</option>
                    ))}
                  </select>
                </label>
              </div>
              {diff && (
                <div className="case-score-diff-result">
                  <span className={diff.total >= 0 ? 'is-up' : 'is-down'}>
                    总分 {diff.total >= 0 ? '+' : ''}{diff.total}
                  </span>
                  {diff.sections.map((s) => (
                    <span key={s.id} className={s.delta >= 0 ? 'is-up' : 'is-down'}>
                      {s.label} {s.delta >= 0 ? '+' : ''}{s.delta}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {/* 评分导出（本地下载，含该案例历史成绩） */}
      <div className="case-score-export">
        <button
          onClick={() => exportCaseScoresCSV(resolveExportRecords(record, history))}
          title="导出该案例历史评分汇总表（CSV，可用 Excel 打开）"
        >
          <ThemedIcon name="upload" emoji="📤" size={12} className="inline-block align-[-1px] mr-1" />
          导出评分 CSV
        </button>
        <button
          onClick={() => exportCaseScoresJSON(resolveExportRecords(record, history))}
          title="导出完整评分记录（JSON，含逐项明细与 AI 评语）"
        >
          <ThemedIcon name="upload" emoji="📤" size={12} className="inline-block align-[-1px] mr-1" />
          导出评分 JSON
        </button>
      </div>
    </div>
  );
}
