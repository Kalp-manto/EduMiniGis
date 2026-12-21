import { Component, Suspense } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import AsyncPanelFallback from './AsyncPanelFallback';
import { ThemedIcon } from '../ui/FlatIcon';

interface LazyBoundaryProps {
  /** 面板名称，用于加载/失败提示 */
  label?: string;
  /** 全屏覆盖层（布局制图 / 3D 地球 / 诊断中心）用 true */
  fullscreen?: boolean;
  children: ReactNode;
}

interface LazyBoundaryState {
  failed: boolean;
  message: string;
}

/**
 * 懒加载面板的兜底边界。
 *
 * 分包后如果 chunk 请求失败（断网、部署替换了带 hash 的文件、代理拦截），
 * React.lazy 会抛错；没有 ErrorBoundary 时整棵 React 树会被卸载成白屏。
 * 这里捕获该错误并给出可见提示与「重新加载页面」入口（模块加载失败会被浏览器
 * 按会话缓存，只有刷新页面才能重新请求，因此不提供“原地重试”的假动作）。
 */
export default class LazyBoundary extends Component<LazyBoundaryProps, LazyBoundaryState> {
  state: LazyBoundaryState = { failed: false, message: '' };

  static getDerivedStateFromError(error: unknown): LazyBoundaryState {
    return {
      failed: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // 保留控制台证据，便于定位是哪个 chunk 失败
    console.error('[LazyBoundary] 面板模块加载失败', this.props.label, error, info.componentStack);
  }

  private reload = () => {
    window.location.reload();
  };

  render() {
    const { label = '面板', fullscreen = false, children } = this.props;
    if (!this.state.failed) {
      return <Suspense fallback={<AsyncPanelFallback label={label} fullscreen={fullscreen} />}>{children}</Suspense>;
    }

    const card = (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          padding: '26px 20px',
          color: '#475569',
          fontSize: 13,
          textAlign: 'center',
          background: fullscreen ? 'rgba(248, 250, 252, 0.98)' : 'transparent',
        }}
      >
        <span aria-hidden><ThemedIcon name="warning" emoji="⚠️" size={20} /></span>
        <span style={{ fontWeight: 600, color: '#b91c1c' }}>{label}加载失败</span>
        <span style={{ fontSize: 12, color: '#64748b' }}>
          网络中断或页面已更新（模块文件名变化）。重新加载页面即可恢复，不会丢失已保存的工程文件。
        </span>
        <code style={{ fontSize: 11, color: '#94a3b8', maxWidth: 420, wordBreak: 'break-all' }}>{this.state.message}</code>
        <button
          type="button"
          onClick={this.reload}
          style={{
            marginTop: 2,
            padding: '6px 14px',
            borderRadius: 6,
            border: '1px solid #2563eb',
            background: '#2563eb',
            color: '#fff',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          重新加载页面
        </button>
      </div>
    );

    if (!fullscreen) return card;
    return (
      <div
        role="alert"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 3000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {card}
      </div>
    );
  }
}
