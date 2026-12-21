/**
 * 任务管理器（单例）
 *
 * 核心职责：
 * 1. 加载预设任务定义
 * 2. 管理活跃子任务状态（启动/切换/放弃）
 * 3. 监听 diagnosisBus 事件，匹配任务触发条件
 * 4. 计算子任务评分
 * 5. 持久化历史记录到 localStorage
 * 6. 通知 UI 状态变更
 */

import type {
  SubTaskDefinition,
  SubTaskState,
  SubTaskHistory,
  SubTaskRecord,
  SubTaskScore,
  SubTaskScoreDetails,
  TaskManagerListener,
  TaskManagerEvent,
} from '../types/task';
import type { DiagnoseEvent } from '../types/diagnosis';
import type { DiagnosisResult } from '../types/ruleEngine';
import { diagnosisBus } from './diagnosisEventBus';
import { getSubTaskDefinition, getAllSubTaskDefinitions } from './taskDefinitions';

// ============================================================================
// localStorage 键名
// ============================================================================

const STORAGE_KEY_HISTORIES = 'gis_task_histories';
const STORAGE_KEY_ACTIVE = 'gis_task_active_state';

// ============================================================================
// 工具函数
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ============================================================================
// TaskManager
// ============================================================================

export class TaskManager {
  private static instance: TaskManager;

  /** 所有子任务定义（从预设加载） */
  private definitions: Map<string, SubTaskDefinition> = new Map();

  /** 当前活跃的子任务状态 */
  private activeState: SubTaskState | null = null;

  /** 所有子任务的历史记录 */
  private histories: Map<string, SubTaskHistory> = new Map();

  /** 变更监听器 */
  private listeners: Set<TaskManagerListener> = new Set();

  /** diagnosisBus 取消监听函数 */
  private unsubscribeDiagnosis: (() => void) | null = null;

  /** diagnosisBus 诊断结果取消监听函数 */
  private unsubscribeResults: (() => void) | null = null;

  /** 当前子任务期间收集的诊断结果 */
  private currentDiagnosisResults: DiagnosisResult[] = [];

  /** 额外功能跟踪取消函数 */
  private extraFeatureUnsubscribe: (() => void) | null = null;

  /** 缓冲最近的事件（用于任务启动时重放） */
  private recentEvents: DiagnoseEvent[] = [];
  private readonly MAX_BUFFERED_EVENTS = 50;

  private constructor() {
    this.loadDefinitions();
    // 不再从 localStorage 恢复，确保刷新后全部重置
    this.clearStorage();
    this.subscribeToDiagnosis();
  }

  static getInstance(): TaskManager {
    if (!TaskManager.instance) {
      TaskManager.instance = new TaskManager();
    }
    return TaskManager.instance;
  }

  // ========================================================================
  // 初始化
  // ========================================================================

  private loadDefinitions(): void {
    const all = getAllSubTaskDefinitions();
    for (const def of all) {
      this.definitions.set(def.id, def);
    }
  }

  private clearStorage(): void {
    try {
      localStorage.removeItem(STORAGE_KEY_HISTORIES);
      localStorage.removeItem(STORAGE_KEY_ACTIVE);
    } catch {
      // 静默处理
    }
  }

  private subscribeToDiagnosis(): void {
    // 缓冲所有诊断事件（用于任务启动时重放）
    this.unsubscribeDiagnosis = diagnosisBus.on((event: DiagnoseEvent) => {
      // 缓冲事件
      this.recentEvents.push(event);
      if (this.recentEvents.length > this.MAX_BUFFERED_EVENTS) {
        this.recentEvents.shift();
      }
      this.handleDiagnosisEvent(event);
    });

    // 监听诊断结果
    this.unsubscribeResults = diagnosisBus.addResultListener((result: DiagnosisResult) => {
      if (this.activeState) {
        this.currentDiagnosisResults.push(result);
      }
    });
  }

  // ========================================================================
  // 事件处理
  // ========================================================================

  private handleDiagnosisEvent(event: DiagnoseEvent): void {
    if (!this.activeState) return;

    const def = this.definitions.get(this.activeState.definitionId);
    if (!def) return;

    if (def.type === 'sequential') {
      this.handleSequentialEvent(event, def);
    } else {
      this.handleFreeEvent(event, def);
    }
  }

  private handleSequentialEvent(event: DiagnoseEvent, def: SubTaskDefinition): void {
    if (!this.activeState) return;

    const progress = this.activeState.sequentialProgress;
    const currentStep = progress.steps.find(
      s => s.order === progress.currentStep && s.status === 'pending'
    );
    if (!currentStep) return;

    const taskDef = def.sequentialTasks.find(t => t.order === currentStep.order);
    if (!taskDef) return;

    // 检查 action 是否匹配
    if (event.action !== taskDef.triggerAction) return;

    // 检查额外参数匹配
    if (taskDef.triggerParams) {
      for (const [key, value] of Object.entries(taskDef.triggerParams)) {
        if (event.parameters[key] !== value) return;
      }
    }

    // 标记步骤完成
    const now = Date.now();
    currentStep.status = 'completed';
    currentStep.completedAt = now;
    currentStep.duration = now - (currentStep.startedAt || this.activeState.startedAt);

    // 检查是否所有步骤完成
    const allCompleted = progress.steps.every(s => s.status === 'completed');

    if (allCompleted) {
      this.completeSubTask();
    } else {
      // 解锁下一步
      const nextStep = progress.steps.find(s => s.status === 'locked');
      if (nextStep) {
        nextStep.status = 'pending';
        nextStep.startedAt = now;
        progress.currentStep = nextStep.order;
      }
    }

    this.notifyListeners('step-completed');
  }

  private handleFreeEvent(event: DiagnoseEvent, def: SubTaskDefinition): void {
    if (!this.activeState) return;

    let changed = false;

    for (const freeProgress of this.activeState.freeProgress) {
      const taskDef = def.freeTasks.find(t => t.name === freeProgress.taskName);
      if (!taskDef) continue;

      if (event.action !== taskDef.triggerAction) continue;

      if (taskDef.triggerParams) {
        let match = true;
        for (const [key, value] of Object.entries(taskDef.triggerParams)) {
          if (event.parameters[key] !== value) match = false;
        }
        if (!match) continue;
      }

      if (freeProgress.completedCount < freeProgress.requiredCount) {
        freeProgress.completedCount++;
        changed = true;
      }
    }

    if (!changed) return;

    // 检查是否全部完成
    const allCompleted = this.activeState.freeProgress.every(
      fp => fp.completedCount >= fp.requiredCount
    );

    if (allCompleted) {
      this.completeSubTask();
    }

    this.notifyListeners('step-completed');
  }

  // ========================================================================
  // 子任务生命周期
  // ========================================================================

  /**
   * 启动子任务
   * @returns 如果有活跃子任务且未完成，返回冲突信息；否则返回 null 表示成功
   */
  startSubTask(definitionId: string): { conflict: true; activeName: string } | null {
    const def = this.definitions.get(definitionId);
    if (!def) return null;

    // 检查是否有活跃子任务
    if (this.activeState) {
      const activeDef = this.definitions.get(this.activeState.definitionId);
      const activeName = activeDef?.name || '未知任务';

      // 检查活跃子任务是否已完成
      if (activeDef?.type === 'sequential') {
        const allCompleted = this.activeState.sequentialProgress.steps.every(
          s => s.status === 'completed'
        );
        if (!allCompleted) {
          return { conflict: true, activeName };
        }
      } else {
        const allCompleted = this.activeState.freeProgress.every(
          fp => fp.completedCount >= fp.requiredCount
        );
        if (!allCompleted) {
          return { conflict: true, activeName };
        }
      }

      // 已完成，保存诊断数据后切换
      this.finalizeActiveSubTask();
    }

    // 创建新状态
    const now = Date.now();
    const state: SubTaskState = {
      definitionId,
      status: 'active',
      sequentialProgress: {
        currentStep: 1,
        steps: def.sequentialTasks.map((t, i) => ({
          order: t.order,
          name: t.name,
          status: (i === 0 ? 'pending' : 'locked') as 'pending' | 'locked',
          startedAt: i === 0 ? now : undefined,
        })),
      },
      freeProgress: def.freeTasks.map(t => ({
        taskName: t.name,
        completedCount: 0,
        requiredCount: t.requiredCount || 1,
      })),
      startedAt: now,
      extraFeatureUses: 0,
    };

    this.activeState = state;
    this.currentDiagnosisResults = [];

    // 先标记任务开始（通知 + 诊断事件），再重放历史事件，避免"完成先于开始"的通知颠倒
    this.notifyListeners('subtask-started', { definitionId });

    diagnosisBus.emit({
      projectId: 'task-system',
      action: 'TASK_START',
      target: `subtask_${definitionId}`,
      parameters: {
        subtaskId: definitionId,
        subtaskName: def.name,
        taskType: def.type,
      },
      metadata: { source: 'user' },
    });

    // 重放缓冲的事件（任务启动前可能已经触发过匹配事件）
    this.replayBufferedEvents(def);

    // 统计关联功能的额外使用次数
    this.trackExtraFeatureUses(def);

    return null;
  }

  /**
   * 重放缓冲的事件，用于匹配任务启动前已触发的条件
   */
  private replayBufferedEvents(def: SubTaskDefinition): void {
    if (this.recentEvents.length === 0) return;
    const events = [...this.recentEvents];
    for (const event of events) {
      this.handleDiagnosisEvent(event);
    }
  }

  /**
   * 放弃当前子任务（清空进度，不保存）
   */
  abortSubTask(): void {
    if (!this.activeState) return;

    const definitionId = this.activeState.definitionId;
    diagnosisBus.emit({
      projectId: 'task-system',
      action: 'TASK_END',
      target: `subtask_${definitionId}`,
      parameters: {
        subtaskId: definitionId,
        reason: 'user_abort',
        success: false,
      },
      metadata: { source: 'user' },
    });
    this.activeState = null;
    this.currentDiagnosisResults = [];
    this.stopExtraFeatureTracking();

    this.notifyListeners('subtask-aborted', { definitionId });
  }

  /**
   * 完成子任务（内部调用）
   */
  private completeSubTask(): void {
    if (!this.activeState) return;

    const now = Date.now();
    const def = this.definitions.get(this.activeState.definitionId);
    if (!def) return;

    const score = this.calculateScore(def);

    let history = this.histories.get(def.id);
    if (!history) {
      history = { definitionId: def.id, records: [] };
      this.histories.set(def.id, history);
    }

    const record: SubTaskRecord = {
      attemptNumber: history.records.length + 1,
      completedAt: now,
      totalDuration: now - this.activeState.startedAt,
      score,
      diagnosisData: [...this.currentDiagnosisResults],
    };

    history.records.push(record);

    // 通过 diagnosisBus 发送任务完成事件
    diagnosisBus.emit({
      projectId: 'task-system',
      action: 'TASK_STEP_COMPLETE',
      target: `subtask_${def.id}`,
      parameters: {
        subtaskId: def.id,
        subtaskName: def.name,
        attemptNumber: record.attemptNumber,
        score: score.total,
        duration: record.totalDuration,
      },
    });

    this.activeState = null;
    this.currentDiagnosisResults = [];
    this.stopExtraFeatureTracking();

    this.notifyListeners('subtask-completed', { definitionId: def.id, score });
  }

  /**
   * 保存活跃子任务的诊断数据（切换任务时调用）
   */
  private finalizeActiveSubTask(): void {
    if (!this.activeState) return;

    const def = this.definitions.get(this.activeState.definitionId);
    if (!def) return;

    const score = this.calculateScore(def);

    let history = this.histories.get(def.id);
    if (!history) {
      history = { definitionId: def.id, records: [] };
      this.histories.set(def.id, history);
    }

    const record: SubTaskRecord = {
      attemptNumber: history.records.length + 1,
      completedAt: Date.now(),
      totalDuration: Date.now() - this.activeState.startedAt,
      score,
      diagnosisData: [...this.currentDiagnosisResults],
    };

    history.records.push(record);

    this.activeState = null;
    this.currentDiagnosisResults = [];
    this.stopExtraFeatureTracking();

    this.notifyListeners('subtask-completed', { definitionId: def.id, score });
  }

  // ========================================================================
  // 额外功能使用跟踪
  // ========================================================================

  private trackExtraFeatureUses(def: SubTaskDefinition): void {
    // 先停止旧的额外功能追踪，避免多次启动任务时监听器泄漏
    this.stopExtraFeatureTracking();
    if (def.associatedFeatures.length === 0) return;

    this.extraFeatureUnsubscribe = diagnosisBus.on((event: DiagnoseEvent) => {
      if (!this.activeState) return;
      if (this.activeState.definitionId !== def.id) return;

      if (def.associatedFeatures.includes(event.action)) {
        const isTaskTrigger = this.isTaskTriggerAction(def, event.action);
        if (!isTaskTrigger) {
          this.activeState.extraFeatureUses++;
        }
      }
    });
  }

  private isTaskTriggerAction(def: SubTaskDefinition, action: string): boolean {
    if (def.type === 'sequential') {
      return def.sequentialTasks.some(t => t.triggerAction === action);
    }
    return def.freeTasks.some(t => t.triggerAction === action);
  }

  private stopExtraFeatureTracking(): void {
    if (this.extraFeatureUnsubscribe) {
      this.extraFeatureUnsubscribe();
      this.extraFeatureUnsubscribe = null;
    }
  }

  // ========================================================================
  // 评分计算
  // ========================================================================

  private calculateScore(def: SubTaskDefinition): SubTaskScore {
    if (!this.activeState) {
      return this.zeroScore();
    }

    const duration = Date.now() - this.activeState.startedAt;
    const durationSec = duration / 1000;

    // 顺序任务得分（0-60，无自由任务时 0-80）
    let sequentialScore = 0;
    let completedSteps = 0;
    let totalSteps = 0;
    if (def.type === 'sequential' && def.sequentialTasks.length > 0) {
      totalSteps = def.sequentialTasks.length;
      completedSteps = this.activeState.sequentialProgress.steps.filter(
        s => s.status === 'completed'
      ).length;
      const maxSequential = def.freeTasks.length === 0 ? 80 : 60;
      sequentialScore = (completedSteps / totalSteps) * maxSequential;
    }

    // 自由任务得分（0-20）
    let freeScore = 0;
    let completedFree = 0;
    let totalFree = 0;
    if (def.type === 'free' && def.freeTasks.length > 0) {
      totalFree = def.freeTasks.reduce((sum, t) => sum + (t.requiredCount || 1), 0);
      completedFree = this.activeState.freeProgress.reduce(
        (sum, fp) => sum + fp.completedCount, 0
      );
      freeScore = totalFree > 0 ? (completedFree / totalFree) * 20 : 0;
    }

    // 任务效率得分（0-8）
    const T0 = def.baselineTime;
    const efficiencyScore = clamp(8 * (1 - (durationSec - T0) / T0), 0, 8);

    // 重复度得分（0-6）
    const history = this.histories.get(def.id);
    const attemptNumber = (history?.records.length || 0) + 1;
    let repeatScore = 0;
    if (attemptNumber === 1) {
      repeatScore = 3;
    } else if (attemptNumber === 2) {
      repeatScore = 4.5;
    } else {
      repeatScore = clamp(4.5 + (attemptNumber - 2) * 0.5, 0, 6);
    }

    // 功能使用频次得分（0-6）
    const featureUsageScore = clamp(this.activeState.extraFeatureUses, 0, 6);

    const total = sequentialScore + freeScore + efficiencyScore + repeatScore + featureUsageScore;

    const details: SubTaskScoreDetails = {
      completedSteps,
      totalSteps,
      completedFree,
      totalFree,
      duration,
      attemptNumber,
      extraFeatureUses: this.activeState.extraFeatureUses,
    };

    return {
      total: Math.round(total),
      sequential: Math.round(sequentialScore * 10) / 10,
      free: Math.round(freeScore * 10) / 10,
      efficiency: Math.round(efficiencyScore * 10) / 10,
      repeat: Math.round(repeatScore * 10) / 10,
      featureUsage: Math.round(featureUsageScore * 10) / 10,
      details,
    };
  }

  private zeroScore(): SubTaskScore {
    return {
      total: 0,
      sequential: 0,
      free: 0,
      efficiency: 0,
      repeat: 0,
      featureUsage: 0,
      details: {
        completedSteps: 0,
        totalSteps: 0,
        completedFree: 0,
        totalFree: 0,
        duration: 0,
        attemptNumber: 0,
        extraFeatureUses: 0,
      },
    };
  }

  // ========================================================================
  // 查询接口
  // ========================================================================

  /** 获取当前活跃子任务状态 */
  getActiveSubTask(): SubTaskState | null {
    return this.activeState;
  }

  /** 获取某子任务的历史记录 */
  getHistory(definitionId: string): SubTaskHistory | undefined {
    return this.histories.get(definitionId);
  }

  /** 获取所有历史记录 */
  getAllHistories(): Map<string, SubTaskHistory> {
    return new Map(this.histories);
  }

  /** 获取某子任务的最新评分 */
  getLatestScore(definitionId: string): SubTaskScore | null {
    const history = this.histories.get(definitionId);
    if (!history || history.records.length === 0) return null;
    return history.records[history.records.length - 1].score;
  }

  /** 获取子任务定义 */
  getDefinition(definitionId: string): SubTaskDefinition | undefined {
    return this.definitions.get(definitionId);
  }

  /** 获取所有子任务定义 */
  getAllDefinitions(): SubTaskDefinition[] {
    return Array.from(this.definitions.values());
  }

  /** 计算子任务评分（不依赖活跃状态，用于历史展示） */
  getSubTaskScore(definitionId: string): SubTaskScore | null {
    return this.getLatestScore(definitionId);
  }

  // ========================================================================
  // 事件监听
  // ========================================================================

  /**
   * 注册变更监听器
   * @returns 取消监听的函数
   */
  on(listener: TaskManagerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(event: TaskManagerEvent, data?: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch {
        // 监听器错误不影响管理器
      }
    }
  }

  // ========================================================================
  // 清理
  // ========================================================================

  /** 销毁管理器（仅用于测试） */
  destroy(): void {
    if (this.unsubscribeDiagnosis) {
      this.unsubscribeDiagnosis();
      this.unsubscribeDiagnosis = null;
    }
    if (this.unsubscribeResults) {
      this.unsubscribeResults();
      this.unsubscribeResults = null;
    }
    this.stopExtraFeatureTracking();
    this.listeners.clear();
  }
}

// ============================================================================
// 导出单例
// ============================================================================

export const taskManager = TaskManager.getInstance();
