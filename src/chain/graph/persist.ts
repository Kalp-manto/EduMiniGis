/**
 * 工作流持久化（localStorage）
 *
 * 存储键：minigis:workflows-v1（已保存列表），minigis:workflows-draft-v1（草稿）。
 * 内置链不落库：内置视图只读，编辑前先 fork 成 wf-* 工作流。
 * 导入导出为 JSON 文件；导入做路径级检查，报错精确到 nodes[3].tool 这类字段。
 *
 * schema 版本：写总是 v2（含 controls / flowEdges）；读兼容 v1——
 * v1 图没有控制结构，迁移只补空数组与版本号，节点/边/绑定/参数一字不改，
 * 因此旧图打开、编译、执行的产物与升级前完全一致。
 */
import { bindingKey, GRAPH_SCHEMA_VERSION } from './types';
import type { ControlKind, ControlNode, FlowEdge, WorkflowGraph } from './types';
import { toolSpec } from '../toolCatalog';
import { controlOutputs, isControlKind } from './control';

export const WORKFLOW_STORAGE_KEY = 'minigis:workflows-v1';
export const WORKFLOW_DRAFT_KEY = 'minigis:workflows-draft-v1';
export const MAX_WORKFLOWS = 50;

interface FileShape {
  schemaVersion: 1 | 2;
  items: WorkflowGraph[];
}

export interface SaveResult {
  ok: boolean;
  error?: string;
}

function store(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function makeWorkflowId(): string {
  return `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function serializeWorkflow(graph: WorkflowGraph): string {
  return JSON.stringify({ schemaVersion: GRAPH_SCHEMA_VERSION, items: [graph] }, null, 2);
}

function normalizeControl(raw: unknown): ControlNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<ControlNode>;
  if (typeof c.id !== 'string' || !c.id) return null;
  if (typeof c.kind !== 'string' || !isControlKind(c.kind)) return null;
  const pos = c.position;
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
  const out: ControlNode = {
    id: c.id,
    kind: c.kind as ControlKind,
    title: typeof c.title === 'string' && c.title ? c.title : c.id,
    position: { x: Number(pos.x), y: Number(pos.y) },
  };
  if (c.predicate && typeof c.predicate === 'object') {
    const pred = c.predicate as ControlNode['predicate'];
    if (pred && Array.isArray(pred.children)) {
      out.predicate = {
        op: pred.op === 'or' ? 'or' : 'and',
        children: pred.children
          .filter((l) => l && typeof l.fact === 'string' && l.fact.includes('.'))
          .map((l) => ({ fact: l.fact, cmp: l.cmp ?? '>', value: l.value })),
      };
    }
  }
  if (c.onUnknown === 'false' || c.onUnknown === 'stop') out.onUnknown = c.onUnknown;
  if (c.onFalse === 'skip' || c.onFalse === 'stop' || c.onFalse === 'warn') out.onFalse = c.onFalse;
  if (c.mergeMode === 'and' || c.mergeMode === 'or') out.mergeMode = c.mergeMode;
  if (typeof c.loopCount === 'string') out.loopCount = c.loopCount;
  else if (typeof c.loopCount === 'number' && Number.isFinite(c.loopCount)) out.loopCount = String(c.loopCount);
  if (c.accumulate === 'separate' || c.accumulate === 'last-only') out.accumulate = c.accumulate;
  return out;
}

function normalizeFlowEdge(raw: unknown): FlowEdge | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<FlowEdge>;
  if (typeof e.id !== 'string' || !e.id) return null;
  if (!e.from || typeof e.from.nodeId !== 'string' || typeof e.from.port !== 'string') return null;
  if (!e.to || typeof e.to.nodeId !== 'string') return null;
  return { id: e.id, from: { nodeId: e.from.nodeId, port: e.from.port }, to: { nodeId: e.to.nodeId } };
}

/**
 * v1 / v2 → 当前版本。
 * 结构不完整（没有 nodes 数组 / 没有 id）时返回 null，由调用方丢弃该条。
 * 不修改任何数据字段，只补缺省数组与版本号。
 */
export function migrateGraph(raw: unknown): WorkflowGraph | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Partial<WorkflowGraph> & { schemaVersion?: number };
  if (typeof g.id !== 'string' || !Array.isArray(g.nodes)) return null;
  const controls = Array.isArray(g.controls)
    ? g.controls.map(normalizeControl).filter((c): c is ControlNode => !!c)
    : [];
  const flowEdges = Array.isArray(g.flowEdges)
    ? g.flowEdges.map(normalizeFlowEdge).filter((e): e is FlowEdge => !!e)
    : [];
  const base = g as WorkflowGraph;
  return {
    ...base,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    title: typeof g.title === 'string' ? g.title : '未命名工作流',
    goal: typeof g.goal === 'string' ? g.goal : '',
    audience: typeof g.audience === 'string' ? g.audience : '',
    honesty: typeof g.honesty === 'string' ? g.honesty : '',
    cannotClaim: typeof g.cannotClaim === 'string' ? g.cannotClaim : '',
    edges: Array.isArray(g.edges) ? g.edges : [],
    bindings: g.bindings && typeof g.bindings === 'object' ? g.bindings : {},
    controls,
    flowEdges,
    updatedAt: typeof g.updatedAt === 'number' ? g.updatedAt : Date.now(),
  };
}

export function loadAll(): WorkflowGraph[] {
  const s = store();
  if (!s) return [];
  const raw = s.getItem(WORKFLOW_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<FileShape>;
    if (!Array.isArray(parsed.items)) return [];
    return parsed.items.map(migrateGraph).filter((g): g is WorkflowGraph => !!g);
  } catch {
    return [];
  }
}

function writeAll(items: WorkflowGraph[]): SaveResult {
  const s = store();
  if (!s) return { ok: false, error: '浏览器不支持本地存储，无法保存' };
  const file: FileShape = { schemaVersion: GRAPH_SCHEMA_VERSION, items };
  try {
    s.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify(file));
    return { ok: true };
  } catch (err) {
    const name = (err as { name?: string })?.name ?? '';
    if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') {
      return { ok: false, error: '本地存储空间不足，请删除旧工作流后重试' };
    }
    return { ok: false, error: `保存失败：${(err as Error)?.message ?? '未知错误'}` };
  }
}

/** 新增或覆盖（按 id）；超过 50 条拒绝写入 */
export function saveWorkflow(graph: WorkflowGraph): SaveResult {
  const items = loadAll();
  const idx = items.findIndex((g) => g.id === graph.id);
  if (idx >= 0) {
    items[idx] = { ...graph, updatedAt: Date.now() };
  } else {
    if (items.length >= MAX_WORKFLOWS) {
      return { ok: false, error: `最多保存 ${MAX_WORKFLOWS} 条工作流，请先删除旧条目` };
    }
    items.unshift({ ...graph, updatedAt: Date.now() });
  }
  return writeAll(items);
}

export function deleteWorkflow(id: string): SaveResult {
  return writeAll(loadAll().filter((g) => g.id !== id));
}

export function saveDraft(graph: WorkflowGraph): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(WORKFLOW_DRAFT_KEY, JSON.stringify({ ...graph, schemaVersion: GRAPH_SCHEMA_VERSION }));
  } catch {
    /* 草稿失败静默；正式保存会给出错误 */
  }
}

export function loadDraft(): WorkflowGraph | null {
  const s = store();
  if (!s) return null;
  const raw = s.getItem(WORKFLOW_DRAFT_KEY);
  if (!raw) return null;
  try {
    return migrateGraph(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  store()?.removeItem(WORKFLOW_DRAFT_KEY);
}

/** 导入前检查：返回带字段路径的错误列表，空数组表示可用 */
export function checkImportedGraph(input: unknown): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return ['文件内容不是对象'];
  const graph = input as Partial<WorkflowGraph>;
  const version = (input as { schemaVersion?: number }).schemaVersion;
  if (version !== 1 && version !== GRAPH_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 1 或 ${GRAPH_SCHEMA_VERSION}`);
  }
  if (typeof graph.id !== 'string' || !graph.id.trim()) errors.push('id 缺失');
  if (typeof graph.title !== 'string') errors.push('title 缺失');
  if (!Array.isArray(graph.nodes)) {
    errors.push('nodes 必须是数组');
    return errors;
  }
  if (!Array.isArray(graph.edges)) errors.push('edges 必须是数组');
  if (!graph.bindings || typeof graph.bindings !== 'object') errors.push('bindings 必须是对象');

  const nodes = graph.nodes;
  const ids = new Set<string>();
  nodes.forEach((n, i) => {
    const p = `nodes[${i}]`;
    if (!n || typeof n !== 'object') {
      errors.push(`${p} 不是对象`);
      return;
    }
    if (typeof n.id !== 'string' || !n.id) errors.push(`${p}.id 缺失`);
    else if (ids.has(n.id)) errors.push(`${p}.id 重复：${n.id}`);
    else ids.add(n.id);
    if (typeof n.tool !== 'string' || !toolSpec(n.tool)) errors.push(`${p}.tool 不存在于工具目录：${String(n.tool)}`);
    if (!n.position || !Number.isFinite(n.position.x) || !Number.isFinite(n.position.y)) {
      errors.push(`${p}.position 必须包含数值 x / y`);
    }
    if (!n.params || typeof n.params !== 'object') errors.push(`${p}.params 必须是对象`);
  });

  if (Array.isArray(graph.edges)) {
    graph.edges.forEach((e, i) => {
      const p = `edges[${i}]`;
      if (!e?.from?.nodeId || !e.from.port) errors.push(`${p}.from 缺失 nodeId / port`);
      if (!e?.to?.nodeId || !e.to.port) errors.push(`${p}.to 缺失 nodeId / port`);
      if (e?.from?.nodeId && !ids.has(e.from.nodeId)) errors.push(`${p}.from.nodeId 不存在：${e.from.nodeId}`);
      if (e?.to?.nodeId && !ids.has(e.to.nodeId)) errors.push(`${p}.to.nodeId 不存在：${e.to.nodeId}`);
      if (e?.from?.nodeId && e?.from?.port) {
        const from = nodes.find((n) => n.id === e.from.nodeId);
        if (from && !toolSpec(from.tool)?.outputs.some((o) => o.slot === e.from.port)) {
          errors.push(`${p}.from.port 不存在：${e.from.port}`);
        }
      }
      if (e?.to?.nodeId && e?.to?.port) {
        const to = nodes.find((n) => n.id === e.to.nodeId);
        if (to && !toolSpec(to.tool)?.inputs[e.to.port]) errors.push(`${p}.to.port 不存在：${e.to.port}`);
      }
    });
  }

  if (graph.bindings && typeof graph.bindings === 'object') {
    for (const [key, value] of Object.entries(graph.bindings)) {
      const idx = key.indexOf(':');
      if (idx <= 0) {
        errors.push(`bindings 键格式应为「节点:端口」：${key}`);
        continue;
      }
      const nodeId = key.slice(0, idx);
      const port = key.slice(idx + 1);
      if (!ids.has(nodeId)) errors.push(`bindings.${key} 引用了不存在的节点`);
      const node = graph.nodes.find((n) => n.id === nodeId);
      if (node && !toolSpec(node.tool)?.inputs[port]) errors.push(`bindings.${key} 引用了不存在的端口`);
      if (typeof value !== 'string' || !value) errors.push(`bindings.${key} 的图层 id 无效`);
    }
  }

  // 控制结构（v2）：可选；出现时逐项检查
  const controlIds = new Set<string>();
  if (graph.controls !== undefined) {
    if (!Array.isArray(graph.controls)) errors.push('controls 必须是数组');
    else
      graph.controls.forEach((c, i) => {
        const p = `controls[${i}]`;
        if (!c || typeof c !== 'object') {
          errors.push(`${p} 不是对象`);
          return;
        }
        if (typeof c.id !== 'string' || !c.id) errors.push(`${p}.id 缺失`);
        else if (ids.has(c.id) || controlIds.has(c.id)) errors.push(`${p}.id 与已有节点重复：${c.id}`);
        else controlIds.add(c.id);
        if (typeof c.kind !== 'string' || !isControlKind(c.kind)) errors.push(`${p}.kind 非法：${String(c.kind)}`);
        if (!c.position || !Number.isFinite(c.position.x) || !Number.isFinite(c.position.y)) {
          errors.push(`${p}.position 必须包含数值 x / y`);
        }
        if (c.kind === 'condition' && (!c.predicate || !Array.isArray(c.predicate.children))) {
          errors.push(`${p}.predicate 缺失`);
        }
      });
  }
  if (graph.flowEdges !== undefined) {
    if (!Array.isArray(graph.flowEdges)) errors.push('flowEdges 必须是数组');
    else
      graph.flowEdges.forEach((e, i) => {
        const p = `flowEdges[${i}]`;
        if (!e || typeof e !== 'object' || !e.from || !e.to) {
          errors.push(`${p} 结构缺失`);
          return;
        }
        if (!controlIds.has(e.from.nodeId)) errors.push(`${p}.from.nodeId 不是控制节点：${e.from.nodeId}`);
        else {
          const ctrl = (graph.controls ?? []).find((c) => c.id === e.from.nodeId);
          if (ctrl && !controlOutputs(ctrl.kind).some((o) => o.port === e.from.port)) {
            errors.push(`${p}.from.port 对控制节点非法：${e.from.port}`);
          }
        }
        if (!ids.has(e.to.nodeId) && !controlIds.has(e.to.nodeId)) {
          errors.push(`${p}.to.nodeId 不存在：${e.to.nodeId}`);
        }
      });
  }

  return errors;
}

/** 解析单文件（支持 {schemaVersion, items:[…]} 或直接一个图）；返回迁移后的 v2 图 */
export function parseWorkflowFile(text: string): { ok: true; graph: WorkflowGraph } | { ok: false; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`JSON 解析失败：${(err as Error).message}`] };
  }
  const candidate =
    parsed && typeof parsed === 'object' && Array.isArray((parsed as FileShape).items)
      ? (parsed as FileShape).items[0]
      : parsed;
  if (!candidate) return { ok: false, errors: ['文件里没有工作流'] };
  const errors = checkImportedGraph(candidate);
  if (errors.length) return { ok: false, errors };
  const graph = migrateGraph(candidate);
  if (!graph) return { ok: false, errors: ['工作流结构不完整（缺少 id 或 nodes）'] };
  return { ok: true, graph };
}

/** 给外部展示用：某端口的绑定键 */
export const portBindingKey = bindingKey;
