/**
 * 栅格成果导出：GeoTIFF（单波段 Float32、无压缩、带地理参考）/ ESRI ASCII（.asc）
 *
 * 为什么自己写 TIFF 编码，而不是用 geotiff 包的 writeArrayBuffer：
 *   node_modules/geotiff 2.1.3 的写接口在 encodeImage 里按「每样本 1 字节」分配
 *   和拷贝（numBytesInIfd + width*height*samplesPerPixel，并 new Uint8Array(values)），
 *   传 Float32Array 会被逐元素截断为 0-255，数值全部损坏。因此只能自写一个
 *   只覆盖「单波段 + 无压缩 + Float32」的最小 TIFF 编码器，范围故意收窄。
 *
 * 设计约束（与仓库既有约定一致）：
 *   - 不引第三方写库，不新增依赖；
 *   - 不做多波段、不做压缩、不做金字塔（P0 范围外，明确报错或降级提示）；
 *   - 坐标系只认 EPSG:4326：矩阵 bbox / cellSize 在全部栅格分析链路里都按经纬度存储，
 *     若图层标记为投影坐标系，写出的地理参考必然错误，必须拒绝而不是静默写错。
 */

import type { Layer } from '../types';

export type RasterExportFormat = 'geotiff' | 'asc';

/** 导出前的可行性评估（供 UI 二次确认 / 提示） */
export interface RasterExportEstimate {
  ok: boolean;
  /** 不可导出的原因（ok=false 时给出，直接展示给用户） */
  error?: string;
  width: number;
  height: number;
  pixels: number;
  /** 预计文件字节数（GeoTIFF 为 Float32 原样 + IFD 头；ASC 为文本，按数值长度估算） */
  bytes: number;
  /** 不阻断导出、但用户应知道的提示 */
  warnings: string[];
}

export interface RasterExportSource {
  name: string;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  values: Float32Array;
  noDataValue: number;
  epsg?: string;
}

export interface RasterExportOutcome {
  blob: Blob;
  filename: string;
  warnings: string[];
}

/** 单次导出的像元上限（160 MB 的 Float32 缓冲区，超过多数浏览器单次分配的安全线） */
const MAX_PIXELS = 40_000_000;
/** 超过该像元数提示用户确认（64 MB 缓冲区） */
export const LARGE_EXPORT_PIXELS = 16_000_000;
const ASC_NODATA = -9999;

function parseEpsg(code: string | undefined): number | null {
  if (!code) return null;
  const m = /EPSG:(\d+)/i.exec(code.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 从图层里取出可导出的数值矩阵。
 * 只支持两类：数值栅格（rasterData）与 DEM（demData）。
 * 图片型/仅 URL 型栅格没有数值矩阵，直接给出可操作的错误说明。
 */
function resolveSource(layer: Layer): { ok: true; source: RasterExportSource } | { ok: false; error: string } {
  if (layer.type === 'raster' && layer.rasterData) {
    const g = layer.rasterData;
    if (!g.width || !g.height || !g.data) {
      return { ok: false, error: '该栅格图层缺少完整的数值矩阵（width/height/data），无法导出。请重新加载数据或重跑生成该栅格的分析。' };
    }
    return {
      ok: true,
      source: {
        name: layer.name,
        width: g.width,
        height: g.height,
        bbox: g.bbox,
        values: g.data,
        noDataValue: g.noDataValue,
        epsg: layer.crs,
      },
    };
  }

  if (layer.type === 'dem' && layer.demData) {
    const d = layer.demData;
    const { width, height } = d;
    if (!width || !height || !Array.isArray(d.elevations)) {
      return { ok: false, error: '该 DEM 图层缺少高程矩阵，无法导出。请重新导入原始 DEM 文件。' };
    }
    if (width * height > MAX_PIXELS) {
      return {
        ok: false,
        error: `该 DEM 像元数 ${(width * height).toLocaleString()} 超过单次导出上限 ${MAX_PIXELS.toLocaleString()}，已拒绝导出以避免内存耗尽。请先裁剪或重采样。`,
      };
    }
    const values = new Float32Array(width * height);
    for (let r = 0; r < height; r++) {
      const row = d.elevations[r];
      if (!row || row.length !== width) {
        return { ok: false, error: `该 DEM 第 ${r + 1} 行长度与 width=${width} 不一致，矩阵已损坏，拒绝导出以免写出错误数据。` };
      }
      values.set(row, r * width);
    }
    return {
      ok: true,
      source: {
        name: layer.name,
        width,
        height,
        bbox: d.bbox,
        values,
        noDataValue: d.noDataValue,
        epsg: layer.crs ?? parseEpsgFromText(d.projection),
      },
    };
  }

  if (layer.type === 'raster') {
    return {
      ok: false,
      error: '该栅格图层只有图片或文件引用，没有可导出的数值矩阵。请使用生成该图层的分析工具（插值/重分类/叠加等）产出数值栅格后再导出。',
    };
  }

  return { ok: false, error: '该图层不是栅格或 DEM，无法按栅格格式导出。' };
}

function parseEpsgFromText(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const m = /EPSG:(\d+)/i.exec(text);
  return m ? `EPSG:${m[1]}` : undefined;
}

function assertCrs(source: RasterExportSource, format: RasterExportFormat): string[] {
  const warnings: string[] = [];
  const epsg = parseEpsg(source.epsg);
  if (epsg === null) {
    warnings.push('图层未记录坐标系，已按 EPSG:4326（WGS84 经纬度）写出地理参考。如果数据并非经纬度，请在导出后重新定义投影。');
    return warnings;
  }
  if (epsg !== 4326) {
    if (format === 'geotiff') {
      throw new RasterExportError(
        `该图层记录为 EPSG:${epsg}，但栅格矩阵的范围与像元大小在系统内一律按经纬度存储，直接写 GeoTIFF 会得到错误的地理参考。` +
          '请先重投影到 EPSG:4326 再导出；或改用 ASC（纯数值 + 经纬度范围，不含坐标系声明）。',
      );
    }
    warnings.push(`该图层记录为 EPSG:${epsg}，ASC 文件头只写数值范围、不声明坐标系；使用方需自行指定为 EPSG:${epsg}。`);
  }
  return warnings;
}

export class RasterExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RasterExportError';
  }
}

/** 导出前评估：不分配大缓冲区，只做尺寸与坐标系的可行性判断 */
export function estimateRasterExport(layer: Layer, format: RasterExportFormat): RasterExportEstimate {
  const resolved = resolveSource(layer);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, width: 0, height: 0, pixels: 0, bytes: 0, warnings: [] };
  }
  const src = resolved.source;
  const pixels = src.width * src.height;
  if (pixels <= 0) {
    return { ok: false, error: '栅格尺寸为 0，无法导出。', width: src.width, height: src.height, pixels: 0, bytes: 0, warnings: [] };
  }
  if (src.values.length !== pixels) {
    return {
      ok: false,
      error: `栅格矩阵长度（${src.values.length}）与 ${src.width}×${src.height} 不一致，数据可能已损坏，拒绝导出。`,
      width: src.width,
      height: src.height,
      pixels,
      bytes: 0,
      warnings: [],
    };
  }
  if (pixels > MAX_PIXELS) {
    return {
      ok: false,
      error: `栅格像元数 ${pixels.toLocaleString()} 超过单次导出上限 ${MAX_PIXELS.toLocaleString()}（约 160 MB）。请先裁剪或重采样到更小范围再导出。`,
      width: src.width,
      height: src.height,
      pixels,
      bytes: pixels * 4,
      warnings: [],
    };
  }

  let warnings: string[] = [];
  try {
    warnings = assertCrs(src, format);
  } catch (err) {
    return {
      ok: false,
      error: (err as Error).message,
      width: src.width,
      height: src.height,
      pixels,
      bytes: pixels * 4,
      warnings: [],
    };
  }

  if (format === 'asc') {
    const [w, s, e, n] = src.bbox;
    const cx = (e - w) / src.width;
    const cy = (n - s) / src.height;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) {
      return {
        ok: false,
        error: '栅格范围（bbox）与行列数不匹配，算不出正的像元大小，无法写出地理参考。',
        width: src.width,
        height: src.height,
        pixels,
        bytes: 0,
        warnings,
      };
    }
    if (Math.abs(cx - cy) > 1e-9) {
      warnings.push(`像元非正方形（X=${cx.toPrecision(8)}，Y=${cy.toPrecision(8)}），ASC 头只能写一个 cellsize，已写 X 方向值；需要严格双向分辨率请改用 GeoTIFF。`);
    }
  }

  // ASC 文本按每个数值约 12 字节保守估算
  const bytes = format === 'asc' ? pixels * 12 : pixels * 4 + 4096;
  return { ok: true, width: src.width, height: src.height, pixels, bytes, warnings };
}

// ---------------------------------------------------------------------------
// ESRI ASCII (.asc)
// ---------------------------------------------------------------------------

function ascNumber(v: number): string {
  if (!Number.isFinite(v)) return String(ASC_NODATA);
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(6)));
}

function buildAsc(src: RasterExportSource): string {
  const [west, south, east, north] = src.bbox;
  const cellX = (east - west) / src.width;
  const lines: string[] = [
    `ncols ${src.width}`,
    `nrows ${src.height}`,
    `xllcorner ${ascNumber(west)}`,
    `yllcorner ${ascNumber(south)}`,
    `cellsize ${ascNumber(cellX)}`,
    `NODATA_value ${ASC_NODATA}`,
  ];
  // ASC 行序：从北到南。RasterGrid 行优先索引 row=0 即最北行，与之一致。
  for (let r = 0; r < src.height; r++) {
    const start = r * src.width;
    const row = new Array<string>(src.width);
    for (let c = 0; c < src.width; c++) {
      const v = src.values[start + c];
      row[c] = Number.isFinite(v) ? ascNumber(v) : String(ASC_NODATA);
    }
    lines.push(row.join(' '));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 最小 GeoTIFF 编码器（单波段 / Float32 / 无压缩 / 小端）
// ---------------------------------------------------------------------------

const TIFF_SHORT = 3;
const TIFF_LONG = 4;
const TIFF_ASCII = 2;
const TIFF_DOUBLE = 12;

interface TiffEntry {
  tag: number;
  type: number;
  count: number;
  /** SHORT/LONG/DOUBLE 的数值；ASCII 的字节 */
  values: number[];
}

function typeBytes(type: number): number {
  switch (type) {
    case TIFF_SHORT:
      return 2;
    case TIFF_LONG:
      return 4;
    case TIFF_DOUBLE:
      return 8;
    case TIFF_ASCII:
      return 1;
    default:
      return 0;
  }
}

function asciiValues(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0xff);
  out.push(0); // TIFF ASCII 以 NUL 结尾
  return out;
}

function writeValues(dv: DataView, offset: number, type: number, values: number[]): void {
  if (type === TIFF_ASCII) {
    for (let i = 0; i < values.length; i++) dv.setUint8(offset + i, values[i]);
    return;
  }
  for (let i = 0; i < values.length; i++) {
    const at = offset + i * typeBytes(type);
    if (type === TIFF_SHORT) dv.setUint16(at, values[i], true);
    else if (type === TIFF_LONG) dv.setUint32(at, values[i] >>> 0, true);
    else if (type === TIFF_DOUBLE) dv.setFloat64(at, values[i], true);
  }
}

function align4(n: number): number {
  return (n + 3) & ~3;
}

/** 单波段 Float32 GeoTIFF（无压缩） */
export function encodeGeoTiffFloat32(src: RasterExportSource): ArrayBuffer {
  const { width, height, values, bbox } = src;
  const [west, south, east, north] = bbox;
  const cellX = (east - west) / width;
  const cellY = (north - south) / height;

  const epsg = parseEpsg(src.epsg) ?? 4326;
  const geographic = epsg === 4326;

  // GeoKeyDirectory：[版本, 修订, 次修订, 键数] + 每个键 4 个 SHORT
  const keyList: Array<[number, number]> = geographic
    ? [
        [1024, 2], // GTModelTypeGeoKey = geographic
        [1025, 1], // GTRasterTypeGeoKey = PixelIsArea
        [2048, epsg], // GeographicTypeGeoKey
      ]
    : [
        [1024, 1], // GTModelTypeGeoKey = projected
        [1025, 1],
        [3072, epsg], // ProjectedCSTypeGeoKey
        [3076, 9001], // ProjLinearUnitsGeoKey = metre
      ];
  const geoKeyDir: number[] = [1, 1, 0, keyList.length];
  keyList.forEach(([id, value]) => {
    geoKeyDir.push(id, 0, 1, value);
  });

  const noDataText = Number.isFinite(src.noDataValue) ? String(src.noDataValue) : 'nan';

  const entries: TiffEntry[] = [
    { tag: 256, type: TIFF_LONG, count: 1, values: [width] }, // ImageWidth
    { tag: 257, type: TIFF_LONG, count: 1, values: [height] }, // ImageLength
    { tag: 258, type: TIFF_SHORT, count: 1, values: [32] }, // BitsPerSample
    { tag: 259, type: TIFF_SHORT, count: 1, values: [1] }, // Compression = none
    { tag: 262, type: TIFF_SHORT, count: 1, values: [1] }, // PhotometricInterpretation = BlackIsZero
    { tag: 273, type: TIFF_LONG, count: 1, values: [0] }, // StripOffsets（稍后填）
    { tag: 277, type: TIFF_SHORT, count: 1, values: [1] }, // SamplesPerPixel
    { tag: 278, type: TIFF_LONG, count: 1, values: [height] }, // RowsPerStrip
    { tag: 279, type: TIFF_LONG, count: 1, values: [width * height * 4] }, // StripByteCounts
    { tag: 284, type: TIFF_SHORT, count: 1, values: [1] }, // PlanarConfiguration = chunky
    { tag: 339, type: TIFF_SHORT, count: 1, values: [3] }, // SampleFormat = IEEE float
    { tag: 33550, type: TIFF_DOUBLE, count: 3, values: [cellX, cellY, 0] }, // ModelPixelScale
    { tag: 33922, type: TIFF_DOUBLE, count: 6, values: [0, 0, 0, west, north, 0] }, // ModelTiepoint
    { tag: 34735, type: TIFF_SHORT, count: geoKeyDir.length, values: geoKeyDir }, // GeoKeyDirectory
    { tag: 42113, type: TIFF_ASCII, count: asciiValues(noDataText).length, values: asciiValues(noDataText) }, // GDAL_NODATA
  ].sort((a, b) => a.tag - b.tag);

  const ifdBytes = 2 + entries.length * 12 + 4;
  let cursor = align4(8 + ifdBytes);
  const externalOffsets = new Map<number, number>();
  for (const e of entries) {
    const size = typeBytes(e.type) * e.count;
    if (size > 4) {
      externalOffsets.set(e.tag, cursor);
      cursor = align4(cursor + size);
    }
  }
  const pixelOffset = align4(cursor);
  const total = pixelOffset + width * height * 4;

  const buffer = new ArrayBuffer(total);
  const dv = new DataView(buffer);
  dv.setUint16(0, 0x4949, true); // "II" 小端
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);

  dv.setUint16(8, entries.length, true);
  let p = 10;
  for (const e of entries) {
    dv.setUint16(p, e.tag, true);
    dv.setUint16(p + 2, e.type, true);
    dv.setUint32(p + 4, e.count, true);
    const size = typeBytes(e.type) * e.count;
    if (e.tag === 273) {
      dv.setUint32(p + 8, pixelOffset, true);
    } else if (size <= 4) {
      writeValues(dv, p + 8, e.type, e.values);
    } else {
      dv.setUint32(p + 8, externalOffsets.get(e.tag) ?? 0, true);
    }
    p += 12;
  }
  dv.setUint32(p, 0, true); // 下一个 IFD = 0

  for (const e of entries) {
    const off = externalOffsets.get(e.tag);
    if (off !== undefined) writeValues(dv, off, e.type, e.values);
  }

  // 像素：逐值写小端 Float32，避免平台字节序差异
  for (let i = 0; i < width * height; i++) {
    const v = values[i];
    dv.setFloat32(pixelOffset + i * 4, v, true);
  }

  return buffer;
}

// ---------------------------------------------------------------------------
// 对外导出
// ---------------------------------------------------------------------------

/**
 * 导出单个栅格/DEM 图层。
 * 失败时抛出 RasterExportError（含面向用户的中文原因与处置建议）；
 * 成功时返回 Blob 与需要提示但不阻断的 warnings。
 */
export function exportRasterLayer(layer: Layer, format: RasterExportFormat): RasterExportOutcome {
  const est = estimateRasterExport(layer, format);
  if (!est.ok) throw new RasterExportError(est.error ?? '导出条件不满足。');

  const resolved = resolveSource(layer);
  if (!resolved.ok) throw new RasterExportError(resolved.error);
  const src = resolved.source;

  const base = layer.name.replace(/\.[^.]+$/, '') || 'raster';
  const ext = format === 'geotiff' ? 'tif' : 'asc';

  try {
    if (format === 'asc') {
      const text = buildAsc(src);
      return {
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        filename: `${base}.${ext}`,
        warnings: est.warnings,
      };
    }
    const buf = encodeGeoTiffFloat32(src);
    return {
      blob: new Blob([buf], { type: 'image/tiff' }),
      filename: `${base}.${ext}`,
      warnings: est.warnings,
    };
  } catch (err) {
    if (err instanceof RasterExportError) throw err;
    const msg = (err as Error)?.message ?? String(err);
    if (/array buffer|allocation|out of memory/i.test(msg)) {
      throw new RasterExportError(
        `导出时内存不足（${est.width}×${est.height}，约 ${(est.bytes / 1024 / 1024).toFixed(1)} MB）。` +
          '请关闭部分图层或先裁剪/重采样到更小范围，再重试；也可以改为导出 ASC 后在其他软件中转换。',
      );
    }
    throw new RasterExportError(`导出失败：${msg}`);
  }
}
