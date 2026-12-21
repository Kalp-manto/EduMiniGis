/**
 * 图 ⇄ 链 双向转换
 *
 * templateToGraph：内置链 → 图（只读基线）。边由 DataRequirement.autoFrom 还原，
 *   未连线的输入端口在 runtime.slots 里已绑定图层时记为外部数据锚（bindings）。
 * graphToTemplate：图 → 线性 ChainTemplate。按拓扑序排列，autoFrom 由边生成，
 *   invalidates 由出边推导；节点参数通过 initialParams 传给 chainStore。
 *
 * 往返一致性（结构等价）：步骤数、每条输入的 kind / required / autoFrom、
 * 每条输出的 slot / kind、invalidates 集合完全一致。
 */
import type {
  ChainId,
  ChainRuntime,
  ChainStep,
  ChainTemplate,
  DataRequirement,
  StepOutput,
  StepParamSpec,
} from '../types';
import { specDefault } from '../types';
import { bindingKey, GRAPH_SCHEMA_VERSION } from './types';
import type { GraphIssue, WorkflowEdge, WorkflowGraph, WorkflowNode } from './types';
import { defaultParamValues, toolSpec } from '../toolCatalog';
import { kindAccepts } from './ports';
import { layeredLayout } from './layout';
import { layoutOfNode } from './geometry';
import { compileControlProgram } from './control';

export interface TemplateToGraphOptions {
  /** 覆盖图 id（内置链默认沿用 chainId，fork 时由调用方传入 wf-*） */
  id?: string;
  /** 用于读取外部数据锚与参数当前值；不传则用链默认值 */
  runtime?: ChainRuntime | null;
  /** 是否重新自动布局（默认 true；导入时保留原坐标用 false） */
  layout?: boolean;
}

function paramsOf(step: ChainStep, runtime?: ChainRuntime | null): Record<string, string> {
  const values: Record<string, string> = {};
  const catalogDefaults = defaultParamValues(step.tool);
  for (const spec of step.params) {
    values[spec.key] = runtime?.params[`${step.id}:${spec.key}`] ?? specDefault(spec);
  }
  for (const [key, value] of Object.entries(catalogDefaults)) {
    if (!(key in values)) values[key] = value;
  }
  return values;
}

function pickOutputPort(step: ChainStep, req: DataRequirement): string | null {
  const matched = step.outputs.find((o) => kindAccepts(req.kind, o.kind));
  return matched?.slot ?? step.outputs[0]?.slot ?? null;
}

function edgesOf(template: ChainTemplate): WorkflowEdge[] {
  const byId = new Map(template.steps.map((s) => [s.id, s]));
  const edges: WorkflowEdge[] = [];
  for (const step of template.steps) {
    for (const [reqId, req] of Object.entries(step.inputs)) {
      if (!req.autoFrom) continue;
      const upstream = byId.get(req.autoFrom);
      if (!upstream) continue;
      const port = pickOutputPort(upstream, req);
      if (!port) continue;
      edges.push({
        id: `e:${upstream.id}.${port}->${step.id}.${reqId}`,
        from: { nodeId: upstream.id, port },
        to: { nodeId: step.id, port: reqId },
      });
    }
  }
  return edges;
}

function bindingsOf(
  template: ChainTemplate,
  edges: WorkflowEdge[],
  runtime?: ChainRuntime | null
): Record<string, string> {
  const bindings: Record<string, string> = {};
  if (!runtime) return bindings;
  const linked = new Set(edges.map((e) => `${e.to.nodeId}:${e.to.port}`));
  for (const step of template.steps) {
    for (const reqId of Object.keys(step.inputs)) {
      const key = bindingKey(step.id, reqId);
      if (linked.has(key)) continue;
      const slot = runtime.slots[key];
      if (slot?.layerId && slot.state !== 'empty') bindings[key] = slot.layerId;
    }
  }
  return bindings;
}

/**
 * 图 → 运行态的链身份：副本图（有 builtinOf）沿用内置链 id，其余图用自己的 id。
 * 文字视图的数据槽同步到图的外部锚只认这一处推导，不在两边各写一套。
 */
export function runtimeChainIdOf(graph: WorkflowGraph): string {
  return graph.builtinOf ?? graph.id;
}

/** 内置链 → 图 */
export function templateToGraph(
  template: ChainTemplate,
  options: TemplateToGraphOptions = {}
): WorkflowGraph {
  const edges = edgesOf(template);
  // 出边已能表达的失效目标；其余（如布局出图）作为非边依赖挂在节点上
  const edgeTargets = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!edgeTargets.has(e.from.nodeId)) edgeTargets.set(e.from.nodeId, new Set());
    edgeTargets.get(e.from.nodeId)!.add(e.to.nodeId);
  }
  const nodes: WorkflowNode[] = template.steps.map((step) => {
    const covered = edgeTargets.get(step.id) ?? new Set<string>();
    const extras = step.invalidates.filter((t) => !covered.has(t));
    return {
      id: step.id,
      tool: step.tool,
      kind: step.role === 'ui' ? 'output' : 'tool',
      title: step.title,
      position: { x: 0, y: 0 },
      params: paramsOf(step, options.runtime),
      invalidates: extras.length ? extras : undefined,
      purpose: step.purpose,
      honesty: step.honesty,
      guideKey: step.guideKey,
      uiPanel: step.uiPanel,
      needsDecision: step.needsDecision,
      optional: step.optional,
    };
  });
  const bindings = bindingsOf(template, edges, options.runtime);
  const laid =
    options.layout === false
      ? nodes
      : layeredLayout(nodes, edges, {
          // 端口数/锚行数不同，节点真实高度 68~130 不等，固定 104 会让同列节点互相压住
          heightOf: (n) => layoutOfNode(n, edges, bindings).height,
        });
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    id: options.id ?? template.id,
    title: template.title,
    goal: template.goal,
    audience: template.audience,
    honesty: template.honesty,
    cannotClaim: template.cannotClaim,
    intentTags: template.intentTags ? [...template.intentTags] : undefined,
    nodes: laid,
    edges,
    bindings,
    builtinOf: options.id && options.id !== template.id ? (template.id as ChainId) : undefined,
    updatedAt: Date.now(),
  };
}

export interface GraphCompileResult {
  ok: boolean;
  template?: ChainTemplate;
  issues: GraphIssue[];
}

const issue = (
  rule: string,
  message: string,
  extra: Partial<GraphIssue> & { nodeId?: string } = {}
): GraphIssue => ({
  rule,
  level: 'error',
  stepId: extra.nodeId ?? '-',
  nodeId: extra.nodeId ?? '-',
  message,
  fixes: extra.fixes ?? [],
  origin: 'graph',
  ...extra,
});

/** 确定性的拓扑序：同层按 y、再按 x、最后按 id 排序 */
export function topologicalOrder(graph: WorkflowGraph): { order: string[]; cycle: string[] } {
  const ids = graph.nodes.map((n) => n.id);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  const valid = new Set(ids);
  for (const e of graph.edges) {
    if (!valid.has(e.from.nodeId) || !valid.has(e.to.nodeId)) continue;
    indegree.set(e.to.nodeId, (indegree.get(e.to.nodeId) ?? 0) + 1);
    out.get(e.from.nodeId)!.push(e.to.nodeId);
  }
  const ready = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  const sortReady = () =>
    ready.sort((a, b) => {
      const na = byId.get(a);
      const nb = byId.get(b);
      return (
        (na?.position.y ?? 0) - (nb?.position.y ?? 0) ||
        (na?.position.x ?? 0) - (nb?.position.x ?? 0) ||
        a.localeCompare(b)
      );
    });
  sortReady();
  const order: string[] = [];
  const pending = new Map(indegree);
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of out.get(id) ?? []) {
      const left = (pending.get(next) ?? 1) - 1;
      pending.set(next, left);
      if (left === 0) ready.push(next);
    }
    sortReady();
  }
  const cycle = ids.filter((id) => !order.includes(id));
  return { order, cycle };
}

function portKind(graph: WorkflowGraph, edge: WorkflowEdge): { source?: StepOutput; target?: DataRequirement } {
  const from = graph.nodes.find((n) => n.id === edge.from.nodeId);
  const to = graph.nodes.find((n) => n.id === edge.to.nodeId);
  return {
    source: from ? toolSpec(from.tool)?.outputs.find((o) => o.slot === edge.from.port) : undefined,
    target: to ? toolSpec(to.tool)?.inputs[edge.to.port] : undefined,
  };
}

/** 图 → 链；成环 / 端口悬空 / 工具未接入时拒绝编译（不抛异常） */
export function graphToTemplate(graph: WorkflowGraph): GraphCompileResult {
  const issues: GraphIssue[] = [];

  // R1 非空
  if (graph.nodes.length === 0) {
    issues.push(issue('R1', '工作流没有任何节点', { fixes: ['从左侧工具库拖入一个工具节点'] }));
  }

  // R2 id 唯一
  const seen = new Set<string>();
  for (const n of graph.nodes) {
    if (seen.has(n.id)) issues.push(issue('R2', `节点 id 重复：${n.id}`, { nodeId: n.id, fixes: ['修改节点 id'] }));
    seen.add(n.id);
  }

  // 工具存在且可执行
  for (const n of graph.nodes) {
    const spec = toolSpec(n.tool);
    if (!spec) {
      issues.push(
        issue('G-TOOL', `节点「${n.title}」的工具 ${n.tool} 不在工具目录中`, {
          nodeId: n.id,
          fixes: ['删除该节点，或先在 toolCatalog.ts 登记'],
        })
      );
    } else if (spec.execStatus === 'not-wired') {
      issues.push(
        issue('G-TOOL', `节点「${n.title}」的工具 ${n.tool} 尚未接入执行器，无法编译`, {
          nodeId: n.id,
          fixes: [spec.execNote ?? '先在 executors.ts 增加 case'],
        })
      );
    }
  }

  // R4 边端点与端口类型
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const incoming = new Map<string, WorkflowEdge>(); // `${node}:${port}` → edge（单端口单边）
  for (const e of graph.edges) {
    if (!nodeIds.has(e.from.nodeId) || !nodeIds.has(e.to.nodeId)) {
      issues.push(issue('R4', `连线指向不存在的节点：${e.id}`, { edgeId: e.id, fixes: ['删除该连线'] }));
      continue;
    }
    const { source, target } = portKind(graph, e);
    if (!source) {
      issues.push(
        issue('R4', `连线起点端口不存在：${e.from.nodeId}.${e.from.port}`, {
          edgeId: e.id,
          nodeId: e.from.nodeId,
          port: e.from.port,
          fixes: ['删除该连线并重新连接'],
        })
      );
      continue;
    }
    if (!target) {
      issues.push(
        issue('R4', `连线终点端口不存在：${e.to.nodeId}.${e.to.port}`, {
          edgeId: e.id,
          nodeId: e.to.nodeId,
          port: e.to.port,
          fixes: ['删除该连线并重新连接'],
        })
      );
      continue;
    }
    if (!kindAccepts(target.kind, source.kind)) {
      issues.push(
        issue('R4', `连线类型不兼容：${e.id}（${source.kind} → ${target.kind}）`, {
          edgeId: e.id,
          nodeId: e.to.nodeId,
          port: e.to.port,
          fixes: ['断开后改接类型匹配的端口，或插入转换节点'],
        })
      );
      continue;
    }
    incoming.set(bindingKey(e.to.nodeId, e.to.port), e);
  }

  // R14 成环
  const { order, cycle } = topologicalOrder(graph);
  if (cycle.length) {
    const cycleEdges = graph.edges.filter((e) => cycle.includes(e.from.nodeId) && cycle.includes(e.to.nodeId));
    issues.push(
      issue('R14', `工作流存在环，无法编译：${cycle.join(' → ')}`, {
        nodeId: cycle[0],
        relatedNodeIds: cycle,
        relatedEdgeIds: cycleEdges.map((e) => e.id),
        fixes: ['删除环上任意一条连线'],
      })
    );
  }

  // R3 必填输入既无边也无外部绑定
  for (const n of graph.nodes) {
    const spec = toolSpec(n.tool);
    if (!spec || spec.execStatus === 'not-wired') continue;
    for (const [port, input] of Object.entries(spec.inputs)) {
      if (!input.required) continue;
      if (incoming.has(bindingKey(n.id, port))) continue;
      if (graph.bindings[bindingKey(n.id, port)]) continue;
      issues.push(
        issue('R3', `节点「${n.title}」的必填端口「${input.label}」既未连线也未绑定数据`, {
          nodeId: n.id,
          port,
          fixes: ['从上游节点连线', '或在该端口上选择已导入的图层'],
        })
      );
    }
  }

  if (issues.some((i) => i.level === 'error')) return { ok: false, issues };

  // 控制结构（v2）：控制节点不进入 steps，只编译成程序树挂在 template.program。
  // 没有控制节点时 program 为空数组 → 运行期走原线性路径，行为不变。
  const controlCompile = compileControlProgram(graph);
  issues.push(...controlCompile.issues);
  if (issues.some((i) => i.level === 'error')) return { ok: false, issues };
  const program = controlCompile.program.length ? controlCompile.program : undefined;

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const steps: ChainStep[] = [];
  for (const id of order) {
    const node = byId.get(id);
    if (!node) continue;
    const spec = toolSpec(node.tool)!;
    const inputs: Record<string, DataRequirement> = {};
    for (const [port, base] of Object.entries(spec.inputs)) {
      const edge = incoming.get(bindingKey(node.id, port));
      inputs[port] = edge ? { ...base, autoFrom: edge.from.nodeId } : { ...base };
    }
    // 失效目标 = 非边依赖（内置链保留项）+ 出边；过滤已删除的节点
    const targets = [
      ...(node.invalidates ?? []),
      ...graph.edges.filter((e) => e.from.nodeId === node.id).map((e) => e.to.nodeId),
    ];
    const invalidates = [...new Set(targets)].filter((v) => byId.has(v));
    const outputs: StepOutput[] = spec.outputs.map((o) => ({ ...o }));
    // 参数默认值取节点当前值：内置链在步骤里改过的默认（如阈值 3000）编译回链后不能退回目录默认，
    // 否则图 → 链 → 图往返会丢值，情景任务的调参也被悄悄改掉。
    const params: StepParamSpec[] = spec.params.map((p) =>
      node.params[p.key] === undefined ? { ...p } : { ...p, default: node.params[p.key] }
    );
    const role: ChainStep['role'] = node.kind === 'output' || node.tool === 'layout' ? 'ui' : 'compute';
    // 派生 optional：所有输入均非必填、且确实接了上游边的普通计算节点才可跳过；
    // layout / sink 不派生（否则出图节点永远被跳过），无入边的参数生成节点（如 roi-define）也不派生，
    // 否则「所有输入都未满足」会让它被跳过，下游拿不到它本应由参数生成的输出。
    const hasIncoming = graph.edges.some((e) => e.to.nodeId === node.id);
    const derivedOptional =
      role !== 'ui' &&
      hasIncoming &&
      Object.keys(spec.inputs).length > 0 &&
      Object.values(spec.inputs).every((i) => !i.required);
    steps.push({
      id: node.id,
      title: node.title || spec.title,
      tool: node.tool,
      role,
      purpose: node.purpose ?? spec.summary,
      inputs,
      outputs,
      params,
      invalidates,
      optional: node.optional ?? (derivedOptional || undefined),
      needsDecision: node.needsDecision,
      guideKey: node.guideKey,
      honesty: node.honesty,
      uiPanel: node.uiPanel,
    });
  }

  const template: ChainTemplate = {
    id: graph.id as ChainId,
    title: graph.title,
    goal: graph.goal,
    audience: graph.audience,
    steps,
    honesty: graph.honesty,
    cannotClaim: graph.cannotClaim,
    intentTags: graph.intentTags ? [...graph.intentTags] : undefined,
    program,
    initialParams: () => {
      const out: Record<string, Record<string, string>> = {};
      for (const node of graph.nodes) {
        if (Object.keys(node.params).length) out[node.id] = { ...node.params };
      }
      return out;
    },
  };
  return { ok: true, template, issues };
}

/** 上游闭包（含起点）：沿入边反向收集，不包含下游 */
export function upstreamClosure(graph: WorkflowGraph, nodeId: string): Set<string> {
  const incoming = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!incoming.has(e.to.nodeId)) incoming.set(e.to.nodeId, []);
    incoming.get(e.to.nodeId)!.push(e.from.nodeId);
  }
  const seen = new Set<string>([nodeId]);
  const stack = [nodeId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const from of incoming.get(id) ?? []) {
      if (seen.has(from)) continue;
      seen.add(from);
      stack.push(from);
    }
  }
  return seen;
}

export interface NodeCompileResult extends GraphCompileResult {
  /** 参与编译的节点（目标节点 + 上游闭包） */
  nodeIds: string[];
}

/**
 * 单节点执行用的子图编译：只含目标节点与其上游闭包，不拖整张图。
 * 校验标准不变（同样的 R3 / 类型 / 成环规则），只是作用域收窄到闭包；
 * 模板 id 仍用图 id，执行记录才能归属回这张图。
 */
export function graphToNodeTemplate(graph: WorkflowGraph, nodeId: string): NodeCompileResult {
  const ids = upstreamClosure(graph, nodeId);
  const sub: WorkflowGraph = {
    ...graph,
    nodes: graph.nodes.filter((n) => ids.has(n.id)),
    edges: graph.edges.filter((e) => ids.has(e.from.nodeId) && ids.has(e.to.nodeId)),
    // 单节点试运行只跑「该节点 + 上游闭包」的线性闭包，不执行控制结构：
    // 否则条件/循环会拖着整段分支或整轮循环一起跑，超出「试运行」的语义。
    controls: [],
    flowEdges: [],
  };
  const result = graphToTemplate(sub);
  return { ...result, nodeIds: [...ids] };
}

/** 结构签名（验收 / 回归用）：只比较执行语义相关的字段，不含坐标与参数值 */
export interface StepSignature {
  id: string;
  tool: string;
  role: ChainStep['role'];
  inputs: Array<{ port: string; kind: string; required: boolean; autoFrom?: string }>;
  outputs: Array<{ slot: string; kind: string }>;
  invalidates: string[];
}

export function stepSignatures(template: ChainTemplate): StepSignature[] {
  return template.steps.map((s) => ({
    id: s.id,
    tool: s.tool,
    role: s.role,
    inputs: Object.entries(s.inputs)
      .map(([port, r]) => ({ port, kind: r.kind, required: r.required, autoFrom: r.autoFrom }))
      .sort((a, b) => a.port.localeCompare(b.port)),
    outputs: s.outputs.map((o) => ({ slot: o.slot, kind: o.kind })),
    invalidates: [...s.invalidates].sort(),
  }));
}

/** 供外部（执行接线）使用：图的外部数据锚按步骤/端口展开 */
export function externalBindings(graph: WorkflowGraph): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [key, layerId] of Object.entries(graph.bindings)) {
    const idx = key.indexOf(':');
    if (idx < 0) continue;
    const nodeId = key.slice(0, idx);
    const port = key.slice(idx + 1);
    if (!out[nodeId]) out[nodeId] = {};
    out[nodeId][port] = layerId;
  }
  return out;
}
