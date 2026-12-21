import type { DEMData, Layer } from '../types';
import type { RasterGrid } from '../types/raster';
import type {
  ChainRuntime,
  ChainStep,
  ChainTemplate,
  ChainValidation,
  ChainValidationIssue,
  DataRequirement,
} from './types';
import { slotKey } from './types';
import { kindAccepts } from './graph/ports';

/**
 * 任务链契约校验（R1–R12）
 * 规则编号与 specs/task-chain/spec.md §2.6 / tasks.md P0 执行规格一致。
 */

interface GeometryLike {
  type?: string;
}

const geometryTypeOf = (layer: Layer): string[] => {
  const types = new Set<string>();
  for (const f of layer.features ?? []) {
    const g = (f as { geometry?: GeometryLike }).geometry;
    if (g?.type) types.add(g.type);
  }
  return [...types];
};

export function layerMatchesRequirement(
  layer: Layer,
  req: DataRequirement
): { ok: boolean; reason?: string } {
  const geo = geometryTypeOf(layer);
  switch (req.kind) {
    case 'dem':
      return layer.type === 'dem' && layer.demData
        ? { ok: true }
        : { ok: false, reason: '需要一个 DEM 图层（含高程矩阵）' };
    case 'raster-continuous':
      if (layer.type !== 'raster' || !layer.rasterData) {
        return { ok: false, reason: '需要一个数值栅格图层' };
      }
      if (layer.rasterKind === 'categorical') {
        return { ok: false, reason: '该图层是类别栅格，不能当作连续值使用' };
      }
      return { ok: true };
    case 'raster-categorical':
      if (layer.type !== 'raster' || !layer.rasterData) {
        return { ok: false, reason: '需要一个类别栅格图层' };
      }
      if (layer.rasterKind !== 'categorical') {
        return { ok: false, reason: '需要类别栅格（如土地利用），当前是连续值栅格' };
      }
      if (!layer.categories || layer.categories.length === 0) {
        return { ok: false, reason: '类别栅格缺少码值映射（categories）' };
      }
      return { ok: true };
    case 'vector-line':
      return layer.type === 'vector' && geo.some((t) => t === 'LineString' || t === 'MultiLineString')
        ? { ok: true }
        : { ok: false, reason: '需要一个线图层' };
    case 'vector-polygon':
      return layer.type === 'vector' && geo.some((t) => t === 'Polygon' || t === 'MultiPolygon')
        ? { ok: true }
        : { ok: false, reason: '需要一个面图层' };
    case 'vector-point':
      return layer.type === 'vector' && geo.some((t) => t === 'Point' || t === 'MultiPoint')
        ? { ok: true }
        : { ok: false, reason: '需要一个点图层' };
    case 'vector-any':
      return layer.type === 'vector'
        ? { ok: true }
        : { ok: false, reason: '需要一个矢量图层' };
    case 'table':
      return { ok: true };
    case 'layout':
      return { ok: true };
    default:
      return { ok: false, reason: '未知的数据类型' };
  }
}

export function getParamValue(step: ChainStep, runtime: ChainRuntime, key: string): string {
  const raw = runtime.params[slotKey(step.id, key)];
  if (raw !== undefined) return raw;
  return step.params.find((p) => p.key === key)?.default ?? '';
}

export function getNumberParam(
  step: ChainStep,
  runtime: ChainRuntime,
  key: string
): { value?: number; issue?: ChainValidationIssue } {
  const spec = step.params.find((p) => p.key === key);
  if (!spec) return {};
  const raw = getParamValue(step, runtime, key).trim();
  if (raw === '') {
    return {
      issue: {
        rule: 'R6',
        level: 'error',
        stepId: step.id,
        message: `参数「${spec.label}」不能为空`,
        fixes: [`填入 ${spec.default} 后重试`],
      },
    };
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return {
      issue: {
        rule: 'R6',
        level: 'error',
        stepId: step.id,
        message: `参数「${spec.label}」必须是数字，当前为「${raw}」`,
        fixes: [`改为 ${spec.default}`],
      },
    };
  }
  if (spec.min !== undefined && value < spec.min) {
    return {
      issue: {
        rule: 'R7',
        level: 'error',
        stepId: step.id,
        message: `参数「${spec.label}」不能小于 ${spec.min}，当前为 ${value}`,
        fixes: [`改为 ${spec.default}（允许 ${spec.min}–${spec.max ?? '∞'}）`],
      },
    };
  }
  if (spec.max !== undefined && value > spec.max) {
    return {
      issue: {
        rule: 'R7',
        level: 'error',
        stepId: step.id,
        message: `参数「${spec.label}」不能大于 ${spec.max}，当前为 ${value}`,
        fixes: [`改为 ${spec.default}（允许 ${spec.min ?? '−∞'}–${spec.max}）`],
      },
    };
  }
  return { value };
}

const stepIndexOf = (template: ChainTemplate, stepId: string): number =>
  template.steps.findIndex((s) => s.id === stepId);

/** R1–R12 全链校验 */
export function validateChain(
  template: ChainTemplate,
  runtime: ChainRuntime,
  layers: Layer[]
): ChainValidation {
  const issues: ChainValidationIssue[] = [];
  const add = (issue: ChainValidationIssue) => issues.push(issue);

  // R1 链非空
  if (template.steps.length === 0) {
    add({ rule: 'R1', level: 'error', stepId: '-', message: '模型构建器没有任何步骤', fixes: ['选择一条默认链'] });
  }

  // R2 步骤 id 唯一
  const seen = new Set<string>();
  for (const step of template.steps) {
    if (seen.has(step.id)) {
      add({ rule: 'R2', level: 'error', stepId: step.id, message: `步骤 id 重复：${step.id}`, fixes: ['修改步骤 id'] });
    }
    seen.add(step.id);
  }

  for (const step of template.steps) {
    const runtimeStep = runtime.steps[step.id];
    const isDone = runtimeStep?.status === 'done' || runtimeStep?.status === 'skipped';

    // 参数域（R6 / R7）
    for (const param of step.params) {
      if (param.kind !== 'number') continue;
      const { issue } = getNumberParam(step, runtime, param.key);
      if (issue) add(issue);
    }
    // R7 分级级数 2–12（仅当参数未声明 min/max 时兜底，避免与上面的越界检查重复上报）
    if (step.params.some((p) => p.key === 'levels' && p.min === undefined && p.max === undefined)) {
      const raw = getParamValue(step, runtime, 'levels').trim();
      const levelValue = Number(raw);
      if (raw !== '' && Number.isFinite(levelValue) && (levelValue < 2 || levelValue > 12)) {
        add({
          rule: 'R7',
          level: 'error',
          stepId: step.id,
          message: `分级级数必须在 2–12 之间，当前为 ${raw}`,
          fixes: ['改为 5（常用 2–12）'],
        });
      }
    }

    const usedInStep = new Map<string, string>();
    for (const [reqId, req] of Object.entries(step.inputs)) {
      const key = slotKey(step.id, reqId);
      const slot = runtime.slots[key];

      // R5 上游引用必须存在且在前序
      if (req.autoFrom) {
        const upstreamIndex = stepIndexOf(template, req.autoFrom);
        const thisIndex = stepIndexOf(template, step.id);
        if (upstreamIndex < 0) {
          add({
            rule: 'R5',
            level: 'error',
            stepId: step.id,
            slotId: reqId,
            message: `槽位「${req.label}」声明的上游步骤 ${req.autoFrom} 不存在`,
            fixes: ['修正链定义中的 autoFrom'],
          });
        } else if (upstreamIndex >= thisIndex) {
          add({
            rule: 'R5',
            level: 'error',
            stepId: step.id,
            slotId: reqId,
            message: `槽位「${req.label}」的上游步骤 ${req.autoFrom} 不在本步骤之前`,
            fixes: ['调整步骤顺序，把上游步骤放到前面'],
          });
        }
        // R4 槽位种类必须与上游产出种类兼容（否则会静默接收错误类型的产出）
        if (req.autoFrom) {
          const upstream = template.steps.find((s) => s.id === req.autoFrom);
          if (upstream && !upstream.outputs.some((o) => kindAccepts(req.kind, o.kind))) {
            add({
              rule: 'R4',
              level: 'error',
              stepId: step.id,
              slotId: reqId,
              message: `槽位「${req.label}」要求 ${req.kind}，但上游步骤「${upstream.title}」只产出 ${
                upstream.outputs.map((o) => o.kind).join('/') || '无'
              }`,
              fixes: ['修正链定义中的槽位类型或上游产出'],
            });
          }
        }
        // 上游产出未完成时不算缺失（执行到这里会自动填充）
        if (!isDone && !slot?.layerId) continue;
      }

      const satisfied = slot && (slot.state === 'user' || slot.state === 'sample' || slot.state === 'upstream');

      // R3 必需槽位未满足
      if (!satisfied && req.required) {
        add({
          rule: 'R3',
          level: 'error',
          stepId: step.id,
          slotId: reqId,
          message: `缺少${req.label}`,
          fixes: ['选择一个已有图层', '导入数据', '使用示例数据（仅演示）'],
        });
        continue;
      }
      if (!satisfied) continue;

      // R4/R8/R9 图层种类与字段
      if (slot.layerId) {
        const layer = layers.find((l) => l.id === slot.layerId);
        if (!layer) {
          add({
            rule: 'R8',
            level: 'error',
            stepId: step.id,
            slotId: reqId,
            message: `${req.label}指向的图层已被删除（${slot.layerName ?? slot.layerId}）`,
            fixes: ['重新选择图层'],
          });
          continue;
        }
        // R9 类别栅格必须带分类码值（单独上报，便于用户区分「类型不对」与「缺 categories」）
        if (req.kind === 'raster-categorical') {
          const hasCategories = layer.rasterKind === 'categorical' && (layer.categories?.length ?? 0) > 0;
          if (!hasCategories) {
            add({
              rule: 'R9',
              level: 'error',
              stepId: step.id,
              slotId: reqId,
              message: `${req.label}需要带分类码值的类别栅格，当前图层缺少 categories`,
              fixes: ['在栅格面板做重分类（生成类别栅格）', '换一个土地利用/分类栅格'],
            });
            continue;
          }
        }
        const match = layerMatchesRequirement(layer, req);
        if (!match.ok) {
          add({
            rule: 'R8',
            level: 'error',
            stepId: step.id,
            slotId: reqId,
            message: `${req.label}不满足要求：${match.reason ?? '类型不符'}`,
            fixes: ['换一个图层', '先做投影/重采样/重分类转换'],
          });
        }
      }

      // R13 同一步内多个槽位不得复用同一图层（例如风险区划的深度分级与土地利用）
      if (slot.layerId) {
        const dupOf = usedInStep.get(slot.layerId);
        if (dupOf) {
          add({
            rule: 'R13',
            level: 'error',
            stepId: step.id,
            slotId: reqId,
            message: `「${req.label}」与「${dupOf}」不能选择同一个图层`,
            fixes: ['为两个槽位分别选择不同图层'],
          });
        } else {
          usedInStep.set(slot.layerId, req.label);
        }
      }

      // R10 网格一致性：任意栅格槽位与链内 DEM 比较尺寸/像元大小/范围——只告警
      if (req.kind === 'raster-continuous' || req.kind === 'raster-categorical') {
        const rasterLayer = slot.layerId ? layers.find((l) => l.id === slot.layerId) : undefined;
        const demLayer = demLayerOfChain(template, runtime, layers);
        if (demLayer?.demData && rasterLayer?.rasterData && rasterLayer.id !== demLayer.id) {
          const diff = describeGridDiff(demLayer.demData, rasterLayer.rasterData);
          if (diff) {
            add({
              rule: 'R10',
              level: 'warn',
              stepId: step.id,
              slotId: reqId,
              message: `${req.label}与 DEM 网格不一致（${diff}），将按 DEM 网格对齐；越界部分会被裁掉`,
              fixes: ['先裁剪/重采样到与 DEM 相同范围与分辨率'],
            });
          }
        }
      }
    }
  }

  // R11 末步应有可交付产出
  const last = template.steps[template.steps.length - 1];
  if (last && last.outputs.length === 0 && last.role !== 'ui') {
    add({
      rule: 'R11',
      level: 'warn',
      stepId: last.id,
      message: '最后一步没有产生可交付成果（图层/图表/出图）',
      fixes: ['补一个布局或导出步骤'],
    });
  }

  const errorIssue = issues.find((i) => i.level === 'error');
  return {
    ok: !errorIssue,
    issues,
    blockedStepId: errorIssue?.stepId,
  };
}

export function validateStep(
  template: ChainTemplate,
  step: ChainStep,
  runtime: ChainRuntime,
  layers: Layer[]
): ChainValidationIssue[] {
  return validateChain(template, runtime, layers).issues.filter((i) => i.stepId === step.id);
}

/** 槽位是否已由用户/示例/上游填上 */
export function slotSatisfied(runtime: ChainRuntime, stepId: string, reqId: string): boolean {
  const slot = runtime.slots[slotKey(stepId, reqId)];
  return !!slot && slot.state !== 'empty';
}

/**
 * 可选步骤的跳过判据：仅当**所有**输入槽（required + optional）都未满足时才跳过。
 * 只有可选输入缺失、但必需输入已就绪时必须照常执行（例如剖面缺剖面线但 DEM 已选）。
 */
export function optionalInputsUnsatisfied(step: ChainStep, runtime: ChainRuntime): boolean {
  return !Object.keys(step.inputs).some((reqId) => slotSatisfied(runtime, step.id, reqId));
}

/** 找到下一个需要执行的步骤（跳过已完成/已跳过） */
export function nextStepOf(
  template: ChainTemplate,
  runtime: ChainRuntime
): ChainStep | undefined {
  return template.steps.find((s) => {
    const status = runtime.steps[s.id]?.status ?? 'idle';
    return status !== 'done' && status !== 'skipped';
  });
}

/** 取链内实际选中的 DEM 图层（用于 R10 网格一致性比较） */
function demLayerOfChain(
  template: ChainTemplate,
  runtime: ChainRuntime,
  layers: Layer[]
): Layer | undefined {
  for (const step of template.steps) {
    const entry = Object.entries(step.inputs).find(([, r]) => r.kind === 'dem');
    if (!entry) continue;
    const layerId = runtime.slots[slotKey(step.id, entry[0])]?.layerId;
    if (!layerId) continue;
    const layer = layers.find((l) => l.id === layerId);
    if (layer?.demData) return layer;
  }
  return undefined;
}

/** 描述 DEM 与栅格的网格差异；一致时返回 null */
function describeGridDiff(dem: DEMData, raster: RasterGrid): string | null {
  const parts: string[] = [];
  if (dem.width !== raster.width || dem.height !== raster.height) {
    parts.push(`尺寸 ${dem.width}×${dem.height} vs ${raster.width}×${raster.height}`);
  }
  const tolX = Math.max(Math.abs(dem.cellSize.x), Math.abs(raster.cellSize.x)) * 1e-3;
  const tolY = Math.max(Math.abs(dem.cellSize.y), Math.abs(raster.cellSize.y)) * 1e-3;
  if (Math.abs(dem.cellSize.x - raster.cellSize.x) > tolX || Math.abs(dem.cellSize.y - raster.cellSize.y) > tolY) {
    parts.push(
      `像元 ${dem.cellSize.x.toFixed(6)}°×${dem.cellSize.y.toFixed(6)}° vs ${raster.cellSize.x.toFixed(6)}°×${raster.cellSize.y.toFixed(6)}°`
    );
  }
  const bboxTol =
    Math.max(Math.abs(dem.cellSize.x), Math.abs(dem.cellSize.y), Math.abs(raster.cellSize.x), Math.abs(raster.cellSize.y)) *
    1e-3;
  // 运行期可能出现缺 bbox 的栅格（例如手工构造的临时结果）：跳过范围比较，避免整链校验崩溃
  if (Array.isArray(raster.bbox) && dem.bbox.some((v, i) => Math.abs(v - (raster.bbox[i] ?? v)) > bboxTol)) {
    parts.push(
      `范围 [${dem.bbox.map((v) => v.toFixed(4)).join(', ')}] vs [${raster.bbox.map((v) => v.toFixed(4)).join(', ')}]`
    );
  }
  return parts.length ? parts.join('；') : null;
}
