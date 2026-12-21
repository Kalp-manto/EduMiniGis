// 高精度地形区域注册表（manifest 驱动）。
// 后续新增区域只需在此登记 DEM 资源（.f32 原始高程 + meta），即可自动在 3D 地球生成入口，并可进入高精度查看页。
// 数据来源约定：优先使用工作区/项目自身的权威 DEM（如 public/demo-data 下的真实 GeoTIFF），
// 经 scripts/gen-tianmu-hf.mjs 导出为 float32 原始高程（.f32）+ 元数据（.meta.json）。
export interface HighResRegion {
  id: string;
  name: string;
  icon: string;
  center: { lat: number; lng: number }; // 3D 地球入口 marker 位置
  bbox: [number, number, number, number]; // [west, south, east, north]（EPSG:4326）
  demUrl: string; // float32 原始高程（row-major，第 0 行 = 北/上），绝对或相对根路径
  demMetaUrl: string; // { width, height, west, south, east, north, min, max, range, noData }
}

export const HIGH_RES_REGIONS: HighResRegion[] = [
  {
    id: 'tianmu',
    name: '天目山',
    icon: '⛰️',
    center: { lat: 30.37310254, lng: 119.53951052 },
    bbox: [119.327195963, 30.205671579, 119.751825086, 30.5405335],
    demUrl: 'globe/tianmu-hf.f32',
    demMetaUrl: 'globe/tianmu-hf.meta.json',
  },
];

export function getRegion(id: string): HighResRegion | undefined {
  return HIGH_RES_REGIONS.find((r) => r.id === id);
}