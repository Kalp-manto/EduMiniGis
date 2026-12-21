import type { ChainId } from '../types';

/**
 * 目的层（PurposeIntent）与对话式改链（ChainEdit）的类型。
 *
 * 与 `specs/task-chain/spec.md` §4 一致：
 * - PurposeIntent 决定「选哪条链 + 默认参数 + 补哪些步骤 + 风险提示」；
 * - ChainEdit 只描述「对当前链的局部修改」，应用后必须重新跑契约校验。
 */

export type DeliverableKind = 'map' | 'report' | 'data' | 'conclusion' | 'teaching-demo';

export type AudienceKind = 'teaching' | 'research' | 'planning';

export type AccuracyKind = 'quick' | 'standard' | 'high';

export interface PurposeIntent {
  /** 要解决什么问题（规范化后的自由文本） */
  goal: string;
  deliverable: DeliverableKind;
  target?: {
    region?: string;
    phenomenon?: string;
    landuse?: string;
    hazard?: string;
  };
  audience?: AudienceKind;
  constraints: {
    mustUseOwnData?: boolean;
    accuracy?: AccuracyKind;
    scale?: 'local' | 'regional';
    timeWindow?: string;
    noSampleData?: boolean;
  };
  impliedIntent?: string;
  /** 0–1，规则层自评置信度 */
  confidence: number;
  /** 缺失的关键数据/信息，用于澄清 */
  missing: string[];
}

export interface ChainCandidate {
  chainId: ChainId;
  title: string;
  goal: string;
  stepCount: number;
  /** 0–1 */
  score: number;
  reasons: string[];
  /** 需要的数据（人类可读） */
  requires: string[];
  audience: string;
}

export interface ChainClarificationOption {
  label: string;
  hint: string;
  chainId?: ChainId;
  /** 选择后用示例数据填槽（仅演示） */
  useSample?: boolean;
}

export interface ChainClarification {
  question: string;
  options: ChainClarificationOption[];
}

export interface PurposeParseResult {
  intent: PurposeIntent;
  /** 命中的关键词/信号，便于界面标注「按规则解释」 */
  hits: string[];
  candidates: ChainCandidate[];
  clarify?: ChainClarification;
}

export type ChainEdit =
  | { op: 'add'; afterStepId?: string; tool: string; params?: Record<string, unknown> }
  | { op: 'remove'; stepId: string }
  | { op: 'replace'; stepId: string; tool: string }
  | { op: 'setParam'; stepId: string; key: string; value: unknown }
  | { op: 'setSource'; stepId: string; slotId: string; layerId?: string; sampleId?: string }
  | { op: 'reorder'; stepId: string; toIndex: number }
  | { op: 'switchVariant'; variantId: VariantId };

export type VariantId = 'default' | 'teaching' | 'research' | 'planning';

export interface PurposeDefaults {
  chainId: ChainId;
  variant: VariantId;
  /** stepId → paramKey → 值 */
  params: Record<string, Record<string, string>>;
  edits: ChainEdit[];
  notes: string[];
  /** 是否因缺数据而降级（如无土地利用 → 不做风险区划） */
  downgraded?: boolean;
}
