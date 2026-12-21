/**
 * 符号化链节点契约（唯一来源）
 *
 * chains.ts（文字视图）与 toolCatalog.ts（图编辑器）都必须引用本文件，
 * 避免两处参数/端口漂移导致图↔链往返结构不等价。
 *
 * 端口约定：
 * - 输入端口名保持 `lines`，kind 泛化为 vector-any（点/线/面都能符号化）；
 * - 输出 kind 同为 vector-any，图层上的 `symbology` 即与符号面板同一套结构。
 */
import type { DataRequirement, StepOutput, StepParamSpec } from './types';
import type { BreakMethod, CompositeSymbolLayer, Symbology } from '../types';
import { CONTINUOUS_RAMPS } from '../utils/raster/colorRamps';
import type { SymbologyBuildOptions } from '../utils/symbols';

export const SYMBOLOGY_MODES: Symbology['kind'][] = [
  'single',
  'categorized',
  'graduated',
  'graduatedSymbol',
  'proportional',
  'dotDensity',
  'chart',
  'composite',
];

export const SYMBOLOGY_MODE_OPTIONS = [
  { value: 'single', label: '单一符号' },
  { value: 'categorized', label: '唯一值符号' },
  { value: 'graduated', label: '分级色彩' },
  { value: 'graduatedSymbol', label: '分级符号' },
  { value: 'proportional', label: '比例符号' },
  { value: 'dotDensity', label: '点密度' },
  { value: 'chart', label: '图标符号' },
  { value: 'composite', label: '组合符号' },
];

export const SYMBOLOGY_METHOD_OPTIONS = [
  { value: 'jenks', label: 'Jenks 自然断点' },
  { value: 'equal', label: '等距' },
  { value: 'quantile', label: '分位数' },
  { value: 'manual', label: '手工断点' },
];

export const SYMBOLOGY_RAMP_OPTIONS = CONTINUOUS_RAMPS.map((r) => ({
  value: r.id,
  label: r.name,
}));

/** 输入端口：保持 `lines` 名称与 autoFrom，兼容既有链和图 */
export function symbolNodeInputs(): Record<string, DataRequirement> {
  return {
    lines: {
      kind: 'vector-any',
      required: true,
      label: '待符号化图层',
      hint: '来自上游等高线/矢量图层；点、线、面都可用八类符号表达。',
      autoFrom: 'contour',
    },
  };
}

/** 输出端口：图层本身不变，附加 symbology */
export function symbolNodeOutputs(): StepOutput[] {
  return [{ slot: 'styled', kind: 'vector-any', name: '符号化图层' }];
}

/**
 * 节点参数。
 * 注意：每项必须写 `default`，链运行态与执行器只读 `default`（不是 defaultValue）。
 */
export function symbolNodeParams(): StepParamSpec[] {
  return [
    {
      key: 'mode',
      label: '符号类型',
      kind: 'select',
      default: 'single',
      options: SYMBOLOGY_MODE_OPTIONS,
      help: '八类符号与「符号化」面板一致：单一 / 唯一值 / 分级色彩 / 分级符号 / 比例符号 / 点密度 / 图标符号 / 组合符号。',
      effect: '改类型会重建符号结构，并让下游标注、布局重新执行。',
      required: true,
    },
    {
      key: 'field',
      label: '分类/数值字段',
      kind: 'text',
      default: '',
      help: '唯一值、分级、比例、点密度必填；字段名需与图层属性一致，例如等高线的 elevation。',
      effect: '换字段会重新计算类别或断点。',
    },
    {
      key: 'color',
      label: '基础颜色',
      kind: 'text',
      default: '#6b7280',
      help: '单一符号的主色；其它类型作为缺失值/底图层的兜底色。',
    },
    {
      key: 'width',
      label: '线宽 / 描边（px）',
      kind: 'number',
      default: '0.8',
      min: 0.1,
      max: 8,
      help: '线要素为线宽，点/面要素为描边宽度；首曲线建议 0.6–1.0 px。',
      effect: '调粗：更醒目但可能压住细节。',
    },
    {
      key: 'method',
      label: '分级方法',
      kind: 'select',
      default: 'jenks',
      options: SYMBOLOGY_METHOD_OPTIONS,
      help: '仅分级色彩/分级符号使用；Jenks 让同类内部差异最小。',
      advanced: true,
      group: 'method',
      defaultReason: '教学数据分布不均时，Jenks 比等距更能体现聚集。',
    },
    {
      key: 'classes',
      label: '分级类数',
      kind: 'number',
      default: '5',
      min: 2,
      max: 12,
      help: '仅分级色彩/分级符号使用；类数越多图例越长。',
      advanced: true,
      group: 'method',
      defaultReason: '5 级在 A4 图面与图例长度之间较平衡。',
      rangeHint: '2–12',
    },
    {
      key: 'breaks',
      label: '手工断点（逗号分隔）',
      kind: 'text',
      default: '',
      help: '仅「分级方法=手工断点」时生效，例如 10,20,50；留空则按所选方法自动计算。',
      advanced: true,
      group: 'method',
    },
    {
      key: 'ramp',
      label: '分级色带',
      kind: 'select',
      default: 'viridis',
      options: SYMBOLOGY_RAMP_OPTIONS,
      help: '分级色彩/分级符号取同一色带，地图与图例同源。',
      advanced: true,
      group: 'method',
      defaultReason: 'Viridis 色盲友好、明度单调，适合连续量分级。',
    },
    {
      key: 'sizeMin',
      label: '最小尺寸（px）',
      kind: 'number',
      default: '4',
      min: 1,
      max: 64,
      help: '分级符号/比例符号的最小符号直径。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'sizeMax',
      label: '最大尺寸（px）',
      kind: 'number',
      default: '28',
      min: 2,
      max: 128,
      help: '分级符号/比例符号的最大符号直径；过大会互相遮挡。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'dotValue',
      label: '每点代表值',
      kind: 'number',
      default: '100',
      min: 0.000001,
      help: '点密度符号：字段值 / 每点代表值 = 撒点数；小数字段请调小该值。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'dotSize',
      label: '点大小（px）',
      kind: 'number',
      default: '3',
      min: 1,
      max: 16,
      help: '点密度符号的圆点直径。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'dotMax',
      label: '单要素最大点数',
      kind: 'number',
      default: '300',
      min: 1,
      max: 5000,
      help: '防止单个面被撒成数万点导致卡顿。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'chartType',
      label: '图表类型',
      kind: 'select',
      default: 'pie',
      options: [
        { value: 'pie', label: '饼图' },
        { value: 'bar', label: '柱状图' },
      ],
      help: '图标符号：把多个数值字段做成图表贴到要素位置。',
      advanced: true,
      group: 'method',
    },
    {
      key: 'chartFields',
      label: '图表字段（逗号分隔）',
      kind: 'text',
      default: '',
      help: '留空自动取前 3 个数值字段；填写时必须是数值字段名。',
      advanced: true,
      group: 'method',
    },
    {
      key: 'chartSize',
      label: '图表符号直径（px）',
      kind: 'number',
      default: '32',
      min: 12,
      max: 96,
      help: '图标符号在地图上的显示尺寸。',
      advanced: true,
      group: 'precision',
    },
    {
      key: 'compositeJson',
      label: '组合层 JSON',
      kind: 'text',
      default: '',
      help: '留空=当前符号 + 半透明叠加层；也可填 CompositeSymbolLayer[] JSON（每层含 id 与 symbol）。',
      advanced: true,
      group: 'output',
    },
  ];
}

export function isSymbologyMode(value: string): value is Symbology['kind'] {
  return (SYMBOLOGY_MODES as string[]).includes(value);
}

/** 把链参数字符串解析成共享构建器需要的 options */
export function readSymbolNodeOptions(get: (key: string) => string): SymbologyBuildOptions {
  const num = (key: string, fallback: number): number => {
    const n = Number(get(key));
    return Number.isFinite(n) ? n : fallback;
  };
  const rawMode = get('mode') || 'single';
  const mode: Symbology['kind'] = isSymbologyMode(rawMode) ? rawMode : 'single';
  const rawMethod = get('method') || 'jenks';
  const method: BreakMethod =
    rawMethod === 'equal' || rawMethod === 'quantile' || rawMethod === 'manual'
      ? rawMethod
      : 'jenks';
  const breaksRaw = get('breaks').trim();
  const breaks = breaksRaw
    ? breaksRaw
        .split(/[,\s]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n))
    : undefined;
  const chartFieldsRaw = get('chartFields').trim();

  return {
    kind: mode,
    field: get('field').trim(),
    method,
    classes: num('classes', 5),
    breaks,
    rampId: get('ramp') || 'viridis',
    sizeRange: [num('sizeMin', 4), num('sizeMax', 28)],
    dot: {
      value: num('dotValue', 100),
      size: num('dotSize', 3),
      color: '#37474f',
      maxDots: num('dotMax', 300),
    },
    chart: {
      type: get('chartType') === 'bar' ? 'bar' : 'pie',
      fields: chartFieldsRaw ? chartFieldsRaw.split(/[,\s]+/).filter(Boolean) : undefined,
      size: num('chartSize', 32),
    },
  };
}

/** 解析组合符号 JSON（错误交给执行器转成 invalid-param） */
export function parseCompositeLayers(raw: string): {
  layers?: CompositeSymbolLayer[];
  error?: string;
} {
  const text = raw.trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { error: '组合层 JSON 必须是非空数组' };
    }
    const layers: CompositeSymbolLayer[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i] as Partial<CompositeSymbolLayer> | null;
      if (!item || typeof item !== 'object' || !item.symbol) {
        return { error: `第 ${i + 1} 层缺少 symbol` };
      }
      layers.push({
        ...item,
        id: item.id ?? `layer-${i + 1}`,
        symbol: item.symbol,
      });
    }
    return { layers };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'JSON 无法解析' };
  }
}
