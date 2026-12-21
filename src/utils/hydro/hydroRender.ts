/**
 * 水文分析结果栅格渲染
 *
 * 将流向 / 流量 / 河网 / 集水区结果渲染为 PNG Data URL，
 * 配合 L.imageOverlay 叠加显示（复用项目栅格图层渲染链路）。
 */

import type { HydroGrid } from './hydroCore';

export interface HydroRasterImage {
  dataUrl: string;
  width: number;
  height: number;
  bbox: [number, number, number, number];
}

/** 流向 ESRI 编码 → RGB（反时针彩虹色，直观区分 8 方向） */
const D8_COLORS: Record<number, [number, number, number]> = {
  1: [230, 0, 0],     // E 红
  2: [255, 170, 0],   // SE 橙
  4: [255, 255, 0],   // S 黄
  8: [120, 210, 30],  // SW 黄绿
  16: [0, 175, 80],   // W 绿
  32: [0, 175, 240],  // NW 青
  64: [0, 60, 220],   // N 蓝
  128: [130, 0, 220], // NE 紫
};

function toDataUrl(
  cols: number,
  rows: number,
  bbox: [number, number, number, number],
  paint: (row: number, col: number) => [number, number, number, number]
): HydroRasterImage {
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: '', width: cols, height: rows, bbox };

  const imageData = ctx.createImageData(cols, rows);
  const data = imageData.data;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const [r, g, b, a] = paint(row, col);
      const idx = (row * cols + col) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }
  ctx.putImageData(imageData, 0, 0);
  return { dataUrl: canvas.toDataURL('image/png'), width: cols, height: rows, bbox };
}

/** 填洼前后高程差渲染（洼地深度热力图） */
export function renderFillDepthImage(
  grid: HydroGrid,
  original: Float32Array,
  filled: Float32Array
): HydroRasterImage {
  let maxDepth = 0;
  const n = grid.cols * grid.rows;
  for (let i = 0; i < n; i++) {
    const d = filled[i] - original[i];
    if (d > maxDepth) maxDepth = d;
  }
  if (maxDepth <= 0) maxDepth = 1;
  const isNoData = (v: number) => v === grid.noData || !Number.isFinite(v);

  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    if (isNoData(filled[i])) return [0, 0, 0, 0];
    const depth = filled[i] - original[i];
    if (depth <= 1e-9) return [200, 200, 200, 36]; // 未填洼：浅灰透明
    // 深度 0→1 归一，蓝→红
    const t = Math.min(1, depth / maxDepth);
    return [
      Math.round(30 + 225 * t),
      Math.round(80 - 40 * t),
      Math.round(230 - 200 * t),
      220,
    ];
  });
}

/** 流向渲染 */
export function renderFlowDirectionImage(
  grid: HydroGrid,
  direction: Uint8Array
): HydroRasterImage {
  const isNoData = (v: number) => v === grid.noData || !Number.isFinite(v);
  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    const code = direction[i];
    if (code === 0 || isNoData(grid.elevations[i])) return [0, 0, 0, 0];
    const c = D8_COLORS[code] || [128, 128, 128];
    return [c[0], c[1], c[2], 235];
  });
}

/** 汇流累计渲染（对数色标 viridis） */
export function renderAccumulationImage(
  grid: HydroGrid,
  accumulation: Uint32Array
): HydroRasterImage {
  let max = 1;
  const n = grid.cols * grid.rows;
  for (let i = 0; i < n; i++) {
    if (accumulation[i] > max) max = accumulation[i];
  }
  const isNoData = (v: number) => v === grid.noData || !Number.isFinite(v);

  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    if (isNoData(grid.elevations[i])) return [0, 0, 0, 0];
    const acc = accumulation[i];
    if (acc <= 1) return [0, 0, 0, 0]; // 无汇入：透明，突出沟谷
    const t = Math.log(acc) / Math.log(max);
    // viridis 近似
    return viridis(Math.max(0, Math.min(1, t)));
  });
}

function viridis(t: number): [number, number, number, number] {
  const stops: Array<[number, number, number]> = [
    [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142],
    [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89],
    [180, 222, 44], [253, 231, 37],
  ];
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
    230,
  ];
}

/** 河网渲染（深蓝河道，粗细按累计加权不做——栅格均匀色即可） */
export function renderStreamImage(
  grid: HydroGrid,
  stream: Uint8Array
): HydroRasterImage {
  const isNoData = (v: number) => v === grid.noData || !Number.isFinite(v);
  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    if (!stream[i] || isNoData(grid.elevations[i])) return [0, 0, 0, 0];
    return [10, 70, 200, 255];
  });
}

const BASIN_PALETTE: [number, number, number][] = [
  [230, 80, 80], [70, 130, 230], [80, 190, 110], [240, 180, 60],
  [170, 100, 220], [60, 200, 200], [230, 120, 190], [140, 160, 70],
  [100, 100, 230], [220, 140, 60],
];

/** 集水区/盆域渲染 */
export function renderBasinImage(
  grid: HydroGrid,
  basin: Int32Array
): HydroRasterImage {
  const isNoData = (v: number) => v === grid.noData || !Number.isFinite(v);
  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    const id = basin[i];
    if (!id || isNoData(grid.elevations[i])) return [0, 0, 0, 0];
    const c = BASIN_PALETTE[(id - 1) % BASIN_PALETTE.length];
    return [c[0], c[1], c[2], 150];
  });
}

/** HAND 渲染（0 → 浅蓝，高处 → 棕红；不汇入河网为透明） */
export function renderHandImage(
  grid: HydroGrid,
  hand: Float32Array,
  maxHand: number
): HydroRasterImage {
  const upper = maxHand > 0 ? maxHand : 1;
  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    const v = hand[i];
    if (!Number.isFinite(v)) return [0, 0, 0, 0];
    const t = Math.min(1, v / upper);
    return [
      Math.round(40 + 215 * t),
      Math.round(150 - 80 * t),
      Math.round(230 - 190 * t),
      210,
    ];
  });
}

/** 淹没深度渲染（浅蓝 → 深蓝，未淹没透明） */
export function renderInundationImage(
  grid: HydroGrid,
  depth: Float32Array,
  mask: Uint8Array,
  maxDepth: number
): HydroRasterImage {
  const upper = maxDepth > 0 ? maxDepth : 1;
  return toDataUrl(grid.cols, grid.rows, grid.bbox, (row, col) => {
    const i = row * grid.cols + col;
    if (!mask[i]) return [0, 0, 0, 0];
    const t = Math.min(1, Math.max(0, depth[i] / upper));
    return [
      Math.round(120 - 100 * t),
      Math.round(200 - 120 * t),
      Math.round(255 - 60 * t),
      200,
    ];
  });
}

