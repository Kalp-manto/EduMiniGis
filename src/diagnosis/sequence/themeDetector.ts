/**
 * 序列层：主题识别
 *
 * 判定过程完全可解释：对每个候选主题，计算「功能族命中量 + 族间转移量」，
 * 并把证据（族计数 / Top 动作 / 转移对 / 分数 / 阈值 / 次高分）写进事件参数，
 * 便于事后复核「为什么判成这个主题」。
 *
 * 纯函数：不读时钟、不写存储。
 */
import type { DiagnoseEvent } from '../../types/diagnosis';
import {
  THEME_COMPOSITE_GAP,
  THEME_RULES,
  type ThemeRule,
  type ThemeTransition,
} from './themeRules';

export interface ThemeEvidence {
  dominantFamily: string;
  familyCounts: Record<string, number>;
  topActions: Array<{ action: string; count: number }>;
  transitionPairs: Array<{ from: string; to: string; count: number }>;
  score: number;
  threshold: number;
  runnerUp: string | null;
}

export interface ThemeResult {
  themeId: string;
  label: string;
  score: number;
  /** 最高分与次高分过于接近时，用「A · B」表示复合主题 */
  composite: boolean;
  evidence: ThemeEvidence;
}

function wildcardMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  if (!pattern.includes('*')) return pattern === value;
  const escaped = pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`).test(value);
}

/** 事件的检索键：动作名 + 工具键（统一过程事件靠工具键归族） */
function keysOf(event: DiagnoseEvent): string[] {
  const keys = [String(event.action ?? '')];
  const tool = event.parameters?.feature ?? event.parameters?.tool;
  if (typeof tool === 'string' && tool) keys.push(tool);
  return keys.filter(Boolean);
}

function familyOf(rule: ThemeRule, event: DiagnoseEvent): string | null {
  const keys = keysOf(event);
  for (const [name, family] of Object.entries(rule.families)) {
    if (family.patterns.some((p) => keys.some((k) => wildcardMatch(p, k)))) return name;
  }
  return null;
}

function satisfiesRequired(rule: ThemeRule, events: DiagnoseEvent[]): boolean {
  return rule.requiredAny.some((req) => {
    const isFamily = Boolean(rule.families[req]);
    if (isFamily) return events.some((e) => familyOf(rule, e) === req);
    return events.some((e) => keysOf(e).some((k) => wildcardMatch(req, k)));
  });
}

function scoreRule(rule: ThemeRule, events: DiagnoseEvent[]): { score: number; familyCounts: Record<string, number>; pairs: Array<{ from: string; to: string; count: number }> } {
  const familyCounts: Record<string, number> = {};
  const sequence: string[] = [];

  for (const event of events) {
    const family = familyOf(rule, event);
    if (!family) continue;
    familyCounts[family] = (familyCounts[family] ?? 0) + 1;
    sequence.push(family);
  }

  let score = 0;
  for (const [name, count] of Object.entries(familyCounts)) {
    const weight = rule.families[name]?.weight ?? 0;
    // 命中量按对数压缩：3 条与 30 条差别有限，避免「刷次数」主导主题
    score += weight * Math.min(1, Math.log2(1 + count) / 2);
  }

  const pairs: Array<{ from: string; to: string; count: number }> = [];
  for (const transition of rule.transitions) {
    let count = 0;
    for (let i = 1; i < sequence.length; i++) {
      if (sequence[i - 1] === transition.from && sequence[i] === transition.to) count += 1;
    }
    if (count > 0) {
      pairs.push({ from: transition.from, to: transition.to, count });
      score += transition.bonus * Math.min(1, count / 2);
    }
  }

  return { score: Math.min(1, score), familyCounts, pairs };
}

function topActions(events: DiagnoseEvent[], limit = 5): Array<{ action: string; count: number }> {
  const counts = new Map<string, number>();
  for (const event of events) {
    const action = String(event.action ?? '');
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([action, count]) => ({ action, count }));
}

/**
 * 识别窗口主题。
 * 返回 null 表示「这段时间没有明确主题」，上游不应硬套一个标签。
 */
export function detectTheme(events: DiagnoseEvent[]): ThemeResult | null {
  if (events.length === 0) return null;

  const scored = THEME_RULES.filter((rule) => satisfiesRequired(rule, events))
    .map((rule) => {
      const { score, familyCounts, pairs } = scoreRule(rule, events);
      return { rule, score, familyCounts, pairs };
    })
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return null;

  const best = scored[0];
  if (best.score < best.rule.minScore) return null;

  // 子主题抑制：若次高主题的功能族完全被最高主题包含（例如「专题制图」⊂「高程分析与等高线出图」），
  // 它只是最高主题的子集，不应拼成复合主题。
  const bestFamilies = new Set(Object.keys(best.rule.families));
  const rivals = scored
    .slice(1)
    .filter((r) => !Object.keys(r.rule.families).every((f) => bestFamilies.has(f)));
  const second = rivals[0];
  const composite = Boolean(second && best.score - second.score < THEME_COMPOSITE_GAP);

  const dominantFamily = Object.entries(best.familyCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  const evidence: ThemeEvidence = {
    dominantFamily,
    familyCounts: best.familyCounts,
    topActions: topActions(events),
    transitionPairs: best.pairs,
    score: Math.round(best.score * 1000) / 1000,
    threshold: best.rule.minScore,
    runnerUp: second ? second.rule.id : null,
  };

  if (composite && second) {
    return {
      themeId: `${best.rule.id}+${second.rule.id}`,
      label: `${best.rule.label} · ${second.rule.label}`,
      score: Math.round(best.score * 1000) / 1000,
      composite: true,
      evidence,
    };
  }

  return {
    themeId: best.rule.id,
    label: best.rule.label,
    score: Math.round(best.score * 1000) / 1000,
    composite: false,
    evidence,
  };
}

export type { ThemeTransition };
