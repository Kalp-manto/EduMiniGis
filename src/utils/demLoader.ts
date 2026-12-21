/**
 * DEM (数字高程模型) 加载器
 * 支持以下格式：
 * - GeoTIFF DEM (.tif/.tiff)
 * - ESRI ASCII Grid (.asc/.grd)
 * - SRTM HGT (.hgt)
 * - XYZ 文本格式 (.xyz)
 */
import type { DEMData } from '../types';
import { inspectRasterCrs } from './raster/rasterCrs';
import { decodeGeoTiff, gridFromDecoded } from './raster/geotiffDecode';
import { warpRaster, rasterFromDEM, demFromRaster, demFromGrid } from './spatial/rasterWarp';

/** DEM 导入选项：大栅格可降采样，解析进度可回调 */
export interface DEMImportOptions {
  downsample?: number;
  onProgress?: (ratio: number) => void;
  /** 手动指定的源坐标系（ASC / XYZ 等无 CRS 文件使用） */
  sourceCrs?: string | null;
}

export interface DEMLoadResult {
  success: boolean;
  demData?: DEMData;
  error?: string;
  /** 非致命提示（CRS 未在文件中声明但已按范围推断为 4326） */
  warning?: string;
  /** 识别到的源坐标系（导入前），未识别时缺省 */
  sourceCrs?: string;
  /** 位置是否可信；手动指定源坐标系时为 false */
  crsVerified?: boolean;
}

/**
 * 把无 CRS 定义的 DEM（ASC / XYZ）按用户指定的源坐标系 warp 到 EPSG:4326。
 * 返回 demData 时带 crsVerified:false —— 核对位置前不参与坡度/面积等米制分析。
 */
function warpDemToWgs84(
  dem: DEMData,
  sourceCrs: string,
  format: DEMData['format'],
  method: 'nearest' | 'bilinear',
): DEMLoadResult {
  try {
    const warped = warpRaster(rasterFromDEM(dem), { from: sourceCrs, to: 'EPSG:4326', method });
    const out = demFromRaster(warped.grid, dem);
    return {
      success: true,
      demData: { ...out, format, projection: 'EPSG:4326', crsVerified: false },
      warning:
        `已按手动指定的源坐标系 ${sourceCrs} warp 到 EPSG:4326：` +
        `像元 ${warped.stats.sourceCell[0].toPrecision(4)}×${warped.stats.sourceCell[1].toPrecision(4)} m → ` +
        `${warped.stats.targetCell[0].toPrecision(4)}×${warped.stats.targetCell[1].toPrecision(4)}°，` +
        `行列 ${dem.width}×${dem.height} → ${out.width}×${out.height}。` +
        '位置未经核对：请先在地图上确认范围，再启用坡度/面积等空间量算。',
      sourceCrs,
      crsVerified: false,
    };
  } catch (e) {
    return {
      success: false,
      error:
        `按源坐标系 ${sourceCrs} 转换失败：${(e as Error).message}。` +
        '请确认该坐标系是否与文件坐标匹配，或先用 QGIS/GDAL 转换。',
    };
  }
}

/**
 * 计算 DEM 高程数据的统计信息
 */
function computeStats(elevations: number[][], noDataValue: number): {
  min: number;
  max: number;
  mean: number;
  range: number;
  validCount: number;
} {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  
  for (let i = 0; i < elevations.length; i++) {
    const row = elevations[i];
    for (let j = 0; j < row.length; j++) {
      const v = row[j];
      // 跳过无效值
      if (v === noDataValue || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      count++;
    }
  }
  
  if (count === 0) {
    return { min: 0, max: 0, mean: 0, range: 0, validCount: 0 };
  }
  
  return {
    min,
    max,
    mean: sum / count,
    range: max - min,
    validCount: count,
  };
}

/**
 * 加载 ESRI ASCII Grid 格式 DEM
 * 文件结构：
 * ncols         <int>
 * nrows         <int>
 * xllcorner     <float>
 * yllcorner     <float>
 * cellsize      <float>
 * NODATA_value  <float>
 * <数据行 1>
 * <数据行 2>
 * ...
 */
export async function loadDEMFromASC(file: File, options?: DEMImportOptions): Promise<DEMLoadResult> {
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/);
    
    let ncols = 0;
    let nrows = 0;
    let xllcorner = 0;
    let yllcorner = 0;
    let xllcenter: number | null = null;
    let yllcenter: number | null = null;
    let cellsize = 0;
    let cellsizeX = 0;
    let cellsizeY = 0;
    let noDataValue = -9999;
    let headerEndLine = 0;
    
    // 解析头信息（前若干行）
    for (let i = 0; i < Math.min(lines.length, 10); i++) {
      const line = lines[i].trim();
      if (!line) continue;
      
      const parts = line.split(/\s+/);
      const key = parts[0].toLowerCase();
      const value = parseFloat(parts[1]);
      
      if (key === 'ncols') ncols = Math.floor(value);
      else if (key === 'nrows') nrows = Math.floor(value);
      else if (key === 'xllcorner') xllcorner = value;
      else if (key === 'yllcorner') yllcorner = value;
      else if (key === 'xllcenter') xllcenter = value;
      else if (key === 'yllcenter') yllcenter = value;
      else if (key === 'cellsize') cellsize = value;
      else if (key === 'dx') cellsizeX = value;
      else if (key === 'dy') cellsizeY = value;
      else if (key === 'nodata_value' || key === 'nodatavalue') noDataValue = value;
      else {
        // 第一行非头信息，记录数据起始位置
        headerEndLine = i;
        break;
      }
    }
    
    if (ncols === 0 || nrows === 0) {
      return { success: false, error: 'ASC 文件头信息缺失：ncols 或 nrows' };
    }
    
    // 处理 cellsize
    if (cellsize === 0) {
      cellsize = cellsizeX || cellsizeY;
    }
    if (cellsize === 0) {
      return { success: false, error: 'ASC 文件头信息缺失：cellsize' };
    }
    if (cellsizeX === 0) cellsizeX = cellsize;
    if (cellsizeY === 0) cellsizeY = cellsize;
    
    // 处理 center 形式坐标
    if (xllcenter !== null) xllcorner = xllcenter - cellsizeX / 2;
    if (yllcenter !== null) yllcorner = yllcenter - cellsizeY / 2;
    
    // 解析高程数据
    const elevations: number[][] = [];
    let currentRowIdx = 0;
    let buffer: number[] = [];
    
    for (let i = headerEndLine; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      
      const values = line.split(/\s+/).map(parseFloat);
      
      for (const v of values) {
        if (Number.isNaN(v)) continue;
        buffer.push(v);
        
        if (buffer.length === ncols) {
          elevations.push(buffer);
          buffer = [];
          currentRowIdx++;
          if (currentRowIdx >= nrows) break;
        }
      }
      
      if (currentRowIdx >= nrows) break;
    }
    
    if (elevations.length === 0) {
      return { success: false, error: 'ASC 文件中未找到高程数据' };
    }
    
    // 数据矩阵从北到南排列（与 ASCII Grid 一致）
    const bbox: [number, number, number, number] = [
      xllcorner,
      yllcorner,
      xllcorner + ncols * cellsizeX,
      yllcorner + nrows * cellsizeY,
    ];

    const stats = computeStats(elevations, noDataValue);
    const sourceDem: DEMData = {
      elevations,
      width: ncols,
      height: nrows,
      bbox,
      cellSize: { x: cellsizeX, y: cellsizeY },
      noDataValue,
      stats,
      format: 'asc',
      projection: 'EPSG:4326',
    };

    // ASC 文件头不携带 EPSG：坐标/像元尺寸像米制时，
    // 若用户手动指定了源坐标系 → 转换后放行（标记未核对）；否则拒绝，避免“把米当度”静默出错
    const looksProjected =
      cellsizeX >= 1 || cellsizeY >= 1 ||
      Math.abs(bbox[0]) > 180 || Math.abs(bbox[2]) > 180 ||
      Math.abs(bbox[1]) > 90 || Math.abs(bbox[3]) > 90;
    if (looksProjected) {
      if (options?.sourceCrs) {
        return warpDemToWgs84(sourceDem, options.sourceCrs, 'asc', 'bilinear');
      }
      return {
        success: false,
        error:
          `ASC 头坐标或像元尺寸疑似投影坐标（米）：bbox [${bbox.map((v) => v.toFixed(2)).join(', ')}]，` +
          `cellsize ${cellsizeX}×${cellsizeY}。ASC 不携带 EPSG 定义，无法自动识别。` +
          '可在导入面板「源坐标系」中手动指定（如 CGCS2000 3°带、Xian80、UTM），' +
          '或先用 GIS 工具转换为 WGS84。',
      };
    }

    return {
      success: true,
      demData: sourceDem,
      crsVerified: true,
    };
  } catch (e) {
    return { success: false, error: `ASC 文件解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 SRTM HGT 格式 DEM
 * HGT 是大端字节序的 16 位有符号整数
 * 文件名格式：N40E116.hgt（北纬40度、东经116度的 1°×1° 块）
 * SRTM1: 3601×3601, SRTM3: 1201×1201
 */
export async function loadDEMFromHGT(file: File): Promise<DEMLoadResult> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const byteLength = arrayBuffer.byteLength;
    
    // 推断分辨率
    let size = 0;
    if (byteLength === 3601 * 3601 * 2) size = 3601; // SRTM 1 弧秒
    else if (byteLength === 1201 * 1201 * 2) size = 1201; // SRTM 3 弧秒
    else {
      // 其他可能尺寸：开方
      const approx = Math.sqrt(byteLength / 2);
      if (Math.abs(approx - Math.round(approx)) < 0.01) {
        size = Math.round(approx);
      } else {
        return {
          success: false,
          error: `HGT 文件大小异常 (${byteLength} 字节)，无法识别分辨率`,
        };
      }
    }
    
    // 从文件名解析地理位置
    const filename = file.name;
    const match = filename.match(/([NS])(\d{1,2})([EW])(\d{1,3})/i);
    let south = 0;
    let west = 0;
    if (match) {
      const latSign = match[1].toUpperCase() === 'N' ? 1 : -1;
      const lonSign = match[3].toUpperCase() === 'E' ? 1 : -1;
      south = latSign * parseInt(match[2]);
      west = lonSign * parseInt(match[4]);
    }
    
    const bbox: [number, number, number, number] = [west, south, west + 1, south + 1];
    const cellSize = 1 / (size - 1);
    
    // 读取 16 位大端有符号整数
    const dv = new DataView(arrayBuffer);
    const noDataValue = -32768;
    const elevations: number[][] = [];
    
    for (let row = 0; row < size; row++) {
      const rowData: number[] = new Array(size);
      for (let col = 0; col < size; col++) {
        const offset = (row * size + col) * 2;
        rowData[col] = dv.getInt16(offset, false); // 大端字节序
      }
      elevations.push(rowData);
    }
    
    const stats = computeStats(elevations, noDataValue);
    
    return {
      success: true,
      demData: {
        elevations,
        width: size,
        height: size,
        bbox,
        cellSize: { x: cellSize, y: cellSize },
        noDataValue,
        stats,
        format: 'hgt',
        projection: 'EPSG:4326',
      },
    };
  } catch (e) {
    return { success: false, error: `HGT 文件解析失败: ${(e as Error).message}` };
  }
}

/**
 * 加载 XYZ 文本格式 DEM
 * 每行：x y z（空格或制表符或逗号分隔）
 * 自动构建规则网格
 */
export async function loadDEMFromXYZ(file: File, options?: DEMImportOptions): Promise<DEMLoadResult> {
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/);
    
    const points: { x: number; y: number; z: number }[] = [];
    const xSet = new Set<number>();
    const ySet = new Set<number>();
    
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      
      const parts = trimmed.split(/[\s,;]+/).map(parseFloat);
      if (parts.length < 3 || parts.some(isNaN)) continue;
      
      const [x, y, z] = parts;
      points.push({ x, y, z });
      xSet.add(x);
      ySet.add(y);
    }
    
    if (points.length === 0) {
      return { success: false, error: 'XYZ 文件中未找到有效数据点' };
    }
    
    // 构建规则网格
    const xs = Array.from(xSet).sort((a, b) => a - b);
    const ys = Array.from(ySet).sort((a, b) => b - a); // 从北到南
    const ncols = xs.length;
    const nrows = ys.length;
    
    if (ncols * nrows !== points.length) {
      // 非规则网格，使用最简单的最近邻插值生成网格
      console.warn('[DEM] XYZ 数据非规则网格，可能存在数据缺失');
    }
    
    const cellsizeX = ncols > 1 ? (xs[ncols - 1] - xs[0]) / (ncols - 1) : 1;
    const cellsizeY = nrows > 1 ? (ys[0] - ys[nrows - 1]) / (nrows - 1) : 1;
    
    const noDataValue = -9999;
    const elevations: number[][] = [];
    
    // 构建索引快速查找
    const xIdx = new Map<number, number>();
    const yIdx = new Map<number, number>();
    xs.forEach((v, i) => xIdx.set(v, i));
    ys.forEach((v, i) => yIdx.set(v, i));
    
    // 初始化为 NoData
    for (let i = 0; i < nrows; i++) {
      elevations.push(new Array(ncols).fill(noDataValue));
    }
    
    // 填充
    for (const p of points) {
      const ci = xIdx.get(p.x);
      const ri = yIdx.get(p.y);
      if (ci !== undefined && ri !== undefined) {
        elevations[ri][ci] = p.z;
      }
    }
    
    const bbox: [number, number, number, number] = [
      xs[0],
      ys[nrows - 1],
      xs[ncols - 1],
      ys[0],
    ];

    const stats = computeStats(elevations, noDataValue);
    const sourceDem: DEMData = {
      elevations,
      width: ncols,
      height: nrows,
      bbox,
      cellSize: { x: cellsizeX, y: cellsizeY },
      noDataValue,
      stats,
      format: 'xyz',
      projection: 'EPSG:4326',
    };

    // XYZ 无 CRS 定义：坐标超出经纬度范围时，
    // 用户手动指定了源坐标系 → 转换后放行（标记未核对）；否则拒绝，避免“把米当度”
    if (
      Math.abs(bbox[0]) > 180 || Math.abs(bbox[2]) > 180 ||
      Math.abs(bbox[1]) > 90 || Math.abs(bbox[3]) > 90
    ) {
      if (options?.sourceCrs) {
        return warpDemToWgs84(sourceDem, options.sourceCrs, 'xyz', 'bilinear');
      }
      return {
        success: false,
        error:
          `XYZ 坐标疑似投影坐标（米）：x ${bbox[0]}~${bbox[2]}，y ${bbox[1]}~${bbox[3]}。` +
          'XYZ 不携带 CRS 定义，可在导入面板「源坐标系」中手动指定，或先转换为 WGS84 经纬度。',
      };
    }

    return {
      success: true,
      demData: sourceDem,
      crsVerified: true,
    };
  } catch (e) {
    return { success: false, error: `XYZ 文件解析失败: ${(e as Error).message}` };
  }
}

/**
 * 从 GeoTIFF 加载 DEM 数据
 *
 * 新链路：Worker 直读为 Float32Array（可选降采样），不再生成 georaster 的 number[][]，
 * 主线程只在最后组装 DEMData 需要的高程行矩阵。失败时回退原 georaster 解析。
 */
export async function loadDEMFromGeoTIFF(
  file: File,
  options?: DEMImportOptions,
): Promise<DEMLoadResult> {
  try {
    const decoded = await decodeGeoTiff(file, {
      factor: options?.downsample,
      method: 'average',
      onProgress: options?.onProgress,
    });
    if (decoded.samplesPerPixel > 1) {
      return {
        success: false,
        error: `GeoTIFF DEM 需要单波段数据，当前文件为 ${decoded.samplesPerPixel} 波段。请按普通栅格导入，或先拆分波段。`,
      };
    }
    const { grid, crsEpsg, crsCode, verified, warning } = gridFromDecoded(decoded, {
      warpMethod: 'bilinear',
      name: file.name,
      manualCrs: options?.sourceCrs,
    });
    const dem = demFromGrid(grid);
    // 行矩阵已生成，释放扁平数组引用（大栅格可省 4 B/px）
    grid.data = new Float32Array(0);
    return {
      success: true,
      demData: { ...dem, format: 'geotiff', projection: 'EPSG:4326', crsVerified: verified },
      warning,
      sourceCrs: crsCode ?? (crsEpsg ? `EPSG:${crsEpsg}` : undefined),
      crsVerified: verified,
    };
  } catch {
    return loadDEMFromGeoTIFFLegacy(file, options);
  }
}

/**
 * 原 georaster 解析链路（保留作为回退）：
 * 用于新链路无法处理的特殊编码（压缩/瓦片异常）文件。
 */
async function loadDEMFromGeoTIFFLegacy(file: File, options?: DEMImportOptions): Promise<DEMLoadResult> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    
    // 动态导入 georaster
    // @ts-expect-error - georaster has no types
    const georasterModule = await import('georaster');
    const parse = (georasterModule as { default?: (b: ArrayBuffer) => Promise<unknown> }).default
      || (georasterModule as { parse?: (b: ArrayBuffer) => Promise<unknown> }).parse
      || (georasterModule as unknown as (b: ArrayBuffer) => Promise<unknown>);
    
    const georaster = await (parse as (b: ArrayBuffer) => Promise<{
      width: number;
      height: number;
      values: number[][][];
      noDataValue: number;
      pixelWidth: number;
      pixelHeight: number;
      xmin: number;
      ymin: number;
      xmax: number;
      ymax: number;
      projection?: unknown;
      epsg?: unknown;
      spatialReference?: unknown;
      geoKeys?: Record<string, unknown>;
    }>)(arrayBuffer);
    
    if (!georaster || !georaster.values || !georaster.values[0]) {
      return { success: false, error: 'GeoTIFF 文件中未找到高程数据' };
    }
    
    // 取第一个波段作为高程数据
    const elevations = georaster.values[0];
    const noDataValue = georaster.noDataValue ?? -9999;
    
    const bbox: [number, number, number, number] = [
      georaster.xmin,
      georaster.ymin,
      georaster.xmax,
      georaster.ymax,
    ];

    // CRS 明确化，不允许把投影坐标静默当经纬度；非 4326 时自动 warp 到 WGS84
    const crs = inspectRasterCrs(georaster, bbox, { manualCrs: options?.sourceCrs });
    if (crs.error) {
      return { success: false, error: [crs.error, ...(crs.hints ?? [])].filter(Boolean).join('\n') };
    }
    const verified = crs.verified;

    let finalData = elevations;
    let finalWidth = georaster.width;
    let finalHeight = georaster.height;
    let finalBbox = bbox;
    let finalCell = { x: georaster.pixelWidth, y: georaster.pixelHeight };
    let stats = computeStats(elevations, noDataValue);
    let warning = crs.warning;

    if (crs.code && crs.code !== 'EPSG:4326') {
      const source: DEMData = {
        elevations,
        width: georaster.width,
        height: georaster.height,
        bbox,
        cellSize: finalCell,
        noDataValue,
        stats,
        format: 'geotiff',
      };
      const warped = warpRaster(rasterFromDEM(source), {
        from: crs.code,
        to: 'EPSG:4326',
        method: 'bilinear',
      });
      const out = demFromRaster(warped.grid, source);
      finalData = out.elevations;
      finalWidth = out.width;
      finalHeight = out.height;
      finalBbox = out.bbox;
      finalCell = out.cellSize;
      stats = out.stats;
      warning = [
        crs.warning,
        `已从 ${crs.code} 自动 warp 到 EPSG:4326：` +
          `像元 ${warped.stats.sourceCell[0].toPrecision(4)}×${warped.stats.sourceCell[1].toPrecision(4)} m → ` +
          `${warped.stats.targetCell[0].toPrecision(4)}×${warped.stats.targetCell[1].toPrecision(4)}°，` +
          `行列 ${georaster.width}×${georaster.height} → ${finalWidth}×${finalHeight}，耗时 ${Math.round(warped.stats.elapsed)} ms。`,
      ]
        .filter(Boolean)
        .join(' ');
    }

    return {
      success: true,
      demData: {
        elevations: finalData,
        width: finalWidth,
        height: finalHeight,
        bbox: finalBbox,
        cellSize: finalCell,
        noDataValue,
        stats,
        format: 'geotiff',
        projection: 'EPSG:4326',
        crsVerified: verified,
      },
      warning,
      sourceCrs: crs.code ?? undefined,
      crsVerified: verified,
    };
  } catch (e) {
    return { success: false, error: `GeoTIFF DEM 解析失败: ${(e as Error).message}` };
  }
}

/**
 * 解析 ERDAS IMG (HFA) 格式 DEM
 * HFA (Hierarchical File Architecture) 是 ERDAS IMAGINE 的二进制栅格格式
 * 包括 ASTGTM (ASTER GDEM) 数据，文件名形如 ASTGTM_N31E120_dem.img
 *
 * 该格式结构复杂，但典型 ASTGTM/SRTM IMG 数据的 raster band 为简单的
 * 16 位有符号整数（高程，单位：米），栅格通常为 3601×3601 (1°×1°，1 弧秒分辨率)
 * 或 1201×1201 (3 弧秒分辨率)。
 *
 * 这里采用简化策略：读取 HFA dictionary 末尾的栅格层数据，定位到 BinaryStream
 * 偏移；如果 dictionary 解析失败，则回退到从文件名识别区域 + 标准 ASTGTM 网格。
 */
/**
 * 加载 ERDAS IMG (HFA) 格式 DEM
 *
 * HFA (Hierarchical File Architecture) 是 ERDAS IMAGINE 的二进制格式，
 * 数据通过层级化字典对象树组织，像素数据可能：
 *  - 分块（tiled）存储
 *  - 不同数据类型（u8/u16/s16/float32）
 *  - 不同字节序
 *  - 偏移记录在 RasterDMS / Edms_VirtualBlockInfo 节点中
 *
 * 完整的 HFA 解析需要实现整个字典遍历（参考 GDAL 的 HFA 驱动 ~10000 行）。
 * 在浏览器纯 JS 环境难以稳定支持，因此采用以下策略：
 *  1. 检测 EHFA 魔术字
 *  2. 尝试启发式扫描定位连续的高程数据区
 *  3. 若多种策略都无法产生合理结果，明确报错并引导用户转换为 GeoTIFF
 */
async function loadDEMFromIMG(file: File): Promise<DEMLoadResult> {
  try {
    const buffer = await file.arrayBuffer();
    const u8 = new Uint8Array(buffer);

    // 检查 HFA 魔术字 "EHFA_HEADER_TAG"
    const magicBytes = u8.slice(0, 16);
    const magicStr = String.fromCharCode.apply(null, Array.from(magicBytes));
    const isHFA = magicStr.startsWith('EHFA_HEADER_TAG');

    if (!isHFA) {
      return {
        success: false,
        error: 'IMG 文件不是标准的 ERDAS IMG (HFA) 格式。\n\n建议处理：\n1. 使用 QGIS 打开该文件，右键图层 → 导出 → 另存为 → 选择 GeoTIFF 格式\n2. 或使用 GDAL 命令行：\n   gdal_translate -of GTiff input.img output.tif\n3. 然后重新导入 .tif 文件',
      };
    }

    // 从文件名解析地理范围（ASTGTM/SRTM 命名约定）
    const filename = file.name;
    const bbox = parseGeoBBoxFromFilename(filename);

    if (!bbox) {
      return {
        success: false,
        error: `无法从文件名 "${filename}" 推断地理范围。\nERDAS IMG (HFA) 格式的内部地理参考解析较复杂，本系统当前仅支持文件名包含 N/S+纬度 E/W+经度（如 ASTGTM_N31E120.img）的命名约定。\n\n建议：使用 GDAL 转换为 GeoTIFF 后再导入：\ngdal_translate -of GTiff "${filename}" "${filename.replace(/\.img$/i, '.tif')}"`,
      };
    }

    // 启发式定位高程数据：在不同标准网格尺寸下，扫描整个文件寻找
    // 一段连续的、统计上合理的 int16 高程数据区
    const candidates = [3601, 1801, 1201, 601];
    let best: {
      width: number;
      height: number;
      offset: number;
      littleEndian: boolean;
      validRatio: number;
      stats: { min: number; max: number; mean: number; validCount: number };
    } | null = null;

    for (const size of candidates) {
      const pixelDataSize = size * size * 2;
      if (pixelDataSize > buffer.byteLength) continue;

      // 尝试若干候选偏移：文件头后、文件尾、Eimg_Layer 标签后
      const offsetCandidates: number[] = [];

      // 1. 紧贴 HFA header（典型 1024 字节）后的位置
      offsetCandidates.push(1024);

      // 2. 文件尾部（裸数据 + 尾部字典）
      const tailOffset = buffer.byteLength - pixelDataSize;
      if (tailOffset > 0) offsetCandidates.push(tailOffset);

      // 3. 搜索 "Eimg_Layer" 标签
      const tag = new TextEncoder().encode('Eimg_Layer');
      for (let i = 0; i < buffer.byteLength - tag.length - pixelDataSize; i++) {
        let matched = true;
        for (let j = 0; j < tag.length; j++) {
          if (u8[i + j] !== tag[j]) {
            matched = false;
            break;
          }
        }
        if (matched) {
          // 标签后跳过对象头 + 64 字节，尝试不同偏移
          offsetCandidates.push(i + 256);
          offsetCandidates.push(i + 512);
          offsetCandidates.push(i + 1024);
          break;
        }
      }

      // 对每个 (offset, endian) 组合评估
      for (const off of offsetCandidates) {
        if (off < 0 || off + pixelDataSize > buffer.byteLength) continue;

        for (const le of [true, false]) {
          const stats = evaluateElevationBlock(buffer, off, size, size, le);
          if (!stats) continue;

          const ratio = stats.validCount / (size * size);
          // 评分：有效像元比例高、min/max 在合理范围、方差正常
          if (ratio > 0.5 && stats.max - stats.min > 5 && stats.max < 9000 && stats.min > -1000) {
            if (!best || ratio > best.validRatio) {
              best = {
                width: size,
                height: size,
                offset: off,
                littleEndian: le,
                validRatio: ratio,
                stats,
              };
            }
          }
        }
      }

      if (best && best.validRatio > 0.95) break;
    }

    if (!best) {
      return {
        success: false,
        error: 'ERDAS IMG (HFA) 二进制格式解析失败。\n\n该格式数据通过分层字典对象树组织（可能分块、压缩或采用非标准布局），完整解析需要 GDAL 级别的 HFA 驱动支持。\n\n推荐解决方案：\n1. 使用 QGIS 打开 .img 文件，右键图层 → 导出 → 另存为 → 选 GeoTIFF\n2. 使用 GDAL 命令行：\n   gdal_translate -of GTiff input.img output.tif\n3. 重新导入转换后的 .tif 文件即可正常显示',
      };
    }

    // 用最佳策略读取高程矩阵
    const view = new DataView(buffer);
    const { width, height, offset, littleEndian } = best;
    const noDataValue = -32768;
    const elevations: number[][] = [];
    let validCount = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;

    for (let row = 0; row < height; row++) {
      const rowData: number[] = [];
      for (let col = 0; col < width; col++) {
        const idx = row * width + col;
        const elev = view.getInt16(offset + idx * 2, littleEndian);
        if (elev === noDataValue || elev < -1000 || elev > 9000) {
          rowData.push(NaN);
        } else {
          rowData.push(elev);
          validCount++;
          sum += elev;
          if (elev < min) min = elev;
          if (elev > max) max = elev;
        }
      }
      elevations.push(rowData);
    }

    if (validCount < width * height * 0.3) {
      return {
        success: false,
        error: 'IMG 解析后有效高程像元不足，可能是数据采用了 HFA 分块（tiled）布局或压缩存储。\n\n请使用 GDAL 转换为 GeoTIFF：\ngdal_translate -of GTiff input.img output.tif',
      };
    }

    const cellSizeX = (bbox.maxX - bbox.minX) / width;
    const cellSizeY = (bbox.maxY - bbox.minY) / height;

    return {
      success: true,
      demData: {
        width,
        height,
        elevations,
        bbox: [bbox.minX, bbox.minY, bbox.maxX, bbox.maxY],
        cellSize: { x: cellSizeX, y: cellSizeY },
        noDataValue,
        stats: {
          min,
          max,
          mean: sum / validCount,
          range: max - min,
          validCount,
        },
        format: 'erdas-img',
      },
    };
  } catch (e) {
    return {
      success: false,
      error: `ERDAS IMG 解析失败: ${(e as Error).message}\n\n建议使用 GDAL/QGIS 工具将 .img 转换为 .tif (GeoTIFF) 后重新导入：\ngdal_translate -of GTiff your_dem.img your_dem.tif`,
    };
  }
}

/**
 * 评估指定偏移处是否为合理的 int16 高程数据块
 * 返回该区段统计信息（无效返回 null）
 */
function evaluateElevationBlock(
  buffer: ArrayBuffer,
  offset: number,
  width: number,
  height: number,
  littleEndian: boolean
): { min: number; max: number; mean: number; validCount: number } | null {
  if (offset < 0 || offset + width * height * 2 > buffer.byteLength) return null;
  const view = new DataView(buffer);
  // 采样估算（对大网格抽样以加速）
  const totalPixels = width * height;
  const stride = totalPixels > 1_000_000 ? 16 : 4;
  let validCount = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let sampledTotal = 0;
  for (let i = 0; i < totalPixels; i += stride) {
    const v = view.getInt16(offset + i * 2, littleEndian);
    sampledTotal++;
    if (v === -32768) continue;
    if (v < -1000 || v > 9000) continue;
    validCount++;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (validCount === 0) return null;
  // 折算到全网格的比例
  const ratio = validCount / sampledTotal;
  return {
    min,
    max,
    mean: sum / validCount,
    validCount: Math.round(ratio * totalPixels),
  };
}

/**
 * 从 ASTGTM/SRTM 文件名解析地理范围
 * 例如：ASTGTM_N31E120_dem.img -> bbox: [120, 31, 121, 32]
 */
function parseGeoBBoxFromFilename(
  filename: string
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  // 匹配 N31E120 或 N31W120 或 S31E120 等
  const match = filename.match(/([NS])(\d{1,2})([EW])(\d{1,3})/i);
  if (!match) return null;
  
  const latSign = match[1].toUpperCase() === 'N' ? 1 : -1;
  const latDeg = parseInt(match[2]);
  const lonSign = match[3].toUpperCase() === 'E' ? 1 : -1;
  const lonDeg = parseInt(match[4]);
  
  const minY = latSign * latDeg;
  const minX = lonSign * lonDeg;
  
  return {
    minX,
    minY,
    maxX: minX + 1,
    maxY: minY + 1,
  };
}

/**
 * 根据文件扩展名自动选择加载器加载 DEM
 */
export async function loadDEM(file: File, options?: DEMImportOptions): Promise<DEMLoadResult> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  
  switch (ext) {
    case 'asc':
    case 'grd':
      return loadDEMFromASC(file, options);
    case 'hgt':
      return loadDEMFromHGT(file);
    case 'xyz':
      return loadDEMFromXYZ(file, options);
    case 'tif':
    case 'tiff':
    case 'gtiff':
      return loadDEMFromGeoTIFF(file, options);
    case 'img':
      return loadDEMFromIMG(file);
    case 'dem':
    case 'dt0':
    case 'dt1':
    case 'dt2':
      // DTED 格式简化处理：尝试当作 HGT 解析
      return loadDEMFromHGT(file);
    default:
      return {
        success: false,
        error: `不支持的 DEM 格式: .${ext}。支持的格式：.asc、.grd、.hgt、.xyz、.tif、.tiff、.img、.dem`,
      };
  }
}

/**
 * 检测文件是否为 DEM 数据
 * 通过文件扩展名和文件名关键字判断
 */
export function isDEMFile(file: File): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const name = file.name.toLowerCase();
  
  // ASC、HGT、XYZ、IMG、DEM、DTED 默认视为 DEM
  if (ext === 'asc' || ext === 'grd' || ext === 'hgt' || ext === 'xyz' ||
      ext === 'dem' || ext === 'dt0' || ext === 'dt1' || ext === 'dt2') {
    return true;
  }
  
  // ERDAS IMG 文件名包含 DEM 关键字或 ASTGTM/SRTM 时视为 DEM
  if (ext === 'img' && (
      name.includes('dem') || name.includes('elev') ||
      name.includes('astgtm') || name.includes('aster') ||
      name.includes('srtm') || name.includes('hgt') ||
      /[ns]\d{1,2}[ew]\d{1,3}/i.test(name)
  )) {
    return true;
  }
  
  // TIFF 文件名包含 dem 关键字时视为 DEM
  if ((ext === 'tif' || ext === 'tiff' || ext === 'gtiff') &&
      (name.includes('dem') || name.includes('elev') || 
       name.includes('srtm') || name.includes('aster') ||
       name.includes('hgt') || name.includes('terrain') ||
       name.includes('etopo') || name.includes('gebco') ||
       name.includes('bathy') || name.includes('topo'))) {
    return true;
  }
  
  return false;
}
