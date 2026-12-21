/**
 * Jenks 自然断点分类算法（用于综合适宜性得分 Y 的三级区划）
 *
 * 论文未给出 Y 的综合分级阈值，开发默认采用 Jenks 自然断点法分为 3 类
 * （最适宜 / 适宜 / 不适宜）。该算法使组内方差之和最小、组间方差最大，
 * 从而在数据自然分布的断点处切分，得到全局最优的分级边界。
 *
 * 说明：
 *   - 自然断点即一维 k-means（Ckmeans）的精确解，现委托给成熟库
 *     `simple-statistics` 的 `ckmeans`（ISC 许可证，gzip 约 0.8 KB）实现；
 *     本文件只负责抽样保护、退化兜底与区间语义适配。
 *   - 本文件为纯函数，输入为有效像元的值数组，输出 k 个类的上下边界。
 */
import { ckmeans } from 'simple-statistics';
import type { ReclassRange } from '../types/raster';
import { isNoData } from './raster/rasterGrid';

/**
 * Jenks 自然断点：把一组数值划分为 k 类，返回每类区间（闭区间 [min,max]）。
 *
 * @param values 参与分类的取值数组（应去除 NoData/NaN）
 * @param k 分类数（默认 3）
 * @returns 长度为 k 的区间数组，按数值升序排列；数值不足 k 个不同值时退化为逐点分桶。
 *
 * 【待补充】：
 *   - 大数据量时（>数十万有效像元）可抽样（如每 200 个像元取 1）后分类，断点近似；或卸载到 Worker。
 *   - 算法默认按出现频率加权（出现次数多的值影响更大），如需按面积/权重可扩展。
 */
/**
 * 【性能保护】Jenks 1D-DP 复杂度 O(k·n²)。若直接对百万级有效像元跑会对 n² 爆炸导致页面卡死，
 * 因此对超大数据做等距抽样至至多 JENKS_SAMPLE_MAX 个点（保持值分布，断点近似足够）。
 * 正式敏感分析如需精确断点，可在作物配置里显式指定 yBreaks。
 * 更多优化（Worker / 分桶直方图穷举）见文件头注释的【待补充】。
 */
const JENKS_SAMPLE_MAX = 6000;

export function jenksBreaks(values: number[], k = 3): ReclassRange[] {
  // —— 大数据抽样保护：n 超限先等距抽样，避免 O(k·n²) DP 卡死 ——
  const n0 = values.length;
  let sample = values;
  if (n0 > JENKS_SAMPLE_MAX) {
    sample = [];
    const step = Math.ceil(n0 / JENKS_SAMPLE_MAX);
    for (let i = 0; i < n0; i += step) sample.push(values[i]!);
    if (sample[sample.length - 1]! !== values[n0 - 1]!) sample.push(values[n0 - 1]!);
  }
  const data = sample.slice().sort((a, b) => a - b);
  const n = data.length;

  // 样本不足时退化为按分位数切分，保证接口始终返回 k 段
  if (n < k || new Set(data).size < k) {
    return quantileBreaks(data, k);
  }

  // Ckmeans = 一维 k-means 精确解（全局最小 SSE），由 simple-statistics 提供
  const clusters = ckmeans(data, k);

  // 区间取 [本类首值, 下一类首值)，末类上界 +∞。
  // reclassify 使用 [min, max) + 首个命中，这样能精确复现库给出的聚类归属。
  return clusters.map((cluster, c) => ({
    min: cluster[0]!,
    max: c === k - 1 ? Number.POSITIVE_INFINITY : clusters[c + 1]![0]!,
    score: c + 1, // 从低到高映射 1..k（不适宜→最适宜）
  }));
}

/** 分位数兜底分段（数据不足或值种类不足时使用） */
function quantileBreaks(sorted: number[], k: number): ReclassRange[] {
  const n = sorted.length;
  const out: ReclassRange[] = [];
  if (n === 0) return out;
  let prev = sorted[0];
  for (let c = 0; c < k; c++) {
    const idx = Math.min(n - 1, Math.round(((c + 1) / k) * n) - 1);
    const up = sorted[idx];
    out.push({
      min: prev,
      max: c === k - 1 ? Number.POSITIVE_INFINITY : sorted[Math.min(n - 1, idx + 1)],
      score: c + 1,
    });
    prev = up;
  }
  return out;
}

/** 从栅格提取全部有效像元取值数组（供 jenksBreaks 使用） */
export function collectValidValues(grid: { data: Float32Array; noDataValue: number }): number[] {
  const out: number[] = [];
  const { data, noDataValue } = grid;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!isNoData(v, noDataValue)) out.push(v);
  }
  return out;
}