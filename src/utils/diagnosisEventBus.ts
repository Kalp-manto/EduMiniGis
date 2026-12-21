/**
 * 诊断事件总线
 * 
 * 核心功能：
 * 1. 单例模式，全局可访问
 * 2. 事件批量上报（20个/批，10秒/次）
 * 3. 页面卸载防丢失机制
 * 4. 事件监听器（为规则引擎预留）
 * 5. 任务生命周期管理
 */

import type {
  DiagnoseEvent,
  EventBusConfig,
  SessionContext,
  TaskContext,
  RuleEngineListener,
  DiagnosisDebugTools,
  ReportResponse,
} from '../types/diagnosis';
import type { DiagnosisResult } from '../types/ruleEngine';
import { ruleEngine } from './ruleEngine';
import { presetRules } from './presetRules';
import { aiAccessHeaders } from './aiAccess';
import { judge, type JudgmentResult } from '../rules/judgment';
import { inferLayer } from '../diagnosis/layers';
import { SequenceAggregator } from '../diagnosis/sequence';

// ============================================================================
// 默认配置
// ============================================================================

const DEFAULT_CONFIG: EventBusConfig = {
  batchSize: 20,
  batchInterval: 10000, // 10秒
  endpoint: '/api/diagnosis/events',
  debug: (typeof import.meta !== 'undefined' && (import.meta as any).env?.DEV) ?? false,
  // 隐私优先：默认不上报，学生行为只留在本机（内存 + 本机环形缓冲）。
  // 需要上报时由使用者显式开启，见 DIAGNOSIS_REPORT_FLAG_KEY / setReporting()。
  enableReport: false,
};

// ============================================================================
// 隐私策略常量
// ============================================================================

/** 显式开启上报的 localStorage 开关：值为 'on' 才上报。默认（无值）不上报。 */
export const DIAGNOSIS_REPORT_FLAG_KEY = 'minigis.diagnosis.report';

/** 密钥/访问码/凭据类键名：值一律替换为 [REDACTED]，不进入事件、日志与上报 */
const SECRET_KEY_PATTERN =
  /(password|passwd|token|secret|authorization|api[-_]?key|apikey|access[-_]?code|accesscode|cookie|credential|session[-_]?id)/i;

/** 自由文本类键名：学生输入的原始文本不进入事件与日志 */
const FREE_TEXT_KEY_PATTERN =
  /^(query|question|prompt|message|content|text|input|answer|note|remark|comment|feedback|reason|detail|description|rawtext|raw_text)$/i;

/** 可能承载坐标的键名（单个数字或数组/对象） */
const COORD_KEY_PATTERN =
  /^(lat|latitude|lng|lon|long|longitude|coords?|coordinates?|bbox|bounds|extent|geometry|centroid|center|location)$/i;

/** 坐标保留的小数位：3 位约百米级，足够判定「大致在哪」，不足以还原精确点位 */
const COORD_PRECISION = 3;

/** 本机行为事件环形缓冲（脱敏后的事件，仅存本机，不参与上报） */
export const LOCAL_BEHAVIOR_EVENTS_KEY = 'minigis:behavior-events-v1';

/** 环形缓冲上限：超出淘汰最旧 */
export const LOCAL_BEHAVIOR_EVENTS_LIMIT = 500;

/** 读取显式上报开关（读不到按关闭处理） */
function readReportFlag(): boolean {
  try {
    return localStorage.getItem(DIAGNOSIS_REPORT_FLAG_KEY) === 'on';
  } catch {
    return false;
  }
}

// ============================================================================
// 工具函数
// ============================================================================

/**
 * 生成 UUID
 */
function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * 生成匿名用户 ID（从 localStorage 获取或创建）
 */
function getOrCreateUserId(): string {
  const KEY = 'gis_diagnosis_user_id';
  let userId = localStorage.getItem(KEY);
  if (!userId) {
    userId = `anon_${generateUUID().slice(0, 8)}`;
    localStorage.setItem(KEY, userId);
  }
  return userId;
}

/**
 * 生成会话 ID（浏览器会话级）
 */
function getSessionId(): string {
  const KEY = 'gis_diagnosis_session_id';
  // 使用 sessionStorage 确保会话级别
  let sessionId = sessionStorage.getItem(KEY);
  if (!sessionId) {
    sessionId = `sess_${Date.now()}_${generateUUID().slice(0, 8)}`;
    sessionStorage.setItem(KEY, sessionId);
  }
  return sessionId;
}

/**
 * 坐标模糊化（保护隐私）
 */
function blurCoordinate(coord: number, precision: number = COORD_PRECISION): number {
  return Math.round(coord * Math.pow(10, precision)) / Math.pow(10, precision);
}

/**
 * 坐标值模糊化：数字直接降精度；数组逐项处理；对象递归处理。
 * 用于 bbox / bounds / coordinates / center 这类可能嵌套坐标的字段。
 */
function blurCoordinateValue(value: unknown): unknown {
  if (typeof value === 'number') return blurCoordinate(value);
  if (Array.isArray(value)) return value.map(blurCoordinateValue);
  if (value && typeof value === 'object') {
    return sanitizeParameters(value as Record<string, unknown>);
  }
  return value;
}

/**
 * 敏感信息过滤
 *
 * 三类值不会进入事件、日志和上报：
 * 1. 密钥 / 访问码 / 凭据（键名命中 SECRET_KEY_PATTERN）→ [REDACTED]
 * 2. 自由文本（键名命中 FREE_TEXT_KEY_PATTERN）→ [REDACTED]
 * 3. 完整坐标（键名命中 COORD_KEY_PATTERN）→ 降精度到 3 位小数
 */
function sanitizeParameters(params: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(params)) {
    if (SECRET_KEY_PATTERN.test(key) || FREE_TEXT_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (COORD_KEY_PATTERN.test(key)) {
      sanitized[key] = blurCoordinateValue(value);
    } else if (Array.isArray(value)) {
      sanitized[key] = value.map(blurCoordinateValue);
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeParameters(value as Record<string, unknown>);
    } else {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

// ============================================================================
// 事件总线类
// ============================================================================

export class DiagnosisEventBus {
  /** 单例实例 */
  private static instance: DiagnosisEventBus | null = null;

  /** 配置 */
  private config: EventBusConfig;

  /** 事件队列 */
  private eventQueue: DiagnoseEvent[] = [];

  /** 最近事件缓存（用于调试） */
  private recentEvents: DiagnoseEvent[] = [];
  private maxRecentEvents = 100;

  /** 本机环形缓冲（脱敏后的事件，刷新后仍在） */
  private localEvents: DiagnoseEvent[] = [];
  private localPersistTimer: ReturnType<typeof setTimeout> | null = null;

  /** 规则引擎监听器 */
  private listeners: RuleEngineListener[] = [];

  /** 诊断结果监听器 */
  private diagnosisResultListeners: Array<(result: DiagnosisResult) => void> = [];

  /** 规则引擎是否已初始化 */
  private ruleEngineInitialized = false;

  /** 会话上下文 */
  private sessionContext: SessionContext;

  /** 自动上报定时器 */
  private reportTimer: ReturnType<typeof setInterval> | null = null;

  /** 是否正在录制（调试用） */
  private isRecording = true;

  /** 页面卸载标记 */
  private unloadHandlerAttached = false;

  /** 最近一次上报因鉴权失败的时间（避免无访问码时每批都刷警告） */
  private lastAuthWarnAt = 0;

  /** 最近一次诊断判定（诊断规则结果统一经 judge() 解释） */
  private lastJudgment: JudgmentResult | null = null;

  /** 分层事件缓冲（序列层聚合读取；只存内存） */
  private layerEvents: DiagnoseEvent[] = [];
  private readonly layerEventLimit = 1000;

  /** 序列层聚合器（时间窗 + 主题识别） */
  private sequenceAggregator: SequenceAggregator | null = null;

  /** 私有构造函数 */
  private constructor(config: Partial<EventBusConfig> = {}) {
    // 隐私默认：构造参数未显式指定 enableReport 时，以本机开关为准（默认关闭）
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      enableReport: config.enableReport ?? readReportFlag(),
    };
    
    // 初始化会话上下文
    this.sessionContext = {
      sessionId: getSessionId(),
      userId: getOrCreateUserId(),
      startTime: Date.now(),
      lastActivityTime: Date.now(),
      totalOperations: 0,
      errorCount: 0,
    };

    // 恢复本机环形缓冲（脱敏后的历史事件）
    this.hydrateLocalEvents();

    // 初始化自动上报
    this.initAutoReport();

    // 初始化页面卸载处理
    this.initUnloadHandler();

    // 初始化规则引擎并加载预设规则
    this.initRuleEngine();

    // 初始化序列层聚合（时间窗 + 主题识别，空闲时执行）
    this.initSequenceAggregator();

    // 输出初始化日志
    if (this.config.debug) {
      console.log('[Diag] 事件总线初始化', {
        sessionId: this.sessionContext.sessionId,
        userId: this.sessionContext.userId,
      });
    }
  }

  // ============================================================================
  // 单例访问
  // ============================================================================

  /**
   * 获取单例实例
   */
  public static getInstance(config?: Partial<EventBusConfig>): DiagnosisEventBus {
    if (!DiagnosisEventBus.instance) {
      DiagnosisEventBus.instance = new DiagnosisEventBus(config);
    }
    return DiagnosisEventBus.instance;
  }

  /**
   * 重置单例（仅用于测试）
   */
  public static resetInstance(): void {
    if (DiagnosisEventBus.instance) {
      DiagnosisEventBus.instance.destroy();
      DiagnosisEventBus.instance = null;
    }
  }

  // ============================================================================
  // 核心方法
  // ============================================================================

  /**
   * 发送事件
   */
  public emit(
    event: Omit<DiagnoseEvent, 'sessionId' | 'userId' | 'timestamp'>
  ): void {
    if (!this.isRecording) return;

    const fullEvent: DiagnoseEvent = {
      ...event,
      sessionId: this.sessionContext.sessionId,
      userId: this.sessionContext.userId,
      timestamp: Date.now(),
      // 分层：调用方未显式指定时按 action 推导（L1 常规 / L2 序列 / L3 模块）
      layer: event.layer ?? inferLayer(event.action),
      // 过滤敏感信息（密钥 / 访问码 / 自由文本 / 完整坐标）
      parameters: sanitizeParameters(event.parameters),
      // 错误信息属于自由文本，只保留「是否出错」，原文不进入事件与日志
      metadata: event.metadata
        ? { ...event.metadata, error: event.metadata.error ? '[REDACTED]' : undefined }
        : undefined,
      // 添加任务上下文
      taskId: event.taskId || this.sessionContext.currentTask?.taskId,
    };

    // 更新会话上下文
    this.sessionContext.lastActivityTime = fullEvent.timestamp;
    this.sessionContext.totalOperations++;
    if (event.metadata?.error) {
      this.sessionContext.errorCount++;
    }
    if (event.projectId) {
      this.sessionContext.currentProjectId = event.projectId;
    }

    // 仅在本机保留最近事件；只有显式开启上报时才进入上报队列
    this.addToRecent(fullEvent);
    this.recordLocalEvent(fullEvent);
    // 分层缓冲：供序列层聚合与分层查询使用（只存内存）
    this.layerEvents.push(fullEvent);
    if (this.layerEvents.length > this.layerEventLimit) {
      this.layerEvents.splice(0, this.layerEvents.length - this.layerEventLimit);
    }
    if (this.config.enableReport) {
      this.eventQueue.push(fullEvent);
      if (this.eventQueue.length >= this.config.batchSize) {
        this.flushQueue();
      }
    }

    // 调试输出（params 已脱敏）
    if (this.config.debug) {
      console.log('[Diag]', fullEvent.action, {
        target: fullEvent.target,
        params: fullEvent.parameters,
        taskId: fullEvent.taskId,
      });
    }

    // 触发监听器
    this.notifyListeners(fullEvent);

    // 规则引擎处理事件（本地运行，不受上报开关影响）
    this.processWithRuleEngine(fullEvent);
  }

  /**
   * 手动开启 / 关闭诊断事件上报（默认关闭，学生行为只存本机）
   *
   * 开启后会写入 localStorage 开关，下次打开继续上报；关闭时清空待上报队列。
   * 也可在控制台执行：localStorage.setItem('minigis.diagnosis.report','on') 后刷新。
   */
  public setReporting(enabled: boolean): void {
    this.config.enableReport = enabled;
    try {
      if (enabled) localStorage.setItem(DIAGNOSIS_REPORT_FLAG_KEY, 'on');
      else localStorage.removeItem(DIAGNOSIS_REPORT_FLAG_KEY);
    } catch {
      /* 隐私模式下写不了 localStorage，本次会话仍按入参生效 */
    }
    if (!enabled) {
      this.eventQueue = [];
    }
    if (this.config.debug) {
      console.log('[Diag] 上报已' + (enabled ? '开启' : '关闭（仅本机）'));
    }
  }

  /** 当前是否开启上报 */
  public isReportingEnabled(): boolean {
    return this.config.enableReport;
  }

  /** 待上报队列长度（关闭上报时恒为 0） */
  public getPendingReportCount(): number {
    return this.eventQueue.length;
  }

  /**
   * 添加事件监听器（为规则引擎预留）
   * @returns 取消监听的函数
   */
  public on(listener: RuleEngineListener): () => void {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index > -1) {
        this.listeners.splice(index, 1);
      }
    };
  }

  /**
   * 添加诊断结果监听器
   * @returns 取消监听的函数
   */
  public addResultListener(listener: (result: DiagnosisResult) => void): () => void {
    this.diagnosisResultListeners.push(listener);
    return () => {
      const index = this.diagnosisResultListeners.indexOf(listener);
      if (index > -1) {
        this.diagnosisResultListeners.splice(index, 1);
      }
    };
  }

  /**
   * 开始教学任务
   */
  public startTask(taskId: string, taskName: string, objectives?: string[]): void {
    const task: TaskContext = {
      taskId,
      taskName,
      startTime: Date.now(),
      objectives,
    };
    
    this.sessionContext.currentTask = task;

    this.emit({
      projectId: this.sessionContext.currentProjectId || 'unknown',
      action: 'TASK_START',
      target: `task_${taskId}`,
      parameters: { taskName, objectives },
      metadata: { source: 'user' },
    });

    if (this.config.debug) {
      console.log('[Diag] 任务开始:', taskName, taskId);
    }
  }

  /**
   * 结束教学任务
   */
  public endTask(taskId: string, success: boolean, reason?: string): void {
    const task = this.sessionContext.currentTask;
    
    if (task && task.taskId === taskId) {
      const duration = Date.now() - task.startTime;
      
      this.emit({
        projectId: this.sessionContext.currentProjectId || 'unknown',
        taskId,
        action: 'TASK_END',
        target: `task_${taskId}`,
        parameters: {
          success,
          duration,
          reason,
          taskName: task.taskName,
        },
        metadata: { source: 'user' },
      });

      this.sessionContext.currentTask = undefined;

      if (this.config.debug) {
        console.log('[Diag] 任务结束:', taskId, success ? '成功' : '失败');
      }
    }
  }

  /**
   * 完成任务步骤
   */
  public completeTaskStep(stepNumber: number, totalSteps: number): void {
    const task = this.sessionContext.currentTask;
    if (task) {
      task.currentStep = stepNumber;
      task.totalSteps = totalSteps;

      this.emit({
        projectId: this.sessionContext.currentProjectId || 'unknown',
        taskId: task.taskId,
        action: 'TASK_STEP_COMPLETE',
        target: `task_${task.taskId}_step_${stepNumber}`,
        parameters: { stepNumber, totalSteps, progress: stepNumber / totalSteps },
        metadata: { source: 'user' },
      });
    }
  }

  // ============================================================================
  // 批量上报
  // ============================================================================

  /**
   * 初始化自动上报
   */
  private initAutoReport(): void {
    if (this.reportTimer) {
      clearInterval(this.reportTimer);
    }
    
    this.reportTimer = setInterval(() => {
      if (this.eventQueue.length > 0) {
        this.flushQueue();
      }
    }, this.config.batchInterval);
  }

  /**
   * 初始化页面卸载处理
   */
  private initUnloadHandler(): void {
    if (this.unloadHandlerAttached || typeof window === 'undefined') return;
    
    window.addEventListener('beforeunload', () => {
      // 本机环形缓冲立即落盘
      this.persistLocalEvents();
      // 用 fetch keepalive 代替 sendBeacon：sendBeacon 无法附加访问码请求头，会被服务端 401 拒绝
      if (this.eventQueue.length > 0 && this.config.enableReport) {
        const events = [...this.eventQueue];
        this.eventQueue = [];
        
        try {
          void fetch(this.config.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
            body: JSON.stringify({ events }),
            keepalive: true,
          });
        } catch {
          /* 卸载阶段无法重试，忽略 */
        }
        
        if (this.config.debug) {
          console.log('[Diag] 页面卸载，发送', events.length, '个事件');
        }
      }
    });

    // visibilitychange 处理（移动端）
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.persistLocalEvents();
        if (this.eventQueue.length > 0) {
          this.flushQueue();
        }
      }
    });

    this.unloadHandlerAttached = true;
  }

  /**
   * 批量上报事件
   */
  private async flushQueue(): Promise<void> {
    if (this.eventQueue.length === 0 || !this.config.enableReport) return;

    const events = [...this.eventQueue];
    this.eventQueue = [];

    try {
      const response = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
        body: JSON.stringify({ events }),
      });

      if (!response.ok) {
        // 鉴权类失败重试也不会成功：丢弃本批避免队列无限膨胀，并明确提示一次
        //（诊断规则本身在本地运行，不受影响）
        const authFailure =
          response.status === 401 ||
          response.status === 403 ||
          (response.status === 503 && (await this.isGateUnconfigured(response)));
        if (authFailure) {
          const now = Date.now();
          if (now - this.lastAuthWarnAt > 5 * 60 * 1000) {
            this.lastAuthWarnAt = now;
            console.warn(
              `[Diag] 诊断事件上报被拒绝（HTTP ${response.status}）：需要先在 AI 助手面板输入访问码，` +
                '且服务端已配置 AI_ACCESS_CODE。学习行为诊断仍在本地正常运行。',
            );
          }
          return;
        }
        throw new Error(`HTTP ${response.status}`);
      }

      const result: ReportResponse = await response.json();

      if (this.config.debug) {
        console.log('[Diag] 上报成功:', events.length, '个事件');
      }
    } catch (error) {
      // 其他失败（网络/5xx），保留事件下次重试
      this.eventQueue = [...events, ...this.eventQueue];
      
      if (this.config.debug) {
        console.warn('[Diag] 上报失败，事件已保留:', error);
      }
    }
  }

  /** 判断 503 是否由「服务端未配置访问码」引起（而非临时故障） */
  private async isGateUnconfigured(response: Response): Promise<boolean> {
    try {
      const body = (await response.clone().json()) as { code?: string };
      return body?.code === 'ai_guard_not_configured';
    } catch {
      return false;
    }
  }

  // ============================================================================
  // 监听器通知
  // ============================================================================

  /**
   * 通知所有监听器
   */
  private notifyListeners(event: DiagnoseEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        if (this.config.debug) {
          console.warn('[Diag] 监听器执行错误:', error);
        }
      }
    }
  }

  /**
   * 初始化规则引擎
   */
  private initRuleEngine(): void {
    if (this.ruleEngineInitialized) return;

    try {
      // 加载预设规则
      ruleEngine.addRules(presetRules);

      // 订阅规则引擎的诊断结果
      ruleEngine.onResult((result: DiagnosisResult) => {
        // 通知诊断结果监听器
        this.notifyDiagnosisResultListeners(result);

        // 调试输出
        if (this.config.debug) {
          console.log('[Diag] 诊断结果:', {
            ruleId: result.ruleId,
            ruleName: result.ruleName,
            scoreDelta: result.scoreDelta,
            dimension: result.teachingDimension,
            tags: result.tags,
          });
        }
      });

      this.ruleEngineInitialized = true;

      if (this.config.debug) {
        console.log('[Diag] 规则引擎初始化完成，已加载', presetRules.length, '条规则');
      }
    } catch (error) {
      console.error('[Diag] 规则引擎初始化失败:', error);
    }
  }

  /**
   * 初始化序列层聚合器
   *
   * 只订阅本总线自己的事件缓冲，不反向依赖总线单例，避免循环引用；
   * 聚合计算在浏览器空闲时执行，页面隐藏/卸载时补跑一次。
   */
  private initSequenceAggregator(): void {
    try {
      this.sequenceAggregator = new SequenceAggregator({
        getEvents: () => this.layerEvents,
        emit: (event) => this.emit(event),
        isEnabled: () => this.isRecording,
      });
      this.sequenceAggregator.start();
    } catch (error) {
      console.warn('[Diag] 序列层聚合器初始化失败:', error);
    }
  }

  /**
   * 使用规则引擎处理事件
   */
  private async processWithRuleEngine(event: DiagnoseEvent): Promise<void> {
    if (!this.ruleEngineInitialized) return;

    try {
      const results = await ruleEngine.processEvent(event);
      if (results.length > 0) {
        // 诊断规则不各写一套结论：统一经 judge() 解释为提示 / 推进 / 阻断
        this.lastJudgment = judge({
          source: 'diagnosis',
          subjectId: this.sessionContext.sessionId,
          diagnosisResults: results,
        });
      }
    } catch (error) {
      if (this.config.debug) {
        console.warn('[Diag] 规则引擎处理失败:', error);
      }
    }
  }

  /**
   * 通知诊断结果监听器
   */
  private notifyDiagnosisResultListeners(result: DiagnosisResult): void {
    for (const listener of this.diagnosisResultListeners) {
      try {
        listener(result);
      } catch (error) {
        if (this.config.debug) {
          console.warn('[Diag] 诊断结果监听器执行错误:', error);
        }
      }
    }
  }

  /**
   * 添加诊断结果监听器
   */
  public onDiagnosisResult(listener: (result: DiagnosisResult) => void): () => void {
    this.diagnosisResultListeners.push(listener);
    return () => {
      const index = this.diagnosisResultListeners.indexOf(listener);
      if (index > -1) {
        this.diagnosisResultListeners.splice(index, 1);
      }
    };
  }

  /**
   * 获取当前诊断统计
   */
  public getDiagnosisStats() {
    return ruleEngine.getStats(this.sessionContext.sessionId);
  }

  /**
   * 获取维度分数
   */
  public getDimensionScores() {
    return ruleEngine.getDimensionScores(this.sessionContext.sessionId);
  }

  /**
   * 获取 AI 提问得分（独立评分类别）
   */
  public getAiScores() {
    return ruleEngine.getAiScores(this.sessionContext.sessionId);
  }

  // ============================================================================
  // 本机环形缓冲（脱敏事件，刷新后仍在；与上报无关）
  // ============================================================================

  /** 启动时恢复本机事件（只接受结构完整的对象） */
  private hydrateLocalEvents(): void {
    try {
      const raw = localStorage.getItem(LOCAL_BEHAVIOR_EVENTS_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      this.localEvents = parsed
        .filter(
          (item): item is DiagnoseEvent =>
            !!item && typeof item === 'object' && typeof (item as DiagnoseEvent).action === 'string'
        )
        .slice(-LOCAL_BEHAVIOR_EVENTS_LIMIT);
    } catch {
      this.localEvents = [];
    }
  }

  /** 写入环形缓冲（传入的必须已是脱敏事件） */
  private recordLocalEvent(event: DiagnoseEvent): void {
    this.localEvents.push(event);
    if (this.localEvents.length > LOCAL_BEHAVIOR_EVENTS_LIMIT) {
      this.localEvents.splice(0, this.localEvents.length - LOCAL_BEHAVIOR_EVENTS_LIMIT);
    }
    this.scheduleLocalPersist();
  }

  /** 合并写盘，避免高频事件（缩放/拖拽）反复序列化 */
  private scheduleLocalPersist(): void {
    if (this.localPersistTimer) return;
    this.localPersistTimer = setTimeout(() => {
      this.localPersistTimer = null;
      this.persistLocalEvents();
    }, 500);
  }

  /** 立即写盘（卸载前调用） */
  private persistLocalEvents(): void {
    try {
      localStorage.setItem(LOCAL_BEHAVIOR_EVENTS_KEY, JSON.stringify(this.localEvents));
    } catch {
      /* 配额不足或隐私模式：本机缓冲降级为仅内存 */
    }
  }

  /** 读取本机环形缓冲（最新在后） */
  public getLocalEvents(count: number = 100): DiagnoseEvent[] {
    return this.localEvents.slice(-Math.max(0, count));
  }

  /** 清空本机环形缓冲 */
  public clearLocalEvents(): void {
    this.localEvents = [];
    this.persistLocalEvents();
  }

  /** 最近一次诊断判定（提示 / 推进 / 阻断） */
  public getLastJudgment(): JudgmentResult | null {
    return this.lastJudgment;
  }

  // ============================================================================
  // 调试工具
  // ============================================================================

  /**
   * 添加到最近事件缓存
   */
  private addToRecent(event: DiagnoseEvent): void {
    this.recentEvents.push(event);
    if (this.recentEvents.length > this.maxRecentEvents) {
      this.recentEvents.shift();
    }
  }

  /**
   * 获取调试工具
   */
  public getDebugTools(): DiagnosisDebugTools {
    return {
      getRecentEvents: (count: number) => 
        this.recentEvents.slice(-count),
      
      startRecording: () => {
        this.isRecording = true;
        if (this.config.debug) console.log('[Diag] 开始录制');
      },
      
      stopRecording: () => {
        this.isRecording = false;
        if (this.config.debug) console.log('[Diag] 停止录制');
      },
      
      exportEvents: () => 
        JSON.stringify(this.recentEvents, null, 2),
      
      clearEvents: () => {
        this.eventQueue = [];
        this.recentEvents = [];
        if (this.config.debug) console.log('[Diag] 事件已清空');
      },
      
      getContext: () => ({ ...this.sessionContext }),

      isReportingEnabled: () => this.config.enableReport,

      setReporting: (enabled: boolean) => this.setReporting(enabled),

      getLocalEvents: (count: number = 100) => this.getLocalEvents(count),

      clearLocalEvents: () => this.clearLocalEvents(),

      getLastJudgment: () => this.lastJudgment,
    };
  }

  /**
   * 发射一条常规层功能执行事件（L1_FEATURE_RUN）
   *
   * 约定：分析工具只在「结果卡写入之后」调用本方法，不参与任何计算；
   * 记录功能键、成败、耗时、深度与是否成果落地，便于常规层画像直接消费。
   */
  public emitFeatureRun(payload: {
    feature: string;
    outcome: 'success' | 'failure';
    durationMs?: number;
    /** 深度 1–4（由调用方按「改参/重试/落地」判断，缺省按 1） */
    depth?: number;
    landed?: boolean;
    /** 上游功能键（联动来源） */
    linkedFrom?: string;
    target?: string;
  }): void {
    this.emit({
      projectId: '',
      action: 'L1_FEATURE_RUN',
      target: payload.target ?? `feature_${payload.feature}`,
      parameters: {
        feature: payload.feature,
        outcome: payload.outcome,
        durationMs: Math.max(0, Math.round(payload.durationMs ?? 0)),
        depth: payload.depth ?? 1,
        landed: payload.landed === true,
        linkedFrom: payload.linkedFrom ?? '',
      },
      metadata: {
        source: 'system',
        duration: Math.max(0, Math.round(payload.durationMs ?? 0)),
        error: payload.outcome === 'failure' ? 'failed' : undefined,
      },
    });
  }

  /** 按层读取本次会话的事件（只读快照，供面板/报表/测试使用） */
  public getLayerEvents(layer?: 'L1' | 'L2' | 'L3', count = 100): DiagnoseEvent[] {
    const list = layer
      ? this.layerEvents.filter((e) => (e.layer ?? inferLayer(e.action)) === layer)
      : this.layerEvents;
    return list.slice(-count);
  }

  /** 立即结算一次序列层窗口（页面隐藏 / 测试用） */
  public flushSequence(force = true): void {
    this.sequenceAggregator?.flush(force);
  }

  /**
   * 获取会话上下文
   */
  public getContext(): SessionContext {
    return { ...this.sessionContext };
  }

  /**
   * 获取当前任务
   */
  public getCurrentTask(): TaskContext | undefined {
    return this.sessionContext.currentTask;
  }

  // ============================================================================
  // 生命周期
  // ============================================================================

  /**
   * 销毁事件总线
   */
  public destroy(): void {
    if (this.reportTimer) {
      clearInterval(this.reportTimer);
      this.reportTimer = null;
    }
    if (this.sequenceAggregator) {
      this.sequenceAggregator.stop();
      this.sequenceAggregator = null;
    }
    if (this.localPersistTimer) {
      clearTimeout(this.localPersistTimer);
      this.localPersistTimer = null;
    }
    this.persistLocalEvents();
    
    // 最后一次上报
    if (this.eventQueue.length > 0) {
      this.flushQueue();
    }
    
    this.listeners = [];
    DiagnosisEventBus.instance = null;
    
    if (this.config.debug) {
      console.log('[Diag] 事件总线已销毁');
    }
  }
}

// ============================================================================
// 便捷导出
// ============================================================================

/** 全局事件总线实例 */
export const diagnosisBus = DiagnosisEventBus.getInstance();

/** 节流发送（用于高频事件） */
export function createThrottledEmit(delay: number = 1000) {
  let lastTime = 0;
  let pendingEvent: Omit<DiagnoseEvent, 'sessionId' | 'userId' | 'timestamp'> | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  return (
    event: Omit<DiagnoseEvent, 'sessionId' | 'userId' | 'timestamp'>
  ): void => {
    const now = Date.now();
    
    if (now - lastTime >= delay) {
      diagnosisBus.emit(event);
      lastTime = now;
      pendingEvent = null;
    } else {
      pendingEvent = event;
      if (!timeoutId) {
        timeoutId = setTimeout(() => {
          if (pendingEvent) {
            diagnosisBus.emit(pendingEvent);
            lastTime = Date.now();
            pendingEvent = null;
          }
          timeoutId = null;
        }, delay - (now - lastTime));
      }
    }
  };
}

// ============================================================================
// 开发环境调试工具挂载
// ============================================================================

if (typeof window !== 'undefined' && typeof import.meta !== 'undefined' && (import.meta as any).env?.DEV) {
  (window as unknown as Record<string, unknown>).diagDebug = diagnosisBus.getDebugTools();
  console.log('[Diag] 调试工具已挂载到 window.diagDebug');
}
