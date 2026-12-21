/**
 * 栅格属性表构建
 *
 * 类别栅格（土地利用 / 土壤类型 / 分级结果）的像元属性表：
 * 码值 → 类别名 / 颜色 / 像元数 / 占比 / 面积（km²）。
 * 连续栅格没有类别码表，需先通过「分级」转为类别栅格后才能查看属性表。
 */
import type { RasterCategory, RasterGrid } from '../../types/raster';
import type { Layer } from '../../types';
import { detectCategories, withCategoryStats } from './rasterCategory';

export interface RasterAttrRow {
  code: number;
  name: string;
  color: string;
  count: number;
  /** 占有效像元比例 0~1 */
  ratio: number;
  /** 该类像元面积（km²） */
  areaKm2: number;
}

export interface RasterAttrTable {
  rows: RasterAttrRow[];
  totalValid: number;
  /** 单个像元面积（km²） */
  cellAreaKm2: number;
  /** 数据总覆盖面积（km²，含 NoData） */
  bboxAreaKm2: number;
}

/** 估算单个像元面积（km²）：按栅格中心纬度做经度方向收缩修正 */
export function estimateCellAreaKm2(grid: RasterGrid): number {
  const latMid = (((grid.bbox[1] + grid.bbox[3]) / 2) * Math.PI) / 180;
  const dx = Math.abs(grid.cellSize.x) * 111.32 * Math.cos(latMid);
  const dy = Math.abs(grid.cellSize.y) * 110.57;
  return dx * dy;
}

/**
 * 为栅格构建属性表。
 * @param categories 图层已有码表；缺省或为空时按文件名/图层名现场检测
 * @param detectName 检测用的名称（文件名或图层名），命中土壤/土地利用等关键字时套用对应码表
 */
export function buildRasterAttributeTable(
  grid: RasterGrid,
  categories?: RasterCategory[],
  detectName?: string,
): RasterAttrTable | null {
  let cats = categories && categories.length ? categories : null;
  if (!cats) {
    cats = detectCategories(detectName ?? grid.name ?? '', grid, grid.noDataValue);
  }
  if (!cats || cats.length === 0) return null;

  const withStats = withCategoryStats(grid, cats, grid.noDataValue);
  const totalValid = withStats.reduce((a, c) => a + (c.count ?? 0), 0);
  const cellAreaKm2 = estimateCellAreaKm2(grid);

  const rows: RasterAttrRow[] = withStats.map((c) => ({
    code: c.code,
    name: c.name,
    color: c.color,
    count: c.count ?? 0,
    ratio: c.ratio ?? 0,
    areaKm2: (c.count ?? 0) * cellAreaKm2,
  }));

  return {
    rows,
    totalValid,
    cellAreaKm2,
    bboxAreaKm2: grid.width * grid.height * cellAreaKm2,
  };
}

/** 取图层可用的类别码表（优先图层自带，否则按名称检测） */
export function categoriesOfLayer(layer: Layer): RasterCategory[] | null {
  if (!layer.rasterData) return null;
  if (layer.categories && layer.categories.length > 0) return layer.categories;
  return detectCategories(layer.name, layer.rasterData, layer.rasterData.noDataValue);
}

/** 属性表 → CSV 文本（带 UTF-8 BOM，Excel 打开不乱码） */
export function rasterAttrTableToCsv(table: RasterAttrTable, title: string): string {
  const header = ['码值', '类别名', '像元数', '占比(%)', '面积(km²)'];
  const lines = [header.join(',')];
  table.rows.forEach((r) => {
    lines.push(
      [
        String(r.code),
        `"${r.name.replace(/"/g, '""')}"`,
        String(r.count),
        (r.ratio * 100).toFixed(3),
        r.areaKm2.toFixed(4),
      ].join(','),
    );
  });
  lines.push('');
  lines.push(`"图层","${title.replace(/"/g, '""')}"`);
  lines.push(`"有效像元","${table.totalValid}"`);
  lines.push(`"像元面积(km²)","${table.cellAreaKm2.toFixed(6)}"`);
  return '\ufeff' + lines.join('\n');
}
