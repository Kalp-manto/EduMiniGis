/**
 * 统一坡向计算（ESRI 标准）—— 植物因子与 DEM 晕渲共用同一实现。
 *
 * 输入为 Horn 3×3 窗口得到的高程梯度（m/m）：
 *   dzdx = ∂z/∂x（向东为正，x 为列方向）
 *   dzdy = ∂z/∂y（向南为正，y 为行方向；DEM 第 0 行在北）
 *
 * 输出下坡朝向的罗盘方位角：正北 = 0，顺时针 0~360（度）。
 * 平坦（两梯度均为 0）返回 ASPECT_FLAT（-1）。
 *
 * 等价于 ESRI ArcGIS 的分支写法：
 *   aspect = atan2(dz/dy, -dz/dx)            （度）
 *   aspect < 0   → 90 - aspect
 *   aspect > 90  → 360 - aspect + 90
 *   否则         → 90 - aspect
 * 该分支可化简为 atan2(-dzdx, dzdy) 再归一化到 [0, 360)，
 * 一次性覆盖四个象限，避免手写分支遗漏导致的东西向镜像。
 */
export const ASPECT_FLAT = -1;

export function aspectFromGradients(dzdx: number, dzdy: number): number {
  if (Math.abs(dzdx) < 1e-10 && Math.abs(dzdy) < 1e-10) return ASPECT_FLAT;
  const deg = (Math.atan2(-dzdx, dzdy) * 180) / Math.PI;
  return (deg + 360) % 360;
}
