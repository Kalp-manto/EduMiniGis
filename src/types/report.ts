/**
 * report.ts - 数据报告类型定义
 *
 * 数据导出功能的核心抽象。设计为「版本化 + 各区块独立」的可扩展结构：
 * - meta.version 用于标识报告结构版本，便于后续数据结构演进时做兼容
 * - 每个区块（session/dimensionScores/aiScores/rules/actions/tasks/events）独立，
 *   后续「优化面板显示内容 / 评分标准改动 / 增添展示数据 / 增加图表类型」
 *   都只需在该区块内增删字段，或新增区块，不影响其他部分。
 */
import type { DiagnoseEvent } from './diagnosis';

/** 报告元信息 */
export interface ReportMeta {
  /** 报告结构版本，结构有破坏性变更时递增 */
  version: number;
  /** 导出时间（ISO） */
  exportedAt: string;
  /** 应用标识 */
  app: string;
  /** 应用版本 */
  appVersion: string;
}

/** 会话概览 */
export interface ReportSession {
  sessionId: string;
  userId: string;
  page: string;
  totalEvents: number;
  uniqueActions: number;
  sessionStartMs: number | null;
  durationSeconds: number;
}

/** 单条维度得分 */
export interface ReportDimensionScore {
  dimension: string;
  score: number;
}

/** 单条 AI 提问得分（独立评分类别，按主题聚合） */
export interface ReportAiScore {
  topic: string;
  totalScore: number;
  count: number;
  baseScore: number;
  lastAt: number;
  matchedRuleId?: string;
}

/** 单条规则触发统计 */
export interface ReportRuleStat {
  ruleId: string;
  ruleName: string;
  dimension: string;
  triggerCount: number;
}

/** 单个行为关联的维度得分明细 */
export interface ReportActionDimension {
  dimension: string;
  /** 该行为在该维度贡献的得分（按规则引擎 scoreDelta 累加） */
  score: number;
  /** 参与该维度判定/得分的规则 */
  rules: { ruleId: string; ruleName: string }[];
}

/** 单条行为（动作类型）统计 */
export interface ReportActionStat {
  action: string;
  count: number;
  ratio: number; // 0~1，占全部事件比例
  /** 该行为累计总时长（秒）：优先取自事件自带 duration，否则按相邻事件时间差归因，并截断长空档 */
  durationSeconds: number;
  /** 依据规则引擎预设规则，为该行为分类到对应教学维度，并标注每维度得分 */
  dimensions: ReportActionDimension[];
  /** 该行为在全部关联维度的得分合计 */
  totalScore: number;
}

/** 单条教学任务得分/进度 */
export interface ReportTaskScore {
  taskSetId: string;
  taskSetName: string;
  subTaskId: string;
  subTaskName: string;
  status: 'completed' | 'in_progress' | 'pending';
  totalScore: number | null;
  sequential: number | null;
  free: number | null;
  efficiency: number | null;
  repeat: number | null;
  featureUsage: number | null;
  attemptCount: number;
  latestCompletedAt: number | null;
}

/** 报告总对象：聚合层产出，展示层 + 导出层共用 */
export interface DiagnosisReport {
  meta: ReportMeta;
  session: ReportSession;
  dimensionScores: ReportDimensionScore[];
  aiScores: ReportAiScore[];
  rules: ReportRuleStat[];
  actions: ReportActionStat[];
  tasks: ReportTaskScore[];
  events: DiagnoseEvent[];
}