import { defineConfig } from 'vite';

// HMR 配置按环境区分：
// - 云端（Coze）环境：浏览器经 443 HTTPS 反向代理访问预览，HMR 使用独立 WebSocket 服务（6000），
//   客户端需按 clientPort:443 连接，否则云端预览 HMR 不通。
// - 本地预览（如 localhost:5000，无 443 代理）：若沿用 clientPort:443，浏览器会尝试连接
//   ws://localhost:443/hot/vite-hmr 而失败，导致控制台反复报 "WebSocket closed without opened"。
//   故本地改为复用 Express 的 HTTP 服务（同源端口），由 server/vite.ts 注入 hmr.server。
const isCozeCloud = !!process.env.COZE_PROJECT_ENV;

const hmr = isCozeCloud
  ? {
      overlay: true,
      path: '/hot/vite-hmr',
      port: 6000,
      clientPort: 443,
      timeout: 30000,
    }
  : {
      overlay: true,
      path: '/hot/vite-hmr',
      timeout: 30000,
    };

export default defineConfig({
  server: {
    port: 5000,
    host: '0.0.0.0',
    allowedHosts: true,
    hmr,
    watch: {
      usePolling: true,
      interval: 100,
    },
  },
  esbuild: {
    jsxInject: `import React from 'react'`,
  },
  // Worker 统一输出 ES module：
  // - 所有 Worker 均以 { type: 'module' } 创建；
  // - geotiff 的 ESM 内部存在代码分割，Vite 默认 iife 产物无法打包（构建直接失败）。
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    include: ['react', 'react-dom'],
  },
});
