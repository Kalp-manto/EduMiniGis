/**
 * 助手 · 编排引导方案（Playbook）强类型契约
 *
 * 设计约束：
 * - 节点、参数、端口必须能被既有工具目录（toolCatalog）解析，否则视为方案缺陷；
 * - 不写「文档里有、动作做不到」的条目：not-wired 工具不允许出现在方案里；
 * - 执行器只调用 workflowStore 已有能力（newWorkflow / forkBuiltin / addNode /
 *   setNodeParam / connect / setBinding / autoLayout），不新增第二套图编辑入口。
 */
import type { ChainId, SlotKind } from '../../chain/types';
import { getChainTemplate } from '../../chain/chains';
import { toolSpec } from '../../chain/toolCatalog';
import { kindAccepts } from '../../chain/graph/ports';

/** 方案里的一个节点：key 只在本方案内引用，tool 必须是工具目录里的键 */
export interface PlaybookNode {
  key: string;
  tool: string;
  /** 可选：建图后改成的显示标题 */
  title?: string;
  /** 可选：建图后写入的参数（key 必须是该工具参数表里的 key） */
  params?: Record<string, string>;
}

/** 方案里的一条连线：`节点key.端口` */
export interface PlaybookEdge {
  from: string;
  to: string;
}

/** 方案需要的外部数据：绑定到哪些节点端口 */
export interface PlaybookRequirement {
  key: string;
  kind: SlotKind;
  label: string;
  /** 一个或多个 `节点key.端口`；同一份数据会同时绑到这些端口 */
  bindTo: string | string[];
  hint?: string;
}

export interface Playbook {
  id: string;
  title: string;
  /** 适用场景，一条一行，给用户看 */
  purposes: string[];
  /** 本地意图匹配关键词 */
  keywords: string[];
  /** 本地意图匹配正则（不带 g 标志） */
  intentPatterns?: string[];
  goal: string;
  /** 对应的内置链；有值时会优先 fork 内置链再补齐 */
  builtinChainId?: ChainId;
  nodes: PlaybookNode[];
  edges: PlaybookEdge[];
  requires: PlaybookRequirement[];
  /** 缺数据时需要问清的问题 */
  askWhen?: string[];
  /** 已知取舍，执行回报里会带上 */
  pitfalls?: string[];
}

export function splitPortRef(ref: string): { nodeKey: string; port: string } | null {
  const text = ref.trim();
  const idx = text.indexOf('.');
  if (idx <= 0 || idx === text.length - 1) return null;
  return { nodeKey: text.slice(0, idx), port: text.slice(idx + 1) };
}

function validateParam(tool: string, key: string, value: string): string | null {
  const spec = toolSpec(tool);
  if (!spec) return `工具「${tool}」未登记`;
  const param = spec.params.find((p) => p.key === key);
  if (!param) {
    return `「${tool}」没有参数「${key}」（可用：${spec.params.map((p) => p.key).join('/') || '无'}）`;
  }
  const raw = String(value ?? '').trim();
  if (param.kind === 'number') {
    const num = Number(raw);
    if (!Number.isFinite(num)) return `「${key}」需要数字，方案里写的是「${raw}」`;
    if (param.min !== undefined && num < param.min) return `「${key}」不能小于 ${param.min}`;
    if (param.max !== undefined && num > param.max) return `「${key}」不能大于 ${param.max}`;
  }
  if (param.kind === 'select') {
    const options = param.options ?? [];
    if (options.length && !options.some((o) => o.value === raw)) {
      return `「${key}」不接受「${raw}」（可选：${options.map((o) => o.value).join('/')}）`;
    }
  }
  if (param.kind === 'checkbox' && !['true', 'false'].includes(raw)) {
    return `「${key}」需要 true / false，方案里写的是「${raw}」`;
  }
  return null;
}

/**
 * 校验一套方案能否被当前目录与执行器支撑。
 * 返回空数组表示可用；否则每条都是可操作的修复提示。
 */
export function validatePlaybook(playbook: Playbook): string[] {
  const problems: string[] = [];
  if (!playbook.id.trim()) problems.push('方案 id 为空');
  if (!playbook.nodes.length) problems.push('方案没有节点');

  const keys = new Map<string, PlaybookNode>();
  for (const node of playbook.nodes) {
    if (!node.key.trim()) {
      problems.push('存在空节点 key');
      continue;
    }
    if (keys.has(node.key)) problems.push(`节点 key 重复：${node.key}`);
    keys.set(node.key, node);

    const spec = toolSpec(node.tool);
    if (!spec) {
      problems.push(`节点「${node.key}」的工具「${node.tool}」未登记`);
      continue;
    }
    if (spec.execStatus === 'not-wired') {
      problems.push(`节点「${node.key}」使用了尚未接入执行器的工具「${node.tool}」`);
    }
    for (const [key, value] of Object.entries(node.params ?? {})) {
      const err = validateParam(node.tool, key, value);
      if (err) problems.push(`节点「${node.key}」参数不合法：${err}`);
    }
  }

  for (const edge of playbook.edges) {
    const from = splitPortRef(edge.from);
    const to = splitPortRef(edge.to);
    if (!from || !to) {
      problems.push(`连线写法不合法：${edge.from} → ${edge.to}（应为 节点key.端口）`);
      continue;
    }
    const fromNode = keys.get(from.nodeKey);
    const toNode = keys.get(to.nodeKey);
    if (!fromNode || !toNode) {
      problems.push(`连线引用了不存在的节点：${edge.from} → ${edge.to}`);
      continue;
    }
    const fromSpec = toolSpec(fromNode.tool);
    const toSpec = toolSpec(toNode.tool);
    const output = fromSpec?.outputs.find((o) => o.slot === from.port);
    const input = toSpec?.inputs[to.port];
    if (!output) {
      problems.push(`节点「${from.nodeKey}」没有输出端口「${from.port}」`);
      continue;
    }
    if (!input) {
      problems.push(`节点「${to.nodeKey}」没有输入端口「${to.port}」`);
      continue;
    }
    if (!kindAccepts(input.kind, output.kind)) {
      problems.push(
        `连线类型不兼容：${edge.from}（${output.kind}）→ ${edge.to}（需要 ${input.kind}）`
      );
    }
  }

  for (const req of playbook.requires) {
    const targets = Array.isArray(req.bindTo) ? req.bindTo : [req.bindTo];
    if (!targets.length) problems.push(`数据需求「${req.key}」没有绑定目标`);
    for (const target of targets) {
      const ref = splitPortRef(target);
      if (!ref) {
        problems.push(`数据需求「${req.key}」的绑定目标「${target}」写法不合法`);
        continue;
      }
      const node = keys.get(ref.nodeKey);
      if (!node) {
        problems.push(`数据需求「${req.key}」指向不存在的节点「${ref.nodeKey}」`);
        continue;
      }
      const spec = toolSpec(node.tool);
      const input = spec?.inputs[ref.port];
      if (!input) {
        problems.push(`数据需求「${req.key}」指向不存在的输入端口「${target}」`);
        continue;
      }
      if (!kindAccepts(input.kind, req.kind)) {
        problems.push(
          `数据需求「${req.key}」类型不符：${req.kind} 不能绑定到 ${target}（需要 ${input.kind}）`
        );
      }
    }
  }

  if (playbook.builtinChainId && !getChainTemplate(playbook.builtinChainId)) {
    problems.push(`方案指向的内置链「${playbook.builtinChainId}」不存在`);
  }

  return problems;
}

/** 批量校验：只返回有问题的方案 */
export function validatePlaybooks(list: Playbook[]): Array<{ id: string; problems: string[] }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; problems: string[] }> = [];
  for (const playbook of list) {
    const problems = validatePlaybook(playbook);
    if (seen.has(playbook.id)) problems.push(`方案 id 重复：${playbook.id}`);
    seen.add(playbook.id);
    if (problems.length) out.push({ id: playbook.id, problems });
  }
  return out;
}
