/**
 * 跨网页桥接（GIS iframe → 虚拟实验平台宿主页）
 *
 * 设计要点：
 *   - 仅在 iframe 内嵌环境启动（独立运行时不注册任何监听、不发定时器）；
 *   - 先由 GIS 广播 minigis:bridge-ready，宿主回 tms:bridge-hello 后才算握手成功，
 *     按钮也只在握手成功（status='connected'）后出现；
 *   - 导出消息带唯一 id，宿主回 tms:gis-ack；3 秒无 ack 则 resolve(false)，
 *     由调用方触发文件下载兜底，保证「传不过去也能拿到数据」。
 */
import {
  BRIDGE_VERSION,
  MSG_BRIDGE_HELLO,
  MSG_BRIDGE_READY,
  MSG_EXPORT,
  isAckMessage,
  isHelloMessage,
  isRequestMessage,
} from './protocol';
import type {
  BridgeCapability,
  BridgeExportMessage,
  BridgeReadyMessage,
} from './protocol';
import { buildEvaluationPayload } from './payload';

/** 未收到 ack 时的等待时长（毫秒） */
const ACK_TIMEOUT_MS = 3000;
/** 就绪广播重试间隔 / 次数（覆盖宿主页面晚于 iframe 加载的情况） */
const READY_RETRY_MS = 800;
const READY_RETRY_MAX = 6;

export type BridgeStatus = 'idle' | 'connected';

export interface TabletBridgeState {
  status: BridgeStatus;
  /** 宿主 origin（握手时记录；沙箱/本地文件场景可能为 null，此时发送用 '*'） */
  hostOrigin: string | null;
  /** 最近一次收到 ack 的时间 */
  lastAckAt: number | null;
}

export interface BridgeSendResult {
  id: string;
  /** 宿主是否在 3 秒内确认接收 */
  acked: boolean;
}

/** iframe 内嵌判断（跨域读取 window.top 属性会抛错，只做引用比较） */
export function isEmbeddedEnvironment(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

class TabletBridge {
  private state: TabletBridgeState = { status: 'idle', hostOrigin: null, lastAckAt: null };
  private listeners = new Set<() => void>();
  private pending = new Map<string, (ok: boolean) => void>();
  private started = false;
  private readyTimer: number | null = null;
  private readyRetries = 0;
  private lastReadyAt = 0;

  getSnapshot = (): TabletBridgeState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 是否已启动监听（仅内嵌环境会启动） */
  isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started || !isEmbeddedEnvironment() || typeof window === 'undefined') return;
    this.started = true;
    this.readyRetries = 0;
    window.addEventListener('message', this.handleMessage);
    this.announceReady();
    this.scheduleReadyRetry();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    window.removeEventListener('message', this.handleMessage);
    this.clearReadyRetry();
    this.pending.forEach((resolve) => resolve(false));
    this.pending.clear();
    this.state = { status: 'idle', hostOrigin: null, lastAckAt: null };
    this.emit();
  }

  /** 发送导出数据；返回宿主是否确认（超时视为未确认，由调用方走下载兜底） */
  async send(kind: BridgeCapability, payload: unknown): Promise<BridgeSendResult> {
    const id = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const message: BridgeExportMessage = {
      type: MSG_EXPORT,
      version: BRIDGE_VERSION,
      id,
      kind,
      sentAt: Date.now(),
      payload,
    };

    const acked = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        resolve(false);
      }, ACK_TIMEOUT_MS);
      this.pending.set(id, (ok) => {
        window.clearTimeout(timer);
        resolve(ok);
      });
      this.postToHost(message);
    });

    return { id, acked };
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }

  /** 广播就绪；replyTo 用于回显宿主 hello 的 nonce，宿主据此确认握手闭环 */
  private announceReady(replyTo?: string): void {
    this.lastReadyAt = Date.now();
    const message: BridgeReadyMessage = {
      type: MSG_BRIDGE_READY,
      version: BRIDGE_VERSION,
      app: 'minigis',
      capabilities: ['evaluation', 'map'],
      ...(replyTo ? { replyTo } : {}),
    };
    this.postToHost(message);
  }

  private postToHost(message: unknown): void {
    try {
      window.parent.postMessage(message, this.state.hostOrigin ?? '*');
    } catch (error) {
      console.warn('[tabletBridge] postMessage 失败:', error);
    }
  }

  private handleMessage = (event: MessageEvent): void => {
    const data: unknown = event.data;
    // 只接受宿主（父窗口）的消息，忽略同页其它来源
    if (event.source !== window.parent) return;

    if (isHelloMessage(data)) {
      const wasConnected = this.state.status === 'connected';
      const hostOrigin = event.origin && event.origin !== 'null' ? event.origin : null;
      this.state = {
        status: 'connected',
        hostOrigin: hostOrigin ?? this.state.hostOrigin,
        lastAckAt: this.state.lastAckAt,
      };
      this.clearReadyRetry();
      // 回发 ready 并回显 nonce；非首次握手且无 nonce 时限制频率，避免 hello/ready 无限往返
      if (data.nonce || !wasConnected || Date.now() - this.lastReadyAt > 1000) {
        this.announceReady(data.nonce);
      }
      this.emit();
      return;
    }

    if (isAckMessage(data)) {
      this.state = { ...this.state, lastAckAt: Date.now() };
      const resolve = this.pending.get(data.id);
      if (resolve) {
        this.pending.delete(data.id);
        resolve(data.ok);
      }
      this.emit();
      return;
    }

    if (isRequestMessage(data)) {
      // v1 仅支持评价数据被动拉取；地图需要用户在布局视图内触发，无法远程拉取
      if (data.want === 'evaluation') {
        void this.send('evaluation', buildEvaluationPayload());
      }
    }
  };

  private clearReadyRetry(): void {
    if (this.readyTimer !== null) {
      window.clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
  }

  /** 定时重发 ready（宿主页面可能晚于 iframe 完成加载） */
  private scheduleReadyRetry(): void {
    if (this.readyRetries >= READY_RETRY_MAX || this.state.status === 'connected') return;
    this.clearReadyRetry();
    this.readyTimer = window.setTimeout(() => {
      this.readyRetries += 1;
      this.announceReady();
      this.scheduleReadyRetry();
    }, READY_RETRY_MS);
  }
}

export const tabletBridge = new TabletBridge();

/** 下载 JSON 兜底（宿主未确认时使用） */
export function downloadJson(payload: unknown, filename: string): void {
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    console.warn('[tabletBridge] JSON 下载失败:', error);
  }
}

/** 下载图片兜底（dataURL） */
export function downloadDataUrl(dataUrl: string, filename: string): void {
  try {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
  } catch (error) {
    console.warn('[tabletBridge] 图片下载失败:', error);
  }
}
