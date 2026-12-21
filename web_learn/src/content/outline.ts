/**
 * 连续阅读用的章节树
 *
 * 数据仍然来自 pages.ts 的逐页正文，这里只做「章节 → 小节」的分组，
 * 不复制、不改写任何正文，保证教材内容只有一个来源。
 */
import { BOOK } from './book.ts';
import { PAGES } from './pages.ts';
import type { LearnPage, PageKind } from './types.ts';

export interface SubsectionNode {
  /** 锚点 id，沿用页面 id，方便记忆阅读位置 */
  id: string;
  sectionId: string;
  title: string;
  textbookPages: string;
  pageIndex: number;
  /** 学生可见的小节号，如 1.2 */
  ordinal: string;
}

export interface SectionNode {
  id: string;
  /** 完整标题，如「第一节 什么是 GIS」 */
  title: string;
  /** 去掉「第一节」后的标题，用作大标题 */
  heading: string;
  order: number;
  textbookPages: string;
  summary: string;
  /** 教材节或课外情景节，缺省为教材节 */
  kind: PageKind;
  /** 本节主色，用于章节封面与进度标识 */
  accent: string;
  subsections: SubsectionNode[];
}

export interface ChapterOutline {
  /** 章首页（导语、学习目标、关键词） */
  cover: LearnPage;
  sections: SectionNode[];
  totalSubsections: number;
}

const ACCENTS: Record<string, string> = {
  s1: '#1f6feb',
  s2: '#1f6feb',
  s3: '#1f6feb',
  s4: '#1f6feb',
  s5: '#0f766e',
  s6: '#0f766e',
  s7: '#0f766e',
  s8: '#0f766e',
  s9: '#0f766e',
};

const stripPrefix = (title: string) => title.replace(/^第[一二三四五六七八九十]+节\s*/, '');

export const OUTLINE: ChapterOutline = (() => {
  const cover = PAGES.find((p) => p.id === 'ch5-start') ?? PAGES[0];
  let total = 0;

  const sections = BOOK.sections.map((meta, i) => {
    const subsections = PAGES.filter(
      (p) => p.sectionId === meta.id && p.id !== 'ch5-start',
    ).map((p, j) => {
      total += 1;
      return {
        id: p.id,
        sectionId: meta.id,
        title: p.title,
        textbookPages: p.textbookPages,
        pageIndex: PAGES.indexOf(p),
        ordinal: `${i + 1}.${j + 1}`,
      } satisfies SubsectionNode;
    });

    return {
      id: meta.id,
      title: meta.title,
      heading: stripPrefix(meta.title),
      order: i + 1,
      textbookPages: meta.textbookPages,
      summary: meta.summary,
      kind: meta.kind ?? 'textbook',
      accent: ACCENTS[meta.id] ?? '#1f6f5f',
      subsections,
    } satisfies SectionNode;
  });

  return { cover, sections, totalSubsections: total };
})();

/** 把「p59–p60」这类教材页码解析成区间 */
export function pageRange(label: string): [number, number] {
  const nums = label.match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return [0, 0];
  return [nums[0], nums[nums.length - 1]];
}

export function findSubsectionByTextbookPage(page: number): SubsectionNode | null {
  for (const section of OUTLINE.sections) {
    for (const sub of section.subsections) {
      const [from, to] = pageRange(sub.textbookPages);
      if (page >= from && page <= to) return sub;
    }
  }
  return null;
}

export function findSubsectionByOrdinal(ordinal: string): SubsectionNode | null {
  const [s, n] = ordinal.split('.').map(Number);
  const section = OUTLINE.sections[s - 1];
  if (!section) return null;
  return section.subsections[n - 1] ?? null;
}

export function findSubsectionByIndex(index: number): SubsectionNode | null {
  const all = OUTLINE.sections.flatMap((s) => s.subsections);
  return all[index] ?? null;
}

export function sectionOf(page: LearnPage): SectionNode | null {
  return OUTLINE.sections.find((s) => s.id === page.sectionId) ?? null;
}
