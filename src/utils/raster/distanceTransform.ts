/**
 * 距离栅格（P1）：到最近要素像元的欧氏距离
 *
 * - 输入要素掩码（0/1），输出每个像元到最近要素像元的距离；
 * - 以 DEM 中心纬度把像元的经纬度间距换算为米，行方向按纬度余弦修正；
 * - 使用 Felzenszwalb & Huttenlocher 精确欧氏距离变换，误差仅来自浮点。
 */
import type { Feature } from 'geojson';
import type { RasterGrid } from '../../types/raster';
import { maskFromFeatures } from './rasterMask';

export interface DistanceOptions {
  /** 距离单位：meters（默认，按纬度换算）或 cells（像元数） */
  unit?: 'meters' | 'cells';
  /** 距离上限（同单位），超过则记为上限值，便于渲染 */
  maxDistance?: number;
  /** 输出栅格名称 */
  name?: string;
}

/** 一维平方距离变换（抛物线包络），O(n)；输入输出均为米² */
function edt1dSquared(fMeters: Float64Array, n: number, step: number): Float64Array {
  const d = new Float64Array(n);
  const s2 = step * step;
  const FAR = 1e12;
  // 只把「可达」的索引纳入抛物线包络；不可达索引不参与，避免全部相等时退化为 0
  const idxs: number[] = [];
  for (let i = 0; i < n; i++) if (fMeters[i] < FAR / 2) idxs.push(i);
  if (!idxs.length) {
    d.fill(FAR);
    return d;
  }
  const m = idxs.length;
  const v = new Int32Array(m);
  const z = new Float64Array(m + 1);
  let k = 0;
  v[0] = idxs[0];
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let j = 1; j < m; j++) {
    const q = idxs[j];
    const fq = fMeters[q] / s2;
    let s =
      (fq + q * q - (fMeters[v[k]] / s2 + v[k] * v[k])) / (2 * (q - v[k]));
    while (s <= z[k]) {
      k -= 1;
      s = (fq + q * q - (fMeters[v[k]] / s2 + v[k] * v[k])) / (2 * (q - v[k]));
    }
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k += 1;
    const dq = q - v[k];
    // 结果 = 该抛物线顶点的初值 + 一维位移²，两趟叠加才得到二维欧氏距离
    d[q] = fMeters[v[k]] + dq * dq * s2;
  }
  return d;
}

/**
 * 计算到最近要素像元的距离。
 * @param grid 承载体（提供尺寸、bbox、cellSize）
 * @param mask 要素掩码，非 0 视为要素
 */
export function distanceToMask(
  grid: RasterGrid,
  mask: ArrayLike<number>,
  options: DistanceOptions = {}
): RasterGrid {
  const { width, height, bbox, cellSize } = grid;
  const unit = options.unit ?? 'meters';
  const n = width * height;
  const useCells = unit === 'cells';

  const latDeg = (bbox[3] + bbox[1]) / 2;
  const mX = useCells ? 1 : 111320 * Math.cos((latDeg * Math.PI) / 180);
  const mY = useCells ? 1 : 110540;
  const dx = useCells ? 1 : cellSize.x * mX;
  const dy = useCells ? 1 : cellSize.y * mY;
  // 用一个足够大的有限值代替 Infinity，避免抛物线包络运算出现 NaN
  const INF = 1e12;

  // 初始化：要素像元 = 0，其余 = INF
  const flat = new Float64Array(n);
  let featureCells = 0;
  for (let i = 0; i < n; i++) {
    const isFeature = mask[i] > 0;
    flat[i] = isFeature ? 0 : INF;
    if (isFeature) featureCells += 1;
  }

  // 先沿列（y）做一维变换
  const colBuf = new Float64Array(height);
  for (let col = 0; col < width; col++) {
    for (let row = 0; row < height; row++) colBuf[row] = flat[row * width + col];
    const d = edt1dSquared(colBuf, height, dy);
    for (let row = 0; row < height; row++) flat[row * width + col] = d[row];
  }

  // 再沿行（x）做一维变换
  const rowBuf = new Float64Array(width);
  const out = new Float32Array(n);
  const cap = options.maxDistance;
  const noFeature = cap ?? Number.POSITIVE_INFINITY;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) rowBuf[col] = flat[row * width + col];
    const d = edt1dSquared(rowBuf, width, dx);
    for (let col = 0; col < width; col++) {
      if (!featureCells) {
        out[row * width + col] = noFeature;
        continue;
      }
      const value = Math.sqrt(d[col]);
      out[row * width + col] =
        cap !== undefined && value > cap ? cap : value >= 1e5 ? noFeature : value;
    }
  }

  return {
    data: out,
    width,
    height,
    bbox,
    cellSize,
    noDataValue: cap ?? Number.POSITIVE_INFINITY,
    format: useCells ? 'distance-cells' : 'distance-meters',
    name: options.name ?? '距离栅格',
  };
}

/** 掩膜内有效像元数 */
function countMask(mask: ArrayLike<number>): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]! > 0) n += 1;
  return n;
}

/**
 * 到河道/河网的距离栅格。
 * @param streamMask 河网掩膜（非 0 视为河道像元），可由 maskFromValues 从河网栅格生成
 */
export function distanceToRiver(
  grid: RasterGrid,
  streamMask: ArrayLike<number>,
  options: DistanceOptions = {}
): RasterGrid {
  if (!countMask(streamMask)) throw new Error('河网掩膜为空，无法计算到河道距离；请先提取河网');
  return distanceToMask(grid, streamMask, { ...options, name: options.name ?? '到河道距离' });
}

/**
 * 到任意矢量要素（点/线/面）的距离栅格，内部先栅格化为掩膜再变换。
 * 用于「距断层距离」「距道路距离」「到居民点距离」等因子。
 */
export function distanceToFeatures(
  grid: RasterGrid,
  features: Feature[],
  options: DistanceOptions = {}
): RasterGrid {
  const mask = maskFromFeatures(grid, features);
  return distanceToMask(grid, mask, { ...options, name: options.name ?? '到要素距离' });
}
