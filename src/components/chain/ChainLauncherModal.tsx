import { createPortal } from 'react-dom';
import { Z } from '../../utils/zLayers';
import { ChainLauncher } from './ChainLauncher';
import { ThemedIcon } from '../../ui/FlatIcon';

interface ChainLauncherModalProps {
  open: boolean;
  onClose: () => void;
  onOpenGuide?: (chapterId: string) => void;
}

/**
 * 模型构建器的一级入口弹窗（顶部菜单栏「模型构建器」）：
 * 内容复用 ChainLauncher，选定链并打开浮窗后自动收起。
 */
export default function ChainLauncherModal({ open, onClose, onOpenGuide }: ChainLauncherModalProps) {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center p-3"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="absolute inset-0 bg-on-surface/55 backdrop-blur-sm" aria-hidden="true" />
      <div
        className="relative flex w-[min(520px,100%)] max-h-[82vh] flex-col overflow-hidden rounded-xl border border-outline-variant bg-surface shadow-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="模型构建器"
      >
        <header className="flex items-center justify-between border-b border-outline-variant px-3 py-2">
          <span className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
            <ThemedIcon name="chain" emoji="🧩" size={14} />
            模型构建器
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-1.5 py-0.5 text-xs text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
            title="关闭"
            aria-label="关闭模型构建器入口"
          >
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <ChainLauncher onOpenGuide={onOpenGuide} onOpened={onClose} />
        </div>
      </div>
    </div>,
    document.body
  );
}
