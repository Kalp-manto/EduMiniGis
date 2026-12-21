/**
 * 地图投影管理工具
 * 用于处理 Shapefile 等地理数据的投影转换
 */
import proj4 from 'proj4';

/**
 * 常用中国地区投影定义
 * 包含 WGS84、CGCS2000、Beijing54、Xi'an80 等常用坐标系
 */
export const CHINA_PROJECTIONS: Record<string, { name: string; def: string }> = {
  // WGS84 经纬度（GPS 标准）
  'EPSG:4326': {
    name: 'WGS84 经纬度',
    def: '+proj=longlat +datum=WGS84 +no_defs',
  },
  // Web 墨卡托（在线地图常用）
  'EPSG:3857': {
    name: 'Web 墨卡托',
    def: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs',
  },
  // CGCS2000 国家大地坐标系（中国官方标准）
  'EPSG:4490': {
    name: 'CGCS2000 经纬度',
    def: '+proj=longlat +ellps=GRS80 +no_defs',
  },
  // Beijing 1954 经纬度
  'EPSG:4214': {
    name: 'Beijing 1954 经纬度',
    def: '+proj=longlat +a=6378245 +b=6356863.018773047 +no_defs',
  },
  // Xian 1980 经纬度
  'EPSG:4610': {
    name: 'Xian 1980 经纬度',
    def: '+proj=longlat +a=6378140 +b=6356755.288157528 +no_defs',
  },
  // CGCS2000 高斯-克吕格 3 度分带（中国常用）
  // 中央经线 75°E - 135°E (zone 25 - 45)
  'EPSG:4534': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 25 (75°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=75 +k=1 +x_0=25500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4535': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 26 (78°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=78 +k=1 +x_0=26500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4536': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 27 (81°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=81 +k=1 +x_0=27500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4537': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 28 (84°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=84 +k=1 +x_0=28500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4538': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 29 (87°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=87 +k=1 +x_0=29500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4539': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 30 (90°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=90 +k=1 +x_0=30500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4540': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 31 (93°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=93 +k=1 +x_0=31500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4541': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 32 (96°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=96 +k=1 +x_0=32500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4542': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 33 (99°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=99 +k=1 +x_0=33500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4543': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 34 (102°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=102 +k=1 +x_0=34500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4544': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 35 (105°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=105 +k=1 +x_0=35500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4545': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 36 (108°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=108 +k=1 +x_0=36500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4546': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 37 (111°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=111 +k=1 +x_0=37500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4547': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 38 (114°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=114 +k=1 +x_0=38500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4548': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 39 (117°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=117 +k=1 +x_0=39500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4549': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 40 (120°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=120 +k=1 +x_0=40500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4550': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 41 (123°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=123 +k=1 +x_0=41500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4551': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 42 (126°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=126 +k=1 +x_0=42500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4552': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 43 (129°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=129 +k=1 +x_0=43500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4553': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 44 (132°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=132 +k=1 +x_0=44500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  'EPSG:4554': {
    name: 'CGCS2000 / 3-degree Gauss-Kruger zone 45 (135°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=135 +k=1 +x_0=45500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  },
  // Beijing 1954 高斯-克吕格 6 度分带（中国老坐标系）
  'EPSG:21413': {
    name: 'Beijing 1954 / Gauss-Kruger zone 13 (75°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=75 +k=1 +x_0=13500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21414': {
    name: 'Beijing 1954 / Gauss-Kruger zone 14 (81°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=81 +k=1 +x_0=14500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21415': {
    name: 'Beijing 1954 / Gauss-Kruger zone 15 (87°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=87 +k=1 +x_0=15500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21416': {
    name: 'Beijing 1954 / Gauss-Kruger zone 16 (93°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=93 +k=1 +x_0=16500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21417': {
    name: 'Beijing 1954 / Gauss-Kruger zone 17 (99°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=99 +k=1 +x_0=17500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21418': {
    name: 'Beijing 1954 / Gauss-Kruger zone 18 (105°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=105 +k=1 +x_0=18500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21419': {
    name: 'Beijing 1954 / Gauss-Kruger zone 19 (111°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=111 +k=1 +x_0=19500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21420': {
    name: 'Beijing 1954 / Gauss-Kruger zone 20 (117°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=117 +k=1 +x_0=20500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21421': {
    name: 'Beijing 1954 / Gauss-Kruger zone 21 (123°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=123 +k=1 +x_0=21500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21422': {
    name: 'Beijing 1954 / Gauss-Kruger zone 22 (129°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=129 +k=1 +x_0=22500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  'EPSG:21423': {
    name: 'Beijing 1954 / Gauss-Kruger zone 23 (135°E)',
    def: '+proj=tmerc +lat_0=0 +lon_0=135 +k=1 +x_0=23500000 +y_0=0 +a=6378245 +b=6356863.018773047 +units=m +no_defs',
  },
  // WGS84 / UTM 中国常用分带（46N-52N）
  'EPSG:32646': {
    name: 'WGS84 / UTM zone 46N',
    def: '+proj=utm +zone=46 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32647': {
    name: 'WGS84 / UTM zone 47N',
    def: '+proj=utm +zone=47 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32648': {
    name: 'WGS84 / UTM zone 48N',
    def: '+proj=utm +zone=48 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32649': {
    name: 'WGS84 / UTM zone 49N',
    def: '+proj=utm +zone=49 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32650': {
    name: 'WGS84 / UTM zone 50N',
    def: '+proj=utm +zone=50 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32651': {
    name: 'WGS84 / UTM zone 51N',
    def: '+proj=utm +zone=51 +datum=WGS84 +units=m +no_defs',
  },
  'EPSG:32652': {
    name: 'WGS84 / UTM zone 52N',
    def: '+proj=utm +zone=52 +datum=WGS84 +units=m +no_defs',
  },
};

// 注册所有投影到 proj4
let registered = false;
export function registerProjections(): void {
  if (registered) return;
  for (const [code, { def }] of Object.entries(CHINA_PROJECTIONS)) {
    proj4.defs(code, def);
  }
  registered = true;
}

// 立即注册
registerProjections();

/**
 * 解析 .prj 文件中的 WKT 字符串，识别投影
 * @param wkt WKT 投影字符串
 * @returns 识别出的投影代码或 null
 */
export function detectProjectionFromWKT(wkt: string): string | null {
  if (!wkt) return null;

  const upperWkt = wkt.toUpperCase();
  const isProjected = /PROJCS|PROJCRS/.test(upperWkt);

  /** 读取 WKT1 / WKT2 中的数值参数 */
  const numParam = (pattern: RegExp): number | null => {
    const m = wkt.match(pattern);
    return m ? parseFloat(m[1]) : null;
  };
  const meridian =
    numParam(/Central_Meridian["\s,\]]+(-?\d+(?:\.\d+)?)/i) ??
    numParam(/Longitude of natural origin["\s,\]]+(-?\d+(?:\.\d+)?)/i);
  const falseEasting =
    numParam(/False_Easting["\s,\]]+(-?\d+(?:\.\d+)?)/i) ??
    numParam(/False easting["\s,\]]+(-?\d+(?:\.\d+)?)/i);
  /** 带号前缀（x_0 = 带号 × 1e6 + 500000）与无前缀（500000）的区分 */
  const hasZonePrefix = (falseEasting ?? 0) >= 1_000_000;

  // WGS84 经纬度
  if (upperWkt.includes('GCS_WGS_1984') && !isProjected) {
    return 'EPSG:4326';
  }
  if (upperWkt.includes('WGS_1984') && !upperWkt.includes('PROJECTION') && !isProjected) {
    return 'EPSG:4326';
  }

  // Web Mercator
  if (upperWkt.includes('MERCATOR_AUXILIARY_SPHERE') || upperWkt.includes('WEB_MERCATOR') || upperWkt.includes('PSEUDO-MERCATOR')) {
    return 'EPSG:3857';
  }

  // Albers / Lambert（无全国统一 EPSG，先命中常见 ESRI 定义，否则给地方模板）
  const isAlbers = /ALBERS|PROJCS\["ALBERS|\+PROJ=AEA/i.test(upperWkt);
  const isLambert = /LAMBERT_CONFORMAL_CONIC|LAMBERT CONFORMAL CONIC|LCC/i.test(upperWkt);
  if (isProjected && isAlbers) {
    const lat1 = numParam(/Standard_Parallel_1["\s,\]]+(-?\d+(?:\.\d+)?)/i);
    const lon0 = meridian ?? 105;
    if (lat1 !== null && Math.abs(lat1 - 15) < 0.5 && Math.abs(lon0 - 95) < 0.5) return 'ESRI:102025';
    if (lat1 !== null && Math.abs(lat1 - 7) < 0.5 && Math.abs(lon0 - 95) < 0.5) return 'ESRI:102026';
    return Math.abs(lon0 - 120) < 0.5 ? 'CUSTOM:CN_ALBERS_EAST' : 'CUSTOM:CN_ALBERS';
  }
  if (isProjected && isLambert) {
    const lat1 = numParam(/Standard_Parallel_1["\s,\]]+(-?\d+(?:\.\d+)?)/i);
    const lon0 = meridian ?? 105;
    if (lat1 !== null && Math.abs(lat1 - 15) < 0.5 && Math.abs(lon0 - 95) < 0.5) return 'ESRI:102027';
    return Math.abs(lon0 - 120) < 0.5 ? 'CUSTOM:CN_LAMBERT_EAST' : 'CUSTOM:CN_LAMBERT';
  }

  // CGCS2000（含 CGCS2000 / China Geodetic Coordinate System 2000）
  if (upperWkt.includes('CGCS2000') || upperWkt.includes('CHINA_GEODETIC_COORDINATE_SYSTEM_2000')) {
    if (!isProjected) return 'EPSG:4490';
    if (meridian !== null && meridian >= 75 && meridian <= 135 && Math.abs(meridian % 3) < 1e-6) {
      if (hasZonePrefix) {
        const zone = meridian / 3; // 25–45
        const epsgCode = `EPSG:${4509 + zone}`;
        if (CHINA_PROJECTIONS[epsgCode]) return epsgCode;
      }
      const cmIndex = Math.round((meridian - 75) / 3); // 0–20
      return `EPSG:${4513 + cmIndex}`;
    }
    if (meridian !== null && meridian >= 75 && meridian <= 135 && Math.abs((meridian - 3) % 6) < 1e-6) {
      const zone = Math.round((meridian + 3) / 6);
      return `EPSG:${4478 + zone}`; // 4491–4501
    }
  }

  // Beijing 1954
  if (upperWkt.includes('BEIJING_1954') || upperWkt.includes('BEIJING1954') || upperWkt.includes('BEIJING 1954')) {
    if (!isProjected) return 'EPSG:4214';
    if (meridian !== null && meridian >= 75 && meridian <= 135 && Math.abs((meridian - 3) % 6) < 1e-6) {
      const zone = Math.round((meridian + 3) / 6);
      const epsgCode = `EPSG:${21400 + zone}`;
      if (CHINA_PROJECTIONS[epsgCode]) return epsgCode;
    }
  }

  // Xian 1980
  if (upperWkt.includes('XIAN_1980') || upperWkt.includes('XIAN1980') || upperWkt.includes("XI'AN_1980")) {
    if (!isProjected) return 'EPSG:4610';
    if (meridian !== null && meridian >= 75 && meridian <= 135) {
      const isThreeDegree =
        Math.abs(meridian % 3) < 1e-6 && Math.abs(meridian % 6) > 1e-6;
      if (isThreeDegree) {
        if (hasZonePrefix) {
          const zone = meridian / 3; // 25–45
          return `EPSG:${2324 + zone}`; // 2349–2369
        }
        return `EPSG:${2370 + Math.round((meridian - 75) / 3)}`; // 2370–2390
      }
      const zone = Math.round((meridian + 3) / 6); // 13–23
      if (hasZonePrefix) return `EPSG:${2314 + zone}`; // 2327–2337
      return `EPSG:${2338 + Math.round((meridian - 75) / 6)}`; // 2338–2348
    }
  }

  // UTM
  const utmMatch = upperWkt.match(/UTM[_\s]+ZONE[_\s]+(\d+)([NS])?/);
  if (utmMatch) {
    const zone = parseInt(utmMatch[1], 10);
    const south = utmMatch[2] === 'S';
    return `EPSG:${(south ? 32700 : 32600) + zone}`;
  }

  // 无法按特征识别：交给 proj4 直接解析 WKT（矢量侧沿用旧行为）
  // 栅格侧会再用 registerCrsFromWkt 注册成独立的 CUSTOM:WKT 代码，避免多次导入互相覆盖。
  try {
    proj4.defs('CUSTOM', wkt);
    return 'CUSTOM';
  } catch {
    return null;
  }
}

/**
 * 根据坐标值范围猜测投影类型
 * 用于 .prj 文件缺失时的兜底策略
 * @param x X 坐标
 * @param y Y 坐标
 * @returns 推测的投影代码
 */
export function guessProjectionByCoordinates(x: number, y: number): string {
  // 经纬度坐标系范围: x: -180~180, y: -90~90
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
    return 'EPSG:4326';
  }
  
  // Web 墨卡托范围: 大约 ±20037508
  if (Math.abs(x) <= 20037508 && Math.abs(y) <= 20037508 && Math.abs(x) > 180) {
    return 'EPSG:3857';
  }
  
  // 中国 CGCS2000 高斯-克吕格 3度分带: x 通常带带号前缀如 38500000
  if (x > 13000000 && x < 50000000 && y > 0 && y < 6000000) {
    // 提取带号
    const bandPrefix = Math.floor(x / 1000000);
    
    // CGCS2000 3度分带: 25-45 (75°E - 135°E)
    if (bandPrefix >= 25 && bandPrefix <= 45) {
      const epsgCode = `EPSG:${4509 + bandPrefix}`;
      if (CHINA_PROJECTIONS[epsgCode]) return epsgCode;
    }
    
    // Beijing 54 6度分带: 13-23 (75°E - 135°E)
    if (bandPrefix >= 13 && bandPrefix <= 23) {
      const epsgCode = `EPSG:${21400 + bandPrefix}`;
      if (CHINA_PROJECTIONS[epsgCode]) return epsgCode;
    }
  }
  
  // UTM 北半球：x 在 100000~900000，y 在 0~10000000
  if (x > 100000 && x < 900000 && y > 0 && y < 10000000) {
    // 默认按中国常见的 UTM zone 50N (东经 117°)
    return 'EPSG:32650';
  }
  
  // 兜底：默认按 WGS84 处理
  return 'EPSG:4326';
}

/**
 * 将单个坐标点从源投影转换到 WGS84 经纬度
 */
export function reprojectCoordinate(
  coord: [number, number] | number[],
  fromProjection: string
): [number, number] {
  if (fromProjection === 'EPSG:4326') {
    return [coord[0], coord[1]];
  }
  
  try {
    const result = proj4(fromProjection, 'EPSG:4326', [coord[0], coord[1]]);
    return [result[0], result[1]];
  } catch (e) {
    console.warn(`坐标转换失败: ${fromProjection} -> EPSG:4326`, e);
    return [coord[0], coord[1]];
  }
}

/**
 * 递归转换 GeoJSON 几何对象的坐标
 */
function reprojectCoordinates(coordinates: any, fromProjection: string): any {
  if (!Array.isArray(coordinates)) return coordinates;
  
  // 单个坐标点：[x, y] 或 [x, y, z]
  if (typeof coordinates[0] === 'number') {
    const [lng, lat] = reprojectCoordinate(coordinates as number[], fromProjection);
    if (coordinates.length > 2) {
      return [lng, lat, coordinates[2]];
    }
    return [lng, lat];
  }
  
  // 嵌套坐标数组
  return coordinates.map((c: any) => reprojectCoordinates(c, fromProjection));
}

/**
 * 重投影整个 GeoJSON 要素集合到 WGS84
 */
export function reprojectGeoJSON(
  geojson: any,
  fromProjection: string
): any {
  if (fromProjection === 'EPSG:4326') {
    return geojson;
  }
  
  if (!geojson) return geojson;
  
  // FeatureCollection
  if (geojson.type === 'FeatureCollection') {
    return {
      ...geojson,
      features: geojson.features.map((f: any) => reprojectGeoJSON(f, fromProjection)),
    };
  }
  
  // Feature
  if (geojson.type === 'Feature') {
    return {
      ...geojson,
      geometry: reprojectGeoJSON(geojson.geometry, fromProjection),
    };
  }
  
  // Geometry
  if (geojson.type && geojson.coordinates) {
    return {
      ...geojson,
      coordinates: reprojectCoordinates(geojson.coordinates, fromProjection),
    };
  }
  
  // GeometryCollection
  if (geojson.type === 'GeometryCollection' && geojson.geometries) {
    return {
      ...geojson,
      geometries: geojson.geometries.map((g: any) => reprojectGeoJSON(g, fromProjection)),
    };
  }
  
  return geojson;
}

/**
 * 提取 GeoJSON 要素集中第一个有效坐标点
 * 用于通过坐标范围猜测投影
 */
export function extractFirstCoordinate(geojson: any): [number, number] | null {
  if (!geojson) return null;
  
  if (geojson.type === 'FeatureCollection' && geojson.features?.length > 0) {
    return extractFirstCoordinate(geojson.features[0]);
  }
  
  if (geojson.type === 'Feature') {
    return extractFirstCoordinate(geojson.geometry);
  }
  
  if (geojson.coordinates) {
    let coord = geojson.coordinates;
    while (Array.isArray(coord) && Array.isArray(coord[0])) {
      coord = coord[0];
    }
    if (Array.isArray(coord) && typeof coord[0] === 'number' && typeof coord[1] === 'number') {
      return [coord[0], coord[1]];
    }
  }
  
  return null;
}

export { proj4 };
