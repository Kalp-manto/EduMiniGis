/// <reference lib="webworker" />
/**
 * 水文分析 Web Worker
 *
 * 约定：grid.elevations 传"当前表面"——fill 任务传原始高程，其余任务传填洼后表面。
 * 中间结果（direction / accumulation）由主线程按需随 params 传入。
 * 进度通过 postMessage 上报，结果通过 Transferable 返回。
 */

import type { HydroGrid } from './hydroCore';
import { fillSinks } from './fillSinks';
import { flowDirection } from './flowDirection';
import { flowAccumulation } from './flowAccumulation';
import { streamExtract } from './streamExtract';
import { extractWatershed, extractAllBasins } from './watershed';
import { computeHand } from './flood/hand';
import { simulateInundation, type InundationOptions } from './flood/inundation';

export interface HydroWorkerRequest {
  job:
    | 'fill'
    | 'flowdir'
    | 'flowacc'
    | 'stream'
    | 'watershed'
    | 'basins'
    | 'hand'
    | 'inundation';
  grid: HydroGrid;
  params?: {
    direction?: Uint8Array;
    accumulation?: Uint32Array;
    threshold?: number;
    outlet?: { row: number; col: number } | null;
    snapRadius?: number;
    zOrig?: Float32Array;
    streamMask?: Uint8Array;
    hand?: Float32Array;
    drainElev?: Float32Array;
    options?: InundationOptions;
  };
}

const ctx = self as unknown as Worker;

ctx.onmessage = (e: MessageEvent<HydroWorkerRequest>) => {
  const { job, grid, params = {} } = e.data;
  const report = (stage: string, percent: number) => {
    ctx.postMessage({ type: 'progress', stage, percent });
  };

  /**
   * 零拷贝约定：所有输入栅格（elevations / direction / accumulation / zOrig /
   * streamMask / hand / drainElev）都是主线程 transfer 进来的，这里原样再 transfer 回去，
   * 主线程收到后用同一块内存重建视图（不复制、不丢失）。算法对这些数组只读。
   */
  const inputs: Record<string, unknown> = { elevations: grid.elevations };
  const inputBuffers = new Set<ArrayBufferLike>();
  const collect = (value?: ArrayBufferView | null) => {
    if (value && value.buffer) inputBuffers.add(value.buffer);
  };
  collect(grid.elevations);
  for (const key of ['direction', 'accumulation', 'zOrig', 'streamMask', 'hand', 'drainElev'] as const) {
    const value = (params as Record<string, unknown>)[key] as ArrayBufferView | undefined;
    if (value) {
      inputs[key] = value;
      collect(value);
    }
  }

  /** 回包：输出缓冲 + 输入缓冲一起转移（同一 buffer 只转移一次） */
  const done = (payload: Record<string, unknown>, outputs: ArrayBufferLike[]) => {
    const seen = new Set<ArrayBufferLike>(outputs);
    const transfers: Transferable[] = outputs.map((buffer) => buffer as Transferable);
    for (const buffer of inputBuffers) {
      if (seen.has(buffer)) continue;
      seen.add(buffer);
      transfers.push(buffer as Transferable);
    }
    ctx.postMessage({ type: 'done', job, payload: { ...payload, inputs } }, transfers);
  };

  try {
    switch (job) {
      case 'fill': {
        const r = fillSinks(grid, undefined, (p) => report('填洼（Priority-Flood）', p));
        done(
          {
            filled: r.filled,
            filledCells: r.filledCells,
            totalFillVolume: r.totalFillVolume,
            maxFillDepth: r.maxFillDepth,
          },
          [r.filled.buffer]
        );
        break;
      }
      case 'flowdir': {
        const r = flowDirection(grid, grid.elevations, (p) => report('D8 流向计算', p));
        done(
          {
            direction: r.direction,
            undefinedCells: r.undefinedCells,
            edgeOutCells: r.edgeOutCells,
            edgeInwardCells: r.edgeInwardCells,
            noDataOutletCells: r.noDataOutletCells,
          },
          [r.direction.buffer]
        );
        break;
      }
      case 'flowacc': {
        if (!params.direction) throw new Error('缺少流向数据');
        const r = flowAccumulation(grid, grid.elevations, params.direction, (p) =>
          report('汇流累计', p)
        );
        done(
          { accumulation: r.accumulation, maxAccumulation: r.maxAccumulation },
          [r.accumulation.buffer]
        );
        break;
      }
      case 'stream': {
        if (!params.direction || !params.accumulation) throw new Error('缺少流向/汇流数据');
        const r = streamExtract(
          grid,
          grid.elevations,
          params.direction,
          params.accumulation,
          params.threshold ?? 1000,
          (p) => report('河网提取', p)
        );
        done(
          {
            stream: r.stream,
            streamLink: r.streamLink,
            segmentCount: r.segmentCount,
            streamCells: r.streamCells,
          },
          [r.stream.buffer, r.streamLink.buffer]
        );
        break;
      }
      case 'watershed': {
        if (!params.direction || !params.accumulation || !params.outlet) {
          throw new Error('缺少流向/汇流/出水口参数');
        }
        const r = extractWatershed(
          grid,
          grid.elevations,
          params.direction,
          params.accumulation,
          params.outlet.row,
          params.outlet.col,
          params.snapRadius ?? 5,
          (p) => report('集水区追踪', p)
        );
        done(
          {
            basin: r.basin,
            basinCount: r.basinCount,
            outlet: r.outlet,
            areas: r.areas,
            areaKm2: r.areaKm2,
            totalAreaKm2: r.totalAreaKm2,
            outletCount: r.outletCount,
          },
          [r.basin.buffer]
        );
        break;
      }
      case 'basins': {
        if (!params.direction || !params.accumulation) {
          throw new Error('缺少流向/汇流数据');
        }
        const threshold = params.threshold ?? 1000;
        const r = extractAllBasins(
          grid,
          grid.elevations,
          params.direction,
          params.accumulation,
          threshold,
          threshold,
          (p) => report('自动盆域划分', p)
        );
        done(
          {
            basin: r.basin,
            basinCount: r.basinCount,
            outlet: null,
            areas: r.areas,
            areaKm2: r.areaKm2,
            totalAreaKm2: r.totalAreaKm2,
            outletCount: r.outletCount,
          },
          [r.basin.buffer]
        );
        break;
      }
      case 'hand': {
        if (!params.direction || !params.zOrig || !params.streamMask) {
          throw new Error('缺少流向/原始高程/河网数据');
        }
        const r = computeHand(
          grid,
          grid.elevations,
          params.zOrig,
          params.direction,
          params.streamMask,
          (p) => report('HAND 计算', p)
        );
        done(
          {
            hand: r.hand,
            drainElev: r.drainElev,
            flowDist: r.flowDist,
            validCells: r.validCells,
            streamCells: r.streamCells,
            minHand: r.minHand,
            maxHand: r.maxHand,
            meanHand: r.meanHand,
          },
          [r.hand.buffer, r.drainElev.buffer, r.flowDist.buffer]
        );
        break;
      }
      case 'inundation': {
        if (!params.hand || !params.drainElev || !params.streamMask || !params.options) {
          throw new Error('缺少 HAND/河道基准/河网/水位参数');
        }
        const r = simulateInundation(
          grid,
          grid.elevations,
          params.hand,
          params.drainElev,
          params.streamMask,
          params.options,
          (p) => report('淹没模拟', p)
        );
        done(
          {
            mask: r.mask,
            depth: r.depth,
            floodedCells: r.floodedCells,
            areaKm2: r.areaKm2,
            volumeM3: r.volumeM3,
            maxDepth: r.maxDepth,
            meanDepth: r.meanDepth,
            components: r.components,
            waterLevelMode: r.waterLevelMode,
            waterLevelValue: r.waterLevelValue,
            excludedIsolatedCells: r.excludedIsolatedCells,
          },
          [r.mask.buffer, r.depth.buffer]
        );
        break;
      }
      default:
        throw new Error(`未知任务: ${job}`);
    }
  } catch (err) {
    // 参数类错误时也要把输入缓冲原样还回去，否则主线程视图会一直是 detached，
    // 连「重新运行」之前的状态都没了。
    ctx.postMessage(
      {
        type: 'error',
        job,
        message: err instanceof Error ? err.message : String(err),
        inputs,
      },
      Array.from(inputBuffers) as Transferable[]
    );
  }
};
