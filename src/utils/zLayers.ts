/**
 * 全局层级常量
 *
 * 面板（地图管理器 / 分析工具）始终位于参数窗与模态之下，
 * 保证「调节参数」「底图切换」「属性表查看」等窗口不会被面板遮挡。
 */
export const Z = {
  /** 停靠面板基座（地图管理器 / 分析工具） */
  PANEL: 1400,
  /** 面板动态置顶上限，不得越过参数窗 */
  PANEL_MAX: 2399,
  /** 脱离容器后的独立工具浮窗基线 */
  DETACHED: 2400,
  /** 参数调节小窗（经纬线样式 / 色带 / 标注参数） */
  PARAM_WINDOW: 2500,
  /** 各类模态窗口 */
  MODAL: 3000,
  /** 轻提示 */
  TOAST: 5000,
} as const;

/** 面板动态 z 值收敛到 [PANEL, PANEL_MAX]，避免遮挡参数窗 */
export function clampPanelZ(z: number): number {
  return Math.min(Math.max(z, Z.PANEL), Z.PANEL_MAX);
}
