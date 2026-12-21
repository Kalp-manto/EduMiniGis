/**
 * 通用分区统计工具（批次 2 · 第 1 项）
 *
 * 唯一实现入口：runZonalStats 按数据容器分派到既有两份实现之一，
 * 不做算法合并、不改任何数值语义。
 *
 * 为什么只分派、不合并（代码级结论，非推测）：
 * 1. 采样位置不同：
 *    - calculateZonalStats（precipitationAnalysis.ts L259-260）按像元**角点**采样，
 *      lng = west + col * dx、lat = north - row * dy；
 *    - zonalStats（rasterZonal.ts L61-63）按像元**中心**采样，
 *      即 +0.5 * cellSize。
 *    两者对跨边界像元的取舍不同，合并必然改变 count / mean / min / max。
 * 2. 容器不同：InterpolationResult.data 是 number[][]（double）；
 *    RasterGrid.data 是 Float32Array。把 double 走栅格容器会引入量化。
 * 3. 空结果语义不同：calculateZonalStats 返回 null；zonalStats 返回全 NaN 对象。
 * 4. 内环（洞）处理不同：calculateZonalStats 只取 coordinates[0] 外环；
 *    zonalStats 支持外环 + 内环。
 * 5. 输出字段不同：前者 { mean, min, max, count }；后者额外有 std / area。
 *
 * 因此本模块只提供「统一入口 + 参数分派 + 结果直通」，返回值就是旧实现的
 * 原始对象，零拷贝、零重算、零字段重命名。若后续要真正合并成一套算法，
 * 必须先解决上面 5 条，并在双精度上重做等价性比对，不得以「类型能编译」为依据。
 *
 * 现状备注：两份旧实现当前均无面板调用点
 *   - calculateZonalStats：面板侧无调用（PrecipitationPanel 的未使用 import 已清理）；
 *   - zonalStats：面板侧无调用。
 * 唯一调用方是任务链执行器 src/chain/executors.ts 的 case 'zonal-stats'
 * （runZonalSummary，固定走栅格分支），因此本项没有可切换的面板调用点，
 * 只建立统一入口 + 链内登记，等待后续接入。图编辑器侧无对应目录（见迁移记录 §1.5）。
 */

import type { Feature, Polygon } from 'geojson';
import type { InterpolationResult, ZonalStatsResult } from '../../types';
import type { RasterGrid } from '../../types/raster';
import type { AnalysisToolKey } from '../analysisGuides';
import { zonalStats, type ZonalResult } from '../../utils/raster/rasterZonal';

/** 分区统计来源：降水插值结果 + 单个多边形 / 栅格 + 环坐标组 */
export type ZonalSource =
  | {
      kind: 'interpolation';
      result: InterpolationResult;
      /** 旧实现只读 geometry.coordinates[0]（外环），这里保持同一契约 */
      polygon: Feature<Polygon>;
    }
  | {
      kind: 'grid';
      grid: RasterGrid;
      /** 外环 + 可选内环，GeoJSON 风格经纬度环 */
      rings: Array<Array<[number, number]>>;
    };

/**
 * 统一返回：stats 就是旧实现的原始返回对象。
 * 不做 null → NaN 的归一化，也不补 std / area，避免调用方判断逻辑被悄悄改变。
 */
export type ZonalRunResult =
  | { kind: 'interpolation'; stats: ZonalStatsResult | null; cardTool?: AnalysisToolKey }
  | { kind: 'grid'; stats: ZonalResult; cardTool?: AnalysisToolKey };

/* ────────────────────────────────────────────────────────────────────────────
 * calculateZonalStats 自 utils/precipitationAnalysis.ts 迁入（逐字搬移，零数值改动）。
 * 迁入后 src/** 内该方法只有这一份实现。
 * ──────────────────────────────────────────────────────────────────────────── */

function calculateZonalStats(
  interpolationResult: InterpolationResult,
  polygonFeature: Feature<Polygon>
): ZonalStatsResult | null {
  const [west, south, east, north] = interpolationResult.bbox;

  // 防止除零
  const dx = interpolationResult.width > 1 ? (east - west) / (interpolationResult.width - 1) : 0;
  const dy = interpolationResult.height > 1 ? (north - south) / (interpolationResult.height - 1) : 0;

  let sum = 0;
  let count = 0;
  let min = Infinity;
  let max = -Infinity;

  // 获取多边形的坐标
  const coordinates = polygonFeature.geometry.coordinates[0];

  for (let row = 0; row < interpolationResult.height; row++) {
    for (let col = 0; col < interpolationResult.width; col++) {
      const lng = west + col * dx;
      const lat = north - row * dy;
      const value = interpolationResult.data[row][col];

      if (!isNaN(value) && pointInPolygon([lng, lat], coordinates as [number, number][])) {
        sum += value;
        count++;
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }

  if (count === 0) return null;

  return {
    mean: sum / count,
    min,
    max,
    count,
  };
}

/** 简单的点在多边形内判断 */
function pointInPolygon(point: [number, number], polygon: [number, number][]): boolean {
  // 边界条件检查：多边形至少需要3个顶点
  if (polygon.length < 3) {
    console.warn('多边形顶点数不足，返回 false');
    return false;
  }

  const [x, y] = point;
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];

    if (((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * 分区统计写回面属性表 — 字段规则
 *
 * 前缀固定为 zs_<栅格图层名>（仅保留 Unicode 字母/数字/下划线，压缩连续下划线，
 * 截断到 24 字符）。同一图层重复执行时字段名不变，直接覆盖，不会生成 mean_1 之类冗余列。
 */
export function zonalFieldPrefix(layerName: string): string {
  const safe = layerName
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return `zs_${safe || 'raster'}`;
}

/** 写回所用的统计行（与链执行器的 rows 结构一致） */
export interface ZonalWriteBackRow {
  count: number;
  mean: number;
  min: number;
  max: number;
  std: number;
  area: number;
}

/**
 * 把分区统计结果合并进面要素属性（纯函数，不改原数组）。
 * 写入 count / mean / min / max / std 五个字段；
 * 无有效像元的区域写入 count=0，其余统计值为 null（GeoJSON 合法值）。
 */
export function applyZonalStatsWriteBack<F extends Feature>(
  features: F[],
  rows: ZonalWriteBackRow[],
  prefix: string
): F[] {
  const round6 = (v: number) => (Number.isFinite(v) ? Number(v.toFixed(6)) : null);
  return features.map((feature, i) => {
    const r = rows[i];
    if (!r) return feature;
    return {
      ...feature,
      properties: {
        ...(feature.properties ?? {}),
        [`${prefix}_count`]: r.count,
        [`${prefix}_mean`]: round6(r.mean),
        [`${prefix}_min`]: round6(r.min),
        [`${prefix}_max`]: round6(r.max),
        [`${prefix}_std`]: round6(r.std),
      },
    } as F;
  });
}

/**
 * 分区统计（唯一实现入口）
 *
 * - interpolation → calculateZonalStats（角点采样、仅外环、空结果返回 null）
 * - grid → zonalStats（中心采样、支持内环、空结果返回全 NaN）
 */
export function runZonalStats(
  source: ZonalSource,
  options: { cardTool?: AnalysisToolKey } = {}
): ZonalRunResult {
  if (source.kind === 'interpolation') {
    return {
      kind: 'interpolation',
      stats: calculateZonalStats(source.result, source.polygon),
      cardTool: options.cardTool,
    };
  }
  return {
    kind: 'grid',
    stats: zonalStats(source.grid, source.rings),
    cardTool: options.cardTool,
  };
}
