/**
 * 规则引擎核心类
 * 负责处理事件、匹配规则、生成诊断结果
 */

import type { DiagnoseEvent } from '../types/diagnosis';
import type {
  DiagnosisRule,
  SessionContext,
  DiagnosisResult,
  DiagnosisEvidence,
  RuleTriggerRecord,
  RuleId,
  TeachingDimension,
  RuleEngineConfig,
  AiScoreEntry,
} from '../types/ruleEngine';
import { RuleMatcher } from './ruleMatcher';

/**
 * 默认配置（内联以避免导入问题）
 */
const DEFAULT_CONFIG: RuleEngineConfig = {
  enabled: true,
  maxEventHistory: 1000,
  defaultCooldown: 5000,
  recordEvidence: true,
  logLevel: 'info',
};

/**
 * 生成唯一ID
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * 规则引擎类
 */
export class DiagnosisRuleEngine {
  private static instance: DiagnosisRuleEngine | null = null;

  /** 规则集合 */
  private rules: Map<RuleId, DiagnosisRule> = new Map();
  
  /** 会话上下文 */
  private sessions: Map<string, SessionContext> = new Map();
  
  /** 规则匹配器 */
  private matcher: RuleMatcher;
  
  /** 配置 */
  private config: RuleEngineConfig;
  
  /** 诊断结果监听器 */
  private resultListeners: Array<(result: DiagnosisResult) => void> = [];
  
  /** 日志输出 */
  private log: (level: string, message: string, data?: unknown) => void;

  private constructor(config?: Partial<RuleEngineConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config } as RuleEngineConfig;
    this.matcher = new RuleMatcher();
    
    // 日志函数
    this.log = (level, message, data) => {
      if (this.config.logLevel === 'debug') {
        console.log(`[RuleEngine:${level}]`, message, data ?? '');
      } else if (level === 'error' || level === 'warn') {
        console.log(`[RuleEngine:${level}]`, message, data ?? '');
      }
    };
  }

  /**
   * 获取单例实例
   */
  static getInstance(config?: Partial<RuleEngineConfig>): DiagnosisRuleEngine {
    if (!DiagnosisRuleEngine.instance) {
      DiagnosisRuleEngine.instance = new DiagnosisRuleEngine(config);
    }
    return DiagnosisRuleEngine.instance;
  }

  /**
   * 创建会话上下文
   */
  private createSessionContext(sessionId: string): SessionContext {
    return {
      sessionId,
      eventHistory: [],
      stateSnapshots: new Map(),
      ruleTriggers: new Map(),
      dimensionScores: new Map(),
      aiScores: new Map(),
      metadata: {
        startTime: Date.now(),
        totalEvents: 0,
        lastActivityTime: Date.now(),
        learningPath: [],
      },
    };
  }

  /**
   * 获取或创建会话上下文
   */
  private getOrCreateSession(sessionId: string): SessionContext {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = this.createSessionContext(sessionId);
      this.sessions.set(sessionId, session);
    }
    return session;
  }

  /**
   * 更新会话上下文
   */
  private updateSessionContext(
    session: SessionContext,
    event: DiagnoseEvent
  ): void {
    // 添加事件到历史（限制大小）
    session.eventHistory.push(event);
    if (session.eventHistory.length > this.config.maxEventHistory) {
      session.eventHistory.shift();
    }

    // 更新状态快照
    if (event.stateSnapshot) {
      session.stateSnapshots.set(event.timestamp.toString(), event.stateSnapshot);
    }

    // 更新元数据
    session.metadata.totalEvents++;
    session.metadata.lastActivityTime = Date.now();
  }

  /**
   * 检查规则是否应该触发
   */
  private shouldTriggerRule(
    rule: DiagnosisRule,
    session: SessionContext
  ): boolean {
    const triggers = session.ruleTriggers.get(rule.ruleId) || [];
    const now = Date.now();

    // 检查最大触发次数
    if (rule.execution?.maxTriggers !== undefined) {
      if (triggers.length >= rule.execution.maxTriggers) {
        return false;
      }
    }

    // 检查冷却时间
    if (rule.execution?.cooldown !== undefined && triggers.length > 0) {
      const lastTrigger = triggers[triggers.length - 1];
      if (now - lastTrigger.timestamp < rule.execution.cooldown) {
        return false;
      }
    } else if (this.config.defaultCooldown > 0 && triggers.length > 0) {
      const lastTrigger = triggers[triggers.length - 1];
      if (now - lastTrigger.timestamp < this.config.defaultCooldown) {
        return false;
      }
    }

    return true;
  }

  /**
   * 处理 AI 提问事件：按主题累计独立得分（不并入四大维度、不触发现有规则）
   * 分值 = ceil(规则基准分/2)，每多问一次递减 1 分，直到 0。
   */
  private processAiQuery(session: SessionContext, event: DiagnoseEvent): void {
    const topic = String(event.parameters?.topic ?? '').trim();
    if (!topic) return;

    const ruleId = (event.parameters?.matchedRuleId as RuleId | undefined) ?? undefined;
    const fallbackBase = Number(event.parameters?.baseScore) || 4;

    const rule = ruleId ? this.rules.get(ruleId) : undefined;
    const ruleScore = rule?.output.scoreDelta;
    const base = typeof ruleScore === 'number' && ruleScore > 0 ? ruleScore : fallbackBase;
    const half = Math.ceil(base / 2);

    const cur = session.aiScores.get(topic);
    const count = cur ? cur.count : 0;

    // 本次加分：基准半值随提问次数递减 1，直到 0
    const add = Math.max(half - count, 0);

    const entry = {
      topic,
      totalScore: (cur?.totalScore ?? 0) + add,
      count: count + 1,
      matchedRuleId: ruleId,
      baseScore: half,
      lastAt: Date.now(),
    };
    session.aiScores.set(topic, entry);
  }

  /**
   * 构建诊断证据
   */
  private buildEvidence(
    rule: DiagnosisRule,
    session: SessionContext,
    event: DiagnoseEvent
  ): DiagnosisEvidence[] {
    if (!this.config.recordEvidence) {
      return [];
    }

    const evidence: DiagnosisEvidence[] = [];

    // 主要触发事件
    evidence.push({
      type: 'event',
      eventIds: [event.timestamp.toString()],
      description: `触发规则的事件: ${event.action}`,
      data: {
        action: event.action,
        target: event.target,
        parameters: event.parameters,
      },
    });

    // 状态变化
    if (event.stateSnapshot) {
      evidence.push({
        type: 'state',
        eventIds: [event.timestamp.toString()],
        description: '操作前后的状态变化',
        data: event.stateSnapshot,
      });
    }

    return evidence;
  }

  /**
   * 执行规则，生成诊断结果
   */
  private executeRule(
    rule: DiagnosisRule,
    session: SessionContext,
    event: DiagnoseEvent
  ): DiagnosisResult {
    const resultId = generateId();

    // 构建证据
    const evidence = this.buildEvidence(rule, session, event);

    // 计算分数
    const scoreDelta = rule.output.scoreDelta ?? 0;
    const dimensionScores = rule.output.dimensionScores ?? {};

    // 更新维度分数
    for (const [dimension, score] of Object.entries(dimensionScores)) {
      const current = session.dimensionScores.get(dimension as TeachingDimension) ?? 0;
      session.dimensionScores.set(dimension as TeachingDimension, current + score);
    }

    // 确定严重程度
    let severity: 'info' | 'warning' | 'success' | 'error' = 'info';
    if (scoreDelta > 0) severity = 'success';
    else if (scoreDelta < 0) severity = 'warning';
    else if (rule.output.metadata?.confidence === 1) severity = 'info';

    const result: DiagnosisResult = {
      resultId,
      ruleId: rule.ruleId,
      ruleName: rule.name,
      timestamp: Date.now(),
      teachingDimension: rule.teachingDimension,
      subDimension: rule.subDimension,
      scoreDelta,
      dimensionScores,
      tags: rule.output.tags ?? [],
      feedbackTemplates: rule.output.feedbackTemplates ?? [],
      confidence: rule.output.metadata?.confidence ?? 0.8,
      evidence,
      severity,
      judgment: rule.output.judgment,
    };

    return result;
  }

  /**
   * 记录规则触发
   */
  private recordTrigger(
    session: SessionContext,
    rule: DiagnosisRule,
    result: DiagnosisResult,
    event: DiagnoseEvent
  ): void {
    const triggers = session.ruleTriggers.get(rule.ruleId) || [];
    const record: RuleTriggerRecord = {
      timestamp: Date.now(),
      eventId: event.timestamp.toString(),
      result,
    };
    triggers.push(record);
    session.ruleTriggers.set(rule.ruleId, triggers);
  }

  /**
   * 处理事件（核心方法）
   */
  async processEvent(event: DiagnoseEvent): Promise<DiagnosisResult[]> {
    if (!this.config.enabled) {
      return [];
    }

    const session = this.getOrCreateSession(event.sessionId);
    this.updateSessionContext(session, event);

    // AI 提问：独立计分类别（不匹配现有规则、不并入四大维度）
    if (event.action === 'AI_QUERY') {
      this.processAiQuery(session, event);
      return [];
    }

    // 获取所有启用的规则
    const allRules = Array.from(this.rules.values()).filter(r => r.enabled);

    // 匹配规则
    const matchedRules = this.matcher.matchRules(allRules, session, event);

    if (matchedRules.length === 0) {
      return [];
    }

    this.log('info', `匹配到 ${matchedRules.length} 条规则`, {
      ruleIds: matchedRules.map(r => r.ruleId),
    });

    // 执行匹配的规则
    const results: DiagnosisResult[] = [];
    for (const rule of matchedRules) {
      if (this.shouldTriggerRule(rule, session)) {
        const result = this.executeRule(rule, session, event);
        results.push(result);

        // 记录触发
        this.recordTrigger(session, rule, result, event);

        // 通知监听器
        this.resultListeners.forEach(listener => {
          try {
            listener(result);
          } catch (e) {
            this.log('error', '监听器执行失败', e);
          }
        });
      }
    }

    return results;
  }

  /**
   * 添加规则
   */
  addRule(rule: DiagnosisRule): void {
    this.rules.set(rule.ruleId, rule);
    this.log('info', `添加规则: ${rule.ruleId} - ${rule.name}`);
  }

  /**
   * 批量添加规则
   */
  addRules(rules: DiagnosisRule[]): void {
    rules.forEach(rule => this.addRule(rule));
  }

  /**
   * 移除规则
   */
  removeRule(ruleId: RuleId): boolean {
    return this.rules.delete(ruleId);
  }

  /**
   * 启用/禁用规则
   */
  setRuleEnabled(ruleId: RuleId, enabled: boolean): boolean {
    const rule = this.rules.get(ruleId);
    if (rule) {
      rule.enabled = enabled;
      return true;
    }
    return false;
  }

  /**
   * 获取规则
   */
  getRule(ruleId: RuleId): DiagnosisRule | undefined {
    return this.rules.get(ruleId);
  }

  /**
   * 获取所有规则
   */
  getAllRules(): DiagnosisRule[] {
    return Array.from(this.rules.values());
  }

  /**
   * 获取会话上下文
   */
  getSession(sessionId: string): SessionContext | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * 获取会话的维度分数
   */
  getDimensionScores(sessionId: string): Record<TeachingDimension, number> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return {
        '地理实践力': 0,
        '综合思维': 0,
        '区域认知': 0,
        '人地协调观': 0,
      };
    }

    return {
      '地理实践力': session.dimensionScores.get('地理实践力') ?? 0,
      '综合思维': session.dimensionScores.get('综合思维') ?? 0,
      '区域认知': session.dimensionScores.get('区域认知') ?? 0,
      '人地协调观': session.dimensionScores.get('人地协调观') ?? 0,
    };
  }

  /**
   * 获取会话的 AI 提问得分（独立评分类别，按主题聚合）
   */
  getAiScores(sessionId: string): Record<string, AiScoreEntry> {
    const session = this.sessions.get(sessionId);
    if (!session) return {};
    const out: Record<string, AiScoreEntry> = {};
    session.aiScores.forEach((entry, topic) => {
      out[topic] = { ...entry };
    });
    return out;
  }

  /**
   * 添加诊断结果监听器
   */
  onResult(listener: (result: DiagnosisResult) => void): () => void {
    this.resultListeners.push(listener);
    return () => {
      const index = this.resultListeners.indexOf(listener);
      if (index > -1) {
        this.resultListeners.splice(index, 1);
      }
    };
  }

  /**
   * 清理会话
   */
  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /**
   * 清理所有会话
   */
  clearAllSessions(): void {
    this.sessions.clear();
  }

  /**
   * 重置引擎
   */
  reset(): void {
    this.rules.clear();
    this.sessions.clear();
    this.resultListeners = [];
  }

  /**
   * 获取统计信息
   */
  getStats(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return null;
    }

    const ruleTriggerCounts: Record<RuleId, number> = {};
    session.ruleTriggers.forEach((triggers, ruleId) => {
      ruleTriggerCounts[ruleId] = triggers.length;
    });

    return {
      totalEvents: session.metadata.totalEvents,
      totalTriggers: Array.from(session.ruleTriggers.values())
        .reduce((sum, t) => sum + t.length, 0),
      dimensionScores: this.getDimensionScores(sessionId),
      ruleTriggerCounts,
      timeRange: {
        start: session.metadata.startTime,
        end: Date.now(),
      },
    };
  }
}

// 导出单例获取函数
export const getRuleEngine = (config?: Partial<RuleEngineConfig>) => 
  DiagnosisRuleEngine.getInstance(config);

// 导出默认实例
export const ruleEngine = DiagnosisRuleEngine.getInstance();
