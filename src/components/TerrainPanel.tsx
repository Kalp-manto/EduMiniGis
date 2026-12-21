/**
 * TerrainPanel — 独立的坡度 / 坡向分析面板
 *
 * 此前坡度、坡向只能作为「DEM 分析」的渲染样式，或在植物生态分析中自动生成，
 * 缺少单独的分析入口与可入库的产物。本面板提供：
 *   - 选择 DEM 图层；
 *   - 坡度：3×3 Horn 邻域计算，可选「度」或「百分比」单位；
 *   - 坡向：正北=0、顺时针 0~360，并给出八方位占比；
 *   - 结果保存到图层管理器（连续色带渲染），并触发 DEM_SLOPE_CALCULATE / DEM_ASPECT_CALCULATE
 *     诊断事件，保证山核桃等情景任务的目标判定依然有效。
 */
import { useMemo, useState } from 'react';
import type { Layer } from '../types';
import type { RasterGrid } from '../types/raster';
import { gridFromDEM, buildStats, isNoData } from '../utils/raster/rasterGrid';
import { slopeRasterFromGrid, aspectRasterFromGrid } from '../utils/plantFactors';
import { describeImportResolution } from '../utils/raster/rasterProbe';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { useToolCards } from '../analysis/useToolCards';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';

/** 八方位（与坡向角对应：每 45° 一档，正北居中） */
const DIRECTIONS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

type SlopeUnit = 'deg' | 'percent';

interface TerrainPanelProps {
  layers: Layer[];
  onAddLayer: (layer: Layer) => void;
  onSelectLayer?: (id: string | null) => void;
  /** 重新计算时先清掉同前缀旧图层，避免重复堆积 */
  onRemoveLayer?: (id: string) => void;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
}

interface SlopeSummary {
  unit: SlopeUnit;
  min: number;
  max: number;
  mean: number;
  validCount: number;
}

interface AspectSummary {
  validCount: number;
  bins: { dir: string; ratio: number }[];
}

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

/** 经纬度像元 → 约算米制尺寸（用于结果卡说明坡度灵敏度） */
function cellSizeMeters(grid: RasterGrid): { x: number; y: number } {
  const centerLat = ((grid.bbox[1] + grid.bbox[3]) / 2) * (Math.PI / 180);
  return {
    x: Math.abs(grid.cellSize.x) * 111320 * Math.cos(centerLat),
    y: Math.abs(grid.cellSize.y) * 110574,
  };
}

function formatCellSize(grid: RasterGrid): string {
  const { x, y } = cellSizeMeters(grid);
  const one = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${v.toFixed(0)} m`);
  return `${one(x)} × ${one(y)}`;
}

/** 度 → 百分比坡度（tanθ × 100），NoData 保持原值 */
function slopeToPercent(grid: RasterGrid, name: string): RasterGrid {
  const data = new Float32Array(grid.data.length);
  for (let i = 0; i < data.length; i++) {
    const v = grid.data[i] as number;
    data[i] = isNoData(v, grid.noDataValue) ? NaN : Math.tan((v * Math.PI) / 180) * 100;
  }
  return { ...grid, data, noDataValue: NaN, name };
}

/** 坡向八方位占比统计（按 45° 分箱，正北居中） */
function aspectBins(grid: RasterGrid): AspectSummary {
  const counts = new Array(8).fill(0);
  let validCount = 0;
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i] as number;
    if (isNoData(v, grid.noDataValue)) continue;
    validCount++;
    const idx = Math.round(v / 45) % 8;
    counts[idx] += 1;
  }
  return {
    validCount,
    bins: DIRECTIONS.map((dir, i) => ({
      dir,
      ratio: validCount > 0 ? (counts[i] / validCount) * 100 : 0,
    })),
  };
}

export default function TerrainPanel({
  layers,
  onAddLayer,
  onSelectLayer,
  onRemoveLayer,
  onOpenGuide,
}: TerrainPanelProps) {
  const [demId, setDemId] = useState('');
  const [slopeUnit, setSlopeUnit] = useState<SlopeUnit>('deg');
  const [slopeSummary, setSlopeSummary] = useState<SlopeSummary | null>(null);
  const [aspectSummary, setAspectSummary] = useState<AspectSummary | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const { slots, pushCard, pushFailure, updateSlot } = useToolCards(['slope', 'aspect']);

  const demLayers = useMemo(() => layers.filter((l) => l.type === 'dem' && !!l.demData), [layers]);
  const activeLayer = useMemo(
    () => demLayers.find((l) => l.id === demId) ?? demLayers[0] ?? null,
    [demLayers, demId]
  );

  /** 清掉同类旧图层，保证重复计算不会越堆越多 */
  const removeByPrefix = (prefix: string) => {
    if (!onRemoveLayer) return;
    layers.filter((l) => l.id.startsWith(prefix)).forEach((l) => onRemoveLayer(l.id));
  };

  /** 把派生栅格保存为图层（连续色带） */
  const addTerrainLayer = (
    grid: RasterGrid,
    opts: { idPrefix: string; label: string; stops: (typeof PRESETS)[keyof typeof PRESETS] }
  ) => {
    const url = renderGridToImage(grid, { stops: opts.stops });
    if (!url) return;
    removeByPrefix(opts.idPrefix);
    const layerId = `${opts.idPrefix}${Date.now()}`;
    onAddLayer({
      id: layerId,
      name: `${activeLayer?.name ?? 'DEM'} - ${opts.label}`,
      type: 'raster',
      visible: true,
      opacity: 1,
      features: [],
      rasterUrl: url,
      rasterData: grid,
      rasterKind: 'continuous',
      bounds: toBounds(grid.bbox),
    });
    onSelectLayer?.(layerId);
  };

  const runSlope = () => {
    const startedAt = performance.now();
    if (!activeLayer?.demData) {
      const reason = '当前没有可用的 DEM 图层，坡度无法计算。';
      setMsg(reason);
      pushFailure(
        'slope',
        '坡度无法计算',
        reason,
        [
          '在「示例数据」中加载「杭州天目山 DEM」',
          '或在图层面板导入 GeoTIFF / ASC 高程数据',
          '确认选中的图层类型为 DEM，而不是普通栅格',
        ],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const base = gridFromDEM(activeLayer.demData, activeLayer.name);
      const deg = slopeRasterFromGrid(base, `${activeLayer.name} 坡度`);
      const grid = slopeUnit === 'percent' ? slopeToPercent(deg, `${activeLayer.name} 坡度%`) : deg;
      const st = buildStats(grid);
      addTerrainLayer(grid, {
        idPrefix: 'terrain-slope-',
        label: slopeUnit === 'percent' ? '坡度（%）' : '坡度（°）',
        stops: PRESETS.default,
      });
      setSlopeSummary({
        unit: slopeUnit,
        min: st.min,
        max: st.max,
        mean: st.mean,
        validCount: st.validCount,
      });
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_SLOPE_CALCULATE',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          unit: slopeUnit,
          minSlope: Number(st.min.toFixed(2)),
          maxSlope: Number(st.max.toFixed(2)),
          meanSlope: Number(st.mean.toFixed(2)),
          validCount: st.validCount,
        },
        metadata: { source: 'user' },
      });
      setMsg('坡度计算完成，已加入图层管理器。');

      const symbol = slopeUnit === 'deg' ? '°' : '%';
      const total = grid.width * grid.height;
      const invalidRatio = total > 0 ? (st.missingCount / total) * 100 : 0;
      const warnings: string[] = [];
      if (invalidRatio > 15) {
        warnings.push(`无效像元占比 ${invalidRatio.toFixed(1)}%，偏高；检查 DEM 边缘 NoData 或范围是否过小。`);
      }
      if (st.mean < 1) {
        warnings.push('研究区平均坡度不足 1°，整体接近平地，坡度差异可能不具业务意义。');
      }
      pushCard(
        {
          tool: 'slope',
          title: `坡度分析（${slopeUnit === 'deg' ? '度' : '百分比'}）`,
          method: `在 ${activeLayer.name} 上使用 3×3 Horn 邻域计算每个像元的高程变化率，输出${
            slopeUnit === 'deg' ? '度' : '百分比'
          }。`,
          params: [
            { label: 'DEM 图层', value: activeLayer.name },
            { label: '输出单位', value: slopeUnit === 'deg' ? '度（°）' : '百分比（%）' },
            { label: '算法', value: '3×3 Horn（含纬度 cos 修正）' },
            { label: '像元尺寸', value: formatCellSize(base) },
          ],
          metrics: [
            { label: '输出单位', value: slopeUnit === 'deg' ? '度（°）' : '百分比（%）' },
            { label: '平均坡度', value: `${st.mean.toFixed(2)}${symbol}` },
            { label: '最大坡度', value: `${st.max.toFixed(2)}${symbol}` },
            {
              label: '中位数坡度',
              value: `${st.median.toFixed(2)}${symbol}`,
              hint: '比平均值更抗极端值',
            },
            {
              label: '无效像元占比',
              value: `${invalidRatio.toFixed(1)}%`,
              hint: '边缘与 NoData 邻域无法计算',
              tone: invalidRatio > 15 ? 'warn' : 'normal',
            },
            { label: '像元尺寸', value: formatCellSize(base) },
            { label: '有效像元', value: st.validCount.toLocaleString() },
          ],
          read: [
            `中位数 ${st.median.toFixed(2)}${symbol} 更能代表研究区典型坡度；最大值 ${st.max.toFixed(
              2
            )}${symbol} 通常是局部陡坎。`,
            '像元尺寸直接决定坡度灵敏度：像元越粗，坡度被平均得越平缓。',
            '结果只反映 DEM 的高程变化，DEM 噪声会被放大成假陡坡。',
          ],
          warnings,
          next: ['继续做坡向分析', '把坡度作为植物适宜性因子', '按坡度分级做水土保持分区', '布局制图导出'],
        },
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      const reason = '坡度计算失败：' + (e as Error).message;
      setMsg(reason);
      pushFailure(
        'slope',
        '坡度计算失败',
        reason,
        ['确认 DEM 的有效像元不是全空', '检查 DEM 像元尺寸是否有效', '换一个范围更规整的 DEM 后重试'],
        undefined,
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } finally {
      setBusy(false);
    }
  };

  const runAspect = () => {
    const startedAt = performance.now();
    if (!activeLayer?.demData) {
      const reason = '当前没有可用的 DEM 图层，坡向无法计算。';
      setMsg(reason);
      pushFailure(
        'aspect',
        '坡向无法计算',
        reason,
        [
          '在「示例数据」中加载「杭州天目山 DEM」',
          '或在图层面板导入 GeoTIFF / ASC 高程数据',
          '确认选中的图层类型为 DEM，而不是普通栅格',
        ],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const base = gridFromDEM(activeLayer.demData, activeLayer.name);
      const grid = aspectRasterFromGrid(base, `${activeLayer.name} 坡向`);
      const summary = aspectBins(grid);
      addTerrainLayer(grid, {
        idPrefix: 'terrain-aspect-',
        label: '坡向（方位）',
        stops: PRESETS.aspect,
      });
      setAspectSummary(summary);
      const dominant = summary.bins.reduce((a, b) => (b.ratio > a.ratio ? b : a), summary.bins[0]);
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_ASPECT_CALCULATE',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          validCount: summary.validCount,
          dominantAspect: dominant.dir,
          dominantRatio: Number(dominant.ratio.toFixed(1)),
        },
        metadata: { source: 'user' },
      });
      setMsg('坡向计算完成，已加入图层管理器。');

      const total = grid.width * grid.height;
      const invalidRatio = total > 0 ? (grid.data.length - summary.validCount) / total * 100 : 0;
      const slopeGrid = slopeRasterFromGrid(base, `${activeLayer.name} 坡度（坡向辅助）`);
      let flat = 0;
      for (let i = 0; i < slopeGrid.data.length; i += 1) {
        const v = slopeGrid.data[i] as number;
        if (!isNoData(v, slopeGrid.noDataValue) && v < 2) flat += 1;
      }
      const flatRatio = summary.validCount > 0 ? (flat / summary.validCount) * 100 : 0;
      const warnings: string[] = [];
      if (flatRatio > 30) {
        warnings.push(`平缓像元占比 ${flatRatio.toFixed(1)}%，这些像元的坡向没有实际意义。`);
      }
      if (dominant.ratio < 30) {
        warnings.push('八方位占比较分散，主导坡向不足以代表整体朝向。');
      }
      pushCard(
        {
          tool: 'aspect',
          title: '坡向分析（八方位）',
          method: `把 ${activeLayer.name} 的 3×3 最大下坡方向归入八方位，统计各方位的像元占比。`,
          params: [
            { label: 'DEM 图层', value: activeLayer.name },
            { label: '输出形式', value: '八方位（N/NE/E…）' },
            { label: '算法', value: '3×3 邻域最大下坡方向' },
            { label: '像元尺寸', value: formatCellSize(base) },
          ],
          metrics: [
            { label: '输出形式', value: '八方位' },
            { label: '主导坡向', value: dominant.dir },
            { label: '主导占比', value: `${dominant.ratio.toFixed(1)}%` },
            {
              label: '平缓像元占比',
              value: `${flatRatio.toFixed(1)}%`,
              hint: '坡度 < 2° 的像元，方向无意义',
              tone: flatRatio > 30 ? 'warn' : 'normal',
            },
            {
              label: '无效像元占比',
              value: `${invalidRatio.toFixed(1)}%`,
              hint: '边缘与 NoData 邻域',
            },
            { label: '像元尺寸', value: formatCellSize(base) },
            { label: '有效像元', value: summary.validCount.toLocaleString() },
          ],
          read: [
            `主导坡向为${dominant.dir}，占有效像元的 ${dominant.ratio.toFixed(1)}%。`,
            '坡向是局部 3×3 方向，不代表整座山体的朝向。',
            '平缓像元占比越高，方位统计越不可靠。',
          ],
          warnings,
          next: ['做光照 / 日照分析', '把坡向作为植被适宜性因子', '按坡向分区统计', '布局制图导出'],
        },
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      const reason = '坡向计算失败：' + (e as Error).message;
      setMsg(reason);
      pushFailure(
        'aspect',
        '坡向计算失败',
        reason,
        ['确认 DEM 的有效像元不是全空', '检查 DEM 是否有可分辨起伏', '换一个范围更规整的 DEM 后重试'],
        undefined,
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } finally {
      setBusy(false);
    }
  };

  if (!demLayers.length) {
    return (
      <div className="bg-surface text-on-surface rounded-lg p-4 h-full overflow-y-auto">
        <h3 className="text-lg font-semibold mb-3">坡度坡向分析</h3>
        <p className="text-sm text-on-surface-variant">当前未加载 DEM 数据，无法计算坡度 / 坡向。</p>
        <div className="mt-3 text-xs text-on-surface-variant space-y-1">
          <p>可先通过右侧「示例数据」加载「杭州天目山 DEM」，或导入 GeoTIFF / ASC 高程数据。</p>
        </div>
      </div>
    );
  }

  const fmt = (v: number, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '-');

  return (
    <div className="bg-surface text-on-surface rounded-lg p-4 h-full overflow-y-auto" data-case-guide="terrain-panel">
      <h3 className="text-lg font-semibold mb-3">坡度坡向分析</h3>

      {/* DEM 数据源 */}
      <div className="bg-surface-container rounded p-3 mb-3">
        <label className="block text-xs text-on-surface-variant mb-1">选择 DEM 数据源</label>
        <select
          value={activeLayer?.id ?? ''}
          onChange={(e) => setDemId(e.target.value)}
          className="w-full bg-surface-container-high text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
        >
          {demLayers.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
        <p className="text-xs text-on-surface-variant mt-2">
          采用 3×3 邻域 Horn 算法，含纬度 cos 修正与度→米换算（与 DEM 分析口径一致）。
        </p>
        {activeLayer?.demData?.importMeta && (
          <div className="mt-2 text-[10px] leading-relaxed text-amber-300 bg-warning/10 border border-warning/30 rounded px-2 py-1.5">
            {describeImportResolution(
              activeLayer.demData.importMeta,
              activeLayer.demData.width,
              activeLayer.demData.height,
            )}
          </div>
        )}
      </div>

      {/* 坡度 */}
      <div className="bg-surface-container rounded p-3 mb-3">
        <h4 className="text-sm font-semibold mb-2 text-on-surface">坡度分析</h4>
        <div className="flex items-center gap-3 mb-2">
          <label className="flex items-center gap-1 text-xs text-on-surface-variant">
            <input
              type="radio"
              checked={slopeUnit === 'deg'}
              onChange={() => setSlopeUnit('deg')}
            />
            度（0~90°）
          </label>
          <label className="flex items-center gap-1 text-xs text-on-surface-variant">
            <input
              type="radio"
              checked={slopeUnit === 'percent'}
              onChange={() => setSlopeUnit('percent')}
            />
            百分比（%）
          </label>
        </div>
        <button
          onClick={runSlope}
          data-case-guide="terrain-slope-run"
          disabled={busy}
          className="w-full bg-primary hover:bg-primary/90 disabled:bg-surface-container-highest disabled:text-on-surface-variant text-primary-foreground text-sm py-1.5 rounded transition-colors"
        >
          {busy ? '计算中…' : '计算坡度并加入图层'}
        </button>
        {slopeSummary && (
          <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">最小</div>
              <div className="text-primary font-semibold">
                {fmt(slopeSummary.min)}{slopeSummary.unit === 'deg' ? '°' : '%'}
              </div>
            </div>
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">平均</div>
              <div className="text-success font-semibold">
                {fmt(slopeSummary.mean)}{slopeSummary.unit === 'deg' ? '°' : '%'}
              </div>
            </div>
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">最大</div>
              <div className="text-error font-semibold">
                {fmt(slopeSummary.max)}{slopeSummary.unit === 'deg' ? '°' : '%'}
              </div>
            </div>
            <div className="col-span-3 text-on-surface-variant">
              有效像元：{slopeSummary.validCount.toLocaleString()}
            </div>
          </div>
        )}
        <AnalysisCardSlot
          slot={slots.slope}
          onOpenGuide={onOpenGuide}
          onUpdateSlot={updateSlot}
        />
      </div>

      {/* 坡向 */}
      <div className="bg-surface-container rounded p-3 mb-3">
        <h4 className="text-sm font-semibold mb-2 text-on-surface">坡向分析</h4>
        <button
          onClick={runAspect}
          data-case-guide="terrain-aspect-run"
          disabled={busy}
          className="w-full bg-primary hover:bg-primary/90 disabled:bg-surface-container-highest disabled:text-on-surface-variant text-primary-foreground text-sm py-1.5 rounded transition-colors"
        >
          {busy ? '计算中…' : '计算坡向并加入图层'}
        </button>
        {aspectSummary && (
          <div className="mt-2 space-y-1">
            <div className="text-xs text-on-surface-variant mb-1">
              八方位占比（有效像元 {aspectSummary.validCount.toLocaleString()}）
            </div>
            {aspectSummary.bins.map((b) => (
              <div key={b.dir} className="flex items-center gap-2 text-xs">
                <span className="w-8 text-on-surface-variant flex-shrink-0">{b.dir}</span>
                <div className="flex-1 h-2 bg-surface-container-high rounded overflow-hidden">
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${Math.min(100, b.ratio * 2)}%` }}
                  />
                </div>
                <span className="w-12 text-right text-on-surface-variant">{b.ratio.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
        <AnalysisCardSlot
          slot={slots.aspect}
          onOpenGuide={onOpenGuide}
          onUpdateSlot={updateSlot}
        />
      </div>

      {msg && <p className="text-xs text-warning mb-2">{msg}</p>}

      <p className="text-xs text-on-surface-variant">
        计算结果以连续栅格图层保存，可与土地利用/土壤图层叠加；在「植物生态分析」中还会作为
        C5/C6/C7 因子自动参与综合区划。
      </p>
    </div>
  );
}
