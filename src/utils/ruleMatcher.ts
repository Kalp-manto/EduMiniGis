/**
 * 规则匹配器
 * 负责匹配规则条件与事件/状态
 */

import type { DiagnoseEvent } from '../types/diagnosis';
import type {
  RuleCondition,
  EventCondition,
  StateCondition,
  SequenceCondition,
  CountCondition,
  TimeCondition,
  AggregateCondition,
  ConditionGroup,
  SingleCondition,
  SessionContext,
  DiagnosisRule,
} from '../types/ruleEngine';

/**
 * 属性路径解析器
 */
function getValueByPath(obj: unknown, path: string): unknown {
  if (!obj || !path) return undefined;
  
  const keys = path.split('.');
  let current: unknown = obj;
  
  for (const key of keys) {
    if (current === null || current === undefined) return undefined;
    if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  
  return current;
}

/**
 * 事件类型匹配（支持通配符）
 */
function matchEventType(pattern: string, actualType: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) {
    const prefix = pattern.slice(0, -1);
    return actualType.startsWith(prefix);
  }
  if (pattern.startsWith('*')) {
    const suffix = pattern.slice(1);
    return actualType.endsWith(suffix);
  }
  return pattern === actualType;
}

/**
 * 条件操作符求值
 */
function evaluateOperator(
  operator: string,
  actual: unknown,
  expected: unknown
): boolean {
  switch (operator) {
    case 'equals':
      return actual === expected;
    case 'notEquals':
      return actual !== expected;
    case 'contains':
      if (typeof actual === 'string' && typeof expected === 'string') {
        return actual.includes(expected);
      }
      if (Array.isArray(actual)) {
        return actual.includes(expected);
      }
      return false;
    case 'notContains':
      if (typeof actual === 'string' && typeof expected === 'string') {
        return !actual.includes(expected);
      }
      if (Array.isArray(actual)) {
        return !actual.includes(expected);
      }
      return true;
    case 'greaterThan':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'lessThan':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'greaterOrEqual':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lessOrEqual':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'notIn':
      return Array.isArray(expected) && !expected.includes(actual);
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'notExists':
      return actual === undefined || actual === null;
    case 'matches':
      if (typeof actual === 'string' && typeof expected === 'string') {
        try {
          return new RegExp(expected).test(actual);
        } catch {
          return false;
        }
      }
      return false;
    case 'between':
      if (typeof actual === 'number' && Array.isArray(expected) && expected.length === 2) {
        return actual >= expected[0] && actual <= expected[1];
      }
      return false;
    default:
      return false;
  }
}

/**
 * 规则匹配器类
 */
export class RuleMatcher {
  /**
   * 匹配单个事件条件
   */
  matchEventCondition(
    condition: EventCondition,
    event: DiagnoseEvent
  ): boolean {
    // 检查事件类型
    if (!matchEventType(condition.eventType, event.action)) {
      return false;
    }

    // 如果没有属性路径，只要事件类型匹配就返回 true
    if (!condition.propertyPath) {
      if (condition.operator === 'exists') {
        return true;
      }
      return condition.value === undefined || condition.operator === 'equals';
    }

    // 获取属性值
    let actualValue: unknown;
    if (condition.propertyPath.startsWith('parameters.')) {
      const paramPath = condition.propertyPath.replace('parameters.', '');
      actualValue = getValueByPath(event.parameters, paramPath);
    } else if (condition.propertyPath.startsWith('stateSnapshot.')) {
      const statePath = condition.propertyPath.replace('stateSnapshot.', '');
      actualValue = getValueByPath(event.stateSnapshot, statePath);
    } else {
      actualValue = getValueByPath(event, condition.propertyPath);
    }

    // 求值
    return evaluateOperator(condition.operator, actualValue, condition.value);
  }

  /**
   * 匹配状态条件
   */
  matchStateCondition(
    condition: StateCondition,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    let stateValue: unknown;

    // 确定状态来源
    if (condition.source === 'before' && event.stateSnapshot?.before) {
      stateValue = getValueByPath(event.stateSnapshot.before, condition.statePath);
    } else if (condition.source === 'after' && event.stateSnapshot?.after) {
      stateValue = getValueByPath(event.stateSnapshot.after, condition.statePath);
    } else if (condition.source === 'current') {
      stateValue = getValueByPath(session, condition.statePath);
    } else {
      // 默认从事件的状态快照中获取
      stateValue = getValueByPath(event.stateSnapshot, condition.statePath);
    }

    return evaluateOperator(condition.operator, stateValue, condition.value);
  }

  /**
   * 匹配序列条件
   */
  matchSequenceCondition(
    condition: SequenceCondition,
    session: SessionContext
  ): boolean {
    const { eventHistory } = session;
    const { events, timeWindow, orderMatters = true, allowGaps = false, minMatches } = condition;

    if (eventHistory.length === 0) return false;

    // 获取时间窗口内的事件
    let relevantEvents = eventHistory;
    if (timeWindow) {
      const now = Date.now();
      relevantEvents = eventHistory.filter(
        e => now - e.timestamp <= timeWindow
      );
    }

    if (orderMatters) {
      // 顺序重要：按顺序查找匹配
      let searchStart = 0;
      let matchCount = 0;

      for (const expectedEvent of events) {
        let found = false;
        for (let i = searchStart; i < relevantEvents.length; i++) {
          if (this.matchEventCondition(expectedEvent, relevantEvents[i])) {
            found = true;
            searchStart = i + 1;
            matchCount++;
            break;
          }
          if (!allowGaps) break;
        }
        if (!found && !allowGaps) return false;
      }

      return minMatches ? matchCount >= minMatches : matchCount === events.length;
    } else {
      // 顺序不重要：统计匹配数量
      let matchCount = 0;
      for (const expectedEvent of events) {
        const hasMatch = relevantEvents.some(e => 
          this.matchEventCondition(expectedEvent, e)
        );
        if (hasMatch) matchCount++;
      }
      return minMatches ? matchCount >= minMatches : matchCount === events.length;
    }
  }

  /**
   * 匹配计数条件
   */
  matchCountCondition(
    condition: CountCondition,
    session: SessionContext
  ): boolean {
    const { eventHistory } = session;
    const { withinTime, min, max } = condition;

    let relevantEvents = eventHistory;
    if (withinTime) {
      const now = Date.now();
      relevantEvents = eventHistory.filter(
        e => now - e.timestamp <= withinTime
      );
    }

    const count = relevantEvents.filter(e =>
      this.matchEventCondition(condition.condition, e)
    ).length;

    if (min !== undefined && count < min) return false;
    if (max !== undefined && count > max) return false;
    return true;
  }

  /**
   * 匹配时间条件
   */
  matchTimeCondition(
    condition: TimeCondition,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    const { timeType, operator, value, referenceEvent } = condition;

    let actualValue: number;

    switch (timeType) {
      case 'duration':
        // 计算持续时间
        if (session.currentTask) {
          actualValue = Date.now() - session.currentTask.startTime;
        } else {
          actualValue = Date.now() - session.metadata.startTime;
        }
        break;
      case 'interval': {
        // 计算事件间隔（当前事件已入队，故排除 eventHistory 最后一项）
        const history = session.eventHistory.slice(0, -1);
        if (referenceEvent) {
          const lastRefEvent = [...history]
            .reverse()
            .find(e => e.action === referenceEvent);
          if (lastRefEvent) {
            actualValue = event.timestamp - lastRefEvent.timestamp;
          } else {
            return false;
          }
        } else {
          const lastEvent = history[history.length - 1];
          actualValue = lastEvent ? event.timestamp - lastEvent.timestamp : 0;
        }
        break;
      }
      case 'timeofday':
        // 当前时间（小时）
        actualValue = new Date().getHours();
        break;
      default:
        return false;
    }

    return evaluateOperator(operator, actualValue, value);
  }

  /**
   * 匹配聚合条件
   */
  matchAggregateCondition(
    condition: AggregateCondition,
    session: SessionContext
  ): boolean {
    const { function: aggFunc, fieldPath, filter, withinTime, operator, value } = condition;

    let relevantEvents = session.eventHistory;
    if (withinTime) {
      const now = Date.now();
      relevantEvents = relevantEvents.filter(
        e => now - e.timestamp <= withinTime
      );
    }

    if (filter) {
      relevantEvents = relevantEvents.filter(e =>
        this.matchEventCondition(filter, e)
      );
    }

    if (relevantEvents.length === 0) {
      return evaluateOperator(operator, 0, value);
    }

    // 提取值
    const values = relevantEvents
      .map(e => getValueByPath(e, fieldPath))
      .filter((v): v is number => typeof v === 'number');

    if (values.length === 0) {
      return evaluateOperator(operator, 0, value);
    }

    // 计算聚合值
    let result: number;
    switch (aggFunc) {
      case 'sum':
        result = values.reduce((a, b) => a + b, 0);
        break;
      case 'avg':
        result = values.reduce((a, b) => a + b, 0) / values.length;
        break;
      case 'min':
        result = Math.min(...values);
        break;
      case 'max':
        result = Math.max(...values);
        break;
      case 'count':
        result = values.length;
        break;
      default:
        return false;
    }

    return evaluateOperator(operator, result, value);
  }

  /**
   * 匹配单一条件
   */
  matchSingleCondition(
    condition: SingleCondition,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    switch (condition.type) {
      case 'event':
        return this.matchEventCondition(condition, event);
      case 'state':
        return this.matchStateCondition(condition, session, event);
      case 'sequence':
        return this.matchSequenceCondition(condition, session);
      case 'count':
        return this.matchCountCondition(condition, session);
      case 'time':
        return this.matchTimeCondition(condition, session, event);
      case 'aggregate':
        return this.matchAggregateCondition(condition, session);
      default:
        return false;
    }
  }

  /**
   * 匹配条件组
   */
  matchConditionGroup(
    group: ConditionGroup,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    switch (group.type) {
      case 'and':
        return group.conditions.every(c =>
          this.matchCondition(c, session, event)
        );
      case 'or':
        return group.conditions.some(c =>
          this.matchCondition(c, session, event)
        );
      case 'not':
        return !this.matchCondition(group.conditions[0], session, event);
      default:
        return false;
    }
  }

  /**
   * 匹配任意条件
   */
  matchCondition(
    condition: RuleCondition,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    if ('type' in condition) {
      const condType = condition.type;
      if (condType === 'and' || condType === 'or' || condType === 'not') {
        return this.matchConditionGroup(condition as ConditionGroup, session, event);
      }
      return this.matchSingleCondition(condition as SingleCondition, session, event);
    }
    return false;
  }

  /**
   * 匹配规则
   */
  matchRule(
    rule: DiagnosisRule,
    session: SessionContext,
    event: DiagnoseEvent
  ): boolean {
    if (!rule.enabled) return false;
    return this.matchCondition(rule.condition, session, event);
  }

  /**
   * 批量匹配规则
   */
  matchRules(
    rules: DiagnosisRule[],
    session: SessionContext,
    event: DiagnoseEvent
  ): DiagnosisRule[] {
    return rules
      .filter(rule => this.matchRule(rule, session, event))
      .sort((a, b) => b.priority - a.priority); // 按优先级排序
  }
}

// 导出单例
export const ruleMatcher = new RuleMatcher();
