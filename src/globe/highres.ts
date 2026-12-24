// 通用高精地形构建器：把某个区域的 DEM（归一化高程 PNG + meta）构建为可 3D 查看的平面高度场网格。
// 世界坐标约定：X 向东（经度），Y 向上（高程×垂直夸张），Z 向北（纬度）。
// 实际尺寸近似：1° 纬度 ≈ 111320m，1° 经度 ≈ 111320·cos(midLat)m。
import * as THREE from 'three';
import type { HighResRegion } from './regionDefs';

export interface RegionTerrain {
  mesh: THREE.Mesh;
  /** 垂直夸张（1=真实比例），修改后自动重建顶点 y 与法线 */
  setExaggeration(v: number): void;
  /** 由世界坐标 x/z 反算经度/纬度 */
  worldToLatLng(x: number, z: number): { lat: number; lng: number };
  /** 由经纬度取世界坐标 x/z（不含高程） */
  latLngToWorld(lat: number, lng: number): { x: number; z: number };
  /** 由经纬度取真实高程（米） */
  elevAt(lat: number, lng: number): number;
  /** 真实高程(米)→世界 y（含当前夸张） */
  elevToY(elev: number): number;
  dispose(): void;
}

const M_PER_DEG_LAT = 111320;
const mPerDegLng = (region: HighResRegion): number =>
  M_PER_DEG_LAT * Math.cos(((region.bbox[1] + region.bbox[3]) / 2) * (Math.PI / 180));

export interface LoadedDem {
  /** 真实高程(米)，行 0 = 北纬顶边，列 0 = 西经左边 */
  grid: Float32Array;
  width: number;
  height: number;
  /** 可选有效像元掩膜（1=有效，0=NoData/区域外）；缺省视为全部有效 */
  mask?: Uint8Array;
  meta: { totalMin: number; totalMax: number; range: number };
}

export async function loadDem(region: HighResRegion): Promise<LoadedDem> {
  const base = new URL('/', window.location.href).toString();
  const meta = await (await fetch(new URL(region.demMetaUrl, base).toString())).json();
  const url = new URL(region.demUrl, base).toString();
  if (region.demUrl.toLowerCase().endsWith('.f32')) {
    // 原始 float32 高程（row-major，第 0 行 = 北/上），全精度无压缩
    const buf = await (await fetch(url)).arrayBuffer();
    const grid = new Float32Array(buf);
    return {
      grid,
      width: meta.width,
      height: meta.height,
      meta: { totalMin: meta.min, totalMax: meta.max, range: meta.range },
    };
  }
  // 兼容：16 位灰度 PNG（t=(elev-min)/range），经浏览器解码为 8bit
  const img = await loadImage(url);
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  const ctx = cv.getContext('2d');
  ctx!.drawImage(img, 0, 0);
  const data = ctx!.getImageData(0, 0, img.width, img.height).data;
  const grid = new Float32Array(img.width * img.height);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = meta.totalMin + (data[i * 4] / 255) * meta.range; // 灰度：r=g=b
  }
  return { grid, width: img.width, height: img.height, meta };
}

/** 构建平面高度场网格（SEG 分段，对应 bbox 覆盖的整个区域） */
export function buildRegionTerrain(
  region: HighResRegion,
  dem: LoadedDem,
  seg = 160,
  exaggeration = 8,
): RegionTerrain {
  const W = seg + 1;
  const [west, south, east, north] = region.bbox;
  const mPerLng = mPerDegLng(region);
  const positions = new Float32Array(W * W * 3);
  const colors = new Float32Array(W * W * 3);
  const elevM = new Float32Array(W * W);
  const valid = new Uint8Array(W * W);
  const xOf = (lng: number): number => (lng - west) * mPerLng;
  const zOf = (lat: number): number => (lat - south) * M_PER_DEG_LAT;

  const { totalMin, range } = dem.meta;
  const cLow = [0.24, 0.62, 0.3];
  const cMid = [0.62, 0.66, 0.36];
  const cHigh = [0.55, 0.42, 0.28];
  const cPeak = [0.94, 0.94, 0.9];
  const ramp = (e: number): [number, number, number] => {
    const t = (e - totalMin) / (range || 1);
    let r = 0;
    let g = 0;
    let b = 0;
    const mix = (a: number[], b: number[], f: number) => [
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ];
    const m0 = mix(cLow, cMid, clamp((t * 4), 0, 1));
    const m1 = mix(m0, cHigh, clamp((t - 0.35) / 0.3, 0, 1));
    const m2 = mix(m1, cPeak, clamp((t - 0.75) / 0.2, 0, 1));
    r = m2[0];
    g = m2[1];
    b = m2[2];
    return [r, g, b];
  };

  for (let j = 0; j < W; j++) {
    // j=0 → 北（顶边），与 grid 行 0 = 北一致
    const lat = north - ((north - south) * j) / seg;
    for (let i = 0; i < W; i++) {
      const lng = west + ((east - west) * i) / seg;
      const idx = j * W + i;
      let e = totalMin;
      if (dem.mask) {
        // 带掩膜的 DEM（用户导入或局部裁剪）：双线性采样并跳过无效像元，减轻粗网格的锯齿与尖刺
        const fx = (i / seg) * (dem.width - 1);
        const fy = (j / seg) * (dem.height - 1);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(x0 + 1, dem.width - 1);
        const y1 = Math.min(y0 + 1, dem.height - 1);
        const tx = fx - x0;
        const ty = fy - y0;
        let wSum = 0;
        let vSum = 0;
        const acc = (si: number, w: number) => {
          if (w > 0 && dem.mask![si]) {
            wSum += w;
            vSum += dem.grid[si] * w;
          }
        };
        acc(y0 * dem.width + x0, (1 - tx) * (1 - ty));
        acc(y0 * dem.width + x1, tx * (1 - ty));
        acc(y1 * dem.width + x0, (1 - tx) * ty);
        acc(y1 * dem.width + x1, tx * ty);
        if (wSum > 0) {
          valid[idx] = 1;
          e = vSum / wSum;
        }
      } else {
        const gi = Math.min(dem.width - 1, Math.round((i / seg) * (dem.width - 1)));
        const gj = Math.min(dem.height - 1, Math.round((j / seg) * (dem.height - 1)));
        const srcIdx = gj * dem.width + gi;
        e = dem.grid[srcIdx];
        valid[idx] = 1;
      }
      elevM[idx] = e;
      positions[idx * 3] = xOf(lng);
      positions[idx * 3 + 1] = 0;
      positions[idx * 3 + 2] = zOf(lat);
      const [r, g, b] = ramp(e);
      colors[idx * 3] = r;
      colors[idx * 3 + 1] = g;
      colors[idx * 3 + 2] = b;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const index: number[] = [];
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * W + i;
      const b = a + 1;
      const c = a + W;
      const d = a + W + 1;
      // 区域外/NoData 像元不参与成面，避免出现区域外矩形低地或边界垂挂尖刺
      if (valid[a] && valid[b] && valid[c]) index.push(a, c, b);
      if (valid[b] && valid[c] && valid[d]) index.push(b, c, d);
    }
  }
  geometry.setIndex(index);

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.isRegionTerrain = true;

  const worldToLatLng = (x: number, z: number) => ({
    lng: x / mPerLng + west,
    lat: z / M_PER_DEG_LAT + south,
  });
  const latLngToWorld = (lat: number, lng: number) => ({
    x: (lng - west) * mPerLng,
    z: (lat - south) * M_PER_DEG_LAT,
  });

  const elevAt = (lat: number, lng: number) => {
    const gi0 = ((lng - west) / (east - west)) * (dem.width - 1);
    const gj0 = ((north - lat) / (north - south)) * (dem.height - 1);
    // 双线性插值
    const x = Math.min(Math.max(gi0, 0), dem.width - 1);
    const y0 = Math.min(Math.max(gj0, 0), dem.height - 1);
    const xi = Math.floor(x);
    const yi = Math.floor(y0);
    const fx = x - xi;
    const fy = y0 - yi;
    const x1 = Math.min(xi + 1, dem.width - 1);
    const y1 = Math.min(yi + 1, dem.height - 1);
    const v00 = dem.grid[yi * dem.width + xi];
    const v10 = dem.grid[yi * dem.width + x1];
    const v01 = dem.grid[y1 * dem.width + xi];
    const v11 = dem.grid[y1 * dem.width + x1];
    return v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
  };

  let exag = exaggeration;
  const elevToY = (e: number): number => e * exag;
  const applyExag = () => {
    for (let i = 0; i < elevM.length; i++) {
      positions[i * 3 + 1] = elevM[i] * exag;
    }
    (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    geometry.computeVertexNormals();
  };
  applyExag();

  const setExaggeration = (v: number) => {
    exag = v;
    applyExag();
  };

  return {
    mesh,
    setExaggeration,
    worldToLatLng,
    latLngToWorld,
    elevAt,
    elevToY,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = url;
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}