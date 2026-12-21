import * as toGeojson from '@tmcw/togeojson';
import * as topojson from 'topojson-client';
import type { Feature, FeatureCollection, Point, Position } from 'geojson';
import type { Layer, RasterMetadata, DEMRenderOptions } from '../types';
import { initializeFeatureSubsets } from '../types';
import type { RasterGrid, RasterCategory } from '../types/raster';
import { gridFromTypedArray, buildStats } from './raster/rasterGrid';
import { renderGridToImage } from './raster/rasterRender';
import { detectCategories, withCategoryStats, categoryColor } from './raster/rasterCategory';
import { decodeGeoTiff, gridFromDecoded } from './raster/geotiffDecode';
import { getRasterImportLimits } from './raster/rasterProbe';
import { loadDEM, isDEMFile } from './demLoader';
import { renderDEMToImage } from './demRenderer';
import {
  detectProjectionFromWKT,
  guessProjectionByCoordinates,
  reprojectGeoJSON,
  extractFirstCoordinate,
} from './projections';
import { inspectRasterCrs } from './raster/rasterCrs';
import { warpRaster, demFromGrid } from './spatial/rasterWarp';
import { resolveCrs } from './spatial/crsRegistry';

// shpjs 模块的类型定义（用于动态导入时的类型断言）
interface ShpjsModuleType {
  default: (buffer: ArrayBuffer) => Promise<FeatureCollection>;
  combine: (arr: [any, any]) => Promise<FeatureCollection>;
  parseShp: (shp: ArrayBuffer, shx?: ArrayBuffer) => Promise<FeatureCollection>;
  parseDbf: (dbf: ArrayBuffer) => Promise<any>;
}

export interface LoadResult {
  success: boolean;
  data?: Feature[] | FeatureCollection;
  layer?: Layer;
  metadata?: RasterMetadata | {
    totalFiles: number;
    successfulLoads: number;
    additionalLayers: string[];
  };
  error?: string;
  /** 非致命提示（例如未从文件读取到 CRS，已按范围推断为 4326） */
  warning?: string;
  /** 数据当前存储坐标系（转换后统一为 EPSG:4326） */
  crs?: string;
  /** 识别到的源坐标系（导入前的 CRS） */
  sourceCrs?: string;
  /** 识别来源 */
  crsSource?: Layer['crsSource'];
}

/** 导入选项：大栅格可显式选择降采样倍率，并接收解析进度 */
export interface LoadOptions {
  /** 栅格降采样倍率（1=原始分辨率）；仅对 GeoTIFF 生效 */
  downsample?: number;
  /** 只导入源栅格的该像元窗口 [x0, y0, x1, y1]（裁剪导入）；仅对 GeoTIFF 生效 */
  windowPx?: [number, number, number, number];
  /** 解析进度 0~1 */
  onProgress?: (ratio: number) => void;
  /** 手动指定的源坐标系（文件缺少/误标 CRS 时使用；优先于文件声明） */
  sourceCrs?: string | null;
}

interface GeoRasterData {
  width: number;
  height: number;
  bbox: [number, number, number, number];
  noDataValue: number | null;
  values?: number[][][];
  min?: number[];
  max?: number[];
  crsWarning?: string;
  /** 识别到的源坐标系（EPSG 号）；null 表示 WKT / 地方系或未识别 */
  crsEpsg?: number | null;
  /** 规范源坐标系代码（EPSG:xxxx / ESRI:xxxx / CUSTOM:xxxx） */
  crsCode?: string | null;
  crsSource?: 'geokey' | 'wkt' | 'manual' | 'bbox-assumed' | 'unknown';
  crsVerified?: boolean;
}

async function parseGeoRaster(buffer: ArrayBuffer, manualCrs?: string | null): Promise<GeoRasterData> {
  // georaster 的解析函数是默认导出（default），无 .parse 具名导出；
  // 兼容 default / parse / 模块自身三种形式
  // @ts-expect-error georaster 模块没有类型声明
  const mod = await import('georaster');
  const parse = (mod as { default?: unknown }).default
    ?? (mod as { parse?: unknown }).parse
    ?? mod;

  if (typeof parse !== 'function') {
    throw new Error('georaster 模块加载异常：未找到解析函数');
  }

  const raw = await (parse as (b: ArrayBuffer) => Promise<unknown>)(buffer) as {
    width: number;
    height: number;
    noDataValue?: number;
    values?: number[][][];
    min?: number[];
    max?: number[];
    mins?: number[];
    maxs?: number[];
    xmin?: number;
    ymin?: number;
    xmax?: number;
    ymax?: number;
    bbox?: [number, number, number, number];
    getBoundingBox?: () => [number, number, number, number];
    projection?: unknown;
    epsg?: unknown;
    spatialReference?: unknown;
    geoKeys?: Record<string, unknown>;
  };

  if (!raw || typeof raw.width !== 'number' || typeof raw.height !== 'number') {
    throw new Error('GeoTIFF 解析结果不完整（缺少宽度/高度）');
  }

  // georaster 存在多种提供地理范围的方式，逐一兜底，避免把合法 GeoTIFF 判为失败：
  // 1) 部分版本直接下发 bbox 数组；2) 提供 getBoundingBox()；3) 提供 xmin/xmax/ymin/ymax 字段
  // 统一规约为 [west, south, east, north]（EPSG:4326 经纬度）
  let bbox: [number, number, number, number] | undefined = Array.isArray(raw.bbox) ? (raw.bbox as [number, number, number, number]) : undefined;
  if (!bbox && typeof raw.getBoundingBox === 'function') {
    const gb = raw.getBoundingBox();
    if (Array.isArray(gb) && gb.length === 4) bbox = gb as [number, number, number, number];
  }
  if (
    !bbox
    && Number.isFinite(raw.xmin) && Number.isFinite(raw.ymin)
    && Number.isFinite(raw.xmax) && Number.isFinite(raw.ymax)
  ) {
    bbox = [raw.xmin as number, raw.ymin as number, raw.xmax as number, raw.ymax as number];
  }
  if (!bbox) {
    throw new Error('GeoTIFF 解析结果不完整（无法计算地理范围）');
  }

  // P0-1：CRS 明确化。非 4326 或无法判定为经纬度时给出错误/警告，绝不静默当经纬度。
  const crs = inspectRasterCrs(raw, bbox, { manualCrs });
  if (crs.error) throw new Error([crs.error, ...(crs.hints ?? [])].filter(Boolean).join('\n'));

  return {
    width: raw.width,
    height: raw.height,
    bbox,
    noDataValue: raw.noDataValue ?? null,
    values: raw.values,
    min: raw.min ?? raw.mins,
    max: raw.max ?? raw.maxs,
    crsWarning: crs.warning,
    crsEpsg: crs.epsg,
    crsCode: crs.code,
    crsSource: crs.source,
    crsVerified: crs.verified,
  };
}

/**
 * 非 4326 栅格在导入时自动 warp 到 WGS84。
 * 连续场用双线性、类别栅格用最近邻（由调用方指定）。
 */
function warpGeoRasterToWgs84(geo: GeoRasterData, method: 'nearest' | 'bilinear'): GeoRasterData {
  const from = geo.crsCode || (geo.crsEpsg ? `EPSG:${geo.crsEpsg}` : null);
  const bands = geo.values;
  if (!from || from === 'EPSG:4326' || !bands || bands.length === 0) return geo;
  const noData = geo.noDataValue ?? NaN;
  const values: number[][][] = [];
  let targetBbox = geo.bbox;
  let sourceCell: [number, number] = [0, 0];
  let targetCell: [number, number] = [0, 0];
  let size: [number, number] = [geo.width, geo.height];

  for (const band of bands) {
    const flat = new Float32Array(geo.width * geo.height);
    for (let r = 0; r < geo.height; r++) {
      const row = band[r];
      if (!row) continue;
      for (let c = 0; c < geo.width; c++) flat[r * geo.width + c] = row[c] as number;
    }
    const grid = gridFromTypedArray(flat, {
      width: geo.width,
      height: geo.height,
      bbox: geo.bbox,
      noDataValue: noData,
      format: 'geotiff',
      name: '',
    });
    const warped = (() => {
      try {
        return warpRaster(grid, { from, to: 'EPSG:4326', method });
      } catch (e) {
        throw new Error(`栅格自动重投影失败（${from} → EPSG:4326）：${(e as Error).message}`);
      }
    })();
    targetBbox = warped.stats.targetBbox;
    sourceCell = warped.stats.sourceCell;
    targetCell = warped.stats.targetCell;
    size = warped.stats.targetSize;
    const rows: number[][] = [];
    for (let r = 0; r < warped.grid.height; r++) {
      const row = new Array<number>(warped.grid.width);
      for (let c = 0; c < warped.grid.width; c++) row[c] = warped.grid.data[r * warped.grid.width + c] as number;
      rows.push(row);
    }
    values.push(rows);
  }

  const min: number[] = [];
  const max: number[] = [];
  for (const band of values) {
    let mn = Infinity;
    let mx = -Infinity;
    for (const row of band) {
      for (const v of row) {
        if (v === noData || !Number.isFinite(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    min.push(Number.isFinite(mn) ? mn : 0);
    max.push(Number.isFinite(mx) ? mx : 0);
  }

  const cellText =
    `像元 ${sourceCell[0].toPrecision(4)}×${sourceCell[1].toPrecision(4)}（${from}）→ ` +
    `${targetCell[0].toPrecision(4)}×${targetCell[1].toPrecision(4)}（度），` +
    `行列 ${geo.width}×${geo.height} → ${size[0]}×${size[1]}`;

  return {
    ...geo,
    width: size[0],
    height: size[1],
    bbox: targetBbox,
    values,
    min,
    max,
    crsEpsg: 4326,
    crsCode: 'EPSG:4326',
    crsWarning: [geo.crsWarning, `已从 ${from} 自动 warp 到 EPSG:4326：${cellText}。`]
      .filter(Boolean)
      .join(' '),
  };
}

/**
 * 老版 GeoJSON 允许顶层 crs 成员（urn:ogc:def:crs:EPSG::4549 等），
 * 读出其中的 EPSG 号作为投影提示。
 */
function crsHintFromGeoJson(data: unknown): string | null {
  const name = (data as { crs?: { properties?: { name?: unknown } } })?.crs?.properties?.name;
  if (typeof name !== 'string') return null;
  const match = name.match(/EPSG:+\s*(\d+)/i);
  return match ? `EPSG:${match[1]}` : null;
}

/** GeoJSON 坐标点校验：[lng, lat]（允许附加高程等维度），经纬度必须是有限数值 */
function isValidPosition(value: unknown): value is Position {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    Number.isFinite(value[0]) &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1])
  );
}

interface GeometrySanitizeStats {
  droppedPositions: number;
  droppedFeatures: number;
}

/** 过滤坐标列表中的非法点；剩余少于 min 个则整段丢弃 */
function cleanPositions(
  value: unknown,
  min: number,
  stats: GeometrySanitizeStats,
): Position[] | null {
  if (!Array.isArray(value)) return null;
  const kept: Position[] = [];
  for (const item of value) {
    if (isValidPosition(item)) kept.push(item);
    else stats.droppedPositions += 1;
  }
  return kept.length >= min ? kept : null;
}

/** 过滤面环：每个环至少 4 个有效点（首尾闭合由后续渲染自行处理） */
function cleanPolygonRings(
  value: unknown,
  stats: GeometrySanitizeStats,
): Position[][] | null {
  if (!Array.isArray(value)) return null;
  const rings: Position[][] = [];
  for (const rawRing of value) {
    const ring = cleanPositions(rawRing, 4, stats);
    if (ring) rings.push(ring);
  }
  return rings.length > 0 ? rings : null;
}

interface GeoJsonGeometryLike {
  type?: string;
  coordinates?: unknown;
  geometries?: unknown[];
}

/**
 * 清理几何中的非法坐标：
 * - 坐标点必须是 [lng, lat]（可带额外维度）的有限数值；
 * - 面环至少 4 个有效点、线至少 2 个，否则丢弃该环/线；
 * - 清理后没有任何有效几何时返回 false，由调用方剔除该要素。
 * 说明：Leaflet 的 L.geoJSON 遇到嵌套错误坐标会抛 `Invalid LatLng object`，
 * 进而在 React effect 中冒泡成整页崩溃；这里在入库前统一收敛。
 */
function sanitizeGeometryInPlace(geometry: unknown, stats: GeometrySanitizeStats): boolean {
  if (!geometry || typeof geometry !== 'object') return false;
  const g = geometry as GeoJsonGeometryLike;

  switch (g.type) {
    case 'Point':
      return isValidPosition(g.coordinates);
    case 'MultiPoint': {
      const pts = cleanPositions(g.coordinates, 1, stats);
      if (!pts) return false;
      g.coordinates = pts;
      return true;
    }
    case 'LineString': {
      const line = cleanPositions(g.coordinates, 2, stats);
      if (!line) return false;
      g.coordinates = line;
      return true;
    }
    case 'MultiLineString': {
      if (!Array.isArray(g.coordinates)) return false;
      const lines: Position[][] = [];
      for (const rawLine of g.coordinates) {
        const line = cleanPositions(rawLine, 2, stats);
        if (line) lines.push(line);
      }
      if (!lines.length) return false;
      g.coordinates = lines;
      return true;
    }
    case 'Polygon': {
      const rings = cleanPolygonRings(g.coordinates, stats);
      if (!rings) return false;
      g.coordinates = rings;
      return true;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(g.coordinates)) return false;
      const polygons: Position[][][] = [];
      for (const rawPolygon of g.coordinates) {
        const rings = cleanPolygonRings(rawPolygon, stats);
        if (rings) polygons.push(rings);
      }
      if (!polygons.length) return false;
      g.coordinates = polygons;
      return true;
    }
    case 'GeometryCollection': {
      if (!Array.isArray(g.geometries)) return false;
      const geometries: unknown[] = [];
      for (const child of g.geometries) {
        if (sanitizeGeometryInPlace(child, stats)) geometries.push(child);
      }
      if (!geometries.length) return false;
      g.geometries = geometries;
      return true;
    }
    default:
      // 未知几何类型保持原样，交给后续流程判断
      return true;
  }
}

/** 逐要素清理几何；清理后无有效几何的要素整体剔除 */
function sanitizeFeatureCollection(collection: FeatureCollection): FeatureCollection {
  const stats: GeometrySanitizeStats = { droppedPositions: 0, droppedFeatures: 0 };
  const originalFeatures = collection.features ?? [];
  const features = originalFeatures.filter((feature) => {
    if (!feature || typeof feature !== 'object') {
      stats.droppedFeatures += 1;
      return false;
    }
    if (!sanitizeGeometryInPlace(feature.geometry, stats)) {
      stats.droppedFeatures += 1;
      return false;
    }
    return true;
  });
  if (stats.droppedPositions || stats.droppedFeatures) {
    console.warn(
      `[GeoJSON] 已清理非法坐标 ${stats.droppedPositions} 个，剔除无效几何要素 ${stats.droppedFeatures} 个`,
    );
  }
  return Array.isArray(collection.features) && features.length === originalFeatures.length
    ? collection
    : { ...collection, features };
}

/**
 * 加载 GeoJSON 文件
 */
export async function loadGeoJSON(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    
    if (data.type === 'FeatureCollection') {
      const sanitized = sanitizeFeatureCollection(data as FeatureCollection);
      const detected = autoReprojectIfNeeded(sanitized, crsHintFromGeoJson(data));
      if (detected.error) return { success: false, error: `GeoJSON 坐标系识别失败：${detected.error}` };
      return {
        success: true,
        data: detected.geojson,
        crs: 'EPSG:4326',
        sourceCrs: detected.sourceCrs,
        crsSource: detected.crsSource,
        warning: detected.warning,
      };
    } else if (data.type === 'Feature') {
      const sanitized = sanitizeFeatureCollection({
        type: 'FeatureCollection',
        features: [data as Feature],
      });
      if (sanitized.features.length === 0) {
        return { success: false, error: 'GeoJSON 中没有可用的几何要素' };
      }
      const detected = autoReprojectIfNeeded(sanitized, crsHintFromGeoJson(data));
      if (detected.error) return { success: false, error: `GeoJSON 坐标系识别失败：${detected.error}` };
      return {
        success: true,
        data: detected.geojson.features as Feature[],
        crs: 'EPSG:4326',
        sourceCrs: detected.sourceCrs,
        crsSource: detected.crsSource,
        warning: detected.warning,
      };
    }
    
    return { success: false, error: '无效的 GeoJSON 格式' };
  } catch (e) {
    return { success: false, error: `解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 KML 文件
 */
export async function loadKML(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/xml');
    const geojson = toGeojson.kml(doc);
    
    return { success: true, data: geojson as FeatureCollection };
  } catch (e) {
    return { success: false, error: `KML 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 GPX 文件
 */
export async function loadGPX(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/xml');
    const geojson = toGeojson.gpx(doc);
    
    return { success: true, data: geojson as FeatureCollection };
  } catch (e) {
    return { success: false, error: `GPX 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 Shapefile（单个 ZIP 或 SHP 文件）
 * ZIP 文件会自动包含 .prj 文件，shpjs 会自动处理投影
 */
export async function loadShapefile(file: File): Promise<LoadResult> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    // 动态导入 shpjs
    const shpModule = await import('shpjs') as unknown as ShpjsModuleType;
    const geojson = await shpModule.default(arrayBuffer);
    
    // 检查坐标是否需要重投影（如果 ZIP 内 .prj 缺失，shpjs 输出可能是投影坐标）
    const reprojected = autoReprojectIfNeeded(geojson as FeatureCollection);
    if (reprojected.error) {
      return { success: false, error: `Shapefile 坐标系识别失败：${reprojected.error}` };
    }
    
    return {
      success: true,
      data: reprojected.geojson,
      crs: 'EPSG:4326',
      sourceCrs: reprojected.sourceCrs,
      crsSource: reprojected.crsSource,
      warning: reprojected.warning,
    };
  } catch (e) {
    const errorMsg = (e as Error).message;
    // 提供更详细的错误提示
    if (errorMsg.includes('shx') || errorMsg.includes('index')) {
      return { 
        success: false, 
        error: `Shapefile 解析失败: 缺少索引文件 (.shx)。请将 .shp、.shx、.dbf 文件打包为 ZIP 后导入，或同时选择这三个文件。` 
      };
    }
    if (errorMsg.includes('dbf') || errorMsg.includes('attribute')) {
      return { 
        success: false, 
        error: `Shapefile 解析失败: 缺少属性文件 (.dbf)。请将 .shp、.shx、.dbf 文件打包为 ZIP 后导入，或同时选择这三个文件。` 
      };
    }
    return { 
      success: false, 
      error: `Shapefile 解析失败: ${errorMsg}。\n提示：Shapefile 需要完整的文件集（.shp + .shx + .dbf），建议打包为 ZIP 文件导入。` 
    };
  }
}

/**
 * 自动检测并重投影 GeoJSON 到 WGS84
 * 当数据坐标超出经纬度范围时，自动猜测源投影并转换
 * @param geojson 原始 GeoJSON
 * @param projectionHint 可选的投影提示（来自 .prj 文件）
 */
function autoReprojectIfNeeded(
  geojson: FeatureCollection,
  projectionHint?: string | null
): { geojson: FeatureCollection; sourceCrs: string; crsSource: Layer['crsSource']; warning?: string; error?: string } {
  // 提取首个坐标点
  const firstCoord = extractFirstCoordinate(geojson);
  const hintSource: Layer['crsSource'] = projectionHint ? 'prj' : 'default';
  if (!firstCoord) {
    return { geojson, sourceCrs: 'EPSG:4326', crsSource: hintSource };
  }
  
  const [x, y] = firstCoord;
  
  // 如果坐标已经在经纬度范围内，无需转换
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90 && !projectionHint) {
    return { geojson, sourceCrs: 'EPSG:4326', crsSource: 'default' };
  }
  
  // 优先使用 .prj 文件指定的投影
  let sourceProjection = projectionHint;
  let crsSource: Layer['crsSource'] = 'prj';
  
  // 否则根据坐标范围猜测
  if (!sourceProjection) {
    sourceProjection = guessProjectionByCoordinates(x, y);
    crsSource = 'guess';
    console.log(`[投影检测] 根据坐标 (${x}, ${y}) 猜测源投影为: ${sourceProjection}`);
  } else {
    console.log(`[投影检测] 使用 .prj 文件指定的投影: ${sourceProjection}`);
    // 确保该 EPSG 已注册到 proj4（GeoJSON crs 成员可能是 4513–4533 等未预置定义的号段）
    try {
      resolveCrs(sourceProjection);
    } catch {
      // 不支持的编号：后续重投影会失败并给出明确提示
    }
  }
  
  // 猜不出投影时退回 4326：坐标明显超范围必须明确告警，不能静默当经纬度
  if (sourceProjection === 'EPSG:4326') {
    return {
      geojson,
      sourceCrs: 'EPSG:4326',
      crsSource,
      warning:
        crsSource === 'guess'
          ? `坐标 (${x}, ${y}) 超出经纬度范围，但无法推断源投影；已按原值载入，位置可能不正确。` +
            '请在「变换 / 投影」中手动指定 EPSG 后重投影。'
          : undefined,
    };
  }
  
  // 执行重投影
  try {
    const reprojected = reprojectGeoJSON(geojson, sourceProjection);
    const check = extractFirstCoordinate(reprojected);
    if (check && (Math.abs(check[0]) > 180 || Math.abs(check[1]) > 90)) {
      return {
        geojson,
        sourceCrs: sourceProjection,
        crsSource,
        error:
          `按 ${sourceProjection} 转换后坐标仍超出经纬度范围（例如 ${check[0].toFixed(3)}, ${check[1].toFixed(3)}）。` +
          '常见原因是带号前缀 / 中央经线定义不匹配（如 4549 与 4528 的区别），' +
          '请确认数据真实 EPSG 后，在「变换 / 投影」中手动指定并重投影。',
      };
    }
    console.log(`[投影转换] ${sourceProjection} -> EPSG:4326 转换完成`);
    return {
      geojson: reprojected as FeatureCollection,
      sourceCrs: sourceProjection,
      crsSource,
      warning:
        `已识别源坐标系 ${sourceProjection} 并转换为 EPSG:4326（原始 CRS 已记录在图层元数据）。` +
        (crsSource === 'guess' ? '该识别按坐标范围推断，请在「变换 / 投影」中核对是否符合数据实际来源。' : ''),
    };
  } catch (e) {
    console.error('[投影转换] 失败:', e);
    return {
      geojson,
      sourceCrs: sourceProjection,
      crsSource,
      warning:
        `识别到源坐标系 ${sourceProjection}，但转换失败（${(e as Error).message}）；` +
        '坐标仍按原值载入，位置可能不正确，请在「变换 / 投影」中手动指定 EPSG 后重投影。',
    };
  }
}

/**
 * 加载 Shapefile 文件集（多个文件组合）
 * 支持 .shp + .shx + .dbf + .prj 组合导入
 */
export async function loadShapefileFiles(files: File[]): Promise<LoadResult> {
  try {
    // 动态导入 shpjs
    const shpModule = await import('shpjs') as unknown as ShpjsModuleType;
    
    // 查找各类型文件
    const shpFile = files.find(f => f.name.toLowerCase().endsWith('.shp'));
    const shxFile = files.find(f => f.name.toLowerCase().endsWith('.shx'));
    const dbfFile = files.find(f => f.name.toLowerCase().endsWith('.dbf'));
    const prjFile = files.find(f => f.name.toLowerCase().endsWith('.prj'));
    
    if (!shpFile) {
      return { success: false, error: '缺少主文件 (.shp)' };
    }
    
    // 读取 .prj 文件（如有）以获取投影信息
    let projectionHint: string | null = null;
    if (prjFile) {
      try {
        const prjText = await prjFile.text();
        projectionHint = detectProjectionFromWKT(prjText);
        console.log(`[Shapefile] .prj 文件检测到投影: ${projectionHint}`);
      } catch (e) {
        console.warn('[Shapefile] .prj 文件读取失败:', e);
      }
    }
    
    // 读取文件内容
    const shpBuffer = await shpFile.arrayBuffer();
    const shxBuffer = shxFile ? await shxFile.arrayBuffer() : null;
    const dbfBuffer = dbfFile ? await dbfFile.arrayBuffer() : null;
    
    let geojson: FeatureCollection;
    let warning: string | undefined;
    
    if (shxBuffer && dbfBuffer) {
      // 完整组合
      geojson = await shpModule.combine([
        shpModule.parseShp(shpBuffer, shxBuffer),
        shpModule.parseDbf(dbfBuffer)
      ]) as FeatureCollection;
    } else if (shxBuffer) {
      // 仅 shp + shx（无属性）
      geojson = await shpModule.parseShp(shpBuffer, shxBuffer) as FeatureCollection;
    } else {
      // 仅 shp（尝试直接解析，可能失败）
      geojson = await shpModule.parseShp(shpBuffer) as FeatureCollection;
      warning = '警告：缺少 .shx 索引文件，数据可能不完整';
    }
    
    // shpjs 的 parseShp 返回的可能是 FeatureCollection 或 features 数组
    if (Array.isArray(geojson)) {
      geojson = {
        type: 'FeatureCollection',
        features: geojson,
      } as FeatureCollection;
    }
    
    // 自动检测并重投影
    const reprojected = autoReprojectIfNeeded(geojson, projectionHint);
    if (reprojected.error) {
      return { success: false, error: `Shapefile 坐标系识别失败：${reprojected.error}` };
    }
    
    return { 
      success: true, 
      data: reprojected.geojson,
      crs: 'EPSG:4326',
      sourceCrs: reprojected.sourceCrs,
      crsSource: reprojected.crsSource,
      warning: [warning, reprojected.warning].filter(Boolean).join(' '),
    };
  } catch (e) {
    return { success: false, error: `Shapefile 文件集解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 TopoJSON 文件
 */
export async function loadTopoJSON(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    
    // Convert TopoJSON to GeoJSON
    const geojson = topojson.feature(data, data.objects[Object.keys(data.objects)[0]]) as unknown as FeatureCollection;
    const detected = autoReprojectIfNeeded(geojson, crsHintFromGeoJson(data));
    if (detected.error) return { success: false, error: `TopoJSON 坐标系识别失败：${detected.error}` };
    return {
      success: true,
      data: detected.geojson,
      crs: 'EPSG:4326',
      sourceCrs: detected.sourceCrs,
      crsSource: detected.crsSource,
      warning: detected.warning,
    };
  } catch (e) {
    return { success: false, error: `TopoJSON 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 CSV 文件 (支持带经纬度的数据)
 * 支持各大标准地理坐标转换网站和软件的输出格式：
 * 
 * 格式1：分离的经纬度列
 * - lat, lon, value...
 * - latitude, longitude, value...
 * - y, x, value...
 * 
 * 格式2：合并的坐标列
 * - "坐标(WGS84)": "纬度, 经度" 或 "经度, 纬度"
 * - "coordinates": "lat, lon"
 * - "geometry": "lon lat"
 * 
 * 格式3：度分秒格式 (DMS)
 * - "40°26'46\"N, 79°58'56\"W"
 * - "N 40°26'46\", W 79°58'56\""
 * 
 * 格式4：带方向的十进制度
 * - "40.446° N, 79.982° W"
 * - "N 40.446°, W 79.982°"
 * 
 * 格式5：WKT 格式
 * - "POINT (116.4074 39.9042)"
 */
export async function loadCSV(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const lines = text.trim().split('\n');
    
    if (lines.length < 2) {
      return { success: false, error: 'CSV 文件内容不足' };
    }
    
    // Parse header to find lat/lon columns
    // 使用 parseCSVLine 保持一致性，支持引号包裹的字段名
    const header = parseCSVLine(lines[0]).map(h => h.trim().toLowerCase());
    
    // 验证 header 是否为空
    if (header.length === 0 || header.every(h => !h)) {
      return { success: false, error: 'CSV 文件 Header 为空' };
    }
    const latKeys = ['lat', 'latitude', 'y', 'lat_wgs84', 'point_y'];
    const lonKeys = ['lon', 'lng', 'long', 'longitude', 'x', 'lon_wgs84', 'point_x'];
    const combinedCoordKeys = [
      '坐标', '坐标(wgs84)', 'coordinate', 'coordinates', 
      'geom', 'geometry', 'wkt', 'point', 'location', 'pos'
    ];
    
    let latIdx = -1, lonIdx = -1, combinedCoordIdx = -1;
    
    const matchesKey = (headerVal: string, key: string): boolean => {
      if (headerVal === key) return true;
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(headerVal);
    };

    for (let i = 0; i < header.length; i++) {
      if (latIdx === -1 && latKeys.some(k => matchesKey(header[i], k))) {
        latIdx = i;
      }
      if (lonIdx === -1 && lonKeys.some(k => matchesKey(header[i], k))) {
        lonIdx = i;
      }
      if (combinedCoordIdx === -1 && combinedCoordKeys.some(k => matchesKey(header[i], k))) {
        combinedCoordIdx = i;
      }
    }
    
    const features: Feature<Point>[] = [];
    
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      
      // 简单的CSV解析，处理带引号的情况
      const values = parseCSVLine(line);
      
      // 验证字段数是否匹配
      if (values.length !== header.length) {
        console.warn(`CSV 第 ${i + 1} 行字段数不匹配（期望 ${header.length}，实际 ${values.length}），跳过`);
        continue;
      }
      
      let lat: number | undefined;
      let lon: number | undefined;
      
      // 优先尝试合并的坐标列
      if (combinedCoordIdx !== -1 && values[combinedCoordIdx]) {
        const coordStr = values[combinedCoordIdx].trim().replace(/"/g, '');
        const parsed = parseCoordinates(coordStr);
        if (parsed) {
          lat = parsed.lat;
          lon = parsed.lon;
        }
      }
      
      // 如果合并坐标列没成功，尝试分离的经纬度列
      if ((lat === undefined || lon === undefined) && latIdx !== -1 && lonIdx !== -1) {
        const latStr = values[latIdx]?.trim();
        const lonStr = values[lonIdx]?.trim();
        
        if (latStr && lonStr) {
          // 尝试解析各种格式
          const parsedLat = parseCoordinateValue(latStr, true);
          const parsedLon = parseCoordinateValue(lonStr, false);
          
          if (parsedLat !== undefined && parsedLon !== undefined) {
            lat = parsedLat;
            lon = parsedLon;
          }
        }
      }
      
      // 验证坐标有效性
      if (lat !== undefined && lon !== undefined && 
          !isNaN(lat) && !isNaN(lon) && 
          isFinite(lat) && isFinite(lon) &&
          lat >= -90 && lat <= 90 && 
          lon >= -180 && lon <= 180) {
        const properties: Record<string, unknown> = {};
        header.forEach((h, idx) => {
          // 不把坐标列重复加到属性中
          if (idx !== latIdx && idx !== lonIdx && idx !== combinedCoordIdx) {
            const val = values[idx]?.trim();
            if (val !== undefined && val !== '') {
              const num = parseFloat(val);
              properties[h] = isNaN(num) ? val : num;
            }
          }
        });
        
        features.push({
          type: 'Feature',
          properties,
          geometry: {
            type: 'Point',
            coordinates: [lon, lat],
          },
        });
      }
    }
    
    if (features.length === 0) {
      return { 
        success: false, 
        error: 'CSV 中未找到有效的坐标数据。\n\n支持的格式：\n1. 分离列：lat, lon, value...\n2. 合并列："坐标(WGS84)", "coordinates"\n3. 度分秒："40°26\'46\\"N, 79°58\'56\\"W"\n4. WKT："POINT (116.4 39.9)"' 
      };
    }
    
    const fc: FeatureCollection = { type: 'FeatureCollection', features: features as Feature[] };
    const first = (features[0].geometry as Point).coordinates;
    // CSV 无 CRS 定义：坐标超出经纬度范围时按坐标范围推断（推断不出会明确告警）
    const detected =
      Math.abs(first[0]) > 180 || Math.abs(first[1]) > 90
        ? autoReprojectIfNeeded(fc)
        : { geojson: fc, sourceCrs: 'EPSG:4326', crsSource: 'default' as const, warning: undefined, error: undefined };
    if (detected.error) return { success: false, error: `CSV 坐标系识别失败：${detected.error}` };

    return {
      success: true,
      data: detected.geojson,
      crs: 'EPSG:4326',
      sourceCrs: detected.sourceCrs,
      crsSource: detected.crsSource,
      warning: detected.warning,
    };
  } catch (e) {
    return { success: false, error: `CSV 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 解析合并的坐标字符串，支持多种格式
 */
function parseCoordinates(coordStr: string): { lat: number; lon: number } | undefined {
  // 格式1：WKT - POINT (x y)
  const wktMatch = coordStr.match(/point\s*\(\s*([^\s,]+)\s+([^\s,]+)\s*\)/i);
  if (wktMatch) {
    const lon = parseFloat(wktMatch[1]);
    const lat = parseFloat(wktMatch[2]);
    if (!isNaN(lat) && !isNaN(lon)) {
      return validateAndReturn(lat, lon, 'latlon');
    }
  }
  
  // 格式2：用逗号或空格分隔的两个数值
  const parts = coordStr.split(/[,，\s]+/).filter(p => p.trim());
  
  if (parts.length >= 2) {
    // 尝试解析每个部分，可能包含度分秒或方向
    const parsed1 = parseCoordinatePart(parts[0]);
    const parsed2 = parseCoordinatePart(parts[1]);
    
    if (parsed1 !== undefined && parsed2 !== undefined) {
      // 判断哪个是纬度，哪个是经度
      return validateAndReturn(parsed1, parsed2);
    }
  }
  
  // 格式3：连续的两个数值在字符串中
  const numMatches = coordStr.match(/-?\d+\.?\d*/g);
  if (numMatches && numMatches.length >= 2) {
    const num1 = parseFloat(numMatches[0]);
    const num2 = parseFloat(numMatches[1]);
    if (!isNaN(num1) && !isNaN(num2)) {
      return validateAndReturn(num1, num2);
    }
  }
  
  return undefined;
}

/**
 * 解析单个坐标部分（可能包含度分秒或方向）
 */
function parseCoordinatePart(part: string): number | undefined {
  part = part.trim();
  
  // 检查是否包含方向
  let direction = 1;
  let cleanPart = part;
  
  if (/[NnEe]/.test(part)) {
    direction = 1;
    cleanPart = part.replace(/[NnEe]/g, '');
  } else if (/[SsWw]/.test(part)) {
    direction = -1;
    cleanPart = part.replace(/[SsWw]/g, '');
  }
  
  // 尝试解析度分秒格式：40°26'46"
  const dmsMatch = cleanPart.match(/(\d+)°(\d+)'(\d+(?:\.\d+)?)"?/);
  if (dmsMatch) {
    const degrees = parseFloat(dmsMatch[1]);
    const minutes = parseFloat(dmsMatch[2]);
    const seconds = parseFloat(dmsMatch[3]);
    return direction * (degrees + minutes / 60 + seconds / 3600);
  }
  
  // 尝试解析度分格式：40°26'
  const dmMatch = cleanPart.match(/(\d+)°(\d+(?:\.\d+)?)'?/);
  if (dmMatch) {
    const degrees = parseFloat(dmMatch[1]);
    const minutes = parseFloat(dmMatch[2]);
    return direction * (degrees + minutes / 60);
  }
  
  // 尝试解析十进制度
  const decimal = parseFloat(cleanPart.replace(/[°\s]/g, ''));
  if (!isNaN(decimal)) {
    return direction * decimal;
  }
  
  return undefined;
}

/**
 * 解析单个坐标值（用于分离的列）
 */
function parseCoordinateValue(value: string, isLat: boolean): number | undefined {
  // 检查方向
  let direction = 1;
  let cleanValue = value.trim();
  
  if (isLat) {
    if (/[Ss]/.test(cleanValue)) direction = -1;
    if (/[Nn]/.test(cleanValue)) direction = 1;
  } else {
    if (/[Ww]/.test(cleanValue)) direction = -1;
    if (/[Ee]/.test(cleanValue)) direction = 1;
  }
  
  // 移除方向字符和符号
  cleanValue = cleanValue.replace(/[NnSsEeWw]/g, '').trim();
  
  // 尝试解析度分秒
  const parsed = parseCoordinatePart(cleanValue);
  if (parsed !== undefined) {
    return parsed * direction;
  }
  
  // 直接解析
  const num = parseFloat(cleanValue);
  if (!isNaN(num)) {
    return num * direction;
  }
  
  return undefined;
}

/**
 * 验证并返回经纬度，自动判断顺序
 */
function validateAndReturn(
  num1: number,
  num2: number,
  hint?: 'latlon' | 'lonlat'
): { lat: number; lon: number } | undefined {
  const abs1 = Math.abs(num1);
  const abs2 = Math.abs(num2);

  // 越界检查：经纬度绝对值均不得超过 180
  if (abs1 > 180 || abs2 > 180) return undefined;

  // 明确可判断：一值严格大于 90 必是经度
  if (abs1 <= 90 && abs2 > 90) {
    return { lat: num1, lon: num2 };
  }
  if (abs2 <= 90 && abs1 > 90) {
    return { lat: num2, lon: num1 };
  }

  // 两者绝对值均 ≤90，存在顺序歧义（经度 ≤90° 时无法与纬度区分）
  if (abs1 <= 90 && abs2 <= 90) {
    if (hint === 'latlon') return { lat: num1, lon: num2 };
    if (hint === 'lonlat') return { lat: num2, lon: num1 };
    // 默认：遵循 WKT/GeoJSON 国际惯例（经度在前，纬度在后）
    return { lat: num2, lon: num1 };
  }

  return undefined;
}

/**
 * 简单的CSV行解析，处理带引号的情况
 */
function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        // 两个引号表示一个引号
        current += '"';
        i++;
      } else {
        // 切换引号状态
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      // 不在引号内的逗号是分隔符
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  
  // 添加最后一个字段
  result.push(current);
  
  return result;
}

/**
 * 加载 GML 文件
 */
export async function loadGML(file: File): Promise<LoadResult> {
  try {
    const text = await file.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/xml');
    
    // Basic GML parsing - extract coordinates from GML elements
    const features: Feature[] = [];
    
    // Look for common GML elements
    const pointElements = doc.getElementsByTagName('gml:Point') || doc.getElementsByTagName('Point');
    const lineElements = doc.getElementsByTagName('gml:LineString') || doc.getElementsByTagName('LineString');
    const polygonElements = doc.getElementsByTagName('gml:Polygon') || doc.getElementsByTagName('Polygon');
    
    // Extract coordinates from pos or coordinates elements
    const extractCoords = (elem: Element): Position | Position[] | Position[][] | null => {
      const pos = elem.querySelector('gml\\:pos, pos, gml\\:coordinates, coordinates');
      if (pos) {
        const text = pos.textContent?.trim() || '';
        const parts = text.split(/\s+/);
        if (parts.length >= 2) {
          const coords = parts.map(p => parseFloat(p)).filter(n => !isNaN(n));
          if (coords.length >= 2) {
            return coords.length === 2 ? [coords[0], coords[1]] : coords as Position;
          }
        }
      }
      return null;
    };
    
    // Parse points
    for (let i = 0; i < pointElements.length; i++) {
      const coords = extractCoords(pointElements[i]);
      if (coords && Array.isArray(coords) && coords.length === 2) {
        features.push({
          type: 'Feature',
          properties: { type: 'point', source: 'gml' },
          geometry: { type: 'Point', coordinates: coords as Position },
        });
      }
    }
    
    // Parse line strings
    for (let i = 0; i < lineElements.length; i++) {
      const coords = extractCoords(lineElements[i]);
      if (coords && Array.isArray(coords)) {
        if (Array.isArray(coords[0])) {
          features.push({
            type: 'Feature',
            properties: { type: 'line', source: 'gml' },
            geometry: { type: 'LineString', coordinates: coords as Position[] },
          });
        }
      }
    }
    
    // Parse polygons
    for (let i = 0; i < polygonElements.length; i++) {
      const coords = extractCoords(polygonElements[i]);
      if (coords && Array.isArray(coords)) {
        if (Array.isArray(coords[0]) && Array.isArray(coords[0][0])) {
          features.push({
            type: 'Feature',
            properties: { type: 'polygon', source: 'gml' },
            geometry: { type: 'Polygon', coordinates: coords as Position[][] },
          });
        }
      }
    }
    
    if (features.length === 0) {
      return { success: false, error: 'GML 文件中未找到可解析的空间数据' };
    }
    
    // GML 常带 srsName（如 urn:ogc:def:crs:EPSG::4549），优先用它作为投影提示
    const srsName =
      doc.documentElement.getAttribute('srsName') ??
      doc.querySelector('[srsName]')?.getAttribute('srsName') ??
      null;
    const srsMatch = srsName ? srsName.match(/EPSG[^0-9]{0,12}(\d{4,6})/i) : null;
    const fc: FeatureCollection = { type: 'FeatureCollection', features };
    const detected = autoReprojectIfNeeded(fc, srsMatch ? `EPSG:${srsMatch[1]}` : null);
    if (detected.error) return { success: false, error: `GML 坐标系识别失败：${detected.error}` };

    return {
      success: true,
      data: detected.geojson,
      crs: 'EPSG:4326',
      sourceCrs: detected.sourceCrs,
      crsSource: detected.crsSource,
      warning: detected.warning,
    };
  } catch (e) {
    return { success: false, error: `GML 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 将 GeoTIFF 光栅像素渲染为浏览器可显示的 PNG（多波段真彩色；单波段伪彩色）。
 * 浏览器 <img> 无法直接解码 GeoTIFF，若直接把 .tif 作为 ImageOverlay 源会显示空白，必须先渲染成标准图片。
 */
export function renderGeoTiffToImage(
  values: number[][][] | undefined,
  width: number,
  height: number,
  noDataValue: number | null | undefined
): string | null {
  if (!values || !values.length || !values[0] || !values[0][0]) return null;
  try {
    const bands = values.length;
    const stats = (band: number[][]) => {
      let mn = Infinity;
      let mx = -Infinity;
      for (let i = 0; i < band.length; i++) {
        const row = band[i];
        for (let j = 0; j < row.length; j++) {
          const v = row[j];
          if (noDataValue != null && v === noDataValue) continue;
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      if (!isFinite(mn)) { mn = 0; mx = 1; }
      return [mn, mx];
    };
    const scale = (v: number, mn: number, mx: number) => {
      const t = (v - mn) / (mx - mn || 1);
      return Math.max(0, Math.min(255, Math.round(t * 255)));
    };
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(width, height);
    const d = imgData.data;
    const b0 = values[0];
    const [mn0, mx0] = stats(b0);
    if (bands >= 3) {
      const b1 = values[1];
      const b2 = values[2];
      const [mn1, mx1] = stats(b1);
      const [mn2, mx2] = stats(b2);
      for (let y = 0; y < height; y++) {
        const r0 = b0[y];
        const r1 = b1[y];
        const r2 = b2[y];
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          const v = r0[x];
          if (noDataValue != null && v === noDataValue) { d[idx + 3] = 0; continue; }
          d[idx] = scale(r0[x], mn0, mx0);
          d[idx + 1] = scale(r1[x], mn1, mx1);
          d[idx + 2] = scale(r2[x], mn2, mx2);
          d[idx + 3] = 255;
        }
      }
    } else {
      // 单波段：伪彩色地形渐变（深青→绿→黄→棕→白）
      const palette = (t: number): [number, number, number] => {
        const stops: [number, [number, number, number]][] = [
          [0, [64, 112, 140]],
          [0.28, [92, 156, 110]],
          [0.5, [168, 190, 88]],
          [0.72, [220, 200, 130]],
          [0.86, [210, 168, 128]],
          [1, [250, 250, 245]],
        ];
        for (let i = 0; i < stops.length - 1; i++) {
          const [t0, c0] = stops[i];
          const [t1, c1] = stops[i + 1];
          if (t >= t0 && t <= t1) {
            const k = (t - t0) / (t1 - t0 || 1);
            return [
              Math.round(c0[0] + (c1[0] - c0[0]) * k),
              Math.round(c0[1] + (c1[1] - c0[1]) * k),
              Math.round(c0[2] + (c1[2] - c0[2]) * k),
            ];
          }
        }
        return [250, 250, 245];
      };
      for (let y = 0; y < height; y++) {
        const r0 = b0[y];
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          const v = r0[x];
          if (noDataValue != null && v === noDataValue) { d[idx + 3] = 0; continue; }
          const t = (v - mn0) / (mx0 - mn0 || 1);
          const [r, g, b] = palette(t);
          d[idx] = r; d[idx + 1] = g; d[idx + 2] = b; d[idx + 3] = 255;
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/**
 * GeoTIFF 智能加载：单波段高程 → DEM 图层；单波段类别码（土地利用等）→ 类别栅格图层；
 * 多波段影像 → 普通栅格图层（真彩色渲染后可在地图显示）。
 */
export async function loadGeoTIFFSmart(
  file: File,
  options?: LoadOptions,
): Promise<LoadResult & { layer?: Layer }> {
  if (isDEMFile(file)) return loadDEMAsLayer(file, options);
  try {
    // 单波段走新链路：Worker 直读 + 可选降采样，避免 georaster 的 number[][] 中间拷贝
    const decoded = await decodeGeoTiff(file, {
      factor: options?.downsample,
      window: options?.windowPx,
      method: 'nearest',
      onProgress: options?.onProgress,
    });
    if (decoded.samplesPerPixel > 1) {
      // 多波段（真彩色等）沿用原 georaster 渲染链路，但仍应用用户选择的裁剪/降采样
      return loadRaster(file, options);
    }
    const { grid, crsEpsg, crsCode, crsSource, verified, warning } = gridFromDecoded(decoded, {
      warpMethod: 'nearest',
      name: file.name,
      manualCrs: options?.sourceCrs,
    });
    const meta = { crsEpsg, crsCode, crsSource, verified, warning };
    // 单波段：先判定是否为类别栅格（类别码），否则按 DEM 处理
    const categorized = buildCategoryLayerFromGrid(file, grid, meta);
    if (categorized) return categorized;
    const demLayer = buildDEMLayerFromGrid(file, grid, meta);
    if (demLayer) return demLayer;
  } catch {
    // 新链路失败（压缩/瓦片等特殊编码）回退原链路
  }
  return loadRaster(file, options);
}

/**
 * 单波段类别栅格图层构建。
 * 判定命中（整数码值、唯一值很少、文件名不含 DEM 关键字）时渲染为分类配色图层，
 * 携带 RasterGrid（供栅格分析/掩膜）与码表 categories（供色带/图例）。
 * 未命中返回 null，交回原有逻辑。
 */
interface LayerCrsMeta {
  crsEpsg: number | null;
  crsCode?: string | null;
  crsSource?: 'geokey' | 'wkt' | 'manual' | 'bbox-assumed' | 'unknown';
  verified?: boolean;
  warning?: string;
}

function buildCategoryLayerFromGrid(
  file: File,
  grid: RasterGrid,
  meta: LayerCrsMeta,
): (LoadResult & { layer?: Layer }) | null {
  const { width, height } = grid;
  const noDataValue = grid.noDataValue;

  const detected = detectCategories(file.name, grid, noDataValue);
  if (!detected) return null;

  const categories: RasterCategory[] = withCategoryStats(grid, detected, noDataValue);

  // 分类配色渲染（每类固定颜色，NoData 透明）
  const classColors: Record<number, string> = {};
  categories.forEach((c) => { classColors[c.code] = c.color; });
  const rasterUrl = renderGridToImage(grid, {
    noDataColor: null,
    colorFn: (v) => categoryColor(categories, classColors, Math.round(v)),
  });

  if (!rasterUrl) return null;

  const st = buildStats(grid);
  const metadata: RasterMetadata = {
    width,
    height,
    bbox: grid.bbox,
    bounds: { north: grid.bbox[3], south: grid.bbox[1], east: grid.bbox[2], west: grid.bbox[0] },
    noDataValue,
    bands: 1,
    minValues: [st.min],
    maxValues: [st.max],
  };

  const layer: Layer = {
    id: `raster-cat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name.replace(/\.[^.]+$/, ''),
    type: 'raster',
    visible: true,
    opacity: 1,
    features: [],
    rasterUrl,
    bounds: metadata.bounds,
    rasterData: grid,
    rasterKind: 'categorical',
    categories,
    rasterRenderOptions: { kind: 'categorical', classColors },
    crs: 'EPSG:4326',
    crsSource: (meta.crsSource as Layer['crsSource']) ?? (meta.crsEpsg !== 4326 ? 'geokey' : 'default'),
    sourceCrs: meta.crsCode ?? (meta.crsEpsg ? `EPSG:${meta.crsEpsg}` : undefined),
    crsVerified: meta.verified ?? true,
  };

  return { success: true, metadata, layer, warning: meta.warning };
}

/** 单波段非类别栅格 → DEM 图层（与 loadDEMAsLayer 相同的默认渲染配置） */
function buildDEMLayerFromGrid(
  file: File,
  grid: RasterGrid,
  meta: LayerCrsMeta,
): (LoadResult & { layer?: Layer }) | null {
  const dem = demFromGrid(grid);
  // 行矩阵已建好，释放 4 B/px 的扁平数组引用，避免与预览渲染同时占内存
  grid.data = new Float32Array(0);

  const renderOptions: DEMRenderOptions = {
    style: 'composite',
    colorScheme: 'terrain',
    hillshadeAzimuth: 315,
    hillshadeAltitude: 45,
    verticalExaggeration: 1,
    // 预览图最大边长 1024：超大 DEM 不再渲染全分辨率 PNG（分析仍用全分辨率 demData）
    previewMaxSize: 1024,
  };
  const rasterUrl = renderDEMToImage(dem, renderOptions);
  if (!rasterUrl) return null;

  const layer: Layer = {
    id: `dem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name.replace(/\.[^.]+$/, ''),
    type: 'dem',
    visible: true,
    opacity: 1,
    features: [],
    rasterUrl,
    bounds: {
      north: dem.bbox[3],
      south: dem.bbox[1],
      east: dem.bbox[2],
      west: dem.bbox[0],
    },
    demData: dem,
    demRenderOptions: renderOptions,
    featureSubsets: initializeFeatureSubsets([]),
    crs: 'EPSG:4326',
    crsSource: (meta.crsSource as Layer['crsSource']) ?? (meta.crsEpsg !== 4326 ? 'geokey' : 'default'),
    sourceCrs: meta.crsCode ?? (meta.crsEpsg ? `EPSG:${meta.crsEpsg}` : undefined),
    crsVerified: meta.verified ?? true,
    crsWarning: meta.warning,
  };
  dem.crsVerified = meta.verified ?? true;

  return { success: true, layer, warning: meta.warning };
}

/**
 * 对 georaster 解析结果应用「裁剪窗口 + 降采样倍率」。
 *
 * 新解码链路（decodeGeoTiffCore）原生支持这两项；此函数只服务 georaster 回退链路
 * （多波段影像、压缩/瓦片等特殊编码），避免用户在导入对话框里选了裁剪或降采样后，
 * 文件仍被按整幅原始分辨率读入（参数被静默忽略）。
 */
function applyWindowAndFactor(geo: GeoRasterData, options?: LoadOptions): GeoRasterData {
  const bands = geo.values;
  if (!bands || bands.length === 0) return geo;
  const requested = Math.floor(options?.downsample ?? 1);
  const factor = Number.isFinite(requested) && requested > 1 ? Math.min(16, requested) : 1;
  const win = options?.windowPx;
  const x0 = win ? Math.max(0, Math.min(geo.width - 1, Math.floor(win[0]))) : 0;
  const y0 = win ? Math.max(0, Math.min(geo.height - 1, Math.floor(win[1]))) : 0;
  const x1 = win ? Math.max(1, Math.min(geo.width, Math.ceil(win[2]))) : geo.width;
  const y1 = win ? Math.max(1, Math.min(geo.height, Math.ceil(win[3]))) : geo.height;
  const winW = x1 - x0;
  const winH = y1 - y0;
  if (winW <= 0 || winH <= 0) return geo;
  const cropped = x0 !== 0 || y0 !== 0 || x1 !== geo.width || y1 !== geo.height;
  if (!cropped && factor === 1) return geo;

  const width = Math.max(1, Math.floor(winW / factor));
  const height = Math.max(1, Math.floor(winH / factor));
  const values = bands.map((band) => {
    const rows: number[][] = [];
    for (let r = 0; r < height; r++) {
      const srcRow = band[y0 + r * factor];
      const row = new Array<number>(width);
      for (let c = 0; c < width; c++) {
        row[c] = srcRow ? (srcRow[x0 + c * factor] as number) : NaN;
      }
      rows.push(row);
    }
    return rows;
  });

  const [west, south, east, north] = geo.bbox;
  const px = (east - west) / geo.width;
  const py = (north - south) / geo.height;
  const bbox: [number, number, number, number] = [
    west + x0 * px,
    north - y1 * py,
    west + x1 * px,
    north - y0 * py,
  ];

  const min: number[] = [];
  const max: number[] = [];
  for (const band of values) {
    let mn = Infinity;
    let mx = -Infinity;
    for (const row of band) {
      for (const v of row) {
        if (geo.noDataValue !== null && v === geo.noDataValue) continue;
        if (!Number.isFinite(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    min.push(Number.isFinite(mn) ? mn : 0);
    max.push(Number.isFinite(mx) ? mx : 0);
  }

  const notes = [geo.crsWarning];
  if (cropped) notes.push(`已裁剪源栅格 ${winW}×${winH} 像元（源范围 ${geo.width}×${geo.height}）。`);
  if (factor > 1) {
    notes.push(
      `已按 1/${factor} 降采样导入：原行列 ${geo.width}×${geo.height} → ${width}×${height}` +
        '（分析与导出基于降采样网格，细节低于原始分辨率）。',
    );
  }

  return {
    ...geo,
    width,
    height,
    bbox,
    values,
    min,
    max,
    crsWarning: notes.filter(Boolean).join(' ') || undefined,
  };
}

/**
 * 加载栅格数据 (GeoTIFF 等)
 */
export async function loadRaster(file: File, options?: LoadOptions): Promise<LoadResult & { layer?: Layer }> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const georasterData = warpGeoRasterToWgs84(
      applyWindowAndFactor(await parseGeoRaster(arrayBuffer, options?.sourceCrs), options),
      'bilinear',
    );
    
    const metadata: RasterMetadata = {
      width: georasterData.width,
      height: georasterData.height,
      bbox: georasterData.bbox,
      bounds: {
        north: georasterData.bbox[3],
        south: georasterData.bbox[1],
        east: georasterData.bbox[2],
        west: georasterData.bbox[0],
      },
      // 注意：NoData=0 是合法取值（类别栅格常用 0 表示空洞），不能用 || 兜底吞掉
      noDataValue: georasterData.noDataValue ?? -9999,
      bands: georasterData.values?.length || 1,
      minValues: georasterData.min,
      maxValues: georasterData.max,
    };
    
    // 渲染为浏览器可显示的 PNG（<img> 无法解码原始 GeoTIFF），失败回退到原始文件
    const rendered = renderGeoTiffToImage(
      georasterData.values,
      georasterData.width,
      georasterData.height,
      georasterData.noDataValue
    );
    const objectUrl = rendered ? null : URL.createObjectURL(file);
    const rasterUrl = rendered || objectUrl!;

    // 保留原始像元值（单波段），供重投影 / 重采样 / 分区统计使用；无线程时降级为仅渲染图
    let grid: RasterGrid | undefined;
    const band0 = georasterData.values?.[0];
    if (band0) {
      const flat = new Float32Array(georasterData.width * georasterData.height);
      for (let r = 0; r < georasterData.height; r++) {
        for (let c = 0; c < georasterData.width; c++) flat[r * georasterData.width + c] = band0[r][c] as number;
      }
      grid = gridFromTypedArray(flat, {
        width: georasterData.width,
        height: georasterData.height,
        bbox: georasterData.bbox,
        noDataValue: georasterData.noDataValue ?? NaN,
        format: 'geotiff',
        name: file.name,
      });
      grid.crs = 'EPSG:4326';
      grid.crsVerified = georasterData.crsVerified ?? true;
    }
    
    const layer: Layer = {
      id: `raster-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      type: 'raster',
      visible: true,
      opacity: 1,
      features: [], // 栅格图层无矢量要素
      rasterUrl,
      bounds: metadata.bounds, // 栅格影像定位必须携带地理范围，否则 MapComponent 不会渲染 ImageOverlay
      rasterData: grid,
      rasterKind: 'continuous',
      crs: 'EPSG:4326',
      crsSource:
        (georasterData.crsSource as Layer['crsSource']) ??
        (georasterData.crsEpsg && georasterData.crsEpsg !== 4326 ? 'geokey' : 'default'),
      sourceCrs:
        georasterData.crsCode ?? (georasterData.crsEpsg ? `EPSG:${georasterData.crsEpsg}` : undefined),
      crsVerified: georasterData.crsVerified ?? true,
    };
    
    return { success: true, metadata, layer, warning: georasterData.crsWarning };
  } catch (e) {
    const detail = (e as Error).message || '未知错误';
    return {
      success: false,
      error: `栅格数据解析失败：${detail}。常见原因：1) GeoTIFF 使用了压缩或瓦片化（tiled）存储，浏览器端解析器不支持，可用 GDAL 重编码：gdal_translate -co TILED=NO -co COMPRESS=NONE 输入.tif 输出.tif；2) 文件缺少 CRS 且坐标范围不在经纬度合法区间，请在导入面板手动指定 EPSG；3) 文件已损坏或不是有效的 GeoTIFF。若文件名含 dem/elev/srtm/terrain 等关键字，系统会将其识别为 DEM 高程数据。`,
    };
  }
}

/**
 * 根据文件扩展名加载数据
 */
export async function loadDEMAsLayer(
  file: File,
  options?: LoadOptions,
): Promise<LoadResult & { layer?: Layer }> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'tif' || ext === 'tiff' || ext === 'gtiff') {
    // GeoTIFF DEM：直读 Float32 + 可选降采样，避免 georaster 的 number[][] 与二次解析
    try {
      const decoded = await decodeGeoTiff(file, {
        factor: options?.downsample,
        window: options?.windowPx,
        method: 'average',
        onProgress: options?.onProgress,
      });
      if (decoded.samplesPerPixel > 1) {
        return {
          success: false,
          error: `DEM 需要单波段 GeoTIFF，当前文件为 ${decoded.samplesPerPixel} 波段。请按普通栅格导入，或先拆分波段。`,
        };
      }
      const { grid, crsEpsg, crsCode, crsSource, verified, warning } = gridFromDecoded(decoded, {
        warpMethod: 'bilinear',
        name: file.name,
        manualCrs: options?.sourceCrs,
      });
      const built = buildDEMLayerFromGrid(file, grid, { crsEpsg, crsCode, crsSource, verified, warning });
      if (built) return built;
    } catch {
      // 特殊编码/损坏文件回退原 georaster 链路，保持原有报错指引
    }
  }

  const result = await loadDEM(file, options);
  
  if (!result.success || !result.demData) {
    return {
      success: false,
      error: result.error || 'DEM 加载失败',
    };
  }
  
  const dem = result.demData;
  
  // 默认渲染配置：组合渲染（高程颜色 + 山体阴影）
  const renderOptions: DEMRenderOptions = {
    style: 'composite',
    colorScheme: 'terrain',
    hillshadeAzimuth: 315,
    hillshadeAltitude: 45,
    verticalExaggeration: 1,
    // 预览图最大边长 1024：超大 DEM 不再渲染全分辨率 PNG（分析仍用全分辨率 demData）
    previewMaxSize: 1024,
  };
  
  // 渲染为图片
  const rasterUrl = renderDEMToImage(dem, renderOptions);
  
  if (!rasterUrl) {
    return {
      success: false,
      error: 'DEM 渲染失败',
    };
  }
  
  const layerName = file.name.replace(/\.[^.]+$/, '');
  
  const layer: Layer = {
    id: `dem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: layerName,
    type: 'dem',
    visible: true,
    opacity: 1,
    features: [],
    rasterUrl,
    bounds: {
      north: dem.bbox[3],
      south: dem.bbox[1],
      east: dem.bbox[2],
      west: dem.bbox[0],
    },
    demData: dem,
    demRenderOptions: renderOptions,
    featureSubsets: initializeFeatureSubsets([]),
    crs: 'EPSG:4326',
    crsSource: result.sourceCrs && result.sourceCrs !== 'EPSG:4326' ? 'geokey' : 'default',
    sourceCrs: result.sourceCrs,
    crsVerified: result.crsVerified ?? true,
    crsWarning: result.warning,
  };
  
  return {
    success: true,
    layer,
    warning: result.warning,
  };
}

export async function loadFile(
  file: File,
  options?: LoadOptions,
): Promise<LoadResult & { layer?: Layer }> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const name = file.name.toLowerCase();
  
  // 大文件预检：在任何读取之前按「文件体积」拦截。
  // GeoTIFF 走 fromBlob 按需切片 + 分带读取，体积上限放宽到 2048 MB；
  // asc/hgt/img/grd/dem 仍整文件读入，保留 150 MB 上限。
  // 真正决定能否导入的是像元预算，在 ProjectPanel 的预检里按 rasterProbe 估算。
  const limits = getRasterImportLimits();
  const isTiff = ext === 'tif' || ext === 'tiff' || ext === 'gtiff';
  const isLegacyRaster = ['img', 'asc', 'grd', 'hgt', 'dem'].includes(ext || '');
  if (isTiff || isLegacyRaster) {
    const maxFileSizeMB = isTiff ? limits.maxTiffFileSizeMB : limits.maxLegacyFileSizeMB;
    const fileSizeMB = file.size / (1024 * 1024);
    if (fileSizeMB > maxFileSizeMB) {
      return {
        success: false,
        error:
          `文件过大（${fileSizeMB.toFixed(0)} MB，当前上限 ${maxFileSizeMB} MB），浏览器无法直接加载。\n\n` +
          `推荐处理方案：\n` +
          `1. 裁剪到感兴趣区域（推荐，最大保留细节）：\n` +
          `   gdalwarp -te <minLng> <minLat> <maxLng> <maxLat> input.tif clipped.tif\n\n` +
          `2. 降低分辨率（适合全球数据预览）：\n` +
          `   gdal_translate -outsize 25% 25% -r average input.tif resampled.tif\n\n` +
          `3. 用 QGIS 打开后右键导出 → 选 GeoTIFF → 设置目标分辨率即可\n\n` +
          `GeoTIFF 也可在导入对话框里直接框选区域或降采样导入，无需先导出。`,
      };
    }
  }
  
  // Handle special cases
  // Zip files containing shapefiles
  if (ext === 'zip') {
    return loadShapefile(file);
  }
  
  // TopoJSON
  if (ext === 'topojson' || ext === 'topo') {
    return loadTopoJSON(file);
  }
  
  // DEM 数据（ASC/HGT/XYZ 默认，TIFF 文件名包含 dem 关键字时也作为 DEM）
  if (isDEMFile(file)) {
    return loadDEMAsLayer(file, options);
  }
  
  switch (ext) {
    case 'geojson':
    case 'json':
      return loadGeoJSON(file);
    case 'kml':
      return loadKML(file);
    case 'gpx':
      return loadGPX(file);
    case 'gml':
      return loadGML(file);
    case 'shp':
      // Shapefile 需要完整文件集，单独 .shp 文件无法正确解析
      return { 
        success: false, 
        error: 'Shapefile 需要完整文件集（.shp + .shx + .dbf）。请同时选择所有相关文件，或将它们打包成 .zip 文件上传。' 
      };
    case 'shx':
    case 'dbf':
    case 'prj':
    case 'cpg':
      // 这些是 Shapefile 的辅助文件，单独无法解析
      return { 
        success: false, 
        error: '这是 Shapefile 的辅助文件。请同时选择 .shp、.shx、.dbf 文件（推荐附加 .prj 投影文件），或将它们打包成 .zip 文件上传。' 
      };
    case 'csv':
    case 'tsv':
      return loadCSV(file);
    case 'tif':
    case 'tiff':
    case 'gtiff':
      return loadGeoTIFFSmart(file, options);
    case 'img':
      // ERDAS IMG 格式：默认按 DEM 处理（已在 isDEMFile 优先匹配，此分支兜底）
      return loadDEMAsLayer(file, options);
    case 'aux':
    case 'rrd':
    case 'ovr':
      return {
        success: false,
        error: `这是栅格数据的辅助文件（.${ext}），单独无法解析。请同时选择主栅格文件（如 .img 或 .tif）。`,
      };
    case 'png':
    case 'jpg':
    case 'jpeg':
      return loadImageAsRaster(file);
    default:
      // 处理双扩展名 aux.xml
      if (file.name.toLowerCase().endsWith('.aux.xml')) {
        return {
          success: false,
          error: '这是栅格数据的元数据辅助文件（.aux.xml），单独无法解析。请同时选择主栅格文件（如 .img 或 .tif）。',
        };
      }
      // 尝试作为 GeoJSON 加载
      return loadGeoJSON(file);
  }
}

/**
 * 加载多个文件（处理 Shapefile 文件集）
 * @param files 文件列表
 * @returns 加载结果
 */
export async function loadFiles(files: File[]): Promise<LoadResult & { layer?: Layer }> {
  // 检测文件类型组合
  const extensions = files.map(f => f.name.split('.').pop()?.toLowerCase());
  
  // 检查是否是 Shapefile 文件集
  const hasShp = extensions.includes('shp');
  const hasShx = extensions.includes('shx');
  const hasDbf = extensions.includes('dbf');
  
  // 检查是否有 ZIP 文件
  const zipFile = files.find(f => f.name.toLowerCase().endsWith('.zip'));
  
  if (zipFile) {
    // ZIP 文件优先处理
    return loadShapefile(zipFile);
  }
  
  if (hasShp) {
    // 找到 .shp 文件
    const shpFile = files.find(f => f.name.toLowerCase().endsWith('.shp'))!;
    const baseName = shpFile.name.replace(/\.shp$/i, '');
    
    // 检查是否有对应的 .shx 和 .dbf 文件
    const shxFile = files.find(f => 
      f.name.toLowerCase() === `${baseName}.shx`.toLowerCase()
    );
    const dbfFile = files.find(f => 
      f.name.toLowerCase() === `${baseName}.dbf`.toLowerCase()
    );
    // .prj 文件是可选的，用于投影信息
    const prjFile = files.find(f => 
      f.name.toLowerCase() === `${baseName}.prj`.toLowerCase()
    );
    
    if (!shxFile || !dbfFile) {
      // 缺少必要文件
      const missing: string[] = [];
      if (!shxFile) missing.push('.shx');
      if (!dbfFile) missing.push('.dbf');
      
      return {
        success: false,
        error: `Shapefile 缺少必要文件：${missing.join(', ')}。请确保所有文件名一致（如 roads.shp, roads.shx, roads.dbf）。`
      };
    }
    
    // 组合解析完整的 Shapefile（带 .prj 投影信息）
    return parseShapefileSet(shpFile, shxFile, dbfFile, prjFile);
  }
  
  // 如果有多个独立的 .shx 或 .dbf 文件，提示错误
  if (hasShx || hasDbf) {
    return {
      success: false,
      error: 'Shapefile 辅助文件需要与对应的 .shp 文件一起上传。请同时选择 .shp、.shx、.dbf 文件。'
    };
  }
  
  // 如果只有一个文件，使用 loadFile
  if (files.length === 1) {
    return loadFile(files[0]);
  }
  
  // 检测 ERDAS IMG 主文件 + 辅助文件 (.aux.xml/.rrd/.ovr) 组合
  const imgFile = files.find(f => f.name.toLowerCase().endsWith('.img'));
  if (imgFile) {
    // 当存在 .img 主文件时，忽略辅助文件，只加载主文件
    return loadFile(imgFile);
  }
  
  // 检测 GeoTIFF 主文件 + 辅助文件组合
  const tifFile = files.find(f => /\.(tif|tiff|gtiff)$/i.test(f.name));
  if (tifFile && files.every(f => 
    /\.(tif|tiff|gtiff|aux|aux\.xml|rrd|ovr|tfw|prj)$/i.test(f.name)
  )) {
    return loadFile(tifFile);
  }
  
  // 多个其他类型的文件，逐个处理并合并
  const results: LoadResult[] = [];
  const layers: Layer[] = [];
  
  for (const file of files) {
    // 跳过辅助文件
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.aux.xml') || lower.endsWith('.aux') ||
        lower.endsWith('.rrd') || lower.endsWith('.ovr') ||
        lower.endsWith('.tfw')) {
      continue;
    }
    const result = await loadFile(file);
    results.push(result);
    if (result.success && result.layer) {
      layers.push(result.layer);
    }
  }
  
  if (layers.length > 0) {
    // 返回第一个成功的图层，其他图层信息在 metadata 中
    return {
      success: true,
      layer: layers[0],
      metadata: {
        totalFiles: files.length,
        successfulLoads: layers.length,
        additionalLayers: layers.slice(1).map(l => l.name),
      }
    };
  }
  
  // 所有文件都失败
  const errors = results
    .filter(r => !r.success)
    .map(r => r.error)
    .join('\n');
  
  return {
    success: false,
    error: `所有文件加载失败：\n${errors}`
  };
}

/**
 * 解析完整的 Shapefile 文件集（私有函数）
 * 支持自动投影检测和重投影
 */
async function parseShapefileSet(
  shpFile: File, 
  shxFile: File, 
  dbfFile: File,
  prjFile?: File
): Promise<LoadResult & { layer?: Layer }> {
  try {
    // 动态导入 shpjs
    const shpModule = await import('shpjs') as unknown as ShpjsModuleType;
    
    // 读取 .prj 文件（如有）
    let projectionHint: string | null = null;
    if (prjFile) {
      try {
        const prjText = await prjFile.text();
        projectionHint = detectProjectionFromWKT(prjText);
        console.log(`[Shapefile] .prj 检测到投影: ${projectionHint}`);
      } catch (e) {
        console.warn('[Shapefile] .prj 文件读取失败:', e);
      }
    }
    
    // 读取所有文件的 ArrayBuffer
    const shpBuffer = await shpFile.arrayBuffer();
    const shxBuffer = await shxFile.arrayBuffer();
    const dbfBuffer = await dbfFile.arrayBuffer();
    
    // 使用 shpjs 的 combine 方法组合解析
    let geojson = await shpModule.combine([
      shpModule.parseShp(shpBuffer, shxBuffer),
      shpModule.parseDbf(dbfBuffer)
    ]) as FeatureCollection;
    
    // shpjs 的 parseShp 返回的可能是 FeatureCollection 或 features 数组
    if (Array.isArray(geojson)) {
      geojson = {
        type: 'FeatureCollection',
        features: geojson as unknown as Feature[],
      } as FeatureCollection;
    }
    
    // 自动检测并重投影到 WGS84
    const reprojected = autoReprojectIfNeeded(geojson, projectionHint);
    
    const features: Feature[] = reprojected.geojson.features.map((f: any, index: number) => ({
      id: `shp-${Date.now()}-${index}`,
      type: 'Feature',
      properties: f.properties || {},
      geometry: f.geometry,
    }));
    
    const layer: Layer = {
      id: `vector-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: shpFile.name.replace(/\.shp$/i, ''),
      type: 'vector',
      visible: true,
      opacity: 1,
      features,
      featureSubsets: initializeFeatureSubsets(features),
      crs: 'EPSG:4326',
      sourceCrs: reprojected.sourceCrs,
      crsSource: reprojected.crsSource,
      crsWarning: reprojected.warning,
    };
    
    return { success: true, layer, warning: reprojected.warning };
  } catch (e) {
    return { 
      success: false, 
      error: `Shapefile 解析失败: ${(e as Error).message}。请确保文件格式正确且文件完整。` 
    };
  }
}

/**
 * 将图片加载为栅格图层
 */
export async function loadImageAsRaster(file: File): Promise<LoadResult & { layer?: Layer }> {
  const objectUrl = URL.createObjectURL(file);
  
  const layer: Layer = {
    id: `raster-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name,
    type: 'raster',
    visible: true,
    opacity: 1,
    features: [], // 栅格图层无矢量要素
    rasterUrl: objectUrl,
    crs: 'EPSG:4326',
    crsSource: 'default',
    crsWarning: '普通图片不含地理参照，范围由用户给定或无法定位，不能参与空间量算；需要量算请使用带 CRS 的 GeoTIFF 或先做配准。',
  };
  
  return { success: true, layer };
}

/**
 * 导出为 GeoJSON
 */
export function exportToGeoJSON(features: Feature[]): string {
  const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };
  return JSON.stringify(collection, null, 2);
}

/**
 * 导出为 Shapefile (生成 GeoJSON 供下载)
 */
export function exportAsShapefile(features: Feature[]): Blob {
  const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };
  return new Blob([JSON.stringify(collection)], { type: 'application/json' });
}

/**
 * 生成带随机数据的样例要素集
 */
export function generateRandomPoints(count: number, bounds: [number, number, number, number]): Feature[] {
  const [minX, minY, maxX, maxY] = bounds;
  const features: Feature[] = [];
  
  for (let i = 0; i < count; i++) {
    features.push({
      type: 'Feature',
      properties: {
        id: `point-${i}`,
        name: `采样点 ${i + 1}`,
        value: Math.round(Math.random() * 100),
      },
      geometry: {
        type: 'Point',
        coordinates: [
          minX + Math.random() * (maxX - minX),
          minY + Math.random() * (maxY - minY),
        ],
      },
    });
  }
  
  return features;
}
