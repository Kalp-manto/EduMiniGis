/**
 * 教学站内嵌开关与来源白名单
 *
 * 关掉的四种方式（任一命中即完全不注册监听，平台等同独立运行）：
 *   1. 地址后加 ?teachingBridge=off（临时验证最方便）；
 *   2. 浏览器控制台执行 localStorage.setItem('minigis.teachingBridge','off') 后刷新；
 *   3. 宿主页面在 iframe 加载前设置 window.__MINIGIS_TEACHING__ = { enabled: false }；
 *   4. 删除本目录与 App.tsx 中一行 useTeachingBridge 调用（彻底移除）。
 *
 * 白名单：只接受列出的宿主 origin，禁止使用 '*'。
 * 默认对应教学站开发端口 5174；部署后用 localStorage 覆盖：
 *   localStorage.setItem('minigis.teachingBridge.hosts', 'https://learn.example.edu,http://localhost:5174')
 */

export const TEACHING_BRIDGE_SETTING_KEY = 'minigis.teachingBridge';
export const TEACHING_BRIDGE_HOSTS_KEY = 'minigis.teachingBridge.hosts';

const DEFAULT_HOST_ORIGINS = ['http://localhost:5174'];

interface TeachingWindowConfig {
  enabled?: boolean;
  hosts?: string[];
}

function runtimeConfig(): TeachingWindowConfig | null {
  const cfg = (window as unknown as { __MINIGIS_TEACHING__?: TeachingWindowConfig }).__MINIGIS_TEACHING__;
  return cfg && typeof cfg === 'object' ? cfg : null;
}

export function isTeachingBridgeEnabled(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('teachingBridge') === 'off') return false;
    if (window.localStorage.getItem(TEACHING_BRIDGE_SETTING_KEY) === 'off') return false;
  } catch {
    /* 隐私模式下读写 localStorage 可能抛错，按开启处理 */
  }
  return runtimeConfig()?.enabled !== false;
}

export function teachingHostOrigins(): string[] {
  const fromWindow = runtimeConfig()?.hosts;
  if (Array.isArray(fromWindow) && fromWindow.length > 0) return fromWindow;

  try {
    const stored = window.localStorage.getItem(TEACHING_BRIDGE_HOSTS_KEY);
    if (stored) {
      const list = stored
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (list.length > 0) return list;
    }
  } catch {
    /* 读不到就用默认值 */
  }
  return DEFAULT_HOST_ORIGINS;
}

export function isAllowedHostOrigin(origin: string): boolean {
  return teachingHostOrigins().includes(origin);
}
