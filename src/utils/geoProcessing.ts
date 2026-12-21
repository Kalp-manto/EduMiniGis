/**
 * 地理处理工具
 * 包含 DEM 平滑、等高线平滑、简化等算法
 */

/**
 * 高斯模糊核生成
 */
function gaussianKernel(size: number): number[][] {
  const kernel: number[][] = [];
  const sigma = size / 6; // 经验值，6σ 覆盖整个核
  const center = Math.floor(size / 2);
  let sum = 0;

  for (let i = 0; i < size; i++) {
    kernel[i] = [];
    for (let j = 0; j < size; j++) {
      const x = i - center;
      const y = j - center;
      const value = Math.exp(-(x * x + y * y) / (2 * sigma * sigma));
      kernel[i][j] = value;
      sum += value;
    }
  }

  // 归一化
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      kernel[i][j] /= sum;
    }
  }

  return kernel;
}

/**
 * DEM 预平滑（高斯模糊）
 * @param matrix 高程矩阵
 * @param kernelSize 核大小（3 | 5 | 7）
 * @param noDataValue 无数据值
 * @returns 平滑后的高程矩阵
 */
export function applyGaussianSmoothing(
  matrix: number[][],
  kernelSize: 3 | 5 | 7,
  noDataValue: number
): number[][] {
  const height = matrix.length;
  const width = matrix[0].length;
  const result: number[][] = Array.from({ length: height }, () => new Array(width));
  const kernel = gaussianKernel(kernelSize);
  const half = Math.floor(kernelSize / 2);

  for (let i = 0; i < height; i++) {
    for (let j = 0; j < width; j++) {
      if (matrix[i][j] === noDataValue || !Number.isFinite(matrix[i][j])) {
        result[i][j] = noDataValue;
        continue;
      }

      let sum = 0;
      let weightSum = 0;

      for (let ki = 0; ki < kernelSize; ki++) {
        const ni = i - half + ki;
        if (ni < 0 || ni >= height) continue;

        for (let kj = 0; kj < kernelSize; kj++) {
          const nj = j - half + kj;
          if (nj < 0 || nj >= width) continue;

          const value = matrix[ni][nj];
          if (value === noDataValue || !Number.isFinite(value)) continue;

          const weight = kernel[ki][kj];
          sum += value * weight;
          weightSum += weight;
        }
      }

      result[i][j] = weightSum > 0 ? sum / weightSum : matrix[i][j];
    }
  }

  return result;
}

/**
 * DEM 预平滑（扁平 double 缓冲版）
 *
 * 与 applyGaussianSmoothing 逐位等价（同样的核、同样的累加顺序、同样的
 * NoData / 非有限值跳过规则），区别只是矩阵按行优先一维存储，
 * 供 Worker 内直接处理 Float64Array、避免来回展开成 number[][]。
 *
 * 两者必须保持数值一致：scripts/verify-contour-equivalence.ts 有逐元素断言。
 */
export function applyGaussianSmoothingFlat(
  values: Float64Array,
  width: number,
  height: number,
  kernelSize: 3 | 5 | 7,
  noDataValue: number
): Float64Array {
  const result = new Float64Array(width * height);
  const kernel = gaussianKernel(kernelSize);
  const half = Math.floor(kernelSize / 2);

  for (let i = 0; i < height; i++) {
    const rowOffset = i * width;
    for (let j = 0; j < width; j++) {
      const center = values[rowOffset + j];
      if (center === noDataValue || !Number.isFinite(center)) {
        result[rowOffset + j] = noDataValue;
        continue;
      }

      let sum = 0;
      let weightSum = 0;

      for (let ki = 0; ki < kernelSize; ki++) {
        const ni = i - half + ki;
        if (ni < 0 || ni >= height) continue;
        const neighborOffset = ni * width;

        for (let kj = 0; kj < kernelSize; kj++) {
          const nj = j - half + kj;
          if (nj < 0 || nj >= width) continue;

          const value = values[neighborOffset + nj];
          if (value === noDataValue || !Number.isFinite(value)) continue;

          const weight = kernel[ki][kj];
          sum += value * weight;
          weightSum += weight;
        }
      }

      result[rowOffset + j] = weightSum > 0 ? sum / weightSum : center;
    }
  }

  return result;
}

/**
 * Chaikin 角切分算法（矢量平滑）
 * @param coordinates 坐标数组 [[x1,y1], [x2,y2], ...]
 * @param iterations 迭代次数（1 | 2 | 3）
 * @returns 平滑后的坐标数组
 */
export function chaikinSmooth(
  coordinates: number[][],
  iterations: 1 | 2 | 3
): number[][] {
  if (coordinates.length < 2) return coordinates;

  const count = coordinates.length;
  const flat = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    flat[i * 2] = coordinates[i][0];
    flat[i * 2 + 1] = coordinates[i][1];
  }
  const isClosed =
    count >= 4 &&
    Math.abs(coordinates[0][0] - coordinates[count - 1][0]) < 0.000001 &&
    Math.abs(coordinates[0][1] - coordinates[count - 1][1]) < 0.000001;
  const result = chaikinSmoothFlat(flat, count, isClosed, iterations);
  const out: number[][] = new Array(result.count);
  for (let i = 0; i < result.count; i++) {
    out[i] = [result.coords[i * 2], result.coords[i * 2 + 1]];
  }
  return out;
}

/**
 * Chaikin 角切分（扁平坐标版，供等高线大批量折线在 Worker / 主线程使用）
 *
 * - 开放折线：保留首尾端点，每段生成 Q、R 两个点（顶点数 2n）
 * - 闭合环（closed=true 且首尾坐标相同）：按环形首尾相接处理，最后重复首点闭合
 *   （顶点数 2*(n-1)+1），保证平滑后仍是闭合环且无缺口
 */
export function chaikinSmoothFlat(
  coords: Float64Array,
  count: number,
  closed: boolean,
  iterations: 1 | 2 | 3
): { coords: Float64Array; count: number } {
  if (count < 2) return { coords, count };
  let src = coords;
  let n = count;

  for (let iter = 0; iter < iterations; iter++) {
    const sameEnds =
      n >= 3 &&
      src[(n - 1) * 2] === src[0] &&
      src[(n - 1) * 2 + 1] === src[1];
    const isRing = closed && n >= 3;
    if (isRing) {
      const base = sameEnds ? n - 1 : n;
      if (base >= 2) {
        const outCount = base * 2 + 1;
        const out = new Float64Array(outCount * 2);
        let w = 0;
        for (let i = 0; i < base; i++) {
          const j = i + 1 === base ? 0 : i + 1;
          const x1 = src[i * 2];
          const y1 = src[i * 2 + 1];
          const x2 = src[j * 2];
          const y2 = src[j * 2 + 1];
          out[w++] = x1 * 0.75 + x2 * 0.25;
          out[w++] = y1 * 0.75 + y2 * 0.25;
          out[w++] = x1 * 0.25 + x2 * 0.75;
          out[w++] = y1 * 0.25 + y2 * 0.75;
        }
        out[w++] = out[0];
        out[w++] = out[1];
        src = out;
        n = outCount;
        continue;
      }
    }

    const outCount = n * 2;
    const out = new Float64Array(outCount * 2);
    let w = 0;
    out[w++] = src[0];
    out[w++] = src[1];
    for (let i = 0; i < n - 1; i++) {
      const x1 = src[i * 2];
      const y1 = src[i * 2 + 1];
      const x2 = src[(i + 1) * 2];
      const y2 = src[(i + 1) * 2 + 1];
      out[w++] = x1 * 0.75 + x2 * 0.25;
      out[w++] = y1 * 0.75 + y2 * 0.25;
      out[w++] = x1 * 0.25 + x2 * 0.75;
      out[w++] = y1 * 0.25 + y2 * 0.75;
    }
    out[w++] = src[(n - 1) * 2];
    out[w++] = src[(n - 1) * 2 + 1];
    src = out;
    n = outCount;
  }

  return { coords: src, count: n };
}

/**
 * Visvalingam-Whyatt 简化算法（面积法）
 * @param coordinates 坐标数组 [[x1,y1], [x2,y2], ...]
 * @param epsilon 面积阈值
 * @returns 简化后的坐标数组
 */
export function visvalingamSimplify(
  coordinates: number[][],
  epsilon: number
): number[][] {
  if (coordinates.length <= 2) return coordinates;

  const count = coordinates.length;
  const flat = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    flat[i * 2] = coordinates[i][0];
    flat[i * 2 + 1] = coordinates[i][1];
  }
  const result = visvalingamSimplifyFlat(flat, count, epsilon);
  const out: number[][] = new Array(result.count);
  for (let i = 0; i < result.count; i++) {
    out[i] = [result.coords[i * 2], result.coords[i * 2 + 1]];
  }
  return out;
}

/**
 * Visvalingam-Whyatt 简化（扁平坐标版 + 二叉最小堆）
 *
 * 原实现每移除一个点都对数组 sort 一次（O(n² log n)），长等高线会被卡住；
 * 这里改为「最小堆 + 版本号懒删除 + 双向链表」，复杂度 O(n log n)，语义不变：
 * 保留首尾端点，反复移除有效面积 ≤ epsilon 的最小面积顶点。
 */
export function visvalingamSimplifyFlat(
  coords: Float64Array,
  count: number,
  epsilon: number
): { coords: Float64Array; count: number } {
  if (count <= 2) return { coords, count };

  const n = count;
  const prev = new Int32Array(n);
  const next = new Int32Array(n);
  const active = new Uint8Array(n).fill(1);
  const version = new Uint32Array(n);
  const area = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    prev[i] = i - 1;
    next[i] = i < n - 1 ? i + 1 : -1;
  }
  area[0] = Infinity;
  area[n - 1] = Infinity;

  const triArea = (a: number, b: number, c: number): number => {
    const ax = coords[a * 2];
    const ay = coords[a * 2 + 1];
    const bx = coords[b * 2];
    const by = coords[b * 2 + 1];
    const cx = coords[c * 2];
    const cy = coords[c * 2 + 1];
    return Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
  };
  for (let i = 1; i < n - 1; i++) {
    area[i] = triArea(i - 1, i, i + 1);
  }

  // 二叉最小堆（并行数组，避免每个顶点创建对象）
  let cap = Math.max(16, n * 2);
  let size = 0;
  let heapIdx = new Int32Array(cap);
  let heapKey = new Float64Array(cap);
  let heapVer = new Uint32Array(cap);

  const grow = () => {
    cap *= 2;
    const ni = new Int32Array(cap);
    ni.set(heapIdx);
    heapIdx = ni;
    const nk = new Float64Array(cap);
    nk.set(heapKey);
    heapKey = nk;
    const nv = new Uint32Array(cap);
    nv.set(heapVer);
    heapVer = nv;
  };
  const swap = (i: number, j: number) => {
    const ti = heapIdx[i];
    heapIdx[i] = heapIdx[j];
    heapIdx[j] = ti;
    const tk = heapKey[i];
    heapKey[i] = heapKey[j];
    heapKey[j] = tk;
    const tv = heapVer[i];
    heapVer[i] = heapVer[j];
    heapVer[j] = tv;
  };
  const push = (idx: number, key: number, ver: number) => {
    if (size >= cap) grow();
    let i = size++;
    heapIdx[i] = idx;
    heapKey[i] = key;
    heapVer[i] = ver;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapKey[p] <= heapKey[i]) break;
      swap(p, i);
      i = p;
    }
  };
  const popRoot = () => {
    size -= 1;
    if (size > 0) {
      heapIdx[0] = heapIdx[size];
      heapKey[0] = heapKey[size];
      heapVer[0] = heapVer[size];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= size) break;
        const r = l + 1;
        const m = r < size && heapKey[r] < heapKey[l] ? r : l;
        if (heapKey[i] <= heapKey[m]) break;
        swap(i, m);
        i = m;
      }
    }
  };

  for (let i = 1; i < n - 1; i++) push(i, area[i], 0);

  while (size > 0) {
    const idx = heapIdx[0];
    const key = heapKey[0];
    const ver = heapVer[0];
    popRoot();
    if (!active[idx] || ver !== version[idx]) continue;
    if (key > epsilon) break;

    active[idx] = 0;
    const p = prev[idx];
    const q = next[idx];
    if (p >= 0) next[p] = q;
    if (q >= 0) prev[q] = p;

    if (p > 0) {
      version[p] += 1;
      area[p] = triArea(prev[p], p, next[p]);
      push(p, area[p], version[p]);
    }
    if (q >= 0 && q < n - 1) {
      version[q] += 1;
      area[q] = triArea(prev[q], q, next[q]);
      push(q, area[q], version[q]);
    }
  }

  let outCount = 0;
  for (let i = 0; i < n; i++) if (active[i]) outCount += 1;
  const out = new Float64Array(outCount * 2);
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (!active[i]) continue;
    out[w++] = coords[i * 2];
    out[w++] = coords[i * 2 + 1];
  }
  return { coords: out, count: outCount };
}

/**
 * 计算坐标数组的总节点数
 */
export function countTotalNodes(featureCollection: any): number {
  let count = 0;
  if (featureCollection?.features) {
    for (const feature of featureCollection.features) {
      if (feature?.geometry?.coordinates) {
        const coords = feature.geometry.coordinates;
        if (Array.isArray(coords[0][0])) {
          for (const ring of coords) {
            count += ring.length;
          }
        } else {
          count += coords.length;
        }
      }
    }
  }
  return count;
}

/**
 * 等高线处理完整流水线
 */
export interface ContourProcessOptions {
  enablePreSmoothing: boolean;
  kernelSize: 3 | 5 | 7;
  enableVectorSmoothing: boolean;
  iterations: 1 | 2 | 3;
  enableSimplification: boolean;
  simplifyAlgo: 'visvalingam' | 'douglas-peucker';
  epsilon: number;
}

export interface ContourProcessResult {
  featureCollection: any;
  nodeCountBefore: number;
  nodeCountAfter: number;
}
