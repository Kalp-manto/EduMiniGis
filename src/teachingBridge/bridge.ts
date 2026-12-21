/**
 * 教学站内嵌桥：接收教学站下发的预置，交给平台现有助手执行器落地。
 *
 * 与 tabletBridge 的关系：同一套安全习惯（只在 iframe 内启动、只认 window.parent、
 * 迟到的宿主用重试覆盖），但消息方向相反——这里由宿主下发预置，平台回 ack。
 *
 * 关键约束（对应 spec 的嵌入契约）：
 *   - 只做预置：打开页签、填默认参数、载入指定示例数据、定位；
 *   - 不自动执行分析：PRESET_ACTIONS 之外的动作在协议层就被拒绝；
 *   - 每条消息必须来自白名单 origin，回 ack 也用该 origin，全程不使用 '*'。
 */
import type { AssistantActionId, AssistantSlots, AssistantStep, ActionResult } from '../assistant/types';
import { isAllowedHostOrigin, isTeachingBridgeEnabled, teachingHostOrigins } from './config';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { npcStore } from '../npc/npcStore';
import { caseStudyStore } from '../caseStudy/caseStudyStore';
import { caseScoreStore } from '../caseStudy/caseScoreStore';
import { applyHickoryAnswer, buildHickoryProgress, type HickoryAnswerOutcome } from './hickorySync';
import {
  MSG_HICKORY_ANSWER_RESULT,
  MSG_TEACH_ACK,
  MSG_TEACH_READY,
  TEACH_BRIDGE_VERSION,
  isHickoryAnswerMessage,
  isHickorySyncRequestMessage,
  isPresetMessage,
  type HickoryAnswerMessage,
  type HickoryAnswerResultMessage,
  type TeachAckMessage,
  type TeachPresetMessage,
  type TeachReadyMessage,
} from './protocol';

/** 就绪广播重试间隔 / 次数（教学站 iframe 可能晚于平台加载） */
const READY_RETRY_MS = 800;
const READY_RETRY_MAX = 6;

type Runner = (step: AssistantStep) => Promise<ActionResult>;

class TeachingBridge {
  private started = false;
  private runner: Runner | null = null;
  private retryTimer: number | null = null;
  private retries = 0;
  /** 上一次收到预置的时间：用于统计学生在两个教学步骤之间的停留 */
  private lastPresetAt = 0;
  /** 山核桃进度订阅清理函数 */
  private storeUnsubscribers: Array<() => void> = [];
  private progressTimer: number | null = null;

  /** 由 React 侧注入平台现有的助手执行器，保证用的是最新图层状态 */
  setRunner(runner: Runner | null): void {
    this.runner = runner;
  }

  isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    // 独立运行（非 iframe）时不注册任何监听
    if (window.self === window.top) return;
    if (!isTeachingBridgeEnabled()) return;

    this.started = true;
    this.retries = 0;
    window.addEventListener('message', this.handleMessage);
    this.announceReady();
    this.scheduleReadyRetry();
    // 小山答题 / 情景进度 / 成绩变化时主动推送给教学站
    const notify = () => this.scheduleProgressBroadcast();
    this.storeUnsubscribers = [
      npcStore.subscribe(notify),
      caseStudyStore.subscribe(notify),
      caseScoreStore.subscribe(notify),
    ];
    this.scheduleProgressBroadcast();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    window.removeEventListener('message', this.handleMessage);
    this.clearReadyRetry();
    this.storeUnsubscribers.forEach((unsubscribe) => unsubscribe());
    this.storeUnsubscribers = [];
    if (this.progressTimer !== null) {
      window.clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private scheduleReadyRetry(): void {
    this.retryTimer = window.setTimeout(() => {
      this.retries += 1;
      if (this.retries > READY_RETRY_MAX) return;
      this.announceReady();
      this.scheduleReadyRetry();
    }, READY_RETRY_MS);
  }

  private clearReadyRetry(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  /** 按白名单逐个 origin 发送，避免用 '*' 暴露平台存在 */
  private announceReady(): void {
    const message: TeachReadyMessage = {
      type: MSG_TEACH_READY,
      version: TEACH_BRIDGE_VERSION,
      app: 'minigis',
      capabilities: ['preset', 'hickory'],
    };
    teachingHostOrigins().forEach((origin) => {
      try {
        window.parent.postMessage(message, origin);
      } catch {
        /* 目标 origin 不匹配时浏览器会忽略，无需处理 */
      }
    });
  }

  private scheduleProgressBroadcast(): void {
    if (!this.started || this.progressTimer !== null) return;
    this.progressTimer = window.setTimeout(() => {
      this.progressTimer = null;
      this.broadcastProgress();
    }, 50);
  }

  private sendProgress(hostOrigin: string): void {
    try {
      window.parent.postMessage(buildHickoryProgress(), hostOrigin);
    } catch {
      /* 忽略单个 origin 发送失败 */
    }
  }

  private broadcastProgress(): void {
    const progress = buildHickoryProgress();
    teachingHostOrigins().forEach((origin) => {
      try {
        window.parent.postMessage(progress, origin);
      } catch {
        /* 目标 origin 不匹配时浏览器会忽略，无需处理 */
      }
    });
  }

  private handleHickoryAnswer(message: HickoryAnswerMessage, hostOrigin: string): void {
    const startedAt = Date.now();
    let outcome: HickoryAnswerOutcome;
    try {
      outcome = applyHickoryAnswer(message.questionId, message.optionId);
    } catch (error) {
      outcome = {
        ok: false,
        questionId: message.questionId,
        optionId: message.optionId,
        message: error instanceof Error ? error.message : '答题同步失败',
      };
    }
    const payload: HickoryAnswerResultMessage = {
      type: MSG_HICKORY_ANSWER_RESULT,
      version: TEACH_BRIDGE_VERSION,
      id: message.id,
      ...outcome,
    };
    try {
      window.parent.postMessage(payload, hostOrigin);
    } catch {
      /* 忽略回信失败 */
    }
    diagnosisBus.emit({
      projectId: '',
      action: 'TEACH_HICKORY_ANSWER',
      target: `hickory_${message.questionId}`,
      parameters: {
        questionId: message.questionId,
        optionId: message.optionId,
        ok: outcome.ok,
        verdict: outcome.verdict ?? '',
        correct: outcome.correct ?? false,
        durationMs: Date.now() - startedAt,
      },
      metadata: { source: 'system', duration: Date.now() - startedAt },
    });
    this.broadcastProgress();
  }

  private handleMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent) return;
    if (!isAllowedHostOrigin(event.origin)) return;
    const data = event.data;
    if (isPresetMessage(data)) {
      void this.apply(data, event.origin);
      return;
    }
    if (isHickorySyncRequestMessage(data)) {
      this.clearReadyRetry();
      this.sendProgress(event.origin);
      return;
    }
    if (isHickoryAnswerMessage(data)) {
      this.clearReadyRetry();
      this.handleHickoryAnswer(data, event.origin);
    }
  };

  private async apply(message: TeachPresetMessage, hostOrigin: string): Promise<void> {
    const startedAt = Date.now();
    const dwellMs = this.lastPresetAt ? startedAt - this.lastPresetAt : 0;
    this.lastPresetAt = startedAt;
    diagnosisBus.emit({
      projectId: '',
      action: 'TEACH_PRESET_RECEIVED',
      target: `teach_${message.action}`,
      parameters: {
        action: message.action,
        presetId: message.id,
        dwellMs,
        slotKeys: Object.keys(message.slots ?? {}),
      },
      metadata: { source: 'system', duration: dwellMs },
    });
    const ack = (ok: boolean, text: string) => {
      const payload: TeachAckMessage = {
        type: MSG_TEACH_ACK,
        version: TEACH_BRIDGE_VERSION,
        id: message.id,
        ok,
        message: text,
      };
      window.parent.postMessage(payload, hostOrigin);
      diagnosisBus.emit({
        projectId: '',
        action: 'TEACH_ACK_SENT',
        target: `teach_${message.action}`,
        parameters: {
          action: message.action,
          presetId: message.id,
          ok,
          durationMs: Date.now() - startedAt,
        },
        metadata: { source: 'system', duration: Date.now() - startedAt },
      });
    };

    if (!this.runner) {
      ack(false, '平台还没准备好，请稍后重试');
      return;
    }

    // 命中预置后停止重试，避免宿主已在通话时继续广播
    this.clearReadyRetry();

    const step: AssistantStep = {
      action: message.action as AssistantActionId,
      slots: message.slots as AssistantSlots,
      sourceText: '教学站预置',
      requiresConfirm: false,
    };

    try {
      const result = await this.runner(step);
      const ok = result.status === 'ok';
      ack(ok, ok ? `${result.title}：${result.summary}` : result.error || result.summary || '预置未生效');
    } catch (error) {
      ack(false, error instanceof Error ? error.message : '预置执行失败');
    }
  }
}

export const teachingBridge = new TeachingBridge();
