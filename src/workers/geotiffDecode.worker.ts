/**
 * GeoTIFF 解析 Worker
 * 把解码/降采样放到子线程，避免大栅格导入时主线程长时间无响应。
 *
 * 2026-11-23：输入改为 File 句柄（结构化克隆，不复制内容），由 geotiff 的
 * BlobSource 按需切片读取；输出 Float32Array 用 Transferable 移回主线程。
 */
import { fromArrayBuffer, fromBlob } from 'geotiff';
import {
  decodeGeoTiffCore,
  type DownsampleMethod,
  type GeoTiffModuleLike,
  type PixelWindow,
} from '../utils/raster/geotiffDecodeCore';

interface WorkerRequest {
  file: File;
  factor: number;
  method: DownsampleMethod;
  window?: PixelWindow;
  maxEdge?: number;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { file, factor, method, window: pixelWindow, maxEdge } = e.data;
  try {
    const adapter: GeoTiffModuleLike = {
      fromArrayBuffer: (buf: ArrayBuffer) =>
        fromArrayBuffer(buf) as unknown as ReturnType<GeoTiffModuleLike['fromArrayBuffer']>,
      fromBlob: (blob) =>
        fromBlob(blob) as unknown as ReturnType<NonNullable<GeoTiffModuleLike['fromBlob']>>,
    };
    const decoded = await decodeGeoTiffCore(adapter, file, {
      factor,
      method,
      window: pixelWindow,
      maxEdge,
      onProgress: (ratio) => scope.postMessage({ type: 'progress', ratio }),
    });
    scope.postMessage({ type: 'done', decoded }, [decoded.data.buffer]);
  } catch (err) {
    scope.postMessage({ type: 'error', message: (err as Error)?.message || String(err) });
  }
};
