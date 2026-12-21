/**
 * 植物生态适宜性一键分析
 *
 * 严格镜像 PlantAnalysisPanel 的「编排」流程，所有算法仍调用既有纯函数：
 * 气候趋势面 → 海拔/坡度/坡向 → 重分类 → AHP 归一化 → 加权叠加
 * → 土地利用掩膜 → Jenks 三级区划 → 入库。
 */
import type { Layer } from '../types';
import type { RasterGrid } from '../types/raster';
import type { PlantFactor, RegionModel } from '../types/plant';
import {
  ZHEJIANG_REGION,
  SHAN_HE_TAO_ZHEJIANG,
  MASK_EXCLUDED_CLASSES,
} from '../utils/plantTemplates';
import { buildStats } from '../utils/raster/rasterGrid';
import { reclassify } from '../utils/raster/rasterReclass';
import {
  LANDUSE_RE,
  SOIL_TEXTURE_RE,
  SOIL_TYPE_RE,
  analysisGridFromDem,
  buildRawFactorGrid,
  buildSoilFactorGrid,
  standardizeFactorGrid,
} from '../analysis/tools/plantFactorAssembly';
import { buildLanduseMaskGrid, runMask, runOverlay } from '../analysis/tools/rasterComposite';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { jenksBreaks, collectValidValues } from '../utils/jenks';
import { normalizeWeights } from '../utils/ahp';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { emitPlantFeature } from '../diagnosis/featureEvents';
import { setLatestZoning } from '../tabletBridge/zoningSnapshot';

const template = SHAN_HE_TAO_ZHEJIANG;
const ZONE_COLORS: Record<number, string> = { 3: '#14532d', 2: '#b7791f', 1: '#b4463f' };
const ZONE_LABELS: Record<number, string> = { 3: '最适宜', 2: '适宜', 1: '不适宜' };

export interface PlantSuitabilityOptions {
  layers: Layer[];
  onAddLayer: (layer: Layer) => void;
  onRemoveLayer?: (id: string) => void;
  onSelectLayer?: (id: string | null) => void;
  demLayerId?: string;
}

export interface PlantZoneStat {
  level: number;
  label: string;
  count: number;
  ratio: number;
}

export interface PlantSuitabilityResult {
  demName: string;
  masked: boolean;
  maskLayerName: string | null;
  beforeValid: number;
  afterValid: number;
  gridSize: string;
  scoreMin: number;
  scoreMax: number;
  zones: PlantZoneStat[];
  layerIds: string[];
}

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

function analysisGrid(dem: NonNullable<Layer['demData']>, name: string): RasterGrid {
  // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
  return analysisGridFromDem(dem, name);
}

function buildRawFactor(f: PlantFactor, demGrid: RasterGrid, region: RegionModel): RasterGrid | null {
  // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
  return buildRawFactorGrid(f, demGrid, region);
}

function buildSoilClassGrid(f: PlantFactor, target: RasterGrid, layer: Layer): RasterGrid | null {
  // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
  return buildSoilFactorGrid(f, target, layer);
}

function buildLanduseMask(layer: Layer, target: RasterGrid): RasterGrid | null {
  // 装配已收口到 analysis/tools/rasterComposite；旧入口保留，行为不变
  return buildLanduseMaskGrid(layer, target);
}

function zoneColor(v: number): string {
  return ZONE_COLORS[v] ?? '#eeeeee';
}

/** 一键生成山核桃综合得分与三级区划图层 */
export function runPlantSuitability(options: PlantSuitabilityOptions): PlantSuitabilityResult {
  const { layers, onAddLayer, onRemoveLayer, onSelectLayer } = options;
  const demLayer =
    (options.demLayerId ? layers.find((l) => l.id === options.demLayerId) : null) ??
    layers.find((l) => l.type === 'dem' && !!l.demData);

  if (!demLayer?.demData) {
    throw new Error('未找到可用的 DEM 图层，请先加载「杭州天目山 DEM」或其他高程数据。');
  }

  const demGrid = analysisGrid(demLayer.demData, demLayer.name);

  const categorical = layers.filter(
    (l) => l.type === 'raster' && !!l.rasterData && (l.rasterKind === 'categorical' || (l.categories?.length ?? 0) > 0),
  );
  const soilTypeLayer = categorical.find((l) => SOIL_TYPE_RE.test(l.name)) ?? null;
  const soilTextureLayer = categorical.find((l) => SOIL_TEXTURE_RE.test(l.name)) ?? null;
  const landuseLayer = categorical.find((l) => LANDUSE_RE.test(l.name)) ?? null;

  const classFactors: Record<string, RasterGrid | null> = {};

  for (const f of template.factors) {
    if (f.pendingData) {
      classFactors[f.id] = null;
      continue;
    }
    if (f.source === 'soil-vector') {
      const layer = f.id === 'C8' ? soilTypeLayer : f.id === 'C9' ? soilTextureLayer : null;
      classFactors[f.id] = layer ? buildSoilClassGrid(f, demGrid, layer) : null;
      continue;
    }
    const raw = buildRawFactor(f, demGrid, ZHEJIANG_REGION);
    if (!raw) {
      classFactors[f.id] = null;
      continue;
    }
    classFactors[f.id] = standardizeFactorGrid(raw, f);
  }

  const participating = template.factors.filter((f) => classFactors[f.id]);
  if (participating.length < 2) {
    throw new Error('可用因子不足两项，无法进行综合区划。');
  }

  const norm = normalizeWeights(participating.map((f) => f.weight));
  const grids = participating.map((f) => classFactors[f.id] as RasterGrid);
  const Y0 = runOverlay(grids, norm);
  const beforeValid = buildStats(Y0).validCount;

  const useMask = !!landuseLayer?.rasterData;
  let Y = Y0;
  if (useMask && landuseLayer) {
    const mask = buildLanduseMask(landuseLayer, Y0);
    if (mask) {
      Y = runMask(Y0, mask, {
        min: 1,
        max: 1,
        name: `${template.cropName}·综合得分Y（掩膜后）`,
      });
    }
  }

  const vals = collectValidValues(Y);
  if (!vals.length) {
    throw new Error(
      beforeValid === 0
        ? '没有像元具备全部参与因子的有效评分，请检查土壤未列类别、图层覆盖和 DEM 范围。'
        : '掩膜后没有剩余有效像元，请检查土地利用图层类别。',
    );
  }

  const breaks = jenksBreaks(vals, 3);
  const zone = reclassify(Y, breaks, { elseValue: 1 });

  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  for (let i = 0; i < zone.data.length; i++) {
    const v = zone.data[i] as number;
    if (v === 1 || v === 2 || v === 3) counts[v] += 1;
  }
  const afterValid = vals.length;
  const zones: PlantZoneStat[] = [3, 2, 1].map((level) => ({
    level,
    label: ZONE_LABELS[level] ?? '',
    count: counts[level] ?? 0,
    ratio: afterValid > 0 ? ((counts[level] ?? 0) / afterValid) * 100 : 0,
  }));

  const stY = buildStats(Y);
  const yUrl = renderGridToImage(Y, { stops: PRESETS.viridis });
  const zoneUrl = renderGridToImage(zone, { noDataColor: '#eee', colorFn: zoneColor });
  const layerIds: string[] = [];

  if (yUrl) {
    if (onRemoveLayer) {
      layers.filter((l) => l.id.startsWith('plant-y-')).forEach((l) => onRemoveLayer(l.id));
    }
    const id = `plant-y-${Date.now()}`;
    onAddLayer({
      id,
      name: `${template.cropName}·综合得分Y`,
      type: 'raster',
      visible: true,
      opacity: 0.85,
      features: [],
      rasterUrl: yUrl,
      rasterData: Y,
      bounds: toBounds(Y.bbox),
    });
    layerIds.push(id);
  }

  if (zoneUrl) {
    if (onRemoveLayer) {
      layers.filter((l) => l.id.startsWith('plant-zone-')).forEach((l) => onRemoveLayer(l.id));
    }
    const id = `plant-zone-${Date.now()}`;
    onAddLayer({
      id,
      name: `${template.cropName}·三级区划`,
      type: 'raster',
      visible: true,
      opacity: 0.9,
      features: [],
      rasterUrl: zoneUrl,
      rasterData: zone,
      bounds: toBounds(zone.bbox),
      rasterKind: 'categorical',
      categories: [
        { code: 1, name: '不适宜', color: ZONE_COLORS[1] },
        { code: 2, name: '适宜', color: ZONE_COLORS[2] },
        { code: 3, name: '最适宜', color: ZONE_COLORS[3] },
      ],
      rasterRenderOptions: {
        kind: 'categorical',
        classColors: { 1: ZONE_COLORS[1], 2: ZONE_COLORS[2], 3: ZONE_COLORS[3] },
      },
    });
    layerIds.push(id);
  }

  onSelectLayer?.(null);

  setLatestZoning({
    ranAt: Date.now(),
    masked: useMask,
    maskLayer: landuseLayer?.name ?? null,
    totalPixels: Y0.data.length,
    beforeValid,
    afterValid,
    breaks: breaks.map((r) => ({
      min: Number.isFinite(r.min) ? Math.round(r.min * 1000) / 1000 : 0,
      max: Number.isFinite(r.max) ? Math.round(r.max * 1000) / 1000 : 0,
      score: r.score,
    })),
    factors: participating.map((f, i) => ({
      id: f.id,
      name: f.name,
      weight: Math.round((norm[i] ?? 0) * 10000) / 10000,
    })),
    zones: zones.map((z) => ({
      level: z.level,
      count: z.count,
      ratio: z.ratio,
      label: z.label,
    })),
  });

  emitPlantFeature(
    'factors',
    {
      tool: 'plant-factor-build',
      factorCount: participating.length,
      totalFactors: template.factors.length,
      gridSize: `${demGrid.width}x${demGrid.height}`,
      soilType: !!classFactors.C8,
      soilTexture: !!classFactors.C9,
    },
    'assistant',
    'auto'
  );
  if (useMask) {
    emitPlantFeature(
      'mask',
      {
        tool: 'landuse-mask',
        maskLayer: landuseLayer?.name,
        validBefore: beforeValid,
        validAfter: afterValid,
        excludedClasses: MASK_EXCLUDED_CLASSES,
      },
      'assistant',
      'auto'
    );
  }
  emitPlantFeature(
    'zoning',
    {
      tool: 'plant-zoning',
      zoneCount: 3,
      validCount: afterValid,
      factorCount: participating.length,
      masked: useMask,
    },
    'assistant',
    'auto'
  );
  if (layerIds.length) {
    emitPlantFeature(
      'export',
      {
        tool: 'plant-zoning-export',
        zoneCount: 3,
        validCount: afterValid,
        masked: useMask,
        landed: true,
      },
      'assistant',
      'auto'
    );
  }

  return {
    demName: demLayer.name,
    masked: useMask,
    maskLayerName: landuseLayer?.name ?? null,
    beforeValid,
    afterValid,
    gridSize: `${demGrid.width}×${demGrid.height}`,
    scoreMin: stY.min,
    scoreMax: stY.max,
    zones,
    layerIds,
  };
}
