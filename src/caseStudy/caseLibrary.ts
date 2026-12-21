/**
 * 情景任务库
 *
 * 每条 CaseDef 对应任务选择面板中的一张任务卡；首项为默认展示的原任务。
 * 既保留天目山测绘与山核桃调查，也纳入教学网站各节情景任务。
 */
import type { CaseDef } from './types';
import { TIANMU_CASE } from './tianmuCase';
import { HICKORY_CASE } from './hickoryCase';
import { JIANDE_CASE } from './jiandeCase';
import { POPULATION_CASE } from './populationCase';
import { LESHAN_CASE } from './leshanCase';
import { COFFEE_SITING_CASE } from './coffeeSitingCase';

export const CASE_LIBRARY: CaseDef[] = [
  TIANMU_CASE,
  HICKORY_CASE,
  JIANDE_CASE,
  POPULATION_CASE,
  LESHAN_CASE,
  COFFEE_SITING_CASE,
];
