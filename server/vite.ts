// ABOUTME: Vite integration for Express server
// ABOUTME: Handles dev middleware and production static file serving

import type { Application, Request, Response } from 'express';
import type { Server } from 'http';
import express from 'express';
import path from 'path';
import fs from 'fs';

// 注意：vite 与 vite.config 仅在开发（中间件）模式使用，且 vite 是 devDependency。
// 生产运行时不安装 devDependencies，故这里改为函数内惰性 import（dynamic import），
// 避免打包产物在模块顶层 require('vite') 导致生产启动即崩溃。
// （详见 setupViteMiddleware）

const isProduction =
  process.env.NODE_ENV === 'production' || process.env.COZE_PROJECT_ENV === 'PROD';
const isDev = !isProduction;

/**
 * 集成 Vite 开发服务器（中间件模式）
 *
 * httpServer：Express 的底层 HTTP 服务实例。
 * - 本地（非 Coze 云端）预览：把 HMR 的 WebSocket 挂到同一个 HTTP 服务上，
 *   浏览器按页面同源地址（如 http://localhost:5000）连接，避免云端专用 443 端口连不通的报错。
 * - 云端：保持 vite.config.ts 中的独立 HMR 服务（6000）/clientPort(443) 配置不变。
 */
export async function setupViteMiddleware(app: Application, httpServer?: Server) {
  const { createServer: createViteServer } = await import('vite');
  const { default: viteConfig } = await import('../vite.config');

  const baseHmr = viteConfig.server?.hmr;
  const hmr =
    httpServer && !process.env.COZE_PROJECT_ENV && typeof baseHmr === 'object'
      ? { ...baseHmr, server: httpServer }
      : baseHmr;

  const vite = await createViteServer({
    ...viteConfig,
    server: {
      ...viteConfig.server,
      middlewareMode: true,
      hmr,
    },
    appType: 'spa',
  });

  // 使用 Vite middleware
  app.use(vite.middlewares);

  console.log('🚀 Vite dev server initialized');
}

/**
 * 设置生产环境静态文件服务
 */
export function setupStaticServer(app: Application) {
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!fs.existsSync(distPath)) {
    console.error('❌ dist folder not found. Please run "pnpm build" first.');
    process.exit(1);
  }

  // 1. 服务静态文件（如果存在对应文件则直接返回）
  app.use(express.static(distPath));

  // 2. SPA fallback - 所有未处理的请求返回 index.html
  // 到达这里的请求说明：
  //   - 不是 API 请求（已被前面注册的路由处理）
  //   - 不是静态文件（express.static 未找到对应文件）
  //   - 需要返回 index.html 让前端路由处理
  app.use((_req: Request, res: Response) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });

  console.log('📦 Serving static files from dist/');
}

/**
 * 根据环境设置 Vite
 */
export async function setupVite(app: Application, httpServer?: Server) {
  if (isDev) {
    await setupViteMiddleware(app, httpServer);
  } else {
    setupStaticServer(app);
  }
}
