/**
 * 地形派生因子（P1）：曲率、起伏度、TPI
 *
 * 与 plantFactors 的坡度/坡向口径一致：
 * - 3×3 邻域，邻域 NoData 以中心值代替；
 * - 以 DEM 中心纬度把经纬度像元换算为米（Horn 口径）；
 * - 输出 RasterGrid（Float32Array，行优先），NoData 为 NaN。
 */
import type { RasterGrid } from '../../types/raster';
import { isNoData } from '../raster/rasterGrid';

function meterSpacing(grid: RasterGrid): { dx: number; dy: number } {
  const latDeg = (grid.bbox[3] + grid.bbox[1]) / 2;
  const mX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = 110540;
  return { dx: grid.cellSize.x * mX, dy: grid.cellSize.y * mY };
}

/** 读取 3×3 邻域（邻域 NoData 用中心值） */
function neighborhood(grid: RasterGrid, row: number, col: number): number[] | null {
  const { data, width, height, noDataValue } = grid;
  if (row <= 0 || row >= height - 1 || col <= 0 || col >= width - 1) return null;
  const vc = data[row * width + col] as number;
  if (isNoData(vc, noDataValue)) return null;
  const get = (r: number, c: number): number => {
    const v = data[r * width + c] as number;
    return isNoData(v, noDataValue) ? vc : v;
  };
  return [
    get(row - 1, col - 1), get(row - 1, col), get(row - 1, col + 1),
    get(row, col - 1), vc, get(row, col + 1),
    get(row + 1, col - 1), get(row + 1, col), get(row + 1, col + 1),
  ];
}

export type CurvatureKind = 'profile' | 'plan';

/**
 * 曲率（1/m，Evans 1979 二次曲面拟合）。
 * - profile 剖面曲率：沿坡降方向的地表弯曲，负值凹、正值凸；
 * - plan 平面曲率：等高线方向的地表弯曲，正值辐合（汇水）、负值发散。
 * 平坦处返回 0。
 */
export function curvatureRasterFromGrid(
  grid: RasterGrid,
  kind: CurvatureKind = 'profile',
  name = kind === 'profile' ? '剖面曲率' : '平面曲率'
): RasterGrid {
  const { width, height, bbox, cellSize, noDataValue } = grid;
  const { dx, dy } = meterSpacing(grid);
  const out = new Float32Array(width * height).fill(Number.NaN);

  for (let row = 1; row < height - 1; row++) {
    for (let col = 1; col < width - 1; col++) {
      const idx = row * width + col;
      const z = neighborhood(grid, row, col);
      if (!z) continue;
      const [z1, z2, z3, z4, z5, z6, z7, z8, z9] = z;
      const p = (z3 + z6 + z9 - z1 - z4 - z7) / (6 * dx);
      const q = (z1 + z2 + z3 - z7 - z8 - z9) / (6 * dy);
      const r =
        (z1 + z3 + z4 + z6 + z7 + z9 - 2 * (z2 + z5 + z8)) / (3 * dx * dx);
      const t =
        (z1 + z2 + z3 + z7 + z8 + z9 - 2 * (z4 + z5 + z6)) / (3 * dy * dy);
      const s = (z3 + z7 - z1 - z9) / (4 * dx * dy);
      const g = p * p + q * q;
      if (g < 1e-14) {
        out[idx] = 0;
        continue;
      }
      const denom = Math.pow(1 + g, 1.5);
      out[idx] =
        kind === 'profile'
          ? -((r * p * p + 2 * s * p * q + t * q * q) / (g * denom))
          : (r * q * q - 2 * s * p * q + t * p * p) / denom;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: `dem-curvature-${kind}`, name };
}

/**
 * 起伏度（m）：窗口内最大高程 - 最小高程，窗口为 (2*radius+1)² 方窗。
 * radius=1 即 3×3；山区常用 3×3 / 5×5。
 */
export function reliefRasterFromGrid(grid: RasterGrid, radius = 1, name = '起伏度'): RasterGrid {
  const { data, width, height, bbox, cellSize, noDataValue } = grid;
  const out = new Float32Array(width * height).fill(Number.NaN);
  const r = Math.max(1, Math.floor(radius));

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const vc = data[idx] as number;
      if (isNoData(vc, noDataValue)) continue;
      let min = Infinity;
      let max = -Infinity;
      let count = 0;
      for (let rr = Math.max(0, row - r); rr <= Math.min(height - 1, row + r); rr++) {
        for (let cc = Math.max(0, col - r); cc <= Math.min(width - 1, col + r); cc++) {
          const v = data[rr * width + cc] as number;
          if (isNoData(v, noDataValue)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
          count += 1;
        }
      }
      out[idx] = count > 1 ? max - min : Number.NaN;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: 'dem-relief', name };
}

/**
 * TPI（地形位置指数，m）= 中心高程 - 邻域平均高程，邻域为 (2*radius+1)² 方窗（不含中心）。
 * >0 凸出（山脊/坡肩），<0 凹陷（沟谷/洼地），≈0 平坡。
 */
export function tpiRasterFromGrid(grid: RasterGrid, radius = 1, name = 'TPI'): RasterGrid {
  const { data, width, height, bbox, cellSize, noDataValue } = grid;
  const out = new Float32Array(width * height).fill(Number.NaN);
  const r = Math.max(1, Math.floor(radius));

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const vc = data[idx] as number;
      if (isNoData(vc, noDataValue)) continue;
      let sum = 0;
      let count = 0;
      for (let rr = Math.max(0, row - r); rr <= Math.min(height - 1, row + r); rr++) {
        for (let cc = Math.max(0, col - r); cc <= Math.min(width - 1, col + r); cc++) {
          if (rr === row && cc === col) continue;
          const v = data[rr * width + cc] as number;
          if (isNoData(v, noDataValue)) continue;
          sum += v;
          count += 1;
        }
      }
      out[idx] = count > 0 ? vc - sum / count : Number.NaN;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: 'dem-tpi', name };
}

/**
 * 地表粗糙度（m，Riley 1999 TRI）= sqrt(Σ(邻域高程 - 中心高程)² / 邻域有效像元数)。
 * 反映地形破碎程度，是滑坡/水土流失易发性的常用因子。
 */
export function roughnessRasterFromGrid(grid: RasterGrid, radius = 1, name = '地表粗糙度'): RasterGrid {
  const { data, width, height, bbox, cellSize, noDataValue } = grid;
  const out = new Float32Array(width * height).fill(Number.NaN);
  const r = Math.max(1, Math.floor(radius));

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const vc = data[idx] as number;
      if (isNoData(vc, noDataValue)) continue;
      let sumSq = 0;
      let count = 0;
      for (let rr = Math.max(0, row - r); rr <= Math.min(height - 1, row + r); rr++) {
        for (let cc = Math.max(0, col - r); cc <= Math.min(width - 1, col + r); cc++) {
          if (rr === row && cc === col) continue;
          const v = data[rr * width + cc] as number;
          if (isNoData(v, noDataValue)) continue;
          const diff = v - vc;
          sumSq += diff * diff;
          count += 1;
        }
      }
      out[idx] = count > 0 ? Math.sqrt(sumSq / count) : Number.NaN;
    }
  }

  return { data: out, width, height, bbox, cellSize, noDataValue: NaN, format: 'dem-roughness', name };
}
