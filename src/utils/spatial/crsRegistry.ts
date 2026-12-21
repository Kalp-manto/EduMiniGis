/**
 * 坐标系注册表（GCS / PCS）
 *
 * 目标：不再假设一切都是 EPSG:4326，也不再按 EPSG 号段“猜”类型。
 * - 类型（地理 / 投影）与单位一律从 proj4 定义解析：`+proj=longlat` → 度，`+units=m` → 米。
 * - 常用坐标系（WGS84、CGCS2000、Beijing54、Xian80、中国 3°/6° 带、UTM、Web 墨卡托）显式登记；
 *   其余按需注册（UTM 任意带号）或从 proj4 已有定义读取；都没有则报错，不静默降级。
 * - 2026-11-24：补充 Xian80 高斯-克吕格 2327–2390、Albers / Lambert 常用定义，
 *   并支持把 GeoTIFF 里的 WKT / ESRI PE 字符串直接注册成可变换的 CUSTOM 坐标系。
 */
import proj4 from 'proj4';
import { CHINA_PROJECTIONS, detectProjectionFromWKT } from '../projections';

export type CrsType = 'GCS' | 'PCS';

export interface CrsInfo {
  /** 规范写法 EPSG:xxxx / ESRI:xxxx / CUSTOM:xxxx */
  code: string;
  name: string;
  def: string;
  /** 地理坐标系 / 投影坐标系 */
  type: CrsType;
  unit: 'degree' | 'metre';
  datum: string;
  /** 中央经线（度），高斯 / UTM 才有 */
  centralMeridian?: number;
  /** 高斯 / UTM 分带号 */
  zone?: number;
  /** 分带宽度（度），3 / 6 */
  zoneWidth?: number;
  /** 适用说明（UI 提示用） */
  area?: string;
}

export interface CrsGroup {
  label: string;
  items: Array<{ code: string; name: string }>;
}

/**
 * 规范化坐标系写法。
 * - EPSG:4549 / 4549 → EPSG:4549
 * - ESRI:102025 → 原样（大写）
 * - CUSTOM:xxx → 原样（运行时注册的 WKT / 地方系）
 */
const normalize = (code: string): string => {
  const trimmed = String(code ?? '').trim();
  if (!trimmed) throw new Error('坐标系写法为空');
  if (/^CUSTOM:/i.test(trimmed)) return trimmed;
  if (/^ESRI:\d+/i.test(trimmed)) return trimmed.toUpperCase();
  const digits = trimmed.replace(/^EPSG:/i, '');
  if (!/^\d{4,6}$/.test(digits)) {
    throw new Error(`坐标系写法不合法：${code}（应为 EPSG:4549 / 4549 / ESRI:102025 / CUSTOM:xxx）`);
  }
  return `EPSG:${digits}`;
};

const UTM_MIN = 32601;
const UTM_MAX = 32760;

/** Xian 1980 椭球 */
const XIAN80_A = 6378140;
const XIAN80_INV_F = 298.257;
const XIAN80_B = XIAN80_A * (1 - 1 / XIAN80_INV_F);

function parseDatum(def: string): string {
  const datum = /\+datum=([^\s]+)/i.exec(def)?.[1];
  if (datum) return datum;
  const ellps = /\+ellps=([^\s]+)/i.exec(def)?.[1];
  if (ellps === 'GRS80') return 'CGCS2000/GRS80';
  if (ellps) return ellps;
  return 'unknown';
}

function crsInfoFromDef(code: string, name: string, def: string, extra?: Partial<CrsInfo>): CrsInfo {
  const geographic = /\+proj=longlat/i.test(def);
  const unit: 'degree' | 'metre' = geographic
    ? 'degree'
    : /\+units=ft\b/i.test(def)
      ? 'metre' // 本项目不做英尺换算，按米标注并在 area 中提示
      : 'metre';
  const lon0 = /\+lon_0=([-\d.]+)/i.exec(def)?.[1];
  const zoneFromDef = /\+zone=(\d+)/i.exec(def)?.[1];
  const utm = /\+proj=utm/i.test(def);
  return {
    code,
    name,
    def,
    type: geographic ? 'GCS' : 'PCS',
    unit,
    datum: parseDatum(def),
    centralMeridian: lon0 ? Number(lon0) : utm && zoneFromDef ? Number(zoneFromDef) * 6 - 183 : undefined,
    zone: zoneFromDef ? Number(zoneFromDef) : extra?.zone,
    zoneWidth: extra?.zoneWidth ?? (utm ? 6 : undefined),
    area: extra?.area,
  };
}

/** 中国区域常用补充定义（CHINA_PROJECTIONS 未覆盖的分带） */
function generatedDefs(): Record<string, { name: string; def: string; zone?: number; zoneWidth?: number }> {
  const out: Record<string, { name: string; def: string; zone?: number; zoneWidth?: number }> = {};

  // CGCS2000 6 度带 zone 13–23（EPSG:4491–4501），带号前缀
  for (let z = 13; z <= 23; z++) {
    const lon = (z - 1) * 6 + 3;
    out[`EPSG:${4478 + z}`] = {
      name: `CGCS2000 / Gauss-Kruger zone ${z} (${lon}°E)`,
      def: `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=${z * 1000000 + 500000} +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      zone: z,
      zoneWidth: 6,
    };
  }

  // CGCS2000 3 度带中央经线（EPSG:4513–4533），无带号前缀
  for (let i = 0; i <= 20; i++) {
    const lon = 75 + i * 3;
    out[`EPSG:${4513 + i}`] = {
      name: `CGCS2000 / 3-degree Gauss-Kruger CM ${lon}E`,
      def: `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      zoneWidth: 3,
    };
  }

  // Xian 1980 6 度带（带号前缀）EPSG:2327–2337，zone 13–23
  // 注意：Xian80 不是 GRS80，显式给 a/b，避免与 CGCS2000 混淆
  for (let z = 13; z <= 23; z++) {
    const lon = (z - 1) * 6 + 3;
    out[`EPSG:${2314 + z}`] = {
      name: `Xian 1980 / Gauss-Kruger zone ${z} (${lon}°E)`,
      def:
        `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=${z * 1000000 + 500000} +y_0=0 ` +
        `+a=${XIAN80_A} +b=${XIAN80_B} +units=m +no_defs`,
      zone: z,
      zoneWidth: 6,
    };
  }

  // Xian 1980 6 度带（中央经线）EPSG:2338–2348
  for (let i = 0; i <= 10; i++) {
    const lon = 75 + i * 6;
    out[`EPSG:${2338 + i}`] = {
      name: `Xian 1980 / Gauss-Kruger CM ${lon}E`,
      def:
        `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=500000 +y_0=0 ` +
        `+a=${XIAN80_A} +b=${XIAN80_B} +units=m +no_defs`,
      zoneWidth: 6,
    };
  }

  // Xian 1980 3 度带（带号前缀）EPSG:2349–2369，zone 25–45
  for (let z = 25; z <= 45; z++) {
    const lon = z * 3;
    out[`EPSG:${2324 + z}`] = {
      name: `Xian 1980 / 3-degree Gauss-Kruger zone ${z} (${lon}°E)`,
      def:
        `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=${z * 1000000 + 500000} +y_0=0 ` +
        `+a=${XIAN80_A} +b=${XIAN80_B} +units=m +no_defs`,
      zone: z,
      zoneWidth: 3,
    };
  }

  // Xian 1980 3 度带（中央经线）EPSG:2370–2390
  for (let i = 0; i <= 20; i++) {
    const lon = 75 + i * 3;
    out[`EPSG:${2370 + i}`] = {
      name: `Xian 1980 / 3-degree Gauss-Kruger CM ${lon}E`,
      def:
        `+proj=tmerc +lat_0=0 +lon_0=${lon} +k=1 +x_0=500000 +y_0=0 ` +
        `+a=${XIAN80_A} +b=${XIAN80_B} +units=m +no_defs`,
      zoneWidth: 3,
    };
  }

  return out;
}

/** ESRI 定义的常用中国 / 亚洲圆锥投影（无对应 EPSG 号） */
const ESRI_DEFS: Record<string, { name: string; def: string }> = {
  'ESRI:102025': {
    name: 'Asia North Albers Equal Area Conic',
    def: '+proj=aea +lat_1=15 +lat_2=65 +lat_0=30 +lon_0=95 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
  'ESRI:102026': {
    name: 'Asia South Albers Equal Area Conic',
    def: '+proj=aea +lat_1=7 +lat_2=25 +lat_0=15 +lon_0=95 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
  'ESRI:102027': {
    name: 'Asia Lambert Conformal Conic',
    def: '+proj=lcc +lat_1=15 +lat_2=65 +lat_0=30 +lon_0=95 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
};

/**
 * 中国常用地方 / 省级圆锥投影。
 * 没有全国统一的 EPSG 号，按“中央经线 + 双标准纬线”给出一组常用模板，
 * 并在名称里标注适用区域；实际数据若参数不同，仍可通过 WKT 自动注册。
 */
const CUSTOM_DEFS: Record<string, { name: string; def: string }> = {
  'CUSTOM:CN_ALBERS': {
    name: '中国 Albers 等积圆锥（105°E，25°/47°）',
    def: '+proj=aea +lat_1=25 +lat_2=47 +lat_0=0 +lon_0=105 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
  'CUSTOM:CN_LAMBERT': {
    name: '中国 Lambert 等角圆锥（105°E，25°/47°）',
    def: '+proj=lcc +lat_1=25 +lat_2=47 +lat_0=0 +lon_0=105 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
  'CUSTOM:CN_ALBERS_EAST': {
    name: '华东 Albers 等积圆锥（120°E，25°/40°）',
    def: '+proj=aea +lat_1=25 +lat_2=40 +lat_0=0 +lon_0=120 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
  'CUSTOM:CN_LAMBERT_EAST': {
    name: '华东 Lambert 等角圆锥（120°E，25°/40°）',
    def: '+proj=lcc +lat_1=25 +lat_2=40 +lat_0=0 +lon_0=120 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
  },
};

const GENERATED = generatedDefs();

let generatedRegistered = false;
function registerGenerated(): void {
  if (generatedRegistered) return;
  generatedRegistered = true;
  for (const [code, info] of Object.entries(GENERATED)) {
    if (!proj4.defs(code)) proj4.defs(code, info.def);
  }
  for (const [code, info] of Object.entries(ESRI_DEFS)) {
    if (!proj4.defs(code)) proj4.defs(code, info.def);
  }
  for (const [code, info] of Object.entries(CUSTOM_DEFS)) {
    if (!proj4.defs(code)) proj4.defs(code, info.def);
  }
}

// 模块加载时就把中国分带 / ESRI / 地方模板注册进 proj4，
// 保证矢量 .prj 识别出的代码（不经过 resolveCrs）也能直接用于 proj4 变换。
registerGenerated();

function registerUtm(zone: number, south: boolean): void {
  const code = `EPSG:${(south ? 32700 : 32600) + zone}`;
  if (!proj4.defs(code)) {
    proj4.defs(code, `+proj=utm +zone=${zone} ${south ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`);
  }
}

/** 从 EPSG 号段反推带号（仅限本项目登记的中国分带） */
function zoneOfCode(code: string): { zone?: number; zoneWidth?: number } {
  if (!/^EPSG:\d+$/.test(code)) return {};
  const n = Number(code.slice(5));
  if (n >= 4534 && n <= 4554) return { zone: n - 4509, zoneWidth: 3 };
  if (n >= 4491 && n <= 4501) return { zone: n - 4478, zoneWidth: 6 };
  if (n >= 4513 && n <= 4533) return { zoneWidth: 3 };
  if (n >= 21413 && n <= 21423) return { zone: n - 21400, zoneWidth: 6 };
  if (n >= 2327 && n <= 2337) return { zone: n - 2314, zoneWidth: 6 };
  if (n >= 2338 && n <= 2348) return { zoneWidth: 6 };
  if (n >= 2349 && n <= 2369) return { zone: n - 2324, zoneWidth: 3 };
  if (n >= 2370 && n <= 2390) return { zoneWidth: 3 };
  return {};
}

let wktSeq = 0;

/**
 * 把 WKT / WKT2 / ESRI PE 字符串注册成可变换的坐标系。
 * 先在已知特征表里找（CGCS2000 / Xian80 / UTM / Albers …），找不到再交给 proj4 解析 WKT。
 * @returns 可传给 warpRaster / resolveCrs 的代码；无法解析时返回 null
 */
export function registerCrsFromWkt(wkt: string): string | null {
  const text = String(wkt ?? '').trim();
  if (!text || text.length < 40) return null;
  if (!/PROJCS|GEOGCS|PROJCRS|GEOGCRS|PROJCS\[|ESRI/i.test(text)) return null;

  const known = detectProjectionFromWKT(text);
  if (known && known !== 'CUSTOM') {
    try {
      resolveCrs(known);
      return known;
    } catch {
      /* 特征命中的代码不可用，继续尝试按 WKT 注册 */
    }
  }

  const code = `CUSTOM:WKT${++wktSeq}`;
  try {
    proj4.defs(code, text);
    const def = proj4.defs(code);
    if (!def) return null;
    // 抽查一个点，确认 proj4 真的能解析（部分非法 WKT 会“注册成功但转换抛错”）
    const probe = proj4(code, 'EPSG:4326', [500000, 3000000]);
    if (!Array.isArray(probe) || !Number.isFinite(probe[0]) || !Number.isFinite(probe[1])) return null;
    return code;
  } catch {
    return null;
  }
}

/**
 * 解析 EPSG / ESRI / CUSTOM 坐标系统信息。
 * 未登记但 proj4 有定义 → 按其定义解析；两者都没有 → 抛错并给出支持范围与建议。
 */
export function resolveCrs(codeInput: string): CrsInfo {
  const code = normalize(codeInput);
  registerGenerated();
  const inferred = zoneOfCode(code);

  const known = CHINA_PROJECTIONS[code];
  if (known) {
    const generated = GENERATED[code];
    return crsInfoFromDef(code, known.name, known.def, {
      zone: generated?.zone ?? inferred.zone,
      zoneWidth: generated?.zoneWidth ?? inferred.zoneWidth,
      area: '中国常用',
    });
  }

  const generated = GENERATED[code];
  if (generated) {
    return crsInfoFromDef(code, generated.name, generated.def, {
      zone: generated.zone,
      zoneWidth: generated.zoneWidth,
      area: '中国常用',
    });
  }

  const esri = ESRI_DEFS[code];
  if (esri) {
    return crsInfoFromDef(code, esri.name, esri.def, { area: 'ESRI 常用圆锥投影' });
  }

  const custom = CUSTOM_DEFS[code];
  if (custom) {
    return crsInfoFromDef(code, custom.name, custom.def, { area: '地方 / 省级常用投影模板' });
  }

  const digits = /^EPSG:(\d+)$/.exec(code)?.[1];
  if (digits) {
    const n = Number(digits);
    if (n >= UTM_MIN && n <= UTM_MAX) {
      const south = n >= 32700;
      const zone = n % 100;
      if (zone >= 1 && zone <= 60) {
        registerUtm(zone, south);
        const def = proj4.defs(code) as unknown as string;
        return crsInfoFromDef(code, `WGS84 / UTM zone ${zone}${south ? 'S' : 'N'}`, def, {
          zone,
          zoneWidth: 6,
          area: '全球 UTM',
        });
      }
    }
  }

  const existing = proj4.defs(code);
  if (existing) {
    const def = typeof existing === 'string' ? existing : String(existing);
    const isWkt = /^CUSTOM:WKT/i.test(code);
    return crsInfoFromDef(code, isWkt ? '文件自带 WKT 坐标系' : code, def, {
      area: isWkt ? '由文件 WKT 自动注册' : '来自 proj4 已注册定义',
    });
  }

  throw new Error(
    `未登记的坐标系 ${code}。已支持：4326 / 4490 / 4214 / 4610 / 3857、` +
      'CGCS2000 3°带 4534–4554、CGCS2000 6°带 4491–4501、CGCS2000 3°带中央经线 4513–4533、' +
      'Xian80 3°/6°带 2327–2390、Beijing54 6°带 21413–21423、WGS84 UTM 32601–32660 / 32701–32760、' +
      'ESRI:102025 / 102026 / 102027，以及文件自带 WKT。' +
      '如果仍然失败，可在导入面板手动指定源坐标系，或用 QGIS/GDAL 转成 WGS84 / CGCS2000。'
  );
}

export function isGeographicCrs(codeInput: string): boolean {
  return resolveCrs(codeInput).type === 'GCS';
}

/** 是否是可识别的坐标系（不抛错） */
export function canResolveCrs(codeInput: string): boolean {
  try {
    resolveCrs(codeInput);
    return true;
  } catch {
    return false;
  }
}

/** 下拉框分组（不含动态 UTM，避免列表过长） */
export function listCommonCrs(): CrsGroup[] {
  const pick = (codes: string[]) =>
    codes.map((c) => {
      try {
        const info = resolveCrs(c);
        return { code: info.code, name: info.name };
      } catch {
        return { code: c, name: c };
      }
    });

  return [
    { label: '地理坐标系（GCS）', items: pick(['EPSG:4326', 'EPSG:4490', 'EPSG:4214', 'EPSG:4610']) },
    {
      label: 'CGCS2000 3° 带（带号前缀）',
      items: pick(Array.from({ length: 21 }, (_, i) => `EPSG:${4534 + i}`)),
    },
    {
      label: 'CGCS2000 6° 带（带号前缀）',
      items: pick(Array.from({ length: 11 }, (_, i) => `EPSG:${4491 + i}`)),
    },
    {
      label: 'Xian80 3° 带（带号前缀）',
      items: pick(Array.from({ length: 21 }, (_, i) => `EPSG:${2349 + i}`)),
    },
    {
      label: 'Xian80 6° 带（带号前缀）',
      items: pick(Array.from({ length: 11 }, (_, i) => `EPSG:${2327 + i}`)),
    },
    { label: 'WGS84 / UTM 中国常用', items: pick(['EPSG:32646', 'EPSG:32647', 'EPSG:32648', 'EPSG:32649', 'EPSG:32650', 'EPSG:32651', 'EPSG:32652']) },
    { label: 'Web 墨卡托', items: pick(['EPSG:3857']) },
    { label: 'Albers / Lambert 常用', items: pick(['ESRI:102025', 'ESRI:102026', 'ESRI:102027', 'CUSTOM:CN_ALBERS', 'CUSTOM:CN_LAMBERT', 'CUSTOM:CN_ALBERS_EAST', 'CUSTOM:CN_LAMBERT_EAST']) },
  ];
}

/** 投影坐标系选项（用于方里网 / 重投影目标选择） */
export function listProjectedCrs(): Array<{ code: string; name: string }> {
  const seen = new Set<string>();
  const out: Array<{ code: string; name: string }> = [];
  for (const g of listCommonCrs()) {
    for (const item of g.items) {
      if (seen.has(item.code)) continue;
      seen.add(item.code);
      try {
        if (resolveCrs(item.code).type === 'PCS') out.push(item);
      } catch {
        /* 未登记坐标系跳过 */
      }
    }
  }
  return out;
}

/** 一行式描述，供卡片 / 日志使用 */
export function describeCrs(codeInput: string): string {
  const info = resolveCrs(codeInput);
  return `${info.code}（${info.name}，${info.type === 'GCS' ? '地理坐标·度' : '投影坐标·米'}）`;
}

/** 两个坐标系是否同一分带（跨带时给出变形提示） */
export function crossZoneWarning(fromCode: string, toCode: string): string | undefined {
  const from = resolveCrs(fromCode);
  const to = resolveCrs(toCode);
  if (from.type === 'GCS' && to.type === 'GCS') return undefined;
  if (from.type === 'PCS' && to.type === 'PCS') {
    if (from.zone != null && to.zone != null && from.zone !== to.zone) {
      return `跨带变换：${from.zone} 带 → ${to.zone} 带，远离中央经线的区域长度/面积变形会增大；` +
        '量算请以目标带中央经线附近的精度为准。';
    }
    if (from.code !== to.code) {
      return `坐标系不同（${from.code} → ${to.code}），请确认目标带号与数据范围匹配。`;
    }
    return undefined;
  }
  const pcs = from.type === 'PCS' ? from : to;
  if (pcs.centralMeridian == null) return undefined;
  return `地理/投影互转：目标带中央经线 ${pcs.centralMeridian}°，离中央经线越远横向变形越大。`;
}

export { proj4 };
