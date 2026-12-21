import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
// leaflet-draw 1.0.4 readableArea 严格模式 bug 补丁（必须在 leaflet-draw 加载后、组件渲染前生效）
import './utils/leafletDrawPatch';
// UI 皮肤：在 React 挂载前写入根节点，避免首屏闪烁（默认 flat 蓝白皮肤，可切回 classic）
import { applyUiTheme, getUiTheme } from './ui/uiTheme';
applyUiTheme(getUiTheme());

const root = document.getElementById('root');
if (root) {
  // 移除 index.html 里的首屏骨架，避免 React 挂载后残留
  document.getElementById('boot-skeleton')?.remove();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
