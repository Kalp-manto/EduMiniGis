/**
 * 教学站内嵌协议（教学站 iframe ⇄ MiniGIS）
 *
 * 与 tabletBridge 刻意分离：tabletBridge 负责「平台向外导出评价/地图」，
 * 这里只负责「教学站向平台下发预置」。两类消息的 type 前缀不同，互不干扰。
 *
 * 安全基线：
 *   - 只接受 event.source === window.parent 且 origin 命中白名单的消息；
 *   - 只接受 PRESET_ACTIONS 里的预置动作，分析类动作一律拒绝，
 *     保证「只预置、不执行」——学生仍需自己点执行按钮。
 */
export const TEACH_BRIDGE_VERSION = 1;

export const MSG_TEACH_READY = 'tms:teach-ready';
export const MSG_TEACH_PRESET = 'tms:teach-preset';
export const MSG_TEACH_ACK = 'tms:teach-ack';

/**
 * 操作引导（宿主负责遮罩与步骤，平台只上报锚点位置与点击）
 *
 * 平台不渲染任何引导 UI，也不改变业务行为；宿主关闭引导后立即停止上报。
 */
export const MSG_GUIDE_START = 'tms:guide-start';
export const MSG_GUIDE_STOP = 'tms:guide-stop';
export const MSG_GUIDE_ANCHORS = 'tms:guide-anchors';
export const MSG_GUIDE_CLICK = 'tms:guide-click';
export const MSG_GUIDE_REVEAL = 'tms:guide-reveal';

export interface GuideAnchorRect {
  id: string;
  /** iframe 视口 CSS 像素，左上角原点 */
  x: number;
  y: number;
  w: number;
  h: number;
  disabled?: boolean;
}

export interface GuideAnchorsMessage {
  type: typeof MSG_GUIDE_ANCHORS;
  version: number;
  seq: number;
  /** iframe 内部视口尺寸，宿主用它换算缩放 */
  viewport: { w: number; h: number };
  anchors: GuideAnchorRect[];
  /** 本次测量时间（平台时钟） */
  at: number;
}

export interface GuideClickMessage {
  type: typeof MSG_GUIDE_CLICK;
  version: number;
  id: string;
  at: number;
}

export interface GuideRevealMessage {
  type: typeof MSG_GUIDE_REVEAL;
  version: number;
  id: string;
}

export function isGuideRevealMessage(value: unknown): value is GuideRevealMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<GuideRevealMessage>;
  return (
    msg.type === MSG_GUIDE_REVEAL &&
    msg.version === TEACH_BRIDGE_VERSION &&
    typeof msg.id === 'string' &&
    msg.id.length > 0
  );
}

export function isGuideControlMessage(value: unknown): value is { type: string } {
  if (!value || typeof value !== 'object') return false;
  const type = (value as { type?: unknown }).type;
  return type === MSG_GUIDE_START || type === MSG_GUIDE_STOP;
}

/** 允许的预置动作（均为「摆好界面与数据」，不触发任何分析计算） */
export const PRESET_ACTIONS = [
  'load-sample',
  'switch-basemap',
  'toggle-layer',
  'zoom-location',
  'open-analysis',
  'open-case',
] as const;

export type PresetAction = (typeof PRESET_ACTIONS)[number];

export interface TeachReadyMessage {
  type: typeof MSG_TEACH_READY;
  version: number;
  app: 'minigis';
  capabilities: Array<'preset' | 'hickory'>;
}

export interface TeachPresetMessage {
  type: typeof MSG_TEACH_PRESET;
  version: number;
  /** 请求唯一 id，ack 原样回传 */
  id: string;
  action: PresetAction;
  /** 与平台助手同一套参数字段（datasetIds/basemapId/layerName/lat/lng/zoom/analysisTool…） */
  slots: Record<string, unknown>;
}

export interface TeachAckMessage {
  type: typeof MSG_TEACH_ACK;
  version: number;
  id: string;
  ok: boolean;
  /** 学生可读的结果说明；失败时为失败原因 */
  message: string;
}

export function isPresetAction(value: unknown): value is PresetAction {
  return typeof value === 'string' && (PRESET_ACTIONS as readonly string[]).includes(value);
}

export function isPresetMessage(value: unknown): value is TeachPresetMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<TeachPresetMessage>;
  return (
    msg.type === MSG_TEACH_PRESET &&
    msg.version === TEACH_BRIDGE_VERSION &&
    typeof msg.id === 'string' &&
    msg.id.length > 0 &&
    isPresetAction(msg.action) &&
    !!msg.slots &&
    typeof msg.slots === 'object'
  );
}

/* ------------------------------------------------------------------ */
/* 山核桃情景任务：小山问答与任务进度双向同步                          */
/* ------------------------------------------------------------------ */

export const MSG_HICKORY_SYNC_REQUEST = 'tms:hickory-sync-request';
export const MSG_HICKORY_PROGRESS = 'tms:hickory-progress';
export const MSG_HICKORY_ANSWER = 'tms:hickory-answer';
export const MSG_HICKORY_ANSWER_RESULT = 'tms:hickory-answer-result';

export interface HickoryAnswerRecord {
  optionId: string;
  verdict: 'best' | 'partial' | 'wrong';
  attempts: number;
  correct: boolean;
}

export interface HickoryProgressMessage {
  type: typeof MSG_HICKORY_PROGRESS;
  version: number;
  slug: string;
  /** 当前是否正在运行山核桃任务 */
  active: boolean;
  /** 是否已完成九幕 */
  completed: boolean;
  currentActId: string | null;
  completedActIds: string[];
  metGoalIds: string[];
  /** 已答对的幕题与感叹号步骤题 id */
  answeredQuestionIds: string[];
  /** 每个已作答问题最近一次的选项与判定（含未答对尝试） */
  answerRecords: Record<string, HickoryAnswerRecord>;
  attempts: Record<string, number>;
  score: { total: number; grade: string; finishedAt: number } | null;
  at: number;
}

export interface HickorySyncRequestMessage {
  type: typeof MSG_HICKORY_SYNC_REQUEST;
  version: number;
  id: string;
}

export interface HickoryAnswerMessage {
  type: typeof MSG_HICKORY_ANSWER;
  version: number;
  id: string;
  questionId: string;
  optionId: string;
}

export interface HickoryAnswerResultMessage {
  type: typeof MSG_HICKORY_ANSWER_RESULT;
  version: number;
  id: string;
  ok: boolean;
  questionId: string;
  optionId?: string;
  verdict?: 'best' | 'partial' | 'wrong';
  correct?: boolean;
  attempts?: number;
  reply?: string;
  praise?: string;
  alreadyAnswered?: boolean;
  message: string;
}

export function isHickorySyncRequestMessage(value: unknown): value is HickorySyncRequestMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<HickorySyncRequestMessage>;
  return (
    msg.type === MSG_HICKORY_SYNC_REQUEST &&
    msg.version === TEACH_BRIDGE_VERSION &&
    typeof msg.id === 'string' &&
    msg.id.length > 0
  );
}

export function isHickoryAnswerMessage(value: unknown): value is HickoryAnswerMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Partial<HickoryAnswerMessage>;
  return (
    msg.type === MSG_HICKORY_ANSWER &&
    msg.version === TEACH_BRIDGE_VERSION &&
    typeof msg.id === 'string' &&
    msg.id.length > 0 &&
    typeof msg.questionId === 'string' &&
    msg.questionId.length > 0 &&
    typeof msg.optionId === 'string' &&
    msg.optionId.length > 0
  );
}
