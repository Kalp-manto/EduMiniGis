/**
 * 本地兜底意图引擎
 *
 * 设计原则：
 * - 纯本地、零依赖 LLM：关键词 + 正则 + 槽位解析，离线也能完整识别常用 GIS 操作。
 * - 多步骤：扫描全文动作命中区间，按出现顺序去重后依次执行。
 * - 不确定就明确回复：不猜测、不执行。
 * - LLM 结果必须经过白名单校验才能进入执行器。
 */
import type {
  AssistantActionId,
  AssistantPlan,
  AssistantSlots,
  AssistantStep,
  GuideLink,
  IntentContext,
  StepStatus,
} from './types';
import { SLOT_KEYS } from './types';
import {
  ACTION_META,
  ACTION_PRIORITY,
  ANALYSIS_TOOL_IDS,
  BASEMAP_IDS,
  HYDRO_TOOL_IDS,
  guideChapterForText,
  guideLinkForChapter,
} from './actionCatalog';
import { GUIDE_CHAPTERS } from '../guide/guideData';
import { matchPlaybook } from './playbooks/catalog';
import type { RightPanel } from '../components/AppTypes';
import type { HydroToolId } from '../utils/hydro/hydroManager';

interface Candidate {
  action: AssistantActionId;
  start: number;
  end: number;
}

const GUIDE_ASK_RE = /(怎么|如何|怎样|在哪|哪里|入口|步骤|教程|指南|教我|帮我找|怎么用)/;
const CONCEPT_RE = /(什么是|是什么|啥是|原理|为什么|区别|算法|讲讲|介绍|含义|怎么理解|作用|用途)/;
const ACTION_VERB_RE = /(加载|载入|导入|切换|切到|打开|生成|渲染|执行|做|运行|定位|隐藏|显示|关闭|清空|重置|应用|计算|分析)/;

const KNOWN_UNSUPPORTED: Array<{ re: RegExp; label: string; where: string; guide: string }> = [
  { re: /克里金|kriging|泛克里金/, label: '克里金插值', where: 'P1 计划中的专业插值面板', guide: 'precip-raster' },
  { re: /网络分析|最短路径|路径规划|服务区分析/, label: '网络分析', where: 'P2 计划中的网络分析工具', guide: 'tools' },
  { re: /栅格计算器|表达式|map algebra/, label: '栅格计算器', where: '「栅格分析」面板的加权叠加/重分类', guide: 'precip-raster' },
  { re: /论文|写报告|报告生成/, label: '报告生成', where: '「诊断数据」面板的导出数据报告', guide: 'score' },
];

const CAPABILITY_REPLY =
  '我没能把这句转换成可执行操作。当前可自动完成：加载示例数据、切换底图、图层显隐、坐标/区域定位、DEM 渲染、等高线、坡度坡向、水文链路、栅格分级/掩膜、专业缓冲区、矢量叠加/裁剪、栅格按面裁剪、IDW 插值、TIN 三角网、动态投影、山核桃适宜性、打开布局/情景/分析面板/指南章节。你可以换一种说法，或点击下方指南。';

/** 全角转半角 + 小写；保留原文用于展示 */
export function normalizeIntentText(raw: string): string {
  return raw
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .trim();
}

function chapterReply(chapterId: string): { reply: string; links: GuideLink[] } {
  const idx = Math.max(0, GUIDE_CHAPTERS.findIndex((c) => c.id === chapterId));
  const chapter = GUIDE_CHAPTERS[idx] ?? GUIDE_CHAPTERS[0];
  const steps = chapter.steps
    .slice(0, 3)
    .map((s, i) => `${i + 1}. ${s.title}`)
    .join('\n');
  const link = guideLinkForChapter(chapter.id);
  return {
    reply: `${chapter.icon} ${chapter.title}\n${chapter.summary}\n主要步骤：\n${steps}\n点击下方按钮查看完整图文。`,
    links: link ? [link] : [],
  };
}

function capabilityPlan(raw: string): AssistantPlan {
  return {
    steps: [],
    rawText: raw,
    source: 'local',
    confidence: 'low',
    intentKind: 'unknown',
    clarifyText:
      '这句我还没对上具体操作。可以告诉我目标，比如「给调查区做 500 米缓冲」「生成 200 米等高线」「跑一遍水文」；想先看步骤也可以直接问某个工具怎么用。',
    guideLinks: [guideLinkForChapter('overview'), guideLinkForChapter('tools')].filter(
      (x): x is GuideLink => !!x,
    ),
  };
}

function unsupportedPlan(raw: string, item: (typeof KNOWN_UNSUPPORTED)[number]): AssistantPlan {
  return {
    steps: [],
    rawText: raw,
    source: 'local',
    confidence: 'high',
    reply: `暂不支持自动执行「${item.label}」。你可以在${item.where}中手动完成；下方指南有入口与操作步骤。`,
    guideLinks: [guideLinkForChapter(item.guide), guideLinkForChapter('tools')].filter(
      (x): x is GuideLink => !!x,
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* 动作扫描                                                                   */
/* -------------------------------------------------------------------------- */

function collectCandidates(text: string): Candidate[] {
  const out: Candidate[] = [];
  for (const action of ACTION_PRIORITY) {
    const meta = ACTION_META[action];
    for (const kw of meta.keywords) {
      if (!kw) continue;
      let from = 0;
      while (from <= text.length) {
        const idx = text.indexOf(kw, from);
        if (idx < 0) break;
        out.push({ action, start: idx, end: idx + kw.length });
        from = idx + 1;
      }
    }
    for (const p of meta.patterns ?? []) {
      let re: RegExp;
      try {
        re = new RegExp(p, 'gi');
      } catch {
        continue;
      }
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (!m[0]) {
          re.lastIndex += 1;
          continue;
        }
        out.push({ action, start: m.index, end: m.index + m[0].length });
      }
    }
  }
  return out;
}

/** 同一位置等长时按动作优先级排序 */
function priorityOf(action: AssistantActionId): number {
  const i = ACTION_PRIORITY.indexOf(action);
  return i < 0 ? 999 : i;
}

const CHAIN_ACTIONS: AssistantActionId[] = ['open-chain', 'chain-config', 'chain-bind', 'run-chain'];

/**
 * 「…链」是任务链名称的一部分（如「等高线制图链」「洪水风险任务链」）。
 * 链名里出现的工具词（制图/等高线/…）不应再被识别成独立动作。
 */
const CHAIN_NAME_RE = /[\u4e00-\u9fa5a-z0-9_-]{1,12}链/g;

function chainNameSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const re = new RegExp(CHAIN_NAME_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) spans.push({ start: m.index, end: m.index + m[0].length });
  return spans;
}

function resolveCandidates(text: string): Candidate[] {
  const chainSpans = chainNameSpans(text);
  const raw = collectCandidates(text)
    .filter(
      (c) =>
        !(
          !CHAIN_ACTIONS.includes(c.action) &&
          chainSpans.some((s) => c.start >= s.start && c.end <= s.end)
        ),
    )
    .sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const la = a.end - a.start;
    const lb = b.end - b.start;
    if (la !== lb) return lb - la;
    return priorityOf(a.action) - priorityOf(b.action);
  });

  const accepted: Candidate[] = [];
  for (const c of raw) {
    const last = accepted[accepted.length - 1];
    if (last && c.start < last.end) {
      if (c.action === last.action) {
        last.end = Math.max(last.end, c.end);
      }
      continue;
    }
    if (last && c.action === last.action && c.start - last.end <= 4) {
      last.end = Math.max(last.end, c.end);
      continue;
    }
    accepted.push({ ...c });
  }

  // 「显示/隐藏/关闭/打开 + 图层名词」不应再触发分析动作（如「隐藏等高线」只做显隐）
  const cue = /(显示|隐藏|打开|关闭|关掉|展示)([^,，。；;]{0,10})(等高线|坡度|坡向|高程|dem|栅格|土地利用|图层)/i.exec(
    text,
  );
  const dropInCue: AssistantActionId[] = [
    'generate-contours',
    'slope-aspect',
    'render-dem',
    'raster-classify',
    'raster-mask',
    'plant-suitability',
  ];
  const filtered = cue
    ? accepted.filter(
        (c) =>
          !(
            c.start > cue.index &&
            c.start < cue.index + cue[0].length &&
            dropInCue.includes(c.action)
          ),
      )
    : accepted;

  // 「打开布局/情景/指南/分析面板」里的“打开”是面板动作，不应同时触发图层显隐
  const panelCue = /(?:显示|隐藏|打开|关闭|关掉|展示)[^,，。；;]{0,4}(?:布局|情景|案例|指南|分析面板|空间分析)/.exec(
    text,
  );
  const finalFiltered = panelCue
    ? filtered.filter(
        (c) =>
          !(
            c.action === 'toggle-layer' &&
            c.start >= panelCue.index &&
            c.start < panelCue.index + panelCue[0].length
          ),
      )
    : filtered;

  return finalFiltered.sort((a, b) => a.start - b.start);
}

/* -------------------------------------------------------------------------- */
/* 槽位解析                                                                   */
/* -------------------------------------------------------------------------- */

function stripFillers(s: string): string {
  // 只清理首尾的口语填充词，避免把图层名内部的“用/以”等字误删（如“土地利用”）
  return s
    .replace(/^(?:请|帮我|帮忙|把|将|对|用|以|给|在|从|去)\s*/g, '')
    .replace(/\s*(?:一下|这个|那个|这片|这块)\s*$/g, '')
    .replace(/[，,。；;、!?！？]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDatasetIds(seg: string): string[] {
  const t = seg.toLowerCase();
  const ids: string[] = [];
  const push = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  if (/dem\s*高程示例|高程示例|dem示例/.test(t)) push('dem-example');
  else if (/天目山/.test(t) && /dem|高程|地形/.test(t)) push('dem-hangzhou-tianmu');
  else if (/dem|高程|地形数据|数字高程/.test(t)) push('dem-hangzhou-tianmu');
  if (/土地利用|土地覆盖|地表覆盖/.test(t)) push('tianmu-landuse-2020');
  if (/土壤质地/.test(t)) push('tianmu-soil-texture-sim');
  else if (/土壤类型|土壤/.test(t)) push('tianmu-soil-type-real');
  if (/边界|调查区|研究区/.test(t)) push('tianmu-study-area');
  if (/降水|雨量/.test(t)) push('precip-stations');
  if (/城市点|城市/.test(t)) push('cities-points');
  if (/河流|水系/.test(t)) push('rivers-lines');

  if (!ids.length) {
    return ['tianmu-study-area', 'dem-hangzhou-tianmu', 'tianmu-landuse-2020'];
  }
  return ids;
}

export function parseBasemap(seg: string): string | undefined {
  const t = seg.toLowerCase();
  if (/关闭底图|无底图|不要底图|去掉底图/.test(t)) return 'none';
  if (/蓝色弹珠.*自然色|自然色.*蓝色弹珠|blue.?marble(?!.*relief)/.test(t)) return 'nasa-blue-marble';
  if (/蓝色弹珠.*晕渲/.test(t)) return 'nasa-blue-marble-relief';
  if (/山体阴影|hillshade/.test(t)) return 'esri-hillshade';
  if (/地形底图|地形图|地形晕渲|晕渲|relief|topo/.test(t)) return 'esri-shaded-relief';
  if (/道路|街道|street|road/.test(t)) return 'esri-roads';
  if (/卫星|影像|卫片|航拍|imagery/.test(t)) return 'esri-imagery';
  return undefined;
}

function parseLayerName(seg: string, action: AssistantActionId): string | undefined {
  let s = seg;
  if (action === 'toggle-layer') {
    s = s.replace(/显示|隐藏|打开|关闭|关掉|展示/g, ' ');
    s = s.replace(/图层|层/g, ' ');
  } else if (action === 'raster-classify') {
    s = s
      .replace(/分成?|分为|重分类|分级|分类|分档|分等/g, ' ')
      .replace(/\d+\s*(类|级|档)/g, ' ');
  } else if (action === 'raster-mask') {
    // 只有「把/对/将 X …掩膜」才把 X 当目标图层；「用土地利用掩膜…」中的土地利用是掩膜源
    const m = /(?:把|将|对)\s*([^，,。；;]{1,14}?)\s*(?:用|以|做|进行|来)?[^，,。；;]{0,8}掩膜/.exec(seg);
    return m ? stripFillers(m[1]) : undefined;
  }
  const name = stripFillers(s);
  return name || undefined;
}

interface LatLngSlot {
  lat: number;
  lng: number;
  zoom: number;
  regionName?: string;
}

const NAMED_REGIONS: Array<{ re: RegExp; name: string; lat: number; lng: number; zoom: number }> = [
  { re: /天目山/, name: '天目山', lat: 30.37, lng: 119.54, zoom: 11 },
  { re: /临安/, name: '临安', lat: 30.23, lng: 119.72, zoom: 11 },
  { re: /杭州/, name: '杭州', lat: 30.27, lng: 120.15, zoom: 12 },
  { re: /浙江/, name: '浙江', lat: 29.1, lng: 120.0, zoom: 7 },
  { re: /北京/, name: '北京', lat: 39.909, lng: 116.397, zoom: 10 },
  { re: /中国|全国/, name: '全国', lat: 35, lng: 105, zoom: 4 },
];

export function parseLocation(seg: string): LatLngSlot | null {
  const labeledLng = /(?:经度|东经|lng)\s*[:：]?\s*(-?\d+(?:\.\d+)?)/i.exec(seg);
  const labeledLat = /(?:纬度|北纬|lat)\s*[:：]?\s*(-?\d+(?:\.\d+)?)/i.exec(seg);
  if (labeledLng && labeledLat) {
    const lng = Number(labeledLng[1]);
    const lat = Number(labeledLat[1]);
    if (validLatLng(lat, lng)) return { lat, lng, zoom: 12 };
  }

  const pair = /(-?\d{1,3}(?:\.\d+)?)\s*[,，]\s*(-?\d{1,3}(?:\.\d+)?)/.exec(seg);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    let lat: number;
    let lng: number;
    if (labeledLng) {
      lng = Number(labeledLng[1]);
      lat = Math.abs(a - lng) < 1e-9 ? b : a;
    } else if (labeledLat) {
      lat = Number(labeledLat[1]);
      lng = Math.abs(a - lat) < 1e-9 ? b : a;
    } else if (a > 90) {
      lng = a;
      lat = b;
    } else if (a >= 73 && a <= 136 && b >= 3 && b <= 54) {
      lng = a;
      lat = b;
    } else {
      lat = a;
      lng = b;
    }
    if (validLatLng(lat, lng)) return { lat, lng, zoom: 12 };
  }

  for (const r of NAMED_REGIONS) {
    if (r.re.test(seg)) return { lat: r.lat, lng: r.lng, zoom: r.zoom, regionName: r.name };
  }
  return null;
}

function validLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function parseContourInterval(seg: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)\s*(?:m|米|公尺)/i.exec(seg);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

function parseClassCount(seg: string): number | undefined {
  const patterns = [
    /分成?\s*(\d+)\s*(?:类|级|档)/,
    /分\s*(\d+)\s*(?:类|级|档)/,
    /(\d+)\s*(?:类|级|档)/,
  ];
  for (const re of patterns) {
    const m = re.exec(seg);
    if (m) {
      const v = Number(m[1]);
      if (v >= 2 && v <= 12) return v;
      return Math.min(12, Math.max(2, v));
    }
  }
  return undefined;
}

const HYDRO_KEYWORDS: Array<{ re: RegExp; tool: HydroToolId }> = [
  { re: /填洼|填平|洼地/, tool: 'fill' },
  { re: /流向|d8/, tool: 'flowdir' },
  { re: /流量|汇流|汇流累计/, tool: 'flowacc' },
  { re: /河网提取|提取河网|河网|水系提取|提取水系/, tool: 'stream' },
  { re: /集水区|流域|汇水区|盆域/, tool: 'watershed' },
  { re: /矢量化|矢量河网|河网矢量/, tool: 'stream2feature' },
];

const HYDRO_ORDER: HydroToolId[] = ['fill', 'flowdir', 'flowacc', 'stream', 'watershed', 'stream2feature'];

function parseHydro(seg: string): { tools: HydroToolId[]; threshold?: number } {
  const t = seg.toLowerCase();
  const hits = HYDRO_KEYWORDS.filter((h) => h.re.test(t)).map((h) => h.tool);
  const fullChain = /全链路|整套|全流程|水文分析|水文/.test(t);
  let tools: HydroToolId[];
  if (fullChain || !hits.length) {
    tools = HYDRO_ORDER.slice(0, 5);
    if (/矢量化|矢量河网/.test(t)) tools.push('stream2feature');
  } else {
    tools = HYDRO_ORDER.filter((id) => hits.includes(id));
  }
  const m = /阈值\s*[:：]?\s*(\d+)/.exec(seg);
  const threshold = m ? Number(m[1]) : undefined;
  return { tools, threshold: Number.isFinite(threshold) ? threshold : undefined };
}

function parseCaseSlug(seg: string): string | undefined {
  const t = seg.toLowerCase();
  if (/山核桃|种植调查/.test(t)) return 'tianmu-hickory';
  if (/测绘|等高线|天目山/.test(t)) return 'tianmu-dem-contour';
  return undefined;
}

function parseAnalysisTool(seg: string): RightPanel | undefined {
  const t = seg.toLowerCase();
  if (/属性表/.test(t)) return 'attributes';
  if (/符号/.test(t)) return 'symbol';
  if (/植物/.test(t)) return 'plant';
  if (/灾害|洪水|滑坡|地质/.test(t)) return 'disaster';
  if (/投影与变换|配准|投影校验|重投影|坐标系变换/.test(t)) return 'transform';
  if (/水文/.test(t)) return 'hydrology';
  if (/栅格/.test(t)) return 'raster';
  if (/降水/.test(t)) return 'precipitation';
  if (/坡度|坡向|地形/.test(t)) return 'terrain';
  if (/dem|高程/.test(t)) return 'dem';
  if (/空间分析|分析工具/.test(t)) return 'analysis';
  return undefined;
}

/** 缓冲距离（米）：支持 500米 / 500m / 5公里 / 5km；无单位默认按米 */
function parseBufferDistance(seg: string): number | undefined {
  if (/半\s*(?:公里|千米|km)/i.test(seg)) return 500;
  const km = /(\d+(?:\.\d+)?)\s*(?:公里|千米|km)/i.exec(seg);
  if (km) return Number(km[1]) * 1000;
  const m = /(\d+(?:\.\d+)?)\s*(?:米|m|公尺)/i.exec(seg);
  if (m) return Number(m[1]);
  // “500的缓冲”这类口语
  const bare = /(?:缓冲|buffer)[^0-9]{0,6}(\d+(?:\.\d+)?)/i.exec(seg);
  if (bare) return Number(bare[1]);
  return undefined;
}

function parseOverlayOperation(seg: string): 'intersect' | 'union' | 'difference' | 'clip' {
  if (/差集|相减|挖空|difference|减去/.test(seg)) return 'difference';
  if (/并集|合并|union/.test(seg)) return 'union';
  if (/裁剪|clip|按面/.test(seg)) return 'clip';
  return 'intersect';
}

/** 解析“用/以/按 B 裁剪/求交 A”中的参照图层名 B */
function parseOtherLayerName(seg: string): string | undefined {
  const m = /(?:用|以|按|和|与)\s*([^，,。；;]{1,16}?)\s*(?:裁剪|求交|相交|并集|差集|相减|叠加|掩膜|做)/.exec(seg);
  return m ? stripFillers(m[1]) : undefined;
}

function parseNumericSlot(seg: string, re: RegExp): number | undefined {
  const m = re.exec(seg);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : undefined;
}

/* ---------------- 新增动作的槽位解析 ---------------- */

const SYMBOL_KIND_RULES: Array<{ re: RegExp; kind: string }> = [
  { re: /分级色彩/, kind: 'graduated' },
  { re: /分级符号/, kind: 'graduatedSymbol' },
  { re: /比例符号/, kind: 'proportional' },
  { re: /点密度/, kind: 'dotDensity' },
  { re: /图标符号/, kind: 'chart' },
  { re: /组合符号/, kind: 'composite' },
  { re: /唯一值|唯一/, kind: 'categorized' },
  { re: /单一符号|单一/, kind: 'single' },
];

function parseSymbolKind(seg: string): string | undefined {
  for (const r of SYMBOL_KIND_RULES) {
    if (r.re.test(seg)) return r.kind;
  }
  return undefined;
}

const SYMBOL_RAMP_RULES: Array<{ re: RegExp; ramp: string }> = [
  { re: /viridis/, ramp: 'viridis' },
  { re: /plasma/, ramp: 'plasma' },
  { re: /rainbow/, ramp: 'rainbow' },
  { re: /spectral/, ramp: 'spectral' },
  { re: /grayscale|灰度/, ramp: 'grayscale' },
  { re: /blues|蓝色系/, ramp: 'blues' },
  { re: /greens|绿色系/, ramp: 'greens' },
  { re: /oranges|橙色系/, ramp: 'oranges' },
  { re: /purples|紫色系/, ramp: 'purples' },
  { re: /heat|热力/, ramp: 'heat' },
  { re: /redgreen|红绿/, ramp: 'redgreen' },
  { re: /earth|大地色/, ramp: 'earth' },
  { re: /terrain|地形色带|地形色/, ramp: 'terrain' },
];

function parseSymbolRamp(seg: string): string | undefined {
  for (const r of SYMBOL_RAMP_RULES) {
    if (r.re.test(seg)) return r.ramp;
  }
  return undefined;
}

function parseSymbolColor(seg: string): string | undefined {
  const m = /#[0-9a-f]{6}\b/.exec(seg);
  return m ? m[0] : undefined;
}

function parseSymbolClasses(seg: string): number | undefined {
  const v = parseClassCount(seg);
  return v === undefined ? undefined : Math.min(12, Math.max(2, v));
}

/** 字段名：elevation / elevation 字段 / 字段用高程 */
function parseFieldName(seg: string): string | undefined {
  const labeled = /字段\s*(?:用|为|是|取|按|:|：)?\s*([a-z_][a-z0-9_]*|[\u4e00-\u9fa5]{2,10})/i.exec(seg);
  if (labeled) return stripFillers(labeled[1]);
  const trailing = /([a-z_][a-z0-9_]*)\s*字段/i.exec(seg);
  if (trailing) return trailing[1];
  return undefined;
}

/** 符号化目标图层：「把等高线的符号设为…」→ 等高线；只有泛称「图层」时视为未指定 */
function parseSymbolLayerName(seg: string): string | undefined {
  const m = /(?:把|将|对|给)\s*([^，,。；;]{1,16}?)\s*(?:图层)?\s*的?\s*(?:符号|符号化|设为|设成|改成)/.exec(seg);
  if (!m) return undefined;
  const name = stripFillers(m[1])
    .replace(/图层$/g, '')
    .trim();
  if (!name || name === '图层' || name === '这个' || name === '那个') return undefined;
  return name;
}

/** 重采样/缩放倍率：「放大 2 倍」→2，「缩小 2 倍」→0.5，「重采样 0.5」→0.5 */
function parseRasterFactor(seg: string): number | undefined {
  const m = /(放大|缩小|重采样|采样)\s*(?:到|为|成)?\s*(\d+(?:\.\d+)?)\s*(倍)?/.exec(seg);
  if (!m) return undefined;
  const v = Number(m[2]);
  if (!Number.isFinite(v) || v <= 0) return undefined;
  if (m[1] === '缩小' && m[3]) return Number((1 / v).toFixed(4));
  return v;
}

const HYDRO_SINGLE_RULES: Array<{ re: RegExp; tool: HydroToolId }> = [
  ...HYDRO_KEYWORDS,
  { re: /hand|距河高差/, tool: 'hand' },
  { re: /淹没模拟|淹没|内涝/, tool: 'inundation' },
];

function parseHydroSingle(seg: string): { tool?: HydroToolId; tools?: HydroToolId[] } {
  const hits = HYDRO_SINGLE_RULES.filter((h) => h.re.test(seg)).map((h) => h.tool);
  if (!hits.length) return {};
  return { tool: hits[0], tools: hits.length > 1 ? hits : undefined };
}

/** 任务链：洪水/淹没/风险 → flood-risk；等高线 → contour-map；地形基础 → terrain-basic */
function parseChainId(seg: string): string | undefined {
  if (/洪水|淹没|内涝|风险区划|风险等级/.test(seg)) return 'flood-risk';
  if (/等高线|等高线制图/.test(seg)) return 'contour-map';
  if (/地形基础|地形因子|起伏度/.test(seg)) return 'terrain-basic';
  return undefined;
}

const CHAIN_STEP_RULES: Array<{ re: RegExp; stepId: string; chainId: string }> = [
  { re: /地形底图渲染|底图渲染/, stepId: 'render', chainId: 'contour-map' },
  { re: /生成等高线|等高线/, stepId: 'contour', chainId: 'contour-map' },
  { re: /符号化/, stepId: 'symbolize', chainId: 'contour-map' },
  { re: /标注高程|标注/, stepId: 'label', chainId: 'contour-map' },
  { re: /布局出图|布局/, stepId: 'layout', chainId: 'contour-map' },
  { re: /起伏度/, stepId: 'relief', chainId: 'terrain-basic' },
  { re: /坡向/, stepId: 'aspect', chainId: 'terrain-basic' },
  { re: /坡度/, stepId: 'slope', chainId: 'terrain-basic' },
  { re: /剖面/, stepId: 'profile', chainId: 'terrain-basic' },
  { re: /水文预处理|水文/, stepId: 'hydrology', chainId: 'flood-risk' },
  { re: /hand/i, stepId: 'hand', chainId: 'flood-risk' },
  { re: /淹没模拟/, stepId: 'inundation', chainId: 'flood-risk' },
  { re: /深度分级/, stepId: 'depth-class', chainId: 'flood-risk' },
  { re: /风险区划/, stepId: 'risk-zone', chainId: 'flood-risk' },
  { re: /结果汇总|汇总/, stepId: 'summary', chainId: 'flood-risk' },
];

function parseChainStep(seg: string): { stepId?: string; chainId?: string } {
  for (const r of CHAIN_STEP_RULES) {
    if (r.re.test(seg)) return { stepId: r.stepId, chainId: r.chainId };
  }
  return {};
}

const PARAM_KEY_TABLE: Record<string, string> = {
  等高距: 'interval',
  渲染方式: 'style',
  符号类型: 'mode',
  分类字段: 'field',
  字段: 'field',
  分级方法: 'method',
  方法: 'method',
  色带: 'ramp',
  分级色带: 'ramp',
  颜色: 'color',
  基础颜色: 'color',
  线宽: 'width',
  标注间隔: 'every',
  间隔: 'every',
  字号: 'fontSize',
  注记字号: 'fontSize',
  阈值: 'threshold',
  河网阈值: 'threshold',
  水深: 'd0',
  河槽以上水深: 'd0',
  邻域半径: 'radius',
  半径: 'radius',
  采样点数: 'samples',
  点数: 'samples',
};

function toParamKey(stepId: string | undefined, name: string): string | undefined {
  // 「把等高线这一步的等高距」→ 取最后一段「等高距」
  const cleaned = name
    .replace(/\s+/g, '')
    .replace(/^(?:请|帮我|帮忙|把|将|对|给)/, '');
  const parts = cleaned.split(/的|这一步|步骤/).filter(Boolean);
  const t = parts.length ? parts[parts.length - 1] : cleaned;
  if (stepId === 'depth-class' && /级数|分级级数/.test(t)) return 'levels';
  if (stepId === 'symbolize' && /级数|类数|分级类数/.test(t)) return 'classes';
  if (stepId === 'depth-class' && /方法/.test(t)) return 'method';
  if (/^(?:级数|分级级数)$/.test(t)) return 'levels';
  return PARAM_KEY_TABLE[t];
}

/** 参数名 → 所在步骤（没点步骤名时兜底，如「等高距」→ contour） */
const PARAM_STEP: Record<string, { stepId: string; chainId: string }> = {
  interval: { stepId: 'contour', chainId: 'contour-map' },
  style: { stepId: 'render', chainId: 'contour-map' },
  mode: { stepId: 'symbolize', chainId: 'contour-map' },
  every: { stepId: 'label', chainId: 'contour-map' },
  levels: { stepId: 'depth-class', chainId: 'flood-risk' },
  method: { stepId: 'depth-class', chainId: 'flood-risk' },
  d0: { stepId: 'hand', chainId: 'flood-risk' },
  threshold: { stepId: 'hydrology', chainId: 'flood-risk' },
  radius: { stepId: 'relief', chainId: 'terrain-basic' },
  samples: { stepId: 'profile', chainId: 'terrain-basic' },
};

/** 参数值去掉单位/引号：「20 米」→ 20 */
function normalizeParamValue(v: string): string {
  const t = v.trim().replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '');
  const numUnit = /^(-?\d+(?:\.\d+)?)\s*(?:米|m|公里|千米|km|毫米|mm|度|°|%|级|类)?$/i.exec(t);
  return numUnit ? numUnit[1] : t;
}

/** EPSG:4547 / 4547 投影 → "EPSG:4547" */
function parseEpsg(seg: string): string | undefined {
  const tagged = /epsg\s*[:：]?\s*(\d{4,6})/i.exec(seg);
  if (tagged) return `EPSG:${tagged[1]}`;
  const bare = /(\d{4,6})\s*(?:投影|坐标系)/.exec(seg);
  if (bare) return `EPSG:${bare[1]}`;
  return undefined;
}

const NODE_TOOL_RULES: Array<{ re: RegExp; tool: string }> = [
  { re: /高程渲染|dem\s*渲染|地形底图/, tool: 'dem-render' },
  { re: /等高线|contour/, tool: 'dem-contour' },
  { re: /坡向|aspect/, tool: 'aspect' },
  { re: /坡度|slope/, tool: 'slope' },
  { re: /填洼|洼地/, tool: 'hydro-fill' },
  { re: /流向/, tool: 'hydro-flowdir' },
  { re: /汇流|流量累积|流量累计/, tool: 'hydro-flowacc' },
  { re: /河网矢量化|矢量化河网|河网转矢量/, tool: 'hydro-stream2feature' },
  { re: /河网|水系提取/, tool: 'hydro-stream' },
  { re: /集水区|流域/, tool: 'hydro-watershed' },
  { re: /hand|河槽以上水深|相对高程/i, tool: 'hydro-hand' },
  { re: /淹没/, tool: 'hydro-inundation' },
  { re: /深度分级|水深分级/, tool: 'flood-depth-class' },
  { re: /风险区划|风险分区/, tool: 'flood-risk-zoning' },
  { re: /起伏度|relief/i, tool: 'relief' },
  { re: /剖面/, tool: 'dem-profile' },
  { re: /结果汇总|汇总/, tool: 'summary' },
  { re: /符号化|符号/, tool: 'symbol' },
  { re: /标注|label/i, tool: 'label' },
  { re: /布局|出图|layout/i, tool: 'layout' },
];

function parseNodeTool(seg: string): string | undefined {
  for (const r of NODE_TOOL_RULES) {
    if (r.re.test(seg)) return r.tool;
  }
  return undefined;
}

/** 按出现顺序取一句话里提到的所有工具（用于「断开 A 到 B 的连线」这类双端点描述） */
function parseNodeTools(seg: string): string[] {
  const hits: Array<{ index: number; tool: string }> = [];
  for (const r of NODE_TOOL_RULES) {
    const m = r.re.exec(seg);
    if (m && typeof m.index === 'number') hits.push({ index: m.index, tool: r.tool });
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.tool);
}

function parseNodeId(seg: string): string | undefined {
  const m = /节点\s*([a-z0-9_-]+)/i.exec(seg);
  return m ? m[1] : undefined;
}

/** 「把 A 的 contours 连到 B 的 lines」 */
function parseGraphConnection(seg: string): {
  fromNodeId?: string;
  fromPort?: string;
  toNodeId?: string;
  toPort?: string;
} {
  const m = /([\w-\u4e00-\u9fa5]+)\s*的\s*([a-z0-9_-]+)\s*(?:连到|接到|连接到|连线到|连上)\s*([\w-\u4e00-\u9fa5]+)\s*的\s*([a-z0-9_-]+)/i.exec(
    seg,
  );
  if (!m) return {};
  return { fromNodeId: m[1], fromPort: m[2], toNodeId: m[3], toPort: m[4] };
}

/** 目标栅格名：「把等高线重分类为 5 级」→ 等高线 */
function parseRasterTargetName(seg: string): string | undefined {
  const s = seg
    .replace(/重分类|重采样|重新分级|加权叠加|加权求和|栅格代数|栅格加权/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:级|类|档|倍|米|m)?/gi, ' ')
    .replace(/[为成到]/g, ' ');
  const name = stripFillers(s);
  if (!name || /^(?:栅格|图层|数据|这个|那个)$/.test(name)) return undefined;
  return name;
}

function parseGuideChapter(seg: string): string {
  const m = /第\s*(\d+)\s*章/.exec(seg);
  if (m) {
    const idx = Number(m[1]) - 1;
    if (idx >= 0 && idx < GUIDE_CHAPTERS.length) return GUIDE_CHAPTERS[idx].id;
  }
  return guideChapterForText(seg) || 'overview';
}

function parseStep(action: AssistantActionId, seg: string): AssistantStep {
  const slots: AssistantSlots = {};
  let requiresConfirm = false;

  switch (action) {
    case 'load-sample': {
      slots.datasetIds = parseDatasetIds(seg);
      break;
    }
    case 'switch-basemap': {
      slots.basemapId = parseBasemap(seg);
      break;
    }
    case 'toggle-layer': {
      slots.visible = !/隐藏|关闭|关掉/.test(seg);
      slots.layerName = parseLayerName(seg, action);
      break;
    }
    case 'zoom-location': {
      const loc = parseLocation(seg);
      if (loc) {
        slots.lat = loc.lat;
        slots.lng = loc.lng;
        slots.zoom = loc.zoom;
        slots.regionName = loc.regionName;
      }
      break;
    }
    case 'render-dem': {
      if (/山体阴影|晕渲|hillshade/.test(seg)) slots.demStyle = 'hillshade';
      else if (/分层设色|高程|彩色/.test(seg)) slots.demStyle = 'elevation';
      else slots.demStyle = 'composite';
      break;
    }
    case 'generate-contours': {
      slots.interval = parseContourInterval(seg);
      break;
    }
    case 'slope-aspect': {
      if (/坡度坡向|坡度和坡向|地形分析|同时|都看/.test(seg)) slots.terrainMode = 'both';
      else if (/坡向/.test(seg)) slots.terrainMode = 'aspect';
      else slots.terrainMode = 'slope';
      break;
    }
    case 'hydro-chain': {
      const h = parseHydro(seg);
      slots.hydroTools = h.tools;
      slots.threshold = h.threshold;
      break;
    }
    case 'raster-classify': {
      slots.classCount = parseClassCount(seg) ?? 5;
      slots.layerName = parseLayerName(seg, action);
      break;
    }
    case 'raster-mask': {
      slots.layerName = parseLayerName(seg, action);
      break;
    }
    case 'buffer-analysis': {
      slots.bufferDistanceMeters = parseBufferDistance(seg) ?? 500;
      slots.bufferDissolve = /融合|合并|溶解|dissolve|连成一片/.test(seg);
      const target =
        /(?:给|对|把|将)\s*([^，,。；;]{1,16}?)\s*(?:做|建|生成|加|进行|来)?\s*(?:\d+(?:\.\d+)?\s*(?:米|m|公里|千米|km|公尺)?)?\s*(?:的)?缓冲/.exec(
          seg,
        );
      if (target) slots.layerName = stripFillers(target[1]);
      break;
    }
    case 'vector-overlay': {
      slots.overlayOperation = parseOverlayOperation(seg);
      slots.otherLayerName = parseOtherLayerName(seg);
      const target = /(?:把|将|对)\s*([^，,。；;]{1,16}?)\s*(?:和|与|跟)[^，,。；;]{0,16}(?:求交|相交|并集|差集|裁剪|叠加)/.exec(seg);
      if (target) slots.layerName = stripFillers(target[1]);
      break;
    }
    case 'raster-clip': {
      slots.otherLayerName = parseOtherLayerName(seg);
      const target = /(?:裁剪|掩膜|mask)\s*([^，,。；;]{0,12}?)(?:栅格|dem|高程|影像)/i.exec(seg);
      if (target) slots.layerName = stripFillers(target[1]);
      break;
    }
    case 'idw-interpolate': {
      slots.cellSizeMeters =
        parseNumericSlot(seg, /(?:像元|网格|分辨率)[^0-9]{0,4}(\d+(?:\.\d+)?)\s*(?:米|m)/i) ??
        parseNumericSlot(seg, /(\d+(?:\.\d+)?)\s*(?:米|m)\s*(?:像元|网格)/i) ??
        500;
      slots.idwPower = parseNumericSlot(seg, /(?:幂|幂次|指数|power)[^0-9]{0,4}(\d+(?:\.\d+)?)/i) ?? 2;
      const radiusKm = parseNumericSlot(seg, /(?:半径|搜索半径)[^0-9]{0,4}(\d+(?:\.\d+)?)\s*(?:公里|千米|km)/i);
      const radiusM = parseNumericSlot(seg, /(?:半径|搜索半径)[^0-9]{0,4}(\d+(?:\.\d+)?)\s*(?:米|m)/i);
      slots.idwRadiusMeters = radiusKm !== undefined ? radiusKm * 1000 : radiusM;
      slots.idwK = parseNumericSlot(seg, /(?:最近|k|K)\s*(\d+)\s*(?:个|点)/) ?? 12;
      break;
    }
    case 'reproject-vector': {
      const m = /(?:epsg\s*[:：]?\s*)?(\d{4,6})/.exec(seg);
      if (m) slots.targetEpsg = `EPSG:${m[1]}`;
      const name = /(?:把|将|对)\s*([^，,。；;]{1,16}?)\s*(?:重投影|投影|转|转换|转为)/.exec(seg);
      if (name) slots.layerName = stripFillers(name[1]);
      break;
    }
    case 'plant-suitability':
      break;
    case 'open-layout':
      break;
    case 'open-case': {
      slots.caseSlug = parseCaseSlug(seg);
      requiresConfirm = !!slots.caseSlug;
      break;
    }
    case 'open-guide': {
      slots.guideChapterId = parseGuideChapter(seg);
      break;
    }
    case 'open-analysis': {
      slots.analysisTool = parseAnalysisTool(seg) ?? 'analysis';
      // 配准是「投影与变换」面板内的页签，需要额外指定落点
      if (slots.analysisTool === 'transform' && /配准/.test(seg)) slots.analysisTab = 'georef';
      break;
    }
    case 'clear-layers': {
      requiresConfirm = true;
      break;
    }
    case 'reset-view': {
      requiresConfirm = true;
      break;
    }
    case 'terrain-profile': {
      slots.layerName = /剖面线/.test(seg) ? parseLayerName(seg.replace(/剖面线/g, ' '), action) : undefined;
      break;
    }
    case 'raster-reclass': {
      slots.classCount = parseClassCount(seg);
      slots.layerName = parseRasterTargetName(seg);
      break;
    }
    case 'raster-resample': {
      slots.rasterFactor = parseRasterFactor(seg);
      slots.layerName = parseRasterTargetName(seg);
      break;
    }
    case 'raster-algebra': {
      const two = /(?:把|将|对)\s*([^，,。；;]{1,16}?)\s*(?:和|与|跟)\s*([^，,。；;]{1,16}?)\s*(?:做|进行)/.exec(seg);
      if (two) {
        slots.layerName = stripFillers(two[1]);
        slots.otherLayerName = stripFillers(two[2]);
      } else {
        slots.layerName = parseRasterTargetName(seg);
      }
      break;
    }
    case 'hydro-step': {
      const h = parseHydroSingle(seg);
      slots.hydroTool = h.tool;
      slots.hydroTools = h.tools;
      if (/阈值/.test(seg)) {
        slots.threshold = parseNumericSlot(seg, /阈值\s*[:：]?\s*(\d+)/);
      }
      break;
    }
    case 'flood-depth-class': {
      slots.classCount = parseClassCount(seg);
      break;
    }
    case 'flood-risk-zoning':
      break;
    case 'precip-interpolate': {
      slots.cellSizeMeters =
        parseNumericSlot(seg, /(?:像元|网格|分辨率)[^0-9]{0,4}(\d+(?:\.\d+)?)\s*(?:米|m)/i) ?? 500;
      break;
    }
    case 'precip-isoline': {
      slots.interval = parseNumericSlot(seg, /(\d+(?:\.\d+)?)\s*(?:mm|毫米)/i);
      break;
    }
    case 'contour': {
      slots.interval = parseNumericSlot(seg, /(?:等值距|等高距|间隔)[^0-9]{0,6}(\d+(?:\.\d+)?)/);
      break;
    }
    case 'zonal-stats': {
      const target = /(?:按|对|把|将)\s*([^，,。；;]{1,16}?)\s*(?:做|进行)?\s*分区统计/.exec(seg);
      slots.layerName = target ? stripFillers(target[1]) : undefined;
      slots.statField = parseFieldName(seg);
      break;
    }
    case 'crs-check': {
      const epsg = parseEpsg(seg);
      if (epsg) {
        if (/转|目标|改成|换成/.test(seg)) slots.targetEpsg = epsg;
        else slots.sourceEpsg = epsg;
      }
      break;
    }
    case 'symbol-set': {
      slots.layerName = parseSymbolLayerName(seg);
      slots.symbolKind = parseSymbolKind(seg);
      slots.symbolField = parseFieldName(seg);
      slots.symbolClasses = parseSymbolClasses(seg);
      slots.symbolRamp = parseSymbolRamp(seg);
      slots.symbolColor = parseSymbolColor(seg);
      break;
    }
    case 'georef': {
      requiresConfirm = true;
      break;
    }
    case 'open-chain': {
      slots.chainId = parseChainId(seg);
      break;
    }
    case 'chain-config': {
      const stepInfo = parseChainStep(seg);
      const cfg = /(?:的\s*)?([^，,。；;]{1,12}?)\s*(?:设为|设成|改成|改为|调成|调整为|设置为|调到|调为)\s*([^，,。；;]{1,30})/.exec(
        seg,
      );
      const paramKey = cfg ? toParamKey(stepInfo.stepId, cfg[1]) : undefined;
      const fallback = paramKey ? PARAM_STEP[paramKey] : undefined;
      slots.stepId = stepInfo.stepId ?? fallback?.stepId;
      slots.chainId = parseChainId(seg) ?? stepInfo.chainId ?? fallback?.chainId;
      slots.paramKey = paramKey;
      slots.paramValue = cfg ? normalizeParamValue(cfg[2]) : undefined;
      break;
    }
    case 'chain-bind': {
      const stepInfo = parseChainStep(seg);
      slots.chainId = parseChainId(seg) ?? stepInfo.chainId;
      slots.stepId = stepInfo.stepId;
      slots.portId = /(?:端口|port)\s*([a-z0-9_-]+)/i.exec(seg)?.[1];
      break;
    }
    case 'run-chain': {
      slots.chainId = parseChainId(seg);
      break;
    }
    case 'graph-fork':
      break;
    case 'graph-add-node': {
      slots.nodeTool = parseNodeTool(seg);
      slots.nodeId = parseNodeId(seg);
      break;
    }
    case 'graph-connect': {
      const conn = parseGraphConnection(seg);
      slots.fromNodeId = conn.fromNodeId;
      slots.fromPort = conn.fromPort;
      slots.toNodeId = conn.toNodeId;
      slots.toPort = conn.toPort;
      const explicit = !!(conn.fromNodeId || conn.toNodeId);
      slots.nodeTool = explicit ? undefined : parseNodeTool(seg);
      // 「连到布局」这类只说目标工具的写法，用工具键兜底目标节点
      if (!slots.toNodeId && slots.nodeTool) slots.toNodeId = slots.nodeTool;
      break;
    }
    case 'graph-bind': {
      slots.nodeId = parseNodeId(seg);
      slots.portId = /(?:端口|port)\s*([a-z0-9_-]+)/i.exec(seg)?.[1];
      break;
    }
    case 'graph-remove-node': {
      slots.nodeId = parseNodeId(seg);
      slots.nodeTool = parseNodeTool(seg);
      break;
    }
    case 'graph-disconnect': {
      const conn = parseGraphConnection(seg);
      slots.edgeId = /(?:边|连线)\s*([a-z0-9_\-:]+)/i.exec(seg)?.[1];
      if (conn.fromNodeId || conn.toNodeId) {
        slots.fromNodeId = conn.fromNodeId;
        slots.toNodeId = conn.toNodeId;
        slots.fromPort = conn.fromPort;
        slots.toPort = conn.toPort;
      } else {
        // 「断开等高线到符号化的连线」：按出现顺序把两个工具当作起止端点
        const tools = parseNodeTools(seg);
        if (tools.length >= 2) {
          slots.fromNodeId = tools[0];
          slots.toNodeId = tools[1];
        } else if (tools.length === 1) {
          slots.nodeTool = tools[0];
        }
      }
      break;
    }
    case 'graph-set-param': {
      slots.nodeId = parseNodeId(seg);
      slots.nodeTool = parseNodeTool(seg);
      const cfg = /([^，,。；;]{1,20}?)\s*(?:设为|设成|改成|改为|调成|调整为|设置为|调到|调为)\s*([^，,。；;]{1,30})/.exec(
        seg,
      );
      if (cfg) {
        // 「把坡度节点的邻域半径改成 3」→ 参数名取最后一个「的」之后
        slots.paramKey = cfg[1].replace(/^.*的/, '').trim();
        slots.paramValue = normalizeParamValue(cfg[2]);
      }
      break;
    }
    case 'graph-rename-node': {
      slots.nodeId = parseNodeId(seg);
      slots.nodeTool = parseNodeTool(seg);
      const renamed =
        /(?:改名|重命名|命名)(?:为|成|叫)\s*[「“"']?([^，,。；;」”"']{1,16})/.exec(seg) ??
        /(?:标题|名字)\s*(?:改成|改为|设为|设置为)\s*[「“"']?([^，,。；;」”"']{1,16})/.exec(seg);
      slots.nodeTitle = renamed ? renamed[1].trim() : undefined;
      break;
    }
    case 'graph-layout':
    case 'graph-undo':
    case 'graph-redo':
    case 'graph-save':
    case 'graph-new':
      break;
    case 'graph-playbook': {
      slots.playbookId = matchPlaybook(seg)?.id;
      break;
    }
    case 'run-graph':
      break;
    case 'run-node': {
      slots.nodeId = parseNodeId(seg);
      break;
    }
    default:
      break;
  }

  return {
    action,
    slots,
    sourceText: seg.trim(),
    requiresConfirm,
  };
}

/* -------------------------------------------------------------------------- */
/* 主入口                                                                     */
/* -------------------------------------------------------------------------- */

/** 同一句没点名链时，用整句语境补齐 chainId（如「打开洪水风险任务链并执行整条链」） */
function applyChainHints(steps: AssistantStep[], text: string): void {
  const hinted = parseChainId(text);
  if (!hinted) return;
  for (const s of steps) {
    if (CHAIN_ACTIONS.includes(s.action) && !s.slots.chainId) s.slots.chainId = hinted;
  }
}

interface ClarifyNeed {
  missingSlots: string[];
  text: string;
}

/** 缺关键槽位就追问，不猜默认值 */
function clarifyFor(step: AssistantStep): ClarifyNeed | null {
  switch (step.action) {
    case 'symbol-set':
      if (!step.slots.symbolKind) {
        return {
          missingSlots: ['symbolKind'],
          text: '要哪一种符号（单一/唯一值/分级色彩/分级符号/比例符号/点密度/图标符号/组合符号）？',
        };
      }
      return null;
    case 'raster-reclass':
    case 'raster-resample':
    case 'raster-algebra':
      if (!step.slots.layerName) {
        return {
          missingSlots: ['layerName'],
          text: `要用哪个栅格做${ACTION_META[step.action].label}？给我图层名（如 DEM、坡度）就行。`,
        };
      }
      return null;
    case 'chain-config':
      if (!step.slots.stepId || !step.slots.paramKey) {
        return {
          missingSlots: step.slots.stepId ? ['paramKey'] : ['stepId'],
          text: '要改模型构建器哪一步的哪个参数？例如「把等高线这一步的等高距设为 20」。',
        };
      }
      return null;
    default:
      return null;
  }
}

export function parseIntent(raw: string, ctx?: IntentContext): AssistantPlan {
  const text = normalizeIntentText(raw);

  if (!text) return capabilityPlan(raw);

  // 多轮指代：用「那个图层」「刚才的图层」直接承接上次动作与目标
  const reference = memoryReferencePlan(raw, text, ctx);
  if (reference) return reference;

  // 待确认操作的快捷词由 chatService 处理；这里给出友好提示
  if (/^(确认|确定|继续|执行|取消|算了|不要了|放弃)$/.test(text)) {
    return {
      steps: [],
      rawText: raw,
      source: 'local',
      confidence: 'high',
      intentKind: 'clarify',
      clarifyText: '现在没有等你确认的操作。直接告诉我要做什么就行。',
      guideLinks: [guideLinkForChapter('overview')].filter((x): x is GuideLink => !!x),
    };
  }

  // 1) 指南问答优先：只回答入口/步骤，绝不执行
  if (GUIDE_ASK_RE.test(text)) {
    const chapterId = guideChapterForText(text) || (/指南|教程/.test(text) ? parseGuideChapter(text) : 'overview');
    const { reply, links } = chapterReply(chapterId);
    return {
      steps: [],
      rawText: raw,
      source: 'guide',
      confidence: 'high',
      intentKind: 'guide',
      reply,
      guideLinks: links,
    };
  }

  // 2) 概念型问题交给 LLM；把动作型问法留给本地执行
  if (CONCEPT_RE.test(text) && !ACTION_VERB_RE.test(text)) {
    return {
      steps: [],
      rawText: raw,
      source: 'local',
      confidence: 'low',
      intentKind: 'concept',
      guideLinks: [guideLinkForChapter(guideChapterForText(text) || 'overview')].filter(
        (x): x is GuideLink => !!x,
      ),
      toLlm: true,
    };
  }

  // 3) 已知但未自动化的 GIS 请求：明确说明，不假装执行
  for (const item of KNOWN_UNSUPPORTED) {
    if (item.re.test(text)) {
      const p = unsupportedPlan(raw, item);
      p.intentKind = 'unsupported';
      return p;
    }
  }

  // 3.5) 预存编排方案：一句话搭整条工作流（必须早于单步动作扫描，
  //      否则「做一张等高线专题图」会被 generate-contours 抢走）。
  //      显式链操作（打开 / 切换 / 改参数 / 执行整链）优先走原有链动作，不能被方案截走。
  const explicitChainControl =
    /(打开|切换|保留).{0,6}(模型构建器|任务链|链)|模型构建器|任务链|整链|整条链|参数|改成|改为|调成|调到/.test(raw);
  const playbook = explicitChainControl ? undefined : matchPlaybook(raw);
  if (playbook) {
    return {
      steps: [
        {
          action: 'graph-playbook',
          slots: { playbookId: playbook.id },
          sourceText: raw.trim(),
        },
      ],
      rawText: raw,
      source: 'local',
      confidence: 'high',
      intentKind: 'action',
      guideLinks: [guideLinkForChapter('graph-editor')].filter((x): x is GuideLink => !!x),
    };
  }

  // 4) 动作扫描与多步骤排序
  const candidates = resolveCandidates(text);
  if (!candidates.length) {
    if (/^(你好|hi|hello|嗨|在吗|谢谢|感谢|多谢)/.test(text)) {
      return {
        steps: [],
        rawText: raw,
        source: 'local',
        confidence: 'high',
        intentKind: 'smalltalk',
        reply: '你好，我是 GIS 操作助手。可以直接让我加载数据、切底图、做等高线/坡度/水文/山核桃适宜性，或打开指南章节。',
        guideLinks: [guideLinkForChapter('overview')].filter((x): x is GuideLink => !!x),
      };
    }
    return capabilityPlan(raw);
  }

  const steps: AssistantStep[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const prevEnd = i === 0 ? 0 : candidates[i - 1].end;
    const nextStart = i + 1 < candidates.length ? candidates[i + 1].start : text.length;
    const seg = text.slice(prevEnd, Math.max(prevEnd, nextStart));
    const step = parseStep(c.action, seg);
    // 否定词：跳过该动作
    if (/不要|别|不用|取消|先不/.test(seg)) {
      continue;
    }
    steps.push(step);
  }

  if (!steps.length) return capabilityPlan(raw);

  resolveLayerReferences(steps, text, ctx);
  applyChainHints(steps, text);

  // 单步缺关键槽位时给出澄清，而不是盲执行
  const only = steps.length === 1 ? steps[0] : null;
  const need = only ? clarifyFor(only) : null;
  if (only && need) {
    return {
      steps: [only],
      rawText: raw,
      source: 'local',
      confidence: 'low',
      intentKind: 'clarify',
      missingSlots: need.missingSlots,
      clarifyText: need.text,
      guideLinks: [guideLinkForChapter(ACTION_META[only.action].guideChapterId)].filter(
        (x): x is GuideLink => !!x,
      ),
    };
  }
  if (only?.action === 'switch-basemap' && !only.slots.basemapId) {
    return {
      steps: [only],
      rawText: raw,
      source: 'local',
      confidence: 'low',
      intentKind: 'clarify',
      missingSlots: ['basemapId'],
      clarifyText: '你想切到哪类底图？街道、卫星影像、地形图、暗色或浅色都可以。',
      guideLinks: [guideLinkForChapter('map-basemap')].filter((x): x is GuideLink => !!x),
    };
  }
  if (only?.action === 'zoom-location' && only.slots.lat === undefined) {
    return {
      steps: [only],
      rawText: raw,
      source: 'local',
      confidence: 'low',
      intentKind: 'clarify',
      missingSlots: ['location'],
      clarifyText: '要定位到哪里？给我经纬度（如 119.54, 30.37）或地名（天目山、临安、杭州）都可以。',
      guideLinks: [guideLinkForChapter('map-basemap')].filter((x): x is GuideLink => !!x),
    };
  }

  // 没有任何数据时，单步动作类请求先追问，不直接报错；多步骤仍按顺序解析
  if (!ctx?.hasLayers && steps.length === 1) {
    const dataAction = DATA_ACTIONS.includes(steps[0].action) ? steps[0] : null;
    if (dataAction) {
      return {
        steps: [dataAction],
        rawText: raw,
        source: 'local',
        confidence: 'low',
        intentKind: 'clarify',
        missingSlots: ['targetLayer'],
        clarifyText: `目前还没有可用的图层。要我先加载示例数据（天目山 DEM、土地利用、调查区边界），再来做${ACTION_META[dataAction.action].label}吗？`,
        guideLinks: [
          guideLinkForChapter(ACTION_META[dataAction.action].guideChapterId),
        ].filter((x): x is GuideLink => !!x),
      };
    }
  }

  const guideLinks: GuideLink[] = [];
  for (const s of steps) {
    const link = guideLinkForChapter(ACTION_META[s.action].guideChapterId);
    if (link && !guideLinks.some((g) => g.chapterId === link.chapterId)) guideLinks.push(link);
    if (guideLinks.length >= 4) break;
  }

  return {
    steps,
    rawText: raw,
    source: 'local',
    confidence: 'high',
    intentKind: 'action',
    guideLinks,
  };
}

/** 需要已有矢量/栅格数据才能执行的动作 */
const DATA_ACTIONS: AssistantActionId[] = [
  'generate-contours',
  'render-dem',
  'slope-aspect',
  'hydro-chain',
  'raster-classify',
  'raster-mask',
  'raster-clip',
  'buffer-analysis',
  'vector-overlay',
  'idw-interpolate',
  'plant-suitability',
  'toggle-layer',
];

/**
 * 多轮指代与参数微调：只用最近一次动作和图层，不猜测。
 * 「再大一点」「换个刚才的图层」这类说法在本地即可解析，不依赖 LLM。
 */
function memoryReferencePlan(
  raw: string,
  text: string,
  ctx?: IntentContext,
): AssistantPlan | null {
  const mem = ctx?.memory;
  if (!mem?.lastAction || !mem.lastSlots) return null;

  // 用户这句话里已经有别的明确动作时，交给常规解析，不在此抢答
  const cands = resolveCandidates(text);
  if (cands.length && !(cands.length === 1 && cands[0].action === mem.lastAction)) return null;

  const wantLayerSwap =
    /(刚才|刚刚|上次|上一个|那个图层|这个图层|换成|改用)/.test(text) &&
    /(图层|数据|边界)/.test(text);

  if (wantLayerSwap && ctx?.layerNames.length) {
    const picked =
      matchLayerName(text, ctx.layerNames) ?? mem.lastLayerName ?? ctx.selectedLayerName;
    if (!picked) return null;
    const step: AssistantStep = {
      action: mem.lastAction,
      slots: { ...mem.lastSlots, layerName: picked, layerId: undefined },
      sourceText: text,
    };
    return {
      steps: [step],
      rawText: raw,
      source: 'local',
      confidence: 'high',
      intentKind: 'action',
      guideLinks: [guideLinkForChapter(ACTION_META[step.action].guideChapterId)].filter(
        (x): x is GuideLink => !!x,
      ),
    };
  }

  // 参数微调：再大一点 / 小一点 / 密一点 / 稀一点 / 翻倍
  if (!/(再|增大|加大|扩大|缩小|收小|小一点|大一点|密一点|稀一点|多一点|少一点|翻倍|加倍)/.test(text)) {
    return null;
  }
  const bigger = /(大|增大|加大|扩大|多一点|翻倍|加倍)/.test(text);
  const slots: AssistantSlots = { ...mem.lastSlots };
  const last = mem.lastAction;
  let changed = false;

  if (last === 'buffer-analysis') {
    const base = Number(slots.bufferDistanceMeters ?? 500) || 500;
    slots.bufferDistanceMeters = bigger
      ? Math.min(50000, Math.round(base * (/(翻倍|加倍)/.test(text) ? 2 : 1.5)))
      : Math.max(1, Math.round(base * 0.6));
    changed = true;
  } else if (last === 'generate-contours') {
    const base = Number(slots.interval ?? 200) || 200;
    slots.interval = bigger
      ? Math.min(5000, Math.round(base * 2))
      : Math.max(1, Math.round(base / 2));
    changed = true;
  } else if (last === 'raster-classify') {
    const base = Number(slots.classCount ?? 5) || 5;
    slots.classCount = bigger ? Math.min(12, base + 1) : Math.max(2, base - 1);
    changed = true;
  } else if (last === 'idw-interpolate') {
    const base = Number(slots.cellSizeMeters ?? 1000) || 1000;
    slots.cellSizeMeters = bigger ? base * 2 : Math.max(50, base / 2);
    changed = true;
  } else if (last === 'hydro-chain') {
    const base = Number(slots.threshold ?? 1000) || 1000;
    slots.threshold = bigger ? base * 2 : Math.max(10, base / 2);
    changed = true;
  }

  if (!changed) {
    return {
      steps: [],
      rawText: raw,
      source: 'local',
      confidence: 'low',
      intentKind: 'clarify',
      clarifyText: '你想调大或调小哪个参数？缓冲距离、等高距、分级级数都可以直接说。',
      guideLinks: [guideLinkForChapter(ACTION_META[last].guideChapterId)].filter(
        (x): x is GuideLink => !!x,
      ),
    };
  }

  return {
    steps: [{ action: last, slots, sourceText: text }],
    rawText: raw,
    source: 'local',
    confidence: 'high',
    intentKind: 'action',
    guideLinks: [guideLinkForChapter(ACTION_META[last].guideChapterId)].filter(
      (x): x is GuideLink => !!x,
    ),
  };
}

/** 从用户的话里匹配已有图层名（包含关系即可，如「调查区」→「天目山调查区边界」） */
export function matchLayerName(text: string, names: string[]): string | undefined {
  const clean = stripFillers(text);
  if (!clean) return undefined;
  const exact = names.find((n) => n === clean);
  if (exact) return exact;
  const contains = names.find((n) => clean.includes(n) || n.includes(clean));
  if (contains) return contains;
  // 「调查区」这类简称：取去掉行政前缀后的核心词
  const tokens = clean
    .replace(/(边界|图层|数据|那个|这个|一下|区域)/g, '')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  for (const t of tokens) {
    const hit = names.find((n) => n.includes(t));
    if (hit) return hit;
  }
  return undefined;
}

/** 用记忆补齐「那个图层」等指代，不覆盖显式槽位 */
function resolveLayerReferences(steps: AssistantStep[], text: string, ctx?: IntentContext): void {
  const mem = ctx?.memory;
  const usesRef = /(刚才|刚刚|那个图层|这个图层|它|上次)/.test(text);
  for (const s of steps) {
    if (!LAYER_ACTIONS.includes(s.action)) continue;
    if (s.slots.layerName || s.slots.layerId) continue;
    if (usesRef && mem?.lastLayerName) {
      s.slots.layerName = mem.lastLayerName;
    }
  }
}

const LAYER_ACTIONS: AssistantActionId[] = [
  'buffer-analysis',
  'vector-overlay',
  'raster-classify',
  'raster-mask',
  'raster-clip',
  'toggle-layer',
];


/* -------------------------------------------------------------------------- */
/* LLM 结果校验                                                               */
/* -------------------------------------------------------------------------- */

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function sanitizeSlots(raw: unknown): AssistantSlots | null {
  const obj = asRecord(raw);
  if (!obj) return {};
  const out: AssistantSlots = {};

  for (const key of SLOT_KEYS) {
    if (!(key in obj)) continue;
    const v = obj[key];
    switch (key) {
      case 'datasetIds':
        if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
          out.datasetIds = v.slice(0, 6).map((x) => String(x).slice(0, 60));
        }
        break;
      case 'datasetName':
      case 'layerName':
      case 'regionName':
      case 'caseSlug':
      case 'guideChapterId':
        if (typeof v === 'string') out[key] = v.slice(0, 60);
        break;
      case 'layerId':
        if (typeof v === 'string') out.layerId = v.slice(0, 80);
        break;
      case 'basemapId':
        if (typeof v === 'string' && BASEMAP_IDS.includes(v)) out.basemapId = v;
        break;
      case 'visible':
        if (typeof v === 'boolean') out.visible = v;
        break;
      case 'lat':
        if (typeof v === 'number' && v >= -90 && v <= 90) out.lat = v;
        break;
      case 'lng':
        if (typeof v === 'number' && v >= -180 && v <= 180) out.lng = v;
        break;
      case 'zoom':
        if (typeof v === 'number' && v >= 1 && v <= 19) out.zoom = v;
        break;
      case 'demStyle':
        if (v === 'elevation' || v === 'hillshade' || v === 'composite') out.demStyle = v;
        break;
      case 'interval':
        if (typeof v === 'number' && v > 0 && v <= 1000) out.interval = v;
        break;
      case 'terrainMode':
        if (v === 'slope' || v === 'aspect' || v === 'both') out.terrainMode = v;
        break;
      case 'hydroTools':
        if (Array.isArray(v)) {
          out.hydroTools = HYDRO_TOOL_IDS.filter((id) => v.includes(id));
        }
        break;
      case 'threshold':
        if (typeof v === 'number' && v >= 1 && v <= 1_000_000) out.threshold = Math.round(v);
        break;
      case 'classCount':
        if (typeof v === 'number' && v >= 2 && v <= 12) out.classCount = Math.round(v);
        break;
      case 'maskKeepCodes':
        if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
          out.maskKeepCodes = (v as number[]).slice(0, 12);
        }
        break;
      case 'analysisTool':
        if (typeof v === 'string' && ANALYSIS_TOOL_IDS.includes(v as RightPanel)) {
          out.analysisTool = v as RightPanel;
        }
        break;
      case 'analysisTab':
        if (v === 'transform' || v === 'georef') out.analysisTab = v;
        break;
      case 'bufferDistanceMeters':
        if (typeof v === 'number' && v > 0 && v <= 500_000) out.bufferDistanceMeters = v;
        break;
      case 'bufferDissolve':
        if (typeof v === 'boolean') out.bufferDissolve = v;
        break;
      case 'overlayOperation':
        if (v === 'intersect' || v === 'union' || v === 'difference' || v === 'clip') {
          out.overlayOperation = v;
        }
        break;
      case 'otherLayerId':
        if (typeof v === 'string') out.otherLayerId = v.slice(0, 80);
        break;
      case 'otherLayerName':
        if (typeof v === 'string') out.otherLayerName = v.slice(0, 60);
        break;
      case 'cellSizeMeters':
        if (typeof v === 'number' && v > 0 && v <= 100_000) out.cellSizeMeters = v;
        break;
      case 'idwPower':
        if (typeof v === 'number' && v > 0 && v <= 10) out.idwPower = v;
        break;
      case 'idwRadiusMeters':
        if (typeof v === 'number' && v > 0 && v <= 1_000_000) out.idwRadiusMeters = v;
        break;
      case 'idwK':
        if (typeof v === 'number' && v >= 1 && v <= 256) out.idwK = Math.round(v);
        break;
      case 'targetEpsg':
      case 'sourceEpsg':
        if (typeof v === 'string' && /^EPSG:\d{4,6}$/i.test(v)) {
          out[key] = v.toUpperCase();
        }
        break;
      case 'symbolKind':
        if (
          typeof v === 'string' &&
          ['single', 'categorized', 'graduated', 'graduatedSymbol', 'proportional', 'dotDensity', 'chart', 'composite'].includes(v)
        ) {
          out.symbolKind = v;
        }
        break;
      case 'symbolField':
      case 'symbolRamp':
      case 'statField':
      case 'chainId':
      case 'stepId':
      case 'paramKey':
      case 'paramValue':
      case 'portId':
      case 'nodeTool':
      case 'nodeId':
      case 'fromNodeId':
      case 'fromPort':
      case 'toNodeId':
      case 'toPort':
        if (typeof v === 'string') out[key] = v.slice(0, 60);
        break;
      case 'symbolColor':
        if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out.symbolColor = v;
        break;
      case 'symbolClasses':
        if (typeof v === 'number' && v >= 2 && v <= 12) out.symbolClasses = Math.round(v);
        break;
      case 'rasterFactor':
        if (typeof v === 'number' && v > 0 && v <= 100) out.rasterFactor = v;
        break;
      case 'hydroTool':
        if (typeof v === 'string' && HYDRO_TOOL_IDS.includes(v as HydroToolId)) {
          out.hydroTool = v as HydroToolId;
        }
        break;
      default:
        break;
    }
  }
  return out;
}

/** 把 LLM JSON 校验为可执行计划；任一非法项则整体丢弃 */
export function planFromLlmJson(json: unknown, rawText: string): AssistantPlan | null {
  const root = asRecord(json);
  if (!root) return null;
  const rawSteps = root.steps;
  if (!Array.isArray(rawSteps) || !rawSteps.length || rawSteps.length > 5) return null;

  const steps: AssistantStep[] = [];
  for (const item of rawSteps) {
    const stepRaw = asRecord(item);
    if (!stepRaw) return null;
    const action = stepRaw.action;
    if (typeof action !== 'string' || !(action in ACTION_META)) return null;
    const slots = sanitizeSlots(stepRaw.slots);
    if (!slots) return null;
    const typed = action as AssistantActionId;
    steps.push({
      action: typed,
      slots,
      sourceText: '',
      requiresConfirm: typed === 'clear-layers' || typed === 'reset-view' || (typed === 'open-case' && !!slots.caseSlug),
    });
  }

  const guideLinks: GuideLink[] = [];
  for (const s of steps) {
    const link = guideLinkForChapter(ACTION_META[s.action].guideChapterId);
    if (link && !guideLinks.some((g) => g.chapterId === link.chapterId)) guideLinks.push(link);
    if (guideLinks.length >= 4) break;
  }

  return {
    steps,
    rawText,
    source: 'llm',
    confidence: 'medium',
    guideLinks,
  };
}

/* -------------------------------------------------------------------------- */
/* 供 UI / 执行器复用的常量                                                   */
/* -------------------------------------------------------------------------- */

export const INTENT_CAPABILITY_REPLY = CAPABILITY_REPLY;

export const INTENT_STEP_STATUS_LABEL: Record<StepStatus, string> = {
  ok: '已完成',
  fail: '失败',
  'need-confirm': '待确认',
};
