/**
 * 淹没范围矢量化：把 0/1 淹没掩膜转成 GeoJSON 面要素，供导出与外部叠加。
 *
 * 做法：取「淹没像元 / 非淹没像元」之间的边界边，按顺时针方向缝合为闭环，
 * 再由有向面积区分外环与洞。输出坐标为经纬度（WGS84，外环遵循 RFC 7946）。
 */
import type { FeatureCollection, Polygon, Position } from 'geojson';
import type { HydroGrid } from '../hydro/hydroCore';

type Lattice = [number, number];

interface Edge {
  from: Lattice;
  to: Lattice;
}

const keyOf = (p: Lattice): string => `${p[0]},${p[1]}`;

function isFlooded(grid: HydroGrid, mask: Uint8Array, row: number, col: number): boolean {
  if (row < 0 || row >= grid.rows || col < 0 || col >= grid.cols) return false;
  return mask[row * grid.cols + col] === 1;
}

/** 收集所有边界有向边（像元坐标系，x=列、y=行、y 向下，内部在右侧） */
function boundaryEdges(grid: HydroGrid, mask: Uint8Array): Edge[] {
  const edges: Edge[] = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      if (mask[row * grid.cols + col] !== 1) continue;
      if (!isFlooded(grid, mask, row - 1, col)) edges.push({ from: [col, row], to: [col + 1, row] });
      if (!isFlooded(grid, mask, row, col + 1)) edges.push({ from: [col + 1, row], to: [col + 1, row + 1] });
      if (!isFlooded(grid, mask, row + 1, col)) {
        edges.push({ from: [col + 1, row + 1], to: [col, row + 1] });
      }
      if (!isFlooded(grid, mask, row, col - 1)) edges.push({ from: [col, row + 1], to: [col, row] });
    }
  }
  return edges;
}

/** 把有向边缝合成闭环 */
function stitchRings(edges: Edge[]): Lattice[][] {
  const outMap = new Map<string, Lattice[]>();
  for (const e of edges) {
    const list = outMap.get(keyOf(e.from));
    if (list) list.push(e.to);
    else outMap.set(keyOf(e.from), [e.to]);
  }

  const rings: Lattice[][] = [];
  while (outMap.size) {
    const startKey = outMap.keys().next().value as string;
    const [sx, sy] = startKey.split(',').map(Number) as [number, number];
    const ring: Lattice[] = [[sx, sy]];
    let current: Lattice = [sx, sy];

    while (true) {
      const nexts = outMap.get(keyOf(current));
      if (!nexts || !nexts.length) break;
      const next = nexts.pop() as Lattice;
      if (!nexts.length) outMap.delete(keyOf(current));
      if (next[0] === sx && next[1] === sy) break;
      ring.push(next);
      current = next;
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

/** 去掉共线的中间点 */
function simplifyRing(ring: Lattice[]): Lattice[] {
  const out: Lattice[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % n]!;
    const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
    if (cross !== 0) out.push(cur);
  }
  return out.length >= 4 ? out : ring;
}

/** 有向面积（像元坐标系，y 向下）：正 = 外环 */
function signedArea(ring: Lattice[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return sum / 2;
}

function toLngLat(grid: HydroGrid, ring: Lattice[]): Position[] {
  const [west, , , north] = grid.bbox;
  const coords = ring.map<Position>(([x, y]) => [
    west + x * grid.cellSizeX,
    north - y * grid.cellSizeY,
  ]);
  coords.push(coords[0]!); // 闭合
  return coords;
}

function pointInRing(ring: Position[], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0] as number;
    const yi = ring[i]![1] as number;
    const xj = ring[j]![0] as number;
    const yj = ring[j]![1] as number;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 环内代表点（顶点均值，矩形状环基本落在内部） */
function representativePoint(ring: Position[]): Position {
  let sx = 0;
  let sy = 0;
  const n = Math.max(1, ring.length - 1);
  for (let i = 0; i < n; i++) {
    sx += ring[i]![0] as number;
    sy += ring[i]![1] as number;
  }
  return [sx / n, sy / n];
}

/**
 * 淹没掩膜 → GeoJSON 面要素集合。
 * @param mask 长度 = cols*rows，1 表示淹没
 */
export function inundationPolygonize(
  grid: HydroGrid,
  mask: Uint8Array,
  opts: { simplify?: boolean } = {}
): FeatureCollection<Polygon> {
  const simplify = opts.simplify !== false;
  const rings = stitchRings(boundaryEdges(grid, mask));
  if (!rings.length) return { type: 'FeatureCollection', features: [] };

  const geoms: { outer: Position[]; holes: Position[][]; area: number }[] = [];
  const pendingHoles: { ring: Position[]; area: number }[] = [];

  for (const raw of rings) {
    const ring = simplify ? simplifyRing(raw) : raw;
    const area = signedArea(raw);
    const coords = toLngLat(grid, ring);
    if (area > 0) geoms.push({ outer: coords, holes: [], area });
    else pendingHoles.push({ ring: coords, area: Math.abs(area) });
  }

  // 洞归属：按代表点判定所在外环，兜底降级为独立外环
  for (const hole of pendingHoles) {
    const [px, py] = representativePoint(hole.ring);
    const host = geoms.find((g) => pointInRing(g.outer, px, py));
    if (host) host.holes.push(hole.ring);
    else geoms.push({ outer: hole.ring, holes: [], area: hole.area });
  }

  return {
    type: 'FeatureCollection',
    features: geoms.map((g) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [g.outer, ...g.holes] },
    })),
  };
}
