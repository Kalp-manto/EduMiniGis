import { matchLayerName, normalizeIntentText } from '../../assistant/intentEngine';
import { CHAIN_TEMPLATES } from '../chains';
import type { ChainTemplate, SlotKind } from '../types';
import type {
  AudienceKind,
  ChainCandidate,
  ChainClarification,
  ChainClarificationOption,
  DeliverableKind,
  PurposeIntent,
  PurposeParseResult,
} from './types';

/**
 * 目的层规则引擎（P1-1）
 *
 * 设计要点：
 * - 纯函数、无副作用、可离线测试；
 * - 只做「目的 / 受众 / 约束 / 对象」抽取，不生成图层名与参数值；
 * - 命中链用 `ChainTemplate.intentTags` 打分，排序后给出候选；
 * - 目的不明时只问 1 个问题并给 2–3 条候选链，绝不直接跑链。
 */

interface Rule<T> {
  value: T;
  label: string;
  re: RegExp;
}

const DELIVERABLE_RULES: Array<Rule<DeliverableKind>> = [
  { value: 'teaching-demo', label: '教学演示', re: /教学|课堂|学生|讲课|演示|作业|入门|新手|示例/ },
  { value: 'map', label: '出图/专题图', re: /出图|制图|专题图|地图|打印|布局|挂图|配图|海报|图件/ },
  { value: 'report', label: '报告/汇总', re: /报告|汇报|汇总|说明|成果|统计表|表格|台账/ },
  { value: 'data', label: '数据成果', re: /数据|图层|导出|矢量|栅格|给我一份|成果包|shp|geojson/ },
  { value: 'conclusion', label: '结论/评估', re: /分析|评估|判断|是否|怎么样|结论|评价|诊断|能不能/ },
];

const AUDIENCE_RULES: Array<Rule<AudienceKind>> = [
  { value: 'teaching', label: '教学', re: /教学|课堂|学生|讲课|演示|作业|入门|新手/ },
  { value: 'research', label: '科研', re: /科研|研究|论文|学术|精度|率定|不确定性|实验|导师/ },
  { value: 'planning', label: '规划', re: /规划|选址|审批|工程|设计|决策|国土|管控|管理|汇报给/ },
];

const HAZARD_RULES: Array<Rule<string>> = [
  { value: 'flood', label: '洪水/内涝', re: /洪水|淹没|内涝|水深|水位|暴雨|汛期|河道|防洪/ },
  { value: 'landslide', label: '滑坡/地质灾害', re: /滑坡|崩塌|地质灾害|泥石流|易发性/ },
  { value: 'erosion', label: '水土流失', re: /水土流失|土壤侵蚀|侵蚀/ },
];

const PHENOMENON_RULES: Array<Rule<string>> = [
  { value: 'terrain', label: '地形', re: /地形|高程|坡度|坡向|起伏|等高线|剖面|地势|陡坡|太陡|dem/i },
  { value: 'hydrology', label: '水文', re: /水文|河网|流域|汇水|流向|汇流|填洼|子流域/ },
  { value: 'rainfall', label: '降雨', re: /降雨|雨量|降水|插值|等值线/ },
  { value: 'vegetation', label: '植被/适宜性', re: /植被|适宜性|山核桃|生态|ndvi|物种/ },
  { value: 'landuse', label: '土地利用', re: /土地利用|地类|用地|覆被/ },
  { value: 'mapping', label: '制图', re: /制图|专题图|出图|标注|符号|图例|排版/ },
];

const CONSTRAINT_RULES = {
  ownData: /我(自己|们)的?数据|自有数据|用我的数据|用自己的数据|用自己的图/,
  noSample: /不要示例|不用示例|别用示例|不能用示例|不能使用示例|没有示例|禁止示例|别拿示例/,
  quick: /快速|粗略|先看看|粗一点|大致|简单看|先跑一遍/,
  high: /高精度|精细|精确|尽量准|科研级|严谨/,
  local: /本地|场地|小范围|地块|单点|这个坡/,
  regional: /区域|流域|全省|全市|大范围|宏观|整片/,
  timeWindow: /(\d{4}\s*年|近\s*\d+\s*年|近\s*\d+\s*个月|汛期|雨季|枯季|夏季|冬季|丰水期)/,
};

const SLOT_LABEL: Record<SlotKind, string> = {
  dem: 'DEM 高程数据',
  'raster-continuous': '连续值栅格',
  'raster-categorical': '类别栅格（带分类码值）',
  'vector-point': '点图层',
  'vector-line': '线图层',
  'vector-polygon': '面图层',
  'vector-any': '矢量图层',
  table: '统计表',
  layout: '布局工程',
};

export interface PurposeRuleContext {
  layerNames?: string[];
  hasDem?: boolean;
  hasLanduse?: boolean;
  hasVectorLine?: boolean;
}

const firstMatch = <T>(text: string, rules: Array<Rule<T>>): Rule<T> | undefined =>
  rules.find((r) => r.re.test(text));

/** 从链模板推导「这条链需要什么数据」 */
function requiresOf(template: ChainTemplate): string[] {
  const kinds = new Set<SlotKind>();
  for (const step of template.steps) {
    for (const req of Object.values(step.inputs)) {
      if (req.required) kinds.add(req.kind);
    }
  }
  return [...kinds].map((k) => SLOT_LABEL[k]);
}

function availabilityOf(kind: SlotKind, ctx: PurposeRuleContext): boolean | undefined {
  switch (kind) {
    case 'dem':
      return ctx.hasDem;
    case 'vector-line':
      return ctx.hasVectorLine;
    case 'raster-categorical':
      return ctx.hasLanduse;
    default:
      return undefined;
  }
}

/** 单条链的关键词得分（0–1） */
function scoreChain(
  template: ChainTemplate,
  text: string,
  intent: PurposeIntent
): { score: number; reasons: string[] } {
  let raw = 0;
  const reasons: string[] = [];
  for (const tag of template.intentTags ?? []) {
    if (!text.includes(tag.toLowerCase())) continue;
    raw += tag.length >= 4 ? 2 : 1.5;
    reasons.push(`关键词「${tag}」`);
  }
  if (intent.target?.hazard === 'flood' && template.id === 'flood-risk') {
    raw += 3;
    reasons.push('对象：洪水/淹没');
  }
  if (intent.target?.phenomenon === 'terrain' && template.id !== 'flood-risk') {
    raw += 0.8;
  }
  if (intent.deliverable === 'map' && template.id === 'contour-map') {
    raw += 1.5;
    reasons.push('产出物：专题图');
  }
  if (intent.deliverable === 'report' && template.id === 'flood-risk') {
    raw += 0.8;
  }
  if (intent.audience === 'teaching' && template.id !== 'flood-risk') {
    raw += 0.4;
  }
  return { score: Math.min(1, raw / 6), reasons };
}

function candidatesOf(intent: PurposeIntent, text: string, templates: ChainTemplate[]): ChainCandidate[] {
  return templates
    .map((template) => {
      const { score, reasons } = scoreChain(template, text, intent);
      return {
        chainId: template.id,
        title: template.title,
        goal: template.goal,
        stepCount: template.steps.length,
        score: Math.round(score * 100) / 100,
        reasons,
        requires: requiresOf(template),
        audience: template.audience,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function buildClarification(
  intent: PurposeIntent,
  candidates: ChainCandidate[],
  hits: string[],
  ctx: PurposeRuleContext,
  templates: ChainTemplate[]
): ChainClarification | undefined {
  const top = candidates[0];
  const second = candidates[1];
  const hasTargetSignal = hits.some((h) => h.startsWith('对象：') || h.startsWith('产出物：') || h.startsWith('受众：'));
  const closeCall = !!top && !!second && top.score - second.score < 0.08;

  if (!top || top.score < 0.4 || (!hasTargetSignal && closeCall)) {
    const options: ChainClarificationOption[] = candidates.slice(0, 3).map((c) => ({
      label: c.title,
      hint: `${c.stepCount} 步 · 需要：${c.requires.slice(0, 2).join('、') || '无特殊数据'}`,
      chainId: c.chainId,
    }));
    return {
      question: '你更想先解决哪一类问题？我只问这一个问题，选一个我就给出具体步骤（不会直接运行）。',
      options,
    };
  }

  // 目的清楚但缺关键数据：先问数据，再问参数
  const topTemplate = templates.find((t) => t.id === top.chainId);
  const missingKinds: SlotKind[] = [];
  if (topTemplate) {
    for (const step of topTemplate.steps) {
      for (const req of Object.values(step.inputs)) {
        if (!req.required) continue;
        const available = availabilityOf(req.kind, ctx);
        if (available === false && !missingKinds.includes(req.kind)) missingKinds.push(req.kind);
      }
    }
  }
  if (missingKinds.includes('dem')) {
    return {
      question: '你手上有 DEM 高程数据吗？这一步是整条链的唯一高程来源，没有它后面的步骤都无法执行。',
      options: [
        { label: '我有 DEM，直接继续', hint: '在数据槽里选已有 DEM 或导入', chainId: top.chainId },
        { label: '先用示例数据演示', hint: '只作方法演示，不能当作你的真实数据', chainId: top.chainId, useSample: true },
      ],
    };
  }
  if (missingKinds.includes('raster-categorical')) {
    return {
      question: '你手上有土地利用类别栅格吗？风险区划需要它；没有的话只能给淹没范围与深度。',
      options: [
        { label: '有土地利用数据', hint: '继续完整链（含风险区划）', chainId: top.chainId },
        { label: '没有，降级为只看淹没', hint: '移除风险区划步骤，结论降级', chainId: top.chainId },
      ],
    };
  }
  return undefined;
}

/** 规则层解析入口 */
export function parsePurposeIntent(
  raw: string,
  ctx: PurposeRuleContext = {},
  templates: ChainTemplate[] = CHAIN_TEMPLATES
): PurposeParseResult {
  const text = normalizeIntentText(raw);
  const hits: string[] = [];

  const deliverableRule = firstMatch(text, DELIVERABLE_RULES);
  const audienceRule = firstMatch(text, AUDIENCE_RULES);
  const hazardRule = firstMatch(text, HAZARD_RULES);
  const phenomenonRule = firstMatch(text, PHENOMENON_RULES);

  const deliverable: DeliverableKind = deliverableRule?.value ?? 'conclusion';
  if (deliverableRule) {
    hits.push(`产出物：${deliverableRule.label}`);
  }
  if (audienceRule) hits.push(`受众：${audienceRule.label}`);
  if (hazardRule) hits.push(`对象：${hazardRule.label}`);
  if (phenomenonRule) hits.push(`对象：${phenomenonRule.label}`);

  const constraints: PurposeIntent['constraints'] = {};
  if (CONSTRAINT_RULES.ownData.test(text)) {
    constraints.mustUseOwnData = true;
    hits.push('约束：只用自己的数据');
  }
  if (CONSTRAINT_RULES.noSample.test(text)) {
    constraints.noSampleData = true;
    constraints.mustUseOwnData = constraints.mustUseOwnData ?? true;
    hits.push('约束：不使用示例数据');
  }
  if (CONSTRAINT_RULES.quick.test(text)) {
    constraints.accuracy = 'quick';
    hits.push('约束：快速/粗略');
  } else if (CONSTRAINT_RULES.high.test(text)) {
    constraints.accuracy = 'high';
    hits.push('约束：高精度');
  }
  if (CONSTRAINT_RULES.local.test(text)) constraints.scale = 'local';
  else if (CONSTRAINT_RULES.regional.test(text)) constraints.scale = 'regional';
  const timeMatch = text.match(CONSTRAINT_RULES.timeWindow);
  if (timeMatch) constraints.timeWindow = timeMatch[0];

  const region = ctx.layerNames?.length ? matchLayerName(text, ctx.layerNames) : undefined;
  if (region) hits.push(`对象：区域「${region}」`);

  const target: PurposeIntent['target'] = {};
  if (region) target.region = region;
  if (hazardRule) target.hazard = hazardRule.value;
  if (phenomenonRule) target.phenomenon = phenomenonRule.value;
  if (phenomenonRule?.value === 'landuse' || /土地利用|地类/.test(text)) target.landuse = '土地利用';

  let confidence = 0.3;
  if (hazardRule) confidence += 0.2;
  if (phenomenonRule) confidence += 0.12;
  if (deliverableRule) confidence += 0.15;
  if (audienceRule) confidence += 0.1;
  if (Object.keys(constraints).length > 0) confidence += 0.08;
  if (region) confidence += 0.05;
  if (raw.length <= 4) confidence -= 0.2;
  confidence = Math.max(0.05, Math.min(0.95, Math.round(confidence * 100) / 100));

  const intent: PurposeIntent = {
    goal: raw.trim().slice(0, 120) || '（未描述目标）',
    deliverable,
    target: Object.keys(target).length ? target : undefined,
    audience: audienceRule?.value,
    constraints,
    confidence,
    missing: [],
  };

  const candidates = candidatesOf(intent, text, templates);

  // 候选链需要但项目里没有的关键数据 → 记入 missing，供澄清使用
  const topTemplate = templates.find((t) => t.id === candidates[0]?.chainId);
  if (topTemplate) {
    for (const step of topTemplate.steps) {
      for (const req of Object.values(step.inputs)) {
        if (!req.required) continue;
        if (availabilityOf(req.kind, ctx) === false && !intent.missing.includes(req.kind)) {
          intent.missing.push(req.kind);
        }
      }
    }
  }

  const clarify = buildClarification(intent, candidates, hits, ctx, templates);
  return { intent, hits, candidates, clarify };
}

/** 供界面/助手展示的候选链文本（最多 3 条） */
export function describeCandidates(candidates: ChainCandidate[], limit = 3): string[] {
  return candidates.slice(0, limit).map((c, i) => {
    const pct = Math.round(c.score * 100);
    const requires = c.requires.length ? `需要：${c.requires.slice(0, 3).join('、')}` : '无特殊数据要求';
    return `${i + 1}. 《${c.title}》${pct >= 40 ? `（匹配 ${pct}%）` : ''}：${c.goal}；${c.stepCount} 步，${requires}`;
  });
}

/** 判断是否值得走「推荐任务链」（避免抢走已有单步动作） */
export function shouldRecommendChain(text: string): boolean {
  const t = normalizeIntentText(text);
  if (!t) return false;
  // 明确的单步指令交给既有意图引擎
  if (/^(生成|计算|加载|载入|打开|切换|导出|导入|清空|重置|显示|隐藏|定位|缓冲|插值)/.test(t)) return false;
  if (/^(把|将).*(渲染|加载|打开|隐藏|显示)/.test(t)) return false;
  if (/任务链|分析链|一条链|流程|步骤|怎么分析|如何分析|帮我分析|分析一下|做个分析|走一遍/.test(t)) return true;
  if (/(制图|专题图|出图|报告|评估|风险|适宜性|淹没)/.test(t) && /(做|要|想要|帮我|需要|怎么|如何|能不能)/.test(t)) {
    return true;
  }
  return false;
}
