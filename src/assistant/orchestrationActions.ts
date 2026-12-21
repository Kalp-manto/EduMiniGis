/**
 * 助手 · 任务链 / 图编辑器编排执行器
 *
 * 与 toolActions.ts 的分工：
 *   - toolActions：单步分析工具（栅格、水文、降水、投影…），直接算完出图层。
 *   - 本文件：不改任何工具算法，只驱动既有的链运行态（chainStore）与图编辑态（workflowStore），
 *     让助手能选链、改参数、绑数据槽、改图结构、跑单节点 / 整链。
 *
 * 原则：
 *   1. 全部回报取自执行后的真实状态（耗时、步骤状态、产出图层、失败原文），不编造。
 *   2. 缺链 / 缺步骤 / 缺参 / 缺数据一律 fail 并追问，绝不静默填默认值。
 *   3. 内置链只读：结构编辑前先 forkBuiltin 创建副本，并在结果里说明。
 */
import type { Layer } from '../types';
import type { ActionResult, AssistantSlots, AssistantStep } from './types';
import { useAppStore } from '../hooks/useAppStore';
import { useChainStore } from '../chain/chainStore';
import { useWorkflowStore, workflowCanUndo, workflowCanRedo } from '../chain/workflowStore';
import { CHAIN_TEMPLATES, getChainTemplate } from '../chain/chains';
import { toolSpec } from '../chain/toolCatalog';
import { slotKey } from '../chain/types';
import type { ChainTemplate, StepRuntime } from '../chain/types';
import type { ChainSnapshot } from '../chain/chainStore';
import { layerMatchesRequirement } from '../chain/validate';
import { SLOT_KIND_LABEL } from '../chain/graph/ports';
import {
  getPlaybook,
  matchPlaybook,
  playbookCatalogText,
} from './playbooks/catalog';
import { splitPortRef, validatePlaybook } from './playbooks/types';

function ok(
  action: AssistantStep['action'],
  title: string,
  summary: string,
  extra: Partial<ActionResult> = {}
): ActionResult {
  return { status: 'ok', action, title, summary, ...extra };
}

function fail(
  action: AssistantStep['action'],
  title: string,
  error: string,
  extra: Partial<ActionResult> = {}
): ActionResult {
  return { status: 'fail', action, title, summary: error, error, ...extra };
}

function challenge(
  action: AssistantStep['action'],
  title: string,
  error: string,
  next: string,
  extra: Partial<ActionResult> = {}
): ActionResult {
  return { status: 'fail', action, title, summary: error, error, next, ...extra };
}

/** 当前生效的链定义（对话式改链的覆盖优先） */
function currentTemplate(): ChainTemplate | null {
  const state = useChainStore.getState();
  if (!state.chainId) return null;
  return state.overrideTemplate ?? getChainTemplate(state.chainId) ?? null;
}

function chainCatalogText(): string {
  return CHAIN_TEMPLATES.map((c) => `${c.id}（${c.title}）`).join(' / ');
}

/** 解析链：显式 id / 中文标题 / 当前已打开的链 */
function resolveChain(slots: AssistantSlots): { template?: ChainTemplate; reason?: string } {
  const raw = (slots.chainId ?? '').trim();
  if (raw) {
    const exact = getChainTemplate(raw);
    if (exact) return { template: exact };
    const byTitle = CHAIN_TEMPLATES.find((c) => raw.includes(c.title) || c.title.includes(raw));
    if (byTitle) return { template: byTitle };
    return { reason: `没有找到链「${raw}」。当前可用：${chainCatalogText()}` };
  }
  const open = currentTemplate();
  if (open) return { template: open };
  return { reason: `请先指定要操作哪条模型构建器流程。当前可用：${chainCatalogText()}` };
}

/** 解析图层：id 优先，其次名称包含（后加入的同名图层优先） */
function resolveLayer(slots: AssistantSlots): Layer | undefined {
  const layers = useAppStore.getState().layers;
  if (slots.layerId) {
    const byId = layers.find((l) => l.id === slots.layerId);
    if (byId) return byId;
  }
  const name = (slots.layerName ?? '').trim().toLowerCase();
  if (!name) return undefined;
  return [...layers].reverse().find((l) => l.name.toLowerCase().includes(name));
}

function stepText(template: ChainTemplate): string {
  return template.steps
    .map((s) => `${s.id}（${s.title}${s.params.length ? `，参数：${s.params.map((p) => p.key).join('/')}` : ''}）`)
    .join('；');
}

/** 按 invalidates 求下游闭包（用于回报「哪些步骤被作废」） */
function downstreamOf(template: ChainTemplate, stepId: string): string[] {
  const out = new Set<string>();
  const visit = (id: string) => {
    const step = template.steps.find((s) => s.id === id);
    for (const next of step?.invalidates ?? []) {
      if (out.has(next)) continue;
      out.add(next);
      visit(next);
    }
  };
  visit(stepId);
  return [...out];
}

const STATUS_LABEL: Record<StepRuntime['status'], string> = {
  idle: '待执行',
  ready: '就绪',
  running: '执行中',
  done: '完成',
  failed: '失败',
  blocked: '被拦下',
  skipped: '已跳过',
};

/** 执行后按模板产物名找真实图层 */
function outputsOf(template: ChainTemplate): Array<{ id: string; name: string }> {
  const layers = useAppStore.getState().layers;
  const names = new Set<string>();
  for (const step of template.steps) for (const o of step.outputs) names.add(o.name);
  const seen = new Set<string>();
  const out: Array<{ id: string; name: string }> = [];
  for (const layer of layers) {
    if (![...names].some((n) => layer.name === n || layer.name.startsWith(n))) continue;
    if (seen.has(layer.id)) continue;
    seen.add(layer.id);
    out.push({ id: layer.id, name: layer.name });
  }
  return out;
}

function snapshotDetail(snapshot: ChainSnapshot | null): string {
  if (!snapshot) return '';
  return snapshot.steps
    .map((s) => {
      const cost = typeof s.durationMs === 'number' ? ` ${s.durationMs}ms` : '';
      const msg = s.message ? `（${s.message}）` : '';
      return `${s.title}：${STATUS_LABEL[s.status] ?? s.status}${cost}${msg}`;
    })
    .join('；');
}

/* ------------------------------------------------------------------ *
 * 任务链编排
 * ------------------------------------------------------------------ */

function openChain(step: AssistantStep): ActionResult {
  const resolved = resolveChain(step.slots);
  if (!resolved.template) {
    return challenge('open-chain', '打开模型构建器', resolved.reason ?? '没有可用的链', '请告诉我要打开哪条链');
  }
  const template = resolved.template;
  useChainStore.getState().openLauncherChain(template.id);
  const runtime = useChainStore.getState().runtime;
  return ok('open-chain', `打开模型构建器 · ${template.title}`, `已打开「${template.title}」，共 ${template.steps.length} 步`, {
    detail: `步骤：${template.steps.map((s) => s.title).join(' → ')}${runtime ? `；当前步骤状态：${template.steps.map((s) => `${s.title}${STATUS_LABEL[runtime.steps[s.id]?.status ?? 'idle']}`).join('、')}` : ''}`,
    next: '可以让我配置参数、绑定数据，或直接执行整链',
    params: { chainId: template.id },
  });
}

function configureChain(step: AssistantStep): ActionResult {
  const resolved = resolveChain(step.slots);
  if (!resolved.template) {
    return challenge('chain-config', '配置链参数', resolved.reason ?? '没有可用的链', '请先告诉我要操作哪条链');
  }
  const template = resolved.template;
  const chain = useChainStore.getState();
  if (chain.chainId !== template.id) chain.openLauncherChain(template.id);

  const stepId = step.slots.stepId;
  const paramKey = step.slots.paramKey;
  const rawValue = step.slots.paramValue;
  if (!stepId || !paramKey) {
    return challenge(
      'chain-config',
      '配置链参数',
      '没听清要改哪一步的哪个参数',
      `请按「链 + 步骤 + 参数 + 值」说明。可用步骤与参数：${stepText(template)}`
    );
  }
  if (rawValue === undefined || rawValue === '') {
    return challenge('chain-config', '配置链参数', `缺少「${stepId}.${paramKey}」的目标值`, '请给出具体数值或选项，我不会替你填默认值');
  }

  const def = template.steps.find((s) => s.id === stepId);
  if (!def) {
    return challenge(
      'chain-config',
      '配置链参数',
      `链「${template.title}」没有步骤「${stepId}」`,
      `可选步骤：${stepText(template)}`
    );
  }
  const spec = def.params.find((p) => p.key === paramKey);
  if (!spec) {
    return challenge(
      'chain-config',
      '配置链参数',
      `步骤「${def.title}」没有参数「${paramKey}」`,
      def.params.length ? `该步骤可改参数：${def.params.map((p) => `${p.key}（${p.label}）`).join('、')}` : '该步骤没有可配置参数'
    );
  }

  // 参数合法性按 StepParamSpec 校验：不合法就停下，不替用户改写成别值
  let value = rawValue;
  if (spec.kind === 'number') {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return challenge('chain-config', '配置链参数', `「${spec.label}」需要数字，收到「${rawValue}」`, '请给出数字');
    }
    if (spec.min !== undefined && num < spec.min) {
      return challenge('chain-config', '配置链参数', `「${spec.label}」不能小于 ${spec.min}，收到 ${num}`, `请给 ${spec.min} 以上的值`);
    }
    if (spec.max !== undefined && num > spec.max) {
      return challenge('chain-config', '配置链参数', `「${spec.label}」不能大于 ${spec.max}，收到 ${num}`, `请给 ${spec.max} 以下的值`);
    }
    value = String(num);
  }
  if (spec.kind === 'select') {
    const options = spec.options ?? [];
    const hit = options.find((o) => o.value === rawValue || o.label === rawValue);
    if (!hit) {
      return challenge(
        'chain-config',
        '配置链参数',
        `「${spec.label}」不接受「${rawValue}」`,
        `可选：${options.map((o) => `${o.value}（${o.label}）`).join('、')}`
      );
    }
    value = hit.value;
  }

  useChainStore.getState().setParam(stepId, paramKey, value);
  const after = useChainStore.getState().runtime;
  const applied = after?.params[`${stepId}:${paramKey}`];
  if (applied !== value) {
    return fail('chain-config', '配置链参数', `参数未写入运行态（期望 ${value}，实际 ${applied}）`);
  }
  const stale = downstreamOf(template, stepId);
  return ok('chain-config', `配置链参数 · ${def.title}`, `${def.title} 的「${spec.label}」已改为 ${value}`, {
    detail: stale.length
      ? `下游已标记为待执行：${stale.map((id) => template.steps.find((s) => s.id === id)?.title ?? id).join('、')}`
      : '该步骤没有下游，已执行结果保持不变',
    params: { chainId: template.id, stepId, paramKey, paramValue: value },
  });
}

function bindChainSlot(step: AssistantStep): ActionResult {
  const resolved = resolveChain(step.slots);
  if (!resolved.template) {
    return challenge('chain-bind', '绑定链数据槽', resolved.reason ?? '没有可用的链', '请先告诉我要操作哪条链');
  }
  const template = resolved.template;
  const chain = useChainStore.getState();
  if (chain.chainId !== template.id) chain.openLauncherChain(template.id);

  const stepId = step.slots.stepId;
  const portId = step.slots.portId;
  if (!stepId || !portId) {
    return challenge(
      'chain-bind',
      '绑定链数据槽',
      '没听清要绑定哪一步的哪个输入',
      `可用输入：${template.steps
        .map((s) => `${s.id}.${Object.keys(s.inputs).join('/') || '无输入'}`)
        .join('；')}`
    );
  }
  const def = template.steps.find((s) => s.id === stepId);
  const req = def?.inputs[portId];
  if (!def || !req) {
    return challenge(
      'chain-bind',
      '绑定链数据槽',
      `步骤「${stepId}」没有输入端口「${portId}」`,
      `可用输入：${def ? Object.keys(def.inputs).join('/') || '该步骤无输入' : '请先确认步骤 id'}`
    );
  }
  const layer = resolveLayer(step.slots);
  if (!layer) {
    return challenge(
      'chain-bind',
      '绑定链数据槽',
      `没有找到要绑定的图层${step.slots.layerName ? `「${step.slots.layerName}」` : ''}`,
      `当前图层：${useAppStore.getState().layers.map((l) => l.name).join('、') || '（空）'}；请指明用哪个图层`
    );
  }

  useChainStore.getState().selectSlot(stepId, portId, layer.id);
  const after = useChainStore.getState();
  const key = slotKey(stepId, portId);
  const slotError = after.slotErrors[key];
  if (slotError) {
    return fail('chain-bind', '绑定链数据槽', `「${layer.name}」不能用于「${def.title} · ${req.label}」：${slotError}`);
  }
  const slot = after.runtime?.slots[key];
  if (slot?.layerId !== layer.id) {
    return fail('chain-bind', '绑定链数据槽', `绑定未生效：${def.title} · ${req.label} 仍为空`);
  }
  const stale = downstreamOf(template, stepId);
  return ok(
    'chain-bind',
    `绑定链数据槽 · ${def.title}`,
    `已把「${layer.name}」绑定到「${def.title} · ${req.label}」`,
    {
      detail: stale.length
        ? `下游已标记为待执行：${stale.map((id) => template.steps.find((s) => s.id === id)?.title ?? id).join('、')}`
        : undefined,
      layerIds: [layer.id],
      params: { chainId: template.id, stepId, portId, layerId: layer.id, layerName: layer.name },
    }
  );
}

async function runChain(step: AssistantStep): Promise<ActionResult> {
  const resolved = resolveChain(step.slots);
  if (!resolved.template) {
    return challenge('run-chain', '执行模型构建器', resolved.reason ?? '没有可用的链', '请先告诉我要执行哪条链');
  }
  const template = resolved.template;
  let chain = useChainStore.getState();
  if (chain.chainId !== template.id) {
    chain.openLauncherChain(template.id);
    chain = useChainStore.getState();
  }
  if (chain.runtime?.running) {
    return fail('run-chain', '执行模型构建器', '该链正在执行，请等待当前步骤结束或先停止');
  }
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  await useChainStore.getState().startRunAll();
  const after = useChainStore.getState();
  const snapshot = after.getSnapshot();
  const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  if (!snapshot) {
    return fail('run-chain', '执行模型构建器', '执行后没有拿到链运行态，无法确认结果');
  }

  const blocker = snapshot.blocker;
  if (blocker) {
    return challenge(
      'run-chain',
      `执行模型构建器 · ${template.title}`,
      `停在「${blocker.stepTitle}」：${blocker.message}`,
      blocker.fixes.length ? `需要你确认 / 补齐：${blocker.fixes.join('；')}` : '请补齐该步骤所需数据或参数后我再继续',
      {
        detail: snapshotDetail(snapshot),
        params: { chainId: template.id, stepId: blocker.stepId },
      }
    );
  }

  const outputs = outputsOf(template);
  const done = snapshot.steps.filter((s) => s.status === 'done').length;
  const failed = snapshot.steps.filter((s) => s.status === 'failed').length;
  if (failed > 0) {
    return fail('run-chain', `执行模型构建器 · ${template.title}`, `${failed} 个步骤失败（共 ${snapshot.totalCount} 步）`, {
      detail: `${snapshotDetail(snapshot)}；总耗时 ${elapsed}ms`,
      params: { chainId: template.id },
    });
  }
  return ok(
    'run-chain',
    `执行模型构建器 · ${template.title}`,
    `${done}/${snapshot.totalCount} 步完成，总耗时 ${elapsed}ms`,
    {
      detail: `${snapshotDetail(snapshot)}${outputs.length ? `；产出图层：${outputs.map((o) => o.name).join('、')}` : ''}`,
      layerIds: outputs.map((o) => o.id),
      outputs,
      params: { chainId: template.id },
    }
  );
}

/* ------------------------------------------------------------------ *
 * 图编辑器编排
 * ------------------------------------------------------------------ */

function forkGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-fork', '创建链副本', '当前没有打开的工作流或内置链', '请先打开一条内置链，我再创建可编辑副本');
  }
  if (wf.mode !== 'builtin') {
    return ok('graph-fork', '创建链副本', `当前已是可编辑工作流「${wf.graph.title}」，无需创建副本`, {
      detail: `图 id：${wf.graph.id}，节点 ${wf.graph.nodes.length} 个`,
    });
  }
  const before = wf.graph.id;
  useWorkflowStore.getState().forkBuiltin();
  const after = useWorkflowStore.getState().graph;
  if (!after || after.id === before) {
    return fail('graph-fork', '创建链副本', '创建副本失败：图 id 未变化');
  }
  return ok('graph-fork', '创建链副本', `已从内置链创建可编辑副本「${after.title}」`, {
    detail: `新图 id：${after.id}；节点 ${after.nodes.length} 个、连线 ${after.edges.length} 条；原内置链不受影响`,
    params: { nodeId: after.id },
  });
}

function requireEditable(action: AssistantStep['action']): { action: ActionResult } | null {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return {
      action: challenge(action, '编辑工作流图', '当前没有打开的工作流或内置链', '请先打开一条内置链，我再创建副本并编辑'),
    };
  }
  if (wf.mode === 'builtin') {
    return {
      action: challenge(
        action,
        '编辑工作流图',
        '内置链只读：需要先创建副本才能改结构',
        '先说「创建副本」，我再继续增删节点 / 连线'
      ),
    };
  }
  return null;
}

function addGraphNode(step: AssistantStep): ActionResult {
  const guard = requireEditable('graph-add-node');
  if (guard) return guard.action;
  const tool = (step.slots.nodeTool ?? '').trim();
  if (!tool) {
    const wf = useWorkflowStore.getState();
    const tools = (wf.graph?.nodes ?? []).map((n) => `${n.tool}（${n.title}）`);
    return challenge(
      'graph-add-node',
      '图编辑器加节点',
      '没听清要加哪种工具节点',
      `请给出工具键，例如 dem-contour / symbol / label / layout；当前图内已有：${tools.join('、') || '（空）'}`
    );
  }
  const spec = toolSpec(tool);
  if (!spec) {
    return challenge('graph-add-node', '图编辑器加节点', `没有工具「${tool}」`, '请给出已登记的工具键，我不会加载未登记的工具');
  }
  const wf = useWorkflowStore.getState();
  const nodes = wf.graph?.nodes ?? [];
  const index = nodes.length;
  const position = { x: 80 + (index % 4) * 260, y: 80 + Math.floor(index / 4) * 180 };
  const id = useWorkflowStore.getState().addNode(tool, position);
  if (!id) {
    const toast = useWorkflowStore.getState().toast?.message;
    return fail('graph-add-node', '图编辑器加节点', toast ?? `添加「${spec.title}」失败`);
  }
  return ok('graph-add-node', `图编辑器加节点 · ${spec.title}`, `已添加节点「${spec.title}」（${id}）`, {
    detail: `位置 (${position.x}, ${position.y})；输入：${Object.keys(spec.inputs).join('/') || '无'}；输出：${spec.outputs.map((o) => o.slot).join('/') || '无'}`,
    params: { nodeId: id, nodeTool: tool },
  });
}

function connectGraphNodes(step: AssistantStep): ActionResult {
  const guard = requireEditable('graph-connect');
  if (guard) return guard.action;
  const s = step.slots;
  const missing = [
    !s.fromNodeId ? '起点节点' : '',
    !s.fromPort ? '起点端口' : '',
    !s.toNodeId ? '终点节点' : '',
    !s.toPort ? '终点端口' : '',
  ].filter(Boolean);
  if (missing.length) {
    const wf = useWorkflowStore.getState();
    return challenge(
      'graph-connect',
      '图编辑器连线',
      `缺少连线信息：${missing.join('、')}`,
      `请按「从 <节点>.<端口> 连到 <节点>.<端口>」说明。当前节点：${(wf.graph?.nodes ?? [])
        .map((n) => `${n.id}（${n.title}）`)
        .join('、')}`
    );
  }
  const result = useWorkflowStore.getState().connect(
    { nodeId: s.fromNodeId!, port: s.fromPort! },
    { nodeId: s.toNodeId!, port: s.toPort! }
  );
  if (!result.ok) {
    return fail('graph-connect', '图编辑器连线', `连线被拒绝：${result.reason ?? '未知原因'}`);
  }
  const wf = useWorkflowStore.getState();
  return ok('graph-connect', '图编辑器连线', `已连线：${s.fromNodeId}.${s.fromPort} → ${s.toNodeId}.${s.toPort}`, {
    detail: `当前图共 ${wf.graph?.nodes.length ?? 0} 个节点、${wf.graph?.edges.length ?? 0} 条连线`,
    params: { fromNodeId: s.fromNodeId, fromPort: s.fromPort, toNodeId: s.toNodeId, toPort: s.toPort },
  });
}

function bindGraphPort(step: AssistantStep): ActionResult {
  const wf0 = useWorkflowStore.getState();
  if (!wf0.graph) {
    return challenge('graph-bind', '图编辑器绑定数据锚', '当前没有打开的工作流或内置链', '请先打开一条内置链或工作流');
  }
  const s = step.slots;
  if (!s.nodeId || !s.portId) {
    return challenge(
      'graph-bind',
      '图编辑器绑定数据锚',
      `缺少${!s.nodeId ? '节点' : ''}${!s.nodeId && !s.portId ? '与' : ''}${!s.portId ? '端口' : ''}`,
      `当前节点：${wf0.graph.nodes.map((n) => `${n.id}（${n.title}）`).join('、')}`
    );
  }
  const node = wf0.graph.nodes.find((n) => n.id === s.nodeId);
  if (!node) {
    return challenge('graph-bind', '图编辑器绑定数据锚', `图上没有节点「${s.nodeId}」`, `现有节点：${wf0.graph.nodes.map((n) => n.id).join('、')}`);
  }
  const spec = toolSpec(node.tool);
  const port = spec?.inputs[s.portId];
  if (!port) {
    return challenge(
      'graph-bind',
      '图编辑器绑定数据锚',
      `节点「${node.title}」没有输入端口「${s.portId}」`,
      `可用输入：${Object.keys(spec?.inputs ?? {}).join('/') || '该节点无输入'}`
    );
  }
  const layer = resolveLayer(s);
  if (!layer) {
    return challenge(
      'graph-bind',
      '图编辑器绑定数据锚',
      `没有找到要绑定的图层${s.layerName ? `「${s.layerName}」` : ''}`,
      `当前图层：${useAppStore.getState().layers.map((l) => l.name).join('、') || '（空）'}`
    );
  }
  useWorkflowStore.getState().setBinding(s.nodeId, s.portId, layer.id);
  const wf = useWorkflowStore.getState();
  const key = `${s.nodeId}:${s.portId}`;
  if (wf.graph?.bindings[key] !== layer.id) {
    return fail(
      'graph-bind',
      '图编辑器绑定数据锚',
      wf.toast?.message ?? `绑定未生效：${node.title} · ${port.label} 仍为空`
    );
  }
  return ok('graph-bind', '图编辑器绑定数据锚', `已把「${layer.name}」绑到「${node.title} · ${port.label}」`, {
    detail:
      wf.mode === 'builtin'
        ? '内置链视图：该绑定同时写回文字视图的数据槽；结构仍只读'
        : '已写入图的外部数据锚，并同步到共享运行态',
    layerIds: [layer.id],
    params: { nodeId: s.nodeId, portId: s.portId, layerId: layer.id },
  });
}

/* ------------------------------------------------------------------ *
 * 图编辑器：结构编辑（删节点 / 断连线 / 改参数 / 改名 / 布局 / 撤销 / 保存 / 新建）
 * ------------------------------------------------------------------ */

function graphNodeCatalogText(graph: { nodes: Array<{ id: string; title: string; tool: string }> }): string {
  return graph.nodes.map((n) => `${n.id}（${n.title} / ${n.tool}）`).join('、') || '（空）';
}

/** 节点引用：id → 工具键 → 标题 → 选中节点 */
function resolveGraphNode(
  graph: { nodes: Array<{ id: string; tool: string; title: string }> },
  slots: AssistantSlots,
  text = ''
): { id: string; tool: string; title: string } | undefined {
  const resolveRef = (ref: string | undefined) => {
    const r = (ref ?? '').trim();
    if (!r) return undefined;
    return (
      graph.nodes.find((n) => n.id === r) ??
      graph.nodes.find((n) => n.tool === r) ??
      graph.nodes.find((n) => n.title === r)
    );
  };
  const byRef = resolveRef(slots.nodeId);
  if (byRef) return byRef;
  if (slots.nodeTool) {
    const byTool = graph.nodes.find((n) => n.tool === slots.nodeTool);
    if (byTool) return byTool;
  }
  if (text) {
    const byTitle = graph.nodes.find((n) => text.includes(n.title));
    if (byTitle) return byTitle;
  }
  const selected = useWorkflowStore.getState().selection.nodes[0];
  return selected ? graph.nodes.find((n) => n.id === selected) : undefined;
}

function removeGraphNode(step: AssistantStep): ActionResult {
  const guard = requireEditable('graph-remove-node');
  if (guard) return guard.action;
  const wf = useWorkflowStore.getState();
  const graph = wf.graph!;
  const node = resolveGraphNode(graph, step.slots, step.sourceText);
  if (!node) {
    return challenge(
      'graph-remove-node',
      '图编辑器删节点',
      '没听清要删哪个节点',
      `当前节点：${graphNodeCatalogText(graph)}`
    );
  }
  const beforeNodes = graph.nodes.length;
  const beforeEdges = graph.edges.length;
  useWorkflowStore.getState().setSelection([node.id], []);
  useWorkflowStore.getState().removeSelection();
  const after = useWorkflowStore.getState();
  const next = after.graph;
  if (!next || next.nodes.length !== beforeNodes - 1) {
    return fail('graph-remove-node', '图编辑器删节点', after.toast?.message ?? '删除未生效');
  }
  const removedEdges = beforeEdges - next.edges.length;
  return ok('graph-remove-node', `图编辑器删节点 · ${node.title}`, `已删除节点「${node.title}」${removedEdges ? `及其 ${removedEdges} 条连线` : ''}`, {
    detail: `节点 ${beforeNodes} → ${next.nodes.length}，连线 ${beforeEdges} → ${next.edges.length}`,
    next: '删错了可以直接说「撤销」',
    params: { nodeId: node.id },
  });
}

function disconnectGraphEdge(step: AssistantStep): ActionResult {
  const guard = requireEditable('graph-disconnect');
  if (guard) return guard.action;
  const wf = useWorkflowStore.getState();
  const graph = wf.graph!;
  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? id;
  const edgeText = (e: (typeof graph.edges)[number]) =>
    `${titleOf(e.from.nodeId)}.${e.from.port} → ${titleOf(e.to.nodeId)}.${e.to.port}（${e.id}）`;

  let edge = step.slots.edgeId ? graph.edges.find((e) => e.id === step.slots.edgeId) : undefined;

  const fromRef =
    graph.nodes.find((n) => n.id === step.slots.fromNodeId) ??
    graph.nodes.find((n) => n.tool === step.slots.fromNodeId) ??
    (step.slots.nodeTool ? graph.nodes.find((n) => n.tool === step.slots.nodeTool) : undefined);
  const toRef =
    graph.nodes.find((n) => n.id === step.slots.toNodeId) ??
    graph.nodes.find((n) => n.tool === step.slots.toNodeId);

  if (!edge && fromRef && toRef) {
    edge = graph.edges.find((e) => e.from.nodeId === fromRef.id && e.to.nodeId === toRef.id);
  }
  if (!edge && (fromRef || toRef)) {
    const anchor = (fromRef ?? toRef)!;
    const candidates = graph.edges.filter((e) => e.from.nodeId === anchor.id || e.to.nodeId === anchor.id);
    if (candidates.length === 1) edge = candidates[0];
    else if (candidates.length > 1) {
      return challenge(
        'graph-disconnect',
        '图编辑器断连线',
        `「${anchor.title}」有 ${candidates.length} 条连线，无法确定断哪条`,
        `请指明：${candidates.map(edgeText).join('；')}`
      );
    }
  }
  if (!edge && wf.selection.edges[0]) edge = graph.edges.find((e) => e.id === wf.selection.edges[0]);
  if (!edge) {
    return challenge(
      'graph-disconnect',
      '图编辑器断连线',
      '没找到要断开的连线',
      `当前连线：${graph.edges.map(edgeText).join('；') || '（空）'}`
    );
  }

  const target = edge;
  const beforeEdges = graph.edges.length;
  useWorkflowStore.getState().disconnect(target.id);
  const next = useWorkflowStore.getState().graph;
  if (!next || next.edges.length !== beforeEdges - 1) {
    return fail('graph-disconnect', '图编辑器断连线', useWorkflowStore.getState().toast?.message ?? '断开未生效');
  }
  return ok(
    'graph-disconnect',
    '图编辑器断连线',
    `已断开：${titleOf(target.from.nodeId)}.${target.from.port} → ${titleOf(target.to.nodeId)}.${target.to.port}`,
    {
      detail: `连线 ${beforeEdges} → ${next.edges.length}`,
      next: '重新连线要给出两端端口；断错了可以说「撤销」',
      params: { edgeId: target.id, fromNodeId: target.from.nodeId, toNodeId: target.to.nodeId },
    }
  );
}

function setGraphNodeParam(step: AssistantStep): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-set-param', '图编辑器改节点参数', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  const node = resolveGraphNode(wf.graph, step.slots, step.sourceText);
  if (!node) {
    return challenge(
      'graph-set-param',
      '图编辑器改节点参数',
      '没听清要改哪个节点的参数',
      `当前节点：${graphNodeCatalogText(wf.graph)}`
    );
  }
  const spec = toolSpec(node.tool);
  const params = spec?.params ?? [];
  if (!params.length) {
    return fail('graph-set-param', `图编辑器改节点参数 · ${node.title}`, `「${node.title}」（${node.tool}）没有可配置参数`);
  }
  const rawKey = (step.slots.paramKey ?? '').trim();
  if (!rawKey) {
    return challenge(
      'graph-set-param',
      '图编辑器改节点参数',
      `没听清要改「${node.title}」的哪个参数`,
      `可改参数：${params.map((p) => `${p.key}（${p.label}）`).join('、')}`
    );
  }
  const def =
    params.find((p) => p.key === rawKey) ??
    params.find((p) => p.label === rawKey) ??
    params.find((p) => p.label.includes(rawKey) || rawKey.includes(p.label));
  if (!def) {
    return challenge(
      'graph-set-param',
      '图编辑器改节点参数',
      `「${node.title}」没有参数「${rawKey}」`,
      `可改参数：${params.map((p) => `${p.key}（${p.label}）`).join('、')}`
    );
  }
  const rawValue = step.slots.paramValue;
  if (rawValue === undefined || rawValue === '') {
    return challenge(
      'graph-set-param',
      '图编辑器改节点参数',
      `缺少「${def.label}」的目标值`,
      '请给出具体数值或选项，我不会替你填默认值'
    );
  }

  // 与文字视图同一套 StepParamSpec 校验
  let value = rawValue;
  if (def.kind === 'number') {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return challenge('graph-set-param', '图编辑器改节点参数', `「${def.label}」需要数字，收到「${rawValue}」`, '请给出数字');
    }
    if (def.min !== undefined && num < def.min) {
      return challenge('graph-set-param', '图编辑器改节点参数', `「${def.label}」不能小于 ${def.min}，收到 ${num}`, `请给 ${def.min} 以上的值`);
    }
    if (def.max !== undefined && num > def.max) {
      return challenge('graph-set-param', '图编辑器改节点参数', `「${def.label}」不能大于 ${def.max}，收到 ${num}`, `请给 ${def.max} 以下的值`);
    }
    value = String(num);
  }
  if (def.kind === 'select') {
    const options = def.options ?? [];
    const hit = options.find((o) => o.value === rawValue || o.label === rawValue);
    if (!hit) {
      return challenge(
        'graph-set-param',
        '图编辑器改节点参数',
        `「${def.label}」不接受「${rawValue}」`,
        `可选：${options.map((o) => `${o.value}（${o.label}）`).join('、')}`
      );
    }
    value = hit.value;
  }

  useWorkflowStore.getState().setNodeParam(node.id, def.key, value);
  const after = useWorkflowStore.getState();
  const applied = after.graph?.nodes.find((n) => n.id === node.id)?.params?.[def.key];
  if (applied !== value) {
    return fail(
      'graph-set-param',
      '图编辑器改节点参数',
      after.toast?.message ?? `参数未写入（期望 ${value}，实际 ${applied ?? '空'}）`
    );
  }
  return ok('graph-set-param', `图编辑器改节点参数 · ${node.title}`, `「${node.title}」的「${def.label}」已改为 ${value}`, {
    detail:
      after.mode === 'builtin'
        ? '内置链视图：参数同时写回文字视图，结构仍只读'
        : '已写入图节点参数，需重新运行该节点及其下游',
    params: { nodeId: node.id, paramKey: def.key, paramValue: value },
  });
}

function renameGraphNode(step: AssistantStep): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-rename-node', '图编辑器改节点标题', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  const node = resolveGraphNode(wf.graph, step.slots, step.sourceText);
  if (!node) {
    return challenge(
      'graph-rename-node',
      '图编辑器改节点标题',
      '没听清要改哪个节点',
      `当前节点：${graphNodeCatalogText(wf.graph)}`
    );
  }
  const title = (step.slots.nodeTitle ?? '').trim().replace(/^[「“"']|[」”"']$/g, '');
  if (!title) {
    return challenge('graph-rename-node', '图编辑器改节点标题', '没听清要改成什么名字', '请按「把 X 节点改名为 Y」说明');
  }
  const oldTitle = node.title;
  useWorkflowStore.getState().setNodeTitle(node.id, title);
  const applied = useWorkflowStore.getState().graph?.nodes.find((n) => n.id === node.id)?.title;
  if (applied !== title) {
    return fail('graph-rename-node', '图编辑器改节点标题', useWorkflowStore.getState().toast?.message ?? '改名未生效');
  }
  return ok('graph-rename-node', '图编辑器改节点标题', `已把「${oldTitle}」改名为「${title}」`, {
    detail: '只改显示标题，工具与参数不变',
    params: { nodeId: node.id, nodeTitle: title },
  });
}

function layoutGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph || !wf.graph.nodes.length) {
    return challenge('graph-layout', '图编辑器自动布局', '当前图里还没有节点', '可以先让我加节点，或打开一条内置链');
  }
  const before = new Map(wf.graph.nodes.map((n) => [n.id, `${n.position.x},${n.position.y}`]));
  useWorkflowStore.getState().autoLayout();
  const next = useWorkflowStore.getState().graph;
  if (!next) return fail('graph-layout', '图编辑器自动布局', '布局后没有拿到图数据');
  const moved = next.nodes.filter((n) => before.get(n.id) !== `${n.position.x},${n.position.y}`).length;
  return ok('graph-layout', '图编辑器自动布局', `已重新布局 ${next.nodes.length} 个节点`, {
    detail: `${moved} 个节点位置发生变化；结构、参数与绑定均未改动`,
    next: '位置不合适可以撤销',
  });
}

function undoGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-undo', '撤销图编辑', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  if (!workflowCanUndo(wf)) {
    return fail(
      'graph-undo',
      '撤销图编辑',
      wf.mode === 'builtin' ? '内置链视图没有编辑历史，先把内置链创建为副本才能撤销结构编辑' : '没有可撤销的操作'
    );
  }
  const before = wf.graph;
  useWorkflowStore.getState().undo();
  const next = useWorkflowStore.getState().graph;
  if (!next || next === before) {
    return fail('graph-undo', '撤销图编辑', '撤销未生效');
  }
  return ok('graph-undo', '撤销图编辑', `已撤销上一步，回到 ${next.nodes.length} 节点 / ${next.edges.length} 连线`, {
    detail: `图：《${next.title}》`,
  });
}

function redoGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-redo', '重做图编辑', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  if (!workflowCanRedo(wf)) {
    return fail(
      'graph-redo',
      '重做图编辑',
      wf.mode === 'builtin' ? '内置链视图没有编辑历史' : '没有可重做的操作'
    );
  }
  const before = wf.graph;
  useWorkflowStore.getState().redo();
  const next = useWorkflowStore.getState().graph;
  if (!next || next === before) {
    return fail('graph-redo', '重做图编辑', '重做未生效');
  }
  return ok('graph-redo', '重做图编辑', `已重做，当前 ${next.nodes.length} 节点 / ${next.edges.length} 连线`);
}

function saveGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('graph-save', '保存工作流', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  const graphId = wf.graph.id;
  const title = wf.graph.title;
  const result = useWorkflowStore.getState().save();
  if (!result.ok) {
    return fail('graph-save', '保存工作流', result.error ?? '保存失败');
  }
  const after = useWorkflowStore.getState();
  const errors = (after.issues ?? []).filter((i) => i.level === 'error');
  return ok('graph-save', `保存工作流 · ${title}`, `已保存「${title}」`, {
    detail: errors.length
      ? `仍有 ${errors.length} 条校验错误：${errors.slice(0, 3).map((e) => e.message).join('；')}；执行前需修正`
      : `校验无错误；节点 ${after.graph?.nodes.length ?? 0} 个、连线 ${after.graph?.edges.length ?? 0} 条`,
    next: '可以在「我的工作流」里重新打开',
    params: { nodeId: graphId },
  });
}

function newGraph(): ActionResult {
  const wf = useWorkflowStore.getState();
  const beforeId = wf.graph?.id;
  const hadUnsaved = wf.mode === 'user' && wf.dirty && !!wf.graph?.nodes.length;
  useWorkflowStore.getState().newWorkflow();
  const next = useWorkflowStore.getState().graph;
  if (!next || next.id === beforeId) {
    return fail('graph-new', '新建空工作流', '新建未生效');
  }
  return ok('graph-new', '新建空工作流', `已新建空工作流「${next.title}」`, {
    detail: hadUnsaved
      ? '原图未保存的改动已被新草稿覆盖；已保存的工作流不受影响'
      : '当前图为空，可以直接让我加节点、连线、绑数据',
    next: '直接说「加一个等高线节点」就会开始搭图',
    params: { nodeId: next.id },
  });
}


/**
 * 按预存方案搭建工作流。
 *
 * 走的是和界面完全相同的 store 能力：
 *   无图 → newWorkflow；内置链 → forkBuiltin；再 addNode / setNodeParam / connect / setBinding。
 * 已有节点按工具键复用，不重复堆叠；缺数据只问不填。
 */
function runPlaybook(step: AssistantStep): ActionResult {
  const playbook = getPlaybook(step.slots.playbookId) ?? matchPlaybook(step.sourceText);
  if (!playbook) {
    return challenge(
      'graph-playbook',
      '按方案搭建工作流',
      '没有找到匹配的编排方案',
      `可用方案：${playbookCatalogText()}`
    );
  }
  const problems = validatePlaybook(playbook);
  if (problems.length) {
    return fail(
      'graph-playbook',
      `按方案搭建 · ${playbook.title}`,
      `方案定义不合法：${problems.join('；')}`
    );
  }

  const initial = useWorkflowStore.getState();
  let baseNote = '';
  if (!initial.graph) {
    useWorkflowStore.getState().newWorkflow();
    baseNote = '当前没有打开图，已新建空工作流';
  } else if (initial.mode === 'builtin') {
    useWorkflowStore.getState().forkBuiltin();
    baseNote = `内置链《${initial.graph.title}》已创建可编辑副本`;
  } else {
    baseNote = `在当前工作流《${initial.graph.title}》上补齐`;
  }

  const added: string[] = [];
  const reused: string[] = [];
  const failures: string[] = [];
  const keyToId = new Map<string, string>();

  /* 1. 节点：同工具键复用，缺的才加 */
  for (const node of playbook.nodes) {
    const graph = useWorkflowStore.getState().graph;
    if (!graph) {
      failures.push('图未创建');
      break;
    }
    const occupied = new Set(keyToId.values());
    const existing = graph.nodes.find((n) => n.tool === node.tool && !occupied.has(n.id));
    if (existing) {
      keyToId.set(node.key, existing.id);
      reused.push(`${node.key}（${existing.title}）`);
      continue;
    }
    const index = graph.nodes.length;
    const position = { x: 80 + (index % 4) * 260, y: 80 + Math.floor(index / 4) * 180 };
    const id = useWorkflowStore.getState().addNode(node.tool, position);
    if (!id) {
      failures.push(
        `加「${toolSpec(node.tool)?.title ?? node.tool}」失败：${useWorkflowStore.getState().toast?.message ?? '未知原因'}`
      );
      continue;
    }
    keyToId.set(node.key, id);
    added.push(`${node.key}（${toolSpec(node.tool)?.title ?? node.tool}）`);
    if (node.title) useWorkflowStore.getState().setNodeTitle(id, node.title);
  }

  /* 2. 参数 */
  const paramsApplied: string[] = [];
  for (const node of playbook.nodes) {
    const id = keyToId.get(node.key);
    if (!id) continue;
    for (const [key, value] of Object.entries(node.params ?? {})) {
      useWorkflowStore.getState().setNodeParam(id, key, value);
      const current = useWorkflowStore
        .getState()
        .graph?.nodes.find((n) => n.id === id)?.params?.[key];
      if (current === value) paramsApplied.push(`${node.key}.${key}=${value}`);
      else failures.push(`${node.key}.${key} 未写入（期望 ${value}，实际 ${current ?? '空'}）`);
    }
  }

  /* 3. 连线 */
  let edgeCount = 0;
  for (const edge of playbook.edges) {
    const from = splitPortRef(edge.from);
    const to = splitPortRef(edge.to);
    const fromId = from ? keyToId.get(from.nodeKey) : undefined;
    const toId = to ? keyToId.get(to.nodeKey) : undefined;
    if (!from || !to || !fromId || !toId) {
      failures.push(`连线 ${edge.from} → ${edge.to} 找不到端点`);
      continue;
    }
    const graph = useWorkflowStore.getState().graph;
    const exists = graph?.edges.some(
      (e) =>
        e.from.nodeId === fromId &&
        e.from.port === from.port &&
        e.to.nodeId === toId &&
        e.to.port === to.port
    );
    if (exists) {
      edgeCount += 1;
      continue;
    }
    const result = useWorkflowStore
      .getState()
      .connect({ nodeId: fromId, port: from.port }, { nodeId: toId, port: to.port });
    if (result.ok) edgeCount += 1;
    else failures.push(`连线 ${edge.from} → ${edge.to} 被拒绝：${result.reason ?? '未知原因'}`);
  }

  /* 4. 数据绑定：按类型找图层，找不到只问不填 */
  const bound: string[] = [];
  const missing: string[] = [];
  const usedLayerIds = new Set<string>();
  for (const requirement of playbook.requires) {
    const targets = Array.isArray(requirement.bindTo) ? requirement.bindTo : [requirement.bindTo];
    const graph = useWorkflowStore.getState().graph;
    const layers = useAppStore.getState().layers;
    const alreadyBound = graph
      ? targets
          .map((target) => {
            const ref = splitPortRef(target);
            const id = ref ? keyToId.get(ref.nodeKey) : undefined;
            return id && ref ? graph.bindings[`${id}:${ref.port}`] : undefined;
          })
          .find(Boolean)
      : undefined;
    const layer =
      (alreadyBound ? layers.find((l) => l.id === alreadyBound) : undefined) ??
      [...layers]
        .reverse()
        .find(
          (l) =>
            !usedLayerIds.has(l.id) &&
            layerMatchesRequirement(l, {
              kind: requirement.kind,
              required: true,
              label: requirement.label,
              hint: requirement.hint ?? '',
            }).ok
        );
    if (!layer) {
      missing.push(`${requirement.label}（${SLOT_KIND_LABEL[requirement.kind]}）`);
      continue;
    }
    usedLayerIds.add(layer.id);
    for (const target of targets) {
      const ref = splitPortRef(target);
      const id = ref ? keyToId.get(ref.nodeKey) : undefined;
      if (!ref || !id) {
        failures.push(`数据「${requirement.label}」的绑定目标 ${target} 找不到节点`);
        continue;
      }
      const graphNow = useWorkflowStore.getState().graph;
      const linked = graphNow?.edges.some((e) => e.to.nodeId === id && e.to.port === ref.port);
      if (linked) continue;
      useWorkflowStore.getState().setBinding(id, ref.port, layer.id);
      const applied = useWorkflowStore.getState().graph?.bindings[`${id}:${ref.port}`];
      if (applied === layer.id) bound.push(`${target}=${layer.name}`);
      else failures.push(`${target} 绑定未生效：${useWorkflowStore.getState().toast?.message ?? '未知原因'}`);
    }
  }

  /* 5. 有新增节点时自动整理布局，避免叠在一起 */
  if (added.length) useWorkflowStore.getState().autoLayout();

  const finalGraph = useWorkflowStore.getState().graph;
  /* 6. 数据齐全时直接切到图视图，让用户在界面上看到搭建结果 */
  const opened =
    !failures.length && !missing.length && finalGraph
      ? useWorkflowStore.getState().focusWorkflow(finalGraph.id, null, false)
      : false;
  const structure = `${playbook.title}：新增 ${added.length} 个节点${
    reused.length ? `、复用 ${reused.length} 个` : ''
  }，参数 ${paramsApplied.length} 项，连线 ${edgeCount} 条，绑定 ${bound.length} 个端口`;
  const detail = [
    baseNote,
    opened ? '已切到图视图，节点和连线可以直接继续改' : '',
    `当前图：${finalGraph?.nodes.length ?? 0} 节点 / ${finalGraph?.edges.length ?? 0} 连线`,
    added.length ? `新增：${added.join('、')}` : '',
    reused.length ? `复用：${reused.join('、')}` : '',
    paramsApplied.length ? `参数：${paramsApplied.join('、')}` : '',
    bound.length ? `绑定：${bound.join('、')}` : '',
    playbook.pitfalls?.length ? `注意：${playbook.pitfalls.join('；')}` : '',
  ]
    .filter(Boolean)
    .join('；');

  if (failures.length) {
    return fail('graph-playbook', `按方案搭建 · ${playbook.title}`, failures.join('；'), {
      detail,
      next: missing.length ? `还缺数据：${missing.join('、')}；补齐后我再继续` : '可以让我重试失败的节点或连线',
      params: { playbookId: playbook.id },
    });
  }

  return ok('graph-playbook', `按方案搭建 · ${playbook.title}`, structure, {
    detail,
    next: missing.length
      ? `还缺：${missing.join('、')}。告诉我用哪个图层，我直接绑定`
      : '数据已齐，直接说「运行整图」就能执行；也可以让我继续改参数或加节点',
    params: { playbookId: playbook.id },
  });
}

async function runGraphAction(): Promise<ActionResult> {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('run-graph', '执行整图', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  if (useChainStore.getState().runtime?.running) {
    return fail('run-graph', '执行整图', '正在执行中，请等当前节点结束或先停止');
  }
  const graphId = wf.graph.id;
  const title = wf.graph.title;
  await useWorkflowStore.getState().runGraph();
  const after = useWorkflowStore.getState();
  const run = after.lastGraphRun;
  if (!run || run.graphId !== graphId) {
    // 编译没通过时 runGraph 不会写执行记录：把校验面板里的真实错误原文回报出来
    const errors = (after.issues ?? []).filter((i) => i.level === 'error');
    const message = errors.length
      ? `图未通过编译（${errors.length} 条错误）：${errors.slice(0, 3).map((e) => e.message).join('；')}`
      : after.toast?.message ?? '执行流程未发生，未产生任何结果';
    return fail('run-graph', '执行整图', message, {
      detail: errors.length > 3 ? `其余 ${errors.length - 3} 条见校验面板` : undefined,
    });
  }
  const detail = run.steps
    .map((s) => {
      const cost = typeof s.durationMs === 'number' ? ` ${s.durationMs}ms` : '';
      const msg = s.message ? `（${s.message}）` : '';
      return `${s.title}：${STATUS_LABEL[s.status as StepRuntime['status']] ?? s.status}${cost}${msg}`;
    })
    .join('；');
  if (run.stopReason) {
    return challenge(
      'run-graph',
      `执行整图 · ${title}`,
      `中途停下（${run.stopReason}）：${run.stopMessage ?? '见执行记录'}`,
      '请补齐停下的节点所需数据或参数，或先创建副本后调整结构',
      { detail: `${detail}；已用 ${run.totalMs}ms` }
    );
  }
  if (run.failedCount > 0) {
    return fail('run-graph', `执行整图 · ${title}`, `${run.failedCount} 个节点失败`, {
      detail: `${detail}；总耗时 ${run.totalMs}ms`,
    });
  }
  const slowest = [...run.steps]
    .filter((s) => typeof s.durationMs === 'number')
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))[0];
  return ok('run-graph', `执行整图 · ${title}`, `${run.doneCount} 个节点完成，总耗时 ${run.totalMs}ms`, {
    detail: `${detail}${slowest ? `；最慢：${slowest.title} ${slowest.durationMs}ms` : ''}`,
    params: { nodeId: graphId },
  });
}

async function runGraphNode(step: AssistantStep): Promise<ActionResult> {
  const wf = useWorkflowStore.getState();
  if (!wf.graph) {
    return challenge('run-node', '试运行单节点', '当前没有打开的工作流或内置链', '请先打开一条链或工作流');
  }
  const nodeId = (step.slots.nodeId ?? '').trim() || wf.selection.nodes[0];
  if (!nodeId) {
    return challenge(
      'run-node',
      '试运行单节点',
      '没听清要跑哪个节点',
      `当前节点：${wf.graph.nodes.map((n) => `${n.id}（${n.title}）`).join('、')}`
    );
  }
  const node = wf.graph.nodes.find((n) => n.id === nodeId);
  if (!node) {
    return challenge('run-node', '试运行单节点', `图上没有节点「${nodeId}」`, `现有节点：${wf.graph.nodes.map((n) => n.id).join('、')}`);
  }
  if (useChainStore.getState().runtime?.running) {
    return fail('run-node', '试运行单节点', '正在执行中，请等当前节点结束或先停止');
  }
  await useWorkflowStore.getState().runNode(nodeId);
  const chain = useChainStore.getState();
  const runtime = chain.runtime?.steps[nodeId];
  const stop = chain.runtime?.stop;
  if (!runtime || runtime.status !== 'done') {
    return challenge(
      'run-node',
      `试运行单节点 · ${node.title}`,
      `节点未跑通：${stop?.message ?? runtime?.message ?? '没有执行记录'}`,
      stop?.fixes?.length ? `需要你补齐：${stop.fixes.join('；')}` : '请补齐该节点的数据或参数后我再试',
      { params: { nodeId } }
    );
  }
  return ok('run-node', `试运行单节点 · ${node.title}`, `节点「${node.title}」完成${runtime.durationMs ? `，耗时 ${runtime.durationMs}ms` : ''}`, {
    detail: runtime.message ? `结果：${runtime.message}` : undefined,
    params: { nodeId },
  });
}

/* ------------------------------------------------------------------ *
 * 入口
 * ------------------------------------------------------------------ */

const ORCHESTRATION_ACTIONS = new Set<AssistantStep['action']>([
  'open-chain',
  'chain-config',
  'chain-bind',
  'run-chain',
  'graph-fork',
  'graph-add-node',
  'graph-connect',
  'graph-bind',
  'graph-remove-node',
  'graph-disconnect',
  'graph-set-param',
  'graph-rename-node',
  'graph-layout',
  'graph-undo',
  'graph-redo',
  'graph-save',
  'graph-new',
  'graph-playbook',
  'run-graph',
  'run-node',
]);

export function isOrchestrationAction(action: AssistantStep['action']): boolean {
  return ORCHESTRATION_ACTIONS.has(action);
}

/**
 * 执行一个编排动作；非编排动作返回 null，交回 App 原有 switch。
 */
export async function runOrchestrationAction(step: AssistantStep): Promise<ActionResult | null> {
  if (!isOrchestrationAction(step.action)) return null;
  switch (step.action) {
    case 'open-chain':
      return openChain(step);
    case 'chain-config':
      return configureChain(step);
    case 'chain-bind':
      return bindChainSlot(step);
    case 'run-chain':
      return runChain(step);
    case 'graph-fork':
      return forkGraph();
    case 'graph-add-node':
      return addGraphNode(step);
    case 'graph-connect':
      return connectGraphNodes(step);
    case 'graph-bind':
      return bindGraphPort(step);
    case 'graph-remove-node':
      return removeGraphNode(step);
    case 'graph-disconnect':
      return disconnectGraphEdge(step);
    case 'graph-set-param':
      return setGraphNodeParam(step);
    case 'graph-rename-node':
      return renameGraphNode(step);
    case 'graph-layout':
      return layoutGraph();
    case 'graph-undo':
      return undoGraph();
    case 'graph-redo':
      return redoGraph();
    case 'graph-save':
      return saveGraph();
    case 'graph-new':
      return newGraph();
    case 'graph-playbook':
      return runPlaybook(step);
    case 'run-graph':
      return runGraphAction();
    case 'run-node':
      return runGraphNode(step);
    default:
      return null;
  }
}

/** 供测试/文档引用：编排动作的槽位要求 */
export const ORCHESTRATION_SLOT_HINTS: Record<string, string> = {
  'open-chain': 'chainId?（缺省用当前打开的链）',
  'chain-config': 'stepId + paramKey + paramValue',
  'chain-bind': 'stepId + portId + layerId/layerName',
  'run-chain': 'chainId?',
  'graph-fork': '无',
  'graph-add-node': 'nodeTool',
  'graph-connect': 'fromNodeId + fromPort + toNodeId + toPort',
  'graph-bind': 'nodeId + portId + layerId/layerName',
  'graph-remove-node': 'nodeId 或 nodeTool（可用标题片段）',
  'graph-disconnect': 'edgeId 或 fromNodeId + toNodeId（或单端点 nodeTool）',
  'graph-set-param': 'nodeId/nodeTool + paramKey + paramValue',
  'graph-rename-node': 'nodeId/nodeTool + nodeTitle',
  'graph-layout': '无',
  'graph-undo': '无',
  'graph-redo': '无',
  'graph-save': '无',
  'graph-new': '无',
  'graph-playbook': 'playbookId?（缺省按原话匹配方案）',
  'run-graph': '无',
  'run-node': 'nodeId?（缺省用当前选中节点）',
};

export const ORCHESTRATION_ACTIONS_LIST = [...ORCHESTRATION_ACTIONS];
