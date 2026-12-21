import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import L from 'leaflet';
import type { Map as LeafletMap } from 'leaflet';
import type { DEMData } from '../types';
import { sampleElevationProfile } from '../utils/demRenderer';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { svgToPngBlob } from '../utils/dataExporter';
import { downloadBlob, downloadText, fileStamp, safeFileBase } from '../utils/download';

/** 导出 SVG 时转义标题文本 */
function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '"': return '&quot;';
      default: return '&apos;';
    }
  });
}

interface ProfileModalProps {
  demData: DEMData | null;
  name?: string;
  map?: LeafletMap | null;
  onClose: () => void;
}

// 默认剖面模式：西南-东北对角线
function getDefaultProfile(dem: DEMData | undefined | null) {
  if (!dem?.bbox) {
    return { start: { lng: 0, lat: 0 }, end: { lng: 1, lat: 1 } };
  }
  return {
    start: { lng: dem.bbox[0], lat: dem.bbox[1] },
    end: { lng: dem.bbox[2], lat: dem.bbox[3] }
  };
}

// 点击式设置的光标：淡蓝(起点)/淡红(终点) 小圆点
function roundCursor(inner: string, stroke: string, size = 22) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${Math.max(3, size / 3.2)}" fill="${inner}" fill-opacity="0.9" stroke="${stroke}" stroke-width="1.6"/></svg>`;
  const half = size / 2;
  return `url("data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}") ${half} ${half}, auto`;
}

interface Toast {
  id: number;
  text: string;
}

export default function ProfileModal({ demData, name = '', map, onClose }: ProfileModalProps) {
  // 弹窗状态
  const [position, setPosition] = useState({ x: 100, y: 100 });
  const [size, setSize] = useState({ width: 500, height: 400 });
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const sizeStartRef = useRef({ width: 0, height: 0, x: 0, y: 0 });
  const modalRef = useRef<HTMLDivElement>(null);

  // 安全获取 bbox
  const safeBbox = demData?.bbox || [0, 0, 1, 1];

  // 剖面设置
  const [profileMode, setProfileMode] = useState<'default' | 'custom'>('default');
  const [customStart, setCustomStart] = useState({ lng: safeBbox[0], lat: safeBbox[1] });
  const [customEnd, setCustomEnd] = useState({ lng: safeBbox[2], lat: safeBbox[3] });
  const [profile, setProfile] = useState<{ distance: number; elevation: number | null }[] | null>(null);
  const [sampleCount, setSampleCount] = useState(200);

  // 鼠标点击式设置状态机
  const [pickStage, setPickStage] = useState<'none' | 'start' | 'end'>('none');
  const [follow, setFollow] = useState<{ x: number; y: number; lng: number; lat: number } | null>(null);
  // hover 高亮：none → soft(悬停) / strong(满 1s)
  const [hoverState, setHoverState] = useState<'none' | 'soft' | 'strong'>('none');
  const hoverTimer = useRef<number | undefined>(undefined);

  // toast 提示
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const showToast = useCallback((text: string) => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t, { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2600);
  }, []);

  // 地图功能点图层（起终点 marker + 剖面线），不加入图层管理器
  const groupRef = useRef<L.LayerGroup | null>(null);
  const startMarkerRef = useRef<L.Marker | null>(null);
  const endMarkerRef = useRef<L.Marker | null>(null);
  const lineRef = useRef<L.Polyline | null>(null);
  const latestStartRef = useRef(customStart);
  const latestEndRef = useRef(customEnd);
  /** 剖面图 SVG 根节点：导出时复用现有渲染内容，不重画一遍 */
  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  // 当前使用的起点和终点
  const currentProfile = useMemo(() => {
    if (profileMode === 'default') return getDefaultProfile(demData);
    return { start: customStart, end: customEnd };
  }, [profileMode, customStart, customEnd, demData]);

  // 采样剖面（允许外部覆盖起终点，供点击式设置使用）
  const runSample = useCallback((start: { lng: number; lat: number }, end: { lng: number; lat: number }) => {
    if (!demData) return;
    const result = sampleElevationProfile(demData, [start.lng, start.lat], [end.lng, end.lat], sampleCount);
    setProfile(result);
    diagnosisBus.emit({
      projectId: 'project-1',
      action: profile === null ? 'DEM_PROFILE_GENERATE' : 'DEM_PROFILE_RESAMPLE',
      target: 'profile_modal',
      parameters: {
        mode: profileMode,
        sampleCount,
        startLng: start.lng,
        startLat: start.lat,
        endLng: end.lng,
        endLat: end.lat,
        validPointCount: result.filter((p) => p.elevation !== null).length,
      },
      metadata: { source: 'user' },
    });
    // 同步功能点
    if (startMarkerRef.current) startMarkerRef.current.setLatLng([start.lat, start.lng]);
    if (endMarkerRef.current) endMarkerRef.current.setLatLng([end.lat, end.lng]);
    if (lineRef.current) lineRef.current.setLatLngs([[start.lat, start.lng], [end.lat, end.lng]]);
  }, [demData, profileMode, sampleCount, profile === null, profile]);

  const handleSample = () => {
    runSample(currentProfile.start, currentProfile.end);
  };

  // 初始化时默认采样一次
  useEffect(() => {
    if (!profile && demData) runSample(currentProfile.start, currentProfile.end);
  }, []);

  // 镜像最新起终点（供点击式设置点击终点后立即采样）
  useEffect(() => {
    latestStartRef.current = customStart;
    latestEndRef.current = customEnd;
  }, [customStart, customEnd]);

  // 通用系统(地图容器)拖拽逻辑
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX - position.x, y: e.clientY - position.y };
  };

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    sizeStartRef.current = { width: size.width, height: size.height, x: e.clientX, y: e.clientY };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging) setPosition({ x: e.clientX - dragStartRef.current.x, y: e.clientY - dragStartRef.current.y });
      if (isResizing) {
        setSize({
          width: Math.max(300, sizeStartRef.current.width + (e.clientX - sizeStartRef.current.x)),
          height: Math.max(250, sizeStartRef.current.height + (e.clientY - sizeStartRef.current.y)),
        });
      }
    };
    const handleMouseUp = () => {
      setIsDragging(false);
      setIsResizing(false);
    };
    if (isDragging || isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, isResizing]);

  // ===== 地图功能点图层：创建/销毁 =====
  useEffect(() => {
    if (!map) return;
    if (!groupRef.current) groupRef.current = L.layerGroup().addTo(map);
    return () => {
      if (groupRef.current) {
        try { groupRef.current.clearLayers(); groupRef.current = null; } catch { /* noop */ }
      }
      startMarkerRef.current = endMarkerRef.current = lineRef.current = null;
    };
  }, [map]);

  // 创建起终点 marker + 剖面线（仅在 map 与 dem 就绪时，一次性）
  useEffect(() => {
    const g = groupRef.current;
    if (!map || !g || !demData) return;

    const startIcon = L.divIcon({
      className: 'profile-pin profile-pin--start',
      html: `<div class="profile-dot" style="background:#2f7d4f;border:2px solid #14532d;"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    const endIcon = L.divIcon({
      className: 'profile-pin profile-pin--end',
      html: `<div class="profile-dot" style="background:#b4463f;border:2px solid #b4463f;"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });

    const s = L.marker([latestStartRef.current.lat, latestStartRef.current.lng], { draggable: true, icon: startIcon });
    const e = L.marker([latestEndRef.current.lat, latestEndRef.current.lng], { draggable: true, icon: endIcon });
    const ln = L.polyline(
      [[latestStartRef.current.lat, latestStartRef.current.lng], [latestEndRef.current.lat, latestEndRef.current.lng]],
      { color: '#14532d', weight: 2, dashArray: '5 4', opacity: 0.95 }
    );

    const onDragEnd = (which: 'start' | 'end') => () => {
      const ref = which === 'start' ? s : e;
      const ll = ref.getLatLng();
      if (which === 'start') setCustomStart({ lng: ll.lng, lat: ll.lat });
      else setCustomEnd({ lng: ll.lng, lat: ll.lat });
    };
    s.on('dragend', onDragEnd('start'));
    e.on('dragend', onDragEnd('end'));

    const onHoverIn = () => {
      setHoverState('soft');
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = window.setTimeout(() => setHoverState('strong'), 1000);
    };
    const onHoverOut = () => {
      window.clearTimeout(hoverTimer.current);
      setHoverState('none');
    };
    [s, e, ln].forEach((l) => {
      l.on('mouseover', onHoverIn);
      l.on('mouseout', onHoverOut);
    });

    startMarkerRef.current = s;
    endMarkerRef.current = e;
    lineRef.current = ln;
    g.addLayer(s);
    g.addLayer(e);
    g.addLayer(ln);

    return () => {
      window.clearTimeout(hoverTimer.current);
      [s, e, ln].forEach((l) => {
        l.off('dragend');
        l.off('mouseover', onHoverIn);
        l.off('mouseout', onHoverOut);
      });
      if (groupRef.current) groupRef.current.clearLayers();
      startMarkerRef.current = endMarkerRef.current = lineRef.current = null;
    };
  }, [map, demData]);

  // 拖动 marker 后同步到功能点（实际 dragend 已改 state，这里保持 polyline 与 marker 一致）
  useEffect(() => {
    if (startMarkerRef.current) startMarkerRef.current.setLatLng([customStart.lat, customStart.lng]);
    if (endMarkerRef.current) endMarkerRef.current.setLatLng([customEnd.lat, customEnd.lng]);
    if (lineRef.current) lineRef.current.setLatLngs([[customStart.lat, customStart.lng], [customEnd.lat, customEnd.lng]]);
  }, [customStart, customEnd]);

  // ===== 点击式设置交互 =====
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();

    if (pickStage === 'none') {
      container.style.cursor = '';
      setFollow(null);
      return;
    }

    const isStart = pickStage === 'start';
    container.style.cursor = isStart ? roundCursor('#2f7d4f', '#14532d') : roundCursor('#b4463f', '#b4463f');
    showToast(isStart ? '请点击设置剖面线起点' : '请点击设置剖面线终点');

    const onMove = (e: L.LeafletMouseEvent) => {
      setFollow({ x: e.originalEvent.clientX, y: e.originalEvent.clientY, lng: e.latlng.lng, lat: e.latlng.lat });
    };
    const onClick = (e: L.LeafletMouseEvent) => {
      const { lng, lat } = e.latlng;
      if (isStart) {
        setCustomStart({ lng, lat });
        setPickStage('end');
      } else {
        setCustomEnd({ lng, lat });
        setPickStage('none');
        container.style.cursor = '';
        setFollow(null);
        runSample(latestStartRef.current, { lng, lat });
        showToast('剖面线设置完成');
      }
    };

    map.on('mousemove', onMove);
    map.on('click', onClick);
    return () => {
      map.off('mousemove', onMove);
      map.off('click', onClick);
      container.style.cursor = '';
    };
  }, [map, pickStage]); // eslint-disable-line react-hooks/exhaustive-deps

  // ===== hover 高亮（悬停即轻微，满 1s 增强）=====
  const highlightClass =
    hoverState === 'strong'
      ? 'ring-2 ring-primary border-primary shadow-[0_0_18px_rgba(20,83,45,0.35)]'
      : hoverState === 'soft'
      ? 'ring-1 ring-primary/60'
      : 'border-outline-variant';

  // 图表
  const chart = useMemo(() => {
    if (!profile || profile.length === 0) return null;
    const validPoints = profile.filter((p) => p.elevation !== null) as { distance: number; elevation: number }[];
    if (validPoints.length === 0) return null;

    const minE = Math.min(...validPoints.map((p) => p.elevation));
    const maxE = Math.max(...validPoints.map((p) => p.elevation));
    const range = maxE - minE || 1;
    const width = size.width - 80;
    const height = Math.max(150, size.height - 250);

    const pts = validPoints.map((p) => {
      const x = (p.distance / validPoints[validPoints.length - 1].distance) * width;
      const y = height - ((p.elevation - minE) / range) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return (
      <div className="flex flex-col">
        <div className="flex-1 bg-surface-container rounded p-2 relative" style={{ minHeight: height }}>
          <svg ref={chartSvgRef} width={width} height={height} className="w-full h-full" style={{ minHeight: height }}>
            {Array.from({ length: 5 }).map((_, i) => {
              const y = (height / 4) * i;
              return (
                <g key={i}>
                  <line x1={0} y1={y} x2={width} y2={y} stroke="#c8d2c4" strokeWidth={0.5} />
                  <text x={5} y={y + 3} fill="#637061" fontSize={10}>
                    {(maxE - (range / 4) * i).toFixed(0)}m
                  </text>
                </g>
              );
            })}
            <polyline points={pts.join(' ')} fill="none" stroke="#14532d" strokeWidth={2} />
          </svg>
        </div>
        <div className="flex justify-between text-xs text-on-surface-variant mt-2">
          <span>低点: {minE.toFixed(1)}m</span>
          <span>高点: {maxE.toFixed(1)}m</span>
          <span>高差: {(maxE - minE).toFixed(1)}m</span>
        </div>
      </div>
    );
  }, [profile, size]);

  /** 把当前 SVG 渲染结果包成独立可保存的 SVG（白底 + 标题），不重画图形 */
  const buildProfileSvg = useCallback(() => {
    const node = chartSvgRef.current;
    if (!node) return null;
    const width = size.width - 80;
    const height = Math.max(150, size.height - 250);
    const pad = 12;
    const titleHeight = 30;
    const w = width + pad * 2;
    const h = height + titleHeight + pad;
    const title = `高程剖面${name ? ` · ${name}` : ''}`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<rect width="100%" height="100%" fill="#ffffff"/>` +
      `<text x="${pad}" y="20" font-size="14" font-weight="700" fill="#1f2937" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(title)}</text>` +
      `<g transform="translate(${pad},${titleHeight})" font-family="Microsoft YaHei, PingFang SC, sans-serif">${node.innerHTML}</g>` +
      `</svg>`;
    return { svg, width: w, height: h };
  }, [size.width, size.height, name]);

  const handleExportProfileSvg = useCallback(() => {
    const built = buildProfileSvg();
    if (!built) {
      alert('当前没有可导出的剖面图：DEM 未加载，或采样点全部落在 NoData 区域。请调整剖面线后重新采样。');
      return;
    }
    downloadText(built.svg, `${safeFileBase(name || 'DEM')}-剖面-${fileStamp()}.svg`, 'image/svg+xml;charset=utf-8');
  }, [buildProfileSvg, name]);

  const handleExportProfilePng = useCallback(async () => {
    const built = buildProfileSvg();
    if (!built) {
      alert('当前没有可导出的剖面图：DEM 未加载，或采样点全部落在 NoData 区域。请调整剖面线后重新采样。');
      return;
    }
    try {
      const blob = await svgToPngBlob(built.svg, built.width, built.height);
      downloadBlob(blob, `${safeFileBase(name || 'DEM')}-剖面-${fileStamp()}.png`);
    } catch (err) {
      alert(`导出 PNG 失败：${(err as Error)?.message || '画布转换失败'}。可改用「导出 SVG」，SVG 不会失真且可在其他软件中转换。`);
    }
  }, [buildProfileSvg, name]);

  return (
    <div className="fixed inset-0 z-50 pointer-events-none">
      {/* 跟随鼠标经纬度标注 */}
      {follow && (
        <div
          className="pointer-events-none fixed z-[9999] bg-surface text-on-surface text-xs px-2 py-1 rounded border border-outline-variant"
          style={{ left: follow.x + 14, top: follow.y - 30 }}
        >
          {follow.lng.toFixed(5)}, {follow.lat.toFixed(5)}
        </div>
      )}

      {/* toast 广播提示 */}
      <div className="pointer-events-none fixed top-5 left-1/2 -translate-x-1/2 z-[9999] space-y-1">
        {toasts.map((t) => (
          <div key={t.id} className="bg-surface text-on-surface text-sm px-4 py-2 rounded border border-outline-variant shadow-card text-center">
            {t.text}
          </div>
        ))}
      </div>

      <div
        ref={modalRef}
        className={`pointer-events-auto bg-surface border rounded-lg shadow-dialog flex flex-col overflow-hidden transition-shadow ${highlightClass}`}
        style={{ position: 'absolute', left: position.x, top: position.y, width: size.width, height: size.height, cursor: isDragging ? 'grabbing' : 'default' }}
      >
        {/* 头部 - 可拖拽 */}
        <div
          className="bg-surface-container px-4 py-2 flex items-center justify-between cursor-grab active:cursor-grabbing border-b border-outline-variant select-none"
          onMouseDown={handleMouseDown}
        >
          <h3 className="text-on-surface font-semibold text-sm truncate pr-2">
            高程剖面{name ? ` · ${name}` : ''}
          </h3>
          <button onClick={onClose} className="text-on-surface-variant hover:text-on-surface transition-colors shrink-0">×</button>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto p-4 text-on-surface flex flex-col">
          {!demData ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-10">
              <div className="text-sm text-on-surface font-medium">当前高程剖面未选择数据</div>
              <p className="text-xs text-on-surface-variant max-w-[300px]">
                请先在左侧地图管理器中导入 DEM 高程数据（GeoTIFF/ASC 等），或关闭本窗口并重新开启选择数据。
              </p>
            </div>
          ) : (
            <>
              {/* 剖面模式选择 */}
              <div className="mb-4">
                <label className="block text-xs text-on-surface-variant mb-2">剖面模式</label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setProfileMode('default')}
                    className={`flex-1 py-1.5 px-3 rounded text-xs transition-colors ${profileMode === 'default' ? 'bg-primary text-primary-foreground' : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'}`}
                  >
                    默认剖面
                  </button>
                  <button
                    onClick={() => {
                      setProfileMode('custom');
                      diagnosisBus.emit({ projectId: 'project-1', action: 'DEM_PROFILE_CUSTOM', target: 'profile_modal', parameters: { mode: 'custom' }, metadata: { source: 'user' } });
                    }}
                    className={`flex-1 py-1.5 px-3 rounded text-xs transition-colors ${profileMode === 'custom' ? 'bg-primary text-primary-foreground' : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'}`}
                  >
                    自定义剖面
                  </button>
                </div>
              </div>

              {/* 自定义剖面设置 */}
              {profileMode === 'custom' && (
                <div className="mb-4 bg-surface-container rounded p-3">
                  <h4 className="text-xs font-semibold text-on-surface mb-2">剖面线设置</h4>
                  <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                    <div>
                      <label className="text-on-surface-variant block mb-1">起点经度</label>
                      <input type="number" value={customStart.lng} onChange={(e) => setCustomStart({ ...customStart, lng: parseFloat(e.target.value) || 0 })} className="w-full bg-surface-container-high text-on-surface rounded px-2 py-1 border border-outline-variant" step={0.001} />
                    </div>
                    <div>
                      <label className="text-on-surface-variant block mb-1">起点纬度</label>
                      <input type="number" value={customStart.lat} onChange={(e) => setCustomStart({ ...customStart, lat: parseFloat(e.target.value) || 0 })} className="w-full bg-surface-container-high text-on-surface rounded px-2 py-1 border border-outline-variant" step={0.001} />
                    </div>
                    <div>
                      <label className="text-on-surface-variant block mb-1">终点经度</label>
                      <input type="number" value={customEnd.lng} onChange={(e) => setCustomEnd({ ...customEnd, lng: parseFloat(e.target.value) || 0 })} className="w-full bg-surface-container-high text-on-surface rounded px-2 py-1 border border-outline-variant" step={0.001} />
                    </div>
                    <div>
                      <label className="text-on-surface-variant block mb-1">终点纬度</label>
                      <input type="number" value={customEnd.lat} onChange={(e) => setCustomEnd({ ...customEnd, lat: parseFloat(e.target.value) || 0 })} className="w-full bg-surface-container-high text-on-surface rounded px-2 py-1 border border-outline-variant" step={0.001} />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { handleSample(); showToast('已应用剖面设置'); }}
                      className="flex-1 bg-surface-container-high hover:bg-surface-container-highest text-on-surface py-1.5 rounded text-xs transition-colors"
                    >
                      应用设置
                    </button>
                    <button
                      onClick={() => setPickStage((s) => (s === 'none' ? 'start' : 'none'))}
                      className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground py-1.5 rounded text-xs transition-colors"
                      title={pickStage === 'none' ? '在地图上点击设置起点、终点' : '点击取消'}
                    >
                      {pickStage === 'none' ? '点击式快捷设置' : '取消地图设置'}
                    </button>
                  </div>
                  <p className="text-[11px] text-on-surface-variant mt-2">
                    点击后光标变为彩色圆点，在地图上先后点击{'\u201c'}起点/终点{'\u201d'}；设好后可在地图上长按拖动圆点重新定位。
                  </p>
                </div>
              )}

              {/* 采样参数 */}
              <div className="mb-4">
                <label className="block text-xs text-on-surface-variant mb-1">采样点数: {sampleCount}</label>
                <input type="range" min={50} max={500} step={10} value={sampleCount} onChange={(e) => setSampleCount(parseInt(e.target.value))} className="w-full" />
              </div>

              {/* 当前剖面信息 */}
              <div className="mb-4 text-xs bg-surface-container rounded p-2">
                <div className="text-on-surface-variant mb-1">当前剖面：</div>
                <div>
                  起点: ({currentProfile.start.lng.toFixed(4)}, {currentProfile.start.lat.toFixed(4)}) → 终点: ({currentProfile.end.lng.toFixed(4)}, {currentProfile.end.lat.toFixed(4)})
                </div>
              </div>

              {/* 采样按钮 */}
              <button onClick={handleSample} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground py-2 rounded mb-4 text-sm font-medium transition-colors">
                重新采样剖面
              </button>

              {/* 图表 */}
              {chart}
              {chart && (
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={handleExportProfilePng}
                    className="flex-1 py-1.5 rounded text-xs bg-surface-container-high hover:bg-surface-container-highest transition-colors"
                    title="导出当前剖面图（白底、含标题）为 PNG"
                  >
                    导出 PNG
                  </button>
                  <button
                    onClick={handleExportProfileSvg}
                    className="flex-1 py-1.5 rounded text-xs bg-surface-container-high hover:bg-surface-container-highest transition-colors"
                    title="导出矢量 SVG，适合插入报告或继续排版"
                  >
                    导出 SVG
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* 右下角缩放手柄 */}
        <div className="absolute bottom-0 right-0 w-4 h-4 cursor-se-resize" onMouseDown={handleResizeMouseDown}>
          <svg className="w-full h-full text-on-surface-variant" viewBox="0 0 16 16">
            <path d="M10 16h2v-2h-2v2zm0-4h2v-2h-2v2zm4 4h2v-2h-2v2zm0-4h2v-2h-2v2zm0-4h2v-2h-2v2z" fill="currentColor" />
          </svg>
        </div>
      </div>
    </div>
  );
}