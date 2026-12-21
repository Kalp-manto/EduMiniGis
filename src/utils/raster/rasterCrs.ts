/**
 * 栅格坐标系识别与降级
 *
 * 原则：绝不静默把投影坐标当经纬度。
 * 识别优先级（2026-11-24 调整）：
 *   1) 本次导入手动指定的源坐标系（最高优先级，可纠正误标的文件）；
 *   2) GeoTIFF GeoKey（ProjectedCSType / GeographicType）；
 *   3) 文件自带 WKT / ESRI PE 字符串（含 3072=32767 用户自定义投影）；
 *   4) bbox 是否落在经纬度合法范围（兜底）。
 *
 * 能识别的 EPSG / WKT 一律放行，由导入链路 warp 到 EPSG:4326；
 * 识别不了才报错，并给出三条可操作建议。
 *
 * 手动指定 / bbox 兜底的数据会带 `verified:false`（手动）标记：
 * 在用户核对位置之前，依赖真实空间尺度的分析（坡度、水文面积、分区面积）不参与计算。
 */

import { canResolveCrs, registerCrsFromWkt, resolveCrs } from '../spatial/crsRegistry';

const STORAGE_KEY = 'minigis:raster-manual-epsg';

export type RasterCrsSource = 'geokey' | 'wkt' | 'manual' | 'bbox-assumed' | 'unknown';

export interface RasterCrsInspection {
  /** EPSG 数字（WKT / ESRI / 地方系为 null） */
  epsg: number | null;
  /** 规范坐标系代码：EPSG:xxxx / ESRI:xxxx / CUSTOM:xxxx */
  code: string | null;
  source: RasterCrsSource;
  /** 是否为投影坐标系（导入时需要 warp） */
  projected: boolean;
  /** 位置是否可信；手动指定 / 待核对时为 false */
  verified: boolean;
  name?: string;
  warning?: string;
  error?: string;
  /** 识别失败时可操作的建议 */
  hints?: string[];
}

export interface InspectCrsOptions {
  /** 本次导入手动指定的源坐标系（优先于文件声明） */
  manualCrs?: string | null;
  /** 文件里的 WKT / ESRI PE 字符串（没有 GeoKey 时使用） */
  wkt?: string | null;
}

export function getManualRasterEpsg(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const code = raw ? Number(raw) : NaN;
    return Number.isFinite(code) ? code : null;
  } catch {
    return null;
  }
}

export function setManualRasterEpsg(code: number | string | null): void {
  try {
    if (code === null || code === '') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(code).replace(/^EPSG:/i, '').trim());
  } catch {
    // localStorage 不可用时忽略（不影响主流程）
  }
}

function parseEpsg(value: unknown): number | null {
  if (typeof value === 'number') {
    // 32767 是 GeoTIFF 的“用户自定义投影”占位，不是 EPSG 号
    if (!Number.isFinite(value) || value === 32767 || value === 0) return null;
    return Math.round(value);
  }
  if (typeof value === 'string') {
    // 只认 EPSG 标识或纯数字，避免把 proj4 / WKT 中的 x_0=500000 之类当成 EPSG 号
    const tagged = /EPSG[^0-9]{0,12}(\d{4,6})/i.exec(value);
    if (tagged) {
      const n = Number(tagged[1]);
      return n === 32767 ? null : n;
    }
    const bare = /^\s*(\d{4,6})\s*$/.exec(value);
    if (bare) {
      const n = Number(bare[1]);
      return n === 32767 ? null : n;
    }
  }
  return null;
}

/** 从 GeoKey / georaster 对象里挑选可能包含 WKT 的字符串 */
function pickWkt(raw: unknown): string | null {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const geoKeys = (obj.geoKeys ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    obj.wkt,
    obj.spatialReference,
    obj.projection,
    geoKeys['GeoAsciiParams'],
    geoKeys['34737'],
    geoKeys.PCSCitationGeoKey,
    geoKeys.GTCitationGeoKey,
    geoKeys.GeogCitationGeoKey,
    geoKeys.CitationGeoKey,
  ];
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    if (/PROJCS|GEOGCS|PROJCRS|GEOGCRS|ESRI/i.test(c) && c.length > 40) return c;
  }
  return null;
}

function bboxLooksGeographic(bbox: [number, number, number, number]): boolean {
  const [west, south, east, north] = bbox;
  return (
    Number.isFinite(west) && Number.isFinite(south) && Number.isFinite(east) && Number.isFinite(north) &&
    west >= -180 && east <= 180 && south >= -90 && north <= 90 && east > west && north > south
  );
}

function codeToEpsg(code: string | null): number | null {
  if (!code) return null;
  const m = /^EPSG:(\d+)$/i.exec(code);
  return m ? Number(m[1]) : null;
}

const HINTS = [
  '在导入面板「源坐标系」中手动指定（支持 EPSG 号、ESRI 号与常用地方投影）。',
  '用 QGIS / GDAL 先转换为 EPSG:4326：gdalwarp -t_srs EPSG:4326 输入.tif 输出.tif。',
  '若数据附带 .prj / .aux.xml，请一并选择，或改用带 CRS 定义的 GeoTIFF。',
];

function describeCode(code: string): { projected: boolean; name: string } {
  try {
    const info = resolveCrs(code);
    return { projected: info.type === 'PCS', name: info.name };
  } catch {
    return { projected: !/^EPSG:4326$/i.test(code), name: code };
  }
}

/**
 * 检查栅格对象的坐标系。
 * @param raw GeoTIFF 原始对象（georaster / decodeGeoTiffCore 的 geoKeys）
 * @param bbox 文件声明的范围（与 raw 同一坐标系）
 * @param options 本次导入手动指定的源坐标系 / WKT
 */
export function inspectRasterCrs(
  raw: unknown,
  bbox: [number, number, number, number],
  options: InspectCrsOptions = {},
): RasterCrsInspection {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const geoKeys = (obj.geoKeys as Record<string, unknown> | undefined) ?? {};

  // GeoKey 可能来自两条链路，键名不同：
  // - geotiffDecodeCore 归一化为数字字符串 '3072'（投影）/ '2048'（地理）；
  // - 导入预检 probeGeoTiff 与 georaster 直读保留 geotiff.js 的原始键名。
  // 两种写法都要认，否则预检会误判“未识别坐标系”，与真正解码时结论不一致。
  const detected =
    parseEpsg(obj.projection) ??
    parseEpsg(obj.epsg) ??
    parseEpsg(obj.spatialReference) ??
    parseEpsg(geoKeys['3072']) ??
    parseEpsg(geoKeys.ProjectedCSTypeGeoKey) ??
    parseEpsg(geoKeys['2048']) ??
    parseEpsg(geoKeys.GeographicTypeGeoKey);

  // ---- 1) 手动指定（最高优先级） ----
  const manualInput =
    options.manualCrs ??
    (() => {
      const n = getManualRasterEpsg();
      return n === null ? null : `EPSG:${n}`;
    })();
  if (manualInput) {
    const code = manualInput.trim();
    if (!canResolveCrs(code)) {
      return {
        epsg: codeToEpsg(code),
        code,
        source: 'manual',
        projected: true,
        verified: false,
        error:
          `手动指定的源坐标系 ${code} 无法识别。` +
          '请检查 EPSG 号是否正确，或改用支持的分带（如 CGCS2000 3°带 4534–4554、UTM 32601–32660）。',
        hints: HINTS,
      };
    }
    const { projected, name } = describeCode(code);
    const declared = detected ? `文件声明的是 EPSG:${detected}，` : '';
    return {
      epsg: codeToEpsg(code),
      code,
      source: 'manual',
      projected,
      verified: false,
      name,
      warning:
        `已按手动指定的源坐标系 ${code}（${name}）处理；${declared}位置未经核对。` +
        (projected ? '导入时会自动 warp 到 EPSG:4326。' : '') +
        '请在地图上核对位置，再启用坡度/面积等空间量算。',
    };
  }

  // ---- 2) GeoKey ----
  if (detected !== null) {
    const code = `EPSG:${detected}`;
    if (canResolveCrs(code)) {
      if (detected === 4326) {
        return { epsg: 4326, code, source: 'geokey', projected: false, verified: true, name: 'WGS84 经纬度' };
      }
      const { name } = describeCode(code);
      return {
        epsg: detected,
        code,
        source: 'geokey',
        projected: true,
        verified: true,
        name,
        warning:
          `栅格坐标系为 ${code}（${name}），导入时将自动 warp 到 EPSG:4326；` +
          '像元尺寸与行列数会按目标范围重新计算。',
      };
    }
    // 识别到但注册表不支持：继续尝试 WKT，再决定是否报错
  }

  // ---- 3) WKT / ESRI PE ----
  const wkt = options.wkt && options.wkt.length > 40 ? options.wkt : pickWkt(raw);
  if (wkt) {
    const code = registerCrsFromWkt(wkt);
    if (code) {
      const { projected, name } = describeCode(code);
      if (!projected) {
        return {
          epsg: codeToEpsg(code),
          code,
          source: 'wkt',
          projected: false,
          verified: true,
          name,
          warning: `已从文件 WKT 识别为地理坐标系 ${code}（${name}），按经纬度载入。`,
        };
      }
      return {
        epsg: codeToEpsg(code),
        code,
        source: 'wkt',
        projected: true,
        verified: true,
        name,
        warning:
          `已从文件 WKT 识别为 ${code}（${name}），导入时将自动 warp 到 EPSG:4326；` +
          '像元尺寸与行列数会按目标范围重新计算。',
      };
    }
  }

  // ---- 4) bbox 兜底 ----
  if (bboxLooksGeographic(bbox)) {
    return {
      epsg: 4326,
      code: 'EPSG:4326',
      source: 'bbox-assumed',
      projected: false,
      verified: true,
      name: '按范围推断为 WGS84 经纬度',
      warning:
        '未从文件读取到坐标系定义；bbox 落在 ±180/±90 范围内，已按 EPSG:4326 载入。' +
        '若位置偏移，请在导入面板手动指定源坐标系后重新导入。',
    };
  }

  const detectedNote = detected ? `识别到 EPSG:${detected}，但系统不支持该坐标系。` : '未能识别栅格坐标系。';
  return {
    epsg: null,
    code: null,
    source: 'unknown',
    projected: true,
    verified: false,
    error:
      `${detectedNote}且 bbox 超出经纬度合法范围（疑似投影坐标）。` +
      '请手动指定源坐标系后重新导入，或先用 GIS 工具转换。',
    hints: HINTS,
  };
}
