// 将任意已加载的 DEM（情景 DEM 或用户本地导入 DEM）转换为 3D 地形构建源。
// 复用 highres.ts 的平面高度场网格构建器，不额外生成静态 .f32 资源。
import type { DEMData } from '../types';
import type { HighResRegion } from './regionDefs';
import type { LoadedDem } from './highres';

export interface DemTerrainSource {
  region: HighResRegion;
  loadedDem: LoadedDem;
  /** 按区域水平跨度与高差自动估算的默认垂直夸张（1=真实比例） */
  suggestedExaggeration: number;
  /** 有效像元占比（0~1），用于提示数据覆盖情况 */
  validRatio: number;
}

const M_PER_DEG_LAT = 111320;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * DEMData → 3D 地形数据源。
 * - 行 0 = 北、列 0 = 西，与 highres.ts 的网格约定一致；
 * - NoData 用有效最小值填充，并写入 mask，供网格构建时跳过区域外三角形；
 * - 若 DEM 没有任何有效像元则抛出明确错误。
 */
export function demToTerrainSource(
  dem: DEMData,
  name: string,
  icon = '⛰️',
  id = 'dem-layer',
): DemTerrainSource {
  const width = Math.max(0, Math.floor(dem.width));
  const height = Math.max(0, Math.floor(dem.height));
  if (!width || !height || !Array.isArray(dem.elevations) || dem.elevations.length === 0) {
    throw new Error('DEM 尺寸为空，无法生成 3D 地形。');
  }

  const grid = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  let min = Infinity;
  let max = -Infinity;
  let validCount = 0;
  const noData = dem.noDataValue;

  for (let r = 0; r < height; r++) {
    const row = dem.elevations[r];
    if (!row) continue;
    for (let c = 0; c < width; c++) {
      const v = row[c];
      const invalid = !Number.isFinite(v) || (Number.isFinite(noData) && v === noData);
      const idx = r * width + c;
      if (invalid) continue;
      grid[idx] = v;
      mask[idx] = 1;
      validCount++;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }

  if (!validCount) {
    throw new Error('DEM 没有有效高程像元，无法生成 3D 地形。');
  }

  // 无效像元填有效最小值，避免 NoData(-32768 等) 形成巨大坑洞；mask 负责隐藏区域外网格。
  for (let i = 0; i < grid.length; i++) {
    if (!mask[i]) grid[i] = min;
  }

  const [west, south, east, north] = dem.bbox;
  const centerLat = (south + north) / 2;
  const centerLng = (west + east) / 2;
  const mPerLng = M_PER_DEG_LAT * Math.cos((centerLat * Math.PI) / 180);
  const spanMeters = Math.max(
    Math.abs(east - west) * Math.max(mPerLng, 1),
    Math.abs(north - south) * M_PER_DEG_LAT,
  );
  const range = Math.max(max - min, 1);

  // 相邻有效像元平均坡度（米/米），用于限制垂直夸张，避免粗分辨率 DEM 被拉成密集尖刺。
  let diffSum = 0;
  let diffCount = 0;
  for (let r = 0; r < height; r++) {
    const rowBase = r * width;
    for (let c = 0; c < width; c++) {
      const idx = rowBase + c;
      if (!mask[idx]) continue;
      if (c + 1 < width && mask[idx + 1]) {
        diffSum += Math.abs(grid[idx] - grid[idx + 1]);
        diffCount++;
      }
      if (r + 1 < height && mask[idx + width]) {
        diffSum += Math.abs(grid[idx] - grid[idx + width]);
        diffCount++;
      }
    }
  }
  const cellMeters = Math.max(
    1,
    (((Math.abs(east - west) / width) * Math.max(mPerLng, 1) +
      (Math.abs(north - south) / height) * M_PER_DEG_LAT) /
      2),
  );
  const avgSlope = diffCount > 0 ? diffSum / diffCount / cellMeters : 0;
  // 目标：垂直高差约占水平跨度 18%，同时把平均坡度放大控制在约 45° 以内。
  const reliefExag = Math.round((spanMeters * 0.18) / range);
  const slopeExag = avgSlope > 1e-6 ? Math.round(1 / avgSlope) : 80;
  const suggestedExaggeration = clamp(Math.min(reliefExag, slopeExag), 2, 80);

  const region: HighResRegion = {
    id,
    name,
    icon,
    center: { lat: centerLat, lng: centerLng },
    bbox: [west, south, east, north],
    demUrl: '',
    demMetaUrl: '',
  };

  const loadedDem: LoadedDem = {
    grid,
    width,
    height,
    mask,
    meta: { totalMin: min, totalMax: max, range: max - min },
  };

  return {
    region,
    loadedDem,
    suggestedExaggeration,
    validRatio: validCount / (width * height),
  };
}
