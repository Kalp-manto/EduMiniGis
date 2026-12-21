/**
 * 大要素线图层的高性能 Canvas 渲染层
 *
 * 背景：Leaflet 默认逐要素创建 L.Polyline（Canvas/SVG 渲染器）。等高线在大范围 DEM
 * 细等高距下可能达到上万条折线、几十万顶点，逐要素建层 + 每次缩放重绘会明显卡顿。
 *
 * 本图层直接接管「整层线要素」的绘制：
 * - 每个要素仍是一条独立折线（保留完整几何、属性与导出能力，不抽稀数据本身）
 * - 一次性把经纬度投影到 zoom=0 的世界像素（EPSG:3857 用等价公式，避免逐点创建对象）
 * - 绘制时只做「视口裁剪 + 屏幕空间顶点抽稀」：低缩放时跳过亚像素级密集顶点，
 *   放大后自动恢复全部细节，几何观感不变
 * - 同一组样式的要素合并到一次 canvas stroke 中，大幅降低 JS 对象与重绘开销
 * - 支持点击拾取（8px 容差，触屏也可用）
 */

import L from 'leaflet';
import type { Feature, LineString, MultiLineString } from 'geojson';

export interface FastLineStyle {
  color: string;
  weight: number;
  opacity: number;
  dashArray: number[];
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
}

export interface FastLineLayerOptions {
  /** 目标 pane 名称；不传则使用 overlayPane */
  pane?: string;
  /** 逐要素解析画布样式 */
  styleOf: (feature: Feature) => FastLineStyle;
  /** 可选可见性过滤（如隐藏子图层） */
  filter?: (feature: Feature) => boolean;
  /** 点击命中折线时回调 */
  onFeatureClick?: (feature: Feature) => void;
  /** 图层 id，用于调试与 E2E 标记 */
  layerId?: string;
}

interface ProjectedLine {
  feature: Feature;
  index: number;
  parts: Float64Array[];
  bbox: [number, number, number, number];
}

interface ProjectedGeometry {
  crsKey: string;
  items: ProjectedLine[];
  vertexCount: number;
}

interface StyleGroup {
  style: FastLineStyle;
  key: string;
  items: ProjectedLine[];
}

interface LineSetInfo {
  eligible: boolean;
  featureCount: number;
  vertexCount: number;
}

const EMPTY_STYLE: FastLineStyle = {
  color: '#8a5a2b',
  weight: 3,
  opacity: 1,
  dashArray: [],
  lineCap: 'round',
  lineJoin: 'round',
};

/** 大要素线图层阈值：达到任一阈值且全部为线几何时启用高性能 Canvas 路径 */
export const FAST_LINE_MIN_FEATURES = 256;
export const FAST_LINE_MIN_VERTICES = 50_000;

const lineSetCache = new WeakMap<Feature[], LineSetInfo>();
const geometryCache = new WeakMap<Feature[], ProjectedGeometry>();

/** 判断一个要素数组是否适合走高性能线渲染（全部为 LineString / MultiLineString 且数量或顶点数较大） */
export function isLargeLineFeatureSet(features: Feature[] | undefined | null): boolean {
  if (!features || features.length === 0) return false;
  const cached = lineSetCache.get(features);
  if (cached) return cached.eligible;

  let vertexCount = 0;
  let eligible = true;
  for (const feature of features) {
    const geometry = feature?.geometry;
    if (!geometry) continue;
    if (geometry.type === 'LineString') {
      vertexCount += geometry.coordinates.length;
    } else if (geometry.type === 'MultiLineString') {
      for (const part of geometry.coordinates) vertexCount += part.length;
    } else {
      eligible = false;
      break;
    }
  }
  eligible = eligible && (features.length >= FAST_LINE_MIN_FEATURES || vertexCount >= FAST_LINE_MIN_VERTICES);
  lineSetCache.set(features, { eligible, featureCount: features.length, vertexCount });
  return eligible;
}

function normalizeDashArray(dash: string | number[] | undefined | null): number[] {
  if (!dash) return [];
  if (Array.isArray(dash)) {
    return dash.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  }
  return String(dash)
    .split(/[ ,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** Leaflet PathOptions → Canvas 线样式 */
export function toFastLineStyle(options: L.PathOptions): FastLineStyle {
  const color = typeof options.color === 'string' ? options.color : EMPTY_STYLE.color;
  const weight =
    typeof options.weight === 'number' && Number.isFinite(options.weight)
      ? options.weight
      : EMPTY_STYLE.weight;
  const opacity =
    typeof options.opacity === 'number' && Number.isFinite(options.opacity) ? options.opacity : 1;
  const dashArray = normalizeDashArray(options.dashArray as string | number[] | undefined);
  const lineCap = (options.lineCap as CanvasLineCap) || 'round';
  const lineJoin = (options.lineJoin as CanvasLineJoin) || 'round';
  return { color, weight, opacity, dashArray, lineCap, lineJoin };
}

interface Projector {
  project: (lng: number, lat: number, out: Float64Array, offset: number) => void;
}

/**
 * 生成 zoom=0 世界像素投影器。
 * EPSG:3857（含 EPSG:900913）用与 Leaflet SphericalMercator 等价的解析公式，
 * 避免每个顶点创建 LatLng/Point 对象；其他 CRS 回退 Leaflet CRS 投影。
 */
function createProjector(map: L.Map): Projector {
  const crs = map.options.crs ?? L.CRS.EPSG3857;
  const code = crs.code || '';
  if (code === 'EPSG:3857' || code === 'EPSG:900913') {
    const MAX_LAT = 85.0511287798;
    const RAD = Math.PI / 180;
    const Y_SCALE = 64 / Math.PI;
    return {
      project(lng, lat, out, offset) {
        const clamped = lat > MAX_LAT ? MAX_LAT : lat < -MAX_LAT ? -MAX_LAT : lat;
        const sin = Math.sin(clamped * RAD);
        out[offset] = 128 + (lng * 256) / 360;
        out[offset + 1] = 128 - Y_SCALE * Math.log((1 + sin) / (1 - sin));
      },
    };
  }
  return {
    project(lng, lat, out, offset) {
      const p = crs.latLngToPoint({ lat, lng } as L.LatLng, 0);
      out[offset] = p.x;
      out[offset + 1] = p.y;
    },
  };
}

/** 投影几何缓存：features 数组不变（仅样式变化）时复用投影结果 */
function getProjectedGeometry(map: L.Map, features: Feature[]): ProjectedGeometry {
  const crsKey = (map.options.crs ?? L.CRS.EPSG3857).code || 'custom';
  const cached = geometryCache.get(features);
  if (cached && cached.crsKey === crsKey) return cached;

  const projector = createProjector(map);
  const items: ProjectedLine[] = [];
  let vertexCount = 0;

  for (let index = 0; index < features.length; index++) {
    const feature = features[index];
    const geometry = feature?.geometry as LineString | MultiLineString | null | undefined;
    if (!geometry) continue;
    const rawParts: number[][][] =
      geometry.type === 'LineString'
        ? [geometry.coordinates as number[][]]
        : geometry.type === 'MultiLineString'
          ? (geometry.coordinates as number[][][])
          : [];
    if (rawParts.length === 0) continue;

    const parts: Float64Array[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const raw of rawParts) {
      const n = raw?.length ?? 0;
      if (n < 2) continue;
      const flat = new Float64Array(n * 2);
      let ok = true;
      for (let i = 0; i < n; i++) {
        const lng = raw[i]?.[0];
        const lat = raw[i]?.[1];
        if (
          typeof lng !== 'number' ||
          typeof lat !== 'number' ||
          !Number.isFinite(lng) ||
          !Number.isFinite(lat)
        ) {
          ok = false;
          break;
        }
        projector.project(lng, lat, flat, i * 2);
      }
      if (!ok) continue;
      for (let i = 0; i < n; i++) {
        const x = flat[i * 2];
        const y = flat[i * 2 + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      parts.push(flat);
      vertexCount += n;
    }

    if (parts.length > 0 && Number.isFinite(minX)) {
      items.push({ feature, index, parts, bbox: [minX, minY, maxX, maxY] });
    }
  }

  const result: ProjectedGeometry = { crsKey, items, vertexCount };
  geometryCache.set(features, result);
  return result;
}

/** 把一条投影折线追加到当前 canvas path（含屏幕空间顶点抽稀，始终保留首尾点） */
function appendFeaturePath(
  ctx: CanvasRenderingContext2D,
  parts: Float64Array[],
  scale: number,
  offX: number,
  offY: number,
  minDistSq: number
): number {
  let drawn = 0;
  for (const arr of parts) {
    const n = arr.length >> 1;
    if (n < 2) continue;
    let lastX = arr[0] * scale + offX;
    let lastY = arr[1] * scale + offY;
    ctx.moveTo(lastX, lastY);
    drawn += 1;
    for (let i = 1; i < n; i++) {
      const px = arr[i * 2] * scale + offX;
      const py = arr[i * 2 + 1] * scale + offY;
      if (i === n - 1) {
        // 末点必须保留，保证开放折线终点与闭合环闭合
        if (px !== lastX || py !== lastY) {
          ctx.lineTo(px, py);
          drawn += 1;
        }
        break;
      }
      const dx = px - lastX;
      const dy = py - lastY;
      if (dx * dx + dy * dy < minDistSq) continue;
      ctx.lineTo(px, py);
      lastX = px;
      lastY = py;
      drawn += 1;
    }
  }
  return drawn;
}

function pointSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  const ex = px - qx;
  const ey = py - qy;
  return ex * ex + ey * ey;
}

export class FastLineCanvasLayer extends L.Layer {
  private features: Feature[];
  private layerOptions: FastLineLayerOptions;
  private mapRef: L.Map | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private frame = 0;
  private groups: StyleGroup[] = [];
  private featureCount = 0;
  private vertexCount = 0;
  private projector: Projector | null = null;
  private clickHandler: ((feature: Feature) => void) | null;

  constructor(features: Feature[], options: FastLineLayerOptions) {
    super();
    this.features = features;
    this.layerOptions = options;
    this.clickHandler = options.onFeatureClick ?? null;
  }

  /** 更新点击回调（无需重建图层） */
  setClickHandler(handler: ((feature: Feature) => void) | null): void {
    this.clickHandler = handler;
  }

  getStats(): { featureCount: number; vertexCount: number } {
    return { featureCount: this.featureCount, vertexCount: this.vertexCount };
  }

  private buildGroups(map: L.Map): void {
    const projected = getProjectedGeometry(map, this.features);
    this.projector = createProjector(map);
    const styleMap = new Map<string, StyleGroup>();
    let featureCount = 0;
    let vertexCount = 0;

    for (const item of projected.items) {
      if (this.layerOptions.filter && !this.layerOptions.filter(item.feature)) continue;
      const style = this.layerOptions.styleOf(item.feature) ?? EMPTY_STYLE;
      const key = `${style.color}|${style.weight}|${style.opacity}|${style.dashArray.join(',')}|${style.lineCap}|${style.lineJoin}`;
      let group = styleMap.get(key);
      if (!group) {
        group = { style, key, items: [] };
        styleMap.set(key, group);
      }
      group.items.push(item);
      featureCount += 1;
      for (const part of item.parts) vertexCount += part.length >> 1;
    }

    this.groups = Array.from(styleMap.values());
    this.featureCount = featureCount;
    this.vertexCount = vertexCount;
  }

  onAdd(map: L.Map): this {
    this.mapRef = map;
    const canvas = L.DomUtil.create('canvas', 'gis-fast-line-layer') as HTMLCanvasElement;
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    if (this.layerOptions.layerId) canvas.setAttribute('data-fast-line-layer', this.layerOptions.layerId);
    const pane =
      (this.layerOptions.pane ? map.getPane(this.layerOptions.pane) : undefined) ??
      map.getPane('overlayPane') ??
      map.getContainer();
    pane.appendChild(canvas);
    this.canvas = canvas;

    this.buildGroups(map);
    map.on('moveend zoomend resize viewreset', this.scheduleRedraw, this);
    map.on('click', this.handleMapClick, this);
    this.scheduleRedraw();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('moveend zoomend resize viewreset', this.scheduleRedraw, this);
    map.off('click', this.handleMapClick, this);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }
    this.mapRef = null;
    this.projector = null;
    return this;
  }

  private scheduleRedraw = (): void => {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  };

  private viewTransform(map: L.Map): { scale: number; offX: number; offY: number } {
    const scale = Math.pow(2, map.getZoom());
    const origin = map.getPixelOrigin();
    const layerOrigin = map.containerPointToLayerPoint([0, 0]);
    return {
      scale,
      offX: -(origin.x + layerOrigin.x),
      offY: -(origin.y + layerOrigin.y),
    };
  }

  private paint(): void {
    const map = this.mapRef;
    const canvas = this.canvas;
    if (!map || !canvas || !this.projector) return;

    const size = map.getSize();
    const w = Math.max(1, Math.round(size.x));
    const h = Math.max(1, Math.round(size.y));
    const dpr =
      typeof window !== 'undefined' ? Math.min(Math.max(window.devicePixelRatio || 1, 1), 2) : 1;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (this.groups.length === 0) return;

    const { scale, offX, offY } = this.viewTransform(map);
    // 屏幕空间抽稀阈值：0.6px 内的密集顶点在低缩放时合并，放大后自动恢复细节
    const minDistSq = 0.6 * 0.6;

    let maxWeight = 1;
    for (const group of this.groups) {
      if (group.style.weight > maxWeight) maxWeight = group.style.weight;
    }
    const marginPx = maxWeight / 2 + 2;
    const viewMinX = (-offX - marginPx) / scale;
    const viewMaxX = (w - offX + marginPx) / scale;
    const viewMinY = (-offY - marginPx) / scale;
    const viewMaxY = (h - offY + marginPx) / scale;

    const CHUNK_VERTICES = 150_000;
    const CHUNK_FEATURES = 2048;

    for (const group of this.groups) {
      const style = group.style;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.weight;
      ctx.globalAlpha = style.opacity;
      ctx.lineCap = style.lineCap;
      ctx.lineJoin = style.lineJoin;
      ctx.setLineDash(style.dashArray);

      ctx.beginPath();
      let drawnVertices = 0;
      let drawnFeatures = 0;
      for (const item of group.items) {
        const bbox = item.bbox;
        if (
          bbox[2] < viewMinX ||
          bbox[0] > viewMaxX ||
          bbox[3] < viewMinY ||
          bbox[1] > viewMaxY
        ) {
          continue;
        }
        drawnVertices += appendFeaturePath(ctx, item.parts, scale, offX, offY, minDistSq);
        drawnFeatures += 1;
        if (drawnVertices >= CHUNK_VERTICES || drawnFeatures >= CHUNK_FEATURES) {
          ctx.stroke();
          ctx.beginPath();
          drawnVertices = 0;
          drawnFeatures = 0;
        }
      }
      if (drawnFeatures > 0 || drawnVertices > 0) ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
  }

  private handleMapClick = (e: L.LeafletMouseEvent): void => {
    const handler = this.clickHandler;
    const map = this.mapRef;
    if (!handler || !map) return;
    const cp = e.containerPoint ?? map.mouseEventToContainerPoint(e.originalEvent);
    const hit = this.hitTest(cp.x, cp.y);
    if (hit) handler(hit.feature);
  };

  /** 点击拾取：世界坐标包围盒粗筛 + 屏幕空间点到线段距离（8px 容差） */
  private hitTest(px: number, py: number): ProjectedLine | null {
    const map = this.mapRef;
    if (!map) return null;
    const { scale, offX, offY } = this.viewTransform(map);
    const tolerance = 8;
    const tolSq = tolerance * tolerance;
    const wx = (px - offX) / scale;
    const wy = (py - offY) / scale;
    const tolW = tolerance / scale;

    let best: ProjectedLine | null = null;
    let bestDist = tolSq;
    for (const group of this.groups) {
      for (const item of group.items) {
        const b = item.bbox;
        if (
          b[2] < wx - tolW ||
          b[0] > wx + tolW ||
          b[3] < wy - tolW ||
          b[1] > wy + tolW
        ) {
          continue;
        }
        for (const arr of item.parts) {
          const n = arr.length >> 1;
          if (n < 2) continue;
          let x1 = arr[0] * scale + offX;
          let y1 = arr[1] * scale + offY;
          for (let i = 1; i < n; i++) {
            const x2 = arr[i * 2] * scale + offX;
            const y2 = arr[i * 2 + 1] * scale + offY;
            const d = pointSegmentDistSq(px, py, x1, y1, x2, y2);
            if (d < bestDist) {
              bestDist = d;
              best = item;
              if (d < 1) return best;
            }
            x1 = x2;
            y1 = y2;
          }
        }
      }
    }
    return best;
  }
}
