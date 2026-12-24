import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { HighResRegion } from './regionDefs';
import { buildRegionTerrain, loadDem, type LoadedDem, type RegionTerrain } from './highres';
import { demToTerrainSource } from './dem3d';
import type { DEMData } from '../types';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { ThemedIcon } from '../ui/FlatIcon';

interface Mark {
  id: number;
  lat: number;
  lng: number;
  elev: number;
  root: THREE.Group;
}

const EXAG_STORAGE = 'globe.terrain.exaggeration';

interface HighResTerrainViewProps {
  /** 高精度预置区域（天目山等）：从 .f32 + meta 加载 */
  region?: HighResRegion;
  /** 或：任意已加载的 DEM 图层数据，直接 3D 化 */
  dem?: DEMData;
  demName?: string;
  demIcon?: string;
  demId?: string;
  onClose: () => void;
}

export default function HighResTerrainView({
  region,
  dem,
  demName,
  demIcon = '⛰️',
  demId,
  onClose,
}: HighResTerrainViewProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const terrainRef = useRef<RegionTerrain | null>(null);
  const markersRef = useRef<Mark[]>([]);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const sizeScaleRef = useRef(30000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);

  const source: {
    region: HighResRegion;
    loadedDem: LoadedDem | null;
    suggestedExaggeration: number;
    validRatio: number;
    isDem: boolean;
  } = useMemo(() => {
    if (dem) {
      const name = demName ?? 'DEM 高程数据';
      return {
        ...demToTerrainSource(dem, name, demIcon, demId ?? `dem-${name}`),
        isDem: true,
      };
    }
    if (!region) throw new Error('缺少 3D 地形数据源');
    return {
      region,
      loadedDem: null,
      suggestedExaggeration: 12,
      validRatio: 1,
      isDem: false,
    };
  }, [dem, demName, demIcon, demId, region]);
  const sourceKey = source.loadedDem
    ? `dem:${source.region.id}:${source.region.bbox.join(',')}:${source.loadedDem.width}x${source.loadedDem.height}`
    : source.region.id;
  const maxExag = source.isDem ? 100 : 40;

  const [exag, setExag] = useState<number>(() => {
    if (source.isDem) return source.suggestedExaggeration;
    const v = Number(localStorage.getItem(EXAG_STORAGE));
    return Number.isFinite(v) && v > 0 ? v : 12;
  });

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    mount.appendChild(renderer.domElement);
    const canvas = renderer.domElement;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a1018);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(50, mount.clientWidth / mount.clientHeight, 1, 2000000);
    scene.add(camera);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.7;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.6;
    controls.target.set(0, 0, 0);
    controls.update();

    // 灯光
    const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a3f2a, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(1, 2.2, 0.8);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x88aaff, 0.25);
    fill.position.set(-1, 0.4, -1);
    scene.add(fill);

    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const down = { x: 0, y: 0 };

    const readout = readoutRef.current;

    const fitCamera = (terrain: RegionTerrain) => {
      const box = new THREE.Box3().setFromObject(terrain.mesh);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxSpan = Math.max(size.x, size.z);
      sizeScaleRef.current = maxSpan;
      controls.target.copy(center);
      camera.position.set(center.x + maxSpan * 0.15, center.y + maxSpan * 0.9, center.z + maxSpan * 1.25);
      // 大范围 DEM 水平跨度可达数百万米，远裁剪面必须随区域尺度放大
      camera.near = Math.max(1, maxSpan * 0.0002);
      camera.far = Math.max(2000000, maxSpan * 20);
      camera.updateProjectionMatrix();
      controls.maxDistance = maxSpan * 6;
      controls.minDistance = maxSpan * 0.015;
      controls.update();
    };

    const trackResize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      if (w === 0 || h === 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(trackResize);
    ro.observe(mount);

    let terrain: RegionTerrain | null = null;
    (async () => {
      try {
        const loaded = source.loadedDem ?? (await loadDem(source.region));
        if (disposed) return;
        terrain = buildRegionTerrain(source.region, loaded, 180, exag);
        terrainRef.current = terrain;
        scene.add(terrain.mesh);
        fitCamera(terrain);
        if (!source.isDem) {
          // 打开高精度 3D 地形查看（情景案例第 2 幕解锁依据）
          diagnosisBus.emit({
            projectId: '',
            action: 'CASE_3D_TERRAIN_OPEN',
            target: 'globe',
            parameters: { regionId: source.region.id },
          });
        }
        setLoading(false);
      } catch (e) {
        console.error('高精地形加载失败', e);
        if (!disposed) {
          const prefix = source.isDem ? '3D 地形生成失败' : '高精度地形加载失败';
          setError(`${prefix}：${e instanceof Error ? e.message : String(e)}`);
        }
      }
    })();

    // 悬停 → 读取真实坐标/高程（写 DOM 避免高频重渲染）
    const onMove = (e: PointerEvent) => {
      if (!terrainRef.current || !readout) return;
      const rect = canvas.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObject(terrainRef.current.mesh, false);
      if (hits.length > 0) {
        const p = hits[0].point;
        const { lat, lng } = terrainRef.current.worldToLatLng(p.x, p.z);
        const e = terrainRef.current.elevAt(lat, lng);
        readout.textContent = `经度 ${lng.toFixed(5)}°E, 纬度 ${lat.toFixed(5)}°N, 高程 ${e.toFixed(1)} m`;
        readout.style.display = 'block';
      } else {
        readout.style.display = 'none';
      }
    };
    const onDown = (e: PointerEvent) => {
      down.x = e.clientX;
      down.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (!terrainRef.current) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      if (dx * dx + dy * dy > 36) return; // 拖动 → 不落点
      const rect = canvas.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObject(terrainRef.current.mesh, false);
      if (hits.length === 0) return;
      const p = hits[0].point;
      const t = terrainRef.current;
      const { lat, lng } = t.worldToLatLng(p.x, p.z);
      const ev = t.elevAt(lat, lng);
      const w = t.latLngToWorld(lat, lng);
      const root = makeMarker(w.x, t.elevToY(ev), w.z, ev, sizeScaleRef.current);
      scene.add(root);
      const mark: Mark = { id: Date.now() + Math.random(), lat, lng, elev: ev, root };
      markersRef.current.push(mark);
      setMarks([...markersRef.current]);
      if (!source.isDem) {
        // 3D 地形打点（情景第 2 幕：统计海拔 ≥1400m 的高峰）
        diagnosisBus.emit({
          projectId: '',
          action: 'CASE_PEAK_MARK',
          target: 'globe',
          parameters: { regionId: source.region.id, lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), elev: Math.round(ev) },
        });
      }
    };
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);

    const animate = () => {
      if (disposed) return;
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    let raf = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      markersRef.current.forEach((m) => scene.remove(m.root));
      terrain?.dispose();
      renderer.dispose();
      controls.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  // 垂直夸张变化 → 重建地形 y + 法线，并让标记跟随
  useEffect(() => {
    if (!source.isDem) localStorage.setItem(EXAG_STORAGE, String(exag));
    terrainRef.current?.setExaggeration(exag);
    markersRef.current.forEach((m) => {
      m.root.position.y = terrainRef.current?.elevToY(m.elev) ?? m.root.position.y;
    });
  }, [exag, source.isDem]);

  const removeMark = (id: number) => {
    const m = markersRef.current.find((x) => x.id === id);
    if (m) sceneRef.current?.remove(m.root);
    markersRef.current = markersRef.current.filter((x) => x.id !== id);
    setMarks([...markersRef.current]);
  };

  const clearMarks = () => {
    markersRef.current.forEach((m) => sceneRef.current?.remove(m.root));
    markersRef.current = [];
    setMarks([]);
  };

  return (
    <div
      className="highres-root fixed inset-0 z-[2100] flex flex-col bg-surface"
      data-case-guide="highres-root"
      data-testid={source.isDem ? 'dem-3d-view' : 'highres-terrain-view'}
    >
      {/* 顶栏 */}
      <div className="flex items-center justify-between gap-3 border-b border-outline-variant bg-surface-container px-4 py-2">
        <div className="flex items-center gap-2 text-primary">
          <ThemedIcon emoji={source.region.icon} size={18} />
          <span className="font-semibold tracking-wide">
            {source.region.name} · {source.isDem ? '3D 地形' : '高精度3D地形'}
          </span>
          {source.isDem && (
            <span className="hidden text-xs text-on-surface-variant md:inline" data-testid="dem-3d-stats">
              高程 {source.loadedDem!.meta.totalMin.toFixed(0)} ~ {source.loadedDem!.meta.totalMax.toFixed(0)} m
              {' · '}有效像元 {Math.round(source.validRatio * 100)}%
            </span>
          )}
          <span className="hidden text-xs text-on-surface-variant sm:inline">单指/左键旋转 · 双指/滚轮缩放 · 双指拖动或右键平移 · 点击地形打点</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-on-surface-variant">
            垂直夸张
            <input
              type="range"
              min={2}
              max={maxExag}
              step={1}
              value={exag}
              onChange={(e) => setExag(Number(e.target.value))}
              className="w-28 accent-primary"
            />
            <span className="w-10 text-right font-mono text-primary">{exag}×</span>
          </label>
          <button
            onClick={clearMarks}
            disabled={marks.length === 0}
            className="rounded border border-outline px-2 py-1 text-xs text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40"
          >
            清除标记 ({marks.length})
          </button>
          <button
            onClick={onClose}
            data-case-guide="highres-back"
            className="rounded bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            ← 返回
          </button>
        </div>
      </div>

      {/* 3D 画布 */}
      <div ref={mountRef} className="relative flex-1 cursor-crosshair" data-case-guide="highres-canvas">
        <div
          ref={readoutRef}
          data-case-guide="highres-readout"
          className="pointer-events-none absolute left-4 bottom-4 hidden rounded-lg border border-outline-variant bg-surface/90 px-3 py-2 font-mono text-xs text-primary shadow-card"
        />
        {/* 图例 */}
        <div className="pointer-events-none absolute bottom-4 right-4 hidden rounded-lg border border-outline-variant bg-surface/90 px-3 py-2 text-[11px] leading-5 text-on-surface sm:block">
          <div className="mb-1 font-semibold text-on-surface-variant">海拔(m)</div>
          <div className="h-2 w-40 rounded-sm"
            style={{ background: 'linear-gradient(90deg,#3d9e4c,#9ea85b,#8c6b47,#f0f0e5)' }} />
          <div className="mt-1 flex justify-between text-on-surface-variant">
            <span>低</span><span>高</span>
          </div>
        </div>

        {/* 加载中 / 错误 */}
        {loading && !error && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="animate-pulse text-sm text-on-surface-variant">
              {source.isDem ? '正在生成 3D 地形…' : '正在加载高精度地形数据…'}
            </div>
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/80">
            <div className="rounded-lg border border-error/30 bg-error/10 px-5 py-3 text-sm text-error">
              {error}
              <button onClick={onClose} className="ml-3 rounded bg-error px-2 py-1 text-xs text-white">
                返回
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 标记列表 */}
      {marks.length > 0 && (
        <div className="max-h-28 overflow-y-auto border-t border-outline-variant bg-surface-container px-4 py-2">
          <div className="mb-1 text-xs font-semibold text-on-surface-variant">已标记（点击 × 删除）</div>
          <ul className="flex flex-wrap gap-2">
            {marks.map((m, i) => (
              <li key={m.id} className="flex items-center gap-2 rounded bg-surface-container-high px-2 py-1 text-xs text-on-surface">
                <span className="text-on-surface-variant">#{i + 1}</span>
                <span className="font-mono">
                  {m.lng.toFixed(5)}°E, {m.lat.toFixed(5)}°N · {m.elev.toFixed(1)}m
                </span>
                <button onClick={() => removeMark(m.id)} className="text-on-surface-variant hover:text-error">
                  <ThemedIcon name="close" emoji="✕" size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function makeMarker(x: number, y: number, z: number, elev: number, size: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  // 红色定位球（尺寸随区域尺度）
  const dotR = size * 0.006;
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(dotR, 20, 16),
    new THREE.MeshStandardMaterial({ color: 0xff5252, emissive: 0x991111 }),
  );
  dot.renderOrder = 10;
  g.add(dot);
  // 竖向引线（通天到底，凸显高差）
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.55,
  });
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, dotR, 0),
    new THREE.Vector3(0, -y + dotR, 0),
  ]);
  const line = new THREE.Line(lineGeo, lineMat);
  line.renderOrder = 10;
  g.add(line);
  // 高程标签（始终面向相机）
  const label = makeLabel(`#${elev.toFixed(0)}m`, size);
  label.position.y = dotR * 2 + size * 0.012;
  g.add(label);
  return g;
}

function makeLabel(text: string, size: number): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.lineWidth = 14;
  ctx.strokeText(text, 256, 64);
  ctx.fillText(text, 256, 64);
  const tex = new THREE.CanvasTexture(cv);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(size * 0.03, size * 0.0075, 1);
  spr.renderOrder = 10;
  return spr;
}
