// 3D 地形与地理坐标系模块
// - 全球球面地形：用真实地形高度图(earth-topology)在顶点着色器中沿法线位移
// - 经纬网地理坐标系：等距子午线/纬线 + 度标注
// - 高精度区域入口 marker：3D 地球上的可点击入口，点击进入该区域的高精度地形查看页
import * as THREE from 'three';
import type { HighResRegion } from './regionDefs';

const R = 1;

/** 地理坐标 → 球面三维点（y 轴向上，与地球自转轴一致） */
export function llv(lat: number, lng: number, radius: number): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  const s = Math.sin(phi);
  return new THREE.Vector3(
    -s * Math.cos(theta),
    Math.cos(phi),
    s * Math.sin(theta),
  ).multiplyScalar(radius);
}

// ---------------------------------------------------------------------------
// 全球球面地形：真实高度图位移
// ---------------------------------------------------------------------------
const GLOBAL_VERT = /* glsl */ `
  uniform sampler2D uTopo;
  uniform float uGain;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    float h = texture2D(uTopo, uv).r;
    vec3 pos = position + normal * (h * uGain);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;
const GLOBAL_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.0);
  }
`;

export interface TerrainHandle {
  group: THREE.Group;
  /** 数据就绪回调注册 */
  onReady(cb: () => void): void;
  dispose(): void;
}

/** 全球地形（在真实地球上加轮廓起伏） */
export function createGlobalTerrain(): TerrainHandle {
  const group = new THREE.Group();
  const geometry = new THREE.SphereGeometry(R, 240, 140);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTopo: { value: new THREE.Texture() },
      uMap: { value: new THREE.Texture() },
      uGain: { value: 0.03 },
    },
    vertexShader: GLOBAL_VERT,
    fragmentShader: GLOBAL_FRAG,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  group.add(mesh);
  let ready = false;
  const cbs: Array<() => void> = [];
  const onReady = (cb: () => void) => (ready ? cb() : cbs.push(cb));
  const base = new URL('/', window.location.href).toString();
  // 两幅纹理（高度图 + 蓝纹）都就绪后才算可用，避免半球贴成黑色
  let topoDone = false;
  let marbleDone = false;
  const maybeReady = () => {
    if (topoDone && marbleDone) {
      ready = true;
      cbs.splice(0).forEach((cb) => cb());
    }
  };
  new THREE.TextureLoader().load(base + 'globe/earth-topology.png', (t) => {
    (material.uniforms.uTopo.value as THREE.Texture).copy(t);
    (material.uniforms.uTopo.value as THREE.Texture).needsUpdate = true;
    topoDone = true;
    maybeReady();
  });
  const marble = new THREE.TextureLoader().load(base + 'globe/earth-blue-marble.jpg', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    (material.uniforms.uMap.value as THREE.Texture).copy(t);
    (material.uniforms.uMap.value as THREE.Texture).needsUpdate = true;
    marbleDone = true;
    maybeReady();
  });
  return { group, onReady, dispose: () => { geometry.dispose(); material.dispose(); marble.dispose(); } };
}

// ---------------------------------------------------------------------------
// 高精度区域入口 marker（3D 地球上的可点击入口按钮）
// ---------------------------------------------------------------------------
export interface RegionMarker {
  group: THREE.Group;
  hotspot: THREE.Mesh;
  point: THREE.Vector3;
}

/** 在 3D 地球真实坐标处创建「进入高精度地形」入口按钮（发光圆点 + 名称标签 + 拾取热点） */
export function createRegionMarker(region: HighResRegion): RegionMarker {
  const group = new THREE.Group();
  const center = llv(region.center.lat, region.center.lng, R + 0.02);
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, 20, 20),
    new THREE.MeshBasicMaterial({ color: 0xff5252 }),
  );
  dot.position.copy(center);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.014, 0.024, 40),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    }),
  );
  ring.position.copy(center);
  ring.lookAt(new THREE.Vector3(0, 0, 0));
  const hotspot = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 8, 8),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  hotspot.position.copy(center);
  group.add(dot, ring, hotspot);
  const label = makeLabelSprite(`${region.icon} ${region.name}`, 0.055);
  label.position.copy(llv(region.center.lat, region.center.lng, R + 0.05));
  group.add(label);
  return { group, hotspot, point: center };
}

// ---------------------------------------------------------------------------
// 经纬网地理坐标系
// ---------------------------------------------------------------------------
export function createGraticule(): THREE.Group {
  const group = new THREE.Group();
  const r = R * 1.004;
  const STEP = 15;
  const meridianMat = lineMat();
  // 子午线（每 15°，每线为连续折线）
  const pts: number[] = [];
  for (let lng = -180; lng <= 180; lng += STEP) {
    pts.push(...polyline(lng, true, r));
  }
  const meridianGeo = new THREE.BufferGeometry();
  meridianGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  group.add(new THREE.LineSegments(meridianGeo, meridianMat));
  // 纬线（整环）
  for (let lat = -90; lat <= 90; lat += STEP) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(polyline(lat, false, r), 3));
    group.add(new THREE.Line(geo, meridianMat));
  }
  // 度标注（每 30°）
  const labelGap = 30;
  for (let lng = -180; lng <= 180; lng += labelGap) {
    for (let lat = -60; lat <= 60; lat += labelGap) {
      const txt = `${Math.abs(lng)}°${lng >= 0 ? 'E' : 'W'} ${Math.abs(lat)}°${lat >= 0 ? 'N' : 'S'}`;
      const sprite = makeLabelSprite(txt, 0.045);
      const p = llv(lat, lng, r + 0.008);
      sprite.position.set(p.x, p.y, p.z);
      sprite.lookAt(0, 0, 0);
      group.add(sprite);
    }
  }
  return group;
}

function lineMat() {
  return new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.3,
  });
}

/** 生成一条子午线(沿经线)或纬线(沿纬线)的球面折线顶点 */
function polyline(fixed: number, isMeridian: boolean, r: number): number[] {
  const out: number[] = [];
  const from = isMeridian ? -90 : -180;
  const to = isMeridian ? 90 : 180;
  for (let a = from; a <= to; a += 2) {
    const p = isMeridian ? llv(a, fixed, r) : llv(fixed, a, r);
    out.push(p.x, p.y, p.z);
  }
  return out;
}

function makeLabelSprite(text: string, scale: number): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const spr = new THREE.Sprite(mat);
  const aspect = 4;
  spr.scale.set(scale * aspect, scale, 1);
  return spr;
}



