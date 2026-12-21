/**
 * 水文分析核心类型与工具
 *
 * 将 DEMData（二维矩阵）转换为高效的一维 TypedArray 网格，
 * 供填洼 / 流向 / 流量 / 河网 / 集水区等算法共用。
 */

export interface HydroGrid {
  cols: number;
  rows: number;
  /** 经度方向分辨率（度/像元） */
  cellSizeX: number;
  /** 纬度方向分辨率（度/像元） */
  cellSizeY: number;
  noData: number;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** 高程，row-major 一维数组 */
  elevations: Float32Array;
  /** 位置是否可信；手动指定源坐标系时为 false（面积/体积计算前需核对） */
  crsVerified?: boolean;
}

/** DEMData（二维）→ HydroGrid（一维 Float32Array） */
export function demToGrid(
  dem: {
    elevations: number[][];
    width: number;
    height: number;
    bbox: [number, number, number, number];
    cellSize: { x: number; y: number };
    noDataValue: number;
    crsVerified?: boolean;
  }
): HydroGrid {
  const { width, height } = dem;
  const elevations = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const src = dem.elevations[row];
    const base = row * width;
    for (let col = 0; col < width; col++) {
      const v = src[col];
      elevations[base + col] = Number.isFinite(v) ? v : dem.noDataValue;
    }
  }
  return {
    cols: width,
    rows: height,
    cellSizeX: dem.cellSize.x,
    cellSizeY: dem.cellSize.y,
    noData: dem.noDataValue,
    bbox: dem.bbox,
    elevations,
    crsVerified: dem.crsVerified,
  };
}

/** 像元索引（row-major） */
export const idx = (row: number, col: number, cols: number): number => row * cols + col;

/** 像元中心地理坐标 */
export function cellCenter(
  grid: { bbox: [number, number, number, number]; cellSizeX: number; cellSizeY: number; cols: number },
  row: number,
  col: number
): [number, number] {
  const x = grid.bbox[0] + (col + 0.5) * grid.cellSizeX;
  const y = grid.bbox[3] - (row + 0.5) * grid.cellSizeY;
  return [x, y];
}

/** 8 邻域 D8 方向：ESRI 编码 1=E 2=SE 4=S 8=SW 16=W 32=NW 64=N 128=NE */
export const D8_DIRS = [
  { code: 1, dc: 1, dr: 0, dist: 1.0 },   // E
  { code: 2, dc: 1, dr: 1, dist: Math.SQRT2 }, // SE
  { code: 4, dc: 0, dr: 1, dist: 1.0 },   // S
  { code: 8, dc: -1, dr: 1, dist: Math.SQRT2 }, // SW
  { code: 16, dc: -1, dr: 0, dist: 1.0 },  // W
  { code: 32, dc: -1, dr: -1, dist: Math.SQRT2 }, // NW
  { code: 64, dc: 0, dr: -1, dist: 1.0 },  // N
  { code: 128, dc: 1, dr: -1, dist: Math.SQRT2 }, // NE
] as const;

/** D8 编码 → [dr, dc]（0 表示无流向/汇点） */
export function d8Step(code: number): [number, number] {
  switch (code) {
    case 1: return [0, 1];
    case 2: return [1, 1];
    case 4: return [1, 0];
    case 8: return [1, -1];
    case 16: return [0, -1];
    case 32: return [-1, -1];
    case 64: return [-1, 0];
    case 128: return [-1, 1];
    default: return [0, 0];
  }
}

/** grid 逆变换：lng/lat → [row, col]（可越界，调用方需检查） */
export function lngLatToCell(
  grid: { bbox: [number, number, number, number]; cellSizeX: number; cellSizeY: number; rows: number; cols: number },
  lng: number,
  lat: number
): [number, number] {
  const col = Math.floor((lng - grid.bbox[0]) / grid.cellSizeX);
  const row = Math.floor((grid.bbox[3] - lat) / grid.cellSizeY);
  return [row, col];
}

/** 统计有效高程范围（用于 ε 计算） */
export function elevationRange(grid: HydroGrid): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  const { elevations, noData } = grid;
  for (let i = 0; i < elevations.length; i++) {
    const v = elevations[i];
    if (v === noData || !Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) return { min: 0, max: 1 };
  return { min, max };
}
