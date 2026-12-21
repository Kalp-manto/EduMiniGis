const TABLET_RECEIVER_VERSION = 1;
const MSG_BRIDGE_READY = "minigis:bridge-ready";
const MSG_BRIDGE_HELLO = "tms:bridge-hello";
const MSG_EXPORT = "tms:gis-export";
const MSG_ACK = "tms:gis-ack";
const DEFAULT_STORAGE_KEY = "tablet_bridge_items_v1";
const DEFAULT_MAX_ITEMS = 12;
const IMAGE_DB_NAME = "tablet_bridge_images";
const IMAGE_STORE = "images";
const HELLO_RETRY_MS = 800;
const HELLO_RETRY_MAX = 6;
const HELLO_REANNOUNCE_MS = 600;
const HELLO_NONCE_MAX = 8;
function isObject(v) {
  return typeof v === "object" && v !== null;
}
function readItems(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => {
      if (!isObject(item)) return false;
      return typeof item.id === "string" && (item.kind === "evaluation" || item.kind === "map");
    });
  } catch {
    return [];
  }
}
function writeItems(key, items) {
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch (error) {
    console.warn("[tabletReceiver] \u5217\u8868\u6301\u4E45\u5316\u5931\u8D25:", error);
    return false;
  }
}
function openImageDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(IMAGE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}
function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readwrite");
    tx.objectStore(IMAGE_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
  });
}
function idbGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readonly");
    const request = tx.objectStore(IMAGE_STORE).get(key);
    request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB get failed"));
  });
}
function idbDelete(db, keys) {
  if (keys.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readwrite");
    keys.forEach((key) => tx.objectStore(IMAGE_STORE).delete(key));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
  });
}
function evaluationTitle(payload) {
  const record = payload.record;
  if (record) return `${record.caseName} \xB7 ${record.total} \u5206\uFF08${payload.labels?.grade ?? ""}\uFF09`;
  return `${payload.cropName} \xB7 \u6682\u65E0\u8BC4\u5206`;
}
function toEvaluationItem(base, payload) {
  if (!isObject(payload)) return null;
  const evaluation = payload;
  if (!Array.isArray(evaluation.factors)) return null;
  return {
    ...base,
    kind: "evaluation",
    title: evaluationTitle(evaluation),
    evaluation
  };
}
function toMapItem(base, payload) {
  if (!isObject(payload)) return null;
  const map = payload;
  if (!isObject(map.image) || typeof map.image.dataUrl !== "string") return null;
  if (!map.image.dataUrl.startsWith("data:image/")) return null;
  const item = {
    ...base,
    kind: "map",
    title: map.title || "\u5730\u56FE\u5E03\u5C40",
    map: {
      generatedAt: typeof map.generatedAt === "number" ? map.generatedAt : base.receivedAt,
      title: map.title || "\u5730\u56FE\u5E03\u5C40",
      width: map.image.width,
      height: map.image.height,
      mime: map.image.mime || "image/jpeg",
      hasImage: true,
      map: map.map ?? { zoom: null, center: null, bounds: null },
      layers: Array.isArray(map.layers) ? map.layers : []
    }
  };
  return { item, dataUrl: map.image.dataUrl };
}
function createTabletReceiver(options) {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const allowedOrigins = new Set(options.allowedOrigins.filter(Boolean));
  let items = readItems(storageKey);
  let started = false;
  let connected = false;
  let helloCount = 0;
  let helloNonce = null;
  let lastHelloAt = 0;
  const helloNonces = [];
  let helloTimer = null;
  let frame = null;
  let frameLoadHandler = null;
  let imageDb = null;
  const warn = (message) => {
    console.warn("[tabletReceiver]", message);
    options.onWarn?.(message);
  };
  const emit = () => {
    options.onChange?.(items);
  };
  const ensureDb = async () => {
    if (imageDb) return imageDb;
    try {
      imageDb = await openImageDb();
      return imageDb;
    } catch (error) {
      warn(`\u56FE\u7247\u5B58\u50A8\u4E0D\u53EF\u7528\uFF1A${error.message}`);
      return null;
    }
  };
  const purgeImages = async (ids) => {
    if (ids.length === 0) return;
    const db = await ensureDb();
    if (!db) return;
    try {
      await idbDelete(db, ids);
    } catch (error) {
      warn(`\u6E05\u7406\u5730\u56FE\u56FE\u7247\u5931\u8D25\uFF1A${error.message}`);
    }
  };
  const capItems = () => {
    const removed = items.slice(maxItems);
    if (removed.length > 0) items = items.slice(0, maxItems);
    return removed.map((item) => item.id);
  };
  const sendAck = (source, origin, id, ok, reason) => {
    if (!source) return;
    try {
      source.postMessage(
        { type: MSG_ACK, version: TABLET_RECEIVER_VERSION, id, ok, reason },
        origin === "null" ? "*" : origin
      );
    } catch (error) {
      warn(`ack \u53D1\u9001\u5931\u8D25\uFF1A${error.message}`);
    }
  };
  const postHello = (targetOrigin) => {
    const target = frame?.contentWindow ?? null;
    if (!target) return;
    helloNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    helloNonces.push(helloNonce);
    if (helloNonces.length > HELLO_NONCE_MAX) helloNonces.shift();
    lastHelloAt = Date.now();
    try {
      target.postMessage(
        { type: MSG_BRIDGE_HELLO, version: TABLET_RECEIVER_VERSION, host: "virtual-lab", nonce: helloNonce },
        targetOrigin
      );
      helloCount += 1;
    } catch (error) {
      warn(`\u63E1\u624B\u6D88\u606F\u53D1\u9001\u5931\u8D25\uFF1A${error.message}`);
    }
  };
  const clearHelloTimer = () => {
    if (helloTimer !== null) {
      window.clearTimeout(helloTimer);
      helloTimer = null;
    }
  };
  const scheduleHelloRetry = (targetOrigin) => {
    if (connected) return;
    clearHelloTimer();
    if (helloCount >= HELLO_RETRY_MAX) return;
    helloTimer = window.setTimeout(() => {
      postHello(targetOrigin);
      scheduleHelloRetry(targetOrigin);
    }, HELLO_RETRY_MS);
  };
  const sendHello = (targetOrigin) => {
    if (!frame) return;
    const origin = targetOrigin ?? originOf(frame.src);
    postHello(origin);
    scheduleHelloRetry(origin);
  };
  const handleMessage = (event) => {
    if (!allowedOrigins.has(event.origin)) return;
    if (frame && event.source && event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!isObject(data)) return;
    if (data.type === MSG_BRIDGE_READY && data.version === TABLET_RECEIVER_VERSION) {
      if (connected) return;
      const replyTo = typeof data.replyTo === "string" ? data.replyTo : null;
      if (replyTo && helloNonces.includes(replyTo)) {
        connected = true;
        clearHelloTimer();
        emit();
        return;
      }
      if (Date.now() - lastHelloAt >= HELLO_REANNOUNCE_MS) {
        helloCount = 0;
        sendHello(event.origin === "null" ? "*" : event.origin);
      }
      return;
    }
    if (data.type !== MSG_EXPORT || data.version !== TABLET_RECEIVER_VERSION) return;
    const id = typeof data.id === "string" ? data.id : "";
    const kind = data.kind === "evaluation" || data.kind === "map" ? data.kind : null;
    if (!id || !kind || !("payload" in data)) {
      sendAck(event.source, event.origin, id, false, "invalid-payload");
      return;
    }
    const base = {
      id,
      sentAt: typeof data.sentAt === "number" ? data.sentAt : Date.now(),
      receivedAt: Date.now()
    };
    const existing = items.find((item) => item.id === id);
    if (existing) {
      sendAck(event.source, event.origin, id, true);
      return;
    }
    if (kind === "evaluation") {
      const item = toEvaluationItem(base, data.payload);
      if (!item) {
        sendAck(event.source, event.origin, id, false, "invalid-payload");
        return;
      }
      items = [item, ...items];
      const removedIds = capItems();
      if (!writeItems(storageKey, items)) {
        sendAck(event.source, event.origin, id, false, "storage-failed");
        return;
      }
      if (removedIds.length > 0) void purgeImages(removedIds);
      emit();
      sendAck(event.source, event.origin, id, true);
      return;
    }
    const mapResult = toMapItem(base, data.payload);
    if (!mapResult) {
      sendAck(event.source, event.origin, id, false, "invalid-payload");
      return;
    }
    void (async () => {
      items = [mapResult.item, ...items];
      const removedIds = capItems();
      if (!writeItems(storageKey, items)) {
        sendAck(event.source, event.origin, id, false, "storage-failed");
        return;
      }
      if (removedIds.length > 0) void purgeImages(removedIds);
      const db = await ensureDb();
      if (db) {
        try {
          await idbPut(db, id, mapResult.dataUrl);
        } catch (error) {
          warn(`\u5730\u56FE\u56FE\u7247\u5165\u5E93\u5931\u8D25\uFF1A${error.message}`);
          mapResult.item.map.hasImage = false;
          writeItems(storageKey, items);
        }
      } else {
        mapResult.item.map.hasImage = false;
        writeItems(storageKey, items);
      }
      emit();
      sendAck(event.source, event.origin, id, true);
    })();
  };
  return {
    start() {
      if (started) return;
      started = true;
      window.addEventListener("message", handleMessage);
      void ensureDb();
    },
    stop() {
      if (!started) return;
      started = false;
      window.removeEventListener("message", handleMessage);
      clearHelloTimer();
      if (frame && frameLoadHandler) {
        frame.removeEventListener("load", frameLoadHandler);
      }
      frame = null;
      frameLoadHandler = null;
    },
    attachFrame(iframe) {
      if (frame && frameLoadHandler) {
        frame.removeEventListener("load", frameLoadHandler);
      }
      frame = iframe;
      helloCount = 0;
      helloNonces.length = 0;
      connected = false;
      frameLoadHandler = () => {
        helloCount = 0;
        helloNonces.length = 0;
        sendHello();
      };
      iframe.addEventListener("load", frameLoadHandler);
      sendHello();
    },
    getItems() {
      return items.map((item) => ({ ...item }));
    },
    async getImage(id) {
      const db = await ensureDb();
      if (!db) return null;
      try {
        return await idbGet(db, id);
      } catch (error) {
        warn(`\u8BFB\u53D6\u5730\u56FE\u56FE\u7247\u5931\u8D25\uFF1A${error.message}`);
        return null;
      }
    },
    async removeItem(id) {
      items = items.filter((item) => item.id !== id);
      writeItems(storageKey, items);
      emit();
      const db = await ensureDb();
      if (db) {
        try {
          await idbDelete(db, [id]);
        } catch (error) {
          warn(`\u5220\u9664\u5730\u56FE\u56FE\u7247\u5931\u8D25\uFF1A${error.message}`);
        }
      }
    },
    async clear() {
      const ids = items.map((item) => item.id);
      items = [];
      writeItems(storageKey, items);
      emit();
      const db = await ensureDb();
      if (db) {
        try {
          await idbDelete(db, ids);
        } catch (error) {
          warn(`\u6E05\u7A7A\u5730\u56FE\u56FE\u7247\u5931\u8D25\uFF1A${error.message}`);
        }
      }
    },
    isConnected() {
      return connected;
    }
  };
}
function originOf(url) {
  try {
    return new URL(url, window.location.href).origin;
  } catch {
    return "*";
  }
}
export {
  MSG_ACK,
  MSG_BRIDGE_HELLO,
  MSG_BRIDGE_READY,
  MSG_EXPORT,
  TABLET_RECEIVER_VERSION,
  createTabletReceiver
};
