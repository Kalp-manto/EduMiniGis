/**
 * 第二套皮肤使用的最小扁平图标集（单色描边 SVG，无 emoji）。
 *
 * - classic 皮肤下仍显示原有 emoji，保证既有 UI 完全不变；
 * - flat 皮肤下按 `name` 渲染 SVG；只传 emoji 时按 EMOJI_TO_ICON 自动映射。
 */
import type { ReactNode } from 'react';
import { useUiTheme } from './uiTheme';

export type FlatIconName =
  | 'zoom'
  | 'task'
  | 'case'
  | 'chain'
  | 'draw'
  | 'grid'
  | 'map'
  | 'globe'
  | 'chart'
  | 'layout'
  | 'analysis'
  | 'guide'
  | 'theme'
  | 'compass'
  | 'warning'
  | 'list'
  | 'symbol'
  | 'mountain'
  | 'terrain'
  | 'rain'
  | 'raster'
  | 'leaf'
  | 'water'
  | 'toolbox'
  | 'box'
  | 'target'
  | 'home'
  | 'info'
  | 'person'
  | 'puzzle'
  | 'pin'
  | 'lock'
  | 'unlock'
  | 'minimize'
  | 'restore'
  | 'close'
  | 'trash'
  | 'save'
  | 'folder'
  | 'chevron-down'
  | 'chevron-right'
  | 'print'
  | 'image'
  | 'upload'
  | 'check'
  | 'square'
  | 'key'
  | 'star'
  | 'sparkle'
  | 'eye'
  | 'eye-off'
  | 'plus'
  | 'refresh'
  | 'dot'
  | 'cursor'
  | 'point'
  | 'line'
  | 'scissors'
  | 'polygon'
  | 'rectangle'
  | 'circle'
  | 'roi';

const ICONS: Record<FlatIconName, ReactNode> = {
  zoom: (
    <>
      <circle cx="10.5" cy="10.5" r="5.5" />
      <path d="M15 15l5 5" />
    </>
  ),
  task: (
    <>
      <rect x="5" y="4" width="14" height="17" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </>
  ),
  case: (
    <>
      <path d="M3 19l6-12 4 7 3-5 5 10z" />
      <path d="M3 19h18" />
    </>
  ),
  chain: (
    <>
      <circle cx="7" cy="12" r="2.4" />
      <circle cx="17" cy="12" r="2.4" />
      <path d="M9.4 12h5.2" />
      <path d="M4 7h6M14 7h6M4 17h6M14 17h6" opacity=".55" />
    </>
  ),
  draw: (
    <>
      <path d="M4 20l4.2-1 11-11-3.2-3.2-11 11z" />
      <path d="M14.8 6.2l3.2 3.2" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="18" height="18" />
      <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
    </>
  ),
  map: (
    <>
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
      <path d="M9 4v14M15 6v14" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <ellipse cx="12" cy="12" rx="4.2" ry="9" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V9M10 20V5M16 20v-7M22 20H2" />
    </>
  ),
  layout: (
    <>
      <rect x="3" y="4" width="18" height="16" />
      <rect x="7" y="8" width="10" height="8" />
    </>
  ),
  analysis: (
    <>
      <path d="M3 7h18M3 12h18M3 17h18" />
      <circle cx="9" cy="7" r="2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  guide: (
    <>
      <path d="M4 5.5A2.5 2.5 0 016.5 3H12v17H6.5A2.5 2.5 0 004 22V5.5z" />
      <path d="M20 5.5A2.5 2.5 0 0017.5 3H12v17h5.5A2.5 2.5 0 0120 22V5.5z" />
    </>
  ),
  theme: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 000 16z" fill="currentColor" stroke="none" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </>
  ),
  warning: (
    <>
      <path d="M12 3l9.5 17H2.5z" />
      <path d="M12 9v5M12 17.5v.1" />
    </>
  ),
  list: (
    <>
      <rect x="4" y="4" width="16" height="16" />
      <path d="M8 9h8M8 13h8M8 17h8" />
    </>
  ),
  symbol: (
    <>
      <path d="M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4z" />
    </>
  ),
  mountain: (
    <>
      <path d="M3 19L9 6l4 8 2.5-4L21 19z" />
      <path d="M3 19h18" />
    </>
  ),
  terrain: (
    <>
      <path d="M4 20V4M4 20h16" />
      <path d="M7 17l9-9" />
      <path d="M12 8h4v4" />
    </>
  ),
  rain: (
    <>
      <path d="M7 15a4 4 0 010-8 5 5 0 019.6-1.2A3.5 3.5 0 0117 15z" />
      <path d="M8 18l-1 3M13 18l-1 3M18 18l-1 3" />
    </>
  ),
  raster: (
    <>
      <rect x="3" y="3" width="18" height="18" />
      <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
    </>
  ),
  leaf: (
    <>
      <path d="M20 4C11 4 4 9 4 17c0 1.7 1.3 3 3 3 8 0 13-7 13-16z" />
      <path d="M4 20c3-6 7-9 12-11" />
    </>
  ),
  water: (
    <>
      <path d="M12 3c3 4 6 7.2 6 10.5A6 6 0 016 13.5C6 10.2 9 7 12 3z" />
    </>
  ),
  toolbox: (
    <>
      <rect x="3" y="8" width="18" height="12" />
      <path d="M8 8V5h8v3M3 13h18" />
    </>
  ),
  box: (
    <>
      <path d="M4 7l8-3 8 3-8 3z" />
      <path d="M4 7v10l8 3 8-3V7" />
      <path d="M12 10v10" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </>
  ),
  home: (
    <>
      <path d="M4 11l8-7 8 7" />
      <path d="M6 10v10h12V10" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.1" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0114 0" />
    </>
  ),
  puzzle: (
    <>
      <path d="M10 3h4v3a2 2 0 002 2h2v4h-3a2 2 0 00-2 2v2h-4v-3a2 2 0 00-2-2H5v-4h3a2 2 0 002-2z" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21v-7" />
      <path d="M8 4h8l-1 6 3 3H6l3-3z" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" />
      <path d="M8 10V7a4 4 0 018 0v3" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10" width="14" height="10" />
      <path d="M8 10V7a4 4 0 017.4-2" />
    </>
  ),
  minimize: <path d="M5 15h14" />,
  restore: (
    <>
      <rect x="5" y="5" width="14" height="14" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  save: (
    <>
      <path d="M4 4h12l4 4v12H4z" />
      <path d="M8 4v6h8V4M8 20v-6h8v6" />
    </>
  ),
  folder: <path d="M3 6h7l2 2h9v11H3z" />,
  'chevron-down': <path d="M6 9l6 6 6-6" />,
  'chevron-right': <path d="M9 6l6 6-6 6" />,
  print: (
    <>
      <path d="M7 8V3h10v5M7 17H5V9h14v8h-2" />
      <rect x="7" y="14" width="10" height="7" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" />
      <circle cx="9" cy="10" r="2" />
      <path d="M4 18l5-5 4 4 3-3 4 4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 20V8M7 13l5-5 5 5" />
      <path d="M4 4h16" />
    </>
  ),
  check: <path d="M4 12l5 5L20 6" />,
  square: <rect x="5" y="5" width="14" height="14" />,
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 4h4v4" />
    </>
  ),
  star: <path d="M12 3l2.6 5.6L20 11l-5.4 2.4L12 19l-2.6-5.6L4 11l5.4-2.4z" />,
  sparkle: (
    <>
      <path d="M12 4l1.4 4.2L18 10l-4.6 1.8L12 16l-1.4-4.2L6 10l4.6-1.8z" />
      <path d="M18 16l.8 2.2L21 19l-2.2.8L18 22l-.8-2.2L15 19l2.2-.8z" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M2 12s3.5-6 10-6c2.2 0 4 .7 5.5 1.7M22 12s-3.5 6-10 6c-2.2 0-4-.7-5.5-1.7" />
      <path d="M4 4l16 16" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  refresh: (
    <>
      <path d="M20 12a8 8 0 10-2.3 5.7" />
      <path d="M20 5v7h-7" />
    </>
  ),
  dot: <rect x="8" y="8" width="8" height="8" />,
  cursor: <path d="M6 3l13 8-5.5 1.6L10 19z" />,
  point: <circle cx="12" cy="12" r="3.5" />,
  line: <path d="M4 20L20 4" />,
  scissors: (
    <>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <path d="M8 7.5L20 16M8 16.5L20 8" />
    </>
  ),
  polygon: <path d="M12 3l8 6-3 10H7L4 9z" />,
  rectangle: <rect x="4" y="6" width="16" height="12" />,
  circle: <circle cx="12" cy="12" r="8" />,
  roi: <rect x="4" y="6" width="16" height="12" strokeDasharray="3 3" />,
};

/** emoji → 扁平图标（仅用于无法显式传 name 的动态位置，如面板标题/页签） */
export const EMOJI_TO_ICON: Record<string, FlatIconName> = {
  '🔍': 'zoom',
  '📋': 'task',
  '🏔️': 'case',
  '🧩': 'puzzle',
  '✏️': 'draw',
  '🧭': 'compass',
  '🗺️': 'map',
  '🌍': 'globe',
  '📈': 'chart',
  '🛠️': 'analysis',
  '📖': 'guide',
  '🎨': 'symbol',
  '⚠️': 'warning',
  '⛰️': 'mountain',
  '🗻': 'mountain',
  '📐': 'terrain',
  '🌧️': 'rain',
  '🧱': 'raster',
  '🌿': 'leaf',
  '💧': 'water',
  '🧰': 'toolbox',
  '📦': 'box',
  '🎯': 'target',
  '🏠': 'home',
  '💡': 'info',
  '🧑‍🔬': 'person',
  '🔒': 'lock',
  '🔓': 'unlock',
  '📌': 'pin',
  '▁': 'minimize',
  '▣': 'restore',
  '✕': 'close',
  '×': 'close',
  '✓': 'check',
  '✔': 'check',
  '✅': 'check',
  '⬜': 'square',
  '○': 'square',
  '⚪': 'square',
  '🔵': 'dot',
  '🖨': 'print',
  '🖨️': 'print',
  '🖼': 'image',
  '🖼️': 'image',
  '📤': 'upload',
  '📥': 'box',
  '💾': 'save',
  '📂': 'folder',
  '🗂': 'folder',
  '🗂️': 'folder',
  '🔑': 'key',
  '🔐': 'lock',
  '✨': 'sparkle',
  '🌟': 'star',
  '⭐': 'star',
  '👁': 'eye',
  '👁️': 'eye',
  '👁‍○': 'eye-off',
  '🧮': 'analysis',
  '🧾': 'list',
  '📜': 'list',
  '📝': 'list',
  '📊': 'chart',
  '📉': 'chart',
  '📏': 'terrain',
  '🩹': 'plus',
  '➰': 'water',
  '🌊': 'water',
  '🏞️': 'mountain',
  '🏷': 'pin',
  '🏷️': 'pin',
  '📍': 'pin',
  '✎': 'draw',
  '🤖': 'analysis',
  '🧠': 'analysis',
  '🤝': 'person',
  '🌰': 'leaf',
  '🚀': 'upload',
  '🔄': 'refresh',
  '🎉': 'star',
  '👍': 'check',
  '🛰️': 'globe',
  '🇨🇳': 'map',
  '🏙️': 'layout',
  '🟫': 'square',
  '🟤': 'square',
  '🪨': 'square',
  '⊹': 'cursor',
  '●': 'point',
  '╱': 'line',
  '━': 'line',
  '⬡': 'polygon',
  '▦': 'polygon',
  '▢': 'rectangle',
  '▭': 'rectangle',
  '◎': 'roi',
  // 图编辑器 / 分析工具目录中的工具图标：flat 皮肤下统一映射为单色 SVG
  '🔤': 'list',
  '〰️': 'line',
  '🕳️': 'circle',
  '➡️': 'chevron-right',
  '🔢': 'list',
  '🗃️': 'folder',
  '⭕': 'circle',
  '✂️': 'scissors',
  '📶': 'chart',
  '🔺': 'mountain',
  '🌐': 'globe',
  '🌄': 'mountain',
  '🌗': 'theme',
  '🌱': 'leaf',
  '🪜': 'terrain',
  '➕': 'plus',
  '🎭': 'case',
  '◇': 'square',
  '⋈': 'plus',
  '↻': 'refresh',
};

export interface ThemedIconProps {
  /** 扁平皮肤下的图标名；缺省时按 emoji 自动映射 */
  name?: FlatIconName;
  /** 经典皮肤下照常显示的 emoji / 符号 */
  emoji?: string;
  size?: number;
  className?: string;
  title?: string;
}

export function ThemedIcon({ name, emoji, size = 16, className, title }: ThemedIconProps) {
  const { theme } = useUiTheme();
  if (theme !== 'flat') {
    return emoji ? (
      <span className={className} aria-hidden="true">
        {emoji}
      </span>
    ) : null;
  }
  const iconName = name ?? (emoji ? EMOJI_TO_ICON[emoji] : undefined) ?? 'dot';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {ICONS[iconName]}
    </svg>
  );
}
