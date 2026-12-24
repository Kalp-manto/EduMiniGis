import { useState, useCallback, useEffect, useRef, useMemo, lazy } from 'react';
import type { Feature, FeatureCollection, LineString } from 'geojson';
import type { Layer, Symbol, DrawTool, Symbology, RoiSpec, SubsetType, DEMData } from './types';
import MapComponent from './components/MapComponent';
import { canEditLayer, layersForDisplay } from './utils/spatial/layerCrs';
import { probeCount, probeBegin, probeEnd } from './utils/perfProbe';
import DrawToolsBar from './components/DrawToolsBar';
import QuickLayerModal from './components/QuickLayerModal';
import ProjectPanel from './components/ProjectPanel';
import LazyBoundary from './components/LazyBoundary';
import SymbolEditor from './components/SymbolEditor';
import AttributeTable from './components/AttributeTable';
import { analysisResultStore, ANALYSIS_PAGE_PANEL } from './analysis/analysisResultStore';
import BasemapSwitcher, { getInitialBasemapId } from './components/BasemapSwitcher';
import { diagnosisBus } from './utils/diagnosisEventBus';
import SampleDataModal, { type SampleDataset } from './components/SampleDataModal';
import ProjectHistoryModal from './components/ProjectHistoryModal';
import {
  listProjectRecords,
  readProjectRecord,
  deleteProjectRecord,
  type ProjectLibrarySummary,
} from './utils/projectLibrary';
import { parseProjectFile } from './utils/projectFile';
import { writeCustomLegendEntriesToLayoutConfig } from './utils/legendCustom';
import { CaseTaskPoints } from './caseStudy/CaseTaskPoints';
import { CaseStudyPanel } from './caseStudy/CaseStudyPanel';
import { CaseSelectPanel } from './caseStudy/CaseSelectPanel';
import { CASE_LIBRARY } from './caseStudy/caseLibrary';
import type { CaseQuickLoad } from './caseStudy/types';
import { FarmerNpc } from './npc/FarmerNpc';
import { npcStore } from './npc/npcStore';
import type { DiagnosisAction } from './types/diagnosis';
import AnalysisToolModal from './components/AnalysisToolModal';
import type { RasterCategory, RasterGrid } from './types/raster';
import TaskModal from './components/TaskModal';
import ChatBubble from './components/ChatBubble';
import SettingsPanel from './components/SettingsPanel';
import FloatingPanel, { FLOATING_PANEL_MIN_WIDTH, type PanelBounds } from './components/FloatingPanel';
import TopMenuBar, { DEFAULT_GRATICULE_CFG, type GraticuleCfg } from './components/TopMenuBar';
import MapRuler from './components/rulers/MapRuler';
import { resolveCrs } from './utils/spatial/crsRegistry';
import { styleOverrideFromSymbol } from './utils/symbols';
import GuideModal from './components/GuideModal';
import type { Map as LeafletMap } from 'leaflet';
import { chatService } from './services/chatService';
import { ChainWindow } from './components/chain/ChainWindow';
import ChainLauncherModal from './components/chain/ChainLauncherModal';
import { useChainStore } from './chain/chainStore';
import {
  chainAttachmentsForBlocker,
  resetChainStopNotifications,
  shouldNotifyChainStop,
} from './chain/assistantBridge';
import type { ActionResult, AssistantStep } from './assistant/types';
import { ACTION_META } from './assistant/actionCatalog';
import { runOrchestrationAction } from './assistant/orchestrationActions';
import { runToolAction } from './assistant/toolActions';
import { runPlantSuitability } from './services/plantSuitabilityService';
import { buildSlopeAspectLayers } from './services/terrainService';
import { getBasemapById } from './utils/basemaps';
import { useAppStore } from './hooks/useAppStore';
import { loadFile } from './utils/dataLoader';
import { suggestContourInterval } from './utils/demRenderer';
import { initializeFeatureSubsets } from './types';
import { generateDemoPrecipitationData } from './utils/precipitationAnalysis';
import type { HydroDemLayerInfo } from './components/HydrologyPanel';
import RasterColorRampPanel from './components/RasterColorRampPanel';
import { renderRasterUrl } from './utils/raster/colorRamps';
import { detectCategories, withCategoryStats } from './utils/raster/rasterCategory';
import { categoriesOfLayer } from './utils/raster/rasterAttributeTable';
import { renderGridToImage, PRESETS } from './utils/raster/rasterRender';
import { buildStats, gridFromDEM } from './utils/raster/rasterGrid';
import { jenksBreaks, collectValidValues } from './utils/jenks';
import { reclassify } from './utils/raster/rasterReclass';
import { buildLanduseMaskGrid, runMask } from './analysis/tools/rasterComposite';
import { clipGridToPolygon, countValidCells } from './utils/raster/rasterMask';
import { createBufferPro } from './utils/spatial/bufferService';
import { overlayPolygons } from './utils/spatial/vectorOverlay';
import { runIdw } from './utils/spatial/idwService';
import { suggestIdwCellSize } from './utils/spatial/idw';
import {
  analysisCrsForBbox,
  analysisCrsOf,
  bboxOfFeatures,
  projectFeature,
} from './utils/spatial/analysisCrs';
import { MASK_KEEP_CODES } from './utils/plantTemplates';
import { RasterAttributeTableModal } from './components/RasterAttributeTable';
import LabelPanel from './components/LabelPanel';
import {
  savePersistedLabels,
  loadPersistedLabels,
  loadPersistedLabelConfig,
  registerStoredFonts,
  importStoredFont,
} from './utils/labelStore';
import { createLayerLabelId, type LayerLabel, type LayerLabelStyle } from './types';
import { JumpToCoordinateModal } from './components/JumpToCoordinateModal';
import { formatLatLngDms } from './utils/coordinateFormat';
import { hydroManager } from './utils/hydro/hydroManager';
import { TOOL_META as TOOL_META_SHARED, type RightPanel } from './components/AppTypes';
import { Z, clampPanelZ } from './utils/zLayers';
import { useTabletBridge } from './tabletBridge/useTabletBridge';
import { useTeachingBridge } from './teachingBridge/useTeachingBridge';
import { FALLBACK_SAMPLES } from './app/demoSamples';
import { useCaseLayerCleanup } from './app/useCaseLayerCleanup';
import {
  okResult,
  failResult,
  rasterGridOf,
  layerNameMatches,
  createContoursFromDem,
  HYDRO_DIAGNOSIS_ACTION,
  overlapArea,
  rectanglesOverlap,
} from './app/appHelpers';
import { useProjectIO } from './hooks/useProjectIO';
import { useLayerLabels } from './hooks/useLayerLabels';
import { useAppSettings } from './ui/appSettings';
import { ThemedIcon } from './ui/FlatIcon';

const TOOL_META = TOOL_META_SHARED;

// 按需加载的重模块：首屏只保留地图与基础 UI，这些面板首次打开时才拉取对应 chunk。
// 用 LazyBoundary（Suspense + 加载占位 + 加载失败兜底）给出可见反馈，避免"点开白屏"。
const AnalysisPanel = lazy(() => import('./components/AnalysisPanel'));
const DisasterAssessmentPanel = lazy(() =>
  import('./components/disaster/DisasterAssessmentPanel').then((m) => ({ default: m.DisasterAssessmentPanel })),
);
const DEMPanel = lazy(() => import('./components/DEMPanel'));
const TerrainPanel = lazy(() => import('./components/TerrainPanel'));
const PrecipitationPanel = lazy(() => import('./components/PrecipitationPanel'));
const DiagnosisPanel = lazy(() => import('./components/DiagnosisPanel'));
const RasterAnalysisPanel = lazy(() =>
  import('./components/RasterAnalysisPanel').then((m) => ({ default: m.RasterAnalysisPanel })),
);
const PlantAnalysisPanel = lazy(() =>
  import('./components/PlantAnalysisPanel').then((m) => ({ default: m.PlantAnalysisPanel })),
);
const HydrologyPanelBody = lazy(() =>
  import('./components/HydrologyPanel').then((m) => ({ default: m.HydrologyPanelBody })),
);
const SiteSelectionPanel = lazy(() => import('./components/SiteSelectionPanel'));
const LayoutView = lazy(() => import('./components/LayoutView'));
const GlobeView = lazy(() => import('./globe/GlobeView'));
const HighResTerrainView = lazy(() => import('./globe/HighResTerrainView'));

// 示例数据兜底清单已移至 ./app/demoSamples.ts

// 结果构造、栅格桥接与面板几何等纯函数已移至 ./app/appHelpers.ts

/** 一个可合并的工具弹窗实例：承载 1..N 个工具页，拖拽重合后合并为多标签 */
interface PanelInstance {
  id: string;
  tools: RightPanel[];
  activeTool: RightPanel;
  /** 置顶：固定在其它面板之上 */
  pinned?: boolean;
  /** 锁定：位置固定不可拖拽/缩放 */
  locked?: boolean;
  /** 最近一次交互时间戳（用于「最近拖动置顶」排序） */
  lastActiveAt?: number;
}

/** 左侧「地图管理器」窗口的唯一 key（用于全局层级分配与面板间吸附） */
const MANAGER_KEY = 'win-manager';
/** 右侧「分析工具」容器窗口 key */
const ANALYSIS_DOCK_KEY = 'win-analysis-dock';

export default function App() {
  // 性能定位打点（默认关闭，见 utils/perfProbe）
  const perfT0 = probeBegin();
  probeCount('app.render');
  const store = useAppStore();
  // 界面偏好：外观（uiTheme 由设置面板内部管理）+ AI 悬浮泡 + 可隐藏功能开关
  const { settings: appSettings } = useAppSettings();
  const [showSettings, setShowSettings] = useState(false);
  // GIS 助手：默认入口在底部状态栏，悬浮泡由设置面板控制
  const [assistantOpen, setAssistantOpen] = useState(false);

  // 状态栏真实高度写入 CSS 变量：Leaflet 版权署名条与其他底部浮层据此避让
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.app-status-bar');
    if (!el) return;
    const sync = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) document.documentElement.style.setProperty('--app-status-h', `${h}px`);
    };
    sync();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    observer?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);
  // 虚拟实验平台跨网页桥接：仅 iframe 内嵌时启动握手，独立运行零副作用
  useTabletBridge();
  // 脱离「分析工具」容器后的独立工具浮窗（默认无：所有工具默认吸附在右侧容器内）
  const [panels, setPanels] = useState<PanelInstance[]>([]);
  // 右侧「分析工具」容器：子页标签 / 当前激活标签 / 是否打开
  const [rightTabs, setRightTabs] = useState<RightPanel[]>(['analysis']);
  const [rightActiveTab, setRightActiveTab] = useState<RightPanel>('analysis');
  // 初始不展开；用户开启时按「停靠最右 + 锁定」呈现（见 openAnalysisTab / onOpenAnalysis）
  const [rightOpen, setRightOpen] = useState(false);
  const [rightPanelPinned, setRightPanelPinned] = useState(true);
  const [rightPanelLocked, setRightPanelLocked] = useState(true);
  // 各面板最新 bounds（挂载/拖动/缩放持续上报），供拖拽重合合并检测
  const panelBoundsRef = useRef<Record<string, PanelBounds>>({});
  // 各面板松手后的「稳定 bounds」，用于面板间边界贴靠吸附（写入 state 以触发重渲染）
  const [settledBounds, setSettledBounds] = useState<Record<string, PanelBounds>>({});
  // —— 全局层级分配器：每个窗口独立的置顶/锁定都不互相抢占，以「最后 elevation 的窗口」为最顶层 ——
  // zCounterRef 单调递增，每次 elevate(key) 给该 key 分配更大的 zIndex，实现「后操作的窗口盖在上方」
  const zCounterRef = useRef<number>(Z.PANEL);
  // zOrder 记录每个面板 key 当前分配的层级值，渲染时作为 zIndex
  const [zOrder, setZOrder] = useState<Record<string, number>>({});
  const elevate = useCallback((key: string) => {
    zCounterRef.current = clampPanelZ(zCounterRef.current + 2);
    setZOrder((prev) => ({ ...prev, [key]: zCounterRef.current }));
  }, []);
  // 记录某个面板停靠/松手后的「稳定 bounds」，供面板间边界吸附使用（写入 state 触发重渲染）
  const reportSettledBounds = useCallback((key: string, bounds: PanelBounds) => {
    panelBoundsRef.current[key] = bounds;
    setSettledBounds((prev) => ({ ...prev, [key]: bounds }));
  }, []);
  // 取「除自身外其它面板」的稳定 bounds，作为吸附对齐目标
  const snapTargetsFor = useCallback(
    (excludeKey: string): PanelBounds[] =>
      Object.entries(settledBounds)
        .filter(([key]) => key !== excludeKey)
        .map(([, b]) => b),
    [settledBounds],
  );

  // 打开工具：属性表改为独立大弹窗；其余工具默认吸附进右侧「分析工具」容器保存为子页
  const openAnalysisTab = useCallback((tool: RightPanel) => {
    if (tool === 'attributes') {
      setShowAttributeTable(true);
      return;
    }
    const detached = panels.find((p) => p.tools.includes(tool));
    if (detached) {
      elevate(detached.id);
      return;
    }
    setRightOpen(true);
    setRightTabs((prev) => (prev.includes(tool) ? prev : [...prev, tool]));
    setRightActiveTab(tool);
  }, [panels, elevate]);

  // 置顶 / 更新面板字段
  const updatePanel = useCallback((id: string, patch: Partial<PanelInstance>) => {
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  // 脱离为浮窗后关闭单个工具窗（允许全部关闭）
  const closePanel = useCallback((id: string) => {
    setPanels((prev) => prev.filter((p) => p.id !== id));
    delete panelBoundsRef.current[id];
    // 同步清理该面板的吸附 bounds 与层级记录，避免残留
    setSettledBounds((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setZOrder((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  // 面板拖拽/缩放结束：若与其它面板重合则合并（被拖面板的标签并入目标面板）；
  // 若拖入顶部菜单栏区域（顶点贴近顶部且横向居中），则收纳为该菜单栏的工具按钮
  const MENU_BAR_H = 44;
  const handlePanelDragEnd = useCallback((panelId: string, bounds: PanelBounds) => {
    panelBoundsRef.current[panelId] = bounds;
    // 同步记录稳定 bounds（供吸附）。若随后被融合/合并，会在对应分支里被清理
    setSettledBounds((prev) => ({ ...prev, [panelId]: bounds }));
    const source = panels.find((p) => p.id === panelId);
    if (!source) return;

    // —— 拖入顶部菜单栏：融合 ——
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const menuL = vw * 0.18;
    const menuR = vw - vw * 0.18;
    const overMenuZone =
      bounds.y <= MENU_BAR_H + 8 && bounds.x < menuR && bounds.x + bounds.width > menuL;
    if (overMenuZone) {
      setToolbarTools((prev) => {
        const merged = [...prev];
        source.tools.forEach((t) => {
          if (!merged.includes(t)) merged.push(t);
        });
        return merged;
      });
      closePanel(panelId);
      return;
    }

    // —— 拖到屏幕左/右边缘：停靠优先 ——
    // 用户在右侧生态分析面板附近拖动手柄时，常会因与右侧其它面板重叠而触发“合并”，
    // 表现为“松手后面板瞬移到屏幕右侧、且不显示停靠”。这里把明显贴边（期望 dock）的情况
    // 提前返回，交给 FloatingPanel 内部的边缘停靠逻辑，避免又并入相邻面板。
    const DOCK_MARGIN = 24;
    const dockedLeft = bounds.x <= DOCK_MARGIN;
    const dockedRight = bounds.x + bounds.width >= vw - DOCK_MARGIN;
    if (dockedLeft || dockedRight) return;

    const target = panels.reduce<{ panel: PanelInstance | null; area: number }>(
      (acc, p) => {
        if (p.id === panelId) return acc;
        const tb = panelBoundsRef.current[p.id];
        if (!tb) return acc;
        const area = overlapArea(bounds, tb);
        // 只有“真正拖入目标面板”（源面板中心落在目标矩形内，或重叠覆盖 ≥ 源面积 45%）
        // 才触发合并。避免只是边缘轻轻擦过 / 轻微拖动就因 rectanglesOverlap(≥0) 被瞬间并进
        // 右侧其它面板，造成“面板瞬移到屏幕右侧且不显示停靠”的观感。
        if (!rectanglesOverlap(bounds, tb)) return acc;
        const cx = bounds.x + bounds.width / 2;
        const cy = bounds.y + bounds.height / 2;
        const centerInside =
          cx >= tb.x && cx <= tb.x + tb.width && cy >= tb.y && cy <= tb.y + tb.height;
        const coverRatio = area / Math.max(1, bounds.width * bounds.height);
        if ((centerInside || coverRatio >= 0.45) && area > acc.area) {
          return { panel: p, area };
        }
        return acc;
      },
      { panel: null, area: 0 },
    ).panel;
    if (!target) return;
    mergePanels(panelId, target.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panels]);

  // 合并：把 source 面板的工具页并入 target 面板（去重），target 激活被拖面板的当前页
  const mergePanels = useCallback((sourceId: string, targetId: string) => {
    setPanels((prev) => {
      const source = prev.find((p) => p.id === sourceId);
      const target = prev.find((p) => p.id === targetId);
      if (!source || !target) return prev;
      const mergedTools = [...target.tools];
      source.tools.forEach((t) => {
        if (!mergedTools.includes(t)) mergedTools.push(t);
      });
      return prev
        .filter((p) => p.id !== sourceId)
        .map((p) => (p.id === targetId ? { ...p, tools: mergedTools, activeTool: source.activeTool } : p));
    });
    delete panelBoundsRef.current[sourceId];
    // 合并后 source 面板消失，清理其吸附 bounds 与层级记录
    setSettledBounds((prev) => {
      if (!(sourceId in prev)) return prev;
      const next = { ...prev };
      delete next[sourceId];
      return next;
    });
    setZOrder((prev) => {
      if (!(sourceId in prev)) return prev;
      const next = { ...prev };
      delete next[sourceId];
      return next;
    });
  }, []);
  const [showSidebar, setShowSidebar] = useState(true);
  // 收纳进顶部菜单栏的分析工具（拖到菜单栏区域即融合为菜单按钮）
  const [toolbarTools, setToolbarTools] = useState<RightPanel[]>([]);
  // 经纬线（地图级）显示开关
  const [showGraticule, setShowGraticule] = useState(false);
  // 经纬线 / 方里网配置：样式、类型、目标坐标系、间隔
  const [graticuleCfg, setGraticuleCfg] = useState<GraticuleCfg>(DEFAULT_GRATICULE_CFG);
  // 左侧地图管理器右边界（供浮动标尺贴边；面板未停靠左侧时返回 0）
  const getManagerRight = useCallback(() => {
    if (!showSidebar) return 0;
    const b = panelBoundsRef.current[MANAGER_KEY];
    if (!b) return 0;
    return b.x <= 2 ? b.x + b.width : 0;
  }, [showSidebar]);
  // 右侧分析工具面板左边界：仅当面板停靠右侧时，顶部标尺以此为终点（不覆盖面板）
  const getAnalysisLeft = useCallback(() => {
    if (typeof window === 'undefined') return 0;
    if (!rightOpen) return window.innerWidth;
    const b = panelBoundsRef.current[ANALYSIS_DOCK_KEY];
    if (!b) return window.innerWidth;
    const dockedRight = b.x + b.width >= window.innerWidth - 2;
    return dockedRight ? Math.max(0, b.x) : window.innerWidth;
  }, [rightOpen]);
  // 生效的网格类型：可按选中图层坐标系自动判断（PCS 出方里网，GCS 出经纬网）
  const effectiveGrid = useMemo(() => {
    if (!graticuleCfg.followLayerCrs) return { mode: graticuleCfg.mode, crs: graticuleCfg.crs };
    const picked =
      store.layers.find((l) => l.id === store.selectedLayerId) ?? store.layers.find((l) => !!l.crs);
    const raw = picked?.crs;
    if (!raw) return { mode: 'geo' as const, crs: graticuleCfg.crs };
    try {
      const info = resolveCrs(raw);
      return info.type === 'PCS'
        ? { mode: 'proj' as const, crs: info.code }
        : { mode: 'geo' as const, crs: graticuleCfg.crs };
    } catch {
      return { mode: 'geo' as const, crs: graticuleCfg.crs };
    }
  }, [graticuleCfg.followLayerCrs, graticuleCfg.mode, graticuleCfg.crs, store.layers, store.selectedLayerId]);
  // 底图：瓦片显示开关（菜单栏「底图」单击）+ 底图选择模态（长按）
  const [basemapVisible, setBasemapVisible] = useState(true);
  const [basemapPickerOpen, setBasemapPickerOpen] = useState(false);
  // 绘制工具条（顶栏「绘制」展开的横向工具条）
  const [drawBarOpen, setDrawBarOpen] = useState(false);
  /** MapComponent 注册的“完成当前线/面”命令（平板无右键时由工具条调用） */
  const completeShapeCommandRef = useRef<(() => boolean) | null>(null);
  const registerCompleteShape = useCallback((fn: (() => boolean) | null) => {
    completeShapeCommandRef.current = fn;
  }, []);
  const handleCompleteShape = useCallback(() => {
    const completed = completeShapeCommandRef.current?.() ?? false;
    if (!completed) setToast('请先绘制至少 2 个顶点（面至少 3 个），再完成图形');
  }, []);
  // 绘制前置：无矢量图层时弹出的快捷建图层窗口
  const [quickLayerOpen, setQuickLayerOpen] = useState(false);
  // 情景任务打开信号（供菜单栏「情景」按钮展开已折叠的面板）
  const [caseOpenSignal, setCaseOpenSignal] = useState(0);
  // 天目山实习任务选择面板 + 当前任务线（默认保留原天目山测绘任务）
  const [caseSelectOpen, setCaseSelectOpen] = useState(false);
  // 情景任务是否已激活：平台初始不自动开启，需用户自行选择后再展示剧情与任务点
  const [caseActive, setCaseActive] = useState(false);
  const [activeCaseSlug, setActiveCaseSlug] = useState<string>(CASE_LIBRARY[0].slug);
  const activeCase = CASE_LIBRARY.find((c) => c.slug === activeCaseSlug) ?? CASE_LIBRARY[0];
  // 左侧栏面板的置顶/锁定（初始停靠态：锁定 + 置顶）
  const [panelPropPinned, setPanelPropPinned] = useState(true);
  const [panelPropLocked, setPanelPropLocked] = useState(true);
  const [zoomToLayerId, setZoomToLayerId] = useState<string | null>(null);
  // POI 定位请求（nonce 变化触发地图 flyTo）
  const [locateRequest, setLocateRequest] = useState<{ lng: number; lat: number; zoom?: number; nonce: number } | null>(null);
  // POI 周边检索指引虚线（仅可视化）
  const [nearbyLinks, setNearbyLinks] = useState<{ from: [number, number]; to: [number, number] }[]>([]);
  const [showDiagnosisPanel, setShowDiagnosisPanel] = useState(false);
  const [showSampleDataModal, setShowSampleDataModal] = useState(false);
  // 工程库：启动时若有历史工程，先显示历史工程选择界面
  const [projectLibraryOpen, setProjectLibraryOpen] = useState(false);
  const [projectLibraryStartup, setProjectLibraryStartup] = useState(false);
  const [projectRecords, setProjectRecords] = useState<ProjectLibrarySummary[]>([]);
  const [projectRecordsLoading, setProjectRecordsLoading] = useState(false);
  const [projectRecordBusyId, setProjectRecordBusyId] = useState<string | null>(null);
  const projectStartupCheckedRef = useRef(false);
  const [showAnalysisToolModal, setShowAnalysisToolModal] = useState(false);
  const [showTaskModal, setShowTaskModal] = useState(false);
  // 使用指南（图文教程弹窗）+ 助手按钮深链章节
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [guideChapterId, setGuideChapterId] = useState<string | null>(null);
  // 任务链入口弹窗（顶部菜单栏「🧩 任务链」与指南第 14 章共用）
  const [showChainLauncher, setShowChainLauncher] = useState(false);
  // 投影与变换面板的页签深链（指南 / 助手「打开配准」定位到「配准」页）
  const [transformFocusTab, setTransformFocusTab] = useState<{
    tab: 'transform' | 'georef';
    nonce: number;
  } | null>(null);
  // 色带设置面板：当前正在编辑色带的图层 id（null 表示未打开）
  const [rampLayerId, setRampLayerId] = useState<string | null>(null);
  // 标注设置面板：当前正在编辑标注的矢量图层 id
  const [labelLayerId, setLabelLayerId] = useState<string | null>(null);
  // 已导入并注册的字体族（持久化于 IndexedDB）
  const [importedFonts, setImportedFonts] = useState<string[]>([]);
  // 标注放置上下文（存在表示处于"连续放置标注"模式）
  const labelPlaceRef = useRef<{ layerId: string; text: string; style: LayerLabelStyle } | null>(null);
  // 栅格属性表：当前查看的图层 id 与高亮的类别码值
  const [attrLayerId, setAttrLayerId] = useState<string | null>(null);
  // 矢量属性表：独立大弹窗（不再作为分析工具容器的子页）
  const [showAttributeTable, setShowAttributeTable] = useState(false);
  const [highlightClass, setHighlightClass] = useState<{ layerId: string; code: number } | null>(null);
  // 地图单击拾取像元模式
  const [pickMode, setPickMode] = useState(false);
  const pickCallbackRef = useRef<((lat: number, lng: number) => void) | null>(null);
  // 坐标跳转 / 地图中心准星 / 操作提示
  const [showJumpCoord, setShowJumpCoord] = useState(false);
  const [showCenterCrosshair, setShowCenterCrosshair] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [basemapId, setBasemapId] = useState<string>(() => getInitialBasemapId());

  // 布局视图状态
  const [layoutOpen, setLayoutOpen] = useState(false);
  // 3D 地球浏览
  const [globeOpen, setGlobeOpen] = useState(false);
  // 任意已加载 DEM 图层 → 3D 地形预览
  const [dem3dSource, setDem3dSource] = useState<{ layerId: string; name: string; dem: DEMData } | null>(null);
  // 框选缩放（放大镜）模式：地图光标变放大镜，长按拖拽矩形放大
  const [boxZoomOn, setBoxZoomOn] = useState(false);
  const [layoutMode, setLayoutMode] = useState(false);
  const [layoutMap, setLayoutMap] = useState<LeafletMap | null>(null);
  const prevToolRef = useRef<DrawTool | null>(null);

  const handleOpenLayout = () => {
    // 进入布局时切回选择工具，退出后恢复
    if (store.activeTool !== 'select') {
      prevToolRef.current = store.activeTool;
    }
    store.setActiveTool('select');
    setLayoutOpen(true);
    diagnosisBus.emit({
      projectId: store.currentProjectId || 'unknown',
      action: 'LAYOUT_OPEN',
      target: 'layout_view',
      parameters: {},
      metadata: { source: 'user' },
    });
  };

  const handleCloseLayout = () => {
    setLayoutOpen(false);
    diagnosisBus.emit({
      projectId: store.currentProjectId || 'unknown',
      action: 'LAYOUT_CLOSE',
      target: 'layout_view',
      parameters: {},
      metadata: { source: 'user' },
    });
    if (prevToolRef.current) {
      store.setActiveTool(prevToolRef.current);
      prevToolRef.current = null;
    }
  };

  // 为对话服务提供 store 状态访问
  useEffect(() => {
    chatService.setStoreGetter(() => ({
      layers: store.layers,
      selectedLayerId: store.selectedLayerId,
      rightPanel: rightActiveTab,
    }));
  }, [store.layers, store.selectedLayerId, rightActiveTab]);

  // Zoom to layer handler
  const handleZoomToLayer = useCallback((layerId: string) => {
    setZoomToLayerId(layerId);
    setTimeout(() => setZoomToLayerId(null), 100);
  }, []);

  // 分析面板新增栅格图层时：入库并自动聚焦到该结果范围。
  // 若不聚焦，结果栅格只在远景视图里显示为“一小块彩色斑点”，其余是大面积白色底图，
  // 用户会误以为“连续因子数据为白 / 渲染异常”。
  const handleAddRasterLayer = useCallback(
    (layer: Layer) => {
      store.addLayer(layer);
      setZoomToLayerId(layer.id);
      setTimeout(() => setZoomToLayerId(null), 100);
    },
    [store.addLayer]
  );

  // ===== 坐标交互：复制提示 / 地图拾取 / 中心准星 =====
  const copyToClipboard = useCallback(async (text: string, tip: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast(tip);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setToast(tip);
      } catch {
        setToast('复制失败，请手动选择复制');
      }
      ta.remove();
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 地图单击拾取像元：进入拾取模式并登记回调
  const startMapPick = useCallback(
    (cb: (lat: number, lng: number) => void, tip = '请在地图上单击目标像元（Esc 取消）') => {
      pickCallbackRef.current = cb;
      setPickMode(true);
      setToast(tip);
    },
    []
  );

  const handleCoordinatePick = useCallback(
    (lat: number, lng: number) => {
      // 标注连续放置模式：每次单击落一条标注，保持拾取直到 Esc
      const ctx = labelPlaceRef.current;
      if (ctx) {
        const layer = store.layers.find((l) => l.id === ctx.layerId);
        if (!layer) {
          labelPlaceRef.current = null;
          setPickMode(false);
          return;
        }
        const label: LayerLabel = {
          id: createLayerLabelId(),
          text: ctx.text,
          position: [lat, lng],
          style: { ...ctx.style },
          visible: true,
          source: 'manual',
        };
        const next = [...(layer.labels ?? []), label];
        store.updateLayer(layer.id, { labels: next });
        savePersistedLabels(layer, next);
        diagnosisBus.emit({
          projectId: store.currentProjectId || 'project-1',
          action: 'LAYER_LABEL_ADD',
          target: `layer_${layer.id}`,
          parameters: {
            layerId: layer.id,
            layerName: layer.name,
            labelId: label.id,
            text: label.text,
            lat,
            lng,
            targetKind: /等高线/.test(layer.name) ? 'contour' : 'vector',
            source: 'manual',
          },
          metadata: { source: 'user' },
        });
        setToast('已放置标注，可继续单击地图（Esc 结束）');
        return;
      }
      setPickMode(false);
      const cb = pickCallbackRef.current;
      pickCallbackRef.current = null;
      cb?.(lat, lng);
    },
    [store.layers, store.updateLayer, store.currentProjectId]
  );

  // 统一退出地图取点：Esc、右键或平板可见的“取消拾取”按钮共用。
  const cancelMapPick = useCallback(() => {
    setPickMode(false);
    pickCallbackRef.current = null;
    labelPlaceRef.current = null;
  }, []);

  // Esc 取消拾取
  useEffect(() => {
    if (!pickMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelMapPick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickMode, cancelMapPick]);

  // 状态栏中心坐标按键：单击切换准星，长按复制中心坐标
  const centerHoldTimerRef = useRef<number | null>(null);
  const centerLongPressedRef = useRef(false);
  const handleCenterMouseDown = useCallback(() => {
    centerLongPressedRef.current = false;
    centerHoldTimerRef.current = window.setTimeout(() => {
      centerLongPressedRef.current = true;
      void copyToClipboard(
        `${store.mapCenter[0].toFixed(6)}, ${store.mapCenter[1].toFixed(6)}`,
        '已复制地图中心坐标',
      );
    }, 650);
  }, [copyToClipboard, store.mapCenter]);
  const handleCenterPointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'touch') handleCenterMouseDown();
    },
    [handleCenterMouseDown],
  );
  const handleCenterMouseUp = useCallback(() => {
    if (centerHoldTimerRef.current !== null) {
      window.clearTimeout(centerHoldTimerRef.current);
      centerHoldTimerRef.current = null;
    }
    // 短按统一交给 onClick 切换；长按标记由 onClick 消费，避免鼠标/触摸双触发。
  }, []);
  const handleCenterPointerUp = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'touch') handleCenterMouseUp();
    },
    [handleCenterMouseUp],
  );
  const handleCenterMouseLeave = useCallback(() => {
    if (centerHoldTimerRef.current !== null) {
      window.clearTimeout(centerHoldTimerRef.current);
      centerHoldTimerRef.current = null;
    }
  }, []);

  // 属性表高亮：按所选类别渲染「仅该类有色」的叠加层
  const highlightOverlay = useMemo(() => {
    if (!highlightClass) return null;
    const layer = store.layers.find((l) => l.id === highlightClass.layerId);
    if (!layer) return null;
    const grid =
      layer.type === 'raster' && layer.rasterData
        ? layer.rasterData
        : layer.type === 'dem' && layer.demData
          ? gridFromDEM(layer.demData, layer.name)
          : null;
    if (!grid) return null;
    const cats = categoriesOfLayer(layer) ?? [];
    const color = cats.find((c) => c.code === highlightClass.code)?.color ?? '#ffeb3b';
    const url = renderGridToImage(grid, {
      noDataColor: null,
      colorFn: (v) => (Math.round(v) === highlightClass.code ? color : null),
    });
    if (!url) return null;
    const b = layer.bounds
      ? { west: layer.bounds.west, south: layer.bounds.south, east: layer.bounds.east, north: layer.bounds.north }
      : { west: grid.bbox[0], south: grid.bbox[1], east: grid.bbox[2], north: grid.bbox[3] };
    return {
      url,
      bounds: [
        [b.south, b.west],
        [b.north, b.east],
      ] as [[number, number], [number, number]],
      opacity: 1,
      // 高亮时压暗原栅格，使所选类别保持原色、其余像元变淡
      dimLayerId: layer.id,
    };
  }, [highlightClass, store.layers]);

  // 属性表弹窗对应的图层
  const attrLayer = attrLayerId ? store.layers.find((l) => l.id === attrLayerId) ?? null : null;

  // Feature created handler
  const handleFeatureCreated = useCallback((feature: Feature, layerId: string) => {
    const layer = useAppStore.getState().layers.find((l) => l.id === layerId);
    if (layer) {
      const gate = canEditLayer(layer);
      if (!gate.ok) {
        alert(gate.reason);
        return;
      }
    }
    store.addFeaturesToLayer(layerId, [feature]);
  }, [store.addFeaturesToLayer]);

  // Feature updated handler（非 4326 图层只读，禁止写回错单位坐标）
  const handleFeatureUpdated = useCallback((featureId: string, feature: Feature, layerId: string) => {
    const layer = store.layers.find((l) => l.id === layerId);
    if (layer) {
      const gate = canEditLayer(layer);
      if (!gate.ok) {
        alert(gate.reason);
        return;
      }
    }
    store.updateFeature(layerId, featureId, feature);
  }, [store.layers, store.updateFeature]);

  // Feature deleted handler
  const handleFeatureDeleted = useCallback((featureId: string, layerId: string) => {
    const layer = store.layers.find((l) => l.id === layerId);
    if (layer) {
      const gate = canEditLayer(layer);
      if (!gate.ok) {
        alert(gate.reason);
        return;
      }
    }
    store.deleteFeature(layerId, featureId);
  }, [store.layers, store.deleteFeature]);

  // Feature selected handler
  const handleFeatureSelected = useCallback((feature: Feature | null) => {
    store.setSelectedFeature(feature);
  }, [store.setSelectedFeature]);

  // ============ ROI / POI ============
  // 新建入口统一在「绘制」工具条的感兴趣区/点，面板内只保留图层行编辑

  // 地图画完 ROI：建图层并展开参数面板
  const handleRoiCreated = useCallback((spec: RoiSpec) => {
    const layer = store.createRoiLayer(spec);
    store.setSelectedLayerId(layer.id);
    store.setExpandedLayerId(layer.id);
    store.setActiveTool('select');
  }, [store.createRoiLayer, store.setSelectedLayerId, store.setExpandedLayerId, store.setActiveTool]);

  // 地图画完 POI：优先写入已有 POI 图层，没有则新建
  const handlePoiCreated = useCallback((lng: number, lat: number) => {
    const state = useAppStore.getState();
    const existing = state.layers.find((l) => l.role === 'poi');
    const layer = existing || state.createPoiLayer();
    const seq = layer.features.length + 1;
    state.addPoi(layer.id, { name: `兴趣点 ${seq}`, lng, lat });
    state.setSelectedLayerId(layer.id);
    state.setExpandedLayerId(layer.id);
  }, []);

  const handlePoiLocate = useCallback((lng: number, lat: number) => {
    setLocateRequest({ lng, lat, zoom: 16, nonce: Date.now() });
  }, []);


  // Map move handler
  const handleMapMove = useCallback((center: [number, number], zoom: number) => {
    store.setMapView(center, zoom);
  }, [store.setMapView]);

  // Analysis result handler
  const handleAnalysisResult = useCallback((features: Feature[], name: string, crs: string = 'EPSG:4326') => {
    const layer: Layer = {
      // 同一次多字段/多要素结果可能在同毫秒内多次入库，必须带随机后缀避免 id 冲突
      id: `analysis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      type: 'vector',
      visible: true,
      opacity: 0.7,
      features,
      crs,
      crsSource: crs === 'EPSG:4326' ? 'default' : 'transform',
    };
    store.addLayer(layer);
    store.setSelectedLayerId(layer.id);
  }, [store.addLayer, store.setSelectedLayerId]);

  // 工程库：读取本地历史工程列表
  const refreshProjectRecords = useCallback(async (): Promise<ProjectLibrarySummary[]> => {
    setProjectRecordsLoading(true);
    try {
      const records = await listProjectRecords();
      setProjectRecords(records);
      return records;
    } catch (error) {
      console.warn('[PROJECT] 读取本地工程库失败:', error);
      setProjectRecords([]);
      return [];
    } finally {
      setProjectRecordsLoading(false);
    }
  }, []);

  // 导出 / 栅格导出 / 工程保存打开 / 清空（实现见 hooks/useProjectIO.ts，行为保持等价）
  // 保存工程时同步写入浏览器本地工程库，供下次启动的历史工程界面使用。
  const { handleExport, handleExportRaster, handleSaveProject, handleOpenProject, handleClearAll } =
    useProjectIO(store, {
      onProjectArchived: () => {
        void refreshProjectRecords();
      },
    });

  // 启动检查：工程库有历史工程时先让用户选择历史工程或新建工程
  useEffect(() => {
    if (projectStartupCheckedRef.current) return;
    projectStartupCheckedRef.current = true;
    void (async () => {
      const records = await refreshProjectRecords();
      if (records.length > 0) {
        setProjectLibraryStartup(true);
        setProjectLibraryOpen(true);
      }
    })();
  }, [refreshProjectRecords]);

  const openProjectLibrary = useCallback(() => {
    setProjectLibraryStartup(false);
    setProjectLibraryOpen(true);
    void refreshProjectRecords();
  }, [refreshProjectRecords]);

  const openProjectRecord = useCallback(async (recordId: string) => {
    setProjectRecordBusyId(recordId);
    try {
      const record = await readProjectRecord(recordId);
      if (!record) {
        alert('该历史工程已不存在，请刷新列表后重试。');
        await refreshProjectRecords();
        return;
      }
      const parsed = parseProjectFile(record.payload);
      writeCustomLegendEntriesToLayoutConfig(parsed.legendCustomEntries);
      store.loadWorkspace(parsed);
      setProjectLibraryOpen(false);
      setProjectLibraryStartup(false);
    } catch (error) {
      alert(`打开历史工程失败：${error instanceof Error ? error.message : '工程内容无法解析。'}`);
    } finally {
      setProjectRecordBusyId(null);
    }
  }, [store.loadWorkspace, refreshProjectRecords]);

  const createBlankProjectFromLibrary = useCallback(() => {
    const now = Date.now();
    const project = {
      id: `project-${now}`,
      name: '新地图',
      description: '空白地图',
      layers: [],
      createdAt: now,
      updatedAt: now,
    };
    store.loadWorkspace({
      projects: [project],
      currentProjectId: project.id,
      view: { center: [35.1019, 110.7422], zoom: 4 },
    });
    setProjectLibraryOpen(false);
    setProjectLibraryStartup(false);
  }, [store.loadWorkspace]);

  const removeProjectRecord = useCallback(async (recordId: string) => {
    try {
      await deleteProjectRecord(recordId);
      const records = await refreshProjectRecords();
      if (records.length === 0 && projectLibraryStartup) {
        setProjectLibraryOpen(false);
        setProjectLibraryStartup(false);
      }
    } catch (error) {
      alert(`删除历史工程失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }, [refreshProjectRecords, projectLibraryStartup]);

  // Load precipitation demo data handler
  const handleLoadPrecipitationDemo = useCallback(() => {
    const stations = generateDemoPrecipitationData();
    
    const features: Feature[] = stations.map((station, index) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [station.lng, station.lat],
      },
      properties: {
        id: station.id || `station-${index}`,
        name: station.name,
        precip_mm: station.value,
      },
    }));
    
    const newLayer: Layer = {
      id: `precip-stations-${Date.now()}`,
      name: '降水站点示例数据',
      type: 'vector',
      visible: true,
      opacity: 1,
      features,
    };
    
    store.addLayer(newLayer);
    store.setSelectedLayerId(newLayer.id);
    setZoomToLayerId(newLayer.id);
    setTimeout(() => setZoomToLayerId(null), 100);
    
    // 发射诊断事件
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'PRECIP_LOAD_DEMO_DATA',
      target: `layer_${newLayer.id}`,
      parameters: { source: 'demo' },
      metadata: { source: 'user' },
    });
  }, [store.addLayer, store.setSelectedLayerId]);

  // 通用示例数据加载：fetch 公网 URL → File → loadFile → 入库 + 诊断事件
  const handleLoadSampleItem = useCallback(async (item: SampleDataset) => {
    // 生成式示例（如降水站点）走原生成逻辑
    if (item.generator === 'precipitation') {
      await handleLoadPrecipitationDemo();
      return;
    }
    if (!item.url) {
      alert('该示例数据集缺少数据源');
      return;
    }
    const filename = item.filename ?? item.url.split('/').pop() ?? 'sample-data';
    try {
      const response = await fetch(item.url);
      if (!response.ok) throw new Error(`下载示例文件失败: ${response.status}`);
      const blob = await response.blob();
      const file = new File([blob], filename);
      const result = await loadFile(file);
      let layer: import('./types').Layer | null = null;
      if (result.success && 'layer' in result && result.layer) {
        // 栅格 / DEM 图层：统一用示例数据集的中文名（也使情景案例的图层匹配更直观）
        layer = {
          ...result.layer,
          name: item.name,
          id: `raster-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          sampleId: item.id,
        };
      } else if (result.success && 'data' in result && result.data) {
        // 矢量 GeoJSON：构建矢量图层（与 ProjectPanel 正常导入逻辑一致）
        const features: Feature[] = Array.isArray(result.data)
          ? result.data
          : (result.data as FeatureCollection).features;
        layer = {
          id: `vector-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: item.name,
          sampleId: item.id,
          type: 'vector',
          visible: true,
          opacity: 1,
          features,
          featureSubsets: initializeFeatureSubsets(features),
        };
      }
      if (layer) {
        store.addLayer(layer);
        store.setSelectedLayerId(layer.id);
        setZoomToLayerId(layer.id);
        setTimeout(() => setZoomToLayerId(null), 100);
        const crsWarning = (result as { warning?: string }).warning;
        if (crsWarning) alert(`栅格坐标系提示：${crsWarning}`);
        diagnosisBus.emit({
          projectId: 'project-1',
          action: (item.action ?? 'DATA_IMPORT') as DiagnosisAction,
          target: `layer_${layer.id}`,
          parameters: { filename, source: 'sample_data', sampleId: item.id },
          metadata: { source: 'user' },
        });
        return layer;
      }
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DATA_LOAD_ERROR',
        target: `sample_${item.id}`,
        parameters: {
          sampleId: item.id,
          filename,
          reason: (result as { error?: string }).error || 'unknown',
          source: 'sample_data',
        },
        metadata: { source: 'user' },
      });
      alert(`加载示例数据失败: ${(result as { error?: string }).error || '未知错误'}`);
    } catch (err) {
      console.error('[SAMPLE] 加载示例数据异常:', err);
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DATA_LOAD_ERROR',
        target: `sample_${item.id}`,
        parameters: {
          sampleId: item.id,
          filename,
          reason: err instanceof Error ? err.message : 'unknown',
          source: 'sample_data',
        },
        metadata: { source: 'user' },
      });
      alert(`加载示例数据失败: ${err instanceof Error ? err.message : '未知错误'}`);
    }
    return null;
  }, [store.addLayer, store.setSelectedLayerId, handleLoadPrecipitationDemo]);

  // DEM 三维化：把已加载的任意 DEM 图层（导入 DEM、情景 DEM 等）转为 3D 地形
  const handleOpenDem3D = useCallback((layer: Layer) => {
    if (layer.type !== 'dem' || !layer.demData) {
      setToast('当前图层不是有效的 DEM 高程数据，无法生成 3D 地形');
      return;
    }
    setDem3dSource({ layerId: layer.id, name: layer.name, dem: layer.demData });
  }, []);

  // 示例数据库条目：加载 DEM 图层后进入 3D 地形预览
  const handleViewSample3D = useCallback(async (item: SampleDataset) => {
    if (item.category !== 'DEM' || item.placeholder || item.openSourceUnavailable) return;
    setShowSampleDataModal(false);
    const layer = await handleLoadSampleItem(item);
    if (layer?.type === 'dem' && layer.demData) {
      setDem3dSource({ layerId: layer.id, name: layer.name, dem: layer.demData });
    }
  }, [handleLoadSampleItem]);

  // 情景案例：一键加载天目山 DEM（内置示例数据，随构建静态内置）
  // 返回新入库的图层，供「AI 指令自动操作」（如自动生成等高线）继续处理
  const loadTianmuForCase = useCallback(async () => {
    return handleLoadSampleItem({
      id: 'dem-hangzhou-tianmu',
      name: '杭州天目山 DEM',
      category: 'DEM',
      icon: '🏔️',
      format: 'GeoTIFF',
      sizeKB: 3609,
      description: '杭州天目山区域数字高程模型（EPSG:4326，单波段）。',
      url: '/demo-data/dem_hangzhou_tianmu.tif',
    });
  }, [handleLoadSampleItem]);

  /* ------------------------------------------------------------------------ */
  /* 自然语言助手：示例清单缓存与动作执行器（复用现有 handler / service）          */
  /* ------------------------------------------------------------------------ */

  const sampleManifestRef = useRef<SampleDataset[] | null>(null);
  const loadSampleManifest = useCallback(async (): Promise<SampleDataset[]> => {
    if (sampleManifestRef.current) return sampleManifestRef.current;
    try {
      const res = await fetch('/demo-data/sample-manifest.json');
      if (res.ok) {
        const json = (await res.json()) as { datasets?: SampleDataset[] };
        if (Array.isArray(json.datasets) && json.datasets.length) {
          sampleManifestRef.current = json.datasets;
          return json.datasets;
        }
      }
    } catch {
      // 离线/接口缺失时走内置兜底
    }
    const fallback = Object.values(FALLBACK_SAMPLES);
    sampleManifestRef.current = fallback;
    return fallback;
  }, []);

  /** 取得现有 DEM；没有则加载天目山教学 DEM */
  const ensureAssistantDem = useCallback(async (): Promise<Layer | null> => {
    const existing = useAppStore.getState().layers.find((l) => l.type === 'dem' && !!l.demData);
    if (existing) return existing;
    return (await loadTianmuForCase()) ?? null;
  }, [loadTianmuForCase]);

  // 任务链：注册示例数据加载器与布局入口（示例数据只在用户点选后使用）
  useEffect(() => {
    useChainStore.getState().registerSampleLoader(async () => {
      const existingSample = useAppStore
        .getState()
        .layers.find((l) => l.type === 'dem' && l.name === '杭州天目山 DEM');
      if (existingSample) return existingSample;
      await loadTianmuForCase();
      const layers = useAppStore.getState().layers;
      return [...layers].reverse().find((l) => l.type === 'dem') ?? null;
    });
    useChainStore.getState().registerLayoutOpener(handleOpenLayout);
  }, [loadTianmuForCase, handleOpenLayout]);

  // 任务链阻塞：在对话面板主动提醒一次（去重），不改变链状态
  useEffect(() => {
    let lastChain = useChainStore.getState().chainId;
    const unsubscribe = useChainStore.subscribe((state) => {
      if (state.chainId !== lastChain) {
        lastChain = state.chainId;
        resetChainStopNotifications();
      }
      const stop = state.runtime?.stop;
      if (!state.chainId || !stop || stop.stepId === '-') return;
      if (!shouldNotifyChainStop(state.chainId, stop)) return;
      const snapshot = state.getSnapshot();
      const blocker = snapshot?.blocker;
      let text = `模型构建器《${snapshot?.title ?? ''}》停在「${blocker?.stepTitle ?? stop.stepId}」：${stop.message}`;
      if (blocker?.fixes.length) text += `\n可以这样解决：${blocker.fixes.join('；')}。`;
      chatService.pushAssistantText(text, {
        attachments: chainAttachmentsForBlocker(stop.stepId, stop),
      });
    });
    return unsubscribe;
  }, []);

  /** 后置声明的 handler 通过 ref 引用，避免执行器依赖定义顺序 */
  const assistantHandlersRef = useRef<{
    addHydroRaster?: (name: string, dataUrl: string, bbox: [number, number, number, number], raster?: RasterGrid) => void;
    addHydroVector?: (name: string, geojson: FeatureCollection<LineString>) => void;
    pickCase?: (slug: string) => void;
  }>({});

  const executeAssistantStep = useCallback(
    async (step: AssistantStep, opts?: { confirmed?: boolean }): Promise<ActionResult> => {
      const action = step.action;
      const slots = step.slots;
      const layersNow = () => useAppStore.getState().layers;
      const selectedId = () => useAppStore.getState().selectedLayerId;

      // 任务链 / 图编辑器编排：由独立模块驱动既有运行态，未命中再走本文件原有 switch
      const orchestrated = await runOrchestrationAction(step);
      if (orchestrated) return orchestrated;

      const needConfirm = (error: string): ActionResult => ({
        status: 'need-confirm',
        action,
        title: ACTION_META[action].label,
        summary: '等待确认',
        error,
        guideChapterId: ACTION_META[action].guideChapterId,
      });

      const pickRasterTarget = (): Layer | null => {
        const all = layersNow();
        if (slots.layerName) {
          const hit = all.find((l) => layerNameMatches(l.name, slots.layerName));
          return hit && rasterGridOf(hit) ? hit : null;
        }
        const sid = selectedId();
        const selected = sid ? all.find((l) => l.id === sid) : null;
        if (selected && rasterGridOf(selected)) return selected;
        const dem = all.find((l) => l.type === 'dem' && !!l.demData);
        if (dem) return dem;
        return all.find((l) => !!l.rasterData) ?? null;
      };

      const hasPolygonal = (layer: Layer): boolean =>
        Array.isArray(layer.features) &&
        layer.features.some(
          (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
        );

      /** 选一个可参与分析的矢量图层：优先名称 → 当前选中 → 首个面图层 → 首个矢量图层 */
      const pickVectorTarget = (name?: string, polygonOnly = false): Layer | null => {
        const all = layersNow().filter(
          (l) => l.type === 'vector' && Array.isArray(l.features) && l.features.length > 0,
        );
        const ok = (l: Layer | null | undefined): l is Layer =>
          !!l && (!polygonOnly || hasPolygonal(l));
        if (name) {
          // 精确同名优先；其次是名称匹配且不是分析结果图层，避免「调查区」命中「…- 缓冲 500m」
          const hit =
            all.find((l) => l.name === name) ??
            all.find(
              (l) => !/ - (缓冲|裁剪|交集|并集|差集|叠加)/.test(l.name) && layerNameMatches(l.name, name),
            ) ??
            all.find((l) => layerNameMatches(l.name, name));
          if (ok(hit)) return hit;
        }
        if (slots.layerId) {
          const byId = all.find((l) => l.id === slots.layerId);
          if (ok(byId)) return byId;
        }
        const sid = selectedId();
        const selected = sid ? all.find((l) => l.id === sid) : null;
        if (ok(selected)) return selected;
        if (polygonOnly) return all.find((l) => hasPolygonal(l)) ?? null;
        return all[0] ?? null;
      };

      /** 选一个含点要素的矢量图层 */
      const pickPointLayer = (name?: string): Layer | null => {
        const isPoint = (l: Layer): boolean =>
          Array.isArray(l.features) &&
          l.features.some((f) => f.geometry?.type === 'Point' || f.geometry?.type === 'MultiPoint');
        const all = layersNow().filter(
          (l) => l.type === 'vector' && Array.isArray(l.features) && l.features.length > 0,
        );
        if (name) {
          const hit = all.find((l) => layerNameMatches(l.name, name));
          if (hit && isPoint(hit)) return hit;
        }
        if (slots.layerId) {
          const byId = all.find((l) => l.id === slots.layerId);
          if (byId && isPoint(byId)) return byId;
        }
        const sid = selectedId();
        const selected = sid ? all.find((l) => l.id === sid) : null;
        if (selected && isPoint(selected)) return selected;
        return all.find((l) => isPoint(l)) ?? null;
      };

      // 扩展分析工具（剖面/重分类/重采样/加权叠加/水文单步/灾害链/降水/分区统计/投影校验/符号化/配准）
      let toolAction: ActionResult | null = null;
      try {
        toolAction = await runToolAction(
          step,
          {
            layers: layersNow(),
            addLayer: (layer) => useAppStore.getState().addLayer(layer),
            removeLayer: (id) => useAppStore.getState().removeLayer(id),
            updateLayer: (id, updates) => useAppStore.getState().updateLayer(id, updates),
            needConfirm,
          },
          opts,
        );
      } catch (err) {
        return failResult(action, ACTION_META[action]?.label ?? '工具执行', `执行异常：${(err as Error).message}`);
      }
      if (toolAction) return toolAction;

      try {
        switch (action) {
          case 'load-sample': {
            const manifest = await loadSampleManifest();
            const ids = slots.datasetIds?.length
              ? slots.datasetIds
              : ['tianmu-study-area', 'dem-hangzhou-tianmu', 'tianmu-landuse-2020'];
            const loaded: string[] = [];
            const failed: string[] = [];
            for (const id of ids) {
              const item = manifest.find((d) => d.id === id) ?? FALLBACK_SAMPLES[id];
              if (!item) {
                failed.push(`${id}（清单中不存在）`);
                continue;
              }
              if (item.generator === 'precipitation') {
                await handleLoadPrecipitationDemo();
                loaded.push(item.name);
              } else {
                const layer = await handleLoadSampleItem(item);
                if (layer) loaded.push(layer.name);
                else failed.push(item.name);
              }
            }
            if (!loaded.length) {
              return failResult(action, '示例数据未载入', `失败：${failed.join('、') || '未知原因'}`);
            }
            return okResult(
              action,
              `已载入 ${loaded.length} 个数据集`,
              `${loaded.join('、')}${failed.length ? `；失败：${failed.join('、')}` : ''}；结果在左侧图层管理器`,
            );
          }

          case 'switch-basemap': {
            const id = slots.basemapId;
            if (!id) return failResult(action, '未指定底图', '请说明目标底图（卫星影像/街道/地形图/暗色/浅色）。');
            setBasemapId(id);
            const label = id === 'none' ? '无底图' : getBasemapById(id)?.name ?? id;
            return okResult(action, `已切换到「${label}」`, '底图仅影响显示，图层数据未改变');
          }

          case 'toggle-layer': {
            const all = layersNow();
            if (!all.length) return failResult(action, '没有可操作的图层', '当前项目还没有图层，请先加载示例数据。');
            let target: Layer | null = null;
            if (slots.layerId) target = all.find((l) => l.id === slots.layerId) ?? null;
            if (!target && slots.layerName) {
              const hits = all.filter((l) => layerNameMatches(l.name, slots.layerName));
              const sid = selectedId();
              target = hits.find((l) => l.id === sid) ?? hits[0] ?? null;
            }
            if (!target) {
              const sid = selectedId();
              target = sid ? all.find((l) => l.id === sid) ?? null : null;
            }
            if (!target) {
              const names = all.slice(0, 5).map((l) => l.name).join('、');
              return failResult(
                action,
                '没找到对应图层',
                `名称「${slots.layerName ?? '未指定'}」未匹配；当前图层：${names}`,
              );
            }
            const visible = slots.visible ?? !target.visible;
            store.updateLayer(target.id, { visible });
            return okResult(
              action,
              `图层「${target.name}」已${visible ? '显示' : '隐藏'}`,
              `当前共 ${all.length} 个图层`,
            );
          }

          case 'zoom-location': {
            if (slots.lat === undefined || slots.lng === undefined) {
              return failResult(action, '缺少坐标', '请提供经纬度或地名。');
            }
            store.setMapView([slots.lat, slots.lng], slots.zoom ?? 12);
            const label = slots.regionName
              ? slots.regionName
              : `${slots.lng.toFixed(4)}, ${slots.lat.toFixed(4)}`;
            return okResult(action, `已定位到${label}`, `中心 ${slots.lat.toFixed(4)}, ${slots.lng.toFixed(4)}，缩放 ${slots.zoom ?? 12}`);
          }

          case 'render-dem': {
            const dem = await ensureAssistantDem();
            if (!dem?.demData) return failResult(action, '没有 DEM', '未能加载或找到 DEM 图层。');
            const style = slots.demStyle ?? 'composite';
            const base = dem.demRenderOptions ?? { style: 'elevation' as const, colorScheme: 'terrain' as const };
            store.updateLayer(dem.id, {
              visible: true,
              demRenderOptions: { ...base, style },
            });
            openAnalysisTab('dem');
            const styleName = style === 'hillshade' ? '山体阴影' : style === 'elevation' ? '分层设色' : '综合渲染';
            return okResult(action, `已用${styleName}渲染「${dem.name}」`, 'DEM 图层已显示，并打开 DEM 分析面板');
          }

          case 'generate-contours': {
            const dem = await ensureAssistantDem();
            if (!dem?.demData) return failResult(action, '没有 DEM', '未能加载或找到 DEM 图层。');
            const prefix = `${dem.name} - 等高线`;
            const existing = layersNow().filter((l) => l.name.includes(prefix));
            if (existing.length && !opts?.confirmed) {
              return needConfirm(`已存在 ${existing.length} 个「${prefix}」图层，继续会删除旧等高线并重新生成。`);
            }
            existing.forEach((l) => store.removeLayer(l.id));
            const interval = slots.interval ?? suggestContourInterval(dem.demData.stats.range);
            const contours = await createContoursFromDem(dem, interval);
            if (!contours) {
              return failResult(action, '未生成等高线', `「${dem.name}」高程起伏不足，等高距 ${interval}m 时没有有效等高线。`);
            }
            const ts = Date.now();
            store.addLayer({
              id: `contour-${ts}`,
              name: `${prefix} (${contours.interval}m)`,
              type: 'vector',
              visible: true,
              opacity: 1,
              features: contours.features.map((f, i) => ({ ...f, id: `contour-${ts}-${i}` })),
            });
            openAnalysisTab('dem');
            diagnosisBus.emit({
              projectId: 'project-1',
              action: 'DEM_CONTOUR_GENERATE',
              target: `layer_${dem.id}`,
              parameters: { interval: contours.interval, source: 'assistant' },
              metadata: { source: 'user' },
            });
            return okResult(
              action,
              `已生成 ${contours.features.length} 条等高线`,
              `等高距 ${contours.interval}m；新图层「${prefix} (${contours.interval}m)」已入库`,
            );
          }

          case 'slope-aspect': {
            const dem = await ensureAssistantDem();
            if (!dem?.demData) return failResult(action, '没有 DEM', '未能加载或找到 DEM 图层。');
            const mode = slots.terrainMode ?? 'both';
            const prefixes = mode === 'aspect' ? ['terrain-aspect-'] : mode === 'slope' ? ['terrain-slope-'] : ['terrain-slope-', 'terrain-aspect-'];
            const existing = layersNow().filter((l) => prefixes.some((p) => l.id.startsWith(p)));
            if (existing.length && !opts?.confirmed) {
              return needConfirm(`已存在 ${existing.length} 个坡度/坡向结果图层，继续会覆盖它们。`);
            }
            const built = buildSlopeAspectLayers(dem, mode, {
              layers: layersNow(),
              onAddLayer: store.addLayer,
              onRemoveLayer: store.removeLayer,
              onSelectLayer: store.setSelectedLayerId,
            });
            openAnalysisTab('terrain');
            const parts: string[] = [];
            if (built.slope) {
              parts.push(`坡度 ${built.slope.min.toFixed(1)}°~${built.slope.max.toFixed(1)}°（均值 ${built.slope.mean.toFixed(1)}°）`);
            }
            if (built.aspect) {
              parts.push(`坡向 ${built.aspect.min.toFixed(0)}°~${built.aspect.max.toFixed(0)}°`);
            }
            if (!built.layers.length) return failResult(action, '未生成坡度/坡向', '渲染结果为空，请检查 DEM 数据。');
            return okResult(action, `已生成 ${built.layers.length} 个地形图层`, parts.join('；'));
          }

          case 'hydro-chain': {
            const dem = await ensureAssistantDem();
            if (!dem?.demData) return failResult(action, '没有 DEM', '水文分析需要 DEM，但未能加载或找到 DEM 图层。');
            hydroManager.loadDem(dem.demData, dem.id, dem.name);

            const tools = slots.hydroTools?.length
              ? slots.hydroTools
              : (['fill', 'flowdir', 'flowacc', 'stream', 'watershed'] as const);
            let threshold = slots.threshold;
            const outputs: string[] = [];
            const messages: string[] = [];

            for (const tool of tools) {
              if (tool === 'stream' && threshold === undefined) {
                if (!hydroManager.hasResult('flowacc')) {
                  await hydroManager.runTool('flowacc', { autoBasins: true });
                }
                threshold = hydroManager.suggestThreshold();
              }
              const summary = await hydroManager.runTool(
                tool,
                { autoBasins: true, threshold },
                (output) => {
                  outputs.push(output.name);
                  if (output.kind === 'raster') {
                    assistantHandlersRef.current.addHydroRaster?.(output.name, output.dataUrl, output.bbox, output.grid);
                  } else {
                    assistantHandlersRef.current.addHydroVector?.(output.name, output.geojson as FeatureCollection<LineString>);
                  }
                },
              );
              if (summary?.message) messages.push(summary.message);
              diagnosisBus.emit({
                projectId: 'project-1',
                action: HYDRO_DIAGNOSIS_ACTION[tool],
                target: `layer_${dem.id}`,
                parameters: { tool, threshold, source: 'assistant' },
                metadata: { source: 'user' },
              });
            }

            openAnalysisTab('hydrology');
            return okResult(
              action,
              `水文链路已完成 ${tools.length} 步`,
              `${messages.join('；') || '各步骤已完成'}${outputs.length ? `；结果图层：${outputs.join('、')}` : ''}${threshold !== undefined ? `；河网阈值 ${threshold}` : ''}`,
            );
          }

          case 'raster-classify': {
            const target = pickRasterTarget();
            if (!target) {
              return failResult(
                action,
                '没有可分级的目标栅格',
                slots.layerName
                  ? `未找到名称包含「${slots.layerName}」且带栅格数据的图层。`
                  : '当前没有栅格/DEM 图层，请先加载示例数据。',
              );
            }
            const grid = rasterGridOf(target);
            if (!grid) return failResult(action, '目标图层没有栅格数据', target.name);
            const k = slots.classCount ?? 5;
            const vals = collectValidValues(grid);
            if (!vals.length) return failResult(action, '没有有效像元', `「${target.name}」全部为 NoData。`);
            const breaks = jenksBreaks(vals, k);
            const named = `${target.name} - Jenks ${k}级`;
            const existing = layersNow().filter((l) => l.name === named);
            if (existing.length && !opts?.confirmed) {
              return needConfirm(`已存在「${named}」，继续会覆盖旧的分级结果。`);
            }
            existing.forEach((l) => store.removeLayer(l.id));
            const out = reclassify(grid, breaks, { elseValue: 0 });
            const url = renderGridToImage(out, { stops: PRESETS.viridis });
            if (!url) return failResult(action, '分级渲染失败', '栅格转图片返回空结果。');
            const counts = new Array(k).fill(0) as number[];
            for (let i = 0; i < out.data.length; i++) {
              const v = out.data[i] as number;
              if (v >= 1 && v <= k) counts[v - 1] += 1;
            }
            const id = `raster-classify-${Date.now()}`;
            store.addLayer({
              id,
              name: named,
              type: 'raster',
              visible: true,
              opacity: 0.85,
              features: [],
              rasterUrl: url,
              rasterData: out,
              bounds: { north: grid.bbox[3], south: grid.bbox[1], east: grid.bbox[2], west: grid.bbox[0] },
            });
            return okResult(
              action,
              `已把「${target.name}」分为 ${k} 级`,
              `各级像元 ${counts.map((c, i) => `${i + 1}级 ${c}`).join('，')}；结果图层「${named}」已入库`,
            );
          }

          case 'raster-mask': {
            const all = layersNow();
            const target = pickRasterTarget();
            if (!target) return failResult(action, '没有可掩膜的目标栅格', '请先加载栅格/DEM 数据。');
            const grid = rasterGridOf(target);
            if (!grid) return failResult(action, '目标图层没有栅格数据', target.name);

            let landuse = all.find((l) => /土地利用|土地覆盖|地表覆盖|land[_-]?use|landcover/i.test(l.name)) ?? null;
            if (!landuse?.rasterData) {
              const manifest = await loadSampleManifest();
              const item = manifest.find((d) => d.id === 'tianmu-landuse-2020') ?? FALLBACK_SAMPLES['tianmu-landuse-2020'];
              const loaded = await handleLoadSampleItem(item);
              if (loaded?.rasterData) landuse = loaded;
            }
            if (!landuse?.rasterData) {
              return failResult(action, '缺少土地利用掩膜源', '未能加载「天目山地区土地利用类型」栅格。');
            }

            const maskGrid = buildLanduseMaskGrid(landuse, grid, {
              keepCodes: slots.maskKeepCodes ?? MASK_KEEP_CODES,
            });
            if (!maskGrid) return failResult(action, '掩膜层构建失败', '土地利用栅格缺少可用的栅格数据。');
            const before = buildStats(grid).validCount;
            const out = runMask(grid, maskGrid, {
              min: 1,
              max: 1,
              name: `${target.name}（掩膜）`,
            });
            const after = buildStats(out).validCount;
            const url = renderGridToImage(out, { stops: PRESETS.default });
            if (!url) return failResult(action, '掩膜渲染失败', '栅格转图片返回空结果。');
            const name = `${target.name} - 掩膜结果`;
            const existing = layersNow().filter((l) => l.name === name);
            existing.forEach((l) => store.removeLayer(l.id));
            store.addLayer({
              id: `raster-mask-${Date.now()}`,
              name,
              type: 'raster',
              visible: true,
              opacity: 0.85,
              features: [],
              rasterUrl: url,
              rasterData: out,
              bounds: { north: grid.bbox[3], south: grid.bbox[1], east: grid.bbox[2], west: grid.bbox[0] },
            });
            return okResult(
              action,
              `已用「${landuse.name}」完成掩膜`,
              `有效像元 ${before} → ${after}（剔除 ${before - after}）；结果图层「${name}」已入库`,
            );
          }

          case 'buffer-analysis': {
            let target = pickVectorTarget(slots.layerName);
            // 选中的是上一次分析结果时回到它的源图层，避免「再做一次缓冲」变成套娃；
            // 用户明确点名完整结果图层名时保持原样。
            if (
              target &&
              target.name !== slots.layerName &&
              / - (缓冲|裁剪|交集|并集|差集|叠加)/.test(target.name)
            ) {
              const baseName = target.name.replace(/\s*-\s*(缓冲|裁剪|交集|并集|差集|叠加).*$/, '');
              const base = baseName ? pickVectorTarget(baseName) : null;
              if (base && base.id !== target.id) target = base;
            }
            if (!target) {
              return failResult(
                action,
                '没有可缓冲的矢量图层',
                '请先加载或选中一个点/线/面图层，或在指令里写明图层名。',
              );
            }
            const distance = slots.bufferDistanceMeters ?? 500;
            const buffered = createBufferPro(target.features, {
              distance,
              unit: 'meters',
              dissolve: slots.bufferDissolve ?? false,
              steps: 128,
              dissolveTolerance: 0.01,
            });
            if (!buffered.features.length) {
              return failResult(action, '缓冲结果为空', '输入几何可能退化，未生成有效缓冲面。');
            }
            const name = `${target.name} - 缓冲 ${distance}m`;
            layersNow()
              .filter((l) => l.name === name)
              .forEach((l) => store.removeLayer(l.id));
            handleAnalysisResult(buffered.features, name);
            const warnText = buffered.warnings.length
              ? `；注意：${buffered.warnings.join('，')}`
              : '';
            const failText = buffered.failed.length
              ? `；${buffered.failed.length} 个要素失败：${buffered.failed
                  .slice(0, 3)
                  .map((f) => `#${f.index} ${f.reason}`)
                  .join('，')}`
              : '';
            return okResult(
              action,
              `已对「${target.name}」生成 ${buffered.features.length} 个 ${distance}m 缓冲`,
              `分析投影 ${buffered.analysisEpsg}；缓冲总面积 ${(buffered.areaM2 / 10000).toFixed(2)} 公顷；结果图层「${name}」已入库${warnText}${failText}`,
            );
          }

          case 'vector-overlay': {
            const a = pickVectorTarget(slots.layerName, true);
            if (!a) {
              return failResult(
                action,
                '没有可参与叠加的矢量面图层',
                '请先加载或选中一个面图层（点/线不能直接做面叠加）。',
              );
            }
            const all = layersNow();
            let b: Layer | null = null;
            if (slots.otherLayerId) {
              b = all.find((l) => l.id === slots.otherLayerId && l.type === 'vector') ?? null;
            }
            if (!b && slots.otherLayerName) {
              b =
                all.find(
                  (l) =>
                    l !== a &&
                    l.type === 'vector' &&
                    Array.isArray(l.features) &&
                    l.features.length > 0 &&
                    layerNameMatches(l.name, slots.otherLayerName),
                ) ?? null;
            }
            if (!b) {
              const sid = selectedId();
              b =
                all.find(
                  (l) =>
                    l !== a && l.id === sid && l.type === 'vector' && hasPolygonal(l),
                ) ??
                all.find((l) => l !== a && l.type === 'vector' && hasPolygonal(l)) ??
                null;
            }
            if (!b) {
              return failResult(
                action,
                '缺少第二个参照面图层',
                '请再加载一个面图层，或用「把 A 和 B 求交」明确说明参照图层名。',
              );
            }
            const operation = slots.overlayOperation ?? 'intersect';
            const res = overlayPolygons(a.features, b.features, operation);
            if (!res.features.length) {
              return failResult(
                action,
                `${operation}结果为空`,
                `「${a.name}」与「${b.name}」在该操作下没有相交区域。`,
              );
            }
            const opLabel = {
              intersect: '求交',
              union: '并集',
              difference: '差集',
              clip: '裁剪',
            }[operation];
            const name = `${a.name} ${opLabel} ${b.name}`;
            layersNow()
              .filter((l) => l.name === name)
              .forEach((l) => store.removeLayer(l.id));
            handleAnalysisResult(res.features, name);
            const warnText = res.warnings.length ? `；注意：${res.warnings.join('，')}` : '';
            return okResult(
              action,
              `已完成「${a.name}」${opLabel}「${b.name}」`,
              `分析投影 ${res.analysisEpsg}；A ${(res.areaA_m2 / 10000).toFixed(2)} 公顷，B ${(res.areaB_m2 / 10000).toFixed(2)} 公顷，结果 ${(res.areaOut_m2 / 10000).toFixed(2)} 公顷；结果图层「${name}」已入库${warnText}`,
            );
          }

          case 'raster-clip': {
            const target = pickRasterTarget();
            if (!target) {
              return failResult(action, '没有可裁剪的目标栅格', '请先加载 DEM 或栅格数据。');
            }
            const grid = rasterGridOf(target);
            if (!grid) return failResult(action, '目标图层没有栅格数据', target.name);

            const poly =
              pickVectorTarget(slots.otherLayerName, true) ??
              layersNow().find(
                (l) =>
                  l.type === 'vector' &&
                  hasPolygonal(l) &&
                  /调查区|研究区|边界|study|area/i.test(l.name),
              ) ??
              null;
            if (!poly) {
              return failResult(
                action,
                '缺少裁剪用的面图层',
                '请再加载一个面图层（如天目山调查区），或用「用调查区裁剪 DEM」明确说明。',
              );
            }
            const name = `${target.name} - 按面裁剪（${poly.name}）`;
            const out = clipGridToPolygon(grid, poly.features, { name });
            if (out.width < 1 || out.height < 1) {
              return failResult(action, '裁剪窗口为空', `「${poly.name}」与「${target.name}」范围不相交。`);
            }
            const url = renderGridToImage(out, { stops: PRESETS.viridis });
            if (!url) return failResult(action, '裁剪渲染失败', '栅格转图片返回空结果。');
            layersNow()
              .filter((l) => l.name === name)
              .forEach((l) => store.removeLayer(l.id));
            handleAddRasterLayer({
              id: `raster-clip-${Date.now()}`,
              name,
              type: 'raster',
              visible: true,
              opacity: 0.85,
              features: [],
              rasterUrl: url,
              rasterData: out,
              bounds: {
                north: out.bbox[3],
                south: out.bbox[1],
                east: out.bbox[2],
                west: out.bbox[0],
              },
            });
            const valid = countValidCells(out);
            return okResult(
              action,
              `已用「${poly.name}」裁剪「${target.name}」`,
              `窗口 ${out.width}×${out.height}；有效像元 ${valid}/${out.width * out.height}；范围 ${out.bbox
                .map((v) => v.toFixed(4))
                .join(', ')}；结果图层「${name}」已入库`,
            );
          }

          case 'idw-interpolate': {
            const points = pickPointLayer(slots.layerName);
            if (!points) {
              return failResult(
                action,
                '没有可插值的点图层',
                '请先加载或选中一个含数值字段的点图层（如降水站点）。',
              );
            }
            const bbox = bboxOfFeatures(points.features);
            if (!(bbox[2] > bbox[0] && bbox[3] > bbox[1])) {
              return failResult(action, '点图层范围无效', `「${points.name}」所有点几乎重合，无法建立插值网格。`);
            }
            const cell = slots.cellSizeMeters ?? suggestIdwCellSize(bbox);
            let result;
            try {
              result = await runIdw(points.features, {
                bbox,
                cellSizeMeters: cell,
                power: slots.idwPower ?? 2,
                searchRadiusMeters: slots.idwRadiusMeters ?? 0,
                k: slots.idwK ?? 12,
                name: `${points.name} - IDW`,
              });
            } catch (error) {
              const suggested = suggestIdwCellSize(bbox);
              return failResult(
                action,
                'IDW 插值未完成',
                `${error instanceof Error ? error.message : String(error)}；可改为像元 ≥ ${suggested} m 或缩小分析范围。`,
              );
            }
            const url = renderGridToImage(result.grid, { stops: PRESETS.viridis });
            if (!url) return failResult(action, '插值渲染失败', '栅格转图片返回空结果。');
            const name = `${points.name} - IDW ${cell}m`;
            layersNow()
              .filter((l) => l.name === name)
              .forEach((l) => store.removeLayer(l.id));
            handleAddRasterLayer({
              id: `idw-${Date.now()}`,
              name,
              type: 'raster',
              visible: true,
              opacity: 0.85,
              features: [],
              rasterUrl: url,
              rasterData: result.grid,
              bounds: {
                north: result.grid.bbox[3],
                south: result.grid.bbox[1],
                east: result.grid.bbox[2],
                west: result.grid.bbox[0],
              },
            });
            const d = result.diagnostics;
            const cv =
              d.stationCount >= 2 && Number.isFinite(d.rmse)
                ? `LOO RMSE ${d.rmse.toFixed(3)}，MAE ${d.mae.toFixed(3)}，偏差 ${d.bias.toFixed(3)}，R² ${d.r2.toFixed(3)}`
                : '站点不足 2 个，未做留一法验证';
            const skipText = result.skipped.length
              ? `；跳过 ${result.skipped.length} 个点：${result.skipped
                  .slice(0, 3)
                  .map((s) => `#${s.index} ${s.reason}`)
                  .join('，')}`
              : '';
            return okResult(
              action,
              `已用 ${d.usedStationCount} 个站点完成 IDW 插值`,
              `网格 ${result.grid.width}×${result.grid.height}；有效像元 ${countValidCells(result.grid)}/${
                result.grid.width * result.grid.height
              }；分析投影 ${d.analysisEpsg}；${cv}；结果图层「${name}」已入库${skipText}`,
            );
          }

          case 'reproject-vector': {
            const target = pickVectorTarget(slots.layerName);
            if (!target) {
              return failResult(action, '没有可校验的矢量图层', '请先加载或选中一个矢量图层。');
            }
            const epsg = slots.targetEpsg ?? analysisCrsForBbox(bboxOfFeatures(target.features)).epsg;
            const crs = analysisCrsOf(epsg);
            const projected = target.features.map((f) => projectFeature(f, crs));
            const pb = bboxOfFeatures(projected);
            const srcBBox = bboxOfFeatures(target.features);
            const widthM = pb[2] - pb[0];
            const heightM = pb[3] - pb[1];
            return okResult(
              action,
              `「${target.name}」已按 ${crs.epsg} 完成投影校验（不产出新图层）`,
              `投影范围 x ${pb[0].toFixed(2)}~${pb[2].toFixed(2)}，y ${pb[1].toFixed(2)}~${pb[3].toFixed(2)}（约 ${(
                widthM / 1000
              ).toFixed(2)}×${(heightM / 1000).toFixed(2)} km）；源范围 ${srcBBox
                .map((v) => v.toFixed(4))
                .join(', ')}；原始数据仍保存为 EPSG:4326，未改动`,
            );
          }

          case 'plant-suitability': {
            const existing = layersNow().filter((l) => l.id.startsWith('plant-zone-') || l.name.includes('三级区划'));
            if (existing.length && !opts?.confirmed) {
              return needConfirm(`已存在 ${existing.length} 个植物区划结果图层，继续会覆盖旧的综合得分与三级区划。`);
            }
            const dem = await ensureAssistantDem();
            if (!dem?.demData) return failResult(action, '没有 DEM', '植物适宜性分析需要 DEM，但未能加载或找到 DEM 图层。');
            const result = runPlantSuitability({
              layers: layersNow(),
              onAddLayer: store.addLayer,
              onRemoveLayer: store.removeLayer,
              onSelectLayer: store.setSelectedLayerId,
              demLayerId: dem.id,
            });
            openAnalysisTab('plant');
            const zoneText = result.zones
              .map((z) => `${z.label} ${z.ratio.toFixed(1)}%（${z.count} 像元）`)
              .join('，');
            return okResult(
              action,
              `已基于「${result.demName}」生成山核桃适宜性区划`,
              `网格 ${result.gridSize}；综合得分 ${result.scoreMin.toFixed(2)}~${result.scoreMax.toFixed(2)}；${zoneText}${result.masked ? `；已用「${result.maskLayerName}」掩膜` : '；未使用土地利用掩膜'}`,
            );
          }

          case 'open-layout': {
            handleOpenLayout();
            return okResult(action, '已进入布局制图视图', '可配置图例、指北针、比例尺后打印或导出');
          }

          case 'open-case': {
            if (slots.caseSlug) {
              assistantHandlersRef.current.pickCase?.(slots.caseSlug);
              const name = CASE_LIBRARY.find((c) => c.slug === slots.caseSlug)?.title ?? slots.caseSlug;
              return okResult(action, `已打开情景「${name}」`, '情景任务面板与任务点已就绪');
            }
            setCaseSelectOpen(true);
            return okResult(action, '已打开情景任务选择器', '请选择一个情景开始，或告诉我要打开哪条情景任务');
          }

          case 'open-guide': {
            const chapterId = slots.guideChapterId ?? 'overview';
            setGuideChapterId(chapterId);
            setShowGuideModal(true);
            return okResult(action, '已打开使用指南', `定位到章节 ${chapterId}`);
          }

          case 'open-analysis': {
            const tool = slots.analysisTool ?? 'analysis';
            openAnalysisTab(tool);
            if (tool === 'transform' && slots.analysisTab === 'georef') {
              setTransformFocusTab({ tab: 'georef', nonce: Date.now() });
            }
            return okResult(action, `已打开「${TOOL_META[tool]?.label ?? tool}」面板`, '可在面板中继续调整参数或执行工具');
          }

          case 'clear-layers': {
            const all = layersNow();
            if (!all.length) return okResult(action, '当前没有图层', '无需清空');
            all.forEach((l) => store.removeLayer(l.id));
            return okResult(action, `已清空 ${all.length} 个图层`, '所有矢量/栅格/DEM 图层已移除');
          }

          case 'reset-view': {
            store.setMapView([39.909, 116.397], 10);
            return okResult(action, '已重置地图视图', '中心 39.909, 116.397，缩放 10');
          }

          default:
            return failResult(action, '未实现的动作', `动作 ${action} 暂无执行器。`);
        }
      } catch (err) {
        return failResult(
          action,
          `${ACTION_META[action].label}执行异常`,
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [
      handleLoadPrecipitationDemo,
      handleLoadSampleItem,
      handleOpenLayout,
      handleAnalysisResult,
      handleAddRasterLayer,
      loadSampleManifest,
      ensureAssistantDem,
      openAnalysisTab,
      store,
    ],
  );

  // 注册自然语言助手执行器（每次依赖变化时替换，保证拿到最新图层状态）
  useEffect(() => {
    chatService.registerAssistantRunner(executeAssistantStep);
  }, [executeAssistantStep]);

  // 教学站内嵌预置：仅 iframe 内且开关打开时生效，独立运行零副作用
  useTeachingBridge(executeAssistantStep);

  // 注册附件点击：查看结果图层 → 选中图层并打开对应分析面板
  useEffect(() => {
    chatService.registerAttachmentHandler((a) => {
      if (a.type !== 'result') return;
      const ids = a.layerIds ?? [];
      if (ids.length) store.setSelectedLayerId(ids[0]);
      const panel = a.panel ?? (a.actionId ? ACTION_META[a.actionId].panel : undefined);
      if (panel) openAnalysisTab(panel);
      setShowAnalysisToolModal(false);
    });
  }, [store.setSelectedLayerId, openAnalysisTab]);

  // 注册 AI 助手"自动操作"执行器（解码自动操作意图 → 在这里执行真实 GIS 操作）
  useEffect(() => {
    chatService.registerAutoActionRunner(async (actionId) => {
      switch (actionId) {
        case 'auto-load-tianmu': {
          loadTianmuForCase();
          openAnalysisTab('dem');
          return '已将天目山 DEM 载入并打开 DEM 分析面板。';
        }
        case 'auto-dem-stat': {
          loadTianmuForCase();
          openAnalysisTab('dem');
          return '已载入天目山 DEM 并打开分析面板，可查看高程统计。';
        }
        case 'auto-contour': {
          // 真正的自动出图：取得 DEM（已载入则复用）→ 推荐等高距 → 生成等高线图层
          const existingDem = store.layers.find((l) => l.type === 'dem' && l.demData);
          const demLayer = existingDem ?? (await loadTianmuForCase());
          if (!demLayer?.demData) {
            return '未能获取 DEM 数据，等高线没有生成。';
          }
          const interval = suggestContourInterval(demLayer.demData.stats.range);
          const contours = await createContoursFromDem(demLayer, interval);
          if (!contours) {
            return `「${demLayer.name}」高程起伏不足，未生成有效等高线。`;
          }
          const contourLayer: Layer = {
            id: `contour-${Date.now()}`,
            name: `${demLayer.name} - 等高线 (${contours.interval}m)`,
            type: 'vector',
            visible: true,
            opacity: 1,
            features: contours.features.map((f, i) => ({ ...f, id: `contour-${Date.now()}-${i}` })),
          };
          store.addLayer(contourLayer);
          openAnalysisTab('dem');
          diagnosisBus.emit({
            projectId: 'project-1',
            action: 'DEM_CONTOUR_GENERATE',
            target: `layer_${demLayer.id}`,
            parameters: {
              layerId: demLayer.id,
              layerName: demLayer.name,
              contourInterval: interval,
              featureCount: contours.features.length,
              source: 'ai_auto_action',
            },
            metadata: { source: 'user' },
          });
          return `已为「${demLayer.name}」生成等高线图层（等高距 ${interval}m，共 ${contours.features.length} 条），可在图层管理器中查看。`;
        }
        case 'auto-hydro': {
          loadTianmuForCase();
          openAnalysisTab('hydrology');
          diagnosisBus.emit({
            projectId: 'project-1',
            action: 'HYDRO_PANEL_OPEN',
            target: 'panel_hydrology',
            parameters: { tool: 'hydrology', source: 'auto_action' },
          });
          return '已载入天目山 DEM 并打开水文分析工具集，从「填洼」开始即可自动级联完成整个流程。';
        }
        default:
          return false;
      }
    });
  }, [loadTianmuForCase, openAnalysisTab, store.layers, store.addLayer]);

  // 情景案例示例图层的登记与清理（实现在 app/useCaseLayerCleanup.ts，行为与原内联实现一致）
  const resetCaseData = useCaseLayerCleanup({
    layers: store.layers,
    removeLayer: store.removeLayer,
    setMapView: store.setMapView,
  });

  // 切换任务线：只重置 NPC 会话并聚焦新任务区域；不清理已加载图层（避免清空用户已加载的情景数据）
  const handlePickCase = useCallback((slug: string) => {
    setCaseSelectOpen(false);
    const target = CASE_LIBRARY.find((c) => c.slug === slug) ?? CASE_LIBRARY[0];
    if (slug !== activeCaseSlug) {
      npcStore.reset();
      setActiveCaseSlug(slug);
      store.setMapView(target.focusCenter, target.focusZoom);
    }
    // 用户选定任务后才激活情景（任务点 / 剧情面板 / NPC 才会出现）
    setCaseActive(true);
    // 展开已折叠/隐藏的剧情面板
    setCaseOpenSignal((v) => v + 1);
  }, [activeCaseSlug, store.setMapView]);

  // 剧情面板内的快捷加载：直接复用示例数据加载链路；开源版缺失数据不发起请求
  const handleCaseQuickLoad = useCallback((item: CaseQuickLoad) => {
    if (item.openSourceUnavailable) return;
    void handleLoadSampleItem(item);
  }, [handleLoadSampleItem]);

  // Symbol handlers
  const handleApplySymbolToFeature = useCallback((featureId: string, symbol: Symbol) => {
    if (store.selectedLayerId) {
      store.updateFeatureSymbol(store.selectedLayerId, featureId, symbol);
    }
  }, [store.selectedLayerId, store.updateFeatureSymbol]);

  const handleApplySymbolToLayer = useCallback(
    (symbol: Symbol, scope?: { subsetType?: SubsetType }) => {
      const layerId = store.selectedLayerId;
      if (!layerId) return;
      const layer = store.layers.find((l) => l.id === layerId);
      const syActive = !!layer?.symbology && layer.symbology.kind !== 'single';
      if (syActive) {
        // 已有符号化：只叠加边框/透明度，保留分类/分级配色
        const type = scope?.subsetType ?? layer?.symbologyType ?? 'polygon';
        store.updateLayer(layerId, {
          styleOverrides: {
            ...(layer?.styleOverrides ?? {}),
            [type]: styleOverrideFromSymbol(symbol),
          },
        });
      } else {
        // 应用单一符号即退出符号化
        store.updateLayer(layerId, {
          symbol,
          symbology: undefined,
          symbologyType: undefined,
          styleOverrides: undefined,
        });
      }
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'SYMBOL_CHANGE',
        target: `layer_${layerId}`,
        parameters: {
          scope: syActive ? 'layer-style-override' : 'layer',
          subsetType: scope?.subsetType,
          symbolType: symbol?.type,
        },
        metadata: { source: 'user' },
      });
    },
    [store.selectedLayerId, store.layers, store.updateLayer],
  );

  // 应用分类/分级符号化（null = 恢复单一符号）。
  // scope 为空表示整层（按 subsetType 限定要素类型）；指定 subLayerId 时只写入该子图层。
  const handleApplySymbology = useCallback(
    (symbology: Symbology | null, scope?: { subLayerId?: string | null; subsetType?: SubsetType }) => {
      const layerId = store.selectedLayerId;
      if (!layerId) return;
      if (scope?.subLayerId) {
        // 清除时写入 single：显式屏蔽该子图层的图层级符号化，而不是继续继承
        store.updateSubLayerSymbology(layerId, scope.subLayerId, symbology ?? { kind: 'single' });
        // 新符号化已把当前边框/透明度烘焙进各类符号，清掉旧覆盖避免反向覆盖新样式
        store.updateSubLayerStyleOverride(layerId, scope.subLayerId, undefined);
      } else {
        store.updateLayer(layerId, {
          symbology: symbology ?? undefined,
          symbologyType: symbology ? scope?.subsetType : undefined,
          styleOverrides: undefined,
        });
      }
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'SYMBOL_CHANGE',
        target: `layer_${layerId}`,
        parameters: {
          scope: scope?.subLayerId ? 'sublayer-symbology' : 'symbology',
          subLayerId: scope?.subLayerId ?? undefined,
          subsetType: scope?.subsetType,
          method: symbology?.kind ?? 'single',
        },
        metadata: { source: 'user' },
      });
    },
    [store.selectedLayerId, store.updateLayer, store.updateSubLayerSymbology, store.updateSubLayerStyleOverride],
  );

  // 子图层符号编辑：目标子图层状态（null 表示普通符号面板）
  const [symbolTargetSubLayerId, setSymbolTargetSubLayerId] = useState<string | null>(null);

  // 应用符号到子图层
  const handleApplySymbolToSubLayer = useCallback((symbol: Symbol) => {
    const layerId = store.selectedLayerId;
    const subId = symbolTargetSubLayerId;
    if (!layerId || !subId) return;
    const layer = store.layers.find((l) => l.id === layerId);
    const sub = layer?.featureSubsets?.find((s) => s.id === subId);
    // 子图层自身符号化优先；否则看类型匹配的图层级符号化
    const syActive = sub?.symbology
      ? sub.symbology.kind !== 'single'
      : !!layer?.symbology &&
        layer.symbology.kind !== 'single' &&
        (!layer.symbologyType || layer.symbologyType === sub?.type);

    if (syActive) {
      // 已有符号化：只把边框/透明度写到该子图层，分类配色保持不变
      store.updateSubLayerStyleOverride(layerId, subId, styleOverrideFromSymbol(symbol));
    } else {
      store.updateSubLayerSymbol(layerId, subId, symbol);
      // 单一符号覆盖该子图层的符号化
      store.updateSubLayerSymbology(layerId, subId, { kind: 'single' });
      store.updateSubLayerStyleOverride(layerId, subId, undefined);
    }
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'SYMBOL_CHANGE',
      target: `layer_${layerId}`,
      parameters: {
        scope: syActive ? 'sublayer-style-override' : 'sublayer',
        subLayerId: subId,
        symbolType: symbol?.type,
      },
      metadata: { source: 'user' },
    });
  }, [
    store.selectedLayerId,
    store.layers,
    store.updateSubLayerSymbol,
    store.updateSubLayerSymbology,
    store.updateSubLayerStyleOverride,
    symbolTargetSubLayerId,
  ]);

  // ProjectPanel 子图层行的"编辑符号"入口
  const handleEditSubLayerSymbol = useCallback((layerId: string, subLayerId: string) => {
    store.setSelectedLayerId(layerId);
    setSymbolTargetSubLayerId(subLayerId);
    openAnalysisTab('symbol');
    setShowAnalysisToolModal(false);
  }, [store.setSelectedLayerId, openAnalysisTab]);

  // Get selected layer
  const selectedLayer = store.layers.find(l => l.id === store.selectedLayerId);

  // 符号编辑器面板内的目标选择器数据（矢量图层 + 其子图层）
  const symbolTargets = store.layers
    .filter(l => l.type === 'vector')
    .map(l => ({
      layerId: l.id,
      layerName: l.name,
      subLayers: [...(l.featureSubsets || [])]
        .sort((a, b) => a.drawingOrder - b.drawingOrder)
        .map(s => ({ id: s.id, name: s.name, type: s.type })),
    }));

  // 面板内切换编辑目标：整层 / 子图层
  const handleSelectSymbolTarget = useCallback((layerId: string, subLayerId: string | null) => {
    store.setSelectedLayerId(layerId);
    setSymbolTargetSubLayerId(subLayerId);
  }, [store.setSelectedLayerId]);

  // Layer selection handler with diagnosis emit
  const handleSelectLayer = useCallback((layerId: string | null) => {
    store.setSelectedLayerId(layerId);
    if (layerId) {
      const layer = store.layers.find(l => l.id === layerId);
      diagnosisBus.emit({
        projectId: store.currentProjectId || 'project-1',
        action: 'LAYER_SELECT',
        target: `layer_${layerId}`,
        parameters: { layerId, layerName: layer?.name },
        metadata: { source: 'user' },
      });
    }
  }, [store.setSelectedLayerId, store.layers, store.currentProjectId]);

  // Analysis tool selection handler（普通入口：清空子图层符号目标）
  const handleSelectAnalysisTool = useCallback((tool: RightPanel) => {
    setShowAnalysisToolModal(false);
    if (tool === 'symbol') {
      // 打开符号系统时优先跟随图层树里激活的子图层，避免"选到子图层却按整层/异类型显示"
      const layer = store.layers.find((l) => l.id === store.selectedLayerId);
      const activeSub = store.activeSubLayerId;
      const sub = activeSub && layer?.featureSubsets?.some((s) => s.id === activeSub) ? activeSub : null;
      setSymbolTargetSubLayerId(sub);
    }

    // 全部工具统一吸附进右侧「分析工具」容器（水文也是容器的子页）
    openAnalysisTab(tool);

    // 发送诊断事件，供任务模块检测（action 全部登记在 DiagnosisAction 联合中，不使用 as any）
    const actionMap: Partial<Record<RightPanel, DiagnosisAction>> = {
      analysis: 'ANALYSIS_PANEL_OPEN',
      attributes: 'ATTRIBUTE_PANEL_OPEN',
      symbol: 'SYMBOL_PANEL_OPEN',
      dem: 'DEM_PANEL_OPEN',
      terrain: 'TERRAIN_PANEL_OPEN',
      precipitation: 'PRECIP_PANEL_OPEN',
      raster: 'RASTER_PANEL_OPEN',
      plant: 'PLANT_PANEL_OPEN',
      hydrology: 'HYDRO_PANEL_OPEN',
    };
    const action = actionMap[tool];
    if (!action) return;
    diagnosisBus.emit({
      projectId: 'project-1',
      action,
      target: tool === 'hydrology' ? 'panel_hydrology' : `panel_${tool}`,
      parameters: { tool },
      metadata: { source: 'user' },
    });
  }, [openAnalysisTab, store.layers, store.selectedLayerId, store.activeSubLayerId]);

  // 手动切换栅格的渲染方式（类别 / 连续）：自动识别后的兜底开关
  const handleToggleRasterKind = useCallback((layerId: string) => {
    const layer = store.layers.find((l) => l.id === layerId);
    if (!layer?.rasterData) return;
    const grid = layer.rasterData;
    if (layer.rasterKind === 'categorical') {
      // 类别 → 连续：用色带表达码值高低
      const opts = { kind: 'continuous' as const, presetId: 'viridis' };
      const url = renderRasterUrl(grid, undefined, opts);
      store.updateLayer(layerId, {
        rasterKind: 'continuous',
        rasterRenderOptions: opts,
        ...(url ? { rasterUrl: url } : {}),
      });
      return;
    }
    // 连续 → 类别：需先得到码表（未提供时现场检测）
    const categories = layer.categories?.length
      ? layer.categories
      : withCategoryStats(grid, detectCategories(layer.name, grid) ?? [], grid.noDataValue);
    if (!categories.length) return;
    const classColors: Record<number, string> = {};
    categories.forEach((c) => { classColors[c.code] = layer.rasterRenderOptions?.classColors?.[c.code] ?? c.color; });
    const opts = { kind: 'categorical' as const, classColors };
    const url = renderRasterUrl(grid, categories, opts);
    store.updateLayer(layerId, {
      rasterKind: 'categorical',
      categories,
      rasterRenderOptions: opts,
      ...(url ? { rasterUrl: url } : {}),
    });
  }, [store.layers, store.updateLayer]);

  // ===== 矢量标注 =====
  // 标注增删改与自动标注配置（实现见 hooks/useLayerLabels.ts，行为保持等价）
  const { handleAddLabel, handleUpdateLabel, handleRemoveLabel, handleLabelConfigChange } =
    useLayerLabels(store);

  // 进入"连续放置标注"模式：在地图上逐次单击落点，Esc 结束
  const handleStartLabelPlace = useCallback(
    (layerId: string, text: string, style: LayerLabelStyle) => {
      labelPlaceRef.current = { layerId, text, style };
      startMapPick(() => {}, '单击地图放置标注（可连续放置），Esc 结束');
    },
    [startMapPick]
  );

  const handleFocusLabel = useCallback(
    (label: LayerLabel) => {
      if (!layoutMap) return;
      layoutMap.flyTo(label.position, Math.max(layoutMap.getZoom(), 13), { duration: 0.5 });
    },
    [layoutMap]
  );

  const handleImportFont = useCallback(async (file: File, family: string) => {
    try {
      const meta = await importStoredFont(family, file);
      setImportedFonts((prev) => (prev.includes(meta.family) ? prev : [...prev, meta.family]));
      setToast(`字体「${meta.family}」已导入并持久保存`);
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'LABEL_FONT_IMPORT',
        target: 'label_font',
        parameters: { family: meta.family },
        metadata: { source: 'user' },
      });
    } catch {
      alert('字体导入失败：该文件可能不是有效的字体格式（支持 .ttf / .otf / .woff / .woff2）。');
    }
  }, []);

  // 启动时注册已导入的字体
  useEffect(() => {
    void registerStoredFonts().then((families) => {
      if (families.length) setImportedFonts(families);
    });
  }, []);

  // 同名同类型图层重新加载时，回填持久化的标注与字段标注配置（图层 id 为临时值）
  const hydratedLabelLayersRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    store.layers.forEach((layer) => {
      if (layer.type !== 'vector' || hydratedLabelLayersRef.current.has(layer.id)) return;
      hydratedLabelLayersRef.current.add(layer.id);
      const patch: Partial<Layer> = {};
      if (!(layer.labels && layer.labels.length > 0)) {
        const persisted = loadPersistedLabels(layer);
        if (persisted && persisted.length > 0) patch.labels = persisted;
      }
      if (!layer.labelConfig) {
        const cfg = loadPersistedLabelConfig(layer);
        if (cfg) {
          patch.labelConfig = cfg;
          // 配置启用后以实时标注为准，去掉历史一次性生成的自动标注
          if (cfg.enabled && patch.labels) {
            patch.labels = patch.labels.filter((l) => l.source !== 'auto');
          }
        }
      }
      if (Object.keys(patch).length > 0) store.updateLayer(layer.id, patch);
    });
  }, [store.layers, store.updateLayer]);

  // 打开指南指定章节（结果卡 / 失败卡 / 助手 / 历史共用的深链入口）
  const openGuideChapter = useCallback((chapterId: string) => {
    setGuideChapterId(chapterId);
    setShowGuideModal(true);
  }, []);

  // 渲染工具内容（右侧容器子页 / 脱离浮窗共用）
  const renderToolInner = (tool: RightPanel, onCloseSelf: () => void) => {
    switch (tool) {
      case 'analysis':
        return (
          <AnalysisPanel
            key="analysis-space"
            scope="space"
            layers={store.layers}
            selectedLayerId={store.selectedLayerId}
            onAnalysisResult={handleAnalysisResult}
            onAddRasterLayer={handleAddRasterLayer}
            onOpenGuide={openGuideChapter}
            onRequestMapPick={(cb) =>
              startMapPick(cb, '请在地图上单击控制点位置（Esc 取消）')
            }
          />
        );
      case 'transform':
        return (
          <AnalysisPanel
            key="analysis-transform"
            scope="transform"
            layers={store.layers}
            selectedLayerId={store.selectedLayerId}
            onAnalysisResult={handleAnalysisResult}
            onAddRasterLayer={handleAddRasterLayer}
            onOpenGuide={openGuideChapter}
            onRequestMapPick={(cb) =>
              startMapPick(cb, '请在地图上单击控制点位置（Esc 取消）')
            }
            focusTab={transformFocusTab ?? undefined}
          />
        );
      case 'disaster':
        return (
          <DisasterAssessmentPanel
            layers={store.layers}
            demLayers={demLayerInfos}
            loadedDemLayerId={loadedDemLayerId}
            onLoadDem={handleLoadDemForHydro}
            onAddRasterResult={handleAddHydroRaster}
            onZoomToBbox={handleZoomToBbox}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'attributes':
        return (
          <AttributeTable
            layers={store.layers}
            selectedLayerId={store.selectedLayerId}
            selectedFeature={store.selectedFeature}
            onFeatureSelect={handleFeatureSelected}
            onFeatureDelete={(layerId, featureId) => store.deleteFeature(layerId, featureId)}
            onFeatureUpdate={store.updateFeature}
            onUpdateLayer={store.updateLayer}
          />
        );
      case 'symbol':
        return (
          <SymbolEditor
            selectedFeature={store.selectedFeature}
            selectedLayer={selectedLayer || null}
            selectedSubLayer={selectedLayer?.featureSubsets?.find((s) => s.id === symbolTargetSubLayerId) || null}
            onApplyToFeature={handleApplySymbolToFeature}
            onApplyToLayer={handleApplySymbolToLayer}
            onApplyToSubLayer={handleApplySymbolToSubLayer}
            onApplySymbology={handleApplySymbology}
            symbolTargets={symbolTargets}
            activeTargetLayerId={store.selectedLayerId}
            activeTargetSubLayerId={symbolTargetSubLayerId}
            onSelectTarget={handleSelectSymbolTarget}
            onClose={onCloseSelf}
          />
        );
      case 'dem':
        return (
          <DEMPanel
            layers={store.layers}
            selectedLayerId={store.selectedLayerId}
            onUpdateLayer={store.updateLayer}
            onAddLayer={store.addLayer}
            onSelectLayer={store.setSelectedLayerId}
            map={layoutMap}
            onZoomToLayer={handleZoomToLayer}
            onOpenGuide={openGuideChapter}
            onOpen3D={handleOpenDem3D}
          />
        );
      case 'terrain':
        return (
          <TerrainPanel
            layers={store.layers}
            onAddLayer={handleAddRasterLayer}
            onSelectLayer={store.setSelectedLayerId}
            onRemoveLayer={store.removeLayer}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'raster':
        return (
          <RasterAnalysisPanel
            layers={layersForDisplay(store.layers)}
            onAddLayer={handleAddRasterLayer}
            onSelectLayer={store.setSelectedLayerId}
            onStartMapPick={startMapPick}
            onHighlightClass={(layerId, code) =>
              setHighlightClass(code === null ? null : { layerId, code })
            }
            highlightCode={highlightClass?.code ?? null}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'plant':
        return (
          <PlantAnalysisPanel
            layers={layersForDisplay(store.layers)}
            onAddLayer={handleAddRasterLayer}
            onSelectLayer={store.setSelectedLayerId}
            onRemoveLayer={store.removeLayer}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'precipitation':
        return (
          <PrecipitationPanel
            layers={layersForDisplay(store.layers)}
            selectedLayerId={store.selectedLayerId}
            onAddLayer={store.addLayer}
            onUpdateLayer={store.updateLayer}
            onZoomToLayer={handleZoomToLayer}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'hydrology':
        return (
          <HydrologyPanelBody
            demLayers={demLayerInfos}
            loadedLayerId={loadedDemLayerId}
            onLoadDem={handleLoadDemForHydro}
            map={layoutMap}
            onAddRasterResult={handleAddHydroRaster}
            onAddVectorResult={handleAddHydroVector}
            onZoomToBbox={handleZoomToBbox}
            onOpenGuide={openGuideChapter}
          />
        );
      case 'siting':
        return (
          <SiteSelectionPanel
            layers={store.layers}
            onAddResult={handleAnalysisResult}
            onSelectLayer={store.setSelectedLayerId}
            onOpenGuide={openGuideChapter}
          />
        );
      default:
        return null;
    }
  };

  // 统一给按需加载的面板加边界：首次打开显示加载占位；chunk 请求失败时显示错误与重新加载入口
  const renderToolContent = (tool: RightPanel, onCloseSelf: () => void) => (
    <LazyBoundary label={TOOL_META[tool]?.label ?? '面板'}>
      {renderToolInner(tool, onCloseSelf)}
    </LazyBoundary>
  );

  // 关闭右侧容器内的某个子页标签（首页「空间分析」保留）
  const closeRightTab = useCallback((tool: RightPanel) => {
    setRightTabs((prev) => {
      const next = prev.filter((t) => t !== tool);
      return next.length ? next : ['analysis'];
    });
    setRightActiveTab((cur) => (cur === tool ? 'analysis' : cur));
  }, []);

  // 把当前子页脱离为独立浮窗（首页「空间分析」不可脱离）
  const detachRightTab = useCallback((tool: RightPanel) => {
    if (tool === 'analysis') return;
    setRightTabs((prev) => {
      const next = prev.filter((t) => t !== tool);
      return next.length ? next : ['analysis'];
    });
    setRightActiveTab('analysis');
    setPanels((prev) => [
      ...prev,
      { id: `panel-${Date.now()}`, tools: [tool], activeTool: tool, pinned: true, lastActiveAt: Date.now() },
    ]);
  }, []);

  // ===== 水文分析 =====
  // DEM 图层清单（供水文面板选择）
  const demLayerInfos: HydroDemLayerInfo[] = store.layers
    .filter((l) => l.type === 'dem' && l.demData)
    .map((l) => ({ id: l.id, name: l.name, cols: l.demData!.width, rows: l.demData!.height }));

  const loadedDemLayerId =
    hydroManager.demLayerId && store.layers.some((l) => l.id === hydroManager.demLayerId)
      ? hydroManager.demLayerId
      : null;
  // 水文管理器的 DEM 选择不经过 React 状态，强制刷新一次以让面板立即拿到图层名
  const [, bumpHydroDemVersion] = useState(0);

  // 选择 DEM 载入水文管理器
  const handleLoadDemForHydro = useCallback((layerId: string) => {
    const layer = store.layers.find((l) => l.id === layerId);
    if (layer?.demData) {
      hydroManager.loadDem(layer.demData, layerId, layer.name);
      bumpHydroDemVersion((v) => v + 1);
    }
  }, [store.layers]);

  // 水文栅格结果入库（复用 raster 图层渲染链路）
  const handleAddHydroRaster = useCallback((
    name: string,
    dataUrl: string,
    bbox: [number, number, number, number],
    raster?: RasterGrid,
    categories?: RasterCategory[],
    rasterKind?: 'continuous' | 'categorical'
  ) => {
    const bounds = { north: bbox[3], south: bbox[1], east: bbox[2], west: bbox[0] };
    // 同名结果图层直接覆盖，避免反复执行洪水链在图层列表里不断堆积图层与纹理
    const existing = store.layers.find(
      (l) => l.type === 'raster' && l.id.startsWith('raster-hydro-') && l.name === name
    );
    if (existing) {
      store.updateLayer(existing.id, {
        rasterUrl: dataUrl,
        rasterData: raster,
        rasterKind,
        categories,
        bounds,
        visible: true,
      });
      return;
    }
    store.addLayer({
      id: `raster-hydro-${Date.now()}`,
      name,
      type: 'raster',
      visible: true,
      opacity: 0.85,
      features: [],
      rasterUrl: dataUrl,
      rasterData: raster,
      rasterKind,
      categories,
      bounds,
    });
  }, [store.addLayer, store.layers, store.updateLayer]);

  // 水文矢量结果（河网线要素）入库
  const handleAddHydroVector = useCallback((name: string, geojson: FeatureCollection<LineString>) => {
    const ts = Date.now();
    const features: Feature[] = geojson.features.map((f, i) => ({
      ...f,
      properties: { ...(f.properties ?? {}), id: `hydro-line-${ts}-${i}`, name: `河段 ${i + 1}` },
    }));
    store.addLayer({
      id: `vector-hydro-${ts}`,
      name,
      type: 'vector',
      visible: true,
      opacity: 1,
      features,
    });
  }, [store.addLayer]);

  // 把后置声明的 handler 注入助手执行器引用（顺序无关）
  useEffect(() => {
    assistantHandlersRef.current = {
      addHydroRaster: handleAddHydroRaster,
      addHydroVector: handleAddHydroVector,
      pickCase: handlePickCase,
    };
  }, [handleAddHydroRaster, handleAddHydroVector, handlePickCase]);

  // 水文结果生成后跳转视野
  const handleZoomToBbox = useCallback((bbox: [number, number, number, number]) => {
    if (layoutMap) {
      layoutMap.fitBounds([
        [bbox[1], bbox[0]],
        [bbox[3], bbox[2]],
      ]);
    }
  }, [layoutMap]);

  // 平板/窄屏：面板默认收窄，避免左右双面板把地图压到 200px 级（仅影响初始尺寸）
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const compactPanels =
    vw < 900 ? { manager: 248, dock: 248 } : vw <= 1024 ? { manager: 272, dock: 288 } : { manager: 300, dock: 320 };
  // 初始宽度直接取当前可拉伸的最小值：宽屏为 FloatingPanel 默认最小宽度，窄屏为 compact 值
  const initialManagerWidth = vw <= 1024 ? compactPanels.manager : FLOATING_PANEL_MIN_WIDTH;
  const initialDockWidth = vw <= 1024 ? compactPanels.dock : FLOATING_PANEL_MIN_WIDTH;

  probeEnd('app.body', perfT0, { layers: store.layers.length });

  return (
    <div className="flex h-full w-full min-w-0 overflow-hidden bg-background">
      {/* Left Sidebar - Project Panel & Toolbar */}
      {showSidebar && (
        <>
          <FloatingPanel
            title="地图管理器"
            icon="🗺️"
            anchorId="layer-manager"
            initialDock="left"
            initialPosition={{ x: 0, y: MENU_BAR_H }}
            initialSize={{ width: initialManagerWidth, height: 470 }}
            minWidth={vw <= 1024 ? compactPanels.manager : undefined}
            pinned={panelPropPinned}
            locked={panelPropLocked}
            onPinToggle={(v) => {
              setPanelPropPinned(v);
              elevate(MANAGER_KEY);
            }}
            onLockChange={(v) => {
              setPanelPropLocked(v);
              elevate(MANAGER_KEY);
            }}
            onInteract={() => elevate(MANAGER_KEY)}
            zIndex={zOrder[MANAGER_KEY] ?? Z.PANEL}
            topBarOffset={MENU_BAR_H}
            onBoundsChange={(b) => {
              panelBoundsRef.current[MANAGER_KEY] = b;
            }}
            onDragEnd={(b) => reportSettledBounds(MANAGER_KEY, b)}
            snapTargets={snapTargetsFor(MANAGER_KEY)}
          >
            <ProjectPanel
              projects={store.projects}
              currentProjectId={store.currentProjectId}
              layers={store.layers}
              selectedLayerId={store.selectedLayerId}
              expandedLayerId={store.expandedLayerId}
              activeSubLayerId={store.activeSubLayerId}
              onCreateProject={store.createProject}
              onDeleteProject={store.deleteProject}
              onRenameProject={store.renameProject}
              onSwitchProject={store.switchProject}
              onAddLayer={store.addNewLayer}
              onRemoveLayer={store.removeLayer}
              onToggleLayerVisibility={store.toggleLayerVisibility}
              onReorderLayer={store.reorderLayer}
              onSelectLayer={handleSelectLayer}
              onZoomToLayer={handleZoomToLayer}
              onUpdateLayer={store.updateLayer}
              onSetExpandedLayerId={store.setExpandedLayerId}
              onActivateSubLayer={store.activateSubLayerAndSwitchTool}
              onEditSubLayerSymbol={handleEditSubLayerSymbol}
              onDeactivateSubset={() => {
                store.setActiveSubLayerId(null);
                store.setActiveTool('select');
              }}
              onCreateSubLayer={store.createSubLayer}
              onDeleteSubLayer={store.deleteSubLayer}
              onRenameSubLayer={store.renameSubLayer}
              onToggleSubsetVisibility={store.toggleSubsetVisibility}
              onToggleSubsetLock={store.toggleSubsetLock}
              onReorderSubsetDrawingOrder={store.reorderSubsetDrawingOrder}
              onSelectLayerAndAdd={(layer) => {
                store.addLayer(layer);
                store.setSelectedLayerId(layer.id);
                setZoomToLayerId(layer.id);
                setTimeout(() => setZoomToLayerId(null), 100);
              }}
              onOpenSampleData={() => setShowSampleDataModal(true)}
              onExportData={handleExport}
              onClearAll={handleClearAll}
              onOpenRasterRamp={(layerId) => {
                setRampLayerId(layerId);
                elevate('win-ramp');
              }}
              onToggleRasterKind={handleToggleRasterKind}
              onOpenRasterAttributeTable={(layerId) => setAttrLayerId(layerId)}
              onOpenAttributeTable={(layerId) => {
                // 右键菜单已绑定目标图层：先选中该图层，属性表弹窗随后按选中图层渲染
                store.setSelectedLayerId(layerId);
                setShowAttributeTable(true);
              }}
              onOpenLabelPanel={(layerId) => {
                setLabelLayerId(layerId);
                elevate('win-label');
              }}
              onExportRaster={handleExportRaster}
              onSaveProject={handleSaveProject}
              onOpenProject={handleOpenProject}
              onOpenProjectLibrary={openProjectLibrary}
              onUpdateRoiShape={store.updateRoiShape}
              onAddPoi={(layerId, input) => {
                store.addPoi(layerId, input);
              }}
              onUpdatePoi={store.updatePoi}
              onRemovePoi={store.removePoi}
              onLocatePoi={handlePoiLocate}
              onPoiNearbyLinks={setNearbyLinks}
              mapCenter={store.mapCenter}
            />
          </FloatingPanel>
        </>
      )}

      {/* Map */}
      <div className="flex-1 relative">
        <MapComponent
          layers={layersForDisplay(store.layers)}
          activeTool={store.activeTool}
          onRegisterCompleteShape={registerCompleteShape}
          selectedLayerId={store.selectedLayerId}
          zoomToLayerId={zoomToLayerId}
          basemapId={basemapId}
          basemapVisible={basemapVisible}
          pointDrawStyle={store.pointDrawStyle}
          onFeatureCreated={handleFeatureCreated}
          onFeatureUpdated={handleFeatureUpdated}
          onFeatureDeleted={handleFeatureDeleted}
          onFeatureSelected={handleFeatureSelected}
          onMapMove={handleMapMove}
          center={store.mapCenter}
          zoom={store.mapZoom}
          layoutMode={layoutMode}
          zoomSnapEnabled={appSettings.zoomSnapEnabled}
          activeSubLayerId={store.activeSubLayerId}
          onMapReady={setLayoutMap}
          onMapDestroy={() => setLayoutMap(null)}
          graticule={{
            enabled: showGraticule,
            color: graticuleCfg.color,
            dash: graticuleCfg.dash,
            weight: graticuleCfg.weight,
            opacity: graticuleCfg.opacity,
            interval: graticuleCfg.interval,
            mode: effectiveGrid.mode,
            crs: effectiveGrid.crs,
            labelColor: graticuleCfg.labelColor,
            labelFontSize: graticuleCfg.labelFontSize,
            labelBackground: graticuleCfg.labelBackground,
            labelFormat: graticuleCfg.labelFormat,
          }}
          boxZoomActive={boxZoomOn}
          pickMode={pickMode}
          onCoordinatePick={handleCoordinatePick}
          onCancelCoordinatePick={cancelMapPick}
          highlightOverlay={highlightOverlay}
          centerCrosshair={showCenterCrosshair}
          onRoiCreated={handleRoiCreated}
          onPoiCreated={handlePoiCreated}
          onRoiCenterMoved={(layerId, center) => store.updateRoiShape(layerId, { center })}
          onPoiMoved={(layerId, featureId, lng, lat) => store.updatePoi(layerId, featureId, { lng, lat })}
          locateRequest={locateRequest}
          nearbyLinks={nearbyLinks}
        />

        {/* 顶部菜单栏与任务/情景入口集合 */}
        <TopMenuBar
          features={{
            teachingTask: appSettings.features.teachingTask,
            globe: appSettings.features.globe,
            modelEditor: appSettings.features.modelEditor,
          }}
          onOpenTask={() => setShowTaskModal(true)}
          onOpenChain={() => setShowChainLauncher(true)}
          onOpenCase={() => {
            // 情景任务初始不自动开启：先打开任务选择器，用户选定后才展开剧情面板
            setCaseSelectOpen(true);
          }}
          graticuleOn={showGraticule}
          onToggleGraticule={setShowGraticule}
          graticuleCfg={graticuleCfg}
          onGraticuleCfgChange={(patch) => setGraticuleCfg((c) => ({ ...c, ...patch }))}
          drawOpen={drawBarOpen}
          onToggleDraw={() => {
            if (drawBarOpen) {
              setDrawBarOpen(false);
              store.setActiveTool('select');
              return;
            }
            // 绘制条可直接打开：无矢量图层时普通点/线/面工具在条内禁用，感兴趣区/点仍可用
            setDrawBarOpen(true);
          }}
          onOpenLayout={handleOpenLayout}
          onOpenAnalysis={() => {
            // 「分析工具集」开启按键：工具集选择（选中的工具吸附为右侧容器子页）
            probeCount('dock.open.click', { layers: store.layers.length });
            setRightOpen(true);
            setShowAnalysisToolModal(true);
          }}
          onOpenGuide={() => { setGuideChapterId(null); setShowGuideModal(true); }}
          basemapOn={basemapVisible}
          onToggleBasemap={() => setBasemapVisible((v) => !v)}
          onOpenBasemapPicker={() => setBasemapPickerOpen(true)}
          onOpenGlobe={() => setGlobeOpen(true)}
          onOpenDiagnosis={() => setShowDiagnosisPanel(true)}
          boxZoomOn={boxZoomOn}
          onToggleBoxZoom={setBoxZoomOn}
          toolbarTools={toolbarTools.map((t) => ({ id: t, label: TOOL_META[t].label, icon: TOOL_META[t].icon }))}
          onOpenToolbarTool={(id) => openAnalysisTab(id)}
        />

        {/* 浮动经纬度 / 方里网标尺：水平贴菜单栏下沿，竖直贴左侧面板右外边框 */}
        <MapRuler
          map={layoutMap}
          visible={!layoutMode && appSettings.features.ruler}
          topOffset={MENU_BAR_H}
          bottomOffset={34}
          mode={effectiveGrid.mode}
          crs={effectiveGrid.crs}
          labelFormat={graticuleCfg.labelFormat}
          getLeftPanelRight={getManagerRight}
          getRightPanelLeft={getAnalysisLeft}
        />

        {/* 绘制工具条（顶栏「绘制」按钮展开，横排三组，居中于菜单栏下方） */}
        {drawBarOpen && (
          <DrawToolsBar
            activeTool={store.activeTool}
            onToolChange={store.setActiveTool}
            activeSubLayer={selectedLayer?.featureSubsets?.find((s) => s.id === store.activeSubLayerId) || null}
            onActivateSubLayer={store.activateSubLayerAndSwitchTool}
            onCreateSubLayer={store.createSubLayer}
            selectedLayer={selectedLayer}
            pointDrawStyle={store.pointDrawStyle}
            onPointStyleChange={store.setPointDrawStyle}
            onCompleteShape={handleCompleteShape}
          />
        )}

        {/* 绘制前置：无矢量图层时的快捷建图层窗口 */}
        <QuickLayerModal
          open={quickLayerOpen}
          projects={store.projects}
          currentProjectId={store.currentProjectId}
          layers={store.layers}
          selectedLayerId={store.selectedLayerId}
          onClose={() => setQuickLayerOpen(false)}
          onCreateProject={store.createProject}
          onAddLayer={store.addNewLayer}
          onCreateSubLayer={store.createSubLayer}
          onActivateSubLayer={store.activateSubLayerAndSwitchTool}
          onSelectLayer={store.setSelectedLayerId}
          onReady={(subsetType) => {
            setDrawBarOpen(true);
            if (subsetType) {
              store.setActiveTool(
                subsetType === 'point' ? 'point' : subsetType === 'line' ? 'line' : 'polygon',
              );
            }
          }}
        />

        {/* 底图选择模态（菜单栏「底图」长按打开，居中覆盖面板） */}
        <BasemapSwitcher
          open={basemapPickerOpen}
          currentBasemapId={basemapId}
          onBasemapChange={setBasemapId}
          onClose={() => setBasemapPickerOpen(false)}
        />

        {/* Quick Tools Overlay - 已取消：重置/诊断/3D 入口收进底部信息栏与顶部菜单栏 */}

        {/* 右侧「分析工具」容器：所有分析工具默认吸附为子页（不再各自开窗） */}
        {rightOpen && (
          <FloatingPanel
            title="分析工具"
            icon="🧰"
            anchorId="analysis-dock"
            initialDock="right"
            initialPosition={{
              x: typeof window !== 'undefined' ? window.innerWidth - initialDockWidth : 1000,
              y: MENU_BAR_H,
            }}
            initialSize={{ width: initialDockWidth, height: 560 }}
            minWidth={vw <= 1024 ? compactPanels.dock : undefined}
            zIndex={zOrder[ANALYSIS_DOCK_KEY] ?? Z.PANEL}
            topBarOffset={MENU_BAR_H}
            locked={rightPanelLocked}
            pinned={rightPanelPinned}
            onPinToggle={(pinned) => {
              setRightPanelPinned(pinned);
              elevate(ANALYSIS_DOCK_KEY);
            }}
            onLockChange={(locked) => {
              setRightPanelLocked(locked);
              elevate(ANALYSIS_DOCK_KEY);
            }}
            onInteract={() => elevate(ANALYSIS_DOCK_KEY)}
            closeGuideAnchor="analysis-dock-close"
            onClose={() => {
              setRightOpen(false);
              // 关闭后复位：再次开启时重新挂载，自动回到「停靠最右 + 锁定」
              setRightPanelLocked(true);
              setRightPanelPinned(true);
            }}
            headerExtra={
              <button
                type="button"
                title={rightActiveTab === 'analysis' ? '首页不可脱离' : '将当前工具脱离为独立窗口'}
                disabled={rightActiveTab === 'analysis'}
                onClick={() => detachRightTab(rightActiveTab)}
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-surface-container-highest text-xs disabled:opacity-30"
              >
                ⤴
              </button>
            }
            tabs={rightTabs.map((t) => ({
              id: t,
              label: TOOL_META[t].label,
              icon: TOOL_META[t].icon,
              closable: t !== 'analysis',
            }))}
            activeTabId={rightActiveTab}
            onActiveTabChange={(id) => setRightActiveTab(id as RightPanel)}
            onTabDelete={(id) => {
              if (id !== 'analysis') closeRightTab(id as RightPanel);
            }}
            onBoundsChange={(b) => {
              panelBoundsRef.current[ANALYSIS_DOCK_KEY] = b;
            }}
            snapTargets={snapTargetsFor(ANALYSIS_DOCK_KEY)}
          >
            {renderToolContent(rightActiveTab, () => closeRightTab(rightActiveTab))}
          </FloatingPanel>
        )}

        {/* 脱离后的独立工具浮窗（默认居中开启；拖入菜单栏仍可收纳） */}
        {panels.map((panel, idx) => (
            <FloatingPanel
              key={panel.id}
              title={TOOL_META[panel.activeTool].label}
              icon={TOOL_META[panel.activeTool].icon}
              initialPosition={{
                x: typeof window !== 'undefined' ? Math.max(8, window.innerWidth / 2 - 144 + idx * 24) : 1000,
                y: typeof window !== 'undefined' ? Math.max(MENU_BAR_H + 8, window.innerHeight / 2 - 280 + idx * 24) : 200,
              }}
              initialSize={{ width: 288, height: 560 }}
              zIndex={zOrder[panel.id] ?? Z.DETACHED + idx}
              topBarOffset={MENU_BAR_H}
              locked={panel.locked}
              pinned={panel.pinned}
              onPinToggle={(pinned) => {
                updatePanel(panel.id, { pinned });
                elevate(panel.id);
              }}
              onLockChange={(locked) => {
                updatePanel(panel.id, { locked });
                elevate(panel.id);
              }}
              onInteract={() => {
                updatePanel(panel.id, { lastActiveAt: Date.now() });
                elevate(panel.id);
              }}
              onClose={() => closePanel(panel.id)}
              tabs={panel.tools.map((t) => ({ id: t, label: TOOL_META[t].label, icon: TOOL_META[t].icon }))}
              activeTabId={panel.activeTool}
              onActiveTabChange={(id) => {
                setPanels((prev) =>
                  prev.map((p) => (p.id === panel.id ? { ...p, activeTool: id as RightPanel, lastActiveAt: Date.now() } : p)),
                );
              }}
              onBoundsChange={(b) => {
                panelBoundsRef.current[panel.id] = b;
              }}
              onDragEnd={(b) => {
                handlePanelDragEnd(panel.id, b);
              }}
              onResizeEnd={(b) => {
                // 缩放结束：只落位 bounds（供其它面板吸附），不触发面板合并，避免“松手被吸到相邻面板”
                panelBoundsRef.current[panel.id] = b;
                setSettledBounds((prev) => ({ ...prev, [panel.id]: b }));
              }}
              snapTargets={snapTargetsFor(panel.id)}
            >
              {renderToolContent(panel.activeTool, () => closePanel(panel.id))}
            </FloatingPanel>
          ))}

        {/* Status Bar */}
        <div className="app-status-bar absolute bottom-0 left-0 right-0 z-[1100] flex items-center justify-between px-4 py-2 bg-surface-container text-xs text-on-surface-variant">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onMouseDown={handleCenterMouseDown}
              onMouseUp={handleCenterMouseUp}
              onMouseLeave={handleCenterMouseLeave}
              onPointerDown={handleCenterPointerDown}
              onPointerUp={handleCenterPointerUp}
              onPointerCancel={handleCenterMouseLeave}
              onClick={() => {
                if (centerLongPressedRef.current) {
                  centerLongPressedRef.current = false;
                  return;
                }
                setShowCenterCrosshair((v) => !v);
              }}
              data-active={showCenterCrosshair ? 'true' : 'false'}
              data-testid="status-center-toggle"
              className={`px-2 py-0.5 rounded transition-colors ${
                showCenterCrosshair
                  ? 'bg-warning/15 text-warning'
                  : 'bg-transparent text-on-surface-variant hover:bg-surface-container'
              }`}
              title="单击：在地图中心显示/隐藏准星；长按：复制地图中心坐标（纬度在前）"
            >
              中心: {formatLatLngDms(store.mapCenter[0], store.mapCenter[1])}
            </button>
            {appSettings.zoomSnapEnabled && (
              <span data-testid="status-zoom">缩放: {store.mapZoom}</span>
            )}
            <span>工具: {store.activeTool}</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setAssistantOpen((v) => !v)}
              data-testid="bottom-assistant"
              data-guide-anchor="bottom-assistant"
              className={`px-2 py-0.5 rounded transition-colors ${
                assistantOpen
                  ? 'bg-primary/10 text-primary'
                  : 'bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant'
              }`}
              title="GIS 助手：打开 AI 教学助手对话"
            >
              <ThemedIcon name="analysis" emoji="🤖" size={12} className="inline-block align-[-1px] mr-1" />
              GIS 助手
            </button>
            <button
              onClick={() => setShowJumpCoord(true)}
              data-guide-anchor="jump-coordinate"
              className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant transition-colors"
              title="输入纬度、经度后跳转地图中心（支持度分秒）"
            >
              <ThemedIcon name="compass" emoji="🧭" size={12} className="inline-block align-[-1px] mr-1" />
              跳转到坐标
            </button>
            <button
              onClick={() => store.setMapView([39.909, 116.397], 10)}
              className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant transition-colors"
              title="重置视图到默认视野"
            >
              <ThemedIcon name="home" emoji="🏠" size={12} className="inline-block align-[-1px] mr-1" />
              重置视图
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              data-testid="bottom-settings"
              data-guide-anchor="bottom-ui-theme"
              className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant transition-colors"
              title="界面设置：外观、分析结果卡、AI 助手悬浮泡与功能开关"
            >
              <ThemedIcon name="theme" emoji="🎨" size={12} className="inline-block align-[-1px] mr-1" />
              界面设置
            </button>
            <span>地图: {store.projects.find(p => p.id === store.currentProjectId)?.name}</span>
            <span>图层: {store.layers.length}</span>
          </div>
        </div>
      </div>

      {/* Diagnosis Panel */}
      {showDiagnosisPanel && (
        <LazyBoundary fullscreen label="诊断中心">
          <DiagnosisPanel
            isOpen={showDiagnosisPanel}
        onClose={() => setShowDiagnosisPanel(false)}
        onLocateAnalysisRecord={(recordId) => {
          const record = analysisResultStore.getById(recordId);
          setShowDiagnosisPanel(false);
          // 独立面板（DEM / 地形 / 降水 / 栅格 / 植物 / 水文）按记录归属打开，
          // 面板挂载后由 useToolCards 消费 focus 并恢复对应工具卡。
          openAnalysisTab(record ? ANALYSIS_PAGE_PANEL[record.toolPage] : 'analysis');
          analysisResultStore.requestFocus(recordId);
        }}
        onReplayAnalysisRecord={(recordId) => {
          const record = analysisResultStore.getById(recordId);
          setShowDiagnosisPanel(false);
          openAnalysisTab(record ? ANALYSIS_PAGE_PANEL[record.toolPage] : 'analysis');
          // 面板挂载后按快照恢复参数并自动重跑
          analysisResultStore.requestReplay(recordId);
        }}
        onOpenAnalysis={() => {
          setShowDiagnosisPanel(false);
          openAnalysisTab('analysis');
        }}
        onOpenGuide={(chapterId) => {
          setGuideChapterId(chapterId);
          setShowGuideModal(true);
        }}
          />
        </LazyBoundary>
      )}

      {/* 学习系统：已整合进诊断面板的「诊断数据」tab（经 SimpleDiagnosisPanel embedded 内嵌），不再保留独立浮动入口 */}

      {/* Sample Data Modal */}
      <SampleDataModal
        isOpen={showSampleDataModal}
        onClose={() => setShowSampleDataModal(false)}
        onLoadSampleItem={handleLoadSampleItem}
        onViewSample3D={handleViewSample3D}
      />

      {/* 工程库 / 启动历史工程选择 */}
      <ProjectHistoryModal
        open={projectLibraryOpen}
        startup={projectLibraryStartup}
        records={projectRecords}
        loading={projectRecordsLoading}
        busyId={projectRecordBusyId}
        onOpenRecord={(id) => void openProjectRecord(id)}
        onDeleteRecord={(id) => void removeProjectRecord(id)}
        onNewProject={createBlankProjectFromLibrary}
        onRefresh={() => void refreshProjectRecords()}
        onClose={() => {
          setProjectLibraryOpen(false);
          setProjectLibraryStartup(false);
        }}
      />

      {/* Analysis Tool Modal */}
      <AnalysisToolModal
        isOpen={showAnalysisToolModal}
        onClose={() => setShowAnalysisToolModal(false)}
        onSelectTool={handleSelectAnalysisTool}
      />
      {showTaskModal && <TaskModal onClose={() => setShowTaskModal(false)} />}

      {/* 使用指南（顶栏「📖 指南」打开，独立图文教程，不依赖对话面板） */}
      <GuideModal
        open={showGuideModal}
        initialChapterId={guideChapterId}
        onClose={() => setShowGuideModal(false)}
        onOpenTool={(tool) => {
          setShowGuideModal(false);
          if (tool === 'chain') {
            setShowChainLauncher(true);
            return;
          }
          if (tool === 'georef' || tool === 'transform') {
            openAnalysisTab('transform');
            setTransformFocusTab({
              tab: tool === 'georef' ? 'georef' : 'transform',
              nonce: Date.now(),
            });
            return;
          }
          openAnalysisTab(tool);
        }}
      />

      {/* 跳转到坐标 */}
      {showJumpCoord && (
        <JumpToCoordinateModal
          center={store.mapCenter}
          onJump={(lat, lng) => store.setMapView([lat, lng], store.mapZoom)}
          onClose={() => setShowJumpCoord(false)}
        />
      )}

      {/* 矢量属性表（独立大弹窗：顶部工具入口 / 图层右键共用） */}
      {showAttributeTable && (
        <div
          className="fixed inset-0 flex items-center justify-center bg-on-surface/50 p-4"
          data-testid="attribute-table-modal"
          style={{ zIndex: Z.MODAL }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAttributeTable(false);
          }}
        >
          <div
            className="flex h-[82vh] w-[92vw] max-w-[1400px] flex-col overflow-hidden rounded-xl bg-surface shadow-dialog"
            data-testid="attribute-table-dialog"
          >
            <div className="flex items-center justify-between border-b border-outline-variant px-4 py-2.5">
              <div className="text-sm font-semibold text-on-surface">
                <ThemedIcon name="list" emoji="🧾" size={13} className="inline-block align-[-2px] mr-1" />
                属性表
              </div>
              <button
                type="button"
                onClick={() => setShowAttributeTable(false)}
                data-case-guide="attribute-close"
                className="rounded px-2 py-0.5 text-on-surface-variant hover:bg-surface-container"
                title="关闭"
              >
                <ThemedIcon name="close" emoji="✕" size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <AttributeTable
                layers={store.layers}
                selectedLayerId={store.selectedLayerId}
                selectedFeature={store.selectedFeature}
                onFeatureSelect={handleFeatureSelected}
                onFeatureDelete={(layerId, featureId) => store.deleteFeature(layerId, featureId)}
                onFeatureUpdate={store.updateFeature}
                onUpdateLayer={store.updateLayer}
              />
            </div>
          </div>
        </div>
      )}

      {/* 栅格属性表（图层管理器右键 / 栅格分析面板共用） */}
      {attrLayer && attrLayer.rasterData && (
        <RasterAttributeTableModal
          grid={attrLayer.rasterData}
          categories={attrLayer.categories}
          layerName={attrLayer.name}
          highlightedCode={highlightClass?.layerId === attrLayer.id ? highlightClass.code : null}
          onHighlight={(code) =>
            setHighlightClass(code === null ? null : { layerId: attrLayer.id, code })
          }
          onClose={() => {
            setAttrLayerId(null);
            setHighlightClass(null);
          }}
        />
      )}

      {/* 操作提示 toast */}
      {toast && (
        <div
          className="pointer-events-none fixed bottom-14 left-1/2 -translate-x-1/2 rounded-lg bg-surface/95 px-3 py-1.5 text-xs text-success shadow-card"
          style={{ zIndex: Z.TOAST }}
        >
          {toast}
        </div>
      )}

      {/* 色带设置面板（图层菜单 / 色带右键 / 触摸长按 / 配色按钮打开） */}
      {!layoutOpen && rampLayerId && (() => {
        const rampLayer = store.layers.find((l) => l.id === rampLayerId);
        if (!rampLayer) return null;
        return (
          <RasterColorRampPanel
            key={rampLayer.id}
            layer={rampLayer}
            onUpdateLayer={store.updateLayer}
            onClose={() => setRampLayerId(null)}
            zIndex={Z.PARAM_WINDOW}
            onInteract={() => elevate('win-ramp')}
            onBoundsChange={(b) => { panelBoundsRef.current['win-ramp'] = b; }}
            onDragEnd={(b) => reportSettledBounds('win-ramp', b)}
          />
        );
      })()}
      {!layoutOpen && labelLayerId && (() => {
        const labelLayer = store.layers.find((l) => l.id === labelLayerId);
        if (!labelLayer) return null;
        return (
          <LabelPanel
            key={labelLayer.id}
            layer={labelLayer}
            importedFonts={importedFonts}
            onAddLabel={(label) => handleAddLabel(labelLayer.id, label)}
            onUpdateLabel={(labelId, patch) => handleUpdateLabel(labelLayer.id, labelId, patch)}
            onRemoveLabel={(labelId) => handleRemoveLabel(labelLayer.id, labelId)}
            onStartPlace={(text, style) => handleStartLabelPlace(labelLayer.id, text, style)}
            onUpdateConfig={(config) => handleLabelConfigChange(labelLayer.id, config)}
            onFocusLabel={handleFocusLabel}
            onImportFont={(file, family) => { void handleImportFont(file, family); }}
            onClose={() => setLabelLayerId(null)}
            zIndex={Z.PARAM_WINDOW}
            onInteract={() => elevate('win-label')}
            onBoundsChange={(b) => { panelBoundsRef.current['win-label'] = b; }}
            onDragEnd={(b) => reportSettledBounds('win-label', b)}
          />
        );
      })()}
      {layoutOpen && (
        <LazyBoundary fullscreen label="布局制图">
          <LayoutView
            layers={store.layers}
            map={layoutMap}
            onClose={handleCloseLayout}
            onLayoutModeChange={setLayoutMode}
            boxZoomOn={boxZoomOn}
            onToggleBoxZoom={setBoxZoomOn}
            onApplySymbology={(layerId, symbology) => store.updateLayer(layerId, { symbology: symbology ?? undefined })}
            basemapId={basemapId}
            basemapVisible={basemapVisible}
          />
        </LazyBoundary>
      )}
      <ChainLauncherModal
        open={showChainLauncher}
        onClose={() => setShowChainLauncher(false)}
        onOpenGuide={(chapterId) => {
          setShowChainLauncher(false);
          setGuideChapterId(chapterId);
          setShowGuideModal(true);
        }}
      />
      <ChainWindow
        onOpenGuide={(chapterId) => {
          setGuideChapterId(chapterId);
          setShowGuideModal(true);
        }}
      />
      <ChatBubble
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        bubbleEnabled={appSettings.bubbleEnabled}
        onOpenGuide={(chapterId) => {
          setGuideChapterId(chapterId);
          setShowGuideModal(true);
        }}
      />
      <SettingsPanel open={showSettings} onClose={() => setShowSettings(false)} />
      {/* 情景案例：地图任务点 + 剧情面板（仅在用户选定任务后渲染） */}
      {caseActive && activeCase && (
        <CaseTaskPoints map={layoutMap} def={activeCase} onPointClick={() => {}} />
      )}
      {caseActive && activeCase && (
        <CaseStudyPanel
          key={activeCase.slug}
          def={activeCase}
          onQuickLoad={handleCaseQuickLoad}
          onOpenNpc={activeCase.npcId ? () => npcStore.setOpen(true) : undefined}
          onResetCase={resetCaseData}
          openSignal={caseOpenSignal}
          onFeedback={
            activeCase.npcId
              ? (text) => {
                  npcStore.push('npc', text, 'feedback');
                }
              : undefined
          }
        />
      )}
      {/* 情景 NPC（小山）：仅在情景激活且为山核桃任务时显示 */}
      {caseActive && activeCase?.npcId && <FarmerNpc map={layoutMap} active />}
      {/* 天目山实习任务选择面板 */}
      <CaseSelectPanel
        open={caseSelectOpen}
        cases={CASE_LIBRARY}
        activeSlug={caseActive ? activeCaseSlug : null}
        onPick={handlePickCase}
        onClose={() => setCaseSelectOpen(false)}
      />
      {/* 3D 地球浏览（全屏覆盖，不占用地图实例，不影响原有功能） */}
      {globeOpen && (
        <LazyBoundary fullscreen label="3D 地球">
          <GlobeView open={globeOpen} onClose={() => setGlobeOpen(false)} />
        </LazyBoundary>
      )}
      {/* DEM 三维化：任意已加载 DEM 的高程 3D 地形预览 */}
      {dem3dSource && (
        <LazyBoundary fullscreen label="3D 地形">
          <HighResTerrainView
            dem={dem3dSource.dem}
            demName={dem3dSource.name}
            demId={dem3dSource.layerId}
            onClose={() => setDem3dSource(null)}
          />
        </LazyBoundary>
      )}
    </div>
  );
}
