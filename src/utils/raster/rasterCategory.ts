/**
 * 类别栅格（土地覆盖/土地利用等）识别与码表
 *
 * 判定思路：单波段 GeoTIFF 既可能是连续高程 DEM，也可能是「类别码」栅格。
 * 若像元值全为整数、唯一值数量很少（≤ MAX_CLASSES）、值域落在 0~255，
 * 且文件名不含 dem/elev/srtm/terrain 等高程关键字，则判为类别栅格。
 * 当唯一值集合是 GlobeLand30 十类码的子集时，直接套用官方地类名称与配色。
 */
import type { RasterGrid, RasterCategory } from '../../types/raster';
import { GLOBELAND30_COLORS } from './colorRamps';

/** 判定为类别栅格时允许的最大唯一值数量（超过则视为连续栅格） */
const MAX_CLASSES = 64;

/** DEM 高程文件关键字：命中则不做类别判定（保持原有 DEM 识别行为） */
const DEM_KEYWORDS = ['dem', 'elev', 'srtm', 'aster', 'terrain', 'hgt', 'dtm', 'dsm'];

/** GlobeLand30 十类地表覆盖码表（10~100，255 为海域/未覆盖） */
export const GLOBELAND30_CLASSES: { code: number; name: string }[] = [
  { code: 10, name: '耕地' },
  { code: 20, name: '林地' },
  { code: 30, name: '草地' },
  { code: 40, name: '灌木地' },
  { code: 50, name: '湿地' },
  { code: 60, name: '水体' },
  { code: 70, name: '苔原' },
  { code: 80, name: '人造地表' },
  { code: 90, name: '裸地' },
  { code: 100, name: '冰川与永久积雪' },
  { code: 255, name: '海域/未覆盖' },
];

const GLOBELAND30_CODE_SET = new Set(GLOBELAND30_CLASSES.map((c) => c.code));

/** 教学模拟土壤类型码表（与 scripts/generate_soil_raster.py 保持一致） */
export const SOIL_TYPE_CLASSES: { code: number; name: string; color: string }[] = [
  { code: 1, name: '红壤', color: '#c46a4a' },
  { code: 2, name: '黄壤', color: '#d9a441' },
  { code: 3, name: '棕壤', color: '#8b5e3c' },
  { code: 4, name: '潮土', color: '#b9a06b' },
  { code: 5, name: '水稻土', color: '#6b8e4e' },
  { code: 6, name: '粗骨土', color: '#9a9a8a' },
  { code: 7, name: '石灰岩土', color: '#7fb3c8' },
  { code: 8, name: '钙质黑色土', color: '#4b4b4b' },
  { code: 9, name: '钙质紫砂土', color: '#9c5b7b' },
  { code: 10, name: '滨海盐土', color: '#c9c2a6' },
];

/** 教学模拟土壤质地码表（同上） */
export const SOIL_TEXTURE_CLASSES: { code: number; name: string; color: string }[] = [
  { code: 1, name: '壤土', color: '#c8b38a' },
  { code: 2, name: '黏壤土', color: '#a9825a' },
  { code: 3, name: '砂质壤土', color: '#e0c98f' },
  { code: 4, name: '砾质土', color: '#9b9b8f' },
  { code: 5, name: '壤质砂土', color: '#e6d9b0' },
  { code: 6, name: '黏土', color: '#7d5a3c' },
  { code: 7, name: '壤质黏土', color: '#b08b63' },
];

/**
 * 天目山真实土壤类型码表（RESDC《1:100 万中华人民共和国土壤图》1km 栅格亚类编码）。
 * 本地数据未附名称对照（VAT 仅 VALUE/COUNT），名称系三重证据推断：
 *   ① 全国 VAT 面积对锚（如 219=48.5 万 km² ≈ 红壤、224=23 万 km² ≈ 黄壤）；
 *   ② 天目山 DEM 高程分带（如 7 号均值 1233m → 山地草甸土）；
 *   ③ 与教学模拟土壤栅格空间交叉验证。
 * 高置信：红壤/黄壤/水稻土；中置信：黄红壤/山地草甸土/粗骨土/紫色土；
 * 低置信（标注待核实）：石灰岩土(104)/黄壤性土(107)/渗育水稻土(223)/棕红壤(179)。
 */
export const SOIL_TYPE_REAL_CLASSES: { code: number; name: string; color: string }[] = [
  { code: 7, name: '山地草甸土', color: '#7a9e7e' },
  { code: 104, name: '石灰岩土', color: '#7fb3c8' },
  { code: 107, name: '黄壤性土', color: '#c99a3f' },
  { code: 112, name: '紫色土', color: '#9c6bb0' },
  { code: 121, name: '粗骨土', color: '#9a9a8a' },
  { code: 176, name: '水稻土', color: '#6b8e4e' },
  { code: 179, name: '棕红壤', color: '#b3563f' },
  { code: 219, name: '红壤', color: '#c46a4a' },
  { code: 220, name: '黄红壤', color: '#cd7f42' },
  { code: 223, name: '渗育水稻土', color: '#86a860' },
  { code: 224, name: '黄壤', color: '#d9a441' },
];

const SOIL_TYPE_KEYWORDS = ['soil_type', 'soiltype', '土壤类型'];
const SOIL_TEXTURE_KEYWORDS = ['soil_texture', 'soiltexture', '土壤质地'];
/** 真实土壤栅格文件名关键字（须先于模拟土壤判定，因 'soil_type_real' 也含 'soil_type'） */
const SOIL_TYPE_REAL_KEYWORDS = ['soil_type_real', 'turangleixing', '真实土壤'];

function matchPreset(
  fileName: string,
  presets: { code: number; name: string; color: string }[],
  keywords: string[],
): { code: number; name: string; color: string }[] | null {
  const lower = (fileName || '').toLowerCase();
  if (!keywords.some((k) => lower.includes(k))) return null;
  return presets;
}

/** 类别栅格通用配色（非 GlobeLand30 时按顺序循环） */
const GENERIC_COLORS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'];

/** 是否为 DEM 高程文件（文件名关键字判定） */
export function hasDemKeyword(fileName: string): boolean {
  const lower = (fileName || '').toLowerCase();
  return DEM_KEYWORDS.some((k) => lower.includes(k));
}

/**
 * 检测类别栅格并生成码表；连续栅格返回 null。
 * @param fileName 文件名（用于排除 DEM 关键字）
 * @param grid 数值栅格
 * @param noDataValue 显式 NoData 值（默认取 grid.noDataValue）
 */
export function detectCategories(
  fileName: string,
  grid: RasterGrid,
  noDataValue: number = grid.noDataValue,
): RasterCategory[] | null {
  if (hasDemKeyword(fileName)) return null;

  const { data } = grid;
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i++) {
    const v = data[i] as number;
    if (!Number.isFinite(v)) continue;
    if (v === noDataValue) continue;
    // 非整数 → 连续数值（高程/降水/汇流等）
    if (!Number.isInteger(v)) return null;
    if (v < 0 || v > 255) return null;
    seen.add(v);
    if (seen.size > MAX_CLASSES) return null;
  }
  if (seen.size === 0 || seen.size === 1) return null;

  const codes = [...seen].sort((a, b) => a - b);

  // 教学模拟/真实土壤栅格：按文件名识别，套用对应码表（真实土壤须先判，文件名更具体）
  const soilPreset =
    matchPreset(fileName, SOIL_TYPE_REAL_CLASSES, SOIL_TYPE_REAL_KEYWORDS) ??
    matchPreset(fileName, SOIL_TYPE_CLASSES, SOIL_TYPE_KEYWORDS) ??
    matchPreset(fileName, SOIL_TEXTURE_CLASSES, SOIL_TEXTURE_KEYWORDS);
  if (soilPreset) {
    return codes.map((code, idx) => {
      const preset = soilPreset.find((p) => p.code === code);
      return {
        code,
        name: preset?.name ?? `土壤类别 ${code}`,
        color: preset?.color ?? GENERIC_COLORS[idx % GENERIC_COLORS.length]!,
      };
    });
  }

  const isGlobeLand30 = codes.every((c) => GLOBELAND30_CODE_SET.has(c)) && codes.some((c) => c >= 10);

  return codes.map((code, idx) => {
    const gl = GLOBELAND30_CLASSES.find((c) => c.code === code);
    return {
      code,
      name: isGlobeLand30 ? (gl?.name ?? `类别 ${code}`) : `类别 ${idx + 1}（码 ${code}）`,
      color: isGlobeLand30
        ? (GLOBELAND30_COLORS[code] ?? GENERIC_COLORS[idx % GENERIC_COLORS.length]!)
        : GENERIC_COLORS[idx % GENERIC_COLORS.length]!,
    };
  });
}

/** 统计各类别像元数与占比（填充 category.count / ratio） */
export function withCategoryStats(
  grid: RasterGrid,
  categories: RasterCategory[],
  noDataValue: number = grid.noDataValue,
): RasterCategory[] {
  const counts = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < grid.data.length; i++) {
    const v = grid.data[i] as number;
    if (!Number.isFinite(v) || v === noDataValue) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
    total++;
  }
  return categories.map((c) => {
    const count = counts.get(c.code) ?? 0;
    return { ...c, count, ratio: total > 0 ? count / total : 0 };
  });
}

/** 码值 → 类别（找不到返回 undefined） */
export function categoryOf(categories: RasterCategory[] | undefined, code: number): RasterCategory | undefined {
  return categories?.find((c) => c.code === code);
}

/** 取某个类别的展示颜色（用户覆盖优先） */
export function categoryColor(
  categories: RasterCategory[],
  classColors: Record<number, string> | undefined,
  code: number,
): string | null {
  const c = categories.find((x) => x.code === code);
  if (!c) return null;
  return classColors?.[code] ?? c.color;
}
