/**
 * SimpleDiagnosisPanel - 简单诊断数据面板
 * 
 * 浮动按钮触发的侧边展开面板，实时显示诊断数据
 */
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDiagnosisData, formatRelativeTime, formatSessionDuration, getActionColor } from '../hooks/useDiagnosisData';
import type { DiagnoseEvent } from '../types/diagnosis';
import { taskManager } from '../utils/taskManager';
import { getAllTaskSets, getSubTaskDefinition } from '../utils/taskDefinitions';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { buildReport } from '../utils/statsAggregator';
import { exportReport } from '../utils/dataExporter';
import { CaseScenarioEvaluation } from '../caseStudy/CaseScenarioEvaluation';
import { TabletExportButton } from '../tabletBridge/TabletExportButton';
import { DiagnosisAiTab } from '../diagnosis/DiagnosisAiTab';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';

// 动作类型中文映射
const ACTION_LABELS: Record<string, string> = {
  'MAP_CLICK_EXPLORE': '地图点击',
  'MAP_ZOOM': '地图缩放',
  'MAP_PAN': '地图平移',
  'PROJECT_CREATE': '创建项目',
  'PROJECT_DELETE': '删除项目',
  'PROJECT_SWITCH': '切换项目',
  'PROJECT_RENAME': '重命名项目',
  'LAYER_ADD': '添加图层',
  'LAYER_REMOVE': '删除图层',
  'LAYER_TOGGLE_VISIBILITY': '切换可见性',
  'LAYER_RENAME': '重命名图层',
  'FEATURE_ADD': '添加要素',
  'FEATURE_UPDATE': '更新要素',
  'FEATURE_DELETE': '删除要素',
  'DRAW_START': '开始绘制',
  'DRAW_COMPLETE': '完成绘制',
  'EDIT_START': '开始编辑',
  'EDIT_COMPLETE': '完成编辑',
  'DELETE_START': '开始删除',
  'DELETE_COMPLETE': '完成删除',
  'ANALYSIS_BUFFER': '缓冲区分析',
  'ANALYSIS_UNION': '合并分析',
  'ANALYSIS_AREA': '面积计算',
  'ANALYSIS_DISTANCE': '距离计算',
  'DATA_IMPORT': '数据导入',
  'DATA_EXPORT': '数据导出',
  'TOOL_SELECT': '选择工具',
  'TASK_START': '开始任务',
  'TASK_END': '结束任务',
};

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}分${remainingSeconds}秒`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}时${remainingMinutes}分`;
}

export function SimpleDiagnosisPanel({ embedded = false }: { embedded?: boolean }) {
  const {
    state,
    togglePanel,
    setPanelOpen,
    togglePause,
    clearEvents,
    selectEvent,
    setActiveTab,
    exportData,
  } = useDiagnosisData();
  
  const { events, selectedEventId, stats, diagnosisResults, isPanelOpen, isPaused, activeTab } = state;

  // 每秒刷新会话时长显示（实时统计）
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  
  // 数据报告导出（纯本地）
  const [exporting, setExporting] = useState(false);

  // 汇总诊断/评分/任务数据 → 生成 ZIP 一键下载（本地，不联网）
  const handleExportReport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const stats = diagnosisBus.getDiagnosisStats();
      const report = buildReport({
        events,
        context: diagnosisBus.getContext(),
        page: 'main',
        dimensionScores: diagnosisBus.getDimensionScores(),
        aiScores: diagnosisBus.getAiScores(),
        ruleTriggerCounts: stats?.ruleTriggerCounts ?? {},
        taskSets: getAllTaskSets(),
        taskHistories: taskManager.getAllHistories(),
        activeSubTask: taskManager.getActiveSubTask(),
      });
      await exportReport(report);
      // 导出学习诊断报告：独立事件名，避免与「导出地图数据 DATA_EXPORT」混在同一口径里
      diagnosisBus.emit({
        projectId: events[0]?.projectId ?? 'report',
        action: 'DIAG_REPORT_EXPORT',
        target: 'diagnosis-report',
        parameters: { file: 'zip' },
        metadata: { source: 'user' },
      });
    } catch (error) {
      console.error('Failed to export diagnosis report:', error);
      alert('生成数据报告失败，请重试');
    } finally {
      setExporting(false);
    }
  };
  
  // 获取选中的事件
  const selectedEvent = selectedEventId ? events.find(e => 
    `${e.timestamp}-${e.action}` === selectedEventId
  ) : null;
  
  // 计算饼图数据（前5种操作）
  const pieData = Object.entries(stats.actionCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([action, count], index) => ({
      action,
      count,
      color: getActionColor(action),
      label: ACTION_LABELS[action] || action,
    }));
  
  const totalForPie = pieData.reduce((sum, item) => sum + item.count, 0);
  
  // 计算柱状图最大值
  const maxBarCount = Math.max(...stats.timeDistribution.map(d => d.count), 1);
  
  if (!isPanelOpen && !embedded) {
    // 浮动按钮
    return createPortal(
      <button
        onClick={togglePanel}
        className="fixed bottom-5 right-5 z-[9998] w-12 h-12 rounded-full bg-primary text-primary-foreground border-0 cursor-pointer shadow-float hover:shadow-dialog hover:scale-110 transition-all duration-200 flex items-center justify-center group"
        title="打开诊断面板"
      >
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
        </svg>
        {/* 事件计数徽章 */}
        {stats.totalEvents > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 rounded-full bg-error text-primary-foreground text-xs flex items-center justify-center px-1">
            {stats.totalEvents > 99 ? '99+' : stats.totalEvents}
          </span>
        )}
        <span className="absolute right-full mr-2 px-2 py-1 rounded bg-surface-container-high text-on-surface text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity">
          诊断数据 ({stats.totalEvents})
        </span>
      </button>,
      document.body
    );
  }
  
  const body = (
    <>
      {/* 遮罩层 */}
      {!embedded && (
        <div
          className="fixed inset-0 z-[9998] bg-on-surface/30 transition-opacity"
          onClick={() => setPanelOpen(false)}
        />
      )}

      {/* 面板主体 */}
      <div className={`${embedded ? 'h-full min-h-0 rounded-lg' : 'fixed top-0 right-0 z-[9999] w-[40%] min-w-[320px] max-w-[600px] h-full animate-slide-in-right'} bg-surface shadow-dialog flex flex-col`}>
        {/* 头部 */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-outline-variant bg-primary text-primary-foreground">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            诊断数据面板
          </h2>
          {!embedded && (
          <button
            onClick={() => setPanelOpen(false)}
            className="w-8 h-8 rounded-full hover:bg-primary-foreground/20 flex items-center justify-center transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          )}
        </div>
        
        {/* 标签页 */}
        <div className="flex border-b border-outline-variant bg-surface-container">
          {(['events', 'stats', 'results', 'feedback', 'tasks'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                activeTab === tab
                  ? 'text-primary border-b-2 border-primary bg-surface'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              {tab === 'events' && `事件流 (${events.length})`}
              {tab === 'stats' && '数据洞察'}
              {tab === 'results' && `诊断结果 (${diagnosisResults.length})`}
              {tab === 'feedback' && <><ThemedIcon name="analysis" emoji="🤖" size={13} className="inline-block align-[-2px] mr-1" />智能评语</>}
              {tab === 'tasks' && <><ThemedIcon name="target" emoji="🎯" size={13} className="inline-block align-[-2px] mr-1" />情景评价</>}
            </button>
          ))}
        </div>
        
        {/* 控制按钮 */}
        <div className="flex items-center gap-2 px-4 py-2 border-b border-outline-variant bg-surface-container">
          <button
            onClick={togglePause}
            className={`px-3 py-1.5 rounded text-sm font-medium transition-colors ${
              isPaused
                ? 'bg-warning/10 text-warning hover:bg-warning/20'
                : 'bg-success/10 text-success hover:bg-success/20'
            }`}
          >
            {isPaused ? '▶ 继续' : '⏸ 暂停'}
          </button>
          <button
            onClick={clearEvents}
            className="px-3 py-1.5 rounded bg-error/10 text-error text-sm font-medium hover:bg-error/20 transition-colors"
          >
            <ThemedIcon name="trash" emoji="🗑" size={13} className="inline-block align-[-2px] mr-1" />
            清空
          </button>
          <button
            onClick={exportData}
            className="px-3 py-1.5 rounded bg-primary-container text-primary text-sm font-medium hover:bg-primary/15 transition-colors"
          >
            <ThemedIcon name="box" emoji="📥" size={13} className="inline-block align-[-2px] mr-1" />
            导出
          </button>
          <button
            onClick={handleExportReport}
            disabled={exporting}
            className="px-3 py-1.5 rounded bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title="将行为埋点、评分与任务数据汇总为 JSON/CSV/图表并打包 ZIP 下载"
          >
            <ThemedIcon name="box" emoji="📦" size={13} className="inline-block align-[-2px] mr-1" />
            {exporting ? '生成中...' : '导出数据报告'}
          </button>
          <div className="ml-auto text-xs text-on-surface-variant">
            会话时长: {formatSessionDuration(stats.sessionStart)}
          </div>
        </div>
        
        {/* 内容区域 */}
        <div className="flex-1 overflow-auto">
          {activeTab === 'events' && (
            <div className="p-4">
              {events.length === 0 ? (
                <div className="text-center py-12 text-on-surface-variant">
                  <svg className="w-12 h-12 mx-auto mb-3 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                  </svg>
                  <p>暂无事件数据</p>
                  <p className="text-xs mt-1">操作 GIS 界面后数据将自动显示</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {events.map((event, index) => {
                    const eventId = `${event.timestamp}-${event.action}`;
                    const isSelected = selectedEventId === eventId;
                    const color = getActionColor(event.action);
                    
                    return (
                      <div
                        key={`${eventId}-${index}`}
                        onClick={() => selectEvent(isSelected ? null : eventId)}
                        className={`p-3 rounded-lg border cursor-pointer transition-all ${
                          isSelected
                            ? 'border-primary/40 bg-primary-container shadow-sm'
                            : 'border-outline-variant bg-surface hover:border-outline hover:shadow-sm'
                        }`}
                      >
                        {/* 事件摘要 */}
                        <div className="flex items-center gap-2">
                          <div
                            className="w-3 h-3 rounded-full flex-shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span className="font-medium text-on-surface flex-1 truncate">
                            {ACTION_LABELS[event.action] || event.action}
                          </span>
                          <span className="text-xs text-on-surface-variant">
                            {formatRelativeTime(event.timestamp)}
                          </span>
                        </div>
                        
                        {/* 简要参数 */}
                        <div className="mt-1.5 text-xs text-on-surface-variant pl-5">
                          <span className="bg-surface-container-high px-1.5 py-0.5 rounded">
                            {event.target}
                          </span>
                          {event.parameters && Object.keys(event.parameters).length > 0 && (
                            <span className="ml-2">
                              {Object.entries(event.parameters).slice(0, 2).map(([k, v]) => (
                                <span key={k} className="mr-2">
                                  {k}: {typeof v === 'object' ? '{...}' : String(v).slice(0, 20)}
                                </span>
                              ))}
                            </span>
                          )}
                        </div>
                        
                        {/* 展开的详情 */}
                        {isSelected && (
                          <div className="mt-3 p-3 bg-surface-container-high rounded-lg overflow-auto max-h-60">
                            <pre className="text-xs text-success font-mono whitespace-pre-wrap">
                              {JSON.stringify(event, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          
          {activeTab === 'stats' && (
            <div className="p-4 space-y-6">
              {/* 统计卡片 */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-4 rounded-lg bg-primary-container border border-outline-variant">
                  <div className="text-2xl font-bold text-primary">{stats.totalEvents}</div>
                  <div className="text-xs text-primary/70 mt-1">事件总数</div>
                </div>
                <div className="p-4 rounded-lg bg-success/10 border border-success/30">
                  <div className="text-2xl font-bold text-success">{stats.uniqueActions}</div>
                  <div className="text-xs text-success/70 mt-1">操作类型</div>
                </div>
                <div className="p-4 rounded-lg bg-secondary-container border border-outline-variant">
                  <div className="text-2xl font-bold text-secondary">{pieData.length}</div>
                  <div className="text-xs text-secondary/70 mt-1">常用操作</div>
                </div>
              </div>
              
              {/* 操作类型分布（饼图） */}
              <div className="p-4 rounded-lg border border-outline-variant bg-surface">
                <h3 className="font-medium text-on-surface mb-4">操作类型分布</h3>
                {pieData.length > 0 ? (
                  <div className="flex items-center gap-6">
                    {/* CSS 饼图 */}
                    <div
                      className="w-28 h-28 rounded-full flex-shrink-0"
                      style={{
                        background: `conic-gradient(${
                          pieData.reduce((acc, item, index) => {
                            const percent = (item.count / totalForPie) * 100;
                            const prevPercent = index > 0 
                              ? (pieData.slice(0, index).reduce((s, i) => s + (i.count / totalForPie) * 100, 0))
                              : 0;
                            return `${acc}${item.color} ${prevPercent}% ${prevPercent + percent}%${index < pieData.length - 1 ? ', ' : ''}`;
                          }, '')
                        })`,
                      }}
                    />
                    {/* 图例 */}
                    <div className="flex-1 space-y-2">
                      {pieData.map(item => (
                        <div key={item.action} className="flex items-center gap-2">
                          <div
                            className="w-3 h-3 rounded-full flex-shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="text-sm text-on-surface-variant flex-1 truncate">{item.label}</span>
                          <span className="text-sm font-medium text-on-surface">{item.count}</span>
                          <span className="text-xs text-on-surface-variant">
                            ({Math.round((item.count / totalForPie) * 100)}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-6 text-on-surface-variant">暂无数据</div>
                )}
              </div>
              
              {/* 时间分布（柱状图） */}
              <div className="p-4 rounded-lg border border-outline-variant bg-surface">
                <h3 className="font-medium text-on-surface mb-4">时间分布</h3>
                {stats.timeDistribution.length > 0 ? (
                  <div className="flex items-end gap-1 h-32">
                    {stats.timeDistribution.map((item, index) => (
                      <div key={index} className="flex-1 flex flex-col items-center">
                        <div
                          className="w-full bg-primary rounded-t transition-all hover:bg-primary/90"
                          style={{ height: `${(item.count / maxBarCount) * 100}%`, minHeight: item.count > 0 ? '4px' : '0' }}
                          title={`${item.time}: ${item.count}次`}
                        />
                        <span className="text-xs text-on-surface-variant mt-1 truncate">{item.time.split(':')[1]}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-6 text-on-surface-variant">暂无数据</div>
                )}
              </div>
            </div>
          )}
          
          {activeTab === 'results' && (
            <div className="p-4">
              {diagnosisResults.length === 0 ? (
                <div className="text-center py-12 text-on-surface-variant">
                  <svg className="w-12 h-12 mx-auto mb-3 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <p>暂无诊断结果</p>
                  <p className="text-xs mt-1">规则引擎触发后将显示结果</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {diagnosisResults.map((result, index) => (
                    <div
                      key={result.resultId || index}
                      className="p-3 rounded-lg border border-outline-variant bg-surface"
                    >
                      <div className="flex items-center gap-2">
                        <div className={`w-3 h-3 rounded-full ${result.scoreDelta >= 0 ? 'bg-success' : 'bg-error'}`} />
                        <span className="font-medium text-on-surface">{result.ruleName}</span>
                        <span className="ml-auto text-sm font-medium">
                          {result.scoreDelta >= 0 ? '+' : ''}{result.scoreDelta.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1.5 text-xs text-on-surface-variant pl-5">
                        <span className="bg-surface-container-high px-1.5 py-0.5 rounded mr-2">{result.ruleId}</span>
                        {result.tags?.slice(0, 3).map((tag: string) => (
                          <span key={tag} className="bg-primary-container text-primary px-1.5 py-0.5 rounded mr-1">
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          
          {activeTab === 'feedback' && (
            <DiagnosisAiTab events={events} diagnosisResults={diagnosisResults} />
          )}

          {/* 任务数据 Tab */}
          {activeTab === 'tasks' && (() => {
            const historiesMap = taskManager.getAllHistories();
            const activeState = taskManager.getActiveSubTask();
            const allTaskSets = getAllTaskSets();
            const taskSetIconMap: Record<string, { name: FlatIconName; emoji: string }> = {
              'taskset-dem': { name: 'mountain', emoji: '🗻' },
              'taskset-precip': { name: 'rain', emoji: '🌧️' },
            };

            // 收集所有子任务的历史记录
            const subTaskEntries: {
              defId: string;
              name: string;
              taskSetName: string;
              taskSetId: string;
              records: import('../types/task').SubTaskRecord[];
            }[] = [];

            for (const ts of allTaskSets) {
              for (const st of ts.subTasks) {
                const history = historiesMap.get(st.id);
                subTaskEntries.push({
                  defId: st.id,
                  name: st.name,
                  taskSetName: ts.name,
                  taskSetId: ts.id,
                  records: history?.records || [],
                });
              }
            }

            const completedCount = subTaskEntries.filter(e => e.records.length > 0).length;
            const totalCount = subTaskEntries.length;

            return (
              <div className="space-y-6">
                {/* 总览卡片 */}
                <div className="grid grid-cols-3 gap-4">
                  <div className="bg-success/10 rounded-lg p-4 border border-success/30">
                    <div className="text-2xl font-bold text-success">{completedCount}</div>
                    <div className="text-sm text-success">已完成</div>
                  </div>
                  <div className="bg-warning/10 rounded-lg p-4 border border-warning/30">
                    <div className="text-2xl font-bold text-warning">{activeState ? 1 : 0}</div>
                    <div className="text-sm text-warning">进行中</div>
                  </div>
                  <div className="bg-surface-container rounded-lg p-4 border border-outline-variant">
                    <div className="text-2xl font-bold text-on-surface">{totalCount - completedCount}</div>
                    <div className="text-sm text-on-surface-variant">未完成</div>
                  </div>
                </div>

                {/* 情景评价（山核桃三段评分 + 天目山原样评价） */}
                <div>
                  <CaseScenarioEvaluation />
                  {/* 内嵌于虚拟实验平台且握手成功后，才出现「导出到平板」 */}
                  <TabletExportButton
                    kind="evaluation"
                    containerClassName="relative mt-2 flex items-center justify-end gap-2"
                  />
                </div>

                {/* 活跃任务 */}
                {activeState && (() => {
                  const def = getSubTaskDefinition(activeState.definitionId);
                  if (!def) return null;
                  const ts = allTaskSets.find(t => t.id === def.taskSetId);
                  const progress = activeState.sequentialProgress;
                  const completedSteps = progress.steps.filter(s => s.status === 'completed').length;
                  const totalSteps = progress.steps.length;
                  const elapsed = Date.now() - activeState.startedAt;
                  return (
                    <div className="bg-warning/10 border border-warning/30 rounded-lg p-4">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="font-semibold text-warning">
                          ⏳ 进行中：{def.name}
                        </h3>
                        <span className="text-xs text-warning">{ts?.name}</span>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-warning">
                        <span>进度：{completedSteps}/{totalSteps}</span>
                        <span>耗时：{formatDuration(elapsed)}</span>
                      </div>
                      <div className="mt-2 w-full bg-warning/20 rounded-full h-2">
                        <div
                          className="bg-warning h-2 rounded-full transition-all"
                          style={{ width: `${totalSteps > 0 ? (completedSteps / totalSteps) * 100 : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* 按任务集分组 */}
                {allTaskSets.map(ts => {
                  const entries = subTaskEntries.filter(e => e.taskSetId === ts.id);
                  const icon = taskSetIconMap[ts.id] ?? { name: 'task' as const, emoji: '📋' };
                  return (
                    <div key={ts.id} className="border border-outline-variant rounded-lg overflow-hidden">
                      <div className="bg-surface-container px-4 py-3 border-b border-outline-variant">
                        <h3 className="font-semibold text-on-surface">
                          <ThemedIcon name={icon.name} emoji={icon.emoji} size={14} className="inline-block align-[-2px] mr-1" />
                          {ts.name}
                        </h3>
                      </div>
                      <div className="divide-y divide-outline-variant">
                        {entries.map(entry => {
                          const latestRecord = entry.records.length > 0 ? entry.records[entry.records.length - 1] : null;
                          const isCompleted = entry.records.length > 0;
                          const score = latestRecord?.score;
                          return (
                            <div key={entry.defId} className="px-4 py-3">
                              <div className="flex items-center justify-between mb-1">
                                <span className={`text-sm font-medium ${isCompleted ? 'text-success' : 'text-on-surface-variant'}`}>
                                  <ThemedIcon
                            name={isCompleted ? 'check' : 'square'}
                            emoji={isCompleted ? '✅' : '⬜'}
                            size={12}
                            className="inline-block align-[-1px] mr-1"
                          />
                          {entry.name}
                                </span>
                                {isCompleted && score && (
                                  <span className={`text-sm font-bold ${score.total >= 80 ? 'text-success' : score.total >= 60 ? 'text-warning' : 'text-error'}`}>
                                    {score.total}分
                                  </span>
                                )}
                              </div>
                              {isCompleted && latestRecord && (
                                <div className="text-xs text-on-surface-variant space-y-1 mt-1">
                                  <div className="flex items-center gap-4">
                                    <span>耗时：{formatDuration(latestRecord.totalDuration)}</span>
                                    <span>完成 {score?.details?.completedSteps || 0}/{score?.details?.totalSteps || 0} 步</span>
                                    {entry.records.length > 1 && <span>第{entry.records.length}次完成</span>}
                                  </div>
                                  {score && (
                                    <div className="flex items-center gap-3 text-on-surface-variant">
                                      <span>顺序{score.sequential}/60</span>
                                      <span>自由{score.free}/20</span>
                                      <span>效率{score.efficiency}/8</span>
                                      <span>重复{score.repeat}/6</span>
                                      <span>功能{score.featureUsage}/6</span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* 历史完成记录 */}
                {(() => {
                  const allRecords: { record: import('../types/task').SubTaskRecord; defId: string }[] = [];
                  for (const [defId, history] of historiesMap.entries()) {
                    for (const record of history.records) {
                      allRecords.push({ record, defId });
                    }
                  }
                  if (allRecords.length === 0) return null;
                  return (
                    <div className="border border-outline-variant rounded-lg overflow-hidden">
                      <div className="px-4 py-2 bg-surface-container border-b border-outline-variant">
                        <span className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
                    <ThemedIcon name="list" emoji="📜" size={13} />
                    完成记录
                  </span>
                      </div>
                      <div className="p-3 space-y-2 max-h-48 overflow-y-auto">
                        {allRecords
                          .sort((a, b) => b.record.completedAt - a.record.completedAt)
                          .map(({ record, defId }, idx) => {
                            const def = getSubTaskDefinition(defId);
                            return (
                              <div key={idx} className="flex items-center justify-between p-2 rounded bg-surface-container text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="text-success"><ThemedIcon name="check" emoji="✅" size={12} /></span>
                                  <span className="text-on-surface">{def?.name || defId}</span>
                                </div>
                                <div className="flex items-center gap-3 text-on-surface-variant">
                                  {record.score && (
                                    <span className={`font-semibold ${record.score.total >= 80 ? 'text-success' : 'text-warning'}`}>
                                      {record.score.total}分
                                    </span>
                                  )}
                                  <span>{new Date(record.completedAt).toLocaleTimeString()}</span>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}
        </div>
        
        {/* 底部状态栏 */}
        <div className="px-4 py-2 border-t border-outline-variant bg-surface-container text-xs text-on-surface-variant flex items-center justify-between">
          <span>
            显示最近 {events.length}/{stats.totalEvents} 条事件
          </span>
          <span>
            {isPaused ? '⏸ 已暂停' : '● 实时更新'}
          </span>
        </div>
      </div>

      {/* 动画样式 */}
      {!embedded && <style>{`
        @keyframes slide-in-right {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
        .animate-slide-in-right {
          animation: slide-in-right 0.2s ease-out;
        }
      `}</style>}
    </>
  );

  if (embedded) return body;

  return createPortal(body, document.body);
}

export default SimpleDiagnosisPanel;
