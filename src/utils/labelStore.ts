/**
 * 矢量标注持久化
 *
 * 图层本身不落盘（项目/图层为内存态），因此标注按「图层签名 = 类型 + 名称」持久化到
 * localStorage；当同名同类型图层被重新加载（如情景示例数据）时自动回填标注。
 * 导入字体文件体积较大，存 IndexedDB，并在启动时通过 FontFace 注册。
 */
import type { Layer, LayerLabel, LayerLabelConfig } from '../types';

const LABEL_KEY = 'gis_layer_labels_v1';
const LABEL_CONFIG_KEY = 'gis_layer_label_config_v1';

/** 图层签名：类型 + 名称（跨会话稳定，图层 id 是临时的） */
export function labelSignature(layer: Pick<Layer, 'type' | 'name'>): string {
  return `${layer.type}::${layer.name}`;
}

type LabelRecord = Record<string, LayerLabel[]>;

function readAll(): LabelRecord {
  try {
    const raw = localStorage.getItem(LABEL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LabelRecord;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(record: LabelRecord): void {
  try {
    localStorage.setItem(LABEL_KEY, JSON.stringify(record));
  } catch {
    /* 存储超限时静默失败，不影响当前会话 */
  }
}

/** 读取某图层的持久化标注（无记录返回 null，便于区分「空数组」与「未记录」） */
export function loadPersistedLabels(layer: Pick<Layer, 'type' | 'name'>): LayerLabel[] | null {
  const all = readAll();
  const list = all[labelSignature(layer)];
  return Array.isArray(list) ? list : null;
}

/** 写入某图层的标注（空数组等同于删除记录） */
export function savePersistedLabels(layer: Pick<Layer, 'type' | 'name'>, labels: LayerLabel[]): void {
  const all = readAll();
  const sig = labelSignature(layer);
  if (labels.length === 0) delete all[sig];
  else all[sig] = labels;
  writeAll(all);
}

/* ------------------------------ 字段标注配置 ------------------------------ */

type LabelConfigRecord = Record<string, LayerLabelConfig>;

function readAllConfigs(): LabelConfigRecord {
  try {
    const raw = localStorage.getItem(LABEL_CONFIG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LabelConfigRecord;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 读取某图层的自动标注配置（无记录返回 null） */
export function loadPersistedLabelConfig(
  layer: Pick<Layer, 'type' | 'name'>
): LayerLabelConfig | null {
  const cfg = readAllConfigs()[labelSignature(layer)];
  return cfg && typeof cfg === 'object' && typeof cfg.field === 'string' ? cfg : null;
}

/** 写入（或删除）某图层的自动标注配置 */
export function savePersistedLabelConfig(
  layer: Pick<Layer, 'type' | 'name'>,
  config: LayerLabelConfig | undefined
): void {
  const all = readAllConfigs();
  const sig = labelSignature(layer);
  if (!config || !config.field) delete all[sig];
  else all[sig] = config;
  try {
    localStorage.setItem(LABEL_CONFIG_KEY, JSON.stringify(all));
  } catch {
    /* 存储超限时静默失败 */
  }
}

/* ---------------------------------- 字体 ---------------------------------- */

const DB_NAME = 'gis_label_fonts';
const STORE_NAME = 'fonts';
const FONT_VERSION = 1;

export interface StoredFontMeta {
  id: string;
  family: string;
}

interface StoredFontRecord extends StoredFontMeta {
  /** 字体二进制 */
  buffer: ArrayBuffer;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, FONT_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('无法打开字体数据库'));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE_NAME, mode);
        const req = run(t.objectStore(STORE_NAME));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('字体数据库操作失败'));
        t.oncomplete = () => db.close();
      })
  );
}

/** 将字体二进制注册为可用的 CSS 字族 */
async function registerFontFace(family: string, buffer: ArrayBuffer): Promise<void> {
  const face = new FontFace(family, buffer);
  await face.load();
  document.fonts.add(face);
}

/** 列出已存字体（不含二进制） */
export async function listStoredFonts(): Promise<StoredFontMeta[]> {
  try {
    const all = (await tx<StoredFontRecord[]>('readonly', (s) => s.getAll())) ?? [];
    return all.map(({ id, family }) => ({ id, family }));
  } catch {
    return [];
  }
}

/** 导入并持久化字体文件，返回字族名 */
export async function importStoredFont(family: string, file: File): Promise<StoredFontMeta> {
  const buffer = await file.arrayBuffer();
  // 先注册再落盘：注册失败（格式不支持）则不写库
  await registerFontFace(family, buffer);
  const record: StoredFontRecord = {
    id: `font-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    family,
    buffer,
  };
  await tx('readwrite', (s) => s.put(record));
  return { id: record.id, family: record.family };
}

/** 删除已存字体（仅移除持久化记录，已注册的字族在本会话内仍可用） */
export async function deleteStoredFont(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/** 启动时注册全部已存字体，返回字族名列表 */
export async function registerStoredFonts(): Promise<string[]> {
  try {
    const all = (await tx<StoredFontRecord[]>('readonly', (s) => s.getAll())) ?? [];
    const families: string[] = [];
    for (const rec of all) {
      try {
        await registerFontFace(rec.family, rec.buffer);
        families.push(rec.family);
      } catch {
        /* 单个字体损坏时跳过 */
      }
    }
    return families;
  } catch {
    return [];
  }
}
