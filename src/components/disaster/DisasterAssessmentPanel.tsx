import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hydroManager } from '../../utils/hydro/hydroManager';
import { elevationRange } from '../../utils/hydro/hydroCore';
import { meanCellAreaM2 } from '../../utils/hydro/hydroArea';
import { gridFromTypedArray } from '../../utils/raster/rasterGrid';
import { normalizeToScale } from '../../utils/raster/rasterReclass';
import { renderGridToImage, PRESETS } from '../../utils/raster/rasterRender';
import { slopeRasterFromGrid } from '../../utils/plantFactors';
import {
  curvatureRasterFromGrid,
  reliefRasterFromGrid,
  roughnessRasterFromGrid,
} from '../../utils/terrain/terrainFactors';
import { distanceToMask } from '../../utils/raster/distanceTransform';
import {
  disasterPointDensity,
  landslideSusceptibility,
  lithologyVulnerability,
  rainfallGridFromStations,
  susceptibilitySummary,
  type SusceptibilityFactor,
  type SusceptibilitySummary,
} from '../../utils/disaster/landslide';
import {
  alignLanduse as alignLanduseToGrid,
  buildFloodSummary,
  classifyDepth,
  DEFAULT_VULNERABILITY,
  depthClassCategories,
  landuseImpact,
  RISK_COLORS,
  riskCategories,
  VULNERABILITY_SOURCE,
  vectorExposureStats,
  zoneFloodRisk,
  type DepthClassMethod,
  type DepthClassifyResult,
  type LanduseImpactResult,
  type RiskZoningResult,
  type VectorExposureResult,
} from '../../utils/disaster/floodRisk';
import { inundationPolygonize } from '../../utils/disaster/inundationPolygon';
import { useToolCards } from '../../analysis/useToolCards';
import { AnalysisCardSlot } from '../analysis/AnalysisCardSlot';
import type { AnalysisToolKey } from '../../analysis/analysisGuides';
import { getChainTemplate } from '../../chain/chains';
import { specDefault } from '../../chain/types';
import type { Layer } from '../../types';
import type { RasterCategory, RasterGrid } from '../../types/raster';

/** 洪水链工具 key（结果卡/历史共用） */
export const FLOOD_TOOL_KEYS: AnalysisToolKey[] = [
  'flood-hydrology',
  'flood-hand',
  'flood-inundation',
  'flood-depth-class',
  'flood-risk-zoning',
];

/** 从洪水链模板读取某步骤参数的默认值（与 chains.ts 单一来源） */
function floodChainDefault(stepId: string, key: string, fallback: string): string {
  const step = getChainTemplate('flood-risk')?.steps.find((s) => s.id === stepId);
  const spec = step?.params.find((p) => p.key === key);
  return spec ? specDefault(spec) : fallback;
}

export interface DisasterDemLayerInfo {
  id: string;
  name: string;
  cols: number;
  rows: number;
}

export type AddFloodRaster = (
  name: string,
  dataUrl: string,
  bbox: [number, number, number, number],
  raster?: RasterGrid,
  categories?: RasterCategory[],
  rasterKind?: 'continuous' | 'categorical'
) => void;

interface DisasterAssessmentPanelProps {
  layers: Layer[];
  demLayers: DisasterDemLayerInfo[];
  loadedDemLayerId: string | null;
  onLoadDem?: (layerId: string) => void;
  onAddRasterResult?: AddFloodRaster;
  onZoomToBbox?: (bbox: [number, number, number, number]) => void;
  onOpenGuide?: (chapterId: string) => void;
}

type SubTab = 'flood' | 'geo' | 'slide';
type FloodStepId = 'prepare' | 'hydro' | 'hand' | 'inundation' | 'depth' | 'risk' | 'summary';
type StepState = 'idle' | 'ready' | 'running' | 'done' | 'failed';

const FLOOD_STEPS: Array<{ id: FloodStepId; title: string; desc: string; key?: AnalysisToolKey }> = [
  { id: 'prepare', title: '数据准备', desc: '选择 DEM、设定河网阈值并核对 CRS / 分辨率' },
  { id: 'hydro', title: '水文预处理', desc: '填洼 → 流向 → 汇流 → 河网，支持复用', key: 'flood-hydrology' },
  { id: 'hand', title: 'HAND 计算', desc: '距最近河道的高差，淹没判定的相对高程', key: 'flood-hand' },
  { id: 'inundation', title: '淹没模拟', desc: '给定水位，算范围 / 深度 / 面积 / 体积', key: 'flood-inundation' },
  { id: 'depth', title: '深度分级', desc: '等间距 / Jenks / 分位数分级与面积占比', key: 'flood-depth-class' },
  { id: 'risk', title: '风险区划', desc: '深度危险度 × 土地利用易损性', key: 'flood-risk-zoning' },
  { id: 'summary', title: '结果汇总', desc: '把关键指标转成可读的评估结论' },
];

const STEP_OF_TOOL: Partial<Record<AnalysisToolKey, FloodStepId>> = {
  'flood-hydrology': 'hydro',
  'flood-hand': 'hand',
  'flood-inundation': 'inundation',
  'flood-depth-class': 'depth',
  'flood-risk-zoning': 'risk',
};

/**
 * 模块级结果缓存：面板随页签切换会卸载重建，
 * 这里按 DEM 代数（generation）缓存分级/风险/汇总结果，切页签回来仍能恢复；
 * DEM 一旦更换，代数变化即自动作废。
 */
const floodResultCache: {
  generation: number;
  depthClass: DepthClassifyResult | null;
  risk: RiskZoningResult | null;
  impact: LanduseImpactResult | null;
  summaryLines: string[];
} = { generation: -1, depthClass: null, risk: null, impact: null, summaryLines: [] };

const STATE_TEXT: Record<StepState, string> = {
  idle: '待执行',
  ready: '就绪（可复用）',
  running: '执行中…',
  done: '已完成',
  failed: '失败',
};

const STATE_CLASS: Record<StepState, string> = {
  idle: 'bg-surface-container-high text-on-surface-variant',
  ready: 'bg-primary-container text-primary',
  running: 'bg-primary-container text-primary',
  done: 'bg-success text-white',
  failed: 'bg-error text-white',
};

function fmtKm2(v: number): string {
  return `${v.toFixed(3)} km²`;
}

function fmtPct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

/** 从水文网格构建类别栅格图层并渲染 */
function categoricalLayer(
  grid: { cols: number; rows: number; bbox: [number, number, number, number] },
  data: ArrayLike<number>,
  format: string,
  name: string,
  colorOf: (v: number) => string | null
): { dataUrl: string; raster: RasterGrid } | null {
  const raster = gridFromTypedArray(data, {
    width: grid.cols,
    height: grid.rows,
    bbox: grid.bbox,
    noDataValue: 0,
    format,
    name,
  });
  const dataUrl = renderGridToImage(raster, { colorFn: (v) => (v > 0 ? colorOf(v) : null) });
  if (!dataUrl) return null;
  return { dataUrl, raster };
}

/** 易发性因子（默认权重可在面板内修改） */
type SusFactorId =
  | 'slope'
  | 'relief'
  | 'curvature'
  | 'roughness'
  | 'distance'
  | 'lithology'
  | 'rainfall'
  | 'density';

const SUS_FACTORS: Array<{ id: SusFactorId; label: string; weight: string; hint: string }> = [
  { id: 'slope', label: '坡度', weight: '0.3', hint: '越陡越易失稳' },
  { id: 'relief', label: '起伏度', weight: '0.2', hint: '3×3 窗口高差' },
  { id: 'curvature', label: '剖面曲率（绝对值）', weight: '0.1', hint: '凹坡与凸坡都加分' },
  { id: 'roughness', label: '地表粗糙度', weight: '0.15', hint: '地形破碎程度' },
  { id: 'distance', label: '距河道距离（反向）', weight: '0.15', hint: '需先跑水文预处理' },
  { id: 'lithology', label: '岩性 / 土壤类型', weight: '0.1', hint: '需选择分类栅格' },
  { id: 'rainfall', label: '降雨（站点 IDW）', weight: '0.15', hint: '需站点图层与数值字段' },
  { id: 'density', label: '灾害点密度', weight: '0.15', hint: '需历史灾害点图层' },
];

const SUS_LEVEL_NAMES = ['极低', '低', '中', '高', '极高'];
const SUS_LEVEL_COLORS = ['#1a7f37', '#72c04a', '#f2d33c', '#ef8a2c', '#d64545'];

function susceptibilityCategories(): RasterCategory[] {
  return SUS_LEVEL_NAMES.map((name, i) => ({ code: i + 1, name, color: SUS_LEVEL_COLORS[i]! }));
}

/** 取绝对值（曲率双向影响） */
function absGrid(grid: RasterGrid, name: string): RasterGrid {
  const data = new Float32Array(grid.data.length);
  for (let i = 0; i < data.length; i++) {
    const v = grid.data[i] as number;
    data[i] = Number.isFinite(v) ? Math.abs(v) : Number.NaN;
  }
  return { ...grid, data, noDataValue: Number.NaN, name };
}

/** 反向标准化：原分值越高 → 输出越低（用于「距离越近越易发」） */
function invertScale(grid: RasterGrid, min = 1, max = 5): RasterGrid {
  const data = new Float32Array(grid.data.length);
  for (let i = 0; i < data.length; i++) {
    const v = grid.data[i] as number;
    data[i] = Number.isFinite(v) ? min + max - v : Number.NaN;
  }
  return { ...grid, data, noDataValue: Number.NaN, name: `${grid.name ?? '因子'}（反向）` };
}

export function DisasterAssessmentPanel({
  layers,
  demLayers,
  loadedDemLayerId,
  onLoadDem,
  onAddRasterResult,
  onZoomToBbox,
  onOpenGuide,
}: DisasterAssessmentPanelProps) {
  const mgr = hydroManager;
  const [, setTick] = useState(0);
  useEffect(() => mgr.subscribe(() => setTick((t) => t + 1)), [mgr]);

  const [subTab, setSubTab] = useState<SubTab>('flood');
  const [openStep, setOpenStep] = useState<FloodStepId>('prepare');
  const [statuses, setStatuses] = useState<Record<FloodStepId, StepState>>({
    prepare: 'idle',
    hydro: 'idle',
    hand: 'idle',
    inundation: 'idle',
    depth: 'idle',
    risk: 'idle',
    summary: 'idle',
  });
  const [stepError, setStepError] = useState<Partial<Record<FloodStepId, string>>>({});

  // 洪水链参数与任务链定义同源：默认值直接取自 chains.ts 的 StepParamSpec
  const [threshold, setThreshold] = useState(() => floodChainDefault('hydrology', 'threshold', '1000'));
  const [waterMode, setWaterMode] = useState<'depth' | 'wse' | 'profile'>('depth');
  const [channelDepth, setChannelDepth] = useState(() => floodChainDefault('inundation', 'd0', '2'));
  const [wseValue, setWseValue] = useState('');
  const [upstreamDepth, setUpstreamDepth] = useState('0.5');
  const [downstreamDepth, setDownstreamDepth] = useState('3');
  const [connectivity, setConnectivity] = useState(true);
  const [depthMethod, setDepthMethod] = useState<DepthClassMethod>(
    () => floodChainDefault('depth-class', 'method', 'equal') as DepthClassMethod
  );
  const [depthLevels, setDepthLevels] = useState(() => floodChainDefault('depth-class', 'levels', '4'));
  const [landuseId, setLanduseId] = useState('');
  const [vulnerability, setVulnerability] = useState<Record<number, number>>({ ...DEFAULT_VULNERABILITY });

  // 地灾 / 滑坡易发性
  const [susOn, setSusOn] = useState<Record<SusFactorId, boolean>>({
    slope: true,
    relief: true,
    curvature: true,
    roughness: true,
    distance: true,
    lithology: false,
    rainfall: false,
    density: false,
  });
  const [susWeights, setSusWeights] = useState<Record<SusFactorId, string>>(() =>
    SUS_FACTORS.reduce(
      (acc, f) => ({ ...acc, [f.id]: f.weight }),
      {} as Record<SusFactorId, string>
    )
  );
  const [susLithoId, setSusLithoId] = useState('');
  const [susRainId, setSusRainId] = useState('');
  const [susRainField, setSusRainField] = useState('');
  const [susDensityId, setSusDensityId] = useState('');
  const [susSummary, setSusSummary] = useState<SusceptibilitySummary | null>(null);
  const [susMeta, setSusMeta] = useState<{
    labels: string[];
    weights: number[];
    normalized: boolean;
  } | null>(null);
  const [susMsg, setSusMsg] = useState('');

  // 受淹承灾体统计 / 淹没面导出
  const [exposureLayerId, setExposureLayerId] = useState('');
  const [exposure, setExposure] = useState<VectorExposureResult | null>(null);
  const [exposureMsg, setExposureMsg] = useState('');

  const [hydroTimings, setHydroTimings] = useState<Array<{ label: string; ms: number; reused: boolean }>>([]);
  const [hydroMs, setHydroMs] = useState(0);
  const [handMs, setHandMs] = useState(0);
  const [inundationMs, setInundationMs] = useState(0);
  const [depthMs, setDepthMs] = useState(0);
  const [riskMs, setRiskMs] = useState(0);

  const cached = floodResultCache.generation === mgr.generation ? floodResultCache : null;
  const [depthClass, setDepthClass] = useState<DepthClassifyResult | null>(cached?.depthClass ?? null);
  const [risk, setRisk] = useState<RiskZoningResult | null>(cached?.risk ?? null);
  const [impact, setImpact] = useState<LanduseImpactResult | null>(cached?.impact ?? null);
  const [summaryLines, setSummaryLines] = useState<string[]>(cached?.summaryLines ?? []);
  const [summaryMs, setSummaryMs] = useState(0);
  const bboxRef = useRef<Partial<Record<AnalysisToolKey, [number, number, number, number]>>>({});
  const busyRef = useRef(false);

  const { slots, pushCard, pushFailure, updateSlot } = useToolCards(FLOOD_TOOL_KEYS, {
    onRestore: (record) => {
      const step = STEP_OF_TOOL[record.tool];
      if (step) {
        setSubTab('flood');
        setOpenStep(step);
      }
    },
  });

  const grid = mgr.grid;
  const demInfo = useMemo(() => (grid ? mgr.demStats() : []), [grid, mgr]);
  const elevation = useMemo(() => (grid ? elevationRange(grid) : null), [grid]);
  const meanCellArea = useMemo(() => (grid ? meanCellAreaM2(grid) : 0), [grid]);

  const landuseLayers = useMemo(
    () => layers.filter((l) => l.type === 'raster' && !!l.rasterData && l.rasterKind === 'categorical'),
    [layers]
  );
  const landuseLayer = landuseLayers.find((l) => l.id === landuseId) ?? landuseLayers[0] ?? null;
  const lithologyLayer = landuseLayers.find((l) => l.id === susLithoId) ?? landuseLayers[0] ?? null;
  const vectorLayers = useMemo(
    () => layers.filter((l) => l.type === 'vector' && (l.features?.length ?? 0) > 0),
    [layers]
  );
  const pointVectorLayers = useMemo(
    () => vectorLayers.filter((l) => l.features.some((f) => f.geometry?.type === 'Point')),
    [vectorLayers]
  );
  const rainLayer = pointVectorLayers.find((l) => l.id === susRainId) ?? pointVectorLayers[0] ?? null;
  const densityLayer =
    pointVectorLayers.find((l) => l.id === susDensityId) ?? pointVectorLayers[0] ?? null;

  const streamBaseElev = useMemo(() => {
    if (!mgr.drainElev || !mgr.stream || !grid) return null;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < mgr.stream.length; i++) {
      if (!mgr.stream[i]) continue;
      const v = mgr.drainElev[i];
      if (!Number.isFinite(v)) continue;
      sum += v;
      count++;
    }
    return count > 0 ? sum / count : null;
  }, [grid, mgr, mgr.drainElev, mgr.stream]);

  /** 同步「就绪」状态（基于 manager 缓存） */
  useEffect(() => {
    setStatuses((prev) => {
      const next = { ...prev };
      const map: Array<[FloodStepId, boolean]> = [
        ['hydro', mgr.hasResult('stream')],
        ['hand', mgr.hasResult('hand')],
        ['inundation', mgr.hasResult('inundation')],
        ['depth', !!depthClass],
        ['risk', !!risk],
        ['summary', summaryLines.length > 0],
      ];
      for (const [step, ready] of map) {
        if (next[step] === 'running' || next[step] === 'failed') continue;
        next[step] = ready ? 'done' : 'idle';
      }
      if (grid && next.prepare !== 'running') next.prepare = 'done';
      return next;
    });
  }, [grid, depthClass, risk, summaryLines.length, mgr, mgr.stream, mgr.hand, mgr.floodMask]);

  const mark = (step: FloodStepId, state: StepState) =>
    setStatuses((prev) => ({ ...prev, [step]: state }));

  const fail = (
    step: FloodStepId,
    tool: AnalysisToolKey,
    title: string,
    reason: string,
    fixes: string[],
    detail?: string
  ) => {
    mark(step, 'failed');
    setStepError((prev) => ({ ...prev, [step]: reason }));
    pushFailure(tool, title, reason, fixes, detail, {
      layerName: mgr.demLayerName ?? 'DEM',
    });
    setOpenStep(step);
  };

  const parseThreshold = (): number | null => {
    const value = Number(threshold);
    if (!Number.isFinite(value) || value < 10 || Math.round(value) !== value) return null;
    return value;
  };

  // ------------------------------------------------------------- 步 2：水文预处理

  const runHydro = useCallback(async (): Promise<boolean> => {
    if (mgr.running) return false;
    const th = parseThreshold();
    if (!mgr.grid) {
      fail('hydro', 'flood-hydrology', '水文预处理失败', '尚未选择 DEM，无法计算流向与河网', [
        '在步骤 1 的下拉框选择 DEM 图层',
        '确认该图层类型为 DEM 且已加载完成',
      ]);
      return false;
    }
    if (th === null) {
      fail('hydro', 'flood-hydrology', '水文预处理失败', '河网阈值必须是 ≥10 的整数（像元）', [
        '把阈值改为 1000',
        '阈值过小会把噪声沟道当河道，过大则河网为空',
      ]);
      return false;
    }
    if (mgr.hasResult('flowacc') && mgr.threshold !== th) {
      mgr.resetResults();
    }
    mark('hydro', 'running');
    setStepError((prev) => ({ ...prev, hydro: undefined }));
    const startedAt = performance.now();
    const plan: Array<{ tool: 'fill' | 'flowdir' | 'flowacc' | 'stream'; label: string }> = [
      { tool: 'fill', label: '填洼' },
      { tool: 'flowdir', label: '流向' },
      { tool: 'flowacc', label: '汇流累积' },
      { tool: 'stream', label: '河网提取' },
    ];
    const timings: Array<{ label: string; ms: number; reused: boolean }> = [];
    try {
      for (const item of plan) {
        const reused = mgr.hasResult(item.tool) && !(item.tool === 'stream' && mgr.threshold !== th);
        if (reused) {
          timings.push({ label: item.label, ms: 0, reused: true });
          continue;
        }
        const t0 = performance.now();
        await mgr.runTool(item.tool, { threshold: th });
        timings.push({ label: item.label, ms: performance.now() - t0, reused: false });
      }
      const total = performance.now() - startedAt;
      setHydroTimings(timings);
      setHydroMs(total);

      let streamCells = 0;
      if (mgr.stream) {
        for (let i = 0; i < mgr.stream.length; i++) if (mgr.stream[i]) streamCells++;
      }
      let maxAcc = 0;
      if (mgr.accumulation) {
        for (let i = 0; i < mgr.accumulation.length; i++) {
          const v = mgr.accumulation[i];
          if (v > maxAcc) maxAcc = v;
        }
      }
      pushCard(
        {
          tool: 'flood-hydrology',
          title: '洪水水文预处理完成',
          method: `按 D8 流向与 ${th} 像元阈值提取河网；填洼面只用于路由，不参与水深计算。`,
          params: [{ label: '河网阈值', value: `${th} 像元` }],
          metrics: [
            { label: '总耗时', value: `${Math.round(total)} ms` },
            { label: '河网像元', value: streamCells.toLocaleString() },
            { label: '河段数', value: String(mgr.segmentCount) },
            { label: '最大汇流累积', value: maxAcc.toLocaleString() },
            ...timings.map((t) => ({
              label: t.label,
              value: t.reused ? '复用' : `${Math.round(t.ms)} ms`,
            })),
          ],
          read: [
            '河网像元与河段数用于判断阈值是否合适：像元过少说明阈值偏大。',
            '最大汇流累积是全图汇水能力的上界，阈值不应超过它的 5%。',
          ],
          next: ['继续 HAND 计算', '调整河网阈值后重跑水文预处理'],
        },
        { durationMs: total, layerName: mgr.demLayerName ?? undefined }
      );
      mark('hydro', 'done');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail('hydro', 'flood-hydrology', '水文预处理失败', msg, [
        '确认 DEM 已正确载入且没有大片 NoData',
        '把河网阈值调到 1000 左右后重试',
        '必要时先单独执行「填洼」',
      ]);
      return false;
    }
  }, [channelDepth, mgr, pushCard, threshold]);

  // ------------------------------------------------------------- 步 3：HAND

  const runHand = useCallback(async (): Promise<boolean> => {
    if (mgr.running) return false;
    if (!mgr.grid) {
      fail('hand', 'flood-hand', 'HAND 计算失败', '尚未选择 DEM，无法计算 HAND', [
        '在步骤 1 选择 DEM 图层',
        '确认 DEM 已加载完成',
      ]);
      return false;
    }
    const th = parseThreshold();
    if (th === null) {
      fail('hand', 'flood-hand', 'HAND 计算失败', '河网阈值必须是 ≥10 的整数（像元）', [
        '把阈值改为 1000 后重试',
      ]);
      return false;
    }
    mark('hand', 'running');
    setStepError((prev) => ({ ...prev, hand: undefined }));
    const t0 = performance.now();
    try {
      await mgr.runTool('hand', { threshold: th }, (out) => {
        if (out.kind === 'raster' && onAddRasterResult) {
          onAddRasterResult(out.name, out.dataUrl, out.bbox, out.grid);
          bboxRef.current['flood-hand'] = out.bbox;
        }
      });
      const ms = performance.now() - t0;
      setHandMs(ms);
      const stats = mgr.handStats;
      if (!stats || stats.validCells === 0) {
        throw new Error('HAND 没有有效像元，河网可能为空');
      }
      pushCard(
        {
          tool: 'flood-hand',
          title: 'HAND 计算完成',
          method: '沿 D8 下游累积相对高差；河道像元 HAND = 0，不汇入河网的像元不参与淹没。',
          params: [{ label: '河网阈值', value: `${th} 像元` }],
          metrics: [
            { label: '耗时', value: `${Math.round(ms)} ms` },
            { label: '有效像元', value: stats.validCells.toLocaleString() },
            { label: '河道像元', value: stats.streamCells.toLocaleString() },
            { label: 'HAND 最小值', value: `${stats.minHand.toFixed(2)} m` },
            { label: 'HAND 平均值', value: `${stats.meanHand.toFixed(2)} m` },
            { label: 'HAND 最大值', value: `${stats.maxHand.toFixed(2)} m` },
          ],
          read: [
            '河道像元的 HAND 为 0，离河越远/越高，HAND 越大。',
            '有效像元数明显小于总像元数时，说明很多区域不汇入河网，不参与淹没。',
          ],
          next: ['继续淹没模拟', '调小河网阈值以覆盖更多支流'],
        },
        { durationMs: ms, layerName: mgr.demLayerName ?? undefined }
      );
      mark('hand', 'done');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail('hand', 'flood-hand', 'HAND 计算失败', msg, [
        '先完成步骤 2 的水文预处理',
        '把河网阈值调小，避免河网为空',
        '检查 DEM 是否有大片 NoData',
      ]);
      return false;
    }
  }, [mgr, onAddRasterResult, pushCard, threshold]);

  // ------------------------------------------------------------- 步 4：淹没

  const runInundation = useCallback(async (): Promise<boolean> => {
    if (mgr.running) return false;
    if (!mgr.grid) {
      fail('inundation', 'flood-inundation', '淹没模拟失败', '尚未选择 DEM，无法模拟淹没', [
        '在步骤 1 选择 DEM 图层',
      ]);
      return false;
    }
    let levelParams: {
      waterLevelMode: 'depth' | 'wse';
      channelDepth?: number;
      waterSurfaceElev?: number;
      upstreamDepth?: number;
      downstreamDepth?: number;
    };
    if (waterMode === 'profile') {
      const up = Number(upstreamDepth);
      const down = Number(downstreamDepth);
      if (
        !upstreamDepth.trim() ||
        !downstreamDepth.trim() ||
        !Number.isFinite(up) ||
        !Number.isFinite(down) ||
        up < 0 ||
        down < 0
      ) {
        fail('inundation', 'flood-inundation', '淹没模拟失败', '河源与出口河槽水深必须是非负数（m）', [
          '河源通常 0.5–1 m、出口 2–4 m，可先按此做情景',
          '或切换到统一 d0 模式',
        ]);
        return false;
      }
      levelParams = { waterLevelMode: 'depth', upstreamDepth: up, downstreamDepth: down };
    } else if (waterMode === 'depth') {
      const d0 = Number(channelDepth);
      if (!Number.isFinite(d0) || d0 <= 0) {
        fail('inundation', 'flood-inundation', '淹没模拟失败', '河槽以上水深 d0 必须为正数（m）', [
          '把 d0 设为 1 / 2 / 3 m 做情景对比',
          '或切换到绝对水面高程 H0 模式',
        ]);
        return false;
      }
      levelParams = { waterLevelMode: 'depth', channelDepth: d0 };
    } else {
      const h0 = Number(wseValue);
      if (!wseValue.trim() || !Number.isFinite(h0)) {
        fail('inundation', 'flood-inundation', '淹没模拟失败', '请填写绝对水面高程 H0（m）', [
          'H0 应落在 DEM 高程范围之内',
          '或改回河槽以上水深 d0 模式',
        ]);
        return false;
      }
      if (elevation && (h0 < elevation.min - 1 || h0 > elevation.max + 1)) {
        fail(
          'inundation',
          'flood-inundation',
          '淹没模拟失败',
          `H0 = ${h0.toFixed(1)} m 超出 DEM 高程范围 ${elevation.min.toFixed(1)} ~ ${elevation.max.toFixed(1)} m`,
          ['把 H0 设在 DEM 高程范围内', '或改用 d0 模式（相对河槽水深）']
        );
        return false;
      }
      levelParams = { waterLevelMode: 'wse', waterSurfaceElev: h0 };
    }
    const th = parseThreshold();
    if (th === null) {
      fail('inundation', 'flood-inundation', '淹没模拟失败', '河网阈值必须是 ≥10 的整数（像元）', [
        '把阈值改为 1000 后重试',
      ]);
      return false;
    }
    mark('inundation', 'running');
    setStepError((prev) => ({ ...prev, inundation: undefined }));
    const t0 = performance.now();
    try {
      await mgr.runTool(
        'inundation',
        { threshold: th, connectivity, ...levelParams },
        (out) => {
          if (out.kind === 'raster' && onAddRasterResult) {
            onAddRasterResult(out.name, out.dataUrl, out.bbox, out.grid);
            bboxRef.current['flood-inundation'] = out.bbox;
          }
        }
      );
      const ms = performance.now() - t0;
      setInundationMs(ms);
      const stats = mgr.floodStats;
      if (!stats) throw new Error('淹没结果为空');
      if (stats.floodedCells === 0) {
        throw new Error('没有像元被淹没，请调大 d0 或提高 H0');
      }
      // 额外输出「淹没范围」栅格
      if (mgr.grid && mgr.floodMask && onAddRasterResult) {
        const maskLayer = categoricalLayer(
          mgr.grid,
          mgr.floodMask,
          'flood:mask',
          '淹没范围',
          () => '#1d4ed8'
        );
        if (maskLayer) {
          onAddRasterResult(
            '淹没范围',
            maskLayer.dataUrl,
            mgr.grid.bbox,
            maskLayer.raster,
            [
              { code: 1, name: '淹没', color: '#1d4ed8' },
            ],
            'categorical'
          );
          bboxRef.current['flood-inundation'] = mgr.grid.bbox;
        }
      }
      pushCard(
        {
          tool: 'flood-inundation',
          title: '洪水淹没模拟完成',
          method:
            waterMode === 'profile'
              ? `沿流向把河源 ${upstreamDepth} m 插值到出口 ${downstreamDepth} m，逐像元水面高程 = 河道基准高程 + 分段 d0(i)，深度 = 水面 − 原始 DEM，并做连通性过滤。`
              : stats.waterLevelMode === 'depth'
                ? `水面高程 = 河道基准高程 + d0（${stats.waterLevelValue.toFixed(2)} m），深度 = 水面 − 原始 DEM，并做河道连通性过滤。`
                : `统一水面高程 H0 = ${stats.waterLevelValue.toFixed(2)} m，深度 = H0 − 原始 DEM，并做河道连通性过滤。`,
          params: [
            {
              label: '水位设定',
              value:
                waterMode === 'profile'
                  ? `河源 ${upstreamDepth} m → 出口 ${downstreamDepth} m`
                  : stats.waterLevelMode === 'depth'
                    ? `d0 = ${stats.waterLevelValue.toFixed(2)} m`
                    : `H0 = ${stats.waterLevelValue.toFixed(2)} m`,
            },
            { label: '连通性过滤', value: connectivity ? '开' : '关' },
            { label: '河网阈值', value: `${th} 像元` },
          ],
          metrics: [
            { label: '耗时', value: `${Math.round(ms)} ms` },
            { label: '淹没像元', value: stats.floodedCells.toLocaleString() },
            { label: '淹没面积', value: fmtKm2(stats.areaKm2) },
            { label: '最大水深', value: `${stats.maxDepth.toFixed(2)} m` },
            { label: '平均水深', value: `${stats.meanDepth.toFixed(2)} m` },
            { label: '水体体积', value: `${(stats.volumeM3 / 10_000).toFixed(1)} 万 m³` },
            { label: '连通区域数', value: String(stats.components) },
            { label: '剔除内陆洼地', value: `${stats.excludedIsolatedCells.toLocaleString()} 像元` },
          ],
          read: [
            '淹没面积是按投影平面像元面积累加，不是像元数乘名义分辨率。',
            '连通区域数大于 1 表示存在孤立淹没片，建议结合实地核查。',
          ],
          next: ['继续深度分级', '把 d0 改成 1 / 3 m 做情景对比'],
        },
        { durationMs: ms, layerName: mgr.demLayerName ?? undefined }
      );
      mark('inundation', 'done');
      // 淹没结果变了，旧的分级 / 风险 / 汇总全部作废，避免界面沿用上一轮数值
      setDepthClass(null);
      setRisk(null);
      setImpact(null);
      setSummaryLines([]);
      setStatuses((prev) => ({ ...prev, depth: 'idle', risk: 'idle', summary: 'idle' }));
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail('inundation', 'flood-inundation', '淹没模拟失败', msg, [
        '先完成 HAND 计算',
        '把 d0 调大（例如 2 → 3 m）',
        '保持连通性开启，避免把内陆洼地算进来',
      ]);
      return false;
    }
  }, [
    channelDepth,
    connectivity,
    downstreamDepth,
    elevation,
    mgr,
    onAddRasterResult,
    pushCard,
    threshold,
    upstreamDepth,
    waterMode,
    wseValue,
  ]);

  // ------------------------------------------------------------- 步 5：深度分级

  const runDepthClass = useCallback(async (): Promise<DepthClassifyResult | null> => {
    if (!mgr.grid || !mgr.floodDepth || !mgr.floodMask || !mgr.floodStats) {
      fail('depth', 'flood-depth-class', '深度分级失败', '还没有淹没结果，无法分级', [
        '先完成步骤 4 的淹没模拟',
        '确认淹没面积大于 0',
      ]);
      return null;
    }
    const levels = Number(depthLevels);
    if (!Number.isFinite(levels) || Math.round(levels) !== levels || levels < 2 || levels > 12) {
      fail('depth', 'flood-depth-class', '深度分级失败', `分级级数必须是 2–12 的整数，当前为 ${depthLevels}`, [
        '把级数改为 4',
        '级数范围 2–12：太少掩盖深浅差异，超过 12 级图例难读',
      ]);
      return null;
    }
    mark('depth', 'running');
    setStepError((prev) => ({ ...prev, depth: undefined }));
    const t0 = performance.now();
    try {
      const result = classifyDepth(mgr.grid, mgr.floodDepth, mgr.floodMask, levels, depthMethod);
      const ms = performance.now() - t0;
      setDepthMs(ms);
      setDepthClass(result);
      const categories = depthClassCategories(result);
      if (onAddRasterResult) {
        const layer = categoricalLayer(
          mgr.grid,
          result.classes,
          'flood:depth-class',
          `深度分级（${levels} 级）`,
          (v) => categories.find((c) => c.code === v)?.color ?? '#94a3b8'
        );
        if (layer) {
          onAddRasterResult(
            `深度分级（${levels} 级）`,
            layer.dataUrl,
            mgr.grid.bbox,
            layer.raster,
            categories,
            'categorical'
          );
          bboxRef.current['flood-depth-class'] = mgr.grid.bbox;
        }
      }
      const maxStat = [...result.stats].sort((a, b) => b.areaKm2 - a.areaKm2)[0]!;
      pushCard(
        {
          tool: 'flood-depth-class',
          title: `深度分级完成（${result.levels} 级）`,
          method: `按${
            depthMethod === 'equal' ? '等间距' : depthMethod === 'jenks' ? ' Jenks 自然断点' : '分位数'
          }分级；面积按投影平面逐行像元面积累加，占比相对淹没总面积。`,
          params: [
            { label: '分级方法', value: depthMethod === 'equal' ? '等间距' : depthMethod === 'jenks' ? 'Jenks' : '分位数' },
            { label: '级数', value: String(result.levels) },
          ],
          metrics: [
            { label: '耗时', value: `${Math.round(ms)} ms` },
            { label: '淹没面积', value: fmtKm2(result.totalAreaKm2) },
            { label: '最大水深', value: `${result.maxDepth.toFixed(2)} m` },
            {
              label: '最大一级占比',
              value: `${fmtPct(maxStat.ratio)}（${maxStat.lower.toFixed(2)}–${maxStat.upper.toFixed(2)} m）`,
            },
          ],
          legend: result.stats.map((s) => ({
            color: s.color,
            label: `${s.lower.toFixed(2)}–${s.upper.toFixed(2)} m · ${fmtKm2(s.areaKm2)} · ${fmtPct(s.ratio)}`,
          })),
          read: [
            '各级面积占比之和应为 100%；若某一级突然占绝大多数，说明分级方法不适配本地深度分布。',
            '等间距便于横向对比，Jenks 更能突出浅水/深水的自然分界，分位数保证各级像元数接近。',
          ],
          next: ['继续风险区划', '切换 Jenks 对比分级结果'],
        },
        { durationMs: ms, layerName: mgr.demLayerName ?? undefined }
      );
      mark('depth', 'done');
      // 分级变了，风险与汇总需要重算
      setRisk(null);
      setImpact(null);
      setSummaryLines([]);
      setStatuses((prev) => ({ ...prev, risk: 'idle', summary: 'idle' }));
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail('depth', 'flood-depth-class', '深度分级失败', msg, [
        '先完成淹没模拟',
        '把级数改为 4 后重试',
      ]);
      return null;
    }
  }, [depthLevels, depthMethod, mgr, onAddRasterResult, pushCard]);

  // ------------------------------------------------------------- 步 6：风险区划

  const runRisk = useCallback(async (
    override?: DepthClassifyResult | null
  ): Promise<{
    risk: RiskZoningResult;
    impact: LanduseImpactResult;
  } | null> => {
    const graded = override ?? depthClass;
    if (!mgr.grid || !mgr.floodDepth || !mgr.floodMask) {
      fail('risk', 'flood-risk-zoning', '风险区划失败', '还没有淹没结果，无法评估风险', [
        '先完成步骤 4 的淹没模拟与步骤 5 的深度分级',
      ]);
      return null;
    }
    if (!graded) {
      fail('risk', 'flood-risk-zoning', '风险区划失败', '还没有深度分级结果', [
        '先执行步骤 5 的深度分级',
      ]);
      return null;
    }
    if (!landuseLayer || !landuseLayer.rasterData) {
      fail('risk', 'flood-risk-zoning', '风险区划失败', '没有可用的土地利用类别栅格', [
        '在数据面板加载土地利用栅格（rasterKind=categorical）',
        '确认该图层带分类码值（如 GlobeLand30 的 10/20/80）',
      ]);
      return null;
    }
    for (const [code, value] of Object.entries(vulnerability)) {
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        fail('risk', 'flood-risk-zoning', '风险区划失败', `地类 ${code} 的易损性权重必须在 0–1 之间`, [
          '恢复默认值后重试',
        ]);
        return null;
      }
    }
    mark('risk', 'running');
    setStepError((prev) => ({ ...prev, risk: undefined }));
    const t0 = performance.now();
    try {
      const aligned = alignLanduseToGrid(mgr.grid, landuseLayer.rasterData);
      if (!aligned.data) throw new Error('土地利用栅格与 DEM 无法对齐');
      const imp = landuseImpact(mgr.grid, mgr.floodDepth, mgr.floodMask, aligned.data, landuseLayer.categories);
      const zoning = zoneFloodRisk(
        mgr.grid,
        mgr.floodDepth,
        mgr.floodMask,
        graded,
        aligned.data,
        vulnerability
      );
      const ms = performance.now() - t0;
      setRiskMs(ms);
      setImpact(imp);
      setRisk(zoning);
      const categories = riskCategories();
      if (onAddRasterResult) {
        const layer = categoricalLayer(
          mgr.grid,
          zoning.zones,
          'flood:risk',
          '洪水风险区划',
          (v) => RISK_COLORS[v - 1] ?? '#94a3b8'
        );
        if (layer) {
          onAddRasterResult('洪水风险区划', layer.dataUrl, mgr.grid.bbox, layer.raster, categories, 'categorical');
          bboxRef.current['flood-risk-zoning'] = mgr.grid.bbox;
        }
      }
      const top = [...zoning.stats].sort((a, b) => b.areaKm2 - a.areaKm2)[0]!;
      pushCard(
        {
          tool: 'flood-risk-zoning',
          title: '洪水风险区划完成',
          method:
            '危险度 = 深度分级归一化到 1–5；易损性按土地利用码值查权重；风险值 = 危险度 × 易损性，按固定阈值分 4 级。',
          params: [
            { label: '土地利用', value: landuseLayer.name },
            { label: '深度级数', value: String(graded.levels) },
            { label: '权重来源', value: '教学假设（可编辑）' },
          ],
          metrics: [
            { label: '耗时', value: `${Math.round(ms)} ms` },
            { label: '风险区面积', value: fmtKm2(zoning.totalAreaKm2) },
            {
              label: '面积最大等级',
              value: `${top.label} · ${fmtKm2(top.areaKm2)}（${fmtPct(top.ratio)}）`,
            },
            { label: '主要风险地类', value: top.dominantLanduse },
            { label: '受影响地类数', value: String(imp.rows.length) },
          ],
          legend: zoning.stats.map((s) => ({
            color: s.color,
            label: `${s.label} · ${fmtKm2(s.areaKm2)} · ${fmtPct(s.ratio)} · 主要 ${s.dominantLanduse}`,
          })),
          read: [
            '高风险不等于高水深：浅水但压在耕地或建设用地上同样会评为高风险。',
            '权重为教学假设值，正式评估应替换为地方易损性调查或行业标准。',
            '风险等级是情景内相对等级，跨情景不可比：水位、深度分级方法/级数、易损性权重任一变化都会改变等级。',
            '断点来源：风险值 = 危险度 × 易损性，按 1.0 / 2.0 / 3.2 切成低/中/高/极高 4 级；断点为固定教学假设，非实测评判标准。',
          ],
          next: ['生成结果汇总结论', '调整易损性权重后重跑风险区划'],
        },
        { durationMs: ms, layerName: mgr.demLayerName ?? undefined }
      );
      mark('risk', 'done');
      return { risk: zoning, impact: imp };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fail('risk', 'flood-risk-zoning', '风险区划失败', msg, [
        '确认土地利用栅格已加载且与 DEM 范围重叠',
        '检查易损性权重是否在 0–1',
      ]);
      return null;
    }
  }, [depthClass, landuseLayer, mgr, onAddRasterResult, pushCard, vulnerability]);

  // ------------------------------------------------------------- 地灾 / 滑坡：易发性

  /** 分类栅格 → 岩性易损性 1–5 分（按类目顺序等差映射，正式评估应替换为实测岩性表） */
  const lithologyFactor = (layer: Layer): RasterGrid => {
    if (!layer.rasterData || !mgr.grid) throw new Error('分类栅格缺少数值矩阵');
    const aligned = alignLanduseToGrid(mgr.grid, layer.rasterData);
    const cats = layer.categories ?? [];
    const table: Record<number, number> = {};
    if (cats.length) {
      cats.forEach((c, i) => {
        table[c.code] = cats.length === 1 ? 3 : 1 + Math.round((i * 4) / (cats.length - 1));
      });
    } else {
      for (let k = 1; k <= 5; k++) table[k] = k;
    }
    return lithologyVulnerability(aligned, table, { elseValue: 3, name: '岩性易损性' });
  };

  const runSusceptibility = () => {
    setSusMsg('');
    setSusSummary(null);
    setSusMeta(null);
    const g = mgr.grid;
    if (!g) {
      setSusMsg('尚未选择 DEM，无法计算易发性。');
      return;
    }
    const base = gridFromTypedArray(g.elevations, {
      width: g.cols,
      height: g.rows,
      bbox: g.bbox,
      noDataValue: g.noData,
      format: 'dem',
      name: mgr.demLayerName ?? 'DEM',
    });
    const factors: SusceptibilityFactor[] = [];
    const labels: string[] = [];
    let rainNote = '';
    try {
      if ((susOn.rainfall || susOn.density) && pointVectorLayers.length === 0) {
        throw new Error('降雨 / 灾害点密度因子需要先加载点矢量图层');
      }
      for (const f of SUS_FACTORS) {
        if (!susOn[f.id]) continue;
        const w = Number(susWeights[f.id]);
        if (!Number.isFinite(w) || w <= 0) throw new Error(`因子「${f.label}」的权重必须是正数`);
        if (f.id === 'distance' && !mgr.stream) {
          throw new Error('「距河道距离」需要先完成步骤 2 的水文预处理');
        }
        if (f.id === 'lithology' && !lithologyLayer?.rasterData) {
          throw new Error('「岩性 / 土壤类型」需要先加载分类栅格');
        }
        let grid: RasterGrid;
        if (f.id === 'slope') {
          grid = normalizeToScale(slopeRasterFromGrid(base, '坡度'), 1, 5, { name: '坡度标准化' });
        } else if (f.id === 'relief') {
          grid = normalizeToScale(reliefRasterFromGrid(base, 1, '起伏度'), 1, 5, { name: '起伏度标准化' });
        } else if (f.id === 'curvature') {
          grid = normalizeToScale(
            absGrid(curvatureRasterFromGrid(base, 'profile', '剖面曲率'), '剖面曲率绝对值'),
            1,
            5,
            { name: '曲率标准化' }
          );
        } else if (f.id === 'roughness') {
          grid = normalizeToScale(roughnessRasterFromGrid(base, 1, '地表粗糙度'), 1, 5, {
            name: '粗糙度标准化',
          });
        } else if (f.id === 'distance') {
          grid = invertScale(
            normalizeToScale(distanceToMask(base, mgr.stream!, { name: '到河道距离' }), 1, 5, {
              name: '距河道距离标准化',
            })
          );
        } else if (f.id === 'rainfall') {
          const result = rainfallGridFromStations(rainLayer!.features, {
            target: base,
            valueField: susRainField.trim() || undefined,
            name: '降雨量',
          });
          grid = normalizeToScale(result.grid, 1, 5, { name: '降雨标准化' });
          if (Number.isFinite(result.diagnostics.rmse)) {
            rainNote = `；降雨 IDW 留一法 RMSE ≈ ${result.diagnostics.rmse.toFixed(2)} mm`;
          }
        } else if (f.id === 'density') {
          const result = disasterPointDensity(base, densityLayer!.features, { name: '灾害点密度' });
          if (result.count === 0) throw new Error('灾害点图层里没有可用点要素');
          grid = normalizeToScale(result.grid, 1, 5, { name: '灾害点密度标准化' });
        } else {
          grid = lithologyFactor(lithologyLayer!);
        }
        factors.push({ grid, weight: w, label: f.label });
        labels.push(f.label);
      }
      if (factors.length < 2) throw new Error('至少选择 2 个因子，单因子加权没有意义');
      const result = landslideSusceptibility(factors, { levels: 5, name: '地灾易发性等级' });
      const summary = susceptibilitySummary(result.grid, { levelNames: result.levelNames });
      const cats = susceptibilityCategories();
      if (onAddRasterResult) {
        const levelUrl = renderGridToImage(result.grid, {
          colorFn: (v) => (v > 0 ? cats[Math.round(v) - 1]?.color ?? null : null),
        });
        if (levelUrl) {
          onAddRasterResult('地灾易发性等级', levelUrl, base.bbox, result.grid, cats, 'categorical');
        }
        const scoreUrl = renderGridToImage(result.scoreGrid, { stops: PRESETS.viridis });
        if (scoreUrl) onAddRasterResult('地灾易发性得分', scoreUrl, base.bbox, result.scoreGrid);
      }
      setSusSummary(summary);
      setSusMeta({ labels, weights: result.weights, normalized: result.normalizedInputs });
      setSusMsg(`已生成易发性等级与得分图层（${factors.length} 个因子加权叠加）${rainNote}。`);
      onZoomToBbox?.(base.bbox);
    } catch (err) {
      setSusMsg('计算失败：' + (err instanceof Error ? err.message : String(err)));
    }
  };

  // ------------------------------------------------------------- 受淹承灾体 / 淹没面导出

  const runExposure = () => {
    setExposureMsg('');
    setExposure(null);
    if (!mgr.grid || !mgr.floodMask) {
      setExposureMsg('请先完成步骤 4 的淹没模拟。');
      return;
    }
    const target = vectorLayers.find((l) => l.id === exposureLayerId) ?? vectorLayers[0];
    if (!target) {
      setExposureMsg('没有矢量图层，请先加载承灾体数据（点/线/面）。');
      return;
    }
    try {
      const result = vectorExposureStats(mgr.grid, mgr.floodMask, target.features, {
        label: target.name,
      });
      setExposure(result);
      setExposureMsg(`已统计「${target.name}」共 ${result.rows.length} 个要素。`);
    } catch (err) {
      setExposureMsg('统计失败：' + (err instanceof Error ? err.message : String(err)));
    }
  };

  const exportInundation = () => {
    setExposureMsg('');
    if (!mgr.grid || !mgr.floodMask) {
      setExposureMsg('请先完成步骤 4 的淹没模拟。');
      return;
    }
    try {
      const fc = inundationPolygonize(mgr.grid, mgr.floodMask, { simplify: true });
      if (!fc.features.length) {
        setExposureMsg('淹没掩膜为空，未生成多边形。');
        return;
      }
      const blob = new Blob([JSON.stringify(fc)], { type: 'application/geo+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inundation-${new Date().toISOString().slice(0, 10)}.geojson`;
      a.click();
      URL.revokeObjectURL(url);
      setExposureMsg(`已导出 ${fc.features.length} 个淹没多边形（EPSG:4326 GeoJSON）。`);
    } catch (err) {
      setExposureMsg('导出失败：' + (err instanceof Error ? err.message : String(err)));
    }
  };

  // ------------------------------------------------------------- 步 7：汇总

  const buildSummary = useCallback(
    (override?: { depthClass?: DepthClassifyResult | null; risk?: RiskZoningResult | null; impact?: LanduseImpactResult | null }) => {
    if (!mgr.grid || !mgr.floodDepth || !mgr.floodMask || !mgr.floodStats) {
      mark('summary', 'failed');
      setStepError((prev) => ({ ...prev, summary: '缺少淹没结果，无法生成结论' }));
      setOpenStep('summary');
      return;
    }
    const t0 = performance.now();
    const lines = buildFloodSummary({
      grid: mgr.grid,
      depth: mgr.floodDepth,
      mask: mgr.floodMask,
      inundation: {
        areaKm2: mgr.floodStats.areaKm2,
        volumeM3: mgr.floodStats.volumeM3,
        maxDepth: mgr.floodStats.maxDepth,
        meanDepth: mgr.floodStats.meanDepth,
        components: mgr.floodStats.components,
        excludedIsolatedCells: mgr.floodStats.excludedIsolatedCells,
        waterLevelMode: mgr.floodStats.waterLevelMode,
        waterLevelValue: mgr.floodStats.waterLevelValue,
      },
      depthClass: override?.depthClass ?? depthClass ?? undefined,
      risk: override?.risk ?? risk ?? undefined,
      impact: override?.impact ?? impact ?? undefined,
    });
    setSummaryLines(lines);
    setSummaryMs(performance.now() - t0);
    mark('summary', 'done');
    setOpenStep('summary');
  },
    [depthClass, impact, mgr, risk]
  );

  // ------------------------------------------------------------- 一键链

  const runWholeChain = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      // 未手动选 DEM 时自动载入第一个 DEM，保证「默认参数一键跑通」
      if (!mgr.grid && !loadedDemLayerId && demLayers[0]) {
        onLoadDem?.(demLayers[0].id);
        for (let i = 0; i < 40 && !mgr.grid; i++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        if (mgr.grid) mark('prepare', 'done');
      }
      if (!(await runHydro())) return;
      if (!(await runHand())) return;
      if (!(await runInundation())) return;
      const graded = await runDepthClass();
      if (!graded) return;
      const zoned = await runRisk(graded);
      if (!zoned) return;
      buildSummary({ depthClass: graded, risk: zoned.risk, impact: zoned.impact });
    } finally {
      busyRef.current = false;
    }
  }, [buildSummary, demLayers, loadedDemLayerId, onLoadDem, runDepthClass, runHand, runHydro, runInundation, runRisk]);

  // DEM 载入后标记步 1
  useEffect(() => {
    if (loadedDemLayerId) {
      setStatuses((prev) => (prev.prepare === 'running' ? prev : { ...prev, prepare: 'done' }));
    }
  }, [loadedDemLayerId]);

  // DEM 变更（切换图层 / 重新载入）后，本地派生的分级、风险与汇总结果全部失效
  const demKeyRef = useRef(`${loadedDemLayerId ?? ''}#${mgr.generation}`);
  useEffect(() => {
    const key = `${loadedDemLayerId ?? ''}#${mgr.generation}`;
    if (demKeyRef.current === key) return;
    demKeyRef.current = key;
    setDepthClass(null);
    setRisk(null);
    setImpact(null);
    setSummaryLines([]);
    setExposure(null);
    setStatuses((prev) => ({ ...prev, depth: 'idle', risk: 'idle', summary: 'idle' }));
    setStepError((prev) => ({ ...prev, depth: undefined, risk: undefined, summary: undefined }));
  }, [loadedDemLayerId, mgr.generation]);

  // 把最新结果同步到模块级缓存（供页签切换后恢复）
  useEffect(() => {
    if (floodResultCache.generation !== mgr.generation) {
      floodResultCache.generation = mgr.generation;
      floodResultCache.depthClass = null;
      floodResultCache.risk = null;
      floodResultCache.impact = null;
      floodResultCache.summaryLines = [];
    }
    floodResultCache.depthClass = depthClass;
    floodResultCache.risk = risk;
    floodResultCache.impact = impact;
    floodResultCache.summaryLines = summaryLines;
  }, [depthClass, risk, impact, summaryLines, mgr.generation]);

  const jumpToStep = (step: FloodStepId) => {
    setOpenStep(step);
    setTimeout(() => {
      document.getElementById(`flood-step-${step}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 30);
  };

  const runningStep: FloodStepId | null = mgr.running
    ? mgr.running === 'hand'
      ? 'hand'
      : mgr.running === 'inundation'
        ? 'inundation'
        : 'hydro'
    : null;

  const renderCard = (key: AnalysisToolKey, step: FloodStepId) => {
    const slot = slots[key];
    if (!slot) return null;
    return (
      <div className="mt-2 space-y-1.5">
        <AnalysisCardSlot slot={slot} onOpenGuide={onOpenGuide} onUpdateSlot={updateSlot} />
        {!slot.closed && (
          <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              const bbox = bboxRef.current[key];
              if (bbox && onZoomToBbox) onZoomToBbox(bbox);
              else jumpToStep(step);
            }}
            className="px-2 py-1 rounded bg-surface-container-high text-[11px] hover:bg-surface-container-highest"
          >
            查看结果图层
          </button>
          <button
            type="button"
            onClick={() => jumpToStep(step)}
            className="px-2 py-1 rounded bg-surface-container-high text-[11px] hover:bg-surface-container-highest"
          >
            调整参数重跑
          </button>
          <button
            type="button"
            onClick={() => onOpenGuide?.('spatial-analysis')}
            className="px-2 py-1 rounded bg-primary-container text-primary text-[11px] hover:opacity-90"
          >
            指南第 13 章
          </button>
          </div>
        )}
      </div>
    );
  };

  const stepBody = (step: FloodStepId) => {
    if (step === 'prepare') {
      return (
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">DEM 图层</label>
            <select
              id="flood-param-prepare"
              value={loadedDemLayerId ?? ''}
              onChange={(e) => e.target.value && onLoadDem?.(e.target.value)}
              className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
            >
              <option value="">请选择 DEM…</option>
              {demLayers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}（{d.cols}×{d.rows}）
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-on-surface-variant leading-relaxed">
              选择范围完整、无大片 NoData 的 DEM；换 DEM 会清空本次洪水链的全部缓存结果。
            </p>
          </div>
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">河网阈值（像元）</label>
            <input
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              inputMode="numeric"
              className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
              placeholder="1000"
            />
            <p className="mt-1 text-[11px] text-on-surface-variant leading-relaxed">
              调小：更多支流被识别，淹没范围向上游扩展；调大：只留主河道，结果更保守。30 m DEM 可从 1000 起调。
            </p>
          </div>
          <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
            <div className="text-on-surface-variant">坐标参考：EPSG:4326（经纬度，WGS84）</div>
            {demInfo.map((row) => (
              <div key={row.label} className="text-on-surface">
                {row.label}：{row.value}
              </div>
            ))}
            {meanCellArea > 0 && (
              <div className="text-on-surface">
                逐像元面积中位数：约 {Math.round(meanCellArea).toLocaleString()} m²
              </div>
            )}
          </div>
        </div>
      );
    }
    if (step === 'hydro') {
      return (
        <div className="space-y-2">
          <p className="text-[11px] text-on-surface-variant leading-relaxed">
            使用步骤 1 的河网阈值，依次执行填洼 → 流向 → 汇流累积 → 河网提取；已算过的步骤直接复用。填洼面仅用于路由，水深仍用原始 DEM。
          </p>
          {hydroTimings.length > 0 && (
            <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
              {hydroTimings.map((t) => (
                <div key={t.label} className="flex justify-between gap-2">
                  <span>{t.label}</span>
                  <span className="text-on-surface-variant">{t.reused ? '复用' : `${Math.round(t.ms)} ms`}</span>
                </div>
              ))}
              <div className="flex justify-between gap-2 border-t border-outline-variant pt-0.5">
                <span>合计</span>
                <span>{Math.round(hydroMs)} ms</span>
              </div>
            </div>
          )}
        </div>
      );
    }
    if (step === 'hand') {
      return (
        <p className="text-[11px] text-on-surface-variant leading-relaxed">
          沿 D8 下游累加相对高差，得到每个像元比最近河道高多少米。河道像元为 0；不汇入河网的像元不参与淹没。
          {handMs > 0 && ` 上次耗时 ${Math.round(handMs)} ms。`}
        </p>
      );
    }
    if (step === 'inundation') {
      return (
        <div className="space-y-2">
          <div className="flex gap-3 text-xs">
            <label className="flex items-center gap-1">
              <input type="radio" checked={waterMode === 'depth'} onChange={() => setWaterMode('depth')} />
              河槽以上水深 d0
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" checked={waterMode === 'wse'} onChange={() => setWaterMode('wse')} />
              绝对水面高程 H0
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                checked={waterMode === 'profile'}
                onChange={() => setWaterMode('profile')}
              />
              分河段水位
            </label>
          </div>
          {waterMode === 'profile' ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-on-surface-variant mb-1">河源水深（m）</label>
                  <input
                    id="flood-param-inundation"
                    value={upstreamDepth}
                    onChange={(e) => setUpstreamDepth(e.target.value)}
                    inputMode="decimal"
                    className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
                    placeholder="0.5"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-on-surface-variant mb-1">出口水深（m）</label>
                  <input
                    value={downstreamDepth}
                    onChange={(e) => setDownstreamDepth(e.target.value)}
                    inputMode="decimal"
                    className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
                    placeholder="3"
                  />
                </div>
              </div>
              <p className="text-[11px] text-on-surface-variant leading-relaxed">
                按汇流累积量把河源水深线性插值到出口（无累积量时按河道高程），下游水深大于上游，更接近真实回水形态。
              </p>
            </div>
          ) : waterMode === 'depth' ? (
            <div>
              <label className="block text-[11px] text-on-surface-variant mb-1">d0（m）</label>
              <input
                id="flood-param-inundation"
                value={channelDepth}
                onChange={(e) => setChannelDepth(e.target.value)}
                inputMode="decimal"
                className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
                placeholder="2"
              />
              <p className="mt-1 text-[11px] text-on-surface-variant leading-relaxed">
                调大：水面整体抬升，淹没范围与深度增加；调小：只在主河道附近浅层淹没。建议用 1 / 2 / 3 m 做情景对比。
              </p>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] text-on-surface-variant mb-1">H0（m）</label>
              <input
                id="flood-param-inundation"
                value={wseValue}
                onChange={(e) => setWseValue(e.target.value)}
                inputMode="decimal"
                className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
                placeholder={elevation ? `${elevation.min.toFixed(0)} ~ ${elevation.max.toFixed(0)}` : ''}
              />
              <p className="mt-1 text-[11px] text-on-surface-variant leading-relaxed">
                直接给水面绝对高程；需落在 DEM 高程范围内。适合有警戒水位 / 重现期水位资料时使用。
              </p>
            </div>
          )}
          <div className="rounded bg-surface-container p-2 text-[11px] text-on-surface-variant leading-relaxed">
            换算关系：H0 = 河道基准高程 + d0。
            {streamBaseElev !== null
              ? ` 当前河道基准高程均值约 ${streamBaseElev.toFixed(1)} m，d0 = ${channelDepth || 0} m 对应 H0 ≈ ${(
                  streamBaseElev + (Number(channelDepth) || 0)
                ).toFixed(1)} m。`
              : ' 完成 HAND 后可显示当前河道的基准高程。'}
          </div>
          <label className="flex items-center gap-1.5 text-[11px]">
            <input type="checkbox" checked={connectivity} onChange={(e) => setConnectivity(e.target.checked)} />
            连通性过滤（只保留与河道连通的淹没像元）
          </label>
          {inundationMs > 0 && (
            <p className="text-[11px] text-on-surface-variant">上次耗时 {Math.round(inundationMs)} ms。</p>
          )}
        </div>
      );
    }
    if (step === 'depth') {
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <div className="flex-1 min-w-[120px]">
              <label className="block text-[11px] text-on-surface-variant mb-1">分级方法</label>
              <select
                id="flood-param-depth"
                value={depthMethod}
                onChange={(e) => setDepthMethod(e.target.value as DepthClassMethod)}
                className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
              >
                <option value="equal">等间距</option>
                <option value="jenks">Jenks 自然断点</option>
                <option value="quantile">分位数</option>
              </select>
            </div>
            <div className="w-[92px]">
              <label className="block text-[11px] text-on-surface-variant mb-1">级数</label>
              <input
                value={depthLevels}
                onChange={(e) => setDepthLevels(e.target.value)}
                inputMode="numeric"
                min={2}
                max={12}
                className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
                placeholder="4"
              />
            </div>
          </div>
          <p className="text-[11px] text-on-surface-variant leading-relaxed">
            级数调大：分级更细、单级面积更小；调小：更粗、易掩盖深浅差异（允许 2–12 级）。等间距断点便于跨情景比较，Jenks 更贴合当前分布。
          </p>
          {depthClass && (
            <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
              {depthClass.stats.map((s) => (
                <div key={s.level} className="flex justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />
                    {s.lower.toFixed(2)}–{s.upper.toFixed(2)} m
                  </span>
                  <span className="text-on-surface-variant">
                    {fmtKm2(s.areaKm2)} · {fmtPct(s.ratio)}
                  </span>
                </div>
              ))}
              {depthMs > 0 && <div className="text-on-surface-variant">耗时 {Math.round(depthMs)} ms</div>}
            </div>
          )}
        </div>
      );
    }
    if (step === 'risk') {
      return (
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] text-on-surface-variant mb-1">土地利用图层</label>
            <select
              id="flood-param-risk"
              value={landuseLayer?.id ?? ''}
              onChange={(e) => setLanduseId(e.target.value)}
              className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
            >
              <option value="">请选择分类栅格…</option>
              {landuseLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="rounded bg-surface-container p-2 space-y-1">
            <div className="text-[11px] font-medium">易损性权重（0–1）</div>
            {Object.keys(vulnerability)
              .map(Number)
              .sort((a, b) => a - b)
              .map((code) => (
                <div key={code} className="flex items-center justify-between gap-2">
                  <span className="text-[11px]">
                    {code === 10
                      ? '耕地'
                      : code === 20
                        ? '林地'
                        : code === 30
                          ? '草地'
                          : code === 40
                            ? '灌木地'
                            : code === 50
                              ? '湿地'
                              : code === 60
                                ? '水体'
                                : code === 80
                                  ? '人造地表'
                                  : code === 90
                                    ? '裸地'
                                    : `地类 ${code}`}
                  </span>
                  <input
                    value={vulnerability[code]}
                    onChange={(e) =>
                      setVulnerability((prev) => ({ ...prev, [code]: Number(e.target.value) }))
                    }
                    inputMode="decimal"
                    className="w-16 px-1.5 py-1 text-[11px] rounded border border-outline-variant bg-surface text-right"
                  />
                </div>
              ))}
            <p className="text-[11px] text-on-surface-variant leading-relaxed">{VULNERABILITY_SOURCE}</p>
          </div>
          <p className="text-[11px] text-on-surface-variant leading-relaxed">
            权重调大：该地类更容易被判为高风险；调小则风险等级下降。风险值 = 危险度（深度等级归一化）× 易损性。
          </p>
          {impact && (
            <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
              <div className="font-medium">受淹土地利用</div>
              {impact.rows.slice(0, 6).map((r) => (
                <div key={r.code} className="flex justify-between gap-2">
                  <span>{r.name}</span>
                  <span className="text-on-surface-variant">
                    {fmtKm2(r.areaKm2)} · {fmtPct(r.ratio)} · 平均 {r.meanDepth.toFixed(2)} m
                  </span>
                </div>
              ))}
            </div>
          )}
          {risk && (
            <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
              {risk.stats.map((s) => (
                <div key={s.level} className="flex justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />
                    {s.label}
                  </span>
                  <span className="text-on-surface-variant">
                    {fmtKm2(s.areaKm2)} · {fmtPct(s.ratio)} · {s.dominantLanduse}
                  </span>
                </div>
              ))}
              {riskMs > 0 && <div className="text-on-surface-variant">耗时 {Math.round(riskMs)} ms</div>}
            </div>
          )}
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <p className="text-[11px] text-on-surface-variant leading-relaxed">
          把淹没、分级、风险与土地利用影响汇总成判断句；需要先完成步骤 4–6。
        </p>
        {summaryLines.length > 0 && (
          <div className="rounded bg-surface-container p-2 text-[11px] space-y-1 leading-relaxed">
            {summaryLines.map((line, i) => (
              <p key={i} className={i === summaryLines.length - 1 ? 'text-on-surface-variant' : 'text-on-surface'}>
                {line}
              </p>
            ))}
            {summaryMs > 0 && <p className="text-on-surface-variant">生成耗时 {summaryMs.toFixed(1)} ms</p>}
          </div>
        )}

        <div className="rounded border border-outline-variant p-2 space-y-1.5" data-guide-anchor="disaster-exposure">
          <div className="text-[11px] font-medium">受淹承灾体统计 / 淹没面导出</div>
          {vectorLayers.length === 0 ? (
            <p className="text-[11px] text-on-surface-variant">
              没有矢量图层，请先加载承灾体数据（点 / 线 / 面）。
            </p>
          ) : (
            <select
              value={exposureLayerId || vectorLayers[0]?.id || ''}
              onChange={(e) => setExposureLayerId(e.target.value)}
              className="w-full px-2 py-1.5 text-xs rounded border border-outline-variant bg-surface"
            >
              {vectorLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}（{l.features.length} 个要素）
                </option>
              ))}
            </select>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={runExposure}
              disabled={vectorLayers.length === 0 || mgr.running !== null}
              className="flex-1 py-1.5 rounded bg-primary text-primary-foreground text-[11px] disabled:opacity-50"
              data-guide-anchor="disaster-exposure-run"
            >
              统计受淹承灾体
            </button>
            <button
              type="button"
              onClick={exportInundation}
              disabled={mgr.running !== null}
              className="flex-1 py-1.5 rounded bg-surface-container-high text-on-surface text-[11px] disabled:opacity-50"
              data-guide-anchor="disaster-export-geojson"
            >
              导出淹没面 GeoJSON
            </button>
          </div>
          {exposureMsg && (
            <p className="text-[11px] text-on-surface-variant leading-relaxed">{exposureMsg}</p>
          )}
          {exposure && (
            <div className="space-y-0.5">
              {exposure.rows.map((r) => (
                <div key={r.name} className="flex justify-between gap-2 text-[11px]">
                  <span className="truncate">{r.name}</span>
                  <span className="text-on-surface-variant shrink-0">
                    {r.kind === 'point'
                      ? `${r.floodedCount}/${r.total} 个`
                      : r.kind === 'line'
                        ? `${(r.floodedLengthKm ?? 0).toFixed(2)}/${(r.totalLengthKm ?? 0).toFixed(2)} km`
                        : fmtKm2(r.floodedAreaKm2 ?? 0)}
                    {' · '}
                    {fmtPct(r.floodedRatio)}
                  </span>
                </div>
              ))}
              {exposure.summary.map((line, i) => (
                <p key={i} className="text-[11px] leading-relaxed">
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const disabled = mgr.running !== null;

  /** 地灾 / 滑坡共用的易发性面板 */
  const susceptibilitySection = (note: string) => (
    <div className="space-y-2">
      <div className="rounded border border-outline-variant p-2">
        <div className="text-xs font-semibold mb-1">易发性评估（启发式加权叠加）</div>
        <p className="text-[11px] text-on-surface-variant leading-relaxed">{note}</p>
      </div>

      <div className="rounded border border-outline-variant p-2 space-y-1.5">
        <div className="text-[11px] font-medium">因子与权重</div>
        {SUS_FACTORS.map((f) => {
          const noStream = f.id === 'distance' && !mgr.stream;
          const noLitho = f.id === 'lithology' && !lithologyLayer?.rasterData;
          const noPoints =
            (f.id === 'rainfall' || f.id === 'density') && pointVectorLayers.length === 0;
          return (
            <div key={f.id} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={susOn[f.id]}
                onChange={(e) => setSusOn((prev) => ({ ...prev, [f.id]: e.target.checked }))}
              />
              <span className="flex-1 text-[11px] leading-tight">
                {f.label}
                <span
                  className={`block text-[10px] ${
                    noStream || noLitho || noPoints ? 'text-warning' : 'text-on-surface-variant'
                  }`}
                >
                  {noStream
                    ? '需先完成水文预处理'
                    : noLitho
                      ? '需先加载分类栅格'
                      : noPoints
                        ? '需先加载点图层'
                        : f.hint}
                </span>
              </span>
              <input
                value={susWeights[f.id]}
                onChange={(e) =>
                  setSusWeights((prev) => ({ ...prev, [f.id]: e.target.value }))
                }
                inputMode="decimal"
                className="w-14 px-1.5 py-1 text-[11px] rounded border border-outline-variant bg-surface text-right"
              />
            </div>
          );
        })}

        {landuseLayers.length > 0 && (
          <div className="pt-1">
            <label className="block text-[11px] text-on-surface-variant mb-1">岩性 / 土壤分类栅格</label>
            <select
              value={lithologyLayer?.id ?? ''}
              onChange={(e) => setSusLithoId(e.target.value)}
              className="w-full px-2 py-1 text-[11px] rounded border border-outline-variant bg-surface"
            >
              {landuseLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-on-surface-variant">
              按类目顺序等差映射为 1–5 分，属弱代理；有实测岩性时应替换。
            </p>
          </div>
        )}

        {(susOn.rainfall || susOn.density) && pointVectorLayers.length > 0 && (
          <div className="pt-1 space-y-1">
            {susOn.rainfall && (
              <>
                <label className="block text-[11px] text-on-surface-variant">降雨站点图层</label>
                <select
                  value={rainLayer?.id ?? ''}
                  onChange={(e) => setSusRainId(e.target.value)}
                  className="w-full px-2 py-1 text-[11px] rounded border border-outline-variant bg-surface"
                >
                  {pointVectorLayers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <input
                  value={susRainField}
                  onChange={(e) => setSusRainField(e.target.value)}
                  placeholder="数值字段（留空自动识别 precip_mm / value）"
                  className="w-full px-2 py-1 text-[11px] rounded border border-outline-variant bg-surface"
                />
              </>
            )}
            {susOn.density && (
              <>
                <label className="block text-[11px] text-on-surface-variant">灾害点图层</label>
                <select
                  value={densityLayer?.id ?? ''}
                  onChange={(e) => setSusDensityId(e.target.value)}
                  className="w-full px-2 py-1 text-[11px] rounded border border-outline-variant bg-surface"
                >
                  {pointVectorLayers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <p className="text-[10px] text-on-surface-variant leading-relaxed">
              降雨按 IDW 插值、灾害点按 5 倍像元的 Quartic 核密度（点/km²），两者都会标准化到 1–5 分。
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={runSusceptibility}
          disabled={disabled}
          className="w-full mt-1 py-1.5 rounded bg-primary text-primary-foreground text-xs disabled:opacity-50"
        >
          计算易发性
        </button>
        {susMsg && <p className="text-[11px] text-on-surface-variant leading-relaxed">{susMsg}</p>}
      </div>

      {susSummary && (
        <div className="rounded bg-surface-container p-2 text-[11px] space-y-0.5">
          {susSummary.levels.map((l) => (
            <div key={l.level} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1">
                <i
                  className="inline-block w-2.5 h-2.5 rounded-sm"
                  style={{ background: SUS_LEVEL_COLORS[l.level - 1] }}
                />
                {l.name}
              </span>
              <span className="text-on-surface-variant">
                {fmtKm2(l.areaKm2)} · {fmtPct(l.ratio)}
              </span>
            </div>
          ))}
          <p className="pt-1 leading-relaxed">{susSummary.conclusion}</p>
          {susMeta && (
            <p className="text-on-surface-variant leading-relaxed">
              权重：{susMeta.labels.map((n, i) => `${n} ${Math.round(susMeta.weights[i]! * 100)}%`).join('、')}
              {susMeta.normalized ? '（部分因子取值超出 1–5，已自动标准化）' : ''}
            </p>
          )}
        </div>
      )}

      <p className="text-[11px] text-on-surface-variant leading-relaxed">
        这是启发式易发性，未经历史灾害点率定，不能据此宣称 AUC / 预测精度；缺少断层、NDVI 与灾害点数据时应只做相对比较。
      </p>
    </div>
  );

  return (
    <div className="space-y-3" data-guide-anchor="disaster-panel">
      <div className="flex gap-1 rounded bg-surface-container p-1">
        {(
          [
            ['flood', '洪水灾害'],
            ['geo', '地质灾害'],
            ['slide', '滑坡'],
          ] as Array<[SubTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`flex-1 px-2 py-1 rounded text-[11px] ${
              subTab === id ? 'bg-primary text-primary-foreground' : 'text-on-surface-variant hover:bg-surface-container-high'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'flood' && (
        <div className="space-y-2">
          <div className="rounded border border-outline-variant p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">洪水灾害链</div>
                <div className="text-[11px] text-on-surface-variant">7 步情景模拟，默认参数可一键跑通</div>
              </div>
              <button
                type="button"
                onClick={runWholeChain}
                disabled={disabled}
                data-guide-anchor="disaster-run-all"
                className="px-2.5 py-1.5 rounded bg-primary text-primary-foreground text-[11px] disabled:opacity-60 whitespace-nowrap"
              >
                一键跑完整链
              </button>
            </div>
            <p className="text-[11px] text-on-surface-variant leading-relaxed">
              基于 DEM 的情景模拟，未经实测水文资料率定，仅供教学与相对比较；不是洪水预报。
            </p>
          </div>

          {FLOOD_STEPS.map((step, index) => {
            const state = runningStep === step.id ? 'running' : statuses[step.id];
            const isOpen = openStep === step.id;
            return (
              <div
                key={step.id}
                id={`flood-step-${step.id}`}
                data-guide-anchor={`disaster-step-${step.id}`}
                className="rounded border border-outline-variant overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenStep(isOpen ? (index === 0 ? 'prepare' : openStep) : step.id)}
                  className="w-full flex items-start gap-2 p-2 text-left hover:bg-surface-container-high"
                >
                  <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-surface-container-high text-[11px] shrink-0">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium">{step.title}</span>
                    <span className="block text-[11px] text-on-surface-variant leading-snug">{step.desc}</span>
                  </span>
                  <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] ${STATE_CLASS[state]}`}>
                    {STATE_TEXT[state]}
                  </span>
                </button>
                {isOpen && (
                  <div className="px-2 pb-2 space-y-2 border-t border-outline-variant pt-2">
                    {stepBody(step.id)}
                    {stepError[step.id] && (
                      <div className="rounded bg-error-container text-on-error-container p-2 text-[11px] leading-relaxed">
                        {stepError[step.id]}
                      </div>
                    )}
                    {step.id === 'prepare' ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!loadedDemLayerId && demLayers[0]) onLoadDem?.(demLayers[0].id);
                          mark('prepare', 'done');
                          jumpToStep('hydro');
                        }}
                        disabled={!demLayers.length}
                        className="w-full py-1.5 rounded bg-primary text-primary-foreground text-xs disabled:opacity-60"
                      >
                        {demLayers.length ? '确认数据准备' : '暂无 DEM 图层'}
                      </button>
                    ) : step.id === 'summary' ? (
                      <button
                        type="button"
                        onClick={() => buildSummary()}
                        disabled={!mgr.floodStats}
                        className="w-full py-1.5 rounded bg-primary text-primary-foreground text-xs disabled:opacity-60"
                      >
                        生成评估结论
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (step.id === 'hydro') void runHydro();
                          else if (step.id === 'hand') void runHand();
                          else if (step.id === 'inundation') void runInundation();
                          else if (step.id === 'depth') void runDepthClass();
                          else void runRisk();
                        }}
                        disabled={disabled}
                        className="w-full py-1.5 rounded bg-primary text-primary-foreground text-xs disabled:opacity-60"
                      >
                        {state === 'done' ? `重新执行${step.title}` : `执行${step.title}`}
                      </button>
                    )}
                    {step.key && renderCard(step.key, step.id)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {subTab === 'geo' &&
        susceptibilitySection(
          '用坡度、起伏度、剖面曲率、地表粗糙度、距河道距离与岩性（分类栅格）加权叠加，输出 1–5 级易发性。断层、NDVI 与历史灾害点仍缺，结论只能做相对比较。'
        )}

      {subTab === 'slide' &&
        susceptibilitySection(
          '滑坡与地质灾害共用同一套地形 / 岩性因子。缺少 c / φ / γ、地下水位与 PGA，因此不提供无限边坡安全系数 Fs 与 Newmark 位移。'
        )}
    </div>
  );
}

// 延迟引入，避免循环依赖

export default DisasterAssessmentPanel;
