import type { Layer } from '../types';
import type { RasterCategory, RasterGrid } from '../types/raster';
import type { AnalysisFailureModel, AnalysisResultCardModel } from '../analysis/analysisGuides';

/**
 * 分析任务链 — 契约类型
 *
 * 设计约束：
 * - 算法不重写，步骤只做「槽位 + 参数 + 既有函数调用」的编排。
 * - 数据槽默认「未满足」，不自动填示例数据。
 * - 每步结果写统一结果卡与历史（带 chainId / stepId）。
 */

/**
 * 内置链 id。字符串开口保留给工作流（wf-*）：图编辑器编译产物同样是
 * ChainTemplate / ChainRuntime，二者共用执行器，不能用两套 id 类型。
 */
export type ChainId = 'contour-map' | 'terrain-basic' | 'flood-risk' | (string & {});

export type SlotKind =
  | 'dem'
  | 'raster-continuous'
  | 'raster-categorical'
  | 'vector-point'
  | 'vector-line'
  | 'vector-polygon'
  | 'vector-any'
  | 'table'
  | 'layout';

export type SlotState = 'empty' | 'user' | 'sample' | 'upstream';

export interface DataRequirement {
  kind: SlotKind;
  required: boolean;
  label: string;
  hint: string;
  /** 该槽位由哪个上游步骤产出自动填充（空表示需要用户选择） */
  autoFrom?: string;
}

export interface DataSlot {
  state: SlotState;
  layerId?: string;
  layerName?: string;
  sourceStepId?: string;
  note?: string;
}

export type ParamKind = 'number' | 'select' | 'text' | 'checkbox';

/** 高级参数分组：方法 / 精度与性能 / 输出 */
export type ParamGroup = 'method' | 'precision' | 'output';

export const PARAM_GROUP_LABEL: Record<ParamGroup, string> = {
  method: '方法',
  precision: '精度与性能',
  output: '输出',
};

export interface StepParamSpec {
  key: string;
  label: string;
  kind: ParamKind;
  /** 默认值（历史字段；与 defaultValue 同义） */
  default: string;
  /** 默认值（新字段，优先读取） */
  defaultValue?: string;
  min?: number;
  max?: number;
  options?: Array<{ value: string; label: string }>;
  help: string;
  effect?: string;
  /** 会影响结果正确性的必需参数：基础区常显 */
  required?: boolean;
  /** 收进「高级设置」，默认折叠 */
  advanced?: boolean;
  /** 高级参数分组 */
  group?: ParamGroup;
  /** 默认值的推荐理由（展示给用户） */
  defaultReason?: string;
  /** 取值范围提示，如“8–512” */
  rangeHint?: string;
  /** 算法是否真实实现；false 时 UI 不可交互并展示原因 */
  implemented?: boolean;
  implementedReason?: string;
}

/** 读取参数的生效默认值（新字段优先） */
export function specDefault(spec: StepParamSpec): string {
  return spec.defaultValue ?? spec.default;
}

export interface StepOutput {
  slot: string;
  kind: SlotKind;
  name: string;
}

export interface ChainStep {
  id: string;
  title: string;
  /** 既有工具 key 或链内伪工具（symbol / label / layout / summary） */
  tool: string;
  role: 'compute' | 'ui';
  purpose: string;
  inputs: Record<string, DataRequirement>;
  outputs: StepOutput[];
  params: StepParamSpec[];
  /** 参数变化后需要失效的下游步骤 id */
  invalidates: string[];
  optional?: boolean;
  /** 自动模式下到这里必须停下来询问用户 */
  needsDecision?: boolean;
  guideKey?: string;
  honesty?: string;
  /** 跳转面板（role='ui' 时） */
  uiPanel?: 'layout' | 'analysis' | 'dem';
}

export interface ChainTemplate {
  id: ChainId;
  title: string;
  goal: string;
  audience: string;
  steps: ChainStep[];
  honesty: string;
  cannotClaim: string;
  /** 目的层匹配用的关键词（中文，小写化后做包含匹配） */
  intentTags?: string[];
  /** 生成默认参数（如等高距依赖 DEM 高差） */
  initialParams?(layers: Layer[]): Record<string, Record<string, string>>;
  /**
   * 控制程序树（v2 图编译产物）。缺省时 chainStore 走原有线性逻辑，
   * 现有内置链与线性工作流行为逐字节不变。
   * steps 仍是全部可执行步骤的扁平投影（文字视图 / 结果卡 / 单步试运行继续可用）。
   */
  program?: ProgramNode[];
}

/* ------------------------------------------------------------------ *
 * 控制程序（编译期产物，运行期由 chainStore 解释；结构化、无表达式字符串）
 * ------------------------------------------------------------------ */

export type PredicateCmp = '>' | '>=' | '<' | '<=' | '==' | '!=' | 'truthy' | 'falsy';

export interface PredicateLeaf {
  /** `${nodeId}.${factKey}` */
  fact: string;
  cmp: PredicateCmp;
  value?: string;
}

export interface ControlPredicate {
  op: 'and' | 'or';
  children: PredicateLeaf[];
}

export interface ProgramStep {
  kind: 'step';
  stepId: string;
}

export interface ProgramCondition {
  kind: 'condition';
  nodeId: string;
  title: string;
  predicate: ControlPredicate;
  onUnknown: 'stop' | 'false';
  onFalse: 'skip' | 'stop' | 'warn';
  /** 该条件 true/false 流出口上的流边 id（运行时据此激活合流入流） */
  trueFlows: string[];
  falseFlows: string[];
  then: ProgramNode[];
  else: ProgramNode[];
}

export interface ProgramMerge {
  kind: 'merge';
  nodeId: string;
  title: string;
  mode: 'and' | 'or';
  /** 入流 flowEdge id：运行时按「已激活流边」判定合流是否满足 */
  inflow: string[];
  children: ProgramNode[];
}

export interface ProgramLoop {
  kind: 'loop';
  nodeId: string;
  title: string;
  count: number;
  accumulate: 'separate' | 'last-only';
  /** loop 的 next 流出口流边 id（循环跑完后激活） */
  nextFlows: string[];
  body: ProgramNode[];
}

export type ProgramNode = ProgramStep | ProgramCondition | ProgramMerge | ProgramLoop;

/** 事实值：执行器声明并返回的只读量，供条件谓词使用 */
export type FactValue = number | string | boolean | null;

/** 一次执行的迭代作用域（P2 前置；不持久化） */
export interface IterationScope {
  containerId: string;
  /** 1 起 */
  index: number;
  total: number;
}

/** 控制容器的一次运行记录（不持久化，供图徽标 / 文字视图只读展示） */
export interface ControlRunState {
  id: string;
  kind: 'condition' | 'merge' | 'loop';
  title: string;
  status: 'idle' | 'running' | 'done' | 'skipped' | 'failed';
  /** condition：本次走了哪一支 */
  branch?: 'true' | 'false';
  /** condition：谓词求值说明（每片叶子一行） */
  detail?: string;
  /** loop：已完成的轮数 */
  completed?: number;
  /** loop：每轮明细 */
  iterations?: Array<{ index: number; status: 'done' | 'failed' | 'skipped'; durationMs: number; message?: string }>;
  message?: string;
}

export type ChainStepStatus = 'idle' | 'ready' | 'blocked' | 'running' | 'done' | 'failed' | 'skipped';

export interface StepRuntime {
  status: ChainStepStatus;
  startedAt?: number;
  durationMs?: number;
  message?: string;
  metrics?: Array<{ label: string; value: string }>;
  recordId?: string;
  layerIds?: string[];
  error?: { title: string; reason: string; fixes: string[] };
}

export type ChainStopReason =
  | 'missing-data'
  | 'missing-param'
  | 'invalid-param'
  | 'execution-failed'
  | 'needs-decision'
  | 'precondition-failed'
  | 'user-stopped';

export interface ChainStop {
  reason: ChainStopReason;
  stepId: string;
  message: string;
  fixes: string[];
}

export interface ChainRuntime {
  chainId: ChainId;
  slots: Record<string, DataSlot>;
  params: Record<string, string>;
  steps: Record<string, StepRuntime>;
  /** 执行器声明的事实（key = `${stepId}.${factKey}`）；条件谓词只读这里 */
  facts?: Record<string, FactValue>;
  /** 控制容器运行摘要（条件走向 / 循环轮次），不持久化 */
  controlRuns?: Record<string, ControlRunState>;
  activeStepId?: string;
  running: boolean;
  auto: boolean;
  stop?: ChainStop;
  dirtyFrom?: string;
  updatedAt: number;
}

export interface ChainValidationIssue {
  rule: string;
  level: 'error' | 'warn';
  stepId: string;
  slotId?: string;
  message: string;
  fixes: string[];
}

export interface ChainValidation {
  ok: boolean;
  issues: ChainValidationIssue[];
  blockedStepId?: string;
}

export interface StepExecOutput {
  slot: string;
  kind: SlotKind;
  layerId?: string;
  layerName?: string;
}

export interface StepExecResult {
  ok: boolean;
  /** 可选步骤因输入不足而主动跳过：不写结果卡/历史，也不产出图层 */
  skipped?: boolean;
  outputs?: StepExecOutput[];
  card?: AnalysisResultCardModel;
  failure?: AnalysisFailureModel;
  metrics?: Array<{ label: string; value: string }>;
  durationMs: number;
  message?: string;
  warnings?: string[];
  stop?: ChainStop;
  /** 步骤内部数据（供汇总步骤勾稽），只在本链缓存内使用 */
  data?: Record<string, unknown>;
  /** 执行器声明的事实（条件谓词唯一可读量；由 runStep 合并进 runtime.facts） */
  facts?: Record<string, FactValue>;
}

export interface StepExecContext {
  layers: Layer[];
  addLayer(layer: Layer): void;
  updateLayer(id: string, patch: Partial<Layer>): void;
  removeLayer(id: string): void;
  addHydroRaster(
    name: string,
    dataUrl: string,
    bbox: [number, number, number, number],
    grid?: RasterGrid,
    categories?: RasterCategory[],
    kind?: 'continuous' | 'categorical'
  ): void;
  selectLayer?(id: string | null): void;
  useSampleDem(): Promise<Layer | null>;
  openLayout(): void;
  /** 步骤缓存（同一链会话内复用上游产出） */
  cache: Map<string, unknown>;
  /**
   * 迭代作用域内的图层命名改写（无作用域时原样返回）。
   * 执行器只在需要按名字清理自己的产出时使用，避免误删其它轮的成果。
   */
  scopeName?(name: string): string;
}

export const slotKey = (stepId: string, reqId: string): string => `${stepId}:${reqId}`;

export function emptySlot(): DataSlot {
  return { state: 'empty' };
}
