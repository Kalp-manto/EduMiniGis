/** 教学站内容模型：页面由「块」组成，图与术语各自有唯一 id，正文通过 [[id]] 引用术语。 */

/** 插图在杂志版式里的跨度：column 留在正文栏，wide 跨正文+右栏，bleed 出血到视口边缘 */
export type FigureSpan = 'column' | 'wide' | 'bleed';

/** 与教材知识点对应的可操作原理图；不调用真实 GIS 分析 */
export type ConceptId = 'vector-raster' | 'buffer' | 'overlay' | 'layers';

/** 时间线侧卡的一项：时间、阶段名，可选一句解释 */
export interface TimelineItem {
  time: string;
  title: string;
  text?: string;
}

export type Block =
  | { kind: 'lead'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'p'; text: string }
  /** side: true 时作为侧栏引文，与相邻正文同排 */
  | { kind: 'quote'; text: string; source: string; side?: boolean }
  | { kind: 'list'; items: string[]; ordered?: boolean; start?: number }
  | { kind: 'figure'; figureId: string; span?: FigureSpan }
  /** 蓝白几何风交互原理图，只用于解释教材中的概念，不替代教材原图 */
  | { kind: 'concept'; conceptId: ConceptId }
  /** 同一小节里成组对照的教材插图，用轮播呈现，避免长页面里图片堆叠 */
  | { kind: 'carousel'; figureIds: string[] }
  /** side: true 时作为侧栏卡片，与相邻正文同排 */
  | { kind: 'note'; title: string; text: string; side?: boolean }
  /** 时间线：只收教材里已有的时间与阶段，用作侧栏速览 */
  | { kind: 'timeline'; items: TimelineItem[]; side?: boolean }
  | { kind: 'table'; head: string[]; rows: string[][] }
  /** 情景任务的 NPC 对话：角色 + 身份 + 若干句台词，不给答案，只给事实与追问 */
  | { kind: 'dialogue'; speaker: string; role?: string; lines: string[] }
  /** 山核桃情景任务：与 MiniGIS 双向同步的进度总览 */
  | { kind: 'hickory-overview' }
  /** 山核桃情景任务：可作答并与平台同步的小山问题 */
  | { kind: 'hickory-question'; questionId: string };

/** 教材插图：file 指向 public/figures 下的实际文件；caption 是课堂释义，不是教材原文 */
export interface Figure {
  id: string;
  file: string;
  /** 教材图名，如「图 5.1 电子地图」 */
  title: string;
  /** 所属章节 */
  chapter: string;
  /** 教材印刷页码 */
  textbookPage: string;
  /** 释义：这张图画了什么、怎么看、说明什么问题 */
  caption: string;
  /** 提取方式说明（扫描件裁切 / 页面渲染等），学生端不显示，文档与工具提示用 */
  extraction: string;
}

/** 教材页或课外情景页；缺省按教材页处理，保证既有四节表现不变 */
export type PageKind = 'textbook' | 'scenario';

export interface LearnPage {
  id: string;
  sectionId: string;
  sectionTitle: string;
  /** 页面标题（学生可见，不出现内部 ID） */
  title: string;
  /** 教材印刷页码，如「p58–p59」；情景页写「第 1 屏」 */
  textbookPages: string;
  /** 缺省为教材页 */
  kind?: PageKind;
  blocks: Block[];
}

export interface BookSection {
  id: string;
  title: string;
  textbookPages: string;
  summary: string;
  /** 缺省为教材页 */
  kind?: PageKind;
}

export interface BookMeta {
  edition: string;
  bookTitle: string;
  chapterNumber: string;
  chapterTitle: string;
  chapterPages: string;
  sections: BookSection[];
}
