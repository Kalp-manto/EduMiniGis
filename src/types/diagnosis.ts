/**
 * 诊断系统类型定义
 * 用于 WebGIS 教学模拟网站的行为埋点与诊断分析
 */

import type { MapProject, Layer } from './index';
import type { JudgmentResult } from '../rules/judgment';

// ============================================================================
// 核心事件类型
// ============================================================================

/**
 * 诊断事件 - 记录用户在 GIS 系统中的所有操作行为
 */
/**
 * 诊断分层
 *
 * - L1 常规层：单次自由分析操作（做了什么、做多深、是否出错、成果与求助）
 * - L2 序列层：时间窗内聚合成的一段行为（主题 + 产出），由聚合器产出
 * - L3 模块层：情景任务 / 任务链 / 图编辑器等有固定流程的模块
 *
 * 分层只影响归类与规则作用域，不改变事件本身的形态。
 */
export type DiagnosisLayer = 'L1' | 'L2' | 'L3';

export interface DiagnoseEvent {
  // ---- 身份与时间 ----
  /** 学习会话唯一 ID（浏览器会话级） */
  sessionId: string;
  /** 匿名用户 ID（从 localStorage 生成） */
  userId: string;
  /** 事件时间戳，精确到毫秒 */
  timestamp: number;

  // ---- 学习上下文 ----
  /** 当前地图项目 ID */
  projectId: string;
  /** 教学案例任务 ID（为后续规则引擎提供上下文） */
  taskId?: string;
  /** 当前所在页面/模块 */
  page?: string;
  /** 所属分析层（L1 常规 / L2 序列 / L3 模块）；省略时由事件总线按 action 推导 */
  layer?: DiagnosisLayer;

  // ---- 行为核心 ----
  /** 动作类型，如：'LAYER_ADD', 'MAP_CLICK' */
  action: DiagnosisAction;
  /** 操作目标，如：'layer_123', 'buffer_tool' */
  target: string;
  /** 操作参数 */
  parameters: Record<string, unknown>;

  // ---- 状态快照 ----
  /** 操作前后状态对比（为规则引擎提供分析依据） */
  stateSnapshot?: StateSnapshot;

  // ---- 元数据 ----
  /** 事件元数据 */
  metadata?: EventMetadata;
}

/**
 * 状态快照 - 记录操作前后的状态变化
 */
export interface StateSnapshot {
  /** 操作前状态 */
  before?: Partial<AppStateSnapshot>;
  /** 操作后状态 */
  after?: Partial<AppStateSnapshot>;
}

/**
 * 应用状态快照 - 选择性记录关键状态
 */
export interface AppStateSnapshot {
  /** 项目数量 */
  projectCount?: number;
  /** 图层数量 */
  layerCount?: number;
  /** 要素数量 */
  featureCount?: number;
  /** 当前工具 */
  activeTool?: string;
  /** 地图缩放级别 */
  zoom?: number;
  /** 地图中心点 */
  mapCenter?: { lat: number; lng: number };
  /** 可见图层数 */
  visibleLayerCount?: number;
  /** 选中的要素 ID */
  selectedFeatureId?: string;
}

/**
 * 事件元数据
 */
export interface EventMetadata {
  /** 操作耗时（毫秒） */
  duration?: number;
  /** 错误信息 */
  error?: string;
  /** 事件来源 */
  source?: 'user' | 'system' | 'auto';
  /** 浏览器信息 */
  userAgent?: string;
  /** 屏幕分辨率 */
  screenSize?: string;
}

// ============================================================================
// 动作类型枚举
// ============================================================================

/**
 * 诊断动作类型
 * 按功能模块分类
 */
export type DiagnosisAction =
  // ---- 项目管理 ----
  | 'PROJECT_CREATE'
  | 'PROJECT_SWITCH'
  | 'PROJECT_DELETE'
  | 'PROJECT_RENAME'
  | 'PROJECT_OPEN'
  
  // ---- 图层管理 ----
  | 'LAYER_ADD'
  | 'LAYER_REMOVE'
  | 'LAYER_TOGGLE_VISIBILITY'
  | 'LAYER_RENAME'
  | 'LAYER_REORDER'
  | 'LAYER_ZOOM_TO'
  
  // ---- 要素操作 ----
  | 'FEATURE_ADD'
  | 'FEATURE_EDIT'
  | 'FEATURE_DELETE'
  | 'FEATURE_SELECT'
  | 'FEATURE_DESELECT'
  
  // ---- 绘制工具 ----
  | 'DRAW_START'
  | 'DRAW_COMPLETE'
  | 'DRAW_CANCEL'
  | 'EDIT_START'
  | 'EDIT_COMPLETE'
  | 'DELETE_START'
  
  // ---- 空间分析 ----
  | 'ANALYSIS_BUFFER'
  | 'ANALYSIS_UNION'
  | 'ANALYSIS_INTERSECT'
  | 'ANALYSIS_DIFFERENCE'
  | 'ANALYSIS_SIMPLIFY'
  | 'ANALYSIS_CENTROID'
  | 'ANALYSIS_AREA'
  | 'ANALYSIS_LENGTH'
  | 'ANALYSIS_INTERPOLATION'
  | 'ANALYSIS_PANEL_OPEN'
  | 'SITE_SELECTION_RUN'
  | 'SITE_SELECTION_APPLY'
  // ---- DEM 分析 ----
  | 'DEM_LOAD'
  | 'DEM_VIEW_CHANGE'
  | 'DEM_QUERY_ELEVATION'
  | 'DEM_CONTOUR_GENERATE'
  | 'DEM_CONTOUR_ADVANCED'
  | 'DEM_SLOPE_CALCULATE'
  | 'DEM_ASPECT_CALCULATE'
  | 'DEM_PROFILE_GENERATE'
  | 'DEM_PROFILE_OPEN'
  | 'DEM_PROFILE_RESAMPLE'
  | 'DEM_PROFILE_CUSTOM'
  | 'DEM_STYLE_CHANGE'
  | 'DEM_COLOR_SCHEME_CHANGE'
  | 'DEM_PANEL_OPEN'
  | 'TERRAIN_PANEL_OPEN'
  
  // ---- 数据导入导出 ----
  | 'DATA_IMPORT'
  | 'DATA_EXPORT'
  | 'DATA_LOAD_ERROR'
  
  // ---- 地图交互 ----
  | 'MAP_CLICK_EXPLORE'
  | 'MAP_ZOOM'
  | 'MAP_PAN'
  | 'MAP_FIT_BOUNDS'
  
  // ---- 工具交互 ----
  | 'TOOL_SELECT'
  | 'TOOL_HOVER'
  | 'TOOL_CANCEL'

  // ---- AI 助手 ----
  | 'AI_QUERY'
  
  // ---- 符号系统 ----
  | 'SYMBOL_CHANGE'
  | 'SYMBOL_PRESET_APPLY'
  | 'SYMBOL_PANEL_OPEN'
  
  // ---- 降水分析 ----
  | 'PRECIP_LOAD_DEMO_DATA'
  | 'PRECIP_INTERPOLATE'
  | 'PRECIP_COLOR_SCHEME_CHANGE'
  | 'PRECIP_PANEL_OPEN'
  | 'ISOLINE_GENERATE'

  // ---- 水文分析 ----
  | 'HYDRO_PANEL_OPEN'
  | 'HYDRO_FILL_SINKS'
  | 'HYDRO_FLOW_DIRECTION'
  | 'HYDRO_FLOW_ACCUMULATION'
  | 'HYDRO_STREAM_EXTRACT'
  | 'HYDRO_WATERSHED_EXTRACT'
  | 'HYDRO_STREAM_TO_FEATURE'
  | 'HYDRO_HAND'
  | 'HYDRO_INUNDATION'
  | 'HYDRO_DEM_PICK'
  | 'HYDRO_OUTLET_MODE'
  | 'HYDRO_PARAM_CHANGE'
  | 'HYDRO_CASCADE'
  | 'HYDRO_ERROR'
  
  // ---- 底图切换 ----
  | 'BASEMAP_SWITCH'
  
  // ---- 子图层管理 ----
  | 'SUBLAYER_CREATE'
  | 'SUBLAYER_DELETE'
  | 'SUBLAYER_RENAME'
  | 'SUBLAYER_REORDER'
  | 'SUBLAYER_ACTIVATE'
  
  // ---- 布局视图 ----
  | 'LAYOUT_OPEN'
  | 'LAYOUT_CLOSE'
  | 'LAYOUT_EXPORT'
  | 'LAYOUT_NORTH_ARROW_CHANGE'
  | 'LAYOUT_SCALE_BAR_CHANGE'
  | 'LAYOUT_LEGEND_TOGGLE'
  | 'LAYOUT_GRATICULE_CHANGE'
  | 'LAYOUT_PAPER_CHANGE'
  | 'LAYOUT_TITLE_EDIT'
  | 'LAYOUT_FOOTNOTE_EDIT'
  | 'LAYOUT_BORDER_STYLE_CHANGE'
  | 'LAYOUT_MAPFRAME_DRAG'
  
  // ---- 任务相关 ----
  | 'TASK_START'
  | 'TASK_END'
  | 'TASK_STEP_COMPLETE'
  
  // ---- 属性表 ----
  | 'ATTRIBUTE_EDIT'
  | 'ATTRIBUTE_SORT'
  | 'ATTRIBUTE_FILTER'
  | 'ATTRIBUTE_PANEL_OPEN'
  | 'ATTRIBUTE_EXPORT'
  
  // ---- 图层操作 ----
  | 'LAYER_SELECT'

  // ---- 矢量标注 ----
  | 'LAYER_LABEL_ADD' // 手工放置标注（parameters.layerId / labelId / targetKind）
  | 'LAYER_LABEL_AUTO' // 按字段自动标注
  | 'LAYER_LABEL_EDIT' // 修改标注文字/样式
  | 'LAYER_LABEL_REMOVE' // 删除标注
  | 'LABEL_FONT_IMPORT' // 导入字体
  | 'NPC_STEP_OPEN' // 打开小山感叹号提问

  // ---- 情景案例 ----
  | 'CASE_OPEN'
  | 'CASE_COORD_INPUT'
  | 'CASE_START'
  | 'CASE_STEP'
  | 'CASE_COMPLETE'
  | 'CASE_RESET'
  | 'CASE_3D_TERRAIN_OPEN' // 打开某区域高精度 3D 地形查看（parameters.regionId）
  | 'CASE_PEAK_MARK' // 在 3D 地形上打点标注（parameters.lat/lng/elev/regionId）
  | 'CASE_ANSWER' // NPC 选择题作答（parameters.actId / optionId / verdict / correct）

  // ---- 植物生态分析 ----
  | 'PLANT_FACTORS_GENERATE' // 生成评价因子
  | 'PLANT_ZONING_RUN' // 加权叠加 + 区划
  | 'PLANT_ZONING_EXPORT' // 结果入图层
  | 'PLANT_MASK_APPLY' // 土地利用掩膜
  | 'CASE_RULES_VIEW' // 查看评价指标依据表

  // ---- 过程层事件（行为埋点 v2，仅用于本机复盘与规则判定） ----
  | 'UI_DWELL' // 停留时长（parameters.scope / durationMs）
  | 'ANALYSIS_TOOL_RESULT' // 任一分析工具完成（parameters.tool / status / durationMs）
  | 'ANALYSIS_PARAM_CHANGE' // 相邻两次执行参数发生变化（只记字段计数，不记自由文本）
  | 'ANALYSIS_RUN_RETRY' // 上次失败后再次执行同一工具
  | 'ANALYSIS_ERROR_RECOVERED' // 失败后重试成功
  | 'CHAIN_PARAM_CHANGE'
  | 'CHAIN_SLOT_CHANGE'
  | 'CHAIN_STEP_START'
  | 'CHAIN_STEP_END'
  | 'CHAIN_STEP_RETRY'
  | 'CHAIN_STEP_BLOCKED'
  | 'CHAIN_RUN_STOP'
  | 'GRAPH_EDGE_CONNECT'
  | 'GRAPH_EDGE_DISCONNECT'
  | 'GRAPH_EDGE_REJECT'
  | 'GRAPH_FLOW_CONNECT' // 控制流边连接（条件/合流/循环）
  | 'GRAPH_FLOW_DISCONNECT' // 控制流边断开
  | 'GRAPH_CONTROL_CHANGE' // 控制节点属性变更（谓词/次数/合流方式）
  | 'CHAIN_CONTROL_END' // 控制容器结束（条件走向 / 合流判定 / 循环轮次）
  | 'CHAIN_ITERATION_END' // 循环单轮结束
  | 'GRAPH_PARAM_CHANGE'
  | 'GRAPH_COMPILE_FAIL'
  | 'GRAPH_RUN_END'
  | 'CASE_STEP_BLOCKED'
  | 'CASE_HINT_SHOWN'
  | 'CASE_ADVANCE'
  | 'TEACH_PRESET_RECEIVED'
  | 'TEACH_ACK_SENT'
  | 'TEACH_HICKORY_ANSWER'

  // ---- 面板打开（此前以 as any 绕过类型，现正式登记） ----
  | 'RASTER_PANEL_OPEN'
  | 'PLANT_PANEL_OPEN'

  // ---- L1 常规层（自由分析：功能执行 / 指南 / AI 求助 / 报告导出） ----
  | 'L1_FEATURE_RUN' // 任一分析功能的一次执行（parameters.feature / depth / outcome / durationMs）
  | 'L1_GUIDE_OPEN' // 打开指南章节（parameters.chapterId）
  | 'L1_AI_TURN' // 一次 AI 提问（parameters.topics[] 白名单枚举，原文不入库）
  | 'DIAG_REPORT_EXPORT' // 导出学习诊断报告（与「导出数据」DATA_EXPORT 分离口径）

  // ---- L2 序列层（时间窗聚合与主题识别，由聚合器产出） ----
  | 'L2_SESSION_WINDOW' // 一个时间窗的聚合（时长 / 事件数 / 错误数 / 成果数 / 主导功能）
  | 'L2_THEME' // 一段行为所属主题（themeId / label / score / evidence）

  // ---- L3 模块层（情景任务；任务链与图编辑器仅占位） ----
  | 'L3_CASE_STEP_ENTER' // 进入某一步（parameters.slug / actId / stepIndex）
  | 'L3_CASE_STEP_EXIT' // 离开某一步（durationMs / attempts / blockedCount / goalMetCount）
  | 'L3_NPC_ASK' // 与 NPC 的一轮问答（topic 白名单枚举 + attempt）
  | 'L3_CHAIN_EVENT' // 占位：任务链模块事件（后续详设，当前不发射）
  | 'L3_GRAPH_EVENT'; // 占位：图编辑器模块事件（后续详设，当前不发射）

// ============================================================================
// 事件总线配置
// ============================================================================

/**
 * 事件总线配置
 */
export interface EventBusConfig {
  /** 批量上报大小 */
  batchSize: number;
  /** 批量上报间隔（毫秒） */
  batchInterval: number;
  /** 上报端点 URL */
  endpoint: string;
  /** 是否启用调试模式 */
  debug: boolean;
  /** 是否启用上报 */
  enableReport: boolean;
}

/**
 * 上报响应
 */
export interface ReportResponse {
  /** 是否成功 */
  success: boolean;
  /** 处理的事件数量 */
  processedCount: number;
  /** 错误信息 */
  error?: string;
}

// ============================================================================
// 任务上下文
// ============================================================================

/**
 * 教学任务上下文
 */
export interface TaskContext {
  /** 任务 ID */
  taskId: string;
  /** 任务名称 */
  taskName: string;
  /** 开始时间 */
  startTime: number;
  /** 任务目标 */
  objectives?: string[];
  /** 当前步骤 */
  currentStep?: number;
  /** 总步骤数 */
  totalSteps?: number;
}

// ============================================================================
// 会话上下文
// ============================================================================

/**
 * 会话上下文 - 维护会话级别的状态
 */
export interface SessionContext {
  /** 会话 ID */
  sessionId: string;
  /** 用户 ID */
  userId: string;
  /** 会话开始时间 */
  startTime: number;
  /** 最后活动时间 */
  lastActivityTime: number;
  /** 当前项目 ID */
  currentProjectId?: string;
  /** 当前任务 */
  currentTask?: TaskContext;
  /** 累计操作次数 */
  totalOperations: number;
  /** 错误次数 */
  errorCount: number;
}

// ============================================================================
// 调试工具
// ============================================================================

/**
 * 调试工具接口
 */
export interface DiagnosisDebugTools {
  /** 获取最近的事件 */
  getRecentEvents: (count: number) => DiagnoseEvent[];
  /** 开始录制 */
  startRecording: () => void;
  /** 停止录制 */
  stopRecording: () => void;
  /** 导出事件为 JSON */
  exportEvents: () => string;
  /** 清空事件队列 */
  clearEvents: () => void;
  /** 获取会话上下文 */
  getContext: () => SessionContext | null;
  /** 当前是否开启上报（默认关闭，仅本机） */
  isReportingEnabled: () => boolean;
  /** 手动开启 / 关闭上报 */
  setReporting: (enabled: boolean) => void;
  /** 读取本机环形缓冲（脱敏事件，最新在后） */
  getLocalEvents: (count?: number) => DiagnoseEvent[];
  /** 清空本机环形缓冲 */
  clearLocalEvents: () => void;
  /** 最近一次诊断判定（提示 / 推进 / 阻断） */
  getLastJudgment: () => JudgmentResult | null;
}

// ============================================================================
// 规则引擎预留接口
// ============================================================================

/**
 * 规则引擎监听器
 */
export type RuleEngineListener = (event: DiagnoseEvent) => void | Promise<void>;

/**
 * 诊断结果（为规则引擎预留）
 */
export interface DiagnosisResult {
  /** 结果 ID */
  id: string;
  /** 关联的事件 ID */
  eventId: string;
  /** 诊断类型 */
  type: 'skill' | 'knowledge' | 'behavior' | 'error';
  /** 诊断级别 */
  level: 'info' | 'warning' | 'error' | 'success';
  /** 诊断描述 */
  description: string;
  /** 建议操作 */
  suggestions?: string[];
  /** 时间戳 */
  timestamp: number;
}
