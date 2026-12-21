/**
 * 图形化任务链 — 图模型契约
 *
 * 唯一真相源是 WorkflowGraph（节点 + 边）。链（ChainTemplate）只是它的线性投影：
 * 图 → 链由 convert.ts 的 graphToTemplate 生成，链 → 图由 templateToGraph 生成。
 *
 * 约束：
 * - 节点 id 编译时直接作为 ChainStep.id；边不为 ChainStep 增加字段，
 *   编译时写成上游步骤的 DataRequirement.autoFrom。
 * - 端口不落库，一律由 toolCatalog 派生；图上只存"外部数据锚"的绑定（bindings）。
 * - 图侧只保存编辑态所需信息；运行时槽位/结果仍归 chainStore 与 analysisResultStore。
 *
 * v2 增量（控制结构）：
 * - 控制节点（conditions / merge / loop）单独放 `controls`，不混进 `nodes`：
 *   `nodes` 仍是纯数据工具节点，端口派生、R3/R4、autoFrom、文字视图全部按原语义工作。
 * - 控制流边走 `flowEdges`，与 `edges`（数据边）物理分离：
 *   不参与 kindAccepts、不占用数据端口、不写 autoFrom。
 * - v1 图（没有这两个字段）读取时由 persist.migrateGraph 补成空数组，语义不变。
 */
import type { ChainId, ChainValidationIssue, ControlPredicate, PredicateCmp, PredicateLeaf } from '../types';

export type { ControlPredicate, PredicateCmp, PredicateLeaf };

export type GraphNodeKind = 'tool' | 'output';

export interface GraphPosition {
  x: number;
  y: number;
}

export interface WorkflowNode {
  /** 图内唯一；编译时直接作为 ChainStep.id */
  id: string;
  /** 工具键；须存在于 toolCatalog */
  tool: string;
  /** 'output' 预留给 layout / 导出这类 sink */
  kind: GraphNodeKind;
  /** 用户可改名，默认取工具名 */
  title: string;
  position: GraphPosition;
  /** key → 字符串值，与 runtime.params 同构 */
  params: Record<string, string>;
  /**
   * 非边依赖的失效目标（内置链里 `invalidates` 中未被 autoFrom 表达的部分，
   * 例如「生成等高线」会让「布局出图」过期，但布局并不消费等高线端口）。
   * 新建节点不写；编译时与出边合并去重，保证内置链往返结构等价。
   */
  invalidates?: string[];
  collapsed?: boolean;
  /** 以下字段来自内置链，往返转换时原样保留，避免编译后结果卡归属变化 */
  purpose?: string;
  honesty?: string;
  guideKey?: string;
  uiPanel?: 'layout' | 'analysis' | 'dem';
  needsDecision?: boolean;
  optional?: boolean;
}

export interface WorkflowEdge {
  id: string;
  /** port = 上游 StepOutput.slot */
  from: { nodeId: string; port: string };
  /** port = 下游 inputs 的 key */
  to: { nodeId: string; port: string };
}

/* ------------------------------------------------------------------ *
 * 控制结构（schema v2）
 * ------------------------------------------------------------------ */

export type ControlKind = 'condition' | 'merge' | 'loop';

export interface ControlNode {
  id: string;
  kind: ControlKind;
  title: string;
  position: GraphPosition;
  /** kind='condition' 必填 */
  predicate?: ControlPredicate;
  /** 事实缺失（上游失败/跳过/未产出）时的策略：默认 stop，绝不静默当 false */
  onUnknown?: 'stop' | 'false';
  /** 条件不成立时对下游的处理：skip（默认）/ stop / warn */
  onFalse?: 'skip' | 'stop' | 'warn';
  /** kind='merge'：and = 所有入流激活才继续；or = 任一激活即继续 */
  mergeMode?: 'and' | 'or';
  /** kind='loop'：迭代次数（字符串落库，1–20） */
  loopCount?: string;
  /** kind='loop'：每轮产出保留策略 */
  accumulate?: 'separate' | 'last-only';
}

/** 控制流边：从控制节点的流出口指向目标节点（目标无端口，落在节点头部） */
export interface FlowEdge {
  id: string;
  from: { nodeId: string; port: string };
  to: { nodeId: string };
}

export interface WorkflowGraph {
  schemaVersion: 2;
  id: string;
  title: string;
  goal: string;
  audience: string;
  honesty: string;
  cannotClaim: string;
  intentTags?: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** 外部数据锚：`${nodeId}:${port}` → layerId（不参与拓扑，只用于 R3 判定与展示） */
  bindings: Record<string, string>;
  /** 控制节点（v2）；v1 图迁移后为空数组 */
  controls?: ControlNode[];
  /** 控制流边（v2）；v1 图迁移后为空数组 */
  flowEdges?: FlowEdge[];
  /** 若来自内置链 fork，记录来源 */
  builtinOf?: ChainId;
  updatedAt: number;
}

/** 编辑期问题：在链校验问题基础上补节点/端口/边定位信息 */
export interface GraphIssue extends ChainValidationIssue {
  nodeId: string;
  port?: string;
  edgeId?: string;
  /** 环等"一组对象"问题的高亮集合 */
  relatedNodeIds?: string[];
  relatedEdgeIds?: string[];
  origin: 'graph' | 'chain';
}

export interface GraphValidation {
  ok: boolean;
  issues: GraphIssue[];
}

export const GRAPH_SCHEMA_VERSION = 2 as const;

export const bindingKey = (nodeId: string, port: string): string => `${nodeId}:${port}`;
