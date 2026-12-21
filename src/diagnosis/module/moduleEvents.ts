/**
 * 模块层：事件名与占位接口
 *
 * 模块层只服务「有固定流程的模块」，与常规层的自由分析分开统计。
 *
 * 现状：
 * - 情景任务：已落地（进入/离开每一步、NPC 问答），见 caseTiming.ts 与 useCaseStudy / npcStore；
 * - 任务链 / 图编辑器：**仅保留分类与接口占位**，不设计任何具体事件，等后续详设。
 *   占位函数是显式 no-op，不会产生任何事件，避免「看起来有埋点其实没有」。
 */
import type { DiagnoseEvent } from '../../types/diagnosis';

/** 模块键 */
export type ModuleKey = 'case' | 'chain' | 'graph';

/** 模块层事件名（集中登记，避免散落字符串） */
export const MODULE_EVENT = {
  caseStepEnter: 'L3_CASE_STEP_ENTER',
  caseStepExit: 'L3_CASE_STEP_EXIT',
  npcAsk: 'L3_NPC_ASK',
  /** 占位：任务链模块事件（当前不发射） */
  chain: 'L3_CHAIN_EVENT',
  /** 占位：图编辑器模块事件（当前不发射） */
  graph: 'L3_GRAPH_EVENT',
} as const;

/** 模块事件的发射签名（与事件总线的 emit 入参一致） */
export type ModuleEventPayload = Omit<DiagnoseEvent, 'sessionId' | 'userId' | 'timestamp'>;

/**
 * 任务链模块事件占位入口。
 *
 * 设计意图：任务链的模块级事件细节（步进语义、迭代作用域、结果聚合口径）
 * 尚未定稿，这里只固定调用位置与签名，等详设后在此实现，不改调用方。
 */
export function emitChainModuleEvent(_payload: ModuleEventPayload): void {
  // 占位：不发射任何事件（待详设）
}

/**
 * 图编辑器模块事件占位入口。
 *
 * 说明：图编辑器目前只有常规的 GRAPH_EDGE_* / GRAPH_RUN_END 等操作事件，
 * 模块级的「学习过程」事件（节点理解、调参策略）留待详设。
 */
export function emitGraphModuleEvent(_payload: ModuleEventPayload): void {
  // 占位：不发射任何事件（待详设）
}
