/**
 * 栅格导入预检与导入预算。
 *
 * 关键变更（2026-11-23）：
 * - 预检改用 geotiff.fromBlob，只按 IFD 需要切片读取文件头，不再先 file.arrayBuffer()
 *   把整份文件读进内存；因此"是否允许导入"的判断发生在任何整文件读取之前。
 * - 判定改为「文件体积 + 像元预算」双条件：文件体积只挡明显异常/无法按需读取的格式，
 *   真正限制量级的是按 rasterProbe 每像元字节估算的峰值内存与显示网格边长预算。
 * - 阈值集中在 RASTER_IMPORT_LIMITS，可通过 localStorage 键
 *   `minigis.rasterImportLimits`（JSON）覆盖，便于现场调参而不改代码。
 */
import type { RasterImportMeta } from '../../types/raster';

export interface RasterProbe {
  width: number;
  height: number;
  samplesPerPixel: number;
  noDataValue: number | null;
  bbox: [number, number, number, number] | null;
  /** GeoTIFF GeoKey（含 3072 / 2048 / GeoAsciiParams 等），供导入前判断 CRS */
  geoKeys?: Record<string, unknown> | null;
  /** 文件里可能携带的 WKT / ESRI PE 字符串 */
  wkt?: string | null;
}

export interface RasterImportLimits {
  /** 可按需切片读取的 GeoTIFF 单文件体积上限（MB） */
  maxTiffFileSizeMB: number;
  /** 必须整文件读入的栅格格式（asc/hgt/img/grd/dem）单文件体积上限（MB） */
  maxLegacyFileSizeMB: number;
  /** 解码后像元预算：按每像元字节估算的峰值内存上限（字节） */
  maxEstimatedBytes: number;
  /** 显示/分析网格最长边预算（像元） */
  maxDisplayEdge: number;
  /** 降采样对话框提供的倍率 */
  downsampleFactors: number[];
}

export interface RasterImportPlan extends RasterProbe {
  pixels: number;
  /** 原始分辨率下的峰值内存估计（字节） */
  estimatedBytes: number;
  /** 建议降采样倍率（1 表示原始分辨率） */
  recommendedFactor: number;
  /** 满足像元预算所需的最小倍率（2 的幂） */
  minFactorForBudget: number;
  /** 满足显示边长预算所需的最小倍率（2 的幂） */
  minFactorForDisplay: number;
  /** 同时满足两项预算所需的最小倍率（2 的幂） */
  requiredFactor: number;
  /** 按 requiredFactor 降采样后的估算内存（字节） */
  estimatedBytesAfterRequired: number;
  /** 对话框可选的降采样倍率 */
  downsampleFactors: number[];
  /** 体积超限时给出的 GDAL 处理建议 */
  gdalHint: string;
  /** 所需倍率超出对话框上限时的拒绝说明（含估算值、建议倍数、GDAL 命令） */
  rejectMessage: string;
}

/** 每像元内存估算：DEM 需要 number[][] 行矩阵，比纯栅格更贵 */
const BYTES_PER_PIXEL_DEM = 20;
const BYTES_PER_PIXEL_RASTER = 8;

/**
 * 默认导入阈值。
 * - maxTiffFileSizeMB 提高到 2048 MB：GeoTIFF 走 fromBlob 按需切片 + 分带读取，
 *   文件体积不再等于内存占用；该值主要防止误选超大文件。
 * - maxLegacyFileSizeMB 保持 150 MB：asc/hgt/img/grd/dem 仍整文件读入。
 * - maxEstimatedBytes 提高到 512 MB：配合 4096 边长显示预算，解码网格约 16 MP。
 */
export const DEFAULT_RASTER_IMPORT_LIMITS: RasterImportLimits = {
  maxTiffFileSizeMB: 2048,
  maxLegacyFileSizeMB: 150,
  maxEstimatedBytes: 512 * 1024 * 1024,
  maxDisplayEdge: 4096,
  downsampleFactors: [1, 2, 4, 8],
};

/** localStorage 覆盖键；值形如 {"maxEstimatedBytes":1073741824,"maxDisplayEdge":8192} */
export const RASTER_IMPORT_LIMITS_STORAGE_KEY = 'minigis.rasterImportLimits';

/** 兼容旧引用：内存预警阈值 */
export const RASTER_MEMORY_WARN_BYTES = DEFAULT_RASTER_IMPORT_LIMITS.maxEstimatedBytes;

/** 兼容旧引用：默认降采样倍率 */
export const DOWNSAMPLE_FACTORS = DEFAULT_RASTER_IMPORT_LIMITS.downsampleFactors;

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 读取导入阈值（localStorage 覆盖 + 默认值），每次调用都重新读取，便于现场调参后立即生效 */
export function getRasterImportLimits(): RasterImportLimits {
  const defaults = DEFAULT_RASTER_IMPORT_LIMITS;
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(RASTER_IMPORT_LIMITS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<RasterImportLimits>;
    const factors = Array.isArray(parsed.downsampleFactors)
      ? parsed.downsampleFactors
          .map((v) => Math.floor(Number(v)))
          .filter((v) => Number.isFinite(v) && v >= 1)
      : [];
    return {
      maxTiffFileSizeMB: positiveNumber(parsed.maxTiffFileSizeMB, defaults.maxTiffFileSizeMB),
      maxLegacyFileSizeMB: positiveNumber(parsed.maxLegacyFileSizeMB, defaults.maxLegacyFileSizeMB),
      maxEstimatedBytes: positiveNumber(parsed.maxEstimatedBytes, defaults.maxEstimatedBytes),
      maxDisplayEdge: positiveNumber(parsed.maxDisplayEdge, defaults.maxDisplayEdge),
      downsampleFactors: factors.length > 0 ? factors : defaults.downsampleFactors,
    };
  } catch {
    return defaults;
  }
}

/**
 * 只解析 TIFF 头/IFD，不解码像元。
 * 使用 fromBlob 按需切片读取（BlobSource 只读取头部需要的那一段），
 * 不会因为预检而把整份文件读进内存。
 */
export async function probeGeoTiff(file: File): Promise<RasterProbe | null> {
  try {
    const mod = await import('geotiff');
    const tiff = await mod.fromBlob(file);
    const image = await tiff.getImage();
    const width = image.getWidth();
    const height = image.getHeight();
    const bboxRaw = image.getBoundingBox();
    const bbox =
      Array.isArray(bboxRaw) && bboxRaw.length === 4 && bboxRaw.every((v) => Number.isFinite(v))
        ? ([bboxRaw[0], bboxRaw[1], bboxRaw[2], bboxRaw[3]] as [number, number, number, number])
        : null;
    const nd = image.getGDALNoData();
    let geoKeys: Record<string, unknown> | null = null;
    let wkt: string | null = null;
    try {
      geoKeys = (image.getGeoKeys() ?? null) as Record<string, unknown> | null;
      if (geoKeys) {
        for (const key of ['GeoAsciiParams', 'PCSCitationGeoKey', 'GTCitationGeoKey', 'GeogCitationGeoKey', 'CitationGeoKey']) {
          const v = geoKeys[key];
          if (typeof v === 'string' && /PROJCS|GEOGCS|PROJCRS|GEOGCRS|ESRI/i.test(v) && v.length > 40) {
            wkt = v;
            break;
          }
        }
      }
      if (!wkt) {
        const fd = (image as unknown as { getFileDirectory?: () => Record<string, unknown> })
          .getFileDirectory?.();
        const ascii = fd?.GeoAsciiParams;
        if (typeof ascii === 'string' && /PROJCS|GEOGCS|PROJCRS|GEOGCRS|ESRI/i.test(ascii) && ascii.length > 40) {
          wkt = ascii;
        }
      }
    } catch {
      /* 部分文件没有 GeoKey，忽略 */
    }
    return {
      width,
      height,
      samplesPerPixel: image.getSamplesPerPixel(),
      noDataValue: typeof nd === 'number' && Number.isFinite(nd) ? nd : null,
      bbox,
      geoKeys,
      wkt,
    };
  } catch {
    return null;
  }
}

/** 最小的 2 的幂倍率，使缩减后的值不超过预算 */
function powerOfTwoFactorFor(value: number, budget: number): number {
  let f = 1;
  while (value / (f * f) > budget && f < 1024) f *= 2;
  return f;
}

/** 最小的 2 的幂倍率，使最长边不超过预算 */
function powerOfTwoFactorForEdge(width: number, height: number, maxEdge: number): number {
  const edge = Math.max(width, height);
  let f = 1;
  while (edge / f > maxEdge && f < 1024) f *= 2;
  return f;
}

function buildGdalHint(
  bbox: [number, number, number, number] | null,
  requiredFactor: number,
): string {
  const pct = Math.max(1, Math.round(100 / requiredFactor));
  const clip = bbox
    ? `gdalwarp -te ${bbox.map((v) => v.toFixed(4)).join(' ')} input.tif clipped.tif`
    : 'gdalwarp -te <minLng> <minLat> <maxLng> <maxLat> input.tif clipped.tif';
  return `${clip}\n或降分辨率：gdal_translate -outsize ${pct}% ${pct}% -r average input.tif resampled.tif`;
}

/**
 * 根据预检结果给出内存估计与所需倍率。
 * @param kind dem 走 DEM 渲染链路（行列矩阵），raster 走纯栅格链路
 */
export function planRasterImport(
  probe: RasterProbe,
  kind: 'dem' | 'raster',
  limits: RasterImportLimits = getRasterImportLimits(),
): RasterImportPlan {
  const pixels = probe.width * probe.height;
  const perPixel = kind === 'dem' ? BYTES_PER_PIXEL_DEM : BYTES_PER_PIXEL_RASTER;
  const estimatedBytes = pixels * perPixel;

  const minFactorForBudget = powerOfTwoFactorFor(estimatedBytes, limits.maxEstimatedBytes);
  const minFactorForDisplay = powerOfTwoFactorForEdge(probe.width, probe.height, limits.maxDisplayEdge);
  const requiredFactor = Math.max(minFactorForBudget, minFactorForDisplay);
  const estimatedBytesAfterRequired = estimatedBytes / (requiredFactor * requiredFactor);
  const gdalHint = buildGdalHint(probe.bbox, requiredFactor);

  const maxSupportedFactor = Math.max(...limits.downsampleFactors);
  const rejectMessage =
    `该文件超出当前栅格导入预算：\n` +
    `- 原始 ${probe.width}×${probe.height} 像元（${(pixels / 1e6).toFixed(1)} MP），` +
    `按每像元 ${perPixel} B 估算峰值约 ${formatBytes(estimatedBytes)}\n` +
    `- 当前像元预算 ${formatBytes(limits.maxEstimatedBytes)}，显示网格最长边预算 ${limits.maxDisplayEdge}\n` +
    `- 需至少降采样 ${requiredFactor}× 才能进入预算，但导入对话框最多支持 ${maxSupportedFactor}×\n\n` +
    `建议先处理数据：\n${gdalHint}\n\n` +
    `也可在浏览器控制台调整阈值后重试：\n` +
    `localStorage.setItem('${RASTER_IMPORT_LIMITS_STORAGE_KEY}', JSON.stringify({ maxEstimatedBytes: ${Math.ceil(estimatedBytes / 1024 / 1024) * 1024 * 1024}, maxDisplayEdge: ${Math.max(probe.width, probe.height)} }))`;

  return {
    ...probe,
    pixels,
    estimatedBytes,
    recommendedFactor: requiredFactor,
    minFactorForBudget,
    minFactorForDisplay,
    requiredFactor,
    estimatedBytesAfterRequired,
    downsampleFactors: limits.downsampleFactors,
    gdalHint,
    rejectMessage,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * 分析入口的分辨率说明：只有真正降采样导入时才返回文案。
 * 分析模块应把这段文案显示在结果旁，避免让用户误以为仍是原始像元精度。
 */
export function describeImportResolution(
  meta: RasterImportMeta | undefined,
  width: number,
  height: number,
): string | null {
  if (!meta || meta.factor <= 1) return null;
  return (
    `已按 1/${meta.factor} 降采样导入：原始 ${meta.originalWidth}×${meta.originalHeight} → ` +
    `当前分析网格 ${width}×${height}。坡度、分区统计、重分类等均基于当前网格计算，` +
    `细节精度低于原始分辨率。`
  );
}
