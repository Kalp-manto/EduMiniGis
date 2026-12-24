import { useEffect, useRef, useState } from 'react';
import { EarthApp, MODES, type DisplayMode } from './earth';
import type { LegendEntry } from './textures';
import { HIGH_RES_REGIONS, type HighResRegion } from './regionDefs';
import HighResTerrainView from './HighResTerrainView';
import { ThemedIcon } from '../ui/FlatIcon';

interface GlobeViewProps {
  open: boolean;
  onClose: () => void;
}

const RB_KEY = 'globe.regionButtonsEnabled';

function readRegionButtons(): boolean {
  try {
    const v = localStorage.getItem(RB_KEY);
    return v == null ? true : v === '1';
  } catch {
    return true;
  }
}

export default function GlobeView({ open, onClose }: GlobeViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const earthRef = useRef<EarthApp | null>(null);
  const [mode, setMode] = useState<DisplayMode>('default');
  const [legend, setLegend] = useState<LegendEntry[]>([]);
  const [autoRotate, setAutoRotate] = useState(true);
  const [countryOn, setCountryOn] = useState(true);
  const [adminOn, setAdminOn] = useState(false);
  const [terrainOn, setTerrainOn] = useState(false);
  const [graticuleOn, setGraticuleOn] = useState(false);
  const [waterOn, setWaterOn] = useState(false);
  const [regionButtons, setRegionButtons] = useState(readRegionButtons);
  const [openRegion, setOpenRegion] = useState<HighResRegion | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!open || !containerRef.current) return;
    const c = containerRef.current;
    c.innerHTML = '';
    const earth = new EarthApp(c);
    earthRef.current = earth;
    earth.setAutoRotate(true);
    earth.setRegionButtonsEnabled(readRegionButtons());
    earth.setOnOpenRegion((id: string) => {
      const r = HIGH_RES_REGIONS.find((x) => x.id === id);
      if (r) setOpenRegion(r);
    });
    // 真实边界（自然地球数据）：默认国家界线开、行政区关
    void earth.setupBoundaries(true, false);
    setMode(MODES[0].id);
    setLegend(earth.getLegend(MODES[0].id));
    setLoading(false);
    return () => {
      earth.dispose();
      earthRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    earthRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  const renderMode = (id: DisplayMode) => {
    setMode(id);
    const e = earthRef.current;
    if (!e) return;
    e.setMode(id);
    setLegend(e.getLegend(id));
  };

  const toggleCountry = (v: boolean) => {
    setCountryOn(v);
    earthRef.current?.setCountryLines(v);
  };

  const toggleAdmin = (v: boolean) => {
    setAdminOn(v);
    earthRef.current?.setAdminLines(v);
  };

  const toggleTerrain = (v: boolean) => {
    setTerrainOn(v);
    earthRef.current?.setTerrain(v);
  };

  const toggleGraticule = (v: boolean) => {
    setGraticuleOn(v);
    earthRef.current?.setGraticule(v);
  };

  const toggleWater = (v: boolean) => {
    setWaterOn(v);
    earthRef.current?.setWaterLines(v);
  };

  const toggleRegionButtons = (v: boolean) => {
    setRegionButtons(v);
    earthRef.current?.setRegionButtonsEnabled(v);
    try {
      localStorage.setItem(RB_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  if (!open) return null;

  return (
    <>
      <div className="globe-root fixed inset-0 z-[2000] flex flex-col bg-surface" data-testid="globe-root">
        {/* 顶部工具栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-outline-variant bg-surface-container px-4 py-2">
          <div className="flex items-center gap-2 text-primary">
            <ThemedIcon name="globe" emoji="🌍" size={18} />
            <span className="font-semibold tracking-wide">地理科学 · 三维地球</span>
            <span className="hidden text-xs text-on-surface-variant sm:inline">拖拽旋转 · 滚轮缩放 · 数字键 1-6 切换 · 点击区域入口进入高精地形</span>
          </div>
          {HIGH_RES_REGIONS.map((region) => (
            <button
              key={region.id}
              type="button"
              data-case-globe-region={region.id}
              onClick={() => setOpenRegion(region)}
              className="rounded-md border border-primary/50 px-3 py-1 text-xs text-primary transition hover:bg-primary/10"
              title={`进入${region.name}高精度地形（与地球上的区域入口等效）`}
            >
              {region.name}高精度地形
            </button>
          ))}
          <button
            data-testid="globe-close"
            onClick={onClose}
            className="rounded-md border border-outline px-3 py-1 text-sm text-on-surface-variant transition hover:bg-surface-container-high hover:text-on-surface"
          >
            <ThemedIcon name="close" emoji="✕" size={13} className="inline-block align-[-1px] mr-1" />
            关闭
          </button>
        </div>

        {/* 地图渲染容器（深色底与 3D 星空场景一致，避免加载时浅色闪烁） */}
        <div className="relative flex-1 bg-[#070d1c]">
          <div ref={containerRef} className="absolute inset-0" />
          {loading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded-lg bg-surface/90 px-4 py-2 text-sm text-on-surface-variant">正在加载 3D 地球与地理数据…</span>
            </div>
          )}
        </div>

        {/* 模式栏（底部） */}
        <div className="border-t border-outline-variant bg-surface-container px-3 py-2">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {MODES.map((m) => (
              <button
                key={m.id}
                data-testid={`globe-mode-${m.id}`}
                onClick={() => renderMode(m.id)}
                className={`rounded-md border px-3 py-1.5 text-sm transition ${
                  mode === m.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                }`}
              >
                <span className="mr-1.5 rounded bg-surface-container-highest px-1 font-mono text-[10px] text-on-surface-variant">{m.key}</span>
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-on-surface-variant">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={countryOn}
                onChange={(e) => toggleCountry(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              国家界线
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={adminOn}
                onChange={(e) => toggleAdmin(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              主要国家一级行政区
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={terrainOn}
                onChange={(e) => toggleTerrain(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <ThemedIcon name="mountain" emoji="⛰️" size={12} />
              全球地形
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={graticuleOn}
                onChange={(e) => toggleGraticule(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <ThemedIcon name="compass" emoji="🧭" size={12} />
              经纬网
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={waterOn}
                onChange={(e) => toggleWater(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <ThemedIcon name="water" emoji="💧" size={12} />
              全球水系 / 河网
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={autoRotate}
                onChange={(e) => setAutoRotate(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <ThemedIcon name="refresh" emoji="🔄" size={12} />
              缓慢自转
            </label>
            <label
              data-testid="globe-region-button-toggle"
              className="flex cursor-pointer items-center gap-1.5"
              title="关闭后隐藏地球上的高精度区域入口按键，点击该区域也不会进入"
            >
              <input
                type="checkbox"
                checked={regionButtons}
                onChange={(e) => toggleRegionButtons(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <ThemedIcon name="pin" emoji="📍" size={12} />
              高精度区域入口
            </label>
            <span className="text-on-surface-variant/60">·</span>
            <span className="text-on-surface-variant">{MODES.find((m) => m.id === mode)?.desc}</span>
          </div>
        </div>

        {/* 模式图例（右上） */}
        {legend.length > 0 && (
          <div className="pointer-events-none absolute right-3 top-12 max-h-[60%] w-64 overflow-auto rounded-lg border border-outline-variant bg-surface/90 p-3 shadow-card backdrop-blur">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-on-surface-variant">图例 / Legend</div>
            {legend.map((e) => (
              <div key={e.label} className="mb-2 flex items-start gap-2">
                <span
                  className="mt-1 h-3.5 w-3.5 shrink-0 rounded-sm border border-outline-variant"
                  style={{ background: e.color }}
                />
                <div>
                  <div className="text-xs font-medium text-on-surface">{e.label}</div>
                  <div className="text-[11px] leading-4 text-on-surface-variant">{e.desc}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {openRegion && <HighResTerrainView region={openRegion} onClose={() => setOpenRegion(null)} />}
    </>
  );
}