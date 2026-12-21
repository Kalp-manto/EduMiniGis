import type { Feature, FeatureCollection, LineString as GeoLineString, Point } from 'geojson';
import type { Layer, LayerLabel, LineSymbol, Symbol } from '../types';
import { createLayerLabelId, defaultFillSymbol, defaultLabelStyle, defaultLineSymbol, defaultMarkerSymbol } from '../types';
import type { RasterCategory, RasterGrid, ReclassRange } from '../types/raster';
import type { AnalysisResultCardModel } from '../analysis/analysisGuides';
import type { AnalysisToolKey } from '../analysis/analysisGuides';
import {
  renderDEMToImage,
  sampleElevationProfile,
  suggestContourInterval,
} from '../utils/demRenderer';
import { runContourAsync as computeContours } from '../analysis/tools/contourAsync';
import { applyZonalStatsWriteBack, runZonalStats, zonalFieldPrefix } from '../analysis/tools/zonal';
import { buildStats, gridFrom2DArray, gridFromDEM, gridFromTypedArray } from '../utils/raster/rasterGrid';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { createBufferPro } from '../utils/spatial/bufferService';
import { overlayPolygons, type OverlayOperation } from '../utils/spatial/vectorOverlay';
import { layerKindOf, overlayVector, type TopologyGeometry } from '../utils/spatial/vectorTopology';
import { runIdw } from '../utils/spatial/idwService';
import { suggestIdwCellSize } from '../utils/spatial/idw';
import { bboxOfFeatures } from '../utils/spatial/analysisCrs';
import { analysisCrsForBbox } from '../utils/spatial/analysisCrs';
import { layerCrs } from '../utils/spatial/layerCrs';
import { crossZoneWarning, describeCrs, resolveCrs } from '../utils/spatial/crsRegistry';
import { reprojectFeatures } from '../utils/spatial/reprojectService';
import { warpRaster } from '../utils/spatial/rasterWarp';
import {
  calculateBBoxFromStations,
  extractStationsFromGeoJSON,
  interpolateIDW,
  renderInterpolationToImage,
} from '../utils/precipitationAnalysis';
import { reclassify } from '../utils/raster/rasterReclass';
import { weightedSum, applyMask } from '../utils/raster/rasterAlgebra';
import { clipGridToPolygon, maskGridByPolygon } from '../utils/raster/rasterMask';
import { clipGrid, resample, resampleAverage, resampleBilinear } from '../utils/raster/rasterTransform';
import { collectValidValues, jenksBreaks } from '../utils/jenks';
import { withCategoryStats } from '../utils/raster/rasterCategory';
import { runTin } from '../analysis/tools/tin';
import { reliefRasterFromGrid } from '../utils/terrain/terrainFactors';
import { buildSlopeAspectLayers } from '../services/terrainService';
import { hydroManager } from '../utils/hydro/hydroManager';
import {
  DEFAULT_VULNERABILITY,
  alignLanduse,
  classifyDepth,
  depthClassCategories,
  landuseImpact,
  riskCategories,
  zoneFloodRisk,
} from '../utils/disaster/floodRisk';
import type { DepthClassMethod } from '../utils/disaster/floodRisk';
import type { ChainRuntime, ChainStep, ChainStopReason, StepExecContext, StepExecResult } from './types';
import { getNumberParam, getParamValue } from './validate';
import { parseCompositeLayers, readSymbolNodeOptions } from './symbologyNode';
import { SYMBOLOGY_KIND_LABEL, buildSymbologyFromOptions, layerFieldNames } from '../utils/symbols';
import {
  createPoiFeature,
  describeRoi,
  nearbyPois,
  normalizeRoiSpec,
  poiFromFeature,
  roiAreaM2,
  roiDerivedFeature,
  validateRoiSpec,
} from '../utils/roi';

/** 步骤执行适配器：只调用既有实现，不重写算法。 */

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

const cardToolOf = (step: ChainStep): AnalysisToolKey => {
  const map: Record<string, string> = {
    symbol: 'dem-contour',
    label: 'dem-contour',
    layout: 'dem-contour',
    relief: 'slope',
    summary: 'flood-hydrology',
    'vector-clip': 'buffer',
    'vector-overlay': 'buffer',
  };
  return (map[step.tool] ?? step.guideKey ?? step.tool) as AnalysisToolKey;
};

const fmtKm2 = (v: number): string => `${v.toFixed(3)} km²`;
const fmtPct = (v: number): string => `${(v * 100).toFixed(1)}%`;

function layerById(ctx: StepExecContext, layerId?: string): Layer | undefined {
  if (!layerId) return undefined;
  return ctx.layers.find((l) => l.id === layerId) ?? ctx.cache.get(`layer:${layerId}`) as Layer | undefined;
}

function slotLayer(ctx: StepExecContext, runtime: ChainRuntime, stepId: string, reqId: string): Layer | undefined {
  const slot = runtime.slots[`${stepId}:${reqId}`];
  if (!slot) return undefined;
  if (slot.layerId) {
    const byId = layerById(ctx, slot.layerId);
    if (byId) return byId;
  }
  if (slot.layerName) {
    return [...ctx.layers].reverse().find((l) => l.name === slot.layerName);
  }
  return undefined;
}

function rememberLayer(ctx: StepExecContext, layer: Layer): void {
  ctx.cache.set(`layer:${layer.id}`, layer);
}

/** 同名结果先移除，避免反复执行导致图层堆叠 */
function replaceLayer(ctx: StepExecContext, layer: Layer): Layer {
  const old = ctx.layers.filter((l) => l.id === layer.id || l.name === layer.name);
  for (const l of old) ctx.removeLayer(l.id);
  ctx.addLayer(layer);
  rememberLayer(ctx, layer);
  return layer;
}

function rasterLayer(
  name: string,
  grid: RasterGrid,
  dataUrl: string,
  kind: 'continuous' | 'categorical',
  categories?: RasterCategory[]
): Layer {
  return {
    id: `chain-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    type: 'raster',
    visible: true,
    opacity: 1,
    features: [],
    rasterUrl: dataUrl,
    rasterData: grid,
    rasterKind: kind,
    categories,
    bounds: toBounds(grid.bbox),
  };
}

function categoricalFromTyped(
  grid: { cols: number; rows: number; bbox: [number, number, number, number] },
  data: ArrayLike<number>,
  format: string,
  name: string,
  colorOf: (v: number) => string | null,
  categories: RasterCategory[]
): Layer | null {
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
  return rasterLayer(name, raster, dataUrl, 'categorical', categories);
}

function ensureHydroDem(ctx: StepExecContext, dem: Layer): void {
  if (!dem.demData) throw new Error('所选图层不是有效的 DEM 数据');
  if (hydroManager.demLayerId !== dem.id) {
    hydroManager.loadDem(dem.demData, dem.id, dem.name);
  }
}

function firstLineCoords(layer: Layer): [number, number][] {
  for (const f of layer.features) {
    const geo = f.geometry;
    if (geo?.type === 'LineString') return geo.coordinates as [number, number][];
    if (geo?.type === 'MultiLineString') {
      const lines = geo.coordinates as [number, number][][];
      if (lines[0]?.length) return lines[0];
    }
  }
  return [];
}

async function runContour(
  step: ChainStep,
  runtime: ChainRuntime,
  ctx: StepExecContext
): Promise<StepExecResult> {
  const t0 = performance.now();
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层', '使用示例数据'] },
      failure: {
        tool: cardToolOf(step),
        title: '等高线生成失败',
        reason: '没有可用的 DEM 图层',
        fixes: ['在数据槽中选择一个 DEM', '或加载示例 DEM 后再试'],
      },
    };
  }
  const { value, issue } = getNumberParam(step, runtime, 'interval');
  if (issue || value === undefined) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-param', stepId: step.id, message: issue?.message ?? '等高距未填写', fixes: ['填入等高距（m），例如 10'] },
      failure: { tool: cardToolOf(step), title: '等高线生成失败', reason: issue?.message ?? '等高距未填写', fixes: ['填入等高距（m），例如 10'] },
    };
  }
  const range = demLayer.demData.stats.range;
  const interval = value > 0 ? value : suggestContourInterval(range);
  const fc = await computeContours(
    { kind: 'dem', dem: demLayer.demData },
    { intervalMode: 'manual', interval, cardTool: cardToolOf(step) },
  );
  const features = fc.features as unknown as Feature[];
  if (features.length === 0) {
    const suggested = suggestContourInterval(range);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: {
        reason: 'invalid-param',
        stepId: step.id,
        message: `当前等高距 ${interval} m 无法产生等高线（DEM 高差 ${range.toFixed(1)} m）`,
        fixes: [`把等高距改为建议值 ${suggested} m`],
      },
      failure: {
        tool: cardToolOf(step),
        title: '等高线生成失败',
        reason: `等高距 ${interval} m 大于 DEM 高差，无法产生等值线`,
        fixes: [`把等高距改为建议值 ${suggested} m`],
      },
    };
  }
  const layer = rasterLikeVector(
    `等高线（${interval} m）`,
    features,
    demLayer.bounds ?? toBounds(demLayer.demData.bbox)
  );
  replaceLayer(ctx, layer);
  const durationMs = performance.now() - t0;
  const card: AnalysisResultCardModel = {
    tool: cardToolOf(step),
    title: `等高线生成完成（${features.length} 条）`,
    method: `按等高距 ${interval} m 对 DEM 做等值线抽取（marching squares），坐标为经纬度。`,
    params: [
      { label: '等高距', value: `${interval} m` },
      { label: 'DEM 高差', value: `${range.toFixed(1)} m` },
    ],
    metrics: [
      { label: '耗时', value: `${Math.round(durationMs)} ms` },
      { label: '等高线条数', value: features.length.toLocaleString() },
      { label: '建议等高距', value: `${suggestContourInterval(range)} m` },
    ],
    read: [
      '等高距越小，线越密、细节越多，但可读性下降。',
      '等高线精度不会超过 DEM 本身，不能当作实测地形。',
    ],
    next: ['进行符号化，让首曲线与计曲线可区分', '标注高程后进入布局出图'],
  };
  return {
    ok: true,
    durationMs,
    outputs: [{ slot: 'contours', kind: 'vector-line', layerId: layer.id, layerName: layer.name }],
    metrics: card.metrics,
    card,
  };
}

function rasterLikeVector(name: string, features: Feature[], bounds: Layer['bounds']): Layer {
  return {
    id: `chain-contour-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    type: 'vector',
    visible: true,
    opacity: 1,
    features,
    bounds,
    symbol: { ...defaultLineSymbol, color: '#6b7280', width: 0.8 },
  };
}

function runDemRender(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const t0 = performance.now();
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层', '使用示例数据'] },
      failure: { tool: cardToolOf(step), title: '地形底图渲染失败', reason: '没有可用的 DEM 图层', fixes: ['在数据槽中选择一个 DEM'] },
    };
  }
  const style = getParamValue(step, runtime, 'style') as 'composite' | 'elevation' | 'hillshade';
  const dataUrl = renderDEMToImage(demLayer.demData, {
    style,
    colorScheme: 'terrain',
    hillshadeAzimuth: 315,
    hillshadeAltitude: 45,
    previewMaxSize: 1024,
  });
  if (!dataUrl) {
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message: '底图渲染失败', fixes: ['换一种渲染方式重试'] },
      failure: { tool: cardToolOf(step), title: '地形底图渲染失败', reason: 'canvas 渲染返回空图像', fixes: ['换一种渲染方式重试'] },
    };
  }
  // 同一份 DEM 既出渲染图，也出可直接被下游栅格工具消费的数值栅格（真实高程 + bbox/importMeta）
  const grid = gridFromDEM(demLayer.demData, '地形底图');
  const layer = rasterLayer('地形底图', grid, dataUrl, 'continuous');
  replaceLayer(ctx, layer);
  const durationMs = performance.now() - t0;
  const totals = { label: '网格', value: `${grid.width} × ${grid.height}` };
  const eleRange = `${demLayer.demData.stats.min.toFixed(1)}–${demLayer.demData.stats.max.toFixed(1)} m`;
  return {
    ok: true,
    durationMs,
    outputs: [{ slot: 'base', kind: 'raster-continuous', layerId: layer.id, layerName: layer.name }],
    metrics: [{ label: '耗时', value: `${Math.round(durationMs)} ms` }, totals],
    card: {
      tool: cardToolOf(step),
      title: '地形底图渲染完成',
      method: `以「${style === 'composite' ? '综合（高程+晕渲）' : style === 'elevation' ? '高程配色' : '晕渲'}」方式渲染 DEM；输出图层同时携带渲染图与数值栅格（Float32 真实高程 + 地理范围）。`,
      params: [{ label: '渲染方式', value: style }],
      metrics: [
        { label: '耗时', value: `${Math.round(durationMs)} ms` },
        { label: '高程范围', value: eleRange },
        totals,
      ],
      read: [
        '晕渲只表达光照与起伏，不代表高程绝对值；数值以图层携带的栅格为准。',
        '底图与等高线必须来自同一 DEM，纹理才会吻合。',
        '因为携带真实高程网格，底图可直接接栅格重采样 / 分级 / 掩膜等下游节点。',
      ],
      next: ['生成等高线并叠加到底图上', '或直接接栅格重采样验证数值网格'],
    },
  };
}

function runSymbolize(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'lines');
  if (!layer) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少待符号化图层', fixes: ['先执行「生成等高线」或在端口选择矢量图层'] },
      failure: { tool: cardToolOf(step), title: '符号化失败', reason: '缺少矢量图层', fixes: ['先执行「生成等高线」或在端口选择矢量图层'] },
    };
  }

  const finish = (result: StepExecResult): StepExecResult => ({
    ...result,
    durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
  });
  const fail = (
    reason: string,
    fixes: string[],
    extra?: { title?: string; detail?: string; missingParam?: boolean }
  ): StepExecResult =>
    finish({
      ok: false,
      durationMs: 0,
      stop: {
        reason: extra?.missingParam ? 'missing-param' : 'invalid-param',
        stepId: step.id,
        message: reason,
        fixes,
      },
      failure: {
        tool: cardToolOf(step),
        title: extra?.title ?? '符号化失败',
        reason,
        fixes,
        detail: extra?.detail,
      },
    });

  const get = (key: string) => getParamValue(step, runtime, key);
  const options = readSymbolNodeOptions(get);
  const mode = options.kind;
  const modeLabel = SYMBOLOGY_KIND_LABEL[mode];
  const field = options.field ?? '';
  const fields = layerFieldNames(layer);

  // 字段类符号必须明确字段，并保证字段真实存在、数值类符号字段可数值化。
  const needsField = mode === 'categorized' || mode === 'graduated' || mode === 'graduatedSymbol' || mode === 'proportional' || mode === 'dotDensity';
  if (needsField && !field) {
    return fail(`「${modeLabel}」需要指定分类/数值字段`, [`填写字段名，例如 ${fields.all.slice(0, 3).join(' / ') || 'elevation'}`], {
      missingParam: true,
      title: '缺少符号字段',
    });
  }
  if (needsField && !fields.all.includes(field)) {
    return fail(
      `图层中没有字段「${field}」`,
      [`改用图层现有字段：${fields.all.slice(0, 8).join('、') || '（图层无属性）'}`],
      { title: '字段不存在' }
    );
  }
  const needsNumeric = mode === 'graduated' || mode === 'graduatedSymbol' || mode === 'proportional' || mode === 'dotDensity';
  if (needsNumeric && !fields.numeric.includes(field)) {
    return fail(
      `字段「${field}」不是数值字段，无法用于${modeLabel}`,
      [`改用数值字段：${fields.numeric.slice(0, 8).join('、') || '（图层无数值字段）'}`],
      { title: '字段类型不符' }
    );
  }

  // 手工断点只在 method=manual 生效；非数字直接报错，避免静默丢弃。
  if (options.method === 'manual' && (mode === 'graduated' || mode === 'graduatedSymbol')) {
    const raw = get('breaks').trim();
    if (!raw) {
      return fail('分级方法为「手工断点」，但断点为空', ['填写逗号分隔断点，例如 10,20,50；或把分级方法改回 Jenks'], {
        missingParam: true,
        title: '缺少手工断点',
      });
    }
    const nums = raw.split(/[,\s]+/).filter(Boolean).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) {
      return fail(`手工断点包含非数字：${raw}`, ['只保留数字与逗号，例如 10,20,50'], { title: '断点格式错误' });
    }
    const sorted = [...nums].sort((a, b) => a - b);
    if (sorted.some((n, i) => n !== nums[i])) {
      return fail('手工断点必须从小到大排列', [`改为 ${sorted.join(',')}`], { title: '断点顺序错误' });
    }
    options.breaks = nums;
  }

  if (mode === 'chart' && options.chart?.fields?.length) {
    const bad = options.chart.fields.filter((f) => !fields.numeric.includes(f));
    if (bad.length) {
      return fail(
        `图表字段不是数值字段：${bad.join('、')}`,
        [`改用数值字段：${fields.numeric.slice(0, 8).join('、') || '（图层无数值字段）'}`, '或清空图表字段，自动取前 3 个数值字段'],
        { title: '图表字段无效' }
      );
    }
  }

  if (mode === 'composite') {
    const parsed = parseCompositeLayers(get('compositeJson'));
    if (parsed.error) {
      return fail(`组合层 JSON 无法使用：${parsed.error}`, ['留空使用默认两层组合', '或填写 CompositeSymbolLayer[] JSON，例如 [{"id":"layer-1","symbol":{...}}]'], {
        title: '组合符号配置错误',
      });
    }
    options.compositeLayers = parsed.layers;
  }

  // 基础符号按几何类型取默认值，再叠加节点里的颜色/线宽。
  const geomType = layer.features.find((f) => f.geometry)?.geometry?.type ?? 'LineString';
  const geomKind: 'vector-point' | 'vector-line' | 'vector-polygon' = geomType.startsWith('Point')
    ? 'vector-point'
    : geomType.startsWith('Line')
      ? 'vector-line'
      : 'vector-polygon';
  const expectedType: Symbol['type'] = geomKind === 'vector-point' ? 'marker' : geomKind === 'vector-line' ? 'line' : 'fill';
  const color = get('color') || '#6b7280';
  const widthRaw = Number(get('width'));
  const width = Number.isFinite(widthRaw) && widthRaw > 0 ? widthRaw : 0.8;
  let base: Symbol =
    layer.symbol?.type === expectedType
      ? { ...layer.symbol }
      : expectedType === 'marker'
        ? { ...defaultMarkerSymbol }
        : expectedType === 'line'
          ? { ...defaultLineSymbol }
          : { ...defaultFillSymbol };
  if (base.type === 'marker') base = { ...base, color };
  else if (base.type === 'line') base = { ...base, color, width };
  else base = { ...base, fillColor: color, outlineWidth: width };

  const sy = buildSymbologyFromOptions(layer, base, options);
  if (!sy) {
    return fail(`未知符号类型：${mode}`, ['从八类符号中重新选择'], { title: '符号类型无效' });
  }
  if (sy.kind === 'categorized' && sy.categories.length === 0) {
    return fail(`字段「${field}」没有可分类的唯一值`, ['换一个字段，或先检查图层属性表'], { title: '分类结果为空' });
  }
  if ((sy.kind === 'graduated' || sy.kind === 'graduatedSymbol') && sy.classes.length === 0) {
    return fail(`字段「${field}」没有有效数值，无法分级`, ['换一个数值字段，或检查属性表'], { title: '分级结果为空' });
  }

  const subsetType = geomKind === 'vector-point' ? 'point' : geomKind === 'vector-line' ? 'line' : 'polygon';
  if (sy.kind === 'single') {
    ctx.updateLayer(layer.id, { symbol: base, symbology: undefined, symbologyType: undefined });
  } else {
    // 符号化限定在本次操作的要素类型上，混合图层不会串类型
    ctx.updateLayer(layer.id, { symbology: sy, symbologyType: subsetType });
  }

  const metrics: Array<{ label: string; value: string }> = [
    { label: '符号类型', value: modeLabel },
    { label: '要素数', value: layer.features.length.toLocaleString() },
  ];
  const params: Array<{ label: string; value: string }> = [{ label: '符号类型', value: modeLabel }];
  const read: string[] = [];
  let legendCount = 1;

  if (sy.kind === 'categorized') {
    legendCount = sy.categories.length;
    metrics.push({ label: '字段', value: sy.field }, { label: '类别数', value: String(legendCount) });
    params.push({ label: '分类字段', value: sy.field });
    read.push('每个唯一值一种颜色，颜色顺序来自分类色板，地图与图例同源。');
  } else if (sy.kind === 'graduated' || sy.kind === 'graduatedSymbol') {
    legendCount = sy.classes.length;
    metrics.push(
      { label: '字段', value: sy.field },
      { label: '级数', value: String(legendCount) },
      { label: '断点', value: (sy.breaks ?? []).map((b) => Number(b.toFixed(2))).join(' | ') },
      { label: '色带', value: options.rampId ?? 'viridis' }
    );
    params.push(
      { label: '分级字段', value: sy.field },
      { label: '分级方法', value: options.method ?? 'jenks' },
      { label: '类数', value: String(options.classes ?? 5) },
      { label: '色带', value: options.rampId ?? 'viridis' }
    );
    read.push(
      sy.kind === 'graduated'
        ? '颜色深浅表示数值大小；断点见指标，可在高级设置里改分级方法或手工断点。'
        : '符号尺寸表示数值大小；大小范围可在高级设置里调整。'
    );
  } else if (sy.kind === 'proportional') {
    metrics.push(
      { label: '字段', value: sy.field },
      { label: '值域', value: `${Number((sy.minValue ?? 0).toFixed(2))}–${Number((sy.maxValue ?? 0).toFixed(2))}` },
      { label: '尺寸范围', value: `${options.sizeRange?.[0] ?? 4}–${options.sizeRange?.[1] ?? 28} px` }
    );
    params.push({ label: '比例字段', value: sy.field });
    read.push('符号大小与字段值连续成比例，适合表达总量而不是等级。');
  } else if (sy.kind === 'dotDensity') {
    metrics.push(
      { label: '字段', value: (sy.fields?.[0]?.field ?? field) || '—' },
      { label: '每点代表', value: String(sy.dotValue) },
      { label: '点大小', value: `${sy.dotSize} px` }
    );
    params.push({ label: '点密度字段', value: field }, { label: '每点代表', value: String(sy.dotValue) });
    read.push('点越密表示数值越高；每点代表值可在高级设置里调整。');
  } else if (sy.kind === 'chart') {
    legendCount = sy.chart.valueFields.length;
    metrics.push(
      { label: '图表类型', value: sy.chart.type === 'pie' ? '饼图' : '柱状图' },
      { label: '图表字段', value: sy.chart.valueFields.join('、') || '—' },
      { label: '图例项', value: String(legendCount) }
    );
    params.push({ label: '图表类型', value: sy.chart.type === 'pie' ? '饼图' : '柱状图' });
    read.push('图表贴在各要素位置，用于同时比较多个数值字段。');
  } else if (sy.kind === 'composite') {
    legendCount = sy.symbolLayers.length;
    metrics.push({ label: '符号层数', value: String(legendCount) });
    read.push('多个符号层叠加显示，底层表达主体、上层表达强调或范围。');
  } else {
    metrics.push(
      { label: '颜色', value: color },
      { label: expectedType === 'line' ? '线宽' : '描边', value: `${width} px` }
    );
    params.push({ label: '颜色', value: color }, { label: expectedType === 'line' ? '线宽' : '描边', value: `${width} px` });
    read.push('所有要素使用同一符号，适合底图或不需要区分类别的图层。');
  }

  metrics.push({ label: '图例项', value: String(legendCount) });
  const duration = Math.max(1, Math.round(performance.now() - startedAt));
  metrics.push({ label: '耗时', value: `${duration} ms` });

  return {
    ok: true,
    durationMs: duration,
    outputs: [{ slot: 'styled', kind: geomKind, layerId: layer.id, layerName: layer.name }],
    data: { symbology: sy },
    metrics,
    message: `符号化完成：${modeLabel}${field ? `（${field}）` : ''}，${legendCount} 项图例，${duration} ms`,
    card: {
      tool: cardToolOf(step),
      title: `符号化完成（${modeLabel}）`,
      method: `用「${modeLabel}」表达图层「${layer.name}」${field ? `，字段 ${field}` : ''}。`,
      params,
      metrics,
      read,
      next: ['继续标注字段或进入布局出图；改符号参数后下游会回到待执行。'],
    },
  };
}

function runLabel(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const lineLayer = slotLayer(ctx, runtime, step.id, 'lines');
  if (!lineLayer) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少等高线图层', fixes: ['先执行「生成等高线」'] },
      failure: { tool: cardToolOf(step), title: '高程标注失败', reason: '缺少线图层', fixes: ['先执行「生成等高线」'] },
    };
  }
  const every = Math.max(1, Number(getParamValue(step, runtime, 'every')) || 8);
  const fontSize = Math.max(8, Number(getParamValue(step, runtime, 'fontSize')) || 12);
  const labels: LayerLabel[] = [];
  lineLayer.features.forEach((f, index) => {
    if (index % every !== 0) return;
    const elevation = Number(f.properties?.elevation);
    if (!Number.isFinite(elevation)) return;
    const coords = firstLineCoords({ ...lineLayer, features: [f] });
    const mid = coords[Math.floor(coords.length / 2)];
    if (!mid) return;
    labels.push({
      id: createLayerLabelId(),
      text: `${Math.round(elevation)}`,
      position: [mid[1], mid[0]],
      featureId: String(f.id ?? index),
      style: { ...defaultLabelStyle, fontSize },
      visible: true,
      source: 'auto',
    });
  });
  if (labels.length === 0) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'execution-failed', stepId: step.id, message: '没有可用于标注的高程属性', fixes: ['确认等高线由 DEM 生成', '调大标注间隔'] },
      failure: { tool: cardToolOf(step), title: '高程标注失败', reason: '线要素缺少 elevation 属性', fixes: ['重新生成等高线'] },
    };
  }
  ctx.updateLayer(lineLayer.id, { labels });
  return {
    ok: true,
    durationMs: 0,
    outputs: [{ slot: 'labeled', kind: 'vector-line', layerId: lineLayer.id, layerName: lineLayer.name }],
    metrics: [
      { label: '标注数', value: labels.length.toLocaleString() },
      { label: '间隔', value: `每 ${every} 条` },
    ],
    card: {
      tool: cardToolOf(step),
      title: `高程标注完成（${labels.length} 处）`,
      method: `沿等高线中点按每 ${every} 条抽样放置高程注记。`,
      params: [
        { label: '标注间隔', value: `每 ${every} 条` },
        { label: '字号', value: `${fontSize} px` },
      ],
      metrics: [{ label: '标注数', value: String(labels.length) }],
      read: ['注记过密会互相遮挡，可增大间隔。', '注记值来自等高线高程，不是目视估计。'],
      next: ['进入布局出图，加入图例与比例尺'],
    },
  };
}

function runLayout(step: ChainStep, _runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const visible = ctx.layers.filter((l) => l.visible);
  if (visible.length === 0) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'needs-decision', stepId: step.id, message: '没有可见图层，布局会导出空白图', fixes: ['先打开至少一个图层', '检查图层可见性'] },
      failure: { tool: cardToolOf(step), title: '布局出图未就绪', reason: '当前没有可见图层', fixes: ['打开至少一个图层'] },
    };
  }
  ctx.openLayout();
  return {
    ok: true,
    durationMs: 0,
    outputs: [{ slot: 'map', kind: 'layout', layerName: '布局图' }],
    metrics: [{ label: '可见图层', value: String(visible.length) }],
    message: '已打开布局视图，请在布局中确认图例与比例尺后导出 PNG。',
    card: {
      tool: cardToolOf(step),
      title: '已打开布局视图',
      method: '把当前可见图层带入布局视图，可编辑标题、图例、比例尺与指北针。',
      params: [{ label: '可见图层', value: String(visible.length) }],
      metrics: [{ label: '可见图层', value: String(visible.length) }],
      read: ['布局只负责排版，不改变数据精度。', '图例过多时会自动换列，必要时隐藏无关图层。'],
      next: ['在布局视图中导出 PNG'],
    },
  };
}

function runTerrainFactor(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层', '使用示例数据'] },
      failure: { tool: cardToolOf(step), title: `${step.title}失败`, reason: '没有可用的 DEM 图层', fixes: ['在数据槽中选择一个 DEM'] },
    };
  }
  const t0 = performance.now();
  if (step.tool === 'slope' || step.tool === 'aspect') {
    const result = buildSlopeAspectLayers(demLayer, step.tool, {
      layers: ctx.layers,
      onAddLayer: (layer) => ctx.addLayer(layer),
      onRemoveLayer: (id) => ctx.removeLayer(id),
      onSelectLayer: (id) => ctx.selectLayer?.(id),
    });
    const layer = result.layers[0];
    if (!layer) throw new Error('地形因子图层生成失败');
    rememberLayer(ctx, layer);
    const stat = step.tool === 'slope' ? result.slope : result.aspect;
    return {
      ok: true,
      durationMs: performance.now() - t0,
      outputs: [{ slot: step.tool, kind: 'raster-continuous', layerId: layer.id, layerName: layer.name }],
      metrics: stat
        ? [
            { label: '最小值', value: stat.min.toFixed(2) },
            { label: '最大值', value: stat.max.toFixed(2) },
            { label: '均值', value: stat.mean.toFixed(2) },
          ]
        : [],
      card: {
        tool: cardToolOf(step),
        title: `${step.title}计算完成`,
        method: `由 DEM 差分核计算${step.title}，与地形面板同一实现。`,
        params: [{ label: 'Z 因子', value: '1' }],
        metrics: stat
          ? [
              { label: '耗时', value: `${Math.round(performance.now() - t0)} ms` },
              { label: '最小值', value: stat.min.toFixed(2) },
              { label: '最大值', value: stat.max.toFixed(2) },
              { label: '均值', value: stat.mean.toFixed(2) },
            ]
          : [],
        read: ['坡度/坡向对 DEM 分辨率敏感，粗 DEM 会低估陡坡。', '平坦区坡向无意义。'],
        next: ['继续起伏度或地形剖面'],
      },
    };
  }
  const base = gridFromDEM(demLayer.demData, demLayer.name);
  const { value: radius } = getNumberParam(step, runtime, 'radius');
  const grid = reliefRasterFromGrid(base, radius ?? 1, `${demLayer.name} 起伏度`);
  const url = renderGridToImage(grid);
  if (!url) throw new Error('起伏度渲染失败');
  const layer = rasterLayer(`${demLayer.name} - 起伏度`, grid, url, 'continuous');
  replaceLayer(ctx, layer);
  const values = grid.data;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    n++;
  }
  return {
    ok: true,
    durationMs: performance.now() - t0,
    outputs: [{ slot: 'relief', kind: 'raster-continuous', layerId: layer.id, layerName: layer.name }],
    metrics: [
      { label: '最小值', value: n ? min.toFixed(2) : '—' },
      { label: '最大值', value: n ? max.toFixed(2) : '—' },
      { label: '均值', value: n ? (sum / n).toFixed(2) : '—' },
    ],
    card: {
      tool: cardToolOf(step),
      title: '起伏度计算完成',
      method: `用 ${(radius ?? 1) * 2 + 1}×${(radius ?? 1) * 2 + 1} 邻域高差计算局部起伏度。`,
      params: [{ label: '邻域半径', value: `${radius ?? 1} 像元` }],
      metrics: [
        { label: '耗时', value: `${Math.round(performance.now() - t0)} ms` },
        { label: '最大值', value: n ? max.toFixed(2) : '—' },
      ],
      read: ['半径越大结果越平滑，会掩盖小尺度地形。'],
      next: ['可与坡度、坡向一起作为生态/易发性因子'],
    },
  };
}

function runProfile(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层'] },
      failure: { tool: cardToolOf(step), title: '地形剖面失败', reason: '没有可用的 DEM 图层', fixes: ['选择 DEM 图层'] },
    };
  }
  const lineLayer = slotLayer(ctx, runtime, step.id, 'line');
  if (!lineLayer) {
    // 可选步骤因缺少可选输入而主动跳过：不产出结果卡/图层/历史记录
    return {
      ok: true,
      skipped: true,
      durationMs: 0,
      metrics: [{ label: '状态', value: '已跳过（未选剖面线）' }],
      message: '未选择剖面线，本可选步骤已跳过（不产生结果）。',
    };
  }
  const coords = firstLineCoords(lineLayer);
  if (coords.length < 2) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'invalid-param', stepId: step.id, message: '剖面线至少需要 2 个节点', fixes: ['换一条有效的线图层'] },
      failure: { tool: cardToolOf(step), title: '地形剖面失败', reason: '剖面线节点不足', fixes: ['换一条有效的线图层'] },
    };
  }
  const samples = Math.max(10, Number(getParamValue(step, runtime, 'samples')) || 120);
  const start = coords[0]!;
  const end = coords[coords.length - 1]!;
  const t0 = performance.now();
  const profile = sampleElevationProfile(demLayer.demData, start, end, samples);
  const valid = profile.map((p) => p.elevation).filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) {
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message: '剖面线落在 DEM 范围外，采样全为空', fixes: ['确保剖面线在 DEM 范围内'] },
      failure: { tool: cardToolOf(step), title: '地形剖面失败', reason: '采样点全部无高程', fixes: ['确保剖面线在 DEM 范围内'] },
    };
  }
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const totalDist = profile[profile.length - 1]?.distance ?? 0;
  return {
    ok: true,
    durationMs: performance.now() - t0,
    outputs: [{ slot: 'profile', kind: 'table', layerName: '剖面曲线' }],
    metrics: [
      { label: '采样点数', value: String(profile.length) },
      { label: '最低高程', value: `${min.toFixed(1)} m` },
      { label: '最高高程', value: `${max.toFixed(1)} m` },
      { label: '平均高程', value: `${mean.toFixed(1)} m` },
      { label: '剖面长度', value: `${(totalDist * 111.32).toFixed(1)} km（近似）` },
    ],
    card: {
      tool: cardToolOf(step),
      title: '地形剖面采样完成',
      method: '沿剖面线等距采样 DEM 高程，得到剖面曲线数据。',
      params: [
        { label: '采样点数', value: String(samples) },
        { label: '剖面线', value: lineLayer.name },
      ],
      metrics: [
        { label: '耗时', value: `${Math.round(performance.now() - t0)} ms` },
        { label: '高差', value: `${(max - min).toFixed(1)} m` },
      ],
      read: ['剖面长度按经纬度近似换算，精细量算需投影后计算。'],
      next: ['可在 DEM 面板查看剖面图'],
    },
  };
}

async function runHydrology(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层', '使用示例数据'] },
      failure: { tool: cardToolOf(step), title: '水文预处理失败', reason: '没有可用的 DEM 图层', fixes: ['在数据槽中选择一个 DEM'] },
    };
  }
  const { value: threshold, issue } = getNumberParam(step, runtime, 'threshold');
  if (issue || threshold === undefined) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-param', stepId: step.id, message: issue?.message ?? '河网阈值未填写', fixes: ['填入阈值，例如 500'] },
      failure: { tool: cardToolOf(step), title: '水文预处理失败', reason: issue?.message ?? '河网阈值未填写', fixes: ['填入阈值，例如 500'] },
    };
  }
  ensureHydroDem(ctx, demLayer);
  const t0 = performance.now();
  let outputName = '河网';
  try {
    const summary = await hydroManager.runTool('stream', { threshold }, (out) => {
      if (out.kind === 'raster') {
        outputName = out.name;
        ctx.addHydroRaster(out.name, out.dataUrl, out.bbox, out.grid);
      }
    });
    const durationMs = performance.now() - t0;
    return {
      ok: true,
      durationMs,
      outputs: [{ slot: 'stream', kind: 'raster-continuous', layerName: outputName }],
      metrics: summary.stats,
      card: {
        tool: cardToolOf(step),
        title: '水文预处理完成',
        method: '填洼 → D8 流向 → 汇流累积 → 河网提取，阈值定义河道。',
        params: [{ label: '河网阈值', value: `${threshold} 像元` }],
        metrics: [{ label: '耗时', value: `${Math.round(durationMs)} ms` }, ...summary.stats],
        read: ['阈值是定义参数，不是精度参数；阈值越大河网越稀。', 'D8 在平坦区可能产生平行流线。'],
        next: ['计算 HAND 距河高差'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['调小/调大阈值重试', '检查 DEM 是否有效'] },
      failure: { tool: cardToolOf(step), title: '水文预处理失败', reason: message, fixes: ['调小/调大阈值重试', '检查 DEM 是否有效'] },
    };
  }
}

/** 把河网矢量化结果落成矢量线图层（同名先删除，避免重复执行堆层） */
function addHydroVectorLayer(
  ctx: StepExecContext,
  name: string,
  geojson: FeatureCollection<GeoLineString>
): void {
  const ts = Date.now();
  const features: Feature[] = geojson.features.map((f, i) => ({
    ...f,
    properties: { ...(f.properties ?? {}), id: `hydro-line-${ts}-${i}`, name: `河段 ${i + 1}` },
  }));
  replaceLayer(ctx, { id: `vector-hydro-${ts}`, name, type: 'vector', visible: true, opacity: 1, features });
}

/** 水文单步工具的产物声明：与 toolCatalog 里的端口一一对应 */
const HYDRO_SPLIT_CONF: Record<
  string,
  {
    toolId: 'fill' | 'flowdir' | 'flowacc' | 'watershed' | 'stream2feature';
    slot: string;
    kind: 'raster-continuous' | 'raster-categorical' | 'vector-line';
    fallbackName: string;
    cardTitle: string;
    method: string;
    next: string[];
  }
> = {
  'hydro-fill': {
    toolId: 'fill',
    slot: 'filled',
    kind: 'raster-continuous',
    fallbackName: '填洼深度',
    cardTitle: '填洼完成',
    method: '按洼地边界抬升到溢出高程，得到填洼深度（0 表示未被填）。',
    next: ['接着算「流向」'],
  },
  'hydro-flowdir': {
    toolId: 'flowdir',
    slot: 'flowdir',
    kind: 'raster-continuous',
    fallbackName: 'D8 流向',
    cardTitle: '流向计算完成',
    method: 'D8 单流向：每个像元指向邻域最陡下降方向（1/2/4/8/16/32/64/128）。',
    next: ['接着算「汇流累积」或「河网」'],
  },
  'hydro-flowacc': {
    toolId: 'flowacc',
    slot: 'flowacc',
    kind: 'raster-continuous',
    fallbackName: '汇流累计',
    cardTitle: '汇流累积完成',
    method: '沿 D8 流向把上游像元数累加，数值越大越接近主河道。',
    next: ['用汇流阈值提取河网', '划分盆域'],
  },
  'hydro-watershed': {
    toolId: 'watershed',
    slot: 'basin',
    kind: 'raster-categorical',
    fallbackName: '盆域划分',
    cardTitle: '盆域划分完成',
    method: '按汇流阈值找出口，再把每个像元沿流向追到出口，归属同一盆域。',
    next: ['按盆域统计地形/降水', '叠加河网出图'],
  },
  'hydro-stream2feature': {
    toolId: 'stream2feature',
    slot: 'stream_vec',
    kind: 'vector-line',
    fallbackName: '河网矢量',
    cardTitle: '河网矢量化完成',
    method: '把栅格河网按 D8 方向串成河段，输出线矢量（每段保留上下游关系）。',
    next: ['与 DEM 叠加出图', '统计河网密度'],
  },
};

/** 水文占位项拆分后的单步执行：填洼 / 流向 / 汇流 / 盆域 / 河网矢量化 */
async function runHydroSplit(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const conf = HYDRO_SPLIT_CONF[step.tool];
  if (!conf) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'execution-failed', stepId: step.id, message: `未登记的水文工具：${step.tool}`, fixes: ['检查 toolCatalog 与 executors 是否一致'] },
      failure: { tool: cardToolOf(step), title: `${step.title}不可执行`, reason: '未登记的水文工具', fixes: ['检查 toolCatalog 与 executors 是否一致'] },
    };
  }
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层', '使用示例数据'] },
      failure: { tool: cardToolOf(step), title: `${step.title}失败`, reason: '没有可用的 DEM 图层', fixes: ['在数据槽中选择一个 DEM'] },
    };
  }
  // watershed / stream2feature 需要阈值；fill / flowdir / flowacc 没有该参数
  const usesThreshold = conf.toolId === 'watershed' || conf.toolId === 'stream2feature';
  let threshold: number | undefined;
  if (usesThreshold) {
    const parsed = getNumberParam(step, runtime, 'threshold');
    if (parsed.issue || parsed.value === undefined) {
      return {
        ok: false,
        durationMs: 0,
        stop: { reason: 'missing-param', stepId: step.id, message: parsed.issue?.message ?? '阈值未填写', fixes: ['填入阈值，例如 1000'] },
        failure: { tool: cardToolOf(step), title: `${step.title}失败`, reason: parsed.issue?.message ?? '阈值未填写', fixes: ['填入阈值，例如 1000'] },
      };
    }
    threshold = parsed.value;
  }

  ensureHydroDem(ctx, demLayer);
  const t0 = performance.now();
  let outputName = conf.fallbackName;
  try {
    const summary = await hydroManager.runTool(
      conf.toolId,
      usesThreshold ? { threshold } : {},
      (out) => {
        if (out.kind === 'raster') {
          outputName = out.name;
          ctx.addHydroRaster(out.name, out.dataUrl, out.bbox, out.grid);
        } else if (out.kind === 'geojson') {
          outputName = out.name;
          addHydroVectorLayer(ctx, out.name, out.geojson as FeatureCollection<GeoLineString>);
        }
      }
    );
    const durationMs = performance.now() - t0;
    const params = usesThreshold ? [{ label: '阈值', value: `${threshold} 像元` }] : [];
    return {
      ok: true,
      durationMs,
      outputs: [{ slot: conf.slot, kind: conf.kind, layerName: outputName }],
      metrics: summary.stats,
      card: {
        tool: cardToolOf(step),
        title: conf.cardTitle,
        method: conf.method,
        params,
        metrics: [{ label: '耗时', value: `${Math.round(durationMs)} ms` }, ...summary.stats],
        read: [`${summary.message}。本步按需自动补齐上游（填洼/流向/汇流），单跑也能出结果。`],
        next: conf.next,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['换一个阈值重试', '检查 DEM 是否有效'] },
      failure: { tool: cardToolOf(step), title: `${step.title}失败`, reason: message, fixes: ['换一个阈值重试', '检查 DEM 是否有效'] },
    };
  }
}

/**
 * 「导入数据」节点：把绑定的现有图层声明为流程数据源，并回读预期产出说明。
 * 不复制数据、不新增图层；产出端口类型按数据源几何类型给出精确 kind。
 */
function runDataInput(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const layer = slotLayer(ctx, runtime, step.id, 'source');
  if (!layer) {
    return {
      ok: false,
      durationMs: 0,
      stop: {
        reason: 'missing-data',
        stepId: step.id,
        message: '数据源图层未绑定或已被删除',
        fixes: ['在节点上选择数据源图层', '或先在图层面板导入数据'],
      },
    };
  }
  const expect = getParamValue(step, runtime, 'expect') || '矢量数据';
  const g = layer.features[0]?.geometry?.type ?? '';
  const kind: 'vector-point' | 'vector-line' | 'vector-polygon' | 'vector-any' = g.startsWith('Point')
    ? 'vector-point'
    : g.startsWith('LineString')
      ? 'vector-line'
      : g.startsWith('Polygon')
        ? 'vector-polygon'
        : 'vector-any';
  const geomLabel = kind === 'vector-point' ? '点' : kind === 'vector-line' ? '线' : kind === 'vector-polygon' ? '面' : '混合';
  return {
    ok: true,
    durationMs: 0,
    outputs: [{ slot: 'data', kind, layerId: layer.id, layerName: layer.name }],
    metrics: [
      { label: '数据源', value: layer.name },
      { label: '要素数', value: String(layer.features.length) },
      { label: '几何类型', value: geomLabel },
      { label: '预期产出', value: expect },
    ],
  };
}

async function runHand(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const demLayer = slotLayer(ctx, runtime, step.id, 'dem');
  if (!demLayer?.demData) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少 DEM 高程数据', fixes: ['选择 DEM 图层'] },
      failure: { tool: cardToolOf(step), title: 'HAND 计算失败', reason: '没有可用的 DEM 图层', fixes: ['选择 DEM 图层'] },
    };
  }
  ensureHydroDem(ctx, demLayer);
  const t0 = performance.now();
  try {
    await hydroManager.runTool('hand', {}, (out) => {
      if (out.kind === 'raster') ctx.addHydroRaster(out.name, out.dataUrl, out.bbox, out.grid);
    });
    const stats = hydroManager.handStats;
    return {
      ok: true,
      durationMs: performance.now() - t0,
      outputs: [{ slot: 'hand', kind: 'raster-continuous', layerName: 'HAND' }],
      metrics: stats
        ? [
            { label: '最小高差', value: `${stats.minHand.toFixed(2)} m` },
            { label: '最大高差', value: `${stats.maxHand.toFixed(2)} m` },
            { label: '均值', value: `${stats.meanHand.toFixed(2)} m` },
          ]
        : [],
      card: {
        tool: cardToolOf(step),
        title: 'HAND 距河高差计算完成',
        method: '沿流向追踪每个像元到最近河道，计算相对高差。',
        params: [],
        metrics: [
          { label: '耗时', value: `${Math.round(performance.now() - t0)} ms` },
          ...(stats
            ? [
                { label: '最小高差', value: `${stats.minHand.toFixed(2)} m` },
                { label: '最大高差', value: `${stats.maxHand.toFixed(2)} m` },
              ]
            : []),
        ],
        read: ['HAND 越小越容易被淹。', '河网阈值变化会使 HAND 与后续淹没失效。'],
        next: ['给定 d0 执行淹没模拟'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['先完成水文预处理', '检查河网是否为空'] },
      failure: { tool: cardToolOf(step), title: 'HAND 计算失败', reason: message, fixes: ['先完成水文预处理'] },
    };
  }
}

async function runInundation(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const { value: d0, issue } = getNumberParam(step, runtime, 'd0');
  if (issue || d0 === undefined) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-param', stepId: step.id, message: issue?.message ?? 'd0 未填写', fixes: ['填入 d0，例如 2 m'] },
      failure: { tool: cardToolOf(step), title: '淹没模拟失败', reason: issue?.message ?? 'd0 未填写', fixes: ['填入 d0，例如 2 m'] },
    };
  }
  const demLayer = slotLayer(ctx, runtime, 'hydrology', 'dem') ?? slotLayer(ctx, runtime, step.id, 'dem');
  if (demLayer?.demData) ensureHydroDem(ctx, demLayer);
  const t0 = performance.now();
  try {
    await hydroManager.runTool(
      'inundation',
      { waterLevelMode: 'depth', channelDepth: d0, connectivity: true },
      (out) => {
        if (out.kind === 'raster') ctx.addHydroRaster(out.name, out.dataUrl, out.bbox, out.grid);
      }
    );
    const stats = hydroManager.floodStats;
    if (!stats) throw new Error('淹没结果为空');
    if (stats.floodedCells === 0) throw new Error('没有像元被淹没，请调大 d0');
    // 结果汇总步骤依赖该缓存做勾稽，必须在此写入（否则汇总会读到 undefined 并显示 NaN）
    ctx.cache.set('floodStats', { areaKm2: stats.areaKm2, volumeM3: stats.volumeM3, maxDepth: stats.maxDepth });
    const grid = hydroManager.grid;
    const mask = hydroManager.floodMask;
    if (grid && mask) {
      const layer = categoricalFromTyped(
        grid,
        mask,
        'flood:mask',
        '淹没范围',
        () => '#1d4ed8',
        [{ code: 1, name: '淹没', color: '#1d4ed8' }]
      );
      if (layer) {
        // 只清理本迭代作用域内的同名图层：循环里按全局名删会误删其它轮的成果
        const ownName = ctx.scopeName?.('淹没范围') ?? '淹没范围';
        for (const l of ctx.layers.filter((l) => l.name === ownName)) ctx.removeLayer(l.id);
        ctx.addLayer(layer);
        rememberLayer(ctx, layer);
      }
    }
    const durationMs = performance.now() - t0;
    return {
      ok: true,
      durationMs,
      outputs: [
        { slot: 'depth', kind: 'raster-continuous', layerName: '淹没深度' },
        { slot: 'mask', kind: 'raster-categorical', layerName: '淹没范围' },
      ],
      metrics: [
        { label: '淹没像元', value: stats.floodedCells.toLocaleString() },
        { label: '淹没面积', value: fmtKm2(stats.areaKm2) },
        { label: '最大水深', value: `${stats.maxDepth.toFixed(2)} m` },
        { label: '平均水深', value: `${stats.meanDepth.toFixed(2)} m` },
        { label: '水体体积', value: `${(stats.volumeM3 / 10_000).toFixed(1)} 万 m³` },
      ],
      data: { floodAreaKm2: stats.areaKm2, floodVolumeM3: stats.volumeM3, floodCells: stats.floodedCells },
      card: {
        tool: cardToolOf(step),
        title: '洪水淹没模拟完成',
        method: `水面高程 = 河道基准高程 + d0（${d0} m），深度 = 水面 − 原始 DEM，并做河道连通性过滤。`,
        params: [
          { label: 'd0', value: `${d0} m` },
          { label: '连通性过滤', value: '开' },
        ],
        metrics: [
          { label: '耗时', value: `${Math.round(durationMs)} ms` },
          { label: '淹没面积', value: fmtKm2(stats.areaKm2) },
          { label: '最大水深', value: `${stats.maxDepth.toFixed(2)} m` },
          { label: '水体体积', value: `${(stats.volumeM3 / 10_000).toFixed(1)} 万 m³` },
        ],
        read: ['淹没面积按投影平面像元面积累加，不是像元数乘名义分辨率。', '这是情景模拟，不是洪水预报。'],
        next: ['做深度分级', '叠土地利用做风险区划'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['调大 d0', '先完成 HAND'] },
      failure: { tool: cardToolOf(step), title: '淹没模拟失败', reason: message, fixes: ['调大 d0', '先完成 HAND'] },
    };
  }
}

function runDepthClass(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const { value: levels, issue } = getNumberParam(step, runtime, 'levels');
  if (issue || levels === undefined) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'invalid-param', stepId: step.id, message: issue?.message ?? '级数未填写', fixes: ['改为 4（允许 2–12）'] },
      failure: { tool: cardToolOf(step), title: '深度分级失败', reason: issue?.message ?? '级数未填写', fixes: ['改为 4（允许 2–12）'] },
    };
  }
  const method = getParamValue(step, runtime, 'method') as DepthClassMethod;
  const grid = hydroManager.grid;
  const depth = hydroManager.floodDepth;
  const mask = hydroManager.floodMask;
  if (!grid || !depth || !mask) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少淹没深度，无法分级', fixes: ['先完成淹没模拟'] },
      failure: { tool: cardToolOf(step), title: '深度分级失败', reason: '缺少淹没深度', fixes: ['先完成淹没模拟'] },
    };
  }
  const t0 = performance.now();
  try {
    const result = classifyDepth(grid, depth, mask, levels, method);
    const categories = depthClassCategories(result);
    const layer = categoricalFromTyped(
      grid,
      result.classes,
      'flood:depth-class',
      `深度分级（${levels} 级）`,
      (v) => categories.find((c) => c.code === v)?.color ?? '#94a3b8',
      categories
    );
    if (!layer) throw new Error('深度分级渲染失败');
    // 清理同命名族的旧分级图层（例如「深度分级（4 级）」），避免改级数后图层堆积
    for (const l of ctx.layers.filter((l) => l.name === layer.name || l.name.startsWith('深度分级（'))) {
      ctx.removeLayer(l.id);
    }
    ctx.addLayer(layer);
    rememberLayer(ctx, layer);
    ctx.cache.set('depthClassResult', result);
    const sumArea = result.stats.reduce((a, s) => a + s.areaKm2, 0);
    ctx.cache.set('depthAreaSumKm2', sumArea);
    const durationMs = performance.now() - t0;
    return {
      ok: true,
      durationMs,
      outputs: [{ slot: 'classes', kind: 'raster-categorical', layerId: layer.id, layerName: layer.name }],
      metrics: [
        { label: '级数', value: String(result.levels) },
        { label: '淹没面积', value: fmtKm2(result.totalAreaKm2) },
        { label: '各级面积合计', value: fmtKm2(sumArea) },
      ],
      data: { depthResult: result, depthAreaSumKm2: sumArea },
      card: {
        tool: cardToolOf(step),
        title: `深度分级完成（${result.levels} 级）`,
        method: `按${method === 'equal' ? '等间距' : method === 'jenks' ? 'Jenks' : '分位数'}分级；面积按逐行像元面积累加。`,
        params: [
          { label: '级数', value: String(result.levels) },
          { label: '方法', value: method },
        ],
        metrics: [
          { label: '耗时', value: `${Math.round(durationMs)} ms` },
          { label: '淹没面积', value: fmtKm2(result.totalAreaKm2) },
          { label: '各级面积合计', value: fmtKm2(sumArea) },
        ],
        legend: result.stats.map((s) => ({ color: s.color, label: `${s.lower.toFixed(2)}–${s.upper.toFixed(2)} m`, value: fmtPct(s.ratio) })),
        read: ['各级面积之和应与淹没总面积一致。', '级数过多会让图例难读。'],
        next: ['叠土地利用做风险区划'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['改为 4 级后重试'] },
      failure: { tool: cardToolOf(step), title: '深度分级失败', reason: message, fixes: ['改为 4 级后重试'] },
    };
  }
}

function runRiskZone(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const landuseLayer = slotLayer(ctx, runtime, step.id, 'landuse');
  if (!landuseLayer?.rasterData) {
    return {
      ok: false,
      durationMs: 0,
      stop: {
        reason: 'needs-decision',
        stepId: step.id,
        message: '还没有选择土地利用类别栅格：没有它无法计算风险，只能停在淹没结果',
        fixes: ['选择一个带分类码值的土地利用栅格', '没有该数据时请跳过风险区划'],
      },
      failure: {
        tool: cardToolOf(step),
        title: '风险区划未就绪',
        reason: '没有土地利用类别栅格',
        fixes: ['选择一个带分类码值的土地利用栅格', '没有该数据时保留淹没结果即可'],
      },
    };
  }
  const grid = hydroManager.grid;
  const depth = hydroManager.floodDepth;
  const mask = hydroManager.floodMask;
  const graded = ctx.cache.get('depthClassResult') as ReturnType<typeof classifyDepth> | undefined;
  if (!grid || !depth || !mask || !graded) {
    return {
      ok: false,
      durationMs: 0,
      stop: { reason: 'missing-data', stepId: step.id, message: '缺少深度分级结果，无法计算风险', fixes: ['先执行深度分级'] },
      failure: { tool: cardToolOf(step), title: '风险区划失败', reason: '缺少深度分级结果', fixes: ['先执行深度分级'] },
    };
  }
  const t0 = performance.now();
  try {
    const aligned = alignLanduse(grid, landuseLayer.rasterData);
    if (!aligned.data) throw new Error('土地利用栅格与 DEM 无法对齐');
    const impact = landuseImpact(grid, depth, mask, aligned.data, landuseLayer.categories);
    const zoning = zoneFloodRisk(grid, depth, mask, graded, aligned.data, { ...DEFAULT_VULNERABILITY });
    const categories = riskCategories();
    const layer = categoricalFromTyped(
      grid,
      zoning.zones,
      'flood:risk',
      '洪水风险区划',
      (v) => categories.find((c) => c.code === v)?.color ?? '#94a3b8',
      categories
    );
    if (!layer) throw new Error('风险区划渲染失败');
    for (const l of ctx.layers.filter((l) => l.name === layer.name)) ctx.removeLayer(l.id);
    ctx.addLayer(layer);
    rememberLayer(ctx, layer);
    ctx.cache.set('riskResult', zoning);
    ctx.cache.set('landuseImpact', impact);
    const sumArea = zoning.stats.reduce((a, s) => a + s.areaKm2, 0);
    ctx.cache.set('riskAreaSumKm2', sumArea);
    const durationMs = performance.now() - t0;
    const top = [...zoning.stats].sort((a, b) => b.areaKm2 - a.areaKm2)[0];
    return {
      ok: true,
      durationMs,
      outputs: [{ slot: 'risk', kind: 'raster-categorical', layerId: layer.id, layerName: layer.name }],
      metrics: [
        { label: '风险面积', value: fmtKm2(zoning.totalAreaKm2) },
        { label: '各级面积合计', value: fmtKm2(sumArea) },
        { label: '最大风险级占比', value: top ? fmtPct(top.ratio) : '—' },
      ],
      data: { riskTotalAreaKm2: zoning.totalAreaKm2, riskAreaSumKm2: sumArea, landuseImpact: impact },
      card: {
        tool: cardToolOf(step),
        title: '洪水风险区划完成',
        method: '风险 = 危险度（深度等级归一化到 1–5）× 易损性（默认教学用地权重表），按 1.0 / 2.0 / 3.2 切成 4 级。',
        params: [
          { label: '土地利用', value: landuseLayer.name },
          { label: '深度级数', value: String(graded.levels) },
        ],
        metrics: [
          { label: '耗时', value: `${Math.round(durationMs)} ms` },
          { label: '风险面积', value: fmtKm2(zoning.totalAreaKm2) },
          { label: '各级面积合计', value: fmtKm2(sumArea) },
        ],
        legend: zoning.stats.map((s) => ({ color: s.color, label: s.label, value: fmtPct(s.ratio) })),
        read: [
          '各级风险面积之和应与淹没总面积一致。',
          '风险等级是情景内相对等级，跨情景不可比：水位、深度分级方法/级数、易损性权重任一变化都会改变等级。',
          '断点 1.0 / 2.0 / 3.2 是固定教学假设；易损性权重同样未经本地灾损率定，不能作为赔付或审批依据。',
        ],
        next: ['查看结果汇总与勾稽'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: performance.now() - t0,
      stop: { reason: 'execution-failed', stepId: step.id, message, fixes: ['检查土地利用类别码值', '先裁剪到与 DEM 相同范围'] },
      failure: { tool: cardToolOf(step), title: '风险区划失败', reason: message, fixes: ['检查土地利用类别码值', '先裁剪到与 DEM 相同范围'] },
    };
  }
}

function runSummary(step: ChainStep, _runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const flood = ctx.cache.get('floodStats') as { areaKm2: number; volumeM3: number; maxDepth: number } | undefined;
  const depthResult = ctx.cache.get('depthClassResult') as ReturnType<typeof classifyDepth> | undefined;
  const risk = ctx.cache.get('riskResult') as ReturnType<typeof zoneFloodRisk> | undefined;
  const depthArea = Number(ctx.cache.get('depthAreaSumKm2') ?? NaN);
  const riskArea = Number(ctx.cache.get('riskAreaSumKm2') ?? NaN);
  const floodArea = flood?.areaKm2 ?? depthResult?.totalAreaKm2 ?? 0;
  const checks: string[] = [];
  if (depthResult) {
    const diff = Math.abs(depthArea - depthResult.totalAreaKm2);
    checks.push(`深度各级面积合计 ${fmtKm2(depthArea)} ${diff <= 1e-6 ? '=' : '≈'} 淹没面积 ${fmtKm2(depthResult.totalAreaKm2)}`);
  }
  if (risk) {
    const diff = Math.abs(riskArea - risk.totalAreaKm2);
    checks.push(`风险各级面积合计 ${fmtKm2(riskArea)} ${diff <= 1e-6 ? '=' : '≈'} 风险总面积 ${fmtKm2(risk.totalAreaKm2)}`);
    if (depthResult) {
      checks.push(`风险总面积 ${fmtKm2(risk.totalAreaKm2)} / 淹没面积 ${fmtKm2(floodArea)} = ${fmtPct(floodArea > 0 ? risk.totalAreaKm2 / floodArea : 0)}`);
    }
  }
  const metrics = [
    { label: '淹没面积', value: fmtKm2(floodArea) },
    ...(depthResult ? [{ label: '深度级数', value: String(depthResult.levels) }] : []),
    ...(risk ? [{ label: '风险等级数', value: '4' }] : []),
  ];
  return {
    ok: true,
    durationMs: 0,
    outputs: [{ slot: 'report', kind: 'table', layerName: '洪水评估结论' }],
    metrics,
    data: { checks },
    card: {
      tool: cardToolOf(step),
      title: '洪水评估结果汇总',
      method: '汇总淹没范围、深度分级与风险区划，并对各级面积做勾稽。',
      params: [],
      metrics,
      read: checks.length ? checks : ['尚未产生分级/风险结果，只能给淹没面积。'],
      next: ['导出结果或回到地图查看风险区划图层'],
      warnings: ['情景模拟未经实测水文率定，不能作为洪水预报或审批依据。'],
    },
  };
}

/** 面要素 → 外环 + 内环坐标组（分区统计入参） */
type ZonalRing = Array<[number, number]>;

function featureRings(f: Feature): ZonalRing[] {
  const g = f.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates as ZonalRing[];
  if (g.type === 'MultiPolygon') return (g.coordinates as ZonalRing[][]).flat();
  return [];
}

function zonalFailure(
  step: ChainStep,
  startedAt: number,
  reason: string,
  fixes: string[]
): StepExecResult {
  return {
    ok: false,
    durationMs: performance.now() - startedAt,
    stop: { reason: 'execution-failed', stepId: step.id, message: reason, fixes },
    failure: { tool: cardToolOf(step), title: '分区统计未完成', reason, fixes },
  };
}

/**
 * ROI「设定区域」节点
 *
 * 输入槽位：region（vector-polygon，可选，绑定已有 ROI/面图层）
 * 输出槽位：region（vector-polygon）
 *
 * 绑定图层时以其几何为准并忽略形状参数；未绑定时按参数派生面并落地为 role:'roi' 图层。
 * 同名同参数幂等：重复执行只覆盖同名图层，不堆叠。
 */
function runRoiDefine(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const bound = slotLayer(ctx, runtime, step.id, 'region');
  if (bound) {
    const isPolygon = bound.features.some(
      (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
    );
    if (!isPolygon) {
      return {
        ok: false,
        durationMs: performance.now() - startedAt,
        stop: {
          reason: 'invalid-param',
          stepId: step.id,
          message: '绑定的图层不是面图层，无法作为分析区域',
          fixes: ['改选 ROI 或面图层', '或解绑后按参数生成区域'],
        },
      };
    }
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'region', kind: 'vector-polygon', layerId: bound.id, layerName: bound.name }],
      metrics: [
        { label: '区域来源', value: '绑定图层' },
        { label: '图层', value: bound.name },
        { label: '要素数', value: String(bound.features.length) },
      ],
      message: `使用绑定图层「${bound.name}」作为分析区域，已忽略形状参数。`,
    };
  }

  const pick = (key: string, fallback: number) => {
    const { value } = getNumberParam(step, runtime, key);
    return value ?? fallback;
  };
  const shape = getParamValue(step, runtime, 'shape') === 'circle' ? 'circle' : 'rect';
  const spec = normalizeRoiSpec({
    version: 1,
    kind: shape,
    center: [pick('centerLng', 110.7422), pick('centerLat', 35.1019)],
    width: pick('width', 2000),
    height: pick('height', 2000),
    radius: pick('radius', 1000),
    rotation: pick('rotation', 0),
  });
  const invalid = validateRoiSpec(spec);
  if (invalid) {
    return {
      ok: false,
      durationMs: performance.now() - startedAt,
      stop: { reason: 'invalid-param', stepId: step.id, message: invalid, fixes: ['检查中心/宽高或半径参数'] },
    };
  }

  const name = (getParamValue(step, runtime, 'name') || 'ROI 区域').trim() || 'ROI 区域';
  const existing = ctx.layers.find((l) => l.role === 'roi' && l.name === name);
  const layerId = existing?.id ?? `roi-chain-${Date.now()}`;
  const layer: Layer = {
    id: layerId,
    name,
    type: 'vector',
    role: 'roi',
    roi: spec,
    visible: true,
    opacity: 1,
    features: [roiDerivedFeature(layerId, spec, name)],
    symbol: { ...defaultFillSymbol, fillColor: '#f59e0b', outlineColor: '#b45309', fillOpacity: 1 },
  };
  replaceLayer(ctx, layer);

  const areaKm2 = roiAreaM2(spec) / 1e6;
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'region', kind: 'vector-polygon', layerId, layerName: name }],
    metrics: [
      { label: '区域来源', value: '参数派生' },
      { label: '形状', value: describeRoi(spec) },
      { label: '面积', value: `${areaKm2.toFixed(4)} km²` },
      { label: '中心', value: `${spec.center[0].toFixed(6)}, ${spec.center[1].toFixed(6)}` },
    ],
  };
}

/** POI「标记兴趣点」节点：写入/更新一个 POI 点，不做任何区域统计 */
function runPoiMark(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const name = (getParamValue(step, runtime, 'name') || '').trim();
  const lng = getNumberParam(step, runtime, 'lng').value;
  const lat = getNumberParam(step, runtime, 'lat').value;
  if (!name || lng === undefined || lat === undefined) {
    return {
      ok: false,
      durationMs: performance.now() - startedAt,
      stop: {
        reason: 'missing-param',
        stepId: step.id,
        message: '标记兴趣点缺少名称或经纬度',
        fixes: ['填写 name / lng / lat，例如 避难点 110.74 35.10'],
      },
    };
  }
  const layerName = (getParamValue(step, runtime, 'poiLayer') || '兴趣点').trim() || '兴趣点';
  const category = getParamValue(step, runtime, 'category') || undefined;
  const note = getParamValue(step, runtime, 'note') || undefined;

  const existingLayer = ctx.layers.find((l) => l.role === 'poi' && l.name === layerName);
  const layerId = existingLayer?.id ?? `poi-chain-${Date.now()}`;
  const existingFeature = existingLayer?.features.find((f) => f.properties?.name === name);
  const existingId = existingFeature?.properties?.id as string | undefined;
  const feature = createPoiFeature(layerId, { name, lng, lat, ...(category ? { category } : {}), ...(note ? { note } : {}) }, existingId);

  const features = existingLayer
    ? existingFeature && existingId
      ? existingLayer.features.map((f) => (f.properties?.id === existingId ? feature : f))
      : [...existingLayer.features, feature]
    : [feature];

  const layer: Layer = {
    ...(existingLayer ?? {
      id: layerId,
      name: layerName,
      type: 'vector' as const,
      role: 'poi' as const,
      poiConfig: {},
      visible: true,
      opacity: 1,
      features: [],
      symbol: { ...defaultMarkerSymbol, color: '#ef4444', outlineColor: '#ffffff' },
    }),
    features,
  };
  replaceLayer(ctx, layer);

  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'poi', kind: 'vector-point', layerId, layerName }],
    metrics: [
      { label: '点位', value: name },
      { label: '坐标', value: `${lng.toFixed(6)}, ${lat.toFixed(6)}` },
      { label: '图层', value: layerName },
      { label: '点位总数', value: String(features.length) },
    ],
  };
}

/** POI「周边检索」节点：纯本地测地距离过滤 + 排序，输出表，不改任何图层 */
function runPoiNearby(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const poiLayer = slotLayer(ctx, runtime, step.id, 'poi');
  const records = (poiLayer ? [poiLayer] : ctx.layers.filter((l) => l.role === 'poi')).flatMap((l) =>
    l.features.map((f) => poiFromFeature(f, l.id)).filter((p): p is NonNullable<typeof p> => p !== null),
  );
  if (!records.length) {
    return {
      ok: false,
      durationMs: performance.now() - startedAt,
      stop: {
        reason: 'missing-data',
        stepId: step.id,
        message: '周边检索没有可用的 POI',
        fixes: ['先把 POI 点接入 poi 槽位', '或先在图层面板创建 POI 点'],
      },
    };
  }
  const center = records[0];
  const radius = getNumberParam(step, runtime, 'radius').value ?? 1000;
  const limit = getNumberParam(step, runtime, 'limit').value ?? 20;
  const sameLayerOnly = getParamValue(step, runtime, 'sameLayerOnly') !== 'false';
  const pool = sameLayerOnly ? records.filter((r) => r.layerId === center.layerId) : records;
  const rows = nearbyPois([center.lng, center.lat], pool, radius, { excludeId: center.id, limit }).map((p) => ({
    name: p.name,
    category: p.category ?? '',
    distance_m: Number(p.distanceM.toFixed(2)),
    bearing_deg: Number(p.bearingDeg.toFixed(1)),
    lng: Number(p.lng.toFixed(6)),
    lat: Number(p.lat.toFixed(6)),
  }));

  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'nearby', kind: 'table', layerName: `${center.name} 周边检索` }],
    metrics: [
      { label: '中心点', value: center.name },
      { label: '搜索半径', value: `${radius} m` },
      { label: '命中点数', value: String(rows.length) },
      { label: '点池', value: sameLayerOnly ? '同图层' : '全部 POI 图层' },
    ],
    data: { rows, fields: { radius, limit, sameLayerOnly, center } },
    warnings: rows.length === 0 ? ['半径内没有其他 POI，可调大 radius。'] : undefined,
  };
}

/**
 * 栅格分区统计（链内工具，当前无面板入口）
 *
 * 输入槽位：raster（栅格图层）、zones（面要素图层）
 * 输出槽位：stats（table，逐区域统计值）
 *
 * 结果卡归属必须由步骤 guideKey 传入，不新增 AnalysisToolKey；
 * 缺 guideKey 时显式失败，避免把记录归到一个不存在的工具分类。
 */
function runZonalSummary(
  step: ChainStep,
  runtime: ChainRuntime,
  ctx: StepExecContext
): StepExecResult {
  const startedAt = performance.now();
  if (!step.guideKey) {
    return zonalFailure(step, startedAt, '分区统计步骤缺少 guideKey（结果卡归属）', [
      '在步骤上设置 guideKey，例如 raster-mask',
    ]);
  }
  const gridLayer = slotLayer(ctx, runtime, step.id, 'raster');
  const zoneLayer = slotLayer(ctx, runtime, step.id, 'zones');
  if (!gridLayer?.rasterData) {
    return zonalFailure(step, startedAt, '分区统计缺少栅格输入', [
      '把栅格图层接到该步骤的 raster 槽位',
    ]);
  }
  if (!zoneLayer?.features?.length) {
    return zonalFailure(step, startedAt, '分区统计缺少面要素输入', [
      '把面图层接到该步骤的 zones 槽位',
    ]);
  }

  const grid = gridLayer.rasterData;
  const rows = zoneLayer.features.map((f, i) => {
    const rings = featureRings(f);
    const result = rings.length ? runZonalStats({ kind: 'grid', grid, rings }) : null;
    const stats = result && result.kind === 'grid' ? result.stats : null;
    return {
      zone: String(f.properties?.name ?? f.properties?.CODE ?? `要素${i + 1}`),
      count: stats?.count ?? 0,
      mean: stats?.mean ?? NaN,
      min: stats?.min ?? NaN,
      max: stats?.max ?? NaN,
      std: stats?.std ?? NaN,
      area: stats?.area ?? 0,
    };
  });

  const valid = rows.filter((r) => r.count > 0);
  const means = valid.map((r) => r.mean).filter((v) => Number.isFinite(v));
  // 按像元度数尺寸 + 区域中心纬度换算实际面积（zonalStats.area 只是像元计数，不能当 km² 用）
  const meanLat = ((grid.bbox[1] + grid.bbox[3]) / 2) * (Math.PI / 180);
  const cellKm2 =
    Math.abs(grid.cellSize.x) * 111.32 * Math.cos(meanLat) *
    Math.abs(grid.cellSize.y) * 111.32;
  const totalKm2 = valid.reduce((s, r) => s + r.count * cellKm2, 0);
  const meanRange = means.length
    ? `${Math.min(...means).toFixed(3)} ~ ${Math.max(...means).toFixed(3)}`
    : '—';

  // ── 写回分区面属性表 ──────────────────────────────────────────────
  // 字段规则：zs_<栅格图层名>_count/min/max/mean/std；同名字段每次覆盖，
  // 因此重复执行不会产生 mean_1 / mean_2 这类冗余列。
  const writeBack = getParamValue(step, runtime, 'writeBack') !== 'false';
  const fieldPrefix = zonalFieldPrefix(gridLayer.name);
  const warnings: string[] = ['按像元中心采样；边界像元的归属与按面积加权统计不同。'];
  const noGeometry = zoneLayer.features.filter((f) => featureRings(f).length === 0).length;
  if (noGeometry > 0) {
    warnings.push(`${noGeometry} 个要素不是 Polygon / MultiPolygon，未参与统计。`);
  }
  if (writeBack) {
    const nextFeatures = applyZonalStatsWriteBack(zoneLayer.features, rows, fieldPrefix);
    ctx.updateLayer(zoneLayer.id, { features: nextFeatures });
  }
  if (valid.length === 0) {
    warnings.push(
      `没有任何面要素与「${gridLayer.name}」的有效像元重叠` +
        (writeBack ? '，已写回 count=0 与空统计值。' : '。') +
        '请检查两者 CRS 与范围是否一致。'
    );
  }

  const metrics = [
    { label: '区域数', value: `${rows.length}` },
    { label: '有值区域', value: `${valid.length}` },
    { label: '有效像元面积', value: `${totalKm2.toFixed(1)} km²` },
    { label: '均值范围', value: meanRange },
    { label: '写回字段', value: writeBack ? `${fieldPrefix}_*` : '未写回' },
  ];

  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'stats', kind: 'table', layerName: `${gridLayer.name} 分区统计` }],
    metrics,
    data: { rows, fields: { prefix: fieldPrefix, written: writeBack } },
    card: {
      tool: cardToolOf(step),
      title: '栅格分区统计',
      method: '按面要素逐环提取像元，按像元中心采样统计 count / min / max / mean / std / area。',
      params: [
        { label: '写回属性表', value: writeBack ? `是（${fieldPrefix}_*）` : '否' },
      ],
      metrics,
      read: [
        `共 ${rows.length} 个区域，其中 ${valid.length} 个有有效像元。`,
        `均值范围 ${meanRange}。`,
        writeBack
          ? `已把结果写回「${zoneLayer.name}」属性表，可在属性表核对 ${fieldPrefix}_count/mean/min/max/std。`
          : '本次未写回属性表（writeBack 已关闭）。',
      ],
      next: ['打开属性表核对写回字段', '把 stats 表接到下游节点，或导出 CSV'],
      warnings,
    },
  };
}

function pickOption<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

function vectorFailure(
  step: ChainStep,
  startedAt: number,
  reason: 'missing-data' | 'missing-param' | 'invalid-param' | 'execution-failed',
  title: string,
  message: string,
  fixes: string[]
): StepExecResult {
  return {
    ok: false,
    durationMs: performance.now() - startedAt,
    stop: { reason, stepId: step.id, message, fixes },
    failure: { tool: cardToolOf(step), title, reason: message, fixes },
  };
}

const polygonFeatures = (layer: Layer): Feature[] =>
  layer.features.filter((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon');

const joinWarnings = (items: string[]): string[] => Array.from(new Set(items.filter(Boolean)));

const pointFeatures = (layer: Layer): Feature<Point>[] =>
  layer.features.filter((f): f is Feature<Point> => f.geometry?.type === 'Point');

/** 缓冲区：调用既有米制分析平面缓冲实现 */
function runVectorBuffer(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const input = slotLayer(ctx, runtime, step.id, 'features');
  if (!input?.features.length) {
    return vectorFailure(step, startedAt, 'missing-data', '缓冲区缺少输入图层', '没有把待缓冲图层接到 features 槽位。', [
      '把点 / 线 / 面图层接到「待缓冲图层」',
      '或在图里先接一个「数据输入」节点',
    ]);
  }
  const distance = getNumberParam(step, runtime, 'distance').value;
  if (distance === undefined || !(distance > 0)) {
    return vectorFailure(step, startedAt, 'invalid-param', '缓冲距离无效', '缓冲距离必须大于 0。', [
      '填写正数距离，例如 500',
      '确认单位与分析目标一致（米 / 千米 / 英里 / 英尺）',
    ]);
  }

  const unit = pickOption(getParamValue(step, runtime, 'unit'), ['meters', 'kilometers', 'miles', 'feet'] as const, 'meters');
  const side = pickOption(getParamValue(step, runtime, 'side'), ['left', 'right', 'both'] as const, 'both');
  const cap = pickOption(getParamValue(step, runtime, 'cap'), ['round', 'square', 'flat'] as const, 'round');
  const join = pickOption(getParamValue(step, runtime, 'join'), ['round', 'bevel', 'miter'] as const, 'round');
  const dissolve = getParamValue(step, runtime, 'dissolve') !== 'false';
  const steps = Math.min(1024, Math.max(8, getNumberParam(step, runtime, 'steps').value ?? 128));

  try {
    const result = createBufferPro(input.features, { distance, unit, dissolve, side, cap, join, steps });
    const warnings = [...result.warnings];
    if (result.failed.length > 0) {
      warnings.push(`${result.failed.length} 个要素缓冲失败（如零长度线 / 空几何），已跳过。`);
    }
    if (!result.features.length) {
      return vectorFailure(
        step,
        startedAt,
        'invalid-param',
        '缓冲区结果为空',
        warnings.join('；') || '输入要素无法生成缓冲面。',
        ['检查输入图层是否为空或几何退化', '尝试增大缓冲距离', '确认图层几何类型为点 / 线 / 面']
      );
    }

    const layer: Layer = {
      id: `chain-buffer-${Date.now()}`,
      name: '缓冲区',
      type: 'vector',
      visible: true,
      opacity: 0.85,
      features: result.features as Feature[],
      symbol: { ...defaultFillSymbol, fillColor: '#3b82f6', outlineColor: '#1d4ed8', fillOpacity: 0.28 },
    };
    replaceLayer(ctx, layer);

    const metrics = [
      { label: '输入要素', value: String(result.inputCount) },
      { label: '输出面', value: String(result.features.length) },
      { label: '缓冲半径', value: `${distance} ${unit}` },
      { label: '面积', value: fmtKm2(result.areaM2 / 1e6) },
    ];
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'buffer', kind: 'vector-polygon', layerId: layer.id, layerName: layer.name }],
      metrics,
      card: {
        tool: 'buffer',
        title: '缓冲区分析',
        method: '在米制分析平面上构造缓冲环（side / cap / join / steps 真实生效），turf 只做自相交拆分与融合。',
        params: [
          { label: '缓冲距离', value: `${distance} ${unit}` },
          { label: '单双侧', value: side },
          { label: '端点 / 拐角', value: `${cap} / ${join}` },
          { label: '融合', value: dissolve ? '是' : '否' },
        ],
        metrics,
        read: [
          `共 ${result.inputCount} 个输入要素，生成 ${result.features.length} 个缓冲面。`,
          `面积 ${fmtKm2(result.areaM2 / 1e6)} 按分析投影平面量算（${result.analysisEpsg}）。`,
          dissolve ? '重叠区域已融合，面积不会重复计算。' : '未融合：重叠区域会在面要素间重复。',
        ],
        next: ['与其它面图层做裁剪 / 叠加', '按缓冲面统计内部要素', '导出缓冲面继续制图'],
        warnings,
      },
    };
  } catch (error) {
    return vectorFailure(
      step,
      startedAt,
      'execution-failed',
      '缓冲区执行失败',
      error instanceof Error ? error.message : String(error),
      ['检查输入图层几何是否有效', '换一个缓冲距离或单位重试']
    );
  }
}

/** 裁剪 / 叠加：面 × 面走既有叠置实现，面 × 点 / 线走扩展拓扑引擎 */
function runVectorOverlay(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const isClip = step.tool === 'vector-clip';
  const aId = isClip ? 'input' : 'a';
  const bId = isClip ? 'clip' : 'b';
  const a = slotLayer(ctx, runtime, step.id, aId);
  const b = slotLayer(ctx, runtime, step.id, bId);
  if (!a?.features.length) {
    return vectorFailure(step, startedAt, 'missing-data', isClip ? '裁剪缺少待裁剪图层' : '叠加缺少图层 A', `没有把图层接到 ${aId} 槽位。`, [
      isClip ? '把待裁剪的面图层接到「待裁剪图层」' : '把第一个面图层接到「图层 A」',
    ]);
  }
  if (!b?.features.length) {
    return vectorFailure(step, startedAt, 'missing-data', isClip ? '裁剪缺少边界图层' : '叠加缺少图层 B', `没有把图层接到 ${bId} 槽位。`, [
      isClip ? '把作为裁剪边界的面图层接到「裁剪边界」' : '把第二个面图层接到「图层 B」',
      '边界与待处理图层不能是同一份数据',
    ]);
  }
  const operation: OverlayOperation = isClip
    ? 'clip'
    : pickOption(getParamValue(step, runtime, 'operation'), ['intersect', 'union', 'difference'] as const, 'intersect');
  const tolerance = Math.max(0, getNumberParam(step, runtime, 'tolerance').value ?? 0.01);
  const joinAttributes = getParamValue(step, runtime, 'joinAttributes') === 'all' ? 'all' : 'index-only';
  const keepEmpty = getParamValue(step, runtime, 'keepEmpty') === 'true';
  const requestedGeometry = pickOption(
    getParamValue(step, runtime, 'outputGeometry'),
    ['auto', 'polygon', 'line', 'point'] as const,
    'auto'
  );
  const kindA = layerKindOf(a.features);
  const kindB = layerKindOf(b.features);

  // 非面组合（面 × 点 / 面 × 线 / 线 × 线）或显式要求输出线：走扩展拓扑引擎
  if (
    kindA !== 'polygon' ||
    kindB !== 'polygon' ||
    requestedGeometry === 'line' ||
    requestedGeometry === 'point'
  ) {
    let extended: ReturnType<typeof overlayVector>;
    try {
      extended = overlayVector(a.features, b.features, operation, {
        toleranceMeters: tolerance,
        joinAttributes,
        keepEmpty,
        analysisEpsg: getParamValue(step, runtime, 'analysisEpsg')?.trim() || undefined,
        outputGeometry: requestedGeometry,
      });
    } catch (error) {
      return vectorFailure(
        step,
        startedAt,
        'invalid-param',
        isClip ? '裁剪组合不支持' : '叠加组合不支持',
        error instanceof Error ? error.message : String(error),
        [
          '面 × 面：直接求交 / 并集 / 差集',
          '面 × 点：用面筛选点（求交保留内部，差集保留外部）',
          '面 × 线：用面裁剪线；线 × 线：只做求交输出交点',
        ]
      );
    }

    const geometry: TopologyGeometry = extended.geometry;
    const layerName = isClip ? '裁剪结果' : '叠加结果';
    const metrics =
      geometry === 'point'
        ? [
            { label: '输入 A', value: String(extended.inputA) },
            { label: '输入 B', value: String(extended.inputB) },
            { label: '输出点', value: String(extended.features.length) },
          ]
        : geometry === 'line'
          ? [
              { label: '输入 A', value: String(extended.inputA) },
              { label: '输入 B', value: String(extended.inputB) },
              { label: '输出线', value: String(extended.features.length) },
              { label: '输出长度', value: `${(extended.lengthOut_m / 1000).toFixed(3)} km` },
            ]
          : [
              { label: 'A 侧面积', value: fmtKm2(extended.areaA_m2 / 1e6) },
              { label: 'B 侧面积', value: fmtKm2(extended.areaB_m2 / 1e6) },
              { label: '输出面积', value: fmtKm2(extended.areaOut_m2 / 1e6) },
              { label: '输出面', value: String(extended.features.length) },
            ];

    if (!extended.features.length) {
      return {
        ok: true,
        durationMs: performance.now() - startedAt,
        outputs: [],
        metrics,
        message: '拓扑运算没有产出结果，未生成图层。',
        warnings: joinWarnings(extended.warnings).concat('输出为空：请检查掩膜与被处理图层是否相交。'),
        card: {
          tool: cardToolOf(step),
          title: `${isClip ? '矢量裁剪' : '矢量叠加'}（空结果）`,
          method: '在米制分析平面内做非面拓扑运算：点做内外判定，线按面边界切分后逐段判定。',
          params: [{ label: '容差', value: `${tolerance} m` }],
          metrics,
          read: ['输出为空不代表执行失败：请检查两组图层是否真的相交。'],
          next: ['换一组确实相交的图层', '检查图层是否在同一坐标系 / 范围'],
          warnings: joinWarnings(extended.warnings),
        },
      };
    }

    const layer: Layer = {
      id: `chain-${isClip ? 'clip' : 'overlay'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: layerName,
      type: 'vector',
      visible: true,
      opacity: 0.85,
      features: extended.features as Feature[],
      symbol:
        geometry === 'line'
          ? { ...defaultLineSymbol, color: '#8b5cf6', width: 1.6 }
          : geometry === 'point'
            ? { ...defaultMarkerSymbol, color: '#8b5cf6', outlineColor: '#5b21b6' }
            : { ...defaultFillSymbol, fillColor: '#8b5cf6', outlineColor: '#6d28d9', fillOpacity: 0.32 },
    };
    replaceLayer(ctx, layer);
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: isClip ? 'clipped' : 'overlay', kind: `vector-${geometry}`, layerId: layer.id, layerName: layer.name }],
      metrics,
      card: {
        tool: cardToolOf(step),
        title: isClip ? '矢量裁剪' : '矢量叠加',
        method: '在米制分析平面内做非面拓扑运算，结果回到 EPSG:4326；容差只作用于掩膜面边界。',
        params: [
          { label: '运算', value: isClip ? 'clip（保留落在面内的部分）' : operation },
          { label: '输出几何', value: geometry === 'line' ? '线' : geometry === 'point' ? '点' : '面' },
          { label: '容差', value: `${tolerance} m` },
        ],
        metrics,
        read:
          geometry === 'point'
            ? [`输出 ${extended.features.length} 个点，属性沿用被筛选图层。`]
            : geometry === 'line'
              ? [
                  `输出 ${extended.features.length} 段线，总长 ${(extended.lengthOut_m / 1000).toFixed(3)} km。`,
                  '线段在面边界处切开，逐段判定内外。',
                ]
              : [`输出 ${extended.features.length} 个面。`],
        next: ['把结果继续接到制图或统计节点', '导出结果核对边界', '换一组掩膜边界再试'],
        warnings: joinWarnings(extended.warnings),
      },
    };
  }

  const polygonsA = polygonFeatures(a);
  const polygonsB = polygonFeatures(b);
  if (!polygonsA.length || !polygonsB.length) {
    return vectorFailure(step, startedAt, 'invalid-param', '输入不是面图层', '矢量裁剪 / 叠加目前只支持面要素。', [
      '改选 Polygon / MultiPolygon 图层',
      '点或线图层请改用缓冲区或空间统计',
    ]);
  }

  let result: ReturnType<typeof overlayPolygons>;
  try {
    result = overlayPolygons(polygonsA, polygonsB, operation, {
      toleranceMeters: tolerance,
      joinAttributes,
      keepEmpty,
    });
  } catch (error) {
    return vectorFailure(
      step,
      startedAt,
      'execution-failed',
      isClip ? '裁剪执行失败' : '叠加执行失败',
      error instanceof Error ? error.message : String(error),
      ['检查两组面图层是否有效', '先修复自相交或空几何后重试']
    );
  }

  const warnings = [...result.warnings];
  const title = isClip
    ? '矢量裁剪'
    : operation === 'intersect'
      ? '矢量叠加 · 求交'
      : operation === 'union'
        ? '矢量叠加 · 并集'
        : '矢量叠加 · 差集';
  const metricRows = [
    { label: 'A 侧面积', value: fmtKm2(result.areaA_m2 / 1e6) },
    { label: 'B 侧面积', value: fmtKm2(result.areaB_m2 / 1e6) },
    { label: '输出面积', value: fmtKm2(result.areaOut_m2 / 1e6) },
    { label: '输出面', value: String(result.features.length) },
  ];

  if (!result.features.length) {
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [],
      metrics: metricRows,
      message: '两组面没有产生有效叠加结果，未生成图层。',
      warnings: [...warnings, '输出为空：两组面可能不相交，或 A 已被 B 完全覆盖。'],
      card: {
        tool: cardToolOf(step),
        title: `${title}（空结果）`,
        method: '在米制分析平面上做拓扑运算，输入先清理坐标并按容差吸附。',
        params: [{ label: '容差', value: `${tolerance} m` }],
        metrics: metricRows,
        read: [
          `A 侧 ${fmtKm2(result.areaA_m2 / 1e6)}，B 侧 ${fmtKm2(result.areaB_m2 / 1e6)}。`,
          '输出为空不代表执行失败：请检查两组面是否真的相交。',
        ],
        next: ['换一组确实相交的面图层', '检查图层是否在同一坐标系 / 范围'],
        warnings,
      },
    };
  }

  const layer: Layer = {
    id: `chain-${isClip ? 'clip' : 'overlay'}-${Date.now()}`,
    name: isClip ? '裁剪结果' : '叠加结果',
    type: 'vector',
    visible: true,
    opacity: 0.85,
    features: result.features as Feature[],
    symbol: { ...defaultFillSymbol, fillColor: '#8b5cf6', outlineColor: '#6d28d9', fillOpacity: 0.32 },
  };
  replaceLayer(ctx, layer);

  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: isClip ? 'clipped' : 'overlay', kind: 'vector-polygon', layerId: layer.id, layerName: layer.name }],
    metrics: metricRows,
    card: {
      tool: cardToolOf(step),
      title,
      method: '在米制分析平面上做拓扑运算，输入先清理坐标并按容差吸附；结果回到 EPSG:4326。',
      params: [
        { label: '运算', value: isClip ? 'clip（保留 A 落在 B 内的部分）' : operation },
        { label: '容差', value: `${tolerance} m` },
        { label: '连接属性', value: joinAttributes === 'all' ? '回填 B 字段（b_ 前缀）' : '只保留 A 字段' },
      ],
      metrics: metricRows,
      read: [
        `输出 1 个面要素，面积 ${fmtKm2(result.areaOut_m2 / 1e6)}。`,
        `分析投影 ${result.analysisEpsg}，面积按投影平面量算。`,
        warnings.length ? '输入存在被跳过的非面要素或拓扑警告，详见下方。' : '两组输入均为有效面要素。',
      ],
      next: ['把结果接到分区统计或制图节点', '导出叠加结果继续处理', '对结果再做一次缓冲或叠加'],
      warnings,
    },
  };
}

/** IDW：调用既有插值服务（自动像元 + Worker），不改算法 */
async function runIdwInterpolation(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const startedAt = performance.now();
  const input = slotLayer(ctx, runtime, step.id, 'points');
  if (!input?.features.length) {
    return vectorFailure(step, startedAt, 'missing-data', 'IDW 缺少点图层', '没有把站点图层接到 points 槽位。', [
      '把带数值字段的点图层接到「站点图层」',
      '或用示例降水站点先验证流程',
    ]);
  }
  const points = pointFeatures(input);
  if (points.length < 3) {
    return vectorFailure(step, startedAt, 'invalid-param', 'IDW 站点不足', `当前只有 ${points.length} 个点要素，至少需要 3 个。`, [
      '补足或导入至少 3 个点要素',
      '确认图层几何类型为点',
    ]);
  }
  const bbox = bboxOfFeatures(points);
  if (!(bbox[2] > bbox[0] && bbox[3] > bbox[1])) {
    return vectorFailure(step, startedAt, 'invalid-param', 'IDW 范围无效', '所有站点几乎重合，无法确定插值范围。', [
      '检查站点坐标是否全部相同',
      '补足分布在范围内的站点',
    ]);
  }
  const padX = (bbox[2] - bbox[0]) * 0.05;
  const padY = (bbox[3] - bbox[1]) * 0.05;
  const padded: [number, number, number, number] = [bbox[0] - padX, bbox[1] - padY, bbox[2] + padX, bbox[3] + padY];

  const maxCells = Math.max(1000, getNumberParam(step, runtime, 'maxCells').value ?? 250_000);
  const cellRaw = Number.parseFloat(getParamValue(step, runtime, 'cellSize') || '0');
  const cellSizeMeters = cellRaw > 0 ? cellRaw : suggestIdwCellSize(padded, maxCells);
  const power = getNumberParam(step, runtime, 'power').value ?? 2;
  if (!(power > 0)) {
    return vectorFailure(step, startedAt, 'invalid-param', 'IDW 幂次无效', '幂次必须大于 0。', ['填写大于 0 的幂次，例如 2']);
  }
  const valueField = (getParamValue(step, runtime, 'valueField') || '').trim() || undefined;
  const numeric = layerFieldNames(input).numeric;

  try {
    const result = await runIdw(points, {
      bbox: padded,
      cellSizeMeters,
      power,
      searchRadiusMeters: Math.max(0, getNumberParam(step, runtime, 'searchRadius').value ?? 0),
      k: Math.max(0, Math.floor(getNumberParam(step, runtime, 'k').value ?? 12)),
      minStations: Math.max(1, Math.floor(getNumberParam(step, runtime, 'minStations').value ?? 1)),
      valueField,
      maxCells,
      crossValidate: getParamValue(step, runtime, 'crossValidate') !== 'false',
      name: 'IDW 插值',
    });
    const dataUrl = renderGridToImage(result.grid, { stops: PRESETS.viridis });
    if (!dataUrl) {
      return vectorFailure(step, startedAt, 'execution-failed', 'IDW 渲染失败', '插值网格无法生成预览图。', [
        '缩小分析范围或增大像元尺寸后重试',
      ]);
    }
    const layerName = `IDW插值_${Math.round(cellSizeMeters)}m`;
    const layer = rasterLayer(layerName, result.grid, dataUrl, 'continuous');
    replaceLayer(ctx, layer);

    const d = result.diagnostics;
    const fmt = (v: number, digits = 2) => (Number.isNaN(v) ? '—' : v.toFixed(digits));
    const metrics = [
      { label: '网格', value: `${result.grid.width} × ${result.grid.height}` },
      { label: '像元', value: `${Math.round(cellSizeMeters)} m` },
      { label: '站点', value: `${d.usedStationCount} / ${d.stationCount}` },
      { label: '执行路径', value: result.usedWorker ? 'Worker' : '主线程' },
      { label: 'LOO RMSE', value: fmt(d.rmse) },
    ];
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'grid', kind: 'raster-continuous', layerId: layer.id, layerName: layer.name }],
      metrics,
      data: { diagnostics: d, cells: result.grid.width * result.grid.height, usedWorker: result.usedWorker },
      card: {
        tool: 'idw',
        title: 'IDW 反距离加权插值',
        method: '在米制分析平面上计算站点距离，按幂次反距离加权生成 Float32 栅格；大网格自动走 Worker。',
        params: [
          { label: '幂次', value: String(power) },
          { label: '搜索半径', value: d.searchRadiusMeters > 0 ? `${d.searchRadiusMeters} m` : '不限制' },
          { label: '最近 k', value: d.k > 0 ? String(d.k) : '全部' },
          { label: '数值字段', value: valueField ?? '自动识别' },
        ],
        metrics,
        read: [
          `用 ${d.usedStationCount} 个站点生成 ${result.grid.width}×${result.grid.height} 网格。`,
          `留一法 RMSE ${fmt(d.rmse)}、MAE ${fmt(d.mae)}；R² ${fmt(d.r2, 3)}，越接近 1 越好。`,
          d.noDataCells > 0 ? `${d.noDataCells} 个像元因邻域站点不足而无值。` : '所有像元都有插值结果。',
          result.usedWorker ? '本次走 Worker，主线程未阻塞。' : '本次在主线程执行。',
        ],
        next: ['做等高线或坡度坡向', '按分区统计均值', '调整幂次 / 搜索半径后对比 RMSE'],
        warnings: result.skipped.length ? [`${result.skipped.length} 个点缺少有效值被跳过（${result.skipped[0]!.reason}）。`] : [],
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return vectorFailure(step, startedAt, 'invalid-param', 'IDW 无法生成', message, [
      numeric.length ? `换一个数值字段（当前可用：${numeric.join(' / ')}）` : '给点图层补充数值字段（如 value / z / precip_mm）',
      '把像元大小调大或缩小分析范围，避免超过像元上限',
      '确认搜索半径与最少站点数不会导致大面积无值',
    ]);
  }
}

/** TIN：调用共享的 turf.tin 实现（与分析面板同一套代码） */
function runTinBuild(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const input = slotLayer(ctx, runtime, step.id, 'points');
  if (!input?.features.length) {
    return vectorFailure(step, startedAt, 'missing-data', 'TIN 缺少点图层', '没有把站点图层接到 points 槽位。', [
      '把点图层接到「站点图层」',
      '确认点要素数量不少于 3 个',
    ]);
  }
  const points = pointFeatures(input);
  const valueField = (getParamValue(step, runtime, 'valueField') || '').trim() || undefined;
  const result = runTin(points, { valueField });
  if (!result.ok) {
    return vectorFailure(step, startedAt, 'invalid-param', 'TIN 无法生成', result.message, result.fixes);
  }

  const layer: Layer = {
    id: `chain-tin-${Date.now()}`,
    name: 'TIN三角网',
    type: 'vector',
    visible: true,
    opacity: 0.85,
    features: result.triangles,
    symbol: { ...defaultFillSymbol, fillColor: '#94a3b8', outlineColor: '#334155', fillOpacity: 0.35 },
  };
  replaceLayer(ctx, layer);

  const s = result.stats;
  const valueText =
    Number.isFinite(s.minValue) && Number.isFinite(s.maxValue)
      ? `${s.minValue.toFixed(1)} – ${s.maxValue.toFixed(1)} ${s.unit}`
      : '—（仅拓扑）';
  const metrics = [
    { label: '三角面', value: s.triangleCount.toLocaleString() },
    { label: '顶点', value: s.vertexCount.toLocaleString() },
    { label: '平均边长', value: `${s.avgEdgeKm.toFixed(1)} km` },
    { label: '最大边长', value: `${s.maxEdgeKm.toFixed(1)} km` },
    { label: '退化三角', value: `${s.degenerate} 个` },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'tin', kind: 'vector-polygon', layerId: layer.id, layerName: layer.name }],
    metrics,
    data: { stats: s },
    card: {
      tool: 'tin',
      title: valueField ? `TIN 三角网（${valueField}）` : 'TIN 三角网（仅拓扑）',
      method: '在分析投影平面内按 0.5 m 去重后执行 Delaunay 三角化，三角形写入 a/b/c 与三站均值。',
      params: [
        { label: '数值字段', value: valueField || '未选择（仅拓扑）' },
        { label: '站点数', value: `${s.usedCount} / ${s.inputCount}` },
        { label: '平均站距', value: s.spacingKm === null ? '—' : `${s.spacingKm.toFixed(2)} km` },
      ],
      metrics,
      legend: result.legend,
      read: [
        `共 ${s.triangleCount} 个三角形，值域 ${valueText}。`,
        'TIN 是插值骨架 / DEM 的前一步，三角形内部按线性过渡。',
        s.degenerate > 0 ? `检测到 ${s.degenerate} 个退化三角形，请先清理重复点。` : '未检测到退化三角形。',
      ],
      next: ['导出 TIN 继续处理', '以 TIN 作为 DEM / 格网的前一步', '继续做坡度坡向或剖面'],
      warnings: result.warnings,
    },
  };
}

/* ------------------------------------------------------------------ *
 * 批 0：把已登记未接线的分析工具接上执行器
 *
 * 原则：算法一律复用面板 / 共享实现（reprojectFeatures、warpRaster、interpolateIDW、
 * runContourAsync、reclassify、weightedSum、applyMask、clipGridToPolygon、
 * maskGridByPolygon、resample 系列），这里只做「槽位 → 参数 → 既有函数」的编排。
 * 结果卡一律归到本工具自己的 key（cardToolOf 读 step.guideKey / step.tool）。
 * ------------------------------------------------------------------ */

/** 槽位图层 → 统一数值栅格（栅格图层用 rasterData，DEM 图层桥接为 RasterGrid） */
const gridOfLayer = (layer: Layer | undefined): RasterGrid | undefined => {
  if (!layer) return undefined;
  if (layer.rasterData) return layer.rasterData;
  if (layer.demData) return gridFromDEM(layer.demData, layer.name);
  return undefined;
};

/** 统一失败返回：stop 与 failure 同时给出原因与修复建议 */
function toolFail(
  step: ChainStep,
  startedAt: number,
  reason: ChainStopReason,
  title: string,
  message: string,
  fixes: string[]
): StepExecResult {
  return {
    ok: false,
    durationMs: performance.now() - startedAt,
    stop: { reason, stepId: step.id, message, fixes },
    failure: { tool: cardToolOf(step), title, reason: message, fixes },
  };
}

/** 重分类 / 分级结果的类别配色（低值 → 高值） */
const RECLASS_COLORS = ['#fde68a', '#fdba74', '#fca5a5', '#f9a8d4', '#c4b5fd', '#a5b4fc', '#93c5fd', '#86efac'];
const GRADE_COLORS = ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026'];

/** 栅格结果落图：连续值走色带、类别值走码表配色；同名图层先删再建，避免反复执行堆层 */
function publishGridLayer(
  ctx: StepExecContext,
  name: string,
  grid: RasterGrid,
  options: { kind?: 'continuous' | 'categorical'; categories?: RasterCategory[]; patch?: Partial<Layer> } = {}
): Layer | null {
  const kind = options.kind ?? 'continuous';
  const categories = options.categories;
  const dataUrl =
    kind === 'categorical' && categories?.length
      ? renderGridToImage(grid, { colorFn: (v) => categories.find((c) => c.code === v)?.color ?? null })
      : renderGridToImage(grid, { stops: PRESETS.viridis });
  if (!dataUrl) return null;
  const layer: Layer = { ...rasterLayer(name, grid, dataUrl, kind, categories), ...(options.patch ?? {}) };
  replaceLayer(ctx, layer);
  return layer;
}

const fmtNum = (v: number, digits = 2): string => {
  if (Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  return Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(digits);
};

/**
 * 坐标系重投影（reproject）
 *
 * 输入槽位：layer（矢量）/ raster（栅格），二者取其一
 * 输出槽位：reprojected（矢量）/ warped（栅格）
 * 复用 AnalysisPanel 的 reprojectFeatures 与 warpRaster。
 */
function runReproject(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const source = slotLayer(ctx, runtime, step.id, 'raster') ?? slotLayer(ctx, runtime, step.id, 'layer');
  if (!source) {
    return toolFail(step, startedAt, 'missing-data', '重投影缺少输入图层', '没有把矢量或栅格接到待重投影槽位。', [
      '把矢量图层接到「矢量图层」，或把栅格接到「栅格图层」',
      '先导入数据或运行上游节点',
    ]);
  }
  const from = layerCrs(source);
  const grid = gridOfLayer(source);
  const autoBbox = grid ? grid.bbox : source.features.length ? bboxOfFeatures(source.features) : undefined;
  const asked = (getParamValue(step, runtime, 'targetEpsg') || '').trim();
  if (!asked && !autoBbox) {
    return toolFail(step, startedAt, 'invalid-param', '重投影缺少目标坐标系', '目标 EPSG 为空，也没有可推断的范围。', [
      '在「目标 EPSG」里填写目标坐标系（如 4549）',
      '或确认输入图层带有效范围',
    ]);
  }

  try {
    const targetCode = asked || (autoBbox ? analysisCrsForBbox(autoBbox).epsg : '');
    const target = resolveCrs(targetCode);
    const zoneHint = crossZoneWarning(from, target.code);
    const name = `${source.name}_${target.code.replace(':', '')}`;

    // 栅格路径：逐目标像元反投影，真正产出新的 RasterGrid
    if (grid) {
      const method = pickOption(
        getParamValue(step, runtime, 'method'),
        ['nearest', 'bilinear', 'average'] as const,
        'bilinear'
      );
      const warped = warpRaster(grid, { from, to: target.code, method });
      const st = warped.stats;
      const layer = publishGridLayer(ctx, name, warped.grid, {
        patch: {
          // 投影坐标栅格无法叠在经纬度底图上：与面板一致，目标为 PCS 时默认不显示
          visible: target.type === 'GCS',
          crs: target.type === 'GCS' ? 'EPSG:4326' : target.code,
          crsSource: 'transform',
          sourceCrs: from,
        },
      });
      if (!layer) {
        return toolFail(step, startedAt, 'execution-failed', '栅格重投影失败', '重投影后的栅格无法渲染预览图。', [
          '缩小范围或调大目标像元尺寸后重试',
        ]);
      }
      const methodLabel = method === 'nearest' ? '最近邻' : method === 'bilinear' ? '双线性' : '块均值';
      return {
        ok: true,
        durationMs: performance.now() - startedAt,
        outputs: [{ slot: 'warped', kind: 'raster-continuous', layerId: layer.id, layerName: layer.name }],
        metrics: [
          { label: '源 / 目标', value: `${describeCrs(from)} → ${describeCrs(target.code)}` },
          { label: '行列', value: `${st.sourceSize[0]}×${st.sourceSize[1]} → ${st.targetSize[0]}×${st.targetSize[1]}` },
          { label: '有效像元', value: `${st.sourceValid} → ${st.targetValid}` },
          { label: '耗时', value: `${Math.round(performance.now() - startedAt)} ms` },
        ],
        card: {
          tool: cardToolOf(step),
          title: '栅格重投影完成',
          method: `按${methodLabel}重采样，把 ${from} 栅格逐目标像元反投影到 ${target.code}。`,
          params: [
            { label: '源坐标系', value: describeCrs(from) },
            { label: '目标坐标系', value: describeCrs(target.code) },
            { label: '重采样', value: methodLabel },
          ],
          metrics: [
            { label: '行列', value: `${st.sourceSize[0]}×${st.sourceSize[1]} → ${st.targetSize[0]}×${st.targetSize[1]}` },
            { label: '有效像元配额', value: `${st.sourceValid} → ${st.targetValid}`, hint: `覆盖率 ${(st.coverage * 100).toFixed(1)}%` },
            { label: '目标范围', value: st.targetBbox.map((v) => fmtNum(v, 5)).join(', ') },
            { label: '耗时', value: `${Math.round(st.elapsed)} ms` },
          ],
          read: [
            '像元尺寸变化来自源 / 目标 CRS 的单位换算，行列数随之调整，不是逐像元等面积。',
            `有效像元 ${st.sourceValid} → ${st.targetValid}；明显下降说明目标范围外扩或边缘无源数据。`,
            target.type === 'PCS' ? '投影坐标栅格不能在经纬度底图上直接叠加，结果图层默认隐藏。' : '目标为地理坐标系，可直接叠加。',
          ],
          next: ['继续做分级 / 掩膜 / 分区统计', '需要底图叠加时转回 EPSG:4326'],
          warnings: zoneHint ? [zoneHint] : undefined,
        },
      };
    }

    // 矢量路径：逐顶点变换并（可选）加密边界
    if (!source.features.length) {
      return toolFail(step, startedAt, 'missing-data', '重投影缺少要素', '该图层没有任何要素。', [
        '改选含要素的矢量图层',
        '或先导入 / 绘制点、线、面',
      ]);
    }
    const densify = Math.max(0, getNumberParam(step, runtime, 'densify').value ?? 0);
    const result = reprojectFeatures(source.features, { from, to: target.code, densify });
    const layer: Layer = {
      id: `chain-reproject-${Date.now()}`,
      name,
      type: 'vector',
      visible: true,
      opacity: 1,
      features: result.features as Feature[],
      crs: target.code,
      crsSource: 'transform',
      sourceCrs: from,
      ...(source.symbol ? { symbol: { ...source.symbol } } : {}),
    };
    replaceLayer(ctx, layer);
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'reprojected', kind: 'vector-any', layerId: layer.id, layerName: layer.name }],
      metrics: [
        { label: '源 / 目标', value: `${describeCrs(from)} → ${describeCrs(target.code)}` },
        { label: '要素数', value: String(layer.features.length) },
        { label: '顶点数', value: `${result.vertexCount} → ${result.densifiedVertexCount}` },
        { label: '往返最大误差', value: fmtNum(result.roundTripMaxError, 5) },
      ],
      card: {
        tool: cardToolOf(step),
        title: '矢量重投影完成',
        method: `逐顶点把 ${from} 坐标变换到 ${target.code}${densify > 0 ? `，跨界边按 ${densify} 步长加密` : ''}。`,
        params: [
          { label: '源坐标系', value: describeCrs(from) },
          { label: '目标坐标系', value: describeCrs(target.code) },
          { label: '边界加密步长', value: densify > 0 ? String(densify) : '不加密' },
        ],
        metrics: [
          { label: '要素数', value: String(layer.features.length) },
          { label: '顶点数', value: `${result.vertexCount} → ${result.densifiedVertexCount}` },
          { label: '往返最大误差', value: fmtNum(result.roundTripMaxError, 5) },
          { label: '耗时', value: `${Math.round(performance.now() - startedAt)} ms` },
        ],
        read: [
          '往返误差只反映坐标变换往返的一致性，不代表投影变形。',
          '结果图层以目标 CRS 存储，只能作为其它分析的输入，不能直接编辑。',
        ],
        next: ['与参考图层叠加', '面积 / 长度量算', '布局出图'],
        warnings: zoneHint ? [zoneHint] : undefined,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toolFail(step, startedAt, 'invalid-param', '重投影失败', message, [
      '确认目标 EPSG 在支持列表内（如 4326 / 4490 / 4549 / 32650）',
      '检查图层是否带有效范围或要素',
    ]);
  }
}

/**
 * 降水 IDW 插值（precip-idw）
 *
 * 输入槽位：points（降水站点） 输出槽位：grid（降水栅格）
 * 复用 PrecipitationPanel 的 extractStationsFromGeoJSON / calculateBBoxFromStations /
 * interpolateIDW / renderInterpolationToImage。
 */
function runPrecipIdw(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'points');
  if (!layer?.features.length) {
    return toolFail(step, startedAt, 'missing-data', '降水插值缺少站点图层', '没有把站点图层接到 points 槽位。', [
      '把带降水数值字段的点图层接到「站点图层」',
      '或先导入站点 CSV / GeoJSON',
    ]);
  }
  const numeric = layerFieldNames(layer).numeric;
  const asked = (getParamValue(step, runtime, 'valueField') || '').trim();
  const field = asked || numeric.find((f) => /降水|precip|rain/i.test(f)) || '';
  if (!field) {
    return toolFail(step, startedAt, 'missing-param', '缺少降水数值字段', '没有说明用哪个字段作为降水量。', [
      numeric.length ? `可用数值字段：${numeric.join(' / ')}` : '给站点图层补充数值字段（如 precip_mm）',
    ]);
  }
  if (!numeric.includes(field)) {
    return toolFail(step, startedAt, 'invalid-param', '降水字段不可用', `「${layer.name}」没有数值字段「${field}」。`, [
      numeric.length ? `改用数值字段：${numeric.join(' / ')}` : '给站点图层补充数值字段（如 precip_mm）',
    ]);
  }
  const stations = extractStationsFromGeoJSON(layer.features as unknown as Array<Record<string, unknown>>, field);
  if (stations.length < 3) {
    return toolFail(step, startedAt, 'invalid-param', '降水插值站点不足', `只有 ${stations.length} 个有效站点，IDW 至少需要 3 个。`, [
      '补充站点数据后重试',
      '检查字段值是否为空或非数值',
    ]);
  }
  const power = getNumberParam(step, runtime, 'power').value ?? 2;
  const resolution = Math.round(getNumberParam(step, runtime, 'resolution').value ?? 128);
  if (!(power > 0)) {
    return toolFail(step, startedAt, 'invalid-param', '降水插值幂次无效', '幂次必须大于 0。', ['填写大于 0 的幂次，例如 2']);
  }
  const bboxRaw = calculateBBoxFromStations(stations, 0);
  const padX = (bboxRaw[2] - bboxRaw[0]) * 0.05;
  const padY = (bboxRaw[3] - bboxRaw[1]) * 0.05;
  const bbox: [number, number, number, number] = [bboxRaw[0] - padX, bboxRaw[1] - padY, bboxRaw[2] + padX, bboxRaw[3] + padY];

  try {
    const result = interpolateIDW(stations, { power, resolution }, bbox);
    const dataUrl = renderInterpolationToImage(result, 'precipitation');
    let valid = 0;
    let total = 0;
    for (const row of result.data) {
      total += row.length;
      for (const v of row) if (Number.isFinite(v)) valid += 1;
    }
    const validRatio = total > 0 ? (valid / total) * 100 : 0;
    const grid = gridFrom2DArray(result.data, {
      bbox: result.bbox,
      noDataValue: Number.NaN,
      format: 'idw:precip',
      name: '降水量插值',
    });
    const layerOut = rasterLayer('降水量插值栅格', grid, dataUrl, 'continuous');
    replaceLayer(ctx, layerOut);
    const metrics = [
      { label: '参与站数', value: String(stations.length) },
      { label: '网格尺寸', value: `${result.width} × ${result.height}` },
      { label: '分析投影', value: `${result.epsg ?? '—'}（米制平面）` },
      { label: '值域', value: `${fmtNum(result.minValue, 1)} ~ ${fmtNum(result.maxValue, 1)} mm` },
      { label: '有效像元占比', value: `${validRatio.toFixed(1)}%` },
    ];
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'grid', kind: 'raster-continuous', layerId: layerOut.id, layerName: layerOut.name }],
      metrics,
      card: {
        tool: cardToolOf(step),
        title: '降水 IDW 插值完成',
        method: `用 ${stations.length} 个站点按距离反比（幂次 ${power}）插值成 ${result.width} × ${result.height} 降水网格。`,
        params: [
          { label: '站点图层', value: layer.name },
          { label: '数值字段', value: field },
          { label: '幂次', value: String(power) },
          { label: '网格分辨率', value: `${resolution} × ${resolution}` },
        ],
        metrics,
        read: [
          '站点之间的降水是内插示意值，不是实测。',
          '站点稀疏时，山区地形对降水的抬升效应无法体现。',
          '值域明显超出站点实测范围时，检查幂次是否过大。',
        ],
        next: ['生成等降水量线', '把降水栅格作为植物生态因子', '按面统计降水'],
        warnings: validRatio < 90 ? [`有效像元占比仅 ${validRatio.toFixed(1)}%，检查站点是否都在网格范围内。`] : undefined,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toolFail(step, startedAt, 'execution-failed', '降水插值失败', message, [
      '检查站点坐标是否有效',
      '降低网格分辨率后重试',
      '确认数值字段全部可解析为数值',
    ]);
  }
}

/**
 * 等降水量线（precip-isoline）
 *
 * 输入槽位：grid（降水栅格） 输出槽位：contours（等值线）
 * 复用 PrecipitationPanel 的 runContourAsync（kind:'grid'）与 suggestContourInterval。
 */
async function runPrecipIsoline(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): Promise<StepExecResult> {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'grid');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '等降水量线缺少降水栅格', '没有把降水栅格接到 grid 槽位。', [
      '先执行「降水 IDW 插值」，或把降水栅格接到「降水栅格」端口',
    ]);
  }
  const stats = buildStats(grid);
  const asked = getNumberParam(step, runtime, 'interval').value ?? 0;
  const interval = asked > 0 ? asked : suggestContourInterval(stats.max - stats.min);
  if (!(interval > 0) || !Number.isFinite(interval)) {
    return toolFail(step, startedAt, 'invalid-param', '等降水量线等值距无效', '栅格值域为 0，无法确定等值距。', [
      '换一张值域有差异的降水栅格',
      '或手工填写等值距（如 50）',
    ]);
  }

  try {
    const contours = await computeContours(
      { kind: 'grid', grid },
      { intervalMode: 'manual', interval, fieldName: 'precipitation', unit: 'mm', cardTool: cardToolOf(step) }
    );
    if (!contours.features.length) {
      const suggested = suggestContourInterval(stats.max - stats.min);
      return toolFail(
        step,
        startedAt,
        'invalid-param',
        '等降水量线生成失败',
        `等值距 ${interval} mm 下没有生成任何等值线（值域 ${fmtNum(stats.min, 1)} ~ ${fmtNum(stats.max, 1)} mm）。`,
        [`把等值距改为建议值 ${suggested} mm`, '检查降水栅格值域是否过窄']
      );
    }
    let vertices = 0;
    for (const f of contours.features) {
      const g = f.geometry;
      if (g?.type === 'LineString') vertices += g.coordinates.length;
      else if (g?.type === 'MultiLineString') for (const line of g.coordinates) vertices += line.length;
    }
    const name = `等降水量线（${interval} mm）`;
    const outLayer = rasterLikeVector(name, contours.features as unknown as Feature[], {
      west: grid.bbox[0],
      south: grid.bbox[1],
      east: grid.bbox[2],
      north: grid.bbox[3],
    });
    replaceLayer(ctx, outLayer);
    const metrics = [
      { label: '等值距', value: `${interval} mm` },
      { label: '等值线条数', value: contours.features.length.toLocaleString() },
      { label: '值域', value: `${fmtNum(stats.min, 1)} ~ ${fmtNum(stats.max, 1)} mm` },
      { label: '顶点数', value: vertices.toLocaleString() },
    ];
    return {
      ok: true,
      durationMs: performance.now() - startedAt,
      outputs: [{ slot: 'contours', kind: 'vector-line', layerId: outLayer.id, layerName: outLayer.name }],
      metrics,
      card: {
        tool: cardToolOf(step),
        title: `等降水量线（${interval} mm）`,
        method: `把降水栅格按 ${interval} mm 等值距追踪成线要素（与 DEM 等高线共用 marching squares 实现）。`,
        params: [
          { label: '降水栅格', value: layer.name },
          { label: '等值距', value: `${interval} mm` },
          { label: '单位', value: 'mm' },
        ],
        metrics,
        read: [
          '等值线只是插值面的切割，不代表真实观测等值线。',
          '站点稀疏区的等值线应视为示意，不要用于工程定量。',
          '等值距越小线越密，细节更多但也更容易碎。',
        ],
        next: ['叠加地形底图', '按降水分区统计', '布局制图导出'],
        warnings: vertices > 100000 ? [`顶点数 ${vertices.toLocaleString()} 较大，渲染可能卡顿；可调大等值距。`] : undefined,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toolFail(step, startedAt, 'execution-failed', '等降水量线生成失败', message, [
      '调小等值距后重试',
      '检查降水栅格是否有效',
    ]);
  }
}

/** 解析重分类区间：支持 JSON 数组或 `A~B:C` 简写（逗号 / 分号分隔） */
function parseReclassRanges(raw: string): { ranges?: ReclassRange[]; error?: string } {
  const text = (raw || '').trim();
  if (!text) return { error: '分类区间为空' };
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as Array<{ min: number; max: number; score: number }>;
      const ranges = parsed
        .map((r) => ({ min: Number(r.min), max: Number(r.max), score: Number(r.score) }))
        .filter((r) => Number.isFinite(r.min) && Number.isFinite(r.max) && Number.isFinite(r.score));
      if (!ranges.length) return { error: 'JSON 里没有可用的 min / max / score' };
      return { ranges: ranges.sort((a, b) => a.min - b.min) };
    } catch (error) {
      return { error: `JSON 解析失败：${error instanceof Error ? error.message : String(error)}` };
    }
  }
  const ranges: ReclassRange[] = [];
  for (const part of text.split(/[;；，,\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const hit = /^(-?[\d.]+)\s*~\s*(-?[\d.]+)\s*:\s*(-?[\d.]+)$/.exec(part);
    if (!hit) return { error: `无法解析区间「${part}」，格式应为 A~B:C（如 0~1000:1）` };
    ranges.push({ min: Number(hit[1]), max: Number(hit[2]), score: Number(hit[3]) });
  }
  if (!ranges.length) return { error: '分类区间为空' };
  return { ranges: ranges.sort((a, b) => a.min - b.min) };
}

/**
 * 栅格重分类（raster-reclass）
 *
 * 输入槽位：raster 输出槽位：reclassed
 * 复用 utils/raster/rasterReclass 的 reclassify。
 */
function runRasterReclass(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'raster');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '重分类缺少输入栅格', '没有把数值栅格接到 raster 槽位。', [
      '把栅格图层接到「输入栅格」端口',
      '先运行动上游栅格节点（如降水插值 / 地形渲染）',
    ]);
  }
  const parsed = parseReclassRanges(getParamValue(step, runtime, 'ranges'));
  if (!parsed.ranges) {
    return toolFail(step, startedAt, 'invalid-param', '重分类区间无效', parsed.error ?? '分类区间为空', [
      '填写区间，例如 0~1000:1',
      '或填写 JSON：[{"min":0,"max":1000,"score":1}]',
    ]);
  }
  const ranges = parsed.ranges;
  const elseValue = Number(getParamValue(step, runtime, 'elseValue'));
  const out = reclassify(grid, ranges, {
    elseValue: Number.isFinite(elseValue) ? elseValue : Number.NaN,
    name: `${layer.name}·重分类`,
  });
  const categories = withCategoryStats(
    out,
    ranges.map((r, i) => ({
      code: r.score,
      name: `${r.score} 分（${fmtNum(r.min)} ~ ${fmtNum(r.max)}）`,
      color: RECLASS_COLORS[i % RECLASS_COLORS.length]!,
    })),
    out.noDataValue
  );
  const outLayer = publishGridLayer(ctx, `${layer.name}·重分类`, out, { kind: 'categorical', categories });
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '重分类渲染失败', '结果栅格无法生成预览图。', ['换一个栅格或调整区间后重试']);
  }
  const stats = buildStats(out);
  const inputStats = buildStats(grid);
  const metrics = [
    { label: '分类区间数', value: String(ranges.length) },
    { label: '有效像元', value: stats.validCount.toLocaleString() },
    { label: '输出值域', value: `${fmtNum(stats.min)} ~ ${fmtNum(stats.max)}` },
    { label: '区间外像元', value: (inputStats.validCount - stats.validCount).toLocaleString() },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'reclassed', kind: 'raster-categorical', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: '栅格重分类完成',
      method: `把「${layer.name}」按 ${ranges.length} 条区间映射成新的类别码值（首个命中区间生效）。`,
      params: [
        { label: '输入栅格', value: layer.name },
        { label: '分类区间', value: `${ranges.length} 条` },
        { label: '其余值', value: String(elseValue) },
      ],
      metrics,
      legend: categories.map((c) => ({ color: c.color, label: c.name, value: `${((c.ratio ?? 0) * 100).toFixed(1)}%` })),
      read: ['断点位置决定类别，换一组阈值结果会整体变化。', '区间未覆盖的像元按「其余值」处理，可能变成 NoData。'],
      next: ['按类别统计面积', '继续做掩膜或加权叠加', '布局制图导出'],
      warnings:
        inputStats.validCount > stats.validCount
          ? [`${(inputStats.validCount - stats.validCount).toLocaleString()} 个像元落在所有区间之外。`]
          : undefined,
    },
  };
}

/**
 * 栅格分级（raster-grade）
 *
 * 输入槽位：raster 输出槽位：graded
 * 复用 RasterAnalysisPanel 的分级口径：jenksBreaks / 等间距 / 分位数断点 + reclassify。
 */
function runRasterGrade(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'raster');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '栅格分级缺少输入栅格', '没有把数值栅格接到 raster 槽位。', [
      '把栅格图层接到「输入栅格」端口',
    ]);
  }
  const levels = Math.round(getNumberParam(step, runtime, 'levels').value ?? 5);
  if (!(levels >= 2 && levels <= 12)) {
    return toolFail(step, startedAt, 'invalid-param', '分级级数无效', `级数需为 2–12 的整数，当前为 ${levels}。`, ['改为 5 级后重试']);
  }
  const method = pickOption(getParamValue(step, runtime, 'method'), ['jenks', 'equal', 'quantile'] as const, 'jenks');
  const values = collectValidValues(grid);
  if (!values.length) {
    return toolFail(step, startedAt, 'invalid-param', '栅格没有有效像元', `「${layer.name}」全部为 NoData，无法分级。`, [
      '换一张有有效像元的栅格',
    ]);
  }
  let breaks: number[] = [];
  if (method === 'jenks') {
    breaks = jenksBreaks(values, levels).slice(0, -1).map((r) => r.max);
  } else if (method === 'equal') {
    const sorted = values.slice().sort((a, b) => a - b);
    const min = sorted[0]!;
    const max = sorted[sorted.length - 1]!;
    for (let i = 1; i < levels; i++) breaks.push(min + ((max - min) * i) / levels);
  } else {
    const sorted = values.slice().sort((a, b) => a - b);
    for (let i = 1; i < levels; i++) {
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((i / levels) * sorted.length) - 1));
      breaks.push(sorted[idx]!);
    }
  }
  const unique = breaks.filter((b, i) => Number.isFinite(b) && (i === 0 || b > breaks[i - 1]!));
  if (!unique.length) {
    return toolFail(step, startedAt, 'invalid-param', '该栅格取值种类过少', '无法分级为多类。', [
      '把级数调小',
      '换一张值域有差异的栅格',
    ]);
  }
  const ranges: ReclassRange[] = [];
  let lower = Number.NEGATIVE_INFINITY;
  unique.forEach((b, i) => {
    ranges.push({ min: lower, max: b, score: i + 1 });
    lower = b;
  });
  ranges.push({ min: lower, max: Number.POSITIVE_INFINITY, score: unique.length + 1 });

  const out = reclassify(grid, ranges, { elseValue: Number.NaN, name: `${layer.name}·${ranges.length}级分级` });
  const categories = withCategoryStats(
    out,
    ranges.map((r, i) => ({
      code: r.score,
      name: `${r.score} 级（${i === 0 ? '最小' : fmtNum(r.min)} ~ ${i === ranges.length - 1 ? '最大' : fmtNum(r.max)}）`,
      color: GRADE_COLORS[Math.round((i * (GRADE_COLORS.length - 1)) / Math.max(1, ranges.length - 1))]!,
    })),
    out.noDataValue
  );
  const outLayer = publishGridLayer(ctx, `${layer.name}·${ranges.length}级分级`, out, { kind: 'categorical', categories });
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '分级渲染失败', '结果栅格无法生成预览图。', ['换一种分级方法重试']);
  }
  const stats = buildStats(out);
  const methodLabel = method === 'jenks' ? 'Jenks 自然断点' : method === 'equal' ? '等间距' : '分位数';
  const ratioText = categories.map((c) => `${((c.ratio ?? 0) * 100).toFixed(1)}%`).join(' / ');
  const metrics = [
    { label: '分级方法', value: methodLabel },
    { label: '级数', value: String(categories.length) },
    { label: '有效像元', value: stats.validCount.toLocaleString() },
    { label: '各类占比', value: ratioText || '—' },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'graded', kind: 'raster-categorical', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: `栅格分级完成（${categories.length} 级）`,
      method: `用${methodLabel}把「${layer.name}」分成 ${categories.length} 级类别栅格。`,
      params: [
        { label: '输入栅格', value: layer.name },
        { label: '分级方法', value: methodLabel },
        { label: '级数', value: String(categories.length) },
      ],
      metrics,
      legend: categories.map((c) => ({ color: c.color, label: c.name, value: `${((c.ratio ?? 0) * 100).toFixed(1)}%` })),
      read: [
        'Jenks 断点由样本分布决定，换范围重跑断点会变，跨区不可直接比较。',
        '级数越多，单类样本越少，小类占比可能只是噪声。',
      ],
      next: ['查看属性表面积统计', '按类别配色制图', '继续做加权叠加'],
    },
  };
}

/**
 * 栅格加权叠加（raster-overlay）
 *
 * 输入槽位：a / b（两个数值栅格） 输出槽位：overlay
 * 复用 utils/raster/rasterAlgebra 的 weightedSum。
 */
function runRasterOverlay(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layerA = slotLayer(ctx, runtime, step.id, 'a');
  const layerB = slotLayer(ctx, runtime, step.id, 'b');
  if (!layerA?.rasterData) {
    return toolFail(step, startedAt, 'missing-data', '加权叠加缺少栅格 A', '没有把第一个数值栅格接到 a 槽位。', [
      '把栅格图层接到「栅格 A」端口',
    ]);
  }
  if (!layerB?.rasterData) {
    return toolFail(step, startedAt, 'missing-data', '加权叠加缺少栅格 B', '没有把第二个数值栅格接到 b 槽位。', [
      '把另一个栅格图层接到「栅格 B」端口',
      '两个输入不能是同一份数据',
    ]);
  }
  const weightA = getNumberParam(step, runtime, 'weightA').value ?? 1;
  const weightB = getNumberParam(step, runtime, 'weightB').value ?? 1;
  if (!(weightA > 0) || !(weightB > 0)) {
    return toolFail(step, startedAt, 'invalid-param', '叠加权重无效', '权重必须为正数。', ['把权重改为正数，例如 0.6 与 0.4']);
  }
  let out: RasterGrid;
  try {
    out = weightedSum([layerA.rasterData, layerB.rasterData], [weightA, weightB], { name: '加权叠加结果' });
  } catch (error) {
    return toolFail(step, startedAt, 'execution-failed', '加权叠加失败', error instanceof Error ? error.message : String(error), [
      '先把两个栅格裁剪 / 重采样到同一网格',
    ]);
  }
  const outLayer = publishGridLayer(ctx, '加权叠加结果', out, {});
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '加权叠加渲染失败', '结果栅格无法生成预览图。', ['换一组权重后重试']);
  }
  const stats = buildStats(out);
  const weightSum = weightA + weightB;
  const metrics = [
    { label: '输入栅格数', value: '2' },
    { label: '权重和', value: weightSum.toFixed(3) },
    { label: '有效像元', value: stats.validCount.toLocaleString() },
    { label: '输出值域', value: `${fmtNum(stats.min)} ~ ${fmtNum(stats.max)}` },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'overlay', kind: 'raster-continuous', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: '栅格加权叠加完成',
      method: `把 2 个栅格按权重逐像元加权求和（Y = Σ Wi · Xi），以「${layerA.name}」的网格为基准。`,
      params: [
        { label: '栅格 A', value: `${layerA.name}（w=${weightA}）` },
        { label: '栅格 B', value: `${layerB.name}（w=${weightB}）` },
        { label: '权重和', value: weightSum.toFixed(3) },
      ],
      metrics,
      read: [
        '不同量级的栅格直接相加会被大量级图层主导，先标准化。',
        '任一输入为 NoData 时该像元也变 NoData，有效像元会减少。',
        '权重是假设，叠加结果不是客观真值。',
      ],
      next: ['对结果分级', '做适宜性区划', '属性统计'],
      warnings: Math.abs(weightSum - 1) > 1e-6 ? [`权重和为 ${weightSum.toFixed(3)}，不等于 1；解读前先确认是否忘记归一化。`] : undefined,
    },
  };
}

/**
 * 栅格掩膜（raster-mask）
 *
 * 输入槽位：raster（输入栅格）/ maskPolygon（掩膜面）/ maskRaster（掩膜类别栅格）
 * 输出槽位：masked
 * 复用 rasterMask.maskGridByPolygon（按面）与 rasterAlgebra.applyMask（按类别栅格取值区间）。
 */
function runRasterMask(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'raster');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '栅格掩膜缺少输入栅格', '没有把数值栅格接到 raster 槽位。', [
      '把栅格图层接到「输入栅格」端口',
    ]);
  }
  const polygon = slotLayer(ctx, runtime, step.id, 'maskPolygon');
  const maskLayer = slotLayer(ctx, runtime, step.id, 'maskRaster');
  const keepMin = getNumberParam(step, runtime, 'keepMin').value ?? 1;
  const keepMax = getNumberParam(step, runtime, 'keepMax').value ?? 1;

  let out: RasterGrid;
  let sourceText: string;
  try {
    if (polygon?.features.length) {
      out = maskGridByPolygon(grid, polygon.features, { name: `${layer.name}·掩膜` });
      sourceText = `面图层「${polygon.name}」`;
    } else if (maskLayer?.rasterData) {
      out = applyMask(grid, maskLayer.rasterData, {
        min: keepMin,
        max: keepMax,
        name: `${layer.name}·掩膜`,
      });
      sourceText = `掩膜栅格「${maskLayer.name}」取值 [${keepMin}, ${keepMax}]`;
    } else {
      return toolFail(step, startedAt, 'missing-data', '掩膜缺少掩膜图层', '既没有掩膜面，也没有掩膜类别栅格。', [
        '把面图层接到「掩膜面」，或把类别栅格接到「掩膜栅格」',
        '掩膜范围必须与输入栅格有重叠',
      ]);
    }
  } catch (error) {
    return toolFail(step, startedAt, 'invalid-param', '栅格掩膜失败', error instanceof Error ? error.message : String(error), [
      '确认掩膜与栅格范围有重叠',
      '检查保留类别码与栅格码表是否一致',
    ]);
  }
  const outLayer = publishGridLayer(ctx, `${layer.name}·掩膜`, out, {});
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '掩膜渲染失败', '结果栅格无法生成预览图。', ['换一个掩膜范围重试']);
  }
  const stats = buildStats(out);
  const inputStats = buildStats(grid);
  const excludedRatio =
    inputStats.validCount > 0 ? Math.max(0, (inputStats.validCount - stats.validCount) / inputStats.validCount) * 100 : 0;
  const metrics = [
    { label: '掩膜来源', value: sourceText },
    { label: '保留像元', value: stats.validCount.toLocaleString() },
    { label: '剔除比例', value: `${excludedRatio.toFixed(1)}%` },
    { label: '输出尺寸', value: `${out.width} × ${out.height}` },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'masked', kind: 'raster-continuous', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: '栅格掩膜完成',
      method: `用${sourceText}筛掉「${layer.name}」的无关像元，被剔除像元置 NoData，分辨率不变。`,
      params: [
        { label: '输入栅格', value: layer.name },
        { label: '掩膜来源', value: sourceText },
        { label: '保留区间', value: polygon?.features.length ? '面内全部' : `[${keepMin}, ${keepMax}]` },
      ],
      metrics,
      read: [
        '掩膜按像元中心判定，边界会有一圈像元级差异。',
        '剔除比例过高时，剩余样本可能只代表局部。',
        '掩膜只做空间筛选，不改变像元值。',
      ],
      next: ['对结果分级', '做加权叠加', '布局制图导出'],
      warnings: stats.validCount === 0 ? ['掩膜后没有剩余像元：检查掩膜范围与保留区间是否选反。'] : undefined,
    },
  };
}

/**
 * 栅格裁剪（raster-clip）
 *
 * 输入槽位：raster（输入栅格）/ polygon（裁剪面） 输出槽位：clipped
 * 复用 rasterMask.clipGridToPolygon（按面精确边界）与 rasterTransform.clipGrid（按包围盒）。
 */
function runRasterClip(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'raster');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '栅格裁剪缺少输入栅格', '没有把数值栅格接到 raster 槽位。', [
      '把栅格图层接到「输入栅格」端口',
    ]);
  }
  const polygon = slotLayer(ctx, runtime, step.id, 'polygon');
  const rings = polygon ? polygonFeatures(polygon) : [];
  if (!polygon || !rings.length) {
    return toolFail(step, startedAt, 'missing-data', '栅格裁剪缺少裁剪面', '没有把面图层接到 polygon 槽位。', [
      '把 Polygon / MultiPolygon 图层接到「裁剪面」端口',
      '确认面与栅格范围有重叠',
    ]);
  }
  const mode = pickOption(getParamValue(step, runtime, 'mode'), ['polygon', 'bbox'] as const, 'polygon');
  let out: RasterGrid;
  try {
    out = mode === 'bbox' ? clipGrid(grid, bboxOfFeatures(rings)) : clipGridToPolygon(grid, rings, { name: `${layer.name}·裁剪` });
  } catch (error) {
    return toolFail(step, startedAt, 'invalid-param', '栅格裁剪失败', error instanceof Error ? error.message : String(error), [
      '确认面与栅格范围有重叠',
      '检查面是否已闭合',
    ]);
  }
  if (!out.width || !out.height) {
    return toolFail(step, startedAt, 'invalid-param', '裁剪结果为空', '面与栅格范围没有交集。', [
      '确认裁剪面与栅格在同一坐标系与范围',
      '换一个与栅格重叠的面图层',
    ]);
  }
  const outLayer = publishGridLayer(ctx, `${layer.name}·裁剪`, out, {});
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '裁剪渲染失败', '结果栅格无法生成预览图。', ['换一个裁剪面重试']);
  }
  const stats = buildStats(out);
  const metrics = [
    { label: '输出范围', value: out.bbox.map((v) => fmtNum(v, 5)).join(', ') },
    { label: '输出尺寸', value: `${out.width} × ${out.height}` },
    { label: '有效像元', value: stats.validCount.toLocaleString() },
    { label: '像元尺寸', value: `${fmtNum(out.cellSize.x, 6)}° × ${fmtNum(out.cellSize.y, 6)}°` },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'clipped', kind: 'raster-continuous', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: '栅格裁剪完成',
      method:
        mode === 'bbox'
          ? `用「${polygon.name}」的包围盒截取「${layer.name}」，面外像元保留。`
          : `先按「${polygon.name}」的包围盒取窗口，再把面外像元置 NoData。`,
      params: [
        { label: '输入栅格', value: layer.name },
        { label: '裁剪面', value: polygon.name },
        { label: '裁剪方式', value: mode === 'bbox' ? '按包围盒' : '按面边界' },
      ],
      metrics,
      read: [
        mode === 'bbox' ? '当前按包围盒裁剪，角落会包含面外像元。' : '按面边界裁剪，面外像元为 NoData，但输出仍是矩形网格。',
        '裁剪不重采样，像元值保持原样。',
      ],
      next: ['继续做分级 / 掩膜 / 叠加', '布局制图导出'],
    },
  };
}

/**
 * 栅格重采样（raster-resample）
 *
 * 输入槽位：raster 输出槽位：resampled
 * 复用 rasterTransform 的 resample / resampleAverage / resampleBilinear（与面板同口径）。
 */
function runRasterResample(step: ChainStep, runtime: ChainRuntime, ctx: StepExecContext): StepExecResult {
  const startedAt = performance.now();
  const layer = slotLayer(ctx, runtime, step.id, 'raster');
  const grid = layer?.rasterData;
  if (!layer || !grid) {
    return toolFail(step, startedAt, 'missing-data', '重采样缺少输入栅格', '没有把数值栅格接到 raster 槽位。', [
      '把栅格图层接到「输入栅格」端口',
    ]);
  }
  const factor = Math.round(getNumberParam(step, runtime, 'factor').value ?? 2);
  if (!(factor >= 1)) {
    return toolFail(step, startedAt, 'invalid-param', '降采样因子无效', `因子需为不小于 1 的整数，当前为 ${factor}。`, [
      '把因子改为 2 后重试',
    ]);
  }
  const method = pickOption(getParamValue(step, runtime, 'method'), ['nearest', 'average', 'bilinear'] as const, 'nearest');
  const out =
    factor === 1
      ? resample(grid, 1, { name: `${layer.name}·重采样` })
      : method === 'average'
        ? resampleAverage(grid, factor, { name: `${layer.name}·重采样` })
        : method === 'bilinear'
          ? resampleBilinear(grid, 1 / factor, { name: `${layer.name}·重采样` })
          : resample(grid, factor, { name: `${layer.name}·重采样` });
  const outLayer = publishGridLayer(ctx, `${layer.name}·重采样`, out, {});
  if (!outLayer) {
    return toolFail(step, startedAt, 'execution-failed', '重采样渲染失败', '结果栅格无法生成预览图。', ['换一种聚合方式重试']);
  }
  const stats = buildStats(out);
  const methodLabel = method === 'average' ? '块均值' : method === 'bilinear' ? '双线性' : '最近邻';
  const metrics = [
    { label: '原尺寸', value: `${grid.width} × ${grid.height}` },
    { label: '新尺寸', value: `${out.width} × ${out.height}` },
    { label: '聚合方式', value: methodLabel },
    { label: '有效像元', value: stats.validCount.toLocaleString() },
  ];
  return {
    ok: true,
    durationMs: performance.now() - startedAt,
    outputs: [{ slot: 'resampled', kind: 'raster-continuous', layerId: outLayer.id, layerName: outLayer.name }],
    metrics,
    card: {
      tool: cardToolOf(step),
      title: `栅格重采样完成（×${factor}）`,
      method: `按${methodLabel}把「${layer.name}」从 ${grid.width}×${grid.height} 重采样到 ${out.width}×${out.height}。`,
      params: [
        { label: '输入栅格', value: layer.name },
        { label: '降采样因子', value: String(factor) },
        { label: '聚合方式', value: methodLabel },
      ],
      metrics,
      read: [
        '重采样不会创造真实细节，放大只是插值估计。',
        '类别栅格必须用最近邻，双线性会插出不存在的中间码值。',
        '多次重采样会累积误差，尽量一次到位。',
      ],
      next: ['继续做栅格叠加 / 分级', '布局制图导出'],
    },
  };
}

/** 执行单步 */
export async function executeStep(
  step: ChainStep,
  runtime: ChainRuntime,
  ctx: StepExecContext
): Promise<StepExecResult> {
  switch (step.tool) {
    case 'dem-render':
      return runDemRender(step, runtime, ctx);
    case 'dem-contour':
      return runContour(step, runtime, ctx);
    case 'symbol':
      return runSymbolize(step, runtime, ctx);
    case 'label':
      return runLabel(step, runtime, ctx);
    case 'layout':
      return runLayout(step, runtime, ctx);
    case 'slope':
    case 'aspect':
    case 'relief':
      return runTerrainFactor(step, runtime, ctx);
    case 'dem-profile':
      return runProfile(step, runtime, ctx);
    case 'data-input':
      return runDataInput(step, runtime, ctx);
    case 'hydro-stream':
      return runHydrology(step, runtime, ctx);
    case 'hydro-fill':
    case 'hydro-flowdir':
    case 'hydro-flowacc':
    case 'hydro-watershed':
    case 'hydro-stream2feature':
      return runHydroSplit(step, runtime, ctx);
    case 'hydro-hand':
      return runHand(step, runtime, ctx);
    case 'hydro-inundation':
      return runInundation(step, runtime, ctx);
    case 'flood-depth-class':
      return runDepthClass(step, runtime, ctx);
    case 'flood-risk-zoning':
      return runRiskZone(step, runtime, ctx);
    case 'summary':
      return runSummary(step, runtime, ctx);
    case 'zonal-stats':
      return runZonalSummary(step, runtime, ctx);
    case 'roi-define':
      return runRoiDefine(step, runtime, ctx);
    case 'poi-mark':
      return runPoiMark(step, runtime, ctx);
    case 'poi-nearby':
      return runPoiNearby(step, runtime, ctx);
    case 'buffer':
      return runVectorBuffer(step, runtime, ctx);
    case 'vector-clip':
    case 'vector-overlay':
      return runVectorOverlay(step, runtime, ctx);
    case 'idw':
      return runIdwInterpolation(step, runtime, ctx);
    case 'tin':
      return runTinBuild(step, runtime, ctx);
    // 批 0：已登记未接线工具的执行器（算法复用面板 / 共享实现）
    case 'reproject':
      return runReproject(step, runtime, ctx);
    case 'precip-idw':
      return runPrecipIdw(step, runtime, ctx);
    case 'precip-isoline':
      return runPrecipIsoline(step, runtime, ctx);
    case 'raster-reclass':
      return runRasterReclass(step, runtime, ctx);
    case 'raster-grade':
      return runRasterGrade(step, runtime, ctx);
    case 'raster-overlay':
      return runRasterOverlay(step, runtime, ctx);
    case 'raster-mask':
      return runRasterMask(step, runtime, ctx);
    case 'raster-clip':
      return runRasterClip(step, runtime, ctx);
    case 'raster-resample':
      return runRasterResample(step, runtime, ctx);
    // 灾害面板的洪水工具与水文分析执行器等价，直接复用同一实现
    case 'flood-hydrology':
      return runHydrology(step, runtime, ctx);
    case 'flood-hand':
      return runHand(step, runtime, ctx);
    case 'flood-inundation':
      return runInundation(step, runtime, ctx);
    default:
      return {
        ok: false,
        durationMs: 0,
        stop: { reason: 'execution-failed', stepId: step.id, message: `暂不支持在链内执行：${step.title}`, fixes: ['跳转到对应面板手工完成该步'] },
        failure: { tool: cardToolOf(step), title: `${step.title}暂不可执行`, reason: '该工具尚未接入模型构建器适配器', fixes: ['跳转到对应面板手工完成该步'] },
      };
  }
}

export const contourLayerFrom = (layer: Layer): GeoLineString | undefined => {
  const coords = firstLineCoords(layer);
  return coords.length ? { type: 'LineString', coordinates: coords } : undefined;
};
