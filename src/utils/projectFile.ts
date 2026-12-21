/**
 * 工程文件（.minigis.json）序列化 / 反序列化。
 *
 * 保存内容：项目清单、图层（要素 + 符号 + 标注 + 子图层）、栅格/DEM 数值矩阵（内嵌）、
 * 视图（中心点 + 缩放）。样式与渲染参数全部原样保留，因为它们在 Layer 上是纯 JSON。
 *
 * 栅格存法（P0 取舍）：**内嵌矩阵**，不引用源文件。
 *   原因：图片型/文件型栅格在浏览器里只有 URL.createObjectURL 生成的临时 URL，
 *   刷新即失效，也不能序列化回原文件句柄；引用方案在本仓库既不可靠也无法还原。
 *   代价：工程文件体积随栅格像元数线性增长（Float32 → base64 后约 1.33 倍）。
 *   因此设 60 MB 上限，超限直接拒绝并提示先导出栅格再重新导入。
 *
 * 已知限制（写入 06/07 文档）：
 *   - 只有运行期文件引用的图片栅格（无 rasterData/demData）无法保存，会被跳过并提示；
 *   - 不做增量保存、不做云端存储、不记录分析历史（analysisResults 不落盘）；
 *   - 打开工程会替换当前工作区的全部项目，不与现有项目合并。
 */

import type { DEMData, Layer, MapProject } from '../types';
import type { RasterGrid } from '../types/raster';
import { normalizeLegendCustomEntries, type LegendCustomEntry } from './legendCustom';

export const PROJECT_FILE_FORMAT = 'minigis.project';
export const PROJECT_FILE_VERSION = 1;
/** 工程文件体积上限（序列化后的 UTF-8 字节数） */
export const PROJECT_FILE_MAX_BYTES = 60 * 1024 * 1024;

type SerializedRasterGrid = Omit<RasterGrid, 'data'> & { dataB64: string };
type SerializedDEM = Omit<DEMData, 'elevations'> & { elevationsB64: string };
type SerializedLayer = Omit<Layer, 'rasterData' | 'demData' | 'rasterUrl'> & {
  rasterData?: SerializedRasterGrid;
  demData?: SerializedDEM;
};

export interface ProjectFileView {
  center: [number, number];
  zoom: number;
}

export interface ProjectFilePayload {
  format: typeof PROJECT_FILE_FORMAT;
  version: number;
  savedAt: string;
  app: 'MiniGIS';
  currentProjectId: string | null;
  view: ProjectFileView | null;
  /** 布局图例中手动新增的条目（图层之外的自定义类别，如「无数据」） */
  legendCustomEntries?: LegendCustomEntry[];
  projects: SerializedProject[];
}

type SerializedProject = Omit<MapProject, 'layers'> & { layers: SerializedLayer[] };

export class ProjectFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectFileError';
  }
}

function f32ToBase64(arr: Float32Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    bin += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(bin);
}

function base64ToF32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.byteLength % 4 !== 0) {
    throw new ProjectFileError('栅格数据长度不是 4 的整数倍（Float32 结构损坏），工程文件无法解析。');
  }
  return new Float32Array(bytes.buffer, 0, bytes.byteLength / 4);
}

function demToBase64(dem: DEMData): string {
  const { width, height, elevations } = dem;
  const flat = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const row = elevations[r];
    if (!row || row.length !== width) {
      throw new ProjectFileError(`DEM 图层「${dem.width}×${dem.height}」第 ${r + 1} 行长度异常，无法写入工程文件。`);
    }
    flat.set(row, r * width);
  }
  return f32ToBase64(flat);
}

function encodeLayer(layer: Layer, warnings: string[]): SerializedLayer | null {
  const { rasterData, demData, rasterUrl, ...rest } = layer;

  if (!rasterData && !demData && rasterUrl) {
    warnings.push(`图层「${layer.name}」只有运行期文件引用（图片/外部文件），刷新后无法还原，已跳过保存。请重新导入源文件。`);
    return null;
  }

  const out: SerializedLayer = { ...rest };

  if (rasterData) {
    const { data, ...meta } = rasterData;
    if (!data || data.length !== rasterData.width * rasterData.height) {
      warnings.push(`图层「${layer.name}」的栅格矩阵长度与尺寸不一致，已跳过该图层的数值保存。`);
    } else {
      out.rasterData = { ...meta, dataB64: f32ToBase64(data) };
    }
  }

  if (demData) {
    try {
      const { elevations, ...meta } = demData;
      void elevations;
      out.demData = { ...meta, elevationsB64: demToBase64(demData) };
    } catch (err) {
      warnings.push(`图层「${layer.name}」的 DEM 矩阵异常（${(err as Error).message}），已跳过该图层的数值保存。`);
    }
  }

  return out;
}

export interface BuildProjectFileResult {
  json: string;
  bytes: number;
  warnings: string[];
}

/** 序列化整个工作区（全部项目 + 当前项目 + 视图） */
export function buildProjectFile(
  projects: MapProject[],
  currentProjectId: string | null,
  view: ProjectFileView | null,
  legendCustomEntries?: LegendCustomEntry[],
): BuildProjectFileResult {
  if (!projects || projects.length === 0) {
    throw new ProjectFileError('当前没有可保存的项目。');
  }
  const warnings: string[] = [];
  const serializedProjects: SerializedProject[] = projects.map((p) => {
    const layers = p.layers
      .map((layer) => encodeLayer(layer, warnings))
      .filter((layer): layer is SerializedLayer => layer !== null);
    return { ...p, layers, updatedAt: Date.now() };
  });

  const payload: ProjectFilePayload = {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    savedAt: new Date().toISOString(),
    app: 'MiniGIS',
    currentProjectId,
    view,
    ...(legendCustomEntries && legendCustomEntries.length > 0
      ? { legendCustomEntries: normalizeLegendCustomEntries(legendCustomEntries) }
      : {}),
    projects: serializedProjects,
  };

  const json = JSON.stringify(payload);
  const bytes = new Blob([json]).size;
  if (bytes > PROJECT_FILE_MAX_BYTES) {
    throw new ProjectFileError(
      `工程文件约 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过 ${PROJECT_FILE_MAX_BYTES / 1024 / 1024} MB 上限。` +
        '栅格矩阵是内嵌保存的，体积随像元数增长。请先删除或裁剪大栅格，或用图层行的 ⤓ 导出 GeoTIFF 后在需要时重新导入。',
    );
  }

  return { json, bytes, warnings };
}

function decodeLayer(raw: unknown): Layer {
  if (!raw || typeof raw !== 'object') throw new ProjectFileError('工程文件中存在非法图层条目。');
  const layer = raw as Record<string, unknown>;
  if (typeof layer.id !== 'string' || typeof layer.name !== 'string') {
    throw new ProjectFileError('工程文件中的图层缺少 id 或 name。');
  }
  if (!Array.isArray(layer.features)) layer.features = [];

  const raster = layer.rasterData as (Record<string, unknown> & { dataB64?: string; width?: number; height?: number }) | undefined;
  if (raster) {
    if (typeof raster.dataB64 !== 'string' || !raster.width || !raster.height) {
      throw new ProjectFileError(`图层「${layer.name as string}」的栅格数据不完整。`);
    }
    const data = base64ToF32(raster.dataB64);
    if (data.length !== raster.width * raster.height) {
      throw new ProjectFileError(
        `图层「${layer.name as string}」的栅格矩阵长度（${data.length}）与 ${raster.width}×${raster.height} 不一致。`,
      );
    }
    const { dataB64, ...meta } = raster;
    void dataB64;
    // JSON 无法表示 NaN（会被序列化成 null），这里显式还原，避免 NoData 判断失效
    const metaRecord = meta as Record<string, unknown>;
    layer.rasterData = {
      ...(meta as unknown as Omit<RasterGrid, 'data'>),
      noDataValue: typeof metaRecord.noDataValue === 'number' ? metaRecord.noDataValue : NaN,
      data,
    };
  }

  const dem = layer.demData as (Record<string, unknown> & { elevationsB64?: string; width?: number; height?: number }) | undefined;
  if (dem) {
    if (typeof dem.elevationsB64 !== 'string' || !dem.width || !dem.height) {
      throw new ProjectFileError(`图层「${layer.name as string}」的 DEM 数据不完整。`);
    }
    const flat = base64ToF32(dem.elevationsB64);
    if (flat.length !== dem.width * dem.height) {
      throw new ProjectFileError(
        `图层「${layer.name as string}」的 DEM 矩阵长度（${flat.length}）与 ${dem.width}×${dem.height} 不一致。`,
      );
    }
    const elevations: number[][] = [];
    for (let r = 0; r < dem.height; r++) {
      elevations.push(Array.from(flat.subarray(r * dem.width, (r + 1) * dem.width)));
    }
    const { elevationsB64, ...meta } = dem;
    void elevationsB64;
    const metaRecord = meta as Record<string, unknown>;
    layer.demData = {
      ...(meta as unknown as Omit<DEMData, 'elevations'>),
      noDataValue: typeof metaRecord.noDataValue === 'number' ? metaRecord.noDataValue : NaN,
      elevations,
    };
  }

  return layer as unknown as Layer;
}

export interface ParsedProjectFile {
  projects: MapProject[];
  currentProjectId: string | null;
  view: ProjectFileView | null;
  legendCustomEntries: LegendCustomEntry[];
}

/** 解析工程文件文本；结构不合法时抛 ProjectFileError（消息可直接展示） */
export function parseProjectFile(text: string): ParsedProjectFile {
  let payload: Partial<ProjectFilePayload>;
  try {
    payload = JSON.parse(text) as Partial<ProjectFilePayload>;
  } catch {
    throw new ProjectFileError('文件不是合法的 JSON，无法作为工程文件打开。');
  }
  if (payload.format !== PROJECT_FILE_FORMAT) {
    throw new ProjectFileError('该文件不是 MiniGIS 工程文件（缺少 format 标记）。');
  }
  if (typeof payload.version !== 'number' || payload.version > PROJECT_FILE_VERSION) {
    throw new ProjectFileError(
      `工程文件版本 ${String(payload.version)} 高于当前支持的版本 ${PROJECT_FILE_VERSION}，请升级后再打开。`,
    );
  }
  if (!Array.isArray(payload.projects) || payload.projects.length === 0) {
    throw new ProjectFileError('工程文件里没有任何项目。');
  }

  const projects: MapProject[] = payload.projects.map((p) => {
    const project = p as unknown as MapProject;
    if (!project || typeof project.id !== 'string' || !Array.isArray(project.layers)) {
      throw new ProjectFileError('工程文件中的项目结构不完整（缺少 id 或 layers）。');
    }
    return {
      ...project,
      name: project.name || '未命名项目',
      createdAt: project.createdAt ?? Date.now(),
      updatedAt: project.updatedAt ?? Date.now(),
      layers: project.layers.map(decodeLayer),
    };
  });

  const ids = new Set(projects.map((p) => p.id));
  const currentProjectId =
    payload.currentProjectId && ids.has(payload.currentProjectId) ? payload.currentProjectId : projects[0].id;

  const view = payload.view && Array.isArray(payload.view.center) && payload.view.center.length === 2
    ? { center: [Number(payload.view.center[0]), Number(payload.view.center[1])] as [number, number], zoom: Number(payload.view.zoom) }
    : null;
  const legendCustomEntries = normalizeLegendCustomEntries(payload.legendCustomEntries);

  if (view && (!Number.isFinite(view.center[0]) || !Number.isFinite(view.center[1]) || !Number.isFinite(view.zoom))) {
    return { projects, currentProjectId, view: null, legendCustomEntries };
  }

  return { projects, currentProjectId, view, legendCustomEntries };
}
