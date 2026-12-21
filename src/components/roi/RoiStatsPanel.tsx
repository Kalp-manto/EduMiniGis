import { useMemo, useState } from 'react';
import type { Layer } from '../../types';
import type { RasterGrid } from '../../types/raster';
import { zonalStats, type ZonalResult } from '../../utils/raster/rasterZonal';
import { describeImportResolution } from '../../utils/raster/rasterProbe';
import { roiToPolygon, formatDistance } from '../../utils/roi';
import { roiPolygonFeature, vectorStatsInRoi, type VectorRoiStats } from '../../utils/roiStats';
import { applyZonalStatsWriteBack, zonalFieldPrefix } from '../../analysis/tools/zonal';
import { useAppStore } from '../../hooks/useAppStore';

interface RoiStatsPanelProps {
  layer: Layer;
  allLayers: Layer[];
}

/** DEM 转成统一的 RasterGrid 容器（仅分析时构建，不改图层数据） */
function gridOf(layer: Layer): RasterGrid | null {
  if (layer.rasterData) return layer.rasterData;
  if (layer.demData) {
    const d = layer.demData;
    const data = new Float32Array(d.width * d.height);
    for (let r = 0; r < d.height; r += 1) {
      const row = d.elevations[r];
      for (let c = 0; c < d.width; c += 1) {
        data[r * d.width + c] = row?.[c] ?? d.noDataValue;
      }
    }
    return {
      data,
      width: d.width,
      height: d.height,
      bbox: d.bbox,
      cellSize: d.cellSize,
      noDataValue: d.noDataValue,
      importMeta: d.importMeta,
    };
  }
  return null;
}

/** 单像元面积（m²），按栅格 bbox 与行列数反推 */
function pixelAreaM2(grid: RasterGrid): number {
  const [west, south, east, north] = grid.bbox;
  const latMid = (south + north) / 2;
  const mPerDegLng = 111320 * Math.cos((latMid * Math.PI) / 180);
  const mPerDegLat = 110540;
  const pxW = (Math.abs((east - west) / grid.width) * mPerDegLng) || 0;
  const pxH = (Math.abs((north - south) / grid.height) * mPerDegLat) || 0;
  return pxW * pxH;
}

/** 矢量图层几何类型的中文标签（用于下拉与结果说明） */
function vectorKindLabel(layer: Layer): string {
  const kinds = new Set<string>();
  for (const f of layer.features) {
    const t = f.geometry?.type;
    if (!t) continue;
    if (t === 'Point' || t === 'MultiPoint') kinds.add('point');
    else if (t === 'LineString' || t === 'MultiLineString') kinds.add('line');
    else if (t === 'Polygon' || t === 'MultiPolygon') kinds.add('polygon');
  }
  if (kinds.size === 0) return '无几何';
  if (kinds.size > 1) return '混合';
  if (kinds.has('point')) return '点';
  if (kinds.has('line')) return '线';
  return '面';
}

type RunResult =
  | { kind: 'raster'; sourceName: string; stats: ZonalResult; areaKm2: number | null }
  | { kind: 'vector'; sourceName: string; stats: VectorRoiStats };

/**
 * ROI 区域统计：按真实能力分别处理栅格与矢量。
 *
 * - 栅格/DEM：像元中心采样（边界像元按中心判定，面积按像元数×像元面积近似）。
 * - 点：精确的点在面内判定。
 * - 线：ROI 边界交点切分后只累加范围内的段。
 * - 面：米制投影求交，累加交叠面积（拓扑容差 0.01m），失败会给出 warning。
 */
export default function RoiStatsPanel({ layer, allLayers }: RoiStatsPanelProps) {
  const rasterCandidates = useMemo(
    () => allLayers.filter((l) => (l.type === 'raster' && !!l.rasterData) || (l.type === 'dem' && !!l.demData)),
    [allLayers],
  );
  const vectorCandidates = useMemo(
    () =>
      allLayers.filter(
        (l) =>
          l.type === 'vector' &&
          l.id !== layer.id &&
          l.role !== 'roi' &&
          l.role !== 'poi' &&
          l.features.length > 0,
      ),
    [allLayers, layer.id],
  );
  const candidates = useMemo(() => [...rasterCandidates, ...vectorCandidates], [rasterCandidates, vectorCandidates]);

  const [sourceId, setSourceId] = useState<string>(
    rasterCandidates[0]?.id ?? vectorCandidates[0]?.id ?? '',
  );
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState(false);

  const selectedRaster = useMemo(() => {
    const target = rasterCandidates.find((l) => l.id === sourceId);
    return target ? gridOf(target) : null;
  }, [rasterCandidates, sourceId]);
  const resolutionNote = selectedRaster?.importMeta
    ? describeImportResolution(selectedRaster.importMeta, selectedRaster.width, selectedRaster.height)
    : null;

  const run = () => {
    setError(null);
    setWritten(false);
    setResult(null);
    const spec = layer.roi;
    if (!spec) {
      setError('该图层没有 ROI 参数');
      return;
    }
    const target = candidates.find((l) => l.id === sourceId);
    if (!target) {
      setError('请先选择参与统计的数据源');
      return;
    }

    // 矢量：按几何类型分别计算，只取范围内结果
    if (target.type === 'vector') {
      const stats = vectorStatsInRoi(target.features, roiPolygonFeature(spec));
      if (stats.featureCount === 0) {
        setResult({ kind: 'vector', sourceName: target.name, stats });
        setError('ROI 范围内没有落入的要素（范围外数据未计入）');
        return;
      }
      setResult({ kind: 'vector', sourceName: target.name, stats });
      return;
    }

    // 栅格/DEM：坐标系未核对时不允许做范围/面积统计
    if (target.crsVerified === false) {
      setError('该栅格坐标系尚未核对，不能做范围统计（避免范围与面积算错）。请先在图层面板核对位置并标记坐标系。');
      return;
    }
    const grid = gridOf(target);
    if (!grid) {
      setError('该栅格没有可统计的数值矩阵');
      return;
    }
    const rings = roiToPolygon(spec).coordinates as Array<Array<[number, number]>>;
    const stats = zonalStats(grid, rings);
    if (stats.count === 0) {
      setError('ROI 范围内没有有效像元');
      return;
    }
    setResult({
      kind: 'raster',
      sourceName: target.name,
      stats,
      areaKm2: (stats.count * pixelAreaM2(grid)) / 1e6,
    });
  };

  const writeBack = () => {
    if (!result) return;
    const roiFeature = layer.features[0];
    const id = roiFeature?.properties?.id as string | undefined;
    if (!roiFeature || !id) return;
    const prefix = zonalFieldPrefix(result.sourceName);

    if (result.kind === 'raster') {
      const [merged] = applyZonalStatsWriteBack(
        [roiFeature],
        [{
          count: result.stats.count,
          mean: result.stats.mean,
          min: result.stats.min,
          max: result.stats.max,
          std: result.stats.std,
          area: result.stats.count,
        }],
        prefix,
      );
      useAppStore.getState().updateFeature(layer.id, id, merged);
    } else {
      const merged = {
        ...roiFeature,
        properties: {
          ...(roiFeature.properties || {}),
          [`${prefix}featureCount`]: result.stats.featureCount,
          [`${prefix}pointCount`]: result.stats.pointCount,
          [`${prefix}lengthM`]: Number(result.stats.lineLengthM.toFixed(2)),
          [`${prefix}areaM2`]: Number(result.stats.polygonAreaM2.toFixed(2)),
        },
      };
      useAppStore.getState().updateFeature(layer.id, id, merged);
    }
    setWritten(true);
  };

  return (
    <div className="mt-1 space-y-1 rounded bg-surface-container/60 p-1.5" data-testid={`roi-stats-${layer.id}`}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-on-surface">区域统计</span>
        <span className="text-[10px] text-on-surface-variant">
          {result?.kind === 'vector' ? '仅范围内' : '像元中心采样'}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <select
          value={sourceId}
          onChange={(e) => {
            setSourceId(e.target.value);
            setResult(null);
            setError(null);
            setWritten(false);
          }}
          onClick={(e) => e.stopPropagation()}
          className="flex-1 min-w-0 px-1 py-0.5 bg-surface-container border border-outline-variant rounded text-[11px] text-on-surface"
        >
          {candidates.length === 0 && <option value="">暂无可统计的栅格或矢量图层</option>}
          {rasterCandidates.map((l) => (
            <option key={l.id} value={l.id}>
              [栅格] {l.name}
            </option>
          ))}
          {vectorCandidates.map((l) => (
            <option key={l.id} value={l.id}>
              [{vectorKindLabel(l)}] {l.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            run();
          }}
          className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px]"
        >
          统计
        </button>
      </div>

      {resolutionNote && (
        <p className="text-[9px] leading-snug text-amber-300 bg-warning/10 border border-warning/30 rounded px-1.5 py-1">
          {resolutionNote}
        </p>
      )}

      {error && <p className="text-[10px] text-error">{error}</p>}

      {result?.kind === 'raster' && (
        <table className="w-full text-[10px] text-on-surface">
          <tbody>
            {[
              ['像元数', String(result.stats.count)],
              ['最小值', result.stats.min.toFixed(3)],
              ['最大值', result.stats.max.toFixed(3)],
              ['平均值', result.stats.mean.toFixed(3)],
              ['标准差', result.stats.std.toFixed(3)],
              ['覆盖面积', result.areaKm2 === null ? '—（坐标系未核对）' : `${result.areaKm2.toFixed(4)} km²`],
            ].map(([k, v]) => (
              <tr key={k} className="border-b border-outline-variant/40">
                <td className="py-0.5 text-on-surface-variant">{k}</td>
                <td className="py-0.5 text-right font-mono">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {result?.kind === 'vector' && (
        <>
          <table className="w-full text-[10px] text-on-surface">
            <tbody>
              {[
                ['范围内要素', String(result.stats.featureCount)],
                ['点数', String(result.stats.pointCount)],
                ['长度', result.stats.lineLengthM > 0 ? formatDistance(result.stats.lineLengthM) : '—'],
                [
                  '面积',
                  result.stats.polygonAreaM2 > 0
                    ? `${(result.stats.polygonAreaM2 / 1e6).toFixed(4)} km²`
                    : '—',
                ],
              ].map(([k, v]) => (
                <tr key={k} className="border-b border-outline-variant/40">
                  <td className="py-0.5 text-on-surface-variant">{k}</td>
                  <td className="py-0.5 text-right font-mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[9px] leading-snug text-on-surface-variant">
            {result.stats.geometryKinds.includes('point') && '点：精确点面判定；'}
            {result.stats.geometryKinds.includes('line') && '线：ROI 边界交点切分后累加，精度受浮点/容差影响；'}
            {result.stats.geometryKinds.includes('polygon') && '面：米制投影求交，拓扑容差 0.01m；'}
            范围外数据不计入。
          </p>
          {result.stats.warnings.length > 0 && (
            <ul className="text-[9px] leading-snug text-amber-600 space-y-0.5">
              {result.stats.warnings.map((w) => (
                <li key={w}>· {w}</li>
              ))}
            </ul>
          )}
        </>
      )}

      {result && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            writeBack();
          }}
          className="w-full py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest text-[10px] text-on-surface"
        >
          {written ? '已写回 ROI 属性' : '写回 ROI 属性'}
        </button>
      )}
    </div>
  );
}
