import { kindAccepts } from './graph/ports';
import { slotKey } from './types';
import type { ChainStep, ChainTemplate, DataSlot, SlotKind, StepExecResult } from './types';

interface LayerRef {
  id: string;
  name: string;
}

/**
 * 选择与需求类型兼容的上游输出。
 * 与连线校验共用 kindAccepts（vector-any ↔ vector-* 放行，dem / 栅格 / 表 / 布局严格同型），
 * 不再按 kind 精确比对，避免"图里连得通、执行时填不上"。
 */
export function pickOutputForKind(step: ChainStep, kind: SlotKind) {
  return step.outputs.find((o) => kindAccepts(kind, o.kind));
}

/**
 * 上游结果回填下游槽位。
 * 没有类型兼容的产出时不写入（下游执行前校验会拒绝），不做隐式类型提升。
 */
export function fillDownstreamSlots(
  template: ChainTemplate,
  step: ChainStep,
  result: StepExecResult,
  previousSlots: Record<string, DataSlot>,
  resolveLayer: (name: string) => LayerRef | undefined
): Record<string, DataSlot> {
  const slots = { ...previousSlots };
  for (const next of template.steps) {
    for (const [reqId, req] of Object.entries(next.inputs)) {
      if (req.autoFrom !== step.id) continue;
      const output = pickOutputForKind(step, req.kind);
      if (!output) continue;
      const produced = result.outputs?.find(
        (o) => o.slot === output.slot || kindAccepts(req.kind, o.kind)
      );
      const layerName = produced?.layerName ?? output.name;
      const layer = resolveLayer(layerName);
      slots[slotKey(next.id, reqId)] = {
        state: 'upstream',
        layerId: layer?.id,
        layerName: layer?.name ?? layerName,
        sourceStepId: step.id,
      };
    }
  }
  return slots;
}
