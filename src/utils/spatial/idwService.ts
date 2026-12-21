/**
 * IDW 执行入口（P0-5）：小网格主线程同步，大网格走 Worker，Worker 失败自动回退。
 */
import type { Feature } from 'geojson';
import { estimateIdwSize, idwRaster, type IdwOptions, type IdwResult } from './idw';

export const IDW_WORKER_THRESHOLD = 40_000;

function estimateCells(opts: IdwOptions): number {
  if (opts.width && opts.height) return opts.width * opts.height;
  if (opts.cellSizeMeters && opts.cellSizeMeters > 0) {
    const size = estimateIdwSize(opts.bbox, opts.cellSizeMeters);
    return size.width * size.height;
  }
  return 0;
}

export async function runIdw(points: Feature[], opts: IdwOptions): Promise<IdwResult & { usedWorker: boolean }> {
  const cells = estimateCells(opts);
  const maxCells = opts.maxCells ?? 250_000;
  // 超限直接在主线程抛出可执行提示，避免把必然失败的 5,000 万像元任务丢给 Worker
  if (cells > maxCells) return { ...idwRaster(points, opts), usedWorker: false };
  if (typeof Worker === 'undefined' || cells < IDW_WORKER_THRESHOLD) {
    return { ...idwRaster(points, opts), usedWorker: false };
  }

  try {
    const result = await new Promise<IdwResult>((resolve, reject) => {
      const worker = new Worker(new URL('./idwWorker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error('IDW Worker 超时'));
      }, 30_000);
      worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: IdwResult; error?: string }>) => {
        clearTimeout(timer);
        worker.terminate();
        if (event.data.ok && event.data.result) resolve(event.data.result);
        else reject(new Error(event.data.error ?? 'IDW Worker 失败'));
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(event.message || 'IDW Worker 异常'));
      };
      worker.postMessage({ id: 1, points, opts });
    });
    return { ...result, usedWorker: true };
  } catch {
    // Worker 不可用时回退主线程，保证功能可用（大网格会有短暂卡顿）
    return { ...idwRaster(points, opts), usedWorker: false };
  }
}
