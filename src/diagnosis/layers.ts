/**
 * 行为埋点分层判定
 *
 * 三层定义（与产品口径一致）：
 * - L1 常规层：自由自主的分析操作，单次事件即可判定
 * - L2 序列层：时间窗聚合出来的「一段行为」，由 sequenceAggregator 产出
 * - L3 模块层：情景任务 / 任务链 / 图编辑器等有固定流程的模块
 *
 * 判定只依赖 action 名称，不读业务状态；新增事件必须落在三层之一。
 */
import type { DiagnosisAction, DiagnosisLayer } from '../types/diagnosis';

/** 模块层前缀（模块内事件，含占位） */
const L3_PREFIXES = ['CASE_', 'NPC_', 'CHAIN_', 'GRAPH_', 'TEACH_', 'TASK_', 'L3_'];

/** 序列层前缀 */
const L2_PREFIX = 'L2_';

/** 常规层前缀 */
const L1_PREFIX = 'L1_';

/**
 * 判断某 action 属于哪一层。
 *
 * 判定顺序：L2 / L3 前缀 → 模块族前缀 → L1。
 * 旧事件（DEM_* / LAYOUT_* / ANALYSIS_* 等）没有前缀，默认归 L1。
 */
export function inferLayer(action: DiagnosisAction | string): DiagnosisLayer {
  const name = String(action ?? '');
  if (name.startsWith(L2_PREFIX)) return 'L2';
  if (L3_PREFIXES.some((p) => name.startsWith(p))) return 'L3';
  if (name.startsWith(L1_PREFIX)) return 'L1';
  return 'L1';
}

/** 是否序列层事件（聚合器不再把 L2 事件放回窗口，避免自激） */
export function isSequenceEvent(action: string): boolean {
  return String(action ?? '').startsWith(L2_PREFIX);
}
