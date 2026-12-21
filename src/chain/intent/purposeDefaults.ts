import type { ChainTemplate } from '../types';
import type { ChainEdit, PurposeDefaults, PurposeIntent, VariantId } from './types';

/**
 * 目的层 → 下游默认值（P1-3，对应 spec.md §4.3）
 *
 * 只产出「参数覆盖 + 补步/删步建议 + 说明」，不改链定义；
 * 补步/删步统一走 ChainEdit，由 chainEdits.applyChainEdits 重新校验。
 */

export interface PurposeDefaultsContext {
  hasLanduse?: boolean;
  hasVectorLine?: boolean;
}

function variantOf(intent: PurposeIntent): VariantId {
  if (intent.audience === 'teaching' || intent.deliverable === 'teaching-demo') return 'teaching';
  if (intent.audience === 'research') return 'research';
  if (intent.audience === 'planning') return 'planning';
  if (intent.constraints.accuracy === 'high') return 'research';
  if (intent.constraints.accuracy === 'quick') return 'teaching';
  return 'default';
}

const audienceNote = (variant: VariantId): string | undefined => {
  switch (variant) {
    case 'teaching':
      return '教学档：优先可读性（较粗分级、跳过精度评估），文案偏解释；示例数据只用于演示。';
    case 'research':
      return '科研档：请使用自有数据，保留精度评估（如插值留一法 RMSE）并在结论里写明不确定性。';
    case 'planning':
      return '规划档：结论用于方案比较，需注明情景假设与适用范围，不能直接作为审批依据。';
    default:
      return undefined;
  }
};

/** 生成某条链在某项目的默认参数与补步建议 */
export function purposeDefaultsFor(
  template: ChainTemplate,
  intent: PurposeIntent,
  ctx: PurposeDefaultsContext = {}
): PurposeDefaults {
  const variant = variantOf(intent);
  const notes: string[] = [];
  const params: Record<string, Record<string, string>> = {};
  const edits: ChainEdit[] = [];
  let downgraded = false;

  const audience = audienceNote(variant);
  if (audience) notes.push(audience);

  // 分级类参数：教学/快速 → 4 级等间距；科研/高精度 → 5 级 Jenks
  for (const step of template.steps) {
    const levelSpec = step.params.find((p) => p.key === 'levels');
    const methodSpec = step.params.find((p) => p.key === 'method');
    if (levelSpec) {
      const value = variant === 'research' ? '5' : '4';
      params[step.id] = { ...(params[step.id] ?? {}), levels: value };
      if (methodSpec) {
        params[step.id].method = variant === 'research' ? 'jenks' : 'equal';
      }
      notes.push(
        variant === 'research'
          ? `「${step.title}」用 5 级 Jenks：更贴合当前分布，但跨情景比较时需说明断点差异。`
          : `「${step.title}」用 4 级等间距：便于不同情景横向比较，教学更易读。`
      );
    }
  }

  // 等高距：教学保持自动（约 10 条线）；科研提示减半并检查可读性
  const contourStep = template.steps.find((s) =>
    s.params.some((p) => p.key === 'interval')
  );
  if (contourStep) {
    if (variant === 'teaching') {
      params[contourStep.id] = {
        ...(params[contourStep.id] ?? {}),
        interval: '0',
      };
      notes.push('等高距保持「自动」：约 10 条线，避免初学读图时线过密。');
    } else if (variant === 'research') {
      notes.push('科研档建议把等高距减半并检查线密度；等高距只改变表达，不改变地形。');
    }
  }

  // 约束：不使用示例数据
  if (intent.constraints.noSampleData) {
    notes.push('约束：不使用示例数据，数据槽只保留「选择图层 / 导入」入口；示例按钮仅作对照。');
  }

  // 产出物 → 补步
  const hasLayout = template.steps.some((s) => s.tool === 'layout');
  const hasSummary = template.steps.some((s) => s.tool === 'summary');
  if (intent.deliverable === 'map' && !hasLayout) {
    edits.push({ op: 'add', tool: 'layout' });
    notes.push('产出物是图：在链末补「布局出图」（标题/图例/比例尺/指北针）。');
  }
  if (intent.deliverable === 'report' && !hasSummary) {
    edits.push({ op: 'add', tool: 'summary' });
    notes.push('产出物是报告：补「结果汇总」步骤，先出统计表再导出。');
  }

  // 缺数据 → 自动降级（只对洪水风险链生效）
  if (template.id === 'flood-risk' && ctx.hasLanduse === false) {
    const riskStep = template.steps.find((s) =>
      Object.values(s.inputs).some((r) => r.kind === 'raster-categorical' && r.required)
    );
    if (riskStep) {
      edits.push({ op: 'remove', stepId: riskStep.id });
      downgraded = true;
      notes.push(
        '没有土地利用类别栅格：移除「风险区划」，结论降级为「仅淹没范围/深度」，不能给绝对风险等级。'
      );
    }
  }

  // 精度约束的补充说明
  if (intent.constraints.accuracy === 'high') {
    notes.push('高精度档：核对你数据的 CRS 与像元尺寸，粗 DEM 会低估陡坡，必要时先重采样。');
  } else if (intent.constraints.accuracy === 'quick') {
    notes.push('快速档：先用默认参数跑通流程，再针对关键步骤加密或换方法。');
  }

  return { chainId: template.id, variant, params, edits, notes, downgraded };
}
