/**
 * 植物生态分析的统一埋点入口
 *
 * 背景：该功能有两条执行路径（面板内联计算 / 服务层 runPlantSuitability），
 * 此前两条路径各自写了一份 PLANT_* 事件，字段口径容易漂移。
 * 现在统一从这里发射，两处只传「做了什么 + 关键参数」，不再各写一套。
 *
 * 只发事件，不参与任何计算。
 */
import { diagnosisBus } from '../utils/diagnosisEventBus';
import type { DiagnosisAction } from '../types/diagnosis';

export type PlantEventKind = 'factors' | 'mask' | 'zoning' | 'export';

const ACTION: Record<PlantEventKind, DiagnosisAction> = {
  factors: 'PLANT_FACTORS_GENERATE',
  mask: 'PLANT_MASK_APPLY',
  zoning: 'PLANT_ZONING_RUN',
  export: 'PLANT_ZONING_EXPORT',
};

/**
 * 发射一条植物分析事件。
 * @param kind 事件类型
 * @param parameters 关键参数（不含自由文本与坐标）
 * @param target 触发位置（面板 / 服务层 / 助手），用于区分执行路径而不是重复计数
 * @param source 触发来源：user 学生自己操作 / auto 助手或链代劳（用于区分「代劳」与「自做」）
 */
export function emitPlantFeature(
  kind: PlantEventKind,
  parameters: Record<string, unknown>,
  target: 'plant_analysis_panel' | 'plant_service' | 'assistant',
  source: 'user' | 'auto' = 'user'
): void {
  diagnosisBus.emit({
    projectId: 'project-1',
    action: ACTION[kind],
    target,
    parameters: { ...parameters, path: target },
    metadata: { source },
  });
}
