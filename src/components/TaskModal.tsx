/**
 * TaskModal — 教学任务悬浮窗
 *
 * 功能：
 * - 可拖拽、可缩放、可最小化的悬浮窗
 * - 不锁定页面，不影响其他操作
 * - 展示任务集及其子任务
 * - 查看历史完成记录
 * - 启动子任务（含冲突检测提示）
 * - 实时展示活跃子任务进度
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Z } from '../utils/zLayers';
import { taskManager } from '../utils/taskManager';
import { ThemedIcon } from '../ui/FlatIcon';
import { getAllTaskSets } from '../utils/taskDefinitions';
import type { SubTaskDefinition, SubTaskState, SubTaskHistory } from '../types/task';
import type { TaskSet } from '../types/task';

// ============================================================================
// 子组件：单个子任务卡片
// ============================================================================

function SubTaskCard({
  def,
  history,
  activeState,
  isActive,
  onStart,
}: {
  def: SubTaskDefinition;
  history: SubTaskHistory | undefined;
  activeState: SubTaskState | null;
  isActive: boolean;
  onStart: (id: string) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const records = history?.records || [];
  const latestRecord = records.length > 0 ? records[records.length - 1] : null;

  const activeProgress = isActive && activeState
    ? getActiveProgress(def, activeState)
    : null;

  return (
    <div
      className={`rounded-lg border p-2.5 transition-colors ${
        isActive
          ? 'border-primary bg-primary-container'
          : latestRecord
          ? 'border-success/40 bg-success/10'
          : 'border-outline-variant bg-surface-container'
      }`}
    >
      {/* 标题行 */}
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5">
          <span className={`text-sm ${isActive ? 'text-primary' : latestRecord ? 'text-success' : 'text-on-surface-variant'}`}>
            <ThemedIcon
              name={isActive ? 'dot' : latestRecord ? 'check' : 'square'}
              emoji={isActive ? '🔵' : latestRecord ? '✅' : '⚪'}
              size={12}
            />
          </span>
          <span className="text-xs font-medium text-on-surface">{def.name}</span>
          <span className="text-[10px] px-1 py-0.5 rounded bg-surface-container-high text-on-surface-variant">
            {def.type === 'sequential' ? '顺序' : '自由'}
          </span>
        </div>
        {!isActive && (
          <button
            onClick={() => onStart(def.id)}
            className="px-2 py-0.5 text-[11px] bg-primary hover:bg-primary/90 text-primary-foreground rounded transition-colors"
          >
            开始
          </button>
        )}
      </div>

      {/* 描述 */}
      <p className="text-[11px] text-on-surface-variant mb-1.5">{def.description}</p>

      {/* 活跃进度条 */}
      {activeProgress && (
        <div className="mb-1.5">
          {/* 自由任务清单 */}
          {def.type === 'free' && def.freeTasks && def.freeTasks.length > 0 && (
            <div className="space-y-1 mb-1.5">
              {def.freeTasks.map((freeTask, i) => {
                const fp = activeState?.freeProgress?.find(p => p.taskName === freeTask.name);
                const isCompleted = fp ? fp.completedCount >= fp.requiredCount : false;
                return (
                  <div key={i} className="flex items-center gap-1.5 text-[11px]">
                    <span className={isCompleted ? 'text-success' : 'text-on-surface-variant'}>
                      <ThemedIcon name={isCompleted ? 'check' : 'square'} emoji={isCompleted ? '✅' : '⬜'} size={12} />
                    </span>
                    <span className={isCompleted ? 'text-success line-through' : 'text-on-surface-variant'}>
                      {freeTask.name}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {/* 进度条 */}
          <div className="flex items-center justify-between text-[10px] text-on-surface-variant mb-0.5">
            <span>{def.type === 'free' ? '已完成任务' : '步骤'} {activeProgress.current}/{activeProgress.total}</span>
            <span className="text-error">{activeProgress.currentName}</span>
          </div>
          <div className="w-full bg-surface-container-high rounded-full h-1">
            <div
              className="bg-primary h-1 rounded-full transition-all duration-300"
              style={{ width: `${activeProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* 历史记录 */}
      {records.length > 0 && (
        <div>
          <button
            onClick={() => setShowHistory(!showHistory)}
            className="text-[10px] text-on-surface-variant hover:text-on-surface transition-colors"
          >
            {showHistory ? '▲ 收起' : `▼ 历史（${records.length} 次）`}
          </button>
          {showHistory && (
            <div className="mt-1.5 space-y-1">
              {records.map((record, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between text-[10px] bg-surface-container-high rounded px-2 py-1"
                >
                  <span className="text-on-surface-variant">第 {record.attemptNumber} 次</span>
                  <span className="text-warning font-medium">{record.score.total} 分</span>
                  <span className="text-on-surface-variant">{formatDuration(record.totalDuration)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 最新评分摘要 */}
      {latestRecord && !isActive && (
        <div className="mt-1.5 flex items-center gap-2 text-[10px]">
          <span className="text-warning font-medium">
            第 {latestRecord.attemptNumber} 次：{latestRecord.score.total} 分
          </span>
          <span className="text-on-surface-variant">{formatDuration(latestRecord.totalDuration)}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 辅助函数
// ============================================================================

function getActiveProgress(def: SubTaskDefinition, state: SubTaskState) {
  if (def.type === 'sequential') {
    const steps = state.sequentialProgress.steps;
    const completed = steps.filter(s => s.status === 'completed').length;
    const nextPending = steps.find(s => s.status === 'pending'); // 下一个待完成的步骤
    return {
      current: completed,                    // ✅ 改为已完成数量
      total: steps.length,
      currentName: nextPending?.name || '',  // 下一个步骤名称
      percent: Math.round((completed / steps.length) * 100),
    };
  }
  if (def.type === 'free') {
    const total = state.freeProgress.reduce((s, fp) => s + fp.requiredCount, 0);
    const completed = state.freeProgress.reduce((s, fp) => s + fp.completedCount, 0);
    return {
      current: completed,
      total,
      currentName: '',
      percent: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }
  return null;
}

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}秒`;
  const min = Math.floor(sec / 60);
  const remainSec = sec % 60;
  return `${min}分${remainSec}秒`;
}

// ============================================================================
// 主组件
// ============================================================================

export default function TaskModal({ onClose }: { onClose: () => void }) {
  const taskSets = getAllTaskSets();
  const [activeState, setActiveState] = useState<SubTaskState | null>(null);
  const [histories, setHistories] = useState<Map<string, SubTaskHistory>>(new Map());
  const [conflictModal, setConflictModal] = useState<{
    definitionId: string;
    activeName: string;
  } | null>(null);

  // 悬浮窗状态
  const [position, setPosition] = useState({ x: 80, y: 80 });
  const [size, setSize] = useState({ width: 380, height: 500 });
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const sizeStartRef = useRef({ width: 0, height: 0, x: 0, y: 0 });

  // 订阅 taskManager 变更
  useEffect(() => {
    const unsubscribe = taskManager.on(() => {
      setActiveState(taskManager.getActiveSubTask());
      setHistories(taskManager.getAllHistories());
    });

    setActiveState(taskManager.getActiveSubTask());
    setHistories(taskManager.getAllHistories());

    return unsubscribe;
  }, []);

  // 启动子任务
  const handleStart = useCallback((definitionId: string) => {
    const result = taskManager.startSubTask(definitionId);
    if (result?.conflict) {
      setConflictModal({
        definitionId,
        activeName: result.activeName,
      });
    }
  }, []);

  // 确认切换
  const handleConfirmSwitch = useCallback(() => {
    if (!conflictModal) return;
    taskManager.abortSubTask();
    taskManager.startSubTask(conflictModal.definitionId);
    setConflictModal(null);
  }, [conflictModal]);

  // 拖拽逻辑
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX - position.x, y: e.clientY - position.y };
  };

  // 缩放逻辑
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    sizeStartRef.current = {
      width: size.width,
      height: size.height,
      x: e.clientX,
      y: e.clientY,
    };
  };

  // 全局鼠标移动监听
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging) {
        setPosition({
          x: e.clientX - dragStartRef.current.x,
          y: e.clientY - dragStartRef.current.y,
        });
      }
      if (isResizing) {
        const newWidth = Math.max(300, sizeStartRef.current.width + (e.clientX - sizeStartRef.current.x));
        const newHeight = Math.max(350, sizeStartRef.current.height + (e.clientY - sizeStartRef.current.y));
        setSize({ width: newWidth, height: newHeight });
      }
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      setIsResizing(false);
    };

    if (isDragging || isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, isResizing]);

  return (
    <>
      {/* 悬浮窗容器 - pointer-events-none 让空白区域不阻挡操作 */}
      <div className="fixed inset-0 pointer-events-none" style={{ zIndex: Z.MODAL }}>
        {/* 最小化条 */}
        {isMinimized ? (
          <div
            className="pointer-events-auto bg-surface border border-outline-variant rounded-lg shadow-dialog flex items-center gap-2 px-3 py-1.5"
            style={{
              position: 'absolute',
              left: position.x,
              top: position.y,
            }}
          >
            <ThemedIcon name="task" emoji="📋" size={14} />
            <span className="text-xs text-on-surface">教学任务</span>
            {activeState && (
              <span className="text-[10px] text-primary">
                ● {taskManager.getDefinition(activeState.definitionId)?.name || '进行中'}
              </span>
            )}
            <button
              onClick={() => setIsMinimized(false)}
              className="text-on-surface-variant hover:text-on-surface text-xs ml-1"
            >
              □
            </button>
          </div>
        ) : (
          <div
            className="pointer-events-auto bg-surface border border-outline-variant rounded-lg shadow-dialog flex flex-col overflow-hidden"
            style={{
              position: 'absolute',
              left: position.x,
              top: position.y,
              width: size.width,
              height: size.height,
              cursor: isDragging ? 'grabbing' : 'default',
            }}
          >
            {/* 标题栏 - 可拖拽 */}
            <div
              className="bg-surface-container px-3 py-2 flex items-center justify-between cursor-grab active:cursor-grabbing border-b border-outline-variant shrink-0"
              onMouseDown={handleMouseDown}
            >
              <div className="flex items-center gap-2">
                <ThemedIcon name="task" emoji="📋" size={14} />
                <h3 className="text-on-surface font-semibold text-xs">教学任务</h3>
                {activeState && (
                  <span className="text-[10px] text-primary bg-primary-container px-1.5 py-0.5 rounded">
                    ● 进行中
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setIsMinimized(true)}
                  className="text-on-surface-variant hover:text-on-surface text-sm px-1 transition-colors"
                  title="最小化"
                >
                  _
                </button>
                <button
                  onClick={onClose}
                  className="text-on-surface-variant hover:text-error text-sm px-1 transition-colors"
                  title="关闭"
                >
                  ×
                </button>
              </div>
            </div>

            {/* 活跃任务状态 */}
            {activeState && (
              <div className="px-3 py-2 border-b border-outline-variant bg-primary-container shrink-0">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-primary"><ThemedIcon name="dot" emoji="🔵" size={12} /></span>
                    <span className="text-on-surface">
                      {taskManager.getDefinition(activeState.definitionId)?.name || '未知任务'}
                    </span>
                  </div>
                  <button
                    onClick={() => taskManager.abortSubTask()}
                    className="text-[10px] text-error hover:text-error/80 transition-colors"
                  >
                    放弃
                  </button>
                </div>
              </div>
            )}

            {/* 任务集列表 */}
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {taskSets.map((taskSet: TaskSet) => (
                <div key={taskSet.id}>
                  <h3 className="text-[11px] font-semibold text-on-surface mb-2 flex items-center gap-1.5">
                    <span className="text-on-surface-variant">
                      <ThemedIcon name={taskSet.type === 'sequential' ? 'list' : 'zoom'} emoji={taskSet.type === 'sequential' ? '📝' : '🔍'} size={13} />
                    </span>
                    {taskSet.name}
                  </h3>

                  <div className="space-y-1.5">
                    {taskSet.subTasks.map((subTask: SubTaskDefinition) => {
                      const isActive = activeState?.definitionId === subTask.id;
                      const history = histories.get(subTask.id);

                      return (
                        <SubTaskCard
                          key={subTask.id}
                          def={subTask}
                          history={history}
                          activeState={activeState}
                          isActive={isActive}
                          onStart={handleStart}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* 底部提示 */}
            <div className="px-3 py-1.5 border-t border-outline-variant text-[10px] text-on-surface-variant text-center shrink-0">
              悬浮窗 · 可拖拽/缩放/最小化
            </div>

            {/* 右下角缩放手柄 */}
            <div
              className="absolute bottom-0 right-0 w-4 h-4 cursor-se-resize"
              onMouseDown={handleResizeMouseDown}
            >
              <svg className="w-full h-full text-on-surface-variant" viewBox="0 0 16 16">
                <path d="M10 16h2v-2h-2v2zm0-4h2v-2h-2v2zm4 4h2v-2h-2v2zm0-4h2v-2h-2v2zm0-4h2v-2h-2v2z" fill="currentColor" />
              </svg>
            </div>
          </div>
        )}
      </div>

      {/* 冲突确认弹窗 */}
      {conflictModal && (
        <div className="fixed inset-0 bg-on-surface/55 flex items-center justify-center" style={{ zIndex: Z.MODAL }}>
          <div className="bg-surface border border-outline-variant rounded-xl p-6 w-[380px] shadow-dialog">
            <h3 className="text-base font-semibold text-on-surface mb-3 flex items-center gap-1.5">
              <ThemedIcon name="warning" emoji="⚠️" size={15} />
              切换任务确认
            </h3>
            <p className="text-sm text-on-surface-variant mb-2">
              当前正在进行「{conflictModal.activeName}」，尚未完成。
            </p>
            <p className="text-sm text-error mb-5">
              开启新任务会清空当前任务的进度，是否继续？
            </p>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setConflictModal(null)}
                className="px-4 py-2 text-sm bg-surface-container-high hover:bg-surface-container-highest text-on-surface rounded transition-colors"
              >
                取消
              </button>
              <button
                onClick={handleConfirmSwitch}
                className="px-4 py-2 text-sm bg-error hover:bg-error/90 text-primary-foreground rounded transition-colors"
              >
                确认清空并开始
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
