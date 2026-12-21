/**
 * 自动操作注册表与意图识别
 *
 * 为 AI 教学助手提供"一键完成某个操作"的能力：收录用户关于自动操作的对话，
 * 通过关键词匹配识别意图，交由其执行器（在 App 层注册）完成一系列 GIS 操作。
 *
 * 设计约束：
 * - 本模块只描述"有哪些自动操作 + 如何从文本识别"，不含具体执行逻辑；
 *   具体执行由 `chatService.runAutoAction` 桥接到 App 层注册的 runner（
 *   因为加载图层/打开面板等状态都在 App 组件的 store 上）。
 * - 自动操作仅执行注册表内预定义动作，不做任意代码执行。
 */

export type AutoActionId =
  | 'auto-load-tianmu'
  | 'auto-contour'
  | 'auto-hydro'
  | 'auto-dem-stat';

export interface AutoActionDef {
  id: AutoActionId;
  name: string;
  /** 一句话描述（用于告知用户将执行什么） */
  desc: string;
  /** 触发用的意图词/关键词（命中任一即可能触发） */
  keywords: string[];
}

/** 自动操作注册表 */
export const AUTO_ACTIONS: AutoActionDef[] = [
  {
    id: 'auto-load-tianmu',
    name: '加载天目山 DEM',
    desc: '一键加载天目山数字高程模型（DEM）并打开 DEM 分析面板',
    keywords: ['加载天目山', '载入天目山', '天目山dem', '天目山地形', '打开天目山'],
  },
  {
    id: 'auto-contour',
    name: '生成天目山等高线',
    desc: '加载天目山 DEM 并自动生成等高线图层',
    keywords: ['生成等高线', '画等高线', '等高线分析', '自动出等高线'],
  },
  {
    id: 'auto-hydro',
    name: '天目山水文分析工具集',
    desc: '加载天目山 DEM 并打开水文分析工具集（工具链支持自动级联补跑前置步骤）',
    keywords: ['水文全流程', '完整水文', '自动水文', '跑一遍水文', '水文分析全流程', '一键水文'],
  },
  {
    id: 'auto-dem-stat',
    name: 'DEM 高程统计',
    desc: '加载天目山 DEM 并打开高程统计/分析面板',
    keywords: ['高程统计', 'dem分析', '高程分析', '查看高程', '山高统计'],
  },
];

/** 是否表达"让我自动做/一键做"的意图 */
const INTENT_WORDS = ['一键', '自动', '帮我', '帮我做', '直接', '请直接', '快速', '顺手', '代我', '替我'];

/**
 * 匹配用户文本是否命中某个自动操作。
 * 命中返回对应 `AutoActionDef`，否则返回 null。
 */
export function matchAutoAction(text: string): AutoActionDef | null {
  const t = text.toLowerCase();
  const hasIntent = INTENT_WORDS.some((w) => t.includes(w));

  for (const def of AUTO_ACTIONS) {
    const hit = def.keywords.some((k) => t.includes(k));
    if (hit) {
      // 有明确动作词即返回（即使没有意图词，如"生成等高线"）
      return def;
    }
  }
  // 仅当同时含意图词又含模糊 GIS 词时，兜底到等高线/水文判断已在上面覆盖，无需额外兜底
  void hasIntent;
  return null;
}