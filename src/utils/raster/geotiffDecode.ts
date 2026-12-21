/**
 * GeoTIFF 导入入口：优先在 Worker 中解码/降采样，失败时回退主线程直读。
 * 相比 georaster 的 number[][][] 中间结果，内存占用约从 10~15 B/px 降到 4~6 B/px。
 *
 * 2026-11-23：改为把 File/Blob 句柄交给 Worker，由 geotiff 按需切片读取，
 * 主线程不再 file.arrayBuffer() 把整份文件读进内存。
 */
import type { RasterGrid } from '../../types/raster';
import { cellSizeFrom } from './rasterGrid';
import { inspectRasterCrs } from './rasterCrs';
import { warpRaster } from '../spatial/rasterWarp';
import { getRasterImportLimits } from './rasterProbe';
import {
  decodeGeoTiffCore,
  type DecodedRaster,
  type DownsampleMethod,
  type GeoTiffModuleLike,
  type PixelWindow,
} from './geotiffDecodeCore';

export interface DecodeGeoTiffOptions {
  factor?: number;
  method?: DownsampleMethod;
  /** 只读取源栅格的像元窗口（裁剪导入） */
  window?: PixelWindow;
  /** 显示/分析网格最长边预算 */
  maxEdge?: number;
  onProgress?: (ratio: number) => void;
}

export interface DecodedGridResult {
  grid: RasterGrid;
  /** 文件声明的源坐标系（EPSG 号；WKT / ESRI / 地方系为 null） */
  crsEpsg: number | null;
  /** 规范源坐标系代码（EPSG:xxxx / ESRI:xxxx / CUSTOM:xxxx） */
  crsCode: string | null;
  crsSource: 'geokey' | 'wkt' | 'manual' | 'bbox-assumed' | 'unknown';
  /** 位置是否可信（手动指定为 false） */
  verified: boolean;
  warning?: string;
}

type WorkerReply =
  | { type: 'progress'; ratio: number }
  | { type: 'done'; decoded: DecodedRaster }
  | { type: 'error'; message: string };

function decodeInWorker(
  file: File,
  opts: DecodeGeoTiffOptions,
): Promise<DecodedRaster> {
  return new Promise<DecodedRaster>((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/geotiffDecode.worker.ts', import.meta.url), {
      type: 'module',
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      fn();
    };
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        opts.onProgress?.(msg.ratio);
        return;
      }
      if (msg.type === 'done') {
        finish(() => resolve(msg.decoded));
        return;
      }
      finish(() => reject(new Error(msg.message)));
    };
    worker.onerror = (e) => {
      finish(() => reject(new Error(e.message || 'GeoTIFF Worker 执行失败')));
    };
    // File 走结构化克隆（只传句柄，不复制文件内容），由 Worker 内部 fromBlob 按需切片
    worker.postMessage({
      file,
      factor: opts.factor ?? 1,
      method: opts.method ?? 'nearest',
      window: opts.window,
      maxEdge: opts.maxEdge,
    });
  });
}

async function decodeOnMainThread(
  file: File,
  opts: DecodeGeoTiffOptions,
): Promise<DecodedRaster> {
  const mod = await import('geotiff');
  const adapter: GeoTiffModuleLike = {
    fromArrayBuffer: (buffer) =>
      mod.fromArrayBuffer(buffer) as unknown as ReturnType<GeoTiffModuleLike['fromArrayBuffer']>,
    fromBlob: (blob) => mod.fromBlob(blob) as unknown as ReturnType<NonNullable<GeoTiffModuleLike['fromBlob']>>,
  };
  return decodeGeoTiffCore(adapter, file, opts);
}

/**
 * 解码 GeoTIFF 为 Float32Array（可按窗口裁剪、按倍率降采样）。
 * Worker 不可用或解码报错时回退主线程，保证功能不退化。
 */
export async function decodeGeoTiff(
  file: File,
  opts: DecodeGeoTiffOptions = {},
): Promise<DecodedRaster> {
  const maxEdge = opts.maxEdge ?? getRasterImportLimits().maxDisplayEdge;
  const merged: DecodeGeoTiffOptions = { ...opts, maxEdge };
  try {
    return await decodeInWorker(file, merged);
  } catch (workerError) {
    try {
      return await decodeOnMainThread(file, merged);
    } catch (mainError) {
      const detail = (mainError as Error)?.message || (workerError as Error)?.message || '未知错误';
      throw new Error(detail);
    }
  }
}

/**
 * 解码结果 → 4326 的 RasterGrid（非 4326 自动 warp），并生成合并后的提示。
 */
export function gridFromDecoded(
  decoded: DecodedRaster,
  opts: { warpMethod: 'nearest' | 'bilinear'; name?: string; manualCrs?: string | null },
): DecodedGridResult {
  const crs = inspectRasterCrs({ geoKeys: decoded.geoKeys }, decoded.bbox, {
    manualCrs: opts.manualCrs,
  });
  if (crs.error) {
    throw new Error([crs.error, ...(crs.hints ?? [])].filter(Boolean).join('\n'));
  }

  const noData = decoded.noDataValue ?? Number.NaN;
  let grid: RasterGrid = {
    data: decoded.data,
    width: decoded.width,
    height: decoded.height,
    bbox: decoded.bbox,
    cellSize: cellSizeFrom(decoded.width, decoded.height, decoded.bbox),
    noDataValue: noData,
    format: 'geotiff',
    name: opts.name,
    crs: 'EPSG:4326',
    crsVerified: crs.verified,
  };

  const [wx0, wy0, wx1, wy1] = decoded.window;
  const cropped =
    wx0 !== 0 || wy0 !== 0 || wx1 !== decoded.originalWidth || wy1 !== decoded.originalHeight;
  const importMeta =
    decoded.factor > 1 || cropped
      ? {
          originalWidth: decoded.originalWidth,
          originalHeight: decoded.originalHeight,
          window: cropped ? decoded.window : undefined,
          factor: decoded.factor,
        }
      : undefined;

  const warnings: string[] = [];
  if (crs.warning) warnings.push(crs.warning);
  if (cropped) {
    warnings.push(
      `已裁剪源栅格 ${wx1 - wx0}×${wy1 - wy0} 像元（源范围 ${decoded.originalWidth}×${decoded.originalHeight}）。`,
    );
  }
  if (decoded.factor > 1) {
    warnings.push(
      `已按 1/${decoded.factor} 降采样导入：原行列 ${decoded.originalWidth}×${decoded.originalHeight} → ` +
        `${decoded.width}×${decoded.height}（分析与导出基于降采样网格，细节低于原始分辨率）。`,
    );
  }

  if (crs.code && crs.code !== 'EPSG:4326') {
    const from = crs.code;
    const warped = warpRaster(grid, { from, to: 'EPSG:4326', method: opts.warpMethod });
    const [sx, sy] = warped.stats.sourceCell;
    const [tx, ty] = warped.stats.targetCell;
    warnings.push(
      `已从 ${from} 自动 warp 到 EPSG:4326：像元 ${sx.toPrecision(4)}×${sy.toPrecision(4)} → ` +
        `${tx.toPrecision(4)}×${ty.toPrecision(4)}°，行列 ${grid.width}×${grid.height} → ` +
        `${warped.grid.width}×${warped.grid.height}。`,
    );
    grid = warped.grid;
    grid.crs = 'EPSG:4326';
    grid.crsVerified = crs.verified;
  }

  // importMeta 记录的是源文件信息，warp 后仍保留
  if (importMeta) grid.importMeta = importMeta;

  const result = {
    grid,
    crsEpsg: crs.epsg,
    crsCode: crs.code,
    crsSource: crs.source,
    verified: crs.verified,
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
  };
  // grid 已接管像元数据（warp 时 grid 是新建的），释放解码结果上的重复引用，
  // 让 DEM 链路在生成行矩阵后可回收 4 B/px 的扁平数组。
  decoded.data = new Float32Array(0);
  return result;
}
