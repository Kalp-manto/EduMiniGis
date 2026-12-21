/**
 * 栅格重投影（warp）内核
 *
 * 逐目标像元反投影到源坐标系取值，支持最近邻 / 块均值 / 双线性三种重采样。
 * 输出为内存 RasterGrid（不依赖 GDAL），并给出像元尺寸、配额与覆盖率等可复核指标。
 *
 * 约定与 RasterGrid 一致：bbox 是外边框，像元尺寸 = 跨度 / 像元数，像元中心在
 * west + (col + 0.5) * cellX、north - (row + 0.5) * cellY。
 */
import type { RasterGrid } from '../../types/raster';
import type { DEMData } from '../../types';
import { isNoData } from '../raster/rasterGrid';
import { cellSizeFrom } from '../raster/rasterGrid';
import { resolveCrs } from './crsRegistry';
import { projectPoint } from './reprojectService';

export type WarpMethod = 'nearest' | 'average' | 'bilinear';

export interface WarpOptions {
  from: string;
  to: string;
  method?: WarpMethod;
  /** 目标像元尺寸（目标 CRS 单位）；缺省按中心点地面尺寸自动换算 */
  targetCellX?: number;
  targetCellY?: number;
}

export interface WarpStats {
  method: WarpMethod;
  sourceCrs: string;
  targetCrs: string;
  sourceSize: [number, number];
  targetSize: [number, number];
  /** 像元尺寸（源 / 目标，各自 CRS 单位） */
  sourceCell: [number, number];
  targetCell: [number, number];
  /** 源有效像元数 / 目标有效像元数 */
  sourceValid: number;
  targetValid: number;
  /** 目标有效像元占目标总像元的比例 */
  coverage: number;
  /** 目标范围（目标 CRS） */
  targetBbox: [number, number, number, number];
  /** 耗时（毫秒） */
  elapsed: number;
}

export interface WarpResult {
  grid: RasterGrid;
  stats: WarpStats;
}

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LON_EQ = 111320;

const EDGE_SEGMENTS = 32;

/** 源范围四条边加密后投影，取外包（只投角点会漏掉投影后的鼓出部分） */
export function projectedBbox(
  bbox: [number, number, number, number],
  from: string,
  to: string
): [number, number, number, number] {
  const [west, south, east, north] = bbox;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const consume = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (let i = 0; i <= EDGE_SEGMENTS; i++) {
    const t = i / EDGE_SEGMENTS;
    const lng = west + (east - west) * t;
    const lat = south + (north - south) * t;
    consume(...projectPoint([lng, south], from, to));
    consume(...projectPoint([lng, north], from, to));
    consume(...projectPoint([west, lat], from, to));
    consume(...projectPoint([east, lat], from, to));
  }
  return [minX, minY, maxX, maxY];
}

function centerLat(bbox: [number, number, number, number], from: string): number {
  const crs = resolveCrs(from);
  if (crs.type === 'GCS') return (bbox[1] + bbox[3]) / 2;
  const [, lat] = projectPoint([(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2], from, 'EPSG:4326');
  return lat;
}

/** 中心点地面像元尺寸（米） */
function groundCellMeters(grid: RasterGrid, from: string): [number, number] {
  const crs = resolveCrs(from);
  const [cx, cy] = [grid.cellSize.x, grid.cellSize.y];
  if (crs.type === 'PCS') return [Math.abs(cx), Math.abs(cy)];
  const lat = centerLat(grid.bbox, from);
  const cos = Math.cos((lat * Math.PI) / 180);
  return [Math.abs(cx) * METERS_PER_DEG_LON_EQ * cos, Math.abs(cy) * METERS_PER_DEG_LAT];
}

/** 目标像元尺寸（目标 CRS 单位） */
function targetCellOf(
  grid: RasterGrid,
  from: string,
  to: string
): [number, number] {
  const target = resolveCrs(to);
  const [mx, my] = groundCellMeters(grid, from);
  if (target.type === 'PCS') return [mx, my];
  // 目标为地理坐标：米 → 度
  const targetBbox4326 = from === 'EPSG:4326' ? grid.bbox : projectedBbox(grid.bbox, from, 'EPSG:4326');
  const lat = (targetBbox4326[1] + targetBbox4326[3]) / 2;
  const cos = Math.max(1e-6, Math.cos((lat * Math.PI) / 180));
  return [mx / (METERS_PER_DEG_LON_EQ * cos), my / METERS_PER_DEG_LAT];
}

function nearestValue(grid: RasterGrid, x: number, y: number): number {
  const { width, height, bbox, cellSize, data, noDataValue } = grid;
  const col = Math.floor((x - bbox[0]) / cellSize.x);
  const row = Math.floor((bbox[3] - y) / cellSize.y);
  if (col < 0 || col >= width || row < 0 || row >= height) return NaN;
  const v = data[row * width + col];
  return isNoData(v, noDataValue) ? NaN : v;
}

function bilinearValue(grid: RasterGrid, x: number, y: number): number {
  const { width, height, bbox, cellSize, data, noDataValue } = grid;
  const fx = (x - bbox[0]) / cellSize.x - 0.5;
  const fy = (bbox[3] - y) / cellSize.y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const corners: Array<{ c: number; r: number; w: number }> = [
    { c: x0, r: y0, w: (1 - tx) * (1 - ty) },
    { c: x0 + 1, r: y0, w: tx * (1 - ty) },
    { c: x0, r: y0 + 1, w: (1 - tx) * ty },
    { c: x0 + 1, r: y0 + 1, w: tx * ty },
  ];
  let sum = 0;
  let weight = 0;
  for (const k of corners) {
    if (k.c < 0 || k.c >= width || k.r < 0 || k.r >= height) continue;
    const v = data[k.r * width + k.c];
    if (isNoData(v, noDataValue)) continue;
    sum += v * k.w;
    weight += k.w;
  }
  return weight > 0 ? sum / weight : NaN;
}

const SUB = [-0.25, 0.25];

function averageValue(
  grid: RasterGrid,
  x: number,
  y: number,
  from: string,
  to: string,
  stepX: number,
  stepY: number
): number {
  // 在目标像元内做 2×2 超采样，每个子点反投影回源坐标系取最近邻
  let sum = 0;
  let n = 0;
  for (const dy of SUB) {
    for (const dx of SUB) {
      const [sx, sy] = projectPoint([x + dx * stepX, y + dy * stepY], to, from);
      const v = nearestValue(grid, sx, sy);
      if (Number.isFinite(v)) {
        sum += v;
        n += 1;
      }
    }
  }
  return n > 0 ? sum / n : NaN;
}

export function warpRaster(grid: RasterGrid, opts: WarpOptions): WarpResult {
  const started = performance.now();
  const from = resolveCrs(opts.from).code;
  const to = resolveCrs(opts.to).code;
  const method: WarpMethod = opts.method ?? 'nearest';

  if (grid.width <= 0 || grid.height <= 0) throw new Error('源栅格为空（宽或高为 0）');

  const targetBbox = from === to ? grid.bbox : projectedBbox(grid.bbox, from, to);
  const [autoX, autoY] = targetCellOf(grid, from, to);
  const cellX = opts.targetCellX && opts.targetCellX > 0 ? opts.targetCellX : autoX;
  const cellY = opts.targetCellY && opts.targetCellY > 0 ? opts.targetCellY : autoY;
  const width = Math.max(1, Math.round((targetBbox[2] - targetBbox[0]) / cellX));
  const height = Math.max(1, Math.round((targetBbox[3] - targetBbox[1]) / cellY));
  if (width * height > 40_000_000) {
    throw new Error(`目标栅格过大（${width}×${height}），请调大目标像元尺寸或缩小范围`);
  }

  const out = new Float32Array(width * height);
  const noData = grid.noDataValue;
  out.fill(Number.isNaN(noData) ? NaN : noData);

  let valid = 0;
  for (let row = 0; row < height; row++) {
    const ty = targetBbox[3] - (row + 0.5) * cellY;
    for (let col = 0; col < width; col++) {
      const tx = targetBbox[0] + (col + 0.5) * cellX;
      let v: number;
      if (from === to) {
        v = method === 'bilinear' ? bilinearValue(grid, tx, ty) : nearestValue(grid, tx, ty);
      } else {
        const [sx, sy] = projectPoint([tx, ty], to, from);
        v = method === 'nearest'
          ? nearestValue(grid, sx, sy)
          : method === 'bilinear'
            ? bilinearValue(grid, sx, sy)
            : averageValue(grid, tx, ty, from, to, cellX, cellY);
      }
      if (Number.isFinite(v)) {
        out[row * width + col] = v;
        valid += 1;
      }
    }
  }

  let sourceValid = 0;
  for (let i = 0; i < grid.data.length; i++) {
    if (!isNoData(grid.data[i], grid.noDataValue)) sourceValid += 1;
  }

  const warped: RasterGrid = {
    data: out,
    width,
    height,
    bbox: targetBbox,
    cellSize: cellSizeFrom(width, height, targetBbox),
    noDataValue: grid.noDataValue,
    format: 'warp',
    name: grid.name ? `${grid.name} (${to})` : undefined,
    crs: to,
    crsVerified: grid.crsVerified,
  };

  return {
    grid: warped,
    stats: {
      method,
      sourceCrs: from,
      targetCrs: to,
      sourceSize: [grid.width, grid.height],
      targetSize: [width, height],
      sourceCell: [Math.abs(grid.cellSize.x), Math.abs(grid.cellSize.y)],
      targetCell: [Math.abs(warped.cellSize.x), Math.abs(warped.cellSize.y)],
      sourceValid,
      targetValid: valid,
      coverage: valid / (width * height),
      targetBbox,
      elapsed: performance.now() - started,
    },
  };
}

/** DEM → RasterGrid（不迁移 DEM 链路，仅借用 warp 内核） */
export function rasterFromDEM(dem: DEMData): RasterGrid {
  const data = new Float32Array(dem.width * dem.height);
  for (let r = 0; r < dem.height; r++) {
    const row = dem.elevations[r];
    for (let c = 0; c < dem.width; c++) data[r * dem.width + c] = row[c] as number;
  }
  return {
    data,
    width: dem.width,
    height: dem.height,
    bbox: dem.bbox,
    cellSize: { x: dem.cellSize.x, y: dem.cellSize.y },
    noDataValue: dem.noDataValue,
    format: dem.format,
    name: 'dem',
    crs: dem.projection ?? 'EPSG:4326',
    crsVerified: dem.crsVerified,
  };
}

/** RasterGrid → DEM（栅格直读链路没有源 DEM 时使用） */
export function demFromGrid(grid: RasterGrid): DEMData {
  const dem = demFromRaster(grid, {
    elevations: [],
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    cellSize: grid.cellSize,
    noDataValue: grid.noDataValue,
    stats: { min: 0, max: 0, mean: 0, range: 0, validCount: 0 },
    format: 'geotiff',
  });
  // 保留导入裁剪/降采样信息，供分析入口标注真实分辨率
  if (grid.importMeta) dem.importMeta = grid.importMeta;
  if (grid.crs) dem.projection = grid.crs;
  if (grid.crsVerified !== undefined) dem.crsVerified = grid.crsVerified;
  return dem;
}

/** RasterGrid → DEM（warp 后回到 DEM 链路） */
export function demFromRaster(grid: RasterGrid, source: DEMData): DEMData {
  const elevations: number[][] = [];
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  for (let r = 0; r < grid.height; r++) {
    const row = new Array<number>(grid.width);
    for (let c = 0; c < grid.width; c++) {
      const v = grid.data[r * grid.width + c];
      row[c] = v;
      if (!isNoData(v, grid.noDataValue)) {
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        count += 1;
      }
    }
    elevations.push(row);
  }
  return {
    elevations,
    width: grid.width,
    height: grid.height,
    bbox: grid.bbox,
    cellSize: { x: Math.abs(grid.cellSize.x), y: Math.abs(grid.cellSize.y) },
    noDataValue: grid.noDataValue,
    stats: {
      min: count ? min : 0,
      max: count ? max : 0,
      mean: count ? sum / count : 0,
      range: count ? max - min : 0,
      validCount: count,
    },
    format: source.format,
    projection: 'EPSG:4326',
    crsVerified: grid.crsVerified,
  };
}
