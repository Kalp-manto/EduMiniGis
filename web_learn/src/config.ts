/**
 * 教学站运行配置
 *
 * 平台地址默认指向 MiniGIS 开发端口 5000；部署后可用 VITE_PLATFORM_URL 覆盖，
 * 或在浏览器控制台设置 window.__LEARN_CONFIG__ = { platformUrl, platformOrigin }。
 * 教学站不引用 MiniGIS 的源码或相对路径，只通过完整 URL 打开对方页面。
 */

interface LearnRuntimeConfig {
  platformUrl?: string;
  platformOrigin?: string;
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const runtime = (): LearnRuntimeConfig =>
  ((window as unknown as { __LEARN_CONFIG__?: LearnRuntimeConfig }).__LEARN_CONFIG__ ?? {});

export const PLATFORM_URL: string = runtime().platformUrl || env.VITE_PLATFORM_URL || 'http://localhost:5000/';

/** 平台 origin：用于校验回信来源、作为 postMessage 的 targetOrigin（不使用 '*'） */
export const PLATFORM_ORIGIN: string = runtime().platformOrigin || (() => {
  try {
    return new URL(PLATFORM_URL, window.location.href).origin;
  } catch {
    return 'http://localhost:5000';
  }
})();
