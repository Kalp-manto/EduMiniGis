/**
 * 双 UI 皮肤（界面主题）
 *
 * - flat：默认皮肤，蓝白小方块 / 小字号，通过根节点 `data-ui-theme="flat"` 触发 CSS 覆盖。
 * - classic：项目原有皮肤，仍可在底部「界面设置」切回，不写入任何额外 class。
 *
 * 主题只影响按钮与弹窗的视觉（见 index.css 的 `html[data-ui-theme='flat']` 段落），
 * 不参与任何窗口开关、层级切换或业务逻辑。
 */
import { useSyncExternalStore } from 'react';

export type UiTheme = 'classic' | 'flat';

const STORAGE_KEY = 'minigis.uiTheme';
const listeners = new Set<() => void>();
let current: UiTheme | null = null;

function readStoredTheme(): UiTheme {
  try {
    if (typeof window === 'undefined') return 'flat';
    // 未设置过（或值非法）时默认蓝白；只有用户明确选过 classic 才保留经典皮肤
    return window.localStorage.getItem(STORAGE_KEY) === 'classic' ? 'classic' : 'flat';
  } catch {
    return 'flat';
  }
}

/** 把主题写到根节点，CSS 以 `html[data-ui-theme='flat']` 为唯一开关 */
export function applyUiTheme(theme: UiTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.uiTheme = theme;
}

export function getUiTheme(): UiTheme {
  if (current === null) current = readStoredTheme();
  return current;
}

export function setUiTheme(theme: UiTheme): void {
  current = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* 隐私模式等场景忽略持久化失败 */
  }
  applyUiTheme(theme);
  listeners.forEach((listener) => listener());
}

export function toggleUiTheme(): void {
  setUiTheme(getUiTheme() === 'classic' ? 'flat' : 'classic');
}

function subscribeUiTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 组件内订阅主题；所有实例共享同一个外部 store，切换后同步刷新 */
export function useUiTheme() {
  const theme = useSyncExternalStore(subscribeUiTheme, getUiTheme, () => 'flat' as UiTheme);
  return { theme, setTheme: setUiTheme, toggleTheme: toggleUiTheme };
}
