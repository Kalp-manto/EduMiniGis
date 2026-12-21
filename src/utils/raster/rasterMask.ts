/**
 * 栅格空间掩膜 / 按面裁剪（P0-4）
 *
 * - 真正的空间掩膜：按多边形覆盖范围保留像元（中心点落在面内）。
 * - 裁剪模式：先按多边形 bbox ∩ 栅格 bbox 取窗口，再对窗口内像元做面掩膜；
 *   输出 bbox 使用窗口的真实地理范围（修复旧 clipGrid 的 bbox 错位）。
 * - 多环/多面按奇偶规则处理，洞会自动挖空。
 */
import type { Feature } from 'geojson';
import type { RasterGrid } from '../../types/raster';
import { createRaster } from './rasterGrid';

type Ring = [number, number][];

/** 提取所有外环与内环（统一按奇偶规则处理） */
function collectRings(features: Feature[]): Ring[] {
  const rings: Ring[] = [];
  for (const feature of features) {
    const g = feature.geometry;
    if (!g) continue;
    if (g.type === 'Polygon') {
      for (const ring of g.coordinates) rings.push(ring as Ring);
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) for (const ring of poly) rings.push(ring as Ring);
    }
  }
  return rings;
}

function ringsBBox(rings: Ring[]): [number, number, number, number] | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < west) west = x;
      if (x > east) east = x;
      if (y < south) south = y;
      if (y > north) north = y;
    }
  }
  if (!Number.isFinite(west)) return null;
  return [west, south, east, north];
}

/** 计算某条纬度线与所有环的交点 x 坐标（升序），用于扫描线填充 */
function crossingsAtLat(rings: Ring[], lat: number): number[] {
  const xs: number[] = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i]!;
      const [x2, y2] = ring[j]!;
      if ((y1 > lat) === (y2 > lat)) continue;
      const x = x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1);
      if (Number.isFinite(x)) xs.push(x);
    }
  }
  xs.sort((a, b) => a - b);
  return xs;
}

/** 扫描线区间：两两配对 [x0,x1], [x2,x3]...（奇偶规则，自动处理洞） */
function spansOf(xs: number[]): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i]!, xs[i + 1]!]);
  return spans;
}

function insideSpans(lng: number, spans: Array<[number, number]>): boolean {
  for (const [a, b] of spans) if (lng >= a && lng <= b) return true;
  return false;
}

/**
 * 按面裁剪栅格：窗口 = 面 bbox ∩ 栅格 bbox，窗口内面外的像元置 NoData。
 * 返回的 bbox 是窗口的真实范围（像元中心），不会错位。
 */
export function clipGridToPolygon(
  grid: RasterGrid,
  features: Feature[],
  opts: { name?: string; keepOutsideAsNoData?: boolean } = {}
): RasterGrid {
  const rings = collectRings(features);
  if (!rings.length) throw new Error('裁剪需要至少一个多边形要素');
  const polyBbox = ringsBBox(rings);
  if (!polyBbox) throw new Error('多边形没有有效坐标');

  const [west, south, east, north] = grid.bbox;
  const { x: dx, y: dy } = grid.cellSize;
  if (!(dx > 0 && dy > 0)) throw new Error('栅格分辨率无效，无法裁剪');

  // 请求窗口与栅格 bbox 求交
  const w = Math.max(west, polyBbox[0]);
  const e = Math.min(east, polyBbox[2]);
  const s = Math.max(south, polyBbox[1]);
  const n = Math.min(north, polyBbox[3]);
  if (!(e >= w && n >= s)) {
    throw new Error('多边形与栅格范围不相交');
  }

  const startCol = Math.max(0, Math.floor((w - west) / dx));
  const endCol = Math.min(grid.width - 1, Math.ceil((e - west) / dx));
  const startRow = Math.max(0, Math.floor((north - n) / dy));
  const endRow = Math.min(grid.height - 1, Math.ceil((north - s) / dy));
  if (endCol < startCol || endRow < startRow) throw new Error('裁剪窗口为空');

  const width = endCol - startCol + 1;
  const height = endRow - startRow + 1;
  // 半开外边界，保持输出像元尺寸与源网格一致
  const outBBox: [number, number, number, number] = [
    west + startCol * dx,
    north - (endRow + 1) * dy,
    west + (endCol + 1) * dx,
    north - startRow * dy,
  ];

  const out = createRaster({
    width,
    height,
    bbox: outBBox,
    noDataValue: NaN,
    format: `clip-mask:${grid.format ?? 'grid'}`,
    name: opts.name ?? '按面裁剪',
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;

  for (let r = 0; r < height; r++) {
    const lat = outBBox[3] - r * dy;
    const spans = spansOf(crossingsAtLat(rings, lat));
    for (let c = 0; c < width; c++) {
      const lng = outBBox[0] + c * dx;
      const value = src[(startRow + r) * grid.width + (startCol + c)] as number;
      dst[r * width + c] = insideSpans(lng, spans) ? value : NaN;
    }
  }
  return out;
}

/** 空间掩膜（不裁剪范围）：面外像元置 NoData，bbox/尺寸保持不变。 */
export function maskGridByPolygon(grid: RasterGrid, features: Feature[], opts: { name?: string } = {}): RasterGrid {
  const rings = collectRings(features);
  if (!rings.length) throw new Error('掩膜需要至少一个多边形要素');
  const { x: dx, y: dy } = grid.cellSize;
  const out = createRaster({
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    noDataValue: NaN,
    format: `spatial-mask:${grid.format ?? 'grid'}`,
    name: opts.name ?? '空间掩膜',
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;
  for (let r = 0; r < grid.height; r++) {
    const lat = grid.bbox[3] - r * dy;
    const spans = spansOf(crossingsAtLat(rings, lat));
    for (let c = 0; c < grid.width; c++) {
      const lng = grid.bbox[0] + c * dx;
      dst[r * grid.width + c] = insideSpans(lng, spans) ? (src[r * grid.width + c] as number) : NaN;
    }
  }
  return out;
}

/**
 * 按像元值构造要素掩膜：值命中 values 的像元为 1，其余为 0。
 * 用法：河网（值 1）、土地利用码、坡度分级等转成距离变换/叠加分析的输入。
 */
export function maskFromValues(grid: RasterGrid, values: number[] | Set<number>): Uint8Array {
  const set = values instanceof Set ? values : new Set(values);
  const data = grid.data as Float32Array;
  const mask = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (!Number.isNaN(v) && set.has(v)) mask[i] = 1;
  }
  return mask;
}

/** lng/lat → 连续列/行坐标（可为小数、可越界） */
function fracCell(grid: RasterGrid, lng: number, lat: number): [number, number] {
  const [west, , , north] = grid.bbox;
  const { x: dx, y: dy } = grid.cellSize;
  return [(lng - west) / dx, (north - lat) / dy];
}

/** 把一条线段按像元密度加密后写入掩膜（保证 8 邻域连通，不留断点） */
function rasterizeSegment(mask: Uint8Array, grid: RasterGrid, a: [number, number], b: [number, number]): void {
  const [c1, r1] = fracCell(grid, a[0], a[1]);
  const [c2, r2] = fracCell(grid, b[0], b[1]);
  const span = Math.max(Math.abs(c2 - c1), Math.abs(r2 - r1));
  const steps = Math.max(1, Math.ceil(span * 2));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const col = Math.round(c1 + (c2 - c1) * t);
    const row = Math.round(r1 + (r2 - r1) * t);
    if (row < 0 || row >= grid.height || col < 0 || col >= grid.width) continue;
    mask[row * grid.width + col] = 1;
  }
}

/**
 * 按矢量要素构造栅格掩膜：点落在所在像元、线按加密折线、面按像元中心判定。
 * 支持 Point / MultiPoint / LineString / MultiLineString / Polygon / MultiPolygon。
 */
export function maskFromFeatures(grid: RasterGrid, features: Feature[]): Uint8Array {
  const mask = new Uint8Array(grid.width * grid.height);
  const { x: dx, y: dy } = grid.cellSize;
  if (!(dx > 0 && dy > 0)) throw new Error('栅格分辨率无效，无法构造掩膜');

  const rings: Ring[] = collectRings(features);

  for (const feature of features) {
    const g = feature.geometry;
    if (!g) continue;
    if (g.type === 'Point') {
      rasterizeSegment(mask, grid, g.coordinates as [number, number], g.coordinates as [number, number]);
    } else if (g.type === 'MultiPoint') {
      for (const p of g.coordinates) rasterizeSegment(mask, grid, p as [number, number], p as [number, number]);
    } else if (g.type === 'LineString') {
      const coords = g.coordinates as Array<[number, number]>;
      for (let i = 1; i < coords.length; i++) rasterizeSegment(mask, grid, coords[i - 1]!, coords[i]!);
    } else if (g.type === 'MultiLineString') {
      for (const line of g.coordinates) {
        for (let i = 1; i < line.length; i++) {
          rasterizeSegment(mask, grid, line[i - 1] as [number, number], line[i] as [number, number]);
        }
      }
    }
  }

  // 面：逐行扫描线填充（像元中心落在面内）
  if (rings.length) {
    for (let r = 0; r < grid.height; r++) {
      const lat = grid.bbox[3] - (r + 0.5) * dy;
      const spans = spansOf(crossingsAtLat(rings, lat));
      if (!spans.length) continue;
      for (let c = 0; c < grid.width; c++) {
        const lng = grid.bbox[0] + (c + 0.5) * dx;
        if (insideSpans(lng, spans)) mask[r * grid.width + c] = 1;
      }
    }
  }

  let hits = 0;
  for (let i = 0; i < mask.length; i++) hits += mask[i]!;
  if (!hits) throw new Error('要素不在栅格范围内，未生成任何掩膜像元');
  return mask;
}

/** 统计有效像元数（验收用） */
export function countValidCells(grid: RasterGrid): number {
  const data = grid.data as Float32Array;
  let count = 0;
  for (let i = 0; i < data.length; i++) if (!Number.isNaN(data[i] as number) && data[i] !== grid.noDataValue) count += 1;
  return count;
}
