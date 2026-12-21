import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 教学站独立工程配置。
 * - 端口固定 5174，避免与 MiniGIS（5000）冲突；
 * - 开发期由 server/server.ts 以 middlewareMode 挂载，无需独立 dev server；
 * - 不在配置里引用 MiniGIS 的任何路径，保证两边可独立构建。
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
