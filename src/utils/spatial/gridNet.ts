/**
 * 方里网（Projected Grid / Grid Net）构建
 *
 * 适用场景：数据使用投影坐标系（PCS）时，制图应绘制「方里网」——按东坐标 / 北坐标
 * 的整公里（米）间隔生成网格，标注为米制数值，而不是经纬度。
 *
 * 实现要点：
 * 1. 视野四角与边界采样点先反算到目标 PCS，得到投影坐标范围（矩形在 PCS 下是曲边四边形，
 *    因此取包络范围）；
 * 2. 按 1 / 2 / 5 × 10^k 取「整」间隔，使屏幕间距接近 130px；
 * 3. 每条网格线在 PCS 下为直线，采样后正算回 WGS84，交给 Leaflet 绘制（投影后略有弯曲）；
 * 4. 标注位置取该线在容器内最靠上 / 最靠左的采样点。
 */
import L from 'leaflet';
import proj4 from 'proj4';
import { resolveCrs } from './crsRegistry';
import type { GraticuleData, GraticuleLine } from '../graticule';

/** Web 墨卡托可安全显示的最大纬度 */
const MAX_LAT = 85;
/** 每条网格线的采样点数（越高越贴合曲边） */
const SAMPLES = 24;
/** 目标屏幕间距（px） */
const TARGET_PX = 130;

const clampLat = (lat: number): number => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));

interface Extent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** 视野边界采样 → 目标 PCS 包络范围 */
function projectedExtent(map: L.Map, crs: string): Extent {
  const b = map.getBounds();
  const south = clampLat(b.getSouth());
  const north = clampLat(b.getNorth());
  const west = b.getWest();
  const east = b.getEast();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const push = (lng: number, lat: number) => {
    try {
      const [x, y] = proj4('EPSG:4326', crs, [lng, clampLat(lat)]) as [number, number];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    } catch {
      /* 单点越界忽略，不影响整体范围 */
    }
  };

  const N = 16;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const lng = west + (east - west) * t;
    push(lng, south);
    push(lng, north);
    const lat = south + (north - south) * t;
    push(west, lat);
    push(east, lat);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    throw new Error(`坐标系 ${crs} 无法覆盖当前视野，无法生成方里网`);
  }
  return { minX, maxX, minY, maxY };
}

/** 取 1 / 2 / 5 × 10^k 的「整」间隔，使屏幕间距接近 TARGET_PX */
function pickMetreStep(spanMetres: number, pixels: number): number {
  const raw = (spanMetres / Math.max(pixels, 1)) * TARGET_PX;
  if (!Number.isFinite(raw) || raw <= 0) return 1000;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const n of [1, 2, 5]) {
    if (n * pow >= raw) return n * pow;
  }
  return 10 * pow;
}

/** 单条网格线的采样点（PCS 直线 → WGS84 折线），返回容器像素与经纬度 */
function sampleLine(
  map: L.Map,
  crs: string,
  fixedIsEasting: boolean,
  fixed: number,
  from: number,
  to: number,
): { coords: [number, number][]; points: L.Point[] } {
  const coords: [number, number][] = [];
  const points: L.Point[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const v = from + ((to - from) * i) / SAMPLES;
    const src: [number, number] = fixedIsEasting ? [fixed, v] : [v, fixed];
    let lngLat: [number, number];
    try {
      lngLat = proj4(crs, 'EPSG:4326', src) as [number, number];
    } catch {
      continue;
    }
    const [lng, lat] = lngLat;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (Math.abs(lat) > MAX_LAT || Math.abs(lng) > 180) continue;
    coords.push([lat, lng]);
    points.push(map.latLngToContainerPoint([lat, lng]));
  }
  return { coords, points };
}

/**
 * 构建投影坐标系方里网
 * @param map Leaflet 地图实例
 * @param crsCode 目标投影坐标系（EPSG:xxxx）
 * @param preferredStep 固定间隔（米），0 表示自适应
 */
export function buildProjGrid(map: L.Map, crsCode: string, preferredStep = 0): GraticuleData {
  const info = resolveCrs(crsCode);
  if (info.type !== 'PCS') {
    throw new Error(`${info.code} 是地理坐标系，无法生成方里网（请选择投影坐标系，如 EPSG:4549）`);
  }

  const ext = projectedExtent(map, info.code);
  const size = map.getSize();
  const stepX = preferredStep > 0 ? preferredStep : pickMetreStep(ext.maxX - ext.minX, size.x);
  const stepY = preferredStep > 0 ? preferredStep : pickMetreStep(ext.maxY - ext.minY, size.y);

  const lines: GraticuleLine[] = [];
  const meridianLabels: GraticuleData['meridianLabels'] = [];
  const parallelLabels: GraticuleData['parallelLabels'] = [];

  // 东坐标（竖线，kind = meridian）
  const startE = Math.ceil(ext.minX / stepX) * stepX;
  for (let e = startE; e <= ext.maxX; e += stepX) {
    const { coords, points } = sampleLine(map, info.code, true, e, ext.minY, ext.maxY);
    if (coords.length < 2) continue;
    lines.push({ value: e, kind: 'meridian', coords });
    // 标注点取最靠上的采样点
    let top = 0;
    for (let i = 1; i < points.length; i++) if (points[i].y < points[top].y) top = i;
    meridianLabels.push({ value: e, x: points[top].x, y: Math.max(0, points[top].y) });
  }

  // 北坐标（横线，kind = parallel）
  const startN = Math.ceil(ext.minY / stepY) * stepY;
  for (let n = startN; n <= ext.maxY; n += stepY) {
    const { coords, points } = sampleLine(map, info.code, false, n, ext.minX, ext.maxX);
    if (coords.length < 2) continue;
    lines.push({ value: n, kind: 'parallel', coords });
    // 标注点取最靠左的采样点
    let left = 0;
    for (let i = 1; i < points.length; i++) if (points[i].x < points[left].x) left = i;
    parallelLabels.push({ value: n, x: Math.max(0, points[left].x), y: points[left].y });
  }

  return {
    lines,
    step: stepX,
    mode: 'proj',
    unit: 'metre',
    meridianLabels,
    parallelLabels,
  };
}

/** 判断某个 CRS 是否可用于方里网（供 UI 提示，不抛错） */
export function isProjectedCrs(crsCode: string): boolean {
  try {
    return resolveCrs(crsCode).type === 'PCS';
  } catch {
    return false;
  }
}
