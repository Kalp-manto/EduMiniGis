/**
 * 虚拟实验平台（宿主页）接收模块 —— GIS「一键导出到平板」数据接收器
 *
 * 协议版本：v1（与 GIS 平台 src/tabletBridge/protocol.ts 对应）
 * 依赖：无（纯浏览器 API）。可直接复制到对方项目，例如 src/lib/tabletReceiver.ts。
 *
 * 用法（React 示例见文件末尾注释）：
 *   const receiver = createTabletReceiver({
 *     allowedOrigins: ['https://gis.example.com'],
 *     onChange: (items) => setItems(items),
 *   });
 *   receiver.start();                 // 组件挂载：开始监听
 *   receiver.attachFrame(iframeRef.current); // iframe 加载完成后发握手
 *   receiver.getImage(id)             // 地图导出：取 JPEG dataURL
 *   receiver.removeItem(id)           // 删除单条
 *   receiver.stop()                   // 组件卸载
 *
 * 存储策略：
 *   - 评价数据（JSON，体积小）存 localStorage；
 *   - 地图图片（dataURL，体积大）存 IndexedDB，localStorage 只存元数据；
 *   - 列表上限默认 12 条，超出自动淘汰最旧一条（含图片）。
 */

export const TABLET_RECEIVER_VERSION = 1 as const;

export const MSG_BRIDGE_READY = 'minigis:bridge-ready' as const;
export const MSG_BRIDGE_HELLO = 'tms:bridge-hello' as const;
export const MSG_EXPORT = 'tms:gis-export' as const;
export const MSG_ACK = 'tms:gis-ack' as const;

export type TabletExportKind = 'evaluation' | 'map';

/** 情景评分细项（与 GIS 端 CaseScoreItem 一致） */
export interface ReceivedScoreItem {
  id: string;
  label: string;
  score: number;
  max: number;
  state: 'full' | 'partial' | 'miss';
  detail?: string;
}

/** 三段评分 */
export interface ReceivedScoreSection {
  id: 'answers' | 'completion' | 'behavior';
  label: string;
  score: number;
  max: number;
  items: ReceivedScoreItem[];
}

/** 行为摘要 */
export interface ReceivedScoreSummary {
  questionsTotal: number;
  questionsCorrect: number;
  questionsFirstTry: number;
  wrongAnswers: number;
  actsDone: number;
  actsTotal: number;
  milestones: { id: string; label: string; met: boolean }[];
  keyActions: { id: string; label: string; met: boolean }[];
  toolCategories: string[];
  errorCount: number;
  reworkCount: number;
  labelCount: number;
  durationSec: number;
  skipped: boolean;
  behaviorNotes: string[];
}

/** 一次完整评分记录 */
export interface ReceivedScoreRecord {
  id: string;
  caseSlug: string;
  caseName: string;
  finishedAt: number;
  durationSec: number;
  total: number;
  grade: 'excellent' | 'good' | 'pass' | 'improve';
  tier: 'gold' | 'silver' | 'bronze' | 'none';
  sections: ReceivedScoreSection[];
  summary: ReceivedScoreSummary;
  aiComment?: string;
  aiCommentAt?: number;
}

/** 9 因子权重与分级依据 */
export interface ReceivedFactorSpec {
  id: string;
  name: string;
  group: 'climate' | 'terrain' | 'soil';
  weight: number;
  ranges?: { min: number; max: number | null; score: number }[];
  classify?: Record<string, number>;
}

/** 最近一次综合区划统计 */
export interface ReceivedZoningSnapshot {
  ranAt: number;
  masked: boolean;
  maskLayer: string | null;
  totalPixels: number;
  beforeValid: number;
  afterValid: number;
  breaks: { min: number; max: number; score: number }[];
  factors: { id: string; name: string; weight: number }[];
  zones: { level: number; label: string; count: number; ratio: number }[];
}

/** 评价导出负载 */
export interface ReceivedEvaluationPayload {
  generatedAt: number;
  templateId: string;
  cropName: string;
  weightsSum: number;
  consistencyRatio: number;
  factors: ReceivedFactorSpec[];
  record: ReceivedScoreRecord | null;
  labels: { grade: string; tier: string } | null;
  history: { id: string; finishedAt: number; total: number; grade: string; tier: string }[];
  zoning: ReceivedZoningSnapshot | null;
}

/** 地图导出负载（image.dataUrl 不写入 localStorage，仅存 IndexedDB） */
export interface ReceivedMapPayload {
  generatedAt: number;
  title: string;
  image: { dataUrl: string; width: number; height: number; mime: 'image/jpeg' };
  map: {
    zoom: number | null;
    center: [number, number] | null;
    bounds: [[number, number], [number, number]] | null;
  };
  layers: { id: string; name: string; type: string; visible: boolean }[];
}

/** 平板端列表项 */
export interface TabletBridgeItem {
  id: string;
  kind: TabletExportKind;
  sentAt: number;
  receivedAt: number;
  title: string;
  /** kind='evaluation' 时存在 */
  evaluation?: ReceivedEvaluationPayload;
  /** kind='map' 时存在（图片通过 getImage(id) 获取） */
  map?: {
    generatedAt: number;
    title: string;
    width: number;
    height: number;
    mime: string;
    hasImage: boolean;
    map: ReceivedMapPayload['map'];
    layers: ReceivedMapPayload['layers'];
  };
}

export interface TabletReceiverOptions {
  /** 只接受这些 origin 的消息（必须包含 GIS 平台的 origin） */
  allowedOrigins: readonly string[];
  /** localStorage key，默认 tablet_bridge_items_v1 */
  storageKey?: string;
  /** 列表上限，默认 12 */
  maxItems?: number;
  /** 列表变化回调（新→旧） */
  onChange?: (items: TabletBridgeItem[]) => void;
  /** 非致命告警（存储失败等） */
  onWarn?: (message: string) => void;
}

export interface TabletReceiver {
  start(): void;
  stop(): void;
  /** 绑定 iframe 并发送握手（宿主在 iframe load 后调用；可重复调用） */
  attachFrame(iframe: HTMLIFrameElement): void;
  getItems(): TabletBridgeItem[];
  getImage(id: string): Promise<string | null>;
  removeItem(id: string): Promise<void>;
  clear(): Promise<void>;
  /** 握手是否已确认（GIS 已回发 ready） */
  isConnected(): boolean;
}

const DEFAULT_STORAGE_KEY = 'tablet_bridge_items_v1';
const DEFAULT_MAX_ITEMS = 12;
const IMAGE_DB_NAME = 'tablet_bridge_images';
const IMAGE_STORE = 'images';
const HELLO_RETRY_MS = 800;
const HELLO_RETRY_MAX = 6;
/** 收到未确认的 ready 后，距上次 hello 超过该时长才补发（毫秒） */
const HELLO_REANNOUNCE_MS = 600;
/** 保留最近的 nonce 数量（覆盖并发 hello 的响应乱序） */
const HELLO_NONCE_MAX = 8;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function readItems(key: string): TabletBridgeItem[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is TabletBridgeItem => {
      if (!isObject(item)) return false;
      return typeof item.id === 'string' && (item.kind === 'evaluation' || item.kind === 'map');
    });
  } catch {
    return [];
  }
}

function writeItems(key: string, items: TabletBridgeItem[]): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch (error) {
    console.warn('[tabletReceiver] 列表持久化失败:', error);
    return false;
  }
}

function openImageDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(IMAGE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function idbPut(db: IDBDatabase, key: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, 'readwrite');
    tx.objectStore(IMAGE_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
  });
}

function idbGet(db: IDBDatabase, key: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, 'readonly');
    const request = tx.objectStore(IMAGE_STORE).get(key);
    request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB get failed'));
  });
}

function idbDelete(db: IDBDatabase, keys: string[]): Promise<void> {
  if (keys.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, 'readwrite');
    keys.forEach((key) => tx.objectStore(IMAGE_STORE).delete(key));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
  });
}

/** 规范化评价标题，便于平板列表展示 */
function evaluationTitle(payload: ReceivedEvaluationPayload): string {
  const record = payload.record;
  if (record) return `${record.caseName} · ${record.total} 分（${payload.labels?.grade ?? ''}）`;
  return `${payload.cropName} · 暂无评分`;
}

/** 校验并构建评价列表项 */
function toEvaluationItem(
  base: { id: string; sentAt: number; receivedAt: number },
  payload: unknown,
): TabletBridgeItem | null {
  if (!isObject(payload)) return null;
  const evaluation = payload as unknown as ReceivedEvaluationPayload;
  if (!Array.isArray(evaluation.factors)) return null;
  return {
    ...base,
    kind: 'evaluation',
    title: evaluationTitle(evaluation),
    evaluation,
  };
}

/** 校验并构建地图列表项（图片另行入库） */
function toMapItem(
  base: { id: string; sentAt: number; receivedAt: number },
  payload: unknown,
): { item: TabletBridgeItem; dataUrl: string } | null {
  if (!isObject(payload)) return null;
  const map = payload as unknown as ReceivedMapPayload;
  if (!isObject(map.image) || typeof map.image.dataUrl !== 'string') return null;
  if (!map.image.dataUrl.startsWith('data:image/')) return null;
  const item: TabletBridgeItem = {
    ...base,
    kind: 'map',
    title: map.title || '地图布局',
    map: {
      generatedAt: typeof map.generatedAt === 'number' ? map.generatedAt : base.receivedAt,
      title: map.title || '地图布局',
      width: map.image.width,
      height: map.image.height,
      mime: map.image.mime || 'image/jpeg',
      hasImage: true,
      map: map.map ?? { zoom: null, center: null, bounds: null },
      layers: Array.isArray(map.layers) ? map.layers : [],
    },
  };
  return { item, dataUrl: map.image.dataUrl };
}

/**
 * 创建接收器。注意：同一页面只需创建一个实例，重复创建会导致同一消息被多次写入。
 */
export function createTabletReceiver(options: TabletReceiverOptions): TabletReceiver {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const allowedOrigins = new Set(options.allowedOrigins.filter(Boolean));

  let items: TabletBridgeItem[] = readItems(storageKey);
  let started = false;
  let connected = false;
  let helloCount = 0;
  let helloNonce: string | null = null;
  let lastHelloAt = 0;
  const helloNonces: string[] = [];
  let helloTimer: number | null = null;
  let frame: HTMLIFrameElement | null = null;
  let frameLoadHandler: (() => void) | null = null;
  let imageDb: IDBDatabase | null = null;

  const warn = (message: string): void => {
    console.warn('[tabletReceiver]', message);
    options.onWarn?.(message);
  };

  const emit = (): void => {
    options.onChange?.(items);
  };

  const ensureDb = async (): Promise<IDBDatabase | null> => {
    if (imageDb) return imageDb;
    try {
      imageDb = await openImageDb();
      return imageDb;
    } catch (error) {
      warn(`图片存储不可用：${(error as Error).message}`);
      return null;
    }
  };

  /** 删除指定 id 的图片（列表溢出淘汰 / 删除单条时复用） */
  const purgeImages = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    const db = await ensureDb();
    if (!db) return;
    try {
      await idbDelete(db, ids);
    } catch (error) {
      warn(`清理地图图片失败：${(error as Error).message}`);
    }
  };

  /** 截断到上限并清理被淘汰条目的图片 */
  const capItems = (): string[] => {
    const removed = items.slice(maxItems);
    if (removed.length > 0) items = items.slice(0, maxItems);
    return removed.map((item) => item.id);
  };

  const sendAck = (source: MessageEventSource | null, origin: string, id: string, ok: boolean, reason?: string): void => {
    if (!source) return;
    try {
      (source as Window).postMessage(
        { type: MSG_ACK, version: TABLET_RECEIVER_VERSION, id, ok, reason },
        origin === 'null' ? '*' : origin,
      );
    } catch (error) {
      warn(`ack 发送失败：${(error as Error).message}`);
    }
  };

  const postHello = (targetOrigin: string): void => {
    const target = frame?.contentWindow ?? null;
    if (!target) return;
    helloNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    helloNonces.push(helloNonce);
    if (helloNonces.length > HELLO_NONCE_MAX) helloNonces.shift();
    lastHelloAt = Date.now();
    try {
      target.postMessage(
        { type: MSG_BRIDGE_HELLO, version: TABLET_RECEIVER_VERSION, host: 'virtual-lab', nonce: helloNonce },
        targetOrigin,
      );
      helloCount += 1;
    } catch (error) {
      warn(`握手消息发送失败：${(error as Error).message}`);
    }
  };

  const clearHelloTimer = (): void => {
    if (helloTimer !== null) {
      window.clearTimeout(helloTimer);
      helloTimer = null;
    }
  };

  /** 未确认前每 0.8s 补发一次 hello（最多 6 次） */
  const scheduleHelloRetry = (targetOrigin: string): void => {
    if (connected) return;
    clearHelloTimer();
    if (helloCount >= HELLO_RETRY_MAX) return;
    helloTimer = window.setTimeout(() => {
      postHello(targetOrigin);
      scheduleHelloRetry(targetOrigin);
    }, HELLO_RETRY_MS);
  };

  const sendHello = (targetOrigin?: string): void => {
    if (!frame) return;
    const origin = targetOrigin ?? originOf(frame.src);
    postHello(origin);
    scheduleHelloRetry(origin);
  };

  const handleMessage = (event: MessageEvent): void => {
    if (!allowedOrigins.has(event.origin)) return;
    // 绑定了 iframe 时，只接受该 iframe 的消息，防止同源其他窗口伪造
    if (frame && event.source && event.source !== frame.contentWindow) return;
    const data: unknown = event.data;
    if (!isObject(data)) return;

    if (data.type === MSG_BRIDGE_READY && data.version === TABLET_RECEIVER_VERSION) {
      if (connected) return;
      const replyTo = typeof data.replyTo === 'string' ? data.replyTo : null;
      if (replyTo && helloNonces.includes(replyTo)) {
        // GIS 回显了本次 hello 的 nonce → 握手闭环确认
        connected = true;
        clearHelloTimer();
        emit();
        return;
      }
      // 未确认的 ready（GIS 主动广播、或本次 hello 丢失）：按时间间隔补发 hello
      if (Date.now() - lastHelloAt >= HELLO_REANNOUNCE_MS) {
        helloCount = 0;
        sendHello(event.origin === 'null' ? '*' : event.origin);
      }
      return;
    }

    if (data.type !== MSG_EXPORT || data.version !== TABLET_RECEIVER_VERSION) return;
    const id = typeof data.id === 'string' ? data.id : '';
    const kind: TabletExportKind | null = data.kind === 'evaluation' || data.kind === 'map' ? data.kind : null;
    if (!id || !kind || !('payload' in data)) {
      sendAck(event.source, event.origin, id, false, 'invalid-payload');
      return;
    }

    const base = {
      id,
      sentAt: typeof data.sentAt === 'number' ? data.sentAt : Date.now(),
      receivedAt: Date.now(),
    };

    // 去重：同一 id 重复发送只确认，不重复入库
    const existing = items.find((item) => item.id === id);
    if (existing) {
      sendAck(event.source, event.origin, id, true);
      return;
    }

    if (kind === 'evaluation') {
      const item = toEvaluationItem(base, data.payload);
      if (!item) {
        sendAck(event.source, event.origin, id, false, 'invalid-payload');
        return;
      }
      items = [item, ...items];
      const removedIds = capItems();
      if (!writeItems(storageKey, items)) {
        sendAck(event.source, event.origin, id, false, 'storage-failed');
        return;
      }
      if (removedIds.length > 0) void purgeImages(removedIds);
      emit();
      sendAck(event.source, event.origin, id, true);
      return;
    }

    const mapResult = toMapItem(base, data.payload);
    if (!mapResult) {
      sendAck(event.source, event.origin, id, false, 'invalid-payload');
      return;
    }
    void (async () => {
      items = [mapResult.item, ...items];
      const removedIds = capItems();
      if (!writeItems(storageKey, items)) {
        sendAck(event.source, event.origin, id, false, 'storage-failed');
        return;
      }
      if (removedIds.length > 0) void purgeImages(removedIds);

      const db = await ensureDb();
      if (db) {
        try {
          await idbPut(db, id, mapResult.dataUrl);
        } catch (error) {
          warn(`地图图片入库失败：${(error as Error).message}`);
          mapResult.item.map!.hasImage = false;
          writeItems(storageKey, items);
        }
      } else {
        mapResult.item.map!.hasImage = false;
        writeItems(storageKey, items);
      }
      emit();
      sendAck(event.source, event.origin, id, true);
    })();
  };

  return {
    start(): void {
      if (started) return;
      started = true;
      window.addEventListener('message', handleMessage);
      void ensureDb();
    },

    stop(): void {
      if (!started) return;
      started = false;
      window.removeEventListener('message', handleMessage);
      clearHelloTimer();
      if (frame && frameLoadHandler) {
        frame.removeEventListener('load', frameLoadHandler);
      }
      frame = null;
      frameLoadHandler = null;
    },

    attachFrame(iframe: HTMLIFrameElement): void {
      if (frame && frameLoadHandler) {
        frame.removeEventListener('load', frameLoadHandler);
      }
      frame = iframe;
      helloCount = 0;
      helloNonces.length = 0;
      connected = false;
      frameLoadHandler = () => {
        // iframe 重载后旧 nonce 全部作废，重新开始握手
        helloCount = 0;
        helloNonces.length = 0;
        sendHello();
      };
      iframe.addEventListener('load', frameLoadHandler);
      // iframe 已经加载完成时 load 不会再触发，立即发一次
      sendHello();
    },

    getItems(): TabletBridgeItem[] {
      return items.map((item) => ({ ...item }));
    },

    async getImage(id: string): Promise<string | null> {
      const db = await ensureDb();
      if (!db) return null;
      try {
        return await idbGet(db, id);
      } catch (error) {
        warn(`读取地图图片失败：${(error as Error).message}`);
        return null;
      }
    },

    async removeItem(id: string): Promise<void> {
      items = items.filter((item) => item.id !== id);
      writeItems(storageKey, items);
      emit();
      const db = await ensureDb();
      if (db) {
        try {
          await idbDelete(db, [id]);
        } catch (error) {
          warn(`删除地图图片失败：${(error as Error).message}`);
        }
      }
    },

    async clear(): Promise<void> {
      const ids = items.map((item) => item.id);
      items = [];
      writeItems(storageKey, items);
      emit();
      const db = await ensureDb();
      if (db) {
        try {
          await idbDelete(db, ids);
        } catch (error) {
          warn(`清空地图图片失败：${(error as Error).message}`);
        }
      }
    },

    isConnected(): boolean {
      return connected;
    },
  };
}

function originOf(url: string): string {
  try {
    return new URL(url, window.location.href).origin;
  } catch {
    return '*';
  }
}

/*
 * —— React 接入示例 ——
 *
 * const receiverRef = useRef<TabletReceiver | null>(null);
 * const [items, setItems] = useState<TabletBridgeItem[]>([]);
 * const iframeRef = useRef<HTMLIFrameElement>(null);
 *
 * useEffect(() => {
 *   const receiver = createTabletReceiver({
 *     allowedOrigins: ['https://gis.example.com'],
 *     onChange: setItems,
 *   });
 *   receiverRef.current = receiver;
 *   receiver.start();
 *   if (iframeRef.current) receiver.attachFrame(iframeRef.current);
 *   return () => receiver.stop();
 * }, []);
 *
 * 地图图片展示：
 *   const url = await receiverRef.current?.getImage(item.id);
 *   <img src={url ?? ''} alt={item.title} />
 */
