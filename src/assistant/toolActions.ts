/**
 * 常驻助手 · 分析工具类动作的真实执行
 *
 * 两类实现：
 *  - 任务链执行器：地形剖面 / 水文单步 / 灾害评估单步 / 分区统计。
 *    单步 ChainTemplate 由 toolCatalog 的端口与参数声明现场拼装，数据槽走 bindings，
 *    跑完读 chainStore 运行态的 status / durationMs / metrics / layerIds。
 *  - 直接服务：栅格重分类 / 重采样 / 加权叠加 / 降水插值 / 等降水量线 /
 *    投影校验 / 符号化。算法一律复用既有实现，不在这里重写。
 *
 * 硬约束：缺数据或缺参数一律失败并追问，不加载示例数据、不替用户补关键默认值；
 * 只有算法本身的取值（如 IDW 幂次 2、等值距 10 mm、等权叠加）可以落地，且必须在 detail 里写明。
 */
import type {
  Layer,
  PrecipitationStation,
  Symbology,
} from '../types';
import { getSymbolForGeometry } from '../types';
import type { RasterGrid } from '../types/raster';
import type { ActionResult, AssistantActionId, AssistantSlots, AssistantStep } from './types';
import { useChainStore } from '../chain/chainStore';
import { toolSpec, type ToolNodeSpec } from '../chain/toolCatalog';
import type { ChainStep, ChainTemplate, SlotKind } from '../chain/types';
import { useAppStore } from '../hooks/useAppStore';
import { layerNameMatches, rasterGridOf } from '../app/appHelpers';
import type { HydroToolId } from '../utils/hydro/hydroManager';
import { collectValidValues, jenksBreaks } from '../utils/jenks';
import { reclassify } from '../utils/raster/rasterReclass';
import { PRESETS, renderGridToImage } from '../utils/raster/rasterRender';
import { resample } from '../utils/raster/rasterTransform';
import { weightedSum } from '../utils/raster/rasterAlgebra';
import { gridFrom2DArray } from '../utils/raster/rasterGrid';
import {
  calculateBBoxFromStations,
  extractStationsFromGeoJSON,
  extractStationsFromLayer,
  interpolateIDW,
  renderPrecipToImage,
} from '../utils/precipitationAnalysis';
import { runContourAsync } from '../analysis/tools/contourAsync';
import { contourFieldCandidates, runContourFromVectorFields } from '../analysis/tools/contourVector';
import { roundTripMaxError } from '../utils/spatial/reprojectService';
import {
  buildSymbologyFromOptions,
  layerFieldNames,
  SYMBOLOGY_KIND_LABEL,
  type SymbologyBuildOptions,
} from '../utils/symbols';

export interface ToolActionDeps {
  layers: Layer[];
  addLayer: (layer: Layer) => void;
  removeLayer: (id: string) => void;
  updateLayer: (id: string, updates: Partial<Layer>) => void;
  needConfirm: (message: string) => ActionResult;
}

/** 单步模板里唯一节点的 id */
const STEP_ID = 'assistant-step';

const TITLES: Record<string, string> = {
  'terrain-profile': '地形剖面',
  'raster-reclass': '栅格重分类',
  'raster-resample': '栅格重采样',
  'raster-algebra': '栅格加权叠加',
  'hydro-step': '水文单步',
  'flood-depth-class': '洪水深度分级',
  'flood-risk-zoning': '洪水风险区划',
  'precip-interpolate': '降水空间插值',
  'precip-isoline': '等降水量线',
  contour: '通用等值线',
  'zonal-stats': '栅格分区统计',
  'crs-check': '投影校验（往返误差）',
  'symbol-set': '符号化（八类）',
  georef: '地理配准',
};

const titleOf = (action: AssistantActionId): string => TITLES[action] ?? action;

function ok(
  action: AssistantActionId,
  summary: string,
  detail?: string,
  outputs: Array<{ id: string; name: string }> = [],
  next?: string,
): ActionResult {
  return {
    status: 'ok',
    action,
    title: titleOf(action),
    summary,
    detail,
    next,
    outputs,
    layerIds: outputs.map((o) => o.id),
  };
}

function fail(action: AssistantActionId, summary: string, error: string, next?: string): ActionResult {
  return { status: 'fail', action, title: titleOf(action), summary, error, next };
}

/** 失败也带真实耗时（error 末尾），保证「没有静默执行」可核对 */
function failWithTime(
  action: AssistantActionId,
  summary: string,
  error: string,
  t0: number,
  next?: string,
): ActionResult {
  return fail(action, summary, `${error}（耗时 ${Math.round(performance.now() - t0)} ms）`, next);
}

const elapsed = (t0: number): number => Math.round(performance.now() - t0);

/* ────────────────────────────── 图层挑选（本文件私有） ────────────────────────────── */

const nameHit = (layer: Layer, name?: string): boolean => (name ? layerNameMatches(layer.name, name) : false);

const hasGeometry = (layer: Layer, geometry: 'Point' | 'LineString' | 'Polygon' | 'any'): boolean => {
  if (geometry === 'any') return true;
  return (layer.features ?? []).some((f) => {
    const t = f.geometry?.type ?? '';
    if (geometry === 'Point') return t === 'Point' || t === 'MultiPoint';
    if (geometry === 'LineString') return t === 'LineString' || t === 'MultiLineString';
    return t === 'Polygon' || t === 'MultiPolygon';
  });
};

/** DEM：指定名称优先；未指定时仅在只有一份 DEM 时采用，不替用户在多个 DEM 里挑 */
function pickDem(layers: Layer[], slotName?: string): Layer | null {
  const pool = layers.filter((l) => l.type === 'dem' && !!l.demData);
  if (slotName) return pool.find((l) => nameHit(l, slotName)) ?? null;
  return pool.length === 1 ? pool[0]! : null;
}

/** 数值栅格：指定名称 → 命名线索 → 唯一候选；其它情况不猜 */
function pickRaster(
  layers: Layer[],
  opts: { slotName?: string; pattern?: RegExp; categorical?: boolean },
): Layer | null {
  const all = layers.filter((l) => l.type === 'raster' && !!l.rasterData);
  const pool = opts.categorical
    ? all.filter((l) => (l.categories?.length ?? 0) > 0)
    : all.filter((l) => l.rasterKind !== 'categorical');
  if (opts.slotName) return pool.find((l) => nameHit(l, opts.slotName)) ?? null;
  if (opts.pattern) {
    const hit = pool.find((l) => opts.pattern!.test(l.name));
    if (hit) return hit;
  }
  return pool.length === 1 ? pool[0]! : null;
}

/** 可参与栅格运算的图层（含 DEM，经 rasterGridOf 桥接）；排除类别栅格 */
function pickGridLayer(layers: Layer[], slotName?: string): Layer | null {
  const pool = layers.filter((l) => !!rasterGridOf(l) && l.rasterKind !== 'categorical');
  if (slotName) return pool.find((l) => nameHit(l, slotName)) ?? null;
  const selectedId = useAppStore.getState().selectedLayerId;
  const selected = selectedId ? pool.find((l) => l.id === selectedId) : null;
  if (selected) return selected;
  if (pool.length === 1) return pool[0]!;
  const dems = pool.filter((l) => l.type === 'dem');
  return dems.length === 1 ? dems[0]! : null;
}

function pickVector(
  layers: Layer[],
  opts: { slotName?: string; geometry: 'Point' | 'LineString' | 'Polygon' | 'any'; selectedOnly?: boolean },
): Layer | null {
  const pool = layers.filter((l) => l.type === 'vector' && hasGeometry(l, opts.geometry));
  if (opts.slotName) return pool.find((l) => nameHit(l, opts.slotName)) ?? null;
  const selectedId = useAppStore.getState().selectedLayerId;
  const selected = selectedId ? pool.find((l) => l.id === selectedId) : null;
  if (selected) return selected;
  if (opts.selectedOnly) return null;
  return pool[0] ?? null;
}

const INPUT_PATTERNS: Record<string, RegExp> = {
  depth: /淹没|深度|depth|水面/i,
  stream: /河网|河道|stream|river/i,
  hand: /hand/i,
  classes: /分级|深度|class/i,
  landuse: /土地利用|土地覆盖|地表覆盖|land[_-]?use|landcover/i,
};

function pickInputLayer(
  kind: SlotKind,
  portId: string,
  layers: Layer[],
  slotName?: string,
): Layer | null {
  const pattern = INPUT_PATTERNS[portId];
  switch (kind) {
    case 'dem':
      return pickDem(layers, slotName);
    case 'raster-continuous':
      return pickRaster(layers, { slotName, pattern });
    case 'raster-categorical':
      return pickRaster(layers, { slotName, pattern, categorical: true });
    case 'vector-line':
      return pickVector(layers, { slotName, geometry: 'LineString' });
    case 'vector-polygon':
      return pickVector(layers, { slotName, geometry: 'Polygon' });
    case 'vector-point':
      return pickVector(layers, { slotName, geometry: 'Point' });
    case 'vector-any':
      return pickVector(layers, { slotName, geometry: 'any' });
    default:
      return null;
  }
}

/* ────────────────────────────── 任务链单步执行 ────────────────────────────── */

interface ChainOutcome {
  ok: boolean;
  status: string;
  durationMs: number;
  message?: string;
  metrics: Array<{ label: string; value: string }>;
  layerIds: string[];
  fixes: string[];
}

/**
 * 结果卡归属键：执行器的工具→指南映射里没有分区统计，
 * 单步模板必须显式给出 guideKey，否则执行器会按「缺 guideKey」如实失败。
 */
const GUIDE_KEY_BY_TOOL: Record<string, string> = { 'zonal-stats': 'zonal-stats' };

function buildSingleStepTemplate(spec: ToolNodeSpec, toolKey: string): ChainTemplate {
  const step: ChainStep = {
    id: STEP_ID,
    title: spec.title,
    tool: toolKey,
    role: 'compute',
    purpose: spec.summary,
    guideKey: GUIDE_KEY_BY_TOOL[toolKey],
    inputs: Object.fromEntries(Object.entries(spec.inputs).map(([port, req]) => [port, { ...req }])),
    outputs: spec.outputs.map((o) => ({ ...o })),
    params: spec.params.map((p) => ({ ...p })),
    invalidates: [],
  };
  return {
    id: `assistant-${toolKey}-${Date.now()}`,
    title: `助手 · ${spec.title}`,
    goal: spec.summary,
    audience: '助手',
    steps: [step],
    honesty: '',
    cannotClaim: '',
  };
}

/** 按端口类型绑定已有图层；绑不上就记缺失（由调用方失败追问） */
function bindInputs(
  spec: ToolNodeSpec,
  layers: Layer[],
  slots: AssistantSlots,
): { bindings: Record<string, string>; missing: string[]; names: string[] } {
  const ports = Object.keys(spec.inputs);
  const primary = ports[0];
  const bindings: Record<string, string> = {};
  const missing: string[] = [];
  const names: string[] = [];
  for (const [portId, req] of Object.entries(spec.inputs)) {
    const slotName = portId === primary ? slots.layerName : slots.otherLayerName;
    const layer = pickInputLayer(req.kind, portId, layers, slotName);
    if (layer) {
      bindings[`${STEP_ID}:${portId}`] = layer.id;
      names.push(layer.name);
      continue;
    }
    if (req.required) missing.push(`${req.label}（${req.hint}）`);
  }
  return { bindings, missing, names };
}

async function runChainStep(
  toolKey: string,
  params: Record<string, string>,
  bindings: Record<string, string>,
): Promise<ChainOutcome> {
  const spec = toolSpec(toolKey);
  if (!spec) throw new Error(`工具目录中没有「${toolKey}」`);
  if (useChainStore.getState().runtime?.running) {
    throw new Error('模型构建器正在执行，请等当前步骤结束后再试');
  }
  const template = buildSingleStepTemplate(spec, toolKey);
  useChainStore.getState().openCompiledTemplate(template, params, bindings);
  await useChainStore.getState().runSingleStep(STEP_ID);
  const state = useChainStore.getState();
  const rt = state.runtime?.steps?.[STEP_ID];
  if (!rt) throw new Error('未读到该步骤的运行结果');
  return {
    ok: rt.status === 'done',
    status: rt.status,
    durationMs: rt.durationMs ?? 0,
    message: rt.message ?? state.runtime?.stop?.message,
    metrics: rt.metrics ?? [],
    layerIds: rt.layerIds ?? [],
    fixes: state.runtime?.stop?.fixes ?? [],
  };
}

function chainResult(
  action: AssistantActionId,
  specTitle: string,
  outcome: ChainOutcome,
  t0: number,
  note: string,
  fallbackLayers: Layer[],
): ActionResult {
  const live = useAppStore.getState().layers;
  const outputs = outcome.layerIds
    .map((id) => {
      const layer = live.find((l) => l.id === id) ?? fallbackLayers.find((l) => l.id === id);
      return layer ? { id: layer.id, name: layer.name } : null;
    })
    .filter((v): v is { id: string; name: string } => !!v);
  if (!outcome.ok) {
    const reason = outcome.message ?? `步骤状态：${outcome.status}`;
    return failWithTime(action, `${specTitle}未完成`, reason, t0, outcome.fixes[0]);
  }
  const metricText = outcome.metrics.map((m) => `${m.label} ${m.value}`).join('，');
  const detail = [
    note,
    metricText ? `指标：${metricText}` : '',
    outputs.length ? `新增图层：${outputs.map((o) => `「${o.name}」`).join('、')}` : '未新增图层',
    `耗时 ${elapsed(t0)} ms（步骤计算 ${Math.round(outcome.durationMs)} ms）`,
  ]
    .filter(Boolean)
    .join('；');
  return ok(action, outcome.message ?? `${specTitle}完成`, detail, outputs);
}

/** 参数只覆盖槽位里明确给出的值，其余走 toolSpec 的声明默认值 */
function buildParams(toolKey: string, slots: AssistantSlots): Record<string, string> {
  const params: Record<string, string> = {};
  const set = (key: string, value?: number): void => {
    if (typeof value === 'number' && Number.isFinite(value)) params[`${STEP_ID}:${key}`] = String(value);
  };
  if (toolKey === 'hydro-stream' || toolKey === 'hydro-watershed' || toolKey === 'hydro-stream2feature') {
    set('threshold', slots.threshold);
  }
  if (toolKey === 'hydro-inundation') set('d0', slots.threshold);
  if (toolKey === 'flood-depth-class') set('levels', slots.classCount);
  return params;
}

async function runChainAction(
  action: AssistantActionId,
  toolKey: string,
  step: AssistantStep,
  deps: ToolActionDeps,
  t0: number,
): Promise<ActionResult> {
  const spec = toolSpec(toolKey);
  if (!spec) return failWithTime(action, '工具不存在', `工具目录中没有「${toolKey}」`, t0);
  if (spec.execStatus === 'not-wired') {
    return failWithTime(
      action,
      '尚未接入执行器',
      `「${spec.title}」在模型构建器执行器中没有实现（toolCatalog 标记为 not-wired），不能假装执行。`,
      t0,
      '改到对应分析面板手工完成该步。',
    );
  }
  const { bindings, missing, names } = bindInputs(spec, deps.layers, step.slots);
  if (missing.length) {
    return failWithTime(
      action,
      '缺少必需的输入数据',
      `缺少：${missing.join('；')}`,
      t0,
      '先导入对应数据，或说明用哪个已有图层。',
    );
  }
  let outcome: ChainOutcome;
  try {
    outcome = await runChainStep(toolKey, buildParams(toolKey, step.slots), bindings);
  } catch (err) {
    return failWithTime(action, `${spec.title}执行异常`, err instanceof Error ? err.message : String(err), t0);
  }
  return chainResult(action, spec.title, outcome, t0, `输入：${names.join('、')}`, deps.layers);
}

/* ────────────────────────────── A. 任务链动作 ────────────────────────────── */

const HYDRO_TOOL_KEY: Record<HydroToolId, string> = {
  fill: 'hydro-fill',
  flowdir: 'hydro-flowdir',
  flowacc: 'hydro-flowacc',
  stream: 'hydro-stream',
  watershed: 'hydro-watershed',
  stream2feature: 'hydro-stream2feature',
  hand: 'hydro-hand',
  inundation: 'hydro-inundation',
};

async function runTerrainProfile(step: AssistantStep, deps: ToolActionDeps): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'terrain-profile';
  if (!pickDem(deps.layers, step.slots.layerName)) {
    return failWithTime(
      action,
      '缺少 DEM 高程数据',
      step.slots.layerName
        ? `未找到名称匹配「${step.slots.layerName}」且带高程矩阵的 DEM 图层。`
        : '当前没有 DEM 图层；剖面必须基于真实高程矩阵，不能自动加载示例数据。',
      t0,
      '先导入 DEM，或说明用哪个 DEM 图层。',
    );
  }
  if (!pickVector(deps.layers, { slotName: step.slots.otherLayerName, geometry: 'LineString' })) {
    return failWithTime(
      action,
      '缺少剖面线',
      '地形剖面需要一条线图层作为剖面路径；未找到可用的线图层。',
      t0,
      '先绘制/导入剖面线，或说明用哪个线图层。',
    );
  }
  return runChainAction(action, 'dem-profile', step, deps, t0);
}

async function runHydroStep(step: AssistantStep, deps: ToolActionDeps): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'hydro-step';
  const hydroTool = step.slots.hydroTool;
  if (!hydroTool) {
    return failWithTime(
      action,
      '未指定水文工具',
      '请说明要做哪一步：填洼 / 流向 / 汇流累积 / 河网 / 集水区 / 河网矢量化 / HAND / 淹没模拟。',
      t0,
      '例如「先做填洼」或「提取河网」。',
    );
  }
  const toolKey = HYDRO_TOOL_KEY[hydroTool];
  if (!toolKey) {
    return failWithTime(action, '不支持的水文工具', `未识别的工具「${hydroTool}」`, t0);
  }
  if (
    hydroTool === 'inundation' &&
    (typeof step.slots.threshold !== 'number' || !Number.isFinite(step.slots.threshold))
  ) {
    return failWithTime(
      action,
      '缺少淹没水深 d0',
      '淹没模拟必须给出河槽以上水深 d0（米），这是情景参数，不能替你填默认值。',
      t0,
      '说明水深，例如「淹没模拟 2 米」。',
    );
  }
  return runChainAction(action, toolKey, step, deps, t0);
}

async function runFloodDepthClass(step: AssistantStep, deps: ToolActionDeps): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'flood-depth-class';
  if (!pickRaster(deps.layers, { slotName: step.slots.layerName, pattern: INPUT_PATTERNS.depth! })) {
    return failWithTime(
      action,
      '缺少淹没深度栅格',
      '深度分级需要一个淹没深度栅格（连续值），当前没有匹配的图层。',
      t0,
      '先做淹没模拟，或说明用哪个淹没深度图层。',
    );
  }
  return runChainAction(action, 'flood-depth-class', step, deps, t0);
}

async function runFloodRiskZoning(step: AssistantStep, deps: ToolActionDeps): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'flood-risk-zoning';
  if (!pickRaster(deps.layers, { slotName: step.slots.layerName, pattern: INPUT_PATTERNS.classes!, categorical: true })) {
    return failWithTime(
      action,
      '缺少深度分级结果',
      '风险区划需要「深度分级」类别栅格，当前没有匹配的图层。',
      t0,
      '先执行深度分级，或说明用哪个分级栅格。',
    );
  }
  if (!pickRaster(deps.layers, { slotName: step.slots.otherLayerName, pattern: INPUT_PATTERNS.landuse!, categorical: true })) {
    return failWithTime(
      action,
      '缺少土地利用栅格',
      '风险区划需要带分类码值的土地利用类别栅格；没有它只能停在淹没结果。',
      t0,
      '导入土地利用栅格，或说明用哪个类别栅格。',
    );
  }
  return runChainAction(action, 'flood-risk-zoning', step, deps, t0);
}

async function runZonalStats(step: AssistantStep, deps: ToolActionDeps): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'zonal-stats';
  if (!pickRaster(deps.layers, { slotName: step.slots.layerName })) {
    return failWithTime(
      action,
      '缺少统计栅格',
      '分区统计需要一个数值栅格（非类别栅格）作为统计源，当前没有可用图层。',
      t0,
      '先导入栅格，或说明用哪个栅格。',
    );
  }
  if (!pickVector(deps.layers, { slotName: step.slots.otherLayerName, geometry: 'Polygon' })) {
    return failWithTime(
      action,
      '缺少分区面图层',
      '分区统计需要面图层作为统计单元，当前没有可用的面图层。',
      t0,
      '导入或绘制分区面，或说明用哪个面图层。',
    );
  }
  return runChainAction(action, 'zonal-stats', step, deps, t0);
}

/* ────────────────────────────── B. 栅格服务 ────────────────────────────── */

const fmtNum = (v: number): string => {
  if (!Number.isFinite(v)) return '∞';
  return Math.abs(v) >= 1000 || Number.isInteger(v) ? String(Math.round(v * 100) / 100) : v.toFixed(3);
};

/** 同名图层覆盖前需要确认（确认后再删旧建新） */
function duplicateGuard(
  action: AssistantActionId,
  name: string,
  deps: ToolActionDeps,
  opts?: { confirmed?: boolean },
): ActionResult | null {
  const duplicates = deps.layers.filter((l) => l.name === name);
  if (!duplicates.length) return null;
  if (!opts?.confirmed) {
    return {
      status: 'need-confirm',
      action,
      title: titleOf(action),
      summary: '等待确认',
      detail: `已存在同名图层「${name}」，继续会先删除旧结果。`,
      error: `已存在「${name}」，继续会覆盖旧结果。`,
      next: '回复「继续」以确认覆盖。',
    };
  }
  duplicates.forEach((l) => deps.removeLayer(l.id));
  return null;
}

function addRasterLayer(
  deps: ToolActionDeps,
  opts: {
    id: string;
    name: string;
    url: string;
    grid: RasterGrid;
    rasterKind?: 'continuous' | 'categorical';
  },
): { id: string; name: string } {
  deps.addLayer({
    id: opts.id,
    name: opts.name,
    type: 'raster',
    visible: true,
    opacity: 0.85,
    features: [],
    rasterUrl: opts.url,
    rasterData: opts.grid,
    ...(opts.rasterKind ? { rasterKind: opts.rasterKind } : {}),
    bounds: {
      north: opts.grid.bbox[3],
      south: opts.grid.bbox[1],
      east: opts.grid.bbox[2],
      west: opts.grid.bbox[0],
    },
  });
  return { id: opts.id, name: opts.name };
}

function missingTargetMessage(deps: ToolActionDeps, action: AssistantActionId, t0: number, what: string): ActionResult {
  const names = deps.layers.filter((l) => !!rasterGridOf(l) && l.rasterKind !== 'categorical').map((l) => l.name);
  const error = names.length
    ? `当前有 ${names.length} 个候选（${names.join('、')}），请说明要用哪个${what}。`
    : `当前没有带数值栅格的图层（栅格或 DEM），无法${what === '栅格' ? '确定目标栅格' : `执行${what}`}。`;
  return failWithTime(action, `没有确定的目标${what}`, error, t0, '先导入栅格/DEM，或说明用哪个图层。');
}

function runRasterReclass(step: AssistantStep, deps: ToolActionDeps, opts?: { confirmed?: boolean }): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'raster-reclass';
  const target = pickGridLayer(deps.layers, step.slots.layerName);
  if (!target) return missingTargetMessage(deps, action, t0, '栅格');
  const grid = rasterGridOf(target);
  if (!grid) return failWithTime(action, '目标图层没有栅格数据', `「${target.name}」缺少可计算的数值栅格。`, t0);
  const kRaw = step.slots.classCount;
  if (typeof kRaw !== 'number' || !Number.isFinite(kRaw) || kRaw < 2) {
    return failWithTime(
      action,
      '缺少分级级数',
      kRaw === undefined ? '没有说明分成几级，不能替你选默认值。' : `级数需要 ≥2，当前为 ${kRaw}。`,
      t0,
      '说明分成几级（例如「分成 5 级」）。',
    );
  }
  const k = Math.floor(kRaw);
  const values = collectValidValues(grid);
  if (!values.length) {
    return failWithTime(action, '没有有效像元', `「${target.name}」全部为 NoData，无法分级。`, t0);
  }
  const breaks = jenksBreaks(values, k);
  if (!breaks.length) {
    return failWithTime(action, '自然断点计算失败', 'Jenks 断点为空，无法重分类。', t0);
  }
  const name = `${target.name} - Jenks ${k}级`;
  const blocked = duplicateGuard(action, name, deps, opts);
  if (blocked) return blocked;
  const out = reclassify(grid, breaks, { elseValue: 0, name });
  const url = renderGridToImage(out, { stops: PRESETS.viridis });
  if (!url) return failWithTime(action, '分级渲染失败', '栅格转图片返回空结果。', t0);
  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < out.data.length; i++) {
    const v = out.data[i] as number;
    if (v >= 1 && v <= k) counts[Math.floor(v) - 1] += 1;
  }
  const output = addRasterLayer(deps, {
    id: `assistant-raster-reclass-${Date.now()}`,
    name,
    url,
    grid: out,
  });
  const classText = breaks
    .map((b, i) => `${i + 1}级(${fmtNum(b.min)}–${fmtNum(b.max)}) ${counts[i]}`)
    .join('，');
  return ok(
    action,
    `已把「${target.name}」分为 ${k} 级`,
    `各级像元：${classText}；新增图层「${name}」；耗时 ${elapsed(t0)} ms`,
    [output],
  );
}

function runRasterResample(step: AssistantStep, deps: ToolActionDeps, opts?: { confirmed?: boolean }): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'raster-resample';
  const target = pickGridLayer(deps.layers, step.slots.layerName);
  if (!target) return missingTargetMessage(deps, action, t0, '栅格');
  const factor = step.slots.rasterFactor;
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor < 2) {
    return failWithTime(
      action,
      '缺少重采样倍率',
      factor === undefined
        ? '重采样倍率未给出，不能替你选默认值。'
        : `倍率需要 ≥2 的整数，当前为 ${factor}。`,
      t0,
      '说明倍率，例如「重采样 2 倍」。',
    );
  }
  const grid = rasterGridOf(target);
  if (!grid) return failWithTime(action, '目标图层没有栅格数据', `「${target.name}」缺少可重采样的数值栅格。`, t0);
  const out = resample(grid, Math.floor(factor));
  const f = Math.floor(factor);
  const name = `${target.name} - 重采样×${f}`;
  const blocked = duplicateGuard(action, name, deps, opts);
  if (blocked) return blocked;
  const url = renderGridToImage(out, { stops: PRESETS.default });
  if (!url) return failWithTime(action, '重采样渲染失败', '栅格转图片返回空结果。', t0);
  const output = addRasterLayer(deps, {
    id: `assistant-raster-resample-${Date.now()}`,
    name,
    url,
    grid: out,
    rasterKind: target.rasterKind ?? 'continuous',
  });
  return ok(
    action,
    `已把「${target.name}」重采样 ×${f}`,
    `原尺寸 ${grid.width}×${grid.height} → 新尺寸 ${out.width}×${out.height}（每 ${f}×${f} 像元取 1 个）；新增图层「${name}」；耗时 ${elapsed(t0)} ms`,
    [output],
  );
}

function parseWeights(text: string, count: number): { weights: number[]; parsed: boolean } {
  const idx = text.indexOf('权重');
  if (idx >= 0) {
    const tail = text.slice(idx, idx + 32);
    const nums = (tail.match(/\d*\.?\d+/g) ?? [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 1);
    if (nums.length === count) return { weights: nums, parsed: true };
  }
  return { weights: new Array<number>(count).fill(1 / count), parsed: false };
}

function runRasterAlgebra(step: AssistantStep, deps: ToolActionDeps, opts?: { confirmed?: boolean }): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'raster-algebra';
  const named: Layer[] = [];
  for (const name of [step.slots.layerName, step.slots.otherLayerName]) {
    if (!name) continue;
    const hit = deps.layers.find(
      (l) => !!rasterGridOf(l) && l.rasterKind !== 'categorical' && nameHit(l, name),
    );
    if (hit && !named.includes(hit)) named.push(hit);
  }
  const candidates = deps.layers
    .filter((l) => !!rasterGridOf(l) && l.rasterKind !== 'categorical')
    .map((l) => l.name);
  if (named.length < 2) {
    return failWithTime(
      action,
      '加权叠加的栅格不足',
      named.length === 0
        ? `没有指明参与叠加的栅格。当前候选：${candidates.join('、') || '无'}。`
        : `只确定了「${named[0]!.name}」一个栅格，请说明另一个。当前候选：${candidates.join('、')}。`,
      t0,
      '说明参与叠加的两个图层，例如「用 A 和 B 做加权叠加，权重 0.6 和 0.4」。',
    );
  }
  const participants = named;
  const grids: RasterGrid[] = [];
  for (const layer of participants) {
    const grid = rasterGridOf(layer);
    if (!grid) return failWithTime(action, '参与图层缺少栅格数据', `「${layer.name}」没有数值栅格。`, t0);
    grids.push(grid);
  }
  const { weights, parsed } = parseWeights(step.sourceText, grids.length);
  const explicitEqual = /等权/.test(step.sourceText);
  if (!parsed && !explicitEqual) {
    return failWithTime(
      action,
      '缺少叠加权重',
      `加权叠加需要 ${grids.length} 个权重（0–1 之间），指令里没有可用的权重。`,
      t0,
      '说明权重，例如「权重 0.6 和 0.4」；确实要等权就说「等权叠加」。',
    );
  }
  const finalWeights = parsed ? weights : new Array<number>(grids.length).fill(1 / grids.length);
  const name = `加权叠加结果（${participants.map((l) => l.name).join(' + ')}）`;
  const blocked = duplicateGuard(action, name, deps, opts);
  if (blocked) return blocked;
  let out: RasterGrid;
  try {
    out = weightedSum(grids, finalWeights, { name: '加权叠加结果' });
  } catch (err) {
    return failWithTime(action, '加权叠加失败', err instanceof Error ? err.message : String(err), t0);
  }
  const url = renderGridToImage(out, { stops: PRESETS.viridis });
  if (!url) return failWithTime(action, '加权叠加渲染失败', '栅格转图片返回空结果。', t0);
  const output = addRasterLayer(deps, {
    id: `assistant-raster-algebra-${Date.now()}`,
    name,
    url,
    grid: out,
    rasterKind: 'continuous',
  });
  const weightText = participants.map((l, i) => `${l.name}=${Number(finalWeights[i]!.toFixed(3))}`).join('、');
  return ok(
    action,
    `已完成 ${grids.length} 个栅格的加权叠加`,
    `参与图层与权重：${weightText}${parsed ? '（权重来自指令）' : '（按你明确要求的等权处理）'}；输出 ${out.width}×${out.height}；新增图层「${name}」；耗时 ${elapsed(t0)} ms`,
    [output],
  );
}

/* ────────────────────────────── C. 降水 ────────────────────────────── */

function resolvePrecipField(layer: Layer, slotField?: string): string | null {
  const fields = layerFieldNames(layer);
  if (slotField) return fields.numeric.includes(slotField) ? slotField : null;
  return fields.numeric.find((f) => /降水|precip|rain/i.test(f)) ?? null;
}

function pickStationLayer(layers: Layer[], slotName?: string): Layer | null {
  const vectors = layers.filter((l) => l.type === 'vector');
  if (slotName) return vectors.find((l) => nameHit(l, slotName)) ?? null;
  const withField = vectors.find((l) => !!resolvePrecipField(l));
  if (withField) return withField;
  return vectors.find((l) => hasGeometry(l, 'Point')) ?? null;
}

function runPrecipInterpolate(step: AssistantStep, deps: ToolActionDeps, opts?: { confirmed?: boolean }): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'precip-interpolate';
  const source = pickStationLayer(deps.layers, step.slots.layerName);
  if (!source) {
    return failWithTime(
      action,
      '缺少降水站点图层',
      '需要一个带降水数值字段的点图层（矢量 + Point），当前没有可用点图层。',
      t0,
      '先导入站点数据，或说明用哪个点图层。',
    );
  }
  const field = resolvePrecipField(source, step.slots.statField);
  if (!field) {
    const fields = layerFieldNames(source);
    return failWithTime(
      action,
      '未找到降水字段',
      `「${source.name}」没有可用的降水数值字段${step.slots.statField ? `（指定字段「${step.slots.statField}」不存在或非数值）` : ''}；可用数值字段：${fields.numeric.join('、') || '无'}。`,
      t0,
      '说明降水字段名，例如「用 precip_mm 字段插值」。',
    );
  }
  let stations: PrecipitationStation[];
  try {
    stations =
      field === 'precip_mm'
        ? extractStationsFromLayer(source)
        : extractStationsFromGeoJSON(source.features, field);
  } catch (err) {
    return failWithTime(action, '站点提取失败', err instanceof Error ? err.message : String(err), t0);
  }
  if (!stations.length) {
    return failWithTime(
      action,
      '没有有效降水站点',
      `「${source.name}」的「${field}」字段没有可用的数值点（需要 Point 几何 + 数值属性）。`,
      t0,
      '检查字段名与点几何后重试。',
    );
  }
  const power = typeof step.slots.idwPower === 'number' && step.slots.idwPower > 0 ? step.slots.idwPower : 2;
  const resolution = 128;
  const bbox = calculateBBoxFromStations(stations);
  let result: ReturnType<typeof interpolateIDW>;
  try {
    result = interpolateIDW(stations, { power, resolution }, bbox);
    const url = renderPrecipToImage(result, 'precipitation');
    const name = `${source.name} - IDW 降水`;
    const blocked = duplicateGuard(action, name, deps, opts);
    if (blocked) return blocked;
    const grid = gridFrom2DArray(result.data, {
      bbox: result.bbox,
      noDataValue: Number.NaN,
      format: 'idw:precip',
      name,
    });
    const output = addRasterLayer(deps, {
      id: `assistant-precip-idw-${Date.now()}`,
      name,
      url,
      grid,
      rasterKind: 'continuous',
    });
    return ok(
      action,
      `已用 ${stations.length} 个站点生成 IDW 降水栅格`,
      `站点 ${stations.length} 个；网格 ${result.width}×${result.height}；降水范围 ${fmtNum(result.minValue)}–${fmtNum(result.maxValue)} mm；幂次 ${power}${step.slots.idwPower ? '' : '（未指定，采用 IDW 常用值 2）'}；分析投影 ${result.epsg ?? '未记录'}；新增图层「${name}」；耗时 ${elapsed(t0)} ms`,
      [output],
    );
  } catch (err) {
    return failWithTime(action, '降水插值失败', err instanceof Error ? err.message : String(err), t0);
  }
}

async function runPrecipIsoline(step: AssistantStep, deps: ToolActionDeps, opts?: { confirmed?: boolean }): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'precip-isoline';
  const target = step.slots.layerName
    ? deps.layers.find(
        (l) => l.type === 'raster' && !!l.rasterData && nameHit(l, step.slots.layerName),
      ) ?? null
    : pickRaster(deps.layers, { pattern: /降水|precip|rain/i });
  if (!target?.rasterData) {
    return failWithTime(
      action,
      '缺少降水栅格',
      step.slots.layerName
        ? `未找到名称匹配「${step.slots.layerName}」的数值栅格。`
        : '没有名称含「降水 / precip」的数值栅格，等降水量线必须基于已有的降水栅格。',
      t0,
      '先做降水插值，或说明用哪个降水栅格。',
    );
  }
  const interval = step.slots.interval;
  if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) {
    return failWithTime(
      action,
      '缺少等值距',
      interval === undefined ? '没有说明等降水量线的间隔，不能替你选默认值。' : `等值距必须大于 0，当前为 ${interval}。`,
      t0,
      '说明间隔，例如「每 10 mm 一条等降水量线」。',
    );
  }
  let contour;
  try {
    contour = await runContourAsync(
      { kind: 'grid', grid: target.rasterData },
      { intervalMode: 'manual', interval, fieldName: 'precipitation', unit: 'mm' },
    );
  } catch (err) {
    return failWithTime(action, '等降水量线生成失败', err instanceof Error ? err.message : String(err), t0);
  }
  if (!contour.features.length) {
    return failWithTime(
      action,
      '未生成等降水量线',
      `在「${target.name}」上没有可绘制的等值线（间隔 ${interval} mm），可换更小的间隔。`,
      t0,
    );
  }
  const name = `${target.name} - 等降水量线（${interval} mm）`;
  const blocked = duplicateGuard(action, name, deps, opts);
  if (blocked) return blocked;
  const id = `assistant-precip-isoline-${Date.now()}`;
  deps.addLayer({
    id,
    name,
    type: 'vector',
    visible: true,
    opacity: 1,
    features: contour.features,
  });
  return ok(
    action,
    `已生成 ${contour.features.length} 条等降水量线`,
    `等值线 ${contour.features.length} 条（同层相邻段已合并为折线）；间隔 ${interval} mm${step.slots.interval === undefined ? '（未指定，采用 10 mm）' : ''}；顶点数 ${contour.nodeCountAfter}；新增图层「${name}」；耗时 ${elapsed(t0)} ms`,
    [{ id, name }],
  );
}

/**
 * 通用等值线（矢量数值字段）。
 * 复用 runContourFromVectorFields：点直接作站点，线/面按质心取代表点，
 * 先 IDW 铺成趋势面再抽线；每个字段独立成层。
 */
async function runContourAction(
  step: AssistantStep,
  deps: ToolActionDeps,
  opts?: { confirmed?: boolean },
): Promise<ActionResult> {
  const t0 = performance.now();
  const action: AssistantActionId = 'contour';
  const named = step.slots.layerName
    ? deps.layers.find((l) => nameHit(l, step.slots.layerName!)) ?? null
    : null;
  if (named && named.type !== 'vector') {
    return failWithTime(
      action,
      '该图层不是矢量',
      `「${named.name}」是${named.type === 'dem' ? ' DEM ' : '栅格'}图层。助手通用等值线只处理矢量数值字段。`,
      t0,
      '栅格 / DEM 请在「空间分析 → 等值线」页签执行；或指定一个带数值字段的矢量图层。',
    );
  }
  const target =
    (named?.type === 'vector' ? named : null) ??
    pickVector(deps.layers, { slotName: step.slots.layerName, geometry: 'any' });
  if (!target) {
    return failWithTime(
      action,
      '缺少矢量图层',
      step.slots.layerName
        ? `未找到名称匹配「${step.slots.layerName}」的矢量图层。`
        : '当前没有带数值字段的矢量图层可画等值线。',
      t0,
      '先导入矢量数据，或说明用哪个图层，例如「对城市点画等值线」。',
    );
  }
  const fields = contourFieldCandidates(target.features);
  if (!fields.length) {
    return failWithTime(action, '没有数值字段', `「${target.name}」没有可解析的数值字段，无法插值。`, t0);
  }
  const requested = (step.slots.contourFields ?? []).filter((field) => fields.includes(field));
  const useFields = requested.length ? requested : [fields[0]!];
  const interval = step.slots.interval;

  let outcome;
  try {
    outcome = await runContourFromVectorFields(target.features, {
      valueFields: useFields,
      interval,
      layerNamePrefix: target.name,
    });
  } catch (err) {
    return failWithTime(
      action,
      '等值线生成失败',
      err instanceof Error ? err.message : String(err),
      t0,
      '把等值距调小，或换一个数值字段后重试。',
    );
  }

  if (!outcome.ok) {
    return failWithTime(
      action,
      '等值线生成失败',
      outcome.errors.map((item) => `${item.field}：${item.reason}`).join('；'),
      t0,
      Array.from(new Set(outcome.errors.flatMap((item) => item.fixes))).join('；'),
    );
  }

  const outputs: { id: string; name: string }[] = [];
  for (let index = 0; index < outcome.results.length; index++) {
    const item = outcome.results[index]!;
    const blocked = duplicateGuard(action, item.layerName, deps, opts);
    if (blocked) return blocked;
    const id = `assistant-contour-${Date.now()}-${index}`;
    deps.addLayer({
      id,
      name: item.layerName,
      type: 'vector',
      visible: true,
      opacity: 1,
      features: item.features,
    });
    outputs.push({ id, name: item.layerName });
  }

  const summary = outcome.results
    .map(
      (item) =>
        `${item.field}：${item.featureCount} 条 / 等值距 ${item.interval}（${item.stationCount} 站，${item.gridWidth}×${item.gridHeight}）`,
    )
    .join('；');
  return ok(
    action,
    `已生成 ${outputs.length} 个等值线图层`,
    `字段 ${useFields.join('、')}；${summary}；等值距未指定处按值域约 10 条线建议；矢量先按 IDW（幂次 2、半径不限、最近 12 站）铺面再抽线；耗时 ${elapsed(t0)} ms`,
    outputs,
  );
}

/* ────────────────────────────── D. 其它 ────────────────────────────── */

function normalizeEpsg(raw?: string): string | null {
  if (!raw) return null;
  const text = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!text) return null;
  if (/^\d{4,6}$/.test(text)) return `EPSG:${text}`;
  if (/^EPSG:\d{4,6}$/.test(text)) return text;
  return null;
}

function runCrsCheck(step: AssistantStep, deps: ToolActionDeps): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'crs-check';
  const layer = pickVector(deps.layers, { slotName: step.slots.layerName, geometry: 'any' });
  if (!layer) {
    return failWithTime(
      action,
      '缺少待校验的矢量图层',
      step.slots.layerName
        ? `未找到名称匹配「${step.slots.layerName}」的矢量图层。`
        : '当前没有矢量图层可做投影往返校验。',
      t0,
      '先导入矢量数据，或说明用哪个矢量图层。',
    );
  }
  if (!layer.features.length) {
    return failWithTime(action, '图层没有要素', `「${layer.name}」是空图层，没有可校验的坐标。`, t0);
  }
  const from = normalizeEpsg(step.slots.sourceEpsg);
  const to = normalizeEpsg(step.slots.targetEpsg);
  if (!from || !to) {
    return failWithTime(
      action,
      '缺少投影校验的 EPSG',
      `需要同时给出源与目标坐标系；当前${!from ? '源 EPSG 缺失' : `源为 ${from}`}、${!to ? '目标 EPSG 缺失' : `目标为 ${to}`}。`,
      t0,
      '给出两个坐标系，例如 EPSG:4326 → EPSG:3857。',
    );
  }
  let raw: number;
  try {
    raw = roundTripMaxError(layer.features, from, to);
  } catch (err) {
    return failWithTime(action, '投影往返计算失败', err instanceof Error ? err.message : String(err), t0);
  }
  const geographic = /4326|4490|4214/.test(from);
  const meters = geographic ? raw * 111320 : raw;
  return ok(
    action,
    `往返误差约 ${meters.toFixed(4)} m`,
    `要素 ${layer.features.length} 个；${from} → ${to}；往返最大误差 ${raw.toExponential(3)}${geographic ? '°（按 1°≈111.32 km 换算）' : ''} ≈ ${meters.toFixed(4)} m；未新增图层；耗时 ${elapsed(t0)} ms`,
  );
}

const SYMBOL_KIND_ALIASES: Record<string, SymbologyBuildOptions['kind']> = {
  single: 'single',
  '单一': 'single',
  '单一符号': 'single',
  '单一值': 'single',
  categorized: 'categorized',
  '唯一值': 'categorized',
  '唯一值符号': 'categorized',
  '分类': 'categorized',
  graduated: 'graduated',
  '分级色彩': 'graduated',
  '分级': 'graduated',
  graduatedsymbol: 'graduatedSymbol',
  '分级符号': 'graduatedSymbol',
  proportional: 'proportional',
  '比例': 'proportional',
  '比例符号': 'proportional',
  dotdensity: 'dotDensity',
  '点密度': 'dotDensity',
  chart: 'chart',
  '图标': 'chart',
  '图标符号': 'chart',
  '图表': 'chart',
  composite: 'composite',
  '组合': 'composite',
  '组合符号': 'composite',
};

const EIGHT_KINDS = '单一 / 唯一值 / 分级色彩 / 分级符号 / 比例 / 点密度 / 图标 / 组合';

function normalizeSymbolKind(raw?: string): SymbologyBuildOptions['kind'] | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/[\s_\-()（）]/g, '');
  return SYMBOL_KIND_ALIASES[key] ?? null;
}

function legendCountOf(symbology: Symbology): number {
  switch (symbology.kind) {
    case 'categorized':
      return symbology.categories.length;
    case 'graduated':
    case 'graduatedSymbol':
      return symbology.classes.length;
    case 'dotDensity':
      return symbology.fields.length;
    case 'chart':
      return symbology.chart.valueFields.length;
    case 'composite':
      return symbology.symbolLayers.length;
    default:
      return 1;
  }
}

function runSymbolSet(step: AssistantStep, deps: ToolActionDeps): ActionResult {
  const t0 = performance.now();
  const action: AssistantActionId = 'symbol-set';
  const layer = pickVector(deps.layers, {
    slotName: step.slots.layerName,
    geometry: 'any',
    selectedOnly: true,
  });
  if (!layer) {
    return failWithTime(
      action,
      '缺少目标图层',
      step.slots.layerName
        ? `未找到名称匹配「${step.slots.layerName}」的矢量图层。`
        : '没有指定图层，也没有当前选中的矢量图层。',
      t0,
      '说明要给哪个图层做符号化。',
    );
  }
  const kind = normalizeSymbolKind(step.slots.symbolKind);
  if (!kind) {
    return failWithTime(
      action,
      '未指定符号类型',
      `请从八类符号里选一种：${EIGHT_KINDS}。${step.slots.symbolKind ? `当前「${step.slots.symbolKind}」无法识别。` : ''}`,
      t0,
    );
  }
  const fields = layerFieldNames(layer);
  const needField = kind !== 'single' && kind !== 'composite' && kind !== 'chart';
  const field = step.slots.symbolField ?? '';
  if (needField && !field) {
    const usable = kind === 'categorized' ? fields.all : fields.numeric;
    return failWithTime(
      action,
      '缺少符号化字段',
      `「${layer.name}」做${SYMBOLOGY_KIND_LABEL[kind]}需要指定字段，不能替你挑默认字段。可用字段：${usable.join('、') || '无'}。`,
      t0,
      '说明用哪个字段，例如「按 elevation 分级」。',
    );
  }
  if (kind !== 'single' && kind !== 'composite' && kind !== 'chart' && field) {
    const valid = kind === 'categorized' ? fields.all.includes(field) : fields.numeric.includes(field);
    if (!valid) {
      return failWithTime(
        action,
        '符号化字段无效',
        `「${layer.name}」没有${kind === 'categorized' ? '属性' : '数值'}字段「${field}」。`,
        t0,
        `可用字段：${(kind === 'categorized' ? fields.all : fields.numeric).join('、') || '无'}。`,
      );
    }
  }

  const geomType = layer.features[0]?.geometry?.type;
  const base = layer.symbol ?? getSymbolForGeometry(undefined, geomType);
  if (kind === 'single') {
    deps.updateLayer(layer.id, { symbology: undefined, symbologyType: undefined, symbol: base });
    return ok(
      action,
      `已把「${layer.name}」设为单一符号`,
      `符号类型 ${SYMBOLOGY_KIND_LABEL.single}；使用默认符号；未新增图层（已更新目标图层）；耗时 ${elapsed(t0)} ms`,
    );
  }
  const symbology = buildSymbologyFromOptions(layer, base, {
    kind,
    field: field || undefined,
    classes: step.slots.symbolClasses,
    rampId: step.slots.symbolRamp,
  });
  if (!symbology) {
    return failWithTime(action, '符号化构建失败', `「${SYMBOLOGY_KIND_LABEL[kind]}」没有生成可用的符号结构。`, t0);
  }
  const subsetType = geomType?.startsWith('Point')
    ? 'point'
    : geomType?.startsWith('Line')
      ? 'line'
      : 'polygon';
  deps.updateLayer(layer.id, { symbology, symbologyType: subsetType });
  const legend = legendCountOf(symbology);
  return ok(
    action,
    `已对「${layer.name}」应用${SYMBOLOGY_KIND_LABEL[kind]}`,
    `符号类型 ${SYMBOLOGY_KIND_LABEL[kind]}；字段 ${field || '无（按字段组合）'}；图例 ${legend} 项；未新增图层（已更新目标图层）；耗时 ${elapsed(t0)} ms`,
  );
}

function runGeoref(): ActionResult {
  const t0 = performance.now();
  return {
    status: 'need-confirm',
    action: 'georef',
    title: titleOf('georef'),
    summary: '地理配准需要人工选取控制点',
    detail: `配准至少需要 3 个已知坐标的控制点，坐标必须由人从图上判读，助手不能替你点选。耗时 ${elapsed(t0)} ms（未执行配准计算）`,
    next: '打开「投影与变换 → 配准」面板，选底图后逐个添加控制点并检查残差。',
  };
}

/* ────────────────────────────── 入口 ────────────────────────────── */

export async function runToolAction(
  step: AssistantStep,
  deps: ToolActionDeps,
  opts?: { confirmed?: boolean },
): Promise<ActionResult | null> {
  switch (step.action) {
    case 'terrain-profile':
      return runTerrainProfile(step, deps);
    case 'hydro-step':
      return runHydroStep(step, deps);
    case 'flood-depth-class':
      return runFloodDepthClass(step, deps);
    case 'flood-risk-zoning':
      return runFloodRiskZoning(step, deps);
    case 'zonal-stats':
      return runZonalStats(step, deps);
    case 'raster-reclass':
      return runRasterReclass(step, deps, opts);
    case 'raster-resample':
      return runRasterResample(step, deps, opts);
    case 'raster-algebra':
      return runRasterAlgebra(step, deps, opts);
    case 'precip-interpolate':
      return runPrecipInterpolate(step, deps, opts);
    case 'precip-isoline':
      return runPrecipIsoline(step, deps, opts);
    case 'contour':
      return runContourAction(step, deps, opts);
    case 'crs-check':
      return runCrsCheck(step, deps);
    case 'symbol-set':
      return runSymbolSet(step, deps);
    case 'georef':
      return runGeoref();
    default:
      return null;
  }
}
