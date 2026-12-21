/**
 * 编辑期校验（图侧，无需运行时数据）
 *
 * R1 非空 / R2 id 唯一 / R3 必填端口悬空 / R4 端口类型与边合法性 /
 * R6 参数域 / R7 数值越界 / R11 至少一个 sink / R14 成环 / R15 孤立节点。
 * R3/R5/R8/R9/R10/R13 仍由链侧 validateChain 在执行期负责（图侧没有真实图层）。
 *
 * 每条问题都带 nodeId / port / edgeId，供问题面板与画布定位。
 */
import type { StepParamSpec } from '../types';
import { bindingKey } from './types';
import type { GraphIssue, GraphValidation, WorkflowGraph } from './types';
import { topologicalOrder } from './convert';
import { kindAccepts } from './ports';
import { toolSpec } from '../toolCatalog';
import { validateControls } from './control';

const at = (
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

function checkParam(
  nodeId: string,
  nodeTitle: string,
  spec: StepParamSpec,
  raw: string | undefined,
  issues: GraphIssue[]
): void {
  const value = (raw ?? spec.default ?? '').trim();
  if (spec.kind === 'number') {
    if (value === '') {
      issues.push(
        at('R6', 'error', `节点「${nodeTitle}」参数「${spec.label}」不能为空`, {
          nodeId,
          port: `param:${spec.key}`,
          fixes: [`填入 ${spec.default} 后重试`],
        })
      );
      return;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
      issues.push(
        at('R6', 'error', `节点「${nodeTitle}」参数「${spec.label}」必须是数字，当前为「${value}」`, {
          nodeId,
          port: `param:${spec.key}`,
          fixes: [`改为 ${spec.default}`],
        })
      );
      return;
    }
    if (spec.min !== undefined && num < spec.min) {
      issues.push(
        at('R7', 'error', `节点「${nodeTitle}」参数「${spec.label}」不能小于 ${spec.min}，当前为 ${num}`, {
          nodeId,
          port: `param:${spec.key}`,
          fixes: [`改为 ${spec.default}（允许 ${spec.min}–${spec.max ?? '∞'}）`],
        })
      );
    }
    if (spec.max !== undefined && num > spec.max) {
      issues.push(
        at('R7', 'error', `节点「${nodeTitle}」参数「${spec.label}」不能大于 ${spec.max}，当前为 ${num}`, {
          nodeId,
          port: `param:${spec.key}`,
          fixes: [`改为 ${spec.default}（允许 ${spec.min ?? '−∞'}–${spec.max}）`],
        })
      );
    }
    return;
  }
  if (spec.kind === 'select' && spec.options?.length) {
    if (!spec.options.some((o) => o.value === value)) {
      issues.push(
        at('R6', 'error', `节点「${nodeTitle}」参数「${spec.label}」取值不在可选项内：${value}`, {
          nodeId,
          port: `param:${spec.key}`,
          fixes: [`改为 ${spec.default}`],
        })
      );
    }
  }
}

export function validateGraph(graph: WorkflowGraph): GraphValidation {
  const issues: GraphIssue[] = [];
  const nodes = graph.nodes;
  const nodeIds = new Set(nodes.map((n) => n.id));

  // R1 非空
  if (nodes.length === 0) {
    issues.push(at('R1', 'error', '画布为空：工作流没有任何节点', { fixes: ['从工具库拖入一个工具节点'] }));
  }

  // R2 id 唯一
  const seen = new Set<string>();
  for (const n of nodes) {
    if (seen.has(n.id)) {
      issues.push(at('R2', 'error', `节点 id 重复：${n.id}`, { nodeId: n.id, fixes: ['修改节点 id'] }));
    }
    seen.add(n.id);
  }

  // 工具是否登记
  for (const n of nodes) {
    const spec = toolSpec(n.tool);
    if (!spec) {
      issues.push(
        at('G-TOOL', 'error', `节点「${n.title}」的工具 ${n.tool} 不在工具目录中`, {
          nodeId: n.id,
          fixes: ['删除该节点，或先在 toolCatalog.ts 登记'],
        })
      );
      continue;
    }
    if (spec.execStatus === 'not-wired') {
      issues.push(
        at('G-TOOL', 'warn', `节点「${n.title}」的工具 ${n.tool} 尚未接入执行器`, {
          nodeId: n.id,
          fixes: [spec.execNote ?? '先在 executors.ts 增加 case'],
        })
      );
      continue;
    }

    // R6 / R7 参数域
    for (const p of spec.params) checkParam(n.id, n.title, p, n.params[p.key], issues);
  }

  // R4 边：端点存在、端口存在、单端口单边、类型兼容
  const incoming = new Map<string, string>();
  for (const e of graph.edges) {
    if (!nodeIds.has(e.from.nodeId) || !nodeIds.has(e.to.nodeId)) {
      issues.push(at('R4', 'error', `连线指向不存在的节点：${e.id}`, { edgeId: e.id, fixes: ['删除该连线'] }));
      continue;
    }
    const fromNode = nodes.find((n) => n.id === e.from.nodeId)!;
    const toNode = nodes.find((n) => n.id === e.to.nodeId)!;
    const source = toolSpec(fromNode.tool)?.outputs.find((o) => o.slot === e.from.port);
    const target = toolSpec(toNode.tool)?.inputs[e.to.port];
    if (!source) {
      issues.push(
        at('R4', 'error', `连线起点端口不存在：${fromNode.title}.${e.from.port}`, {
          nodeId: e.from.nodeId,
          port: e.from.port,
          edgeId: e.id,
          fixes: ['删除该连线并重新连接'],
        })
      );
      continue;
    }
    if (!target) {
      issues.push(
        at('R4', 'error', `连线终点端口不存在：${toNode.title}.${e.to.port}`, {
          nodeId: e.to.nodeId,
          port: e.to.port,
          edgeId: e.id,
          fixes: ['删除该连线并重新连接'],
        })
      );
      continue;
    }
    if (!kindAccepts(target.kind, source.kind)) {
      issues.push(
        at('R4', 'error', `连线类型不兼容：${e.id}（${source.kind} → ${target.kind}）`, {
          nodeId: e.to.nodeId,
          port: e.to.port,
          edgeId: e.id,
          fixes: ['断开后改接类型匹配的端口，或插入转换节点'],
        })
      );
      continue;
    }
    const key = bindingKey(e.to.nodeId, e.to.port);
    if (incoming.has(key)) {
      issues.push(
        at('R4', 'error', `输入端口只能接一条边：${toNode.title}.${e.to.port}`, {
          nodeId: e.to.nodeId,
          port: e.to.port,
          edgeId: e.id,
          fixes: ['删除多余的连线，改用单个上游产出'],
        })
      );
      continue;
    }
    incoming.set(key, e.id);
  }

  // R3 必填输入既无边也无外部绑定
  for (const n of nodes) {
    const spec = toolSpec(n.tool);
    if (!spec || spec.execStatus === 'not-wired') continue;
    for (const [port, input] of Object.entries(spec.inputs)) {
      if (!input.required) continue;
      const key = bindingKey(n.id, port);
      if (incoming.has(key) || graph.bindings[key]) continue;
      issues.push(
        at('R3', 'error', `节点「${n.title}」的必填端口「${input.label}」既未连线也未绑定数据`, {
          nodeId: n.id,
          port,
          fixes: ['从上游节点连线', '或在该端口上选择已导入的图层'],
        })
      );
    }
  }

  // R14 成环
  const { cycle } = topologicalOrder(graph);
  if (cycle.length) {
    const cycleEdges = graph.edges.filter((e) => cycle.includes(e.from.nodeId) && cycle.includes(e.to.nodeId));
    issues.push(
      at('R14', 'error', `检测到环：${cycle.join(' → ')}`, {
        nodeId: cycle[0],
        relatedNodeIds: cycle,
        relatedEdgeIds: cycleEdges.map((e) => e.id),
        fixes: ['删除环上任意一条连线'],
      })
    );
  }

  // R11 至少一个 sink
  if (nodes.length) {
    const hasOut = new Set(graph.edges.map((e) => e.from.nodeId));
    const sinks = nodes.filter((n) => {
      if (hasOut.has(n.id)) return false;
      const spec = toolSpec(n.tool);
      return n.kind === 'output' || (spec?.outputs.length ?? 0) > 0;
    });
    if (!sinks.length) {
      issues.push(
        at('R11', 'warn', '没有可交付的末端节点（需要至少一个无出边且能产出的节点）', {
          fixes: ['把流程接到「布局出图」或任意产出节点'],
        })
      );
    }
  }

  // R15 孤立节点：无线也无任何外部绑定
  if (nodes.length > 1) {
    for (const n of nodes) {
      const touchesEdge =
        graph.edges.some((e) => e.from.nodeId === n.id || e.to.nodeId === n.id) ||
        (graph.flowEdges ?? []).some((e) => e.from.nodeId === n.id || e.to.nodeId === n.id);
      if (touchesEdge) continue;
      const hasBinding = Object.keys(graph.bindings).some((k) => k.startsWith(`${n.id}:`));
      if (hasBinding) continue;
      issues.push(
        at('R15', 'warn', `节点「${n.title}」是孤立的：既没有连线，也没有绑定外部数据`, {
          nodeId: n.id,
          fixes: ['与上下游连线', '或为其必填端口绑定一个已导入图层'],
        })
      );
    }
  }

  // R16–R21 控制结构（无 controls 时直接返回空）
  issues.push(...validateControls(graph));

  return { ok: !issues.some((i) => i.level === 'error'), issues };
}
