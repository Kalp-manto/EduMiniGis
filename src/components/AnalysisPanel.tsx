import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Feature, Point, Position } from 'geojson';
import type { FillSymbol, Layer, BufferAnalysisParams, TransformParams, BufferPreset } from '../types';
import { ThemedIcon } from '../ui/FlatIcon';
import * as turf from '@turf/turf';
import {
  createMultipleBuffers,
  rotateGeometry,
  scaleGeometry,
  translateGeometry,
  calculateDistance,
  getCentroid,
  getBBox,
  simplifyFeature,
  unionFeatures,
} from '../utils/geoAnalysis';
import { runIdw } from '../utils/spatial/idwService';
import { estimateIdwSize, suggestIdwCellSize } from '../utils/spatial/idw';
import { suggestContourInterval } from '../utils/demRenderer';
import { runContourAsync } from '../analysis/tools/contourAsync';
import {
  contourFieldCandidates,
  fieldValueRange,
  runContourFromVectorFields,
  suggestIntervalForField,
} from '../analysis/tools/contourVector';
import { createBufferPro, radialErrorStats } from '../utils/spatial/bufferService';
import type { OverlayOperation } from '../utils/spatial/vectorOverlay';
import { overlayVector } from '../utils/spatial/vectorTopology';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import {
  measureArea,
  measureLength,
  analysisCrsForBbox,
  analysisCrsOf,
  bboxOfFeatures,
  projectFeature,
  projectPosition,
} from '../utils/spatial/analysisCrs';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { buildStats, gridSizeOf } from '../utils/raster/rasterGrid';
import { canAnalyzeLayer, features4326, layerCrs } from '../utils/spatial/layerCrs';
import {
  ellipsoidCellArea,
  ellipsoidMeridianLength,
  ellipsoidParallelLength,
  geodesicArea,
  geodesicLength,
  planarArea,
  planarLength,
  reprojectFeatures,
} from '../utils/spatial/reprojectService';
import { rasterFromDEM, warpRaster } from '../utils/spatial/rasterWarp';
import { crossZoneWarning, describeCrs, listCommonCrs, resolveCrs } from '../utils/spatial/crsRegistry';
import {
  runTin,
  toFiniteNumber,
  numericFieldsOf,
  guessValueField,
  unitHintForField,
  nearestSpacingKm,
} from '../analysis/tools/tin';
import {
  SPATIAL_GUIDE_CHAPTER_ID,
  type AnalysisFailureModel,
  type AnalysisResultCardModel,
  type AnalysisToolKey,
  type ResultCardLegendItem,
} from '../analysis/analysisGuides';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';
import type { Expect, Covers } from '../types/staticAssert';
import { probeCount } from '../utils/perfProbe';
import { AdvancedParamSection } from './analysis/AdvancedParamSection';
import {
  BUFFER_PARAM_SPECS,
  IDW_PARAM_SPECS,
  OVERLAY_PARAM_SPECS,
  buildParamSnapshot,
  defaultsOf,
  snapshotToCardParams,
} from '../analysis/paramSpecs';
import GeorefPanel from './georef/GeorefPanel';
import type { ToolCardSlot } from '../analysis/useToolCards';
import { useAppSettings } from '../ui/appSettings';
import {
  ANALYSIS_TOOL_PAGE,
  analysisResultStore,
  makeAnalysisRecordId,
  makeCardSummary,
  makeFailureSummary,
  type AnalysisRecord,
} from '../analysis/analysisResultStore';

const UNIT_LABEL: Record<BufferAnalysisParams['unit'], string> = {
  meters: '米',
  kilometers: '千米',
  miles: '英里',
  feet: '英尺',
};

/** 简化容差（米）：旧的 0.001 度按纬度换算约 111 m */
const SIMPLIFY_TOLERANCE_M = 111;

/** 多边形/多多边形顶点数 */
function polygonVertexCount(feature: Feature): number {
  const geometry = feature.geometry;
  if (!geometry) return 0;
  const rings =
    geometry.type === 'Polygon'
      ? geometry.coordinates
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates.flat()
        : [];
  return rings.reduce((sum, ring) => sum + ring.length, 0);
}

/** 线要素的椭球面长度（逐段合成 M·Δφ 与 N·cosφ·Δλ），米 */
function ellipsoidLineLengthOf(features: Feature[]): number {
  let total = 0;
  const visitLine = (coords: Position[]) => {
    for (let i = 1; i < coords.length; i++) {
      const lon1 = coords[i - 1][0] as number;
      const lat1 = coords[i - 1][1] as number;
      const lon2 = coords[i][0] as number;
      const lat2 = coords[i][1] as number;
      const midLat = (lat1 + lat2) / 2;
      total += Math.hypot(
        ellipsoidMeridianLength(midLat, lat2 - lat1),
        ellipsoidParallelLength(midLat, lon2 - lon1)
      );
    }
  };
  for (const f of features) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'LineString') visitLine(g.coordinates);
    else if (g.type === 'MultiLineString') g.coordinates.forEach(visitLine);
  }
  return total;
}

// 预设的缓冲区样式
const bufferPresets: BufferPreset[] = [
  {
    name: '蓝色透明',
    distance: 1000,
    unit: 'meters',
    style: { fillColor: '#3388ff', fillOpacity: 0.3, color: '#3388ff', weight: 2 },
  },
  {
    name: '绿色自然',
    distance: 500,
    unit: 'meters',
    style: { fillColor: '#00aa00', fillOpacity: 0.4, color: '#00aa00', weight: 2 },
  },
  {
    name: '红色警示',
    distance: 200,
    unit: 'meters',
    style: { fillColor: '#ff4444', fillOpacity: 0.3, color: '#ff4444', weight: 2 },
  },
  {
    name: '黄色高亮',
    distance: 1000,
    unit: 'meters',
    style: { fillColor: '#ffaa00', fillOpacity: 0.35, color: '#ffaa00', weight: 3, dashArray: '5,5' },
  },
  {
    name: '紫色渐变',
    distance: 2000,
    unit: 'meters',
    style: { fillColor: '#9933ff', fillOpacity: 0.25, color: '#9933ff', weight: 2 },
  },
  {
    name: '青色专业',
    distance: 500,
    unit: 'meters',
    style: { fillColor: '#00cccc', fillOpacity: 0.3, color: '#00cccc', weight: 2 },
  },
];

type AnalysisTab = 'geometry' | 'buffer' | 'transform' | 'georef' | 'interpolation' | 'contour' | 'raster' | 'measure';

/** 面板定位：空间分析 / 投影与变换 是两个并列的一级入口，共用同一套实现但工具与页签互不重叠 */
export type AnalysisPanelScope = 'space' | 'transform';

/** 单个工具页上的卡片状态：隐藏 / 展开 / 折叠 / 已关闭（关闭仅移出本页） */
type CardSlot = ToolCardSlot;

/** 每个一级入口拥有哪些工具 key（卡片按工具 key 隔离，两个入口不抢同一张卡） */
const OWNED_TOOLS_BY_SCOPE = {
  space: ['idw', 'tin', 'contour', 'buffer'],
  transform: ['project-check', 'reproject', 'georef'],
} as const satisfies Record<AnalysisPanelScope, readonly AnalysisToolKey[]>;

/** 当前页签要展示哪些工具的卡片 */
const TOOLS_BY_TAB = {
  buffer: ['buffer'],
  transform: ['reproject', 'project-check'],
  georef: ['georef'],
  interpolation: ['idw', 'tin'],
  contour: ['contour'],
} as const satisfies Partial<Record<AnalysisTab, readonly AnalysisToolKey[]>>;

/**
 * 编译期完备性自检（不产生运行时代码）：
 * 「入口拥有的工具」与「页签里列出的工具」必须互为子集。
 * - 登记了但没在任何页签出现 → 该工具的卡片永远不会展示；
 * - 页签里写了但没在入口登记 → 收不到该工具的结果卡。
 * 两种情况都在这里由 tsc 拦下。
 */
type OwnedTool = (typeof OWNED_TOOLS_BY_SCOPE)[keyof typeof OWNED_TOOLS_BY_SCOPE][number];
type TabListedTool = NonNullable<(typeof TOOLS_BY_TAB)[keyof typeof TOOLS_BY_TAB]>[number];
export type AnalysisPanelToolCheck = [
  Expect<Covers<OwnedTool, TabListedTool>>,
  Expect<Covers<TabListedTool, OwnedTool>>,
];

/** 取某页签要展示的工具（上面用字面量常量保住编译期完备性，这里按通用签名读取） */
function toolsOfTab(tab: AnalysisTab): readonly AnalysisToolKey[] {
  const table: Partial<Record<AnalysisTab, readonly AnalysisToolKey[]>> = TOOLS_BY_TAB;
  return table[tab] ?? [];
}

interface AnalysisPanelProps {
  /** 一级入口定位：空间分析（几何/缓冲/插值/栅格/量算）或 投影与变换（变换/投影、配准） */
  scope?: AnalysisPanelScope;
  layers: Layer[];
  selectedLayerId: string | null;
  /** 矢量结果入库；crs 为目标坐标系（缺省 EPSG:4326） */
  onAnalysisResult: (features: Feature[], name: string, crs?: string) => void;
  /** 栅格结果（IDW 等）入库；缺省时插值页会提示不可用 */
  onAddRasterLayer?: (layer: Layer) => void;
  /** 打开使用指南指定章节（结果卡 / 失败卡深链） */
  onOpenGuide?: (chapterId: string) => void;
  /** 地图拾取（配准控制点用）：传入回调后开始一次拾取 */
  onRequestMapPick?: (cb: (lat: number, lng: number) => void) => void;
  /** 外部指定页签（指南 / 助手深链）：nonce 变化即重新定位 */
  focusTab?: { tab: 'transform' | 'georef'; nonce: number };
}

export default function AnalysisPanel({
  scope = 'space',
  layers,
  selectedLayerId,
  onAnalysisResult,
  onAddRasterLayer,
  onOpenGuide,
  onRequestMapPick,
  focusTab,
}: AnalysisPanelProps) {
  probeCount('analysisPanel.render');
  const ownedTools: readonly AnalysisToolKey[] = OWNED_TOOLS_BY_SCOPE[scope];
  const { settings: appSettings } = useAppSettings();
  const cardsEnabledRef = useRef(appSettings.analysisResultCardsEnabled);
  const enabledAtRef = useRef(appSettings.analysisCardsEnabledAt);
  cardsEnabledRef.current = appSettings.analysisResultCardsEnabled;
  enabledAtRef.current = appSettings.analysisCardsEnabledAt;
  const shouldShowRecord = useCallback((record: AnalysisRecord) => (
    cardsEnabledRef.current &&
    enabledAtRef.current > 0 &&
    record.createdAt >= enabledAtRef.current &&
    (!!record.card || !!record.failure)
  ), []);
  const [activeTab, setActiveTab] = useState<AnalysisTab>(scope === 'transform' ? 'transform' : 'geometry');
  // 文本结果与结果卡都按工具 key 存放，切页签不串台
  const [resultsByPage, setResultsByPage] = useState<Partial<Record<AnalysisTab, string>>>({});
  const [cardSlots, setCardSlots] = useState<Partial<Record<AnalysisToolKey, CardSlot>>>({});
  // 通用等值线：数据源 / 多字段 / 等值距；与插值页的 IDW 状态互不影响
  const [contourLayerId, setContourLayerId] = useState('');
  const [contourFieldSel, setContourFieldSel] = useState<string[]>([]);
  const [contourInterval, setContourInterval] = useState('');
  const [contourBusy, setContourBusy] = useState(false);

  // 外部深链（指南 / 助手）指定页签；只有投影与变换入口有这两个页签
  useEffect(() => {
    if (!focusTab || scope !== 'transform') return;
    setActiveTab(focusTab.tab);
  }, [focusTab, scope]);

  // 工具页停留时长：切页签或关闭面板时记录（只记时长与页签，不记参数）
  const tabEnteredAt = useRef(Date.now());
  useEffect(() => {
    tabEnteredAt.current = Date.now();
    return () => {
      const durationMs = Date.now() - tabEnteredAt.current;
      if (durationMs < 500) return;
      diagnosisBus.emit({
        projectId: '',
        action: 'UI_DWELL',
        target: `analysis_tab_${activeTab}`,
        parameters: { scope: 'analysis_tab', tab: activeTab, durationMs },
        metadata: { source: 'user', duration: durationMs },
      });
    };
  }, [activeTab]);


  const setResult = (text: string) => {
    setResultsByPage((prev) => ({ ...prev, [activeTab]: text }));
  };
  const result = resultsByPage[activeTab] ?? '';

  // Buffer settings state
  const [bufferDistance, setBufferDistance] = useState('1000');
  const [bufferUnit, setBufferUnit] = useState<BufferAnalysisParams['unit']>('meters');
  const [bufferDissolve, setBufferDissolve] = useState(false);
  const [bufferSide, setBufferSide] = useState<'both' | 'left' | 'right'>('both');
  const [bufferCap, setBufferCap] = useState<'round' | 'square' | 'flat'>('round');
  const [bufferJoin, setBufferJoin] = useState<'round' | 'bevel' | 'miter'>('round');
  const [bufferFillColor, setBufferFillColor] = useState('#3388ff');
  const [bufferFillOpacity, setBufferFillOpacity] = useState(0.3);
  const [bufferLineColor, setBufferLineColor] = useState('#3388ff');
  const [bufferLineWeight, setBufferLineWeight] = useState(2);
  const [bufferDashArray, setBufferDashArray] = useState('');
  /** 高级参数（唯一来源 paramSpecs；cap/join 仍保留本地状态以兼容预设流程） */
  const [bufferAdvanced, setBufferAdvanced] = useState<Record<string, string>>(() => {
    const values = defaultsOf(BUFFER_PARAM_SPECS.filter((s) => s.advanced));
    values.cap = 'round';
    values.join = 'round';
    return values;
  });

  const updateBufferAdvanced = (key: string, value: string) => {
    setBufferAdvanced((prev) => ({ ...prev, [key]: value }));
    if (key === 'cap') setBufferCap(value as 'round' | 'square' | 'flat');
    if (key === 'join') setBufferJoin(value as 'round' | 'bevel' | 'miter');
  };

  // 叠加/裁剪
  const [overlayLayerId, setOverlayLayerId] = useState('');
  const [overlayTolerance, setOverlayTolerance] = useState('0.01');
  const [overlayAdvanced, setOverlayAdvanced] = useState<Record<string, string>>(() =>
    defaultsOf(OVERLAY_PARAM_SPECS.filter((s) => s.advanced))
  );

  // IDW
  const [idwCellSize, setIdwCellSize] = useState('');
  const [idwPower, setIdwPower] = useState('2');
  const [idwRadius, setIdwRadius] = useState('0');
  const [idwK, setIdwK] = useState('12');
  const [idwAdvanced, setIdwAdvanced] = useState<Record<string, string>>(() =>
    defaultsOf(IDW_PARAM_SPECS.filter((s) => s.advanced))
  );
  const [valueField, setValueField] = useState('');
  const [checkEpsg, setCheckEpsg] = useState('');
  const [reprojTarget, setReprojTarget] = useState('');
  const [reprojDensify, setReprojDensify] = useState('0');
  const [reprojMethod, setReprojMethod] = useState<'nearest' | 'average' | 'bilinear'>('bilinear');
  const [busy, setBusy] = useState(false);

  const selectedLayer = layers.find(l => l.id === selectedLayerId);
  /** 非 4326 图层只允许重投影，其它分析一律拦下，避免“把米当度算” */
  const analyzeGate = selectedLayer ? canAnalyzeLayer(selectedLayer) : { ok: true as const };
  const features = selectedLayer ? (analyzeGate.ok ? features4326(selectedLayer) : []) : [];
  /** 单侧缓冲 / 端点类型只对线要素有意义：UI 必须真实联动，不能只在校验时拦 */
  const isLineLayer = features.some(
    (f) => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString'
  );
  const bufferAdvancedDisabled: Record<string, string> = {};
  if (!isLineLayer) bufferAdvancedDisabled.cap = '当前图层没有线要素，端点类型不生效（点 / 面没有端点）';
  if (bufferAdvanced.join !== 'miter') bufferAdvancedDisabled.miterLimit = '拐角类型选择「尖角」后才生效';
  if (bufferAdvanced.multiRing !== 'true') bufferAdvancedDisabled.distances = '开启「多环 / 分级环带」后才生效';
  if (!bufferDissolve) bufferAdvancedDisabled.dissolveMethod = '开启「融合重叠部分」后才生效';
  if (bufferDissolve && bufferAdvanced.dissolveMethod !== 'field') {
    bufferAdvancedDisabled.dissolveField = '融合方式选择「按字段融合」后才生效';
  }
  const vectorLayers = layers.filter(l => l.features.length > 0);
  const overlayLayer = layers.find(l => l.id === overlayLayerId) ?? vectorLayers.find(l => l.id !== selectedLayerId);

  const numericFields = numericFieldsOf(features);
  // 平均最近邻间距只在数据源变化时重算：曾在组件体内直接调用，3 万点图层每渲染一次就做 9 亿次距离比较
  const { pointCount, spacingKm } = useMemo(() => {
    const pointFeatures = features.filter((f): f is Feature<Point> => f.geometry?.type === 'Point');
    return { pointCount: pointFeatures.length, spacingKm: nearestSpacingKm(pointFeatures) };
  }, [features]);
  const effectiveField = numericFields.includes(valueField) ? valueField : '';
  const valueUnit = effectiveField ? unitHintForField(effectiveField) : '自动';

  const layerLabel = selectedLayer?.name ?? '未命名图层';

  // ---------- 通用等值线：数据源与字段 ----------
  const contourSources = layers.filter((layer) => {
    if (layer.type === 'dem') return !!layer.demData;
    if (layer.type === 'raster') return !!layer.rasterData;
    return layer.features.length > 0 && contourFieldCandidates(layer.features).length > 0;
  });
  const contourLayer =
    contourSources.find((layer) => layer.id === contourLayerId) ??
    contourSources.find((layer) => layer.id === selectedLayerId) ??
    contourSources[0];
  const contourIsVector =
    !!contourLayer && contourLayer.type !== 'dem' && contourLayer.type !== 'raster';
  const contourFieldOptions =
    contourIsVector && contourLayer ? contourFieldCandidates(contourLayer.features) : [];
  const contourChosenFields = contourFieldSel.filter((field) => contourFieldOptions.includes(field));

  // 切换数据源时重置字段与等值距，避免把上一个源的值带过来
  useEffect(() => {
    if (!contourLayer) {
      setContourFieldSel([]);
      return;
    }
    if (contourLayer.type === 'dem' || contourLayer.type === 'raster') {
      setContourFieldSel([]);
    } else {
      setContourFieldSel(contourFieldCandidates(contourLayer.features).slice(0, 1));
    }
    setContourInterval('');
  }, [contourLayer?.id]);

  // 锁定用户实际使用的数据源：避免生成后选中新图层导致下一次运行偷换源
  useEffect(() => {
    if (contourLayer && contourLayerId !== contourLayer.id) {
      setContourLayerId(contourLayer.id);
    }
  }, [contourLayer?.id]);

  const contourRange = (() => {
    if (!contourLayer) return null;
    if (contourLayer.type === 'dem' && contourLayer.demData) {
      return { min: contourLayer.demData.stats.min, max: contourLayer.demData.stats.max };
    }
    if (contourLayer.type === 'raster' && contourLayer.rasterData) {
      const stats = contourLayer.rasterData.stats ?? buildStats(contourLayer.rasterData);
      return { min: stats.min, max: stats.max };
    }
    const field = contourChosenFields[0];
    if (!field) return null;
    const range = fieldValueRange(contourLayer.features, field);
    return range.count > 0 ? { min: range.min, max: range.max } : null;
  })();
  const contourSuggestedInterval =
    contourRange && Number.isFinite(contourRange.min) && Number.isFinite(contourRange.max)
      ? suggestContourInterval(contourRange.max - contourRange.min)
      : null;

  const putSlot = (tool: AnalysisToolKey, record: AnalysisRecord) => {
    setResultsByPage((prev) => ({ ...prev, [ANALYSIS_TOOL_PAGE[tool]]: '' }));
    if (!shouldShowRecord(record)) return;
    setCardSlots((prev) => ({
      ...prev,
      [tool]: {
        recordId: record.id,
        createdAt: record.createdAt,
        card: record.card ?? null,
        failure: record.failure ?? null,
        collapsed: false,
        closed: false,
        summary: record.summary,
        title: record.title,
      },
    }));
  };

  const pushCard = (
    model: AnalysisResultCardModel,
    durationMs = 0,
    paramsSnapshot?: AnalysisRecord['paramsSnapshot'],
    layerNameOverride?: string
  ) => {
    const tool = model.tool;
    const record: AnalysisRecord = {
      id: makeAnalysisRecordId(tool),
      tool,
      toolPage: ANALYSIS_TOOL_PAGE[tool],
      status: 'success',
      createdAt: Date.now(),
      durationMs,
      layerName: layerNameOverride ?? layerLabel,
      title: model.title,
      summary: makeCardSummary(model),
      method: model.method,
      params: model.params,
      metrics: model.metrics,
      card: model,
      paramsSnapshot,
      methodKey: tool,
    };
    analysisResultStore.add(record);
    putSlot(tool, record);
  };

  const pushFailure = (
    tool: AnalysisFailureModel['tool'],
    title: string,
    reason: string,
    fixes: string[],
    detail?: string,
    durationMs = 0,
    layerNameOverride?: string
  ) => {
    const model: AnalysisFailureModel = { tool, title, reason, fixes, detail };
    const record: AnalysisRecord = {
      id: makeAnalysisRecordId(tool),
      tool,
      toolPage: ANALYSIS_TOOL_PAGE[tool],
      status: 'failure',
      createdAt: Date.now(),
      durationMs,
      layerName: layerNameOverride ?? layerLabel,
      title,
      summary: makeFailureSummary(model),
      method: '',
      params: [],
      metrics: [],
      reason,
      fixes,
      detail,
      failure: model,
    };
    analysisResultStore.add(record);
    putSlot(tool, record);
  };

  const updateSlot = (tool: AnalysisToolKey, patch: Partial<CardSlot>) => {
    setCardSlots((prev) => {
      const slot = prev[tool];
      if (!slot) return prev;
      return { ...prev, [tool]: { ...slot, ...patch } };
    });
  };

  // 挂载时只恢复本次开启之后的新卡片；并处理「定位到该工具」的待处理记录。
  useEffect(() => {
    const applyRecord = (record: AnalysisRecord) => {
      if (!record.card && !record.failure) return;
      setActiveTab(record.toolPage as AnalysisTab);
      if (!shouldShowRecord(record)) return;
      setCardSlots((prev) => ({
        ...prev,
        [record.tool]: {
          recordId: record.id,
          createdAt: record.createdAt,
          card: record.card ?? undefined,
          failure: record.failure ?? undefined,
          collapsed: false,
          closed: false,
          summary: record.summary,
          title: record.title,
        },
      }));
    };

    if (appSettings.analysisResultCardsEnabled) {
      setCardSlots((prev) => {
        const next = { ...prev };
        for (const tool of ownedTools) {
          if (next[tool]) continue;
          const record = analysisResultStore.getLatestByTool(tool);
          if (!record || !shouldShowRecord(record)) continue;
          next[tool] = {
            recordId: record.id,
            createdAt: record.createdAt,
            card: record.card ?? undefined,
            failure: record.failure ?? undefined,
            collapsed: false,
            closed: false,
            summary: record.summary,
            title: record.title,
          };
        }
        return next;
      });
    }

    const tryFocus = () => {
      const id = analysisResultStore.peekFocus();
      if (!id) return;
      const record = analysisResultStore.getById(id);
      if (!record) return;
      if (!ownedTools.includes(record.tool)) return;
      applyRecord(record);
      analysisResultStore.clearFocus(id);
    };
    tryFocus();
    const unsubscribe = analysisResultStore.subscribe(tryFocus);
    return unsubscribe;
  }, []);

  // 开关/开启批次变化时立即移除旧卡槽，不回放任何开启前的分析结果。
  useEffect(() => {
    if (!appSettings.analysisResultCardsEnabled) {
      setCardSlots({});
      return;
    }
    setCardSlots((prev) => {
      const next: typeof prev = {};
      for (const [tool, slot] of Object.entries(prev) as [AnalysisToolKey, CardSlot | undefined][]) {
        if (slot && slot.createdAt >= appSettings.analysisCardsEnabledAt) next[tool] = slot;
      }
      return next;
    });
  }, [appSettings.analysisResultCardsEnabled, appSettings.analysisCardsEnabledAt, shouldShowRecord]);

  const tabs: { id: AnalysisTab; label: string }[] =
    scope === 'transform'
      ? [
          { id: 'transform', label: '变换 / 投影' },
          { id: 'georef', label: '配准' },
        ]
      : [
          { id: 'geometry', label: '几何' },
          { id: 'buffer', label: '缓冲' },
          { id: 'interpolation', label: '插值' },
          { id: 'contour', label: '等值线' },
          { id: 'raster', label: '栅格' },
          { id: 'measure', label: '量算' },
        ];

  const handleBuffer = () => {
    const startedAt = performance.now();
    const distance = parseFloat(bufferDistance);
    if (!Number.isFinite(distance) || distance <= 0) {
      pushFailure('buffer', '缓冲区创建失败', '缓冲距离无效：需要大于 0 的数值。', [
        '把缓冲距离改为大于 0 的数值（例如 1000）',
        '确认距离单位是米 / 千米后再执行',
      ], undefined, performance.now() - startedAt);
      return;
    }

    const cap = (bufferAdvanced.cap ?? 'round') as 'round' | 'flat' | 'square';
    const join = (bufferAdvanced.join ?? 'round') as 'round' | 'bevel' | 'miter';
    const steps = Math.max(8, Math.min(512, parseInt(bufferAdvanced.steps || '64', 10) || 64));
    const miterLimit = Math.max(1, parseFloat(bufferAdvanced.miterLimit || '2') || 2);
    const maxDeviation = Math.max(0, parseFloat(bufferAdvanced.maxDeviation || '0') || 0);
    const dissolveTolerance = Math.max(0, parseFloat(bufferAdvanced.dissolveTolerance || '0.01') || 0);
    const multiRing = bufferAdvanced.multiRing === 'true';
    const distances = multiRing && bufferAdvanced.distances?.trim() ? bufferAdvanced.distances : undefined;
    const dissolveMethod = (bufferAdvanced.dissolveMethod ?? 'all') as 'all' | 'field' | 'none';
    const dissolveField = bufferAdvanced.dissolveField ?? '';
    const analysisEpsg = bufferAdvanced.analysisEpsg?.trim() || undefined;

    const params: BufferAnalysisParams = {
      distance,
      unit: bufferUnit,
      dissolve: bufferDissolve,
      side: bufferSide,
      cap,
      join,
      style: {
        fillColor: bufferFillColor,
        fillOpacity: bufferFillOpacity,
        color: bufferLineColor,
        weight: bufferLineWeight,
        dashArray: bufferDashArray || undefined,
      },
    };
    if (!features.length) {
      pushFailure('buffer', '缓冲区创建失败', '当前图层没有要素，无法缓冲。', [
        '在左侧选择一个含要素的点 / 线 / 面图层',
        '或先在「绘制」中创建要素',
      ], undefined, performance.now() - startedAt);
      return;
    }
    try {
      const pro = createBufferPro(features, {
        ...params,
        steps,
        miterLimit,
        maxDeviation,
        multiRing,
        distances,
        dissolveMethod,
        dissolveField,
        analysisEpsg,
        dissolveTolerance,
      });
      if (!pro.features.length) {
        pushFailure(
          'buffer',
          '缓冲结果为空',
          '所有要素都没能生成缓冲面。',
          ['检查几何是否为空或退化（零长度线、零面积面）', '删除空要素后重试', '确认缓冲距离大于 0'],
          pro.warnings.join('；') || undefined,
          performance.now() - startedAt
        );
        return;
      }

      const projectedArea = pro.areaM2;
      const sphericalArea = pro.features.reduce((s, f) => s + turf.area(f), 0);
      const vertices = pro.features.reduce((s, f) => s + polygonVertexCount(f), 0);
      const allPoints = features.every(f => f.geometry?.type === 'Point');
      const radial = allPoints ? radialErrorStats(pro.features[0], pro.distanceMeters) : null;
      const radialPct = radial && pro.distanceMeters > 0 ? (radial.maxAbsError / pro.distanceMeters) * 100 : 0;
      const name = bufferDissolve ? `融合缓冲_${distance}${bufferUnit}` : `缓冲区_${distance}${bufferUnit}`;

      // 本次执行快照：只记录执行时真正生效的参数
      const snapshot = buildParamSnapshot(
        BUFFER_PARAM_SPECS,
        {
          distance: bufferDistance,
          unit: bufferUnit,
          side: bufferSide,
          dissolve: String(bufferDissolve),
          ...bufferAdvanced,
        },
        {
          autoKeys: analysisEpsg ? [] : ['analysisEpsg'],
          units: { distance: UNIT_LABEL[bufferUnit] },
        }
      );
      const cardParams = snapshotToCardParams(
        snapshot.filter(
          (e) => e.source !== 'default' || ['distance', 'unit', 'side', 'dissolve'].includes(e.key)
        )
      );

      pushCard({
        tool: 'buffer',
        title: bufferDissolve ? '缓冲区结果（已融合）' : '缓冲区结果',
        method:
          `投影平面（EPSG:${pro.analysisEpsg}）内真实几何缓冲：侧=${bufferSide}，端点=${cap}，拐角=${join}` +
          `，分段=${steps}/圈${multiRing ? `，多环 ${pro.distancesMeters.length} 级` : ''}` +
          `${bufferDissolve ? '，已融合' : ''}。`,
        params: cardParams,
        metrics: [
          { label: '缓冲半径', value: `${Math.round(pro.distanceMeters).toLocaleString()} m` },
          { label: '输出要素', value: `${pro.features.length} 个` },
          {
            label: '投影平面面积',
            value: `${(projectedArea / 1e6).toFixed(4)} km²`,
            hint: `${pro.analysisEpsg} 平面量算（本次结果口径）`,
          },
          {
            label: '球面对照',
            value: `${(sphericalArea / 1e6).toFixed(4)} km²`,
            hint: 'turf.area 球面基准，与平面口径约有 ±0.3% 差异',
          },
          { label: '顶点数', value: vertices.toLocaleString() },
          {
            label: '径向误差',
            value: radial
              ? `${radial.maxAbsError.toFixed(2)} m（${radialPct.toFixed(3)}%）`
              : '—（仅点要素可校验）',
            hint: '最大顶点半径偏差 / 半径',
            tone: radial && radialPct > 1 ? 'warn' : 'normal',
          },
          {
            label: '输入 / 失败',
            value: `${pro.inputCount} / ${pro.failed.length}`,
            hint: '逐要素生成结果',
            tone: pro.failed.length ? 'warn' : 'normal',
          },
        ],
        read: [
          '面积以分析投影平面为准；与球面面积约有 ±0.3% 基准差，不要混用两个口径。',
          radial
            ? radialPct > 1
              ? `径向误差已达 ${radialPct.toFixed(2)}%，圆度明显失真，可提高分段数。`
              : `径向误差 ${radialPct.toFixed(3)}%，圆度在 1% 以内，可直接用于面积统计。`
            : '线 / 面缓冲不按圆心校验径向误差，面积以投影平面为准。',
          `本次真实生效：侧=${bufferSide}、端点=${cap}、拐角=${join}（尖角限制 ${miterLimit}）、分段 ${steps}；单侧仅线有效，端点仅线端点有效。`,
        ],
        warnings: pro.warnings,
        next: ['与另一图层做叠加 / 裁剪', '按面裁剪栅格或做掩膜', '统计面积后进入布局出图'],
      } satisfies AnalysisResultCardModel, performance.now() - startedAt, snapshot);

      // 行为埋点：缓冲区（半径/侧/融合），让「缓冲区分析实践」「缓冲距离对比」两条规则真正可命中
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'ANALYSIS_BUFFER',
        target: 'analysis_buffer',
        parameters: {
          distance: Math.round(pro.distanceMeters),
          unit: bufferUnit,
          side: bufferSide,
          dissolve: bufferDissolve,
          outputCount: pro.features.length,
        },
        metadata: { source: 'user' },
      });

      const styledFeatures = pro.features.map((feature, index) => ({
        ...feature,
        properties: {
          ...(feature.properties ?? {}),
          _bufferStyle: params.style,
          _isBuffer: true,
          _bufferIndex: index,
          _originalFeatureCount: features.length,
          _bufferDistanceMeters: pro.distanceMeters,
          _analysisEpsg: pro.analysisEpsg,
        },
      }));
      onAnalysisResult(styledFeatures as Feature[], name);
    } catch (error) {
      pushFailure(
        'buffer',
        '缓冲区创建失败',
        error instanceof Error ? error.message : String(error),
        ['确认缓冲距离大于 0', '检查图层几何是否为空', '减少一次参与缓冲的要素数量后重试'],
        undefined,
        performance.now() - startedAt
      );
    }
  };

  const handleMultiBuffer = (preset: BufferPreset) => {
    if (!features.length) {
      setResult('请先选择一个包含要素的图层');
      return;
    }
    try {
      const buffered = createMultipleBuffers(features, [preset.distance], preset.unit, preset.style);
      if (buffered.length > 0) {
        setResult(`创建预设缓冲: ${preset.name}`);
        onAnalysisResult(buffered, `缓冲区_${preset.name}`);
      } else {
        setResult('缓冲结果为空');
      }
    } catch (error) {
      setResult(`缓冲失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleUnion = () => {
    const unioned = unionFeatures(features);
    if (unioned) {
      if (unioned.type === 'FeatureCollection') {
        setResult(`合并 ${unioned.features.length} 个要素`);
        onAnalysisResult(unioned.features, '合并结果');
      } else {
        setResult('合并成功');
        onAnalysisResult([unioned], '合并结果');
      }
    } else {
      setResult('合并失败');
    }
  };

  const handleOverlay = (operation: OverlayOperation) => {
    if (!selectedLayer || !features.length) {
      setResult('请先选择主图层（A）');
      return;
    }
    if (!overlayLayer || !overlayLayer.features.length) {
      setResult('请选择参照图层（B）');
      return;
    }
    try {
      const tolerance = parseFloat(overlayTolerance);
      const joinAttributes = (overlayAdvanced.joinAttributes ?? 'index-only') as 'index-only' | 'all';
      const keepEmpty = overlayAdvanced.keepEmpty === 'true';
      const analysisEpsg = overlayAdvanced.analysisEpsg?.trim() || undefined;
      const outputGeometry = (overlayAdvanced.outputGeometry ?? 'auto') as 'auto' | 'polygon' | 'line' | 'point';
      const result = overlayVector(features, overlayLayer.features, operation, {
        toleranceMeters: Number.isFinite(tolerance) ? tolerance : 0.01,
        joinAttributes,
        keepEmpty,
        analysisEpsg,
        outputGeometry,
      });
      if (!result.features.length) {
        setResult(
          `叠加结果为空（${operation}）；${result.warnings.join('；') || '两组图层没有重叠'}` +
            `；参数：容差 ${Number.isFinite(tolerance) ? tolerance : 0.01} m、连接属性 ${joinAttributes}、保留空几何 ${keepEmpty ? '开' : '关'}、投影 ${result.analysisEpsg}`
        );
        return;
      }
      const nameMap: Record<OverlayOperation, string> = {
        intersect: '求交结果',
        union: '并集结果',
        difference: '差集结果',
        clip: '裁剪结果',
      };
      const geometryLabel = result.geometry === 'line' ? '线' : result.geometry === 'point' ? '点' : '面';
      const metricText =
        result.geometry === 'polygon'
          ? `A=${(result.areaA_m2 / 10000).toFixed(2)} 公顷，B=${(result.areaB_m2 / 10000).toFixed(2)} 公顷，结果=${(result.areaOut_m2 / 10000).toFixed(2)} 公顷`
          : result.geometry === 'line'
            ? `输入 A=${result.inputA}、B=${result.inputB}，输出 ${result.features.length} 段线，总长 ${(result.lengthOut_m / 1000).toFixed(3)} km`
            : `输入 A=${result.inputA}、B=${result.inputB}，输出 ${result.features.length} 个点`;
      setResult(
        `${nameMap[operation]}：投影 ${result.analysisEpsg}；${metricText}；` +
          `本次参数：容差 ${Number.isFinite(tolerance) ? tolerance : 0.01} m、连接属性 ${joinAttributes === 'all' ? 'A+B（前缀回填）' : '仅 A'}、` +
          `保留空几何 ${keepEmpty ? '开' : '关'}、输出几何 ${geometryLabel}、投影 ${result.analysisEpsg}` +
          (result.warnings.length ? `；提示：${result.warnings.join('；')}` : '')
      );
      onAnalysisResult(result.features as Feature[], nameMap[operation]);
    } catch (error) {
      setResult(`叠加失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleTransform = (operation: string) => {
    if (features.length === 0) {
      setResult('请先选择要素');
      return;
    }

    let transformed: Feature[] = [];
    const params: TransformParams = { operation: operation as any };

    if (operation === 'rotate') {
      params.angle = parseFloat((document.getElementById('rotate-angle') as HTMLInputElement)?.value || '45');
      transformed = features.map(f => rotateGeometry(f, params));
    } else if (operation === 'scale') {
      params.scale = [parseFloat((document.getElementById('scale-x') as HTMLInputElement)?.value || '1'),
                      parseFloat((document.getElementById('scale-y') as HTMLInputElement)?.value || '1')];
      transformed = features.map(f => scaleGeometry(f, params));
    } else if (operation === 'translate') {
      params.translation = [
        parseFloat((document.getElementById('translate-x') as HTMLInputElement)?.value || '0.01'),
        parseFloat((document.getElementById('translate-y') as HTMLInputElement)?.value || '0.01'),
      ];
      transformed = features.map(f => translateGeometry(f, params));
    }

    setResult(`${operation} 变换完成`);
    onAnalysisResult(transformed, `${operation}变换结果`);
  };

  const handleProjectCheck = () => {
    const startedAt = performance.now();
    if (!features.length) {
      pushFailure('project-check', '投影校验无法执行', '当前图层没有要素。', [
        '在左侧选择一个含要素的矢量图层',
        '或先导入 / 绘制点、线、面',
      ], undefined, performance.now() - startedAt);
      return;
    }
    try {
      const sourceBbox = bboxOfFeatures(features);
      const auto = analysisCrsForBbox(sourceBbox);
      const epsg = checkEpsg.trim() || auto.epsg;
      const crs = analysisCrsOf(epsg);
      const projected = features.map(f => projectFeature(f, crs));
      const targetBbox = bboxOfFeatures(projected);
      const widthKm = (targetBbox[2] - targetBbox[0]) / 1000;
      const heightKm = (targetBbox[3] - targetBbox[1]) / 1000;

      pushCard({
        tool: 'project-check',
        title: '投影校验结果',
        method: `把图层范围换算到 ${crs.epsg}（${crs.name}）核对宽高；只做校验，不生成新图层。`,
        params: [
          { label: '目标 EPSG', value: crs.epsg },
          { label: '源 EPSG', value: 'EPSG:4326' },
          { label: '坐标系', value: crs.name },
          { label: '要素数', value: `${features.length}` },
        ],
        metrics: [
          {
            label: '源范围',
            value: `${sourceBbox.map(v => v.toFixed(3)).join(', ')}`,
            hint: '西, 南, 东, 北（度）',
          },
          {
            label: '目标范围',
            value: `x ${targetBbox[0].toFixed(0)} ~ ${targetBbox[2].toFixed(0)}，y ${targetBbox[1].toFixed(0)} ~ ${targetBbox[3].toFixed(0)}`,
            hint: '投影平面米',
          },
          { label: '宽 × 高', value: `${widthKm.toFixed(2)} × ${heightKm.toFixed(2)} km` },
          { label: 'EPSG', value: crs.epsg },
        ],
        read: [
          '这里只校验范围与参数，没有产生新图层。',
          '原始数据仍以 EPSG:4326 保存；真正的重投影在数据加载阶段完成。',
          '宽高用于判断量算基准是否合理，不代表数据已经被重投影。',
        ],
        next: ['用校验后的投影做面积 / 长度量算', '继续做缓冲或叠加分析', '导出前在布局中确认比例尺'],
      } satisfies AnalysisResultCardModel, performance.now() - startedAt);
    } catch (error) {
      pushFailure(
        'project-check',
        '投影校验失败',
        error instanceof Error ? error.message : String(error),
        [`改用面板默认的分析投影（如 ${analysisCrsForBbox(bboxOfFeatures(features)).epsg}）`, '确认 EPSG 写成数字形式（如 4545）', '检查图层几何是否为空'],
        undefined,
        performance.now() - startedAt
      );
    }
  };

  /**
   * 坐标系重投影：GCS↔GCS / PCS↔PCS / GCS↔PCS 三条路径共用。
   * 矢量产出新图层（以目标 CRS 存储）；栅格真正 warp 出新的内存 RasterGrid。
   */
  const handleReproject = () => {
    const startedAt = performance.now();
    if (!selectedLayer) {
      pushFailure('reproject', '重投影无法执行', '没有选中图层。', [
        '在左侧图层列表选择一个矢量或栅格图层',
      ], undefined, performance.now() - startedAt);
      return;
    }

    const from = layerCrs(selectedLayer);
    const rasterGrid = selectedLayer.rasterData
      ?? (selectedLayer.demData ? rasterFromDEM(selectedLayer.demData) : undefined);
    const autoTarget = rasterGrid
      ? analysisCrsForBbox(rasterGrid.bbox).epsg
      : features.length
        ? analysisCrsForBbox(bboxOfFeatures(features)).epsg
        : '';
    const targetInput = reprojTarget.trim() || autoTarget;
    if (!targetInput) {
      pushFailure('reproject', '重投影无法执行', '没有目标坐标系，也没有可推断的范围。', [
        '在「目标 EPSG」里填写目标坐标系（如 4549）',
        '或从常用坐标系下拉里选一个',
      ], undefined, performance.now() - startedAt);
      return;
    }

    setBusy(true);
    try {
      const target = resolveCrs(targetInput);
      const zoneHint = crossZoneWarning(from, target.code);
      const fromText = describeCrs(from);
      const targetText = describeCrs(target.code);

      // ---------------- 栅格路径：真正 warp 出新的 RasterGrid ----------------
      if (rasterGrid) {
        const warped = warpRaster(rasterGrid, { from, to: target.code, method: reprojMethod });
        const st = warped.stats;
        const gy = target.type === 'PCS' ? '米' : '度';
        const fmt = (v: number) => v.toPrecision(5);
        let newLayerName = '';
        if (target.type === 'GCS' && onAddRasterLayer) {
          newLayerName = `${selectedLayer.name}_${target.code.replace(':', '')}`;
          onAddRasterLayer({
            id: `reproj-${Date.now()}`,
            name: newLayerName,
            type: 'raster',
            visible: true,
            opacity: 0.85,
            features: [],
            // 目标为地理坐标系时按 4326 显示（CGCS2000 与 WGS84 差异在亚米级）
            crs: 'EPSG:4326',
            crsSource: 'transform',
            sourceCrs: target.code,
            rasterUrl: renderGridToImage(warped.grid, { stops: PRESETS.viridis }) || '',
            rasterData: warped.grid,
            bounds: {
              west: st.targetBbox[0],
              south: st.targetBbox[1],
              east: st.targetBbox[2],
              north: st.targetBbox[3],
            },
          });
        }

        pushCard({
          tool: 'reproject',
          title: '栅格重投影完成',
          method: `按${reprojMethod === 'nearest' ? '最近邻' : reprojMethod === 'bilinear' ? '双线性' : '块均值'}重采样，把 ${from} 栅格逐目标像元反投影到 ${target.code}。`,
          params: [
            { label: '源坐标系', value: fromText },
            { label: '目标坐标系', value: targetText },
            {
              label: '重采样',
              value: reprojMethod === 'nearest' ? '最近邻' : reprojMethod === 'bilinear' ? '双线性' : '块均值',
            },
            { label: '结果形态', value: newLayerName ? `新图层「${newLayerName}」` : '内存 RasterGrid（投影坐标，未上图）' },
          ],
          metrics: [
            { label: '行列', value: `${st.sourceSize[0]}×${st.sourceSize[1]} → ${st.targetSize[0]}×${st.targetSize[1]}` },
            {
              label: '像元尺寸',
              value: `${fmt(st.sourceCell[0])}×${fmt(st.sourceCell[1])}（源）→ ${fmt(st.targetCell[0])}×${fmt(st.targetCell[1])} ${gy}`,
            },
            {
              label: '有效像元配额',
              value: `${st.sourceValid} → ${st.targetValid}`,
              hint: `目标有效占比 ${(st.coverage * 100).toFixed(1)}%`,
            },
            {
              label: '目标范围',
              value: st.targetBbox.map((v) => v.toFixed(target.type === 'PCS' ? 0 : 5)).join(', '),
              hint: `${gy}，西/南/东/北`,
            },
            { label: '耗时', value: `${Math.round(st.elapsed)} ms` },
          ],
          read: [
            '像元尺寸变化来自源 / 目标 CRS 的单位换算，行列数随之调整，不是逐像元等面积。',
            `有效像元 ${st.sourceValid} → ${st.targetValid}，覆盖率 ${(st.coverage * 100).toFixed(1)}%；明显下降说明目标范围外扩或边缘无源数据。`,
            target.type === 'PCS'
              ? '投影坐标栅格不能在经纬度底图上直接叠加，结果保存在内存 RasterGrid 中；需要出图请再转回 EPSG:4326。'
              : '目标为地理坐标系，已按新范围生成图层，可直接叠加。',
          ],
          next: ['用重投影后的栅格继续分区统计 / 掩膜 / 分级', '投影坐标结果用于面积量算与制图', '需要底图叠加时再转回 EPSG:4326'],
          warnings: zoneHint ? [zoneHint] : undefined,
        } satisfies AnalysisResultCardModel, performance.now() - startedAt);
        setResult(`已重投影 ${from} → ${target.code}`);
        return;
      }

      // ---------------- 矢量路径 ----------------
      if (!selectedLayer.features.length) {
        pushFailure('reproject', '重投影无法执行', '该图层没有要素。', [
          '在左侧选择一个含要素的矢量图层',
          '或先导入 / 绘制点、线、面',
        ], undefined, performance.now() - startedAt);
        return;
      }

      const step = Number(reprojDensify);
      const densify = Number.isFinite(step) && step > 0 ? step : 0;
      const res = reprojectFeatures(selectedLayer.features, { from, to: target.code, densify });
      const newName = `${selectedLayer.name}_${target.code.replace(':', '')}`;
      onAnalysisResult(res.features, newName, target.code);

      const polyFeatures = features.filter(
        (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'
      );
      const lineFeatures = features.filter(
        (f) => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString'
      );
      const metrics: Array<{ label: string; value: string; hint?: string; tone?: 'normal' | 'warn' }> = [
        { label: '源坐标系', value: fromText },
        { label: '目标坐标系', value: targetText },
        {
          label: '源范围',
          value: res.sourceBbox.map((v) => v.toPrecision(6)).join(', '),
          hint: `${from} 单位，西/南/东/北`,
        },
        {
          label: '目标范围',
          value: res.targetBbox.map((v) => v.toFixed(0)).join(', '),
          hint: `${target.code} 单位，西/南/东/北`,
        },
        {
          label: '顶点数',
          value: densify > 0 ? `${res.vertexCount} → ${res.densifiedVertexCount}` : `${res.vertexCount}（未加密）`,
        },
        {
          label: '往返最大误差',
          value: `${res.roundTripMaxError.toPrecision(3)} ${resolveCrs(from).type === 'GCS' ? '度' : '米'}`,
          hint: 'from → to → from 回来与原坐标的最大偏离',
        },
      ];

      const warnings: string[] = [];
      if (zoneHint) warnings.push(zoneHint);

      if (target.type === 'PCS' && polyFeatures.length) {
        const sphere = polyFeatures.reduce((sum, f) => sum + geodesicArea(f), 0);
        const [w, s, e, n] = bboxOfFeatures(features);
        const theory = ellipsoidCellArea((s + n) / 2, n - s, e - w);
        const plane = res.features
          .filter((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon')
          .reduce((sum, f) => sum + planarArea(f), 0);
        const dev = theory > 0 ? ((plane - theory) / theory) * 100 : NaN;
        metrics.push({
          label: '面积（理论 / 平面）',
          value: `${(theory / 1e6).toFixed(4)} / ${(plane / 1e6).toFixed(4)} km²`,
          hint: `偏差 ${dev.toFixed(3)}%（理论值按椭球小区域公式；turf 球面 ${(sphere / 1e6).toFixed(4)} km²）`,
          tone: Math.abs(dev) > 1 ? 'warn' : 'normal',
        });
      }
      if (target.type === 'PCS' && lineFeatures.length) {
        const sphere = lineFeatures.reduce((sum, f) => sum + geodesicLength(f), 0);
        const theory = ellipsoidLineLengthOf(lineFeatures);
        const plane = res.features
          .filter((f) => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString')
          .reduce((sum, f) => sum + planarLength(f), 0);
        const dev = theory > 0 ? ((plane - theory) / theory) * 100 : NaN;
        metrics.push({
          label: '长度（理论 / 平面）',
          value: `${theory.toFixed(2)} / ${plane.toFixed(2)} m`,
          hint: `偏差 ${dev.toFixed(3)}%（turf 球面 ${sphere.toFixed(2)} m）`,
          tone: Math.abs(dev) > 1 ? 'warn' : 'normal',
        });
      }

      pushCard({
        tool: 'reproject',
        title: '矢量重投影完成',
        method: `把 ${from} 下的坐标逐顶点变换到 ${target.code}，产出新图层「${newName}」；原图层保持不变。`,
        params: [
          { label: '源坐标系', value: fromText },
          { label: '目标坐标系', value: targetText },
          { label: '边界加密步长', value: densify > 0 ? `${densify}（源单位）` : '不加密' },
          { label: '要素数', value: `${selectedLayer.features.length}` },
          { label: '新图层', value: newName },
        ],
        metrics,
        read: [
          '面积 / 长度为目标投影平面值与椭球理论值的对照；偏差主要来自投影变形，离中央经线越远越大。',
          'turf 用平均地球半径做球面近似，比椭球理论值系统性低约 0.1%~0.2%，不能当理论值。',
          '跨带变换后远离目标带中央经线的区域变形会放大，量算请以目标带中央经线附近的精度为准。',
        ],
        next: ['用新图层（目标 CRS）做面积 / 长度量算', '把新图层作为配准的目标坐标系底图', '导出前确认目标坐标系与出图要求一致'],
        warnings: warnings.length ? warnings : undefined,
      } satisfies AnalysisResultCardModel, performance.now() - startedAt);
      setResult(`已重投影 ${from} → ${target.code}，新图层：${newName}`);
    } catch (error) {
      pushFailure(
        'reproject',
        '重投影失败',
        error instanceof Error ? error.message : String(error),
        [
          '确认目标 EPSG 在支持列表内（4534–4554 / 4491–4501 / 32601–32660 等）',
          '检查图层是否为空、坐标是否超出目标带范围',
          'EPSG 可写成 4549 或 EPSG:4549',
        ],
        undefined,
        performance.now() - startedAt
      );
    } finally {
      setBusy(false);
    }
  };

  const handleInterpolation = async () => {
    const startedAt = performance.now();
    const method = (document.getElementById('interp-method') as HTMLSelectElement)?.value || 'idw';
    const points = features.filter(f => f.geometry?.type === 'Point') as Feature<Point>[];
    const field = effectiveField;
    const validPoints = field
      ? points.filter(p => toFiniteNumber((p.properties ?? {})[field]) !== undefined)
      : points;
    const spacingText = spacingKm !== null ? `${spacingKm.toFixed(1)} km` : '—';

    if (points.length < 3) {
      pushFailure(
        method === 'tin' ? 'tin' : 'idw',
        method === 'tin' ? 'TIN 无法生成' : 'IDW 无法插值',
        `当前图层只有 ${points.length} 个点要素，至少需要 3 个。`,
        ['补足或导入至少 3 个点要素', '确认图层几何类型为「点」而不是线 / 面', '若站点共线，请补充不共线的站点'],
        undefined,
        performance.now() - startedAt
      );
      return;
    }
    if (field && validPoints.length < 3) {
      pushFailure(
        method === 'tin' ? 'tin' : 'idw',
        method === 'tin' ? 'TIN 无法生成' : 'IDW 无法插值',
        `字段「${field}」只有 ${validPoints.length} 个有效数值，至少需要 3 个。`,
        [`换一个数值字段（如 ${numericFields.join(' / ') || 'value'}）`, '补足带数值的站点', '检查该字段是否存在空值或文本值'],
        undefined,
        performance.now() - startedAt
      );
      return;
    }

    const bbox = getBBox(turf.featureCollection(validPoints) as never) as [number, number, number, number];
    // 外扩 5%，避免插值面在站点处贴边
    const padX = (bbox[2] - bbox[0]) * 0.05;
    const padY = (bbox[3] - bbox[1]) * 0.05;
    const padded: [number, number, number, number] = [bbox[0] - padX, bbox[1] - padY, bbox[2] + padX, bbox[3] + padY];

    // ---------- TIN ----------
    if (method === 'tin') {
      let result: ReturnType<typeof runTin>;
      try {
        result = runTin(validPoints, { valueField: field });
      } catch (error) {
        pushFailure(
          'tin',
          'TIN 生成失败',
          error instanceof Error ? error.message : String(error),
          ['检查站点是否少于 3 个或全部共线', '删除重复坐标后重试', '换一个数值字段再执行'],
          undefined,
          performance.now() - startedAt
        );
        return;
      }
      if (!result.ok) {
        pushFailure('tin', 'TIN 无法生成', result.message, result.fixes, undefined, performance.now() - startedAt);
        return;
      }

      const { triangles, stats, warnings, legend } = result;
      const valueText =
        Number.isFinite(stats.minValue) && Number.isFinite(stats.maxValue)
          ? `${stats.minValue.toFixed(1)} – ${stats.maxValue.toFixed(1)} ${stats.unit}`
          : '—（仅拓扑）';

      pushCard({
        tool: 'tin',
        title: field ? `TIN 三角网（${field}）` : 'TIN 三角网（仅拓扑）',
        method: field
          ? `对 ${stats.usedCount} 个站点做 Delaunay 三角化（0.5 m 内重合点已剔除），三角形属性写入 a/b/c 与三站均值，按均值配色。`
          : `对 ${stats.usedCount} 个站点做 Delaunay 三角化（0.5 m 内重合点已剔除），只生成拓扑骨架，不附带数值。`,
        params: [
          { label: '数值字段', value: field || '未选择（仅拓扑）' },
          { label: '站点数', value: `${stats.usedCount} / ${points.length}` },
          { label: '平均站距', value: spacingText },
          { label: '三角形属性', value: field ? 'a / b / c / mean' : '无' },
        ],
        metrics: [
          { label: '三角形数', value: stats.triangleCount.toLocaleString() },
          { label: '顶点数', value: stats.vertexCount.toLocaleString(), hint: '去重后的参与站点' },
          {
            label: '值域',
            value: valueText,
            hint: field ? '三角形均值的 min ~ max' : '没有数值字段',
            tone: field ? 'normal' : 'warn',
          },
          { label: '平均边长', value: `${stats.avgEdgeKm.toFixed(1)} km` },
          { label: '最大边长', value: `${stats.maxEdgeKm.toFixed(1)} km` },
          {
            label: '退化三角形',
            value: `${stats.degenerate} 个`,
            hint: '极短边 / 零面积',
            tone: stats.degenerate > 0 ? 'warn' : 'normal',
          },
        ],
        legend,
        read: [
          '这是插值骨架 / DEM 的前一步，不是最终结论。',
          field
            ? '三角形颜色取三个顶点的均值，只代表该三角形整体的平均水平。'
            : '未选择数值字段，三角形没有可读数值，只能检查拓扑是否合理。',
          `平均边长 ${stats.avgEdgeKm.toFixed(1)} km：边长越大，三角形内部的线性过渡越粗糙。`,
          '站点稀疏或共线时，三角形形状会被拉长，边缘区域尤其不可信。',
        ],
        warnings,
        next: ['导出 TIN 到 GIS 软件继续处理', '以 TIN 作为 DEM / 格网的前一步', '继续做坡度坡向、剖面或体积估算'],
      } satisfies AnalysisResultCardModel, performance.now() - startedAt);

      onAnalysisResult(triangles, field ? `TIN均值_${field}` : 'TIN拓扑');
      return;
    }

    // ---------- IDW ----------
    if (!onAddRasterLayer) {
      pushFailure('idw', 'IDW 无法输出', '当前面板未接入栅格结果容器。', [
        '在「分析工具」中重新打开本面板后重试',
        '或改用助手执行 IDW 插值',
      ]);
      return;
    }
    const maxCells = Math.max(1000, parseInt(idwAdvanced.maxCells, 10) || 250_000);
    const minStations = Math.max(1, parseInt(idwAdvanced.minStations, 10) || 1);
    const crossValidate = idwAdvanced.crossValidate !== 'false';
    const idwEpsg = idwAdvanced.analysisEpsg?.trim() || undefined;
    const parsedCell = parseFloat(idwCellSize);
    const autoCell = !(parsedCell > 0);
    const cellSizeMeters = autoCell ? suggestIdwCellSize(padded, maxCells) : parsedCell;
    const gridSize = estimateIdwSize(padded, cellSizeMeters);
    const cells = gridSize.width * gridSize.height;
    if (cells > maxCells) {
      const suggested = suggestIdwCellSize(padded, maxCells);
      pushFailure(
        'idw',
        'IDW 网格超过上限',
        `像元 ${Math.round(cellSizeMeters)} m 会生成 ${gridSize.width}×${gridSize.height}=${cells.toLocaleString()} 像元，超过上限 ${maxCells.toLocaleString()}。`,
        [`把像元调到 ≥ ${suggested} m`, '或缩小分析范围后再执行', '点位外扩范围过大时，可先减少边缘站点'],
        undefined,
        performance.now() - startedAt
      );
      return;
    }

    setBusy(true);
    try {
      const radius = parseFloat(idwRadius) || 0;
      const power = parseFloat(idwPower) || 2;
      const k = parseInt(idwK, 10) || 0;
      const idw = await runIdw(points as Feature[], {
        bbox: padded,
        cellSizeMeters,
        power,
        searchRadiusMeters: radius,
        k,
        valueField: field || undefined,
        maxCells,
        minStations,
        crossValidate,
        epsg: idwEpsg,
        name: 'IDW 插值',
      });

      const st = buildStats(idw.grid);
      const rasterUrl = renderGridToImage(idw.grid, { stops: PRESETS.viridis }) || '';
      onAddRasterLayer({
        id: `idw-${Date.now()}`,
        name: `IDW插值_${Math.round(cellSizeMeters)}m`,
        type: 'raster',
        visible: true,
        opacity: 0.85,
        features: [],
        rasterUrl,
        rasterData: idw.grid,
        bounds: {
          west: idw.grid.bbox[0],
          south: idw.grid.bbox[1],
          east: idw.grid.bbox[2],
          north: idw.grid.bbox[3],
        },
      });

      const d = idw.diagnostics;
      const unit = field ? unitHintForField(field) : unitHintForField(guessValueField(validPoints));
      const totalCells = idw.grid.width * idw.grid.height;
      const validRatio = totalCells > 0 ? st.validCount / totalCells : 0;
      const fmt = (v: number, digits: number) => (Number.isNaN(v) ? '—' : v.toFixed(digits));
      const warnings: string[] = [];
      if (idw.skipped.length > 0) {
        warnings.push(`${idw.skipped.length} 个点缺少有效数值或几何不是点，已跳过。`);
      }
      if (radius > 0 && validRatio < 0.1) {
        warnings.push(`搜索半径 ${Math.round(radius)} m 下有效像元仅 ${(validRatio * 100).toFixed(1)}%，建议把半径改回 0（不限制）。`);
      }
      if (spacingKm !== null && spacingKm > 20) {
        warnings.push(`站点平均最近间距约 ${spacingKm.toFixed(1)} km，站点稀疏时站点之间的结果为示意性分布。`);
      }
      if (!Number.isNaN(d.r2) && d.r2 < 0.5) {
        warnings.push(`LOO R² 仅 ${d.r2.toFixed(3)}，插值对站点差异的解释力较弱，不宜外推到未采样区域。`);
      }

      // 本次执行快照：只记录执行时真正生效的参数（未实现的参数不入快照）
      const idwSnapshot = buildParamSnapshot(
        IDW_PARAM_SPECS.filter((s) => s.implemented !== false),
        {
          ...idwAdvanced,
          power: idwPower,
          searchRadius: idwRadius,
          k: idwK,
          cellSize: String(Math.round(cellSizeMeters)),
          analysisEpsg: idwEpsg ?? d.analysisEpsg,
        },
        {
          autoKeys: [...(autoCell ? ['cellSize'] : []), ...(idwEpsg ? [] : ['analysisEpsg'])],
          units: { searchRadius: 'm', cellSize: 'm' },
        }
      );
      const idwCardParams = [
        ...snapshotToCardParams(
          idwSnapshot.filter(
            (e) => e.source !== 'default' || ['power', 'searchRadius', 'k', 'cellSize'].includes(e.key)
          )
        ),
        { label: '数值字段', value: field || '自动识别' },
        { label: '执行通道', value: idw.usedWorker ? 'Worker' : '主线程' },
        { label: '单位', value: unit },
      ];

      pushCard({
        tool: 'idw',
        title: 'IDW 插值结果',
        method:
          `反距离加权（幂次 ${power}，${radius > 0 ? `搜索半径 ${Math.round(radius)} m` : '搜索半径不限制'}，` +
          `${k > 0 ? `最近 ${k} 站` : '使用全部站点'}，邻域最少 ${minStations} 站` +
          `${crossValidate ? '，已做留一法交叉验证' : '，未做留一法交叉验证'}）。`,
        params: idwCardParams,
        metrics: [
          { label: '网格', value: gridSizeOf(idw.grid), hint: 'cols × rows' },
          { label: '像元边长', value: `${Math.round(cellSizeMeters)} m` },
          {
            label: '参与站数',
            value: `${d.usedStationCount} / ${d.stationCount}`,
            hint: '有效站 / 输入站',
            tone: d.usedStationCount < 10 ? 'warn' : 'normal',
          },
          {
            label: '有效像元占比',
            value: `${(validRatio * 100).toFixed(1)}%`,
            hint: `${st.validCount.toLocaleString()} 个有效像元`,
            tone: validRatio < 0.1 ? 'warn' : 'normal',
          },
          { label: '值域', value: `${st.min.toFixed(2)} – ${st.max.toFixed(2)} ${unit}` },
          { label: 'LOO RMSE', value: `${fmt(d.rmse, 2)} ${unit}`.trim() },
          { label: 'LOO MAE', value: `${fmt(d.mae, 2)} ${unit}`.trim() },
          { label: 'LOO R²', value: fmt(d.r2, 3) },
        ],
        read: [
          crossValidate
            ? 'LOO 指标衡量站点回代误差；RMSE 接近或超过值域跨度的 20% 时，插值面不宜当作实测结论。'
            : '本次关闭了留一法交叉验证，没有 RMSE/MAE/R²；需要评估可信度时请重新开启。',
          `站点平均最近间距约 ${spacingText}；站点稀疏时，站点之间的面是示意性分布，不能外推到未采样区域。`,
          minStations > 1
            ? `邻域最少 ${minStations} 站：站点稀疏处会输出无值像元，有效像元占比会低于 100%。`
            : '有效像元占比应接近 100%；明显偏低通常是搜索半径过小。',
          '像元值是源字段原单位（降水示例为 mm），不是像元面积上的总量。',
        ],
        warnings,
        next: ['生成等降水量线', '对结果做栅格分级 / 重分类', '按面裁剪或做掩膜后进入布局出图'],
      } satisfies AnalysisResultCardModel, performance.now() - startedAt, idwSnapshot);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const fixes = /像元|超过|上限/i.test(msg)
        ? [`把像元调到 ≥ ${suggestIdwCellSize(padded, maxCells)} m`, '或缩小分析范围后再执行']
        : /半径|有效点|数值|字段/i.test(msg)
          ? ['把搜索半径改为 0（不限制）', '选择含有效数值的字段，或补足 ≥3 个站点']
          : ['把搜索半径改回 0 后重试', '检查站点坐标系是否一致', '确认字段中不含文本或空值'];
      pushFailure('idw', 'IDW 插值失败', msg, fixes, undefined, performance.now() - startedAt);
    } finally {
      setBusy(false);
    }
  };

  /** 通用等值线：DEM / 栅格走 runContour；矢量逐字段 IDW 铺面后再抽线 */
  const handleContour = async () => {
    const startedAt = performance.now();
    if (!contourLayer) {
      pushFailure(
        'contour',
        '等值线无法生成',
        '当前没有可作为输入的数据源。',
        ['加载带数值字段的矢量图层，或栅格 / DEM 图层后重试'],
        undefined,
        0,
        layerLabel
      );
      return;
    }

    const rawInterval = contourInterval.trim();
    const parsedInterval = rawInterval === '' ? undefined : parseFloat(rawInterval);
    if (parsedInterval !== undefined && (!Number.isFinite(parsedInterval) || parsedInterval <= 0)) {
      pushFailure(
        'contour',
        '等值线无法生成',
        `等值距「${contourInterval}」无效：需要大于 0 的数值。`,
        ['输入大于 0 的等值距', '或留空使用按值域估算的建议值'],
        undefined,
        performance.now() - startedAt,
        contourLayer.name
      );
      return;
    }

    // ---------- DEM：沿用 runContour 的 auto / manual 两种模式 ----------
    if (contourLayer.type === 'dem') {
      if (!contourLayer.demData) {
        pushFailure('contour', '等值线无法生成', '该 DEM 图层缺少高程数据。', [
          '重新加载 DEM 数据',
        ], undefined, performance.now() - startedAt, contourLayer.name);
        return;
      }
      const result = await runContourAsync(
        { kind: 'dem', dem: contourLayer.demData },
        {
          intervalMode: parsedInterval === undefined ? 'auto' : 'manual',
          interval: parsedInterval,
          cardTool: 'contour',
        }
      );
      if (result.features.length === 0) {
        pushFailure(
          'contour',
          '等值线生成失败',
          `等值距 ${result.interval} 下没有生成任何等值线。`,
          [`把等值距调到小于高程跨度（约 ${contourSuggestedInterval ?? '值域的 1/10'}）`, '检查 DEM 是否全为同一高程'],
          `当前高程范围：${contourLayer.demData.stats.min} ~ ${contourLayer.demData.stats.max} m。`,
          performance.now() - startedAt,
          contourLayer.name
        );
        return;
      }
      onAnalysisResult(result.features, `${contourLayer.name}·等值线 (${result.interval}m)`);
      pushCard(
        {
          tool: 'contour',
          title: '通用等值线结果',
          method: `在 DEM 高程面上按${parsedInterval === undefined ? '自动建议' : '手动'}等值距追踪等高线（等值距 ${result.interval} m）。`,
          params: [
            { label: '数据源', value: contourLayer.name },
            { label: '等值距', value: `${result.interval} m` },
            { label: '模式', value: parsedInterval === undefined ? '自动' : '手动' },
          ],
          metrics: [
            { label: '等值线条数', value: String(result.features.length) },
            { label: '顶点数', value: String(result.nodeCountAfter) },
            {
              label: '高程范围',
              value: `${contourLayer.demData.stats.min} – ${contourLayer.demData.stats.max} m`,
            },
          ],
          read: [
            '等高线是 DEM 高程面的切割，线越密表示坡度越陡。',
            '自动等值距按高程跨度约 10 条线估算；改等高距后要素数应随之变化。',
          ],
          next: ['叠加地形底图', '继续做坡度 / 坡向分析', '布局制图导出'],
        },
        performance.now() - startedAt,
        undefined,
        contourLayer.name
      );
      return;
    }

    // ---------- 栅格：runContour grid 路径 ----------
    if (contourLayer.type === 'raster') {
      if (!contourLayer.rasterData) {
        pushFailure('contour', '等值线无法生成', '该栅格图层缺少数值矩阵。', [
          '重新生成栅格，或改用 DEM / 矢量源',
        ], undefined, performance.now() - startedAt, contourLayer.name);
        return;
      }
      const stats = contourLayer.rasterData.stats ?? buildStats(contourLayer.rasterData);
      const interval = parsedInterval ?? suggestContourInterval(stats.max - stats.min);
      if (!Number.isFinite(interval) || interval <= 0) {
        pushFailure(
          'contour',
          '等值线无法生成',
          `栅格值域（${stats.min} ~ ${stats.max}）无法确定有效等值距。`,
          ['检查栅格是否为连续数值（类别栅格不适合画等值线）', '手动输入大于 0 的等值距'],
          undefined,
          performance.now() - startedAt,
          contourLayer.name
        );
        return;
      }
      const result = await runContourAsync(
        { kind: 'grid', grid: contourLayer.rasterData },
        { intervalMode: 'manual', interval, fieldName: 'value', cardTool: 'contour' }
      );
      if (result.features.length === 0) {
        pushFailure(
          'contour',
          '等值线生成失败',
          `等值距 ${interval} 下没有生成任何等值线。`,
          [`把等值距调到小于值域跨度（约 ${suggestContourInterval(stats.max - stats.min)}）`, '确认栅格值域有明显差异'],
          `当前值域：${stats.min.toFixed(3)} ~ ${stats.max.toFixed(3)}。`,
          performance.now() - startedAt,
          contourLayer.name
        );
        return;
      }
      onAnalysisResult(result.features, `${contourLayer.name}·等值线 (${interval})`);
      pushCard(
        {
          tool: 'contour',
          title: '通用等值线结果',
          method: `在数值栅格上按固定等值距 ${interval} 追踪等值线。`,
          params: [
            { label: '数据源', value: contourLayer.name },
            { label: '等值距', value: String(interval) },
          ],
          metrics: [
            { label: '等值线条数', value: String(result.features.length) },
            { label: '顶点数', value: String(result.nodeCountAfter) },
            { label: '值域', value: `${stats.min.toFixed(3)} – ${stats.max.toFixed(3)}` },
            { label: '网格', value: gridSizeOf(contourLayer.rasterData) },
          ],
          read: [
            '等值线是栅格数值面的切割，线越密表示梯度越大。',
            '类别栅格（如土地利用）不适合画等值线，请改用连续数值栅格。',
          ],
          next: ['叠加栅格底图', '按等值线分区统计', '布局制图导出'],
        },
        performance.now() - startedAt,
        undefined,
        contourLayer.name
      );
      return;
    }

    // ---------- 矢量：多字段逐字段 IDW → 等值线 ----------
    if (contourChosenFields.length === 0) {
      pushFailure(
        'contour',
        '等值线无法生成',
        '没有勾选任何数值字段。',
        ['至少勾选 1 个数值字段', '若列表为空，请换一个带数值属性的矢量图层'],
        undefined,
        performance.now() - startedAt,
        contourLayer.name
      );
      return;
    }

    setContourBusy(true);
    try {
      const outcome = await runContourFromVectorFields(contourLayer.features, {
        valueFields: contourChosenFields,
        interval: parsedInterval,
        layerNamePrefix: contourLayer.name,
      });
      for (const item of outcome.results) {
        onAnalysisResult(item.features, item.layerName);
      }

      if (!outcome.ok) {
        pushFailure(
          'contour',
          '等值线生成失败',
          outcome.errors.map((item) => `${item.field}：${item.reason}`).join('；'),
          Array.from(new Set(outcome.errors.flatMap((item) => item.fixes))),
          undefined,
          performance.now() - startedAt,
          contourLayer.name
        );
        return;
      }

      pushCard(
        {
          tool: 'contour',
          title: '通用等值线结果',
          method:
            `${outcome.results.length} 个数值字段逐字段生成：点要素直接作站点，线/面按质心取代表点；` +
            '先按 IDW（幂次 2、搜索半径不限、最近 12 站、像元自动）铺成趋势面，再追踪等值线。',
          params: [
            { label: '数据源', value: contourLayer.name },
            { label: '字段', value: outcome.results.map((item) => item.field).join('、') },
            {
              label: '等值距',
              value: outcome.results.map((item) => `${item.field}: ${item.interval}`).join('；'),
            },
            { label: '输出图层数', value: String(outcome.results.length) },
          ],
          metrics: outcome.results.map((item) => ({
            label: item.field,
            value: `${item.featureCount} 条 / ${item.nodeCount} 顶点`,
            hint: `等值距 ${item.interval} · ${item.stationCount} 站 · ${item.gridWidth}×${item.gridHeight}`,
          })),
          legend: outcome.results.map((item) => ({ color: item.color, label: item.field })),
          read: [
            '每个字段独立成层，图层名带字段名；线色只用于区分字段，不代表统一分级。',
            '等值线是插值趋势面的切割，不等于实测等值线。',
            '线/面图层按质心取值，只表达趋势，不能当作面内真实分布。',
            '站点稀疏或质心间距大时，等值线应视为示意。',
          ],
          warnings: outcome.errors.map((item) => `${item.field}：${item.reason}`),
          next: ['叠加地形底图', '按等值线分区统计', '布局制图与图例'],
        },
        performance.now() - startedAt,
        undefined,
        contourLayer.name
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushFailure(
        'contour',
        '等值线生成失败',
        message,
        ['把等值距调小后重试', '换一个数值字段或补足有效要素', '缩小研究区以降低像元数'],
        undefined,
        performance.now() - startedAt,
        contourLayer.name
      );
    } finally {
      setContourBusy(false);
    }
  };

  const handleMeasure = (type: string) => {
    if (features.length === 0) {
      setResult('请先选择要素');
      return;
    }

    const feature = features[0];
    let measurement = '';

    if (type === 'area') {
      const m = measureArea(feature);
      measurement =
        `面积（投影平面 ${m.projected.epsg}）: ${m.projected.value.toFixed(2)} m² ` +
        `(${(m.projected.value / 1000000).toFixed(4)} km²)；` +
        `测地线对照: ${m.geodesic.value.toFixed(2)} m²`;
    } else if (type === 'length') {
      const m = measureLength(feature);
      measurement =
        `长度（投影平面 ${m.projected.epsg}）: ${m.projected.value.toFixed(2)} m ` +
        `(${(m.projected.value / 1000).toFixed(4)} km)；` +
        `测地线对照: ${m.geodesic.value.toFixed(2)} m`;
    } else if (type === 'centroid') {
      const centroid = getCentroid(feature);
      measurement = `质心: [${centroid.geometry.coordinates.join(', ')}]`;
    } else if (type === 'bbox') {
      const bbox = getBBox(feature);
      measurement = `边界: [${bbox.join(', ')}]`;
    } else if (type === 'simplify') {
      const simplified = simplifyFeature(feature, SIMPLIFY_TOLERANCE_M);
      const originalArea = measureArea(feature).projected.value;
      const simplifiedArea = measureArea(simplified).projected.value;
      measurement = `简化（容差 ${SIMPLIFY_TOLERANCE_M} m）: 面积从 ${originalArea.toFixed(2)} 变为 ${simplifiedArea.toFixed(2)} m²`;
      onAnalysisResult([simplified], '简化结果');
    } else if (type === 'distance') {
      if (features.length >= 2) {
        const dist = calculateDistance(
          features[0] as Feature<Point>,
          features[1] as Feature<Point>
        );
        measurement = `距离: ${dist.toFixed(2)} m (${(dist / 1000).toFixed(4)} km)`;
      } else {
        measurement = '需要至少2个点';
      }
    }

    setResult(measurement);

    // 行为埋点：量算类操作（只发事件，不影响量算结果与返回值）
    const action =
      type === 'area'
        ? 'ANALYSIS_AREA'
        : type === 'length' || type === 'distance'
          ? 'ANALYSIS_LENGTH'
          : type === 'centroid'
            ? 'ANALYSIS_CENTROID'
            : type === 'simplify'
              ? 'ANALYSIS_SIMPLIFY'
              : null;
    if (action) {
      diagnosisBus.emit({
        projectId: 'project-1',
        action,
        target: 'analysis_measure',
        parameters: { measureType: type },
        metadata: { source: 'user' },
      });
    }
  };

  // 「按同样参数重跑」：从历史快照恢复参数到面板，并在下一个渲染周期自动执行
  const [pendingReplay, setPendingReplay] = useState<AnalysisToolKey | null>(null);

  useEffect(() => {
    const tryReplay = () => {
      const id = analysisResultStore.peekReplay();
      if (!id) return;
      const record = analysisResultStore.getById(id);
      if (!record?.paramsSnapshot?.length) return;
      if (!ownedTools.includes(record.tool)) return;
      analysisResultStore.clearReplay(id);
      const snapshotMap: Record<string, string> = {};
      for (const entry of record.paramsSnapshot) snapshotMap[entry.key] = entry.value;

      if (record.tool === 'buffer') {
        if (snapshotMap.distance !== undefined) setBufferDistance(snapshotMap.distance);
        if (snapshotMap.unit) setBufferUnit(snapshotMap.unit as BufferAnalysisParams['unit']);
        if (snapshotMap.side) setBufferSide(snapshotMap.side as 'both' | 'left' | 'right');
        if (snapshotMap.dissolve !== undefined) setBufferDissolve(snapshotMap.dissolve === 'true');
        const adv: Record<string, string> = {};
        for (const spec of BUFFER_PARAM_SPECS) {
          if (spec.advanced && snapshotMap[spec.key] !== undefined) adv[spec.key] = snapshotMap[spec.key];
        }
        setBufferAdvanced((prev) => ({ ...prev, ...adv }));
        if (snapshotMap.cap) setBufferCap(snapshotMap.cap as 'round' | 'square' | 'flat');
        if (snapshotMap.join) setBufferJoin(snapshotMap.join as 'round' | 'bevel' | 'miter');
      } else if (record.tool === 'idw') {
        if (snapshotMap.power !== undefined) setIdwPower(snapshotMap.power);
        if (snapshotMap.searchRadius !== undefined) setIdwRadius(snapshotMap.searchRadius);
        if (snapshotMap.k !== undefined) setIdwK(snapshotMap.k);
        if (snapshotMap.cellSize !== undefined) setIdwCellSize(snapshotMap.cellSize);
        const adv: Record<string, string> = {};
        for (const spec of IDW_PARAM_SPECS) {
          if (spec.advanced && snapshotMap[spec.key] !== undefined) adv[spec.key] = snapshotMap[spec.key];
        }
        setIdwAdvanced((prev) => ({ ...prev, ...adv }));
      } else {
        return;
      }
      setActiveTab(record.toolPage as AnalysisTab);
      setPendingReplay(record.tool);
    };

    tryReplay();
    return analysisResultStore.subscribe(tryReplay);
  }, []);

  useEffect(() => {
    if (!pendingReplay) return;
    const tool = pendingReplay;
    setPendingReplay(null);
    if (tool === 'buffer') handleBuffer();
    else if (tool === 'idw') void handleInterpolation();
    // 参数已在上一轮渲染写入，这里读到的是重跑快照值
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReplay]);

  return (
    <div className="flex flex-col h-full bg-surface text-on-surface" data-guide-anchor="spatial-panel">
      <div className="p-3 border-b border-outline-variant">
        <h2 className="text-sm font-semibold">{scope === 'transform' ? '投影与变换' : '分析工具'}</h2>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-outline-variant overflow-x-auto">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-2 text-xs whitespace-nowrap transition-colors ${
              activeTab === tab.id
                ? 'bg-primary text-primary-foreground'
                : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {activeTab === 'geometry' && (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-on-surface-variant">几何操作</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={handleUnion}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                合并要素
              </button>
              <button
                onClick={() => {
                  const simplified = features.map(f => simplifyFeature(f, SIMPLIFY_TOLERANCE_M));
                  setResult(`简化 ${simplified.length} 个要素`);
                  onAnalysisResult(simplified, '简化结果');
                }}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                要素简化
              </button>
            </div>

            <div className="border-t border-outline-variant pt-3 mt-2 space-y-2">
              <h4 className="text-xs font-semibold text-on-surface-variant">叠加与裁剪（投影平面）</h4>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">参照图层（B）</label>
                <select
                  value={overlayLayerId || overlayLayer?.id || ''}
                  onChange={(e) => setOverlayLayerId(e.target.value)}
                  className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
                >
                  {vectorLayers
                    .filter((l) => l.id !== selectedLayerId)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}（{l.features.length} 要素）
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">容差（米）</label>
                <input
                  type="number"
                  value={overlayTolerance}
                  step="0.01"
                  min="0"
                  onChange={(e) => setOverlayTolerance(e.target.value)}
                  className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
              <p className="text-[11px] text-on-surface-variant">
                输入顺序决定属性归属：A（当前图层）优先，B（参照图层）字段加 b_ 前缀。
              </p>
              <AdvancedParamSection
                toolKey="overlay"
                specs={OVERLAY_PARAM_SPECS}
                values={overlayAdvanced}
                onChange={(key, value) => setOverlayAdvanced((prev) => ({ ...prev, [key]: value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleOverlay('intersect')}
                  className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
                >
                  求交（A ∩ B）
                </button>
                <button
                  onClick={() => handleOverlay('union')}
                  className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
                >
                  并集（A ∪ B）
                </button>
                <button
                  onClick={() => handleOverlay('difference')}
                  className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
                >
                  差集（A − B）
                </button>
                <button
                  onClick={() => handleOverlay('clip')}
                  className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
                >
                  用 B 裁剪 A
                </button>
              </div>
              {!vectorLayers.some((l) => l.id !== selectedLayerId) && (
                <p className="text-xs text-on-surface-variant">需要另一个含要素的图层作为 B。</p>
              )}
            </div>
          </div>
        )}

        {activeTab === 'buffer' && (
          <div className="space-y-4">
            <h3 className="text-xs font-semibold text-on-surface-variant">缓冲区分析</h3>
            <p className="text-xs text-on-surface-variant">
              距离统一按米计算；在分析投影平面内做缓冲（默认 128 段），面积按投影平面统计。
              端点类型、拐角类型、单侧与分段数在下方「自定义设置 / 高级参数」中调整；点 / 面图层只能双侧缓冲。
            </p>

            {/* Presets */}
            <div>
              <label className="text-xs text-on-surface-variant block mb-1">快速预设</label>
              <div className="grid grid-cols-2 gap-1">
                {bufferPresets.map((preset, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleMultiBuffer(preset)}
                    className="p-2 bg-surface-container rounded text-xs hover:bg-surface-container-highest flex items-center gap-2"
                  >
                    <div 
                      className="w-4 h-4 rounded" 
                      style={{ backgroundColor: preset.style.fillColor, opacity: preset.style.fillOpacity }}
                    />
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Settings */}
            <div className="border-t border-outline-variant pt-3">
              <h4 className="text-xs font-semibold text-on-surface-variant mb-2">自定义设置</h4>
              
              {/* Distance */}
              <div className="mb-3">
                <label className="text-xs text-on-surface-variant block mb-1">缓冲距离</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={bufferDistance}
                    onChange={(e) => setBufferDistance(e.target.value)}
                    className="flex-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                    min="0"
                    step="100"
                  />
                  <select
                    value={bufferUnit}
                    onChange={(e) => setBufferUnit(e.target.value as BufferAnalysisParams['unit'])}
                    className="px-2 py-1 bg-surface-container-high rounded text-sm"
                  >
                    <option value="meters">米</option>
                    <option value="kilometers">千米</option>
                    <option value="miles">英里</option>
                    <option value="feet">英尺</option>
                  </select>
                </div>
              </div>

              {/* Side：点/面图层禁用单侧，并给出原因 */}
              <div className="mb-3">
                <label className="text-xs text-on-surface-variant block mb-1">缓冲侧</label>
                <select
                  value={bufferSide}
                  onChange={(e) => setBufferSide(e.target.value as 'both' | 'left' | 'right')}
                  className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
                >
                  <option value="both">两侧 (Both)</option>
                  <option value="left" disabled={!isLineLayer}>
                    左侧 (Left){!isLineLayer ? ' — 仅线要素可用' : ''}
                  </option>
                  <option value="right" disabled={!isLineLayer}>
                    右侧 (Right){!isLineLayer ? ' — 仅线要素可用' : ''}
                  </option>
                </select>
                {!isLineLayer && (
                  <p className="text-[11px] text-on-surface-variant mt-1">
                    当前图层没有线要素：点 / 面只能双侧缓冲，单侧选项已禁用。
                  </p>
                )}
              </div>

              {/* Dissolve */}
              <div className="mb-3">
                <label className="flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bufferDissolve}
                    onChange={(e) => setBufferDissolve(e.target.checked)}
                    className="w-4 h-4 rounded bg-surface-container-high"
                  />
                  融合 (Dissolve) - 合并重叠区域
                </label>
              </div>

              <AdvancedParamSection
                toolKey="buffer"
                specs={BUFFER_PARAM_SPECS}
                values={bufferAdvanced}
                onChange={updateBufferAdvanced}
                disabledReasons={bufferAdvancedDisabled}
              />
            </div>

            {/* Style Settings */}
            <div className="border-t border-outline-variant pt-3">
              <h4 className="text-xs font-semibold text-on-surface-variant mb-2">样式设置</h4>
              
              <div className="mb-3 grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-on-surface-variant block mb-1">填充颜色</label>
                  <div className="flex gap-2 items-center">
                    <input
                      type="color"
                      value={bufferFillColor}
                      onChange={(e) => setBufferFillColor(e.target.value)}
                      className="w-8 h-8 rounded cursor-pointer"
                    />
                    <input
                      type="text"
                      value={bufferFillColor}
                      onChange={(e) => setBufferFillColor(e.target.value)}
                      className="flex-1 px-2 py-1 bg-surface-container-high rounded text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs text-on-surface-variant block mb-1">填充不透明度</label>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={bufferFillOpacity}
                    onChange={(e) => setBufferFillOpacity(parseFloat(e.target.value))}
                    className="w-full"
                  />
                  <span className="text-xs text-on-surface-variant">{(bufferFillOpacity * 100).toFixed(0)}%</span>
                </div>
              </div>

              <div className="mb-3 grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-on-surface-variant block mb-1">边框颜色</label>
                  <div className="flex gap-2 items-center">
                    <input
                      type="color"
                      value={bufferLineColor}
                      onChange={(e) => setBufferLineColor(e.target.value)}
                      className="w-8 h-8 rounded cursor-pointer"
                    />
                    <input
                      type="text"
                      value={bufferLineColor}
                      onChange={(e) => setBufferLineColor(e.target.value)}
                      className="flex-1 px-2 py-1 bg-surface-container-high rounded text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs text-on-surface-variant block mb-1">边框宽度</label>
                  <input
                    type="number"
                    value={bufferLineWeight}
                    onChange={(e) => setBufferLineWeight(parseInt(e.target.value) || 1)}
                    className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
                    min="1"
                    max="10"
                  />
                </div>
              </div>

              <div className="mb-3">
                <label className="text-xs text-on-surface-variant block mb-1">边框样式</label>
                <select
                  value={bufferDashArray}
                  onChange={(e) => setBufferDashArray(e.target.value)}
                  className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
                >
                  <option value="">实线 (Solid)</option>
                  <option value="5,5">虚线 (Dashed 5,5)</option>
                  <option value="10,5">点划线 (Dash-Dot)</option>
                  <option value="3,3">短虚线 (Dotted)</option>
                </select>
              </div>

              {/* Preview */}
              <div className="mt-3 p-2 bg-surface-container-high rounded">
                <label className="text-xs text-on-surface-variant block mb-1">预览</label>
                <div className="flex items-center justify-center h-16">
                  <div 
                    className="w-24 h-24 rounded-full border-4"
                    style={{
                      backgroundColor: bufferFillColor,
                      opacity: bufferFillOpacity,
                      borderColor: bufferLineColor,
                      borderWidth: bufferLineWeight,
                      borderStyle: bufferDashArray ? 'dashed' : 'solid',
                    }}
                  />
                </div>
              </div>
            </div>

            <button
              onClick={handleBuffer}
              className="w-full py-2 bg-primary text-primary-foreground rounded text-sm hover:bg-primary/90 font-medium"
            >
              创建自定义缓冲区
            </button>
          </div>
        )}

        {activeTab === 'transform' && (
          <div className="space-y-3">
            <div className="bg-surface-container-high/50 p-2 rounded space-y-2">
              <h3 className="text-xs font-semibold text-on-surface-variant">坐标系重投影</h3>
              <div className="text-xs text-on-surface-variant leading-relaxed">
                <div>源坐标系：<span className="text-on-surface">{selectedLayer ? describeCrs(layerCrs(selectedLayer)) : '未选择图层'}</span></div>
                <div>识别来源：{selectedLayer?.crsSource ?? 'default（导入时未读到定义，按范围兜底为 4326）'}</div>
                {selectedLayer?.crsWarning && (
                  <div className="mt-1 text-amber-300">{selectedLayer.crsWarning}</div>
                )}
                {selectedLayer?.sourceCrs && selectedLayer.sourceCrs !== layerCrs(selectedLayer) && (
                  <div className="mt-1">导入前坐标系：{selectedLayer.sourceCrs}（导入时已转换）</div>
                )}
                {selectedLayer && (selectedLayer.rasterData || selectedLayer.demData) && (
                  <div className="mt-1">
                    栅格 {selectedLayer.rasterData?.width ?? selectedLayer.demData?.width}×
                    {selectedLayer.rasterData?.height ?? selectedLayer.demData?.height}，
                    像元 {Math.abs(selectedLayer.rasterData?.cellSize.x ?? selectedLayer.demData?.cellSize.x ?? 0).toPrecision(4)}×
                    {Math.abs(selectedLayer.rasterData?.cellSize.y ?? selectedLayer.demData?.cellSize.y ?? 0).toPrecision(4)}（度）
                  </div>
                )}
              </div>

              <label className="text-xs text-on-surface-variant block">常用坐标系</label>
              <select
                value={reprojTarget}
                onChange={(e) => setReprojTarget(e.target.value)}
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
              >
                <option value="">按范围自动选择 / 手动输入</option>
                {listCommonCrs().map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.items.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} · {item.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>

              <label className="text-xs text-on-surface-variant block mt-1">目标 EPSG</label>
              <input
                id="reproj-target"
                type="text"
                value={reprojTarget}
                onChange={(e) => setReprojTarget(e.target.value)}
                placeholder={features.length ? analysisCrsForBbox(bboxOfFeatures(features)).epsg : '4549'}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
              />

              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="text-xs text-on-surface-variant block">边界加密步长（矢量，0=不加密）</label>
                  <input
                    id="reproj-densify"
                    type="number"
                    min="0"
                    step="0.01"
                    value={reprojDensify}
                    onChange={(e) => setReprojDensify(e.target.value)}
                    className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                  />
                </div>
                <div className="flex-1">
                  <label className="text-xs text-on-surface-variant block">栅格重采样</label>
                  <select
                    id="reproj-method"
                    value={reprojMethod}
                    onChange={(e) => setReprojMethod(e.target.value as 'nearest' | 'average' | 'bilinear')}
                    className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                  >
                    <option value="nearest">最近邻</option>
                    <option value="bilinear">双线性</option>
                    <option value="average">块均值</option>
                  </select>
                </div>
              </div>

              {(() => {
                if (!selectedLayer || !reprojTarget.trim()) return null;
                try {
                  const hint = crossZoneWarning(layerCrs(selectedLayer), reprojTarget.trim());
                  return hint ? (
                    <p className="text-xs text-amber-300 leading-relaxed">
                      <ThemedIcon name="warning" emoji="⚠️" size={12} className="inline-block align-[-1px] mr-1" />
                      {hint}
                    </p>
                  ) : null;
                } catch {
                  return <p className="text-xs text-amber-300">目标 EPSG 无效或在支持范围外。</p>;
                }
              })()}

              <button
                onClick={handleReproject}
                disabled={busy}
                className="w-full py-2 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90 disabled:opacity-50"
              >
                {busy ? '处理中…' : '执行重投影并产出结果'}
              </button>
              <p className="text-xs text-on-surface-variant">
                矢量产出目标坐标系下的新图层（原图层不变）；栅格产出新的内存 RasterGrid，并给出像元尺寸与有效像元配额。
              </p>
            </div>

            {analyzeGate.ok ? (
              <>
            <h3 className="text-xs font-semibold text-on-surface-variant">几何变换</h3>
            
            <div className="bg-surface-container-high/50 p-2 rounded">
              <label className="text-xs text-on-surface-variant">旋转角度 (度)</label>
              <input
                id="rotate-angle"
                type="number"
                defaultValue="45"
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
              />
              <button
                onClick={() => handleTransform('rotate')}
                className="w-full mt-2 py-1 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90"
              >
                旋转
              </button>
            </div>

            <div className="bg-surface-container-high/50 p-2 rounded">
              <label className="text-xs text-on-surface-variant">缩放比例</label>
              <div className="flex gap-2 mt-1">
                <input
                  id="scale-x"
                  type="number"
                  defaultValue="1"
                  step="0.1"
                  className="flex-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
                <input
                  id="scale-y"
                  type="number"
                  defaultValue="1"
                  step="0.1"
                  className="flex-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
              <button
                onClick={() => handleTransform('scale')}
                className="w-full mt-2 py-1 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90"
              >
                缩放
              </button>
            </div>

            <div className="bg-surface-container-high/50 p-2 rounded">
              <label className="text-xs text-on-surface-variant">平移量 (经纬度)</label>
              <div className="flex gap-2 mt-1">
                <input
                  id="translate-x"
                  type="number"
                  defaultValue="0.01"
                  step="0.001"
                  className="flex-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
                <input
                  id="translate-y"
                  type="number"
                  defaultValue="0.01"
                  step="0.001"
                  className="flex-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
              <button
                onClick={() => handleTransform('translate')}
                className="w-full mt-2 py-1 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90"
              >
                平移
              </button>
            </div>

            <div className="mt-3 pt-3 border-t border-outline-variant">
              <h3 className="text-xs font-semibold text-on-surface-variant">投影校验（只校验，不产出图层）</h3>
              <p className="text-xs text-on-surface-variant mt-1">
                只核对当前 4326 范围换算到目标投影后的宽高；需要真正产出图层请用上面的「坐标系重投影」。
              </p>
              <label className="text-xs text-on-surface-variant block mt-2">目标 EPSG</label>
              <input
                id="check-epsg"
                type="text"
                value={checkEpsg}
                onChange={(e) => setCheckEpsg(e.target.value)}
                placeholder={features.length ? analysisCrsForBbox(bboxOfFeatures(features)).epsg : '4545'}
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
              />
              <button
                onClick={handleProjectCheck}
                className="w-full mt-2 py-1 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90"
              >
                校验范围
              </button>
            </div>
              </>
            ) : (
              <div className="text-xs text-amber-300 bg-surface-container-high/50 p-2 rounded leading-relaxed">
                当前图层存储为 {layerCrs(selectedLayer as Layer)}，几何变换与按经纬度实现的校验不可用。
                请先用上方重投影转回 EPSG:4326（或转入目标坐标系后在新图层上继续）。
              </div>
            )}
          </div>
        )}

        {activeTab === 'interpolation' && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-on-surface-variant">空间插值</h3>
            
            <div>
              <label className="text-xs text-on-surface-variant">插值方法</label>
              <select
                id="interp-method"
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                defaultValue="idw"
              >
                <option value="idw">反距离加权 (IDW)</option>
                <option value="tin">不规则三角网 (TIN)</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-on-surface-variant">数值字段（IDW / TIN）</label>
              <select
                id="interp-field"
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                value={effectiveField}
                onChange={(e) => setValueField(e.target.value)}
              >
                <option value="">自动识别（value / z / precip_mm）</option>
                {numericFields.map(field => (
                  <option key={field} value={field}>
                    {field}
                  </option>
                ))}
              </select>
              {numericFields.length === 0 ? (
                <p className="text-xs text-amber-700 mt-1">
                  当前图层没有可识别的数值字段：TIN 只能生成三角网拓扑，不能读值。
                </p>
              ) : (
                <p className="text-xs text-on-surface-variant mt-1">
                  {pointCount} 个点 · 平均最近间距 {spacingKm !== null ? `${spacingKm.toFixed(1)} km` : '—'} ·
                  单位 {valueUnit}
                  {effectiveField ? '' : '（自动识别）'}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs text-on-surface-variant">像元大小（米，IDW，留空=按范围自动）</label>
              <input
                id="interp-cellsize"
                type="number"
                value={idwCellSize}
                onChange={(e) => setIdwCellSize(e.target.value)}
                step="50"
                min="1"
                placeholder="自动"
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-on-surface-variant">幂次</label>
                <input
                  id="interp-power"
                  type="number"
                  value={idwPower}
                  onChange={(e) => setIdwPower(e.target.value)}
                  step="0.5"
                  min="0.1"
                  className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-on-surface-variant">搜索半径 m</label>
                <input
                  type="number"
                  value={idwRadius}
                  onChange={(e) => setIdwRadius(e.target.value)}
                  step="500"
                  min="0"
                  className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-on-surface-variant">最近 k 点</label>
                <input
                  type="number"
                  value={idwK}
                  onChange={(e) => setIdwK(e.target.value)}
                  step="1"
                  min="0"
                  className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
            </div>
            <p className="text-xs text-on-surface-variant">
              半径填 0 表示不限制；k 填 0 表示使用全部站点。结果输出为栅格图层并给出留一法 RMSE/MAE/R²。
            </p>

            <AdvancedParamSection
              toolKey="idw"
              specs={IDW_PARAM_SPECS}
              values={idwAdvanced}
              onChange={(key, value) => setIdwAdvanced((prev) => ({ ...prev, [key]: value }))}
            />

            <button
              onClick={handleInterpolation}
              disabled={busy}
              className="w-full py-2 bg-primary text-primary-foreground rounded text-sm hover:bg-primary/90 disabled:opacity-60"
            >
              {busy ? '插值计算中…' : '执行插值'}
            </button>
          </div>
        )}

        {activeTab === 'contour' && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-on-surface-variant">通用等值线</h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              对带数值字段的矢量图层（点 / 线 / 面）或栅格、DEM 按固定等值距抽线；
              矢量字段先按 IDW 铺成趋势面，每个字段独立成层、图层名带字段名。
            </p>

            <div>
              <label className="text-xs text-on-surface-variant">数据源</label>
              <select
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                value={contourLayer?.id ?? ''}
                onChange={(e) => setContourLayerId(e.target.value)}
              >
                {contourSources.length === 0 && <option value="">没有可用图层</option>}
                {contourSources.map((layer) => (
                  <option key={layer.id} value={layer.id}>
                    {layer.name}（{layer.type === 'dem' ? 'DEM' : layer.type === 'raster' ? '栅格' : '矢量'}）
                  </option>
                ))}
              </select>
              {contourSources.length === 0 && (
                <p className="text-xs text-amber-700 mt-1">
                  先加载带数值字段的矢量图层，或连续数值栅格 / DEM。
                </p>
              )}
            </div>

            {contourIsVector && contourLayer && (
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs text-on-surface-variant">数值字段（可多选）</label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      onClick={() => setContourFieldSel(contourFieldOptions)}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="text-xs text-on-surface-variant hover:underline"
                      onClick={() => setContourFieldSel([])}
                    >
                      清空
                    </button>
                  </div>
                </div>
                <div className="mt-1 space-y-1">
                  {contourFieldOptions.map((field) => (
                    <label key={field} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={contourFieldSel.includes(field)}
                        onChange={(e) =>
                          setContourFieldSel((prev) =>
                            e.target.checked ? [...prev, field] : prev.filter((item) => item !== field)
                          )
                        }
                      />
                      <span>{field}</span>
                    </label>
                  ))}
                </div>
                {contourFieldOptions.length === 0 && (
                  <p className="text-xs text-amber-700 mt-1">该图层没有可识别的数值字段。</p>
                )}
                {contourChosenFields.length > 1 && (
                  <p className="text-xs text-on-surface-variant mt-1">
                    将逐字段生成 {contourChosenFields.length} 个线图层；字段越多，计算越久。
                  </p>
                )}
              </div>
            )}

            {contourRange && (
              <p className="text-xs text-on-surface-variant">
                当前源值域：{Number(contourRange.min.toFixed(4))} – {Number(contourRange.max.toFixed(4))}
              </p>
            )}

            <div>
              <label className="text-xs text-on-surface-variant">
                等值距{contourLayer?.type === 'dem' ? '（留空 = 自动）' : ''}
              </label>
              <input
                type="number"
                value={contourInterval}
                onChange={(e) => setContourInterval(e.target.value)}
                step="any"
                min="0"
                placeholder={contourSuggestedInterval !== null ? `建议 ${contourSuggestedInterval}` : '按值域自动'}
                className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
              />
              <p className="text-xs text-on-surface-variant mt-1">
                默认按值域约 10 条线取整（1/2/5×10ⁿ）；矢量路径固定使用 IDW 幂次 2、半径不限、最近 12 站、像元自动。
              </p>
            </div>

            <button
              onClick={handleContour}
              disabled={contourBusy || busy}
              className="w-full py-2 bg-primary text-primary-foreground rounded text-sm hover:bg-primary/90 disabled:opacity-60"
            >
              {contourBusy ? '等值线计算中…' : '生成等值线'}
            </button>
          </div>
        )}

        {activeTab === 'raster' && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-on-surface-variant">栅格运算（已统一归属「栅格分析」面板）</h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              为避免同一能力出现两个入口，重分类 / 分级 / 加权叠加 / 掩膜 / 裁剪 / 重采样
              已全部收敛到右侧「栅格分析」面板。这里只保留说明与跳转，不再重复提供按钮。
            </p>
            <button
              type="button"
              onClick={() => onOpenGuide?.('spatial-analysis')}
              className="w-full p-2 bg-primary-container text-primary rounded text-xs hover:opacity-90"
            >
              查看栅格运算使用指南
            </button>
          </div>
        )}

        {activeTab === 'measure' && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-on-surface-variant">量算工具</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => handleMeasure('area')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                面积
              </button>
              <button
                onClick={() => handleMeasure('length')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                长度
              </button>
              <button
                onClick={() => handleMeasure('distance')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                点间距离
              </button>
              <button
                onClick={() => handleMeasure('centroid')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                质心
              </button>
              <button
                onClick={() => handleMeasure('bbox')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                边界框
              </button>
              <button
                onClick={() => handleMeasure('simplify')}
                className="p-2 bg-surface-container-high rounded text-xs hover:bg-surface-container-highest"
              >
                简化
              </button>
            </div>
          </div>
        )}

        {activeTab === 'georef' && (
          <GeorefPanel
            layers={layers}
            selectedLayerId={selectedLayerId}
            onApply={onAnalysisResult}
            onRequestMapPick={onRequestMapPick}
            onSuccessCard={(model, ms) => pushCard(model, ms)}
            onFailureCard={(reason, fixes, detail) => pushFailure('georef', '配准失败', reason, fixes, detail)}
            onOpenGuide={onOpenGuide}
          />
        )}

        {/* 灾害评估已是并列的一级入口（RightPanel: disaster），不再作为本面板页签 */}
        {/* 任务链入口已移到顶部菜单栏，不再作为本面板页签 */}

        {/* 结果卡 / 失败卡：按工具 key 隔离，当前页签只显示属于它的工具 */}
        {(toolsOfTab(activeTab)).map((tool) => (
          <AnalysisCardSlot
            key={tool}
            slot={cardSlots[tool]}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        ))}

        {result && !(toolsOfTab(activeTab)).some((tool) => !!cardSlots[tool]) && (
          <div className="mt-4 p-2 bg-surface-container rounded text-xs">
            <span className="text-on-surface-variant">结果:</span> {result}
          </div>
        )}
      </div>
    </div>
  );
}
