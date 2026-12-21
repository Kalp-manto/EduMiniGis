/// <reference lib="webworker" />
/**
 * IDW 插值 Worker（P0-5）：把 400×400 级别网格的插值计算移出主线程。
 * 计算逻辑复用 idwRaster，Worker 只负责消息收发。
 */
import type { Feature } from 'geojson';
import { idwRaster, type IdwOptions, type IdwResult } from './idw';

interface IdwRequest {
  id: number;
  points: Feature[];
  opts: IdwOptions;
}

interface IdwResponse {
  id: number;
  ok: boolean;
  result?: IdwResult;
  error?: string;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<IdwRequest>) => void) | null;
  postMessage: (message: IdwResponse) => void;
};

ctx.onmessage = (event) => {
  const { id, points, opts } = event.data;
  try {
    const result = idwRaster(points, opts);
    ctx.postMessage({ id, ok: true, result });
  } catch (error) {
    ctx.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
