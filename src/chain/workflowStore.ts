/**
 * 图编辑器状态（编辑态）
 *
 * 与 chainStore 的分工：
 *   - 内置链视图：结构只读；参数与外部数据锚的修改同时写回 chainStore（共享执行态）。
 *   - 工作流视图：图是唯一真相源；保存到 minigis:workflows-v1。
 *
 * 撤销/重做只覆盖工作流视图的结构与参数编辑（内置链只读，不入栈）。
 */
import { create } from 'zustand';
import { USER_STOP_MESSAGE, useChainStore } from './chainStore';
import { useAppStore } from '../hooks/useAppStore';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { judge } from '../rules/judgment';
import { getChainTemplate } from './chains';
import { defaultParamValues, toolSpec } from './toolCatalog';
import { graphToNodeTemplate, graphToTemplate, runtimeChainIdOf, templateToGraph } from './graph/convert';
import { validateGraph } from './graph/validateGraph';
import { layeredLayout, COL_GAP, NODE_WIDTH } from './graph/layout';
import { layoutOfNode } from './graph/geometry';
import { bindingKey } from './graph/types';
import type { ControlKind, ControlNode, FlowEdge, GraphIssue, WorkflowGraph, WorkflowNode } from './graph/types';
import { CONTROL_KIND_LABEL, controlOutputs } from './graph/control';
import { canRedo, canUndo, commit, createHistory, redo, snapshot, undo } from './graph/history';
import type { HistoryState } from './graph/history';
import { describeIncompatibility, kindAccepts } from './graph/ports';
import {
  clearDraft,
  deleteWorkflow,
  loadAll,
  loadDraft,
  makeWorkflowId,
  saveDraft,
  saveWorkflow,
} from './graph/persist';
import type { ChainId } from './types';
import type { ChainRuntime, ChainTemplate } from './types';

export type WorkflowMode = 'builtin' | 'user';

export interface WorkflowToast {
  kind: 'ok' | 'error' | 'info';
  message: string;
}

export interface ConnectResult {
  ok: boolean;
  reason?: string;
}

/** 一次整图执行的过程记录：供助手回答「为什么慢 / 哪个节点最慢 / 上次结果」 */
export interface GraphRunSummary {
  graphId: string;
  startedAt: number;
  /** 整图总耗时（ms）：从点「执行全部」到最后一个节点结束 */
  totalMs: number;
  doneCount: number;
  failedCount: number;
  skippedCount: number;
  /** 按执行顺序（即整图串行顺序）记录每个节点的真实耗时与结果 */
  steps: Array<{ nodeId: string; title: string; status: string; durationMs?: number; message?: string }>;
  /** 若中途停下（缺数据 / 失败 / 用户停止），记录原因原文 */
  stopReason?: string;
  stopMessage?: string;
}

/**
 * 被拒绝的连线尝试。
 * 画布原来的 toast 一关就丢，导致「我刚才哪里操作错了」无从复盘；
 * 这里只保留最近 N 条，按图上节点标题与端口名落库，不无限增长。
 */
export interface RejectedConnect {
  graphId: string;
  at: number;
  fromNodeId: string;
  fromTitle: string;
  fromPort: string;
  fromPortLabel: string;
  toNodeId: string;
  toTitle: string;
  toPort: string;
  toPortLabel: string;
  reason: string;
}

/** 被拒连线记录的保留上限（超出淘汰最旧） */
const REJECTED_CONNECT_LIMIT = 50;

/**
 * 执行记录与被拒连线落 localStorage：
 * 复盘类问题（刚才哪里操作错 / 上次结果）需要在刷新后仍能追问，
 * 只放内存会让「刷新即失忆」。存不下就退回内存态，不阻断执行。
 */
const GRAPH_RUN_STORAGE_KEY = 'minigis:graph-run-v1';
const REJECTED_CONNECT_STORAGE_KEY = 'minigis:rejected-connects-v1';

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function loadGraphRun(): GraphRunSummary | null {
  const raw = storage()?.getItem(GRAPH_RUN_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GraphRunSummary;
    return parsed && typeof parsed.graphId === 'string' && Array.isArray(parsed.steps) ? parsed : null;
  } catch {
    return null;
  }
}

function saveGraphRun(run: GraphRunSummary): void {
  try {
    storage()?.setItem(GRAPH_RUN_STORAGE_KEY, JSON.stringify(run));
  } catch {
    /* 本地存储不可用 / 超额：保留内存态即可 */
  }
}

function loadRejectedConnects(): RejectedConnect[] {
  const raw = storage()?.getItem(REJECTED_CONNECT_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as RejectedConnect[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => !!r && typeof r.graphId === 'string')
      .slice(-REJECTED_CONNECT_LIMIT);
  } catch {
    return [];
  }
}

function saveRejectedConnects(list: RejectedConnect[]): void {
  try {
    storage()?.setItem(
      REJECTED_CONNECT_STORAGE_KEY,
      JSON.stringify(list.slice(-REJECTED_CONNECT_LIMIT))
    );
  } catch {
    /* 同上 */
  }
}

export interface WorkflowState {
  graph: WorkflowGraph | null;
  history: HistoryState<WorkflowGraph> | null;
  /** 最近一次整图执行的耗时与逐节点结果 */
  lastGraphRun: GraphRunSummary | null;
  /** 最近被拒绝的连线尝试（上限 REJECTED_CONNECT_LIMIT） */
  rejectedConnects: RejectedConnect[];
  mode: WorkflowMode;
  builtinId: ChainId | null;
  selection: { nodes: string[]; edges: string[] };
  viewport: { x: number; y: number; scale: number };
  /** 画布可视尺寸（由 GraphCanvas 的 ResizeObserver 写入），自动布局据此决定一行放几列 */
  canvasSize?: { w: number; h: number };
  issues: GraphIssue[];
  dirty: boolean;
  showNotWired: boolean;
  lastSavedAt: number | null;
  saved: WorkflowGraph[];
  paramMerge: { nodeId: string; key: string; at: number } | null;
  /** 从历史记录定位到工作流节点：图视图切过去并居中到该节点 */
  graphFocus: { chainId: string; nodeId: string | null; at: number } | null;
  toast: WorkflowToast | null;

  openBuiltin(id: ChainId): void;
  forkBuiltin(): void;
  newWorkflow(): void;
  openSaved(id: string): void;
  importGraph(graph: WorkflowGraph): void;
  restoreDraft(): void;
  refreshSaved(): void;
  removeSaved(id: string): void;
  setGraphTitle(title: string): void;
  /**
   * 历史记录 → 工作流节点：必要时载入该工作流，选中节点，编译成链并请求图视图聚焦。
   * 返回 false 表示本地找不到这份工作流（记录可能来自已删除的草稿）。
   * syncRuntime=false 用于助手刚改完图：此刻运行态还是旧链的，不能反向覆盖新绑定。
   */
  focusWorkflow(chainId: string, nodeId: string | null, syncRuntime?: boolean): boolean;

  addNode(tool: string, position: { x: number; y: number }): string | null;
  /** 放置控制节点（条件/合流/循环）；不传坐标时放在视口中心 */
  addControl(kind: ControlKind, position?: { x: number; y: number }): string | null;
  /** 修改控制节点属性（谓词 / 合流方式 / 循环次数 / 命名策略 / 标题） */
  setControlPatch(nodeId: string, patch: Partial<ControlNode>): void;
  /** 连一条控制流边（从控制节点流出口到任意节点，不占数据端口） */
  connectFlow(from: { nodeId: string; port: string }, toNodeId: string): ConnectResult;
  disconnectFlow(edgeId: string): void;
  moveNodes(ids: string[], dx: number, dy: number): void;
  removeSelection(): void;
  connect(
    from: { nodeId: string; port: string },
    to: { nodeId: string; port: string }
  ): ConnectResult;
  disconnect(edgeId: string): void;
  setNodeParam(nodeId: string, key: string, value: string): void;
  setNodeTitle(nodeId: string, title: string): void;
  setBinding(nodeId: string, port: string, layerId: string | null): void;
  autoLayout(): void;

  setSelection(nodes: string[], edges: string[]): void;
  setViewport(viewport: { x: number; y: number; scale: number }): void;
  setCanvasSize(w: number, h: number): void;
  setShowNotWired(value: boolean): void;
  refreshIssues(): void;

  undo(): void;
  redo(): void;
  save(): { ok: boolean; error?: string };
  clearToast(): void;

  /** 把共享执行态里已选好的数据槽 / 参数同步到图上（外部锚、内置链参数以 chainStore 为准） */
  syncFromRuntime(): void;
  /** 执行整张图：编译成链后复用 executeStep（与文字视图共享执行态） */
  runGraph(): Promise<void>;
  /** 试运行单个节点（不按顺序；上游未完成时按执行前校验拒绝） */
  runNode(nodeId?: string): Promise<void>;
  /** 停止：当前节点执行完成后停止 */
  stopGraph(): void;
}

function emptyGraph(): WorkflowGraph {
  return {
    schemaVersion: 2,
    id: makeWorkflowId(),
    title: '未命名工作流',
    goal: '新建的可编辑工作流',
    audience: '教学 / 自测',
    honesty: '由已有工具节点自由组合；结果可信度取决于输入数据与参数。',
    cannotClaim: '未运行前不产生任何结论。',
    nodes: [],
    edges: [],
    controls: [],
    flowEdges: [],
    bindings: {},
    updatedAt: Date.now(),
  };
}

function nextNodeId(graph: WorkflowGraph, tool: string): string {
  let i = 1;
  let id = `${tool}-${i}`;
  while (graph.nodes.some((n) => n.id === id)) {
    i += 1;
    id = `${tool}-${i}`;
  }
  return id;
}

function wouldCreateCycle(graph: WorkflowGraph, fromNode: string, toNode: string): boolean {
  if (fromNode === toNode) return true;
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!out.has(e.from.nodeId)) out.set(e.from.nodeId, []);
    out.get(e.from.nodeId)!.push(e.to.nodeId);
  }
  const stack = [toNode];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === fromNode) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of out.get(id) ?? []) stack.push(next);
  }
  return false;
}

function patchNode(graph: WorkflowGraph, nodeId: string, patch: Partial<WorkflowNode>): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    updatedAt: Date.now(),
  };
}

function nextControlId(graph: WorkflowGraph, kind: ControlKind): string {
  let i = 1;
  let id = `ctrl-${kind}-${i}`;
  while (
    graph.nodes.some((n) => n.id === id) ||
    (graph.controls ?? []).some((c) => c.id === id)
  ) {
    i += 1;
    id = `ctrl-${kind}-${i}`;
  }
  return id;
}

/** 流边与数据边一起判环：控制结构不能用回边表达（R14） */
function wouldCreateFlowCycle(graph: WorkflowGraph, fromNode: string, toNode: string): boolean {
  if (fromNode === toNode) return true;
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!out.has(e.from.nodeId)) out.set(e.from.nodeId, []);
    out.get(e.from.nodeId)!.push(e.to.nodeId);
  }
  for (const e of graph.flowEdges ?? []) {
    if (!out.has(e.from.nodeId)) out.set(e.from.nodeId, []);
    out.get(e.from.nodeId)!.push(e.to.nodeId);
  }
  const stack = [toNode];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === fromNode) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of out.get(id) ?? []) stack.push(next);
  }
  return false;
}

export interface BindingConflict {
  nodeId: string;
  port: string;
  graphLayerId: string;
  slotLayerId: string;
  /** 冲突时实际生效的一方 */
  winner: 'graph' | 'slot';
}

export interface BindingResolution {
  /** 运行态链既不是本图、也不是它的内置链时，不参与解析 */
  applicable: boolean;
  bindings: Record<string, string>;
  conflicts: BindingConflict[];
  changed: boolean;
}

/**
 * 解析外部数据锚：图的 bindings 与共享运行态（文字视图）的槽位谁是准。
 *
 * 边界：
 *   - 内置链只读视图（mode=builtin）：图只是运行态的镜像，槽位为准。
 *   - 运行态就是本图（chainId === graph.id）：文字视图刚交互过，槽位为准。
 *   - 副本图 + 运行态还停在内置链上（chainId === builtinOf）：图是用户正在编辑的产物，图为准，
 *     文字视图里给内置链选的数据只「吸收」图上还没有的锚，不覆盖图上已选的。
 *   - 槽位为空 / 只有上游产物（state=upstream）：保留图上已选的值，不当冲突。
 * 冲突不静默：返回 winner，由调用方给出可读提示。
 */
export function resolveBindings(
  graph: WorkflowGraph,
  mode: WorkflowMode,
  runtimeChainId: ChainId | null,
  runtime: ChainRuntime | null
): BindingResolution {
  const runtimeId = runtimeChainIdOf(graph);
  const applicable = !!runtime && (runtimeChainId === graph.id || runtimeChainId === runtimeId);
  if (!applicable) {
    return { applicable: false, bindings: { ...graph.bindings }, conflicts: [], changed: false };
  }
  // 文字视图槽位为准的两种情形
  const slotsWin = mode === 'builtin' || runtimeChainId === graph.id;
  const linked = new Set(graph.edges.map((e) => `${e.to.nodeId}:${e.to.port}`));
  const bindings: Record<string, string> = {};
  const conflicts: BindingConflict[] = [];

  for (const n of graph.nodes) {
    for (const port of Object.keys(toolSpec(n.tool)?.inputs ?? {})) {
      const key = bindingKey(n.id, port);
      if (linked.has(key)) continue;
      const slot = runtime!.slots[key];
      const slotLayerId =
        slot?.layerId && (slot.state === 'user' || slot.state === 'sample') ? slot.layerId : undefined;
      const graphLayerId = graph.bindings[key];
      if (!slotLayerId) {
        if (graphLayerId) bindings[key] = graphLayerId;
        continue;
      }
      if (!graphLayerId) {
        bindings[key] = slotLayerId;
        continue;
      }
      if (graphLayerId === slotLayerId) {
        bindings[key] = graphLayerId;
        continue;
      }
      if (slotsWin) {
        bindings[key] = slotLayerId;
        conflicts.push({ nodeId: n.id, port, graphLayerId, slotLayerId, winner: 'slot' });
      } else {
        bindings[key] = graphLayerId;
        conflicts.push({ nodeId: n.id, port, graphLayerId, slotLayerId, winner: 'graph' });
      }
    }
  }

  const changed =
    Object.keys(bindings).length !== Object.keys(graph.bindings).length ||
    Object.entries(bindings).some(([key, value]) => graph.bindings[key] !== value);
  return { applicable: true, bindings, conflicts, changed };
}

function conflictMessage(
  resolution: BindingResolution,
  graph: WorkflowGraph,
  layers: Array<{ id: string; name: string }>
): string | null {
  if (!resolution.conflicts.length) return null;
  const nameOf = (id: string) => layers.find((l) => l.id === id)?.name ?? id;
  const c = resolution.conflicts[0];
  const nodeTitle = graph.nodes.find((n) => n.id === c.nodeId)?.title ?? c.nodeId;
  const portLabel = toolSpec(graph.nodes.find((n) => n.id === c.nodeId)?.tool ?? '')?.inputs[c.port]?.label ?? c.port;
  const tail = resolution.conflicts.length > 1 ? `（共 ${resolution.conflicts.length} 处冲突）` : '';
  return c.winner === 'slot'
    ? `数据绑定以文字视图为准：「${nodeTitle}」的「${portLabel}」用「${nameOf(c.slotLayerId)}」，图上原选的「${nameOf(c.graphLayerId)}」未生效${tail}`
    : `数据绑定以图上的锚为准：「${nodeTitle}」的「${portLabel}」用「${nameOf(c.graphLayerId)}」，文字视图选的「${nameOf(c.slotLayerId)}」未生效${tail}`;
}

export const useWorkflowStore = create<WorkflowState>((set, get) => {
  /** 提交到历史栈（仅用户工作流）；内置视图直接替换 present，不产生撤销点 */
  const commitGraph = (next: WorkflowGraph, options: { history?: boolean; dirty?: boolean } = {}) => {
    const state = get();
    const withHistory = options.history !== false && state.mode === 'user';
    const history = withHistory
      ? commit(state.history ?? createHistory(state.graph ?? next), next)
      : { past: state.history?.past ?? [], present: next, future: [] };
    const issues = validateGraph(next).issues;
    set({
      graph: next,
      history,
      issues,
      dirty: options.dirty ?? (state.mode === 'user' ? true : state.dirty),
    });
    if (state.mode === 'user' && (options.dirty ?? true)) saveDraft(next);
  };

  const requireUser = (): { ok: false; reason: string } | null => {
    if (get().mode === 'builtin') {
      return { ok: false, reason: '内置链只读：请先点「创建副本」再编辑结构' };
    }
    if (!get().graph) return { ok: false, reason: '请先新建或打开一个工作流' };
    return null;
  };

  /** 记一条被拒连线：供助手复盘「刚才哪里操作错了」，超出上限淘汰最旧 */
  const noteRejectedConnect = (entry: Omit<RejectedConnect, 'graphId' | 'at'>) => {
    const graph = get().graph;
    if (!graph) return;
    const next = [...get().rejectedConnects, { ...entry, graphId: graph.id, at: Date.now() }].slice(
      -REJECTED_CONNECT_LIMIT
    );
    set({ rejectedConnects: next });
    saveRejectedConnects(next);
    diagnosisBus.emit({
      projectId: '',
      action: 'GRAPH_EDGE_REJECT',
      target: `graph_${graph.id}_edge`,
      parameters: {
        graphId: graph.id,
        fromNodeId: entry.fromNodeId,
        fromPort: entry.fromPort,
        toNodeId: entry.toNodeId,
        toPort: entry.toPort,
      },
      metadata: { source: 'user' },
    });
  };

  /** 绑定冲突的可读提示（同一句不重复弹，避免响应式同步刷屏） */
  const notifyConflicts = (graph: WorkflowGraph, resolution: BindingResolution) => {
    const message = conflictMessage(resolution, graph, useAppStore.getState().layers);
    if (!message) return;
    const cur = get().toast;
    if (cur?.message === message) return;
    set({ toast: { kind: 'error', message } });
  };

  /** 编译图并把链定义交给 chainStore（图与文字视图共用同一条运行态） */
  const prepareCompiled = (syncRuntime = true): ChainTemplate | null => {
    // 文字视图里选的数据 / 改的参数优先于打开图时快照下来的值
    if (syncRuntime) get().syncFromRuntime();
    const state = get();
    const graph = state.graph;
    if (!graph) return null;
    const result = graphToTemplate(graph);
    // 统一判定入口：图校验问题交给 judge() 解释为阻断，行为与原来的 result.ok 判定一致
    const gate = judge({ source: 'graph', subjectId: graph.id, issues: result.issues });
    if (!result.ok || !result.template || gate.verdict === 'block') {
      const errors = result.issues.filter((i) => i.level === 'error');
      set({
        issues: result.issues,
        toast: { kind: 'error', message: `无法执行：${errors.length} 条编译错误，见校验面板` },
      });
      diagnosisBus.emit({
        projectId: '',
        action: 'GRAPH_COMPILE_FAIL',
        target: `graph_${graph.id}`,
        parameters: {
          graphId: graph.id,
          errorCount: errors.length,
          rules: errors.map((i) => i.rule ?? 'unknown'),
        },
        metadata: { source: 'system' },
      });
      return null;
    }
    const params: Record<string, string> = {};
    for (const n of graph.nodes) {
      for (const [key, value] of Object.entries(n.params)) params[`${n.id}:${key}`] = value;
    }
    const chain = useChainStore.getState();
    if (chain.chainId !== graph.id) {
      chain.openCompiledTemplate(result.template, params, graph.bindings);
    } else {
      chain.refreshCompiledTemplate(result.template, params, graph.bindings);
    }
    return result.template;
  };

  /** 结构编辑后：已编译的同一条链里，把受影响的步骤标记为待执行 */
  const invalidateRuntime = (ids: string[]) => {
    const state = get();
    if (state.mode !== 'user' || !state.graph) return;
    const chain = useChainStore.getState();
    if (chain.chainId !== state.graph.id) return;
    chain.markStale(ids);
  };

  /** 图上的下游闭包（含起点），用于「上游改动使下游失效」 */
  const downstreamOf = (graph: WorkflowGraph, ids: string[]): string[] => {
    const out = new Map<string, string[]>();
    for (const e of graph.edges) {
      if (!out.has(e.from.nodeId)) out.set(e.from.nodeId, []);
      out.get(e.from.nodeId)!.push(e.to.nodeId);
    }
    const seen = new Set(ids);
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop()!;
      for (const next of out.get(id) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        stack.push(next);
      }
    }
    return [...seen];
  };

  return {
    graph: null,
    history: null,
    lastGraphRun: loadGraphRun(),
    rejectedConnects: loadRejectedConnects(),
    mode: 'user',
    builtinId: null,
    selection: { nodes: [], edges: [] },
    viewport: { x: 0, y: 0, scale: 1 },
    issues: [],
    dirty: false,
    showNotWired: false,
    lastSavedAt: null,
    saved: [],
    paramMerge: null,
    graphFocus: null,
    toast: null,

    openBuiltin(id) {
      const template = getChainTemplate(id);
      if (!template) {
        set({ toast: { kind: 'error', message: `链 ${id} 不存在` } });
        return;
      }
      const chain = useChainStore.getState();
      const runtime = chain.chainId === id ? chain.runtime : null;
      const graph = templateToGraph(template, { runtime });
      set({
        graph,
        history: createHistory(graph),
        mode: 'builtin',
        builtinId: id,
        selection: { nodes: [], edges: [] },
        viewport: { x: 0, y: 0, scale: 1 },
        issues: validateGraph(graph).issues,
        dirty: false,
        paramMerge: null,
      });
    },

    forkBuiltin() {
      const state = get();
      if (!state.graph) return;
      const graph = snapshot(state.graph);
      graph.id = makeWorkflowId();
      graph.builtinOf = state.builtinId ?? undefined;
      graph.title = `${graph.title}（副本）`;
      graph.updatedAt = Date.now();
      set({
        graph,
        history: createHistory(graph),
        mode: 'user',
        builtinId: null,
        selection: { nodes: [], edges: [] },
        issues: validateGraph(graph).issues,
        dirty: true,
        toast: { kind: 'ok', message: '已创建可编辑副本，原内置链不受影响' },
      });
      saveDraft(graph);
    },

    newWorkflow() {
      const graph = emptyGraph();
      set({
        graph,
        history: createHistory(graph),
        mode: 'user',
        builtinId: null,
        selection: { nodes: [], edges: [] },
        viewport: { x: 0, y: 0, scale: 1 },
        issues: validateGraph(graph).issues,
        dirty: true,
        paramMerge: null,
      });
      saveDraft(graph);
    },

    openSaved(id) {
      const graph = loadAll().find((g) => g.id === id);
      if (!graph) {
        set({ toast: { kind: 'error', message: '未找到该工作流' } });
        return;
      }
      set({
        graph,
        history: createHistory(graph),
        mode: 'user',
        builtinId: null,
        selection: { nodes: [], edges: [] },
        viewport: { x: 0, y: 0, scale: 1 },
        issues: validateGraph(graph).issues,
        dirty: false,
        lastSavedAt: graph.updatedAt,
        toast: { kind: 'ok', message: `已打开：${graph.title}` },
      });
    },

    restoreDraft() {
      const draft = loadDraft();
      if (!draft) {
        set({ toast: { kind: 'info', message: '没有未保存的草稿' } });
        return;
      }
      set({
        graph: draft,
        history: createHistory(draft),
        mode: 'user',
        builtinId: draft.builtinOf ?? null,
        selection: { nodes: [], edges: [] },
        issues: validateGraph(draft).issues,
        dirty: true,
        toast: { kind: 'info', message: '已恢复上次未保存的草稿' },
      });
    },

    importGraph(graph) {
      set({
        graph,
        history: createHistory(graph),
        mode: 'user',
        builtinId: graph.builtinOf ?? null,
        selection: { nodes: [], edges: [] },
        viewport: { x: 0, y: 0, scale: 1 },
        issues: validateGraph(graph).issues,
        dirty: true,
        toast: { kind: 'ok', message: `已导入：${graph.title}` },
      });
    },

    setGraphTitle(title) {
      const state = get();
      if (!state.graph || state.mode === 'builtin') return;
      commitGraph({ ...state.graph, title, updatedAt: Date.now() });
    },

    refreshSaved() {
      set({ saved: loadAll() });
    },

    removeSaved(id) {
      const result = deleteWorkflow(id);
      if (!result.ok) {
        set({ toast: { kind: 'error', message: result.error ?? '删除失败' } });
        return;
      }
      set({ saved: loadAll(), toast: { kind: 'ok', message: '已删除' } });
    },

    focusWorkflow(chainId, nodeId, syncRuntime = true) {
      let graph = get().graph;
      if (!graph || graph.id !== chainId) {
        const draft = loadDraft();
        const found =
          loadAll().find((g) => g.id === chainId) ?? (draft && draft.id === chainId ? draft : null);
        if (!found) {
          set({ toast: { kind: 'error', message: `找不到工作流 ${chainId}（可能已删除）` } });
          return false;
        }
        graph = found;
        set({
          graph,
          history: createHistory(graph),
          mode: 'user',
          builtinId: graph.builtinOf ?? null,
          selection: { nodes: [], edges: [] },
          viewport: { x: 0, y: 0, scale: 1 },
          issues: validateGraph(graph).issues,
          dirty: false,
        });
      }
      if (nodeId) set({ selection: { nodes: [nodeId], edges: [] } });
      // 浮窗要能渲染图视图，需要先把图编译成链（与点运行同一套编译产物）
      prepareCompiled(syncRuntime);
      useChainStore.setState({ chainOpen: true, minimized: false });
      set({ graphFocus: { chainId, nodeId, at: Date.now() } });
      return true;
    },

    addNode(tool, position) {
      const guard = requireUser();
      if (guard) {
        set({ toast: { kind: 'error', message: guard.reason } });
        return null;
      }
      const state = get();
      const graph = state.graph!;
      const spec = toolSpec(tool);
      if (!spec) {
        set({ toast: { kind: 'error', message: `未知工具：${tool}` } });
        return null;
      }
      if (spec.execStatus === 'not-wired' && !state.showNotWired) {
        set({ toast: { kind: 'error', message: '该工具尚未接入执行器，打开「显示未接入」后才能放置' } });
        return null;
      }
      const id = nextNodeId(graph, tool);
      const node: WorkflowNode = {
        id,
        tool,
        kind: tool === 'layout' ? 'output' : 'tool',
        title: spec.title,
        position,
        params: defaultParamValues(tool),
      };
      commitGraph({ ...graph, nodes: [...graph.nodes, node], updatedAt: Date.now() });
      set({ selection: { nodes: [id], edges: [] } });
      return id;
    },

    addControl(kind, position) {
      const guard = requireUser();
      if (guard) {
        set({ toast: { kind: 'error', message: guard.reason } });
        return null;
      }
      const state = get();
      const graph = state.graph!;
      const view = state.viewport;
      const canvas = state.canvasSize;
      const center = {
        x: canvas ? Math.max(0, (canvas.w / 2 - view.x) / view.scale - 104) : 240,
        y: canvas ? Math.max(0, (canvas.h / 2 - view.y) / view.scale - 32) : 200,
      };
      const id = nextControlId(graph, kind);
      const control: ControlNode = {
        id,
        kind,
        title: CONTROL_KIND_LABEL[kind],
        position: position ?? center,
      };
      if (kind === 'condition') {
        control.predicate = { op: 'and', children: [] };
        control.onFalse = 'skip';
        control.onUnknown = 'stop';
      }
      if (kind === 'merge') control.mergeMode = 'and';
      if (kind === 'loop') {
        control.loopCount = '2';
        control.accumulate = 'separate';
      }
      commitGraph({ ...graph, controls: [...(graph.controls ?? []), control], updatedAt: Date.now() });
      set({ selection: { nodes: [id], edges: [] } });
      return id;
    },

    setControlPatch(nodeId, patch) {
      const state = get();
      const graph = state.graph;
      if (!graph) return;
      const control = (graph.controls ?? []).find((c) => c.id === nodeId);
      if (!control) return;
      const nextControl: ControlNode = { ...control, ...patch };
      const next: WorkflowGraph = {
        ...graph,
        controls: (graph.controls ?? []).map((c) => (c.id === nodeId ? nextControl : c)),
        updatedAt: Date.now(),
      };
      if (state.mode === 'builtin') {
        set({ graph: next, issues: validateGraph(next).issues });
        return;
      }
      commitGraph(next);
    },

    connectFlow(from, toNodeId) {
      const guard = requireUser();
      if (guard) return { ok: false, reason: guard.reason };
      const graph = get().graph;
      if (!graph) return { ok: false, reason: '请先打开一个工作流' };
      const control = (graph.controls ?? []).find((c) => c.id === from.nodeId);
      if (!control) return { ok: false, reason: '流边只能从控制节点出发' };
      if (!controlOutputs(control.kind).some((p) => p.port === from.port)) {
        return { ok: false, reason: `控制节点「${control.title}」没有该流出口` };
      }
      const exists =
        graph.nodes.some((n) => n.id === toNodeId) || (graph.controls ?? []).some((c) => c.id === toNodeId);
      if (!exists) return { ok: false, reason: '目标节点不存在' };
      if (toNodeId === from.nodeId) return { ok: false, reason: '不能把控制节点连到自己' };
      if ((graph.flowEdges ?? []).some((e) => e.from.nodeId === from.nodeId && e.from.port === from.port && e.to.nodeId === toNodeId)) {
        return { ok: false, reason: '这条流边已存在' };
      }
      if (wouldCreateFlowCycle(graph, from.nodeId, toNodeId)) {
        return { ok: false, reason: '会形成环：控制结构请用容器表达，不要用回边' };
      }
      const edge: FlowEdge = {
        id: `f:${from.nodeId}.${from.port}->${toNodeId}`,
        from: { ...from },
        to: { nodeId: toNodeId },
      };
      commitGraph({ ...graph, flowEdges: [...(graph.flowEdges ?? []), edge], updatedAt: Date.now() });
      diagnosisBus.emit({
        projectId: '',
        action: 'GRAPH_FLOW_CONNECT',
        target: `graph_${graph.id}_flow`,
        parameters: { graphId: graph.id, fromNodeId: from.nodeId, fromPort: from.port, toNodeId },
        metadata: { source: 'user' },
      });
      return { ok: true };
    },

    disconnectFlow(edgeId) {
      const guard = requireUser();
      if (guard) {
        set({ toast: { kind: 'error', message: guard.reason } });
        return;
      }
      const graph = get().graph;
      if (!graph) return;
      const removed = (graph.flowEdges ?? []).find((e) => e.id === edgeId);
      commitGraph({
        ...graph,
        flowEdges: (graph.flowEdges ?? []).filter((e) => e.id !== edgeId),
        updatedAt: Date.now(),
      });
      set({ selection: { nodes: [], edges: [] } });
      if (!removed) return;
      // 与 connectFlow 对称：断开控制流边也要留痕，否则控制流只有「连」没有「断」
      diagnosisBus.emit({
        projectId: '',
        action: 'GRAPH_FLOW_DISCONNECT',
        target: `graph_${graph.id}_flow`,
        parameters: {
          graphId: graph.id,
          fromNodeId: removed.from.nodeId,
          fromPort: removed.from.port,
          toNodeId: removed.to.nodeId,
        },
        metadata: { source: 'user' },
      });
    },

    moveNodes(ids, dx, dy) {
      const state = get();
      if (!state.graph || !ids.length) return;
      if (dx === 0 && dy === 0) return;
      const idSet = new Set(ids);
      const moved: WorkflowGraph = {
        ...state.graph,
        nodes: state.graph.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n
        ),
        controls: (state.graph.controls ?? []).map((c) =>
          idSet.has(c.id) ? { ...c, position: { x: c.position.x + dx, y: c.position.y + dy } } : c
        ),
        updatedAt: Date.now(),
      };
      // 拖动只在结束时提交一次；内置视图不允许移动（只读结构）
      if (state.mode === 'builtin') return;
      commitGraph(moved);
    },

    removeSelection() {
      const guard = requireUser();
      if (guard) {
        set({ toast: { kind: 'error', message: guard.reason } });
        return;
      }
      const state = get();
      const graph = state.graph!;
      const nodes = new Set(state.selection.nodes);
      const edges = new Set(state.selection.edges);
      if (!nodes.size && !edges.size) return;
      const nextEdges = graph.edges.filter(
        (e) =>
          !edges.has(e.id) &&
          !nodes.has(e.from.nodeId) &&
          !nodes.has(e.to.nodeId)
      );
      const nextNodes = graph.nodes.filter((n) => !nodes.has(n.id));
      const nextControls = (graph.controls ?? []).filter((c) => !nodes.has(c.id));
      const alive = new Set([...nextNodes.map((n) => n.id), ...nextControls.map((c) => c.id)]);
      const nextFlowEdges = (graph.flowEdges ?? []).filter(
        (e) => !edges.has(e.id) && alive.has(e.from.nodeId) && alive.has(e.to.nodeId)
      );
      const bindings: Record<string, string> = {};
      for (const [key, value] of Object.entries(graph.bindings)) {
        const nodeId = key.slice(0, key.indexOf(':'));
        if (!nodes.has(nodeId)) bindings[key] = value;
      }
      commitGraph({
        ...graph,
        nodes: nextNodes,
        edges: nextEdges,
        controls: nextControls,
        flowEdges: nextFlowEdges,
        bindings,
        updatedAt: Date.now(),
      });
      invalidateRuntime(nextNodes.map((n) => n.id));
      set({ selection: { nodes: [], edges: [] } });
    },

    connect(from, to) {
      const state = get();
      const current = state.graph;
      const fromNode = current?.nodes.find((n) => n.id === from.nodeId);
      const toNode = current?.nodes.find((n) => n.id === to.nodeId);
      const source = fromNode ? toolSpec(fromNode.tool)?.outputs.find((o) => o.slot === from.port) : undefined;
      const target = toNode ? toolSpec(toNode.tool)?.inputs[to.port] : undefined;
      /** 被拒时落一条记录（含真实节点标题 / 端口名），供助手复盘 */
      const reject = (reason: string): ConnectResult => {
        noteRejectedConnect({
          fromNodeId: from.nodeId,
          fromTitle: fromNode?.title ?? from.nodeId,
          fromPort: from.port,
          fromPortLabel: source?.name ?? from.port,
          toNodeId: to.nodeId,
          toTitle: toNode?.title ?? to.nodeId,
          toPort: to.port,
          toPortLabel: target?.label ?? to.port,
          reason,
        });
        return { ok: false, reason };
      };

      const guard = requireUser();
      if (guard) return reject(guard.reason);
      const graph = current!;
      if (!fromNode || !toNode) {
        const fromCtrl = (graph.controls ?? []).find((c) => c.id === from.nodeId);
        const toCtrl = (graph.controls ?? []).find((c) => c.id === to.nodeId);
        if (fromCtrl || toCtrl) return reject('控制节点不能接数据边：请从流出口（虚线）连线，不占用数据端口');
        return reject('连线端点不存在');
      }
      if (!source) return reject('连线起点端口不存在');
      if (!target) return reject('连线终点端口不存在');
      if (!kindAccepts(target.kind, source.kind)) {
        return reject(`类型不兼容：${describeIncompatibility(target.kind, source.kind)}`);
      }
      if (wouldCreateCycle(graph, from.nodeId, to.nodeId)) {
        return reject('会形成环：这条连线让下游又指回了上游');
      }
      const kept = graph.edges.filter(
        (e) => !(e.to.nodeId === to.nodeId && e.to.port === to.port)
      );
      const edge = {
        id: `e:${from.nodeId}.${from.port}->${to.nodeId}.${to.port}`,
        from: { ...from },
        to: { ...to },
      };
      commitGraph({ ...graph, edges: [...kept, edge], updatedAt: Date.now() });
      invalidateRuntime(downstreamOf({ ...graph, edges: [...kept, edge] }, [to.nodeId]));
      diagnosisBus.emit({
        projectId: '',
        action: 'GRAPH_EDGE_CONNECT',
        target: `graph_${graph.id}_edge`,
        parameters: {
          graphId: graph.id,
          fromNodeId: from.nodeId,
          fromPort: from.port,
          toNodeId: to.nodeId,
          toPort: to.port,
          replaced: graph.edges.length - kept.length,
        },
        metadata: { source: 'user' },
      });
      return { ok: true };
    },

    disconnect(edgeId) {
      const guard = requireUser();
      if (guard) {
        set({ toast: { kind: 'error', message: guard.reason } });
        return;
      }
      const state = get();
      if (!state.graph) return;
      const removed = state.graph.edges.find((e) => e.id === edgeId);
      const next = {
        ...state.graph,
        edges: state.graph.edges.filter((e) => e.id !== edgeId),
        updatedAt: Date.now(),
      };
      commitGraph(next);
      if (removed) invalidateRuntime(downstreamOf(next, [removed.to.nodeId]));
      set({ selection: { nodes: [], edges: [] } });
      if (removed) {
        diagnosisBus.emit({
          projectId: '',
          action: 'GRAPH_EDGE_DISCONNECT',
          target: `graph_${state.graph.id}_edge`,
          parameters: {
            graphId: state.graph.id,
            edgeId,
            fromNodeId: removed.from.nodeId,
            toNodeId: removed.to.nodeId,
          },
          metadata: { source: 'user' },
        });
      }
    },

    setNodeParam(nodeId, key, value) {
      const state = get();
      const graph = state.graph;
      if (!graph) return;
      const node = graph.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const nextNode = { ...node, params: { ...node.params, [key]: value } };
      const next: WorkflowGraph = {
        ...graph,
        nodes: graph.nodes.map((n) => (n.id === nodeId ? nextNode : n)),
        updatedAt: Date.now(),
      };

      if (state.mode === 'builtin') {
        // 内置链：结构只读，参数写回共享执行态
        useChainStore.getState().setParam(nodeId, key, value);
        set({ graph: next, issues: validateGraph(next).issues });
        return;
      }

      const now = Date.now();
      const merge =
        state.paramMerge &&
        state.paramMerge.nodeId === nodeId &&
        state.paramMerge.key === key &&
        now - state.paramMerge.at < 800;
      const history = state.history ?? createHistory(next);
      const merged: HistoryState<WorkflowGraph> = merge
        ? { ...history, present: next }
        : commit(history, next);
      // 连续拖动合并为一次改动记录，避免滑杆刷屏
      if (!merge) {
        diagnosisBus.emit({
          projectId: '',
          action: 'GRAPH_PARAM_CHANGE',
          target: `graph_${graph.id}_node_${nodeId}`,
          parameters: { graphId: graph.id, nodeId, paramKey: key, [key]: value },
          metadata: { source: 'user' },
        });
      }
      set({
        graph: next,
        history: merged,
        issues: validateGraph(next).issues,
        dirty: true,
        paramMerge: { nodeId, key, at: now },
      });
      saveDraft(next);
      // 已编译的同一条链：参数写进运行态，并按出边使下游失效
      if (useChainStore.getState().chainId === graph.id) {
        useChainStore.getState().setParam(nodeId, key, value);
        invalidateRuntime(downstreamOf(next, [nodeId]));
      }
    },

    setNodeTitle(nodeId, title) {
      const state = get();
      if (!state.graph) return;
      const next = patchNode(state.graph, nodeId, { title });
      commitGraph(next);
    },

    setBinding(nodeId, port, layerId) {
      const state = get();
      const graph = state.graph;
      if (!graph) return;
      const key = bindingKey(nodeId, port);
      const bindings = { ...graph.bindings };

      if (state.mode === 'builtin') {
        if (layerId) useChainStore.getState().selectSlot(nodeId, port, layerId);
        else useChainStore.getState().clearSlot(nodeId, port);
        const slot = useChainStore.getState().runtime?.slots[key];
        if (layerId && slot?.layerId !== layerId) {
          set({ toast: { kind: 'error', message: '该图层类型与该端口不匹配，未绑定' } });
          return;
        }
      }

      if (layerId) bindings[key] = layerId;
      else delete bindings[key];
      const next = { ...graph, bindings, updatedAt: Date.now() };
      if (state.mode === 'builtin') {
        set({ graph: next, issues: validateGraph(next).issues });
      } else {
        commitGraph(next);
        // 运行态身份要按 builtinOf 对齐：副本图（wf-*）在文字视图里跑的是内置链，
        // 只写 graph.bindings 会在点运行时被 syncFromRuntime 覆盖掉，表现为「选了数据却报缺数据」
        const chain = useChainStore.getState();
        const runtimeChainId = runtimeChainIdOf(graph);
        if (chain.chainId === graph.id || chain.chainId === runtimeChainId) {
          if (layerId) useChainStore.getState().selectSlot(nodeId, port, layerId);
          else useChainStore.getState().clearSlot(nodeId, port);
          const slot = useChainStore.getState().runtime?.slots[key];
          if (layerId && slot?.layerId !== layerId) {
            set({ toast: { kind: 'error', message: '该图层类型与该端口不匹配，未绑定' } });
            return;
          }
          invalidateRuntime(downstreamOf(next, [nodeId]));
        }
      }
    },

    autoLayout() {
      const state = get();
      if (!state.graph || !state.graph.nodes.length) return;
      const { edges, bindings } = state.graph;
      const width = state.canvasSize?.w ?? 0;
      // 一行能放下几列：(可视宽 - 左右留白 + 列间距) / (节点宽 + 列间距)
      const maxColumns =
        width > 0
          ? Math.max(1, Math.floor((width - 80 + COL_GAP) / (NODE_WIDTH + COL_GAP)))
          : undefined;
      const nodes = layeredLayout(state.graph.nodes, edges, {
        maxColumns,
        // 端口行 / 锚行数量不同，节点真实高度 68~130 不等
        heightOf: (n) => layoutOfNode(n, edges, bindings).height,
      });
      const next = { ...state.graph, nodes, updatedAt: Date.now() };
      if (state.mode === 'builtin') {
        set({ graph: next });
      } else {
        commitGraph(next);
      }
      set({ toast: { kind: 'info', message: '已重新自动布局' } });
    },

    setSelection(nodes, edges) {
      set({ selection: { nodes, edges } });
    },

    setViewport(viewport) {
      set({ viewport });
    },

    setCanvasSize(w, h) {
      const prev = get().canvasSize;
      if (prev && prev.w === w && prev.h === h) return;
      set({ canvasSize: { w, h } });
    },

    setShowNotWired(value) {
      set({ showNotWired: value });
    },

    refreshIssues() {
      const graph = get().graph;
      set({ issues: graph ? validateGraph(graph).issues : [] });
    },

    undo() {
      const state = get();
      if (state.mode !== 'user' || !state.history) return;
      const history = undo(state.history);
      if (history === state.history) return;
      const graph = history.present;
      set({
        history,
        graph,
        issues: validateGraph(graph).issues,
        dirty: true,
        selection: { nodes: [], edges: [] },
      });
      saveDraft(graph);
    },

    redo() {
      const state = get();
      if (state.mode !== 'user' || !state.history) return;
      const history = redo(state.history);
      if (history === state.history) return;
      const graph = history.present;
      set({
        history,
        graph,
        issues: validateGraph(graph).issues,
        dirty: true,
        selection: { nodes: [], edges: [] },
      });
      saveDraft(graph);
    },

    save() {
      const state = get();
      if (!state.graph) return { ok: false, error: '没有可保存的工作流' };
      if (state.mode === 'builtin') return { ok: false, error: '内置链只读，请先创建副本' };
      const errors = validateGraph(state.graph).issues.filter((i) => i.level === 'error');
      const result = saveWorkflow(state.graph);
      if (!result.ok) {
        set({ toast: { kind: 'error', message: result.error ?? '保存失败' } });
        return result;
      }
      clearDraft();
      set({
        dirty: false,
        lastSavedAt: Date.now(),
        saved: loadAll(),
        toast: {
          kind: 'ok',
          message: errors.length
            ? `已保存（仍有 ${errors.length} 条错误，执行前需修正）`
            : '已保存',
        },
      });
      return { ok: true };
    },

    clearToast() {
      set({ toast: null });
    },

    syncFromRuntime() {
      const state = get();
      const graph = state.graph;
      if (!graph) return;
      const chain = useChainStore.getState();
      const runtime = chain.runtime;
      if (!runtime) return;
      // 副本图的 id 是 wf-*，身份要与文字视图的内置链（builtinOf）对齐才同步；
      // 副本跑过一次后运行态 chainId 变成自己的 id，两种都接受。
      const resolution = resolveBindings(graph, state.mode, chain.chainId, runtime);
      if (!resolution.applicable) return;

      // 内置链只读：参数以 chainStore 为准（文字视图改过的参数不能被打开图时的快照盖掉）
      let nodes = graph.nodes;
      if (state.mode === 'builtin') {
        nodes = graph.nodes.map((n) => {
          const spec = toolSpec(n.tool);
          if (!spec) return n;
          let params: Record<string, string> | null = null;
          for (const p of spec.params) {
            const value = runtime.params[`${n.id}:${p.key}`];
            if (value === undefined || value === n.params[p.key]) continue;
            params = params ?? { ...n.params };
            params[p.key] = value;
          }
          return params ? { ...n, params } : n;
        });
      }

      const sameBindings =
        Object.keys(resolution.bindings).length === Object.keys(graph.bindings).length &&
        Object.entries(resolution.bindings).every(([key, value]) => graph.bindings[key] === value);
      if (sameBindings && nodes.every((n, i) => n === graph.nodes[i])) {
        if (resolution.conflicts.length) notifyConflicts(graph, resolution);
        return;
      }

      const next: WorkflowGraph = { ...graph, nodes, bindings: resolution.bindings };
      set({ graph: next, issues: validateGraph(next).issues });
      if (resolution.conflicts.length) notifyConflicts(next, resolution);
    },

    async runGraph() {
      if (useChainStore.getState().runtime?.running) {
        set({ toast: { kind: 'info', message: '正在执行：如需中断请点「停止（当前节点完成后）」' } });
        return;
      }
      const graph = get().graph;
      if (!prepareCompiled()) return;
      set({ toast: { kind: 'info', message: '已开始执行：状态与文字视图共享' } });
      const startedAt = Date.now();
      const t0 = typeof performance !== 'undefined' ? performance.now() : startedAt;
      await useChainStore.getState().startRunAll();
      const finished = useChainStore.getState();
      const snapshot = finished.getSnapshot();
      // 整图总耗时：执行确实发生过才记录，避免把上一次的数字挂到这次失败上
      if (graph && snapshot) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const run: GraphRunSummary = {
          graphId: graph.id,
          startedAt,
          totalMs: Math.max(0, Math.round(now - t0)),
          doneCount: snapshot.doneCount,
          failedCount: snapshot.steps.filter((s) => s.status === 'failed').length,
          skippedCount: snapshot.steps.filter((s) => s.status === 'skipped').length,
          steps: snapshot.steps.map((s) => ({
            nodeId: s.id,
            title: s.title,
            status: s.status,
            durationMs: s.durationMs,
            message: s.message,
          })),
          stopReason: finished.runtime?.stop?.reason,
          stopMessage: finished.runtime?.stop?.message,
        };
        set({ lastGraphRun: run });
        saveGraphRun(run);
        diagnosisBus.emit({
          projectId: '',
          action: 'GRAPH_RUN_END',
          target: `graph_${run.graphId}`,
          parameters: {
            graphId: run.graphId,
            doneCount: run.doneCount,
            failedCount: run.failedCount,
            skippedCount: run.skippedCount,
            totalMs: run.totalMs,
            stopReason: run.stopReason ?? '',
          },
          metadata: { source: 'user', duration: run.totalMs },
        });
      }
      const stop = finished.runtime?.stop;
      if (stop?.reason === 'needs-decision') {
        set({ toast: { kind: 'info', message: `${stop.message}；到文字视图确认后继续` } });
      } else if (stop?.reason === 'execution-failed') {
        set({ toast: { kind: 'error', message: stop.message } });
      }
    },

    async runNode(nodeId) {
      const state = get();
      const id = nodeId ?? state.selection.nodes[0];
      if (!id) {
        set({ toast: { kind: 'info', message: '请先在画布上选中一个节点' } });
        return;
      }
      if (useChainStore.getState().runtime?.running) {
        set({ toast: { kind: 'info', message: '正在执行：当前节点完成后再试运行' } });
        return;
      }
      // 先把文字视图的槽位 / 参数同步进图，避免「图里选的锚被运行态覆盖」
      get().syncFromRuntime();
      const graph = get().graph;
      if (!graph) return;
      const node = graph.nodes.find((n) => n.id === id);
      if (!node) {
        set({ toast: { kind: 'error', message: `画布上没有节点 ${id}` } });
        return;
      }

      // 整图能编译：沿用整链运行态（与「执行全部」共用同一份编译产物）
      const full = graphToTemplate(graph);
      if (full.ok && full.template) {
        if (!prepareCompiled()) return;
        const ok = await useChainStore.getState().runSingleStep(id);
        if (ok) {
          set({ toast: { kind: 'ok', message: `节点「${node.title}」试运行完成` } });
        } else {
          const stop = useChainStore.getState().runtime?.stop;
          set({
            toast: { kind: 'error', message: `节点「${node.title}」试运行未通过：${stop?.message ?? '见文字视图'}` },
          });
        }
        return;
      }

      // 整图编译失败（常见：图里还有别的孤立/缺数据节点）：只编译该节点与其上游闭包。
      // 校验标准不放宽——闭包里缺必填锚、类型不符照样拒绝。
      const sub = graphToNodeTemplate(graph, id);
      if (!sub.ok || !sub.template) {
        const errors = sub.issues.filter((i) => i.level === 'error');
        set({
          issues: sub.issues,
          toast: {
            kind: 'error',
            message: `无法试运行「${node.title}」：该节点及其上游有 ${errors.length} 条编译错误，见校验面板`,
          },
        });
        return;
      }
      const params: Record<string, string> = {};
      for (const n of graph.nodes) {
        if (!sub.nodeIds.includes(n.id)) continue;
        for (const [key, value] of Object.entries(n.params)) params[`${n.id}:${key}`] = value;
      }
      const ok = await useChainStore
        .getState()
        .runIsolatedStep(sub.template, params, graph.bindings, id);
      const stop = useChainStore.getState().runtime?.stop;
      const scope =
        sub.nodeIds.length > 1
          ? `只编译该节点及其上游 ${sub.nodeIds.length} 个节点`
          : '只编译该节点';
      if (ok) {
        set({ toast: { kind: 'ok', message: `节点「${node.title}」试运行完成（${scope}）` } });
      } else {
        set({
          toast: { kind: 'error', message: `节点「${node.title}」试运行未通过：${stop?.message ?? '见文字视图'}` },
        });
      }
    },

    stopGraph() {
      useChainStore.getState().stopRun();
      set({ toast: { kind: 'info', message: USER_STOP_MESSAGE } });
    },
  };
});

/** 供画布/工具栏读：能否撤销重做（zustand selector 里不要新建对象） */
export function workflowCanUndo(state: WorkflowState): boolean {
  return state.mode === 'user' && !!state.history && canUndo(state.history);
}

export function workflowCanRedo(state: WorkflowState): boolean {
  return state.mode === 'user' && !!state.history && canRedo(state.history);
}

/** 编译（只读派生，不写 store） */
export function compileWorkflow(graph: WorkflowGraph | null) {
  if (!graph) return { ok: false, issues: [] as GraphIssue[] };
  return graphToTemplate(graph);
}


