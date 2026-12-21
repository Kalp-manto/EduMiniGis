import type { RasterGrid } from '../../types/raster';
import { createRaster, isNoData, rowColFromLngLat } from './rasterGrid';

/**
 * 栅格引擎 — 变换：重采样 / 裁剪
 */

/** 整数因子降采样（factor >= 2）：取每 factor 个像元取其一。 */
export function resample(grid: RasterGrid, factor: number, opts: { name?: string } = {}): RasterGrid {
  const f = Math.max(1, Math.floor(factor));
  if (f === 1) return grid;
  const width = Math.max(1, Math.floor(grid.width / f));
  const height = Math.max(1, Math.floor(grid.height / f));
  const [west, south, east, north] = grid.bbox;
  const out = createRaster({
    width,
    height,
    bbox: [west, south, east, north],
    noDataValue: grid.noDataValue,
    format: `resample:${grid.format ?? 'grid'}`,
    name: opts.name ?? `降采样×${f}`,
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;
  for (let r = 0; r < height; r++) {
    const sr = Math.min(grid.height - 1, r * f);
    for (let c = 0; c < width; c++) {
      const sc = Math.min(grid.width - 1, c * f);
      dst[r * width + c] = src[sr * grid.width + sc] as number;
    }
  }
  return out;
}

/**
 * 块均值降采样（factor ≥ 2）：每个目标像元取 f×f 源块内有效像元的平均值。
 * 连续场（DEM、水深、降雨）降尺度应优先用它，而不是 `resample` 的抽取式最近邻。
 */
export function resampleAverage(
  grid: RasterGrid,
  factor: number,
  opts: { name?: string } = {}
): RasterGrid {
  const f = Math.max(1, Math.floor(factor));
  if (f === 1) return grid;
  const width = Math.max(1, Math.floor(grid.width / f));
  const height = Math.max(1, Math.floor(grid.height / f));
  const [west, south, east, north] = grid.bbox;
  const out = createRaster({
    width,
    height,
    bbox: [west, south, east, north],
    noDataValue: grid.noDataValue,
    format: `resample-mean:${grid.format ?? 'grid'}`,
    name: opts.name ?? `均值降采样×${f}`,
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      let sum = 0;
      let count = 0;
      const r0 = r * f;
      const c0 = c * f;
      for (let rr = r0; rr < Math.min(grid.height, r0 + f); rr++) {
        for (let cc = c0; cc < Math.min(grid.width, c0 + f); cc++) {
          const v = src[rr * grid.width + cc] as number;
          if (isNoData(v, grid.noDataValue)) continue;
          sum += v;
          count++;
        }
      }
      dst[r * width + c] = count > 0 ? sum / count : Number.NaN;
    }
  }
  return out;
}

/**
 * 双线性重采样（scale > 1 放大，< 1 缩小），按目标像元中心在源网格中插值。
 * 四邻域含 NoData 时退化为最近的单个有效邻域值；全部无效则为 NaN。
 */
export function resampleBilinear(
  grid: RasterGrid,
  scale = 2,
  opts: { name?: string } = {}
): RasterGrid {
  if (!(scale > 0)) return grid;
  if (Math.abs(scale - 1) < 1e-6) return grid;
  const width = Math.max(1, Math.round(grid.width * scale));
  const height = Math.max(1, Math.round(grid.height * scale));
  const out = createRaster({
    width,
    height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    format: `resample-bilinear:${grid.format ?? 'grid'}`,
    name: opts.name ?? `双线性重采样×${scale}`,
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;
  const sx = grid.width / width;
  const sy = grid.height / height;

  for (let r = 0; r < height; r++) {
    const fy = Math.min(grid.height - 1, Math.max(0, (r + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(grid.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let c = 0; c < width; c++) {
      const fx = Math.min(grid.width - 1, Math.max(0, (c + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(grid.width - 1, x0 + 1);
      const wx = fx - x0;

      const v00 = src[y0 * grid.width + x0] as number;
      const v10 = src[y0 * grid.width + x1] as number;
      const v01 = src[y1 * grid.width + x0] as number;
      const v11 = src[y1 * grid.width + x1] as number;
      const ok = (v: number) => !isNoData(v, grid.noDataValue);

      if (ok(v00) && ok(v10) && ok(v01) && ok(v11)) {
        const top = v00 * (1 - wx) + v10 * wx;
        const bottom = v01 * (1 - wx) + v11 * wx;
        dst[r * width + c] = top * (1 - wy) + bottom * wy;
        continue;
      }
      // 边界/NoData 退化：取最近的有效邻域
      const nearest = [
        [v00, Math.hypot(wx, wy)],
        [v10, Math.hypot(1 - wx, wy)],
        [v01, Math.hypot(wx, 1 - wy)],
        [v11, Math.hypot(1 - wx, 1 - wy)],
      ]
        .filter(([v]) => ok(v as number))
        .sort((a, b) => (a[1] as number) - (b[1] as number))[0];
      dst[r * width + c] = nearest ? (nearest[0] as number) : Number.NaN;
    }
  }
  return out;
}

/** 按目标经度跨度对栅格等比例缩放（factor<1 表示放大，factor>1 缩小）。 */
export function scaleBy(grid: RasterGrid, factor: number, opts: { name?: string } = {}): RasterGrid {
  if (factor <= 0) return grid;
  if (Math.abs(factor - 1) < 1e-6) return grid;
  const width = Math.max(1, Math.round(grid.width * factor));
  const height = Math.max(1, Math.round(grid.height * factor));
  const out = createRaster({
    width,
    height,
    bbox: grid.bbox,
    noDataValue: grid.noDataValue,
    format: `scale:${grid.format ?? 'grid'}`,
    name: opts.name ?? '缩放栅格',
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;
  for (let r = 0; r < height; r++) {
    const sr = Math.min(grid.height - 1, Math.round((r * grid.height) / height));
    for (let c = 0; c < width; c++) {
      const sc = Math.min(grid.width - 1, Math.round((c * grid.width) / width));
      dst[r * width + c] = src[sr * grid.width + sc] as number;
    }
  }
  return out;
}

/**
 * 裁剪到子范围（bbox = [west, south, east, north]，需与源 bbox 相交）。
 * 输出 bbox 为“实际像元窗口”的地理范围，而非请求 bbox，避免地理参考错位。
 */
export function clipGrid(
  grid: RasterGrid,
  bbox: [number, number, number, number]
): RasterGrid {
  const [cWest, cSouth, cEast, cNorth] = bbox;
  const [west, south, east, north] = grid.bbox;
  const { cellSize } = grid;
  if (!(cellSize.x > 0 && cellSize.y > 0)) {
    return createRaster({ width: 0, height: 0, bbox, noDataValue: grid.noDataValue });
  }
  // 与源范围求交，完全不相交直接返回空栅格
  if (cEast < west || cWest > east || cNorth < south || cSouth > north) {
    return createRaster({ width: 0, height: 0, bbox, noDataValue: grid.noDataValue });
  }
  const startCol = Math.max(0, Math.floor((cWest - west) / cellSize.x));
  const startRow = Math.max(0, Math.floor((north - cNorth) / cellSize.y));
  const endCol = Math.min(grid.width - 1, Math.ceil((cEast - west) / cellSize.x));
  const endRow = Math.min(grid.height - 1, Math.ceil((north - cSouth) / cellSize.y));
  if (endCol < startCol || endRow < startRow) {
    return createRaster({ width: 0, height: 0, bbox, noDataValue: grid.noDataValue });
  }
  const width = endCol - startCol + 1;
  const height = endRow - startRow + 1;
  // bbox 取像元的半开外边界（end+1），保证输出网格的 cellSize 与源一致、不逐级漂移
  const actualBBox: [number, number, number, number] = [
    west + startCol * cellSize.x,
    north - (endRow + 1) * cellSize.y,
    west + (endCol + 1) * cellSize.x,
    north - startRow * cellSize.y,
  ];
  const out = createRaster({
    width,
    height,
    bbox: actualBBox,
    noDataValue: grid.noDataValue,
    format: `clip:${grid.format ?? 'grid'}`,
    name: '裁剪栅格',
  });
  const src = grid.data as Float32Array;
  const dst = out.data as Float32Array;
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      dst[r * width + c] = src[(startRow + r) * grid.width + (startCol + c)] as number;
    }
  }
  return out;
}

/**
 * 将任意栅格对齐采样到目标网格（以 target 的逐像元地理位置为基准，
 * 从 source 取最近像元值）。用于栅格代数前的统一规格化。
 */
export function alignTo(target: RasterGrid, source: RasterGrid): RasterGrid {
  const out = createRaster({
    width: target.width,
    height: target.height,
    bbox: target.bbox,
    noDataValue: source.noDataValue,
    format: `align:${source.format ?? 'grid'}`,
  });
  const dst = out.data as Float32Array;
  for (let r = 0; r < target.height; r++) {
    const lat = target.bbox[3] - (r + 0.5) * target.cellSize.y;
    for (let c = 0; c < target.width; c++) {
      const lng = target.bbox[0] + (c + 0.5) * target.cellSize.x;
      const rs = rowColFromLngLat(source, lng, lat);
      if (!rs.valid) {
        dst[r * target.width + c] = NaN;
        continue;
      }
      dst[r * target.width + c] = source.data[rs.row * source.width + rs.col] as number;
    }
  }
  return out;
}

/** 判断两栅格可否直接逐像元运算（尺寸/bbox 一致） */
export const isAligned = (a: RasterGrid, b: RasterGrid): boolean =>
  a.width === b.width && a.height === b.height && Math.abs(a.bbox[0] - b.bbox[0]) < 1e-9 &&
  Math.abs(a.bbox[3] - b.bbox[3]) < 1e-9 && a.cellSize.x !== 0 && b.cellSize.x !== 0;