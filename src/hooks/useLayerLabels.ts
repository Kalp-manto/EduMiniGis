/**
 * 图层标注的增删改与自动标注配置（从 App.tsx 剥离的独立状态闭包）。
 * 依赖 store 的 layers / updateLayer / currentProjectId，行为与原实现一致。
 */
import { useCallback } from 'react';
import type { AppStore } from './useAppStore';
import type { Layer, LayerLabel, LayerLabelConfig } from '../types';
import { savePersistedLabels, savePersistedLabelConfig } from '../utils/labelStore';
import { diagnosisBus } from '../utils/diagnosisEventBus';

export type LayerLabelStore = Pick<AppStore, 'layers' | 'updateLayer' | 'currentProjectId'>;

export function useLayerLabels(store: LayerLabelStore) {
  const handleAddLabel = useCallback(
    (layerId: string, label: LayerLabel) => {
      const layer = store.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const next = [...(layer.labels ?? []), label];
      store.updateLayer(layerId, { labels: next });
      savePersistedLabels(layer, next);
      diagnosisBus.emit({
        projectId: store.currentProjectId || 'project-1',
        action: label.source === 'auto' ? 'LAYER_LABEL_AUTO' : 'LAYER_LABEL_ADD',
        target: `layer_${layerId}`,
        parameters: {
          layerId,
          layerName: layer.name,
          labelId: label.id,
          text: label.text,
          targetKind: /等高线/.test(layer.name) ? 'contour' : 'vector',
          source: label.source,
        },
        metadata: { source: 'user' },
      });
    },
    [store.layers, store.updateLayer, store.currentProjectId],
  );

  const handleUpdateLabel = useCallback(
    (layerId: string, labelId: string, patch: Partial<LayerLabel>) => {
      const layer = store.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const next = (layer.labels ?? []).map((l) => (l.id === labelId ? { ...l, ...patch } : l));
      store.updateLayer(layerId, { labels: next });
      savePersistedLabels(layer, next);
      diagnosisBus.emit({
        projectId: store.currentProjectId || 'project-1',
        action: 'LAYER_LABEL_EDIT',
        target: `layer_${layerId}`,
        parameters: { layerId, layerName: layer.name, labelId, changed: Object.keys(patch).join(',') },
        metadata: { source: 'user' },
      });
    },
    [store.layers, store.updateLayer, store.currentProjectId],
  );

  const handleRemoveLabel = useCallback(
    (layerId: string, labelId: string) => {
      const layer = store.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const next = (layer.labels ?? []).filter((l) => l.id !== labelId);
      store.updateLayer(layerId, { labels: next });
      savePersistedLabels(layer, next);
      diagnosisBus.emit({
        projectId: store.currentProjectId || 'project-1',
        action: 'LAYER_LABEL_REMOVE',
        target: `layer_${layerId}`,
        parameters: { layerId, layerName: layer.name, labelId },
        metadata: { source: 'user' },
      });
    },
    [store.layers, store.updateLayer, store.currentProjectId],
  );

  // 更新图层级「标注符号」配置：实时驱动地图上的字段自动标注
  const handleLabelConfigChange = useCallback(
    (layerId: string, config: LayerLabelConfig) => {
      const layer = store.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const patch: Partial<Layer> = { labelConfig: config };
      // 启用配置后清除旧版一次性生成的自动标注，避免与新标注重叠
      if (config.enabled) {
        const current = layer.labels ?? [];
        const kept = current.filter((l) => l.source !== 'auto');
        if (kept.length !== current.length) {
          patch.labels = kept;
          savePersistedLabels(layer, kept);
        }
      }
      store.updateLayer(layerId, patch);
      savePersistedLabelConfig(layer, config);
      const prev = layer.labelConfig;
      if (
        !prev ||
        prev.enabled !== config.enabled ||
        prev.field !== config.field ||
        prev.template !== config.template ||
        prev.placement !== config.placement
      ) {
        diagnosisBus.emit({
          projectId: store.currentProjectId || 'project-1',
          action: 'LAYER_LABEL_AUTO',
          target: `layer_${layerId}`,
          parameters: {
            layerId,
            layerName: layer.name,
            field: config.field,
            template: config.template,
            placement: config.placement,
            enabled: config.enabled,
            targetKind: /等高线/.test(layer.name) ? 'contour' : 'vector',
          },
          metadata: { source: 'user' },
        });
      }
    },
    [store.layers, store.updateLayer, store.currentProjectId],
  );

  return { handleAddLabel, handleUpdateLabel, handleRemoveLabel, handleLabelConfigChange };
}
