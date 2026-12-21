/**
 * 浏览器本地工程库（IndexedDB）。
 *
 * 工程内容完全复用 .minigis.json 的序列化结果，因此图层、样式、标注、栅格矩阵与
 * 视图状态都能原样恢复；这里只增加「名称 / 描述 / 保存时间」等检索元信息。
 *
 * 元信息与工程正文分两个 store 存放：启动时列出历史工程只读元信息，
 * 不把可能很大的工程正文（栅格矩阵内嵌）全部载入内存。
 * 不依赖服务端；File System Access API 仅用于用户主动导出文件，工程库本身用 IndexedDB。
 */

export interface ProjectLibraryRecord {
  id: string;
  name: string;
  description: string;
  savedAt: number;
  bytes: number;
  projectCount: number;
  layerCount: number;
  payload: string;
}

export type ProjectLibrarySummary = Omit<ProjectLibraryRecord, 'payload'>;

export interface SaveProjectRecordInput {
  name: string;
  description?: string;
  payload: string;
  projectCount: number;
  layerCount: number;
}

const DB_NAME = 'minigis_project_library';
const DB_VERSION = 2;
const META_STORE = 'project_meta';
const PAYLOAD_STORE = 'project_payload';

interface PayloadRecord {
  id: string;
  payload: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法使用本地工程库。'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(PAYLOAD_STORE)) {
        db.createObjectStore(PAYLOAD_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('无法打开本地工程库。'));
    };
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('本地工程库写入失败。'));
    tx.onabort = () => reject(tx.error ?? new Error('本地工程库操作已中止。'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地工程库读取失败。'));
  });
}

function makeId(): string {
  return `prj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 列出工程库条目（只读元信息，不加载工程正文） */
export async function listProjectRecords(): Promise<ProjectLibrarySummary[]> {
  const db = await openDb();
  const tx = db.transaction(META_STORE, 'readonly');
  const all = await requestResult(tx.objectStore(META_STORE).getAll() as IDBRequest<ProjectLibrarySummary[]>);
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveProjectRecord(input: SaveProjectRecordInput): Promise<ProjectLibrarySummary> {
  const id = makeId();
  const summary: ProjectLibrarySummary = {
    id,
    name: input.name || '未命名工程',
    description: input.description ?? '',
    savedAt: Date.now(),
    bytes: new Blob([input.payload]).size,
    projectCount: input.projectCount,
    layerCount: input.layerCount,
  };
  const payloadRecord: PayloadRecord = { id, payload: input.payload };

  const db = await openDb();
  const tx = db.transaction([META_STORE, PAYLOAD_STORE], 'readwrite');
  tx.objectStore(META_STORE).put(summary);
  tx.objectStore(PAYLOAD_STORE).put(payloadRecord);
  await txDone(tx);
  return summary;
}

export async function readProjectRecord(id: string): Promise<ProjectLibraryRecord | null> {
  const db = await openDb();
  const tx = db.transaction([META_STORE, PAYLOAD_STORE], 'readonly');
  const summary = await requestResult(
    tx.objectStore(META_STORE).get(id) as IDBRequest<ProjectLibrarySummary | undefined>,
  );
  if (!summary) return null;
  const payloadRecord = await requestResult(
    tx.objectStore(PAYLOAD_STORE).get(id) as IDBRequest<PayloadRecord | undefined>,
  );
  if (!payloadRecord?.payload) return null;
  return { ...summary, payload: payloadRecord.payload };
}

export async function deleteProjectRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META_STORE, PAYLOAD_STORE], 'readwrite');
  tx.objectStore(META_STORE).delete(id);
  tx.objectStore(PAYLOAD_STORE).delete(id);
  await txDone(tx);
}
