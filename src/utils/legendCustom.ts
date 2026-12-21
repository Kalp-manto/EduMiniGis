/**
 * 布局图例自定义条目
 *
 * 自动图例只能呈现图层/分级里已有的类别；教学场景常需要补充
 * 「无数据」「未分类」这类不在图层里的条目。这里定义数据模型、
 * 快捷预设、色带取色候选，以及与布局配置/工程文件共用的读写工具。
 */
import { CONTINUOUS_RAMPS, CATEGORY_PALETTES } from './raster/colorRamps';

export type LegendCustomGeometry = 'point' | 'line' | 'polygon';

export interface LegendCustomEntry {
  id: string;
  /** 条目文字 */
  label: string;
  /** 可选说明（显示在条目下方） */
  note?: string;
  geometry: LegendCustomGeometry;
  color: string;
  outlineColor?: string;
  /** 点/线不透明度，或面填充不透明度 */
  opacity?: number;
  /** 点符号直径（px） */
  size?: number;
  /** 线宽（px） */
  width?: number;
}

export const LAYOUT_CONFIG_KEY = 'minigis:layout-config-v1';

/** 教学场景常用：一键插入「无数据（灰）」 */
export const NO_DATA_LEGEND_PRESET: Omit<LegendCustomEntry, 'id'> = {
  label: '无数据（灰）',
  note: '无数据',
  geometry: 'polygon',
  color: '#9e9e9e',
  outlineColor: '#6b6b6b',
  opacity: 1,
};

let seq = 0;

export function createLegendCustomEntry(preset?: Partial<LegendCustomEntry>): LegendCustomEntry {
  seq += 1;
  return {
    id: `legend-${Date.now().toString(36)}-${seq}`,
    label: '新图例条目',
    geometry: 'polygon',
    color: '#3b82f6',
    outlineColor: '#1d4ed8',
    opacity: 1,
    ...preset,
  };
}

/** 从现有色带/分类配色收集可选颜色，供「从色带取色」下拉使用 */
export interface LegendColorOption {
  group: string;
  label: string;
  color: string;
}

export const LEGEND_COLOR_OPTIONS: LegendColorOption[] = (() => {
  const options: LegendColorOption[] = [];
  const seen = new Set<string>();
  const push = (group: string, label: string, color: string) => {
    const key = color.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ group, label, color });
  };
  CONTINUOUS_RAMPS.forEach((ramp) => {
    ramp.stops.forEach((stop, i) => push(`色带 · ${ramp.name}`, `${ramp.name} ${i + 1}`, stop.color));
  });
  CATEGORY_PALETTES.forEach((palette) => {
    palette.colors.slice(0, 10).forEach((color, i) => push(`分类 · ${palette.name}`, `${palette.name} ${i + 1}`, color));
  });
  return options;
})();

const GEOMETRY_SET = new Set<LegendCustomGeometry>(['point', 'line', 'polygon']);

/** 容错读取：旧工程无此字段、或手工改坏时回退为空数组 */
export function normalizeLegendCustomEntries(value: unknown): LegendCustomEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item) => {
      const geometry = typeof item.geometry === 'string' && GEOMETRY_SET.has(item.geometry as LegendCustomGeometry)
        ? (item.geometry as LegendCustomGeometry)
        : 'polygon';
      return {
        id: typeof item.id === 'string' && item.id ? item.id : createLegendCustomEntry().id,
        label: typeof item.label === 'string' ? item.label : '图例条目',
        note: typeof item.note === 'string' ? item.note : undefined,
        geometry,
        color: typeof item.color === 'string' ? item.color : '#3b82f6',
        outlineColor: typeof item.outlineColor === 'string' ? item.outlineColor : undefined,
        opacity: typeof item.opacity === 'number' && Number.isFinite(item.opacity)
          ? Math.max(0, Math.min(1, item.opacity))
          : 1,
        size: typeof item.size === 'number' && Number.isFinite(item.size) ? item.size : undefined,
        width: typeof item.width === 'number' && Number.isFinite(item.width) ? item.width : undefined,
      };
    });
}

function readLayoutConfigRaw(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(LAYOUT_CONFIG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** 工程保存时读取当前自定义图例条目 */
export function readCustomLegendEntriesFromLayoutConfig(): LegendCustomEntry[] {
  return normalizeLegendCustomEntries(readLayoutConfigRaw().legendCustomEntries);
}

/** 工程打开时把自定义图例条目写回布局配置，下次进入布局即可恢复 */
export function writeCustomLegendEntriesToLayoutConfig(entries: LegendCustomEntry[]): void {
  try {
    const cfg = readLayoutConfigRaw();
    cfg.legendCustomEntries = normalizeLegendCustomEntries(entries);
    localStorage.setItem(LAYOUT_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // 隐私模式/配额不足：静默失败，不影响当前会话
  }
}
