import L from 'leaflet';

/**
 * 点样式库（POI 图标库）
 *
 * 提供内置的点要素符号样式（学校、家、医院、公交站等），
 * 以 emoji 徽章形式渲染，零外部图片依赖。
 */

export interface PointStyleDef {
  id: string;
  name: string;
  emoji: string;
  /** 徽章边框强调色 */
  color: string;
  category: string;
}

export const POINT_STYLE_LIBRARY: PointStyleDef[] = [
  // 基础
  { id: 'default', name: '普通点', emoji: '📍', color: '#3388ff', category: '基础' },
  // 生活
  { id: 'home', name: '家', emoji: '🏠', color: '#e67e22', category: '生活' },
  { id: 'shop', name: '超市', emoji: '🛒', color: '#f39c12', category: '生活' },
  { id: 'restaurant', name: '餐厅', emoji: '🍽️', color: '#c0392b', category: '生活' },
  { id: 'coffee', name: '咖啡厅', emoji: '☕', color: '#795548', category: '生活' },
  // 教育
  { id: 'school', name: '学校', emoji: '🏫', color: '#2980b9', category: '教育' },
  { id: 'library', name: '图书馆', emoji: '📚', color: '#8e44ad', category: '教育' },
  // 医疗
  { id: 'hospital', name: '医院', emoji: '🏥', color: '#e74c3c', category: '医疗' },
  { id: 'pharmacy', name: '药店', emoji: '💊', color: '#16a085', category: '医疗' },
  // 交通
  { id: 'bus', name: '公交站', emoji: '🚌', color: '#27ae60', category: '交通' },
  { id: 'subway', name: '地铁站', emoji: '🚇', color: '#2c3e50', category: '交通' },
  { id: 'train', name: '火车站', emoji: '🚄', color: '#34495e', category: '交通' },
  { id: 'airport', name: '机场', emoji: '✈️', color: '#0984e3', category: '交通' },
  { id: 'parking', name: '停车场', emoji: '🅿️', color: '#636e72', category: '交通' },
  { id: 'gas', name: '加油站', emoji: '⛽', color: '#d35400', category: '交通' },
  // 休闲
  { id: 'park', name: '公园', emoji: '🌳', color: '#2ecc71', category: '休闲' },
  // 公共
  { id: 'bank', name: '银行', emoji: '🏦', color: '#2d3436', category: '公共' },
  { id: 'police', name: '警察局', emoji: '👮', color: '#1e60d0', category: '公共' },
  { id: 'fire', name: '消防站', emoji: '🚒', color: '#d63031', category: '公共' },
  { id: 'gov', name: '政府', emoji: '🏛️', color: '#5758bb', category: '公共' },
];

/** 按类别分组的样式库（用于选择器 UI） */
export const POINT_STYLE_GROUPS: { category: string; styles: PointStyleDef[] }[] = (() => {
  const groups: { category: string; styles: PointStyleDef[] }[] = [];
  for (const style of POINT_STYLE_LIBRARY) {
    let group = groups.find(g => g.category === style.category);
    if (!group) {
      group = { category: style.category, styles: [] };
      groups.push(group);
    }
    group.styles.push(style);
  }
  return groups;
})();

/** 按 id 获取样式定义，未知 id 回退为普通点 */
export function getPointStyle(id: string | undefined | null): PointStyleDef {
  return POINT_STYLE_LIBRARY.find(s => s.id === id) || POINT_STYLE_LIBRARY[0];
}

/** 判断是否为默认（普通）点样式 */
export function isDefaultPointStyle(id: string | undefined | null): boolean {
  return !id || id === 'default';
}

/**
 * 创建 POI 标记图标（L.DivIcon）
 * 同时用于：绘制时的光标预览（L.Draw.Marker icon）、地图上要素的渲染
 *
 * @param styleOrEmoji 点样式 id 或直接指定 emoji 图标
 * @param color 覆盖徽章强调色（默认取样式库颜色）
 */
export function createPointMarkerIcon(
  styleOrEmoji: string | undefined | null,
  color?: string
): L.DivIcon {
  const style = getPointStyle(styleOrEmoji);
  const badgeColor = color || style.color;
  // 直接传入 emoji（非样式库 id）时以该 emoji 渲染
  const emoji = styleOrEmoji && !POINT_STYLE_LIBRARY.some(s => s.id === styleOrEmoji)
    ? styleOrEmoji
    : style.emoji;
  return L.divIcon({
    className: 'poi-marker-icon',
    html: `<div class="poi-marker" style="border-color:${badgeColor};box-shadow:0 1px 4px ${badgeColor}66">` +
      `<span class="poi-marker-emoji">${emoji}</span></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -15],
  });
}

/**
 * 创建"普通无图标点"的绘制光标图标（L.DivIcon）
 * 与符号编辑器预设的普通圆点一致：实心圆 + 白色描边
 */
export function createPlainDotIcon(color = '#3388ff'): L.DivIcon {
  return L.divIcon({
    className: 'plain-dot-icon',
    html: `<div style="width:14px;height:14px;border-radius:50%;background:${color};` +
      `border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,.35);box-sizing:border-box"></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
    popupAnchor: [0, -10],
  });
}
