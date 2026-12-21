/**
 * 表达层：把「用户原话 + 上下文 + 执行结果 + 指南摘要」交给模型，写成自然回复。
 *
 * 设计原则：
 * - 正文只由这里产出，不复述固定模板，不出现「已执行 n/n 步」；
 * - 模型不可用/超时/返回空时，退化为本地 1–2 句口语，不退回旧模板；
 * - 附件行与正文分离，最多 2 个，只在确有帮助时出现。
 */
import { GUIDE_CHAPTERS } from '../guide/guideData';
import { ACTION_META } from './actionCatalog';
import { parseIntent } from './intentEngine';
import type {
  ActionResult,
  AssistantPlan,
  ChatAttachment,
  GuideLink,
} from './types';
import { aiAccessHeaders } from '../utils/aiAccess';

const EXPRESS_SYSTEM_PROMPT = `你是一个嵌在 GIS 编辑器里的操作助手。根据给出的「用户原话」「对话上下文」「本轮执行结果」「指南摘要」，直接用中文口语回答 2–4 句。

硬性要求：
1. 先直接回应用户的问题或诉求，不要以「好的」「已为您」开头，也不要复述字段名。
2. 有执行结果时，用自己的话讲清做了什么、关键数字是多少、这个结果能拿来做什么；可以引用结果里的数字，但不要编造没给出的数值。
3. 执行失败时，讲明失败原因，并给出一条最具体的下一步动作；不要假装成功。
4. 信息不足（本轮意图为 clarify，或出现「缺失信息」）时，只用一句话追问缺失的那一项，不要给步骤清单、不要假设已经执行；缺目标图层且当前没有数据时，可以顺带问要不要先加载示例数据。
5. 纯知识问题按常识直接回答，不要假装执行过任何操作。
6. 不确定的数字不要编；没有依据就说不确定。
7. 禁止出现「已执行 n/n 步」「步骤已完成」「任务完成」这类播报腔，也不要写编号步骤清单。
8. 结尾不要寒暄、不要问「还有什么可以帮您」。
9. 如果确实有值得做的下一步，另起一行严格输出：SUGGEST: <一句可以直接执行的中文指令>。没有就完全不要输出这一行。
10. 本轮已有成功的执行结果时，不要反问「对吗」「需要我这样做吗」，直接把结果说清楚。`;

export interface ExpressInput {
  userText: string;
  plan: AssistantPlan;
  results: ActionResult[];
  contextText: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface ExpressOutput {
  text: string;
  /** 模型提议的下一步（可为空） */
  suggestion?: string;
}

/** 取章节摘要 + 前两步标题，控制长度 */
function guideDigest(links: GuideLink[]): string {
  const lines: string[] = [];
  for (const link of links.slice(0, 3)) {
    const ch = GUIDE_CHAPTERS.find((c) => c.id === link.chapterId);
    if (!ch) continue;
    const stepNames = ch.steps
      .slice(0, 3)
      .map((s) => s.title)
      .join('、');
    lines.push(
      `- ${ch.title}：${ch.summary}${stepNames ? `（关键步骤：${stepNames}）` : ''}`,
    );
  }
  return lines.join('\n');
}

function compactResult(r: ActionResult): string {
  if (r.status === 'ok') {
    return `[成功] ${r.title}：${r.summary}${r.detail ? `｜关键：${r.detail}` : ''}${
      r.outputs?.length ? `｜产出：${r.outputs.map((o) => o.name).join('、')}` : ''
    }`;
  }
  return `[失败] ${r.title}：${r.error || r.summary}${r.detail ? `｜当前：${r.detail}` : ''}`;
}

function buildUserPayload(input: ExpressInput): string {
  const { userText, plan, results, contextText, history } = input;
  const hist = history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${m.content.slice(0, 120)}`)
    .join('\n');

  const parts = [
    `用户原话：${userText}`,
    hist ? `对话上下文：\n${hist}` : '',
    contextText ? `当前地图状态：${contextText}` : '',
    plan.intentKind ? `本轮意图：${plan.intentKind}${plan.steps.length ? `（${plan.steps
      .map((s) => ACTION_META[s.action].label)
      .join(' → ')}）` : ''}` : '',
    plan.missingSlots?.length
      ? `缺失信息：${plan.missingSlots.join('、')}（用户还没给，本轮只问这一项，不要假设已执行）`
      : '',
    results.length ? `执行结果：\n${results.map(compactResult).join('\n')}` : '执行结果：无（本轮没有执行动作）',
    results.some((r) => r.status === 'ok')
      ? '说明：以上动作已经真实执行完成，请直接陈述结果，不要再问「是否需要我这样做」。'
      : '',
    plan.guideLinks?.length ? `可引用的指南摘要：\n${guideDigest(plan.guideLinks)}` : '',
  ];
  return parts.filter(Boolean).join('\n\n');
}

/** 本地兜底：一句结论 + 一句建议，保持口语 */
export function localExpress(input: ExpressInput): string {
  const { plan, results } = input;
  if (results.length) {
    const failed = results.find((r) => r.status === 'fail');
    if (failed) {
      const reason = (failed.error || failed.summary || '').replace(/\s+/g, ' ');
      return `${failed.title}这次没跑起来：${reason}。${localFixHint(reason)}`;
    }
    const ok = results.filter((r) => r.status === 'ok');
    if (ok.length) {
      const r = ok[0];
      const key = r.detail ? `（${r.detail.replace(/｜/g, '，')}）` : '';
      const more = ok.length > 1 ? `另外 ${ok.length - 1} 步也一起跑完了。` : '';
      const next = r.next ? ` ${r.next}` : '';
      return `${r.summary}${key}。${more}${next}`.replace(/。\s*。+/g, '。').trim();
    }
  }
  if (plan.intentKind === 'clarify') {
    return plan.clarifyText || '我还需要一点信息才能继续。';
  }
  if (plan.intentKind === 'guide') {
    const ch = plan.guideLinks?.length
      ? GUIDE_CHAPTERS.find((c) => c.id === plan.guideLinks[0].chapterId)
      : undefined;
    if (ch) return `${ch.summary}完整步骤可以点下面的指南入口看。`;
  }
  if (plan.intentKind === 'unsupported') {
    return plan.reply || '这个操作目前还需要手动完成。';
  }
  if (plan.intentKind === 'unknown') {
    return plan.clarifyText || '你具体想做什么？告诉我目标，我直接帮你执行。';
  }
  return plan.reply || plan.clarifyText || '我在。你可以直接说要做什么。';
}

function localFixHint(reason: string): string {
  if (/DEM|高程|等高线/.test(reason)) {
    return '先在左侧加载 DEM（示例里有杭州天目山 DEM），再让我跑一次。';
  }
  if (/栅格/.test(reason)) return '先确认当前有可用的栅格图层，再重新执行。';
  if (/图层|矢量|面/.test(reason)) return '先告诉我要用哪个图层，或者先加载示例数据。';
  if (/坐标|经纬度|定位/.test(reason)) return '给我一个经纬度或地名，我再帮你定位。';
  return '按上面的原因补齐数据或参数后，我再跑一遍。';
}

/** 调模型；失败返回 null，由调用方退化到本地句 */
async function requestExpression(payload: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: EXPRESS_SYSTEM_PROMPT },
          { role: 'user', content: payload },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;

    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as { content?: string; error?: string };
          if (parsed.error) return null;
          if (parsed.content) full += parsed.content;
        } catch {
          continue;
        }
      }
    }
    return full.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function splitSuggestion(text: string): ExpressOutput {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let suggestion: string | undefined;
  for (const line of lines) {
    const m = /SUGGEST[:：]\s*(.*)$/.exec(line);
    if (m) {
      const head = line.slice(0, m.index).trim();
      if (head) kept.push(head);
      const s = m[1].trim().replace(/^「|」$/g, '');
      if (!suggestion && s) suggestion = s.slice(0, 60);
      // SUGGEST 之后的内容属于建议的附带步骤，正文不再保留
      break;
    }
    kept.push(line);
  }
  return { text: kept.join('\n').trim(), suggestion };
}

/** 表达层入口：模型优先，失败退化本地自然句 */
export async function expressAnswer(input: ExpressInput): Promise<ExpressOutput> {
  const payload = buildUserPayload(input);
  const raw = await requestExpression(payload);
  if (!raw) return { text: localExpress(input) };
  const out = splitSuggestion(raw);
  // 模型偶尔仍会带播报腔，做一次轻量清洗
  const text = out.text
    .replace(/^(好的|好|没问题|当然|明白)[，,。]\s*/, '')
    .replace(/已执行\s*\d+\s*\/\s*\d+\s*步[：:]?/g, '')
    .replace(/任务完成[。!]?/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!text) return { text: localExpress(input) };
  return { text, suggestion: out.suggestion };
}

/* -------------------------------------------------------------------------- */
/* 附件行                                                                     */
/* -------------------------------------------------------------------------- */

function rerunAttachment(plan: AssistantPlan, results: ActionResult[]): ChatAttachment | null {
  const step = plan.steps[0];
  if (!step) return null;
  const slots = results.find((r) => r.params)?.params ?? step.slots;
  if (step.action === 'buffer-analysis') {
    const base = Number(slots.bufferDistanceMeters ?? 500) || 500;
    const next = Math.min(50000, Math.round(base * 1.5));
    return {
      type: 'action',
      label: `按 ${next} m 再来一次`,
      actionId: step.action,
      text: `${slots.layerName ? `给「${slots.layerName}」` : ''}做 ${next} 米缓冲`,
    };
  }
  if (step.action === 'generate-contours') {
    const base = Number(slots.interval ?? 200) || 200;
    const next = base >= 500 ? Math.max(1, Math.round(base / 2)) : base * 2;
    return {
      type: 'action',
      label: `按 ${next} m 等高距再来一次`,
      actionId: step.action,
      text: `生成 ${next} 米等高线`,
    };
  }
  if (step.action === 'raster-classify') {
    const base = Number(slots.classCount ?? 5) || 5;
    const next = base >= 9 ? 4 : base + 2;
    return {
      type: 'action',
      label: `改成 ${next} 级再分级`,
      actionId: step.action,
      text: `把栅格分成 ${next} 级`,
    };
  }
  return null;
}

/** 模型建议只保留能落到白名单动作的，避免挂一个点了没反应或误操作的按钮 */
const SUGGESTIBLE_ACTIONS = new Set([
  'generate-contours',
  'slope-aspect',
  'hydro-chain',
  'raster-classify',
  'raster-mask',
  'raster-clip',
  'idw-interpolate',
  'plant-suitability',
  'vector-overlay',
  'buffer-analysis',
]);

function suggestionAttachment(suggestion?: string): ChatAttachment | null {
  if (!suggestion) return null;
  if (!/^(生成|做|跑|计算|执行|提取|分级|重分类|裁剪|掩膜|插值|评估|叠加)/.test(suggestion)) return null;
  const plan = parseIntent(suggestion, { hasLayers: true, layerNames: [] });
  if (plan.intentKind !== 'action' || !plan.steps.length) return null;
  const step = plan.steps[0];
  if (!SUGGESTIBLE_ACTIONS.has(step.action)) return null;
  // 「查看缓冲区属性」这类说法会被误识别成再建一个缓冲，必须有明确距离才放行
  if (step.action === 'buffer-analysis' && !/\d/.test(suggestion)) return null;
  const label = suggestion.length > 16 ? `${suggestion.slice(0, 16)}…` : suggestion;
  return { type: 'confirm', label: `按建议：${label}`, text: suggestion };
}

/**
 * 生成附件（最多 2 个，按场景优先级）：
 * - 失败：修复指南 > 加载示例数据 > 模型建议
 * - 成功：查看结果图层 > 重跑新参数 > 模型建议
 * - 纯知识 / 纯澄清：通常不挂按钮；指南类挂 1 个
 */
export function buildAttachments(
  input: ExpressInput,
  suggestion?: string,
): ChatAttachment[] {
  const { plan, results } = input;
  const out: ChatAttachment[] = [];
  const push = (a: ChatAttachment | null) => {
    if (!a || out.length >= 2) return;
    if (out.some((x) => x.label === a.label)) return;
    out.push(a);
  };

  const failed = results.find((r) => r.status === 'fail');
  const ok = results.filter((r) => r.status === 'ok');

  if (failed) {
    const chapterId = failed.guideChapterId || ACTION_META[failed.action].guideChapterId;
    push({ type: 'guide', label: '打开修复指南', chapterId });
    if (/DEM|高程|栅格|图层|数据/.test(`${failed.error || ''}${failed.summary}`)) {
      push({ type: 'action', label: '先加载示例数据', text: '加载示例数据，然后重跑刚才的操作' });
    }
    push(suggestionAttachment(suggestion));
    return out;
  }

  if (ok.length) {
    const outputs = ok.flatMap((r) => r.outputs ?? []);
    if (outputs.length) {
      const last = ok[ok.length - 1];
      push({
        type: 'result',
        label: '查看结果图层',
        actionId: last.action,
        layerIds: outputs.map((o) => o.id),
        panel: ACTION_META[last.action]?.panel,
      });
    }
    // 有模型建议时优先用建议，否则给一个确定性的「换个参数再来一次」
    const suggested = suggestionAttachment(suggestion);
    if (suggested) {
      push(suggested);
    } else if (plan.steps.length === 1) {
      push(rerunAttachment(plan, results));
    }
    return out;
  }

  // 缺图层时，给一个能直接补齐数据入口，比纯指南更解决问题
  if (plan.intentKind === 'clarify' && plan.missingSlots?.includes('targetLayer')) {
    push({ type: 'action', label: '加载示例数据', text: '加载示例数据' });
  }

  // 没有执行：指南类给 1 个深链；澄清只在确实相关时给
  if (plan.intentKind === 'guide' || plan.intentKind === 'clarify') {
    const link = plan.guideLinks?.[0];
    if (link && plan.guideLinks.some((l) => GUIDE_CHAPTERS.some((c) => c.id === l.chapterId))) {
      push({ type: 'guide', label: `📖 ${link.label}`, chapterId: link.chapterId });
    }
  }
  push(suggestionAttachment(suggestion));
  return out;
}
