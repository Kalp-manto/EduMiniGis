/** 阅读页汇总：按教材四节顺序拼接，章节元信息见 book.ts。 */
import type { LearnPage } from './types.ts';
import { S1_PAGES } from './sections/s1.ts';
import { S2_PAGES } from './sections/s2.ts';
import { S3_PAGES } from './sections/s3.ts';
import { S4_PAGES } from './sections/s4.ts';
import { S5_PAGES } from './sections/s5.ts';
import { S6_PAGES } from './sections/s6.ts';
import { S7_PAGES } from './sections/s7.ts';
import { S8_PAGES } from './sections/s8.ts';
import { S9_PAGES } from './sections/s9.ts';

export const PAGES: LearnPage[] = [
  ...S1_PAGES,
  ...S2_PAGES,
  ...S3_PAGES,
  ...S4_PAGES,
  ...S5_PAGES,
  ...S6_PAGES,
  ...S7_PAGES,
  ...S8_PAGES,
  ...S9_PAGES,
];
