/**
 * 降水分析工具
 * 包含空间插值、等降水量线、区域统计等功能
 */
import type { PrecipitationStation, IDWOptions, InterpolationResult, ZonalStatsResult } from '../types';
import type { Feature, Polygon } from 'geojson';
import { analysisCrsForBbox, projectPosition } from './spatial/analysisCrs';

/** 视为“落在站点上”的距离阈值（米，分析投影平面内） */
const NEAR_STATION_METERS = 0.5;

/**
 * IDW (反距离加权) 空间插值
 *
 * 距离在分析投影平面内按米计算（analysisCrsForBbox 按 bbox 选带），
 * 不再直接用经纬度欧氏距离——30°N 附近那样会把经向距离高估约 13%。
 *
 * @param stations 站点数据数组
 * @param options 插值选项
 * @param bbox 插值区域 [west, south, east, north]
 */
export function interpolateIDW(
  stations: PrecipitationStation[],
  options: IDWOptions,
  bbox: [number, number, number, number]
): InterpolationResult {
  // 参数验证
  if (!stations || stations.length === 0) {
    throw new Error('站点数据不能为空');
  }
  if (options.power <= 0) {
    throw new Error('幂指数必须大于0');
  }
  if (options.resolution <= 0) {
    throw new Error('分辨率必须大于0');
  }
  
  const [west, south, east, north] = bbox;
  const width = options.resolution;
  const height = options.resolution;

  // 防止除零
  const dx = width > 1 ? (east - west) / (width - 1) : 0;
  const dy = height > 1 ? (north - south) / (height - 1) : 0;

  // 分析投影：中国范围内优先 CGCS2000 3° 带，其余退回 UTM，距离按米计算
  const crs = analysisCrsForBbox(bbox);
  const projStations = stations.map((s) => {
    const [x, y] = projectPosition([s.lng, s.lat], crs);
    return { x, y, value: s.value };
  });

  const data: number[][] = Array.from({ length: height }, () => new Array(width));
  let minValue = Infinity;
  let maxValue = -Infinity;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const lng = west + col * dx;
      const lat = north - row * dy;
      const [px, py] = projectPosition([lng, lat], crs);

      let numerator = 0;
      let denominator = 0;
      let hasCloseStation = false;

      for (const station of projStations) {
        // 平面欧氏距离，单位米
        const d = Math.hypot(px - station.x, py - station.y);

        // 如果站点非常近，直接使用该站点值
        if (d < NEAR_STATION_METERS) {
          data[row][col] = station.value;
          hasCloseStation = true;
          break;
        }

        const weight = 1 / Math.pow(d, options.power);
        numerator += station.value * weight;
        denominator += weight;
      }

      if (!hasCloseStation) {
        if (denominator > 0) {
          data[row][col] = numerator / denominator;
        } else {
          data[row][col] = NaN;
        }
      }

      // 更新极值
      if (!isNaN(data[row][col])) {
        minValue = Math.min(minValue, data[row][col]);
        maxValue = Math.max(maxValue, data[row][col]);
      }
    }
  }

  return {
    width,
    height,
    bbox,
    data,
    minValue,
    maxValue,
    epsg: crs.epsg,
  };
}

/**
 * 将插值结果渲染为 Canvas 图像 URL
 */
export function renderInterpolationToImage(
  result: InterpolationResult,
  colorScheme: 'precipitation' | 'rainbow' | 'blues' = 'precipitation'
): string {
  const canvas = document.createElement('canvas');
  canvas.width = result.width;
  canvas.height = result.height;
  const ctx = canvas.getContext('2d');
  
  if (!ctx) {
    throw new Error('Failed to get canvas context');
  }

  const imageData = ctx.createImageData(result.width, result.height);
  
  for (let row = 0; row < result.height; row++) {
    for (let col = 0; col < result.width; col++) {
      const value = result.data[row][col];
      const idx = (row * result.width + col) * 4;
      
      if (isNaN(value)) {
        // 透明
        imageData.data[idx] = 0;
        imageData.data[idx + 1] = 0;
        imageData.data[idx + 2] = 0;
        imageData.data[idx + 3] = 0;
      } else {
        // 防止除零：当最大值等于最小值时，使用中间值
        const range = result.maxValue - result.minValue;
        const t = range === 0 ? 0.5 : (value - result.minValue) / range;
        const [r, g, b] = getPrecipitationColor(t, colorScheme);
        imageData.data[idx] = r;
        imageData.data[idx + 1] = g;
        imageData.data[idx + 2] = b;
        imageData.data[idx + 3] = 200; // 透明度
      }
    }
  }
  
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * 降水量配色方案
 */
function getPrecipitationColor(
  t: number,
  scheme: 'precipitation' | 'rainbow' | 'blues'
): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  
  if (scheme === 'blues') {
    // 蓝色渐变
    return [
      Math.round(50 + t * 100),
      Math.round(100 + t * 100),
      Math.round(200 + t * 55)
    ];
  } else if (scheme === 'rainbow') {
    // 彩虹色
    const h = (1 - t) * 240;
    return hslToRgb(h / 360, 1, 0.5);
  } else {
    // 降水配色（浅蓝 → 深蓝 → 紫 → 红）
    const stops: [number, [number, number, number]][] = [
      [0, [173, 216, 230]],    // 浅蓝
      [0.25, [100, 149, 237]],   // 中蓝
      [0.5, [75, 0, 130]],       // 紫
      [0.75, [220, 20, 60]],     // 深红
      [1, [255, 0, 0]],          // 红
    ];
    return interpolateColorStops(t, stops);
  }
}

/**
 * 颜色插值
 */
function interpolateColorStops(
  t: number,
  stops: [number, [number, number, number]][]
): [number, number, number] {
  for (let i = 0; i < stops.length - 1; i++) {
    const [t1, c1] = stops[i];
    const [t2, c2] = stops[i + 1];
    if (t >= t1 && t <= t2) {
      const k = (t - t1) / (t2 - t1);
      return [
        Math.round(c1[0] + k * (c2[0] - c1[0])),
        Math.round(c1[1] + k * (c2[1] - c1[1])),
        Math.round(c1[2] + k * (c2[2] - c1[2])),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * HSL 转 RGB
 */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  let r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1/3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1/3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/**
 * 从 GeoJSON 点要素提取降水站点数据
 */
export function extractStationsFromGeoJSON(
  features: any[],
  valueField: string = 'precip_mm'
): PrecipitationStation[] {
  const stations: PrecipitationStation[] = [];
  
  for (const feature of features) {
    if (feature.geometry?.type === 'Point') {
      const [lng, lat] = feature.geometry.coordinates;
      const value = feature.properties?.[valueField];
      
      if (typeof value === 'number' && !isNaN(value)) {
        stations.push({
          lng,
          lat,
          value,
          id: feature.properties?.id || `station-${Date.now()}-${Math.random()}`,
          name: feature.properties?.name,
        });
      }
    }
  }
  
  return stations;
}

/**
 * 计算降水-地形剖面
 */
export function calculatePrecipitationProfile(
  interpolationResult: InterpolationResult,
  start: [number, number],
  end: [number, number],
  numSamples: number = 100
): { distance: number; precipitation: number | null }[] {
  const [west, south, east, north] = interpolationResult.bbox;
  
  // 防止除零
  const dx = interpolationResult.width > 1 ? (east - west) / (interpolationResult.width - 1) : 0;
  const dy = interpolationResult.height > 1 ? (north - south) / (interpolationResult.height - 1) : 0;
  
  const profile: { distance: number; precipitation: number | null }[] = [];
  const totalDist = Math.sqrt(
    Math.pow(end[0] - start[0], 2) + Math.pow(end[1] - start[1], 2)
  );
  
  for (let i = 0; i < numSamples; i++) {
    const t = i / (numSamples - 1);
    const lng = start[0] + (end[0] - start[0]) * t;
    const lat = start[1] + (end[1] - start[1]) * t;
    
    // 找到最近的栅格点
    const col = Math.round((lng - west) / dx);
    const row = Math.round((north - lat) / dy);
    
    let precipitation: number | null = null;
    if (row >= 0 && row < interpolationResult.height && 
        col >= 0 && col < interpolationResult.width) {
      const value = interpolationResult.data[row][col];
      if (!isNaN(value)) {
        precipitation = value;
      }
    }
    
    profile.push({
      distance: totalDist * t,
      precipitation,
    });
  }
  
  return profile;
}

/**
 * 生成示例降水站点数据（中国东部城市）
 */
export function generateDemoPrecipitationData(): PrecipitationStation[] {
  return [
    { lng: 116.4, lat: 39.9, value: 600, name: '北京' },
    { lng: 121.5, lat: 31.2, value: 1100, name: '上海' },
    { lng: 113.3, lat: 23.1, value: 1700, name: '广州' },
    { lng: 114.1, lat: 22.3, value: 2200, name: '香港' },
    { lng: 104.1, lat: 30.7, value: 900, name: '成都' },
    { lng: 108.9, lat: 34.3, value: 600, name: '西安' },
    { lng: 120.2, lat: 30.3, value: 1400, name: '杭州' },
    { lng: 118.8, lat: 32.0, value: 1000, name: '南京' },
    { lng: 114.3, lat: 30.6, value: 1200, name: '武汉' },
    { lng: 113.0, lat: 28.2, value: 1500, name: '长沙' },
    { lng: 121.6, lat: 25.0, value: 1800, name: '台北' },
    { lng: 110.3, lat: 20.0, value: 1600, name: '海口' },
    { lng: 102.7, lat: 25.0, value: 1000, name: '昆明' },
    { lng: 87.6, lat: 43.8, value: 200, name: '乌鲁木齐' },
    { lng: 126.5, lat: 45.8, value: 500, name: '哈尔滨' },
  ];
}

/**
 * 计算 BBox 从站点数据
 */
export function calculateBBoxFromStations(
  stations: PrecipitationStation[],
  padding: number = 2
): [number, number, number, number] {
  let minLng = Infinity, maxLng = -Infinity;
  let minLat = Infinity, maxLat = -Infinity;
  
  for (const station of stations) {
    minLng = Math.min(minLng, station.lng);
    maxLng = Math.max(maxLng, station.lng);
    minLat = Math.min(minLat, station.lat);
    maxLat = Math.max(maxLat, station.lat);
  }
  
  return [
    minLng - padding,
    minLat - padding,
    maxLng + padding,
    maxLat + padding,
  ];
}

// 为了保持向后兼容的别名
export function extractStationsFromLayer(featureCollection: any): PrecipitationStation[] {
  return extractStationsFromGeoJSON(featureCollection.features || []);
}

export function generateDemoPrecipStations() {
  const stations = generateDemoPrecipitationData();
  const bbox = calculateBBoxFromStations(stations);
  
  const featureCollection = {
    type: 'FeatureCollection',
    features: stations.map(station => ({
      type: 'Feature',
      properties: {
        name: station.name,
        precip_mm: station.value,
      },
      geometry: {
        type: 'Point',
        coordinates: [station.lng, station.lat],
      },
    })),
  };
  
  return { stations, featureCollection, bbox };
}

export function renderPrecipToImage(
  result: InterpolationResult,
  colorScheme: 'precipitation' | 'rainbow' | 'blue' = 'precipitation'
): string {
  const scheme = colorScheme === 'blue' ? 'blues' : colorScheme;
  return renderInterpolationToImage(result, scheme);
}
