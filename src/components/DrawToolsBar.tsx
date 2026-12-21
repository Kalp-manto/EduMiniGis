import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DrawTool, SubsetType, Layer, FeatureSubset } from '../types';
import { SUBSET_TYPE_NAMES } from '../types';
import { POINT_STYLE_GROUPS, getPointStyle } from '../utils/pointStyleLibrary';
import { Z } from '../utils/zLayers';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';

/**
 * DrawToolsBar - 顶栏「绘制」展开的横向工具条
 *
 * 仅保留绘制相关按键，横排三组：选择 / 绘制 / 编辑（每组上方小字标题）。
 * 子图层创建/选择弹窗、点样式库弹窗与原地图编辑器一致，层级高于面板。
 */

interface DrawToolsBarProps {
  activeTool: DrawTool;
  onToolChange: (tool: DrawTool) => void;
  activeSubLayer?: FeatureSubset | null;
  selectedLayer?: Layer | null;
  onActivateSubLayer?: (layerId: string, subLayerId: string) => void;
  onCreateSubLayer?: (layerId: string, type: SubsetType, name?: string) => string;
  pointDrawStyle?: string;
  onPointStyleChange?: (styleId: string) => void;
  /** 完成当前线/面（等价桌面右键；平板可点此或在地图上长按） */
  onCompleteShape?: () => void;
}

// 工具与子集类型的兼容性映射
const toolSubsetCompatibility: Record<DrawTool, SubsetType[]> = {
  select: ['point', 'line', 'polygon'],
  point: ['point'],
  line: ['line'],
  polygon: ['polygon'],
  rectangle: ['polygon'],
  circle: ['polygon'],
  'roi-rect': ['polygon'],
  'roi-circle': ['polygon'],
  poi: ['point'],
  edit: ['point', 'line', 'polygon'],
  delete: ['point', 'line', 'polygon'],
};

const subsetIcons: Record<SubsetType, string> = {
  point: '●',
  line: '━',
  polygon: '▦',
};

/** 扁平皮肤的绘制工具图标（无 emoji / 几何字符） */
const subsetIconNames: Record<SubsetType, FlatIconName> = {
  point: 'point',
  line: 'line',
  polygon: 'polygon',
};

const toolIconNames: Record<DrawTool, FlatIconName> = {
  select: 'cursor',
  point: 'point',
  line: 'line',
  polygon: 'polygon',
  rectangle: 'rectangle',
  circle: 'circle',
  'roi-rect': 'roi',
  'roi-circle': 'circle',
  poi: 'pin',
  edit: 'draw',
  delete: 'close',
};

const subsetNames: Record<SubsetType, string> = {
  point: '点要素',
  line: '线要素',
  polygon: '面要素',
};

// 子集类型到绘制工具的映射（用于反向查找）
const subsetToolMapping: Record<SubsetType, DrawTool[]> = {
  point: ['point'],
  line: ['line'],
  polygon: ['polygon', 'rectangle', 'circle'],
};

const tools: { id: DrawTool; icon: string; label: string; group: 'select' | 'draw' | 'roi' | 'edit' }[] = [
  { id: 'select', icon: '⊹', label: '选择', group: 'select' },
  { id: 'point', icon: '●', label: '点', group: 'draw' },
  { id: 'line', icon: '╱', label: '线', group: 'draw' },
  { id: 'polygon', icon: '⬡', label: '面', group: 'draw' },
  { id: 'rectangle', icon: '▢', label: '矩形', group: 'draw' },
  { id: 'circle', icon: '○', label: '圆', group: 'draw' },
  { id: 'roi-rect', icon: '▭', label: '感兴趣面', group: 'roi' },
  { id: 'roi-circle', icon: '◎', label: '感兴趣圆', group: 'roi' },
  { id: 'poi', icon: '📍', label: '感兴趣点', group: 'roi' },
  { id: 'edit', icon: '✎', label: '编辑', group: 'edit' },
  { id: 'delete', icon: '✕', label: '删除', group: 'edit' },
];

const GROUPS: { id: 'select' | 'draw' | 'roi' | 'edit'; label: string }[] = [
  { id: 'select', label: '选择' },
  { id: 'draw', label: '绘制' },
  { id: 'roi', label: '感兴趣区' },
  { id: 'edit', label: '编辑' },
];

export default function DrawToolsBar({
  activeTool,
  onToolChange,
  activeSubLayer,
  selectedLayer,
  onActivateSubLayer,
  onCreateSubLayer,
  pointDrawStyle = 'default',
  onPointStyleChange,
  onCompleteShape,
}: DrawToolsBarProps) {
  // 绘制前置弹窗状态：无同类型子图层 → 创建弹窗；多个候选 → 选择弹窗
  const [pendingDraw, setPendingDraw] = useState<{ tool: DrawTool; type: SubsetType } | null>(null);
  const [newSubLayerName, setNewSubLayerName] = useState('');
  const [pointPickerOpen, setPointPickerOpen] = useState(false);
  const pickerPanelRef = useRef<HTMLDivElement | null>(null);

  // 检查工具是否在当前子图层下可用
  const isToolEnabled = (toolId: DrawTool): boolean => {
    if (!selectedLayer) return true;
    if (!activeSubLayer) return true;
    return toolSubsetCompatibility[toolId].includes(activeSubLayer.type);
  };

  const getSubsetFeatureCount = (): number => activeSubLayer?.features.length ?? 0;

  const getToolTargetSubset = (toolId: DrawTool): SubsetType | null => {
    for (const [subset, subsetTools] of Object.entries(subsetToolMapping)) {
      if (subsetTools.includes(toolId)) return subset as SubsetType;
    }
    return null;
  };

  const isDrawToolEnabled = (toolId: DrawTool): boolean => {
    if (!selectedLayer || selectedLayer.type !== 'vector') return false;
    return getToolTargetSubset(toolId) !== null;
  };

  // 处理绘制工具点击：绘制前检查目标类型的子图层（0 个→弹创建，1 个→自动激活，多个→弹选择）
  const handleDrawToolClick = (toolId: DrawTool) => {
    const targetType = getToolTargetSubset(toolId);

    if (!targetType) {
      if (activeSubLayer?.locked) {
        console.warn(`[DrawToolsBar] 当前子图层 "${activeSubLayer.name}" 已锁定，无法编辑`);
        return;
      }
      onToolChange(toolId);
      return;
    }

    if (!selectedLayer) {
      onToolChange(toolId);
      return;
    }

    const subsets = selectedLayer.featureSubsets || [];
    const candidates = subsets.filter((s) => s.type === targetType);

    if (candidates.length === 0) {
      setPendingDraw({ tool: toolId, type: targetType });
      setNewSubLayerName('');
      return;
    }

    if (candidates.length === 1) {
      const s = candidates[0];
      if (s.locked) {
        console.warn(`[DrawToolsBar] 子图层 "${s.name}" 已锁定，无法绘制`);
        return;
      }
      if (onActivateSubLayer) onActivateSubLayer(selectedLayer.id, s.id);
      onToolChange(toolId);
      return;
    }

    setPendingDraw({ tool: toolId, type: targetType });
    setNewSubLayerName('');
  };

  const handlePickSubLayer = (subLayerId: string) => {
    if (!pendingDraw) return;
    if (selectedLayer && onActivateSubLayer) {
      onActivateSubLayer(selectedLayer.id, subLayerId);
    }
    onToolChange(pendingDraw.tool);
    setPendingDraw(null);
  };

  const handleCreateAndDraw = () => {
    if (!pendingDraw || !selectedLayer || !onCreateSubLayer) return;
    const id = onCreateSubLayer(selectedLayer.id, pendingDraw.type, newSubLayerName);
    if (id && onActivateSubLayer) {
      onActivateSubLayer(selectedLayer.id, id);
    }
    onToolChange(pendingDraw.tool);
    setPendingDraw(null);
    setNewSubLayerName('');
  };

  const handleSelectPointStyle = (styleId: string) => {
    if (onPointStyleChange) onPointStyleChange(styleId);
    setPointPickerOpen(false);
  };

  useEffect(() => {
    if (!pointPickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPointPickerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pointPickerOpen]);

  const currentPointStyle = getPointStyle(pointDrawStyle);

  const btnClass = (enabled: boolean, active: boolean) =>
    `flex flex-col items-center justify-center min-w-[42px] px-2 py-1 rounded-lg transition-colors ${
      active
        ? 'bg-primary text-primary-foreground'
        : enabled
          ? 'bg-surface-container hover:bg-surface-container-high text-on-surface'
          : 'bg-surface-container-highest opacity-40 cursor-not-allowed text-on-surface'
    }`;

  return (
    <div
      className="draw-tools-bar absolute top-11 left-1/2 -translate-x-1/2 z-[1399] max-w-[calc(100vw-16px)] max-h-[min(70vh,560px)] overflow-y-auto rounded-xl bg-surface/95 backdrop-blur-md border border-outline-variant shadow-dialog px-3 py-2 select-none"
      data-testid="draw-tools-bar"
    >
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        {GROUPS.map((group) => (
          <div key={group.id}>
            <p className="text-[10px] leading-none mb-1 text-on-surface-variant">{group.label}</p>
            <div className="flex items-center gap-1">
              {tools
                .filter((t) => t.group === group.id)
                .map((tool) => {
                  if (group.id === 'draw') {
                    const enabled = isDrawToolEnabled(tool.id);
                    const isPointTool = tool.id === 'point';
                    if (isPointTool) {
                      return (
                        <div key={tool.id} className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              if (!enabled) return;
                              // 已激活时再次点击 → 解除绘制状态（切回选择工具）
                              if (activeTool === 'point') onToolChange('select');
                              else handleDrawToolClick('point');
                            }}
                            disabled={!enabled}
                            className={btnClass(enabled, activeTool === 'point')}
                            title={enabled ? `点绘制 - 当前样式：${currentPointStyle.name}` : '点 - 无可用图层'}
                          >
                            <ThemedIcon
                              name="point"
                              emoji={currentPointStyle.emoji}
                              size={16}
                              className="leading-none"
                            />
                            <span className="text-[9px] leading-tight mt-0.5">点</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (enabled) setPointPickerOpen(true);
                            }}
                            disabled={!enabled}
                            className="absolute bottom-0 right-0.5 px-1 text-[9px] leading-none text-on-surface-variant hover:text-on-surface"
                            title="选择点样式"
                          >
                            ▾
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                          if (!enabled) return;
                          if (activeTool === tool.id) onToolChange('select');
                          else handleDrawToolClick(tool.id);
                        }}
                        disabled={!enabled}
                        className={btnClass(enabled, activeTool === tool.id)}
                        title={enabled ? tool.label : `${tool.label} - 无可用图层`}
                      >
                        <ThemedIcon
                          name={toolIconNames[tool.id]}
                          emoji={tool.icon}
                          size={16}
                          className="leading-none"
                        />
                        <span className="text-[9px] leading-tight mt-0.5">{tool.label}</span>
                      </button>
                    );
                  }

                  const locked = activeSubLayer?.locked ?? false;
                  const enabled =
                    group.id === 'roi'
                      ? true
                      : group.id === 'edit'
                        ? isToolEnabled(tool.id) && !locked && getSubsetFeatureCount() > 0
                        : isToolEnabled(tool.id);
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => enabled && onToolChange(tool.id)}
                      disabled={!enabled}
                      className={btnClass(enabled, activeTool === tool.id)}
                      title={
                        enabled
                          ? tool.label
                          : group.id === 'edit'
                            ? locked
                              ? `${tool.label} - 子图层已锁定`
                              : getSubsetFeatureCount() === 0
                                ? `${tool.label} - 无要素可编辑`
                                : `${tool.label} - 当前子图层不可用`
                            : `${tool.label} - 当前子集不可用`
                      }
                    >
                      <ThemedIcon
                        name={toolIconNames[tool.id]}
                        emoji={tool.icon}
                        size={16}
                        className="leading-none"
                      />
                      <span className="text-[9px] leading-tight mt-0.5">{tool.label}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        ))}
        {/* 线/面绘制的无右键完成入口（平板长按地图等价） */}
        {(activeTool === 'line' || activeTool === 'polygon') && onCompleteShape && (
          <div className="flex items-center pb-1 pl-3 border-l border-outline-variant shrink-0">
            <button
              type="button"
              onClick={onCompleteShape}
              className="rounded bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90"
              title="完成当前线/面（至少已有 2 个顶点）；也可在地图上长按"
              data-testid="finish-active-shape"
            >
              ✓ 完成图形
            </button>
          </div>
        )}
        {/* 当前子图层状态（有激活子图层时显示） */}
        {selectedLayer && activeSubLayer && (
          <div className="flex items-center gap-1 pb-1 pl-3 border-l border-outline-variant text-[10px] text-on-surface-variant">
            <ThemedIcon
              name={subsetIconNames[activeSubLayer.type]}
              emoji={subsetIcons[activeSubLayer.type]}
              size={11}
            />
            <span className="max-w-[120px] truncate" title={activeSubLayer.name}>
              {activeSubLayer.name}
            </span>
            <span>({getSubsetFeatureCount()})</span>
            {activeSubLayer.locked && <ThemedIcon name="lock" emoji="🔒" size={12} className="text-error" />}
          </div>
        )}
      </div>

      {/* 点样式库选择弹窗 */}
      {pointPickerOpen &&
        createPortal(
          <div
            className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
            style={{ zIndex: Z.MODAL }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setPointPickerOpen(false);
            }}
          >
            <div
              ref={pickerPanelRef}
              className="w-[360px] max-h-[70vh] overflow-y-auto bg-surface border border-outline-variant rounded-lg shadow-dialog"
            >
              <div className="sticky top-0 bg-surface px-3 py-2 border-b border-outline-variant flex items-center justify-between">
                <span className="text-xs font-semibold text-on-surface">选择点的样式</span>
                <button
                  onClick={() => setPointPickerOpen(false)}
                  className="text-on-surface-variant hover:text-on-surface text-xs"
                  title="关闭"
                >
                  <ThemedIcon name="close" emoji="✕" size={13} />
                </button>
              </div>
              <div className="p-2 space-y-2">
                {POINT_STYLE_GROUPS.map((group) => (
                  <div key={group.category}>
                    <p className="text-[10px] text-on-surface-variant mb-1 px-0.5">{group.category}</p>
                    <div className="grid grid-cols-5 gap-1">
                      {group.styles.map((style) => {
                        const selected = style.id === currentPointStyle.id;
                        return (
                          <button
                            key={style.id}
                            onClick={() => handleSelectPointStyle(style.id)}
                            className={`flex flex-col items-center gap-0.5 p-1.5 rounded transition-colors ${
                              selected ? 'bg-primary-container' : 'hover:bg-surface-container'
                            }`}
                            title={style.name}
                          >
                            <span
                              className={`poi-badge ${selected ? 'ring-2 ring-primary' : ''}`}
                              style={{ borderColor: style.color }}
                            >
                              <span className="text-[13px] leading-none">{style.emoji}</span>
                            </span>
                            <span
                              className={`text-[9px] leading-tight text-center ${selected ? 'text-primary' : 'text-on-surface-variant'}`}
                            >
                              {style.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 绘制前置：子图层创建/选择弹窗 */}
      {pendingDraw &&
        createPortal(
          <div
            className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
            style={{ zIndex: Z.MODAL }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingDraw(null);
            }}
          >
            <div
              className="bg-surface border border-outline-variant p-4 rounded-lg w-80 shadow-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold mb-1 text-on-surface">{subsetNames[pendingDraw.type]}子图层</h3>
              <p className="text-xs text-on-surface-variant mb-3">
                绘制{subsetNames[pendingDraw.type]}前需要先选择或创建一个{subsetNames[pendingDraw.type]}子图层
              </p>

              {(() => {
                const candidates = (selectedLayer?.featureSubsets || []).filter((s) => s.type === pendingDraw.type);
                if (candidates.length === 0) {
                  return (
                    <div className="text-xs text-on-surface-variant bg-surface-container rounded p-2 mb-3 text-center">
                      当前图层还没有{subsetNames[pendingDraw.type]}子图层，请在下方创建
                    </div>
                  );
                }
                return (
                  <div className="space-y-1 mb-3 max-h-40 overflow-y-auto">
                    {candidates.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => handlePickSubLayer(s.id)}
                        disabled={s.locked}
                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left transition-colors ${
                          s.locked
                            ? 'bg-surface-container-high opacity-50 cursor-not-allowed'
                            : activeSubLayer?.id === s.id
                              ? 'bg-primary-container hover:bg-primary-container ring-1 ring-primary'
                              : 'bg-surface-container hover:bg-surface-container-high'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <ThemedIcon name={subsetIconNames[s.type]} emoji={subsetIcons[s.type]} size={11} />
                          <span className="text-xs text-on-surface truncate">{s.name}</span>
                          {activeSubLayer?.id === s.id && <span className="text-[10px] text-primary">当前</span>}
                        </span>
                        <span className="text-xs text-on-surface-variant shrink-0 ml-2">
                          {s.locked
                            ? <ThemedIcon name="lock" emoji="🔒" size={12} />
                            : `${s.features.length} 要素`}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })()}

              <div className="border-t border-outline-variant pt-3">
                <p className="text-xs text-on-surface-variant mb-1.5">新建{subsetNames[pendingDraw.type]}子图层：</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSubLayerName}
                    onChange={(e) => setNewSubLayerName(e.target.value)}
                    placeholder={`输入名称（默认：${SUBSET_TYPE_NAMES[pendingDraw.type]}）`}
                    className="flex-1 px-2 py-1.5 bg-surface-container border border-outline-variant rounded text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateAndDraw();
                      if (e.key === 'Escape') setPendingDraw(null);
                    }}
                  />
                  <button
                    onClick={handleCreateAndDraw}
                    className="px-3 py-1.5 bg-primary hover:bg-primary/90 rounded text-xs text-primary-foreground transition-colors"
                  >
                    创建并绘制
                  </button>
                </div>
              </div>

              <button
                onClick={() => setPendingDraw(null)}
                className="w-full mt-3 py-1.5 bg-surface-container hover:bg-surface-container-high border border-outline-variant rounded text-xs text-on-surface-variant transition-colors"
              >
                取消
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
