/**
 * 情景评价（学习诊断「情景评价」页签内容）
 *
 * - 山核桃种植规划：三段式评分卡 + 历史成绩与差异 + AI 评语；
 * - 天目山测绘与水文探索：评价方式保持原样，沿用原有案例进度快照。
 */
import { useCallback, useEffect, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import { caseScoreStore } from './caseScoreStore';
import { caseStudyStore } from './caseStudyStore';
import { CaseScoreCard } from './CaseScoreCard';
import { requestCaseComment } from './caseEvaluationService';
import type { CaseScoreRecord } from './caseScoreTypes';
import type { CaseRunSnapshot } from './caseStudyStore';

const HICKORY_SLUG = 'tianmu-hickory';
const TIANMU_SLUG = 'tianmu-dem-contour';

export function CaseScenarioEvaluation() {
  const [records, setRecords] = useState<CaseScoreRecord[]>(() => caseScoreStore.getRecords(HICKORY_SLUG));
  const [caseSnap, setCaseSnap] = useState<CaseRunSnapshot>(() => caseStudyStore.getSnapshot());
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    const unsubScore = caseScoreStore.subscribe(() => setRecords(caseScoreStore.getRecords(HICKORY_SLUG)));
    const unsubCase = caseStudyStore.subscribe(() => setCaseSnap(caseStudyStore.getSnapshot()));
    return () => {
      unsubScore();
      unsubCase();
    };
  }, []);

  const latest = records[0] ?? null;
  const tianmuActive = caseSnap.caseSlug === TIANMU_SLUG;

  const regenerate = useCallback(async (record: CaseScoreRecord) => {
    setGenerating(true);
    try {
      const comment = await requestCaseComment(record);
      caseScoreStore.updateComment(record.id, record.caseSlug, comment);
    } finally {
      setGenerating(false);
    }
  }, []);

  return (
    <div className="space-y-4">
      {/* 山核桃种植规划 */}
      <div className="border border-warning/30 rounded-lg overflow-hidden bg-surface">
        <div className="bg-jade px-4 py-3 flex items-center justify-between">
          <h3 className="font-semibold text-primary-foreground flex items-center gap-1.5">
            <ThemedIcon name="leaf" emoji="🌰" size={15} />
            情景评价 · 山核桃种植规划
          </h3>
          <span className="text-xs px-2 py-0.5 rounded-full bg-primary-foreground/20 text-primary-foreground">
            {latest ? `最近 ${latest.total} 分` : '暂无成绩'}
          </span>
        </div>
        <div className="p-4">
          {latest ? (
            <CaseScoreCard
              record={latest}
              history={records}
              showHistory
              variant="light"
              title="山核桃任务评分"
              generating={generating}
              onRegenerate={() => void regenerate(latest)}
            />
          ) : (
            <div className="text-sm text-on-surface-variant">
              尚未完成山核桃任务。走完九幕后会在此生成「小山问答 / 任务完成度 / 行为与规则」三段评分与 AI 评语。
            </div>
          )}
        </div>
      </div>

      {/* 天目山测绘与水文探索（评价方式保持原样） */}
      <div className="border border-outline-variant rounded-lg overflow-hidden bg-surface">
        <div className="bg-jade px-4 py-3 flex items-center justify-between">
          <h3 className="font-semibold text-primary-foreground flex items-center gap-1.5">
            <ThemedIcon name="map" emoji="🗺️" size={15} />
            情景评价 · 天目山测绘与水文探索
          </h3>
          <span
            className={`text-xs px-2 py-0.5 rounded-full ${
              tianmuActive && caseSnap.completed
                ? 'bg-success/90 text-primary-foreground'
                : tianmuActive && caseSnap.active
                  ? 'bg-warning/20 text-warning'
                  : 'bg-surface-container-high/90 text-on-surface-variant'
            }`}
          >
            {tianmuActive ? (caseSnap.completed ? '已通关' : caseSnap.active ? '进行中' : '未开始') : '本会话未开启'}
          </span>
        </div>
        <div className="p-4">
          {tianmuActive ? (
            <>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="p-3 rounded-lg bg-jade-container">
                  <div className="text-xs text-jade">进度</div>
                  <div className="text-xl font-bold text-jade">{caseSnap.progressPct}%</div>
                </div>
                <div className="p-3 rounded-lg bg-secondary-container">
                  <div className="text-xs text-secondary">当前步骤</div>
                  <div className="text-sm font-medium text-secondary truncate" title={caseSnap.currentActName ?? '—'}>
                    {caseSnap.active ? (caseSnap.currentActName ?? '—') : caseSnap.completed ? '已到达终点' : '—'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-warning/10">
                  <div className="text-xs text-warning">坐标提问</div>
                  <div className="text-sm font-medium text-warning">
                    {caseSnap.coordSolved ? (
                  <>
                    <ThemedIcon name="check" emoji="✓" size={12} className="inline-block align-[-1px] mr-1" />
                    已答对
                  </>
                ) : caseSnap.coordAttempts > 0 ? `已尝试 ${caseSnap.coordAttempts} 次` : '待回答'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-success/10">
                  <div className="text-xs text-success">完成幕数</div>
                  <div className="text-sm font-medium text-success">{caseSnap.completedActIds.length} 幕</div>
                </div>
              </div>
              {caseSnap.startedAt && (
                <div className="mt-3 text-xs text-on-surface-variant">
                  开始：{new Date(caseSnap.startedAt).toLocaleTimeString()}
                  {caseSnap.finishedAt && ` · 结束：${new Date(caseSnap.finishedAt).toLocaleTimeString()}`}
                </div>
              )}
            </>
          ) : (
            <div className="text-sm text-on-surface-variant">
              该情景的评价方式保持不变：开启并完成「天目山测绘与水文探索」后，这里展示原有的进度、坐标提问与完成幕数。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
