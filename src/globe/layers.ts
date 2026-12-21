// 3D 地理要素动态层：洋流粒子流、三圈环流粒子流

import * as THREE from 'three';
import {
  CIRCULATION_CELLS,
  CIRCULATION_LONGITUDES,
  OCEAN_CURRENTS,
  type OceanCurrent,
  type CirculationCell,
} from './data';

export const WARM_COLOR = '#ff6a4d';
export const COLD_COLOR = '#3fb6ff';

const HADLEY_COLOR = '#ffb347';
const FERREL_COLOR = '#4dd0a0';
const POLAR_COLOR = '#7fc8ff';

export function lonLatToVec3(
  lon: number,
  lat: number,
  radius: number,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  target.set(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
  return target;
}

// 软圆点纹理（用于粒子）
function makeDotTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  gradient.addColorStop(0.6, 'rgba(255,255,255,0.25)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export interface FlowLayer {
  group: THREE.Group;
  update: (delta: number) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

// ============================================================
// 洋流层
// ============================================================

class OceanFlowLayer implements FlowLayer {
  readonly group = new THREE.Group();
  private entries: {
    curve: THREE.CatmullRomCurve3;
    offsets: Float32Array;
    speeds: Float32Array;
    points: THREE.Points;
    positions: Float32Array;
    count: number;
  }[] = [];
  private dotTexture: THREE.Texture;
  private warmMaterial: THREE.PointsMaterial;
  private coldMaterial: THREE.PointsMaterial;

  constructor(private readonly earthRadius: number) {
    this.dotTexture = makeDotTexture();
    this.warmMaterial = new THREE.PointsMaterial({
      color: new THREE.Color(WARM_COLOR),
      size: this.earthRadius * 0.02,
      map: this.dotTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.coldMaterial = new THREE.PointsMaterial({
      color: new THREE.Color(COLD_COLOR),
      size: this.earthRadius * 0.02,
      map: this.dotTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });

    this.build();
  }

  private buildCurrent(current: OceanCurrent): void {
    const lift = this.earthRadius * 1.018;
    const vecs = current.points.map(([lon, lat]) =>
      lonLatToVec3(lon, lat, lift),
    );
    const curve = new THREE.CatmullRomCurve3(vecs, false, 'catmullrom', 0.6);
    // 采样后的点重新投影到球面半径，保证曲线贴合球面
    const rawPoints = curve.getPoints(64);
    rawPoints.forEach((p) => p.setLength(lift));
    const projected = new THREE.CatmullRomCurve3(rawPoints, false, 'catmullrom', 0.6);

    const count = 48;
    const offsets = new Float32Array(count);
    const speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      offsets[i] = i / count;
      speeds[i] = (0.04 + Math.random() * 0.05) / 24; // 每帧推进
    }

    const positions = new Float32Array(count * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const material = current.type === 'warm' ? this.warmMaterial : this.coldMaterial;
    const points = new THREE.Points(geometry, material);
    this.group.add(points);

    this.entries.push({ curve: projected, offsets, speeds, points, positions, count });
  }

  private build(): void {
    for (const current of OCEAN_CURRENTS) {
      this.buildCurrent(current);
    }
    this.update(0);
  }

  update(delta: number): void {
    const step = Math.min(delta, 0.05);
    const tmp = new THREE.Vector3();
    for (const entry of this.entries) {
      const { curve, offsets, speeds, positions, count } = entry;
      for (let i = 0; i < count; i++) {
        offsets[i] = (offsets[i] + speeds[i] * step) % 1;
        curve.getPoint(offsets[i], tmp);
        positions[i * 3] = tmp.x;
        positions[i * 3 + 1] = tmp.y;
        positions[i * 3 + 2] = tmp.z;
      }
      (entry.points.geometry as THREE.BufferGeometry).attributes.position.needsUpdate = true;
    }
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  dispose(): void {
    this.dotTexture.dispose();
    this.warmMaterial.dispose();
    this.coldMaterial.dispose();
    for (const entry of this.entries) {
      entry.points.geometry.dispose();
    }
  }
}

// ============================================================
// 三圈环流层
// ============================================================

const CELL_COLORS: Record<CirculationCell['cell'], string> = {
  Hadley: HADLEY_COLOR,
  Ferrel: FERREL_COLOR,
  Polar: POLAR_COLOR,
};

class CirculationFlowLayer implements FlowLayer {
  readonly group = new THREE.Group();
  private entries: {
    curve: THREE.CatmullRomCurve3;
    offsets: Float32Array;
    speeds: Float32Array;
    positions: Float32Array;
    points: THREE.Points;
    count: number;
    material: THREE.PointsMaterial;
  }[] = [];
  private trailLines: THREE.Line[] = [];
  private dotTexture: THREE.Texture;

  constructor(private readonly earthRadius: number) {
    this.dotTexture = makeDotTexture();
    this.build();
  }

  private buildCell(cell: CirculationCell, longitude: number): void {
    const R = this.earthRadius;
    const groundR = R * 1.03;
    const highR = R * 1.32;
    const isFerrel = cell.cell === 'Ferrel';
    // 地面盛行风方向：费雷尔环流与哈德里/极地环流方向相反
    const groundFrom = isFerrel ? cell.latLow : cell.latHigh;
    const groundTo = isFerrel ? cell.latHigh : cell.latLow;

    const groundLats: number[] = [];
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      groundLats.push(groundFrom + ((groundTo - groundFrom) * i) / steps);
    }
    const highLats = [...groundLats].reverse();

    const vertices: THREE.Vector3[] = [];
    for (const lat of groundLats) {
      vertices.push(lonLatToVec3(longitude, lat, groundR));
    }
    for (const lat of highLats) {
      vertices.push(lonLatToVec3(longitude, lat, highR));
    }

    const curve = new THREE.CatmullRomCurve3(vertices, true, 'catmullrom', 0.5);

    const count = 110;
    const offsets = new Float32Array(count);
    const speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      offsets[i] = i / count;
      speeds[i] = (0.05 + Math.random() * 0.06) / 24;
    }

    const positions = new Float32Array(count * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const color = CELL_COLORS[cell.cell];
    const material = new THREE.PointsMaterial({
      color: new THREE.Color(color),
      size: R * 0.032,
      map: this.dotTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });

    const points = new THREE.Points(geometry, material);
    this.group.add(points);

    // 环流轨迹线：勾勒闭合环流圈结构，使三圈环流更清晰可见
    const trailGeom = new THREE.BufferGeometry().setFromPoints(curve.getPoints(256));
    const trailMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const trail = new THREE.Line(trailGeom, trailMaterial);
    this.group.add(trail);
    this.trailLines.push(trail);

    this.entries.push({ curve, offsets, speeds, positions, points, count, material });
  }

  private build(): void {
    for (const cell of CIRCULATION_CELLS) {
      for (const lon of CIRCULATION_LONGITUDES) {
        this.buildCell(cell, lon);
      }
    }
    this.update(0);
  }

  update(delta: number): void {
    const step = Math.min(delta, 0.05);
    const tmp = new THREE.Vector3();
    for (const entry of this.entries) {
      const { curve, offsets, speeds, positions, count } = entry;
      for (let i = 0; i < count; i++) {
        offsets[i] = (offsets[i] + speeds[i] * step) % 1;
        curve.getPoint(offsets[i], tmp);
        positions[i * 3] = tmp.x;
        positions[i * 3 + 1] = tmp.y;
        positions[i * 3 + 2] = tmp.z;
      }
      (entry.points.geometry as THREE.BufferGeometry).attributes.position.needsUpdate = true;
    }
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  dispose(): void {
    this.dotTexture.dispose();
    for (const entry of this.entries) {
      entry.material.dispose();
      entry.points.geometry.dispose();
    }
    for (const line of this.trailLines) {
      line.geometry.dispose();
      (line.material as THREE.LineBasicMaterial).dispose();
    }
  }
}

export function createOceanLayer(earthRadius: number): FlowLayer {
  return new OceanFlowLayer(earthRadius);
}

export function createCirculationLayer(earthRadius: number): FlowLayer {
  return new CirculationFlowLayer(earthRadius);
}