/**
 * 栅格河网矢量化（Stream to Feature）
 *
 * 将 Stream Link 河段沿 D8 流向追踪为折线（像元中心连线），
 * 输出 GeoJSON FeatureCollection（WGS84），可简化后入库为矢量图层。
 */

import type { HydroGrid } from './hydroCore';
import { d8Step, cellCenter } from './hydroCore';

export interface HydroFeatureOutput {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: Record<string, unknown>;
    geometry: { type: 'LineString'; coordinates: [number, number][] };
  }>;
}

export interface StreamToFeatureResult {
  geojson: HydroFeatureOutput;
  /** 矢量化河段数量 */
  lineCount: number;
  /** 总顶点数（简化前） */
  totalVertices: number;
}

/**
 * @param simplifyTolerance 简化容差（度）。0 或 undefined 不简化。
 */
export function streamToFeature(
  grid: HydroGrid,
  direction: Uint8Array,
  streamLink: Int32Array,
  segmentCount: number,
  simplifyTolerance?: number,
  onProgress?: (percent: number) => void
): StreamToFeatureResult {
  const { cols, rows } = grid;
  const n = cols * rows;

  // 收集每个河段的像元（按 link 分组）
  const segments = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const link = streamLink[i];
    if (link > 0) {
      let arr = segments.get(link);
      if (!arr) {
        arr = [];
        segments.set(link, arr);
      }
      arr.push(i);
    }
  }

  const features: HydroFeatureOutput['features'] = [];
  let totalVertices = 0;
  let processed = 0;
  let lastPct = -1;

  segments.forEach((cells, link) => {
    // 链式排列：找链头（段内无上游河网像元），沿流向走到链尾
    const inSet = new Uint8Array(n); // 本段像元快速查找
    for (const i of cells) inSet[i] = 1;

    // 段内上游计数（O(cells)）：统计每个像元被段内其他像元流向的次数
    const upCount = new Map<number, number>();
    for (const i of cells) {
      const code = direction[i];
      if (code === 0) continue;
      const iRow = (i / cols) | 0;
      const iCol = i - iRow * cols;
      const [dr, dc] = d8Step(code);
      const nr = iRow + dr;
      const nc = iCol + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const next = nr * cols + nc;
      if (inSet[next]) upCount.set(next, (upCount.get(next) ?? 0) + 1);
    }

    // 链头：段内没有其他像元流向它
    let head = cells.find((i) => !upCount.has(i));
    if (head === undefined) head = cells[0];

    // 沿流向追踪
    const chain: number[] = [head];
    const visited = new Set<number>([head]);
    let cur = head;
    for (;;) {
      const code = direction[cur];
      if (code === 0) break;
      const row = (cur / cols) | 0;
      const col = cur - row * cols;
      const [dr, dc] = d8Step(code);
      const nr = row + dr;
      const nc = col + dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) break;
      const next = nr * cols + nc;
      if (!inSet[next] || visited.has(next)) break;
      visited.add(next);
      chain.push(next);
      cur = next;
      if (chain.length > cells.length + 8) break; // 防御
    }

    // 像元中心坐标（D8 单元宽度与纬向高度不同，链短；单链顶点直接连线）
    const coordinates: [number, number][] = chain.map((i) => {
      const row = (i / cols) | 0;
      const col = i - row * cols;
      return cellCenter(grid, row, col);
    });

    // 简化：对短链直接跳过（< 8 点不简化）
    let finalCoords = coordinates;
    if (simplifyTolerance && coordinates.length >= 8) {
      finalCoords = simplifyLine(coordinates, simplifyTolerance);
    }
    totalVertices += finalCoords.length;

    features.push({
      type: 'Feature',
      properties: {
        linkId: link,
        points: finalCoords.length,
      },
      geometry: { type: 'LineString', coordinates: finalCoords },
    });

    processed++;
    const pct = ((processed / segments.size) * 100) | 0;
    if (pct !== lastPct && onProgress) {
      lastPct = pct;
      onProgress(pct);
    }
  });

  return {
    geojson: { type: 'FeatureCollection', features },
    lineCount: features.length,
    totalVertices,
  };
}

/**
 * Douglas-Peucker 折线简化（不引入 turf 依赖，避免 Worker 中打包整库）
 */
function simplifyLine(
  coords: [number, number][],
  tolerance: number
): [number, number][] {
  if (coords.length <= 2) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, coords.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start < 2) continue;
    const ax = coords[start][0];
    const ay = coords[start][1];
    const bx = coords[end][0];
    const by = coords[end][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-18;

    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const px = coords[i][0];
      const py = coords[i][1];
      // 点到直线距离（度空间近似）
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }
    if (maxDist > tolerance && maxIdx > 0) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx]);
      stack.push([maxIdx, end]);
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < coords.length; i++) {
    if (keep[i]) out.push(coords[i]);
  }
  return out;
}
