import type { AccuracyKind, AudienceKind, DeliverableKind, PurposeIntent } from './types';

/**
 * 目的层 LLM 结构化输出（P1-2）
 *
 * 白名单：只接受 `purpose_intent_v1` 允许的字段与枚举值；
 * 非 JSON / 超时 / 字段非法 → 由调用方直接使用规则层结果（`parsePurposeIntent`）。
 * LLM 只补「目的 / 受众 / 约束」，不允许生成图层名、参数值或工具序列。
 */

export const PURPOSE_INTENT_SCHEMA = 'purpose_intent_v1';

export const PURPOSE_INTENT_SYSTEM_PROMPT = `你是 GIS 教学助手的目的层解析器。只输出 JSON，不要解释、不要 Markdown。
输出格式（schema=${PURPOSE_INTENT_SCHEMA}）：
{
  "goal": "用户想解决的问题，不超过 60 字",
  "deliverable": "map | report | data | conclusion | teaching-demo",
  "audience": "teaching | research | planning（可省略）",
  "target": { "region": "地名（可省略）", "phenomenon": "terrain|hydrology|rainfall|vegetation|landuse|mapping（可省略）", "hazard": "flood|landslide|erosion（可省略）" },
  "constraints": { "mustUseOwnData": true, "noSampleData": true, "accuracy": "quick|standard|high", "scale": "local|regional", "timeWindow": "如 2020年/汛期" },
  "impliedIntent": "一句话补充（可省略）"
}
硬性要求：
- 不得输出图层名、文件路径、参数数值或工具名；
- 不确定的字段直接省略，不要猜；
- 只输出上述字段，多余字段会被丢弃。`;

const DELIVERABLES: DeliverableKind[] = ['map', 'report', 'data', 'conclusion', 'teaching-demo'];
const AUDIENCES: AudienceKind[] = ['teaching', 'research', 'planning'];
const ACCURACIES: AccuracyKind[] = ['quick', 'standard', 'high'];
const PHENOMENA = ['terrain', 'hydrology', 'rainfall', 'vegetation', 'landuse', 'mapping'];
const HAZARDS = ['flood', 'landslide', 'erosion'];

const ALLOWED_KEYS = new Set([
  'goal',
  'deliverable',
  'audience',
  'target',
  'constraints',
  'impliedIntent',
  'schema',
]);

const TARGET_KEYS = ['region', 'phenomenon', 'landuse', 'hazard'];
const CONSTRAINT_KEYS = ['mustUseOwnData', 'noSampleData', 'accuracy', 'scale', 'timeWindow'];

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const asString = (v: unknown, max = 60): string | undefined =>
  typeof v === 'string' ? v.trim().slice(0, max) || undefined : undefined;

export interface PurposeSchemaResult {
  intent: PurposeIntent;
  /** 是否真的采用了 LLM 的任何字段 */
  usedLlm: boolean;
  /** 被丢弃的字段/值，便于调试与界面标注 */
  dropped: string[];
}

/**
 * 解析 LLM JSON 并与规则层结果融合。
 * 规则层优先（§4.2「两者冲突时以规则为准」），LLM 只补规则层为空的字段。
 */
export function parsePurposeIntentJson(json: unknown, fallback: PurposeIntent): PurposeSchemaResult {
  const root = asRecord(json);
  const dropped: string[] = [];
  if (!root) return { intent: fallback, usedLlm: false, dropped: ['非 JSON 对象'] };

  for (const key of Object.keys(root)) {
    if (!ALLOWED_KEYS.has(key)) dropped.push(`未知字段 ${key}`);
  }
  if (root.schema !== undefined && root.schema !== PURPOSE_INTENT_SCHEMA) {
    dropped.push(`schema 不是 ${PURPOSE_INTENT_SCHEMA}`);
  }

  let used = false;
  const merged: PurposeIntent = {
    ...fallback,
    constraints: { ...fallback.constraints },
    target: fallback.target ? { ...fallback.target } : undefined,
  };

  const goal = asString(root.goal, 120);
  if (goal && (!fallback.goal || fallback.goal === '（未描述目标）')) {
    merged.goal = goal;
    used = true;
  }

  if (typeof root.deliverable === 'string') {
    const value = root.deliverable as DeliverableKind;
    if (DELIVERABLES.includes(value)) {
      // 规则层已明确时以规则为准
      if (fallback.deliverable === 'conclusion' && fallback.confidence < 0.5) {
        merged.deliverable = value;
        used = true;
      }
    } else {
      dropped.push(`deliverable=${String(root.deliverable)}`);
    }
  }

  if (typeof root.audience === 'string') {
    const value = root.audience as AudienceKind;
    if (AUDIENCES.includes(value)) {
      if (!fallback.audience) {
        merged.audience = value;
        used = true;
      }
    } else {
      dropped.push(`audience=${String(root.audience)}`);
    }
  }

  const target = asRecord(root.target);
  if (target) {
    for (const key of Object.keys(target)) {
      if (!TARGET_KEYS.includes(key)) dropped.push(`target.${key}`);
    }
    const region = asString(target.region, 40);
    const phenomenon = asString(target.phenomenon, 20);
    const hazard = asString(target.hazard, 20);
    const landuse = asString(target.landuse, 40);
    const nextTarget = merged.target ?? {};
    if (region && !nextTarget.region) {
      nextTarget.region = region;
      used = true;
    }
    if (phenomenon && PHENOMENA.includes(phenomenon) && !nextTarget.phenomenon) {
      nextTarget.phenomenon = phenomenon;
      used = true;
    } else if (phenomenon && !PHENOMENA.includes(phenomenon)) {
      dropped.push(`target.phenomenon=${phenomenon}`);
    }
    if (hazard && HAZARDS.includes(hazard) && !nextTarget.hazard) {
      nextTarget.hazard = hazard;
      used = true;
    } else if (hazard && !HAZARDS.includes(hazard)) {
      dropped.push(`target.hazard=${hazard}`);
    }
    if (landuse && !nextTarget.landuse) {
      nextTarget.landuse = landuse;
      used = true;
    }
    if (Object.keys(nextTarget).length) merged.target = nextTarget;
  }

  const constraints = asRecord(root.constraints);
  if (constraints) {
    for (const key of Object.keys(constraints)) {
      if (!CONSTRAINT_KEYS.includes(key)) dropped.push(`constraints.${key}`);
    }
    if (constraints.mustUseOwnData === true && merged.constraints.mustUseOwnData === undefined) {
      merged.constraints.mustUseOwnData = true;
      used = true;
    }
    if (constraints.noSampleData === true && merged.constraints.noSampleData === undefined) {
      merged.constraints.noSampleData = true;
      used = true;
    }
    if (typeof constraints.accuracy === 'string') {
      const value = constraints.accuracy as AccuracyKind;
      if (ACCURACIES.includes(value) && !merged.constraints.accuracy) {
        merged.constraints.accuracy = value;
        used = true;
      } else if (!ACCURACIES.includes(value)) {
        dropped.push(`constraints.accuracy=${value}`);
      }
    }
    if (constraints.scale === 'local' || constraints.scale === 'regional') {
      if (!merged.constraints.scale) {
        merged.constraints.scale = constraints.scale;
        used = true;
      }
    } else if (constraints.scale !== undefined) {
      dropped.push(`constraints.scale=${String(constraints.scale)}`);
    }
    const timeWindow = asString(constraints.timeWindow, 30);
    if (timeWindow && !merged.constraints.timeWindow) {
      merged.constraints.timeWindow = timeWindow;
      used = true;
    }
  }

  const implied = asString(root.impliedIntent, 80);
  if (implied && !merged.impliedIntent) {
    merged.impliedIntent = implied;
    used = true;
  }

  if (!used) return { intent: fallback, usedLlm: false, dropped };
  merged.confidence = Math.min(0.95, Math.max(fallback.confidence, 0.55));
  return { intent: merged, usedLlm: true, dropped };
}
