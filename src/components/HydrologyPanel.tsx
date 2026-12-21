import { useCallback, useEffect, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import { hydroManager, type HydroToolId, type HydroRunSummary } from '../utils/hydro/hydroManager';
import { lngLatToCell } from '../utils/hydro/hydroCore';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import type { DiagnosisAction } from '../types/diagnosis';
import type { RasterGrid } from '../types/raster';
import type { AnalysisToolKey } from '../analysis/analysisGuides';
import { useToolCards } from '../analysis/useToolCards';
import { formatAnalysisDuration } from '../analysis/analysisResultStore';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';
import { ThemedIcon } from '../ui/FlatIcon';

/**
 * 水文分析子页内容（HydrologyPanelBody）
 *
 * 作为右侧「分析工具」容器的内嵌子页渲染，不自行创建浮窗外壳。
 * 顶部为 DEM 数据选择，标题下方为 6 个水文工具子标签（填洼 / 流向 / 流量 /
 * 河网提取 / 集水区 / 河网矢量化），全部默认内嵌，无需用户自行吸附。
 */

// ---------------------------------------------------------------- 工具元数据

interface HydroToolMeta {
  id: HydroToolId;
  icon: string;
  name: string;
  desc: string;
  color: string;
}

export const HYDRO_TOOLS: HydroToolMeta[] = [
  {
    id: 'fill',
    icon: '🩹',
    name: '填洼',
    desc: 'Priority-Flood 填平洼地，消除汇水陷阱',
    color: 'bg-warning',
  },
  {
    id: 'flowdir',
    icon: '🧭',
    name: '流向',
    desc: 'D8 最陡下降法计算每个像元的水流方向',
    color: 'bg-primary',
  },
  {
    id: 'flowacc',
    icon: '🌊',
    name: '流量',
    desc: '沿流向累计上游汇水像元数（汇流累积量）',
    color: 'bg-primary',
  },
  {
    id: 'stream',
    icon: '🏞️',
    name: '河网提取',
    desc: '按流量阈值提取栅格河网并按河段编号',
    color: 'bg-primary',
  },
  {
    id: 'watershed',
    icon: '⛰️',
    name: '集水区',
    desc: '捕捉出水口追踪集水区，或自动划分盆域',
    color: 'bg-success',
  },
  {
    id: 'stream2feature',
    icon: '➰',
    name: '河网矢量化',
    desc: '栅格河网转为矢量线要素（支持简化）',
    color: 'bg-primary',
  },
  {
    id: 'hand',
    icon: '📏',
    name: 'HAND',
    desc: '沿 D8 下游累积高差，计算距最近河道的高度',
    color: 'bg-primary',
  },
  {
    id: 'inundation',
    icon: '🌊',
    name: '淹没模拟',
    desc: '给定水位，用原始 DEM 算深度并做连通性过滤',
    color: 'bg-error',
  },
];

const TOOL_META: Record<HydroToolId, HydroToolMeta> = Object.fromEntries(
  HYDRO_TOOLS.map((t) => [t.id, t])
) as Record<HydroToolId, HydroToolMeta>;

/** 工具 → 诊断事件（教学任务触发用） */
const TOOL_ACTION: Record<HydroToolId, DiagnosisAction> = {
  fill: 'HYDRO_FILL_SINKS',
  flowdir: 'HYDRO_FLOW_DIRECTION',
  flowacc: 'HYDRO_FLOW_ACCUMULATION',
  stream: 'HYDRO_STREAM_EXTRACT',
  watershed: 'HYDRO_WATERSHED_EXTRACT',
  stream2feature: 'HYDRO_STREAM_TO_FEATURE',
  hand: 'HYDRO_HAND',
  inundation: 'HYDRO_INUNDATION',
};

/** 水文子工具 → 统一结果卡工具 key */
const TOOL_KEY: Record<HydroToolId, AnalysisToolKey> = {
  fill: 'hydro-fill',
  flowdir: 'hydro-flowdir',
  flowacc: 'hydro-flowacc',
  stream: 'hydro-stream',
  watershed: 'hydro-watershed',
  stream2feature: 'hydro-stream2feature',
  hand: 'hydro-hand',
  inundation: 'hydro-inundation',
};

const TOOL_KEY_TO_HYDRO: Record<string, HydroToolId> = Object.fromEntries(
  Object.entries(TOOL_KEY).map(([hydro, key]) => [key, hydro as HydroToolId])
) as Record<string, HydroToolId>;

/** 失败修复动作 */
const TOOL_FIXES: Record<HydroToolId, string[]> = {
  fill: ['确认 DEM 已载入且范围完整', '检查 DEM 是否有大片 NoData 孔洞', '换一个更规整的 DEM 后重试'],
  flowdir: ['先加载 DEM', '必要时先执行「填洼」', '检查 DEM 边缘 NoData 是否过多'],
  flowacc: ['先执行「流向」', '检查流向是否大面积指向图外', '确认 DEM 范围完整后重试'],
  stream: ['把阈值调小到最大累积的 0.5% 左右', '先执行「汇流累积」', '检查汇流累积是否全为 1'],
  watershed: ['把出水口点选在河道像元上', '经度在前、纬度在后，确认没有写反', '或改用「自动盆域划分」'],
  stream2feature: ['先执行「河网提取」', '把阈值调小避免河网为空', '把简化容差调到 0.5–1 个像元'],
  hand: ['先载入 DEM', '把河网阈值调小后重试', '检查 DEM 是否有大片 NoData'],
  inundation: ['先载入 DEM 并提取河网', '把河道水深 d0 调大', '保持连通性开启'],
};

/** 订阅 hydroManager 变化（强制刷新渲染） */
function useHydroTick(): void {
  const [, setTick] = useState(0);
  useEffect(() => hydroManager.subscribe(() => setTick((t) => t + 1)), []);
}

// ---------------------------------------------------------------- 子页内容

export interface HydroDemLayerInfo {
  id: string;
  name: string;
  cols: number;
  rows: number;
}

interface HydrologyPanelBodyProps {
  demLayers: HydroDemLayerInfo[];
  loadedLayerId: string | null;
  onLoadDem: (layerId: string) => void;
  map: LeafletMap | null;
  onAddRasterResult: (name: string, dataUrl: string, bbox: [number, number, number, number], raster?: RasterGrid) => void;
  onAddVectorResult: (name: string, geojson: GeoJSON.FeatureCollection<GeoJSON.LineString>) => void;
  onZoomToBbox: (bbox: [number, number, number, number]) => void;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
}

export function HydrologyPanelBody({
  demLayers,
  loadedLayerId,
  onLoadDem,
  map,
  onAddRasterResult,
  onAddVectorResult,
  onZoomToBbox,
  onOpenGuide,
}: HydrologyPanelBodyProps) {
  useHydroTick();

  const mgr = hydroManager;
  const stats = mgr.demStats();

  const [activeTool, setActiveTool] = useState<HydroToolId>('fill');
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThreshold] = useState<string>(String(mgr.threshold));
  const [simplifyTol, setSimplifyTol] = useState<string>('0');
  const [mode, setMode] = useState<'auto' | 'outlet'>('auto');
  const [outletLng, setOutletLng] = useState<string>('');
  const [outletLat, setOutletLat] = useState<string>('');
  const [picking, setPicking] = useState(false);
  const [waterMode, setWaterMode] = useState<'depth' | 'wse'>('depth');
  const [channelDepth, setChannelDepth] = useState<string>('2');
  const [wseValue, setWseValue] = useState<string>('');
  const [connectivity, setConnectivity] = useState<boolean>(true);

  const { slots, pushCard, pushFailure, updateSlot } = useToolCards(
    [
      'hydro-fill',
      'hydro-flowdir',
      'hydro-flowacc',
      'hydro-stream',
      'hydro-watershed',
      'hydro-stream2feature',
      'hydro-hand',
      'hydro-inundation',
    ],
    {
      onRestore: (record) => {
        const hydroTool = TOOL_KEY_TO_HYDRO[record.tool];
        if (hydroTool) setActiveTool(hydroTool);
      },
    }
  );

  const meta = TOOL_META[activeTool];

  // 水文埋点辅助
  const emitHydro = (action: DiagnosisAction, extra: Record<string, unknown> = {}) => {
    diagnosisBus.emit({
      projectId: 'hydro',
      action,
      target: `hydro_${action.toLowerCase()}`,
      parameters: { tool: activeTool, ...extra },
      metadata: { source: 'user' },
    });
  };

  // 出水口地图点选（利用 App 传入的地图实例）
  useEffect(() => {
    if (activeTool !== 'watershed' || !map || !picking) return;
    const onClick = (e: { latlng: { lng: number; lat: number } }) => {
      setOutletLng(e.latlng.lng.toFixed(6));
      setOutletLat(e.latlng.lat.toFixed(6));
      setPicking(false);
    };
    map.on('click', onClick);
    const container = map.getContainer();
    const prevCursor = container.style.cursor;
    container.style.cursor = 'crosshair';
    return () => {
      map.off('click', onClick);
      container.style.cursor = prevCursor;
    };
  }, [activeTool, map, picking]);

  const running = mgr.running === activeTool;
  const busy = mgr.running !== null;
  const demReady = mgr.grid !== null;

  const run = useCallback(async () => {
    const tool = activeTool;
    const startedAt = performance.now();
    const demName = demLayers.find((l) => l.id === loadedLayerId)?.name ?? 'DEM';
    const toolMeta = TOOL_META[tool];
    const fail = (message: string, fixes = TOOL_FIXES[tool]) => {
      setError(message);
      pushFailure(TOOL_KEY[tool], `${toolMeta.name}失败`, message, fixes, undefined, {
        layerName: demName,
        durationMs: performance.now() - startedAt,
      });
    };
    setError(null);
    const params: Parameters<typeof hydroManager.runTool>[1] = {};
    if (tool === 'stream') {
      params.threshold = Number(threshold) || 1000;
    }
    if (tool === 'hand' || tool === 'inundation') {
      params.threshold = Number(threshold) || 1000;
    }
    if (tool === 'inundation') {
      params.waterLevelMode = waterMode;
      params.connectivity = connectivity;
      if (waterMode === 'depth') {
        const d0 = Number(channelDepth);
        if (!Number.isFinite(d0) || d0 <= 0) {
          fail('河道水深 d0 必须为正数（m）', ['把 d0 设为 1 / 2 / 3 m 做情景对比', '或切换到绝对水面高程 H0 模式']);
          return;
        }
        params.channelDepth = d0;
      } else {
        const h0 = Number(wseValue);
        if (!wseValue.trim() || !Number.isFinite(h0)) {
          fail('请填写绝对水面高程 H0（m）', ['H0 必须在水面高程范围内', '或改回河道水深 d0 模式']);
          return;
        }
        params.waterSurfaceElev = h0;
      }
    }
    if (tool === 'stream2feature') {
      params.simplifyTolerance = Number(simplifyTol) || 0;
      params.threshold = Number(threshold) || undefined;
    }
    if (tool === 'watershed') {
      params.autoBasins = mode === 'auto';
      if (mode === 'outlet') {
        const lngText = outletLng.trim();
        const latText = outletLat.trim();
        const lng = Number(lngText);
        const lat = Number(latText);
        if (!lngText || !latText || !Number.isFinite(lng) || !Number.isFinite(lat)) {
          fail('请先点选或输入出水口经纬度', [
            '在地图上点选出水口位置',
            '或输入范围内有效的经纬度（经度在前）',
            '确认 DEM 已载入',
          ]);
          return;
        }
        if (!mgr.grid) {
          fail('DEM 尚未载入，无法计算集水区', [
            '在「DEM 数据源」下拉中重新选择 DEM',
            '确认 DEM 图层类型正确且已加载完成',
          ]);
          return;
        }
        const cell = lngLatToCell(mgr.grid, lng, lat);
        if (!cell) {
          fail('出水口位于 DEM 范围之外', TOOL_FIXES.watershed);
          return;
        }
        params.outlet = { row: cell[0], col: cell[1] };
      }
    }
    try {
      // 判断是否需要级联自动补跑前置工具（@hydro 主单例内部自动补齐）
      const PRE: Partial<Record<HydroToolId, HydroToolId>> = {
        flowdir: 'fill',
        flowacc: 'flowdir',
        stream: 'flowacc',
        watershed: 'flowacc',
        stream2feature: 'stream',
        hand: 'stream',
        inundation: 'stream',
      };
      const need = PRE[tool];
      const cascaded = need ? !mgr.hasResult(need) : false;
      const outputs: string[] = [];
      await hydroManager.runTool(tool, params, (output) => {
        outputs.push(output.name);
        if (output.kind === 'raster') {
          onAddRasterResult(output.name, output.dataUrl, output.bbox, output.grid);
          onZoomToBbox(output.bbox);
        } else {
          onAddVectorResult(output.name, output.geojson);
        }
      });
      if (cascaded) {
        emitHydro('HYDRO_CASCADE', { autoCompletedPrior: need, tool });
      }
      diagnosisBus.emit({
        projectId: 'project-1',
        action: TOOL_ACTION[tool],
        target: `hydro_${tool}`,
        parameters: { ...params, cascaded },
        metadata: { source: 'user' },
      });

      const summary = hydroManager.summaries[tool];
      const elapsed = performance.now() - startedAt;
      const statMetrics = (summary?.stats ?? []).map((s) => ({ label: s.label, value: s.value }));
      if (tool === 'watershed') {
        statMetrics.unshift({ label: '集水区数', value: String(hydroManager.basinCount) });
      }
      const paramList: Array<{ label: string; value: string }> = [
        { label: 'DEM 图层', value: demName },
      ];
      if (tool === 'stream') paramList.push({ label: '汇流阈值', value: `${threshold} 像元` });
      if (tool === 'hand' || tool === 'inundation') {
        paramList.push({ label: '河网阈值', value: `${threshold} 像元` });
      }
      if (tool === 'inundation') {
        paramList.push({
          label: '水位设定',
          value:
            waterMode === 'depth'
              ? `河道水深 d0 = ${Number(channelDepth).toFixed(2)} m`
              : `水面高程 H0 = ${Number(wseValue).toFixed(2)} m`,
        });
        paramList.push({ label: '连通性过滤', value: connectivity ? '开' : '关' });
      }
      if (tool === 'watershed') {
        paramList.push({ label: '划分模式', value: mode === 'auto' ? '自动盆域' : '指定出水口' });
        if (mode === 'outlet') {
          paramList.push({ label: '出水口', value: `${outletLng}, ${outletLat}` });
        }
      }
      if (tool === 'stream2feature') {
        paramList.push({ label: '简化容差', value: Number(simplifyTol) > 0 ? `${simplifyTol}°` : '不简化' });
        paramList.push({ label: '汇流阈值', value: `${threshold} 像元` });
      }
      paramList.push({ label: '前置结果', value: cascaded ? '自动补齐' : '复用已有' });

      const warningsByTool: Record<HydroToolId, string[]> = {
        fill: ['填洼会改变高程，结果只用于水文，不要当作原始 DEM 使用。'],
        flowdir: ['D8 只取最陡一个方向，平缓区路径可能被人为拉直。'],
        flowacc: ['累积值是相对上游像元数，不是真实流量。'],
        stream: [`河网随阈值变化；本次阈值 ${threshold} 像元，换阈值河网形态会变。`],
        watershed: ['集水区边界依赖流向，流向错误会直接反映为边界错误。'],
        stream2feature: ['矢量河网仍是阈值提取结果，不是实测河流中心线。'],
        hand: [
          'HAND 是相对高差，不等于水深；水深要用原始 DEM 与水面高程相减。',
          '不汇入河网的像元不参与 HAND，避免虚假连通。',
        ],
        inundation: [
          '这是情景模拟，不是洪水预报；无实测水位率定时只能做相对比较。',
          '均匀水位假设在山区会高估上游、低估下游。',
          '深度用原始 DEM 计算，填洼面只用于路由。',
        ],
      };
      const nextByTool: Record<HydroToolId, string[]> = {
        fill: ['继续做流向', '做汇流累积', '河网提取'],
        flowdir: ['做汇流累积', '河网提取', '集水区划分'],
        flowacc: ['河网提取', '集水区划分', '调整阈值对比河网密度'],
        stream: ['集水区划分', '河网转矢量', '水系制图'],
        watershed: ['集水区统计', '叠加河网', '布局制图导出'],
        stream2feature: ['河网长度统计', '水系制图', '布局制图导出'],
        hand: ['洪水淹没模拟', '深度分级', '风险区划'],
        inundation: ['深度分级', '淹没 × 土地利用影响统计', '风险区划'],
      };

      pushCard(
        {
          tool: TOOL_KEY[tool],
          title: `${toolMeta.name} · ${summary?.message ?? '完成'}`,
          method: `${toolMeta.desc}${cascaded ? `；缺少前置结果，已自动补齐 ${need}。` : '；复用已有前置结果。'}`,
          params: paramList,
          metrics: [
            ...statMetrics,
            { label: '产出图层', value: outputs.join('、') || '—' },
            { label: '耗时', value: formatAnalysisDuration(elapsed) },
          ],
          read: [
            `产出图层：${outputs.join('、') || '—'}。`,
            '水文结果依赖前置 DEM 与流向，前置有错会逐级放大。',
            '指标是本次运行的快照，换阈值/换 DEM 后要重新记录。',
          ],
          warnings: warningsByTool[tool],
          next: nextByTool[tool],
        },
        { layerName: demName, durationMs: elapsed }
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
      emitHydro('HYDRO_ERROR', { tool, message: e instanceof Error ? e.message : String(e) });
    }
  }, [activeTool, threshold, simplifyTol, mode, outletLng, outletLat, waterMode, channelDepth, wseValue, connectivity, mgr.grid, onAddRasterResult, onAddVectorResult, onZoomToBbox, demLayers, loadedLayerId, pushCard, pushFailure]);

  const summary: HydroRunSummary | undefined = mgr.summaries[activeTool];
  const progress = mgr.progress && mgr.progress.tool === activeTool ? mgr.progress : null;

  return (
    <div className="p-2.5 space-y-2.5" data-guide-anchor="hydro-panel">
      {/* DEM 数据选择 */}
      <section className="bg-surface rounded-lg border border-outline-variant p-2.5">
        <h3 className="text-xs font-semibold text-on-surface mb-2">选择 DEM 数据</h3>
        {demLayers.length === 0 ? (
          <p className="text-xs text-on-surface-variant leading-relaxed">
            当前项目没有 DEM 图层。请先通过地图管理器「+」加载数据（支持 GeoTIFF / ESRI ASCII Grid /
            SRTM HGT 等格式），再回到这里进行分析。
          </p>
        ) : (
          <select
            className="w-full text-sm border border-outline-variant rounded-md px-2 py-1.5 bg-surface focus:outline-none focus:ring-2 focus:ring-primary"
            value={loadedLayerId ?? ''}
            onChange={(e) => {
              if (e.target.value) {
                const picked = demLayers.find((l) => l.id === e.target.value);
                onLoadDem(e.target.value);
                diagnosisBus.emit({
                  projectId: 'hydro',
                  action: 'HYDRO_DEM_PICK',
                  target: 'hydro_dem_pick',
                  parameters: { dem: picked?.name ?? e.target.value, cols: picked?.cols ?? 0, rows: picked?.rows ?? 0 },
                  metadata: { source: 'user' },
                });
              }
            }}
          >
            <option value="" disabled>
              选择 DEM 图层…
            </option>
            {demLayers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}（{l.cols}×{l.rows}）
              </option>
            ))}
          </select>
        )}
        {mgr.grid && (
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {stats.map((s) => (
              <div key={s.label} className="flex justify-between gap-2">
                <dt className="text-on-surface-variant shrink-0">{s.label}</dt>
                <dd className="text-on-surface font-medium truncate">{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {/* 子标签（8 个水文工具，全部默认内嵌） */}
      <div
        className="flex gap-1 overflow-x-auto pb-1 -mx-0.5 px-0.5"
        onWheel={(e) => {
          // 鼠标滚轮横向滚动子标签：向下滚 = 向右滚
          const el = e.currentTarget;
          if (el.scrollWidth <= el.clientWidth) return;
          el.scrollLeft += e.deltaY;
        }}
      >
        {HYDRO_TOOLS.map((t) => {
          const done = mgr.hasResult(t.id);
          const isRunning = mgr.running === t.id;
          const active = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTool(t.id)}
              title={t.desc}
              className={`shrink-0 flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container'
              }`}
            >
              <ThemedIcon emoji={t.icon} size={12} />
              <span>{t.name}</span>
              {done && (
                <span className={active ? 'text-primary-foreground' : 'text-success'}>
                  <ThemedIcon name="check" emoji="✓" size={11} />
                </span>
              )}
              {isRunning && <span className="animate-pulse">…</span>}
            </button>
          );
        })}
      </div>

      {/* 当前工具说明 */}
      <p className="text-[11px] text-on-surface-variant leading-relaxed bg-surface border border-outline-variant rounded-lg p-2.5">
        {activeTool === 'fill' &&
          '填洼（Fill Sinks）：使用 Priority-Flood + ε 算法将 DEM 中低于下游出口的洼地填平，使每个像元都有下坡出路。填洼是流向 / 流量 / 河网等后续分析的前提。'}
        {activeTool === 'flowdir' &&
          '流向（Flow Direction）：D8 最陡下降法，为每个像元指定 8 邻域中最陡的下坡方向（ESRI 编码 1/2/4/8/16/32/64/128）。到达边界的像元视为流出。'}
        {activeTool === 'flowacc' &&
          '流量（Flow Accumulation）：沿流向把上游汇水像元数逐级累加，得到汇流累积量。数值越大代表汇水能力越强，常用于划定河网阈值。'}
        {activeTool === 'stream' &&
          '河网提取（Stream Extraction）：将汇流累积量大于阈值的像元判为河道，并按上游连续关系给河段编号（Stream Link）。阈值越小河网越密。'}
        {activeTool === 'watershed' &&
          '集水区（Watershed）：给定出水口时自动在附近捕捉汇流量最大的像元作为出口并追踪上游集水区；也可自动按边界出口划分全部盆域。'}
        {activeTool === 'stream2feature' &&
          '栅格河网矢量化（Stream to Feature）：沿 D8 连接把栅格河网转为矢量线要素（每段一条 LineString），可选用道格拉斯-普克算法简化顶点。结果以矢量图层入库。'}
        {activeTool === 'hand' &&
          'HAND（Height Above Nearest Drainage）：沿 D8 下游逐级累加相对下游的高差，直到最近河道像元，得到每个像元比河道高出多少米。用填洼面做路由、原始 DEM 做河道基准，避免水深被低估。'}
        {activeTool === 'inundation' &&
          '洪水淹没模拟：给定河道水深 d0（或绝对水面高程 H0），水面高程减原始 DEM 得到水深，再从河道出发做 8 邻域连通性 BFS，剔除与河道不连通的内陆洼地，输出淹没范围、深度、面积与体积。'}
      </p>

      {!demReady && (
        <div className="text-xs text-on-surface-variant bg-surface-container border border-outline-variant rounded-md px-2.5 py-2 leading-relaxed">
          当前没有已加载的 DEM 数据。请先在上方选择并载入 DEM，再运行本工具。
        </div>
      )}

      {/* 参数区 */}
      {activeTool === 'stream' && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2">
          <label className="block text-xs font-semibold text-on-surface">汇流累积阈值（像元数）</label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              className="flex-1 text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
              value={threshold}
              onChange={(e) => { setThreshold(e.target.value); emitHydro('HYDRO_PARAM_CHANGE', { param: 'threshold', value: e.target.value }); }}
            />
            <button
              type="button"
              className="text-xs px-2 py-1.5 rounded-md bg-surface-container hover:bg-surface-container-high text-on-surface shrink-0"
              onClick={() => { const v = String(mgr.suggestThreshold()); setThreshold(v); emitHydro('HYDRO_PARAM_CHANGE', { param: 'threshold', value: v, source: 'recommend' }); }}
              title="根据当前汇流累积量自动推荐"
            >
              推荐
            </button>
          </div>
          <p className="text-[11px] text-on-surface-variant">阈值越小，河网越密集；建议取最大汇流累积量的 0.1%~1%。</p>
        </div>
      )}

      {(activeTool === 'hand' || activeTool === 'inundation') && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2">
          <label className="block text-xs font-semibold text-on-surface">河网阈值（像元数）</label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              className="flex-1 text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
              value={threshold}
              onChange={(e) => {
                setThreshold(e.target.value);
                emitHydro('HYDRO_PARAM_CHANGE', { param: 'threshold', value: e.target.value });
              }}
            />
            <button
              type="button"
              className="text-xs px-2 py-1.5 rounded-md bg-surface-container hover:bg-surface-container-high text-on-surface shrink-0"
              onClick={() => {
                const v = String(mgr.suggestThreshold());
                setThreshold(v);
                emitHydro('HYDRO_PARAM_CHANGE', { param: 'threshold', value: v, source: 'recommend' });
              }}
            >
              推荐
            </button>
          </div>
          <p className="text-[11px] text-on-surface-variant">
            阈值决定河网密度，直接影响 HAND 基准与可淹没的河道范围。
          </p>
        </div>
      )}

      {activeTool === 'inundation' && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2.5">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setWaterMode('depth')}
              className={`flex-1 text-xs py-1.5 rounded-md border ${
                waterMode === 'depth'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface text-on-surface-variant border-outline-variant'
              }`}
            >
              河道水深 d0
            </button>
            <button
              type="button"
              onClick={() => setWaterMode('wse')}
              className={`flex-1 text-xs py-1.5 rounded-md border ${
                waterMode === 'wse'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-surface text-on-surface-variant border-outline-variant'
              }`}
            >
              绝对水面高程 H0
            </button>
          </div>

          {waterMode === 'depth' ? (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-on-surface">河道水深 d0（m）</label>
              <input
                type="number"
                step="any"
                min={0}
                className="w-full text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
                value={channelDepth}
                onChange={(e) => setChannelDepth(e.target.value)}
              />
              <p className="text-[11px] text-on-surface-variant">
                水面高程 = 汇入河道基准高程 + d0；建议做 1 / 2 / 3 m 情景对比。
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-on-surface">水面高程 H0（m）</label>
              <input
                type="number"
                step="any"
                className="w-full text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
                value={wseValue}
                onChange={(e) => setWseValue(e.target.value)}
                placeholder="例如 320"
              />
              <p className="text-[11px] text-on-surface-variant">
                所有像元共用同一水面高程，只有与河道连通的低地会被淹没。
              </p>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-on-surface">
            <input
              type="checkbox"
              checked={connectivity}
              onChange={(e) => setConnectivity(e.target.checked)}
            />
            连通性过滤（推荐开启，剔除内陆洼地）
          </label>
        </div>
      )}

      {activeTool === 'watershed' && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2.5">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setMode('auto'); emitHydro('HYDRO_OUTLET_MODE', { mode: 'auto' }); }}
              className={`flex-1 text-xs py-1.5 rounded-md border ${
                mode === 'auto' ? 'bg-primary text-primary-foreground border-primary' : 'bg-surface text-on-surface-variant border-outline-variant'
              }`}
            >
              自动盆域划分
            </button>
            <button
              type="button"
              onClick={() => { setMode('outlet'); emitHydro('HYDRO_OUTLET_MODE', { mode: 'outlet' }); }}
              className={`flex-1 text-xs py-1.5 rounded-md border ${
                mode === 'outlet' ? 'bg-primary text-primary-foreground border-primary' : 'bg-surface text-on-surface-variant border-outline-variant'
              }`}
            >
              指定出水口
            </button>
          </div>
          {mode === 'auto' ? (
            <p className="text-[11px] text-on-surface-variant">
              沿 DEM 边界自动寻找流出出口，分别追踪每个出口控制的上游盆域（类似 ArcGIS「按流域盆地划分」）。
            </p>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => { setPicking((p) => !p); if (!picking) emitHydro('HYDRO_OUTLET_MODE', { mode: 'outlet', picking: true }); }}
                className={`w-full text-xs py-1.5 rounded-md border ${
                  picking
                    ? 'bg-warning text-primary-foreground border-warning animate-pulse'
                    : 'bg-surface text-on-surface border-outline-variant hover:border-primary'
                }`}
              >
                {picking ? (
                '请在地图上点击出水口位置…（点击取消）'
              ) : (
                <>
                  <ThemedIcon name="pin" emoji="📍" size={12} className="inline-block align-[-1px] mr-1" />
                  在地图上点选出水口
                </>
              )}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  placeholder="经度"
                  className="text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
                  value={outletLng}
                  onChange={(e) => setOutletLng(e.target.value)}
                />
                <input
                  type="number"
                  step="any"
                  placeholder="纬度"
                  className="text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
                  value={outletLat}
                  onChange={(e) => setOutletLat(e.target.value)}
                />
              </div>
              <p className="text-[11px] text-on-surface-variant">
                将自动捕捉半径 5 像元内汇流量最大的像元作为真实出水口。
              </p>
            </div>
          )}
        </div>
      )}

      {activeTool === 'stream2feature' && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2">
          <label className="block text-xs font-semibold text-on-surface">简化容差（度，0 = 不简化）</label>
          <input
            type="number"
            step="any"
            min={0}
            className="w-full text-sm border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
            value={simplifyTol}
            onChange={(e) => { setSimplifyTol(e.target.value); emitHydro('HYDRO_PARAM_CHANGE', { param: 'simplifyTolerance', value: e.target.value }); }}
          />
          <div className="text-[11px] text-on-surface-variant space-y-1">
            <p>前置状态：{mgr.streamLink ? `河网已提取（${mgr.segmentCount} 个河段）` : '尚未提取河网，运行时将自动按阈值提取'}</p>
            {mgr.streamLink && (
              <p>阈值：{mgr.threshold} 像元（可在「河网提取」标签调整后重跑）</p>
            )}
          </div>
        </div>
      )}

      {/* 前置依赖提示 */}
      {!mgr.filled && activeTool !== 'fill' && (
        <p className="text-[11px] text-warning bg-warning/10 border border-warning/30 rounded-md px-2.5 py-1.5">
          首次运行时将自动执行前置步骤：填洼 → 流向{activeTool !== 'flowdir' ? ' → 流量' : ''}，耗时可能稍长。
        </p>
      )}

      {/* 运行按钮 */}
      <button
        type="button"
        disabled={busy || !demReady}
        onClick={run}
        className={`w-full py-2 rounded-lg text-sm font-semibold transition-colors ${
          busy || !demReady
            ? 'bg-surface-container-highest text-on-surface-variant cursor-not-allowed'
            : `${meta.color} text-primary-foreground hover:opacity-90 active:scale-[0.99]`
        }`}
      >
        {running ? '分析中…' : mgr.hasResult(activeTool) ? '重新运行' : `运行${meta.name}`}
      </button>

      {/* 进度 */}
      {progress && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-on-surface-variant">
            <span>{progress.stage}</span>
            <span>{Math.round(progress.percent)}%</span>
          </div>
          <div className="h-2 bg-surface-container-highest rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{ width: `${Math.max(2, progress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* 错误（若已有失败卡则不重复展示） */}
      {error && !slots[TOOL_KEY[activeTool]]?.failure && (
        <div className="text-xs text-error bg-error/10 border border-error/30 rounded-md px-2.5 py-2">
          {error}
        </div>
      )}

      {/* 结果 */}
      {summary && !running && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5">
          <div className="flex items-center gap-1.5 mb-2">
            <span className="text-success"><ThemedIcon name="check" emoji="✓" size={12} /></span>
            <span className="text-xs font-semibold text-on-surface">{summary.message}</span>
          </div>
          <dl className="space-y-1">
            {summary.stats.map((s) => (
              <div key={s.label} className="flex justify-between gap-3 text-xs">
                <dt className="text-on-surface-variant shrink-0">{s.label}</dt>
                <dd className="text-on-surface font-medium text-right">{s.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <AnalysisCardSlot
        slot={slots[TOOL_KEY[activeTool]]}
        onOpenGuide={onOpenGuide}
        onUpdateSlot={updateSlot}
      />

      {/* 说明 */}
      <section className="bg-primary-container border border-outline-variant rounded-lg p-2.5">
        <p className="text-[11px] text-primary leading-relaxed">
          各工具可自由切换、并行使用，不必按顺序操作。运行某工具时若缺少前置结果（如直接运行「流量」），
          系统会自动补齐「填洼 → 流向」等前置步骤。分析流程也可通过「教学任务」面板按步骤引导完成。
        </p>
      </section>
    </div>
  );
}
