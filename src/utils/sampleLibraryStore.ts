/**
 * 用户示例数据库（浏览器本地 IndexedDB）。
 *
 * 结构：
 *  - databases：库元信息 + 数据项元信息（不含二进制）；
 *  - blobs：数据项 id → Blob（本地导入的原始文件）。
 *
 * 只依赖浏览器原生 IndexedDB，不引入服务端依赖；不可用环境下所有方法
 * 返回空结果或抛出带中文说明的错误，由调用方展示。
 */

/** 地区层级：只用纯文本名称 + 行政区代码，不涉及任何边界几何或坐标 */
export type RegionLevel = 'province' | 'city' | 'county';

export interface RegionTag {
  level: RegionLevel;
  name: string;
  code: string;
}

export interface SampleLibraryItemMeta {
  id: string;
  name: string;
  description: string;
  category: string;
  format: string;
  sizeKB: number;
  filename: string;
  mime: string;
  fields: string[];
  /** 用户保存时打的地区分类标签（省 / 市 / 区县，名称 + 代码） */
  regionTags?: RegionTag[];
  addedAt: number;
}

export interface SampleLibraryDatabase {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  items: SampleLibraryItemMeta[];
}

const DB_NAME = 'minigis_sample_library';
const DB_VERSION = 1;
const DB_STORE = 'databases';
const BLOB_STORE = 'blobs';

interface BlobRecord {
  id: string;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法保存本地数据库。'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('无法打开本地示例数据库。'));
    };
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('本地数据库写入失败。'));
    tx.onabort = () => reject(tx.error ?? new Error('本地数据库操作已中止。'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地数据库读取失败。'));
  });
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function stripExt(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

function inferMeta(filename: string): { category: string; format: string } {
  const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
  const raster = new Set(['tif', 'tiff', 'gtiff', 'asc', 'img', 'png', 'jpg', 'jpeg', 'dem', 'grd']);
  const vector = new Set(['geojson', 'json', 'kml', 'gpx', 'shp', 'topojson', 'topo']);
  if (raster.has(ext)) return { category: '本地栅格', format: ext.toUpperCase() };
  if (vector.has(ext)) return { category: '本地矢量', format: ext === 'json' ? 'GeoJSON' : ext.toUpperCase() };
  return { category: '本地文件', format: ext ? ext.toUpperCase() : '未知' };
}

export async function listDatabases(): Promise<SampleLibraryDatabase[]> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, 'readonly');
  const all = await requestResult(tx.objectStore(DB_STORE).getAll() as IDBRequest<SampleLibraryDatabase[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createDatabase(name: string, description = ''): Promise<SampleLibraryDatabase> {
  const now = Date.now();
  const database: SampleLibraryDatabase = {
    id: makeId('sdb'),
    name,
    description,
    createdAt: now,
    updatedAt: now,
    items: [],
  };
  const db = await openDb();
  const tx = db.transaction(DB_STORE, 'readwrite');
  tx.objectStore(DB_STORE).put(database);
  await txDone(tx);
  return database;
}

export async function updateDatabase(
  id: string,
  patch: Partial<Pick<SampleLibraryDatabase, 'name' | 'description'>>,
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, 'readwrite');
  const store = tx.objectStore(DB_STORE);
  const current = await requestResult(store.get(id) as IDBRequest<SampleLibraryDatabase | undefined>);
  if (!current) throw new Error('数据库不存在或已被删除。');
  store.put({ ...current, ...patch, updatedAt: Date.now() });
  await txDone(tx);
}

export async function deleteDatabase(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([DB_STORE, BLOB_STORE], 'readwrite');
  const dbStore = tx.objectStore(DB_STORE);
  const blobStore = tx.objectStore(BLOB_STORE);
  const current = await requestResult(dbStore.get(id) as IDBRequest<SampleLibraryDatabase | undefined>);
  if (current) {
    for (const item of current.items) blobStore.delete(item.id);
    dbStore.delete(id);
  }
  await txDone(tx);
}

export async function addItems(
  databaseId: string,
  files: File[],
  regionTags: RegionTag[] = [],
): Promise<number> {
  if (files.length === 0) return 0;
  const db = await openDb();
  const tx = db.transaction([DB_STORE, BLOB_STORE], 'readwrite');
  const dbStore = tx.objectStore(DB_STORE);
  const blobStore = tx.objectStore(BLOB_STORE);
  const current = await requestResult(dbStore.get(databaseId) as IDBRequest<SampleLibraryDatabase | undefined>);
  if (!current) throw new Error('目标数据库不存在或已被删除。');

  const added: SampleLibraryItemMeta[] = [];
  for (const file of files) {
    const meta = inferMeta(file.name);
    const item: SampleLibraryItemMeta = {
      id: makeId('item'),
      name: stripExt(file.name),
      description: `本地导入 · ${file.name}`,
      category: meta.category,
      format: meta.format,
      sizeKB: Math.max(0, Math.round((file.size / 1024) * 10) / 10),
      filename: file.name,
      mime: file.type || 'application/octet-stream',
      fields: [],
      regionTags: regionTags.length > 0 ? regionTags : undefined,
      addedAt: Date.now(),
    };
    added.push(item);
    blobStore.put({ id: item.id, blob: file } satisfies BlobRecord);
  }
  dbStore.put({ ...current, items: [...current.items, ...added], updatedAt: Date.now() });
  await txDone(tx);
  return added.length;
}

export async function removeItem(databaseId: string, itemId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([DB_STORE, BLOB_STORE], 'readwrite');
  const dbStore = tx.objectStore(DB_STORE);
  const current = await requestResult(dbStore.get(databaseId) as IDBRequest<SampleLibraryDatabase | undefined>);
  if (!current) throw new Error('数据库不存在或已被删除。');
  dbStore.put({
    ...current,
    items: current.items.filter((item) => item.id !== itemId),
    updatedAt: Date.now(),
  });
  tx.objectStore(BLOB_STORE).delete(itemId);
  await txDone(tx);
}

/** 读取数据项原始文件（用于生成临时 URL 交给地图加载器） */
export async function readItemFile(databaseId: string, itemId: string): Promise<File> {
  const db = await openDb();
  const tx = db.transaction([DB_STORE, BLOB_STORE], 'readonly');
  const current = await requestResult(
    tx.objectStore(DB_STORE).get(databaseId) as IDBRequest<SampleLibraryDatabase | undefined>,
  );
  const meta = current?.items.find((item) => item.id === itemId);
  if (!meta) throw new Error('数据项不存在或已被删除。');
  const record = await requestResult(
    tx.objectStore(BLOB_STORE).get(itemId) as IDBRequest<BlobRecord | undefined>,
  );
  if (!record?.blob) throw new Error('数据项文件缺失，请重新导入。');
  return new File([record.blob], meta.filename, { type: meta.mime });
}
