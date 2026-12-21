/**
 * 地理配准内核：控制点 → 仿射 / 一、二、三阶多项式最小二乘 → 质量指标。
 *
 * 约定：
 * - 控制点 source 为「待配准图层当前坐标」，target 为「参考坐标系下的真实坐标」。
 * - 解算方向固定为 source → target（正向）。栅格重采样需要逆向时用 inversePoint 数值反解。
 * - 多项式基函数先做坐标归一化（去中心、除以尺度），否则三阶法方程条件数会差到解不出来。
 */
import type { Feature, Position } from 'geojson';

export type GeorefModel = 'affine' | 'poly1' | 'poly2' | 'poly3';

export interface ControlPoint {
  id: string;
  /** 源坐标（待配准图层坐标） */
  source: [number, number];
  /** 目标坐标（参考坐标系坐标） */
  target: [number, number];
  enabled: boolean;
  note?: string;
}

/** 各模型的最少控制点数（等于未知数个数） */
export const MIN_POINTS: Record<GeorefModel, number> = {
  affine: 3,
  poly1: 3,
  poly2: 6,
  poly3: 10,
};

export const MODEL_LABEL: Record<GeorefModel, string> = {
  affine: '仿射（一阶，含旋转/缩放/错切）',
  poly1: '一阶多项式（等价仿射）',
  poly2: '二阶多项式（6 参数/方向）',
  poly3: '三阶多项式（10 参数/方向）',
};

interface Normalization {
  ox: number;
  oy: number;
  sx: number;
  sy: number;
}

export interface PointResidual {
  id: string;
  index: number;
  dx: number;
  dy: number;
  distance: number;
  /** 是否为当前最差点 */
  worst: boolean;
}

export interface GeorefSolution {
  model: GeorefModel;
  minPoints: number;
  count: number;
  dof: number;
  coeffX: number[];
  coeffY: number[];
  norm: Normalization;
  rms: number;
  maxResidual: number;
  residuals: PointResidual[];
  worstId: string | null;
  threshold: number;
  exceedsThreshold: boolean;
  warnings: string[];
}

export type GeorefFit =
  | { ok: true; solution: GeorefSolution }
  | { ok: false; reason: string; need: number; have: number };

/** 多项式基函数（归一化坐标 u、v） */
function basis(model: GeorefModel, u: number, v: number): number[] {
  switch (model) {
    case 'affine':
    case 'poly1':
      return [1, u, v];
    case 'poly2':
      return [1, u, v, u * u, u * v, v * v];
    case 'poly3':
      return [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v];
    default:
      return [1, u, v];
  }
}

/** 高斯-约当消元（带部分主元），返回 null 表示奇异 */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    const tmp = M[col];
    M[col] = M[pivot];
    M[pivot] = tmp;
    const p = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= p;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (!f) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function normalize(points: ControlPoint[]): Normalization {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.source[0]);
    maxX = Math.max(maxX, p.source[0]);
    minY = Math.min(minY, p.source[1]);
    maxY = Math.max(maxY, p.source[1]);
  }
  const sx = maxX - minX || 1;
  const sy = maxY - minY || 1;
  return { ox: (minX + maxX) / 2, oy: (minY + maxY) / 2, sx, sy };
}

/** 正向变换：源坐标 → 目标坐标 */
export function transformPoint(solution: GeorefSolution, source: [number, number]): [number, number] {
  const u = (source[0] - solution.norm.ox) / solution.norm.sx;
  const v = (source[1] - solution.norm.oy) / solution.norm.sy;
  const b = basis(solution.model, u, v);
  let x = 0;
  let y = 0;
  for (let i = 0; i < b.length; i++) {
    x += solution.coeffX[i] * b[i];
    y += solution.coeffY[i] * b[i];
  }
  return [x, y];
}

/**
 * 逆向数值解：目标坐标 → 源坐标（栅格重采样用）。
 * 用 Newton 迭代 + 数值雅可比；发散或超迭代返回 null。
 */
export function inversePoint(
  solution: GeorefSolution,
  target: [number, number],
  guess?: [number, number]
): [number, number] | null {
  let x = guess ? guess[0] : solution.norm.ox;
  let y = guess ? guess[1] : solution.norm.oy;
  const scale = Math.max(solution.norm.sx, solution.norm.sy);
  const eps = scale * 1e-6;

  for (let iter = 0; iter < 40; iter++) {
    const [fx, fy] = transformPoint(solution, [x, y]);
    const rx = fx - target[0];
    const ry = fy - target[1];
    if (Math.hypot(rx, ry) < scale * 1e-10) return [x, y];

    const [fx1, fy1] = transformPoint(solution, [x + eps, y]);
    const [fx2, fy2] = transformPoint(solution, [x, y + eps]);
    const j11 = (fx1 - fx) / eps;
    const j21 = (fy1 - fy) / eps;
    const j12 = (fx2 - fx) / eps;
    const j22 = (fy2 - fy) / eps;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-14) return null;

    const dx = (j22 * rx - j12 * ry) / det;
    const dy = (-j21 * rx + j11 * ry) / det;
    x -= dx;
    y -= dy;

    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.hypot(dx, dy) < scale * 1e-12) {
      const [nx, ny] = transformPoint(solution, [x, y]);
      return Math.hypot(nx - target[0], ny - target[1]) < scale * 1e-8 ? [x, y] : null;
    }
  }
  return null;
}

/**
 * 解算配准模型并给出质量指标。
 * @param threshold 残差阈值（目标坐标单位），RMS 超过则 exceedsThreshold=true（只警告，不阻断）
 */
export function fitGeoref(
  points: ControlPoint[],
  model: GeorefModel,
  threshold = 10
): GeorefFit {
  const minPoints = MIN_POINTS[model];
  const used = points.filter((p) => p.enabled);
  if (used.length < minPoints) {
    return {
      ok: false,
      need: minPoints,
      have: used.length,
      reason: `${MODEL_LABEL[model]}至少需要 ${minPoints} 个启用的控制点，当前只有 ${used.length} 个。`,
    };
  }

  const norm = normalize(used);
  const m = basis(model, 0, 0).length;
  const AtA: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const Atx = new Array<number>(m).fill(0);
  const Aty = new Array<number>(m).fill(0);

  for (const p of used) {
    const u = (p.source[0] - norm.ox) / norm.sx;
    const v = (p.source[1] - norm.oy) / norm.sy;
    const b = basis(model, u, v);
    for (let i = 0; i < m; i++) {
      Atx[i] += b[i] * p.target[0];
      Aty[i] += b[i] * p.target[1];
      for (let j = 0; j < m; j++) AtA[i][j] += b[i] * b[j];
    }
  }

  const coeffX = solveLinear(AtA, Atx);
  const coeffY = solveLinear(AtA, Aty);
  if (!coeffX || !coeffY) {
    return {
      ok: false,
      need: minPoints + 1,
      have: used.length,
      reason: '法方程奇异：控制点可能共线或过于集中在一条线上，请增加分散的控制点。',
    };
  }

  const solution: GeorefSolution = {
    model,
    minPoints,
    count: used.length,
    dof: 2 * (used.length - m),
    coeffX,
    coeffY,
    norm,
    rms: 0,
    maxResidual: 0,
    residuals: [],
    worstId: null,
    threshold,
    exceedsThreshold: false,
    warnings: [],
  };

  const residuals: PointResidual[] = used.map((p, index) => {
    const [tx, ty] = transformPoint(solution, p.source);
    const dx = tx - p.target[0];
    const dy = ty - p.target[1];
    return { id: p.id, index, dx, dy, distance: Math.hypot(dx, dy), worst: false };
  });

  let sum = 0;
  let max = 0;
  let worstId: string | null = null;
  for (const r of residuals) {
    sum += r.distance * r.distance;
    if (r.distance > max) {
      max = r.distance;
      worstId = r.id;
    }
  }
  for (const r of residuals) r.worst = r.id === worstId;

  solution.rms = Math.sqrt(sum / residuals.length);
  solution.maxResidual = max;
  solution.residuals = residuals;
  solution.worstId = worstId;
  solution.exceedsThreshold = solution.rms > threshold;

  if (solution.exceedsThreshold) {
    solution.warnings.push(
      `总 RMS ${solution.rms.toPrecision(4)} 超过阈值 ${threshold}（目标坐标单位），结果只可作参考，不建议直接入库。`
    );
  }
  if (model === 'poly2' || model === 'poly3') {
    solution.warnings.push('高阶多项式在控制点未覆盖的角落会外推发散，务必让控制点覆盖图幅四角。');
  }
  if (used.length === minPoints) {
    solution.warnings.push(`控制点数等于最少点数（${minPoints}），无多余观测，RMS 恒为 0，不能作为精度依据。`);
  }

  return { ok: true, solution };
}

/** 对单个几何逐顶点应用配准模型 */
export function transformGeometryWithModel(
  solution: GeorefSolution,
  geometry: Feature['geometry']
): Feature['geometry'] {
  if (!geometry) return geometry;
  const mapPos = (pos: Position): Position => {
    const [x, y] = transformPoint(solution, [pos[0] as number, pos[1] as number]);
    return pos.length > 2 ? [x, y, pos[2] as number] : [x, y];
  };
  switch (geometry.type) {
    case 'Point':
      return { ...geometry, coordinates: mapPos(geometry.coordinates) };
    case 'MultiPoint':
      return { ...geometry, coordinates: geometry.coordinates.map(mapPos) };
    case 'LineString':
      return { ...geometry, coordinates: geometry.coordinates.map(mapPos) };
    case 'MultiLineString':
      return { ...geometry, coordinates: geometry.coordinates.map((line) => line.map(mapPos)) };
    case 'Polygon':
      return { ...geometry, coordinates: geometry.coordinates.map((ring) => ring.map(mapPos)) };
    case 'MultiPolygon':
      return {
        ...geometry,
        coordinates: geometry.coordinates.map((poly) => poly.map((ring) => ring.map(mapPos))),
      };
    case 'GeometryCollection':
      return {
        ...geometry,
        geometries: geometry.geometries.map((g) => transformGeometryWithModel(solution, g)),
      };
    default:
      return geometry;
  }
}

/** 对要素集合应用配准模型（保留属性） */
export function applyGeoref(features: Feature[], solution: GeorefSolution): Feature[] {
  return features.map((feature) => ({
    ...feature,
    geometry: transformGeometryWithModel(solution, feature.geometry),
  }));
}

/** 仿射的尺度因子（面积比 = |det J|）；非仿射返回 null */
export function affineScale(solution: GeorefSolution): number | null {
  if (solution.model !== 'affine' && solution.model !== 'poly1') return null;
  const c = solution.coeffX;
  const d = solution.coeffY;
  const j11 = c[1] / solution.norm.sx;
  const j12 = c[2] / solution.norm.sy;
  const j21 = d[1] / solution.norm.sx;
  const j22 = d[2] / solution.norm.sy;
  return Math.abs(j11 * j22 - j12 * j21);
}

/** CSV 导出：id,sourceX,sourceY,targetX,targetY,enabled,note,residual */
export function controlPointsToCsv(points: ControlPoint[], solution?: GeorefSolution): string {
  const lines = ['id,sourceX,sourceY,targetX,targetY,enabled,note,residual'];
  for (const p of points) {
    const r = solution?.residuals.find((item) => item.id === p.id);
    lines.push(
      [
        p.id,
        p.source[0],
        p.source[1],
        p.target[0],
        p.target[1],
        p.enabled ? 1 : 0,
        (p.note ?? '').replace(/,/g, '，'),
        r ? r.distance.toPrecision(6) : '',
      ].join(',')
    );
  }
  return lines.join('\n');
}

/** CSV 导入：id 列可省略；兼容有无残差列；坐标必须为数值 */
export function controlPointsFromCsv(text: string): { points: ControlPoint[]; skipped: number } {
  const rows = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const points: ControlPoint[] = [];
  let skipped = 0;
  for (let i = 0; i < rows.length; i++) {
    const cols = rows[i].split(',').map((c) => c.trim());
    // 表头：第 2 列不是数字
    if (i === 0 && Number.isNaN(Number(cols[1]))) continue;
    const hasId = cols.length > 0 && Number.isNaN(Number(cols[0]));
    const base = hasId ? 1 : 0;
    if (cols.length < base + 4) {
      skipped += 1;
      continue;
    }
    const nums = cols.slice(base, base + 4).map((v) => Number(v));
    if (nums.some((v) => !Number.isFinite(v))) {
      skipped += 1;
      continue;
    }
    points.push({
      id: hasId && cols[0] ? cols[0] : createControlPointId(),
      source: [nums[0], nums[1]],
      target: [nums[2], nums[3]],
      enabled: cols[base + 4] === undefined ? true : Number(cols[base + 4]) !== 0,
      note: cols[base + 5] || undefined,
    });
  }
  return { points, skipped };
}

let counter = 0;
export function createControlPointId(): string {
  counter += 1;
  return `cp-${Date.now().toString(36)}-${counter}`;
}
