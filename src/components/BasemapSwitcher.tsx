import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { Z } from '../utils/zLayers';
import {
  BUILTIN_BASEMAPS,
  CATEGORY_NAMES,
  CATEGORY_ICONS,
  DEFAULT_BASEMAP_ID,
  getStoredBasemapId,
  setStoredBasemapId,
  getStoredTiandituToken,
  setStoredTiandituToken,
  groupBasemapsByCategory,
  type BasemapSource,
  type BasemapCategory,
} from '../utils/basemaps';

/** 扁平皮肤下的底图分类图标 */
const CATEGORY_ICON_NAMES: Record<BasemapCategory, FlatIconName> = {
  vector: 'map',
  imagery: 'globe',
  terrain: 'mountain',
  labels: 'pin',
};

interface BasemapSwitcherProps {
  /** 是否显示底图类型切换模态（顶栏「底图」长按打开） */
  open: boolean;
  onClose: () => void;
  currentBasemapId: string;
  onBasemapChange: (id: string) => void;
  onTiandituTokenChange?: (token: string) => void;
}

/**
 * 底图切换器（居中模态）
 *
 * 由顶栏「底图」长按打开，显示在屏幕中央并覆盖地图管理器 / 分析工具等面板。
 * 支持矢量街道 / 遥感影像 / 地形地貌三类共 11 种底图。
 */
export default function BasemapSwitcher({
  open,
  onClose,
  currentBasemapId,
  onBasemapChange,
  onTiandituTokenChange,
}: BasemapSwitcherProps) {
  const [activeCategory, setActiveCategory] = useState<BasemapCategory>('imagery');
  const [tiandituToken, setTiandituToken] = useState<string>('');
  const [showTokenInput, setShowTokenInput] = useState(false);

  // 初始加载存储的天地图 token
  useEffect(() => {
    const stored = getStoredTiandituToken();
    if (stored) setTiandituToken(stored);
  }, []);

  // 持久化当前底图
  useEffect(() => {
    setStoredBasemapId(currentBasemapId);
  }, [currentBasemapId]);

  // Escape 关闭
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const grouped = groupBasemapsByCategory();
  const noneBasemap = BUILTIN_BASEMAPS.find((b) => b.id === 'none');
  // 在分类列表中过滤掉“关闭底图”项，避免重复显示
  const filteredGrouped = {
    ...grouped,
    vector: (grouped.vector || []).filter((b) => b.id !== 'none'),
  };

  const handleSelect = useCallback(
    (basemap: BasemapSource) => {
      // 天地图需要 token
      if (basemap.requireToken && !tiandituToken.trim()) {
        setShowTokenInput(true);
        return;
      }
      onBasemapChange(basemap.id);
      diagnosisBus.emit({
        projectId: 'basemap',
        action: 'BASEMAP_SWITCH',
        target: `basemap_${basemap.id}`,
        parameters: { basemapId: basemap.id, name: basemap.name, category: basemap.category },
        metadata: { source: 'user' },
      });
      onClose();
    },
    [onBasemapChange, onClose, tiandituToken],
  );

  const handleSaveToken = useCallback(() => {
    if (tiandituToken.trim()) {
      setStoredTiandituToken(tiandituToken.trim());
      onTiandituTokenChange?.(tiandituToken.trim());
      setShowTokenInput(false);
    }
  }, [tiandituToken, onTiandituTokenChange]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/40"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-surface shadow-dialog rounded-xl border border-outline-variant w-[460px] max-w-[92vw] max-h-[82vh] overflow-hidden flex flex-col select-none" data-case-guide="basemap-picker">
        {/* 标题栏 */}
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b border-outline-variant bg-surface-container"
          data-ui-dialog-header="true"
        >
          <span className="text-sm font-semibold text-on-surface">切换底图</span>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded hover:bg-surface-container-high text-on-surface leading-none"
            title="关闭"
          >
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </div>

        {/* 类别切换 */}
        <div className="flex border-b border-outline-variant bg-surface-container">
          {(['imagery', 'vector', 'terrain'] as BasemapCategory[]).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              className={`flex-1 px-3 py-2 text-xs font-medium transition ${
                activeCategory === cat
                  ? 'bg-primary text-primary-foreground'
                  : 'text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              <ThemedIcon
                name={CATEGORY_ICON_NAMES[cat]}
                emoji={CATEGORY_ICONS[cat]}
                size={13}
                className="inline-block align-[-2px] mr-1"
              />
              {CATEGORY_NAMES[cat]}
            </button>
          ))}
        </div>

        {/* 底图列表 */}
        <div className="overflow-y-auto flex-1 p-2 space-y-1">
          {/* 特殊项：关闭底图 */}
          {noneBasemap && (
            <button
              key={noneBasemap.id}
              type="button"
              onClick={() => handleSelect(noneBasemap)}
              className={`w-full text-left p-2 rounded-md transition border mb-2 ${
                currentBasemapId === 'none'
                  ? 'bg-error/10 border-error/30 text-error'
                  : 'border-transparent hover:bg-surface-container'
              }`}
            >
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate flex items-center gap-1">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                    {noneBasemap.name}
                    {currentBasemapId === 'none' && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-error">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                  <div className="text-xs text-on-surface-variant truncate">{noneBasemap.description}</div>
                </div>
              </div>
            </button>
          )}
          <div className="border-t border-outline-variant my-1" />
          {filteredGrouped[activeCategory].map((basemap) => {
            const isActive = basemap.id === currentBasemapId;
            return (
              <button
                key={basemap.id}
                type="button"
                data-case-guide="basemap-option"
                onClick={() => handleSelect(basemap)}
                className={`w-full text-left p-2 rounded-md transition border ${
                  isActive
                    ? 'bg-primary-container border-primary text-primary'
                    : 'border-transparent hover:bg-surface-container'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate flex items-center gap-1">
                      {basemap.name}
                      {isActive && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-primary">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                      {basemap.requireToken && !tiandituToken && (
                        <ThemedIcon name="key" emoji="🔑" size={12} className="text-warning" />
                      )}
                    </div>
                    <div className="text-xs text-on-surface-variant truncate">{basemap.description}</div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* 天地图 token 提示 */}
        {activeCategory === 'imagery' && (
          <div className="border-t border-outline-variant p-3 bg-surface-container">
            {!showTokenInput ? (
              <button
                type="button"
                onClick={() => setShowTokenInput(true)}
                className="w-full text-xs text-primary hover:text-primary/80 hover:underline text-left"
              >
                {tiandituToken ? (
                  <>
                    <ThemedIcon name="check" emoji="✓" size={12} className="inline-block align-[-1px] mr-1" />
                    已配置天地图 Token（点击修改）
                  </>
                ) : (
                  <>
                    <ThemedIcon name="key" emoji="🔑" size={12} className="inline-block align-[-1px] mr-1" />
                    配置天地图 Token（用于天地图底图）
                  </>
                )}
              </button>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={tiandituToken}
                  onChange={(e) => setTiandituToken(e.target.value)}
                  placeholder="请输入天地图 API Token"
                  className="w-full px-2 py-1 text-xs bg-surface text-on-surface border border-outline rounded focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={handleSaveToken}
                    className="flex-1 px-2 py-1 text-xs bg-primary text-primary-foreground rounded hover:bg-primary/90"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTokenInput(false)}
                    className="px-2 py-1 text-xs bg-surface-container-high text-on-surface rounded hover:bg-surface-container-highest"
                  >
                    取消
                  </button>
                </div>
                <a
                  href="https://console.tianditu.gov.cn/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline block"
                >
                  → 申请天地图 Token
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** 工具：从 localStorage 读取上次使用的底图 ID，无则用默认 */
export function getInitialBasemapId(): string {
  const stored = getStoredBasemapId();
  // 迁移：旧版本默认底图为 osm（部分网络不可达），视为「未主动选择」，升级为新默认
  if (stored === 'osm') return DEFAULT_BASEMAP_ID;
  return stored || DEFAULT_BASEMAP_ID;
}
