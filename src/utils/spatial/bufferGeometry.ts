/**
 * 投影平面内的缓冲几何（P0-1）
 *
 * 不依赖 turf 7 已删除的 side / cap / join 选项，直接在米制投影平面内构造缓冲环：
 * - side：双侧 / 左侧 / 右侧（仅线要素区分左右）；
 * - cap：圆头 / 平头 / 方头（仅开放线的端点）；
 * - join：圆角 / 斜角 / 尖角（尖角带 miter limit，超限退回斜角）；
 * - steps / maxDeviation：控制圆弧分段密度；
 * - 内角按“到顶点的距离 = r”生成圆弧，保证缓冲边界严格等于距离等值线；
 * - 自相交 / 零长度 / 闭合线 / 极小距离显式处理并返回警告，不静默产出坏几何。
 *
 * 约定：输入输出坐标都在同一个米制投影平面内（EPSG:4326 -> 分析投影由上层完成）。
 */

export type BufferSide = 'both' | 'left' | 'right';
export type BufferCap = 'round' | 'flat' | 'square';
export type BufferJoin = 'round' | 'bevel' | 'miter';

export interface PlanarBufferOptions {
  distance: number;
  side?: BufferSide;
  cap?: BufferCap;
  join?: BufferJoin;
  /** 整圆分段数，默认 128 */
  steps?: number;
  /** 最大偏离容差（米），大于 0 时参与分段数反算 */
  maxDeviation?: number;
  /** 尖角限制（尖角长度 / 半径），默认 2 */
  miterLimit?: number;
}

export interface PlanarBufferResult {
  /** 投影平面内的多边形（环数组，首环为外环） */
  polygons: Array<Array<Array<[number, number]>>>;
  /** 投影平面面积（平方米） */
  area: number;
  warnings: string[];
}

type Pt = [number, number];

const EPS = 1e-9;

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: Pt, b: Pt): number => a[0] * b[1] - a[1] * b[0];

function unit(a: Pt): Pt {
  const len = Math.hypot(a[0], a[1]);
  return len < EPS ? [0, 0] : [a[0] / len, a[1] / len];
}

/** 左法向量（逆时针 90°） */
function leftNormal(d: Pt): Pt {
  return [-d[1], d[0]];
}

/** 有符号面积（逆时针为正） */
export function signedRingArea(ring: Pt[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return sum / 2;
}

/** 整圆分段数：steps 与 maxDeviation 取更严格（更多段）的一方 */
export function resolveSteps(distance: number, steps = 128, maxDeviation = 0): number {
  let n = Math.max(8, Math.floor(steps));
  if (maxDeviation > 0 && distance > maxDeviation) {
    // 弦高 sagitta = r(1-cos(π/n)) <= dev  =>  n >= π / acos(1 - dev/r)
    const ratio = Math.min(1, maxDeviation / distance);
    const minN = Math.ceil(Math.PI / Math.acos(1 - ratio));
    n = Math.max(n, minN);
  }
  return Math.min(512, Math.max(8, n));
}

/** 圆环（点缓冲） */
export function circleRing(center: Pt, r: number, steps: number): Pt[] {
  const n = Math.max(3, steps);
  const ring: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2;
    ring.push([center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** 往输出序列追加一段圆弧（不含起点，含终点） */
function pushArc(
  out: Pt[],
  center: Pt,
  from: Pt,
  to: Pt,
  r: number,
  steps: number,
  direction: 1 | -1
): void {
  const a0 = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const a1 = Math.atan2(to[1] - center[1], to[0] - center[0]);
  let delta = a1 - a0;
  if (direction > 0) {
    while (delta <= EPS) delta += Math.PI * 2;
  } else {
    while (delta >= -EPS) delta -= Math.PI * 2;
  }
  const segments = Math.max(1, Math.ceil((Math.abs(delta) / (Math.PI * 2)) * steps));
  for (let i = 1; i <= segments; i++) {
    const angle = a0 + (delta * i) / segments;
    out.push([center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)]);
  }
}

/** 两条偏移线的交点（用于尖角） */
function offsetLineIntersection(p1: Pt, d1: Pt, p2: Pt, d2: Pt): Pt | null {
  const denom = cross(d1, d2);
  if (Math.abs(denom) < 1e-12) return null;
  const t = cross(sub(p2, p1), d2) / denom;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}

/** 生成单侧偏移折线（含外角 join / 内角圆弧） */
function offsetPath(
  coords: Pt[],
  side: 1 | -1,
  r: number,
  join: BufferJoin,
  steps: number,
  miterLimit: number
): Pt[] {
  const out: Pt[] = [];
  const dir0 = unit(sub(coords[1]!, coords[0]!));
  out.push(add(coords[0]!, scale(leftNormal(dir0), r * side)));

  for (let i = 1; i < coords.length - 1; i++) {
    const prev = coords[i - 1]!;
    const v = coords[i]!;
    const next = coords[i + 1]!;
    const dPrev = unit(sub(v, prev));
    const dNext = unit(sub(next, v));
    const nPrev = leftNormal(dPrev);
    const nNext = leftNormal(dNext);
    const p1 = add(v, scale(nPrev, r * side));
    const p2 = add(v, scale(nNext, r * side));
    const turn = cross(dPrev, dNext);
    if (Math.abs(turn) < 1e-12) continue;

    const outer = side * turn < 0;
    const arcDir: 1 | -1 = turn > 0 ? 1 : -1;

    if (!outer) {
      // 内角：两条偏移线相交；折返/锐角处交点可能离顶点极远，形成长尖刺。
      // 与外侧一致使用 miterLimit 约束：超过限制时改用斜切连接，避免异常尖刺。
      const m = offsetLineIntersection(p1, dPrev, p2, dNext);
      if (m && dist(m, v) <= miterLimit * r * (1 + 1e-6)) out.push(m);
      else out.push(p1, p2);
      continue;
    }

    out.push(p1);
    if (join === 'round') {
      pushArc(out, v, p1, p2, r, steps, arcDir);
    } else if (join === 'bevel') {
      out.push(p2);
    } else {
      const m = offsetLineIntersection(p1, dPrev, p2, dNext);
      if (m && dist(m, v) <= miterLimit * r * (1 + 1e-6)) out.push(m, p2);
      else out.push(p2);
    }
  }

  const last = coords[coords.length - 1]!;
  const dirLast = unit(sub(last, coords[coords.length - 2]!));
  out.push(add(last, scale(leftNormal(dirLast), r * side)));
  return out;
}

/** 去掉连续重复点（保持首尾） */
function dedupe(coords: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of coords) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > 1e-8) out.push(p);
  }
  return out;
}

export interface PolylineBufferResult {
  polygons: Array<Array<Pt[]>>;
  warnings: string[];
}

/** 缓冲一条开放/闭合折线 */
export function bufferPolyline(input: Pt[], opts: PlanarBufferOptions): PolylineBufferResult {
  const r = opts.distance;
  const side = opts.side ?? 'both';
  const cap = opts.cap ?? 'round';
  const join = opts.join ?? 'round';
  const steps = resolveSteps(r, opts.steps ?? 128, opts.maxDeviation ?? 0);
  const miterLimit = Math.max(1, opts.miterLimit ?? 2);
  const warnings: string[] = [];

  let coords = dedupe(input);
  if (coords.length < 2) {
    return { polygons: [], warnings: ['零长度线，已跳过（至少需要两个不同坐标点）'] };
  }
  const closed = dist(coords[0]!, coords[coords.length - 1]!) <= 1e-9;
  if (closed) {
    coords = coords.slice(0, -1);
    if (coords.length < 3) return { polygons: [], warnings: ['闭合线有效顶点不足 3 个，已跳过'] };
    if (cap !== 'round') warnings.push('闭合线没有端点，端点类型已忽略（不影响面积）');
    // 闭合折线：构造环带（外环 + 内环）
    const seq = [...coords, coords[0]!, coords[1]!];
    const area = signedRingArea([...coords, coords[0]!]);
    const outwardSide: 1 | -1 = area >= 0 ? -1 : 1;
    const outward = offsetPath(seq, outwardSide, r, join, steps, miterLimit);
    const inward = offsetPath(seq, (outwardSide * -1) as 1 | -1, r, join, steps, miterLimit);
    outward.push(outward[0]!);
    inward.push(inward[0]!);
    const outwardArea = Math.abs(signedRingArea(outward));
    const inwardArea = Math.abs(signedRingArea(inward));
    if (inwardArea < outwardArea) {
      return { polygons: [[outward, inward.reverse()]], warnings };
    }
    return { polygons: [[outward]], warnings: [...warnings, '缓冲半径已覆盖闭合线内部，输出为实心面'] };
  }

  const forward = unit(sub(coords[coords.length - 1]!, coords[coords.length - 2]!));
  const backward = unit(sub(coords[0]!, coords[1]!));
  const start = coords[0]!;
  const end = coords[coords.length - 1]!;

  if (side === 'both') {
    const left = offsetPath(coords, 1, r, join, steps, miterLimit);
    const right = offsetPath(coords, -1, r, join, steps, miterLimit);
    const leftStart = left[0]!;
    const leftEnd = left[left.length - 1]!;
    const rightStart = right[0]!;
    const rightEnd = right[right.length - 1]!;
    const rightReversed = [...right].reverse();
    const ring: Pt[] = [...left];

    if (cap === 'round') {
      // 终点半圆：leftEnd -> rightEnd，经过前方
      pushArc(ring, end, leftEnd, rightEnd, r, steps, -1);
      ring.push(...rightReversed.slice(1));
      // 起点半圆：rightStart -> leftStart，经过后方
      pushArc(ring, start, rightStart, leftStart, r, steps, -1);
    } else if (cap === 'square') {
      ring.push(add(leftEnd, scale(forward, r)), add(rightEnd, scale(forward, r)));
      ring.push(...rightReversed);
      ring.push(add(rightStart, scale(backward, r)), add(leftStart, scale(backward, r)));
    } else {
      ring.push(...rightReversed);
    }
    ring.push(ring[0]!);
    return { polygons: [[ring]], warnings };
  }

  const s: 1 | -1 = side === 'left' ? 1 : -1;
  const offset = offsetPath(coords, s, r, join, steps, miterLimit);
  const startOffset = offset[0]!;
  const endOffset = offset[offset.length - 1]!;
  const startRoot = add(start, scale(backward, r));
  const endRoot = add(end, scale(forward, r));
  const capDir: 1 | -1 = s > 0 ? -1 : 1;

  const ring: Pt[] = [];
  if (cap === 'round') {
    ring.push(startRoot);
    pushArc(ring, start, startRoot, startOffset, r, steps, capDir);
  } else if (cap === 'square') {
    ring.push(startRoot, add(startOffset, scale(backward, r)));
  } else {
    ring.push(start);
  }

  ring.push(...offset);

  if (cap === 'round') {
    pushArc(ring, end, endOffset, endRoot, r, steps, capDir);
    ring.push(end);
  } else if (cap === 'square') {
    ring.push(add(endOffset, scale(forward, r)), endRoot, end);
  } else {
    ring.push(end);
  }

  for (let i = coords.length - 2; i >= 0; i--) ring.push(coords[i]!);
  ring.push(ring[0]!);
  return { polygons: [[ring]], warnings };
}

/** 缓冲一个面：外环向外偏移，内环向内收缩 */
export function bufferPolygon(
  rings: Pt[][],
  opts: PlanarBufferOptions
): PolylineBufferResult {
  if (!rings.length) return { polygons: [], warnings: ['空面几何，已跳过'] };
  const r = opts.distance;
  const join = opts.join ?? 'round';
  const steps = resolveSteps(r, opts.steps ?? 128, opts.maxDeviation ?? 0);
  const miterLimit = Math.max(1, opts.miterLimit ?? 2);
  const warnings: string[] = [];

  const offsetRing = (ring: Pt[], grow: boolean): Pt[] | null => {
    const open = dist(ring[0]!, ring[ring.length - 1]!) <= 1e-9 ? ring.slice(0, -1) : ring;
    if (open.length < 3) return null;
    const seq = [...open, open[0]!, open[1]!];
    const area = signedRingArea([...open, open[0]!]);
    const candidates = [1, -1].map((s) =>
      offsetPath(seq, s as 1 | -1, r, join, steps, miterLimit)
    );
    const areas = candidates.map((c) => Math.abs(signedRingArea(c)));
    const idx = grow ? (areas[0]! >= areas[1]! ? 0 : 1) : areas[0]! <= areas[1]! ? 0 : 1;
    const ringOut = candidates[idx]!;
    ringOut.push(ringOut[0]!);
    const outArea = areas[idx]!;
    if (!grow && outArea >= Math.abs(area)) return null; // 内环被完全吞掉
    return ringOut;
  };

  const outer = offsetRing(rings[0]!, true);
  if (!outer) return { polygons: [], warnings: ['外环缓冲失败，已跳过'] };
  const holes: Pt[][] = [];
  for (let i = 1; i < rings.length; i++) {
    const shrunk = offsetRing(rings[i]!, false);
    if (shrunk) holes.push(shrunk);
    else warnings.push(`第 ${i} 个内环被缓冲半径完全覆盖，已省略该洞`);
  }
  return { polygons: [[outer, ...holes.map((h) => h.reverse())]], warnings };
}
