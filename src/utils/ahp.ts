/**
 * AHP 权重计算与一致性检验
 *
 * 论文《基于GIS的浙江山核桃栽植综合区划》采用层次分析法（AHP）确定 9 个指标权重，
 * 权重向量和≈1.0001、一致性比率 CR=0.0024<0.1。本模块实现：
 *   - 由判断矩阵构造归一化权重（行几何平均 → 归一化，即特征向量法的近似解）
 *   - 计算 λmax、CI、RI、CR 并判断是否通过一致性检验
 *   - 生成/校验一致性时可直接用论文权重反推判断矩阵
 *
 * 参考：Saaty 判断矩阵标度 1~9（1=同等重要，9=极端重要）。
 */
import type { AhpResult } from '../types/plant';

/** 随机一致性指标 RI（Saaty 查找表，按矩阵阶数 n） */
const RI_TABLE: Record<number, number> = {
  1: 0,
  2: 0,
  3: 0.58,
  4: 0.9,
  5: 1.12,
  6: 1.24,
  7: 1.32,
  8: 1.41,
  9: 1.45,
  10: 1.49,
};

/** n 阶判断矩阵的 RI */
function riFor(n: number): number {
  return RI_TABLE[n] ?? 1.49;
}

/**
 * 由 n×n 判断矩阵计算 AHP 权重并做一致性检验。
 *
 * @param matrix 判断矩阵：matrix[i][j] = 指标 i 相对指标 j 的重要度（1..9），
 *               且满足 matrix[j][i] = 1 / matrix[i][j]，对角线为 1。
 *
 * 算法（特征向量法近似）：
 *   1. 对每行求几何平均 gm_i = (∏_j a_ij)^(1/n)
 *   2. 归一化得权重 w_i = gm_i / Σgm
 *   3. 由 Aw = λmax·w 反解 λmax，进而 CI、CR = CI / RI
 */
export function ahpCalculate(matrix: number[][]): AhpResult {
  const n = matrix.length;
  if (n === 0) throw new Error('判断矩阵为空');

  // 1. 行几何平均
  const geo = new Array<number>(n).fill(1);
  for (let i = 0; i < n; i++) {
    let prod = 1;
    for (let j = 0; j < n; j++) prod *= matrix[i][j] || 1;
    geo[i] = Math.pow(prod, 1 / n);
  }
  const total = geo.reduce((a, b) => a + b, 0);

  // 2. 归一化权重
  const weights = geo.map((g) => g / total);
  const weightSum = weights.reduce((a, b) => a + b, 0);

  // 3. λmax = (1/n) * Σ_i ( (A·w)_i / w_i )
  let lambdaMax = 0;
  for (let i = 0; i < n; i++) {
    let aw = 0;
    for (let j = 0; j < n; j++) aw += matrix[i][j] * weights[j];
    // 权重非 0 时累加；若权重为 0 跳过该行（高度退化）
    if (weights[i] > 1e-12) lambdaMax += aw / weights[i];
  }
  lambdaMax /= n;

  const ci = (lambdaMax - n) / (n - 1);
  const ri = riFor(n);
  const cr = ri === 0 ? 0 : ci / ri;

  return {
    weights,
    weightSum,
    lambdaMax,
    ci,
    ri,
    cr,
    consistent: cr < 0.1,
  };
}

/**
 * 由给定权重向量反推一致的判断矩阵（用于内置论文权重回显给编辑器）。
 *
 * 【待补充/说明】：
 *   - 由权重直接构造的是理想一致判断矩阵（a_ij = w_i / w_j），其 CR≈0，
 *     论文 CR=0.0024 是专家打分明细的结果，本文演示时优先让用户直接录入权重或打分。
 *   - 若需严格复现论文 CR=0.0024，需提供其实际判断矩阵，此处【待补充】。
 */
export function buildMatrixFromWeights(weights: number[]): number[][] {
  const n = weights.length;
  return weights.map((_, i) => weights.map((_, j) => (weights[j] === 0 ? 1 : weights[i] / weights[j])));
}

/**
 * 归一化权重数组到和为 1（供 front-end 编辑/校验使用）。
 * 额外提供论文 9 权重可用于快速回填编辑器。
 */
export function normalizeWeights(weights: number[]): number[] {
  const s = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => w / s);
}