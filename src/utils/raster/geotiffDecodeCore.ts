/**
 * GeoTIFF 直读核心（不依赖 georaster 的 number[][] 中间结构）
 *
 * 设计目标：
 * - 直接把像元解码为 Float32Array，避免 georaster 的 number[][] 产生的大量装箱对象；
 * - 支持按窗口（裁剪）与倍率（降采样）读取，把超大栅格的峰值内存压到可控范围；
 * - 支持 fromBlob：由调用方传入 File/Blob 时按需切片读取，不把整份文件常驻内存；
 * - 该模块不在主线程静态 import 'geotiff'：由调用方传入模块（Worker 静态引入 / 主线程动态引入），
 *   避免 geotiff 被打进首屏 chunk。
 */

export interface GeoTiffImageLike {
  getWidth(): number;
  getHeight(): number;
  getBoundingBox(): number[];
  getGDALNoData(): number | null;
  getGeoKeys(): Record<string, unknown>;
  getSamplesPerPixel(): number;
  getTileWidth(): number;
  getTileHeight(): number;
  readRasters(options: {
    samples?: number[];
    window?: number[];
    interleave?: boolean;
    width?: number;
    height?: number;
    resampleMethod?: string;
    signal?: AbortSignal;
  }): Promise<ArrayLike<number>[]>;
  /** 原始 IFD（含 GeoAsciiParams 等不在 getGeoKeys 结果里的标签） */
  getFileDirectory?(): Record<string, unknown>;
}

export interface GeoTiffLike {
  getImage(): Promise<GeoTiffImageLike>;
}

export interface GeoTiffModuleLike {
  fromArrayBuffer(buffer: ArrayBuffer): Promise<GeoTiffLike>;
  /** geotiff 2.x 提供；缺省时回退整文件读取 */
  fromBlob?(blob: Blob | File): Promise<GeoTiffLike>;
}

export type DownsampleMethod = 'nearest' | 'average';

/** 源栅格中的像元窗口 [x0, y0, x1, y1]，右上开区间 */
export type PixelWindow = [number, number, number, number];

export interface DecodeOptions {
  /** 降采样倍率：1 = 原始分辨率；2/4/8 = 每 n×n 个源像元合成 1 个目标像元 */
  factor?: number;
  /** 聚合方式：类别栅格用 nearest，连续场用 average */
  method?: DownsampleMethod;
  /** 只读取该像元窗口（用于裁剪导入）；缺省为整幅 */
  window?: PixelWindow;
  /** 显示/分析网格最长边预算；超过时自动提高倍率（2 的幂，最多 16×） */
  maxEdge?: number;
  /** 进度回调（0~1） */
  onProgress?: (ratio: number) => void;
}

export interface DecodedRaster {
  width: number;
  height: number;
  bbox: [number, number, number, number];
  noDataValue: number | null;
  data: Float32Array;
  samplesPerPixel: number;
  /** 归一化为 inspectRasterCrs 可识别的 geoKeys（'3072' 投影 / '2048' 地理） */
  geoKeys: Record<string, unknown>;
  originalWidth: number;
  originalHeight: number;
  /** 实际读取的源像元窗口；整幅时等于 [0,0,originalWidth,originalHeight] */
  window: PixelWindow;
  factor: number;
  elapsedMs: number;
}

/** 单次读取的源像元上限（约 32 MB 的 Float32 中间量），避免分块读取本身撑爆内存 */
const BLOCK_SAMPLES = 8_000_000;

function clampFactor(factor: number | undefined): number {
  const f = Math.floor(factor ?? 1);
  if (!Number.isFinite(f) || f < 1) return 1;
  return Math.min(16, f);
}

function sanitizeWindow(
  win: PixelWindow | undefined,
  width: number,
  height: number,
): PixelWindow {
  if (!win) return [0, 0, width, height];
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(win[0])));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(win[1])));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(win[2])));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(win[3])));
  return [x0, y0, x1, y1];
}

async function openTiff(mod: GeoTiffModuleLike, source: ArrayBuffer | Blob): Promise<GeoTiffLike> {
  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    if (mod.fromBlob) return mod.fromBlob(source);
    const buffer = await source.arrayBuffer();
    return mod.fromArrayBuffer(buffer);
  }
  return mod.fromArrayBuffer(source as ArrayBuffer);
}

function windowBbox(
  bbox: [number, number, number, number],
  originalWidth: number,
  originalHeight: number,
  win: PixelWindow,
): [number, number, number, number] {
  const [minX, minY, maxX, maxY] = bbox;
  const px = (maxX - minX) / originalWidth;
  const py = (maxY - minY) / originalHeight;
  const [x0, y0, x1, y1] = win;
  return [minX + x0 * px, maxY - y1 * py, minX + x1 * px, maxY - y0 * py];
}

/**
 * 解码 GeoTIFF 为 Float32Array（可按窗口裁剪、按倍率降采样）。
 * source 可以是 ArrayBuffer（整文件已在内存）或 File/Blob（按需切片读取）。
 */
export async function decodeGeoTiffCore(
  mod: GeoTiffModuleLike,
  source: ArrayBuffer | Blob,
  opts: DecodeOptions = {},
): Promise<DecodedRaster> {
  const started = Date.now();
  const method: DownsampleMethod = opts.method ?? 'nearest';
  const onProgress = opts.onProgress;

  const tiff = await openTiff(mod, source);
  const image = await tiff.getImage();
  const originalWidth = image.getWidth();
  const originalHeight = image.getHeight();
  const samplesPerPixel = image.getSamplesPerPixel();

  const bboxRaw = image.getBoundingBox();
  if (!Array.isArray(bboxRaw) || bboxRaw.length !== 4 || bboxRaw.some((v) => !Number.isFinite(v))) {
    throw new Error('GeoTIFF 缺少有效的地理范围（ModelTiepoint/ModelPixelScale）');
  }
  const fullBbox: [number, number, number, number] = [bboxRaw[0]!, bboxRaw[1]!, bboxRaw[2]!, bboxRaw[3]!];

  const nd = image.getGDALNoData();
  const noDataValue = typeof nd === 'number' && Number.isFinite(nd) ? nd : null;

  const rawGeoKeys = image.getGeoKeys() ?? {};
  const geoKeys: Record<string, unknown> = { ...rawGeoKeys };
  // getGeoKeys() 返回的是 GeoKey 名称（ProjectedCSTypeGeoKey 等）。
  // 若该版本已直接给出数字字符串键，不要用 undefined 覆盖它。
  const projectedEpsg = rawGeoKeys.ProjectedCSTypeGeoKey ?? rawGeoKeys['3072'];
  const geographicEpsg = rawGeoKeys.GeographicTypeGeoKey ?? rawGeoKeys['2048'];
  if (projectedEpsg !== undefined) geoKeys['3072'] = projectedEpsg;
  if (geographicEpsg !== undefined) geoKeys['2048'] = geographicEpsg;
  // GeoAsciiParams 不在 getGeoKeys() 的返回值里，但可能直接存着 WKT / ESRI PE 字符串
  try {
    const fd = typeof image.getFileDirectory === 'function' ? image.getFileDirectory() : null;
    const ascii = fd?.GeoAsciiParams;
    if (typeof ascii === 'string' && ascii.length > 0 && geoKeys.GeoAsciiParams === undefined) {
      geoKeys.GeoAsciiParams = ascii;
    }
  } catch {
    /* 部分文件没有 IFD 扩展标签，忽略 */
  }

  const win = sanitizeWindow(opts.window, originalWidth, originalHeight);
  const [x0, y0, x1, y1] = win;
  const winW = x1 - x0;
  const winH = y1 - y0;

  // 倍率 = max(用户选择, 显示边长预算要求)；最多 16×
  const requested = clampFactor(opts.factor);
  const maxEdge = opts.maxEdge && opts.maxEdge > 0 ? opts.maxEdge : Infinity;
  let displayFactor = 1;
  while (Math.max(winW, winH) / displayFactor > maxEdge && displayFactor < 16) {
    displayFactor *= 2;
  }
  const factor = Math.min(16, Math.max(requested, displayFactor));

  const width = Math.max(1, Math.floor(winW / factor));
  const height = Math.max(1, Math.floor(winH / factor));
  const out = new Float32Array(width * height);

  if (factor === 1) {
    const rasters = await image.readRasters({ window: win, samples: [0], interleave: false });
    out.set(rasters[0] as unknown as ArrayLike<number>);
    onProgress?.(1);
  } else {
    const tileH = Math.max(1, Math.floor(image.getTileHeight() || winH));
    const tileW = Math.max(1, Math.floor(image.getTileWidth() || winW));
    const tileSamples = tileW * tileH;
    // 单条带/大瓦片（解码一次就是整幅）时改为一次读取 + 客户端聚合，避免重复解码
    const blockwise = tileSamples <= BLOCK_SAMPLES * 2;

    if (!blockwise) {
      const rasters = await image.readRasters({ window: win, samples: [0], interleave: false });
      const src = rasters[0] as ArrayLike<number>;
      for (let ty = 0; ty < height; ty++) {
        const syStart = ty * factor;
        for (let tx = 0; tx < width; tx++) {
          const sxStart = tx * factor;
          if (method === 'nearest') {
            out[ty * width + tx] = src[syStart * winW + sxStart] as number;
          } else {
            let sum = 0;
            let n = 0;
            for (let dy = 0; dy < factor && syStart + dy < winH; dy++) {
              const rowBase = (syStart + dy) * winW;
              for (let dx = 0; dx < factor && sxStart + dx < winW; dx++) {
                const v = src[rowBase + sxStart + dx] as number;
                if (!Number.isFinite(v)) continue;
                if (noDataValue !== null && v === noDataValue) continue;
                sum += v;
                n += 1;
              }
            }
            out[ty * width + tx] = n > 0 ? sum / n : Number.NaN;
          }
        }
      }
      onProgress?.(1);
    } else {
      // 源行块按 tile 高度对齐，并保证是 factor 的整数倍（目标行不会跨块）
      const approx = Math.max(1, Math.ceil(BLOCK_SAMPLES / winW));
      const aligned = Math.max(tileH, Math.ceil(approx / tileH) * tileH);
      const srcRows = Math.max(factor, Math.ceil(aligned / factor) * factor);

      for (let sy0 = y0; sy0 < y1; sy0 += srcRows) {
        const sy1 = Math.min(y1, sy0 + srcRows);
        const rasters = await image.readRasters({
          window: [x0, sy0, x1, sy1],
          samples: [0],
          interleave: false,
        });
        const src = rasters[0] as ArrayLike<number>;
        const srcH = sy1 - sy0;
        const tyStart = Math.floor((sy0 - y0) / factor);
        const tyEnd = Math.ceil((sy1 - y0) / factor);
        for (let ty = tyStart; ty < tyEnd && ty < height; ty++) {
          const absSy = y0 + ty * factor;
          if (absSy < sy0 || absSy >= sy1) continue;
          for (let tx = 0; tx < width; tx++) {
            const absSx = x0 + tx * factor;
            if (method === 'nearest') {
              out[ty * width + tx] = src[(absSy - sy0) * winW + (absSx - x0)] as number;
            } else {
              let sum = 0;
              let n = 0;
              for (let dy = 0; dy < factor && absSy + dy < sy1; dy++) {
                const rowBase = (absSy - sy0 + dy) * winW;
                for (let dx = 0; dx < factor && absSx + dx < x1; dx++) {
                  const v = src[rowBase + absSx + dx - x0] as number;
                  if (!Number.isFinite(v)) continue;
                  if (noDataValue !== null && v === noDataValue) continue;
                  sum += v;
                  n += 1;
                }
              }
              out[ty * width + tx] = n > 0 ? sum / n : Number.NaN;
            }
          }
        }
        onProgress?.(Math.min(1, (sy1 - y0) / winH));
        // 让出事件循环，保证 Worker 进度消息能及时发出
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  return {
    width,
    height,
    bbox: windowBbox(fullBbox, originalWidth, originalHeight, win),
    noDataValue,
    data: out,
    samplesPerPixel,
    geoKeys,
    originalWidth,
    originalHeight,
    window: win,
    factor,
    elapsedMs: Date.now() - started,
  };
}
