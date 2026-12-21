import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { RightPanel } from './AppTypes';
import { ThemedIcon } from '../ui/FlatIcon';
import { Z } from '../utils/zLayers';
import { DEFAULT_GRID_STYLE, type GridMode, type GridStyle } from '../utils/graticule';
import { listProjectedCrs } from '../utils/spatial/crsRegistry';

/**
 * TopMenuBar - 顶部菜单栏
 *
 * 集中放置「任务集合」「情景任务」「经纬线」等入口，位于地图顶部中央。
 * 分析工具弹窗拖拽到菜单栏区域后会被收纳为下方展开的工具按钮集合（可在菜单栏内再点开）。
 * 底图切换 / 3D 地球 / 学习诊断在分发页对齐（右上角与左/右角），此处承担核心任务入口。
 */

export interface GraticuleCfg extends GridStyle {
  /** 间隔：经纬网为度，方里网为米；0 = 自适应 */
  interval: number;
  /** 网格类型：经纬网 / 方里网 */
  mode: GridMode;
  /** 方里网使用的投影坐标系 */
  crs: string;
  /** 跟随选中图层的坐标系自动判断经纬网 / 方里网 */
  followLayerCrs: boolean;
}

export const DEFAULT_GRATICULE_CFG: GraticuleCfg = {
  ...DEFAULT_GRID_STYLE,
  interval: 0,
  mode: 'geo',
  crs: 'EPSG:4549',
  followLayerCrs: false,
};

/** 方里网可选投影坐标系 */
const PROJ_CRS_OPTIONS = listProjectedCrs();

export interface TopMenuBarProps {
  /** 功能开关：false 时隐藏对应入口（由界面设置面板控制，默认显示） */
  features?: {
    teachingTask: boolean;
    globe: boolean;
    /** 模型编辑器入口（默认隐藏，需在界面设置中开启） */
    modelEditor?: boolean;
  };
  /** 任务集合弹窗打开 */
  onOpenTask: () => void;
  /** 任务链入口弹窗打开（一级入口，原分析工具面板内的页签） */
  onOpenChain: () => void;
  /** 情景任务打开 */
  onOpenCase: () => void;
  /** 经纬线开关 */
  graticuleOn: boolean;
  onToggleGraticule: (v: boolean) => void;
  /** 经纬线配置 */
  graticuleCfg: GraticuleCfg;
  onGraticuleCfgChange: (patch: Partial<GraticuleCfg>) => void;
  /** 绘制工具条（顶栏「绘制」展开/收起） */
  drawOpen: boolean;
  onToggleDraw: () => void;
  /** 布局视图 */
  onOpenLayout: () => void;
  /** 分析工具集（工具选择入口） */
  onOpenAnalysis: () => void;
  /** 使用指南（图文教程弹窗） */
  onOpenGuide: () => void;
  /** 底图：单击开关瓦片显示 */
  basemapOn: boolean;
  onToggleBasemap: () => void;
  /** 底图：长按打开底图类型选择模态 */
  onOpenBasemapPicker: () => void;
  /** 3D 地球 */
  onOpenGlobe: () => void;
  /** 学习诊断 */
  onOpenDiagnosis: () => void;
  /** 装载进菜单栏的分析工具（拖入融合） */
  toolbarTools: Array<{ id: RightPanel; label: string; icon: string }>;
  onOpenToolbarTool: (id: RightPanel) => void;
  /** 菜单栏操作区（可扩展，例如情景任务高亮徽标） */
  extra?: ReactNode;
  /** 框选缩放（放大镜）模式开关 */
  boxZoomOn?: boolean;
  onToggleBoxZoom?: (v: boolean) => void;
  /** 重置视图到北京默认视野（点击触发，由底部信息栏与菜单栏共用能力） */
  onResetView?: () => void;
}

export default function TopMenuBar({
  features,
  onOpenTask,
  onOpenChain,
  onOpenCase,
  graticuleOn,
  onToggleGraticule,
  graticuleCfg,
  onGraticuleCfgChange,
  drawOpen,
  onToggleDraw,
  onOpenLayout,
  onOpenAnalysis,
  onOpenGuide,
  basemapOn,
  onToggleBasemap,
  onOpenBasemapPicker,
  onOpenGlobe,
  onOpenDiagnosis,
  toolbarTools,
  onOpenToolbarTool,
  extra,
  boxZoomOn = false,
  onToggleBoxZoom,
  onResetView,
}: TopMenuBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMinimized, setSettingsMinimized] = useState(false);
  // 样式窗锚点（用 fixed + Portal 渲染，保证不被地图管理器/分析工具面板遮挡）
  const [settingsAnchor, setSettingsAnchor] = useState<{ left: number; top: number }>({ left: 12, top: 52 });
  const graticuleBtnRef = useRef<HTMLButtonElement | null>(null);
  // 长按检测：经纬线 / 底图共用（单击执行短按动作，长按执行长按动作）
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const longPressKind = useRef<'graticule' | 'basemap' | null>(null);
  const longPressStart = useRef<{ x: number; y: number } | null>(null);

  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const startLongPress = (kind: 'graticule' | 'basemap', onLong: () => void, x = 0, y = 0) => {
    longPressFired.current = false;
    longPressKind.current = kind;
    longPressStart.current = { x, y };
    clearLongPress();
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      onLong();
    }, 450);
  };

  const cancelLongPressOnMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = longPressStart.current;
    if (!start) return;
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) clearLongPress();
  };

  const handleGraticulePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    const rect = graticuleBtnRef.current?.getBoundingClientRect();
    startLongPress('graticule', () => {
      if (rect) {
        setSettingsAnchor({
          left: Math.max(8, Math.min(rect.left, window.innerWidth - 216)),
          top: rect.bottom + 6,
        });
      }
      setSettingsMinimized(false);
      setSettingsOpen(true);
    }, event.clientX, event.clientY);
  };

  const handleGraticuleClick = () => {
    // 长按已打开设置窗口，则本次点击不再切换经纬线，避免误开关
    if (longPressKind.current === 'graticule' && longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    onToggleGraticule(!graticuleOn);
  };

  // 底图：单击开关瓦片，长按打开居中选择模态
  const handleBasemapClick = () => {
    if (longPressKind.current === 'basemap' && longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    onToggleBasemap();
  };

  return (
    <div
      className="menu-bar absolute top-0 left-0 right-0 z-[1400] flex items-center gap-1.5 px-3 h-11 bg-surface/85 backdrop-blur-sm border-b border-outline-variant shadow-card"
      data-guide-anchor="top-menu"
    >
      {/* 框选缩放（放大镜） */}
      {onToggleBoxZoom && (
        <button
          onClick={() => onToggleBoxZoom(!boxZoomOn)}
          data-guide-anchor="top-zoom"
          data-testid="top-box-zoom"
          data-active={boxZoomOn ? 'true' : 'false'}
          className={`flex items-center gap-1 px-3 h-8 rounded-lg text-xs ${
            boxZoomOn ? 'bg-primary/10 text-primary' : 'text-on-surface-variant hover:bg-surface-container'
          }`}
          title="框选缩放：点击后鼠标变为放大镜，长按拖拽出矩形，松开后地图放大到该范围"
        >
          <ThemedIcon name="zoom" emoji="🔍" size={14} /><span className="menu-label">缩放</span>
        </button>
      )}
      {/* 任务集合（可在界面设置中隐藏） */}
      {features?.teachingTask !== false && (
        <button
          onClick={onOpenTask}
          data-guide-anchor="top-task"
          data-testid="top-task"
          data-ui-accent="task"
          className="flex items-center gap-1 px-3 h-8 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-medium"
          title="教学任务集合"
        >
          <ThemedIcon name="task" emoji="📋" size={14} /><span className="menu-label">任务</span>
        </button>
      )}
      {/* 情景任务 */}
      <button
        onClick={onOpenCase}
        data-guide-anchor="top-case"
        data-ui-accent="case"
        className="flex items-center gap-1 px-3 h-8 rounded-full bg-secondary hover:bg-secondary/90 text-white text-xs font-semibold shadow-card"
        title="情景任务"
      >
        <ThemedIcon name="case" emoji="🏔️" size={14} /><span className="menu-label">情景</span>
      </button>
      {/* 模型构建器：一级入口（默认隐藏，需在界面设置中开启「模型编辑器」） */}
      {features?.modelEditor === true && (
        <button
          onClick={onOpenChain}
          data-guide-anchor="top-chain"
          data-testid="top-chain"
          className="flex items-center gap-1 px-3 h-8 rounded-full text-xs text-on-surface-variant hover:bg-surface-container"
          title="模型构建器：把多个分析工具串成可检查的流程"
        >
          <ThemedIcon name="chain" emoji="🧩" size={14} /><span className="menu-label">模型构建器</span>
        </button>
      )}
      {/* 绘制工具条开关（展开后为顶栏下方的横向选择/绘制/编辑工具条） */}
      <button
        onClick={onToggleDraw}
        data-guide-anchor="top-draw"
        className={`flex items-center gap-1 px-3 h-8 rounded-full text-xs ${
          drawOpen ? 'bg-primary/10 text-primary' : 'text-on-surface-variant hover:bg-surface-container'
        }`}
        title="绘制工具：选择 / 绘制 / 编辑（横向工具条）"
      >
        <ThemedIcon name="draw" emoji="✏️" size={14} /><span className="menu-label">绘制{drawOpen ? '·开' : ''}</span>
      </button>
      {/* 经纬线：单击开关显示，长按打开样式设置 */}
      <div className="relative">
        <button
          ref={graticuleBtnRef}
          onPointerDown={handleGraticulePointerDown}
          onPointerMove={cancelLongPressOnMove}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          onClick={handleGraticuleClick}
          onContextMenu={(e) => e.preventDefault()}
          data-guide-anchor="top-graticule"
          className={`flex items-center gap-1 px-3 h-8 rounded-full text-xs select-none ${
            graticuleOn
              ? 'bg-primary/10 text-primary'
              : 'text-on-surface-variant hover:bg-surface-container'
          }`}
          title="单击：开关经纬线；长按：打开样式设置"
        >
          <ThemedIcon name="compass" emoji="🧭" size={14} /><span className="menu-label">经纬线{graticuleOn ? '·开' : ''}</span>
        </button>
      </div>
      {/* 经纬线样式窗：Portal + 参数层级，保证覆盖地图管理器与分析工具面板 */}
      {settingsOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed w-56 max-h-[72vh] overflow-auto rounded-xl bg-surface/95 backdrop-blur-md border border-outline-variant p-3 text-on-surface shadow-dialog"
            style={{ left: settingsAnchor.left, top: settingsAnchor.top, zIndex: Z.PARAM_WINDOW }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold opacity-80">经纬线样式</span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setSettingsMinimized((v) => !v)}
                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-surface-container-high text-on-surface leading-none"
                  title={settingsMinimized ? '展开' : '最小化'}
                >
                  {settingsMinimized ? '▢' : '—'}
                </button>
                <button
                  onClick={() => setSettingsOpen(false)}
                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-surface-container-high text-on-surface leading-none"
                  title="关闭"
                >
                  <ThemedIcon name="close" emoji="✕" size={13} />
                </button>
              </div>
            </div>
            {!settingsMinimized && (
              <>
            <label className="flex items-center gap-1.5 text-[11px] mb-2 opacity-85">
              <input
                type="checkbox"
                checked={graticuleCfg.followLayerCrs}
                onChange={(e) => onGraticuleCfgChange({ followLayerCrs: e.target.checked, interval: 0 })}
              />
              跟随选中图层坐标系
            </label>
            {graticuleCfg.followLayerCrs ? (
              <div className="text-[11px] opacity-60 mb-2 leading-snug">
                将按选中图层坐标系自动判断：GCS → 经纬网，PCS → 方里网。
              </div>
            ) : (
              <>
                <label className="block text-[11px] mb-1 opacity-70">网格类型</label>
                <select
                  value={graticuleCfg.mode}
                  className="w-full bg-surface-container-high rounded px-2 py-1 text-xs mb-2"
                  onChange={(e) => {
                    const mode = e.target.value as GridMode;
                    // 切到方里网时若当前不是投影坐标系，回退到默认 PCS
                    const crs = mode === 'proj' && !PROJ_CRS_OPTIONS.some((o) => o.code === graticuleCfg.crs)
                      ? 'EPSG:4549'
                      : graticuleCfg.crs;
                    onGraticuleCfgChange({ mode, crs, interval: 0 });
                  }}
                >
                  <option value="geo">经纬网（地理坐标系·度）</option>
                  <option value="proj">方里网（投影坐标系·米）</option>
                </select>
              </>
            )}
            {!graticuleCfg.followLayerCrs && graticuleCfg.mode === 'proj' && (
              <>
                <label className="block text-[11px] mb-1 opacity-70">投影坐标系</label>
                <select
                  value={graticuleCfg.crs}
                  onChange={(e) => onGraticuleCfgChange({ crs: e.target.value, interval: 0 })}
                  className="w-full bg-surface-container-high rounded px-2 py-1 text-xs mb-2"
                >
                  {PROJ_CRS_OPTIONS.map((o) => (
                    <option key={o.code} value={o.code}>{o.code} · {o.name}</option>
                  ))}
                </select>
              </>
            )}
            <label className="block text-[11px] mb-1 opacity-70">颜色</label>
            <div className="flex items-center gap-2 mb-2">
              <input type="color" value={graticuleCfg.color} onChange={(e) => onGraticuleCfgChange({ color: e.target.value })} className="w-8 h-7 rounded cursor-pointer" />
              <input type="text" value={graticuleCfg.color} onChange={(e) => onGraticuleCfgChange({ color: e.target.value })} className="flex-1 bg-surface-container-high rounded px-2 py-1 text-xs" />
            </div>
            <label className="block text-[11px] mb-1 opacity-70">线型</label>
            <div className="flex gap-1 mb-2">
              {(['', '2,2', '5,4', '1,0'] as const).map((d) => (
                <button
                  key={d}
                  onClick={() => onGraticuleCfgChange({ dash: d })}
                  className={`flex-1 h-6 rounded text-[10px] border ${graticuleCfg.dash === d ? 'bg-primary border-primary text-primary-foreground' : 'bg-surface-container border-outline-variant'}`}
                >
                  {d === '' ? '实线' : d === '1,0' ? '连续' : '虚线'}
                </button>
              ))}
            </div>
            <label className="block text-[11px] mb-1 opacity-70">线宽</label>
            <input type="range" min={0.5} max={3} step={0.5} value={graticuleCfg.weight} onChange={(e) => onGraticuleCfgChange({ weight: parseFloat(e.target.value) })} className="w-full mb-2" />
            <label className="block text-[11px] mb-1 opacity-70">透明度 {Math.round(graticuleCfg.opacity * 100)}%</label>
            <input type="range" min={0.1} max={1} step={0.05} value={graticuleCfg.opacity} onChange={(e) => onGraticuleCfgChange({ opacity: parseFloat(e.target.value) })} className="w-full mb-2" />
            <label className="block text-[11px] mb-1 opacity-70">标注颜色</label>
            <div className="flex items-center gap-2 mb-2">
              <input type="color" value={graticuleCfg.labelColor.startsWith('#') ? graticuleCfg.labelColor : '#3d3d3d'} onChange={(e) => onGraticuleCfgChange({ labelColor: e.target.value })} className="w-8 h-7 rounded cursor-pointer" />
              <input type="number" min={8} max={16} value={graticuleCfg.labelFontSize} onChange={(e) => onGraticuleCfgChange({ labelFontSize: Math.min(16, Math.max(8, parseInt(e.target.value, 10) || 10)) })} className="w-16 bg-surface-container-high rounded px-2 py-1 text-xs" title="标注字号" />
              <label className="flex items-center gap-1 text-[11px] opacity-80">
                <input
                  type="checkbox"
                  checked={graticuleCfg.labelBackground !== 'transparent'}
                  onChange={(e) => onGraticuleCfgChange({ labelBackground: e.target.checked ? 'rgba(255,255,255,0.88)' : 'transparent' })}
                />
                底色
              </label>
            </div>
            {graticuleCfg.mode === 'geo' && (
              <>
                <label className="block text-[11px] mb-1 opacity-70">标注格式</label>
                <select value={graticuleCfg.labelFormat} onChange={(e) => onGraticuleCfgChange({ labelFormat: e.target.value as 'decimal' | 'dms' })} className="w-full bg-surface-container-high rounded px-2 py-1 text-xs mb-2">
                  <option value="decimal">十进制度（120.5°E）</option>
                  <option value="dms">度分秒（120°30′00″E）</option>
                </select>
              </>
            )}
            <label className="block text-[11px] mb-1 opacity-70">间隔（{graticuleCfg.mode === 'proj' ? '米' : '度'}，0=自适应）</label>
            <select value={graticuleCfg.interval} onChange={(e) => onGraticuleCfgChange({ interval: parseFloat(e.target.value) })} className="w-full bg-surface-container-high rounded px-2 py-1 text-xs">
              {(graticuleCfg.mode === 'proj' ? [0, 100, 200, 500, 1000, 2000, 5000, 10000] : [0, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]).map((v) => (
                <option key={v} value={v} className="text-on-surface">{v === 0 ? '自适应' : graticuleCfg.mode === 'proj' ? `${v} m` : `${v}°`}</option>
              ))}
            </select>
              </>
            )}
          </div>,
          document.body,
        )}
      {/* 底图：单击开关瓦片，长按或右侧 ⚙ 打开底图类型选择（居中模态） */}
      <div className="flex items-center">
        <button
          onPointerDown={(event) => startLongPress('basemap', onOpenBasemapPicker, event.clientX, event.clientY)}
          onPointerMove={cancelLongPressOnMove}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          onClick={handleBasemapClick}
          onContextMenu={(e) => e.preventDefault()}
          data-guide-anchor="top-basemap"
          className={`flex items-center gap-1 px-3 h-8 rounded-l-full text-xs select-none ${
            basemapOn ? 'text-on-surface-variant hover:bg-surface-container hover:text-primary' : 'bg-surface-container text-on-surface-variant'
          }`}
          title="单击：显示/隐藏底图；长按：切换底图类型"
        >
          <ThemedIcon name="map" emoji="🗺️" size={14} /><span className="menu-label">底图{basemapOn ? '·开' : '·关'}</span>
        </button>
        <button
          type="button"
          onClick={onOpenBasemapPicker}
          className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs text-on-surface-variant hover:bg-surface-container hover:text-primary"
          title="选择底图类型（无需长按/右键）"
          aria-label="选择底图类型"
          data-testid="basemap-settings-open"
        >
          ⚙
        </button>
      </div>
      {/* 3D 地球（可在界面设置中隐藏） */}
      {features?.globe !== false && (
        <button
          onClick={onOpenGlobe}
          data-guide-anchor="top-globe"
          data-testid="top-globe"
          className="flex items-center gap-1 px-3 h-8 rounded-full text-on-surface-variant hover:bg-surface-container hover:text-primary text-xs"
          title="3D 地球"
        >
          <ThemedIcon name="globe" emoji="🌍" size={14} /><span className="menu-label">3D</span>
        </button>
      )}
      {/* 学习系统 */}
      <button
        onClick={onOpenDiagnosis}
        data-guide-anchor="top-diagnosis"
        className="flex items-center gap-1 px-3 h-8 rounded-full bg-primary/10 hover:bg-primary/15 text-primary text-xs"
        title="学习系统"
      >
        <ThemedIcon name="chart" emoji="📈" size={14} /><span className="menu-label">学习系统</span>
      </button>
      {/* 布局视图 */}
      <button
        onClick={onOpenLayout}
        data-guide-anchor="top-layout"
        className="flex items-center gap-1 px-3 h-8 rounded-full text-on-surface-variant hover:bg-surface-container hover:text-primary text-xs"
        title="布局视图（排版出图）"
      >
        <ThemedIcon name="layout" emoji="🧩" size={14} /><span className="menu-label">布局</span>
      </button>
      {/* 分析工具集（选择工具后吸附为右侧容器子页） */}
      <button
        onClick={onOpenAnalysis}
        data-guide-anchor="top-analysis"
        data-ui-accent="analysis"
        className="flex items-center gap-1 px-3 h-8 rounded-full bg-primary/10 hover:bg-primary/15 text-primary text-xs"
        title="分析工具集：选择工具后保存为右侧「分析工具」容器的子页"
      >
        <ThemedIcon name="analysis" emoji="🛠️" size={14} /><span className="menu-label">分析工具</span>
      </button>
      {/* 使用指南（图文教程） */}
      <button
        onClick={onOpenGuide}
        data-guide-anchor="top-guide"
        className="flex items-center gap-1 px-3 h-8 rounded-full bg-secondary/10 hover:bg-secondary/15 text-secondary text-xs"
        title="使用指南：各功能入口与操作步骤（图文教程）"
      >
        <ThemedIcon name="guide" emoji="📖" size={14} /><span className="menu-label">指南</span>
      </button>
      {extra}
      {/* 拖入融合的分析工具按钮 */}
      {toolbarTools.length > 0 && (
        <div className="flex items-center gap-1 pl-2 ml-1 border-l border-outline-variant">
          {toolbarTools.map((t) => (
            <button
              key={t.id}
              onClick={() => onOpenToolbarTool(t.id)}
              className="flex items-center gap-1 px-2 h-7 rounded-full bg-primary-container hover:bg-primary/15 text-primary text-xs"
              title={`${t.label}（已收纳，点击重新打开）`}
            >
              {t.icon && <ThemedIcon emoji={t.icon} size={13} className="leading-none" />}
              <span className="menu-label">{t.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}