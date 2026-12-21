/** 可打开/合并的右侧工具面板类型 */
export type RightPanel =
  | 'analysis'
  | 'transform'
  | 'disaster'
  | 'attributes'
  | 'symbol'
  | 'dem'
  | 'terrain'
  | 'precipitation'
  | 'raster'
  | 'plant'
  | 'hydrology'
  | 'siting';

/** 各工具面板的元信息（标签 / 图标），App 与 TopMenuBar 共用 */
export const TOOL_META: Record<RightPanel, { label: string; icon: string }> = {
  analysis: { label: '空间分析', icon: '🛠️' },
  transform: { label: '投影与变换', icon: '🧭' },
  disaster: { label: '灾害评估', icon: '⚠️' },
  attributes: { label: '属性表', icon: '📋' },
  symbol: { label: '符号系统', icon: '🎨' },
  dem: { label: 'DEM 分析', icon: '⛰️' },
  terrain: { label: '坡度坡向分析', icon: '📐' },
  precipitation: { label: '降水分析', icon: '🌧️' },
  raster: { label: '栅格分析', icon: '🧱' },
  plant: { label: '植物生态分析', icon: '🌿' },
  hydrology: { label: '水文分析', icon: '💧' },
  siting: { label: '选址分析', icon: '📍' },
};