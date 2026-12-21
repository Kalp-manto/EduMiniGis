/**
 * 控制结构编译与校验（图侧）
 *
 * - 控制节点单独存 `graph.controls`，控制流边单独存 `graph.flowEdges`；
 * - 本文件把「控制节点 + 流边 + 数据边」编译成链上的结构化程序树（ChainTemplate.program）；
 * - 同时提供 R16–R21 校验：分支/合流/循环的结构合法性。
 *
 * 分支归属用可达性计算（沿数据边 + 流边）：
 *   true 支 = 从 condition 的 true 流出目标可达的节点 − 从 false 目标可达的节点 − 合流及其下游
 *   false 支同理；合流节点接管它的下游区域，按 and/or 决定是否继续。
 * 循环体 = 从 loop 的 body 目标可达的节点 − 从 next 目标可达的节点。
 * 这些规则保证每个工具节点在程序树里只出现一次。
 */
import type { StepOutput } from '../types';
import type {
  ControlKind,
  ControlNode,
  FlowEdge,
  GraphIssue,
  GraphPosition,
  WorkflowGraph,
} from './types';
import type { ChainTemplate, ControlPredicate, ProgramNode } from '../types';
import { factsOfTool, describePredicate } from '../control/facts';
import { toolSpec } from '../toolCatalog';
import { NODE_HEADER, PORT_ROW } from './geometry';
import { NODE_WIDTH } from './layout';

export const CONTROL_KIND_LABEL: Record<ControlKind, string> = {
  condition: '条件分支',
  merge: '合流',
  loop: '循环',
};

export const CONTROL_ICON: Record<ControlKind, string> = {
  condition: '◇',
  merge: '⋈',
  loop: '↻',
};

export interface ControlPort {
  port: string;
  label: string;
}

/** 控制节点的流出口（y 与数状态节点头部端口行一致） */
export function controlOutputs(kind: ControlKind): ControlPort[] {
  if (kind === 'condition') {
    return [
      { port: 'true', label: '是' },
      { port: 'false', label: '否' },
    ];
  }
  if (kind === 'loop') {
    return [
      { port: 'body', label: '循环体' },
      { port: 'next', label: '循环后' },
    ];
  }
  return [{ port: 'next', label: '继续' }];
}

export function isControlKind(value: string): value is ControlKind {
  return value === 'condition' || value === 'merge' || value === 'loop';
}

/** 控制节点连线端点坐标（世界坐标） */
export function controlPortPoint(control: ControlNode, port: string): { x: number; y: number } | null {
  const list = controlOutputs(control.kind);
  const idx = list.findIndex((p) => p.port === port);
  if (idx < 0) return null;
  return { x: control.position.x + NODE_WIDTH, y: control.position.y + NODE_HEADER + idx * PORT_ROW + PORT_ROW / 2 };
}

/** 数据节点的「流入口」点（节点头部左侧） */
export function flowInPoint(position: GraphPosition): { x: number; y: number } {
  return { x: position.x, y: position.y + NODE_HEADER / 2 };
}

const issue = (
  rule: string,
  level: 'error' | 'warn',
  message: string,
  extra: Partial<GraphIssue> & { nodeId?: string } = {}
): GraphIssue => ({
  rule,
  level,
  stepId: extra.nodeId ?? '-',
  nodeId: extra.nodeId ?? '-',
  message,
  fixes: extra.fixes ?? [],
  origin: 'graph',
  ...extra,
});

interface GraphIndex {
  ids: Set<string>;
  controlById: Map<string, ControlNode>;
  /** 数据边 + 流边合并后的出边（可达性/拓扑都用它） */
  out: Map<string, string[]>;
  indegree: Map<string, number>;
  flowTargets: Map<string, Map<string, string[]>>;
  flowInto: Map<string, FlowEdge[]>;
}

function indexGraph(graph: WorkflowGraph): GraphIndex {
  const controlById = new Map((graph.controls ?? []).map((c) => [c.id, c]));
  const ids = new Set<string>([...graph.nodes.map((n) => n.id), ...controlById.keys()]);
  const out = new Map<string, string[]>(Array.from(ids, (id) => [id, []]));
  const indegree = new Map<string, number>(Array.from(ids, (id) => [id, 0]));
  const flowTargets = new Map<string, Map<string, string[]>>();
  const flowInto = new Map<string, FlowEdge[]>();

  const add = (from: string, to: string) => {
    if (!ids.has(from) || !ids.has(to)) return;
    out.get(from)!.push(to);
    indegree.set(to, (indegree.get(to) ?? 0) + 1);
  };
  for (const e of graph.edges) add(e.from.nodeId, e.to.nodeId);
  for (const e of graph.flowEdges ?? []) {
    add(e.from.nodeId, e.to.nodeId);
    if (!flowTargets.has(e.from.nodeId)) flowTargets.set(e.from.nodeId, new Map());
    const byPort = flowTargets.get(e.from.nodeId)!;
    if (!byPort.has(e.from.port)) byPort.set(e.from.port, []);
    byPort.get(e.from.port)!.push(e.to.nodeId);
    if (!flowInto.has(e.to.nodeId)) flowInto.set(e.to.nodeId, []);
    flowInto.get(e.to.nodeId)!.push(e);
  }
  return { ids, controlById, out, indegree, flowTargets, flowInto };
}

function reachFrom(idx: GraphIndex, starts: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of idx.out.get(id) ?? []) stack.push(next);
  }
  return seen;
}

function topological(idx: GraphIndex): { order: string[]; cycle: string[] } {
  const pending = new Map(idx.indegree);
  const ready = Array.from(idx.ids).filter((id) => (pending.get(id) ?? 0) === 0);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of idx.out.get(id) ?? []) {
      const left = (pending.get(next) ?? 1) - 1;
      pending.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return { order, cycle: Array.from(idx.ids).filter((id) => !order.includes(id)) };
}

/** 某控制口的下游目标 */
function targetsOf(idx: GraphIndex, nodeId: string, port: string): string[] {
  return idx.flowTargets.get(nodeId)?.get(port) ?? [];
}

function loopCountOf(control: ControlNode): number {
  const n = Math.round(Number(control.loopCount ?? '1'));
  if (!Number.isFinite(n)) return 1;
  return Math.min(20, Math.max(1, n));
}

export interface ControlCompileResult {
  program: ProgramNode[];
  issues: GraphIssue[];
}

/**
 * 图 → 控制程序树。
 * 没有控制节点时返回空 program（调用方据此走原线性执行路径）。
 */
export function compileControlProgram(graph: WorkflowGraph): ControlCompileResult {
  const controls = graph.controls ?? [];
  const idx = indexGraph(graph);
  const issues: GraphIssue[] = [];
  if (!controls.length) return { program: [], issues };

  const { order, cycle } = topological(idx);
  const cycleOnFlow =
    cycle.some((id) => idx.controlById.has(id)) ||
    (graph.flowEdges ?? []).some((e) => cycle.includes(e.from.nodeId) && cycle.includes(e.to.nodeId));
  if (cycle.length && cycleOnFlow) {
    issues.push(
      issue('R14', 'error', `控制流与数据边一起构成环：${cycle.join(' → ')}`, {
        nodeId: cycle[0],
        relatedNodeIds: cycle,
        fixes: ['控制结构用容器表达，不要用回边；删除环上任意一条连线'],
      })
    );
    return { program: [], issues };
  }

  const assigned = new Set<string>();
  const flowIds = (nodeId: string, port: string): string[] =>
    (graph.flowEdges ?? []).filter((e) => e.from.nodeId === nodeId && e.from.port === port).map((e) => e.id);
  const emit = (candidates?: Set<string>): ProgramNode[] => {
    const list = order.filter((id) => !assigned.has(id) && (!candidates || candidates.has(id)));
    const out: ProgramNode[] = [];
    for (const id of list) {
      if (assigned.has(id)) continue;
      const control = idx.controlById.get(id);
      if (!control) {
        assigned.add(id);
        out.push({ kind: 'step', stepId: id });
        continue;
      }
      assigned.add(id);
      if (control.kind === 'condition') {
        const tReach = reachFrom(idx, targetsOf(idx, id, 'true'));
        const fReach = reachFrom(idx, targetsOf(idx, id, 'false'));
        const merges = controls.filter((c) => c.kind === 'merge' && tReach.has(c.id) && fReach.has(c.id));
        const mergeDown = reachFrom(idx, merges.map((m) => m.id));
        const thenSet = new Set(Array.from(tReach).filter((x) => !fReach.has(x) && !mergeDown.has(x)));
        const elseSet = new Set(Array.from(fReach).filter((x) => !tReach.has(x) && !mergeDown.has(x)));
        out.push({
          kind: 'condition',
          nodeId: id,
          title: control.title,
          predicate: control.predicate ?? { op: 'and', children: [] },
          onUnknown: control.onUnknown === 'false' ? 'false' : 'stop',
          onFalse: control.onFalse ?? 'skip',
          trueFlows: flowIds(id, 'true'),
          falseFlows: flowIds(id, 'false'),
          then: emit(thenSet),
          else: emit(elseSet),
        });
        continue;
      }
      if (control.kind === 'merge') {
        const down = new Set(Array.from(reachFrom(idx, [id])).filter((x) => x !== id));
        out.push({
          kind: 'merge',
          nodeId: id,
          title: control.title,
          mode: control.mergeMode === 'or' ? 'or' : 'and',
          inflow: (idx.flowInto.get(id) ?? []).map((e) => e.id),
          children: emit(down),
        });
        continue;
      }
      const bodyReach = reachFrom(idx, targetsOf(idx, id, 'body'));
      const nextReach = reachFrom(idx, targetsOf(idx, id, 'next'));
      const bodySet = new Set(Array.from(bodyReach).filter((x) => !nextReach.has(x)));
      out.push({
        kind: 'loop',
        nodeId: id,
        title: control.title,
        count: loopCountOf(control),
        accumulate: control.accumulate === 'last-only' ? 'last-only' : 'separate',
        nextFlows: flowIds(id, 'next'),
        body: emit(bodySet),
      });
    }
    return out;
  };

  const program = emit();
  return { program, issues };
}

/* ------------------------------------------------------------------ *
 * R16–R21 校验
 * ------------------------------------------------------------------ */

function factReferences(predicate: ControlPredicate | undefined): string[] {
  return (predicate?.children ?? []).map((c) => c.fact);
}

/** 校验控制结构；无控制节点时直接通过（不影响 v1 图） */
export function validateControls(graph: WorkflowGraph): GraphIssue[] {
  const controls = graph.controls ?? [];
  const flowEdges = graph.flowEdges ?? [];
  const issues: GraphIssue[] = [];
  if (!controls.length) {
    if (flowEdges.length) {
      issues.push(issue('R18', 'error', '存在控制流边但没有控制节点', { fixes: ['删除这些流边，或补一个控制节点'] }));
    }
    return issues;
  }

  const idx = indexGraph(graph);
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const loops = controls.filter((c) => c.kind === 'loop');

  // R19：控制节点不得占用数据端口（数据边端点不能是控制节点）
  for (const c of controls) {
    const hit = graph.edges.find((e) => e.from.nodeId === c.id || e.to.nodeId === c.id);
    if (hit) {
      issues.push(
        issue('R19', 'error', `控制节点「${c.title}」不能接数据边（${hit.id}）`, {
          nodeId: c.id,
          edgeId: hit.id,
          fixes: ['数据边改接到工具节点端口；控制结构只用流边'],
        })
      );
    }
  }

  // R18：流边端点合法
  const seenFlow = new Set<string>();
  for (const e of flowEdges) {
    if (!idx.ids.has(e.from.nodeId)) {
      issues.push(issue('R18', 'error', `流边起点不存在：${e.id}`, { edgeId: e.id, fixes: ['删除该流边'] }));
      continue;
    }
    if (!idx.ids.has(e.to.nodeId)) {
      issues.push(issue('R18', 'error', `流边终点不存在：${e.id}`, { edgeId: e.id, fixes: ['删除该流边'] }));
      continue;
    }
    const from = idx.controlById.get(e.from.nodeId);
    if (!from) {
      issues.push(
        issue('R18', 'error', `流边只能从控制节点出发：${e.id}`, {
          edgeId: e.id,
          nodeId: e.from.nodeId,
          fixes: ['改从条件/合流/循环节点的流出口连线'],
        })
      );
      continue;
    }
    if (!controlOutputs(from.kind).some((p) => p.port === e.from.port)) {
      issues.push(
        issue('R18', 'error', `控制节点「${from.title}」没有流出口「${e.from.port}」`, {
          edgeId: e.id,
          nodeId: from.id,
          port: e.from.port,
          fixes: ['删除该流边后从正确的流出口重连'],
        })
      );
      continue;
    }
    if (e.from.nodeId === e.to.nodeId) {
      issues.push(
        issue('R18', 'error', `流边不能指向自身：${e.id}`, { edgeId: e.id, nodeId: e.from.nodeId, fixes: ['删除该流边'] })
      );
      continue;
    }
    const key = `${e.from.nodeId}:${e.from.port}->${e.to.nodeId}`;
    if (seenFlow.has(key)) {
      issues.push(issue('R18', 'error', `重复的流边：${key}`, { edgeId: e.id, fixes: ['删除重复连线'] }));
      continue;
    }
    seenFlow.add(key);
  }

  // R16：条件节点必须有谓词且事实可解析；循环次数合法
  for (const c of controls) {
    if (c.kind === 'condition') {
      const pred = c.predicate;
      if (!pred || !pred.children?.length) {
        issues.push(
          issue('R16', 'error', `条件节点「${c.title}」还没有条件`, {
            nodeId: c.id,
            fixes: ['在检查器里选择上游事实并填写比较值'],
          })
        );
      } else {
        for (const ref of factReferences(pred)) {
          const dot = ref.lastIndexOf('.');
          const nodeId = dot > 0 ? ref.slice(0, dot) : '';
          const factKey = dot > 0 ? ref.slice(dot + 1) : ref;
          const node = graph.nodes.find((n) => n.id === nodeId);
          if (!node) {
            issues.push(
              issue('R16', 'error', `条件引用了不存在的节点：${ref}`, {
                nodeId: c.id,
                fixes: ['重新选择事实'],
              })
            );
            continue;
          }
          if (!factsOfTool(node.tool).some((f) => f.key === factKey)) {
            issues.push(
              issue('R16', 'error', `工具「${node.title}」没有声明事实「${factKey}」`, {
                nodeId: c.id,
                fixes: ['从检查器列出的事实里重新选择'],
              })
            );
            continue;
          }
          // 事实只能来自条件之前的执行结果；引用条件自己的下游必然永远是 unknown
          if (reachFrom(idx, [c.id]).has(nodeId)) {
            issues.push(
              issue('R16', 'error', `条件读取了它自己下游节点「${node.title}」的事实（会永远是未知）`, {
                nodeId: c.id,
                fixes: ['改选上游节点的事实，或把条件放到该节点之后'],
              })
            );
          }
        }
        if (pred.op !== 'and' && pred.op !== 'or') {
          issues.push(issue('R16', 'error', `条件组合方式非法：${String(pred.op)}`, { nodeId: c.id, fixes: ['改为 且 / 或'] }));
        }
      }
    }
    if (c.kind === 'loop') {
      const n = Number(c.loopCount ?? '1');
      if (!Number.isFinite(n) || n < 1 || n > 20 || Math.round(n) !== n) {
        issues.push(
          issue('R17', 'error', `循环次数必须是 1–20 的整数，当前为「${c.loopCount ?? ''}」`, {
            nodeId: c.id,
            fixes: ['改为 1–20 之间的整数'],
          })
        );
      }
    }
  }

  // R21：条件两个出口都要有流边；合流入流 ≥2
  for (const c of controls) {
    if (c.kind === 'condition') {
      for (const port of ['true', 'false'] as const) {
        if (!targetsOf(idx, c.id, port).length) {
          issues.push(
            issue('R21', 'error', `条件节点「${c.title}」的「${port === 'true' ? '是' : '否'}」分支没有连线`, {
              nodeId: c.id,
              port,
              fixes: ['从该流出口连到一个分支起点节点'],
            })
          );
        }
      }
    }
    if (c.kind === 'merge') {
      const inflow = idx.flowInto.get(c.id) ?? [];
      if (inflow.length < 2) {
        issues.push(
          issue('R21', 'error', `合流节点「${c.title}」至少需要 2 条入流，当前 ${inflow.length} 条`, {
            nodeId: c.id,
            fixes: ['把两条分支的末端都连到合流节点'],
          })
        );
      }
    }
    if (c.kind === 'loop') {
      if (!targetsOf(idx, c.id, 'body').length) {
        issues.push(
          issue('R17', 'error', `循环节点「${c.title}」没有循环体`, {
            nodeId: c.id,
            port: 'body',
            fixes: ['从「循环体」出口连到要重复执行的节点'],
          })
        );
      }
    }
  }

  // R20：循环只能有一个（首期约束：输出命名按轮次隔离，多循环会撞名）；循环体内产出名不得重复
  if (loops.length > 1) {
    issues.push(
      issue('R20', 'warn', `当前版本只支持一个循环容器（检测到 ${loops.length} 个），多循环的输出命名无法按轮次隔离`, {
        nodeId: loops[1].id,
        fixes: ['先合并成一个循环，或等待多作用域版本'],
      })
    );
  }
  for (const loop of loops) {
    const body = reachFrom(idx, targetsOf(idx, loop.id, 'body'));
    const nextReach = reachFrom(idx, targetsOf(idx, loop.id, 'next'));
    const names = new Map<string, string>();
    for (const id of body) {
      if (nextReach.has(id) || !nodeIds.has(id)) continue;
      const node = graph.nodes.find((n) => n.id === id)!;
      const spec = toolSpec(node.tool);
      for (const out of (spec?.outputs ?? []) as StepOutput[]) {
        const prev = names.get(out.name);
        if (prev && prev !== id) {
          issues.push(
            issue('R20', 'error', `循环体内两个节点都产出「${out.name}」，每轮会互相覆盖`, {
              nodeId: id,
              fixes: ['改成只保留一个产出该名称的节点，或先改名'],
            })
          );
        }
        names.set(out.name, id);
      }
    }
  }

  return issues;
}

/** 供检查器：某控制节点可选的「上游事实来源」 */
export function upstreamFactSources(
  graph: WorkflowGraph,
  controlId: string
): Array<{ nodeId: string; title: string; tool: string }> {
  const idx = indexGraph(graph);
  // 反向可达：找出所有能到达该控制节点的节点
  const reverse = new Map<string, string[]>();
  for (const [from, tos] of idx.out) {
    for (const to of tos) {
      if (!reverse.has(to)) reverse.set(to, []);
      reverse.get(to)!.push(from);
    }
  }
  const seen = new Set<string>();
  const stack = [controlId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const from of reverse.get(id) ?? []) {
      if (seen.has(from)) continue;
      seen.add(from);
      stack.push(from);
    }
  }
  return graph.nodes
    .filter((n) => seen.has(n.id))
    .map((n) => ({ nodeId: n.id, title: n.title, tool: n.tool }));
}

/** 程序树的可读摘要（文字视图只读分组 / 画布徽标） */
export function describeProgram(
  nodes: ProgramNode[] | undefined,
  titleOf: (stepId: string) => string = (id) => id
): string[] {
  const lines: string[] = [];
  const walk = (list: ProgramNode[], depth: number) => {
    const pad = '  '.repeat(depth);
    for (const n of list) {
      if (n.kind === 'step') lines.push(`${pad}· ${titleOf(n.stepId)}`);
      else if (n.kind === 'condition') {
        lines.push(
          `${pad}◇ 条件：${n.title}｜${describePredicate(n.predicate)}（不满足时${
            n.onFalse === 'stop' ? '停止' : n.onFalse === 'warn' ? '仅告警' : '跳过'
          }）`
        );
        lines.push(`${pad}  是：`);
        walk(n.then, depth + 2);
        lines.push(`${pad}  否：`);
        walk(n.else, depth + 2);
      } else if (n.kind === 'merge') {
        lines.push(`${pad}⋈ 合流：${n.title}（${n.mode === 'and' ? '全部入流才继续' : '任一入流即继续'}）`);
        walk(n.children, depth + 1);
      } else {
        lines.push(`${pad}↻ 循环：${n.title} × ${n.count}（${n.accumulate === 'separate' ? '每轮保留' : '只保留最后一轮'}）`);
        walk(n.body, depth + 1);
      }
    }
  };
  walk(nodes ?? [], 0);
  return lines;
}
