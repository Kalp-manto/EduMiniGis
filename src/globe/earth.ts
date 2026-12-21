// 3D 地球主场景：球体、纹理、大气、云层、星空、光照、覆盖层、模式切换

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  generateTimeZoneTexture,
  generatePressureTexture,
  generateClimateTextureFromGeoJSON,
  generateCloudTexture,
  waterMapToTexture,
  type GeneratedTexture,
  type LegendEntry,
  type ClimateGeoJSON,
} from './textures';
import {
  createOceanLayer,
  createCirculationLayer,
  type FlowLayer,
  WARM_COLOR,
  COLD_COLOR,
} from './layers';
import { buildBoundaryLayer, loadBoundaries } from './boundaries';
import {
  createGlobalTerrain,
  createGraticule,
  createRegionMarker,
  type TerrainHandle,
  type RegionMarker,
} from './terrain';
import { HIGH_RES_REGIONS } from './regionDefs';

export type DisplayMode = 'default' | 'timezone' | 'climate' | 'circulation' | 'ocean' | 'pressure';

export interface ModeInfo {
  id: DisplayMode;
  label: string;
  key: string;
  desc: string;
}

export const MODES: ModeInfo[] = [
  { id: 'default', label: '真实地球', key: '1', desc: '高保真蓝纹地球 + 云层 + 大气' },
  { id: 'timezone', label: '时区分布', key: '2', desc: '世界时区与 UTC 偏移' },
  { id: 'climate', label: '气候类型', key: '3', desc: '柯本-盖格气候分类（真实矢量）' },
  { id: 'circulation', label: '三圈环流', key: '4', desc: '哈德里 / 费雷尔 / 极地环流' },
  { id: 'ocean', label: '洋流', key: '5', desc: '全球表层暖流与寒流' },
  { id: 'pressure', label: '气压带', key: '6', desc: '全球高低压纬度带' },
];

const EARTH_RADIUS = 1;

export class EarthApp {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private lastTime = performance.now();
  private rafId = 0;

  private earthGroup = new THREE.Group();
  private earthMesh!: THREE.Mesh;
  private cloudMesh!: THREE.Mesh;
  private overlayMesh!: THREE.Mesh;

  private oceanLayer: FlowLayer;
  private circulationLayer: FlowLayer;

  private mode: DisplayMode = 'default';

  private climateReady = false;
  private climateTexture: THREE.CanvasTexture | null = null;
  private climatePromise: Promise<void> | null = null;

  private container: HTMLElement;
  private resizeObserver: ResizeObserver;

  private legends = new Map<DisplayMode, LegendEntry[]>();

  /** 真实边界线（Natural Earth），可独立开关 */
  private countryLayer: THREE.LineSegments | null = null;
  private adminLayer: THREE.LineSegments | null = null;
  private countryOn = true;
  private adminOn = false;
  private autoRotate = true;

  // 3D 地形 / 地理坐标系 / 高精度区域入口
  private globalTerrain: TerrainHandle | null = null;
  private globalTerrainReady = false;
  private graticule: THREE.Group | null = null;
  private regionMarkers: { marker: RegionMarker; regionId: string }[] = [];
  private terrainOn = false;
  private graticuleOn = false;
  private regionButtonsEnabled = true;
  private onOpenRegionCallback: (regionId: string) => void = () => {};

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);
    // 蓝黑星空背景（与浅色 UI 外壳分离，仅作用于 3D 场景）
    this.scene.background = new THREE.Color(0x070d1c);

    this.camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / container.clientHeight,
      0.1,
      100,
    );
    this.camera.position.set(0, 0.6, 3.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.05;
    this.controls.maxDistance = 8;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.8;
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);

    this.scene.add(this.earthGroup);
    this.createLights();
    this.createStars();
    this.createEarth();
    this.createClouds();
    this.createAtmosphere();
    this.createOverlayMesh();
    this.createWaterMesh();
    this.setupTerrain();

    this.oceanLayer = createOceanLayer(EARTH_RADIUS);
    this.circulationLayer = createCirculationLayer(EARTH_RADIUS);
    this.earthGroup.add(this.oceanLayer.group);
    this.earthGroup.add(this.circulationLayer.group);
    this.oceanLayer.setVisible(false);
    this.circulationLayer.setVisible(false);

    this.legends.set('ocean', [
      { label: '暖流', color: WARM_COLOR, desc: '从低纬流向高纬，增温增湿' },
      { label: '寒流', color: COLD_COLOR, desc: '从高纬流向低纬，降温减湿' },
    ]);
    this.legends.set('circulation', [
      { label: '哈德里环流（0-30°）', color: '#ffb347', desc: '信风 + 反信风' },
      { label: '费雷尔环流（30-60°）', color: '#4dd0a0', desc: '盛行西风' },
      { label: '极地环流（60-90°）', color: '#7fc8ff', desc: '极地东风' },
    ]);

    this.setMode('default');

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(container);

    // 首屏渲染稳定后，后台准备气候纹理（加载真实 GeoJSON + 栅格化）
    window.setTimeout(() => void this.prepareClimateTexture(), 1500);

    this.animate();
  }

  private createLights(): void {
    const ambient = new THREE.AmbientLight(0x8899bb, 1.1);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(5, 2, 3);
    this.scene.add(sun);
  }

  private createStars(): void {
    const count = 2200;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 9 + Math.random() * 6;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.02,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    this.scene.add(new THREE.Points(geometry, material));
  }

  private createEarth(): void {
    // 加载真实蓝纹地球纹理
    const texture = new THREE.TextureLoader().load('/globe/earth-blue-marble.jpg');
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    const geometry = new THREE.SphereGeometry(EARTH_RADIUS, 96, 64);
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.earthMesh = new THREE.Mesh(geometry, material);
    this.earthGroup.add(this.earthMesh);
    // 边界线（真实 Natural Earth 数据）挂到地球组，随自转同步
    this.countryLayer = null;
    this.adminLayer = null;
  }

  private createClouds(): void {
    const cloudCanvas = generateCloudTexture(1024);
    const texture = new THREE.CanvasTexture(cloudCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const geometry = new THREE.SphereGeometry(EARTH_RADIUS * 1.012, 64, 48);
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      roughness: 1,
    });
    this.cloudMesh = new THREE.Mesh(geometry, material);
    this.earthGroup.add(this.cloudMesh);
  }

  private createAtmosphere(): void {
    const geometry = new THREE.SphereGeometry(EARTH_RADIUS * 1.18, 64, 48);
    const material = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vWorldPosition;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vWorldPosition;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPosition);
          float intensity = pow(0.72 - dot(vNormal, viewDir), 4.0);
          intensity = clamp(intensity, 0.0, 1.0);
          gl_FragColor = vec4(0.42, 0.62, 1.0, 1.0) * intensity;
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    this.earthGroup.add(mesh);
  }

  private createOverlayMesh(): void {
    const geometry = new THREE.SphereGeometry(EARTH_RADIUS * 1.006, 96, 64);
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.overlayMesh = new THREE.Mesh(geometry, material);
    this.overlayMesh.visible = false;
    this.earthGroup.add(this.overlayMesh);
  }

  // ---- 全球水系 / 河网叠加层（独立于模式图层的可开关图层）----
  private waterMesh: THREE.Mesh | null = null;
  private waterOn = false;

  private createWaterMesh(): void {
    const geometry = new THREE.SphereGeometry(EARTH_RADIUS * 1.0085, 96, 64);
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.waterMesh = new THREE.Mesh(geometry, material);
    this.waterMesh.visible = false;
    this.earthGroup.add(this.waterMesh);
    this.prepareWaterTexture();
  }

  /** 加载黑白水体位图并转为天蓝叠加纹理（异步） */
  private prepareWaterTexture(): void {
    const img = new Image();
    img.onload = () => {
      const src = document.createElement('canvas');
      src.width = img.naturalWidth;
      src.height = img.naturalHeight;
      const sctx = src.getContext('2d');
      if (!sctx) return;
      sctx.drawImage(img, 0, 0);
      const canvas = waterMapToTexture(src);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      if (!this.waterMesh) return;
      (this.waterMesh.material as THREE.MeshBasicMaterial).map = tex;
      (this.waterMesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
      this.applyBoundaryVisibility();
    };
    // 优先在真实地球底色之上显示水系
    img.src = '/globe/earth-water.png';
    img.onerror = () => console.warn('全球水系位图加载失败');
  }

  /** 全球水系 / 河网开关 */
  setWaterLines(v: boolean): void {
    this.waterOn = v;
    if (this.waterMesh) this.waterMesh.visible = v;
  }

  private setOverlayTexture(texture: THREE.CanvasTexture | null): void {
    const material = this.overlayMesh.material as THREE.MeshBasicMaterial;
    const prev = material.map;
    if (prev && prev !== this.climateTexture) {
      prev.dispose();
    }
    material.map = texture;
    material.opacity = 1;
    material.needsUpdate = true;
    this.overlayMesh.visible = texture !== null;
  }

  private applyGeneratedOverlay(gen: GeneratedTexture): void {
    const texture = new THREE.CanvasTexture(gen.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    this.setOverlayTexture(texture);
  }

  private prepareClimateTexture(): Promise<void> {
    if (this.climatePromise) return this.climatePromise;
    this.climatePromise = (async () => {
      const res = await fetch('/globe/climate.geojson');
      if (!res.ok) throw new Error(`气候数据加载失败: ${res.status}`);
      const geojson = (await res.json()) as ClimateGeoJSON;
      // 栅格化较重，先让出主线程一次，避免卡顿
      await new Promise((r) => setTimeout(r, 0));
      const gen = generateClimateTextureFromGeoJSON(geojson, 2048);
      const texture = new THREE.CanvasTexture(gen.canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      this.climateTexture = texture;
      this.legends.set('climate', gen.legend);
      this.climateReady = true;
      // 若当前已处于气候模式，即时补应用
      if (this.mode === 'climate') {
        this.setOverlayTexture(this.climateTexture);
      }
    })().catch((err) => {
      console.error('气候纹理生成失败', err);
      this.climatePromise = null;
    });
    return this.climatePromise;
  }

  /** 初始化全球地形 / 经纬网 / 高精度区域入口（默认隐藏） */
  private setupTerrain(): void {
    const graticule = createGraticule();
    graticule.visible = false;
    this.earthGroup.add(graticule);
    this.graticule = graticule;

    const globalTerrain = createGlobalTerrain();
    globalTerrain.group.visible = false;
    this.earthGroup.add(globalTerrain.group);
    globalTerrain.onReady(() => {
      this.globalTerrainReady = true;
      this.refreshTerrainVisibility();
    });
    this.globalTerrain = globalTerrain;

    if (this.regionButtonsEnabled) {
      this.rebuildRegionMarkers();
    }
  }

  /** 重建所有区域入口 marker（依据注册表） */
  private rebuildRegionMarkers(): void {
    this.regionMarkers.forEach(({ marker }) => this.earthGroup.remove(marker.group));
    this.regionMarkers = [];
    for (const region of HIGH_RES_REGIONS) {
      const marker = createRegionMarker(region);
      marker.group.visible = this.regionButtonsEnabled;
      this.earthGroup.add(marker.group);
      this.regionMarkers.push({ marker, regionId: region.id });
    }
  }

  private refreshTerrainVisibility(): void {
    if (this.globalTerrain) this.globalTerrain.group.visible = this.terrainOn && this.globalTerrainReady;
  }

  /** 全球地形开关（仅全球大陆轮廓） */
  setTerrain(v: boolean): void {
    this.terrainOn = v;
    this.refreshTerrainVisibility();
  }

  /** 经纬网地理坐标系开关 */
  setGraticule(v: boolean): void {
    this.graticuleOn = v;
    if (this.graticule) this.graticule.visible = v;
  }

  /** 是否显示高精度区域入口按键 */
  setRegionButtonsEnabled(v: boolean): void {
    this.regionButtonsEnabled = v;
    if (v) {
      if (this.regionMarkers.length === 0) this.rebuildRegionMarkers();
      this.regionMarkers.forEach(({ marker }) => (marker.group.visible = true));
    } else {
      this.regionMarkers.forEach(({ marker }) => (marker.group.visible = false));
    }
  }

  /** 设置「进入高精度地形」回调 */
  setOnOpenRegion(cb: (regionId: string) => void): void {
    this.onOpenRegionCallback = cb;
  }

  /** 镜头飞往天目山高精地形区 */
  private onPointerUp = (e: PointerEvent): void => {
    if (!this.regionButtonsEnabled || this.regionMarkers.length === 0) return;
    const el = this.renderer.domElement;
    const rect = el.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    for (const { marker, regionId } of this.regionMarkers) {
      if (!marker.group.visible) continue;
      const hit = this.raycaster.intersectObject(marker.hotspot, false);
      if (hit.length > 0) {
        e.preventDefault();
        this.onOpenRegionCallback(regionId);
        return;
      }
    }
  };

  getLegend(mode: DisplayMode): LegendEntry[] {
    return this.legends.get(mode) ?? [];
  }

  setMode(mode: DisplayMode): void {
    this.mode = mode;
    // 重置所有覆盖层
    this.overlayMesh.visible = false;
    this.oceanLayer.setVisible(false);
    this.circulationLayer.setVisible(false);
    // 云层仅在“真实地球”模式显示，避免遮挡数据要素
    this.cloudMesh.visible = mode === 'default';
    (this.earthMesh.material as THREE.MeshStandardMaterial).opacity = 1;

    switch (mode) {
      case 'default':
        break;
      case 'timezone': {
        const gen = generateTimeZoneTexture(2048);
        this.legends.set('timezone', gen.legend);
        this.applyGeneratedOverlay(gen);
        break;
      }
      case 'climate': {
        if (this.climateReady) {
          this.setOverlayTexture(this.climateTexture);
        } else {
          void this.prepareClimateTexture();
        }
        break;
      }
      case 'circulation':
        this.circulationLayer.setVisible(true);
        break;
      case 'ocean':
        this.oceanLayer.setVisible(true);
        break;
      case 'pressure': {
        const gen = generatePressureTexture(2048);
        this.legends.set('pressure', gen.legend);
        this.applyGeneratedOverlay(gen);
        break;
      }
    }
    this.applyBoundaryVisibility();
  }

  /** 按当前模式与开关刷新边界线可见性（洋流/环流模式隐藏以免干扰） */
  private applyBoundaryVisibility(): void {
    const shown = this.mode !== 'circulation' && this.mode !== 'ocean';
    if (this.countryLayer) this.countryLayer.visible = shown && this.countryOn;
    if (this.adminLayer) this.adminLayer.visible = shown && this.adminOn;
    // 全球水系同样在洋流/环流模式下隐藏，避免与粒子流叠加干扰
    if (this.waterMesh) this.waterMesh.visible = shown && this.waterOn;
  }

  /** 异步加载并构建真实 Natural Earth 国家/行政区边界 */
  async setupBoundaries(countryOn = true, adminOn = false): Promise<void> {
    this.countryOn = countryOn;
    this.adminOn = adminOn;
    try {
      const { countries, admin1 } = await loadBoundaries();
      if (!this.countryLayer && countries) {
        this.countryLayer = buildBoundaryLayer(countries, {
          color: 0xffffff,
          opacity: 0.55,
        });
        this.earthGroup.add(this.countryLayer);
      }
      if (!this.adminLayer && admin1) {
        this.adminLayer = buildBoundaryLayer(admin1, {
          color: 0xffc877,
          opacity: 0.4,
          step: 0.5,
        });
        this.earthGroup.add(this.adminLayer);
      }
      this.applyBoundaryVisibility();
    } catch (err) {
      console.error('边界加载失败', err);
    }
  }

  setCountryLines(v: boolean): void {
    this.countryOn = v;
    this.applyBoundaryVisibility();
  }

  setAdminLines(v: boolean): void {
    this.adminOn = v;
    this.applyBoundaryVisibility();
  }

  setAutoRotate(v: boolean): void {
    this.autoRotate = v;
  }

  private onResize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const delta = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;

    // 地球自转（慢速，可开关）
    if (this.autoRotate) this.earthGroup.rotation.y += delta * 0.08;
    this.cloudMesh.rotation.y += delta * 0.012;

    this.oceanLayer.update(delta);
    this.circulationLayer.update(delta);

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.globalTerrain?.dispose();
    this.oceanLayer.dispose();
    this.circulationLayer.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    const dom = this.renderer.domElement;
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}