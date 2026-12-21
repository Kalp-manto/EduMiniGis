/// <reference lib="webworker" />
/**
 * 等高线 Worker
 *
 * 做四件事：可选的高程预平滑、逐层 marching squares、同层相邻段合并为连续折线、
 * （可选）在连续折线上做矢量平滑 / 简化。
 * 返回的是扁平坐标批次（Float64Array / Int32Array，transferable），不返回 GeoJSON 要素对象——
 * 上百万个顶点走结构化克隆会比重算还慢，要素由主线程分批构建。
 *
 * 数值口径与主线程同步实现完全相同：核心函数 computeContourSegments / mergeContourSegments /
 * transformPolylineBatch 是唯一实现，Worker 只负责换线程执行。
 * 预平滑用 applyGaussianSmoothingFlat（与矩阵版逐位一致）。
 */

import { applyGaussianSmoothingFlat } from '../utils/geoProcessing';
import {
  computeContourSegments,
  countPolylineBatchVertices,
  mergeContourSegments,
  transformPolylineBatch,
  type ContourPolylineBatch,
  type ContourWorkerRequest,
  type ContourWorkerResponse,
} from '../analysis/tools/contour';

const ctx = self as unknown as Worker;

ctx.onmessage = (event: MessageEvent<ContourWorkerRequest>) => {
  const { id, grid, preSmoothing, transforms } = event.data;

  try {
    let values = grid.values;
    if (preSmoothing) {
      values = applyGaussianSmoothingFlat(
        values,
        grid.width,
        grid.height,
        preSmoothing.kernelSize,
        grid.noDataValue
      );
    }

    const workingGrid = { ...grid, values };
    const batches = computeContourSegments(workingGrid, { withEdges: true });

    // 逐层合并并立即释放线段缓冲，峰值内存只保留「全部线段 + 当前层合并结果」
    const polylines: ContourPolylineBatch[] = [];
    let nodeCountBefore = 0;
    let nodeCountAfter = 0;
    for (let i = 0; i < batches.length; i++) {
      const merged = mergeContourSegments(batches[i]);
      batches[i] = null as unknown as (typeof batches)[number];
      nodeCountBefore += countPolylineBatchVertices(merged);
      const transformed = transforms ? transformPolylineBatch(merged, transforms) : merged;
      nodeCountAfter += countPolylineBatchVertices(transformed);
      polylines.push(transformed);
    }

    const response: ContourWorkerResponse = {
      id,
      ok: true,
      polylines,
      nodeCountBefore,
      nodeCountAfter,
    };
    const transfers: ArrayBuffer[] = [];
    for (const batch of polylines) {
      transfers.push(batch.coords.buffer as ArrayBuffer);
      transfers.push(batch.counts.buffer as ArrayBuffer);
      transfers.push(batch.closed.buffer as ArrayBuffer);
    }
    ctx.postMessage(response, transfers);
  } catch (error) {
    const response: ContourWorkerResponse = {
      id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
    ctx.postMessage(response);
  }
};
