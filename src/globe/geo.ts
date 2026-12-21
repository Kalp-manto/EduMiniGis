import * as THREE from 'three';

/** 球半径常量（单位球，便于按尺度叠加图层） */
export const R = 1;

/** 经纬度 → 三维球面点。lat/lng 单位度；lng [-180,180)，lat [-90,90] */
export function latLngToVector3(lat: number, lng: number, radius = R): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180); // 极角
  const theta = (lng + 180) * (Math.PI / 180); // 方位角
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const y = radius * Math.cos(phi);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  return new THREE.Vector3(x, y, z);
}

/** 等距圆柱投影像素坐标。用于把经纬度画进 2D canvas 贴图 */
export function llToPx(lng: number, lat: number, width: number, height: number): [number, number] {
  const x = ((lng + 180) / 360) * width;
  const y = ((90 - lat) / 180) * height;
  return [x, y];
}

/** 创建等距圆柱投影的一次性离屏 canvas */
export function makeEquirectCanvas(width = 1440, height = width / 2): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(0,0,0,0)';
  ctx.clearRect(0, 0, width, height);
  return { canvas, ctx };
}

/** 把 canvas 转成带透明通道的 three 纹理 */
export function canvasToTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** 绘制 lng 线（等距圆柱投影，直竖线） */
export function drawMeridian(ctx: CanvasRenderingContext2D, lng: number, width: number, height: number): void {
  const [x] = llToPx(lng, 0, width, height);
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.stroke();
}

/** 绘制 lat 线（等距圆柱投影，水平直线） */
export function drawParallel(ctx: CanvasRenderingContext2D, lat: number, width: number, height: number): void {
  const [, y] = llToPx(0, lat, width, height);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(width, y);
  ctx.stroke();
}