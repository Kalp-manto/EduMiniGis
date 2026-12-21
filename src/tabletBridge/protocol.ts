/**
 * 「一键导出到平板」跨网页桥接协议 v1
 *
 * 角色：
 *   - GIS 平台（本工程，被宿主页以 iframe 内嵌）→ 发送「导出消息」；
 *   - 虚拟实验平台（宿主页）→ 发送「握手消息」与「接收确认」。
 *
 * 消息类型（window.postMessage）：
 *   GIS → 宿主：minigis:bridge-ready   就绪广播（能力声明，可重复发送）
 *   GIS → 宿主：tms:gis-export         导出数据（评价 / 地图）
 *   宿主 → GIS：tms:bridge-hello       握手问候
 *   宿主 → GIS：tms:gis-ack            接收确认（含失败原因）
 *   宿主 → GIS：tms:gis-request        主动拉取（预留，v1 仅支持 evaluation）
 *
 * 安全约定：
 *   - GIS 只接受 source === window.parent 的消息；
 *   - 宿主只接受 allowedOrigins 白名单内的消息，并按 event.origin 回发 ack；
 *   - 两侧都不依赖后端，纯前端消息通道；无 ack 3 秒后 GIS 提供文件下载兜底。
 */
import type { CaseScoreRecord } from '../caseStudy/caseScoreTypes';

export const BRIDGE_VERSION = 1 as const;

export const MSG_BRIDGE_READY = 'minigis:bridge-ready' as const;
export const MSG_BRIDGE_HELLO = 'tms:bridge-hello' as const;
export const MSG_EXPORT = 'tms:gis-export' as const;
export const MSG_ACK = 'tms:gis-ack' as const;
export const MSG_REQUEST = 'tms:gis-request' as const;

/** 导出能力：情景评价 / 地图布局 */
export type BridgeCapability = 'evaluation' | 'map';

/** 就绪广播（GIS → 宿主） */
export interface BridgeReadyMessage {
  type: typeof MSG_BRIDGE_READY;
  version: typeof BRIDGE_VERSION;
  /** 固定为 'minigis'，便于宿主区分其他系统 */
  app: 'minigis';
  capabilities: BridgeCapability[];
  /** 对某次 hello 的定向回复：回显该 hello 的 nonce（用于宿主确认握手） */
  replyTo?: string;
}

/** 握手问候（宿主 → GIS），收到后 GIS 才显示「导出到平板」按钮 */
export interface BridgeHelloMessage {
  type: typeof MSG_BRIDGE_HELLO;
  version: typeof BRIDGE_VERSION;
  /** 宿主标识（可选，仅用于日志） */
  host?: string;
  /** 握手随机码：GIS 在 ready 中回显，宿主据此确认（避免把早期广播误判为确认） */
  nonce?: string;
}

/** 导出数据（GIS → 宿主） */
export interface BridgeExportMessage<TPayload = unknown> {
  type: typeof MSG_EXPORT;
  version: typeof BRIDGE_VERSION;
  /** 消息唯一 ID，宿主按此去重 */
  id: string;
  kind: BridgeCapability;
  sentAt: number;
  payload: TPayload;
}

/** 接收确认（宿主 → GIS） */
export interface BridgeAckMessage {
  type: typeof MSG_ACK;
  version: typeof BRIDGE_VERSION;
  id: string;
  ok: boolean;
  /** ok=false 时的原因码：invalid-payload / storage-failed / unsupported ... */
  reason?: string;
}

/** 主动拉取（宿主 → GIS，预留） */
export interface BridgeRequestMessage {
  type: typeof MSG_REQUEST;
  version: typeof BRIDGE_VERSION;
  want: BridgeCapability;
}

/** 单个评价指标（9 因子权重与分级依据） */
export interface ExportFactorSpec {
  /** C1..C9 */
  id: string;
  name: string;
  group: 'climate' | 'terrain' | 'soil';
  weight: number;
  /** 连续因子分级区间（左闭右开，score=1/2/3）；Infinity 序列化为 null */
  ranges?: { min: number; max: number | null; score: number }[];
  /** 分类因子（土壤）类别名 → 适宜分值 */
  classify?: Record<string, number>;
}

/** 最近一次综合区划的统计快照 */
export interface ZoningSnapshot {
  ranAt: number;
  /** 是否应用土地利用掩膜 */
  masked: boolean;
  maskLayer: string | null;
  totalPixels: number;
  beforeValid: number;
  afterValid: number;
  /** Jenks 三分类断点区间（score=1/2/3） */
  breaks: { min: number; max: number; score: number }[];
  /** 参与本次区划的指标与归一化权重 */
  factors: { id: string; name: string; weight: number }[];
  /** 三级区划统计（3 最适宜 / 2 适宜 / 1 不适宜） */
  zones: { level: number; label: string; count: number; ratio: number }[];
}

/** 历史成绩简表（便于平板端展示趋势） */
export interface ScoreHistoryPoint {
  id: string;
  finishedAt: number;
  total: number;
  grade: string;
  tier: string;
}

/** 情景评价导出负载 */
export interface EvaluationPayload {
  generatedAt: number;
  /** 评价模型标识 */
  templateId: string;
  cropName: string;
  /** 权重和（≈1.0001） */
  weightsSum: number;
  /** AHP 一致性比率 */
  consistencyRatio: number;
  /** 9 个指标：权重 + 阈值 / 分类映射 */
  factors: ExportFactorSpec[];
  /** 最近一次完整评分（含三段明细、行为摘要、AI 评语）；无成绩时为 null */
  record: CaseScoreRecord | null;
  /** 评分与徽章的展示文案 */
  labels: { grade: string; tier: string } | null;
  /** 同案例历史成绩简表（新→旧，最多 10 条） */
  history: ScoreHistoryPoint[];
  /** 最近一次区划统计；本会话未运行区划时为 null */
  zoning: ZoningSnapshot | null;
}

/** 地图布局导出负载 */
export interface MapPayload {
  generatedAt: number;
  title: string;
  /** JPEG dataURL（长边 ≤ 1600px，质量 0.85） */
  image: { dataUrl: string; width: number; height: number; mime: 'image/jpeg' };
  /** 导出时的地图视图信息 */
  map: {
    zoom: number | null;
    center: [number, number] | null;
    bounds: [[number, number], [number, number]] | null;
  };
  /** 图层简表 */
  layers: { id: string; name: string; type: string; visible: boolean }[];
}

/** 类型守卫：判断是否为本协议的握手消息 */
export function isHelloMessage(data: unknown): data is BridgeHelloMessage {
  if (!data || typeof data !== 'object') return false;
  const m = data as Record<string, unknown>;
  return m.type === MSG_BRIDGE_HELLO && m.version === BRIDGE_VERSION;
}

/** 类型守卫：判断是否为本协议的导出消息 */
export function isExportMessage(data: unknown): data is BridgeExportMessage {
  if (!data || typeof data !== 'object') return false;
  const m = data as Record<string, unknown>;
  return (
    m.type === MSG_EXPORT &&
    m.version === BRIDGE_VERSION &&
    typeof m.id === 'string' &&
    (m.kind === 'evaluation' || m.kind === 'map') &&
    'payload' in m
  );
}

/** 类型守卫：判断是否为本协议的 ack 消息 */
export function isAckMessage(data: unknown): data is BridgeAckMessage {
  if (!data || typeof data !== 'object') return false;
  const m = data as Record<string, unknown>;
  return m.type === MSG_ACK && m.version === BRIDGE_VERSION && typeof m.id === 'string';
}

/** 类型守卫：判断是否为本协议的拉取消息 */
export function isRequestMessage(data: unknown): data is BridgeRequestMessage {
  if (!data || typeof data !== 'object') return false;
  const m = data as Record<string, unknown>;
  return m.type === MSG_REQUEST && m.version === BRIDGE_VERSION && (m.want === 'evaluation' || m.want === 'map');
}
