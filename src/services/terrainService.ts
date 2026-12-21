/**
 * 地形派生服务
 *
 * 只做「编排」：调用 TerrainPanel 已在用的纯函数，把坡度/坡向结果落到图层。
 * 不修改算法，也不改变面板原有交互。
 */
import type { Layer } from '../types';
import type { RasterGrid } from '../types/raster';
import { gridFromDEM } from '../utils/raster/rasterGrid';
import { buildStats } from '../utils/raster/rasterGrid';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { slopeRasterFromGrid, aspectRasterFromGrid } from '../utils/plantFactors';
import { diagnosisBus } from '../utils/diagnosisEventBus';

export type TerrainMode = 'slope' | 'aspect' | 'both';

interface TerrainOptions {
  layers: Layer[];
  onAddLayer: (layer: Layer) => void;
  onRemoveLayer?: (id: string) => void;
  onSelectLayer?: (id: string | null) => void;
}

export interface TerrainStat {
  min: number;
  max: number;
  mean: number;
  validCount: number;
}

export interface TerrainBuildResult {
  layers: Layer[];
  slope?: TerrainStat;
  aspect?: TerrainStat;
}

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

function removeByPrefix(prefix: string, options: TerrainOptions): void {
  if (!options.onRemoveLayer) return;
  options.layers
    .filter((l) => l.id.startsWith(prefix))
    .forEach((l) => options.onRemoveLayer?.(l.id));
}

function addTerrainLayer(
  grid: RasterGrid,
  opts: { idPrefix: string; name: string; stops: (typeof PRESETS)[keyof typeof PRESETS] },
  options: TerrainOptions,
): Layer | null {
  const url = renderGridToImage(grid, { stops: opts.stops });
  if (!url) return null;
  removeByPrefix(opts.idPrefix, options);
  const layer: Layer = {
    id: `${opts.idPrefix}${Date.now()}`,
    name: opts.name,
    type: 'raster',
    visible: true,
    opacity: 1,
    features: [],
    rasterUrl: url,
    rasterData: grid,
    rasterKind: 'continuous',
    bounds: toBounds(grid.bbox),
  };
  options.onAddLayer(layer);
  options.onSelectLayer?.(layer.id);
  return layer;
}

/**
 * 生成坡度/坡向图层。
 * - 与 TerrainPanel 一致：research 用 gridFromDEM 得到分析网格，再调用 slope/aspect 纯函数。
 * - 同名旧结果先删，避免重复计算堆积。
 */
export function buildSlopeAspectLayers(
  demLayer: Layer,
  mode: TerrainMode,
  options: TerrainOptions,
): TerrainBuildResult {
  if (!demLayer.demData) {
    throw new Error('所选图层不是有效的 DEM 数据');
  }
  const result: TerrainBuildResult = { layers: [] };
  const base = gridFromDEM(demLayer.demData, demLayer.name);

  if (mode === 'slope' || mode === 'both') {
    const grid = slopeRasterFromGrid(base, `${demLayer.name} 坡度`);
    const st = buildStats(grid);
    const layer = addTerrainLayer(
      grid,
      {
        idPrefix: 'terrain-slope-',
        name: `${demLayer.name} - 坡度（°）`,
        stops: PRESETS.default,
      },
      options,
    );
    if (layer) result.layers.push(layer);
    result.slope = { min: st.min, max: st.max, mean: st.mean, validCount: st.validCount };
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'DEM_SLOPE_CALCULATE',
      target: `layer_${demLayer.id}`,
      parameters: {
        layerId: demLayer.id,
        layerName: demLayer.name,
        unit: 'degree',
        minSlope: Number(st.min.toFixed(2)),
        maxSlope: Number(st.max.toFixed(2)),
        meanSlope: Number(st.mean.toFixed(2)),
        validCount: st.validCount,
      },
      metadata: { source: 'auto' },
    });
  }

  if (mode === 'aspect' || mode === 'both') {
    const grid = aspectRasterFromGrid(base, `${demLayer.name} 坡向`);
    const st = buildStats(grid);
    const layer = addTerrainLayer(
      grid,
      {
        idPrefix: 'terrain-aspect-',
        name: `${demLayer.name} - 坡向（方位）`,
        stops: PRESETS.aspect,
      },
      options,
    );
    if (layer) result.layers.push(layer);
    result.aspect = { min: st.min, max: st.max, mean: st.mean, validCount: st.validCount };
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'DEM_ASPECT_CALCULATE',
      target: `layer_${demLayer.id}`,
      parameters: {
        layerId: demLayer.id,
        layerName: demLayer.name,
        validCount: st.validCount,
      },
      metadata: { source: 'auto' },
    });
  }

  return result;
}
