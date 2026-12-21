/**
 * 对话上下文收集器
 * 
 * 从多个数据源收集实时上下文，供对话服务层注入 LLM prompt。
 * 数据源包括：诊断事件总线、任务管理器、当前图层状态、分析面板状态等。
 */

import { diagnosisBus } from './diagnosisEventBus';
import { taskManager } from './taskManager';
import { getAllTaskSets } from './taskDefinitions';
import type { DiagnoseEvent } from '../types/diagnosis';
import type { SubTaskState } from '../types/task';

// ============================================================================
// 类型定义
// ============================================================================

/** 对话上下文 */
export interface ChatContext {
  /** 最近操作事件（按时间倒序，最多 20 条） */
  recentActions: RecentAction[];
  /** 当前任务状态 */
  currentTask: TaskContext | null;
  /** 当前图层概况 */
  layers: LayerContext[];
  /** 当前激活的分析面板 */
  activePanel: string | null;
  /** 当前选中的图层 ID */
  selectedLayerId: string | null;
  /** 当前界面（任务链面板内对话时用于补全链/步骤/图上下文） */
  scene?: SceneContext;
  /** 上下文收集时间戳 */
  collectedAt: number;
}

/** 最近操作 */
export interface RecentAction {
  /** 操作类型 */
  action: string;
  /** 操作目标 */
  target?: string;
  /** 时间戳 */
  timestamp: number;
  /** 可读描述 */
  description: string;
}

/** 任务上下文 */
export interface TaskContext {
  /** 任务集名称 */
  taskSetName: string;
  /** 子任务名称 */
  subTaskName: string;
  /** 子任务类型 */
  type: 'sequential' | 'free';
  /** 当前进度描述 */
  progressDescription: string;
  /** 当前步骤名称（顺序任务） */
  currentStepName?: string;
  /** 已完成步骤数 */
  completedSteps: number;
  /** 总步骤数 */
  totalSteps: number;
}

/** 图层上下文 */
export interface LayerContext {
  id: string;
  name: string;
  type: 'vector' | 'raster' | 'dem';
  featureCount: number;
  visible: boolean;
}

/** 当前界面上下文（任务链面板内对话时带链 / 步骤 / 图信息） */
export interface SceneContext {
  surface: 'main' | 'chain';
  chainTitle?: string;
  viewMode?: string;
  stepTitle?: string;
  graphTitle?: string;
  mode?: string;
  nodeCount?: number;
  edgeCount?: number;
}

// ============================================================================
// 操作描述映射
// ============================================================================

/** 将 diagnosis action 映射为可读描述 */
const ACTION_DESCRIPTIONS: Record<string, string> = {
  // 数据加载
  'DATA_LOAD': '加载数据',
  'DEM_LOAD': '加载 DEM 数据',
  'PRECIP_LOAD_DEMO_DATA': '加载降水示例数据',
  
  // 绘制工具
  'DRAW_POINT': '绘制点',
  'DRAW_LINE': '绘制线',
  'DRAW_POLYGON': '绘制面',
  'DRAW_RECTANGLE': '绘制矩形',
  'DRAW_CIRCLE': '绘制圆形',
  'SELECT_FEATURE': '选择要素',
  'EDIT_FEATURE': '编辑要素',
  'DELETE_FEATURE': '删除要素',
  
  // 面板操作
  'DEM_PANEL_OPEN': '打开 DEM 分析面板',
  'TERRAIN_PANEL_OPEN': '打开坡度坡向分析面板',
  'ATTRIBUTE_PANEL_OPEN': '打开属性表面板',
  'ANALYSIS_PANEL_OPEN': '打开分析面板',
  'SYMBOL_PANEL_OPEN': '打开符号化面板',
  'PRECIP_PANEL_OPEN': '打开降水分析面板',
  
  // DEM 分析
  'DEM_STYLE_CHANGE': '切换 DEM 可视化样式',
  'DEM_CONTOUR_GENERATE': '生成等高线',
  'DEM_CONTOUR_ADVANCED': '生成高级等高线（预平滑）',
  'DEM_PROFILE_OPEN': '打开高程剖面',
  'DEM_PROFILE_GENERATE': '生成高程剖面',
  'DEM_PROFILE_RESAMPLE': '重新采样剖面',
  'DEM_PROFILE_CUSTOM': '自定义剖面线',
  
  // 降水分析
  'PRECIP_INTERPOLATE': '生成降水插值',
  'PRECIP_COLOR_SCHEME_CHANGE': '更换降水配色方案',
  
  // 符号化
  'SYMBOL_PRESET_APPLY': '应用预设符号样式',
  
  // 图层操作
  'LAYER_SELECT': '选择图层',
  'LAYER_TOGGLE_VISIBILITY': '切换图层可见性',
  'LAYER_REMOVE': '删除图层',
  
  // 分析操作
  'BUFFER_ANALYSIS': '执行缓冲区分析',
  'UNION_ANALYSIS': '执行合并分析',
  'SIMPLIFY_ANALYSIS': '执行简化分析',
  'ROTATE_ANALYSIS': '执行旋转',
  'SCALE_ANALYSIS': '执行缩放',
  'TRANSLATE_ANALYSIS': '执行平移',
  'IDW_INTERPOLATION': '执行 IDW 插值',
  'TIN_INTERPOLATION': '执行 TIN 插值',
  
  // 底图
  'BASEMAP_CHANGE': '切换底图',
  
  // 视图
  'VIEW_RESET': '重置视图',
  'VIEW_ZOOM': '缩放视图',
};

/** 获取操作的可读描述 */
function getActionDescription(action: string): string {
  return ACTION_DESCRIPTIONS[action] || action;
}

// ============================================================================
// 上下文收集函数
// ============================================================================

/** 收集最近操作事件 */
function collectRecentActions(maxCount: number = 20): RecentAction[] {
  const debugTools = diagnosisBus.getDebugTools();
  const events: DiagnoseEvent[] = debugTools.getRecentEvents(maxCount);
  
  return events
    .map((event) => ({
      action: event.action,
      target: event.target,
      timestamp: event.timestamp,
      description: getActionDescription(event.action),
    }))
    .reverse(); // 最新在前
}

/** 收集当前任务状态 */
function collectTaskContext(): TaskContext | null {
  const activeState: SubTaskState | null = taskManager.getActiveSubTask();
  if (!activeState || activeState.status !== 'active') return null;
  
  // 获取子任务定义
  const allTaskSets = getAllTaskSetsForContext();
  let subTaskDef = null;
  let taskSetName = '';
  
  for (const ts of allTaskSets) {
    const found = ts.subTasks.find((st) => st.id === activeState.definitionId);
    if (found) {
      subTaskDef = found;
      taskSetName = ts.name;
      break;
    }
  }
  
  if (!subTaskDef) return null;
  
  const isSequential = subTaskDef.type === 'sequential';
  const progress = activeState.sequentialProgress;
  
  let progressDescription = '';
  let currentStepName: string | undefined;
  let completedSteps = 0;
  let totalSteps = 0;
  
  if (isSequential) {
    totalSteps = progress.steps.length;
    completedSteps = progress.steps.filter((s) => s.status === 'completed').length;
    const currentStep = progress.steps.find(
      (s) => s.order === progress.currentStep && s.status === 'pending'
    );
    currentStepName = currentStep?.name;
    progressDescription = `顺序任务进度：${completedSteps}/${totalSteps}，当前步骤：${currentStepName || '已完成'}`;
  } else {
    const freeProgress = activeState.freeProgress || [];
    totalSteps = freeProgress.length;
    completedSteps = freeProgress.filter((f) => f.completedCount >= f.requiredCount).length;
    progressDescription = `自由任务进度：${completedSteps}/${totalSteps}`;
  }
  
  return {
    taskSetName,
    subTaskName: subTaskDef.name,
    type: subTaskDef.type,
    progressDescription,
    currentStepName,
    completedSteps,
    totalSteps,
  };
}

/** 获取任务集定义 */
const getAllTaskSetsForContext = getAllTaskSets;

/** 收集图层上下文（从 store 获取） */
function collectLayerContext(getState: () => { layers: any[]; selectedLayerId: string | null }): LayerContext[] {
  const { layers, selectedLayerId } = getState();
  return layers.map((layer: any) => ({
    id: layer.id,
    name: layer.name,
    type: layer.demData ? 'dem' : layer.type === 'raster' ? 'raster' : 'vector',
    featureCount: layer.features?.length || 0,
    visible: layer.visible !== false,
  }));
}

// ============================================================================
// 主入口
// ============================================================================

/**
 * 收集完整的对话上下文
 * @param getState 获取 store 状态的函数（避免直接依赖 store）
 */
export function collectChatContext(
  getState?: () => { layers: any[]; selectedLayerId: string | null; rightPanel?: string }
): ChatContext {
  return {
    recentActions: collectRecentActions(20),
    currentTask: collectTaskContext(),
    layers: getState ? collectLayerContext(getState) : [],
    activePanel: getState?.().rightPanel || null,
    selectedLayerId: getState?.().selectedLayerId || null,
    collectedAt: Date.now(),
  };
}

/**
 * 将上下文格式化为 LLM 可读的文本
 */
export function formatContextForPrompt(context: ChatContext): string {
  const parts: string[] = [];
  
  // 最近操作
  if (context.recentActions.length > 0) {
    const actions = context.recentActions
      .slice(0, 10)
      .map((a) => `  - [${new Date(a.timestamp).toLocaleTimeString()}] ${a.description}${a.target ? ` (${a.target})` : ''}`)
      .join('\n');
    parts.push(`【最近操作】\n${actions}`);
  }
  
  // 当前任务
  if (context.currentTask) {
    const task = context.currentTask;
    parts.push(
      `【当前任务】\n` +
      `  任务集：${task.taskSetName}\n` +
      `  子任务：${task.subTaskName}（${task.type === 'sequential' ? '顺序' : '自由'}）\n` +
      `  ${task.progressDescription}` +
      (task.currentStepName ? `\n  当前步骤：${task.currentStepName}` : '')
    );
  }
  
  // 图层状态
  if (context.layers.length > 0) {
    const layerInfo = context.layers
      .map((l) => `  - ${l.name} [${l.type}] ${l.featureCount > 0 ? `${l.featureCount}个要素` : ''} ${l.visible ? '可见' : '隐藏'}`)
      .join('\n');
    parts.push(`【当前图层】\n${layerInfo}`);
  }
  
  // 激活面板
  if (context.activePanel) {
    const panelNames: Record<string, string> = {
      dem: 'DEM 分析',
      terrain: '坡度坡向分析',
      attributes: '属性表',
      analysis: '空间分析',
      symbol: '符号化',
      precipitation: '降水分析',
    };
    parts.push(`【当前面板】${panelNames[context.activePanel] || context.activePanel}`);
  }

  // 当前界面：任务链面板内对话，带链/步骤/图状态，避免模型反问「你要改哪条链」
  if (context.scene && context.scene.surface === 'chain') {
    const s = context.scene;
    const bits: string[] = ['用户正在模型构建器浮窗内对话'];
    if (s.chainTitle) bits.push(`当前链：《${s.chainTitle}》`);
    if (s.viewMode) bits.push(`当前视图：${s.viewMode === 'graph' ? '图编辑器' : '文字视图'}`);
    if (s.stepTitle) bits.push(`当前步骤：「${s.stepTitle}」`);
    if (s.graphTitle) {
      const modeText = s.mode === 'builtin' ? '（内置链只读，改结构需先创建副本）' : '';
      const sizeText =
        typeof s.nodeCount === 'number' ? `，${s.nodeCount} 个节点 / ${s.edgeCount ?? 0} 条连线` : '';
      bits.push(`当前图：《${s.graphTitle}》${modeText}${sizeText}`);
    }
    bits.push('直接针对当前链/步骤回答或执行动作，不要再要求用户打开面板、也不要重问是哪条链');
    parts.push(`【当前界面】${bits.join('；')}。`);
  }
  
  if (parts.length === 0) {
    return '【当前状态】用户尚未进行任何操作。';
  }
  
  return parts.join('\n\n');
}
