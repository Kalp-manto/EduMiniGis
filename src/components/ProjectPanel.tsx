import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { MapProject, Layer, FeatureSubset, SubsetType, DEMData, RoiSpec, Symbol } from '../types';
import { ThemedIcon } from '../ui/FlatIcon';
import { initializeFeatureSubsets, getSubsetTypeFromGeometry } from '../types';
import { buildSubsetLegendEntries, EntrySwatch, type LegendEntry } from './layout/Legend';
import { defaultSymbolForSubset } from '../utils/symbols';
import { loadFile, loadFiles, type LoadOptions } from '../utils/dataLoader';
import type { PoiInput } from '../utils/roi';
import { describeRoi } from '../utils/roi';
import RoiEditor from './roi/RoiEditor';
import RoiStatsPanel from './roi/RoiStatsPanel';
import PoiPanel from './poi/PoiPanel';
import { isDEMFile } from '../utils/demLoader';
import {
  probeGeoTiff,
  planRasterImport,
  getRasterImportLimits,
  type RasterImportLimits,
  type RasterImportPlan,
} from '../utils/raster/rasterProbe';
import { RasterImportDialog } from './RasterImportDialog';
import { RasterCropDialog } from './RasterCropDialog';
import { RasterSourceCrsDialog } from './RasterSourceCrsDialog';
import { inspectRasterCrs } from '../utils/raster/rasterCrs';
import { layerRampCss, layerRampRange } from '../utils/raster/colorRamps';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { useTouchLongPress, isTouchGeneratedContextMenu } from '../hooks/useTouchLongPress';
import type { Feature, FeatureCollection } from 'geojson';

const SUBSET_SHAPE_NAMES: Record<string, string> = {
  circle: '圆点',
  square: '方块',
  triangle: '三角',
  star: '星形',
  cross: '十字',
};

/** 样式条目对应的实际外观文案（颜色/线型/填充/点符号），与地图渲染符号一致 */
function subsetStyleSummary(symbol: Symbol | undefined, kind: SubsetType): string {
  const s = symbol ?? defaultSymbolForSubset(kind);
  if (s.type === 'marker') {
    if (s.icon) return `图标 ${s.icon} · ${Math.round(s.size)}px`;
    return `${SUBSET_SHAPE_NAMES[s.shape] ?? '点'} ${s.color} · ${Math.round(s.size)}px`;
  }
  if (s.type === 'line') {
    const dash = s.style === 'dashed' ? '虚线' : s.style === 'dotted' ? '点线' : '实线';
    return `${dash} ${s.color} · ${s.width}px`;
  }
  const dash = s.outlineStyle === 'dashed' ? '虚线' : s.outlineStyle === 'dotted' ? '点线' : '实线';
  return `填充 ${s.fillColor} · 描边 ${s.outlineColor} ${s.outlineWidth}px ${dash}`;
}

/** 单个图形样式预览行：样本 + 外观文案（多符号化时换行列出） */
function SubsetStyleRow({
  layer,
  entry,
  kind,
  showLabel = true,
}: {
  layer: Layer;
  entry: LegendEntry;
  kind: SubsetType;
  showLabel?: boolean;
}) {
  const symbol = entry.symbol ?? (entry.color ? undefined : defaultSymbolForSubset(kind));
  const text = entry.dots
    ? `点阵${entry.note ? ` · ${entry.note}` : ''}`
    : entry.color
      ? `色块 ${entry.color}${entry.note ? ` · ${entry.note}` : ''}`
      : `${subsetStyleSummary(symbol, kind)}${entry.note ? ` · ${entry.note}` : ''}`;
  const nameText = (() => {
    if (entry.count <= 0) return entry.name;
    const counted = `（${entry.count}）`;
    return entry.name.includes(counted) ? entry.name : `${entry.name}${counted}`;
  })();
  return (
    <div className="flex items-center gap-1.5 min-w-0" title={showLabel && entry.name ? `${entry.name}：${text}` : text}>
      <EntrySwatch layer={layer} entry={entry} />
      <div className="min-w-0">
        <div className="text-[10px] leading-tight text-on-surface-variant break-words">{text}</div>
        {showLabel && (
          <div className="text-[10px] leading-tight text-on-surface-variant/80 break-words">{nameText}</div>
        )}
      </div>
    </div>
  );
}

interface ProjectPanelProps {
  projects: MapProject[];
  currentProjectId: string | null;
  layers: Layer[];
  selectedLayerId: string | null;
  activeSubLayerId: string | null;
  expandedLayerId: string | null;
  onCreateProject: (name: string, description?: string) => MapProject;
  onDeleteProject: (projectId: string) => void;
  onRenameProject: (projectId: string, name: string) => void;
  onSwitchProject: (projectId: string) => void;
  onAddLayer: (name: string, type?: 'vector' | 'raster') => Layer;
  onRemoveLayer: (layerId: string) => void;
  onToggleLayerVisibility: (layerId: string) => void;
  onReorderLayer: (layerId: string, dir: -1 | 1) => void;
  onSelectLayer: (layerId: string | null) => void;
  onZoomToLayer: (layerId: string) => void;
  onUpdateLayer: (layerId: string, updates: Partial<Layer>) => void;
  onSelectLayerAndAdd: (layer: Layer) => void;
  // 子图层操作
  onToggleSubsetVisibility: (layerId: string, subLayerId: string) => void;
  onToggleSubsetLock: (layerId: string, subLayerId: string) => void;
  onSetExpandedLayerId: (layerId: string | null) => void;
  onActivateSubLayer: (layerId: string, subLayerId: string) => void;
  onEditSubLayerSymbol?: (layerId: string, subLayerId: string) => void;
  onDeactivateSubset: () => void;
  onCreateSubLayer: (layerId: string, type: SubsetType, name?: string) => string;
  onDeleteSubLayer: (layerId: string, subLayerId: string) => void;
  onRenameSubLayer: (layerId: string, subLayerId: string, name: string) => void;
  onReorderSubsetDrawingOrder: (layerId: string, draggedSubLayerId: string, targetIndex: number) => void;
  onOpenSampleData?: () => void;
  /** 导出当前项目全部数据（图层列表按钮区） */
  onExportData?: () => void;
  /** 清空当前项目全部图层（按钮区，二次确认） */
  onClearAll?: () => void;
  /** 右键图层色带 → 打开色带设置面板 */
  onOpenRasterRamp?: (layerId: string) => void;
  /** 手动切换栅格渲染方式（类别 / 连续） */
  onToggleRasterKind?: (layerId: string) => void;
  /** 右键带数值矩阵的栅格图层 → 打开栅格属性表 */
  onOpenRasterAttributeTable?: (layerId: string) => void;
  /** 右键矢量图层 → 打开标注设置面板 */
  onOpenLabelPanel?: (layerId: string) => void;
  /** 右键矢量图层 → 打开属性表弹窗 */
  onOpenAttributeTable?: (layerId: string) => void;
  /** 图层行 → 导出该栅格/DEM 的数值成果 */
  onExportRaster?: (layerId: string, format: 'geotiff' | 'asc') => void;
  /** 保存工程（全部项目 + 图层 + 视图）到本地文件 */
  onSaveProject?: () => void;
  /** 打开工程文件（会替换当前工作区） */
  onOpenProject?: (file: File) => void;
  /** 打开浏览器本地工程库（历史工程） */
  onOpenProjectLibrary?: () => void;

  // ---- ROI / POI（新建入口统一在「绘制」工具条，面板内只保留图层行编辑） ----
  /** 修改 ROI 参数（中心/宽高/半径/旋转） */
  onUpdateRoiShape?: (layerId: string, patch: Partial<RoiSpec>) => void;
  /** POI 增删改 */
  onAddPoi?: (layerId: string, input: PoiInput) => void;
  onUpdatePoi?: (layerId: string, featureId: string, patch: Partial<PoiInput>) => void;
  onRemovePoi?: (layerId: string, featureId: string) => void;
  /** POI 定位（flyTo） */
  onLocatePoi?: (lng: number, lat: number) => void;
  /** POI 周边检索指引线（from/to 为 [lng, lat]） */
  onPoiNearbyLinks?: (links: { from: [number, number]; to: [number, number] }[]) => void;
  /** 地图中心 [lat, lng]，新建 POI 的默认坐标 */
  mapCenter?: [number, number];
}

export default function ProjectPanel({
  projects,
  currentProjectId,
  layers,
  selectedLayerId,
  activeSubLayerId,
  expandedLayerId,
  onCreateProject,
  onDeleteProject,
  onRenameProject,
  onSwitchProject,
  onAddLayer,
  onRemoveLayer,
  onToggleLayerVisibility,
  onReorderLayer,
  onSelectLayer,
  onZoomToLayer,
  onUpdateLayer,
  onSelectLayerAndAdd,
  onToggleSubsetVisibility,
  onToggleSubsetLock,
  onSetExpandedLayerId,
  onActivateSubLayer,
  onEditSubLayerSymbol,
  onDeactivateSubset,
  onCreateSubLayer,
  onDeleteSubLayer,
  onRenameSubLayer,
  onReorderSubsetDrawingOrder,
  onOpenSampleData,
  onExportData,
  onClearAll,
  onOpenRasterRamp,
  onToggleRasterKind,
  onOpenRasterAttributeTable,
  onOpenLabelPanel,
  onOpenAttributeTable,
  onExportRaster,
  onSaveProject,
  onOpenProject,
  onOpenProjectLibrary,
  onUpdateRoiShape,
  onAddPoi,
  onUpdatePoi,
  onRemovePoi,
  onLocatePoi,
  onPoiNearbyLinks,
  mapCenter = [35.1019, 110.7422],
}: ProjectPanelProps) {
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [showNewLayerModal, setShowNewLayerModal] = useState(false);
  // 大栅格导入：框选裁剪 / 降采样选项弹窗 + 解析进度
  const [rasterCropPrompt, setRasterCropPrompt] = useState<{
    file: File;
    fileName: string;
    kind: 'dem' | 'raster';
    plan: RasterImportPlan;
    limits: RasterImportLimits;
  } | null>(null);
  const [rasterPlanPrompt, setRasterPlanPrompt] = useState<{
    fileName: string;
    kind: 'dem' | 'raster';
    plan: RasterImportPlan;
  } | null>(null);
  const rasterImportResolver = useRef<
    ((result: { factor: number; windowPx?: [number, number, number, number] } | null) => void) | null
  >(null);
  const [rasterImportProgress, setRasterImportProgress] = useState<{ fileName: string; ratio: number } | null>(null);
  // 源坐标系选择（文件缺 CRS / CRS 不受支持时）
  const [crsPrompt, setCrsPrompt] = useState<{ fileName: string; reason: string } | null>(null);
  const crsResolver = useRef<((code: string | null) => void) | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [newLayerName, setNewLayerName] = useState('');
  const [newLayerType, setNewLayerType] = useState<'vector' | 'raster'>('vector');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  // 地图列表默认收起，点击标题右侧的展开键再下拉查看
  const [mapListOpen, setMapListOpen] = useState(false);
  const [draggedSubset, setDraggedSubset] = useState<{ layerId: string; subLayerId: string } | null>(null);
  // 子图层行内编辑/添加状态
  const [renamingSubLayerId, setRenamingSubLayerId] = useState<string | null>(null);
  const [renameSubName, setRenameSubName] = useState('');
  const [showAddSubLayerFor, setShowAddSubLayerFor] = useState<string | null>(null);
  const [addSubType, setAddSubType] = useState<SubsetType>('point');
  const [addSubName, setAddSubName] = useState('');
  // 图层右键操作菜单（矢量图层：属性表 / 标注）
  const [layerContextMenu, setLayerContextMenu] = useState<{
    layerId: string;
    x: number;
    y: number;
    /** 触摸打开时使用更大的菜单项与居中定位 */
    touch?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!layerContextMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLayerContextMenu(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layerContextMenu]);

  const layerById = useCallback((layerId: string) => layers.find((layer) => layer.id === layerId), [layers]);

  const hasLayerContextActions = useCallback(
    (layer: Layer) =>
      (layer.type === 'vector' && !!(onOpenAttributeTable || onOpenLabelPanel)) ||
      (layer.type === 'raster' && !!layer.rasterData && !!onOpenRasterAttributeTable) ||
      (layer.type !== 'vector' && !!onOpenRasterRamp),
    [onOpenAttributeTable, onOpenLabelPanel, onOpenRasterAttributeTable, onOpenRasterRamp],
  );

  const openLayerContextMenu = useCallback(
    (layerId: string, clientX: number, clientY: number, touch = false) => {
      const layer = layerById(layerId);
      if (!layer || !hasLayerContextActions(layer)) return false;
      if (layer.type === 'raster' && layer.rasterData && onOpenRasterAttributeTable && !onOpenRasterRamp) {
        onOpenRasterAttributeTable(layer.id);
        return true;
      }
      const menuW = touch ? 210 : 168;
      const menuH = touch ? 176 : 112;
      setLayerContextMenu({
        layerId,
        x: touch
          ? Math.max(10, Math.min(clientX - menuW / 2, window.innerWidth - menuW - 10))
          : Math.max(8, Math.min(clientX, window.innerWidth - menuW - 8)),
        y: touch
          ? Math.max(10, Math.min(clientY - 24, window.innerHeight - menuH - 10))
          : Math.max(8, Math.min(clientY, window.innerHeight - menuH - 8)),
        touch,
      });
      return true;
    },
    [hasLayerContextActions, layerById, onOpenRasterAttributeTable, onOpenRasterRamp],
  );

  const layerListTouch = useTouchLongPress<HTMLDivElement>({
    // 图层行内的展开/可见性等小按钮也属于该行：按住它们同样可以打开行菜单，
    // 触发长按后会吞掉尾随 click。仅独立的 ⋯、“配色”和导出菜单不启动行长按。
    ignoreSelector:
      'input, label, select, textarea, a, summary, [data-no-touch-long-press], [data-layer-more-id], [data-raster-ramp-button]',
    onLongPress: ({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      const ramp = el?.closest?.('[data-raster-ramp-id]') as HTMLElement | null;
      if (ramp?.dataset.rasterRampId && onOpenRasterRamp) {
        onOpenRasterRamp(ramp.dataset.rasterRampId);
        return;
      }
      const row = el?.closest?.('[data-layer-row-id]') as HTMLElement | null;
      if (row?.dataset.layerRowId) openLayerContextMenu(row.dataset.layerRowId, x, y, true);
    },
  });

  const handleCreateProject = () => {
    if (newProjectName.trim()) {
      onCreateProject(newProjectName.trim());
      setNewProjectName('');
      setShowNewProjectModal(false);
    }
  };

  // 清空全部图层：二次确认（3 秒无操作自动复位）
  const [confirmClear, setConfirmClear] = useState(false);
  const confirmClearTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (confirmClearTimer.current !== null) window.clearTimeout(confirmClearTimer.current);
    },
    [],
  );
  const handleClearClick = () => {
    if (!onClearAll) return;
    if (!confirmClear) {
      setConfirmClear(true);
      if (confirmClearTimer.current !== null) window.clearTimeout(confirmClearTimer.current);
      confirmClearTimer.current = window.setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    if (confirmClearTimer.current !== null) window.clearTimeout(confirmClearTimer.current);
    setConfirmClear(false);
    onClearAll();
  };

  /**
   * 大栅格导入预检。
   *
   * 顺序（全部在读取文件内容之前先做体积判断）：
   * 1. 非栅格 → 直接放行；非 GeoTIFF 的栅格只做文件体积判断；
   * 2. 文件体积超限 → 直接交给 loadFile 统一报错，不读取文件；
   * 3. GeoTIFF 用 fromBlob 只读文件头，按「像元预算 + 显示边长预算」判断；
   * 4. 超预算先弹裁剪窗口（框选区域），用户也可在窗口内改走整幅降采样；
   * 5. 裁剪/降采样后仍在预算内才真正解码。
   *
   * 返回 null 表示跳过该文件（取消/拒绝，已给出明确提示）。
   */
  /** 弹出源坐标系选择；返回 null 表示用户取消 */
  const promptSourceCrs = useCallback((fileName: string, reason: string): Promise<string | null> => {
    return new Promise<string | null>((resolve) => {
      crsResolver.current = (code) => {
        crsResolver.current = null;
        setCrsPrompt(null);
        resolve(code);
      };
      setCrsPrompt({ fileName, reason });
    });
  }, []);

  const requestRasterOptions = useCallback(async (file: File): Promise<LoadOptions | null> => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    const rasterExts = ['tif', 'tiff', 'gtiff', 'img', 'asc', 'grd', 'hgt', 'dem'];
    if (!rasterExts.includes(ext || '')) return {};

    const limits = getRasterImportLimits();
    const isTiff = ext === 'tif' || ext === 'tiff' || ext === 'gtiff';
    const fileSizeMB = file.size / (1024 * 1024);
    const maxFileSizeMB = isTiff ? limits.maxTiffFileSizeMB : limits.maxLegacyFileSizeMB;

    // 体积判断放在任何文件读取之前：超限直接跳过，由 loadFile 统一给出处理建议
    if (fileSizeMB > maxFileSizeMB) return {};
    // 非 GeoTIFF 的栅格仍整文件读入；CRS 缺失由导入失败后的“指定源坐标系”重试兜底
    if (!isTiff) return {};

    // 只读 TIFF 头（fromBlob 按需切片），不会把整份文件读进内存
    const probe = await probeGeoTiff(file);
    if (!probe) {
      if (fileSizeMB > limits.maxLegacyFileSizeMB) {
        window.alert(
          `无法读取该 GeoTIFF 的文件头（可能是不支持的编码），且文件 ${fileSizeMB.toFixed(0)} MB ` +
            `超过整文件读取上限 ${limits.maxLegacyFileSizeMB} MB。请先用 GDAL/QGIS 转为标准 GeoTIFF。`,
        );
        return null;
      }
      return {};
    }

    // 导入前 CRS 预检：识别不了 / 不受支持 → 让用户指定源坐标系，而不是导入后才报“不支持”
    let manualCrs: string | null = null;
    if (probe.bbox) {
      const crs = inspectRasterCrs(
        { geoKeys: probe.geoKeys ?? undefined, wkt: probe.wkt ?? undefined },
        probe.bbox,
      );
      if (crs.error || crs.source === 'unknown') {
        manualCrs = await promptSourceCrs(
          file.name,
          crs.error ?? '未能从文件识别坐标系，请指定源坐标系后导入。',
        );
        if (!manualCrs) {
          window.alert('已取消导入该文件。');
          return null;
        }
      }
    }

    const withSource = (opts: LoadOptions): LoadOptions =>
      manualCrs ? { ...opts, sourceCrs: manualCrs } : opts;

    if (probe.samplesPerPixel > 1) {
      // 多波段仍走 georaster 整文件读取，收缩到整文件读取上限
      if (fileSizeMB > limits.maxLegacyFileSizeMB) {
        window.alert(
          `多波段 GeoTIFF（${probe.samplesPerPixel} 波段）仍按整文件读取，` +
            `文件 ${fileSizeMB.toFixed(0)} MB 超过上限 ${limits.maxLegacyFileSizeMB} MB。` +
            `请先裁剪或降低分辨率。`,
        );
        return null;
      }
      return withSource({});
    }

    // 小文件没有降采样决策价值，直接按原链路导入（但仍携带手动源坐标系）
    if (file.size < 8 * 1024 * 1024) return withSource({});

    const kind: 'dem' | 'raster' = isDEMFile(file) ? 'dem' : 'raster';
    // 单波段连续栅格导入后会走 DEM 链路（行矩阵 + 山体阴影），按更贵的口径估算内存
    const plan = planRasterImport(probe, 'dem', limits);
    if (plan.requiredFactor <= 1) return withSource({});

    return new Promise<LoadOptions | null>((resolve) => {
      rasterImportResolver.current = (result) => {
        rasterImportResolver.current = null;
        setRasterCropPrompt(null);
        setRasterPlanPrompt(null);
        if (!result) {
          window.alert('已取消导入该文件。');
          resolve(null);
          return;
        }
        resolve(
          withSource({
            downsample: result.factor,
            windowPx: result.windowPx,
            onProgress: (ratio: number) => setRasterImportProgress({ fileName: file.name, ratio }),
          }),
        );
      };
      setRasterCropPrompt({
        file,
        fileName: file.name,
        kind,
        plan,
        limits,
      });
    });
  }, [promptSourceCrs]);

  // Handle file import
  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileArray = Array.from(files);
    
    // 检查是否是 Shapefile 文件集
    const extensions = fileArray.map(f => f.name.split('.').pop()?.toLowerCase());
    const hasShp = extensions.includes('shp');
    const hasShx = extensions.includes('shx');
    const hasDbf = extensions.includes('dbf');
    const hasPrj = extensions.includes('prj');
    const hasZip = extensions.includes('zip');
    
    // 如果是 Shapefile 相关文件，使用 loadFiles 处理
    if (hasShp || hasShx || hasDbf || hasPrj || hasZip) {
      const result = await loadFiles(fileArray);
      
      if (result.success) {
        if (result.layer) {
          onSelectLayerAndAdd(result.layer);
          
          // 如果有额外的图层，提示用户
          if (result.metadata && 'additionalLayers' in result.metadata && result.metadata.additionalLayers && result.metadata.additionalLayers.length > 0) {
            console.log(`成功加载 ${(result.metadata as { totalFiles: number }).totalFiles} 个文件中的 ${(result.metadata as { successfulLoads: number }).successfulLoads} 个图层`);
          }
        }
      } else {
        // Shapefile 特定错误提示
        alert(`导入失败: ${result.error}`);
      }
    } else {
      // 其他文件，逐个处理
      for (const file of fileArray) {
        const options = await requestRasterOptions(file);
        if (options === null) continue; // 用户取消该文件
        let result: Awaited<ReturnType<typeof loadFile>>;
        try {
          result = await loadFile(file, options);
        } finally {
          setRasterImportProgress(null);
        }

        // 坐标系缺失 / 不受支持导致失败：允许用户指定源坐标系后重试一次
        if (!result.success && result.error && /坐标系|投影坐标|源坐标系|未登记/.test(result.error)) {
          const chosen = await promptSourceCrs(file.name, result.error);
          if (chosen) {
            try {
              result = await loadFile(file, { ...options, sourceCrs: chosen });
            } finally {
              setRasterImportProgress(null);
            }
          }
        }
        
        if (result.success) {
          if ('layer' in result && result.layer) {
            // Raster layer / DEM layer
            onSelectLayerAndAdd(result.layer);
            if (result.warning) {
              console.warn('[导入提示]', result.warning);
              alert(`坐标系提示：${result.warning}`);
            }
            
            // 如果是 DEM 图层，发送诊断事件
            if (result.layer.type === 'dem' && result.layer.demData) {
              diagnosisBus.emit({
                projectId: 'project-1',
                action: 'DEM_LOAD',
                target: `layer_${result.layer.id}`,
                parameters: {
                  layerId: result.layer.id,
                  layerName: result.layer.name,
                  fileName: file.name,
                  format: result.layer.demData.format,
                  width: result.layer.demData.width,
                  height: result.layer.demData.height,
                  minElevation: result.layer.demData.stats.min,
                  maxElevation: result.layer.demData.stats.max,
                },
                metadata: { source: 'user' },
              });
            }
          } else if ('data' in result && result.data) {
            // Vector layer - create new layer for it
            let features: Feature[];
            if (Array.isArray(result.data)) {
              features = result.data;
            } else {
              features = (result.data as FeatureCollection).features;
            }
            
            const layer: Layer = {
              id: `vector-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: file.name.replace(/\.[^/.]+$/, ''),
              type: 'vector',
              visible: true,
              opacity: 1,
              features,
              featureSubsets: initializeFeatureSubsets(features),
              crs: result.crs ?? 'EPSG:4326',
              sourceCrs: result.sourceCrs,
              crsSource: result.crsSource,
              crsWarning: result.warning,
            };
            
            if (result.warning) {
              console.warn('[导入提示]', result.warning);
              alert(`坐标系提示：${result.warning}`);
            }
            onSelectLayerAndAdd(layer);
          }
        } else {
          console.error('Load error:', result.error);
          alert(`加载失败: ${result.error}`);
        }
      }
    }
    e.target.value = '';
  };

  const handleAddLayer = () => {
    if (newLayerName.trim()) {
      const layer = onAddLayer(newLayerName.trim(), newLayerType);
      onSelectLayer(layer.id);
      setNewLayerName('');
      setShowNewLayerModal(false);
    }
  };

  const handleRenameProject = (projectId: string) => {
    if (editingName.trim()) {
      onRenameProject(projectId, editingName.trim());
      setEditingProjectId(null);
      setEditingName('');
    }
  };

  return (
    <div className="flex flex-col h-full bg-surface text-on-surface">
      {/* Header：新建 / 保存 / 打开工程与标题同一行 */}
      <div className="p-2 border-b border-outline-variant">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold shrink-0">地图管理器</h2>
          <div className="flex flex-wrap items-center gap-1 shrink-0">
            <button
              onClick={() => setShowNewProjectModal(true)}
              className="px-1.5 py-1 bg-primary rounded hover:bg-primary/90 text-primary-foreground text-[10px] leading-none whitespace-nowrap"
              title="新建地图"
            >
              + 新建
            </button>
            {onSaveProject && (
              <button
                onClick={onSaveProject}
                className="project-file-action px-1.5 py-1 bg-surface-container rounded hover:bg-surface-container-high text-[10px] leading-none whitespace-nowrap inline-flex items-center gap-0.5"
                title="把全部项目、图层、样式与视图保存为 .minigis.json（栅格矩阵内嵌）"
              >
                <ThemedIcon name="save" emoji="💾" size={11} />
                保存工程
              </button>
            )}
            {onOpenProject && (
              <label
                className="project-file-action px-1.5 py-1 bg-surface-container rounded hover:bg-surface-container-high cursor-pointer text-[10px] leading-none whitespace-nowrap inline-flex items-center gap-0.5"
                title="打开 .minigis.json；会替换当前工作区的全部项目"
              >
                <ThemedIcon name="folder" emoji="📂" size={11} />
                打开工程
                <input
                  type="file"
                  accept=".json,.minigis,.gisproj,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) onOpenProject(file);
                  }}
                />
              </label>
            )}
            {onOpenProjectLibrary && (
              <button
                onClick={onOpenProjectLibrary}
                className="project-file-action px-1.5 py-1 bg-surface-container rounded hover:bg-surface-container-high text-[10px] leading-none whitespace-nowrap inline-flex items-center gap-0.5"
                title="打开浏览器本地工程库（历史工程）"
              >
                <ThemedIcon name="list" emoji="🗂️" size={11} />
                工程库
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Project List：默认收起，点击标题展开 */}
      <div className="border-b border-outline-variant">
        <button
          type="button"
          onClick={() => setMapListOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-2 px-2 py-2 text-left hover:bg-surface-container transition-colors"
          title={mapListOpen ? '收起地图列表' : '展开地图列表'}
          aria-expanded={mapListOpen}
        >
          <span className="flex items-center gap-1 text-xs font-semibold text-on-surface-variant">
            地图列表
            <span className="font-normal">({projects.length})</span>
          </span>
          <ThemedIcon name={mapListOpen ? 'chevron-down' : 'chevron-right'} size={12} />
        </button>
        {mapListOpen && (
          <div className="px-2 pb-2 space-y-1 max-h-40 overflow-y-auto">
          {projects.map(project => (
            <div
              key={project.id}
              className={`p-2 rounded cursor-pointer transition-colors ${
                project.id === currentProjectId
                  ? 'bg-primary-container border border-primary'
                  : 'bg-surface-container hover:bg-surface-container-high'
              }`}
            >
              {editingProjectId === project.id ? (
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleRenameProject(project.id)}
                    className="flex-1 px-1 py-0.5 bg-surface-container-high rounded text-xs"
                    autoFocus
                  />
                  <button
                    onClick={() => handleRenameProject(project.id)}
                    className="text-xs text-success"
                  >
                    <ThemedIcon name="check" emoji="✓" size={12} />
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <div
                    className="flex-1 truncate"
                    onClick={() => onSwitchProject(project.id)}
                  >
                    <div className="text-sm truncate">{project.name}</div>
                    <div className="text-xs text-on-surface-variant">
                      {project.layers.length} 图层
                    </div>
                  </div>
                  <div className="flex gap-1 ml-1">
                    <button
                      onClick={() => {
                        setEditingProjectId(project.id);
                        setEditingName(project.name);
                      }}
                      className="text-xs opacity-60 hover:opacity-100"
                      title="重命名"
                    >
                      <ThemedIcon name="draw" emoji="✎" size={12} />
                    </button>
                    {projects.length > 1 && (
                      <button
                        onClick={() => onDeleteProject(project.id)}
                        className="text-xs opacity-60 hover:opacity-100 text-error"
                        title="删除"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
          </div>
        )}
      </div>

      {/* Layer List */}
      <div className="flex-1 overflow-y-auto p-2">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h3 className="text-xs font-semibold text-on-surface-variant shrink-0">图层列表</h3>
          <div className="flex flex-wrap items-center justify-end gap-1">
            {onOpenSampleData && (
              <button
                onClick={onOpenSampleData}
                className="px-1.5 py-1 bg-primary rounded hover:bg-primary/90 text-primary-foreground text-[10px] leading-none whitespace-nowrap flex items-center gap-0.5"
                title="加载示例数据"
              >
                <ThemedIcon name="box" emoji="📊" size={14} />
                <span>示例数据</span>
              </button>
            )}
            <label className="project-file-action px-1.5 py-1 bg-success rounded hover:bg-success/90 text-primary-foreground cursor-pointer text-[10px] leading-none whitespace-nowrap flex items-center gap-0.5" title="导入数据">
              <ThemedIcon name="box" emoji="📥" size={11} />
              <span>导入</span>
              <input
                type="file"
                accept=".geojson,.json,.kml,.gpx,.gml,.shp,.shx,.dbf,.prj,.cpg,.zip,.topojson,.topo,.csv,.tsv,.tif,.tiff,.gtiff,.png,.jpg,.jpeg,.asc,.grd,.hgt,.xyz,.img,.bil,.bip,.bsq,.dem,.dt0,.dt1,.dt2,.flt,.adf,.aux,.aux.xml,.rrd,.ovr,.txt,*"
                multiple
                onChange={handleFileImport}
                className="hidden"
              />
            </label>
            <button
              onClick={() => setShowNewLayerModal(true)}
              className="p-1 bg-surface-container rounded hover:bg-surface-container-high text-xs"
              title="新建图层"
            >
              +
            </button>
            {onExportData && (
              <button
                onClick={onExportData}
                className="p-1 bg-surface-container rounded hover:bg-surface-container-high text-xs"
                title="导出数据（GeoJSON）"
              >
                <ThemedIcon name="box" emoji="📤" size={12} />
              </button>
            )}
            {onClearAll && (
              <button
                onClick={handleClearClick}
                className={`p-1 rounded text-xs text-primary-foreground ${
                  confirmClear ? 'bg-error animate-pulse' : 'bg-error/80 hover:bg-error'
                }`}
                title={confirmClear ? '再次点击确认清空全部图层' : '清空所有图层（需二次确认）'}
              >
                {confirmClear ? '确认?' : <ThemedIcon name="trash" emoji="🗑" size={12} />}
              </button>
            )}
          </div>
        </div>

        <div
          className="space-y-1"
          onPointerDown={layerListTouch.onPointerDown}
          onPointerMove={layerListTouch.onPointerMove}
          onPointerUp={layerListTouch.onPointerUp}
          onPointerCancel={layerListTouch.onPointerCancel}
          onClickCapture={layerListTouch.onClickCapture}
        >
          {layers.length === 0 ? (
            <p className="text-xs text-on-surface-variant text-center py-4">
              暂无图层<br/>
              <span className="text-on-surface-variant">点击上方 + 添加图层</span>
            </p>
          ) : (
            layers.map(layer => {
              // 确保矢量图层有子图层初始化（旧数据兼容：无子图层结构时按要素分组生成）
              const subsets = layer.type === 'vector' ? (layer.featureSubsets || initializeFeatureSubsets(layer.features)) : null;
              const isExpanded = expandedLayerId === layer.id;
              
              // 子图层图标映射
              const subsetIcons: Record<SubsetType, string> = {
                point: '●',
                line: '━',
                polygon: '▦'
              };
              
              return (
                <div key={layer.id} data-testid={`layer-row-${layer.id}`}>
                  {/* 图层主项 */}
                  <div
                    data-layer-row-id={layer.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectLayer(layer.id === selectedLayerId ? null : layer.id);
                    }}
                    onContextMenu={(e) => {
                      if (isTouchGeneratedContextMenu(e.nativeEvent)) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                      }
                      if (openLayerContextMenu(layer.id, e.clientX, e.clientY)) {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    title={
                      hasLayerContextActions(layer)
                        ? '右键或触摸长按打开图层操作；也可点右侧 ⋯'
                        : undefined
                    }
                    className={`p-2 rounded cursor-pointer transition-colors ${
                      selectedLayerId === layer.id
                        ? 'bg-primary-container border border-primary'
                        : 'bg-surface-container hover:bg-surface-container-high'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-1 flex-1 min-w-0">
                        {/* 展开/折叠图标 - 仅矢量图层 */}
                        {layer.type === 'vector' && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onSetExpandedLayerId(isExpanded ? null : layer.id);
                            }}
                            className="text-xs opacity-60 hover:opacity-100 w-4 shrink-0"
                            title={isExpanded ? '折叠子集' : '展开子集'}
                          >
                            {isExpanded ? '▼' : '▶'}
                          </button>
                        )}
                        <span className="text-sm truncate flex-1 min-w-0" title={layer.name}>{layer.name}</span>
                        {layer.role === 'roi' && (
                          <span
                            className="text-[10px] px-1 rounded bg-warning/20 text-warning shrink-0"
                            title="ROI 感兴趣区域（面向区域内分析）"
                          >
                            ▣ ROI
                          </span>
                        )}
                        {layer.role === 'poi' && (
                          <span
                            className="text-[10px] px-1 rounded bg-error/20 text-error shrink-0"
                            title="POI 兴趣点图层（面向定位与导航）"
                          >
                            <ThemedIcon name="pin" emoji="📍" size={10} className="inline-block align-[-1px] mr-0.5" />
                            POI
                          </span>
                        )}
                        {layer.crs && layer.crs !== 'EPSG:4326' && (
                          <span
                            className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300 shrink-0"
                            title={`坐标存储为 ${layer.crs}（只读）。源：${layer.sourceCrs ?? layer.crs}`}
                          >
                            {layer.crs.replace('EPSG:', '')}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-1 ml-2 items-center shrink-0 layer-actions">
                        {hasLayerContextActions(layer) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              openLayerContextMenu(layer.id, rect.right - 8, rect.bottom + 4, true);
                            }}
                            className="layer-more-button flex h-7 min-w-7 items-center justify-center rounded px-1 text-base leading-none text-on-surface-variant hover:bg-surface-container-high hover:text-primary"
                            title="图层操作（属性表 / 标注 / 配色）"
                            aria-label={`${layer.name} 的更多操作`}
                            data-layer-more-id={layer.id}
                          >
                            ⋯
                          </button>
                        )}
                        {(layer.rasterData || layer.demData) && onExportRaster && (
                          <details className="relative" onClick={(e) => e.stopPropagation()}>
                            <summary
                              className="text-xs opacity-60 hover:opacity-100 cursor-pointer"
                              style={{ listStyle: 'none' }}
                              title="导出栅格成果（GeoTIFF / ASC）"
                            >
                              ⤓
                            </summary>
                            <div className="absolute right-0 top-4 z-30 w-28 bg-surface border border-outline-variant rounded shadow-card overflow-hidden">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                                  onExportRaster(layer.id, 'geotiff');
                                }}
                                className="block w-full text-left px-2 py-1.5 text-xs hover:bg-surface-container"
                                title="单波段 Float32、无压缩、含 EPSG:4326 地理参考"
                              >
                                GeoTIFF (.tif)
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                                  onExportRaster(layer.id, 'asc');
                                }}
                                className="block w-full text-left px-2 py-1.5 text-xs hover:bg-surface-container border-t border-outline-variant"
                                title="ESRI ASCII 网格，纯数值 + 经纬度范围"
                              >
                                ASC (.asc)
                              </button>
                            </div>
                          </details>
                        )}
                        <button
                          onClick={(e) => { e.stopPropagation(); onZoomToLayer(layer.id); }}
                          className="text-xs opacity-60 hover:opacity-100"
                          title="定位到此图层"
                        >
                          ⊕
                        </button>
                        <button
                          onClick={(e) => { e.stopPropagation(); onReorderLayer(layer.id, 1); }}
                          className="text-xs opacity-60 hover:opacity-100"
                          title="上移一层（置于顶层）"
                        >
                          ▲
                        </button>
                        <button
                          onClick={(e) => { e.stopPropagation(); onReorderLayer(layer.id, -1); }}
                          className="text-xs opacity-60 hover:opacity-100"
                          title="下移一层（置于底层）"
                        >
                          ▼
                        </button>
                        <label
                          className="flex items-center cursor-pointer"
                          title={layer.visible ? '取消勾选以隐藏此图层' : '勾选以显示此图层'}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={layer.visible}
                            onChange={() => onToggleLayerVisibility(layer.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="accent-primary cursor-pointer"
                          />
                        </label>
                        <button
                          onClick={(e) => { e.stopPropagation(); onRemoveLayer(layer.id); }}
                          className="text-xs opacity-60 hover:opacity-100 text-error"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`text-xs px-1 rounded ${
                        layer.type === 'vector' ? 'bg-primary-container text-primary' : 'bg-secondary-container text-secondary'
                      }`}>
                        {layer.type === 'vector' ? '矢量' : '栅格'}
                      </span>
                      <span className="text-xs text-on-surface-variant">
                        {layer.role === 'roi' && layer.roi
                          ? describeRoi(layer.roi)
                          : `${layer.features.length} 要素`}
                      </span>
                      {/* Symbol indicator */}
                      {layer.symbol && (
                        <span className="text-xs px-1 rounded bg-warning/20 text-warning" title="已设置符号">
                          ◐
                        </span>
                      )}
                      {/* 活动子图层指示 */}
                      {(() => {
                        const act = (layer.featureSubsets || []).find(s => s.id === activeSubLayerId);
                        if (!act) return null;
                        return (
                          <span className="text-xs px-1 rounded bg-primary-container text-primary" title={`正在编辑 ${act.name}`}>
                            {subsetIcons[act.type]}
                          </span>
                        );
                      })()}
                    </div>
                    {/* 栅格色带条：水平横向显示，右键打开色带设置 */}
                    {layer.type !== 'vector' && (() => {
                      const css = layerRampCss(layer);
                      if (!css) return null;
                      const isCat = layer.type === 'raster' && layer.rasterKind === 'categorical';
                      const range = isCat ? null : layerRampRange(layer);
                      const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1));
                      return (
                        <div className="mt-1">
                          <div
                            data-testid={`raster-ramp-${layer.id}`}
                            data-raster-ramp-id={layer.id}
                            title="右键、触摸长按或点下方“配色”设置色带"
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (!isTouchGeneratedContextMenu(e.nativeEvent)) onOpenRasterRamp?.(layer.id);
                            }}
                            style={{
                              height: 10,
                              borderRadius: 3,
                              background: css,
                              border: '1px solid var(--color-outline-variant)',
                              cursor: 'context-menu',
                            }}
                          />
                          <div className="flex items-center justify-between mt-0.5">
                            <span className="min-w-0 flex-1 truncate text-[10px] text-on-surface-variant">
                              {isCat ? '类别配色' : range ? `${fmt(range.min)} ~ ${fmt(range.max)}` : '色带'}
                            </span>
                            {onOpenRasterRamp && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenRasterRamp(layer.id);
                                }}
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-primary hover:bg-primary-container"
                                title="设置色带 / 配色"
                                data-raster-ramp-button={layer.id}
                              >
                                配色
                              </button>
                            )}
                            {layer.type === 'raster' && layer.rasterData && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onToggleRasterKind?.(layer.id); }}
                                className="text-[10px] px-1 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant"
                                title="切换按类别 / 按连续值渲染"
                              >
                                {isCat ? '类别' : '连续'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    {/* Opacity slider */}
                    <div className="mt-1 flex items-center gap-1">
                      <span className="text-xs text-on-surface-variant">透明度</span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.1"
                        value={layer.opacity}
                        onChange={(e) => onUpdateLayer(layer.id, { opacity: parseFloat(e.target.value) })}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1"
                      />
                      <span className="text-xs text-on-surface-variant w-8">
                        {(layer.opacity * 100).toFixed(0)}%
                      </span>
                    </div>
                    {/* 手动指定坐标系：核对位置前限制米制分析 */}
                    {layer.crsVerified === false && (
                      <div className="mt-1 text-[10px] leading-relaxed rounded bg-amber-500/10 border border-amber-500/40 px-2 py-1 text-amber-600">
                        <div>
                          {layer.crsWarning ??
                            '该图层坐标系为手动指定或按范围推断，位置待核对；核对前坡度、水文面积、分区面积等米制分析不可用。'}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateLayer(layer.id, { crsVerified: true });
                          }}
                          className="mt-1 px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30"
                          title="在地图上核对范围无误后点击"
                        >
                          已核对位置，确认坐标系
                        </button>
                      </div>
                    )}
                  </div>
                  
                  {/* ROI 参数面板（展开时） */}
                  {layer.type === 'vector' && isExpanded && layer.role === 'roi' && onUpdateRoiShape && (
                    <div className="ml-4 mt-1 border-l-2 border-outline-variant pl-2">
                      <RoiEditor layer={layer} onChange={(patch) => onUpdateRoiShape(layer.id, patch)} />
                      <RoiStatsPanel layer={layer} allLayers={layers} />
                    </div>
                  )}

                  {/* POI 点位列表（展开时） */}
                  {layer.type === 'vector' &&
                    isExpanded &&
                    layer.role === 'poi' &&
                    onAddPoi &&
                    onUpdatePoi &&
                    onRemovePoi &&
                    onLocatePoi && (
                      <div className="ml-4 mt-1 border-l-2 border-outline-variant pl-2">
                        <PoiPanel
                          layer={layer}
                          mapCenter={mapCenter}
                          onAdd={(input) => onAddPoi(layer.id, input)}
                          onUpdate={(featureId, patch) => onUpdatePoi(layer.id, featureId, patch)}
                          onRemove={(featureId) => onRemovePoi(layer.id, featureId)}
                          onLocate={onLocatePoi}
                          onNearbyLinks={onPoiNearbyLinks}
                        />
                      </div>
                    )}

                  {/* 子图层列表 - 仅普通矢量图层展开时显示 */}
                  {layer.type === 'vector' && isExpanded && !layer.role && subsets && (
                    <div className="ml-4 mt-1 space-y-0.5 border-l-2 border-outline-variant pl-2">
                      {[...subsets]
                        .sort((a, b) => a.drawingOrder - b.drawingOrder)
                        .map((subset, sortedIdx) => {
                        const count = subset.features.length;
                        const isActive = activeSubLayerId === subset.id && selectedLayerId === layer.id;
                        const isRenaming = renamingSubLayerId === subset.id;
                        const globalTargetIndex = subsets
                          .slice()
                          .sort((a, b) => a.drawingOrder - b.drawingOrder)
                          .findIndex(s => s.id === subset.id);
                        // 当前子图层生效外观：单一符号一条；分级设色/比例符号等展开为多条
                        const styleEntries = buildSubsetLegendEntries(layer, subset);
                        const styleSy = subset.symbology
                          ? (subset.symbology.kind === 'single' ? undefined : subset.symbology)
                          : layer.symbologyType
                            ? (layer.symbologyType === subset.type ? layer.symbology : undefined)
                            : layer.symbology;
                        const hasSymbology = !!styleSy && styleSy.kind !== 'single';

                        return (
                          <div
                            key={subset.id}
                            draggable={!isRenaming}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDraggedSubset({ layerId: layer.id, subLayerId: subset.id });
                            }}
                            onDragEnd={() => setDraggedSubset(null)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              // 实现绘制顺序调整（基于子图层 ID）
                              if (draggedSubset && draggedSubset.layerId === layer.id && draggedSubset.subLayerId !== subset.id) {
                                onReorderSubsetDrawingOrder(layer.id, draggedSubset.subLayerId, globalTargetIndex);
                              }
                              setDraggedSubset(null);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!subset.locked && count > 0 && !isRenaming) {
                                // Toggle: 点击当前已激活的子图层则取消激活，否则激活该子图层
                                if (isActive) {
                                  onDeactivateSubset();
                                } else {
                                  onActivateSubLayer(layer.id, subset.id);
                                }
                              }
                            }}
                            className={`p-1.5 rounded cursor-pointer transition-colors group ${
                              isActive
                                ? 'bg-primary-container border border-primary'
                                : subset.locked
                                  ? 'bg-surface-container opacity-50'
                                  : 'bg-surface-container hover:bg-surface-container-high'
                            }`}
                            title={subset.locked ? '已锁定，不可编辑' : `点击激活子图层「${subset.name}」`}
                          >
                            <div className="flex items-center justify-between gap-1">
                            {/* 子图层图标和名称 */}
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs">{subsetIcons[subset.type]}</span>
                              {isRenaming ? (
                                <input
                                  type="text"
                                  value={renameSubName}
                                  autoFocus
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setRenameSubName(e.target.value)}
                                  onBlur={() => {
                                    if (renameSubName.trim()) {
                                      onRenameSubLayer(layer.id, subset.id, renameSubName.trim());
                                    }
                                    setRenamingSubLayerId(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      if (renameSubName.trim()) {
                                        onRenameSubLayer(layer.id, subset.id, renameSubName.trim());
                                      }
                                      setRenamingSubLayerId(null);
                                    }
                                    if (e.key === 'Escape') setRenamingSubLayerId(null);
                                  }}
                                  className="w-24 px-1 py-0.5 bg-surface rounded text-xs text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                                />
                              ) : (
                                <span
                                  className="text-xs text-on-surface truncate max-w-[80px]"
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingSubLayerId(subset.id);
                                    setRenameSubName(subset.name);
                                  }}
                                  title={`${subset.name}（双击重命名）`}
                                >
                                  {subset.name}
                                </span>
                              )}
                              <span className="text-xs text-on-surface-variant">({count})</span>
                            </div>

                            {/* 子图层控制 */}
                            <div className="flex items-center gap-1 shrink-0 subset-actions">
                              {/* 符号化编辑（有自定义符号时常显高亮） */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditSubLayerSymbol?.(layer.id, subset.id);
                                }}
                                className={`text-xs hover:opacity-100 ${
                                  subset.symbol
                                    ? 'text-warning opacity-100'
                                    : 'opacity-0 group-hover:opacity-60 text-primary'
                                }`}
                                title={subset.symbol ? `编辑「${subset.name}」符号（已自定义）` : `编辑「${subset.name}」符号`}
                              >
                                <ThemedIcon name="symbol" emoji="🎨" size={13} />
                              </button>

                              {/* 重命名 */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingSubLayerId(subset.id);
                                  setRenameSubName(subset.name);
                                }}
                                className="text-xs opacity-0 group-hover:opacity-60 hover:!opacity-100 text-primary"
                                title="重命名子图层"
                              >
                                <ThemedIcon name="draw" emoji="✎" size={12} />
                              </button>

                              {/* 可见性 */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleSubsetVisibility(layer.id, subset.id);
                                }}
                                className={`text-xs opacity-60 hover:opacity-100 ${
                                  subset.visible ? 'text-success' : 'text-on-surface-variant'
                                }`}
                                title={subset.visible ? '点击隐藏' : '点击显示'}
                              >
                                <ThemedIcon name={subset.visible ? 'eye' : 'eye-off'} emoji={subset.visible ? '👁' : '👁‍○'} size={12} />
                              </button>

                              {/* 锁定状态 */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleSubsetLock(layer.id, subset.id);
                                }}
                                className={`text-xs opacity-60 hover:opacity-100 ${
                                  subset.locked ? 'text-error' : 'text-on-surface-variant'
                                }`}
                                title={subset.locked ? '点击解锁' : '点击锁定'}
                              >
                                <ThemedIcon name={subset.locked ? 'lock' : 'unlock'} emoji={subset.locked ? '🔒' : '🔓'} size={13} />
                              </button>

                              {/* 删除子图层（连同其要素） */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (window.confirm(`删除子图层「${subset.name}」及其 ${count} 个要素？`)) {
                                    onDeleteSubLayer(layer.id, subset.id);
                                  }
                                }}
                                className="text-xs opacity-0 group-hover:opacity-60 hover:!opacity-100 text-error"
                                title="删除子图层"
                              >
                                <ThemedIcon name="trash" emoji="🗑" size={12} />
                              </button>

                              {/* 拖动排序指示 */}
                              <span className="text-xs opacity-30" title="拖动调整绘制顺序">
                                ↕
                              </span>
                            </div>
                            </div>
                            {/* 当前要素外观样式：单一符号一行；符号化（分级设色/比例符号等）展开列出字段值/类别 */}
                            {count > 0 && styleEntries.length > 0 && (
                              hasSymbology ? (
                                <div className="mt-1 ml-6 space-y-0.5">
                                  {styleEntries.map((entry) => (
                                    <SubsetStyleRow key={entry.key} layer={layer} entry={entry} kind={subset.type} />
                                  ))}
                                </div>
                              ) : (
                                <div className="mt-0.5 ml-6">
                                  <SubsetStyleRow layer={layer} entry={styleEntries[0]!} kind={subset.type} showLabel={false} />
                                </div>
                              )
                            )}
                          </div>
                        );
                      })}

                      {/* 添加子图层 */}
                      {showAddSubLayerFor === layer.id ? (
                        <div
                          className="p-1.5 rounded bg-surface-container border border-outline-variant"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1 mb-1">
                            <select
                              value={addSubType}
                              onChange={(e) => setAddSubType(e.target.value as SubsetType)}
                              className="flex-1 bg-surface rounded text-xs text-on-surface-variant px-1 py-0.5 focus:outline-none"
                            >
                              <option value="point">● 点要素</option>
                              <option value="line">━ 线要素</option>
                              <option value="polygon">▦ 面要素</option>
                            </select>
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={addSubName}
                              autoFocus
                              onChange={(e) => setAddSubName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const id = onCreateSubLayer(layer.id, addSubType, addSubName);
                                  if (id) onActivateSubLayer(layer.id, id);
                                  setAddSubName('');
                                  setShowAddSubLayerFor(null);
                                }
                                if (e.key === 'Escape') {
                                  setShowAddSubLayerFor(null);
                                  setAddSubName('');
                                }
                              }}
                              placeholder="子图层名称"
                              className="flex-1 min-w-0 px-1.5 py-0.5 bg-surface rounded text-xs text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                            <button
                              onClick={() => {
                                const id = onCreateSubLayer(layer.id, addSubType, addSubName);
                                if (id) onActivateSubLayer(layer.id, id);
                                setAddSubName('');
                                setShowAddSubLayerFor(null);
                              }}
                              className="text-xs px-1.5 py-0.5 bg-primary hover:bg-primary/90 rounded text-primary-foreground"
                              title="创建并激活"
                            >
                              <ThemedIcon name="check" emoji="✓" size={12} />
                            </button>
                            <button
                              onClick={() => {
                                setShowAddSubLayerFor(null);
                                setAddSubName('');
                              }}
                              className="text-xs px-1.5 py-0.5 bg-surface-container hover:bg-surface-container-high rounded text-on-surface-variant"
                              title="取消"
                            >
                              <ThemedIcon name="close" emoji="✕" size={13} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowAddSubLayerFor(layer.id);
                            setAddSubType('point');
                            setAddSubName('');
                          }}
                          className="w-full p-1 rounded text-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container flex items-center justify-center gap-1 transition-colors border border-dashed border-outline-variant"
                          title="添加要素子图层"
                        >
                          ＋ 子图层
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 图层操作菜单（桌面右键 / 触摸长按 / ⋯ 共用） */}
      {layerContextMenu && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-on-surface/5"
          data-testid="layer-context-menu-backdrop"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setLayerContextMenu(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLayerContextMenu(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setLayerContextMenu(null);
          }}
        >
          <div
            className={`absolute min-w-[168px] overflow-hidden rounded-lg border border-outline-variant bg-surface py-1 shadow-dialog ${
              layerContextMenu.touch ? 'layer-context-menu-touch' : ''
            }`}
            data-testid="layer-context-menu"
            data-touch={layerContextMenu.touch ? 'true' : 'false'}
            role="menu"
            aria-label="图层操作"
            style={{ left: layerContextMenu.x, top: layerContextMenu.y }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="truncate border-b border-outline-variant px-3 py-1.5 text-[10px] text-on-surface-variant">
              {layerById(layerContextMenu.layerId)?.name ?? '图层操作'}
            </div>
            {onOpenAttributeTable && layerById(layerContextMenu.layerId)?.type === 'vector' && (
              <button
                type="button"
                role="menuitem"
                data-testid="layer-context-attributes"
                onClick={() => {
                  const layerId = layerContextMenu.layerId;
                  setLayerContextMenu(null);
                  onOpenAttributeTable(layerId);
                }}
                className="layer-context-item flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-on-surface hover:bg-surface-container-high"
              >
                <ThemedIcon emoji="📋" size={14} className="leading-none" />
                属性表
              </button>
            )}
            {onOpenLabelPanel && layerById(layerContextMenu.layerId)?.type === 'vector' && (
              <button
                type="button"
                role="menuitem"
                data-testid="layer-context-label"
                onClick={() => {
                  const layerId = layerContextMenu.layerId;
                  setLayerContextMenu(null);
                  onOpenLabelPanel(layerId);
                }}
                className="layer-context-item flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-on-surface hover:bg-surface-container-high"
              >
                <ThemedIcon emoji="🏷️" size={14} className="leading-none" />
                标注设置
              </button>
            )}
            {onOpenRasterAttributeTable &&
              layerById(layerContextMenu.layerId)?.type === 'raster' &&
              layerById(layerContextMenu.layerId)?.rasterData && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="layer-context-raster-attributes"
                  onClick={() => {
                    const layerId = layerContextMenu.layerId;
                    setLayerContextMenu(null);
                    onOpenRasterAttributeTable(layerId);
                  }}
                  className="layer-context-item flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-on-surface hover:bg-surface-container-high"
                >
                  <ThemedIcon emoji="📊" size={14} className="leading-none" />
                  栅格属性表
                </button>
              )}
            {onOpenRasterRamp && layerById(layerContextMenu.layerId)?.type !== 'vector' && (
              <button
                type="button"
                role="menuitem"
                data-testid="layer-context-ramp"
                onClick={() => {
                  const layerId = layerContextMenu.layerId;
                  setLayerContextMenu(null);
                  onOpenRasterRamp(layerId);
                }}
                className="layer-context-item flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-on-surface hover:bg-surface-container-high"
              >
                <ThemedIcon emoji="🎨" size={14} className="leading-none" />
                配色 / 色带设置
              </button>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* New Project Modal - rendered via Portal to body */}
      {showNewProjectModal && createPortal(
        <div 
          className="fixed inset-0 bg-on-surface/55 flex items-center justify-center z-[9999]"
          onClick={(e) => {
            // Close modal when clicking on backdrop (outside the modal content)
            if (e.target === e.currentTarget) {
              setShowNewProjectModal(false);
            }
          }}
        >
          <div 
            className="bg-surface p-4 rounded-lg w-80 shadow-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold mb-3">新建地图</h3>
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="地图名称"
              className="w-full px-3 py-2 bg-surface-container rounded text-sm mb-3 text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateProject();
                if (e.key === 'Escape') setShowNewProjectModal(false);
              }}
            />
            <div className="flex gap-2">
              <button
                onClick={handleCreateProject}
                className="flex-1 py-2 bg-primary rounded text-sm text-primary-foreground hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary"
              >
                创建
              </button>
              <button
                onClick={() => setShowNewProjectModal(false)}
                className="flex-1 py-2 bg-surface-container rounded text-sm hover:bg-surface-container-high focus:outline-none focus:ring-2 focus:ring-outline"
              >
                取消
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* New Layer Modal - rendered via Portal to body */}
      {showNewLayerModal && createPortal(
        <div 
          className="fixed inset-0 bg-on-surface/55 flex items-center justify-center z-[9999]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowNewLayerModal(false);
            }
          }}
        >
          <div 
            className="bg-surface p-4 rounded-lg w-80 shadow-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold mb-3">新建图层</h3>
            <input
              type="text"
              value={newLayerName}
              onChange={(e) => setNewLayerName(e.target.value)}
              placeholder="图层名称"
              className="w-full px-3 py-2 bg-surface-container rounded text-sm mb-3 text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddLayer();
                if (e.key === 'Escape') setShowNewLayerModal(false);
              }}
            />
            <div className="mb-3">
              <label className="text-xs text-on-surface-variant block mb-1">图层类型</label>
              <select
                value={newLayerType}
                onChange={(e) => setNewLayerType(e.target.value as 'vector' | 'raster')}
                className="w-full px-3 py-2 bg-surface-container rounded text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="vector">矢量图层</option>
                <option value="raster">栅格图层</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleAddLayer}
                className="flex-1 py-2 bg-primary rounded text-sm text-primary-foreground hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary"
              >
                创建
              </button>
              <button
                onClick={() => setShowNewLayerModal(false)}
                className="flex-1 py-2 bg-surface-container rounded text-sm hover:bg-surface-container-high focus:outline-none focus:ring-2 focus:ring-outline"
              >
                取消
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {rasterCropPrompt && (
        <RasterCropDialog
          file={rasterCropPrompt.file}
          plan={rasterCropPrompt.plan}
          kind={rasterCropPrompt.kind}
          limits={rasterCropPrompt.limits}
          onConfirm={(windowPx, factor) =>
            rasterImportResolver.current?.({ factor, windowPx })
          }
          onFullDownsample={() => {
            const ctx = rasterCropPrompt;
            setRasterCropPrompt(null);
            setRasterPlanPrompt({ fileName: ctx.fileName, kind: ctx.kind, plan: ctx.plan });
          }}
          onCancel={() => rasterImportResolver.current?.(null)}
        />
      )}

      {rasterPlanPrompt && (
        <RasterImportDialog
          plan={rasterPlanPrompt.plan}
          fileName={rasterPlanPrompt.fileName}
          kind={rasterPlanPrompt.kind}
          onConfirm={(factor) => rasterImportResolver.current?.({ factor })}
          onCancel={() => rasterImportResolver.current?.(null)}
        />
      )}

      {crsPrompt && (
        <RasterSourceCrsDialog
          fileName={crsPrompt.fileName}
          reason={crsPrompt.reason}
          onConfirm={(code) => crsResolver.current?.(code)}
          onCancel={() => crsResolver.current?.(null)}
        />
      )}

      {rasterImportProgress && (
        <div
          className="fixed bottom-6 right-6 px-3 py-2 rounded-lg bg-surface border border-outline-variant shadow-lg"
          style={{ zIndex: 9999 }}
        >
          <div className="text-xs text-on-surface max-w-56 truncate">
            正在导入 {rasterImportProgress.fileName}
          </div>
          <div className="mt-1.5 h-1.5 w-44 bg-surface-container rounded overflow-hidden">
            <div
              className="h-full bg-primary transition-[width] duration-150"
              style={{ width: `${Math.round(rasterImportProgress.ratio * 100)}%` }}
            />
          </div>
          <div className="mt-1 text-[10px] text-on-surface-variant">
            {Math.round(rasterImportProgress.ratio * 100)}%
          </div>
        </div>
      )}
    </div>
  );
}
