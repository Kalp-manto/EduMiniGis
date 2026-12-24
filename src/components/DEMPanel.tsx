import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import type { Layer, DEMRenderOptions, DEMColorScheme, DEMRenderStyle, DEMData } from '../types';
import { renderDEMToImage, suggestContourInterval, type ContourProcessingOptions as ContourOptions } from '../utils/demRenderer';
import { runContourAsync } from '../analysis/tools/contourAsync';
import { loadFile } from '../utils/dataLoader';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { getManualRasterEpsg, setManualRasterEpsg } from '../utils/raster/rasterCrs';
import { gridFromDEM, buildStats } from '../utils/raster/rasterGrid';
import { describeImportResolution } from '../utils/raster/rasterProbe';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import type { ColorStop } from '../utils/raster/rasterRender';
import type { RasterGrid } from '../types/raster';
import {
  curvatureRasterFromGrid,
  reliefRasterFromGrid,
  tpiRasterFromGrid,
  roughnessRasterFromGrid,
} from '../utils/terrain/terrainFactors';
import { distanceToFeatures } from '../utils/raster/distanceTransform';
import ProfileModal from './ProfileModal';
import { useToolCards } from '../analysis/useToolCards';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';

interface ProfileWindow {
  id: string;
  demData: DEMData | null;
  name: string;
}

interface DEMPanelProps {
  layers: Layer[];
  selectedLayerId: string | null;
  onUpdateLayer: (layerId: string, updates: Partial<Layer>) => void;
  onAddLayer: (layer: Layer) => void;
  onSelectLayer: (layerId: string) => void;
  map?: LeafletMap | null;
  onZoomToLayer?: (layerId: string) => void;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
  /** 将当前 DEM 转为可旋转的三维地形 */
  onOpen3D?: (layer: Layer) => void;
}

const STYLE_LABEL: Record<DEMRenderStyle, string> = {
  composite: '组合',
  elevation: '高程',
  hillshade: '山体阴影',
  slope: '坡度',
  aspect: '坡向',
  contour: '等高线',
};

const SCHEME_LABEL: Record<DEMColorScheme, string> = {
  terrain: '地形配色',
  earth: '大地色',
  viridis: 'Viridis',
  rainbow: '彩虹',
  redgreen: '红绿',
  grayscale: '灰度',
};

type TerrainFactorId = 'curvature-profile' | 'curvature-plan' | 'relief' | 'tpi' | 'roughness';

const TERRAIN_FACTORS: { value: TerrainFactorId; label: string; desc: string; unit: string }[] = [
  { value: 'curvature-profile', label: '剖面曲率', desc: '沿坡降方向的地表弯曲', unit: '1/m' },
  { value: 'curvature-plan', label: '平面曲率', desc: '等高线方向的辐合/发散', unit: '1/m' },
  { value: 'relief', label: '起伏度', desc: '窗口内高差', unit: 'm' },
  { value: 'tpi', label: 'TPI', desc: '中心高于/低于邻域均值', unit: 'm' },
  { value: 'roughness', label: '地表粗糙度', desc: 'Riley 地形粗糙度指数', unit: 'm' },
];

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

/** 等高线要素统计：条数、高程区间、顶点数 */
function contourStats(features: Array<{ geometry?: any; properties?: any }>) {
  let minElev = Infinity;
  let maxElev = -Infinity;
  let vertices = 0;
  for (const f of features) {
    const elevation = Number(f.properties?.elevation);
    if (Number.isFinite(elevation)) {
      minElev = Math.min(minElev, elevation);
      maxElev = Math.max(maxElev, elevation);
    }
    const geom = f.geometry;
    if (geom?.type === 'LineString') vertices += geom.coordinates?.length ?? 0;
    else if (geom?.type === 'MultiLineString') {
      for (const line of geom.coordinates ?? []) vertices += line?.length ?? 0;
    }
  }
  return {
    count: features.length,
    minElev: Number.isFinite(minElev) ? minElev : null,
    maxElev: Number.isFinite(maxElev) ? maxElev : null,
    vertices,
  };
}

/** 数值展示：非有限值显示为 - */
function formatValue(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '-';
  return v.toFixed(digits);
}

let profileSeq = 0;

const COLOR_SCHEMES: { value: DEMColorScheme; label: string }[] = [
  { value: 'terrain', label: '地形配色' },
  { value: 'earth', label: '大地色' },
  { value: 'viridis', label: 'Viridis' },
  { value: 'rainbow', label: '彩虹' },
  { value: 'redgreen', label: '红绿' },
  { value: 'grayscale', label: '灰度' },
];

const RENDER_STYLES: { value: DEMRenderStyle; label: string; desc: string }[] = [
  { value: 'composite', label: '组合', desc: '高程颜色 + 山体阴影' },
  { value: 'elevation', label: '高程', desc: '按高程值着色' },
  { value: 'hillshade', label: '山体阴影', desc: '光照立体效果' },
  { value: 'slope', label: '坡度', desc: '坡度分析图' },
  { value: 'aspect', label: '坡向', desc: '坡向分析图' },
];

export default function DEMPanel({
  layers,
  selectedLayerId,
  onUpdateLayer,
  onAddLayer,
  onSelectLayer,
  map,
  onZoomToLayer,
  onOpenGuide,
  onOpen3D,
}: DEMPanelProps) {
  const [contourInterval, setContourInterval] = useState(50);
  // 用户是否手动设置过等高距：手动设置后切换 DEM 图层不再自动覆盖
  const [manualInterval, setManualInterval] = useState(false);
  const [generating, setGenerating] = useState(false);
  // 多高程剖面窗口（可同时打开多个，各自独立）
  const [profileWindows, setProfileWindows] = useState<ProfileWindow[]>([]);
  // 是否显示"选择 DEM 数据源"弹窗（开启新的高程剖面时）
  const [showDataPicker, setShowDataPicker] = useState(false);
  const introTiffRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const { slots, pushCard, pushFailure, updateSlot } = useToolCards([
    'dem-render',
    'dem-contour',
    'dem-profile',
  ]);
  // 栅格 CRS 手动指定入口（文件未声明 CRS 或声明错误时使用；P0 只接受 4326）
  const [manualEpsg, setManualEpsgState] = useState<string>(() => {
    const v = getManualRasterEpsg();
    return v ? String(v) : '';
  });
  // 新增等高线后处理参数
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [enablePreSmoothing, setEnablePreSmoothing] = useState(false);
  const [kernelSize, setKernelSize] = useState<3 | 5 | 7>(3);
  const [enableVectorSmoothing, setEnableVectorSmoothing] = useState(false);
  const [smoothIterations, setSmoothIterations] = useState<1 | 2 | 3>(2);
  const [enableSimplification, setEnableSimplification] = useState(false);
  const [simplifyAlgo, setSimplifyAlgo] = useState<'visvalingam' | 'douglas-peucker'>('visvalingam');
  const [simplifyEpsilon, setSimplifyEpsilon] = useState(0.5);

  // 地形因子（曲率 / 起伏度 / TPI / 粗糙度）
  const [terrainFactor, setTerrainFactor] = useState<TerrainFactorId>('relief');
  const [factorRadius, setFactorRadius] = useState<1 | 2 | 3>(1);
  const [factorMsg, setFactorMsg] = useState('');
  // 到要素距离
  const [distanceLayerId, setDistanceLayerId] = useState('');
  const [distanceUnit, setDistanceUnit] = useState<'meters' | 'cells'>('meters');
  const [distanceMax, setDistanceMax] = useState('');
  const [distanceMsg, setDistanceMsg] = useState('');
  
  // 找到 DEM 类型的图层
  const demLayers = useMemo(
    () => layers.filter(l => l.type === 'dem' && l.demData),
    [layers]
  );

  // 可作为「距离」输入的矢量图层
  const vectorLayers = useMemo(
    () => layers.filter(l => l.type === 'vector' && (l.features?.length ?? 0) > 0),
    [layers]
  );
  
  // 默认选中第一个 DEM 图层，或当前选中的图层（如果是 DEM）
  const activeLayer = useMemo(() => {
    const selected = layers.find(l => l.id === selectedLayerId);
    if (selected && selected.type === 'dem' && selected.demData) {
      return selected;
    }
    return demLayers[0] || null;
  }, [layers, selectedLayerId, demLayers]);

  // 切换 DEM 图层时自动推荐等高距（用户手动设置过则不覆盖；仅按高差推荐，不因数据大而强制放大）
  const demRange = activeLayer?.demData?.stats?.range;
  useEffect(() => {
    if (manualInterval || typeof demRange !== 'number' || !Number.isFinite(demRange)) return;
    setContourInterval(suggestContourInterval(demRange));
  }, [demRange, manualInterval]);

  // ===== 多高程剖面窗口管理 =====
  const openProfile = useCallback((layer: Layer) => {
    if (!layer?.demData) return;
    const id = `profile-${++profileSeq}`;
    setProfileWindows((w) => [...w, { id, demData: layer.demData as DEMData, name: layer.name }]);
  }, []);

  /** 打开剖面弹窗同时记录一次剖面工具结果 */
  const openProfileWithRecord = useCallback(
    (layer: Layer) => {
      const data = layer?.demData;
      if (!data) return;
      openProfile(layer);
      pushCard(
        {
          tool: 'dem-profile',
          title: `地形剖面 · ${layer.name}`,
          method: `打开 ${layer.name} 的高程剖面弹窗，在图上点选起终点后沿直线采样 DEM。`,
          params: [
            { label: 'DEM 图层', value: layer.name },
            { label: '采样方式', value: '起点—终点直线采样' },
          ],
          metrics: [
            { label: 'DEM 尺寸', value: `${data.width} × ${data.height}` },
            {
              label: '高程区间',
              value: `${formatValue(data.stats.min, 1)} ~ ${formatValue(data.stats.max, 1)} m`,
            },
            { label: '有效像元', value: data.stats.validCount.toLocaleString() },
            {
              label: '像元尺寸',
              value: `${formatValue(data.cellSize.x, 6)}° × ${formatValue(data.cellSize.y, 6)}°`,
            },
          ],
          read: [
            '剖面只沿一条线采样，不能代表整片区域。',
            '起点或终点落在 NoData 上时，曲线会出现断点。',
            '像元越粗，剖面台阶感越强，微小起伏会被抹掉。',
          ],
          next: ['在弹窗内点选起终点查看曲线', '结合等高线确认端点位置', '导出剖面图用于制图'],
        },
        { layerName: layer.name }
      );
    },
    [openProfile, pushCard]
  );

  const openEmptyProfile = useCallback(() => {
    const id = `profile-${++profileSeq}`;
    setProfileWindows((w) => [...w, { id, demData: null, name: '' }]);
  }, []);

  const closeProfile = useCallback((id: string) => {
    setProfileWindows((w) => w.filter((x) => x.id !== id));
  }, []);

  // 从本地导入高程 GeoTIFF 并开启剖面窗口
  const handleImportTiff = useCallback(async (file: File) => {
    setImporting(true);
    try {
      const result = await loadFile(file);
      if ('layer' in result && result.layer?.type === 'dem' && result.layer?.demData) {
        onAddLayer(result.layer);
        if (onZoomToLayer) onZoomToLayer(result.layer.id);
        openProfile(result.layer);
        if (result.warning) window.alert(result.warning);
      } else if (!result.success) {
        window.alert(result.error || '高程数据导入失败');
      } else {
        window.alert('该文件不是有效的高程数据（GeoTIFF/ASC 等），仅支持高程数据用于高程剖面。');
      }
    } catch (e) {
      window.alert('高程数据导入失败：' + (e as Error).message);
    } finally {
      setImporting(false);
      if (introTiffRef.current) introTiffRef.current.value = '';
    }
  }, [onAddLayer, onZoomToLayer, openProfile]);
  
  if (!activeLayer || !activeLayer.demData) {
    return (
      <div className="bg-surface text-on-surface rounded-lg p-4 h-full overflow-y-auto">
        <h3 className="text-lg font-semibold mb-3">DEM 数据</h3>
        <p className="text-sm text-on-surface-variant">
          当前未加载 DEM 数据。
        </p>
        <div className="mt-3 text-xs text-on-surface-variant space-y-1">
          <p>支持的 DEM 格式：</p>
          <ul className="list-disc list-inside ml-2">
            <li>ESRI ASCII Grid (.asc/.grd)</li>
            <li>SRTM HGT (.hgt)</li>
            <li>XYZ 文本 (.xyz)</li>
            <li>GeoTIFF (.tif/.tiff，文件名含 dem/elev/srtm)</li>
          </ul>
        </div>
      </div>
    );
  }
  
  const dem = activeLayer.demData;
  const renderOptions: DEMRenderOptions = activeLayer.demRenderOptions || {
    style: 'composite',
    colorScheme: 'terrain',
    hillshadeAzimuth: 315,
    hillshadeAltitude: 45,
    verticalExaggeration: 1,
  };

  /** 派生栅格入库：同 id 的旧图层就地更新，避免重复点击堆积图层 */
  const upsertRasterLayer = (
    id: string,
    name: string,
    grid: RasterGrid,
    stops: ColorStop[]
  ): boolean => {
    const url = renderGridToImage(grid, { stops });
    if (!url) return false;
    const bounds = toBounds(grid.bbox);
    if (layers.some((l) => l.id === id)) {
      onUpdateLayer(id, { name, rasterUrl: url, rasterData: grid, bounds, visible: true });
    } else {
      onAddLayer({
        id,
        name,
        type: 'raster',
        visible: true,
        opacity: 1,
        features: [],
        rasterUrl: url,
        rasterData: grid,
        rasterKind: 'continuous',
        bounds,
      });
    }
    onSelectLayer(id);
    return true;
  };

  const handleTerrainFactor = () => {
    setFactorMsg('');
    try {
      const base = gridFromDEM(dem, activeLayer.name);
      const factor = TERRAIN_FACTORS.find((f) => f.value === terrainFactor)!;
      let grid: RasterGrid;
      let stops: ColorStop[] = PRESETS.default!;
      if (terrainFactor === 'curvature-profile' || terrainFactor === 'curvature-plan') {
        grid = curvatureRasterFromGrid(
          base,
          terrainFactor === 'curvature-profile' ? 'profile' : 'plan',
          `${activeLayer.name} ${factor.label}`
        );
        stops = PRESETS.diverging!;
      } else if (terrainFactor === 'relief') {
        grid = reliefRasterFromGrid(base, factorRadius, `${activeLayer.name} ${factor.label}`);
      } else if (terrainFactor === 'tpi') {
        grid = tpiRasterFromGrid(base, factorRadius, `${activeLayer.name} ${factor.label}`);
        stops = PRESETS.diverging!;
      } else {
        grid = roughnessRasterFromGrid(base, factorRadius, `${activeLayer.name} ${factor.label}`);
        stops = PRESETS.viridis!;
      }
      const st = buildStats(grid);
      if (!(st.validCount > 0)) {
        setFactorMsg(`${factor.label} 没有有效像元：DEM 可能过小或全为 NoData。`);
        return;
      }
      const ok = upsertRasterLayer(`dem-factor-${terrainFactor}`, `${activeLayer.name} - ${factor.label}`, grid, stops);
      setFactorMsg(
        ok
          ? `${factor.label}已生成：${st.min.toFixed(3)} ~ ${st.max.toFixed(3)} ${factor.unit}（均值 ${st.mean.toFixed(3)}）`
          : `${factor.label}渲染失败，请检查 DEM 数据。`
      );
    } catch (e) {
      setFactorMsg('计算失败：' + (e as Error).message);
    }
  };

  const handleDistance = () => {
    setDistanceMsg('');
    try {
      const target = vectorLayers.find((l) => l.id === distanceLayerId) ?? vectorLayers[0];
      if (!target) {
        setDistanceMsg('没有可用的矢量图层，请先加载点/线/面要素。');
        return;
      }
      const base = gridFromDEM(dem, activeLayer.name);
      const cap = distanceMax.trim() === '' ? undefined : Number(distanceMax);
      if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) {
        setDistanceMsg('距离上限必须是大于 0 的数字，或留空表示不设上限。');
        return;
      }
      const grid = distanceToFeatures(base, target.features, {
        unit: distanceUnit,
        maxDistance: cap,
        name: `${activeLayer.name} 到${target.name}距离`,
      });
      const st = buildStats(grid);
      const unit = distanceUnit === 'meters' ? 'm' : '像元';
      const ok = upsertRasterLayer('dem-distance', `${activeLayer.name} - 到${target.name}距离`, grid, PRESETS.viridis!);
      setDistanceMsg(
        ok
          ? `距离栅格已生成（${unit}）：0 ~ ${st.max.toFixed(1)}，均值 ${st.mean.toFixed(1)}`
          : '距离栅格渲染失败，请检查矢量范围是否覆盖 DEM。'
      );
    } catch (e) {
      setDistanceMsg('计算失败：' + (e as Error).message);
    }
  };
  
  const handleUpdateRender = (updates: Partial<DEMRenderOptions>) => {
    const startedAt = performance.now();
    const newOptions = {
      ...renderOptions,
      previewMaxSize: renderOptions.previewMaxSize ?? 1024,
      ...updates,
    };
    const newRasterUrl = renderDEMToImage(dem, newOptions);
    onUpdateLayer(activeLayer.id, {
      demRenderOptions: newOptions,
      rasterUrl: newRasterUrl,
    });
    
    // 发送诊断事件
    if (updates.style) {
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_STYLE_CHANGE',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          oldStyle: renderOptions.style,
          newStyle: updates.style,
        },
        metadata: { source: 'user' },
      });
    }
    if (updates.colorScheme) {
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_COLOR_SCHEME_CHANGE',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          oldColorScheme: renderOptions.colorScheme,
          newColorScheme: updates.colorScheme,
        },
        metadata: { source: 'user' },
      });
    }

    // 方式/配色切换属于一次明确的渲染动作，写入结果卡与历史；滑块只记录一次（在 pointerup）
    if (updates.style || updates.colorScheme) {
      recordRenderCard(newOptions, startedAt);
    }
  };

  const recordRenderCard = (options: DEMRenderOptions, startedAt: number) => {
    const hillshade = options.style === 'hillshade' || options.style === 'composite';
    const warnings: string[] = [];
    if (options.style === 'slope' || options.style === 'aspect') {
      warnings.push('这里的坡度 / 坡向只是快速渲染预览，精确统计请到「坡度坡向」面板。');
    }
    pushCard(
      {
        tool: 'dem-render',
        title: `DEM 渲染 · ${STYLE_LABEL[options.style]}`,
        method: `按「${STYLE_LABEL[options.style]}」方式渲染 ${activeLayer.name}${
          hillshade ? `，光照方位角 ${options.hillshadeAzimuth}°、高度角 ${options.hillshadeAltitude}°、垂直夸大 ${options.verticalExaggeration?.toFixed(1)}×` : ''
        }。`,
        params: [
          { label: 'DEM 图层', value: activeLayer.name },
          { label: '渲染方式', value: STYLE_LABEL[options.style] },
          { label: '配色方案', value: SCHEME_LABEL[options.colorScheme] },
          ...(hillshade
            ? [
                { label: '光照方位角', value: `${options.hillshadeAzimuth}°` },
                { label: '光照高度角', value: `${options.hillshadeAltitude}°` },
                { label: '垂直夸大', value: `${options.verticalExaggeration?.toFixed(1)}×` },
              ]
            : []),
        ],
        metrics: [
          { label: '渲染方式', value: STYLE_LABEL[options.style] },
          { label: '配色方案', value: SCHEME_LABEL[options.colorScheme] },
          { label: '高程区间', value: `${formatValue(dem.stats.min, 1)} ~ ${formatValue(dem.stats.max, 1)} m` },
          { label: '有效像元', value: dem.stats.validCount.toLocaleString() },
          {
            label: '光照参数',
            value: hillshade ? `${options.hillshadeAzimuth}° / ${options.hillshadeAltitude}°` : '不适用',
            hint: '仅山体阴影 / 组合模式生效',
          },
          {
            label: '像元尺寸',
            value: `${formatValue(dem.cellSize.x, 6)}° × ${formatValue(dem.cellSize.y, 6)}°`,
            hint: '经纬度单位；约算米请看坡度坡向卡片',
          },
        ],
        read: [
          '渲染只改变显示，不改变 DEM 原始高程值。',
          hillshade
            ? '明暗是光照模拟，不是真实日照；方位角换了亮暗面会整体翻转。'
            : '颜色映射由配色方案决定，不同配色会改变视觉对比但不改变数值。',
          '像元越粗，山脊线与阴影边缘越粗糙。',
        ],
        warnings,
        next: ['生成等高线', '做坡度 / 坡向精算', '打开剖面查看起伏', '布局制图导出'],
      },
      { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
    );
  };
  
  /**
   * 解析实际生效的等高距：
   * 若当前等高距跨越不了任何层级（startLevel > endLevel，会导致 0 条等高线），
   * 自动纠正为按数据范围推荐的间隔并提示用户
   */
  const resolveEffectiveInterval = (): number | null => {
    if (!dem) return null;
    const { min, max, range } = dem.stats;
    let interval = contourInterval > 0 ? contourInterval : suggestContourInterval(range);
    const startLevel = Math.ceil(min / interval) * interval;
    const endLevel = Math.floor(max / interval) * interval;
    if (!Number.isFinite(startLevel) || !Number.isFinite(endLevel) || startLevel > endLevel) {
      const suggested = suggestContourInterval(range);
      if (suggested !== interval) {
        alert(
          `当前等高距 ${interval}m 过大：数据高程范围为 ${min.toFixed(1)} ~ ${max.toFixed(1)}m（共 ${range.toFixed(1)}m），` +
          `该间隔下不会产生任何等高线。\n\n已自动调整等高距为 ${suggested}m。`
        );
        setContourInterval(suggested);
        setManualInterval(false);
      }
      interval = suggested;
    }
    return interval;
  };

  const handleGenerateContours = async () => {
    const startedAt = performance.now();
    setGenerating(true);
    try {
      const interval = resolveEffectiveInterval();
      if (interval == null) {
        pushFailure(
          'dem-contour',
          '等高线生成失败',
          '当前没有可用的 DEM 图层或高程数据为空。',
          [
            '先在左侧「地图管理器」加载 DEM（可用示例：杭州天目山 DEM）',
            '在 DEM 面板确认已选中要分析的 DEM 图层',
            '检查 DEM 是否大片 NoData 或高程范围为 0',
          ],
          undefined,
          { layerName: activeLayer?.name ?? '—', durationMs: performance.now() - startedAt }
        );
        return;
      }
      const contours = await runContourAsync(
        { kind: 'dem', dem },
        { intervalMode: 'manual', interval, cardTool: 'dem-contour' }
      );
      if (contours.features.length === 0) {
        pushFailure(
          'dem-contour',
          '等高线生成失败',
          `等高距 ${interval} m 下没有生成任何等高线。`,
          [
            `把等高距调小到 ${suggestContourInterval(dem.stats.range)} m 左右`,
            '换一个有高程起伏的 DEM（当前可能是平地或高程过于集中）',
            '检查 DEM 是否大片 NoData',
          ],
          `数据高程范围：${dem.stats.min.toFixed(1)} ~ ${dem.stats.max.toFixed(1)} m。`,
          { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
        );
        return;
      }
      const stats = contourStats(contours.features as any[]);
      const newLayer: Layer = {
        id: `contour-${Date.now()}`,
        name: `${activeLayer.name} - 等高线 (${interval}m)`,
        type: 'vector',
        visible: true,
        opacity: 1,
        features: contours.features.map((f, i) => ({
          ...f,
          properties: { ...(f.properties ?? {}), id: `contour-${Date.now()}-${i}` },
        })),
      };
      onAddLayer(newLayer);
      
      // 发送诊断事件
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_CONTOUR_GENERATE',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          contourInterval: interval,
          featureCount: contours.features.length,
        },
        metadata: { source: 'user' },
      });

      const warnings: string[] = [];
      pushCard(
        {
          tool: 'dem-contour',
          title: `等高线生成（${interval} m）`,
          method: `在 ${activeLayer.name} 上按 ${interval} m 等高距追踪等值线，生成新的线图层。`,
          params: [
            { label: 'DEM 图层', value: activeLayer.name },
            { label: '等高距', value: `${interval} m` },
            { label: '生成方式', value: '原始生成' },
          ],
          metrics: [
            { label: '等高距', value: `${interval} m` },
            { label: '等高线条数', value: stats.count.toLocaleString() },
            {
              label: '覆盖高程区间',
              value:
                stats.minElev != null && stats.maxElev != null
                  ? `${stats.minElev} ~ ${stats.maxElev} m`
                  : '—',
            },
            { label: '顶点数', value: stats.vertices.toLocaleString(), hint: '影响渲染与导出体积' },
          ],
          read: [
            '等高线越密代表坡度越陡，线间距突然变宽代表地形变缓。',
            '等高距过大时，线间大片区域没有信息，不能据此判断坡度。',
            '平顶/洼地的闭合小环属于正常地形表达。',
            '要素较多时自动启用高性能画布渲染，保留完整顶点、属性与导出能力。',
          ],
          warnings,
          next: ['叠加到地形底图', '用剖面校核典型断面', '做坡度坡向精算', '布局制图导出'],
        },
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      pushFailure(
        'dem-contour',
        '等高线生成失败',
        '生成过程出错：' + (e as Error).message,
        ['确认 DEM 有效像元不是全空', '把等高距调小后重试', '换一个范围更规整的 DEM'],
        undefined,
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } finally {
      setGenerating(false);
    }
  };

  // 新增：带后处理的等高线生成
  const handleGenerateContoursAdvanced = async () => {
    const startedAt = performance.now();
    setGenerating(true);
    try {
      const options: ContourOptions = {
        preSmoothing: enablePreSmoothing ? { enabled: true, kernelSize } : { enabled: false, kernelSize: 3 as const },
        vectorSmoothing: enableVectorSmoothing ? { enabled: true, iterations: smoothIterations } : { enabled: false, iterations: 2 as const },
        simplification: enableSimplification ? { enabled: true, algo: simplifyAlgo, epsilon: simplifyEpsilon } : { enabled: false, algo: 'visvalingam' as const, epsilon: 0.5 },
      };
      
      const interval = resolveEffectiveInterval();
      if (interval == null) {
        pushFailure(
          'dem-contour',
          '等高线生成失败',
          '当前没有可用的 DEM 图层或高程数据为空。',
          [
            '先在左侧「地图管理器」加载 DEM（可用示例：杭州天目山 DEM）',
            '在 DEM 面板确认已选中要分析的 DEM 图层',
            '检查 DEM 是否大片 NoData 或高程范围为 0',
          ],
          undefined,
          { layerName: activeLayer?.name ?? '—', durationMs: performance.now() - startedAt }
        );
        return;
      }
      const result = await runContourAsync(
        { kind: 'dem', dem },
        { intervalMode: 'manual', interval, ...options, cardTool: 'dem-contour' }
      );
      if (result.features.length === 0) {
        pushFailure(
          'dem-contour',
          '等高线生成失败',
          `等高距 ${interval} m 下没有生成任何等高线。`,
          [
            `把等高距调小到 ${suggestContourInterval(dem.stats.range)} m 左右`,
            '换一个有高程起伏的 DEM（当前可能是平地或高程过于集中）',
            '检查 DEM 是否大片 NoData',
          ],
          `数据高程范围：${dem.stats.min.toFixed(1)} ~ ${dem.stats.max.toFixed(1)} m。`,
          { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
        );
        return;
      }
      const stats = contourStats(result.features as any[]);
      const newLayer: Layer = {
        id: `contour-${Date.now()}`,
        name: `${activeLayer.name} - 等高线 (${interval}m${enablePreSmoothing ? ' +平滑' : ''}${enableSimplification ? ' +简化' : ''})`,
        type: 'vector',
        visible: true,
        opacity: 1,
        features: (result.features as any[]).map((f: any, i: number) => ({
          ...f,
          properties: { ...(f.properties ?? {}), id: `contour-${Date.now()}-${i}` },
        })),
      };
      onAddLayer(newLayer);
      
      // 发送增强的诊断事件
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'DEM_CONTOUR_ADVANCED',
        target: `layer_${activeLayer.id}`,
        parameters: {
          layerId: activeLayer.id,
          layerName: activeLayer.name,
          contourInterval: interval,
          preSmoothing: options.preSmoothing,
          vectorSmoothing: options.vectorSmoothing,
          simplification: options.simplification,
          nodeCountBefore: result.nodeCountBefore,
          nodeCountAfter: result.nodeCountAfter,
          featureCount: result.features.length,
        },
        metadata: { source: 'user' },
      });

      const warnings: string[] = [];
      pushCard(
        {
          tool: 'dem-contour',
          title: `等高线生成（${interval} m · 高级）`,
          method: `在 ${activeLayer.name} 上按 ${interval} m 等高距追踪等值线，并应用${
            enablePreSmoothing ? ' DEM 预平滑' : ''
          }${enableVectorSmoothing ? ' 矢量平滑' : ''}${enableSimplification ? ' 矢量简化' : ''}后处理。`,
          params: [
            { label: 'DEM 图层', value: activeLayer.name },
            { label: '等高距', value: `${interval} m` },
            { label: '预平滑', value: enablePreSmoothing ? `${kernelSize}×${kernelSize}` : '关闭' },
            { label: '矢量平滑', value: enableVectorSmoothing ? `${smoothIterations} 次` : '关闭' },
            { label: '简化', value: enableSimplification ? `${simplifyAlgo} ε=${simplifyEpsilon}` : '关闭' },
          ],
          metrics: [
            { label: '等高距', value: `${interval} m` },
            { label: '等高线条数', value: stats.count.toLocaleString() },
            {
              label: '覆盖高程区间',
              value:
                stats.minElev != null && stats.maxElev != null
                  ? `${stats.minElev} ~ ${stats.maxElev} m`
                  : '—',
            },
            {
              label: '顶点数',
              value: result.nodeCountAfter.toLocaleString(),
              hint: `处理前 ${result.nodeCountBefore.toLocaleString()}`,
            },
          ],
          read: [
            '简化会减少顶点但可能拉直小弯曲，长度统计会略变短。',
            '预平滑会让等高线更圆滑，也会抹掉微小起伏。',
            '等高距决定线的密度，先看条数是否符合预期。',
          ],
          warnings,
          next: ['叠加到地形底图', '导出为 GeoJSON', '做坡度坡向精算', '布局制图导出'],
        },
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      pushFailure(
        'dem-contour',
        '等高线生成失败',
        '生成过程出错：' + (e as Error).message,
        ['确认 DEM 有效像元不是全空', '把等高距调小后重试', '换一个范围更规整的 DEM'],
        undefined,
        { layerName: activeLayer.name, durationMs: performance.now() - startedAt }
      );
    } finally {
      setGenerating(false);
    }
  };

  // 预设方案
  const applyPreset = (preset: 'fast' | 'standard' | 'fine') => {
    setManualInterval(true);
    switch (preset) {
      case 'fast':
        setContourInterval(200);
        setEnablePreSmoothing(false);
        setEnableVectorSmoothing(false);
        setEnableSimplification(true);
        setSimplifyAlgo('visvalingam');
        setSimplifyEpsilon(1.0);
        break;
      case 'standard':
        setContourInterval(100);
        setEnablePreSmoothing(false);
        setEnableVectorSmoothing(false);
        setEnableSimplification(true);
        setSimplifyAlgo('visvalingam');
        setSimplifyEpsilon(0.5);
        break;
      case 'fine':
        setContourInterval(50);
        setEnablePreSmoothing(true);
        setKernelSize(3);
        setEnableVectorSmoothing(false);
        setEnableSimplification(false);
        break;
    }
  };
  
  return (
    <>
      <div
        className="bg-surface text-on-surface rounded-lg p-4 h-full overflow-y-auto"
        data-guide-anchor="dem-panel"
      >
        <h3 className="text-lg font-semibold mb-3">DEM 数据分析</h3>

        {onOpen3D && (
          <div className="mb-3 rounded-lg border border-primary/40 bg-primary/5 p-2.5" data-testid="dem-3d-entry">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-on-surface">DEM 三维化</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-on-surface-variant">
                  将当前 DEM 高程转为可旋转、可悬停读数、可打点的 3D 地形
                </div>
              </div>
              <button
                type="button"
                data-testid="dem-open-3d"
                onClick={() => onOpen3D(activeLayer)}
                className="shrink-0 rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                ⛰️ 3D 地形预览
              </button>
            </div>
          </div>
        )}

        {/* DEM 图层选择 */}
        {demLayers.length > 1 && (
          <div className="mb-3">
            <label className="block text-xs text-on-surface-variant mb-1">选择 DEM 图层</label>
            <select
              value={activeLayer.id}
              onChange={(e) => {
                const target = layers.find(l => l.id === e.target.value);
                if (target) {
                  onSelectLayer(target.id);
                }
              }}
              className="w-full bg-surface-container text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
            >
              {demLayers.map(l => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
        )}
        
        {/* 导入分辨率说明：降采样/裁剪导入时如实标注 */}
        {activeLayer.demData.importMeta && (
          <div className="mb-3 text-[10px] leading-relaxed text-amber-300 bg-warning/10 border border-warning/30 rounded px-2 py-1.5">
            {describeImportResolution(
              activeLayer.demData.importMeta,
              activeLayer.demData.width,
              activeLayer.demData.height,
            )}
          </div>
        )}

        {/* 基本信息 */}
        <div className="bg-surface-container rounded p-3 mb-3 text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-on-surface-variant">名称：</span>
            <span className="font-medium truncate ml-2">{activeLayer.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">格式：</span>
            <span className="font-medium uppercase">{dem.format}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">尺寸：</span>
            <span className="font-medium">{dem.width} × {dem.height}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-on-surface-variant">像元大小：</span>
            <span className="font-medium">
              {formatValue(dem.cellSize.x, 6)} × {formatValue(dem.cellSize.y, 6)}
            </span>
          </div>
        </div>
        
        {/* 高程统计 */}
        <div className="bg-surface-container rounded p-3 mb-3">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">高程统计</h4>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">最低</div>
              <div className="text-primary font-semibold">{formatValue(dem.stats.min)} m</div>
            </div>
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">最高</div>
              <div className="text-error font-semibold">{formatValue(dem.stats.max)} m</div>
            </div>
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">平均</div>
              <div className="text-success font-semibold">{formatValue(dem.stats.mean)} m</div>
            </div>
            <div className="bg-surface-container-high rounded p-2">
              <div className="text-on-surface-variant">高差</div>
              <div className="text-warning font-semibold">{formatValue(dem.stats.range)} m</div>
            </div>
          </div>
          <div className="mt-2 text-xs text-on-surface-variant">
            有效像元数：{dem.stats.validCount.toLocaleString()}
          </div>
        </div>
        
        {/* 边界范围 */}
        <div className="bg-surface-container rounded p-3 mb-3 text-xs">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">地理范围</h4>
          <div className="grid grid-cols-2 gap-1">
            <div className="text-on-surface-variant">西经：</div>
            <div>{formatValue(dem.bbox[0], 4)}</div>
            <div className="text-on-surface-variant">东经：</div>
            <div>{formatValue(dem.bbox[2], 4)}</div>
            <div className="text-on-surface-variant">南纬：</div>
            <div>{formatValue(dem.bbox[1], 4)}</div>
            <div className="text-on-surface-variant">北纬：</div>
            <div>{formatValue(dem.bbox[3], 4)}</div>
          </div>
        </div>
        
        {/* 渲染样式 */}
        <div className="bg-surface-container rounded p-3 mb-3">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">可视化样式</h4>
          <div className="space-y-2">
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">渲染方式</label>
              <select
                value={renderOptions.style}
                onChange={(e) => {
                  const newStyle = e.target.value as DEMRenderStyle;
                  handleUpdateRender({ style: newStyle });
                  
                  // 发送坡度/坡向计算诊断事件
                  if (newStyle === 'slope') {
                    diagnosisBus.emit({
                      projectId: 'project-1',
                      action: 'DEM_SLOPE_CALCULATE',
                      target: `layer_${activeLayer.id}`,
                      parameters: {
                        layerId: activeLayer.id,
                        layerName: activeLayer.name,
                      },
                      metadata: { source: 'user' },
                    });
                  } else if (newStyle === 'aspect') {
                    diagnosisBus.emit({
                      projectId: 'project-1',
                      action: 'DEM_ASPECT_CALCULATE',
                      target: `layer_${activeLayer.id}`,
                      parameters: {
                        layerId: activeLayer.id,
                        layerName: activeLayer.name,
                      },
                      metadata: { source: 'user' },
                    });
                  }
                }}
                className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
              >
                {RENDER_STYLES.map(s => (
                  <option key={s.value} value={s.value}>{s.label} - {s.desc}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">配色方案</label>
              <select
                value={renderOptions.colorScheme}
                onChange={(e) => handleUpdateRender({ colorScheme: e.target.value as DEMColorScheme })}
                className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
              >
                {COLOR_SCHEMES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
            {(renderOptions.style === 'hillshade' || renderOptions.style === 'composite') && (
              <>
                <div>
                  <label className="block text-xs text-on-surface-variant mb-1">
                    光照方位角：{renderOptions.hillshadeAzimuth}°
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={15}
                    value={renderOptions.hillshadeAzimuth}
                    onChange={(e) => handleUpdateRender({ hillshadeAzimuth: parseInt(e.target.value) })}
                    onPointerUp={() => recordRenderCard(renderOptions, performance.now())}
                    onKeyUp={() => recordRenderCard(renderOptions, performance.now())}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-xs text-on-surface-variant mb-1">
                    光照高度角：{renderOptions.hillshadeAltitude}°
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={5}
                    value={renderOptions.hillshadeAltitude}
                    onChange={(e) => handleUpdateRender({ hillshadeAltitude: parseInt(e.target.value) })}
                    onPointerUp={() => recordRenderCard(renderOptions, performance.now())}
                    onKeyUp={() => recordRenderCard(renderOptions, performance.now())}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-xs text-on-surface-variant mb-1">
                    垂直夸大：{renderOptions.verticalExaggeration?.toFixed(1)}×
                  </label>
                  <input
                    type="range"
                    min={0.5}
                    max={5}
                    step={0.1}
                    value={renderOptions.verticalExaggeration}
                    onChange={(e) => handleUpdateRender({ verticalExaggeration: parseFloat(e.target.value) })}
                    onPointerUp={() => recordRenderCard(renderOptions, performance.now())}
                    onKeyUp={() => recordRenderCard(renderOptions, performance.now())}
                    className="w-full"
                  />
                </div>
              </>
            )}
          </div>
          <AnalysisCardSlot
            slot={slots['dem-render']}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
        
        {/* 等高线生成 */}
        <div className="bg-surface-container rounded p-3 mb-3" data-case-guide="dem-contour-section">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">等高线生成</h4>
          <div className="space-y-2">
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">
                等高距 (米)
              </label>
              <input
                type="number"
                value={contourInterval}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v) && v > 0) {
                    setContourInterval(v);
                    setManualInterval(true);
                  }
                }}
                min={1}
                step={10}
                className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
              />
            </div>
            
            {/* 高级设置（新增） */}
            <div className="border border-outline-variant rounded">
              <button
                type="button"
                onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs text-on-surface-variant hover:bg-surface-container-high rounded-t transition-colors"
              >
                <span>高级设置</span>
                <span className="text-on-surface-variant">{showAdvancedSettings ? '▲' : '▼'}</span>
              </button>
              {showAdvancedSettings && (
                <div className="px-3 pb-3 pt-1 space-y-2 border-t border-outline-variant">
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-on-surface-variant">启用 DEM 预平滑</label>
                    <input
                      type="checkbox"
                      checked={enablePreSmoothing}
                      onChange={(e) => setEnablePreSmoothing(e.target.checked)}
                      className="rounded border-outline-variant text-primary focus:ring-primary"
                    />
                  </div>
                  {enablePreSmoothing && (
                    <div>
                      <label className="block text-xs text-on-surface-variant mb-1">核大小</label>
                      <select
                        value={kernelSize}
                        onChange={(e) => setKernelSize(parseInt(e.target.value) as 3 | 5 | 7)}
                        className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                      >
                        <option value={3}>3 × 3</option>
                        <option value={5}>5 × 5</option>
                        <option value={7}>7 × 7</option>
                      </select>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-on-surface-variant">启用矢量平滑</label>
                    <input
                      type="checkbox"
                      checked={enableVectorSmoothing}
                      onChange={(e) => setEnableVectorSmoothing(e.target.checked)}
                      className="rounded border-outline-variant text-primary focus:ring-primary"
                    />
                  </div>
                  {enableVectorSmoothing && (
                    <div>
                      <label className="block text-xs text-on-surface-variant mb-1">迭代次数</label>
                      <select
                        value={smoothIterations}
                        onChange={(e) => setSmoothIterations(parseInt(e.target.value) as 1 | 2 | 3)}
                        className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                      >
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                      </select>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-on-surface-variant">启用简化</label>
                    <input
                      type="checkbox"
                      checked={enableSimplification}
                      onChange={(e) => setEnableSimplification(e.target.checked)}
                      className="rounded border-outline-variant text-primary focus:ring-primary"
                    />
                  </div>
                  {enableSimplification && (
                    <div className="space-y-2">
                      <div>
                        <label className="block text-xs text-on-surface-variant mb-1">算法</label>
                        <select
                          value={simplifyAlgo}
                          onChange={(e) => setSimplifyAlgo(e.target.value as 'visvalingam' | 'douglas-peucker')}
                          className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                        >
                          <option value="visvalingam">Visvalingam</option>
                          <option value="douglas-peucker">Douglas-Peucker</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-on-surface-variant mb-1">
                          ε：{simplifyEpsilon.toFixed(1)}（× 像元面积）
                        </label>
                        <input
                          type="range"
                          min={0.1}
                          max={2.0}
                          step={0.1}
                          value={simplifyEpsilon}
                          onChange={(e) => setSimplifyEpsilon(parseFloat(e.target.value))}
                          className="w-full"
                        />
                        <p className="mt-1 text-[10px] leading-relaxed text-on-surface-variant">
                          移除面积不超过 ε × 单个像元面积的小折点，越大越简化。
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 预设按钮（新增） */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => applyPreset('fast')}
                className="text-xs bg-surface-container-high hover:bg-surface-container-highest text-on-surface py-1.5 rounded transition-colors"
              >
                快速
              </button>
              <button
                type="button"
                onClick={() => applyPreset('standard')}
                className="text-xs bg-surface-container-high hover:bg-surface-container-highest text-on-surface py-1.5 rounded transition-colors"
              >
                标准
              </button>
              <button
                type="button"
                onClick={() => applyPreset('fine')}
                className="text-xs bg-surface-container-high hover:bg-surface-container-highest text-on-surface py-1.5 rounded transition-colors"
              >
                精细
              </button>
            </div>

            {/* 原有的按钮 */}
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={handleGenerateContours}
                data-case-guide="dem-contour-run"
                disabled={generating}
                className="bg-surface-container-high hover:bg-surface-container-highest disabled:bg-surface-container text-on-surface text-sm py-1.5 rounded transition-colors"
              >
                {generating ? '生成中...' : '原始生成'}
              </button>
              <button
                onClick={handleGenerateContoursAdvanced}
                disabled={generating}
                className="bg-primary hover:bg-primary/90 disabled:bg-surface-container-highest text-primary-foreground text-sm py-1.5 rounded transition-colors"
              >
                {generating ? '生成中...' : '生成（高级）'}
              </button>
            </div>
            
            <p className="text-xs text-on-surface-variant">
              数据高程范围 {dem.stats.min.toFixed(1)} ~ {dem.stats.max.toFixed(1)}m，
              预计跨越 {contourInterval > 0 && dem.stats.range > 0 ? Math.ceil(dem.stats.range / contourInterval) : '—'} 个高程层级（实际折线条数取决于地形）
              {contourInterval > dem.stats.range && (
                <span className="block text-warning mt-1">
                  当前等高距大于高程范围，无法生成等高线，建议使用 {suggestContourInterval(dem.stats.range)}m
                </span>
              )}
            </p>
          </div>
          <AnalysisCardSlot
            slot={slots['dem-contour']}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
        
        {/* 地形因子 */}
        <div className="bg-surface-container rounded p-3 mb-3">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">地形因子</h4>
          <div className="space-y-2">
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">因子类型</label>
              <select
                value={terrainFactor}
                onChange={(e) => setTerrainFactor(e.target.value as TerrainFactorId)}
                className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
              >
                {TERRAIN_FACTORS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label} - {f.desc}</option>
                ))}
              </select>
            </div>
            {(terrainFactor === 'relief' || terrainFactor === 'tpi' || terrainFactor === 'roughness') && (
              <div>
                <label className="block text-xs text-on-surface-variant mb-1">邻域窗口</label>
                <select
                  value={factorRadius}
                  onChange={(e) => setFactorRadius(Number(e.target.value) as 1 | 2 | 3)}
                  className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                >
                  <option value={1}>3 × 3</option>
                  <option value={2}>5 × 5</option>
                  <option value={3}>7 × 7</option>
                </select>
              </div>
            )}
            <button
              onClick={handleTerrainFactor}
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground py-1.5 rounded text-sm transition-colors"
            >
              计算并添加图层
            </button>
            {factorMsg && (
              <p className="text-xs text-on-surface-variant break-words">{factorMsg}</p>
            )}
            <p className="text-xs text-on-surface-variant">
              曲率/TPI 以 0 为界双向配色；起伏度与粗糙度单位为米，像元越粗数值越平滑。
            </p>
          </div>
        </div>

        {/* 到要素距离 */}
        <div className="bg-surface-container rounded p-3 mb-3">
          <h4 className="text-sm font-semibold mb-2 text-on-surface">到要素距离</h4>
          <div className="space-y-2">
            <div>
              <label className="block text-xs text-on-surface-variant mb-1">要素图层</label>
              {vectorLayers.length === 0 ? (
                <p className="text-xs text-warning">当前没有矢量图层，请先加载点/线/面数据。</p>
              ) : (
                <select
                  value={distanceLayerId || vectorLayers[0]?.id || ''}
                  onChange={(e) => setDistanceLayerId(e.target.value)}
                  className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                >
                  {vectorLayers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}（{l.features.length} 个要素）</option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-on-surface-variant mb-1">距离单位</label>
                <select
                  value={distanceUnit}
                  onChange={(e) => setDistanceUnit(e.target.value as 'meters' | 'cells')}
                  className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                >
                  <option value="meters">米</option>
                  <option value="cells">像元</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-on-surface-variant mb-1">上限（可空）</label>
                <input
                  type="number"
                  value={distanceMax}
                  onChange={(e) => setDistanceMax(e.target.value)}
                  placeholder="不设上限"
                  min={0}
                  className="w-full bg-surface text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
                />
              </div>
            </div>
            <button
              onClick={handleDistance}
              disabled={vectorLayers.length === 0}
              className="w-full bg-surface-container-high hover:bg-surface-container-highest disabled:bg-surface-container text-on-surface py-1.5 rounded text-sm transition-colors"
            >
              计算距离栅格
            </button>
            {distanceMsg && (
              <p className="text-xs text-on-surface-variant break-words">{distanceMsg}</p>
            )}
          </div>
        </div>

        {/* 高程剖面 */}
        <div className="bg-surface-container rounded p-3 mb-3">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-sm font-semibold text-on-surface">高程剖面</h4>
            <button
              onClick={() => {
                openProfileWithRecord(activeLayer);
                diagnosisBus.emit({
                  projectId: 'project-1',
                  action: 'DEM_PROFILE_OPEN',
                  target: 'profile_modal',
                  parameters: { layerId: activeLayer.id, layerName: activeLayer.name },
                  metadata: { source: 'user' },
                });
              }}
              className="bg-primary hover:bg-primary/90 text-primary-foreground px-3 py-1 rounded text-xs transition-colors"
            >
              打开弹窗
            </button>
          </div>
          <p className="text-xs text-on-surface-variant">
            点击「打开弹窗」查看可缩放、可拖拽的详细剖面分析
          </p>
          <button
            onClick={() => setShowDataPicker(true)}
            className="w-full mt-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface py-1.5 rounded text-xs transition-colors"
          >
            ＋ 开启新的高程剖面页面
          </button>
          <AnalysisCardSlot
            slot={slots['dem-profile']}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
      </div>

      {/* 多高程剖面窗口（可同时打开多个，各自独立） */}
      {profileWindows.map((w) => (
        <ProfileModal
          key={w.id}
          demData={w.demData}
          name={w.name}
          map={map}
          onClose={() => closeProfile(w.id)}
        />
      ))}

      {/* 选择 DEM 数据源 弹窗 */}
      {showDataPicker && (
        <div className="fixed inset-0 z-[1200] bg-on-surface/55 flex items-center justify-center pointer-events-auto" onClick={() => setShowDataPicker(false)}>
          <div className="bg-surface border border-outline-variant rounded-lg shadow-dialog w-[420px] max-h-[70vh] flex flex-col pointer-events-auto" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-outline-variant flex items-center justify-between">
              <h3 className="text-on-surface font-semibold text-sm">开启新的高程剖面 — 选择 DEM 数据</h3>
              <button onClick={() => setShowDataPicker(false)} className="text-on-surface-variant hover:text-on-surface">×</button>
            </div>
            <div className="p-4 overflow-y-auto">
              {demLayers.length === 0 ? (
                <div className="text-center py-6 text-sm text-on-surface-variant">
                  <p className="mb-1">当前地图管理器中没有 DEM 数据。</p>
                  <p className="text-xs text-on-surface-variant">请先导入高程数据，或直接在下方导入 GeoTIFF 高程数据。</p>
                </div>
              ) : (
                <ul className="space-y-1 mb-2">
                  {demLayers.map((l) => (
                    <li key={l.id}>
                      <button
                        onClick={() => { openProfileWithRecord(l); setShowDataPicker(false); }}
                        className="w-full text-left px-3 py-2 rounded bg-surface-container hover:bg-primary-container text-sm text-on-surface transition-colors"
                      >
                        {l.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-2 space-y-2">
                <div className="rounded-md border border-outline-variant bg-surface-container px-2 py-1.5 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-on-surface-variant">
                    <span className="shrink-0">手动指定 EPSG</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={manualEpsg}
                      placeholder="如 4326"
                      onChange={(e) => setManualEpsgState(e.target.value)}
                      onBlur={(e) => setManualRasterEpsg(e.target.value || null)}
                      className="w-20 text-xs border border-outline-variant rounded px-1.5 py-1"
                    />
                  </div>
                  <p className="text-[11px] text-on-surface-variant">
                    作为未声明 CRS 时的默认值（含 EPSG:4326）。支持常见投影（CGCS2000 3°/6°带、
                    Xian80 2327–2390、UTM、Albers/Lambert 等），导入时自动转换到 4326；
                    手动指定后需核对位置，核对前坡度/面积等米制分析不可用。
                  </p>
                </div>
                <button
                  onClick={() => introTiffRef.current?.click()}
                  disabled={importing}
                  className="w-full bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground py-2 rounded text-sm transition-colors"
                >
                  {importing ? '正在导入…' : '导入新数据（GeoTIFF 高程）'}
                </button>
                {demLayers.length === 0 && (
                  <button
                    onClick={() => { openEmptyProfile(); setShowDataPicker(false); }}
                    className="w-full bg-surface-container hover:bg-surface-container-high text-on-surface py-2 rounded text-sm transition-colors"
                  >
                    直接打开空白剖面页（稍后导入）
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 隐藏的 GeoTIFF 高程文件选择 */}
      <input
        ref={introTiffRef}
        type="file"
        accept=".tif,.tiff,.asc,.grd"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportTiff(f);
        }}
      />
    </>
  );
}
