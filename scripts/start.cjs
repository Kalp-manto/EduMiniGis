#!/usr/bin/env node
/**
 * 跨平台生产启动入口。
 * `pnpm start` 默认以生产模式运行；本地开发请使用 `pnpm dev`。
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
require('../dist-server/server.js');
