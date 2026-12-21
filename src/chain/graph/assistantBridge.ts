/**
 * 助手 ↔ 图编辑器桥（只读）
 *
 * 「这张图为什么连不上 / 锚怎么绑 / 哪个工具还不能用」依赖当前编辑态：
 * 连线失败要看端口类型对，锚要看未绑定的必填端口与现有图层，占位要看工具档位。
 * 把这些塞进系统提示词只能得到通用说法，所以这里直接读 workflowStore 的
 * 图、校验问题与绑定，给出可核对的原因与操作；答不了就引导指南第 15 章。
 *
 * 复盘类问题（为什么慢 / 哪个节点最慢 / 上次结果 / 哪里操作错）额外读：
 *   - chainStore 运行态的逐节点 status / durationMs / message（与文字视图同一份）
 *   - workflowStore.lastGraphRun（整图总耗时，本轮新增）
 *   - workflowStore.rejectedConnects（被拒连线，本轮新增）
 *   - analysisResultStore 里这次执行写下的结果卡（参数 / 指标 / 耗时 / 失败原因）
 *
 * 本桥本身只读：它只回答「为什么连不上 / 该绑哪张图层」这类需要当前图状态的问题。
 * 图编辑请求不再在这里拒绝——有可编辑的图时直接放行给意图引擎，由编排动作
 * （graph-add-node / graph-connect / graph-bind 等）真正落到 workflowStore 上。
 * 只有「还没有图」「内置链只读」「用户在问怎么改」这三种情况才由本桥说明。
 * 不 import chatService，避免循环依赖。
 */
import type { ChatAttachment } from '../../assistant/types';
import { useAppStore } from '../../hooks/useAppStore';
import { layerMatchesRequirement } from '../validate';
import { TOOL_CATALOG, toolSpec } from '../toolCatalog';
import type { WorkflowGraph, WorkflowNode } from './types';
import { bindingKey } from './types';
import { SLOT_KIND_LABEL } from './ports';
import type { GraphRunSummary, RejectedConnect } from '../workflowStore';
import { useWorkflowStore } from '../workflowStore';
import { useChainStore } from '../chainStore';
import { analysisResultStore, type AnalysisRecord } from '../../analysis/analysisResultStore';
import { matchPlaybook } from '../../assistant/playbooks/catalog';

const GRAPH_GUIDE_CHAPTER_ID = 'graph-editor';

const guideAttachment = (): ChatAttachment => ({
  type: 'guide',
  label: '📖 图编辑器：画布 / 节点 / 连线 / 锚',
  chapterId: GRAPH_GUIDE_CHAPTER_ID,
});

interface UnboundPort {
  node: WorkflowNode;
  portId: string;
  label: string;
  kind: string;
}

function unboundRequiredPorts(graph: WorkflowGraph): UnboundPort[] {
  const linked = new Set(graph.edges.map((e) => bindingKey(e.to.nodeId, e.to.port)));
  const out: UnboundPort[] = [];
  for (const node of graph.nodes) {
    const spec = toolSpec(node.tool);
    if (!spec) continue;
    for (const [portId, req] of Object.entries(spec.inputs)) {
      if (!req.required) continue;
      const key = bindingKey(node.id, portId);
      if (linked.has(key) || graph.bindings[key]) continue;
      out.push({ node, portId, label: req.label, kind: SLOT_KIND_LABEL[req.kind] });
    }
  }
  return out;
}

const NOT_WIRED = TOOL_CATALOG.filter((s) => s.execStatus === 'not-wired');

const STATUS_LABEL: Record<string, string> = {
  idle: '待执行',
  ready: '可执行',
  blocked: '被阻塞',
  running: '执行中',
  done: '已完成',
  failed: '失败',
  skipped: '跳过',
};

const ms = (value?: number): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)} ms` : '未记录';

const ago = (at: number): string => {
  const diff = Date.now() - at;
  if (diff < 60_000) return `${Math.max(1, Math.round(diff / 1000))} 秒前`;
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} 分钟前`;
  return `${Math.round(diff / 3_600_000)} 小时前`;
};

/** 当前图的运行态事实：只认「运行态就是这张图」的那一份，避免把别的链的数字张冠李戴 */
interface RuntimeFacts {
  steps: Array<{ id: string; title: string; status: string; durationMs?: number; message?: string }>;
  running: boolean;
  blocker?: { stepTitle: string; message: string };
  hasRun: boolean;
}

function runtimeFacts(graph: WorkflowGraph): RuntimeFacts | null {
  const chain = useChainStore.getState();
  const snapshot = chain.getSnapshot();
  if (!snapshot) return null;
  if (snapshot.chainId !== graph.id) return null;
  const hasRun =
    snapshot.steps.some((s) => s.status !== 'idle' && s.status !== 'ready') || !!snapshot.blocker;
  return {
    steps: snapshot.steps.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      durationMs: s.durationMs,
      message: s.message,
    })),
    running: snapshot.running,
    blocker: snapshot.blocker
      ? { stepTitle: snapshot.blocker.stepTitle, message: snapshot.blocker.message }
      : undefined,
    hasRun,
  };
}

function lastRunOf(graph: WorkflowGraph): GraphRunSummary | null {
  const run = useWorkflowStore.getState().lastGraphRun;
  return run && run.graphId === graph.id ? run : null;
}

function rejectedOf(graph: WorkflowGraph): RejectedConnect[] {
  return useWorkflowStore
    .getState()
    .rejectedConnects.filter((r) => r.graphId === graph.id)
    .slice(-5)
    .reverse();
}

/** 本图这次执行写下的结果卡（按时间倒序） */
function recordsOf(graph: WorkflowGraph): AnalysisRecord[] {
  return analysisResultStore
    .getRecords()
    .filter((r) => r.chainId === graph.id)
    .sort((a, b) => b.createdAt - a.createdAt);
}

function recordLine(record: AnalysisRecord): string {
  const params = record.params
    .slice(0, 4)
    .map((p) => `${p.label}=${p.value}`)
    .join('、');
  const metrics = record.metrics
    .slice(0, 4)
    .map((m) => `${m.label}=${m.value}`)
    .join('、');
  const bits = [`「${record.title}」${record.summary || ''}`.trim()];
  if (record.status !== 'success' && record.reason) bits.push(`失败原因：${record.reason}`);
  if (params) bits.push(`参数：${params}`);
  if (metrics) bits.push(`指标：${metrics}`);
  bits.push(`耗时 ${ms(record.durationMs)}`);
  return bits.join('；');
}

/** 「为什么会慢 / 哪个节点最慢」 */
function answerSlowQuestion(graph: WorkflowGraph, facts: RuntimeFacts | null): string {
  const run = lastRunOf(graph);
  const lines: string[] = [];
  if (!run && !facts?.hasRun) {
    lines.push('当前图还没有执行记录，所以没有可比较的耗时数据。');
    lines.push(
      `现在能确定的事实只有：图里有 ${graph.nodes.length} 个节点、${graph.edges.length} 条连线，执行是严格串行（同一时刻只跑一个节点）。`
    );
    lines.push('先点一次「执行全部」，我就能读到整图总耗时和每个节点的 durationMs，再判断慢在哪。');
    return lines.join('\n');
  }

  if (run) {
    const stop = run.stopMessage ? `，中途停下：${run.stopMessage}` : '';
    lines.push(
      `上一次整图执行总耗时 ${run.totalMs} ms（${run.doneCount} 个完成、${run.failedCount} 个失败、${run.skippedCount} 个跳过）${stop}。`
    );
  } else if (facts) {
    const sum = facts.steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    lines.push(`没有整图总耗时记录；按当前运行态的逐节点耗时相加约 ${Math.round(sum)} ms。`);
  }

  // 运行态不在本图（例如刷新后）时回落到 lastGraphRun：否则「刚才那次哪个最慢」永远读不到逐节点耗时
  const runtimeSteps = facts?.steps ?? [];
  const steps = (runtimeSteps.some((s) => typeof s.durationMs === 'number')
    ? runtimeSteps
    : (run?.steps ?? [])
  ).filter((s) => typeof s.durationMs === 'number');
  // 符号化/布局这类 helper 步骤的真实耗时是 0 ms，排序时必须保留，否则会被「只列前 3」漏掉
  const sorted = [...steps].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0));
  if (sorted.length) {
    lines.push(`节点耗时从长到短（共 ${sorted.length} 个，含 0 ms 的辅助步骤）：`);
    sorted.forEach((s, i) => {
      lines.push(`${i + 1}. 「${s.title}」${ms(s.durationMs)}（${STATUS_LABEL[s.status] ?? s.status}）`);
    });
    const total = run?.totalMs ?? sorted.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    const top = sorted[0];
    if (total > 0 && (top.durationMs ?? 0) / total >= 0.4) {
      const pct = Math.round(((top.durationMs ?? 0) / total) * 100);
      lines.push(
        `主要耗时集中在「${top.title}」：${ms(top.durationMs)}，占 ${pct}%。想确认是数据量还是参数，可以只选中这个节点点「试运行」。`
      );
    }
  } else {
    lines.push('这一次没有留下逐节点耗时（节点还没真正执行，或执行器没有写 durationMs）。');
  }

  if (facts?.blocker) {
    lines.push(`另外当前停在「${facts.blocker.stepTitle}」：${facts.blocker.message}`);
  } else if (run?.stopMessage) {
    lines.push(`本次中断原因：${run.stopMessage}`);
  }
  return lines.join('\n');
}

/** 「有没有节点失败 / 失败原因」 */
function answerFailureQuestion(graph: WorkflowGraph, facts: RuntimeFacts | null): string {
  const records = recordsOf(graph);
  const failRecords = records.filter((r) => r.status !== 'success');
  const failedSteps = (facts?.steps ?? []).filter((s) => s.status === 'failed');
  const lines: string[] = [];

  if (failedSteps.length) {
    lines.push(`本次执行有 ${failedSteps.length} 个节点失败：`);
    for (const step of failedSteps) {
      const record = failRecords.find((r) => r.stepId === step.id);
      const reason = step.message ?? record?.reason ?? '没有留下原因文本';
      lines.push(`- 「${step.title}」：${reason}`);
      const fixes = record?.fixes ?? [];
      if (fixes.length) lines.push(`  修法：${fixes[0]}`);
    }
  } else if (facts?.hasRun) {
    lines.push('本次执行没有失败节点。');
  } else {
    lines.push('当前图还没有执行记录，所以还没有「节点失败」这件事可查。');
  }

  if (facts?.blocker) {
    lines.push(`现在卡在「${facts.blocker.stepTitle}」：${facts.blocker.message}。这不是节点执行失败，是执行前的校验没过。`);
  }

  const errors = useWorkflowStore.getState().issues.filter((i) => i.level === 'error');
  if (errors.length) {
    lines.push(`另有 ${errors.length} 条编译错误（不修好执行起不来）：`);
    for (const issue of errors.slice(0, 3)) {
      lines.push(`- ${issue.message}${issue.fixes[0] ? `（修法：${issue.fixes[0]}）` : ''}`);
    }
  } else if (!failedSteps.length && facts?.hasRun) {
    lines.push('当前也没有编译错误。');
  }
  return lines.join('\n');
}

/**
 * 图未打开时的整图记录回答：只读 localStorage 恢复出来的 lastGraphRun。
 * 不假装能读结果卡（结果卡属于当前图的运行态），只报总耗时/完成数/节点耗时。
 */
function answerPersistedRun(run: GraphRunSummary): string {
  const lines: string[] = [];
  lines.push(
    `上次整图执行（${run.graphId}，${ago(run.startedAt)}）：总耗时 ${run.totalMs} ms，${run.doneCount} 个完成、${run.failedCount} 个失败、${run.skippedCount} 个跳过。`
  );
  if (run.stopMessage) lines.push(`中途停下：${run.stopMessage}`);
  const sorted = [...run.steps].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0));
  if (sorted.length) {
    lines.push(`节点耗时从长到短（共 ${sorted.length} 个）：`);
    sorted.forEach((s, i) => {
      lines.push(`${i + 1}. 「${s.title}」${s.durationMs ?? 0} ms${s.message ? `（${s.message}）` : ''}`);
    });
  }
  lines.push('这条记录存在本机（刷新/重开页面仍在）；打开对应模型构建器后，我可以继续读每一步的参数与结果卡。');
  return lines.join('\n');
}

/** 「上次执行结果是什么」 */
function answerLastRunQuestion(graph: WorkflowGraph, facts: RuntimeFacts | null): string {
  const run = lastRunOf(graph);
  const records = recordsOf(graph);
  if (!run && !facts?.hasRun && !records.length) {
    return '当前图还没有执行记录，也没有结果卡。点「执行全部」跑一次后，我可以把每个节点的参数、指标与耗时逐条读给你。';
  }

  const lines: string[] = [];
  if (run) {
    lines.push(
      `上一次整图执行：总耗时 ${run.totalMs} ms，${run.doneCount} 个完成、${run.failedCount} 个失败、${run.skippedCount} 个跳过。`
    );
    if (run.stopMessage) lines.push(`中途停下：${run.stopMessage}`);
  } else {
    lines.push('没有整图总耗时记录（这次可能只试运行了单个节点）。');
  }

  // 以本次执行的节点为准去找各自最近一条结果卡，避免混进上一轮的同名记录
  const ordered = run
    ? run.steps.map((s) => ({ id: s.nodeId, title: s.title }))
    : (facts?.steps ?? []).map((s) => ({ id: s.id, title: s.title }));
  const shown: AnalysisRecord[] = [];
  for (const step of ordered) {
    const record = records.find((r) => r.stepId === step.id);
    if (record) shown.push(record);
    if (shown.length >= 4) break;
  }
  if (!shown.length) shown.push(...records.slice(0, 3));

  if (shown.length) {
    lines.push('结果卡（参数 / 指标 / 耗时）：');
    for (const record of shown) lines.push(`- ${recordLine(record)}`);
  } else {
    lines.push('这次执行没有写结果卡：该工具不产出结果卡时，我只能给你节点状态与耗时，读不到参数与指标。');
  }

  const missing = ordered.filter((step) => !records.some((r) => r.stepId === step.id));
  if (missing.length && ordered.length) {
    lines.push(
      `没有结果卡的节点：${missing
        .slice(0, 4)
        .map((s) => `「${s.title}」`)
        .join('、')}（工具本身不写结果卡）。`
    );
  }
  return lines.join('\n');
}

/** 「我刚才哪里操作错了」 */
function answerReviewQuestion(graph: WorkflowGraph, facts: RuntimeFacts | null): string {
  const rejected = rejectedOf(graph);
  const failedSteps = (facts?.steps ?? []).filter((s) => s.status === 'failed');
  const unbound = unboundRequiredPorts(graph);
  const errors = useWorkflowStore.getState().issues.filter((i) => i.level === 'error');
  const lines: string[] = [];

  if (rejected.length) {
    lines.push('我先查到了这些被系统拒绝的连线尝试：');
    for (const item of rejected) {
      lines.push(
        `- 「${item.fromTitle}」的「${item.fromPortLabel}」→「${item.toTitle}」的「${item.toPortLabel}」被拒：${item.reason}（${ago(item.at)}）`
      );
    }
  } else {
    lines.push('没有查到被拒绝的连线尝试记录。');
  }

  if (failedSteps.length) {
    lines.push('执行上失败的节点：');
    for (const step of failedSteps) lines.push(`- 「${step.title}」：${step.message ?? '没有原因文本'}`);
  }

  if (errors.length) {
    lines.push(`当前图还有 ${errors.length} 条编译错误：`);
    for (const issue of errors.slice(0, 3)) lines.push(`- ${issue.message}`);
  }
  if (unbound.length) {
    lines.push(
      `另有 ${unbound.length} 个必填端口没有连线也没有绑锚：${unbound
        .slice(0, 3)
        .map((u) => `「${u.node.title}」的「${u.label}」`)
        .join('、')}。`
    );
  }

  if (!rejected.length && !failedSteps.length && !errors.length && !unbound.length) {
    lines.push('没有被拒绝的连线、没有失败节点、也没有校验错误——从系统记录看，图上没有"被拦下"的操作。');
  }

  lines.push(
    '我读不到你的完整点击历史，也没有参数修改的撤销记录；能核对的是被拒连线、节点状态与当前参数值。如果你指的是某次具体点击，说清是哪个节点/端口，我再按当前值帮你对。'
  );
  return lines.join('\n');
}

/** 「这个图还能怎么优化」——每条建议都要挂在当前图的真实事实上 */
function answerOptimizeQuestion(graph: WorkflowGraph, facts: RuntimeFacts | null): string {
  const lines: string[] = [];
  const unbound = unboundRequiredPorts(graph);
  const errors = useWorkflowStore.getState().issues.filter((i) => i.level === 'error');
  const failedSteps = (facts?.steps ?? []).filter((s) => s.status === 'failed');
  const run = lastRunOf(graph);
  const runtimeSteps = facts?.steps ?? [];
  const timed = (runtimeSteps.some((s) => typeof s.durationMs === 'number')
    ? runtimeSteps
    : (run?.steps ?? [])
  )
    .filter((s) => typeof s.durationMs === 'number')
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0));

  if (errors.length) {
    lines.push(`1）先修校验错误（${errors.length} 条），否则执行起不来：`);
    for (const issue of errors.slice(0, 3)) lines.push(`- ${issue.message}`);
  } else if (unbound.length) {
    lines.push(`1）先把 ${unbound.length} 个必填端口补齐（连线或绑锚）：`);
    for (const item of unbound.slice(0, 3)) {
      lines.push(`- 「${item.node.title}」的「${item.label}」（需要 ${item.kind}）`);
    }
  } else {
    lines.push('1）结构上目前没有校验错误，也没有悬空的必填端口。');
  }

  if (failedSteps.length) {
    lines.push(`2）先处理失败节点：${failedSteps.map((s) => `「${s.title}」`).join('、')}。`);
  } else if (run) {
    lines.push(`2）上一次整图执行 ${run.totalMs} ms，${run.failedCount} 个失败节点。`);
  } else {
    lines.push('2）还没有执行记录，耗时层面的优化给不出依据；先跑一次我才能比较节点耗时。');
  }

  if (timed.length) {
    const total = run?.totalMs ?? timed.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    const top = timed[0];
    const pct = total > 0 ? Math.round(((top.durationMs ?? 0) / total) * 100) : 0;
    lines.push(`3）耗时最长的节点是「${top.title}」（${ms(top.durationMs)}${pct ? `，占 ${pct}%` : ''}），可以先单独试运行它，确认瓶颈在数据量还是参数。`);
  } else {
    lines.push('3）没有逐节点耗时，判断不了瓶颈节点。');
  }

  // 同一个工具被放了多个节点：只在真实存在时才提
  const byTool = new Map<string, string[]>();
  for (const node of graph.nodes) {
    const list = byTool.get(node.tool) ?? [];
    list.push(node.title);
    byTool.set(node.tool, list);
  }
  const dup = [...byTool.entries()].filter(([, titles]) => titles.length > 1);
  if (dup.length) {
    lines.push(
      `4）图里有重复工具节点：${dup
        .slice(0, 2)
        .map(([, titles]) => titles.join(' / '))
        .join('；')}——如果只需要一份结果，可以删掉多余的，减少串行等待。`
    );
  }
  return lines.join('\n');
}

/**
 * 图编辑能力说明：返回 null 表示「现在就能改」，调用方应放行给动作层。
 * 只在三种情况给文字：没有图、内置链只读、用户在问怎么改（而不是让我改）。
 */
function graphEditNote(graph: WorkflowGraph | null, howTo: boolean): string | null {
  if (!graph) {
    return [
      '能改，但当前没有可编辑的图。先打开模型构建器浮窗并切到「图」页签（或新建一张空工作流），右侧「AI 编排」栏就是我们的对话入口，刚才这段对话会接着用。',
      '顺便说清要加哪个工具、连到哪个端口，我一次就能做对。',
    ].join('\n');
  }
  if (useWorkflowStore.getState().mode === 'builtin') {
    return [
      `能改，但当前《${graph.title}》是内置链，内置链只读（防止改坏模板）。`,
      '在浮窗点「创建副本」，副本建好后我就能在这张图上加节点、连线、绑锚、改参数和执行。',
    ].join('\n');
  }
  if (howTo) {
    return [
      '能改。直接说要求最省事，例如「加一个坡度节点」「把等高线连到布局」「把 DEM 绑到地形渲染的 DEM 端口」，我按当前图执行。',
      '自己动手也可以：① 左侧工具库双击或拖入节点；② 从右侧输出端口拖到目标节点左侧输入端口；③ 未连线的必填端口在节点底部「锚」行选图层；④ 看底部校验后点「执行全部」。',
    ].join('\n');
  }
  return null;
}

/** 图相关提问的拦截：只在高置信关键词命中时返回，避免抢答普通问题 */
export function answerGraphQuestion(text: string): { text: string; attachments?: ChatAttachment[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 预存编排方案（等高线专题图 / 洪水风险图…）是整图搭建请求，交给意图引擎 → graph-playbook
  if (matchPlaybook(trimmed)) return null;

  // 0) 图编辑请求：优先于一切问答，避免回一段教学让人以为已经改过图
  const asksEdit =
    /(在|往|给|对).{0,6}(图|画布|工作流).{0,10}(加|添加|新增|插入|删|删除|移除|连线|连上|接上|断开|改|修改|调|绑|设置)/.test(
      trimmed
    ) ||
    /(加|添加|新增|插入|删|删除|移除).{0,6}(一个|个|两个|几个|新)?[\u4e00-\u9fa5A-Za-z]{0,10}节点/.test(trimmed) ||
    /(连|接|绑).{0,3}(到|至|上).{0,10}(节点|端口|锚)/.test(trimmed) ||
    /(改|修改|调整|设置).{0,10}(节点|端口|锚|参数).{0,6}(值|成|为|到)?/.test(trimmed) ||
    /(绑定|绑).{0,6}(锚|端口)/.test(trimmed) ||
    // 「断开这条边」「帮我把节点连起来」这类口语：必须走编辑拒绝分支，不能落到只读答疑
    /(断开|断掉|拆掉|删掉|删去|移除).{0,6}(这条|那条|该|这条|一条|一根)?(边|连线|连接|线)/.test(trimmed) ||
    /(帮|请|给|把).{0,8}(节点|它们|这两个|两个节点).{0,6}(连|接)(起来|上|好)?/.test(trimmed) ||
    /把.{0,8}(连|接)起来/.test(trimmed);

  if (asksEdit) {
    // 问「怎么改」只给操作说明；有可编辑的图时明确指令放行，交给意图引擎 → 编排动作
    const howTo = /怎么|如何|怎样|能不能|可不可以|是否/.test(trimmed);
    // 用户自己要求先建副本（「创建副本，然后加一个坡度节点」）：放行，让 graph-fork + 编辑动作按顺序执行
    const asksForkFirst = /创建副本|复制副本|克隆|另存副本|复制图/.test(trimmed);
    if (asksForkFirst && !howTo) return null;
    const note = graphEditNote(useWorkflowStore.getState().graph, howTo);
    if (note) return { text: note, attachments: [guideAttachment()] };
    return null;
  }

  // 纯编辑命令（撤销/重做/自动布局/保存/新建/创建副本）是「让我做」，不是「问我现状」：
  // 必须放行到动作层，否则会被下面的图状态汇总吞掉，用户看到一段只读描述却没执行。
  const isPureEditCommand =
    /^(?:请|帮我|麻烦|直接)?\s*(?:撤销|撤回|重做)(?:上一步|一步|刚才|一下)?\s*[。!！]?$/.test(trimmed) ||
    /^(?:请|帮我|麻烦|直接)?\s*(?:自动|重新|整理|重排)(?:一下)?布局\s*[。!！]?$/.test(trimmed) ||
    /^(?:请|帮我|麻烦|直接)?\s*保存(?:工作流|任务图|当前工作流|这张图|图)\s*[。!！]?$/.test(trimmed) ||
    /^(?:请|帮我|麻烦|直接)?\s*(?:新建|创建)(?:一个)?(?:空)?(?:工作流|任务图)\s*[。!！]?$/.test(trimmed) ||
    /^(?:请|帮我|麻烦|直接)?\s*(?:创建|生成|做)(?:一个)?副本\s*[。!！]?$/.test(trimmed);
  if (isPureEditCommand) return null;

  // 1) 复盘 / 过程数据类问题：慢、最慢、失败、上次结果、哪里操作错、怎么优化
  const asksTiming = /跑得慢|很慢|太慢|为什么慢|慢在|提速|耗时|用时|多久|性能|最慢|哪个节点.{0,4}(时间|耗时|慢)/.test(
    trimmed
  );
  const asksFailure = /(节点|步骤|这一步|哪一步).{0,8}(失败|报错|出错|没成功|不成功)|失败原因|为什么失败|执行失败|有没有.{0,4}失败/.test(
    trimmed
  );
  const asksLastRun =
    /(上次|上回|最近|刚才|上一次).{0,6}(执行|运行|跑|结果|输出)|执行结果|运行结果|结果是什么|跑完了吗|跑成功了吗/.test(
      trimmed
    );
  const asksReview =
    /我刚才|哪里.{0,2}(操作|做|点|填).{0,2}错|哪一步.{0,4}错|我做错|操作错|操作有问题/.test(trimmed);
  // 「还能怎么优化」必须单独成支：原来被 asksReview 吞掉，导致 answerOptimizeQuestion 从未被调用
  const asksOptimize =
    /还能.{0,4}(怎么|怎样|如何).{0,2}(优化|改进|提升)|怎么优化|如何优化|怎么改进|如何改进|怎么提升|如何提升|优化.{0,4}(建议|空间|方向)|有(什么|啥).{0,4}(优化|改进)/.test(
      trimmed
    );

  const store = useWorkflowStore.getState();
  const graph = store.graph;

  if (!graph) {
    // 没打开图时，整图执行记录仍可从 localStorage 恢复：刷新后追问「上次执行结果」应能直接回答，
    // 而不是要求用户先打开图（记录已在 workflowStore 启动时恢复）。
    const persistedRun = store.lastGraphRun;
    if ((asksLastRun || asksTiming) && persistedRun) {
      return { text: answerPersistedRun(persistedRun), attachments: [guideAttachment()] };
    }
    if (asksTiming || asksLastRun || asksFailure || asksReview || asksOptimize) {
      return {
        text: '当前没有打开图，我读不到图的状态与执行记录。先打开任意模型构建器浮窗并切到「图」页签，再问「为什么慢 / 上次结果 / 哪里操作错」，我会按当前图的真实数据回答。',
        attachments: [guideAttachment()],
      };
    }
    return null;
  }

  const facts = runtimeFacts(graph);
  if (asksOptimize) {
    return { text: answerOptimizeQuestion(graph, facts), attachments: [guideAttachment()] };
  }
  if (asksTiming) {
    return { text: answerSlowQuestion(graph, facts), attachments: [guideAttachment()] };
  }
  if (asksFailure) {
    return { text: answerFailureQuestion(graph, facts), attachments: [guideAttachment()] };
  }
  if (asksLastRun) {
    return { text: answerLastRunQuestion(graph, facts), attachments: [guideAttachment()] };
  }
  if (asksReview) {
    return { text: answerReviewQuestion(graph, facts), attachments: [guideAttachment()] };
  }

  const asksConnect =
    /连不上|连不了|接不上|连错|连线.{0,6}(失败|报错|拒绝|不成功)|为什么.{0,4}连|类型不兼容|端口.{0,4}(错|不对|不匹配)/.test(
      trimmed
    );
  const asksAnchor =
    /外部锚|数据锚|锚.{0,6}(怎么|如何|是|没|未|绑|不)|绑定.{0,6}(锚|数据|图层)|绑不上|(必填)?端口.{0,8}(没|未)(绑|连|接)|没(有)?(连线|连上|接上)|未连线|缺(少)?(数据|输入)/.test(
      trimmed
    );
  const asksNotWired =
    /占位|未接入|哪个工具.{0,4}(不能|不可|没)|工具.{0,6}(不能|不可).{0,3}用|哪些工具.{0,4}(能|可以)/.test(
      trimmed
    );
  const asksGraph =
    /图编辑器|画布|图视图|工作流图|建图|搭.{0,3}图|新建工作流|创建副本|自动布局|撤销|重做|节点.{0,6}(拖动|参数|端口|连|接)|连起来|连接节点/.test(
      trimmed
    );

  if (!asksConnect && !asksAnchor && !asksNotWired && !asksGraph) return null;

  const errors = store.issues.filter((i) => i.level === 'error');
  const lines: string[] = [
    `当前图：《${graph.title}》（${graph.nodes.length} 个节点、${graph.edges.length} 条连线）${
      store.mode === 'builtin' ? '，内置链只读' : ''
    }。`,
  ];

  // 2) 连线失败
  if (asksConnect) {
    const portErrors = store.issues.filter((i) => i.rule === 'R4');
    const rejected = rejectedOf(graph);
    if (rejected.length) {
      lines.push('最近被拒绝的连线尝试：');
      for (const item of rejected.slice(0, 3)) {
        lines.push(
          `- 「${item.fromTitle}」的「${item.fromPortLabel}」→「${item.toTitle}」的「${item.toPortLabel}」：${item.reason}（${ago(item.at)}）`
        );
      }
    }
    if (portErrors.length) {
      lines.push('当前图里的连线问题：');
      for (const issue of portErrors.slice(0, 5)) {
        lines.push(`- ${issue.message}${issue.fixes[0] ? `（修法：${issue.fixes[0]}）` : ''}`);
      }
    } else if (!rejected.length) {
      lines.push('当前图里没有「类型不兼容」的连线错误，也没有被拒绝的连线记录。');
    }
    lines.push(
      '类型规则：同类型互通；点/线/面与「任意矢量」互通；DEM、连续栅格、类别栅格之间互不互通。被拒的三种常见原因是：类型不兼容、会形成环、内置链只读。'
    );
    if (store.mode === 'builtin') lines.push('当前是内置链，连线被拒多半是因为只读。');
    return { text: lines.join('\n'), attachments: [guideAttachment()] };
  }

  // 3) 锚怎么绑 / 哪些必填端口没绑
  if (asksAnchor) {
    const unbound = unboundRequiredPorts(graph);
    if (!unbound.length) {
      lines.push('当前图的必填端口都已经连线或绑定了外部锚，没有悬空的锚。');
    } else {
      lines.push(`还有 ${unbound.length} 个必填端口未连线也未绑定：`);
      for (const item of unbound.slice(0, 6)) {
        lines.push(`- 节点「${item.node.title}」的「${item.label}」（需要 ${item.kind}）`);
      }
      const first = unbound[0];
      const spec = toolSpec(first.node.tool);
      const req = spec?.inputs[first.portId];
      const candidates = req
        ? useAppStore
            .getState()
            .layers.filter((l) => layerMatchesRequirement(l, req).ok)
            .map((l) => l.name)
        : [];
      if (candidates.length) {
        lines.push(`以第一个为例，当前可用图层：${candidates.slice(0, 5).join('、')}。`);
      } else {
        lines.push('当前没有类型匹配的图层，需要先导入数据或先做重分类/重采样。');
      }
    }
    lines.push(
      '绑定方法：点节点底部的「锚」行下拉，选「可用图层」；类型不匹配的图层在下拉里会单独分组且不可选。被拒时会提示「该图层类型与该端口不匹配，未绑定」。'
    );
    lines.push('锚与文字视图的数据槽是同一套判定：文字视图选好的数据切到图会自动同步成锚，反之亦然。');
    return { text: lines.join('\n'), attachments: [guideAttachment()] };
  }

  // 4) 占位/未接入工具
  if (asksNotWired) {
    if (NOT_WIRED.length) {
      lines.push(`目前有 ${NOT_WIRED.length} 个工具尚未接入执行器（占位）：`);
      lines.push(NOT_WIRED.slice(0, 10).map((s) => `- ${s.title}（${s.tool}）`).join('\n'));
      lines.push('它们默认隐藏，勾选工具库的「显示未接入工具」才会出现；占位只用于看说明，拖进图会被拒绝，编译时也会报「尚未接入执行器，无法编译」。');
    } else {
      lines.push('工具目录里目前没有占位工具，全部都已接入执行器。');
    }
    return { text: lines.join('\n'), attachments: [guideAttachment()] };
  }

  // 5) 图的一般问题（只讲当前图能核对的事实 + 指南，不再输出整段建图教学）
  lines.push(
    errors.length
      ? `当前有 ${errors.length} 条编译错误，第一条：${errors[0].message}`
      : '当前图没有编译错误，可以点「执行全部」。'
  );
  const run = lastRunOf(graph);
  if (run) {
    lines.push(`上一次整图执行耗时 ${run.totalMs} ms（${run.doneCount} 个完成、${run.failedCount} 个失败）。`);
  } else {
    lines.push('这张图还没有整图执行记录。');
  }
  return { text: lines.join('\n'), attachments: [guideAttachment()] };
}
