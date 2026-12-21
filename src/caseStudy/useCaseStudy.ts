/**
 * 情景案例状态机 Hook
 *
 * 只推进"剧情"，不参与评分：章节能否进入下一步取决于
 *  (a) 诊断事件中出现了该幕需要的行为（detectedActions）；
 *  (b) 对应名称的高程图层已加载（requireLayerMatch）；
 *  (c) 用户主动点击"跳过/直接进行"放行（保证流程始终能走通、有结尾）。
 *
 * 每幕完成都会向 chatService 推送一条 AI 鼓励（正反馈），并记录完成的幕。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../hooks/useAppStore';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { judge } from '../rules/judgment';
import type { DiagnoseEvent } from '../types/diagnosis';
import { chatService } from '../services/chatService';
import { npcStore } from '../npc/npcStore';
import { caseStepTracker } from '../diagnosis/module/caseTiming';
import { caseStudyStore } from './caseStudyStore';
import { caseScoreStore } from './caseScoreStore';
import { computeHickoryScore, HICKORY_SLUG } from './hickoryScoring';
import type { Layer } from '../types';
import type { CaseAct, CaseActStatus, CaseDef, CaseGoal, CaseRunState } from './types';

/** 本地持久化：标记"用户是否已经看过/完成过案例引导"（首访引导用） */
const STORAGE_KEY = 'tianmu_case_progress';

/** 判断一个门禁目标是否被既有诊断事件满足 */
export function matchGoal(goal: CaseGoal, events: DiagnoseEvent[], layers?: Layer[]): boolean {
  const hits = events.filter((ev) => {
    if (!goal.actions.includes(ev.action)) return false;
    const params = (ev as { parameters?: Record<string, unknown> }).parameters ?? {};
    if (goal.exact) {
      for (const k of Object.keys(goal.exact)) {
        if (String(params[k] ?? '') !== String(goal.exact[k])) return false;
      }
    }
    if (goal.atLeast) {
      for (const k of Object.keys(goal.atLeast)) {
        const v = Number(params[k]);
        if (!Number.isFinite(v) || v < (goal.atLeast[k] as number)) return false;
      }
    }
    return true;
  });
  const hit = goal.mode === 'count' ? hits.length >= (goal.count ?? 1) : hits.length > 0;
  if (hit) return true;
  // 已加载示例图层兜底：用户在进入情景任务前已加载好情景数据时，直接识别为已完成，无需清空重载
  if (
    layers &&
    goal.exact?.sampleId &&
    (goal.actions.includes('DATA_IMPORT') || goal.actions.includes('DEM_LOAD'))
  ) {
    const sid = String(goal.exact.sampleId);
    if (layers.some((l) => l.sampleId === sid)) return true;
  }
  // 刷新后诊断事件流被清空，但小山的答题进度是持久化的：
  // 对「答对小山这一问」类门禁用持久化记录兜底，避免流程卡死。
  const answerActId = goal.actions.includes('CASE_ANSWER') ? goal.exact?.actId : undefined;
  if (answerActId && String(goal.exact?.correct ?? '') === 'true') {
    return npcStore.isAnsweredAny(String(answerActId));
  }
  // 标注计数兜底：刷新后事件流为空，但已持久化的标注仍挂在图层上
  if (layers && goal.actions.includes('LAYER_LABEL_ADD') && goal.mode === 'count') {
    const placed = layers
      .filter((l) => /等高线/.test(l.name))
      .reduce((n, l) => n + (l.labels?.length ?? 0), 0);
    return placed >= (goal.count ?? 1);
  }
  return false;
}

/**
 * @param pushFeedback 正反馈推送通道。默认推送到 GIS 教学助手；
 *                     带 NPC 的任务可传入 npcStore.push，避免污染助手对话历史。
 */
export function useCaseStudy(def: CaseDef, pushFeedback?: (text: string) => void) {
  const feedbackRef = useRef(pushFeedback);
  useEffect(() => {
    feedbackRef.current = pushFeedback;
  });
  const feedback = useCallback((text: string) => {
    if (feedbackRef.current) feedbackRef.current(text);
    else chatService.pushAssistantText(text);
  }, []);
  const store = useAppStore();
  const layers = store.layers;

  const [state, setState] = useState<CaseRunState>({
    status: 'idle',
    actIndex: -1,
    completedActs: [],
    started: false,
    startedAt: null,
    finishedAt: null,
  });

  // 记录本次会话中已出现的诊断 action（用于行为检测）
  const seenActions = useRef<Set<string>>(new Set());
  // 记录本次会话中出现的完整诊断事件（用于按参数精确匹配"加载了哪份数据"）
  const seenEvents = useRef<DiagnoseEvent[]>([]);
  // 事件版本号：有新诊断事件到达时 +1，强制重算"当前幕是否已满足"
  const [eventVersion, setEventVersion] = useState(0);
  // 门禁提示：当前幕存在未完成目标时给出原因
  const [gateMessage, setGateMessage] = useState<string | null>(null);
  // 当前幕进入时间：用于记录「停留时长」
  const actEnteredAt = useRef(Date.now());

  // 订阅诊断事件流，累积动作与事件
  useEffect(() => {
    const unsub = diagnosisBus.on((ev) => {
      if (ev?.action) {
        seenActions.current.add(ev.action);
        seenEvents.current.push(ev);
        setEventVersion((v) => v + 1);
      }
    });
    return () => unsub();
  }, []);

  // 判断某幕当前是否"已被用户的行为满足"
  const actStatus = useCallback(
    (act: CaseAct): CaseActStatus => {
      const byAction = !!(
        act.detectedActions?.length &&
        act.detectedActions.some((a) => seenActions.current.has(a))
      );
      // 事件级匹配：action 相同，且（若指定 paramKey/paramValue）参数吻合
      const byEvent = !!(
        act.detectedEvents?.length &&
        act.detectedEvents.some(
          (spec) =>
            spec.action &&
            seenEvents.current.some((ev) => {
              if (ev.action !== spec.action) return false;
              if (!spec.paramKey) return true;
              const val = (ev as { parameters?: Record<string, unknown> }).parameters?.[spec.paramKey];
              return String(val ?? '') === (spec.paramValue ?? '');
            })
        )
      );
      // 图层级匹配：仅当能拿到共享图层状态时可靠；组件级 store 下的场景请改用 detectedEvents
      const byLayer =
        !!act.requireLayerMatch &&
        layers.some(
          (l) =>
            (l.name || '').includes(act.requireLayerMatch!) &&
            (l as { type?: string }).type === 'dem'
        );
      // 严格门禁目标匹配
      const goalMet: Record<string, boolean> = {};
      const goalUnavailable: Record<string, boolean> = {};
      const pendingGoals: CaseGoal[] = [];
      let goalsSatisfied = true;
      if (act.goals?.length) {
        for (const g of act.goals) {
          const met = matchGoal(g, seenEvents.current, layers);
          const unavailable = g.openSourceUnavailable === true;
          goalMet[g.id] = met;
          goalUnavailable[g.id] = unavailable;
          // 缺失数据目标不阻断教学流程；其余目标（如排序、导出、问答）仍需真实完成
          if (!met && !unavailable) pendingGoals.push(g);
        }
        goalsSatisfied = pendingGoals.length === 0;
      }
      const status: CaseActStatus = {
        satisfiedByAction: byAction,
        satisfiedByLayer: byLayer,
        satisfiedByEvent: byEvent,
        goals: act.goals ?? [],
        goalMet,
        goalUnavailable,
        pendingGoals,
        goalsSatisfied,
        // 设了严格 goals 时以"全部目标达成"为准；否则回退到宽松判定
        satisfied: act.goals?.length ? goalsSatisfied : byAction || byEvent || byLayer,
      };
      return status;
    },
    [layers, eventVersion]
  );

  /** 显示封面（进入案例但不开始） */
  const openIntro = useCallback(() => {
    setState((s) => ({ ...s, status: 'running', actIndex: 0, started: true, startedAt: s.startedAt ?? Date.now() }));
  }, []);

  /** 从封面开始第一幕 */
  const start = useCallback(() => {
    const now = Date.now();
    diagnosisBus.emit({
      projectId: '',
      action: 'CASE_START',
      target: 'case_study',
      parameters: { slug: def.slug },
    });
    setState((s) => ({
      ...s,
      actIndex: 0,
      status: 'running',
      started: true,
      startedAt: s.startedAt ?? now,
      finishedAt: null,
    }));
    // 模块层：进入第一幕
    if (def.acts[0]) caseStepTracker.enter(def.slug, def.acts[0].id, 0);
  }, [def]);

  /** 推进到下一幕（严格门禁：locked/goals 未达成则不放行），返回是否成功推进 */
  const next = useCallback((): boolean => {
    // feedback 为稳定引用（useCallback），仅用于幕间正反馈推送
    const cur = state.actIndex >= 0 && state.actIndex < def.acts.length ? def.acts[state.actIndex] : null;
    if (cur?.goals?.length) {
      const goals = cur.goals.map((g) => {
        const met = matchGoal(g, seenEvents.current, layers);
        const unavailable = g.openSourceUnavailable === true;
        return {
          id: g.id,
          label: unavailable && !g.label.includes('数据未提供') ? `${g.label}（数据未提供，可演示跳过）` : g.label,
          met: met || unavailable,
          actualMet: met,
        };
      });
      // 统一判定入口：情景门禁只提供「目标是否达成」的事实
      const gate = judge({ source: 'case', subjectId: def.slug, goals });
      // 模块层只统计用户真实完成的目标，缺失数据的豁免不计入达成数
      caseStepTracker.setGoals(goals.filter((g) => g.actualMet).length, goals.length);
      const pending = goals.filter((g) => !g.met);
      if (gate.verdict === 'block') {
        caseStepTracker.noteBlocked();
        setGateMessage(`请先完成当前任务：${pending.map((g) => g.label).join('；')}`);
        diagnosisBus.emit({
          projectId: '',
          action: 'CASE_STEP_BLOCKED',
          target: 'case_study',
          parameters: {
            slug: def.slug,
            actId: cur.id,
            pendingGoalIds: pending.map((g) => g.id),
            pendingCount: pending.length,
          },
          metadata: { source: 'system' },
        });
        diagnosisBus.emit({
          projectId: '',
          action: 'CASE_HINT_SHOWN',
          target: 'case_study',
          parameters: { slug: def.slug, actId: cur.id, source: 'goal_gate' },
          metadata: { source: 'system' },
        });
        return false;
      }
    }
    setGateMessage(null);
    const advancedAt = Date.now();
    const actDurationMs = advancedAt - actEnteredAt.current;
    const completedAct = state.actIndex >= 0 ? def.acts[state.actIndex] : null;
    const nextActIndex = state.actIndex + 1;
    setState((s) => {
      const completed = s.actIndex >= 0 ? def.acts[s.actIndex].id : null;
      const doneActs = completed && !s.completedActs.includes(completed) ? [...s.completedActs, completed] : s.completedActs;
      const nextIdx = s.actIndex + 1;
      if (nextIdx >= def.acts.length) {
        // 模块层：最后一步结束（产出本步时长与纠错计数）
        caseStepTracker.exit();
        diagnosisBus.emit({
          projectId: '',
          action: 'CASE_COMPLETE',
          target: 'case_study',
          parameters: { slug: def.slug, durationMs: actDurationMs },
        });
        return {
          ...s,
          status: 'done',
          completedActs: doneActs,
          actIndex: nextIdx - 1,
          finishedAt: Date.now(),
        };
      }
      // 模块层：结算上一步并进入下一步
      if (def.acts[nextIdx]) caseStepTracker.enter(def.slug, def.acts[nextIdx].id, nextIdx);
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_STEP',
        target: 'case_study',
        parameters: { slug: def.slug, step: completed, index: s.actIndex },
      });
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_ADVANCE',
        target: 'case_study',
        parameters: {
          slug: def.slug,
          fromActId: completed ?? '',
          toActId: def.acts[nextIdx]?.id ?? '',
          durationMs: actDurationMs,
        },
        metadata: { source: 'user', duration: actDurationMs },
      });
      return { ...s, completedActs: doneActs, actIndex: nextIdx };
    });
    // 正反馈放到状态更新之外，避免在渲染期间更新 ChatBubble 等外部组件
    if (completedAct && nextActIndex < def.acts.length) feedback(completedAct.praise);
    actEnteredAt.current = advancedAt;
    return true;
  }, [def, state.actIndex, feedback, layers]);

  /** 直接跳至结局（用于已跑过的用户快速收尾） */
  const finishNow = useCallback(() => {
    def.acts.forEach((a) => feedback(a.praise));
    setState((s) => {
      caseStepTracker.exit();
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_COMPLETE',
        target: 'case_study',
        parameters: { slug: def.slug, skipped: true },
      });
      return {
        status: 'done',
        actIndex: def.acts.length - 1,
        completedActs: def.acts.map((a) => a.id),
        started: true,
        startedAt: s.startedAt ?? Date.now(),
        finishedAt: Date.now(),
      };
    });
  }, [def, feedback]);

  /** 重新开始：重置剧情与案例相关本地数据，但保留诊断行为埋点历史 */
  const reset = useCallback(() => {
    seenActions.current.clear();
    seenEvents.current = [];
    setEventVersion(0);
    setGateMessage(null);
    actEnteredAt.current = Date.now();
    caseStepTracker.reset();
    diagnosisBus.emit({
      projectId: '',
      action: 'CASE_RESET',
      target: 'case_study',
      parameters: { slug: def.slug },
    });
    caseStudyStore.reset();
    // 小山的答题进度（含感叹号步骤的持久化记录）随案例一起重置，重走时提问会重新出现
    npcStore.reset();
    setState({
      status: 'idle',
      actIndex: -1,
      completedActs: [],
      started: false,
      startedAt: null,
      finishedAt: null,
    });
  }, [def]);

  // 全案例已达成的门禁目标（小山感叹号据 afterGoals 逐个解锁）
  const metGoalIds = useMemo(() => {
    const ids: string[] = [];
    def.acts.forEach((a) => {
      (a.goals ?? []).forEach((g) => {
        if (matchGoal(g, seenEvents.current, layers) && !ids.includes(g.id)) ids.push(g.id);
      });
    });
    return ids;
  }, [def, eventVersion, layers]);

  // 同步快照到共享 store（任务数据面板的情景案例分析据此渲染）
  useEffect(() => {
    const act = state.actIndex >= 0 && state.actIndex < def.acts.length ? def.acts[state.actIndex] : null;
    caseStudyStore.update({
      active: state.status !== 'idle',
      completed: state.status === 'done',
      caseSlug: def.slug,
      caseName: def.title,
      currentActId: act?.id ?? null,
      currentActName: act?.title ?? null,
      progressPct: state.status === 'done' ? 100 : state.actIndex <= 0 ? 0 : Math.round((Math.min(state.actIndex, def.acts.length - 1) / (def.acts.length - 1)) * 100),
      completedActIds: state.completedActs,
      metGoalIds,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
    });
  }, [state, def, metGoalIds]);

  // 完成结算：山核桃任务在到达结局时计算一次三段式评分并持久化（同一局只结算一次）
  const scoredRunRef = useRef<number | null>(null);
  useEffect(() => {
    if (state.status !== 'done' || !state.finishedAt) return;
    if (def.slug !== HICKORY_SLUG) return;
    if (scoredRunRef.current === state.finishedAt) return;
    scoredRunRef.current = state.finishedAt;
    const skipped = seenEvents.current.some(
      (ev) => ev.action === 'CASE_COMPLETE' && !!ev.parameters?.skipped
    );
    const record = computeHickoryScore({
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
      completedActIds: state.completedActs,
      metGoalIds,
      npc: npcStore.getSnapshot(),
      events: [...seenEvents.current],
      layers,
      skipped,
    });
    caseScoreStore.save(record);
  }, [state.status, state.finishedAt, state.completedActs, state.startedAt, def.slug, metGoalIds, layers]);

  const currentAct = useMemo(
    () => (state.actIndex >= 0 && state.actIndex < def.acts.length ? def.acts[state.actIndex] : null),
    [def, state.actIndex]
  );

  const currentStatus = useMemo(
    () => (currentAct ? actStatus(currentAct) : null),
    [currentAct, actStatus]
  );

  const progress = useMemo(() => ({
    done: state.status === 'done',
    ratio:
      state.actIndex <= 0 ? 0 : Math.round((Math.min(state.actIndex, def.acts.length - 1) / (def.acts.length - 1)) * 100),
    step: Math.max(0, state.actIndex),
    total: def.acts.length - 1,
  }), [state, def]);

  return {
    state,
    currentAct,
    currentStatus,
    progress,
    gateMessage,
    openIntro,
    start,
    next,
    finishNow,
    reset,
    actStatus,
  };
}

export { STORAGE_KEY };