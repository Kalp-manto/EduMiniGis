/**
 * 事实声明表与谓词求值（条件判定的唯一入口）
 *
 * 约束（来自 specs/workflow-editor/control-flow-plan.md §3.2）：
 * - 条件只允许引用「执行器已声明的事实」，事实清单在本文件的 FACTS 表里显式登记；
 * - 谓词是结构化 JSON（and/or + fact/cmp/value），不存在表达式字符串，不 eval；
 * - 事实缺失（上游失败/跳过/未产出）返回 unknown，由调用方按 onUnknown 处理，
 *   绝不静默当作 false。
 *
 * 通用事实对全部可执行工具生效；工具私有事实只从 result.data 的已登记字段读取。
 */
import type { ControlPredicate, FactValue, PredicateCmp, PredicateLeaf, StepExecResult } from '../types';

export type FactType = 'number' | 'string' | 'boolean';

export interface FactSpec {
  key: string;
  label: string;
  type: FactType;
  /** 单位或取值说明，显示在检查器里 */
  hint?: string;
}

/** 所有可执行工具都声明的事实（由 runStep 统一派生，不依赖单个执行器配合） */
export const GENERIC_FACTS: FactSpec[] = [
  { key: 'ok', label: '执行成功', type: 'boolean' },
  { key: 'skipped', label: '已跳过', type: 'boolean' },
  { key: 'warnings', label: '告警条数', type: 'number' },
  { key: 'durationMs', label: '耗时', type: 'number', hint: '毫秒' },
  { key: 'outputCount', label: '产出图层数', type: 'number' },
  { key: 'featureCount', label: '要素总数', type: 'number', hint: '本步产出图层的要素数合计；无矢量产出为 0' },
];

/**
 * 工具私有事实：字段名必须与执行器写入 result.data 的键一致。
 * 未登记的工具只有通用事实可用，避免"任意字段都能当条件"。
 */
const DATA_FACTS: Record<string, FactSpec[]> = {
  'hydro-inundation': [
    { key: 'areaKm2', label: '淹没面积', type: 'number', hint: 'km²' },
    { key: 'volumeM3', label: '淹没体积', type: 'number', hint: 'm³' },
    { key: 'maxDepth', label: '最大水深', type: 'number', hint: 'm' },
  ],
  'flood-depth-class': [
    { key: 'levelCount', label: '分级数', type: 'number' },
    { key: 'totalAreaKm2', label: '分级面积合计', type: 'number', hint: 'km²' },
  ],
  'flood-risk-zoning': [
    { key: 'riskLevelCount', label: '风险等级数', type: 'number' },
    { key: 'totalAreaKm2', label: '风险区面积合计', type: 'number', hint: 'km²' },
  ],
  'poi-nearby': [
    { key: 'hitCount', label: '命中点数', type: 'number' },
  ],
  'zonal-stats': [
    { key: 'zoneCount', label: '统计分区数', type: 'number' },
  ],
};

/** 某工具声明的事实（通用 + 私有，去重） */
export function factsOfTool(tool: string): FactSpec[] {
  const extra = DATA_FACTS[tool] ?? [];
  const seen = new Set(GENERIC_FACTS.map((f) => f.key));
  return [...GENERIC_FACTS, ...extra.filter((f) => !seen.has(f.key))];
}

/** 事实在 UI 上的可读名；未知事实原样返回 */
export function factLabel(factRef: string, toolHint?: string): string {
  const dot = factRef.lastIndexOf('.');
  const key = dot >= 0 ? factRef.slice(dot + 1) : factRef;
  const spec = toolHint ? factsOfTool(toolHint).find((f) => f.key === key) : undefined;
  return spec?.label ?? key;
}

/** 只接受已声明且类型合法的事实值 */
function acceptFact(specs: FactSpec[], key: string, raw: unknown): FactValue | undefined {
  const spec = specs.find((s) => s.key === key);
  if (!spec) return undefined;
  if (raw === null || raw === undefined) return null;
  if (spec.type === 'number') {
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }
  if (spec.type === 'boolean') return typeof raw === 'boolean' ? raw : undefined;
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return undefined;
}

export interface DeriveFactsInput {
  tool: string;
  result: StepExecResult;
  /** 按图层名取要素数（图层可能已被后续步骤替换，取不到按 0） */
  featureCountOf(name: string): number | undefined;
}

/** 从一次执行结果派生事实（只读取已登记字段） */
export function deriveFacts({ tool, result, featureCountOf }: DeriveFactsInput): Record<string, FactValue> {
  const specs = factsOfTool(tool);
  const facts: Record<string, FactValue> = {};
  const generic: Record<string, unknown> = {
    ok: !!result.ok,
    skipped: !!result.skipped,
    warnings: result.warnings?.length ?? 0,
    durationMs: Math.max(0, Math.round(result.durationMs)),
    outputCount: result.outputs?.length ?? 0,
    featureCount: (result.outputs ?? []).reduce(
      (sum, o) => sum + (o.layerName ? featureCountOf(o.layerName) ?? 0 : 0),
      0
    ),
  };
  for (const spec of GENERIC_FACTS) {
    const v = acceptFact(specs, spec.key, generic[spec.key]);
    if (v !== undefined && v !== null) facts[spec.key] = v;
  }
  for (const spec of DATA_FACTS[tool] ?? []) {
    const v = acceptFact(specs, spec.key, result.data?.[spec.key]);
    if (v !== undefined && v !== null) facts[spec.key] = v;
  }
  return facts;
}

/* ------------------------------------------------------------------ *
 * 谓词求值
 * ------------------------------------------------------------------ */

export interface PredicateResult {
  value: boolean;
  /** 是否得到确定结论；false 表示被 unknown 叶子卡住（由 onUnknown 决定 stop / 当 false） */
  decided: boolean;
  /** 缺失/非法的事实引用（原样返回 `nodeId.fact`） */
  unknown: string[];
  /** 每片叶子的可读求值过程，写入 controlRuns.detail 供图/文字视图解释 */
  detail: string[];
}

function toComparable(v: FactValue): number | string | boolean | null {
  return v;
}

function cmpOf(cmp: PredicateCmp, left: FactValue, rightRaw: string | undefined): boolean {
  if (cmp === 'truthy') return !!left;
  if (cmp === 'falsy') return !left;
  const right = rightRaw ?? '';
  const ln = typeof left === 'number' ? left : Number(left);
  const rn = Number(right);
  if (Number.isFinite(ln) && Number.isFinite(rn) && right.trim() !== '') {
    switch (cmp) {
      case '>':
        return ln > rn;
      case '>=':
        return ln >= rn;
      case '<':
        return ln < rn;
      case '<=':
        return ln <= rn;
      case '==':
        return ln === rn;
      case '!=':
        return ln !== rn;
      default:
        return false;
    }
  }
  const ls = String(toComparable(left) ?? '');
  switch (cmp) {
    case '==':
      return ls === right;
    case '!=':
      return ls !== right;
    default:
      return false;
  }
}

/**
 * 求值：and = 全部为真；or = 任一为真。
 * unknown 的叶子不参与布尔判定（既不当真也不当假），由调用方按 onUnknown 决定；
 * 若结果因此无法确定（and 且无假、or 且无真），value 取 false 且 unknown 非空。
 */
export function evaluatePredicate(
  predicate: ControlPredicate | undefined,
  facts: Record<string, FactValue> | undefined
): PredicateResult {
  const leaves = predicate?.children ?? [];
  const detail: string[] = [];
  const unknown: string[] = [];
  if (!leaves.length) {
    return { value: false, decided: false, unknown: ['(未配置谓词)'], detail: ['未配置谓词'] };
  }
  const values: boolean[] = [];
  for (const leaf of leaves) {
    const raw = facts?.[leaf.fact];
    if (raw === undefined) {
      unknown.push(leaf.fact);
      detail.push(`${leaf.fact} 缺失`);
      continue;
    }
    const ok = cmpOf(leaf.cmp, raw, leaf.value);
    values.push(ok);
    detail.push(`${leaf.fact} = ${String(raw)} ${leaf.cmp} ${leaf.value ?? ''} → ${ok ? '真' : '假'}`.replace(/\s+/g, ' '));
  }
  const op = predicate!.op === 'or' ? 'or' : 'and';
  if (op === 'and') {
    if (values.some((v) => !v)) return { value: false, decided: true, unknown, detail };
    if (unknown.length) return { value: false, decided: false, unknown, detail };
    return { value: true, decided: true, unknown, detail };
  }
  if (values.some(Boolean)) return { value: true, decided: true, unknown, detail };
  if (unknown.length) return { value: false, decided: false, unknown, detail };
  return { value: false, decided: true, unknown, detail };
}

/** 谓词一句话摘要（画布窄条节点 / 文字视图只读展示） */
export function describePredicate(predicate?: ControlPredicate, labelOf?: (ref: string) => string): string {
  if (!predicate?.children?.length) return '未配置条件';
  const join = predicate.op === 'and' ? ' 且 ' : ' 或 ';
  return predicate.children
    .map((l: PredicateLeaf) => {
      const name = labelOf ? labelOf(l.fact) : l.fact;
      return l.cmp === 'truthy' || l.cmp === 'falsy' ? `${name}${l.cmp === 'truthy' ? '为真' : '为假'}` : `${name} ${l.cmp} ${l.value ?? ''}`;
    })
    .join(join);
}
