/**
 * 诊断面板组件
 * 展示规则引擎的诊断结果和维度分数
 */

import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { TeachingDimension } from '../types/ruleEngine';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { ruleStatistics } from '../utils/presetRules';
import { SimpleDiagnosisPanel } from './SimpleDiagnosisPanel';
import { AnalysisHistoryPanel } from './analysis/AnalysisHistoryPanel';
import { useDiagnosisStore } from '../hooks/useDiagnosisData';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';

/**
 * 维度图标映射
 */
const dimensionIcons: Record<TeachingDimension, string> = {
  '地理实践力': '🌍',
  '综合思维': '🧠',
  '区域认知': '🗺️',
  '人地协调观': '🤝',
};

/** 扁平皮肤的维度图标（无 emoji） */
const dimensionIconNames: Record<TeachingDimension, FlatIconName> = {
  '地理实践力': 'globe',
  '综合思维': 'analysis',
  '区域认知': 'map',
  '人地协调观': 'person',
};

/**
 * 严重程度颜色
 */
const severityColors: Record<string, string> = {
  success: 'bg-success/10 border-success text-success',
  warning: 'bg-warning/10 border-warning text-warning',
  info: 'bg-primary-container border-primary text-primary',
  error: 'bg-error/10 border-error text-error',
};

/**
 * 诊断面板属性
 */
interface DiagnosisPanelProps {
  isOpen: boolean;
  onClose: () => void;
  /** 从「结果分析」定位到分析工具页并恢复该卡 */
  onLocateAnalysisRecord?: (recordId: string) => void;
  /** 按历史记录中的参数快照重跑 */
  onReplayAnalysisRecord?: (recordId: string) => void;
  /** 空态跳转到分析面板 */
  onOpenAnalysis?: () => void;
  /** 打开使用指南章节 */
  onOpenGuide?: (chapterId: string) => void;
}

export function DiagnosisPanel({
  isOpen,
  onClose,
  onLocateAnalysisRecord,
  onReplayAnalysisRecord,
  onOpenAnalysis,
  onOpenGuide,
}: DiagnosisPanelProps) {
  // 诊断结果列表（全局累积，不随面板开关丢失）
  const results = useDiagnosisStore((s) => s.diagnosisResults);
  
  // 维度分数
  const [dimensionScores, setDimensionScores] = useState<Record<TeachingDimension, number>>({
    '地理实践力': 0,
    '综合思维': 0,
    '区域认知': 0,
    '人地协调观': 0,
  });

  // 统计信息
  const [stats, setStats] = useState<{
    totalEvents: number;
    totalTriggers: number;
  } | null>(null);

  // AI 提问得分（独立评分类别）
  const [aiScores, setAiScores] = useState<Record<string, { topic: string; totalScore: number; count: number; matchedRuleId?: string; baseScore: number; lastAt: number }>>({});

  // 活动标签页
  const [activeTab, setActiveTab] = useState<'results' | 'scores' | 'rules'>('results');

  // 视图模式：诊断数据 / 诊断面板 / 结果分析
  const [view, setView] = useState<'normal' | 'learning' | 'analysis'>('learning');

  // 打开面板时立即刷新分数/统计，并定时同步（AI 提问得分一并刷新）
  useEffect(() => {
    const refresh = () => {
      setDimensionScores(diagnosisBus.getDimensionScores());
      setAiScores(diagnosisBus.getAiScores());
      const s = diagnosisBus.getDiagnosisStats();
      if (s) {
        setStats({
          totalEvents: s.totalEvents,
          totalTriggers: s.totalTriggers,
        });
      }
    };

    refresh();
    const interval = setInterval(refresh, 1000);
    return () => clearInterval(interval);
  }, []);

  // 计算总分
  const totalScore = Object.values(dimensionScores).reduce((a, b) => a + b, 0);

  // 格式化时间
  const formatTime = useCallback((timestamp: number) => {
    return new Date(timestamp).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }, []);

  // 清空结果
  const handleClearResults = useCallback(() => {
    useDiagnosisStore.getState().clearResults();
  }, []);

  if (!isOpen) return null;

  const panelContent = (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      onClick={onClose}
    >
      {/* 背景遮罩 */}
      <div className="absolute inset-0 bg-on-surface/55 backdrop-blur-sm" />

      {/* 面板内容 */}
      <div
        className="relative bg-surface rounded-lg shadow-dialog w-full max-w-2xl h-[80vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="diagnosis-header flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4 border-b border-outline-variant bg-primary text-primary-foreground">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <ThemedIcon name="chart" emoji="📊" size={20} />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold">学习系统</h2>
              <p className="text-xs opacity-80">
                已加载 {ruleStatistics.total} 条诊断规则
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap rounded-lg overflow-hidden bg-surface/20 p-0.5 text-xs sm:text-sm">
              <button
                onClick={() => setView('learning')}
                className={`px-2.5 py-1 rounded-md transition ${
                  view === 'learning' ? 'bg-surface text-primary font-semibold' : 'text-primary-foreground hover:bg-surface/20'
                }`}
              >
                诊断数据
              </button>
              <button
                onClick={() => setView('normal')}
                className={`px-2.5 py-1 rounded-md transition ${
                  view === 'normal' ? 'bg-surface text-primary font-semibold' : 'text-primary-foreground hover:bg-surface/20'
                }`}
              >
                诊断面板
              </button>
              <button
                onClick={() => setView('analysis')}
                className={`px-2.5 py-1 rounded-md transition ${
                  view === 'analysis' ? 'bg-surface text-primary font-semibold' : 'text-primary-foreground hover:bg-surface/20'
                }`}
              >
                结果分析
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-surface/20 rounded-lg transition"
              title="关闭学习系统"
              aria-label="关闭学习系统"
            >
              <ThemedIcon name="close" emoji="✕" size={15} />
            </button>
          </div>
        </div>

        {/* 学习诊断窗口（内嵌） */}
        {view === 'learning' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <SimpleDiagnosisPanel embedded />
          </div>
        )}

        {/* 结果分析（分析工具的结果卡 / 失败卡历史） */}
        {view === 'analysis' && (
          <div className="flex-1 min-h-0 overflow-hidden">
            <AnalysisHistoryPanel
              onLocateRecord={onLocateAnalysisRecord}
              onReplayRecord={onReplayAnalysisRecord}
              onOpenAnalysis={onOpenAnalysis}
              onOpenGuide={onOpenGuide}
            />
          </div>
        )}

        {/* 普通诊断面板内容 */}
        {view === 'normal' && (<>
        {/* 统计概览 */}
        <div className="grid grid-cols-4 gap-2 p-3 bg-surface-container border-b border-outline-variant text-center text-sm">
          <div className="bg-surface rounded p-2 shadow-card">
            <div className="text-2xl font-bold text-primary">{stats?.totalEvents || 0}</div>
            <div className="text-on-surface-variant text-xs">操作次数</div>
          </div>
          <div className="bg-surface rounded p-2 shadow-card">
            <div className="text-2xl font-bold text-primary">{stats?.totalTriggers || 0}</div>
            <div className="text-on-surface-variant text-xs">诊断触发</div>
          </div>
          <div className="bg-surface rounded p-2 shadow-card">
            <div className="text-2xl font-bold text-success">{results.length}</div>
            <div className="text-on-surface-variant text-xs">诊断结果</div>
          </div>
          <div className="bg-surface rounded p-2 shadow-card">
            <div className="text-2xl font-bold text-warning">{totalScore}</div>
            <div className="text-on-surface-variant text-xs">累计得分</div>
          </div>
        </div>

        {/* 标签页 */}
        <div className="flex border-b border-outline-variant">
          {(['results', 'scores', 'rules'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2 px-4 text-sm font-medium transition ${
                activeTab === tab
                  ? 'text-primary border-b-2 border-primary bg-primary-container'
                  : 'text-on-surface-variant hover:bg-surface-container'
              }`}
            >
              {tab === 'results' && <><ThemedIcon name="list" emoji="📋" size={13} className="inline-block align-[-2px] mr-1" />诊断结果</>}
              {tab === 'scores' && <><ThemedIcon name="chart" emoji="📈" size={13} className="inline-block align-[-2px] mr-1" />维度分数</>}
              {tab === 'rules' && <><ThemedIcon name="guide" emoji="📚" size={13} className="inline-block align-[-2px] mr-1" />规则说明</>}
            </button>
          ))}
        </div>

        {/* 内容区域 */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* 诊断结果列表 */}
          {activeTab === 'results' && (
            <div className="space-y-3">
              {results.length === 0 ? (
                <div className="text-center py-10 text-on-surface-variant">
                  <div className="mb-2 flex justify-center"><ThemedIcon name="box" emoji="📭" size={34} /></div>
                  <p>暂无诊断结果</p>
                  <p className="text-xs mt-1">开始操作地图，系统将自动诊断学习行为</p>
                </div>
              ) : (
                results.map((result) => (
                  <div
                    key={result.resultId}
                    className={`p-3 rounded-lg border-l-4 ${severityColors[result.severity]}`}
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-medium">{result.ruleName}</span>
                          <span className="text-xs bg-surface/50 px-2 py-0.5 rounded">
                            {result.ruleId}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-on-surface-variant">
                          <span>
                            <ThemedIcon name={dimensionIconNames[result.teachingDimension]} emoji={dimensionIcons[result.teachingDimension]} size={12} className="inline-block align-[-1px] mr-1" />
                            {result.teachingDimension}
                          </span>
                          <span className={result.scoreDelta > 0 ? 'text-success' : 'text-error'}>
                            {result.scoreDelta > 0 ? '+' : ''}{result.scoreDelta} 分
                          </span>
                          <span className="text-on-surface-variant">{formatTime(result.timestamp)}</span>
                        </div>
                        {result.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-2">
                            {result.tags.map((tag) => (
                              <span
                                key={tag}
                                className="text-xs bg-surface/50 px-1.5 py-0.5 rounded"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                        {result.feedbackTemplates.length > 0 && (
                          <p className="text-xs text-on-surface-variant mt-2 italic">
                            <ThemedIcon name="info" emoji="💡" size={12} className="inline-block align-[-1px] mr-1" />
                            {result.feedbackTemplates[0]}
                          </p>
                        )}
                      </div>
                      <div className="text-xs text-on-surface-variant">
                        {(result.confidence * 100).toFixed(0)}% 置信
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 维度分数 */}
          {activeTab === 'scores' && (
            <div className="space-y-4">
              {(Object.entries(dimensionScores) as [TeachingDimension, number][]).map(
                ([dimension, score]) => (
                  <div key={dimension} className="bg-surface-container rounded-lg p-4">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <ThemedIcon name={dimensionIconNames[dimension]} emoji={dimensionIcons[dimension]} size={18} />
                        <span className="font-medium">{dimension}</span>
                      </div>
                      <span className="text-lg font-bold text-primary">{score} 分</span>
                    </div>
                    <div className="w-full bg-surface-container-highest rounded-full h-2">
                      <div
                        className="bg-primary rounded-full h-2 transition-all duration-300"
                        style={{ width: `${Math.min((score / 50) * 100, 100)}%` }}
                      />
                    </div>
                    <p className="text-xs text-on-surface-variant mt-2">
                      {dimension === '地理实践力' && '地图操作、数据采集、空间定位等实践能力'}
                      {dimension === '综合思维' && '要素综合、时空综合、空间分析等思维能力'}
                      {dimension === '区域认知' && '空间格局、区域特征、区域差异等认知能力'}
                      {dimension === '人地协调观' && '人地关系、可持续发展等观念理解'}
                    </p>
                  </div>
                )
              )}

              {/* AI 提问得分（独立评分类别） */}
              {Object.keys(aiScores).length > 0 && (
                <div className="mt-4">
                  <h3 className="font-medium mb-2 flex items-center gap-1.5">
                    <ThemedIcon name="analysis" emoji="🤖" size={14} />
                    AI 提问得分
                  </h3>
                  <div className="space-y-2">
                    {Object.values(aiScores).map((entry) => (
                      <div key={entry.topic} className="bg-primary-container rounded-lg p-3">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-sm">
                            AI提问-{entry.topic}
                          </span>
                          <span className="text-sm font-bold text-primary">
                            {entry.totalScore} 分
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1 text-xs text-on-surface-variant">
                          <span>提问 {entry.count} 次 · 单次基分 {entry.baseScore}</span>
                          {entry.matchedRuleId && (
                            <span className="text-on-surface-variant">关联规则 {entry.matchedRuleId}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 总体评价 */}
              <div className="bg-primary-container rounded-lg p-4 mt-4">
                <h3 className="font-medium mb-2 flex items-center gap-1.5">
                  <ThemedIcon name="chart" emoji="📊" size={14} />
                  总体评价
                </h3>
                <div className="text-sm text-on-surface">
                  {totalScore >= 30 ? (
                    <p className="flex items-start gap-1.5"><ThemedIcon name="star" emoji="🎉" size={13} className="mt-0.5 shrink-0" />你已经展现出较强的 GIS 学习能力，继续保持！</p>
                  ) : totalScore >= 15 ? (
                    <p className="flex items-start gap-1.5"><ThemedIcon name="check" emoji="👍" size={13} className="mt-0.5 shrink-0" />学习进展良好，尝试更多空间分析工具来提升能力。</p>
                  ) : totalScore >= 5 ? (
                    <p className="flex items-start gap-1.5"><ThemedIcon name="guide" emoji="📚" size={13} className="mt-0.5 shrink-0" />初步了解 GIS 基本操作，继续探索各项功能。</p>
                  ) : (
                    <p className="flex items-start gap-1.5"><ThemedIcon name="upload" emoji="🚀" size={13} className="mt-0.5 shrink-0" />开始你的 GIS 学习之旅吧！尝试操作地图和添加数据。</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 规则说明 */}
          {activeTab === 'rules' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div className="bg-primary-container rounded-lg p-3">
                  <div className="text-2xl font-bold text-primary">{ruleStatistics.total}</div>
                  <div className="text-sm text-on-surface-variant">总规则数</div>
                </div>
                <div className="bg-success/10 rounded-lg p-3">
                  <div className="text-sm space-y-1">
                    <div>简单: {ruleStatistics.byDifficulty.easy}</div>
                    <div>中等: {ruleStatistics.byDifficulty.medium}</div>
                    <div>困难: {ruleStatistics.byDifficulty.hard}</div>
                  </div>
                </div>
              </div>

              <h3 className="font-medium">按教学维度分布</h3>
              <div className="space-y-2">
                {(Object.entries(ruleStatistics.byDimension) as [TeachingDimension, number][]).map(
                  ([dimension, count]) => (
                    <div key={dimension} className="flex items-center gap-2">
                      <span className="w-24 text-sm flex items-center gap-1">
                        <ThemedIcon name={dimensionIconNames[dimension]} emoji={dimensionIcons[dimension]} size={12} />
                        {dimension}
                      </span>
                      <div className="flex-1 bg-surface-container-highest rounded-full h-3">
                        <div
                          className="bg-primary rounded-full h-3"
                          style={{ width: `${(count / ruleStatistics.total) * 100}%` }}
                        />
                      </div>
                      <span className="text-sm text-on-surface-variant">{count} 条</span>
                    </div>
                  )
                )}
              </div>

              <div className="mt-4 p-3 bg-warning/10 rounded-lg text-sm">
                <p className="font-medium mb-1 flex items-center gap-1">
                  <ThemedIcon name="info" emoji="💡" size={13} />
                  规则引擎说明
                </p>
                <ul className="list-disc list-inside text-on-surface-variant space-y-1">
                  <li>规则基于 GIS 教学核心素养设计</li>
                  <li>自动识别有价值的操作行为</li>
                  <li>提供即时反馈和分数激励</li>
                  <li>结果可供教师查看学习过程</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between p-3 border-t border-outline-variant bg-surface-container">
          <div className="text-xs text-on-surface-variant">
            规则引擎 v1.0 | 数据本地处理
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleClearResults}
              className="px-3 py-1 text-sm text-on-surface-variant hover:bg-surface-container-high rounded transition"
            >
              清空结果
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1 text-sm bg-primary text-primary-foreground rounded hover:bg-primary/90 transition"
            >
              关闭
            </button>
          </div>
        </div>
        </>)}
      </div>
    </div>
  );

  return createPortal(panelContent, document.body);
}

export default DiagnosisPanel;
