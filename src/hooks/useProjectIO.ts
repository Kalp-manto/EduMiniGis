/**
 * 工程输入输出（导出 GeoJSON / 栅格导出 / 保存 / 打开 / 清空）。
 * 只依赖 store 的若干字段，便于从 App.tsx 中剥离且不改变行为。
 */
import { useCallback } from 'react';
import type { AppStore } from './useAppStore';
import { exportToGeoJSON } from '../utils/dataLoader';
import { exportRasterLayer, estimateRasterExport, LARGE_EXPORT_PIXELS, type RasterExportFormat } from '../utils/rasterExport';
import { downloadBlob, downloadText, fileStamp, safeFileBase } from '../utils/download';
import { buildProjectFile, parseProjectFile } from '../utils/projectFile';
import { readCustomLegendEntriesFromLayoutConfig, writeCustomLegendEntriesToLayoutConfig } from '../utils/legendCustom';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { saveProjectRecord, type ProjectLibrarySummary } from '../utils/projectLibrary';

export type ProjectIOStore = Pick<
  AppStore,
  'layers' | 'currentProjectId' | 'projects' | 'mapCenter' | 'mapZoom' | 'loadWorkspace' | 'removeLayer'
>;

export interface ProjectIOOptions {
  /** 文件保存成功后，把同一份工程同步写入浏览器本地工程库 */
  onProjectArchived?: (summary: ProjectLibrarySummary) => void;
}

export function useProjectIO(store: ProjectIOStore, options?: ProjectIOOptions) {
  // Export handler
  const handleExport = useCallback(() => {
    const allFeatures = store.layers.flatMap((l) => l.features || []);
    if (allFeatures.length === 0) {
      alert('没有可导出的数据');
      return;
    }

    const geojson = exportToGeoJSON(allFeatures);
    const blob = new Blob([geojson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gis_export_${Date.now()}.geojson`;
    a.click();
    URL.revokeObjectURL(url);
    diagnosisBus.emit({
      projectId: store.currentProjectId || 'unknown',
      action: 'DATA_EXPORT',
      target: 'geojson_file',
      parameters: { featureCount: allFeatures.length, format: 'geojson' },
      metadata: { source: 'user' },
    });
  }, [store.layers, store.currentProjectId]);

  // 栅格成果导出（图层行 ⤓ → GeoTIFF / ASC）
  const handleExportRaster = useCallback((layerId: string, format: RasterExportFormat) => {
    const layer = store.layers.find((l) => l.id === layerId);
    if (!layer) {
      alert('找不到该图层，可能已被删除。');
      return;
    }
    const estimate = estimateRasterExport(layer, format);
    if (!estimate.ok) {
      alert(`无法导出：${estimate.error}`);
      return;
    }
    if (estimate.pixels > LARGE_EXPORT_PIXELS) {
      const mb = (estimate.bytes / 1024 / 1024).toFixed(1);
      if (!confirm(`该栅格为 ${estimate.width}×${estimate.height}（约 ${mb} MB），导出期间页面可能短暂无响应。是否继续？`)) {
        return;
      }
    }
    try {
      const outcome = exportRasterLayer(layer, format);
      const dot = outcome.filename.lastIndexOf('.');
      const stamped =
        dot > 0
          ? `${outcome.filename.slice(0, dot)}-${fileStamp()}${outcome.filename.slice(dot)}`
          : `${safeFileBase(outcome.filename)}-${fileStamp()}`;
      downloadBlob(outcome.blob, stamped);
      if (outcome.warnings.length > 0) {
        alert(`导出完成，但有以下需要注意：\n\n${outcome.warnings.map((w) => `· ${w}`).join('\n')}`);
      }
      diagnosisBus.emit({
        projectId: store.currentProjectId || 'unknown',
        action: 'DATA_EXPORT',
        target: 'raster_file',
        parameters: {
          layerId,
          format,
          width: estimate.width,
          height: estimate.height,
          pixels: estimate.pixels,
        },
        metadata: { source: 'user' },
      });
    } catch (err) {
      alert((err as Error)?.message || '栅格导出失败，原因未知。');
    }
  }, [store.layers, store.currentProjectId]);

  // 工程保存 / 打开（纯本地文件，不经后端）
  const handleSaveProject = useCallback(async () => {
    try {
      const result = buildProjectFile(store.projects, store.currentProjectId, {
        center: store.mapCenter,
        zoom: store.mapZoom,
      }, readCustomLegendEntriesFromLayoutConfig());
      const current = store.projects.find((p) => p.id === store.currentProjectId);
      const name = current?.name || 'workspace';
      downloadText(result.json, `${safeFileBase(name)}-${fileStamp()}.minigis.json`, 'application/json;charset=utf-8');

      // 同步写入浏览器本地工程库：下次打开项目时可从历史工程继续
      try {
        const layerCount = store.projects.reduce((sum, project) => sum + project.layers.length, 0);
        const summary = await saveProjectRecord({
          name,
          description:
            (current?.description ? `${current.description} · ` : '') +
            `${store.projects.length} 个地图 / ${layerCount} 个图层`,
          payload: result.json,
          projectCount: store.projects.length,
          layerCount,
        });
        options?.onProjectArchived?.(summary);
      } catch (archiveError) {
        // 工程库写入失败不影响已完成的文件下载
        console.warn('[PROJECT] 工程库写入失败:', archiveError);
      }

      if (result.warnings.length > 0) {
        alert(`工程已保存，但有以下图层未能写入：\n\n${result.warnings.map((w) => `· ${w}`).join('\n')}`);
      }
    } catch (err) {
      alert((err as Error)?.message || '保存工程失败，原因未知。');
    }
  }, [
    store.projects,
    store.currentProjectId,
    store.mapCenter,
    store.mapZoom,
    options,
  ]);

  const handleOpenProject = useCallback(async (file: File) => {
    if (!confirm(`打开「${file.name}」会替换当前工作区的全部项目，未保存的修改将丢失。是否继续？`)) return;
    try {
      const text = await file.text();
      const parsed = parseProjectFile(text);
      // 自定义图例条目随工程保存；打开工程时同步回布局配置，下次进入布局即可恢复
      writeCustomLegendEntriesToLayoutConfig(parsed.legendCustomEntries);
      store.loadWorkspace(parsed);
      diagnosisBus.emit({
        projectId: parsed.currentProjectId || 'unknown',
        action: 'PROJECT_OPEN',
        target: 'project_file',
        parameters: {
          fileName: file.name,
          projectCount: parsed.projects.length,
          layerCount: parsed.projects.reduce((n, p) => n + p.layers.length, 0),
        },
        metadata: { source: 'user' },
      });
    } catch (err) {
      alert(`打开工程失败：${(err as Error)?.message || '文件无法解析。'}`);
    }
  }, [store.loadWorkspace]);

  // Clear all handler
  const handleClearAll = useCallback(() => {
    if (confirm('确定要清空当前地图所有图层吗？')) {
      store.layers.forEach((l) => store.removeLayer(l.id));
    }
  }, [store.layers, store.removeLayer]);

  return { handleExport, handleExportRaster, handleSaveProject, handleOpenProject, handleClearAll };
}
