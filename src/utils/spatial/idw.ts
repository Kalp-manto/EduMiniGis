/**
 * IDW（反距离加权）插值（P0-5）
 *
 * 相比旧实现（每个像元生成一个 Polygon、经纬度欧氏距离、无搜索半径）：
 * - 输出标准 RasterGrid（Float32Array），可直接渲染/参与栅格代数；
 * - 距离在分析投影（米制）下计算；
 * - 支持幂次、搜索半径、最近 k 点、无效值剔除；
 * - 提供逐站留一法（LOO）RMSE/MAE/偏差/R² 诊断，便于教学与验收。
 */
import type { Feature, Point } from 'geojson';
import type { RasterGrid } from '../../types/raster';
import { createRaster } from '../raster/rasterGrid';
import { analysisCrsForBbox, analysisCrsOf, projectPosition } from './analysisCrs';

export interface IdwOptions {
  bbox: [number, number, number, number];
  /** 像元边长（米）。与 width/height 二选一 */
  cellSizeMeters?: number;
  width?: number;
  height?: number;
  /** 幂次，默认 2 */
  power?: number;
  /** 搜索半径（米），0/undefined 表示不限制 */
  searchRadiusMeters?: number;
  /** 最近 k 个站点，0/undefined 表示全部 */
  k?: number;
  /** 站点值字段名，默认依次尝试 value / z / precip_mm / elevation */
  valueField?: string;
  /** 分析投影，默认按 bbox 自动选择 */
  epsg?: string;
  /** 最大像元数保护，默认 250000 */
  maxCells?: number;
  /** 邻域最少站点数，默认 1；不足则输出无值 */
  minStations?: number;
  /** 是否执行留一法交叉验证，默认 true */
  crossValidate?: boolean;
  name?: string;
}

export interface IdwStation {
  lng: number;
  lat: number;
  value: number;
}

export interface IdwDiagnostics {
  stationCount: number;
  usedStationCount: number;
  noDataCells: number;
  power: number;
  searchRadiusMeters: number;
  k: number;
  minStations: number;
  crossValidated: boolean;
  analysisEpsg: string;
  /** 留一法交叉验证指标（站点 < 2 时为 NaN） */
  rmse: number;
  mae: number;
  bias: number;
  r2: number;
}

export interface IdwResult {
  grid: RasterGrid;
  diagnostics: IdwDiagnostics;
  usedStations: IdwStation[];
  skipped: Array<{ index: number; reason: string }>;
}

const VALUE_FIELDS = ['value', 'z', 'precip_mm', 'elevation', 'precip', 'rainfall'];

function extractStations(points: Feature[], valueField?: string): { stations: IdwStation[]; skipped: IdwResult['skipped'] } {
  const stations: IdwStation[] = [];
  const skipped: IdwResult['skipped'] = [];
  points.forEach((feature, index) => {
    if (feature.geometry?.type !== 'Point') {
      skipped.push({ index, reason: '不是点要素' });
      return;
    }
    const coords = (feature.geometry as Point).coordinates;
    const props = feature.properties ?? {};
    let raw: unknown;
    if (valueField) raw = props[valueField];
    else {
      for (const key of VALUE_FIELDS) {
        if (props[key] !== undefined) {
          raw = props[key];
          break;
        }
      }
    }
    const value = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(value)) {
      skipped.push({ index, reason: `缺少有效数值字段（尝试 ${valueField ?? VALUE_FIELDS.join('/')}）` });
      return;
    }
    stations.push({ lng: coords[0], lat: coords[1], value });
  });
  return { stations, skipped };
}

/** 由 bbox + 像元边长（米）估算输出行列数 */
export function estimateIdwSize(bbox: [number, number, number, number], cellSizeMeters: number): { width: number; height: number } {
  const lat = (bbox[1] + bbox[3]) / 2;
  const mPerDegLat = 111319.49079327358;
  const mPerDegLng = mPerDegLat * Math.cos((lat * Math.PI) / 180);
  const width = Math.max(2, Math.round(((bbox[2] - bbox[0]) * mPerDegLng) / cellSizeMeters) + 1);
  const height = Math.max(2, Math.round(((bbox[3] - bbox[1]) * mPerDegLat) / cellSizeMeters) + 1);
  return { width, height };
}

/**
 * 建议最小像元尺寸（米）：让网格像元数不超过 maxCells。
 * 用于默认“自动”模式，以及超限时给用户可执行的修复值。
 */
export function suggestIdwCellSize(
  bbox: [number, number, number, number],
  maxCells = 250_000,
): number {
  const [west, south, east, north] = bbox;
  if (!(east > west && north > south)) return 1;
  const crs = analysisCrsForBbox(bbox);
  const sw = projectPosition([west, south], crs);
  const nw = projectPosition([west, north], crs);
  const se = projectPosition([east, south], crs);
  const widthM = Math.abs(se[0] - sw[0]);
  const heightM = Math.abs(nw[1] - sw[1]);
  const cell = Math.sqrt(Math.max(1, widthM * heightM) / Math.max(1, maxCells));
  // 2% 余量，抵消经纬度→投影的取整误差
  return Math.max(1, Math.ceil(cell * 1.02));
}

/** 同步 IDW（可在 Worker 内调用） */
export function idwRaster(points: Feature[], opts: IdwOptions): IdwResult {
  const { bbox } = opts;
  const [west, south, east, north] = bbox;
  if (!(east > west && north > south)) throw new Error('IDW 范围无效');

  const power = opts.power ?? 2;
  if (!(power > 0)) throw new Error('幂次必须大于 0');
  const maxCells = opts.maxCells ?? 250_000;
  const crs = opts.epsg ? analysisCrsOf(opts.epsg) : analysisCrsForBbox(bbox);

  let width = opts.width;
  let height = opts.height;
  if (!width || !height) {
    if (!opts.cellSizeMeters || opts.cellSizeMeters <= 0) throw new Error('需要 width/height 或有效的 cellSizeMeters');
    const size = estimateIdwSize(bbox, opts.cellSizeMeters);
    width = width ?? size.width;
    height = height ?? size.height;
  }
  width = Math.max(2, Math.floor(width));
  height = Math.max(2, Math.floor(height));
  const cells = width * height;
  if (cells > maxCells) {
    const suggested = suggestIdwCellSize(bbox, maxCells);
    throw new Error(
      `IDW 网格 ${width}×${height}=${cells.toLocaleString()} 像元，超过上限 ${maxCells.toLocaleString()}；请把像元大小调到 ≥ ${suggested} m，或缩小分析范围`,
    );
  }

  const { stations: allStations, skipped } = extractStations(points, opts.valueField);
  if (!allStations.length) throw new Error('没有有效的点数据（需要几何为 Point 且含数值字段）');

  const projected = allStations.map((s) => ({
    ...s,
    x: projectPosition([s.lng, s.lat], crs)[0],
    y: projectPosition([s.lng, s.lat], crs)[1],
  }));

  const k = opts.k && opts.k > 0 ? Math.floor(opts.k) : 0;
  const radius = opts.searchRadiusMeters && opts.searchRadiusMeters > 0 ? opts.searchRadiusMeters : 0;
  const minStations = Math.max(1, Math.floor(opts.minStations ?? 1));
  const crossValidate = opts.crossValidate !== false;

  const grid = createRaster({
    width,
    height,
    bbox,
    noDataValue: NaN,
    format: 'idw',
    name: opts.name ?? 'IDW 插值',
  });
  const dst = grid.data as Float32Array;
  const dx = width > 1 ? (east - west) / (width - 1) : 0;
  const dy = height > 1 ? (north - south) / (height - 1) : 0;

  let noDataCells = 0;
  for (let row = 0; row < height; row++) {
    const lat = north - row * dy;
    for (let col = 0; col < width; col++) {
      const lng = west + col * dx;
      const [px, py] = projectPosition([lng, lat], crs);
      let nearestIndex = -1;
      let nearestDist = Infinity;
      const neighbors: Array<{ d: number; idx: number }> = [];
      for (let i = 0; i < projected.length; i++) {
        const s = projected[i]!;
        const d = Math.hypot(px - s.x, py - s.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIndex = i;
        }
        if (radius === 0 || d <= radius) neighbors.push({ d, idx: i });
      }
      let value = NaN;
      if (nearestIndex >= 0 && nearestDist <= 1e-6) {
        value = projected[nearestIndex]!.value;
      } else {
        const list = neighbors.length ? neighbors : (radius > 0 ? [] : [{ d: nearestDist, idx: nearestIndex }]);
        if (list.length >= minStations && list.length && nearestIndex >= 0) {
          const chosen = k > 0 ? list.sort((a, b) => a.d - b.d).slice(0, k) : list;
          let num = 0;
          let den = 0;
          for (const n of chosen) {
            if (!Number.isFinite(n.d)) continue;
            if (n.d <= 0) {
              num = projected[n.idx]!.value;
              den = 1;
              break;
            }
            const w = 1 / Math.pow(n.d, power);
            num += projected[n.idx]!.value * w;
            den += w;
          }
          if (den > 0) value = num / den;
        }
      }
      dst[row * width + col] = value;
      if (Number.isNaN(value)) noDataCells += 1;
    }
  }

  // 留一法交叉验证（可关闭以缩短大网格耗时）
  let sse = 0;
  let sae = 0;
  let sbias = 0;
  let count = 0;
  const observed: number[] = [];
  if (crossValidate) {
    for (let i = 0; i < projected.length; i++) {
      const target = projected[i]!;
      const neighbors: Array<{ d: number; idx: number }> = [];
      for (let j = 0; j < projected.length; j++) {
        if (j === i) continue;
        const s = projected[j]!;
        const d = Math.hypot(target.x - s.x, target.y - s.y);
        if (radius === 0 || d <= radius) neighbors.push({ d, idx: j });
      }
      if (neighbors.length < minStations) continue;
      const chosen = k > 0 ? neighbors.sort((a, b) => a.d - b.d).slice(0, k) : neighbors;
      let num = 0;
      let den = 0;
      for (const n of chosen) {
        if (n.d <= 0) {
          num = projected[n.idx]!.value;
          den = 1;
          break;
        }
        const w = 1 / Math.pow(n.d, power);
        num += projected[n.idx]!.value * w;
        den += w;
      }
      if (!(den > 0)) continue;
      const predicted = num / den;
      const err = predicted - target.value;
      sse += err * err;
      sae += Math.abs(err);
      sbias += err;
      count += 1;
      observed.push(target.value);
    }
  }
  const rmse = count ? Math.sqrt(sse / count) : NaN;
  const mae = count ? sae / count : NaN;
  const bias = count ? sbias / count : NaN;
  let r2 = NaN;
  if (count > 1) {
    const mean = observed.reduce((s, v) => s + v, 0) / observed.length;
    const sst = observed.reduce((s, v) => s + (v - mean) * (v - mean), 0);
    r2 = sst > 0 ? 1 - sse / sst : NaN;
  }

  return {
    grid,
    usedStations: allStations,
    skipped,
    diagnostics: {
      stationCount: points.length,
      usedStationCount: allStations.length,
      noDataCells,
      power,
      searchRadiusMeters: radius,
      k,
      minStations,
      crossValidated: crossValidate,
      analysisEpsg: crs.epsg,
      rmse,
      mae,
      bias,
      r2,
    },
  };
}
