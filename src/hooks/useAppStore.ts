import { create } from 'zustand';
import type { Feature } from 'geojson';
import type { MapProject, Layer, DrawTool, Symbol, Symbology, SymbolStyleOverride, FeatureSubset, SubsetType, FeatureProperties, RoiSpec } from '../types';
import { initializeFeatureSubsets, getSubsetTypeFromGeometry, createSubLayer as makeSubLayer, defaultFillSymbol, defaultMarkerSymbol } from '../types';
import { createPoiFeature, normalizeRoiSpec, roiDerivedFeature, roiFingerprint, type PoiInput } from '../utils/roi';
import { diagnosisBus } from '../utils/diagnosisEventBus';

export interface AppStore {
  // 项目管理
  projects: MapProject[];
  currentProjectId: string | null;

  // 便捷访问（从当前项目）
  layers: Layer[];
  activeTool: DrawTool;
  selectedFeature: Feature | null;
  selectedLayerId: string | null;
  mapCenter: [number, number];
  mapZoom: number;
  /** 当前点绘制样式（点样式库 id，默认 'default' 普通点） */
  pointDrawStyle: string;
  setPointDrawStyle: (styleId: string) => void;

  // 子图层管理
  activeSubLayerId: string | null;
  expandedLayerId: string | null; // 当前展开的图层ID

  // 项目操作
  createProject: (name: string, description?: string) => MapProject;
  deleteProject: (projectId: string) => void;
  renameProject: (projectId: string, name: string) => void;
  switchProject: (projectId: string) => void;
  /** 打开工程文件：整体替换工作区（项目、当前项目、视图），清空选择态 */
  loadWorkspace: (payload: {
    projects: MapProject[];
    currentProjectId: string | null;
    view?: { center: [number, number]; zoom: number } | null;
  }) => void;

  // 图层操作
  addLayer: (layer: Layer) => void;
  removeLayer: (id: string) => void;
  updateLayer: (id: string, updates: Partial<Layer>) => void;
  toggleLayerVisibility: (id: string) => void;
  reorderLayer: (id: string, dir: -1 | 1) => void;
  setActiveTool: (tool: DrawTool) => void;
  setSelectedFeature: (feature: Feature | null) => void;
  addFeaturesToLayer: (layerId: string, features: Feature[]) => void;
  updateFeature: (layerId: string, featureId: string, feature: Feature) => void;
  updateFeatureSymbol: (layerId: string, featureId: string, symbol: Symbol) => void;
  deleteFeature: (layerId: string, featureId: string) => void;
  setSelectedLayerId: (id: string | null) => void;

  // ROI / POI 操作
  createRoiLayer: (spec: RoiSpec, name?: string) => Layer;
  updateRoiShape: (layerId: string, patch: Partial<RoiSpec>) => void;
  createPoiLayer: (name?: string) => Layer;
  addPoi: (layerId: string, input: PoiInput) => string | null;
  updatePoi: (layerId: string, featureId: string, patch: Partial<PoiInput>) => void;
  removePoi: (layerId: string, featureId: string) => void;

  // 子图层操作
  setActiveSubLayerId: (subLayerId: string | null) => void;
  setExpandedLayerId: (layerId: string | null) => void;
  createSubLayer: (layerId: string, type: SubsetType, name?: string) => string;
  deleteSubLayer: (layerId: string, subLayerId: string) => void;
  renameSubLayer: (layerId: string, subLayerId: string, name: string) => void;
  toggleSubsetVisibility: (layerId: string, subLayerId: string) => void;
  toggleSubsetLock: (layerId: string, subLayerId: string) => void;
  reorderSubsetDrawingOrder: (layerId: string, draggedSubLayerId: string, targetIndex: number) => void;
  activateSubLayerAndSwitchTool: (layerId: string, subLayerId: string) => void;
  updateSubLayerSymbol: (layerId: string, subLayerId: string, symbol: Symbol | undefined) => void;
  updateSubLayerSymbology: (layerId: string, subLayerId: string, symbology: Symbology | undefined) => void;
  updateSubLayerStyleOverride: (
    layerId: string,
    subLayerId: string,
    styleOverride: SymbolStyleOverride | undefined,
  ) => void;

  // 地图视图
  setMapView: (center: [number, number], zoom: number) => void;

  // 快捷操作
  addNewLayer: (name: string, type?: 'vector' | 'raster') => Layer;
}

// 创建默认项目
function createDefaultProject(): MapProject {
  return {
    id: `project-${Date.now()}`,
    name: '新地图',
    description: '空白地图',
    layers: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

// commit 额外需一并 set 的状态集合
type CommitExtra = Partial<
  Pick<
    AppStore,
    'selectedLayerId' | 'activeSubLayerId' | 'selectedFeature' | 'activeTool' | 'expandedLayerId'
  >
>;

const initialProject = createDefaultProject();

/**
 * 全局 Zustand Store。
 *
 * 与旧的 useState 实现相比，此处 actions 均通过 `set`/`get` 实现，函数引用稳定，
 * 消费方（App.tsx）不再依赖 `useCallback([store])`，从而消除因闭包引用每渲染失效导致的
 * 绘制控件重建、图层门禁失效等问题。
 *
 * 注意：`layers` 由 `currentProject.layers` 派生，这里作为冗余 state 显式维护，
 * 所有会改变当前项目图层的操作必须同步更新 `layers`（内部 `commit` 统一处理）。
 */
export const useAppStore = create<AppStore>()((set, get) => {
  /**
   * 对当前项目应用一次不可变更新，并同步派生 `layers`。
   * 若额外需要修改选择态等状态，通过 `extra` 一次性并入（保证原子性）。
   */
  const commit = (mutate: (project: MapProject) => MapProject, extra?: CommitExtra) => {
    const { projects, currentProjectId } = get();
    if (!currentProjectId) {
      if (extra) set(extra);
      return;
    }
    const newProjects = projects.map((p) => (p.id === currentProjectId ? mutate(p) : p));
    set({
      projects: newProjects,
      layers: newProjects.find((p) => p.id === currentProjectId)?.layers || [],
      ...extra,
    });
  };

  return {
    // ============ 项目管理（状态） ============
    projects: [initialProject],
    currentProjectId: initialProject.id,

    // ============ 便捷访问（状态） ============
    layers: initialProject.layers,
    activeTool: 'select',
    selectedFeature: null,
    selectedLayerId: null,
    mapCenter: [35.1019, 110.7422],
    mapZoom: 4,
    pointDrawStyle: 'default',

    // ============ 子图层状态 ============
    activeSubLayerId: null,
    expandedLayerId: null,

    // ============ 项目操作 ============
    createProject: (name, description) => {
      const newProject: MapProject = {
        id: `project-${Date.now()}`,
        name,
        description,
        layers: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set((state) => ({
        projects: [...state.projects, newProject],
        currentProjectId: newProject.id,
        layers: newProject.layers,
      }));
      diagnosisBus.emit({
        projectId: newProject.id,
        action: 'PROJECT_CREATE',
        target: `project_${newProject.id}`,
        parameters: { projectCount: get().projects.length },
        metadata: { source: 'user' },
      });
      return newProject;
    },

    deleteProject: (projectId) => {
      const { projects, currentProjectId } = get();
      let filtered = projects.filter((p) => p.id !== projectId);
      let nextCurrentId = currentProjectId;
      const isDeletingCurrent = currentProjectId === projectId;

      if (filtered.length === 0) {
        const newProject = createDefaultProject();
        filtered = [newProject];
        nextCurrentId = newProject.id;
      } else if (isDeletingCurrent) {
        nextCurrentId = filtered[0].id;
      }

      set({
        projects: filtered,
        currentProjectId: nextCurrentId,
        layers: filtered.find((p) => p.id === nextCurrentId)?.layers || [],
        // 删除当前项目时，清空可能悬挂到已删项目上的选择状态
        ...(isDeletingCurrent
          ? { selectedLayerId: null, selectedFeature: null, activeSubLayerId: null }
          : {}),
      });
    },

    renameProject: (projectId, name) => {
      set((state) => ({
        projects: state.projects.map((p) =>
          p.id === projectId ? { ...p, name, updatedAt: Date.now() } : p,
        ),
      }));
    },

    switchProject: (projectId) => {
      const exists = get().projects.some((p) => p.id === projectId);
      set((state) => ({
        currentProjectId: projectId,
        layers: state.projects.find((p) => p.id === projectId)?.layers || [],
        selectedLayerId: null,
        selectedFeature: null,
      }));
      if (!exists) return;
      diagnosisBus.emit({
        projectId,
        action: 'PROJECT_SWITCH',
        target: `project_${projectId}`,
        parameters: {},
        metadata: { source: 'user' },
      });
    },

    loadWorkspace: (payload) => {
      const { projects } = payload;
      if (!projects || projects.length === 0) return;
      const currentProjectId =
        payload.currentProjectId && projects.some((p) => p.id === payload.currentProjectId)
          ? payload.currentProjectId
          : projects[0].id;
      set({
        projects,
        currentProjectId,
        layers: projects.find((p) => p.id === currentProjectId)?.layers || [],
        selectedLayerId: null,
        selectedFeature: null,
        activeSubLayerId: null,
        expandedLayerId: null,
        ...(payload.view
          ? { mapCenter: payload.view.center, mapZoom: payload.view.zoom }
          : {}),
      });
    },

    // ============ 图层操作 ============
    addLayer: (layer) => {
      commit((p) => ({ ...p, layers: [...p.layers, layer], updatedAt: Date.now() }));
      // 行为埋点：只发事件，不改变任何图层数据
      diagnosisBus.emit({
        projectId: get().currentProjectId || 'project-1',
        action: 'LAYER_ADD',
        target: `layer_${layer.id}`,
        parameters: { layerType: layer.type, featureCount: layer.features?.length ?? 0 },
        metadata: { source: 'user' },
      });
    },

    removeLayer: (id) => {
      const { selectedLayerId } = get();
      commit(
        (p) => ({ ...p, layers: p.layers.filter((l) => l.id !== id), updatedAt: Date.now() }),
        selectedLayerId === id ? { selectedLayerId: null } : undefined,
      );
      diagnosisBus.emit({
        projectId: get().currentProjectId || 'project-1',
        action: 'LAYER_REMOVE',
        target: `layer_${id}`,
        parameters: {},
        metadata: { source: 'user' },
      });
    },

    updateLayer: (id, updates) => {
      commit((p) => ({
        ...p,
        layers: p.layers.map((l) => (l.id === id ? { ...l, ...updates } : l)),
        updatedAt: Date.now(),
      }));
    },

    toggleLayerVisibility: (id) => {
      commit((p) => ({
        ...p,
        layers: p.layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)),
        updatedAt: Date.now(),
      }));
      const layer = get().layers.find((l) => l.id === id);
      diagnosisBus.emit({
        projectId: get().currentProjectId || 'project-1',
        action: 'LAYER_TOGGLE_VISIBILITY',
        target: `layer_${id}`,
        parameters: { visible: layer?.visible ?? null },
        metadata: { source: 'user' },
      });
    },

    reorderLayer: (id, dir) => {
      commit((p) => {
        const list = p.layers.slice();
        const idx = list.findIndex((l) => l.id === id);
        if (idx < 0) return p;
        const newIdx = idx + dir;
        if (newIdx < 0 || newIdx >= list.length) return p;
        // 顶层 = 数组末尾（绘制在最上层）。向上移动 → 向数组末尾靠近
        const [item] = list.splice(idx, 1);
        list.splice(newIdx, 0, item);
        return { ...p, layers: list, updatedAt: Date.now() };
      });
      diagnosisBus.emit({
        projectId: get().currentProjectId || 'project-1',
        action: 'LAYER_REORDER',
        target: `layer_${id}`,
        parameters: { dir },
        metadata: { source: 'user' },
      });
    },

    setActiveTool: (tool) => set({ activeTool: tool }),
    setSelectedFeature: (feature) => set({ selectedFeature: feature }),
    setSelectedLayerId: (id) => set({ selectedLayerId: id }),
    setPointDrawStyle: (styleId) => set({ pointDrawStyle: styleId }),

    addFeaturesToLayer: (layerId, features) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) => {
            if (l.id !== layerId) return l;

            // 要素归属子图层：优先用 feature.properties.subLayerId，
            // 否则按几何类型归入第一个同类型子图层，再无则自动创建默认子图层
            const subsets: FeatureSubset[] = l.featureSubsets
              ? [...l.featureSubsets]
              : initializeFeatureSubsets(l.features);

            const assignedFeatures = features.map((origFeature) => {
              // 不可变：克隆 feature 与其 properties，避免修改调用方持有的对象
              const feature: Feature = {
                ...origFeature,
                properties: { ...(origFeature.properties || {}) },
              };
              const props = feature.properties as FeatureProperties;
              if (!props.id) {
                props.id = `feature-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
              }
              const fid = props.id!;
              const fType = getSubsetTypeFromGeometry(feature.geometry);
              const wantedId = props.subLayerId;
              let targetIndex = wantedId ? subsets.findIndex((s) => s.id === wantedId) : -1;

              if (targetIndex === -1) {
                targetIndex = subsets.findIndex((s) => s.type === fType);
                if (targetIndex >= 0) {
                  props.subLayerId = subsets[targetIndex].id;
                } else {
                  // 自动创建该类型的默认子图层
                  const newSub = makeSubLayer(fType);
                  props.subLayerId = newSub.id;
                  subsets.push(newSub);
                  targetIndex = subsets.length - 1;
                }
              }

              // 不可变更新目标子图层（不原地 mutate 旧 subset 对象）
              const target = subsets[targetIndex];
              subsets[targetIndex] = { ...target, features: [...target.features, fid] };
              return feature;
            });

            return {
              ...l,
              features: [...l.features, ...assignedFeatures],
              featureSubsets: subsets,
            };
          }),
          updatedAt: Date.now(),
        };
      });
    },

    updateFeature: (layerId, featureId, feature) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  features: l.features.map((f) =>
                    (f.properties?.id as string) === featureId ? feature : f,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    updateFeatureSymbol: (layerId, featureId, symbol) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  features: l.features.map((f) =>
                    (f.properties?.id as string) === featureId
                      ? { ...f, properties: { ...f.properties, symbolOverride: symbol } }
                      : f,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    deleteFeature: (layerId, featureId) => {
      const layerExists = get().layers.some((l) => l.id === layerId);
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  features: l.features.filter((f) => (f.properties?.id as string) !== featureId),
                  // H4 修复：同步清理子图层成员，避免悬挂 id 与选中残留
                  featureSubsets: l.featureSubsets?.map((s) => ({
                    ...s,
                    features: s.features.filter((id) => id !== featureId),
                    selectedFeatureIds: (s.selectedFeatureIds || []).filter((id) => id !== featureId),
                  })),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
      if (!layerExists) return;
      diagnosisBus.emit({
        projectId: get().currentProjectId || 'project-1',
        action: 'FEATURE_DELETE',
        target: `feature_${featureId}`,
        parameters: { layerId },
        metadata: { source: 'user' },
      });
    },

    // ============ ROI / POI 操作 ============
    createRoiLayer: (spec, name) => {
      const normalized = normalizeRoiSpec(spec);
      const layerId = `roi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const seq = get().layers.filter((l) => l.role === 'roi').length + 1;
      const layerName = name?.trim() || `ROI 区域 ${seq}`;
      const layer: Layer = {
        id: layerId,
        name: layerName,
        type: 'vector',
        role: 'roi',
        roi: normalized,
        visible: true,
        opacity: 1,
        features: [roiDerivedFeature(layerId, normalized, layerName)],
        symbol: { ...defaultFillSymbol, fillColor: '#f59e0b', outlineColor: '#b45309', fillOpacity: 1 },
      };
      get().addLayer(layer);
      return layer;
    },

    updateRoiShape: (layerId, patch) => {
      commit((p) => ({
        ...p,
        layers: p.layers.map((l) => {
          if (l.id !== layerId || l.role !== 'roi' || !l.roi) return l;
          const next = normalizeRoiSpec({
            ...l.roi,
            ...patch,
            version: 1,
            kind: patch.kind ?? l.roi.kind,
            center: (patch.center ?? l.roi.center) as [number, number],
          });
          // 指纹未变则不重建几何，避免地图 ↔ 面板来回同步抖动
          if (roiFingerprint(l.roi) === roiFingerprint(next)) return l;
          return { ...l, roi: next, features: [roiDerivedFeature(l.id, next, l.name)] };
        }),
        updatedAt: Date.now(),
      }));
    },

    createPoiLayer: (name) => {
      const layerId = `poi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const seq = get().layers.filter((l) => l.role === 'poi').length + 1;
      const layer: Layer = {
        id: layerId,
        name: name?.trim() || `兴趣点 ${seq}`,
        type: 'vector',
        role: 'poi',
        poiConfig: {},
        visible: true,
        opacity: 1,
        features: [],
        symbol: { ...defaultMarkerSymbol, color: '#ef4444', outlineColor: '#ffffff' },
      };
      get().addLayer(layer);
      return layer;
    },

    addPoi: (layerId, input) => {
      const layer = get().layers.find((l) => l.id === layerId);
      if (!layer || layer.role !== 'poi') return null;
      const feature = createPoiFeature(layerId, input);
      get().addFeaturesToLayer(layerId, [feature]);
      return (feature.properties?.id as string) || null;
    },

    updatePoi: (layerId, featureId, patch) => {
      commit((p) => ({
        ...p,
        layers: p.layers.map((l) => {
          if (l.id !== layerId || l.role !== 'poi') return l;
          return {
            ...l,
            features: l.features.map((f) => {
              const props = (f.properties || {}) as FeatureProperties;
              if (props.id !== featureId || f.geometry.type !== 'Point') return f;
              const coords = f.geometry.coordinates;
              const nextLng = typeof patch.lng === 'number' ? patch.lng : coords[0];
              const nextLat = typeof patch.lat === 'number' ? patch.lat : coords[1];
              return {
                ...f,
                geometry: { type: 'Point', coordinates: [nextLng, nextLat] },
                properties: {
                  ...props,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.category !== undefined ? { category: patch.category } : {}),
                  ...(patch.note !== undefined ? { note: patch.note } : {}),
                  updatedAt: Date.now(),
                },
              } as Feature;
            }),
          };
        }),
        updatedAt: Date.now(),
      }));
    },

    removePoi: (layerId, featureId) => {
      get().deleteFeature(layerId, featureId);
    },

    // ============ 子图层操作 ============
    setActiveSubLayerId: (subLayerId) => set({ activeSubLayerId: subLayerId }),
    setExpandedLayerId: (layerId) => set({ expandedLayerId: layerId }),

    createSubLayer: (layerId, type, name) => {
      const { currentProjectId } = get();
      if (!currentProjectId) return '';
      const sub = makeSubLayer(type, name);
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  // 无子图层结构的旧数据先按要素初始化，再追加新子图层
                  featureSubsets: [...(l.featureSubsets || initializeFeatureSubsets(l.features)), sub],
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
      diagnosisBus.emit({
        projectId: currentProjectId,
        action: 'SUBLAYER_CREATE',
        target: `sublayer_${sub.id}`,
        parameters: { layerId, subsetType: type },
        metadata: { source: 'user' },
      });
      return sub.id;
    },

    deleteSubLayer: (layerId, subLayerId) => {
      const { activeSubLayerId } = get();
      commit(
        (p) => {
          if (!p.layers.some((l) => l.id === layerId)) return p;
          return {
            ...p,
            layers: p.layers.map((l) => {
              if (l.id !== layerId || !l.featureSubsets) return l;
              const target = l.featureSubsets.find((s) => s.id === subLayerId);
              if (!target) return l;
              const removedIds = new Set(target.features);
              return {
                ...l,
                featureSubsets: l.featureSubsets.filter((s) => s.id !== subLayerId),
                features: l.features.filter(
                  (f) => !removedIds.has((f.properties as FeatureProperties)?.id as string),
                ),
              };
            }),
            updatedAt: Date.now(),
          };
        },
        activeSubLayerId === subLayerId ? { activeSubLayerId: null } : undefined,
      );
    },

    renameSubLayer: (layerId, subLayerId, name) => {
      if (!name.trim()) return;
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, name: name.trim() } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    updateSubLayerSymbol: (layerId, subLayerId, symbol) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, symbol } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    updateSubLayerSymbology: (layerId, subLayerId, symbology) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, symbology } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    updateSubLayerStyleOverride: (layerId, subLayerId, styleOverride) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, styleOverride } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    toggleSubsetVisibility: (layerId, subLayerId) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, visible: !s.visible } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    toggleSubsetLock: (layerId, subLayerId) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) =>
            l.id === layerId && l.featureSubsets
              ? {
                  ...l,
                  featureSubsets: l.featureSubsets.map((s) =>
                    s.id === subLayerId ? { ...s, locked: !s.locked } : s,
                  ),
                }
              : l,
          ),
          updatedAt: Date.now(),
        };
      });
    },

    activateSubLayerAndSwitchTool: (layerId, subLayerId) => {
      set({
        activeSubLayerId: subLayerId,
        selectedLayerId: layerId,
        activeTool: 'select',
        expandedLayerId: layerId,
      });
    },

    reorderSubsetDrawingOrder: (layerId, draggedSubLayerId, targetIndex) => {
      commit((p) => {
        if (!p.layers.some((l) => l.id === layerId)) return p;
        return {
          ...p,
          layers: p.layers.map((l) => {
            if (l.id !== layerId || !l.featureSubsets) return l;
            // 按当前 drawingOrder 排序
            const sortedSubsets = [...l.featureSubsets].sort((a, b) => a.drawingOrder - b.drawingOrder);
            const draggedIndex = sortedSubsets.findIndex((s) => s.id === draggedSubLayerId);
            if (draggedIndex === -1) return l;

            const [draggedSubset] = sortedSubsets.splice(draggedIndex, 1);
            sortedSubsets.splice(targetIndex, 0, draggedSubset);

            // 重新分配 drawingOrder，保持 10 的间隔（不可变更新，不原地 mutate）
            const reordered = sortedSubsets.map((s, i) => ({ ...s, drawingOrder: i * 10 }));
            return { ...l, featureSubsets: reordered };
          }),
          updatedAt: Date.now(),
        };
      });
    },

    // ============ 地图视图 ============
    setMapView: (center, zoom) => set({ mapCenter: center, mapZoom: zoom }),

    // ============ 快捷操作 ============
    addNewLayer: (name, type = 'vector') => {
      const newLayer: Layer = {
        id: `layer-${Date.now()}`,
        name,
        type,
        visible: true,
        opacity: 1,
        features: [],
      };
      get().addLayer(newLayer);
      return newLayer;
    },
  };
});