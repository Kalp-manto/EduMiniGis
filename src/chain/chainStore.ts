import { create } from 'zustand';
import type { Layer } from '../types';
import type { RasterCategory, RasterGrid } from '../types/raster';
import { useAppStore } from '../hooks/useAppStore';
import {
  analysisResultStore,
  makeAnalysisRecordId,
  makeCardSummary,
  makeFailureSummary,
  ANALYSIS_TOOL_PAGE,
  type AnalysisRecord,
} from '../analysis/analysisResultStore';
import type { AnalysisToolKey } from '../analysis/analysisGuides';
import { CHAIN_TEMPLATES, getChainTemplate } from './chains';
import { executeStep } from './executors';
import { fillDownstreamSlots } from './slotFill';
import {
  getNumberParam,
  getParamValue,
  layerMatchesRequirement,
  nextStepOf,
  optionalInputsUnsatisfied,
  validateStep,
} from './validate';
import { applyChainEdits, type ChainEditApplyResult } from './intent/chainEdits';
import type { ChainEdit, PurposeDefaults } from './intent/types';
import type {
  ChainId,
  ChainRuntime,
  ChainStep,
  ChainStop,
  ChainTemplate,
  ChainValidationIssue,
  ControlRunState,
  DataSlot,
  FactValue,
  IterationScope,
  ProgramLoop,
  ProgramNode,
  StepExecContext,
  StepExecResult,
  StepRuntime,
} from './types';
import { slotKey } from './types';
import { deriveFacts, evaluatePredicate, describePredicate } from './control/facts';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { judge } from '../rules/judgment';

/** 浮窗位置持久化（与任务链进度分离，只记界面状态） */
const WINDOW_STORAGE_KEY = 'task_chain_window_v1';

interface StoredWindow {
  x: number;
  y: number;
  minimized: boolean;
}

function loadWindow(): StoredWindow {
  try {
    const raw = localStorage.getItem(WINDOW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredWindow>;
      return {
        x: Number.isFinite(parsed.x) ? Number(parsed.x) : 24,
        y: Number.isFinite(parsed.y) ? Number(parsed.y) : 96,
        minimized: parsed.minimized === true,
      };
    }
  } catch {
    // 忽略损坏的本地记录
  }
  return { x: 24, y: 96, minimized: false };
}

function clampToViewport(x: number, y: number): { x: number; y: number } {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  const width = Math.min(340, Math.max(240, w - 16));
  return {
    x: Math.min(Math.max(x, 4), Math.max(4, w - width - 8)),
    y: Math.min(Math.max(y, 4), Math.max(4, h - 80)),
  };
}

function persistWindow(x: number, y: number, minimized: boolean): void {
  try {
    localStorage.setItem(WINDOW_STORAGE_KEY, JSON.stringify({ x, y, minimized }));
  } catch {
    // localStorage 不可用时仅本会话生效
  }
}

function defaultParams(template: ChainTemplate): Record<string, string> {
  const params: Record<string, string> = {};
  const layers = useAppStore.getState().layers;
  const initial = template.initialParams?.(layers) ?? {};
  for (const step of template.steps) {
    for (const spec of step.params) {
      params[`${step.id}:${spec.key}`] = initial[step.id]?.[spec.key] ?? spec.default;
    }
  }
  return params;
}

function freshRuntime(template: ChainTemplate): ChainRuntime {
  const steps: Record<string, StepRuntime> = {};
  for (const step of template.steps) steps[step.id] = { status: 'idle' };
  return {
    chainId: template.id,
    slots: {},
    params: defaultParams(template),
    steps,
    activeStepId: template.steps[0]?.id,
    running: false,
    auto: false,
    updatedAt: Date.now(),
  };
}

/** 下游步骤（含间接）——用于参数改动后的失效传播 */
function downstreamOf(template: ChainTemplate, stepId: string): Set<string> {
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
  return out;
}

/**
 * 需要失效的步骤集合：自身 + 下游。
 * 换 DEM 时覆盖所有依赖 DEM 的步骤，避免旧的高程派生结果继续被当作有效。
 */
function invalidateSet(template: ChainTemplate, stepId: string, demChanged: boolean): Set<string> {
  const ids = new Set<string>([stepId, ...downstreamOf(template, stepId)]);
  if (demChanged) {
    for (const step of template.steps) {
      if (!Object.values(step.inputs).some((r) => r.kind === 'dem')) continue;
      ids.add(step.id);
      for (const d of downstreamOf(template, step.id)) ids.add(d);
    }
  }
  return ids;
}

function issueToStop(step: ChainStep, issue: ChainValidationIssue): ChainStop {
  let reason: ChainStop['reason'] = 'missing-data';
  if (issue.rule === 'R6') reason = 'missing-param';
  else if (issue.rule === 'R7' || issue.rule === 'R8' || issue.rule === 'R4' || issue.rule === 'R9') reason = 'invalid-param';
  // R3 缺数据优先按缺数据处理；needsDecision 只在「数据齐备、自动模式准备执行」时单独停下询问
  return { reason, stepId: step.id, message: issue.message, fixes: issue.fixes };
}

function layerByName(name?: string): Layer | undefined {
  if (!name) return undefined;
  // 后加入的同名图层优先（执行器会先删同名再新增）
  return [...useAppStore.getState().layers].reverse().find((l) => l.name === name);
}

/**
 * 用户中止的统一文案：文字视图的停止卡片、图视图的提示条与 toast 都引用同一句，
 * 避免两边说法不一致。
 */
export const USER_STOP_MESSAGE = '已请求停止：当前步骤执行完就停，剩余步骤保持待执行';

/**
 * 让出一帧：步骤计算是同步长任务，先让浏览器把「运行中」状态与进度画出来，
 * 停止按钮才有机会出现并被点到。
 */
function yieldForPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export interface ChainSnapshot {
  chainId: ChainId;
  title: string;
  goal: string;
  steps: Array<{ id: string; title: string; status: StepRuntime['status']; durationMs?: number; message?: string }>;
  activeStepId?: string;
  doneCount: number;
  totalCount: number;
  next?: { id: string; title: string };
  blocker?: { stepId: string; stepTitle: string; message: string; reason: ChainStop['reason']; fixes: string[] };
  lastMessage?: string;
  auto: boolean;
  running: boolean;
  /** 控制容器运行摘要（条件走向 / 循环轮次）；无控制结构时缺省 */
  controls?: ControlRunState[];
}

interface EditsPreview {
  template: ChainTemplate;
  runtime: ChainRuntime;
  summary: string[];
  issues: ChainValidationIssue[];
}

interface ChainState {
  chainId: ChainId | null;
  runtime: ChainRuntime | null;
  /** 对话式改链后的链定义覆盖（不持久化，重新打开链时清空） */
  overrideTemplate: ChainTemplate | null;
  /** 目的层给出的档位说明（教学/科研/缺数据降级等） */
  purposeNotes: string[];
  /** 待确认的改链预览 */
  editsPreview: EditsPreview | null;
  chainOpen: boolean;
  minimized: boolean;
  pos: { x: number; y: number };
  autoPending: boolean;
  slotErrors: Record<string, string>;
  acknowledged: Record<string, boolean>;
  /** 步骤间共享缓存（不持久化） */
  execCache: Map<string, unknown>;
  /**
   * 当前迭代作用域（循环体内非空）。图层名与缓存 key 都按轮次隔离，
   * 循环结束后清空；不在循环里时为 null。
   */
  iterationScope: IterationScope | null;
  sampleLoader?: () => Promise<Layer | null>;
  layoutOpener?: () => void;

  registerSampleLoader(fn: () => Promise<Layer | null>): void;
  registerLayoutOpener(fn: () => void): void;
  /** 触发已注册的布局入口（结果卡 / 外部组件复用同一实现） */
  openLayout(): void;

  openLauncherChain(id: ChainId): void;
  /** 按目的层默认值打开链（含补步/删步），返回应用结果供界面提示 */
  openChainWithDefaults(id: ChainId, defaults: PurposeDefaults): ChainEditApplyResult;
  /** 对话式改链：先预览，不直接生效 */
  previewEdits(edits: ChainEdit[]): ChainEditApplyResult;
  confirmEdits(): void;
  discardEdits(): void;
  closeWindow(): void;
  minimizeWindow(): void;
  restoreWindow(): void;
  setPos(x: number, y: number): void;
  /** 拖动结束后写入本地存储 */
  persistPos(): void;
  selectSlot(stepId: string, reqId: string, layerId: string): void;
  clearSlot(stepId: string, reqId: string): void;
  useSampleData(): Promise<boolean>;
  setParam(stepId: string, key: string, value: string): void;
  setActiveStep(stepId: string): void;
  resetChain(): void;

  /** 图视图：载入编译后的工作流（新建运行态，外部数据锚写进槽位） */
  openCompiledTemplate(template: ChainTemplate, params: Record<string, string>, bindings: Record<string, string>): void;
  /** 图视图：结构/参数变化后刷新链定义，保留已完成的步骤状态；传入 bindings 时同步外部数据锚 */
  refreshCompiledTemplate(
    template: ChainTemplate,
    params: Record<string, string>,
    bindings?: Record<string, string>
  ): void;
  /** 上游改动：把指定步骤标记为待执行（已执行结果作废） */
  markStale(stepIds: string[]): void;
  /** 单个节点试运行（不要求按顺序，不影响其他节点） */
  runSingleStep(stepId: string): Promise<boolean>;
  /**
   * 图视图：单节点隔离执行——只按「该节点 + 上游闭包」的模板校验与执行，
   * 不要求整张图编译通过。chainId 仍是图 id，结果卡 / 历史 / 节点徽标照常归属。
   */
  runIsolatedStep(
    template: ChainTemplate,
    params: Record<string, string>,
    bindings: Record<string, string>,
    stepId: string
  ): Promise<boolean>;
  /** 从当前步骤起自动执行（图视图的「执行全部」） */
  startRunAll(): Promise<void>;

  runNext(): Promise<boolean>;
  runAll(): Promise<void>;
  stopRun(): void;
  requestAuto(): void;
  cancelAuto(): void;
  confirmAuto(): Promise<void>;
  /** 需要决策的步骤：记为用户已确认，并继续自动执行 */
  resumeAutoAfterDecision(): Promise<void>;

  getSnapshot(): ChainSnapshot | null;
}

/** 步骤被门禁挡住时记录过程事件（不含提示自由文本，只记规则号） */
function emitStepBlocked(chainId: string, stepId: string, stepTitle: string, rule: string) {
  diagnosisBus.emit({
    projectId: '',
    taskId: chainId,
    action: 'CHAIN_STEP_BLOCKED',
    target: `chain_${chainId}_step_${stepId}`,
    parameters: { chainId, stepId, stepTitle, rule },
    metadata: { source: 'system' },
  });
}

export const useChainStore = create<ChainState>((set, get) => {
  /** 当前生效的链定义：改链覆盖优先，否则用默认链 */
  const templateOf = (state: ChainState): ChainTemplate | undefined =>
    state.overrideTemplate ?? (state.chainId ? getChainTemplate(state.chainId) : undefined);

  /** 迭代作用域下的图层名：`原名 #轮次`（无作用域时原样返回） */
  const scopedName = (name: string, scope: IterationScope | null = get().iterationScope): string =>
    scope ? `${name} #${scope.index}` : name;

  /**
   * 迭代作用域下的缓存视图：读写自动加 `${containerId}#${index}:` 前缀。
   * 不隔离会让 floodStats / depthClassResult 这类手写 key 跨轮串值。
   */
  const scopedCache = (base: Map<string, unknown>): Map<string, unknown> => {
    const scope = get().iterationScope;
    if (!scope) return base;
    const pre = `${scope.containerId}#${scope.index}:`;
    const view = {
      get: (k: string) => base.get(pre + k),
      set: (k: string, v: unknown) => {
        base.set(pre + k, v);
        return view;
      },
      has: (k: string) => base.has(pre + k),
      delete: (k: string) => base.delete(pre + k),
      clear: () => undefined,
      get size() {
        return 0;
      },
      keys: () => new Map<string, unknown>().keys(),
      values: () => new Map<string, unknown>().values(),
      entries: () => new Map<string, unknown>().entries(),
      forEach: () => undefined,
      [Symbol.iterator]: () => new Map<string, unknown>()[Symbol.iterator](),
    };
    return view as unknown as Map<string, unknown>;
  };

  const buildContext = (): StepExecContext => ({
    get layers() {
      return useAppStore.getState().layers;
    },
    // 迭代作用域内统一在落层处改名：执行器不需要各自拼后缀，下游按名字反查也能命中本轮图层
    addLayer: (layer) => useAppStore.getState().addLayer({ ...layer, name: scopedName(layer.name) }),
    updateLayer: (id, patch) => useAppStore.getState().updateLayer(id, patch),
    removeLayer: (id) => useAppStore.getState().removeLayer(id),
    addHydroRaster: (name, dataUrl, bbox, grid, categories, kind) => {
      const scoped = scopedName(name);
      const state = useAppStore.getState();
      const bounds = { north: bbox[3], south: bbox[1], east: bbox[2], west: bbox[0] };
      const existing = state.layers.find(
        (l) => l.type === 'raster' && l.id.startsWith('raster-hydro-') && l.name === scoped
      );
      if (existing) {
        state.updateLayer(existing.id, {
          rasterUrl: dataUrl,
          rasterData: grid,
          rasterKind: kind,
          categories,
          bounds,
          visible: true,
        });
        return;
      }
      state.addLayer({
        id: `raster-hydro-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: scoped,
        type: 'raster',
        visible: true,
        opacity: 0.85,
        features: [],
        rasterUrl: dataUrl,
        rasterData: grid,
        rasterKind: kind,
        categories,
        bounds,
      });
    },
    selectLayer: (id) => useAppStore.getState().setSelectedLayerId(id),
    useSampleDem: () => get().useSampleData().then(() => useAppStore.getState().layers.find((l) => l.type === 'dem') ?? null),
    openLayout: () => get().layoutOpener?.(),
    cache: scopedCache(get().execCache),
    scopeName: (name: string) => scopedName(name),
  });

  const writeRecord = (
    template: ChainTemplate,
    step: ChainStep,
    result: StepExecResult
  ): { id?: string; layerName: string } => {
    const tool = (result.card?.tool ?? result.failure?.tool ?? 'dem-contour') as AnalysisToolKey;
    // 优先记录本步真正产出的图层名；否则历史会统一显示输入 DEM 的名字，定位到错误图层
    const layerName =
      result.outputs?.find((o) => o.layerName)?.layerName ??
      Object.values(get().runtime?.slots ?? {}).find((s) => s.state !== 'empty')?.layerName ??
      '模型构建器';
    if (result.card) {
      const card = result.card;
      const record: AnalysisRecord = {
        id: makeAnalysisRecordId(tool),
        tool,
        toolPage: ANALYSIS_TOOL_PAGE[tool],
        status: 'success',
        createdAt: Date.now(),
        durationMs: Math.max(0, Math.round(result.durationMs)),
        layerName,
        title: card.title,
        summary: makeCardSummary(card),
        method: card.method,
        params: card.params,
        metrics: card.metrics,
        card,
        chainId: template.id,
        stepId: step.id,
      };
      analysisResultStore.add(record);
      return { id: record.id, layerName };
    }
    if (result.failure) {
      const failure = result.failure;
      const record: AnalysisRecord = {
        id: makeAnalysisRecordId(tool),
        tool,
        toolPage: ANALYSIS_TOOL_PAGE[tool],
        status: 'failure',
        createdAt: Date.now(),
        durationMs: Math.max(0, Math.round(result.durationMs)),
        layerName,
        title: failure.title,
        summary: makeFailureSummary(failure),
        method: '',
        params: [],
        metrics: [],
        reason: failure.reason,
        fixes: failure.fixes,
        detail: failure.detail,
        failure,
        chainId: template.id,
        stepId: step.id,
      };
      analysisResultStore.add(record);
      return { id: record.id, layerName };
    }
    return { layerName };
  };

  const syncDemSlots = (slots: Record<string, DataSlot>, layer: Layer, state: DataSlot['state']) => {
    const template = templateOf(get());
    if (!template) return slots;
    const next = { ...slots };
    for (const step of template.steps) {
      for (const [reqId, req] of Object.entries(step.inputs)) {
        if (req.kind !== 'dem') continue;
        next[slotKey(step.id, reqId)] = { state, layerId: layer.id, layerName: layer.name };
      }
    }
    return next;
  };

  /**
   * 把外部数据锚写进运行态槽位（state=user）。
   * 只覆盖传入的键：上游产物槽位（state=upstream）不在这里动。
   */
  const applyBindingSlots = (
    slots: Record<string, DataSlot>,
    bindings: Record<string, string>
  ): Record<string, DataSlot> => {
    const next = { ...slots };
    const layers = useAppStore.getState().layers;
    for (const [key, layerId] of Object.entries(bindings)) {
      const layer = layers.find((l) => l.id === layerId);
      next[key] = { state: 'user', layerId, layerName: layer?.name };
    }
    return next;
  };

  /** 把本次执行派生的事实写进运行态（key = `stepId.factKey`） */
  const mergeFacts = (
    prev: Record<string, FactValue> | undefined,
    stepId: string,
    result: StepExecResult,
    tool: string
  ): Record<string, FactValue> => {
    const derived = deriveFacts({
      tool,
      result,
      featureCountOf: (name) => layerByName(name)?.features.length,
    });
    const next: Record<string, FactValue> = { ...(prev ?? {}) };
    for (const [key, value] of Object.entries(derived)) next[`${stepId}.${key}`] = value;
    return next;
  };

  const runStep = async (
    step: ChainStep,
    auto: boolean,
    ctx?: { stepTemplate?: ChainTemplate; fillTemplate?: ChainTemplate }
  ): Promise<boolean> => {
    const state = get();
    const template = ctx?.stepTemplate ?? templateOf(state);
    if (!template || !state.runtime) return false;

    set({
      runtime: {
        ...state.runtime,
        running: true,
        activeStepId: step.id,
        steps: {
          ...state.runtime.steps,
          [step.id]: { ...state.runtime.steps[step.id], status: 'running', startedAt: Date.now(), error: undefined },
        },
        updatedAt: Date.now(),
      },
    });

    const prevEntry = state.runtime.steps[step.id];
    diagnosisBus.emit({
      projectId: '',
      taskId: template.id,
      action: 'CHAIN_STEP_START',
      target: `chain_${template.id}_step_${step.id}`,
      parameters: {
        chainId: template.id,
        stepId: step.id,
        stepTitle: step.title,
        tool: step.guideKey ?? '',
        auto,
      },
      metadata: { source: auto ? 'auto' : 'user' },
    });
    if (prevEntry?.status === 'failed') {
      diagnosisBus.emit({
        projectId: '',
        taskId: template.id,
        action: 'CHAIN_STEP_RETRY',
        target: `chain_${template.id}_step_${step.id}`,
        parameters: { chainId: template.id, stepId: step.id, tool: step.guideKey ?? '' },
        metadata: { source: auto ? 'auto' : 'user' },
      });
    }
    // 先把「运行中」与进度绘制到界面，再进入可能阻塞主线程的计算
    await yieldForPaint();
    const beforeRun = get();
    if (auto && !beforeRun.runtime?.auto) {
      // 让出期间用户点了停止：这一步不再开始，保持待执行
      const rt = beforeRun.runtime;
      if (!rt) return false;
      const steps = { ...rt.steps };
      if (prevEntry) steps[step.id] = prevEntry;
      else delete steps[step.id];
      set({ runtime: { ...rt, running: false, steps, updatedAt: Date.now() } });
      return false;
    }

    const runtime = get().runtime!;
    let result: StepExecResult;
    try {
      result = await executeStep(step, runtime, buildContext());
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result = {
        ok: false,
        durationMs: 0,
        stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['查看该步说明', '检查输入数据后重试'] },
        failure: {
          tool: (step.guideKey ?? 'dem-contour') as AnalysisToolKey,
          title: `${step.title}执行失败`,
          reason: message,
          fixes: ['查看该步说明', '检查输入数据后重试'],
        },
      };
    }

    // 执行期间用户切换了链：丢弃本次结果，避免把旧链的步骤/槽位写进新链的运行态
    if (get().chainId !== template.id) return false;

    // 迭代作用域：图层已由 buildContext 改名，这里同步 outputs 里的名字，
    // 否则结果卡与下游槽位会按未加后缀的名字反查不到本轮图层。
    const scope = get().iterationScope;
    if (scope && result.outputs?.length) {
      result = {
        ...result,
        outputs: result.outputs.map((o) =>
          o.layerName ? { ...o, layerName: scopedName(o.layerName, scope) } : o
        ),
      };
    }

    // 可选步骤主动跳过：不写结果卡与历史，也不填充下游槽位（避免「done 但层名不存在」）
    if (result.ok && result.skipped) {
      const skippedRuntime = get().runtime!;
      set({
        runtime: {
          ...skippedRuntime,
          steps: {
            ...skippedRuntime.steps,
            [step.id]: {
              status: 'skipped',
              startedAt: skippedRuntime.steps[step.id]?.startedAt,
              durationMs: result.durationMs,
              message: result.message ?? '缺少可选输入，已跳过',
              metrics: result.metrics,
            },
          },
          facts: mergeFacts(skippedRuntime.facts, step.id, result, step.tool),
          running: false,
          stop: undefined,
          updatedAt: Date.now(),
        },
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: template.id,
        action: 'CHAIN_STEP_END',
        target: `chain_${template.id}_step_${step.id}`,
        parameters: {
          chainId: template.id,
          stepId: step.id,
          tool: step.guideKey ?? '',
          status: 'skipped',
          durationMs: result.durationMs,
        },
        metadata: { source: auto ? 'auto' : 'user', duration: result.durationMs },
      });
      return true;
    }

    // 循环第 2 轮起不再追加结果卡：否则 20 轮会把分析历史刷满。
    // 轮次明细（每轮状态/耗时/产出图层）记在控制节点摘要（controlRuns）里。
    const repeatRound = (get().iterationScope?.index ?? 1) > 1;
    const written = repeatRound ? null : writeRecord(template, step, result);
    const cur = get().runtime!;
    const fillTemplate = ctx?.fillTemplate ?? template;
    const slots = result.ok
      ? fillDownstreamSlots(fillTemplate, step, result, cur.slots, (name) => layerByName(name))
      : cur.slots;
    const stepRuntime: StepRuntime = result.ok
      ? {
          status: 'done',
          startedAt: cur.steps[step.id]?.startedAt,
          durationMs: result.durationMs,
          message: result.message,
          metrics: result.metrics,
          recordId: written?.id,
          layerIds: result.outputs
            ?.map((o) => (o.layerName ? layerByName(o.layerName)?.id : undefined))
            .filter((v): v is string => !!v),
        }
      : {
          status: 'failed',
          startedAt: cur.steps[step.id]?.startedAt,
          durationMs: result.durationMs,
          message: result.stop?.message ?? result.failure?.reason,
          recordId: written?.id,
          error: result.failure
            ? { title: result.failure.title, reason: result.failure.reason, fixes: result.failure.fixes }
            : { title: `${step.title}失败`, reason: result.stop?.message ?? '未知错误', fixes: result.stop?.fixes ?? [] },
        };

    // 执行期间用户点了停止：保留「用户中止」，不要被本步成功结果覆盖
    const stoppedDuringRun = cur.stop?.reason === 'user-stopped';

    set({
      runtime: {
        ...cur,
        slots,
        steps: { ...cur.steps, [step.id]: stepRuntime },
        facts: mergeFacts(cur.facts, step.id, result, step.tool),
        running: false,
        stop: result.ok
          ? stoppedDuringRun
            ? cur.stop
            : undefined
          : result.stop ?? {
              reason: 'execution-failed',
              stepId: step.id,
              message: result.failure?.reason ?? '执行失败',
              fixes: result.failure?.fixes ?? [],
            },
        auto: result.ok ? (stoppedDuringRun ? false : cur.auto) : false,
        dirtyFrom: result.ok ? undefined : cur.dirtyFrom,
        updatedAt: Date.now(),
      },
    });
    diagnosisBus.emit({
      projectId: '',
      taskId: template.id,
      action: 'CHAIN_STEP_END',
      target: `chain_${template.id}_step_${step.id}`,
      parameters: {
        chainId: template.id,
        stepId: step.id,
        tool: step.guideKey ?? '',
        status: stoppedDuringRun ? 'stopped' : result.ok ? 'done' : 'failed',
        durationMs: result.durationMs,
        recordId: written?.id ?? '',
        outputLayerCount: result.outputs?.length ?? 0,
      },
      metadata: { source: auto ? 'auto' : 'user', duration: result.durationMs },
    });
    return result.ok;
  };

  const acknowledge = (stepId: string) => {
    if (get().acknowledged[stepId]) return;
    set({ acknowledged: { ...get().acknowledged, [stepId]: true } });
  };

  /* ------------------------------------------------------------------ *
   * 控制程序解释器
   *
   * 只有 template.program 存在时才走这里；没有控制结构的链继续走原线性循环，
   * 行为逐字节不变。解释器只决定「谁在什么条件下执行」，单步执行仍调用 runStep。
   * ------------------------------------------------------------------ */

  type ProgramOutcome = 'continue' | 'stop' | 'failed';

  interface ProgramRunState {
    /** 本次最多执行多少个步骤（Infinity = 整链；1 = 「执行下一步」） */
    budget: number;
    executed: number;
    /** 本次运行已激活的流边 id（合流 and/or 判定用） */
    activated: Set<string>;
    /** 是否处于自动模式（决定 runStep 的 auto 标记与停止语义） */
    auto: boolean;
  }

  const collectProgramIds = (
    nodes: ProgramNode[],
    acc: { steps: string[]; controls: Array<{ id: string; kind: ControlRunState['kind']; title: string }> } = {
      steps: [],
      controls: [],
    }
  ) => {
    for (const n of nodes) {
      if (n.kind === 'step') acc.steps.push(n.stepId);
      else if (n.kind === 'condition') {
        acc.controls.push({ id: n.nodeId, kind: 'condition', title: n.title });
        collectProgramIds(n.then, acc);
        collectProgramIds(n.else, acc);
      } else if (n.kind === 'merge') {
        acc.controls.push({ id: n.nodeId, kind: 'merge', title: n.title });
        collectProgramIds(n.children, acc);
      } else {
        acc.controls.push({ id: n.nodeId, kind: 'loop', title: n.title });
        collectProgramIds(n.body, acc);
      }
    }
    return acc;
  };

  const patchControlRun = (id: string, patch: Partial<ControlRunState> & { kind?: ControlRunState['kind']; title?: string }) => {
    const rt = get().runtime;
    if (!rt) return;
    const prev = rt.controlRuns?.[id];
    const merged: ControlRunState = {
      id,
      kind: patch.kind ?? prev?.kind ?? 'condition',
      title: patch.title ?? prev?.title ?? id,
      status: prev?.status ?? 'idle',
      ...prev,
      ...patch,
    };
    set({ runtime: { ...rt, controlRuns: { ...(rt.controlRuns ?? {}), [id]: merged }, updatedAt: Date.now() } });
  };

  /** 未激活分支：步骤标 skipped（不写结果卡），控制节点写运行摘要 */
  const markProgramSkipped = (nodes: ProgramNode[], reason: string) => {
    const rt = get().runtime;
    if (!rt) return;
    const { steps, controls } = collectProgramIds(nodes);
    const nextSteps = { ...rt.steps };
    for (const id of steps) {
      const status = nextSteps[id]?.status;
      if (status && status !== 'idle' && status !== 'ready') continue;
      nextSteps[id] = { status: 'skipped', message: reason };
    }
    const runs = { ...(rt.controlRuns ?? {}) };
    for (const c of controls) {
      runs[c.id] = {
        ...(runs[c.id] ?? { id: c.id, kind: c.kind, title: c.title, status: 'skipped' as const }),
        status: 'skipped',
        message: reason,
      };
    }
    set({ runtime: { ...rt, steps: nextSteps, controlRuns: runs, updatedAt: Date.now() } });
  };

  /** 与 runAll 原线性循环完全同口径的门禁 + 单步执行 */
  const execStepWithGates = async (stepId: string, auto: boolean): Promise<'ok' | 'skipped' | 'failed' | 'blocked'> => {
    const template = templateOf(get());
    const state = get();
    if (!template || !state.runtime) return 'blocked';
    const step = template.steps.find((s) => s.id === stepId);
    if (!step) return 'blocked';
    if (step.optional && optionalInputsUnsatisfied(step, state.runtime)) {
      set({
        runtime: {
          ...state.runtime,
          steps: { ...state.runtime.steps, [step.id]: { status: 'skipped', message: '缺少可选输入，已跳过' } },
          activeStepId: step.id,
          updatedAt: Date.now(),
        },
      });
      return 'skipped';
    }
    const issues = validateStep(template, step, state.runtime, useAppStore.getState().layers).filter(
      (i) => i.level === 'error'
    );
    const gate = judge({ source: 'chain', subjectId: template.id, stepId: step.id, issues });
    if (gate.verdict === 'block') {
      emitStepBlocked(template.id, step.id, step.title, issues[0].rule ?? 'unknown');
      set({
        runtime: {
          ...state.runtime,
          steps: { ...state.runtime.steps, [step.id]: { status: 'blocked', message: issues[0].message } },
          stop: issueToStop(step, issues[0]),
          activeStepId: step.id,
          auto: false,
          updatedAt: Date.now(),
        },
      });
      return 'blocked';
    }
    if (step.needsDecision && !state.acknowledged[step.id]) {
      set({
        runtime: {
          ...state.runtime,
          activeStepId: step.id,
          stop: {
            reason: 'needs-decision',
            stepId: step.id,
            message: `「${step.title}」需要你决定后才会继续（自动模式不替你选择）`,
            fixes: ['确认数据与参数后点「执行下一步」', '或点「继续自动执行」表示按当前设置继续'],
          },
          updatedAt: Date.now(),
        },
      });
      return 'blocked';
    }
    acknowledge(step.id);
    const ok = await runStep(step, auto);
    return ok ? 'ok' : 'failed';
  };

  const runProgramNodes = async (nodes: ProgramNode[], run: ProgramRunState): Promise<ProgramOutcome> => {
    for (const node of nodes) {
      const rt = get().runtime;
      if (!rt) return 'stop';
      if (run.auto && !rt.auto) return 'stop';
      if (run.executed >= run.budget) return 'stop';

      if (node.kind === 'step') {
        const status = rt.steps[node.stepId]?.status;
        if (status === 'done' || status === 'skipped') continue;
        const outcome = await execStepWithGates(node.stepId, run.auto);
        run.executed += 1;
        if (outcome === 'blocked') return 'stop';
        if (outcome === 'failed') return 'failed';
        continue;
      }

      if (node.kind === 'condition') {
        const pred = evaluatePredicate(node.predicate, rt.facts);
        if (!pred.decided && node.onUnknown === 'stop') {
          const cur = get().runtime;
          patchControlRun(node.nodeId, {
            kind: 'condition',
            title: node.title,
            status: 'failed',
            message: `无法判定：事实缺失 ${pred.unknown.join('、')}`,
            detail: pred.detail.join('；'),
          });
          if (cur) {
            set({
              runtime: {
                ...get().runtime!,
                auto: false,
                activeStepId: node.nodeId,
                stop: {
                  reason: 'precondition-failed',
                  stepId: node.nodeId,
                  message: `条件「${node.title}」无法判定：事实缺失 ${pred.unknown.join('、')}`,
                  fixes: ['先执行事实来源节点', '或改选已有的事实'],
                },
                updatedAt: Date.now(),
              },
            });
          }
          return 'stop';
        }
        const take = pred.decided ? pred.value : false;
        for (const id of take ? node.trueFlows : node.falseFlows) run.activated.add(id);
        patchControlRun(node.nodeId, {
          kind: 'condition',
          title: node.title,
          status: 'done',
          branch: take ? 'true' : 'false',
          message: describePredicate(node.predicate),
          detail: pred.detail.join('；') + (pred.decided ? '' : `（事实缺失 ${pred.unknown.join('、')}，按「否」处理）`),
        });
        diagnosisBus.emit({
          projectId: '',
          taskId: get().chainId ?? '',
          action: 'CHAIN_CONTROL_END',
          target: `chain_${get().chainId ?? ''}_control_${node.nodeId}`,
          parameters: {
            chainId: get().chainId ?? '',
            nodeId: node.nodeId,
            kind: 'condition',
            outcome: take ? 'true' : 'false',
            decided: pred.decided,
          },
          metadata: { source: run.auto ? 'auto' : 'user' },
        });
        if (take) {
          markProgramSkipped(node.else, '条件未命中（走「是」分支）');
          const out = await runProgramNodes(node.then, run);
          if (out !== 'continue') return out;
        } else {
          if (node.onFalse === 'stop') {
            set({
              runtime: {
                ...get().runtime!,
                auto: false,
                activeStepId: node.nodeId,
                stop: {
                  reason: 'precondition-failed',
                  stepId: node.nodeId,
                  message: `条件「${node.title}」不满足：${describePredicate(node.predicate)}`,
                  fixes: ['检查数据是否满足条件', '或改条件后重试'],
                },
                updatedAt: Date.now(),
              },
            });
            return 'stop';
          }
          markProgramSkipped(node.then, '条件未命中（走「否」分支）');
          const out = await runProgramNodes(node.else, run);
          if (out !== 'continue') return out;
        }
        continue;
      }

      if (node.kind === 'merge') {
        const active = node.inflow.filter((id) => run.activated.has(id));
        const pass =
          node.inflow.length > 0 &&
          (node.mode === 'and' ? active.length === node.inflow.length : active.length > 0);
        patchControlRun(node.nodeId, {
          kind: 'merge',
          title: node.title,
          status: pass ? 'done' : 'skipped',
          message: `入流 ${active.length}/${node.inflow.length} 激活（${node.mode === 'and' ? '全部' : '任一'}）`,
        });
        diagnosisBus.emit({
          projectId: '',
          taskId: get().chainId ?? '',
          action: 'CHAIN_CONTROL_END',
          target: `chain_${get().chainId ?? ''}_control_${node.nodeId}`,
          parameters: {
            chainId: get().chainId ?? '',
            nodeId: node.nodeId,
            kind: 'merge',
            outcome: pass ? 'passed' : 'skipped',
            inflowActive: active.length,
            inflowTotal: node.inflow.length,
            mergeMode: node.mode,
          },
          metadata: { source: run.auto ? 'auto' : 'user' },
        });
        if (!pass) {
          markProgramSkipped(node.children, '合流未满足：入流未全部激活');
          continue;
        }
        const out = await runProgramNodes(node.children, run);
        if (out !== 'continue') return out;
        continue;
      }

      // 循环容器
      const outerBudget = run.budget;
      run.budget = Number.POSITIVE_INFINITY;
      const existing = rt.controlRuns?.[node.nodeId];
      const completed = existing?.completed ?? 0;
      const iterations = [...(existing?.iterations ?? [])];
      const bodyIds = collectProgramIds(node.body);
      let fails = iterations.filter((i) => i.status === 'failed').length;
      let consecutive = 0;
      const layersByRound: string[][] = [];
      patchControlRun(node.nodeId, {
        kind: 'loop',
        title: node.title,
        status: 'running',
        completed,
        iterations: [...iterations],
        message: `第 ${Math.min(completed + 1, node.count)}/${node.count} 轮`,
      });
      for (let index = completed + 1; index <= node.count; index += 1) {
        const cur = get().runtime;
        if (!cur) break;
        if (run.auto && !cur.auto) break;
        set({ iterationScope: { containerId: node.nodeId, index, total: node.count } });
        // 每轮重新执行：循环体内步骤状态回待执行（不重置会让第二轮直接跳过）
        const steps = { ...get().runtime!.steps };
        for (const id of bodyIds.steps) steps[id] = { status: 'idle' };
        set({ runtime: { ...get().runtime!, steps, updatedAt: Date.now() } });
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const out = await runProgramNodes(node.body, run);
        const durationMs = Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
        const rtNow = get().runtime;
        layersByRound.push(bodyIds.steps.flatMap((id) => rtNow?.steps[id]?.layerIds ?? []));
        const failed = out === 'failed' || bodyIds.steps.some((id) => get().runtime?.steps[id]?.status === 'failed');
        iterations.push({
          index,
          status: failed ? 'failed' : 'done',
          durationMs,
          message: failed ? (get().runtime?.stop?.message ?? '本轮步骤失败') : undefined,
        });
        if (failed) {
          fails += 1;
          consecutive += 1;
        } else consecutive = 0;
        patchControlRun(node.nodeId, {
          kind: 'loop',
          title: node.title,
          status: 'running',
          completed: index,
          iterations: [...iterations],
          message: `已完成 ${index}/${node.count} 轮`,
        });
        diagnosisBus.emit({
          projectId: '',
          taskId: get().chainId ?? '',
          action: 'CHAIN_ITERATION_END',
          target: `chain_${get().chainId ?? ''}_control_${node.nodeId}`,
          parameters: {
            chainId: get().chainId ?? '',
            nodeId: node.nodeId,
            index,
            total: node.count,
            status: failed ? 'failed' : 'done',
            durationMs,
            layerCount: (layersByRound[layersByRound.length - 1] ?? []).length,
          },
          metadata: { source: run.auto ? 'auto' : 'user' },
        });
        if (out === 'stop') {
          set({ iterationScope: null });
          patchControlRun(node.nodeId, {
            kind: 'loop',
            title: node.title,
            status: 'failed',
            completed: index,
            iterations: [...iterations],
            message: '循环内被阻断',
          });
          run.budget = outerBudget;
          return 'stop';
        }
        // 连续 3 轮失败或累计 5 轮失败即停止（与计划一致）
        if (consecutive >= 3 || fails >= 5) break;
        if (run.auto && !get().runtime?.auto) break;
        if (failed && run.auto) {
          // 失败策略 continue：runStep 失败会把 auto 置 false，这里恢复后进入下一轮
          set({ runtime: { ...get().runtime!, auto: true, stop: undefined, updatedAt: Date.now() } });
        }
      }
      set({ iterationScope: null });
      if (node.accumulate === 'last-only') {
        const keep = new Set(layersByRound[layersByRound.length - 1] ?? []);
        for (const ids of layersByRound.slice(0, -1)) {
          for (const id of ids) if (!keep.has(id)) useAppStore.getState().removeLayer(id);
        }
      }
      for (const id of node.nextFlows) run.activated.add(id);
      patchControlRun(node.nodeId, {
        kind: 'loop',
        title: node.title,
        status: fails ? 'failed' : 'done',
        completed: iterations.length,
        iterations: [...iterations],
        message: `共 ${iterations.length} 轮，成功 ${iterations.filter((i) => i.status === 'done').length}、失败 ${fails}`,
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: get().chainId ?? '',
        action: 'CHAIN_CONTROL_END',
        target: `chain_${get().chainId ?? ''}_control_${node.nodeId}`,
        parameters: {
          chainId: get().chainId ?? '',
          nodeId: node.nodeId,
          kind: 'loop',
          outcome: fails ? 'failed' : 'done',
          rounds: iterations.length,
          successCount: iterations.filter((i) => i.status === 'done').length,
          failCount: fails,
          accumulate: node.accumulate ?? 'separate',
        },
        metadata: { source: run.auto ? 'auto' : 'user' },
      });
      run.budget = outerBudget;
      if (run.executed >= run.budget) return 'stop';
    }
    return 'continue';
  };


  return {
    chainId: null,
    runtime: null,
    overrideTemplate: null,
    purposeNotes: [],
    editsPreview: null,
    chainOpen: false,
    minimized: loadWindow().minimized,
    pos: (() => {
      const w = loadWindow();
      return clampToViewport(w.x, w.y);
    })(),
    autoPending: false,
    slotErrors: {},
    acknowledged: {},
    execCache: new Map<string, unknown>(),
    iterationScope: null,

    registerSampleLoader(fn) {
      set({ sampleLoader: fn });
    },
    registerLayoutOpener(fn) {
      set({ layoutOpener: fn });
    },
    openLayout() {
      get().layoutOpener?.();
    },

    openLauncherChain(id) {
      const template = getChainTemplate(id);
      if (!template) return;
      const current = get();
      const runtime =
        current.chainId === id && current.runtime ? current.runtime : freshRuntime(template);
      const w = loadWindow();
      const pos = clampToViewport(w.x, w.y);
      set({
        chainId: id,
        runtime: { ...runtime, activeStepId: runtime.activeStepId ?? template.steps[0]?.id },
        overrideTemplate: current.chainId === id ? current.overrideTemplate : null,
        purposeNotes: current.chainId === id ? current.purposeNotes : [],
        editsPreview: null,
        chainOpen: true,
        minimized: false,
        pos,
        slotErrors: {},
        acknowledged: {},
        // 同一条链重新打开（关窗后从入口回来）必须保留步骤间缓存，否则已 done 的深度分级结果丢失，
        // 「风险区划」这类依赖缓存的下游步骤会永久失败，只能整链重置。
        execCache: current.chainId === id ? current.execCache : new Map<string, unknown>(),
      });
      persistWindow(pos.x, pos.y, false);
    },

    openChainWithDefaults(id, defaults) {
      get().openLauncherChain(id);
      const state = get();
      const base = getChainTemplate(id);
      if (!base || !state.runtime) {
        return { ok: false, summary: [], rejected: { message: '链定义不存在。', alternatives: ['重新选择一条链'] } };
      }
      let template = base;
      let runtime = state.runtime;
      const applied = defaults.edits.length
        ? applyChainEdits(base, runtime, defaults.edits, useAppStore.getState().layers)
        : { ok: true, template: base, runtime, summary: [], issues: [] };
      if (applied.ok && applied.template && applied.runtime) {
        template = applied.template;
        runtime = applied.runtime;
      }
      const params = { ...runtime.params };
      for (const [stepId, values] of Object.entries(defaults.params)) {
        for (const [key, value] of Object.entries(values)) {
          params[`${stepId}:${key}`] = value;
        }
      }
      set({
        overrideTemplate: applied.ok && defaults.edits.length ? template : null,
        runtime: { ...runtime, params, updatedAt: Date.now() },
        purposeNotes: [
          ...defaults.notes,
          ...(applied.ok ? applied.summary : []),
          ...(applied.ok ? [] : [applied.rejected?.message ?? '部分补步未应用']),
        ],
        editsPreview: null,
      });
      return applied.ok
        ? { ok: true, template, runtime: { ...runtime, params }, summary: applied.summary }
        : applied;
    },

    previewEdits(edits) {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime) {
        return {
          ok: false,
          summary: [],
          rejected: { message: '请先打开一条模型构建器流程。', alternatives: ['在「模型构建器」入口选择一条链'] },
        };
      }
      const result = applyChainEdits(template, state.runtime, edits, useAppStore.getState().layers);
      if (result.ok && result.template && result.runtime) {
        set({
          editsPreview: {
            template: result.template,
            runtime: result.runtime,
            summary: result.summary,
            issues: result.issues ?? [],
          },
        });
      }
      return result;
    },

    confirmEdits() {
      const preview = get().editsPreview;
      if (!preview) return;
      set({
        overrideTemplate: preview.template,
        runtime: { ...preview.runtime, updatedAt: Date.now() },
        editsPreview: null,
        acknowledged: {},
        execCache: new Map<string, unknown>(),
        slotErrors: {},
      });
    },

    discardEdits() {
      set({ editsPreview: null });
    },

    closeWindow() {
      set({ chainOpen: false });
    },
    minimizeWindow() {
      set({ minimized: true });
      const { pos } = get();
      persistWindow(pos.x, pos.y, true);
    },
    restoreWindow() {
      set({ minimized: false });
      const { pos } = get();
      persistWindow(pos.x, pos.y, false);
    },
    setPos(x, y) {
      const pos = clampToViewport(x, y);
      set({ pos });
    },
    persistPos() {
      const { pos, minimized } = get();
      persistWindow(pos.x, pos.y, minimized);
    },
    setActiveStep(stepId) {
      const runtime = get().runtime;
      if (!runtime) return;
      set({ runtime: { ...runtime, activeStepId: stepId } });
    },

    selectSlot(stepId, reqId, layerId) {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime) return;
      const step = template.steps.find((s) => s.id === stepId);
      const req = step?.inputs[reqId];
      const layer = useAppStore.getState().layers.find((l) => l.id === layerId);
      if (!step || !req || !layer) return;
      const key = slotKey(stepId, reqId);
      const match = layerMatchesRequirement(layer, req);
      if (!match.ok) {
        set({
          slotErrors: {
            ...state.slotErrors,
            [key]: `${match.reason ?? '类型不符'}；可改用「导入数据」或在对应面板转换后再选。`,
          },
        });
        diagnosisBus.emit({
          projectId: '',
          taskId: template.id,
          action: 'CHAIN_SLOT_CHANGE',
          target: `chain_${template.id}_slot_${key}`,
          parameters: {
            chainId: template.id,
            stepId,
            reqId,
            layerId: layer.id,
            layerName: layer.name,
            accepted: false,
            reqKind: req.kind,
          },
          metadata: { source: 'user' },
        });
        return;
      }
      const errors = { ...state.slotErrors };
      delete errors[key];
      let slots: Record<string, DataSlot> = {
        ...state.runtime.slots,
        [key]: { state: 'user' as const, layerId: layer.id, layerName: layer.name },
      };
      if (req.kind === 'dem') slots = syncDemSlots(slots, layer, 'user');
      // 换数据：自身与下游结果失效；换 DEM 时所有依赖 DEM 的步骤一并失效
      const affected = invalidateSet(template, stepId, req.kind === 'dem');
      for (const id of affected) {
        // 清掉受影响步骤产出的槽位引用，避免旧结果继续被当作「已满足」
        for (const slotId of Object.keys(slots)) {
          if (slots[slotId].sourceStepId === id) delete slots[slotId];
        }
      }
      const steps = { ...state.runtime.steps };
      for (const id of affected) {
        if (steps[id]) steps[id] = { status: 'idle' };
      }
      set({
        slotErrors: errors,
        runtime: {
          ...state.runtime,
          slots,
          steps,
          stop: undefined,
          dirtyFrom: stepId,
          updatedAt: Date.now(),
        },
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: template.id,
        action: 'CHAIN_SLOT_CHANGE',
        target: `chain_${template.id}_slot_${key}`,
        parameters: {
          chainId: template.id,
          stepId,
          reqId,
          layerId: layer.id,
          layerName: layer.name,
          accepted: true,
          reqKind: req.kind,
          invalidatedSteps: affected.size,
        },
        metadata: { source: 'user' },
      });
    },

    clearSlot(stepId, reqId) {
      const state = get();
      const template = templateOf(state);
      const step = template?.steps.find((s) => s.id === stepId);
      const req = step?.inputs[reqId];
      if (!state.runtime || !template || !step || !req) return;
      const key = slotKey(stepId, reqId);
      const slots = { ...state.runtime.slots };
      delete slots[key];
      const affected = invalidateSet(template, stepId, req.kind === 'dem');
      for (const id of affected) {
        for (const slotId of Object.keys(slots)) {
          if (slots[slotId].sourceStepId === id) delete slots[slotId];
        }
      }
      const steps = { ...state.runtime.steps };
      for (const id of affected) {
        if (steps[id]) steps[id] = { status: 'idle' };
      }
      set({
        runtime: {
          ...state.runtime,
          slots,
          stop: undefined,
          steps,
          dirtyFrom: stepId,
          updatedAt: Date.now(),
        },
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: template.id,
        action: 'CHAIN_SLOT_CHANGE',
        target: `chain_${template.id}_slot_${key}`,
        parameters: {
          chainId: template.id,
          stepId,
          reqId,
          cleared: true,
          reqKind: req.kind,
          invalidatedSteps: affected.size,
        },
        metadata: { source: 'user' },
      });
    },

    async useSampleData() {
      const loader = get().sampleLoader;
      if (!loader) return false;
      const layer = await loader();
      if (!layer) return false;
      const state = get();
      if (!state.runtime) return false;
      const template = templateOf(state);
      if (!template) return false;
      const slots = syncDemSlots({ ...state.runtime.slots }, layer, 'sample');
      const steps: Record<string, StepRuntime> = {};
      for (const s of template.steps) steps[s.id] = { status: 'idle' };
      set({
        runtime: {
          ...state.runtime,
          slots,
          steps,
          stop: undefined,
          dirtyFrom: template.steps[0]?.id,
          updatedAt: Date.now(),
        },
      });
      return true;
    },

    setParam(stepId, key, value) {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime) return;
      const affected = downstreamOf(template, stepId);
      const steps = { ...state.runtime.steps };
      for (const id of [stepId, ...affected]) {
        if (steps[id]) steps[id] = { status: 'idle' };
      }
      set({
        runtime: {
          ...state.runtime,
          params: { ...state.runtime.params, [`${stepId}:${key}`]: value },
          steps,
          stop: undefined,
          dirtyFrom: stepId,
          updatedAt: Date.now(),
        },
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: template.id,
        action: 'CHAIN_PARAM_CHANGE',
        target: `chain_${template.id}_step_${stepId}`,
        parameters: {
          chainId: template.id,
          stepId,
          paramKey: key,
          // 参数值保持原样（数值/枚举），自由文本键由总线统一脱敏
          [key]: value,
          invalidatedSteps: affected.size,
        },
        metadata: { source: 'user' },
      });
    },

    resetChain() {
      const state = get();
      const template = state.chainId ? getChainTemplate(state.chainId) : undefined;
      if (!template) return;
      set({
        runtime: freshRuntime(template),
        overrideTemplate: null,
        purposeNotes: [],
        editsPreview: null,
        acknowledged: {},
        slotErrors: {},
        execCache: new Map<string, unknown>(),
        iterationScope: null,
      });
    },

    openCompiledTemplate(template, params, bindings) {
      const runtime = freshRuntime(template);
      set({
        chainId: template.id,
        overrideTemplate: template,
        runtime: {
          ...runtime,
          params: { ...runtime.params, ...params },
          slots: applyBindingSlots(runtime.slots, bindings),
        },
        purposeNotes: [],
        editsPreview: null,
        acknowledged: {},
        slotErrors: {},
        execCache: new Map<string, unknown>(),
        iterationScope: null,
      });
    },

    refreshCompiledTemplate(template, params, bindings) {
      const state = get();
      if (!state.runtime) {
        get().openCompiledTemplate(template, params, bindings ?? {});
        return;
      }
      set({
        chainId: template.id,
        overrideTemplate: template,
        runtime: {
          ...state.runtime,
          chainId: template.id,
          params: { ...state.runtime.params, ...params },
          // 控制程序随图结构变化：旧的走向 / 轮次摘要必须作废，否则循环会从错误的轮次续跑
          controlRuns: {},
          // 刷新路径同样要把图上的外部数据锚写进槽位，否则编译能过、执行前校验会缺数据
          slots: bindings ? applyBindingSlots(state.runtime.slots, bindings) : state.runtime.slots,
          updatedAt: Date.now(),
        },
      });
    },

    markStale(stepIds) {
      const state = get();
      if (!state.runtime) return;
      const steps = { ...state.runtime.steps };
      const facts = { ...(state.runtime.facts ?? {}) };
      for (const id of stepIds) {
        if (steps[id]) steps[id] = { status: 'idle' };
        // 事实跟着步骤一起作废，避免条件读到上游改动前的旧值
        for (const key of Object.keys(facts)) if (key.startsWith(`${id}.`)) delete facts[key];
      }
      set({
        runtime: { ...state.runtime, steps, facts, stop: undefined, updatedAt: Date.now() },
      });
    },

    async runSingleStep(stepId) {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime || state.runtime.running) return false;
      const step = template.steps.find((s) => s.id === stepId);
      if (!step) return false;
      const issues = validateStep(template, step, state.runtime, useAppStore.getState().layers).filter(
        (i) => i.level === 'error'
      );
      const gate = judge({ source: 'chain', subjectId: template.id, stepId: step.id, issues });
      if (gate.verdict === 'block') {
        emitStepBlocked(template.id, step.id, step.title, issues[0].rule ?? 'unknown');
        set({
          runtime: {
            ...state.runtime,
            steps: { ...state.runtime.steps, [step.id]: { status: 'blocked', message: issues[0].message } },
            stop: issueToStop(step, issues[0]),
            activeStepId: step.id,
            auto: false,
            updatedAt: Date.now(),
          },
        });
        return false;
      }
      acknowledge(step.id);
      return runStep(step, false);
    },

    async runIsolatedStep(template, params, bindings, stepId) {
      const state = get();
      if (state.runtime?.running) return false;
      const step = template.steps.find((s) => s.id === stepId);
      if (!step) return false;
      // 同一条链已有可读模板时保留它（文字视图继续显示整链），只补齐参数与锚；
      // 否则用闭包模板初始化一个新运行态。
      const sameChain = state.chainId === template.id && !!state.runtime && !!templateOf(state);
      if (!sameChain) {
        get().openCompiledTemplate(template, params, bindings);
      } else {
        const rt = state.runtime!;
        set({
          runtime: {
            ...rt,
            params: { ...rt.params, ...params },
            slots: applyBindingSlots(rt.slots, bindings),
            stop: undefined,
            updatedAt: Date.now(),
          },
        });
      }
      const cur = get();
      if (!cur.runtime || cur.runtime.running) return false;
      const issues = validateStep(template, step, cur.runtime, useAppStore.getState().layers).filter(
        (i) => i.level === 'error'
      );
      const gate = judge({ source: 'chain', subjectId: template.id, stepId: step.id, issues });
      if (gate.verdict === 'block') {
        set({
          runtime: {
            ...cur.runtime,
            steps: { ...cur.runtime.steps, [step.id]: { status: 'blocked', message: issues[0].message } },
            stop: issueToStop(step, issues[0]),
            activeStepId: step.id,
            auto: false,
            updatedAt: Date.now(),
          },
        });
        return false;
      }
      acknowledge(step.id);
      // 只执行目标节点；下游槽位按已有的整链模板回填（没有整链模板时按闭包模板）
      return runStep(step, false, { stepTemplate: template, fillTemplate: templateOf(get()) ?? template });
    },

    async startRunAll() {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime || state.runtime.running) return;
      set({
        runtime: { ...state.runtime, auto: true, stop: undefined, updatedAt: Date.now() },
      });
      await get().runAll();
    },

    async runNext() {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime || state.runtime.running) return false;
      // 有控制程序：按程序顺序执行一个步骤（循环容器整体算一步，见计划 §3.3）
      if (template.program?.length) {
        const run: ProgramRunState = { budget: 1, executed: 0, activated: new Set<string>(), auto: false };
        await runProgramNodes(template.program, run);
        return run.executed > 0;
      }
      const step = nextStepOf(template, state.runtime);
      if (!step) {
        // 全部步骤已完成：这里只应是无操作。
        // 早期实现会写入 reason='execution-failed' 的停止条（stepId='-'），
        // 导致窗口同时显示「5/5 已完成」和「已停下：- · 执行失败」两套矛盾状态。
        return false;
      }
      if (step.optional && optionalInputsUnsatisfied(step, state.runtime)) {
        set({
          runtime: {
            ...state.runtime,
            steps: { ...state.runtime.steps, [step.id]: { status: 'skipped', message: '缺少可选输入，已跳过' } },
            activeStepId: step.id,
            updatedAt: Date.now(),
          },
        });
        return true;
      }
      const issues = validateStep(template, step, state.runtime, useAppStore.getState().layers).filter(
        (i) => i.level === 'error'
      );
      const gate = judge({ source: 'chain', subjectId: template.id, stepId: step.id, issues });
      if (gate.verdict === 'block') {
        emitStepBlocked(template.id, step.id, step.title, issues[0].rule ?? 'unknown');
        set({
          runtime: {
            ...state.runtime,
            steps: { ...state.runtime.steps, [step.id]: { status: 'blocked', message: issues[0].message } },
            stop: issueToStop(step, issues[0]),
            activeStepId: step.id,
            updatedAt: Date.now(),
          },
        });
        return false;
      }
      acknowledge(step.id);
      return runStep(step, false);
    },

    async runAll() {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime) return;
      if (state.runtime.running) return;
      if (!state.runtime.auto) return;

      // 有控制程序：交给解释器（条件 / 合流 / 循环），单步执行仍走 runStep
      if (template.program?.length) {
        // 全部步骤已结束且循环轮次已跑满：再点「执行全部」不重复跑（与原线性链空跑语义一致）
        const loops: ProgramLoop[] = [];
        const collectLoops = (list: ProgramNode[]) => {
          for (const n of list) {
            if (n.kind === 'loop') {
              loops.push(n);
              collectLoops(n.body);
            } else if (n.kind === 'condition') {
              collectLoops(n.then);
              collectLoops(n.else);
            } else if (n.kind === 'merge') {
              collectLoops(n.children);
            }
          }
        };
        collectLoops(template.program);
        const rt0 = get().runtime!;
        const settled =
          template.steps.every((s) => {
            const st = rt0.steps[s.id]?.status;
            return st === 'done' || st === 'skipped';
          }) && loops.every((l) => (rt0.controlRuns?.[l.nodeId]?.completed ?? 0) >= l.count);
        if (settled) return;
        set({
          // 整链重跑：上一轮的控制走向 / 轮次摘要作废；事实随步骤状态保留（重跑已完成的步骤会覆盖）
          runtime: { ...get().runtime!, controlRuns: {}, updatedAt: Date.now() },
          iterationScope: null,
        });
        const run: ProgramRunState = { budget: Number.POSITIVE_INFINITY, executed: 0, activated: new Set<string>(), auto: true };
        await runProgramNodes(template.program, run);
        return;
      }

      for (;;) {
        const cur = get();
        if (!cur.runtime || !cur.chainId) return;
        // 自动模式执行期间切到别的链：当前 loop 的 template 已不是活动链，必须退出
        if (cur.chainId !== template.id) return;
        // 用户已手动停止（auto 被置回 false）：即使还有未完成步骤也不再继续
        if (!cur.runtime.auto) return;
        const step = nextStepOf(template, cur.runtime);
        if (!step) return;
        if (step.optional && optionalInputsUnsatisfied(step, cur.runtime)) {
          set({
            runtime: {
              ...cur.runtime,
              steps: { ...cur.runtime.steps, [step.id]: { status: 'skipped', message: '缺少可选输入，已跳过' } },
              updatedAt: Date.now(),
            },
          });
          continue;
        }
        const issues = validateStep(template, step, cur.runtime, useAppStore.getState().layers).filter(
          (i) => i.level === 'error'
        );
        const gate = judge({ source: 'chain', subjectId: template.id, stepId: step.id, issues });
      if (gate.verdict === 'block') {
          set({
            runtime: {
              ...cur.runtime,
              steps: { ...cur.runtime.steps, [step.id]: { status: 'blocked', message: issues[0].message } },
              stop: issueToStop(step, issues[0]),
              activeStepId: step.id,
              auto: false,
              updatedAt: Date.now(),
            },
          });
          return;
        }
        // 数据与参数都齐备后，才把「需要用户决定」的步骤停下来询问
        if (step.needsDecision && !cur.acknowledged[step.id]) {
          set({
            runtime: {
              ...cur.runtime,
              activeStepId: step.id,
              stop: {
                reason: 'needs-decision',
                stepId: step.id,
                message: `「${step.title}」需要你决定后才会继续（自动模式不替你选择）`,
                fixes: ['确认数据与参数后点「执行下一步」', '或点「继续自动执行」表示按当前设置继续'],
              },
              updatedAt: Date.now(),
            },
          });
          return;
        }
        const ok = await runStep(step, true);
        if (!ok) return;
        // 步骤执行期间用户点了停止：当前步骤跑完就停，不再继续下一步
        if (!get().runtime?.auto) return;
      }
    },

    stopRun() {
      const state = get();
      if (!state.runtime) return;
      // 正在跑的那一步不抢占：保持 running，让它跑完并如实写结果；
      // 只是不再开始下一步（auto=false），剩余步骤保持待执行。
      set({
        runtime: {
          ...state.runtime,
          auto: false,
          stop: {
            reason: 'user-stopped',
            stepId: state.runtime.activeStepId ?? '-',
            message: state.runtime.running ? USER_STOP_MESSAGE : '你已手动停止自动执行',
            fixes: ['继续手动执行下一步', '或重新开启自动执行'],
          },
        },
      });
      diagnosisBus.emit({
        projectId: '',
        taskId: state.chainId ?? '',
        action: 'CHAIN_RUN_STOP',
        target: `chain_${state.chainId ?? ''}`,
        parameters: {
          chainId: state.chainId ?? '',
          activeStepId: state.runtime.activeStepId ?? '',
          wasRunning: state.runtime.running,
          reason: 'user-stopped',
        },
        metadata: { source: 'user' },
      });
    },

    requestAuto() {
      const state = get();
      if (!state.runtime) return;
      set({ autoPending: true });
    },
    cancelAuto() {
      set({ autoPending: false });
    },
    async confirmAuto() {
      const state = get();
      if (!state.runtime) return;
      set({
        autoPending: false,
        runtime: { ...state.runtime, auto: true, stop: undefined, updatedAt: Date.now() },
      });
      await get().runAll();
    },

    async resumeAutoAfterDecision() {
      const state = get();
      if (!state.runtime) return;
      const stop = state.runtime.stop;
      const nextId = stop?.stepId && stop.stepId !== '-' ? stop.stepId : state.runtime.activeStepId;
      if (nextId) acknowledge(nextId);
      set({
        autoPending: false,
        runtime: { ...state.runtime, auto: true, stop: undefined, updatedAt: Date.now() },
      });
      await get().runAll();
    },

    getSnapshot() {
      const state = get();
      const template = templateOf(state);
      if (!template || !state.runtime) return null;
      const steps = template.steps.map((s) => {
        const rt = state.runtime!.steps[s.id];
        return { id: s.id, title: s.title, status: rt?.status ?? 'idle', durationMs: rt?.durationMs, message: rt?.message };
      });
      const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      const next = nextStepOf(template, state.runtime);
      const stop = state.runtime.stop;
      const blockerStep = stop ? template.steps.find((s) => s.id === stop.stepId) : undefined;
      const lastMessage = [...template.steps]
        .reverse()
        .map((s) => state.runtime!.steps[s.id])
        .find((r) => r?.status === 'done')?.message;
      return {
        chainId: template.id,
        title: template.title,
        goal: template.goal,
        steps,
        activeStepId: state.runtime.activeStepId,
        doneCount,
        totalCount: template.steps.length,
        next: next ? { id: next.id, title: next.title } : undefined,
        blocker: stop
          ? {
              stepId: stop.stepId,
              stepTitle: blockerStep?.title ?? stop.stepId,
              message: stop.message,
              reason: stop.reason,
              fixes: stop.fixes,
            }
          : undefined,
        lastMessage,
        auto: state.runtime.auto,
        running: state.runtime.running,
        controls: template.program?.length ? Object.values(state.runtime.controlRuns ?? {}) : undefined,
      };
    },
  };
});

/** 供非 React 模块读取当前链模板（含对话式改链覆盖） */
export function activeTemplate(): ChainTemplate | undefined {
  const state = useChainStore.getState();
  if (state.overrideTemplate) return state.overrideTemplate;
  return state.chainId ? getChainTemplate(state.chainId) : undefined;
}

export { CHAIN_TEMPLATES, getParamValue, getNumberParam };
