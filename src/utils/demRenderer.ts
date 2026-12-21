/**
 * DEM 可视化渲染器
 * 将 DEM 高程数据渲染成可在地图上显示的图像
 * 支持以下渲染样式：
 * - elevation: 高程颜色渐变
 * - hillshade: 山体阴影
 * - slope: 坡度图
 * - aspect: 坡向图
 * - composite: 组合渲染（高程+山体阴影）
 */
import type { DEMData, DEMRenderOptions, DEMColorScheme } from '../types';
import { aspectFromGradients } from './terrain/aspect';

// 配色方案定义：返回 0-1 范围内的归一化值对应的 RGB
type ColorMapper = (t: number) => [number, number, number];

const COLOR_SCHEMES: Record<DEMColorScheme, ColorMapper> = {
  // 地形配色：蓝→绿→黄→棕→白
  terrain: (t: number) => {
    if (t < 0.15) {
      // 深蓝→浅蓝
      const k = t / 0.15;
      return [Math.round(70 + k * 100), Math.round(130 + k * 70), Math.round(180 + k * 75)];
    } else if (t < 0.4) {
      // 浅蓝→绿
      const k = (t - 0.15) / 0.25;
      return [Math.round(170 - k * 100), Math.round(200 + k * 30), Math.round(255 - k * 200)];
    } else if (t < 0.7) {
      // 绿→黄
      const k = (t - 0.4) / 0.3;
      return [Math.round(70 + k * 180), Math.round(230 - k * 50), Math.round(55 - k * 30)];
    } else if (t < 0.9) {
      // 黄→棕
      const k = (t - 0.7) / 0.2;
      return [Math.round(250 - k * 100), Math.round(180 - k * 80), Math.round(25 + k * 30)];
    } else {
      // 棕→近白（与 colorRamps 的 #f5f1ec 对齐，避免高值区纯白不可见）
      const k = (t - 0.9) / 0.1;
      return [Math.round(150 + k * 95), Math.round(100 + k * 141), Math.round(55 + k * 181)];
    }
  },
  // 灰度
  grayscale: (t: number) => {
    const v = Math.round(t * 255);
    return [v, v, v];
  },
  // 彩虹
  rainbow: (t: number) => {
    const h = (1 - t) * 240; // 0-240（红到蓝反转）
    return hslToRgb(h / 360, 1, 0.5);
  },
  // Viridis（科学可视化常用）
  viridis: (t: number) => {
    // 简化的 Viridis 配色
    const stops: [number, [number, number, number]][] = [
      [0, [68, 1, 84]],
      [0.25, [59, 82, 139]],
      [0.5, [33, 144, 141]],
      [0.75, [94, 201, 98]],
      [1, [253, 231, 37]],
    ];
    return interpolateStops(t, stops);
  },
  // 红绿（坡度常用）
  redgreen: (t: number) => {
    if (t < 0.5) {
      const k = t / 0.5;
      return [Math.round(k * 255), 255, 0];
    } else {
      const k = (t - 0.5) / 0.5;
      return [255, Math.round(255 - k * 255), 0];
    }
  },
  // 大地色（接近真实地形）
  earth: (t: number) => {
    const stops: [number, [number, number, number]][] = [
      [0, [0, 100, 0]],
      [0.3, [120, 150, 70]],
      [0.6, [180, 150, 100]],
      [0.85, [150, 100, 70]],
      [1, [245, 241, 236]],
    ];
    return interpolateStops(t, stops);
  },
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  let r: number, g: number, b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number): number => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function interpolateStops(
  t: number,
  stops: [number, [number, number, number]][]
): [number, number, number] {
  if (t <= stops[0][0]) return stops[0][1];
  if (t >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
  
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * k),
        Math.round(c0[1] + (c1[1] - c0[1]) * k),
        Math.round(c0[2] + (c1[2] - c0[2]) * k),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * 计算单个像元的坡度（度）
 * 使用 3x3 邻域 Horn 算法
 */
function computeSlope(
  elevations: number[][],
  row: number,
  col: number,
  cellSizeX: number,
  cellSizeY: number,
  noDataValue: number,
  latDeg: number
): number {
  const h = elevations.length;
  const w = elevations[0].length;
  
  if (row <= 0 || row >= h - 1 || col <= 0 || col >= w - 1) return 0;
  
  // 获取邻域 9 个高程值
  const get = (r: number, c: number): number => {
    const v = elevations[r][c];
    return v === noDataValue ? elevations[row][col] : v;
  };
  
  const a = get(row - 1, col - 1);
  const b = get(row - 1, col);
  const c0 = get(row - 1, col + 1);
  const d = get(row, col - 1);
  const f = get(row, col + 1);
  const g = get(row + 1, col - 1);
  const h0 = get(row + 1, col);
  const i = get(row + 1, col + 1);
  
  // Horn 算法（3 度纬度差对应约 111000 米）
  // cellSize 是度，转换为米：1 度 ≈ 111320 米
  const metersPerDegX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const metersPerDegY = 110540;
  const dx = cellSizeX * metersPerDegX;
  const dy = cellSizeY * metersPerDegY;
  
  const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
  const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
  
  const slopeRad = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
  return (slopeRad * 180) / Math.PI;
}

/**
 * 计算单个像元的坡向（度，0-360，正北为 0，顺时针）
 */
function computeAspect(
  elevations: number[][],
  row: number,
  col: number,
  cellSizeX: number,
  cellSizeY: number,
  noDataValue: number,
  latDeg: number
): number {
  const h = elevations.length;
  const w = elevations[0].length;
  
  if (row <= 0 || row >= h - 1 || col <= 0 || col >= w - 1) return -1;
  
  const get = (r: number, c: number): number => {
    const v = elevations[r][c];
    return v === noDataValue ? elevations[row][col] : v;
  };
  
  const a = get(row - 1, col - 1);
  const b = get(row - 1, col);
  const c0 = get(row - 1, col + 1);
  const d = get(row, col - 1);
  const f = get(row, col + 1);
  const g = get(row + 1, col - 1);
  const h0 = get(row + 1, col);
  const i = get(row + 1, col + 1);
  
  const metersPerDegX = 111320 * Math.cos((latDeg * Math.PI) / 180);
  const metersPerDegY = 110540;
  const dx = cellSizeX * metersPerDegX;
  const dy = cellSizeY * metersPerDegY;
  
  const dzdx = ((c0 + 2 * f + i) - (a + 2 * d + g)) / (8 * dx);
  const dzdy = ((g + 2 * h0 + i) - (a + 2 * b + c0)) / (8 * dy);
  
  // 与植物因子共用同一坡向实现（ESRI 标准四象限映射），避免两套公式漂移
  return aspectFromGradients(dzdx, dzdy);
}

/**
 * 计算山体阴影值 (0-1)
 */
function computeHillshade(
  elevations: number[][],
  row: number,
  col: number,
  cellSizeX: number,
  cellSizeY: number,
  noDataValue: number,
  azimuthDeg: number,
  altitudeDeg: number,
  zFactor: number,
  latDeg: number
): number {
  const slope = computeSlope(elevations, row, col, cellSizeX, cellSizeY, noDataValue, latDeg);
  const aspect = computeAspect(elevations, row, col, cellSizeX, cellSizeY, noDataValue, latDeg);
  
  if (aspect < 0) return 1;
  
  const slopeRad = (slope * Math.PI) / 180 * zFactor;
  const aspectRad = (aspect * Math.PI) / 180;
  const azimuthRad = ((360 - azimuthDeg + 90) * Math.PI) / 180;
  const altitudeRad = (altitudeDeg * Math.PI) / 180;
  
  const shaded =
    Math.cos(altitudeRad) * Math.cos(slopeRad) +
    Math.sin(altitudeRad) * Math.sin(slopeRad) * Math.cos(azimuthRad - aspectRad);
  
  return Math.max(0, Math.min(1, shaded));
}

/**
 * 渲染 DEM 为 PNG 图片 Data URL
 */
export function renderDEMToImage(
  dem: DEMData,
  options: DEMRenderOptions
): string {
  const { noDataValue, stats, bbox } = dem;
  let { width, height } = dem;
  let elevations = dem.elevations;
  let cellSize = dem.cellSize;

  // 超大 DEM 预览抽稀：只降低预览图分辨率，demData 本身保持全分辨率（分析/导出不受影响）
  const previewMax = options.previewMaxSize ?? 0;
  if (previewMax > 0 && Math.max(width, height) > previewMax) {
    const stride = Math.ceil(Math.max(width, height) / previewMax);
    const tw = Math.max(1, Math.floor(width / stride));
    const th = Math.max(1, Math.floor(height / stride));
    const sampled: number[][] = new Array(th);
    for (let r = 0; r < th; r++) {
      const src = elevations[r * stride];
      if (!src) {
        sampled[r] = new Array<number>(tw).fill(Number.NaN);
        continue;
      }
      const row = new Array<number>(tw);
      for (let c = 0; c < tw; c++) row[c] = src[c * stride] as number;
      sampled[r] = row;
    }
    elevations = sampled;
    width = tw;
    height = th;
    cellSize = { x: cellSize.x * stride, y: cellSize.y * stride };
  }

  const maxLat = bbox[3];
  const colorMapper = COLOR_SCHEMES[options.colorScheme] || COLOR_SCHEMES.terrain;
  
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  
  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;
  
  const range = stats.max - stats.min || 1;
  
  const azimuth = options.hillshadeAzimuth ?? 315;
  const altitude = options.hillshadeAltitude ?? 45;
  const zFactor = options.verticalExaggeration ?? 1;
  
  for (let row = 0; row < height; row++) {
    const latDeg = maxLat - (row + 0.5) * cellSize.y;
    for (let col = 0; col < width; col++) {
      const v = elevations[row][col];
      const idx = (row * width + col) * 4;
      
      // NoData 透明
      if (v === noDataValue || !Number.isFinite(v)) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }
      
      let r = 0, g = 0, b = 0;
      
      switch (options.style) {
        case 'elevation': {
          const t = (v - stats.min) / range;
          [r, g, b] = colorMapper(Math.max(0, Math.min(1, t)));
          break;
        }
        case 'hillshade': {
          const sh = computeHillshade(
            elevations, row, col,
            cellSize.x, cellSize.y,
            noDataValue, azimuth, altitude, zFactor, latDeg
          );
          const v2 = Math.round(sh * 255);
          r = g = b = v2;
          break;
        }
        case 'slope': {
          const slope = computeSlope(
            elevations, row, col,
            cellSize.x, cellSize.y,
            noDataValue, latDeg
          );
          const t = Math.min(slope / 60, 1); // 0-60° 归一化
          [r, g, b] = colorMapper(t);
          break;
        }
        case 'aspect': {
          const aspect = computeAspect(
            elevations, row, col,
            cellSize.x, cellSize.y,
            noDataValue, latDeg
          );
          if (aspect < 0) {
            r = g = b = 128; // 平地
          } else {
            const t = aspect / 360;
            [r, g, b] = COLOR_SCHEMES.rainbow(t);
          }
          break;
        }
        case 'composite': {
          // 高程颜色 × 山体阴影
          const t = (v - stats.min) / range;
          const [er, eg, eb] = colorMapper(Math.max(0, Math.min(1, t)));
          const sh = computeHillshade(
            elevations, row, col,
            cellSize.x, cellSize.y,
            noDataValue, azimuth, altitude, zFactor, latDeg
          );
          // 阴影叠加：min 0.4，max 1.0
          const shadeFactor = 0.4 + sh * 0.6;
          r = Math.round(er * shadeFactor);
          g = Math.round(eg * shadeFactor);
          b = Math.round(eb * shadeFactor);
          break;
        }
        default: {
          const t = (v - stats.min) / range;
          [r, g, b] = colorMapper(Math.max(0, Math.min(1, t)));
        }
      }
      
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * 生成等高线（GeoJSON FeatureCollection）
 * 使用简单的 marching squares 算法
 */
/**
 * 根据高程范围推荐等高线间隔
 * 目标约 10 条等高线，取 1-2-5 序列取整（1/2/5 x 10^k）
 * 当 range 过小（< 等高距）时 marching squares 无法产出任何等高线，
 * 导入新数据时应使用本函数自动推荐合理间隔
 */
export function suggestContourInterval(range: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const candidates = [magnitude, magnitude * 2, magnitude * 5, magnitude * 10];
  for (const c of candidates) {
    if (c >= raw - 1e-9) return c;
  }
  return magnitude * 10;
}

/**
 * 在指定地理坐标采样高程
 */
export function sampleElevation(dem: DEMData, lng: number, lat: number): number | null {
  const { bbox, width, height, elevations, noDataValue } = dem;
  const [minX, minY, maxX, maxY] = bbox;
  
  if (lng < minX || lng > maxX || lat < minY || lat > maxY) {
    return null;
  }
  
  const col = Math.floor(((lng - minX) / (maxX - minX)) * (width - 1));
  const row = Math.floor(((maxY - lat) / (maxY - minY)) * (height - 1));
  
  const v = elevations[row]?.[col];
  if (v === undefined || v === noDataValue) return null;
  
  return v;
}

/**
 * 沿一条线路径采样高程剖面
 */
export function sampleElevationProfile(
  dem: DEMData,
  start: [number, number],
  end: [number, number],
  numSamples: number = 100
): { distance: number; elevation: number | null }[] {
  const profile: { distance: number; elevation: number | null }[] = [];
  
  const totalDist = Math.sqrt(
    Math.pow(end[0] - start[0], 2) + Math.pow(end[1] - start[1], 2)
  );
  
  for (let i = 0; i < numSamples; i++) {
    const t = i / (numSamples - 1);
    const lng = start[0] + (end[0] - start[0]) * t;
    const lat = start[1] + (end[1] - start[1]) * t;
    profile.push({
      distance: totalDist * t,
      elevation: sampleElevation(dem, lng, lat),
    });
  }
  
  return profile;
}

export interface ContourProcessingOptions {
  preSmoothing?: { enabled: boolean; kernelSize: 3 | 5 | 7 };
  vectorSmoothing?: { enabled: boolean; iterations: 1 | 2 | 3 };
  simplification?: { enabled: boolean; algo: 'visvalingam' | 'douglas-peucker'; epsilon: number };
}

export interface ContourProcessingResult {
  featureCollection: any;
  nodeCountBefore: number;
  nodeCountAfter: number;
}

