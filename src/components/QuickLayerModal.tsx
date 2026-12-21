/**
 * QuickLayerModal - 绘制前置的快捷建图层窗口
 *
 * 点击顶栏「绘制」时若当前地图还没有可绘制要素的矢量图层，先弹出此窗：
 * 可新建图层（矢量/栅格 + 名称）与要素子图层（点/线/面 + 名称），
 * 也可直接选中已有矢量图层与其已有子图层（默认选中）。确认后直接进入绘制。
 */
import { useEffect, useMemo, useState } from 'react';
import { ThemedIcon, type FlatIconName } from '../ui/FlatIcon';
import { createPortal } from 'react-dom';
import type { MapProject, Layer, SubsetType } from '../types';
import { Z } from '../utils/zLayers';

interface QuickLayerModalProps {
  open: boolean;
  projects: MapProject[];
  currentProjectId: string | null;
  layers: Layer[];
  selectedLayerId: string | null;
  onClose: () => void;
  onCreateProject: (name: string) => MapProject;
  onAddLayer: (name: string, type?: 'vector' | 'raster') => Layer;
  onCreateSubLayer: (layerId: string, type: SubsetType, name?: string) => string;
  onActivateSubLayer: (layerId: string, subLayerId: string) => void;
  onSelectLayer: (layerId: string | null) => void;
  /** 建成/选中后回调；sub 类型用于立即切到对应绘制工具，栅格图层为 undefined */
  onReady: (subsetType?: SubsetType) => void;
}

const SUBSET_OPTIONS: { id: SubsetType; label: string; icon: string }[] = [
  { id: 'point', label: '点要素', icon: '●' },
  { id: 'line', label: '线要素', icon: '╱' },
  { id: 'polygon', label: '面要素', icon: '⬡' },
];

/** 扁平皮肤的子图层类型图标（无 emoji / 几何字符） */
const SUBSET_ICON_NAMES: Record<SubsetType, FlatIconName> = {
  point: 'point',
  line: 'line',
  polygon: 'polygon',
};

export default function QuickLayerModal({
  open,
  projects,
  currentProjectId,
  layers,
  selectedLayerId,
  onClose,
  onCreateProject,
  onAddLayer,
  onCreateSubLayer,
  onActivateSubLayer,
  onSelectLayer,
  onReady,
}: QuickLayerModalProps) {
  const vectorLayers = useMemo(
    () => layers.filter((l) => l.type === 'vector' && (l.crs ?? 'EPSG:4326') === 'EPSG:4326'),
    [layers]
  );
  const currentProjectName = projects.find((p) => p.id === currentProjectId)?.name ?? '';

  const [projectName, setProjectName] = useState('');
  const [layerMode, setLayerMode] = useState<'existing' | 'new'>('new');
  const [targetLayerId, setTargetLayerId] = useState('');
  const [newLayerName, setNewLayerName] = useState('');
  const [newLayerType, setNewLayerType] = useState<'vector' | 'raster'>('vector');
  const [subsetType, setSubsetType] = useState<SubsetType>('polygon');
  const [targetSubsetId, setTargetSubsetId] = useState('');
  const [newSubsetName, setNewSubsetName] = useState('');

  // 打开时初始化：优先沿用当前选中的矢量图层，否则落在第一个已有图层 / 新建
  useEffect(() => {
    if (!open) return;
    const selected = vectorLayers.find((l) => l.id === selectedLayerId);
    setProjectName('');
    setNewLayerType('vector');
    setNewLayerName(`图层${layers.length + 1}`);
    setNewSubsetName('');
    if (selected) {
      setLayerMode('existing');
      setTargetLayerId(selected.id);
    } else if (vectorLayers.length > 0) {
      setLayerMode('existing');
      setTargetLayerId(vectorLayers[0].id);
    } else {
      setLayerMode('new');
      setTargetLayerId('');
    }
    setSubsetType('polygon');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetLayer = vectorLayers.find((l) => l.id === targetLayerId) ?? null;
  const candidates = useMemo(
    () => (layerMode === 'existing' ? targetLayer?.featureSubsets?.filter((s) => s.type === subsetType) ?? [] : []),
    [layerMode, targetLayer, subsetType],
  );

  // 同类子图层变化时默认选中第一个；没有则落到新建
  const firstCandidateId = candidates[0]?.id ?? '';
  useEffect(() => {
    setTargetSubsetId(firstCandidateId);
  }, [targetLayerId, subsetType, layerMode, firstCandidateId]);

  const isNewLayer = layerMode === 'new';
  const effectiveType = isNewLayer ? newLayerType : 'vector';
  const showSubsetFields = effectiveType === 'vector';

  const canConfirm = isNewLayer || targetLayerId !== '';

  const handleConfirm = () => {
    if (!canConfirm) return;
    // 没有任何地图项目时先建一个，保证后续图层有归属
    if (!currentProjectId && projects.length === 0) {
      onCreateProject(projectName.trim() || '新地图');
    }

    if (isNewLayer) {
      const layer = onAddLayer(newLayerName.trim() || '新图层', newLayerType);
      onSelectLayer(layer.id);
      if (newLayerType === 'raster') {
        onReady(undefined);
        onClose();
        return;
      }
      const subsetId = onCreateSubLayer(layer.id, subsetType, newSubsetName.trim() || undefined);
      if (subsetId) onActivateSubLayer(layer.id, subsetId);
      onReady(subsetType);
      onClose();
      return;
    }

    onSelectLayer(targetLayerId);
    let subsetId = targetSubsetId;
    if (!subsetId) {
      subsetId = onCreateSubLayer(targetLayerId, subsetType, newSubsetName.trim() || undefined);
    }
    if (subsetId) onActivateSubLayer(targetLayerId, subsetId);
    onReady(subsetType);
    onClose();
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-[420px] max-h-[86vh] overflow-y-auto bg-surface border border-outline-variant rounded-xl shadow-dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter') handleConfirm();
        }}
      >
        <div className="px-4 py-3 border-b border-outline-variant">
          <h3 className="text-sm font-semibold text-on-surface">先建立图层，再开始绘制</h3>
          <p className="text-xs text-on-surface-variant mt-1">
            当前地图还没有可绘制要素的矢量图层。请选择已有图层，或新建图层与要素子图层。
          </p>
        </div>

        <div className="px-4 py-3 space-y-3">
          {/* 地图归属 */}
          <div>
            <p className="text-[11px] text-on-surface-variant mb-1">地图</p>
            {projects.length === 0 || !currentProjectId ? (
              <input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="地图名称（默认：新地图）"
                className="w-full px-2 py-1.5 bg-surface-container border border-outline-variant rounded text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                autoFocus
              />
            ) : (
              <div className="px-2 py-1.5 bg-surface-container rounded text-xs text-on-surface">
                当前地图：{currentProjectName}
              </div>
            )}
          </div>

          {/* 图层 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[11px] text-on-surface-variant">图层</p>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setLayerMode('existing')}
                  disabled={vectorLayers.length === 0}
                  className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                    layerMode === 'existing'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container disabled:opacity-40'
                  }`}
                >
                  使用已有图层
                </button>
                <button
                  type="button"
                  onClick={() => setLayerMode('new')}
                  className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                    layerMode === 'new'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container'
                  }`}
                >
                  新建图层
                </button>
              </div>
            </div>

            {isNewLayer ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  {(['vector', 'raster'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setNewLayerType(t)}
                      className={`flex-1 px-2 py-1 rounded text-xs border transition-colors ${
                        newLayerType === t
                          ? 'bg-primary-container text-on-surface border-primary'
                          : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container'
                      }`}
                    >
                      {t === 'vector' ? '矢量图层' : '栅格图层'}
                    </button>
                  ))}
                </div>
                <input
                  value={newLayerName}
                  onChange={(e) => setNewLayerName(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  placeholder="图层名称"
                  className="w-full px-2 py-1.5 bg-surface-container border border-outline-variant rounded text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            ) : (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {vectorLayers.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setTargetLayerId(l.id)}
                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left transition-colors ${
                      targetLayerId === l.id
                        ? 'bg-primary-container ring-1 ring-primary'
                        : 'bg-surface-container hover:bg-surface-container-high'
                    }`}
                  >
                    <span className="text-xs text-on-surface truncate flex items-center gap-1">
                      <ThemedIcon name="folder" emoji="🗂" size={12} />
                      {l.name}
                    </span>
                    <span className="text-[10px] text-on-surface-variant shrink-0 ml-2">
                      {l.featureSubsets?.length ?? 0} 子图层
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 要素子图层 */}
          {showSubsetFields ? (
            <div>
              <p className="text-[11px] text-on-surface-variant mb-1">要素子图层</p>
              <div className="flex gap-1 mb-2">
                {SUBSET_OPTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSubsetType(s.id)}
                    className={`flex-1 px-2 py-1 rounded text-xs border transition-colors ${
                      subsetType === s.id
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container'
                    }`}
                  >
                    <ThemedIcon name={SUBSET_ICON_NAMES[s.id]} emoji={s.icon} size={12} className="mr-1" />
                    {s.label}
                  </button>
                ))}
              </div>

              {candidates.length > 0 && (
                <div className="space-y-1 mb-2 max-h-32 overflow-y-auto">
                  {candidates.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setTargetSubsetId(s.id)}
                      className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-left transition-colors ${
                        targetSubsetId === s.id
                          ? 'bg-primary-container ring-1 ring-primary'
                          : 'bg-surface-container hover:bg-surface-container-high'
                      }`}
                    >
                      <span className="text-xs text-on-surface truncate">▸ {s.name}</span>
                      <span className="text-[10px] text-on-surface-variant shrink-0 ml-2">
                        {s.features.length} 要素
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <input
                value={newSubsetName}
                onChange={(e) => setNewSubsetName(e.target.value)}
                onFocus={() => setTargetSubsetId('')}
                placeholder={`新建${SUBSET_OPTIONS.find((s) => s.id === subsetType)?.label}子图层名称（可留空）`}
                className="w-full px-2 py-1.5 bg-surface-container border border-outline-variant rounded text-xs text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {targetSubsetId === '' && (
                <p className="text-[10px] text-on-surface-variant mt-1">将新建该类型的要素子图层</p>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-warning bg-surface-container rounded p-2">
              栅格图层不支持绘制要素，确认后仅创建图层。
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-outline-variant flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-surface-container hover:bg-surface-container-high border border-outline-variant rounded text-xs text-on-surface-variant transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="px-3 py-1.5 bg-primary hover:bg-primary/90 rounded text-xs text-primary-foreground transition-colors disabled:opacity-40"
          >
            建立并开始绘制
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
