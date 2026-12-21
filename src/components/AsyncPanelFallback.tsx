import { memo } from 'react';

interface AsyncPanelFallbackProps {
  /** 面板名称，用于提示"正在加载 X" */
  label?: string;
  /** 全屏覆盖层（布局制图 / 3D 地球）用 true；右侧面板容器内用 false */
  fullscreen?: boolean;
}

/**
 * 重面板懒加载占位。
 * 首次打开空间分析 / 灾害评估 / 布局制图等按需 chunk 时显示，
 * 避免出现"点了没反应"的白屏；chunk 缓存后不会再出现。
 */
function AsyncPanelFallback({ label = '面板', fullscreen = false }: AsyncPanelFallbackProps) {
  const content = (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        padding: '28px 20px',
        color: '#475569',
        fontSize: 13,
        background: fullscreen ? 'rgba(248, 250, 252, 0.98)' : 'transparent',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 22,
          height: 22,
          borderRadius: '50%',
          border: '2px solid #cbd5e1',
          borderTopColor: '#2563eb',
          animation: 'minigis-async-spin 0.8s linear infinite',
        }}
      />
      <span>正在加载{label}…</span>
      <span style={{ fontSize: 11, color: '#94a3b8' }}>首次打开需要读取该模块，之后会秒开</span>
      <style>{'@keyframes minigis-async-spin{to{transform:rotate(360deg)}}'}</style>
    </div>
  );

  if (!fullscreen) return content;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 3000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {content}
    </div>
  );
}

export default memo(AsyncPanelFallback);
