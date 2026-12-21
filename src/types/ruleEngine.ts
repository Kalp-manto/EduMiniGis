/**
 * 规则引擎类型定义
 * 用于 GIS 教学过程性诊断系统
 */

import type { DiagnoseEvent } from './diagnosis';

/**
 * 规则唯一标识
 */
export type RuleId = 
  | 'R001' | 'R002' | 'R003' | 'R004' | 'R005'
  | 'R006' | 'R007' | 'R008' | 'R009' | 'R010'
  | 'R011' | 'R012' | 'R013' | 'R014' | 'R015'
  | string;

/**
 * 统一判定结果：提示 / 推进 / 阻断
 * 由 judge()（src/rules/judgment.ts）输出，链校验、图校验、情景门禁、诊断共用
 */
export type RuleJudgment = 'hint' | 'advance' | 'block';

/**
 * 教学维度
 */
export type TeachingDimension = 
  | '地理实践力'
  | '综合思维'
  | '区域认知'
  | '人地协调观';

/**
 * 子维度映射
 */
export interface SubDimensions {
  '地理实践力': ['地图阅读', '空间定位', '地理调查', '地理实验'];
  '综合思维': ['要素综合', '时空综合', '区域综合'];
  '区域认知': ['空间格局', '区域特征', '区域差异'];
  '人地协调观': ['人地关系', '可持续发展', '资源环境'];
}

/**
 * 难度级别
 */
export type DifficultyLevel = 'easy' | 'medium' | 'hard';

/**
 * 基础条件操作符
 */
export type ConditionOperator =
  | 'equals' | 'notEquals'
  | 'contains' | 'notContains'
  | 'greaterThan' | 'lessThan' | 'greaterOrEqual' | 'lessOrEqual'
  | 'in' | 'notIn'
  | 'exists' | 'notExists'
  | 'matches' // 正则匹配
  | 'between'; // 范围

/**
 * 事件匹配模式
 */
export type MatchMode = 'exact' | 'pattern' | 'range' | 'fuzzy';

/**
 * 条件类型
 */
export type ConditionType = 
  | 'event' 
  | 'state' 
  | 'sequence' 
  | 'count'
  | 'time'
  | 'aggregate';

/**
 * 事件条件
 */
export interface EventCondition {
  type: 'event';
  /** 事件类型，支持通配符如 'LAYER_*' */
  eventType: string;
  /** 属性路径，如 'parameters.distance' */
  propertyPath?: string;
  /** 操作符 */
  operator: ConditionOperator;
  /** 比较值 */
  value?: unknown;
  /** 匹配模式 */
  matchMode?: MatchMode;
}

/**
 * 状态条件
 */
export interface StateCondition {
  type: 'state';
  /** 状态路径，如 'layers.length' */
  statePath: string;
  /** 操作符 */
  operator: ConditionOperator;
  /** 比较值 */
  value?: unknown;
  /** 状态快照来源 */
  source?: 'before' | 'after' | 'difference' | 'current';
}

/**
 * 序列条件
 */
export interface SequenceCondition {
  type: 'sequence';
  /** 事件序列 */
  events: EventCondition[];
  /** 时间窗口（毫秒） */
  timeWindow?: number;
  /** 顺序是否重要 */
  orderMatters?: boolean;
  /** 是否允许间隔事件 */
  allowGaps?: boolean;
  /** 最小匹配数量 */
  minMatches?: number;
}

/**
 * 计数条件
 */
export interface CountCondition {
  type: 'count';
  /** 要计数的事件条件 */
  condition: EventCondition;
  /** 最小次数 */
  min?: number;
  /** 最大次数 */
  max?: number;
  /** 在指定时间内（毫秒） */
  withinTime?: number;
}

/**
 * 时间条件
 */
export interface TimeCondition {
  type: 'time';
  /** 时间类型 */
  timeType: 'duration' | 'interval' | 'timeofday';
  /** 操作符 */
  operator: ConditionOperator;
  /** 比较值（毫秒） */
  value: number;
  /** 参考事件 */
  referenceEvent?: string;
}

/**
 * 聚合条件
 */
export interface AggregateCondition {
  type: 'aggregate';
  /** 聚合函数 */
  function: 'sum' | 'avg' | 'min' | 'max' | 'count';
  /** 聚合字段路径 */
  fieldPath: string;
  /** 过滤条件 */
  filter?: EventCondition;
  /** 操作符 */
  operator: ConditionOperator;
  /** 比较值 */
  value: number;
  /** 时间窗口 */
  withinTime?: number;
}

/**
 * 单一条件
 */
export type SingleCondition = 
  | EventCondition 
  | StateCondition 
  | SequenceCondition 
  | CountCondition
  | TimeCondition
  | AggregateCondition;

/**
 * 条件组（AND/OR/NOT）
 */
export interface ConditionGroup {
  type: 'and' | 'or' | 'not';
  conditions: (SingleCondition | ConditionGroup)[];
}

/**
 * 规则条件
 */
export type RuleCondition = SingleCondition | ConditionGroup;

/**
 * 规则输出
 */
export interface RuleOutput {
  /** 分数变化（+/-） */
  scoreDelta?: number;
  /** 各维度分数 */
  dimensionScores?: Partial<Record<TeachingDimension, number>>;
  /** 标签 */
  tags?: string[];
  /** 反馈模板，供 LLM 使用 */
  feedbackTemplates?: string[];
  /** 判定标签：命中后由 judge() 统一解释为提示 / 推进 / 阻断 */
  judgment?: RuleJudgment;
  /** 元数据 */
  metadata?: {
    /** 置信度（0-1） */
    confidence: number;
    /** 是否需要证据链 */
    evidenceRequired?: boolean;
    /** 优先级覆盖 */
    priorityOverride?: number;
  };
}

/**
 * 规则执行控制
 */
export interface RuleExecution {
  /** 最大触发次数 */
  maxTriggers?: number;
  /** 冷却时间（毫秒） */
  cooldown?: number;
  /** 作用范围 */
  scope?: 'session' | 'task' | 'global';
  /** 是否异步执行 */
  async?: boolean;
  /** 失败时是否继续 */
  continueOnFail?: boolean;
}

/**
 * 完整的规则定义
 */
export interface DiagnosisRule {
  /** 规则唯一标识 */
  ruleId: RuleId;
  /** 规则名称 */
  name: string;
  /** 规则描述 */
  description: string;
  /** 优先级（1-10，越高越优先） */
  priority: number;
  /** 是否启用 */
  enabled: boolean;
  
  /** 教学维度 */
  teachingDimension: TeachingDimension;
  /** 子维度 */
  subDimension?: string;
  /** 知识点 */
  knowledgePoint?: string;
  /** 难度级别 */
  difficultyLevel: DifficultyLevel;
  
  /** 触发条件 */
  condition: RuleCondition;
  
  /** 诊断输出 */
  output: RuleOutput;
  
  /** 执行控制 */
  execution?: RuleExecution;
}

/**
 * AI 提问得分条目（独立于四大教学维度的评分类别）
 */
export interface AiScoreEntry {
  /** 主题（如 '比例尺'） */
  topic: string;
  /** 累计得分 */
  totalScore: number;
  /** 提问次数 */
  count: number;
  /** 关联的现有规则 id */
  matchedRuleId?: RuleId;
  /** 基准分（取规则 scoreDelta 的一半向上取整，递减至 0） */
  baseScore: number;
  /** 最近提问时间 */
  lastAt: number;
}

/**
 * 会话上下文
 */
export interface SessionContext {
  /** 会话ID */
  sessionId: string;
  /** 事件历史 */
  eventHistory: DiagnoseEvent[];
  /** 状态快照历史 */
  stateSnapshots: Map<string, unknown>;
  /** 规则触发记录 */
  ruleTriggers: Map<RuleId, RuleTriggerRecord[]>;
  /** 维度分数累计 */
  dimensionScores: Map<TeachingDimension, number>;
  /** AI 提问得分（独立类别，按主题聚合，不并入四大维度） */
  aiScores: Map<string, AiScoreEntry>;
  /** 当前任务 */
  currentTask?: {
    taskId: string;
    taskName: string;
    startTime: number;
  };
  /** 元数据 */
  metadata: {
    startTime: number;
    totalEvents: number;
    lastActivityTime: number;
    learningPath: string[];
  };
}

/**
 * 规则触发记录
 */
export interface RuleTriggerRecord {
  /** 触发时间 */
  timestamp: number;
  /** 触发事件ID */
  eventId: string;
  /** 触发结果 */
  result: DiagnosisResult;
  /** 会话上下文快照 */
  contextSnapshot?: unknown;
}

/**
 * 诊断结果
 */
export interface DiagnosisResult {
  /** 结果ID */
  resultId: string;
  /** 规则ID */
  ruleId: RuleId;
  /** 规则名称 */
  ruleName: string;
  /** 触发时间 */
  timestamp: number;
  
  /** 教学维度 */
  teachingDimension: TeachingDimension;
  /** 子维度 */
  subDimension?: string;
  
  /** 分数变化 */
  scoreDelta: number;
  /** 维度分数 */
  dimensionScores: Partial<Record<TeachingDimension, number>>;
  
  /** 标签 */
  tags: string[];
  /** 反馈模板 */
  feedbackTemplates: string[];
  
  /** 置信度 */
  confidence: number;
  /** 证据链 */
  evidence: DiagnosisEvidence[];
  
  /** 严重程度 */
  severity: 'info' | 'warning' | 'success' | 'error';

  /** 判定标签（规则未声明时为空，由 judge() 决定最终提示/推进/阻断） */
  judgment?: RuleJudgment;
}

/**
 * 诊断证据
 */
export interface DiagnosisEvidence {
  /** 证据类型 */
  type: 'event' | 'state' | 'pattern';
  /** 相关事件ID */
  eventIds: string[];
  /** 证据描述 */
  description: string;
  /** 详细数据 */
  data?: unknown;
}

/**
 * 诊断统计
 */
export interface DiagnosisStats {
  /** 总事件数 */
  totalEvents: number;
  /** 规则触发总数 */
  totalTriggers: number;
  /** 各维度分数 */
  dimensionScores: Record<TeachingDimension, number>;
  /** 规则触发统计 */
  ruleTriggerCounts: Record<RuleId, number>;
  /** 时间范围 */
  timeRange: {
    start: number;
    end: number;
  };
}

/**
 * 规则引擎配置
 */
export interface RuleEngineConfig {
  /** 是否启用 */
  enabled: boolean;
  /** 最大事件历史 */
  maxEventHistory: number;
  /** 规则冷却时间（毫秒） */
  defaultCooldown: number;
  /** 是否记录证据 */
  recordEvidence: boolean;
  /** 日志级别 */
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

/**
 * 默认配置
 */
export const DEFAULT_RULE_ENGINE_CONFIG: RuleEngineConfig = {
  enabled: true,
  maxEventHistory: 1000,
  defaultCooldown: 5000,
  recordEvidence: true,
  logLevel: 'info',
};
