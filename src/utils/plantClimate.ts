/**
 * 植物生态分析 —— 模型A：气候区划指标空间分布（多元回归趋势面 + 残差 IDW）
 *
 * 移植自论文《基于GIS的浙江山核桃栽植综合区划》表2 四条回归式，
 * 并对每个目标栅格像元代入 (lon/λ, lat/φ, elev/h) 计算得到该气候指标的空间连续栅格。
 *
 * 引用自用户的 Python 参考实现，仅常量组织方式不同，数值完全一致。
 *
 * 说明：
 *   - 回归趋势面本身即可成图（不依赖站点）。
 *   - 残差 IDW 补偿（`buildResidualRaster`）需要气象站观测数据，属【待补充】，数据到位后可启用。
 */
import type { RasterGrid } from '../types/raster';
import type { ClimateRegression, GeoStation, RegionModel } from '../types/plant';
import { isNoData } from './raster/rasterGrid';

/**
 * 由 (lambda/经度°, phi/纬度°, h/海拔m) 计算单一气候回归指标值。
 *
 * 公式：y = constant + phi*φ + lambda*λ + h*h(+ h2*h²)
 *   T: 56.831 - 0.650φ - 0.170λ - 0.0031h - 0.00000178h²
 *   R: 12632.353 - 111.964φ - 65.774λ + 0.228h
 *   S: -4723.340 + 46.770φ + 42.827λ + 0.0357h
 *   t: -60.451 + 1.396φ + 0.253λ - 0.000947h
 */
export function evalClimateRegression(reg: ClimateRegression, lon: number, lat: number, elev: number): number {
  const h = elev;
  let v = reg.constant + reg.phi * lat + reg.lambda * lon + reg.h * h;
  if (reg.h2 !== undefined) {
    v += reg.h2 * h * h;
  }
  return v;
}

/**
 * 生成气候指标趋势面栅格。
 *
 * 输入：一个承载海拔的 RasterGrid（DEM，可经 gridFromDEM 桥接），其每个像元给出
 *       (lon, lat, elev)；输出：该指标的连续栅格（data 为 Float32Array，Geo 元数据与输入一致）。
 *
 * @returns 新 RasterGrid；输入 DEM 中 NoData 像元对应输出 NoData。
 *
 * 【待补充】：
 *   - 目前仅算“确定性趋势面”。叠加残差 IDW 后（`buildResidualRaster`）才是论文最终气候栅格。
 */
export function buildClimateTrendRaster(
  region: RegionModel,
  indicator: 'temp' | 'precip' | 'sunshine' | 'flowering',
  demGrid: RasterGrid,
): RasterGrid {
  const reg = region.regressions[indicator];
  if (!reg) {
    throw new Error(`地区模型「${region.name}」未提供 ${indicator} 回归式`);
  }

  const { width, height, bbox, cellSize, noDataValue } = demGrid;
  const data = new Float32Array(width * height);

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const z = demGrid.data[idx];
      if (isNoData(z, noDataValue)) {
        data[idx] = noDataValue;
        continue;
      }
      const lon = bbox[0] + col * cellSize.x;
      const lat = bbox[3] - row * cellSize.y;
      data[idx] = evalClimateRegression(reg, lon, lat, z);
    }
  }

  return {
    data,
    width,
    height,
    bbox,
    cellSize,
    noDataValue,
    format: 'climate-trend',
    name: reg.indicator,
  };
}

/**
 * 残差 IDW 补偿：生产最终气候指标栅格 = 趋势面 + 残差插值面。
 *
 * 残差 = 站点实测值与回归趋势值之差 ε = F - f(φ,λ,h)。
 * 对 ε 做 IDW 插值到目标网格（p=2、最近12站、最少4站、最大150km，默认参数），
 * 再逐像元叠加到趋势面上。
 *
 * 【待补充】：
 *   1. 需用户提供气象站数据（GeoStation[]，含每站 lon/lat/elev 与实测值）。
 *   2. IDW 邻域搜索可复用/泛化 utils/precipitationAnalysis.interpolateIDW 的实现。
 *   3. 站点数据未提供时此函数抛出明确错误，由调用方 capture 并提示上传。
 */
export function buildResidualRaster(
  demGrid: RasterGrid,
  stations: GeoStation[],
  indicatorKey: 'temp' | 'precip' | 'sunshine' | 'flowering',
  regression: ClimateRegression,
  opts?: { power?: number; maxNeighbors?: number; maxRadiusKm?: number },
): RasterGrid {
  const { power = 2, maxNeighbors = 12, maxRadiusKm = 150 } = opts ?? {};
  if (!stations || stations.length < 4) {
    throw new Error('残差 IDW 需要至少 4 个气象站观测数据（详见 plantClimate.ts buildResidualRaster 待补充注释）');
  }

  // 【待补充】实现：逐像元计算 残差 = 实测 - 回归趋势值，然后按 IDW 权重加权平均残差，
  //             再加回趋势面得到最终指标栅格。
  // 参考：utils/precipitationAnalysis.ts 的 interpolateIDW 邻域搜索。
  void power;
  void maxNeighbors;
  void maxRadiusKm;
  throw new Error('残差 IDW 尚未实现：请先提供气象站观测数据并补充本函数（plantClimate.ts）');
}