/**
 * PrecipitationPanel - 降水分析面板
 */
import React, { useState, useMemo } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import type { Feature, Geometry, GeoJsonProperties } from 'geojson';
import type { Layer } from '../types';
import type { InterpolationResult } from '../types';
import {
  interpolateIDW,
  renderInterpolationToImage,
  extractStationsFromGeoJSON,
  generateDemoPrecipitationData,
  calculateBBoxFromStations,
} from '../utils/precipitationAnalysis';
import { adaptPrecipToGeneric } from '../utils/isolineGenerator';
import { runContourAsync } from '../analysis/tools/contourAsync';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { gridFrom2DArray } from '../utils/raster/rasterGrid';
import { useToolCards } from '../analysis/useToolCards';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';

interface PrecipitationPanelProps {
  layers: Layer[];
  selectedLayerId: string | null;
  onAddLayer: (layer: Layer) => void;
  onUpdateLayer: (layerId: string, updates: Partial<Layer>) => void;
  onZoomToLayer?: (layerId: string) => void;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
}

const SCHEME_TEXT: Record<'precipitation' | 'rainbow' | 'blues', string> = {
  precipitation: '降水配色',
  rainbow: '彩虹色',
  blues: '蓝色系',
};

export default function PrecipitationPanel({
  layers,
  selectedLayerId,
  onAddLayer,
  onUpdateLayer,
  onZoomToLayer,
  onOpenGuide,
}: PrecipitationPanelProps) {
  const [selectedStationLayerId, setSelectedStationLayerId] = useState<string | null>(null);
  const [valueField, setValueField] = useState('precip_mm');
  const [power, setPower] = useState(2);
  const [resolution, setResolution] = useState(200);
  const [generating, setGenerating] = useState(false);
  const [colorScheme, setColorScheme] = useState<'precipitation' | 'rainbow' | 'blues'>('precipitation');
  
  // 保存插值结果，用于生成等降水量线
  const [lastInterpolationResult, setLastInterpolationResult] = useState<InterpolationResult | null>(null);
  const [contourInterval, setContourInterval] = useState(100); // 等降水量线间隔（mm）
  const [generatingContours, setGeneratingContours] = useState(false);
  const { slots, pushCard, pushFailure, updateSlot } = useToolCards([
    'precip-idw',
    'precip-isoline',
  ]);
  
  // 找到矢量图层（作为站点数据）
  const vectorLayers = useMemo(
    () => layers.filter(l => l.type === 'vector'),
    [layers]
  );

  // 加载示例数据
  const handleLoadDemoData = () => {
    const stations = generateDemoPrecipitationData();
    
    // 将站点转换为 GeoJSON 要素
    const features: Feature<Geometry, GeoJsonProperties>[] = stations.map((station, index) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [station.lng, station.lat],
      },
      properties: {
        id: station.id || `station-${index}`,
        name: station.name,
        precip_mm: station.value,
      },
    }));
    
    const newLayer: Layer = {
      id: `precip-stations-${Date.now()}`,
      name: '降水站点示例数据',
      type: 'vector',
      visible: true,
      opacity: 1,
      features,
    };
    
    onAddLayer(newLayer);
    setSelectedStationLayerId(newLayer.id);
    
    // 定位到新图层
    if (onZoomToLayer) {
      onZoomToLayer(newLayer.id);
    }
    
    // 发送诊断事件
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'PRECIP_LOAD_DEMO_DATA' as any,
      target: `layer_${newLayer.id}`,
      parameters: { stationCount: stations.length },
      metadata: { source: 'user' },
    });
  };

  // 执行插值
  const handleInterpolate = async () => {
    const startedAt = performance.now();
    setGenerating(true);
    try {
      let stations;
      const stationLayer = selectedStationLayerId
        ? layers.find(l => l.id === selectedStationLayerId)
        : undefined;
      
      if (stationLayer) {
        stations = extractStationsFromGeoJSON(stationLayer.features, valueField);
      }
      
      if (!stations || stations.length === 0) {
        pushFailure(
          'precip-idw',
          '降水插值无法执行',
          '没有可用的降水站点（有效站 0 个）。',
          [
            '点击「加载示例数据」载入降水站点',
            '或导入自己的 CSV / GeoJSON 站点数据',
            '检查「降水量字段」是否与属性表一致（如 precip_mm）',
          ],
          undefined,
          { layerName: stationLayer?.name ?? '—', durationMs: performance.now() - startedAt }
        );
        return;
      }

      if (stations.length < 3) {
        pushFailure(
          'precip-idw',
          '降水插值站点不足',
          `只有 ${stations.length} 个有效站点，IDW 至少需要 3 个。`,
          ['补充站点数据后重试', '检查字段值是否为空或非数值', '确认没有把非站点要素当成站点'],
          undefined,
          { layerName: stationLayer?.name ?? '—', durationMs: performance.now() - startedAt }
        );
        return;
      }
      
      const bbox = calculateBBoxFromStations(stations);
      const result = interpolateIDW(
        stations,
        { power, resolution },
        bbox
      );
      
      // 保存插值结果，用于后续生成等降水量线
      setLastInterpolationResult(result);
      
      const imageUrl = renderInterpolationToImage(result, colorScheme);
      
      const newLayer: Layer = {
        id: `precip-interpolated-${Date.now()}`,
        name: '降水量插值栅格',
        type: 'raster',
        visible: true,
        opacity: 0.8,
        features: [],
        rasterUrl: imageUrl,
        rasterData: gridFrom2DArray(result.data, {
          bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
          noDataValue: NaN,
          format: 'precip-interpolated',
          name: '降水量插值',
        }),
        bounds: {
          west: bbox[0],
          south: bbox[1],
          east: bbox[2],
          north: bbox[3],
        },
      };
      
      onAddLayer(newLayer);
      
      // 发送诊断事件
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'PRECIP_INTERPOLATE' as any,
        target: `layer_${newLayer.id}`,
        parameters: {
          stationCount: stations.length,
          power,
          resolution,
          minValue: result.minValue,
          maxValue: result.maxValue,
        },
        metadata: { source: 'user' },
      });

      let valid = 0;
      let total = 0;
      for (const row of result.data) {
        total += row.length;
        for (const v of row) if (Number.isFinite(v)) valid += 1;
      }
      const validRatio = total > 0 ? (valid / total) * 100 : 0;
      const warnings: string[] = [];
      if (validRatio < 90) {
        warnings.push(`有效像元占比仅 ${validRatio.toFixed(1)}%，检查站点是否都在网格范围内。`);
      }
      pushCard(
        {
          tool: 'precip-idw',
          title: '降水 IDW 插值',
          method: `用 ${stations.length} 个站点按距离反比（幂次 ${power}）插值成 ${result.width} × ${result.height} 降水网格。`,
          params: [
            { label: '站点图层', value: stationLayer?.name ?? '—' },
            { label: '数值字段', value: valueField },
            { label: '幂次', value: String(power) },
            { label: '网格分辨率', value: `${resolution} × ${resolution}` },
            { label: '配色方案', value: SCHEME_TEXT[colorScheme] },
          ],
          metrics: [
            { label: '参与站数', value: String(stations.length) },
            { label: '网格尺寸', value: `${result.width} × ${result.height}` },
            {
              label: '分析投影',
              value: `${result.epsg ?? '—'}（米制平面）`,
              hint: '距离在该投影平面内按米计算',
            },
            {
              label: '值域',
              value: `${result.minValue.toFixed(1)} ~ ${result.maxValue.toFixed(1)} mm`,
            },
            {
              label: '有效像元占比',
              value: `${validRatio.toFixed(1)}%`,
              tone: validRatio < 90 ? 'warn' : 'normal',
            },
            { label: '幂次', value: String(power), hint: '距离衰减强度' },
          ],
          read: [
            '站点之间的降水是内插示意值，不是实测。',
            '站点稀疏时，山区地形对降水的抬升效应无法体现。',
            '值域明显超出站点实测范围时，检查幂次是否过大。',
          ],
          warnings,
          next: ['生成等降水量线', '把降水栅格作为植物生态因子', '按面统计降水', '布局制图导出'],
        },
        { layerName: stationLayer?.name ?? '—', durationMs: performance.now() - startedAt }
      );
    } catch (error) {
      console.error('插值失败:', error);
      pushFailure(
        'precip-idw',
        '降水插值失败',
        '插值过程出错：' + (error as Error).message,
        ['检查站点坐标是否有效', '降低网格分辨率后重试', '确认数值字段全部可解析为数值'],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
    } finally {
      setGenerating(false);
    }
  };
  
  // 生成等降水量线
  const handleGeneratePrecipitationContours = async () => {
    const startedAt = performance.now();
    if (!lastInterpolationResult) {
      pushFailure(
        'precip-isoline',
        '等降水量线无法生成',
        '还没有可用的降水插值栅格。',
        ['先点击「生成降水插值栅格」', '确认插值结果值域有明显差异'],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
      return;
    }
    
    setGeneratingContours(true);
    try {
      // 走通用等值线实现（与 DEM 等高线共用 runContour）
      const genericRaster = adaptPrecipToGeneric(lastInterpolationResult);
      const contours = await runContourAsync(
        { kind: 'raster', raster: genericRaster },
        {
          intervalMode: 'manual',
          interval: contourInterval,
          fieldName: 'precipitation',
          unit: 'mm',
          cardTool: 'precip-isoline',
        }
      );

      if (contours.features.length === 0) {
        pushFailure(
          'precip-isoline',
          '等降水量线生成失败',
          `等值距 ${contourInterval} mm 下没有生成任何等值线。`,
          [
            '把等值线间隔调小（如 50 mm）',
            '检查降水插值栅格值域是否过窄',
            '重新生成降水栅格，确认不是全为同一数值',
          ],
          `当前值域：${lastInterpolationResult.minValue.toFixed(1)} ~ ${lastInterpolationResult.maxValue.toFixed(1)} mm。`,
          { layerName: '降水量插值栅格', durationMs: performance.now() - startedAt }
        );
        return;
      }
      
      const newLayer: Layer = {
        id: `precip-contours-${Date.now()}`,
        name: `等降水量线 (${contourInterval}mm)`,
        type: 'vector',
        visible: true,
        opacity: 1,
        features: contours.features.map((f, i) => ({
          ...f,
          id: `precip-contour-${Date.now()}-${i}`,
        })),
      };
      
      onAddLayer(newLayer);
      
      // 发送诊断事件
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'ISOLINE_GENERATE' as any,
        target: `layer_${newLayer.id}`,
        parameters: {
          fieldName: 'precipitation',
          interval: contourInterval,
          unit: 'mm',
          featureCount: contours.features.length,
        },
        metadata: { source: 'user' },
      });

      let vertices = 0;
      for (const f of contours.features) {
        const geom = f.geometry;
        if (geom?.type === 'LineString') vertices += geom.coordinates.length;
        else if (geom?.type === 'MultiLineString') {
          for (const line of geom.coordinates) vertices += line.length;
        }
      }
      const warnings: string[] = [];
      if (vertices > 100000) {
        warnings.push(`顶点数 ${vertices.toLocaleString()} 较大，渲染可能卡顿；可调大等值距。`);
      }
      pushCard(
        {
          tool: 'precip-isoline',
          title: `等降水量线（${contourInterval} mm）`,
          method: `把降水插值栅格按 ${contourInterval} mm 等值距追踪成线要素。`,
          params: [
            { label: '数据来源', value: '降水量插值栅格' },
            { label: '等值距', value: `${contourInterval} mm` },
            { label: '单位', value: 'mm' },
          ],
          metrics: [
            { label: '等值距', value: `${contourInterval} mm` },
            { label: '等值线条数', value: contours.features.length.toLocaleString() },
            {
              label: '值域',
              value: `${lastInterpolationResult.minValue.toFixed(1)} ~ ${lastInterpolationResult.maxValue.toFixed(1)} mm`,
            },
            { label: '顶点数', value: vertices.toLocaleString() },
          ],
          read: [
            '等值线只是插值面的切割，不代表真实观测等值线。',
            '站点稀疏区的等值线应视为示意，不要用于工程定量。',
            '等值距越小线越密，细节更多但也更容易碎。',
          ],
          warnings,
          next: ['叠加地形底图', '按降水分区统计', '布局制图导出'],
        },
        { layerName: '降水量插值栅格', durationMs: performance.now() - startedAt }
      );
    } catch (error) {
      console.error('等值线生成失败:', error);
      pushFailure(
        'precip-isoline',
        '等降水量线生成失败',
        '生成过程出错：' + (error as Error).message,
        ['调小等值距后重试', '确认降水栅格值域有效', '重新生成插值栅格'],
        undefined,
        { layerName: '降水量插值栅格', durationMs: performance.now() - startedAt }
      );
    } finally {
      setGeneratingContours(false);
    }
  };

  return (
    <div className="bg-surface text-on-surface rounded-lg p-4 h-full overflow-y-auto">
      <h3 className="text-lg font-semibold mb-3">降水分析</h3>
      
      {/* 数据源选择 */}
      <div className="mb-4">
        <label className="block text-xs text-on-surface-variant mb-1">降水站点图层</label>
        <select
          value={selectedStationLayerId || ''}
          onChange={(e) => setSelectedStationLayerId(e.target.value || null)}
          className="w-full bg-surface-container text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
        >
          <option value="">-- 选择或加载示例数据 --</option>
          {vectorLayers.map(layer => (
            <option key={layer.id} value={layer.id}>
              {layer.name} ({layer.features.length} 个要素)
            </option>
          ))}
        </select>
        <button
          onClick={handleLoadDemoData}
          className="mt-2 w-full bg-primary hover:bg-primary/90 text-primary-foreground text-xs py-1.5 rounded transition-colors"
        >
          <ThemedIcon name="box" emoji="📥" size={12} className="inline-block align-[-1px] mr-1" />
          加载示例数据
        </button>
      </div>
      
      {/* 字段选择 */}
      {selectedStationLayerId && (
        <div className="mb-4">
          <label className="block text-xs text-on-surface-variant mb-1">降水量字段</label>
          <input
            type="text"
            value={valueField}
            onChange={(e) => setValueField(e.target.value)}
            className="w-full bg-surface-container text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
            placeholder="precip_mm"
          />
        </div>
      )}
      
      {/* 插值设置 */}
      <div className="mb-4 space-y-3">
        <h4 className="text-sm font-semibold text-on-surface">插值设置</h4>
        
        <div>
          <label className="block text-xs text-on-surface-variant mb-1">
            幂指数 (IDW): {power}
          </label>
          <input
            type="range"
            min={1}
            max={5}
            step={0.5}
            value={power}
            onChange={(e) => setPower(parseFloat(e.target.value))}
            className="w-full"
          />
        </div>
        
        <div>
          <label className="block text-xs text-on-surface-variant mb-1">
            输出分辨率: {resolution}×{resolution}
          </label>
          <input
            type="range"
            min={100}
            max={400}
            step={50}
            value={resolution}
            onChange={(e) => setResolution(parseInt(e.target.value))}
            className="w-full"
          />
        </div>
        
        <div>
          <label className="block text-xs text-on-surface-variant mb-1">配色方案</label>
          <select
            value={colorScheme}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'precipitation' || value === 'rainbow' || value === 'blues') {
                setColorScheme(value);
                diagnosisBus.emit({
                  projectId: 'project-1',
                  action: 'PRECIP_COLOR_SCHEME_CHANGE' as any,
                  target: 'precip_panel',
                  parameters: { colorScheme: value },
                  metadata: { source: 'user' },
                });
              }
            }}
            className="w-full bg-surface-container text-on-surface rounded px-2 py-1 text-sm border border-outline-variant"
          >
            <option value="precipitation">降水配色</option>
            <option value="rainbow">彩虹色</option>
            <option value="blues">蓝色系</option>
          </select>
        </div>
      </div>
      
      {/* 生成按钮 */}
      <button
        onClick={handleInterpolate}
        disabled={generating}
        className="w-full bg-primary hover:bg-primary/90 disabled:bg-surface-container-highest disabled:text-on-surface-variant text-primary-foreground text-sm py-2 rounded transition-colors mb-4"
      >
        {generating ? (
          '插值计算中...'
        ) : (
          <>
            <ThemedIcon name="rain" emoji="🌧️" size={12} className="inline-block align-[-1px] mr-1" />
            生成降水插值栅格
          </>
        )}
      </button>
      <AnalysisCardSlot
        slot={slots['precip-idw']}
        onOpenGuide={onOpenGuide}
        onUpdateSlot={updateSlot}
      />
      
      {/* 等降水量线功能 */}
      {lastInterpolationResult && (
        <div className="mb-4 space-y-3 border-t border-outline-variant pt-4">
          <h4 className="text-sm font-semibold text-on-surface">等降水量线</h4>
          
          <div>
            <label className="block text-xs text-on-surface-variant mb-1">
              等值线间隔: {contourInterval} mm
            </label>
            <input
              type="range"
              min={20}
              max={500}
              step={10}
              value={contourInterval}
              onChange={(e) => setContourInterval(parseInt(e.target.value))}
              className="w-full"
            />
            <div className="flex justify-between text-xs text-on-surface-variant mt-1">
              <span>20mm</span>
              <span>500mm</span>
            </div>
          </div>
          
          <div className="text-xs text-on-surface-variant">
            <p>数据范围: {
              isFinite(lastInterpolationResult.minValue) 
                ? lastInterpolationResult.minValue.toFixed(1) 
                : 'N/A'
            } - {
              isFinite(lastInterpolationResult.maxValue) 
                ? lastInterpolationResult.maxValue.toFixed(1) 
                : 'N/A'
            } mm</p>
            <p>将生成约 {Math.ceil((lastInterpolationResult.maxValue - lastInterpolationResult.minValue) / contourInterval)} 条等值线</p>
          </div>
          
          <button
            onClick={handleGeneratePrecipitationContours}
            disabled={generatingContours}
            className="w-full bg-secondary hover:bg-secondary/90 disabled:bg-surface-container-highest disabled:text-on-surface-variant text-primary-foreground text-sm py-2 rounded transition-colors"
          >
            {generatingContours ? (
              '生成中等值线...'
            ) : (
              <>
                <ThemedIcon name="chart" emoji="📊" size={12} className="inline-block align-[-1px] mr-1" />
                生成等降水量线
              </>
            )}
          </button>
          <AnalysisCardSlot
            slot={slots['precip-isoline']}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
      )}
      
      {/* 说明 */}
      <div className="p-3 rounded-lg bg-surface-container/60 text-xs text-on-surface-variant">
        <p className="mb-1 flex items-center gap-1">
          <ThemedIcon name="info" emoji="💡" size={12} />
          使用说明：
        </p>
        <ul className="list-disc list-inside space-y-1">
          <li>选择包含降水站点数据的矢量图层</li>
          <li>或点击"加载示例数据"使用预置数据</li>
          <li>调整参数后点击生成插值栅格</li>
          <li>插值完成后可生成等降水量线</li>
        </ul>
      </div>
    </div>
  );
}
