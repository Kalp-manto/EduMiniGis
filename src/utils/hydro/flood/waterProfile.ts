/**
 * 分河段水位（P1-5）：沿流向把「河源水深 → 出口水深」插值到每个河道像元，
 * 再顺流向传播给所有汇入该河段的陆域像元，供淹没模拟逐像元取用。
 *
 * 与 HAND 的关系：
 * - HAND 已给出每个像元汇入的河道基准高程 drainElev；
 * - 本模块只负责给出「该像元应使用多大的河槽水深 d0」；
 * - 二者相加即得逐像元水面高程：wse = drainElev + channelDepth。
 *
 * 插值基准：
 * - 'accum'（默认，需传入汇流累积量）：log(accum) 归一化，河源 → 出口；
 * - 'elevation'（无累积量时的退化方案）：河道高程归一化，高处 → 低处。
 */
import type { HydroGrid } from '../hydroCore';
import { d8Step } from '../hydroCore';

export type WaterProfileBasis = 'accum' | 'elevation';

export interface WaterProfileOptions {
  /** 河源（上游）河槽水深（m） */
  upstreamDepth: number;
  /** 出口（下游）河槽水深（m） */
  downstreamDepth: number;
  /** 插值基准，默认 accum（未提供汇流累积量时自动退化为 elevation） */
  basis?: WaterProfileBasis;
}

export interface WaterProfileResult {
  /** 逐像元应使用的河槽水深（m），NaN = 不汇入河网 */
  channelDepth: Float32Array;
  /** 河道像元数 */
  streamCells: number;
  /** 参与插值的有效像元数 */
  validCells: number;
  /** 河源 / 出口水深（m） */
  upstreamDepth: number;
  downstreamDepth: number;
  /** 河道像元水深范围（m） */
  minDepth: number;
  maxDepth: number;
  basis: WaterProfileBasis;
}

/**
 * 构造逐像元河槽水深。
 * @param direction D8 流向（ESRI 编码）
 * @param streamMask 河道掩膜（1 = 河道）
 * @param zFill 填洼后高程，用于保证「下游先算」；缺省用原始高程
 * @param accumulation 汇流累积量，提供时按 log(accum) 插值
 */
export function buildChannelDepthGrid(
  grid: HydroGrid,
  direction: Uint8Array,
  streamMask: Uint8Array,
  options: WaterProfileOptions,
  zFill?: Float32Array,
  accumulation?: Float32Array
): WaterProfileResult {
  const { cols, rows, noData } = grid;
  const n = cols * rows;
  const isNoData = (v: number) => v === noData || !Number.isFinite(v);

  const upstream = options.upstreamDepth;
  const downstream = options.downstreamDepth;
  if (!Number.isFinite(upstream) || !Number.isFinite(downstream)) {
    throw new Error('河源/出口水深必须是数字');
  }
  if (upstream < 0 || downstream < 0) throw new Error('河槽水深不能为负');
  const useAccum = options.basis !== 'elevation' && !!accumulation;
  const basis: WaterProfileBasis = useAccum ? 'accum' : 'elevation';

  const z = zFill ?? grid.elevations;

  // 1) 河道像元的水深插值参数 t（0 = 河源，1 = 出口）
  const t = new Float32Array(n).fill(Number.NaN);
  let streamCells = 0;
  let minKey = Infinity;
  let maxKey = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!streamMask[i] || isNoData(z[i])) continue;
    streamCells++;
    const key = useAccum ? Math.log1p(Math.max(0, accumulation![i] ?? 0)) : z[i];
    if (key < minKey) minKey = key;
    if (key > maxKey) maxKey = key;
  }
  if (!streamCells) throw new Error('河网为空，无法构造分河段水位；请先提取河网');

  const span = maxKey - minKey;
  for (let i = 0; i < n; i++) {
    if (!streamMask[i] || isNoData(z[i])) continue;
    const key = useAccum ? Math.log1p(Math.max(0, accumulation![i] ?? 0)) : z[i];
    // accum：值越大越下游；elevation：高程越低越下游
    const ratio = span > 0 ? (key - minKey) / span : 1;
    t[i] = useAccum ? ratio : 1 - ratio;
  }

  // 2) 河道像元先赋水深，再沿「上游 → 下游」反向邻接向上游传播
  const channelDepth = new Float32Array(n).fill(Number.NaN);
  for (let i = 0; i < n; i++) {
    if (streamMask[i] && Number.isFinite(t[i])) {
      channelDepth[i] = upstream + (downstream - upstream) * t[i]!;
    }
  }

  // 反向邻接（CSR）：记录每个像元的上游像元，避免依赖高程排序（平坦区高程相同会错序）
  const hasDown = new Uint8Array(n);
  const target = new Int32Array(n);
  const inDegree = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    if (isNoData(z[i])) continue;
    const code = direction[i]!;
    if (code === 0) continue;
    const row = (i / cols) | 0;
    const col = i - row * cols;
    const [dr, dc] = d8Step(code);
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
    const j = nr * cols + nc;
    target[i] = j;
    hasDown[i] = 1;
    inDegree[j]++;
  }
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + inDegree[i];
  const cursor = start.slice(0, n);
  const upstreamList = new Int32Array(start[n]);
  for (let i = 0; i < n; i++) {
    if (!hasDown[i]) continue;
    upstreamList[cursor[target[i]!]!++] = i;
  }

  const stack: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(channelDepth[i])) stack.push(i);
  while (stack.length) {
    const u = stack.pop()!;
    for (let k = start[u]!; k < start[u + 1]!; k++) {
      const up = upstreamList[k]!;
      if (Number.isFinite(channelDepth[up])) continue;
      channelDepth[up] = channelDepth[u]!;
      stack.push(up);
    }
  }

  // 3) 统计
  let validCells = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(channelDepth[i])) validCells++;

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!streamMask[i]) continue;
    const d = channelDepth[i]!;
    if (!Number.isFinite(d)) continue;
    if (d < minDepth) minDepth = d;
    if (d > maxDepth) maxDepth = d;
  }

  return {
    channelDepth,
    streamCells,
    validCells,
    upstreamDepth: upstream,
    downstreamDepth: downstream,
    minDepth: Number.isFinite(minDepth) ? minDepth : upstream,
    maxDepth: Number.isFinite(maxDepth) ? maxDepth : downstream,
    basis,
  };
}
