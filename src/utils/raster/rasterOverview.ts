/**
 * 超大栅格「裁剪导入」用的低分辨率总览。
 *
 * 目标：在不解码整幅原始像元并常驻内存的前提下，给出一张能框选区域的小图。
 * 策略：
 * - 条带式 TIFF（RowsPerStrip 较小，浙江省 DEM 即 1 行/条带）：按目标行逐条读取单行，
 *   再按列抽样，只解码总览需要的那些行；
 * - 瓦片式 TIFF：按瓦片行带读取（每带只解码一次），带内再抽样；
 * - 全程限制单次读取的源像元数，并在超时后抛 OverviewTimeoutError，
 *   由对话框降级为手动输入经纬度范围。
 */
import type { RasterGrid } from '../../types/raster';
import { cellSizeFrom } from './rasterGrid';
import type { GeoTiffModuleLike } from './geotiffDecodeCore';

export class OverviewTimeoutError extends Error {
  constructor(message = '总览生成超时') {
    super(message);
    this.name = 'OverviewTimeoutError';
  }
}

export interface RasterOverview {
  /** 低分辨率总览网格（仅用于框选与显示） */
  grid: RasterGrid;
  sourceWidth: number;
  sourceHeight: number;
  elapsedMs: number;
  /** 总览每像素覆盖的源像元数 [x, y] */
  sampleStep: [number, number];
}

export interface BuildOverviewOptions {
  /** 总览最长边（默认 768） */
  maxEdge?: number;
  /** 超时时间（默认 20000 ms） */
  timeoutMs?: number;
}

/** 单次读取的源像元上限，与解码模块保持一致 */
const BLOCK_SAMPLES = 8_000_000;

export async function buildRasterOverview(
  file: File,
  opts: BuildOverviewOptions = {},
): Promise<RasterOverview> {
  const maxEdge = opts.maxEdge ?? 768;
  const timeoutMs = opts.timeoutMs ?? 20000;
  const started = Date.now();

  const mod = await import('geotiff');
  const adapter: GeoTiffModuleLike = {
    fromArrayBuffer: (buffer) =>
      mod.fromArrayBuffer(buffer) as unknown as ReturnType<GeoTiffModuleLike['fromArrayBuffer']>,
    fromBlob: (blob) =>
      mod.fromBlob(blob) as unknown as ReturnType<NonNullable<GeoTiffModuleLike['fromBlob']>>,
  };
  const tiff =
    adapter.fromBlob && typeof file.slice === 'function'
      ? await adapter.fromBlob(file)
      : await adapter.fromArrayBuffer(await file.arrayBuffer());
  const image = await tiff.getImage();

  const sourceWidth = image.getWidth();
  const sourceHeight = image.getHeight();
  const bboxRaw = image.getBoundingBox();
  const bbox: [number, number, number, number] =
    Array.isArray(bboxRaw) && bboxRaw.length === 4 && bboxRaw.every((v) => Number.isFinite(v))
      ? [bboxRaw[0]!, bboxRaw[1]!, bboxRaw[2]!, bboxRaw[3]!]
      : [0, 0, 1, 1];
  const nd = image.getGDALNoData();
  const noDataValue = typeof nd === 'number' && Number.isFinite(nd) ? nd : Number.NaN;

  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const data = new Float32Array(width * height);
  data.fill(Number.NaN);

  const tileH = Math.max(1, Math.floor(image.getTileHeight() || sourceHeight));
  const checkTimeout = () => {
    if (Date.now() - started > timeoutMs) throw new OverviewTimeoutError();
  };

  const sampleColumns = (src: ArrayLike<number>, rowOffset: number, dstRow: number) => {
    const base = rowOffset * sourceWidth;
    for (let tx = 0; tx < width; tx++) {
      const sx = Math.min(sourceWidth - 1, Math.floor((tx * sourceWidth) / width));
      data[dstRow * width + tx] = src[base + sx] as number;
    }
  };

  // 条带式（RowsPerStrip 很小，浙江省 DEM 为 1 行/条带）：
  // 只读取总览需要的目标行，并按批并发，避免序列化异步读取的固定开销把总览拖到超时。
  const isStripLike = tileH <= 8;
  if (isStripLike) {
    const jobs: Array<{ ty: number; sy: number }> = [];
    for (let ty = 0; ty < height; ty++) {
      jobs.push({
        ty,
        sy: Math.min(sourceHeight - 1, Math.floor((ty * sourceHeight) / height)),
      });
    }
    const CONCURRENCY = 8;
    for (let i = 0; i < jobs.length; i += CONCURRENCY) {
      checkTimeout();
      const chunk = jobs.slice(i, i + CONCURRENCY);
      const rows = await Promise.all(
        chunk.map((job) =>
          image.readRasters({
            window: [0, job.sy, sourceWidth, job.sy + 1],
            samples: [0],
            interleave: false,
          }),
        ),
      );
      chunk.forEach((job, k) => sampleColumns(rows[k]![0] as ArrayLike<number>, 0, job.ty));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } else {
    // 瓦片式：按瓦片行带读取，每带只解码一次；不含目标行的带直接跳过。
    const bandRows = Math.max(
      1,
      Math.min(tileH, Math.floor(BLOCK_SAMPLES / sourceWidth) || 1),
    );
    for (let sy0 = 0; sy0 < sourceHeight; sy0 += bandRows) {
      const tyStart = Math.floor((sy0 * height) / sourceHeight);
      const sy1 = Math.min(sourceHeight, sy0 + bandRows);
      const tyEnd = Math.ceil((sy1 * height) / sourceHeight);
      if (tyEnd <= tyStart) continue; // 该带没有目标行，不解码
      checkTimeout();
      const rasters = await image.readRasters({
        window: [0, sy0, sourceWidth, sy1],
        samples: [0],
        interleave: false,
      });
      const src = rasters[0] as ArrayLike<number>;
      for (let ty = tyStart; ty < tyEnd && ty < height; ty++) {
        const sy = Math.min(sourceHeight - 1, Math.floor((ty * sourceHeight) / height));
        if (sy < sy0 || sy >= sy1) continue;
        sampleColumns(src, sy - sy0, ty);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const grid: RasterGrid = {
    data,
    width,
    height,
    bbox,
    cellSize: cellSizeFrom(width, height, bbox),
    noDataValue,
    format: 'geotiff',
    name: 'overview',
  };

  return {
    grid,
    sourceWidth,
    sourceHeight,
    elapsedMs: Date.now() - started,
    sampleStep: [sourceWidth / width, sourceHeight / height],
  };
}
