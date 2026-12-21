// 程序化纹理生成：时区、气候（真实柯本 GeoJSON 多边形）、气压带、云层

// ===== 公用坐标系：等距圆柱投影 =====
// u = (lon + 180) / 360  -> x = u * W
// v = (90 - lat) / 180   -> y = v * H

export interface GeneratedTexture {
  canvas: HTMLCanvasElement;
  legend: LegendEntry[];
}

export interface LegendEntry {
  label: string;
  color: string;
  desc: string;
}

// ============================================================
// 1. 时区分布
// ============================================================

/**
 * UTC 偏移 -> 颜色。从冷色(-12)渐变到中性(0)再到暖色(+12)。
 */
export function utcOffsetToColor(offset: number): string {
  // hue: -12 -> 250 (蓝紫), 0 -> 160 (青绿), +12 -> 20 (橙红)
  const hue = 160 - offset * 7.5;
  const clamped = ((hue % 360) + 360) % 360;
  return `hsl(${clamped}, 55%, 52%)`;
}

export function generateTimeZoneTexture(size = 2048): GeneratedTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  const W = canvas.width;
  const H = canvas.height;
  const stripWidth = W / 24;

  // 绘制半透明底
  ctx.fillStyle = 'rgba(0,0,0,0.0)';
  ctx.fillRect(0, 0, W, H);

  // 24 个时区，从 UTC-12 到 UTC+12
  for (let i = 0; i < 24; i++) {
    const offset = i - 12;
    const x0 = i * stripWidth;
    const color = utcOffsetToColor(offset);
    // 主体条带
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x0 + 1, 0, stripWidth - 2, H);

    // 边界线
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(x0, 0, 2, H);
  }
  // 最右边界
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(W - 2, 0, 2, H);
  ctx.globalAlpha = 1;

  const legend: LegendEntry[] = [
    { label: 'UTC-12 ~ UTC-11', color: utcOffsetToColor(-11), desc: '西侧国际日期变更线附近' },
    { label: 'UTC 0（本初子午线）', color: utcOffsetToColor(0), desc: '格林尼治标准时间' },
    { label: 'UTC+8（中国标准时间）', color: utcOffsetToColor(8), desc: '北京时间所在时区' },
    { label: 'UTC+12 ~ UTC+14', color: utcOffsetToColor(12), desc: '东侧最早进入新一天' },
  ];

  return { canvas, legend };
}

// ============================================================
// 2. 气压带（纬度带）
// ============================================================

const LOW_PRESSURE_COLOR = '#ff8a5b';
const HIGH_PRESSURE_COLOR = '#53b7e8';

interface PressureBeltDef {
  name: string;
  type: 'low' | 'high';
  latMin: number;
  latMax: number;
}

const PRESSURE_BELTS: PressureBeltDef[] = [
  { name: '北极高压带', type: 'high', latMin: 78, latMax: 90 },
  { name: '副极地低压带', type: 'low', latMin: 56, latMax: 72 },
  { name: '副热带高压带', type: 'high', latMin: 24, latMax: 38 },
  { name: '赤道低压带', type: 'low', latMin: -6, latMax: 6 },
  { name: '副热带高压带', type: 'high', latMin: -38, latMax: -24 },
  { name: '副极地低压带', type: 'low', latMin: -72, latMax: -56 },
  { name: '南极高压带', type: 'high', latMin: -90, latMax: -78 },
];

export function generatePressureTexture(size = 2048): GeneratedTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  const W = canvas.width;
  const H = canvas.height;

  ctx.clearRect(0, 0, W, H);

  // 纬度 -> y 坐标
  const latToY = (lat: number): number => ((90 - lat) / 180) * H;

  for (const belt of PRESSURE_BELTS) {
    const yTop = latToY(belt.latMax);
    const yBottom = latToY(belt.latMin);
    const color = belt.type === 'low' ? LOW_PRESSURE_COLOR : HIGH_PRESSURE_COLOR;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, yTop, W, yBottom - yTop);
  }
  ctx.globalAlpha = 1;

  // 标注重叠区域的分界虚线
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1;
  for (const lat of [-66, -45, -15, 0, 15, 45, 66]) {
    const y = latToY(lat);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  const legend: LegendEntry[] = [
    { label: '低压带（上升气流）', color: LOW_PRESSURE_COLOR, desc: '赤道低压 / 副极地低压，多阴雨' },
    { label: '高压带（下沉气流）', color: HIGH_PRESSURE_COLOR, desc: '副热带高压 / 极地高压，多晴朗干燥' },
  ];

  return { canvas, legend };
}

// ============================================================
// 3. 气候类型（真实柯本气候分类 GeoJSON 多边形）
// ============================================================

/**
 * 柯本-盖格（Köppen-Geiger）气候分类完整配色。
 * 共 31 个子类型，按五大主类分色族（A 绿 / B 黄红 / C 黄绿 / D 蓝紫 / E 灰白），
 * 数据来源：ArcGIS 提供的真实柯本气候分类矢量（REGION 字段）。
 */
export const CLIMATE_COLORS: Record<string, string> = {
  // A 热带（绿系）
  Af: '#0f5c33', // 热带雨林
  Am: '#2f7d4d', // 热带季风
  Aw: '#5fa84b', // 热带草原
  As: '#8fc06a', // 热带稀树草原（夏干）
  // B 干旱（黄 / 橙 / 红系）
  BWh: '#e23b2e', // 热带沙漠
  BWk: '#ea7d5b', // 冷荒漠
  BSh: '#f2b33a', // 热带半干旱
  BSk: '#eed77b', // 冷半干旱
  // C 温暖温带（黄绿 / 绿系）
  Csa: '#f7c948', // 地中海（热夏）
  Csb: '#ffe58a', // 地中海（暖夏）
  Csc: '#d9c86a', // 地中海（凉夏）
  Cwa: '#9ccc5a', // 副热带湿润（冬干）
  Cwb: '#7cb84a', // 高原亚热带（冬干）
  Cwc: '#4f8f3a', // 冷高原亚热带（冬干）
  Cfa: '#7ec966', // 副热带湿润
  Cfb: '#4fa06f', // 海洋性
  Cfc: '#367a5b', // 亚极地海洋性
  // D 大陆性（蓝 / 紫系）
  Dfa: '#5b8fd4', // 大陆性（热夏）
  Dfb: '#4a7ab8', // 大陆性（暖夏）
  Dfc: '#3a639a', // 亚寒带
  Dfd: '#2b4c7c', // 亚寒带（极寒冬）
  Dsa: '#8b74c9', // 地中海型大陆（热夏）
  Dsb: '#7765b0', // 地中海型大陆（暖夏）
  Dsc: '#635896', // 地中海型大陆（凉夏）
  Dsd: '#50477c', // 地中海型大陆（极寒冬）
  Dwa: '#6fa6d8', // 大陆性（冬干，热夏）
  Dwb: '#5a91c4', // 大陆性（冬干，暖夏）
  Dwc: '#4778a8', // 大陆性（冬干，凉夏）
  Dwd: '#35608c', // 大陆性（冬干，极寒冬）
  // E 极地（灰白 / 冰蓝系）
  ET: '#a9c0d4', // 苔原
  EF: '#e8f2f7', // 冰盖
};

export const CLIMATE_LABELS: Record<string, string> = {
  Af: '热带雨林', Am: '热带季风', Aw: '热带草原', As: '热带稀树草原',
  BWh: '热带沙漠', BWk: '冷荒漠', BSh: '热带半干旱', BSk: '冷半干旱',
  Csa: '地中海气候（热夏）', Csb: '地中海气候（暖夏）', Csc: '地中海气候（凉夏）',
  Cwa: '副热带湿润（冬干）', Cwb: '高原亚热带（冬干）', Cwc: '冷高原亚热带（冬干）',
  Cfa: '副热带湿润', Cfb: '海洋性气候', Cfc: '亚极地海洋性',
  Dfa: '大陆性（热夏）', Dfb: '大陆性（暖夏）', Dfc: '亚寒带气候', Dfd: '亚寒带（极寒冬）',
  Dsa: '地中海型大陆（热夏）', Dsb: '地中海型大陆（暖夏）', Dsc: '地中海型大陆（凉夏）', Dsd: '地中海型大陆（极寒冬）',
  Dwa: '大陆性冬干（热夏）', Dwb: '大陆性冬干（暖夏）', Dwc: '大陆性冬干（凉夏）', Dwd: '大陆性冬干（极寒冬）',
  ET: '苔原气候', EF: '冰盖气候',
};

export interface ClimateGeoJSON {
  type: 'FeatureCollection';
  features: ClimateFeature[];
}

export interface ClimateFeature {
  type: 'Feature';
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
  properties: {
    REGION: string;
  };
}

/**
 * 用真实柯本气候分类 GeoJSON 多边形栅格化等距圆柱投影纹理。
 * 只有陆地具多边形（着色），海洋无多边形自然透明，彻底避免海洋误染。
 */
export function generateClimateTextureFromGeoJSON(
  geojson: ClimateGeoJSON,
  size = 2048,
): GeneratedTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  const W = canvas.width;
  const H = canvas.height;

  const lonToX = (lon: number): number => ((lon + 180) / 360) * W;
  const latToY = (lat: number): number => ((90 - lat) / 180) * H;

  ctx.clearRect(0, 0, W, H);

  const fillRing = (ring: number[][]): void => {
    if (ring.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(lonToX(ring[0][0]), latToY(ring[0][1]));
    for (let i = 1; i < ring.length; i++) {
      ctx.lineTo(lonToX(ring[i][0]), latToY(ring[i][1]));
    }
    ctx.closePath();
    ctx.fill();
  };

  for (const feature of geojson.features) {
    const region = feature.properties?.REGION;
    if (!region) continue;
    const color = CLIMATE_COLORS[region];
    if (!color) continue;

    ctx.globalAlpha = 0.82;
    ctx.fillStyle = color;

    const geometry = feature.geometry;
    if (geometry.type === 'Polygon') {
      const coordinates = geometry.coordinates as number[][][];
      for (const ring of coordinates) fillRing(ring);
    } else if (geometry.type === 'MultiPolygon') {
      const polygons = geometry.coordinates as number[][][][];
      for (const polygon of polygons) {
        for (const ring of polygon) fillRing(ring);
      }
    }
  }
  ctx.globalAlpha = 1;

  // 分组图例（同主类子类型合并展示，保持可读）
  const legend: LegendEntry[] = [
    { label: '热带（A）', color: CLIMATE_COLORS.Af, desc: 'Af 雨林 / Am 季风 / Aw·As 草原' },
    { label: '干旱（B）', color: CLIMATE_COLORS.BWh, desc: 'BWh·BWk 沙漠 / BSh·BSk 半干旱' },
    { label: '地中海气候（C）', color: CLIMATE_COLORS.Csa, desc: 'Csa·Csb·Csc 夏干冬湿' },
    { label: '湿润亚热带（C）', color: CLIMATE_COLORS.Cfa, desc: 'Cfa·Cwa·Cwb·Cwc' },
    { label: '海洋性气候（C）', color: CLIMATE_COLORS.Cfb, desc: 'Cfb·Cfc 温和湿润' },
    { label: '大陆性（D）', color: CLIMATE_COLORS.Dfb, desc: 'Dfa·Dfb·Dfc·Dfd 四季分明' },
    { label: '大陆性冬干（D）', color: CLIMATE_COLORS.Dwb, desc: 'Dwa·Dwb·Dwc·Dwd 冬季少雨' },
    { label: '苔原 / 冰盖（E）', color: CLIMATE_COLORS.ET, desc: 'ET 苔原 / EF 冰盖' },
  ];

  return { canvas, legend };
}

// ============================================================
// 4. 云层（分形噪声）
// ============================================================

function valueNoise2D(
  x: number,
  y: number,
  seed: number,
): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = valueNoise2D(ix, iy, seed);
  const n10 = valueNoise2D(ix + 1, iy, seed);
  const n01 = valueNoise2D(ix, iy + 1, seed);
  const n11 = valueNoise2D(ix + 1, iy + 1, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * smoothNoise(x * frequency, y * frequency, seed + i * 31);
    amplitude *= 0.5;
    frequency *= 2;
  }
  return value;
}

export function generateCloudTexture(size = 1024): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  const W = canvas.width;
  const H = canvas.height;
  const imageData = ctx.createImageData(W, H);
  const data = imageData.data;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // 经度方向无缝：把 x 映射到周期
      const nx = (x / W) * 6;
      const ny = (y / H) * 3;
      const v = fbm(nx, ny, 7, 5);
      const cloudiness = Math.max(0, v - 0.48) * 2.6; // 阈值化出云团
      const c = (cloudiness * 255) | 0;
      const idx = (y * W + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.min(230, c);
    }
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

// ============================================================
// 全球水系 / 河网叠加层（基于黑白水体图 earth-water.png）
// ============================================================

/**
 * 将灰度「水体/河网」位图转换为可叠加到地球的天蓝 RGBA 纹理。
 *
 * 注意：earth-water.png 并非严格黑白二值图，实际灰阶分布为——
 *   - 海洋/大洋：接近纯白（255）
 *   - 陆地：纯黑（0）
 *   - 河流：灰色细线（灰度约 20~180，绝大多数低于 128）
 *
 * 若沿用「v < 128 视为陆地」的硬阈值，河流线会因灰度低于 128 被一并判为陆地而
 * 透明化，导致最终只剩海洋显示蓝色、大陆河流全部消失。
 *
 * 因此这里改用「低阈值 + 按灰度映射 alpha」的策略：
 *   - 灰度 <= LAND_THRESHOLD（含陆地黑色与轻微抗锯齿噪点）→ 完全透明（陆地）
 *   - 灰度 >  LAND_THRESHOLD（海洋白 + 河流灰）→ 天蓝，alpha 随灰度递增：
 *     细流呈现较淡的蓝，海洋/大河呈现更饱和的蓝
 */
export function waterMapToTexture(source: HTMLCanvasElement): HTMLCanvasElement {
  const W = source.width;
  const H = source.height;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');
  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;

  // 陆地判定阈值：低于此值视为陆地/噪点（纯黑=0，抗锯齿残留通常 <12）
  const LAND_THRESHOLD = 12;
  // 河流最淡时的 alpha 与海洋最浓时的 alpha（用于按灰度做渐变）
  const MIN_ALPHA = 110;
  const MAX_ALPHA = 205;

  for (let i = 0; i < d.length; i += 4) {
    const v = d[i]; // r === g === b（图为灰度图）
    if (v <= LAND_THRESHOLD) {
      // 陆地（黑色）→ 完全透明
      d[i + 3] = 0;
    } else {
      // 水体/河网 → 天蓝；灰度越高（越白）颜色越饱和、越不透明
      const strength = (v - LAND_THRESHOLD) / (255 - LAND_THRESHOLD); // 0~1
      d[i] = 0;
      d[i + 1] = 180;
      d[i + 2] = 255;
      d[i + 3] = Math.round(MIN_ALPHA + strength * (MAX_ALPHA - MIN_ALPHA));
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}