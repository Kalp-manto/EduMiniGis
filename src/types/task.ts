/**
 * 任务模块类型定义
 * 用于 GIS Editor 教学任务系统
 */

import type { DiagnosisAction } from './diagnosis';
import type { DiagnosisResult } from './ruleEngine';

// ============================================================================
// 任务定义（静态配置）
// ============================================================================

/**
 * 顺序任务步骤定义
 */
export interface SequentialTask {
  /** 步骤顺序号（从 1 开始） */
  order: number;
  /** 步骤名称 */
  name: string;
  /** 触发的诊断事件 action */
  triggerAction: DiagnosisAction;
  /** 可选的额外参数匹配 */
  triggerParams?: Record<string, unknown>;
  /** 操作提示 */
  hints?: string[];
}

/**
 * 自由任务项定义
 */
export interface FreeTask {
  /** 任务名称 */
  name: string;
  /** 触发的诊断事件 action */
  triggerAction: DiagnosisAction;
  /** 可选的额外参数匹配 */
  triggerParams?: Record<string, unknown>;
  /** 需要完成的次数（默认 1） */
  requiredCount?: number;
}

/**
 * 子任务定义
 */
export interface SubTaskDefinition {
  /** 唯一标识 */
  id: string;
  /** 显示名称 */
  name: string;
  /** 任务描述 */
  description: string;
  /** 所属任务集 ID */
  taskSetId: string;
  /** 任务类型 */
  type: 'sequential' | 'free';
  /** 顺序任务步骤列表（type=sequential 时使用） */
  sequentialTasks: SequentialTask[];
  /** 自由任务列表（type=free 时使用） */
  freeTasks: FreeTask[];
  /** 基准完成时间（秒），用于效率评分 */
  baselineTime: number;
  /** 关联的诊断功能 action 列表，用于功能使用频次评分 */
  associatedFeatures: DiagnosisAction[];
}

/**
 * 任务集定义
 */
export interface TaskSet {
  /** 唯一标识 */
  id: string;
  /** 显示名称 */
  name: string;
  /** 任务集类型（影响 UI 展示分组） */
  type: 'sequential' | 'free';
  /** 包含的子任务 */
  subTasks: SubTaskDefinition[];
}

// ============================================================================
// 运行时状态
// ============================================================================

/**
 * 步骤状态
 */
export type StepStatus = 'locked' | 'pending' | 'completed';

/**
 * 顺序任务步骤运行时状态
 */
export interface SequentialStepState {
  order: number;
  name: string;
  status: StepStatus;
  startedAt?: number;
  completedAt?: number;
  duration?: number;
}

/**
 * 自由任务运行时状态
 */
export interface FreeTaskState {
  taskName: string;
  completedCount: number;
  requiredCount: number;
}

/**
 * 子任务运行时状态
 */
export interface SubTaskState {
  /** 对应的子任务定义 ID */
  definitionId: string;
  /** 当前状态 */
  status: 'idle' | 'active';
  /** 顺序任务进度 */
  sequentialProgress: {
    currentStep: number;
    steps: SequentialStepState[];
  };
  /** 自由任务进度 */
  freeProgress: FreeTaskState[];
  /** 子任务启动时间 */
  startedAt: number;
  /** 关联功能的额外使用次数 */
  extraFeatureUses: number;
}

// ============================================================================
// 历史记录
// ============================================================================

/**
 * 单次完成记录
 */
export interface SubTaskRecord {
  /** 第几次完成 */
  attemptNumber: number;
  /** 完成时间戳 */
  completedAt: number;
  /** 总耗时（毫秒） */
  totalDuration: number;
  /** 评分详情 */
  score: SubTaskScore;
  /** 关联的诊断数据 */
  diagnosisData: DiagnosisResult[];
}

/**
 * 子任务历史记录
 */
export interface SubTaskHistory {
  /** 对应的子任务定义 ID */
  definitionId: string;
  /** 历次完成记录 */
  records: SubTaskRecord[];
}

// ============================================================================
// 评分
// ============================================================================

/**
 * 子任务评分
 */
export interface SubTaskScore {
  /** 总分 0-100 */
  total: number;
  /** 顺序任务得分 0-60 */
  sequential: number;
  /** 自由任务得分 0-20 */
  free: number;
  /** 任务效率得分 0-8 */
  efficiency: number;
  /** 任务重复度得分 0-6 */
  repeat: number;
  /** 功能使用频次得分 0-6 */
  featureUsage: number;
  /** 评分明细 */
  details: SubTaskScoreDetails;
}

/**
 * 评分明细
 */
export interface SubTaskScoreDetails {
  completedSteps: number;
  totalSteps: number;
  completedFree: number;
  totalFree: number;
  duration: number;
  attemptNumber: number;
  extraFeatureUses: number;
}

// ============================================================================
// 事件
// ============================================================================

/**
 * 任务管理器事件类型
 */
export type TaskManagerEvent =
  | 'subtask-started'
  | 'subtask-completed'
  | 'subtask-aborted'
  | 'step-completed'
  | 'state-changed';

/**
 * 任务管理器事件监听器
 */
export type TaskManagerListener = (event: TaskManagerEvent, data?: unknown) => void;
