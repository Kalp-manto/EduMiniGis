/**
 * 情景案例·剧情面板
 *
 * 右下角悬浮剧情卡：封面（含 NPC 坐标提问）→ 章节旁白（角色头像）→ 操作引导 → 正反馈 → 结局报告 + 徽章。
 * 可折叠回小胶囊；流程靠手动"下一步"推进，同时显示"行为是否已完成"以提示用户，
 * 并提供"一键加载天目山 DEM"与"跳过"以保证任何用户都能走通、有结尾。
 *
 * - 出发前必须先回答 NPC 的坐标提问（纬度≈30 / 经度≈119 即可，从宽判定，可反复尝试）。
 * - "再走一遍"不再整页刷新，而是重置剧情并清理相关数据（保留诊断埋点历史）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import { ThemedIcon } from '../ui/FlatIcon';
import type { CaseDef, CaseQuickLoad } from './types';
import { useCaseStudy } from './useCaseStudy';
import { parseCoordInput } from './coordValidation';
import { caseStudyStore } from './caseStudyStore';
import { caseScoreStore } from './caseScoreStore';
import { CaseScoreCard } from './CaseScoreCard';
import { TabletExportButton } from '../tabletBridge/TabletExportButton';
import { requestCaseComment } from './caseEvaluationService';
import { TIER_LABELS } from './caseScoreTypes';
import type { CaseBadgeTier, CaseScoreRecord } from './caseScoreTypes';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { chatService } from '../services/chatService';
import { CaseStudyStoryModal } from './CaseStudyStoryModal';
import { CaseGisLessonModal } from './CaseGisLessonModal';
import { CaseGuideOverlay } from './CaseGuideOverlay';
import { useAppSettings } from '../ui/appSettings';

interface Props {
  def: CaseDef;
  /** 快捷加载示例数据（由 App 实现，复用示例数据加载链路） */
  onQuickLoad: (item: CaseQuickLoad) => void | Promise<unknown>;
  /** 打开关联 NPC 对话（def.npcId 存在时可用） */
  onOpenNpc?: () => void;
  /** 重走时清理案例相关图层（由 App 实现，因图层状态在 App 的 store） */
  onResetCase?: () => void;
  /** 外部「打开」信号（菜单栏/入口）。每次递增将展开并取消隐藏面板 */
  openSignal?: number;
  /** 正反馈通道：NPC 任务可注入 npcStore.push，避免污染 GIS 助手对话 */
  onFeedback?: (text: string) => void;
}

export function CaseStudyPanel({ def, onQuickLoad, onOpenNpc, onResetCase, openSignal = 0, onFeedback }: Props) {
  const hook = useCaseStudy(def, onFeedback);
  const [collapsed, setCollapsed] = useState(false);
  /** 被拖出屏幕下方后隐藏 */
  const [hidden, setHidden] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  /** 刚开始任务时自动展示；任务进行中可从顶部按钮回顾 */
  const [lessonOpen, setLessonOpen] = useState(false);
  const [lessonAtStart, setLessonAtStart] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const { settings } = useAppSettings();
  const [coordPhase, setCoordPhase] = useState(false);
  const [coordText, setCoordText] = useState('');
  const [coordError, setCoordError] = useState<string | null>(null);
  /** 非阻塞浮动窗尺寸（可拖右下角缩放） */
  const [size, setSize] = useState({ w: 400, h: 520 });
  /** 右下角缩放手柄状态 */
  const resizeRef = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null);

  // 外部打开信号：展开并取消隐藏
  useEffect(() => {
    if (openSignal > 0) {
      setHidden(false);
      setCollapsed(false);
    }
  }, [openSignal]);

  const onResizeDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    resizeRef.current = { startX: e.clientX, startY: e.clientY, startW: size.w, startH: size.h };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [size]);
  const onResizeMove = useCallback((e: React.PointerEvent) => {
    const r = resizeRef.current;
    if (!r) return;
    const w = Math.max(320, Math.min(window.innerWidth - 24, r.startW + (e.clientX - r.startX)));
    const h = Math.max(360, Math.min(window.innerHeight - 80, r.startH + (e.clientY - r.startY)));
    setSize({ w, h });
  }, []);
  const onResizeUp = useCallback((e: React.PointerEvent) => {
    resizeRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
  }, []);

  // 面板/胶囊整体可拖动（Pointer Events，任意部位按住可拖；交互控件自动排除）
  // freeBottom + onDragOffBottom：拖出屏幕下方 → 隐藏面板（需求：下拖到一定距离完全消失、不受底部边界限制）
  const panelDrag = useDraggable({
    initialX: typeof window !== 'undefined' ? Math.max(8, (window.innerWidth - size.w) / 2) : undefined,
    initialY: typeof window !== 'undefined' ? Math.max(56, (window.innerHeight - size.h) / 2) : undefined,
    width: size.w,
    height: size.h,
    clampToViewport: true,
    freeBottom: true,
    onDragOffBottom: () => setHidden(true),
  });
  // 胶囊点击 vs 拖拽区分：发生位移则不当作点击展开
  const handleAnchorClick = useCallback(() => {
    if (panelDrag.movedRef.current) {
      panelDrag.movedRef.current = false;
      return;
    }
    setCollapsed(false);
  }, [panelDrag]);

  const { state, currentAct, currentStatus, progress, gateMessage, start, next, reset } = hook;

  const guideGoalMet = useMemo(() => {
    const map = { ...(currentStatus?.goalMet ?? {}) };
    // 仅在按键指引中跳过缺失数据步骤；评分仍使用真实达成记录，不把豁免算作成就。
    currentStatus?.goals.forEach((g) => {
      if (g.openSourceUnavailable) map[g.id] = true;
    });
    return map;
  }, [currentStatus]);

  // 切换幕或在设置中关闭时，旧遮罩立即退出。
  useEffect(() => { setGuideOpen(false); }, [currentAct?.id]);
  useEffect(() => { if (!settings.caseGuideEnabled) setGuideOpen(false); }, [settings.caseGuideEnabled]);

  // 仅当直接没开始（idle）时展示封面引导卡；running 的 actIndex===0 是真实开篇章
  const showCover = state.status === 'idle';

  const isActSatisfied = useMemo(() => !!currentStatus?.satisfied, [currentStatus]);

  /** 本幕仍需加载的快捷数据（对应门禁目标尚未达成才展示） */
  const pendingQuickLoads = useMemo(() => {
    const list = currentAct?.quickLoads ?? [];
    return list.filter((ql) => {
      const goal = currentStatus?.goals.find((g) => g.exact?.sampleId === ql.id);
      return !!goal && !currentStatus?.goalMet?.[goal.id];
    });
  }, [currentAct, currentStatus]);

  /** 是否需要「答题」——本幕存在 answer 门禁且尚未达成 */
  const needsNpcAnswer = useMemo(() => {
    if (!def.npcId || !currentStatus) return false;
    const answerGoals = currentStatus.goals.filter((g) => g.id === 'answer' || g.id.startsWith('answer-'));
    return answerGoals.some((g) => !currentStatus.goalMet?.[g.id]);
  }, [def.npcId, currentStatus]);

  const hasCoverPrompt = !!def.coverPrompt;

  const openGisLesson = useCallback((atTaskStart: boolean) => {
    if (!def.gisLesson) return;
    setLessonAtStart(atTaskStart);
    setLessonOpen(true);
  }, [def.gisLesson]);
  const closeGisLesson = useCallback(() => setLessonOpen(false), []);

  /** 提交 NPC 坐标提问：判定从宽（纬度≈30、经度≈119），可反复尝试 */
  const handleCoordSubmit = useCallback(() => {
    const result = parseCoordInput(coordText);
    if (result.ok) {
      caseStudyStore.update({ coordSolved: true, coordAttempts: (caseStudyStore.getSnapshot().coordAttempts ?? 0) });
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_COORD_INPUT',
        target: 'case_study',
        parameters: { slug: def.slug, matched: true, lat: result.lat, lng: result.lng },
      });
      chatService.pushAssistantText('方位确认！天目山就位于 30°N / 119°E 一带，你的判断很准。出发吧！');
      setCoordPhase(false);
      setCoordText('');
      setCoordError(null);
      start();
      openGisLesson(true);
    } else {
      const attempts = (caseStudyStore.getSnapshot().coordAttempts ?? 0) + 1;
      caseStudyStore.update({ coordSolved: false, coordAttempts: attempts });
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_COORD_INPUT',
        target: 'case_study',
        parameters: { slug: def.slug, matched: false, attempt: attempts },
      });
      setCoordError(result.hint ?? '再对一下左下角的读数。');
    }
  }, [coordText, def.slug, start, openGisLesson]);

  const handlePrimary = useCallback(() => {
    if (showCover) {
      diagnosisBus.emit({
        projectId: '',
        action: 'CASE_OPEN',
        target: 'case_study',
        parameters: { slug: def.slug },
      });
      if (!hasCoverPrompt) {
        start();
        openGisLesson(true);
        return;
      }
      if (coordPhase) return; // 已进入提问态，等待提交
      setCoordPhase(true);
      return;
    }
    if (state.status === 'done') {
      setCollapsed(true);
      return;
    }
    if (currentAct?.kind === 'guarded' && !isActSatisfied) {
      // 严格门禁未达成：不放行，展示缺项
      return;
    }
    const ok = next();
    if (ok) setStoryOpen(true);
  }, [showCover, hasCoverPrompt, coordPhase, state.status, currentAct, isActSatisfied, next, start, def.slug, openGisLesson]);

  /** 重走：重置剧情（hook.reset）+ 清理案例图层（App.onResetCase），不整页刷新 */
  const handleReplay = useCallback(() => {
    reset();
    onResetCase?.();
    setCoordPhase(false);
    setCoordText('');
    setCoordError(null);
    setStoryOpen(false);
    setLessonOpen(false);
    chatService.pushAssistantText('已为你重置任务并清理相关图层，随时可以重新出发！');
  }, [reset, onResetCase]);

  const guideOverlay = guideOpen && !['tianmu-dem-contour', 'population-density-scenario'].includes(def.slug) && currentAct && settings.caseGuideEnabled ? (
    <CaseGuideOverlay
      key="case-guide-overlay"
      def={def}
      act={currentAct}
      goalMet={guideGoalMet}
      onClose={() => setGuideOpen(false)}
    />
  ) : null;

  if (collapsed) {
    if (hidden) return guideOverlay;
    return (
      <>
        <div
          className="case-anchor-wrap"
          style={{ left: panelDrag.x, top: panelDrag.y }}
          {...panelDrag.handlers}
          onPointerUp={(e) => {
            panelDrag.handlers.onPointerUp?.(e);
            handleAnchorClick();
          }}
          title="打开情景案例"
          data-case-guide="expand"
        >
          <div className="case-anchor" style={{ width: 200 }}>
            <img src={def.taskpointImage} alt="案例" draggable={false} />
            <span className="case-anchor-label">情景案例{progress.done ? '' : ` · ${progress.step}/${progress.total}`}</span>
          </div>
        </div>
        {guideOverlay}
      </>
    );
  }

  const primaryLabel = showCover
    ? coordPhase && hasCoverPrompt
      ? '…请输入方位'
      : '出发 · 领取任务'
    : state.status === 'done'
      ? '完成 · 收起'
      : currentAct?.kind === 'guarded' && !isActSatisfied
        ? '尚未完成 · 查看缺什么'
        : '进入下一幕';

  const primaryDisabled = !showCover && currentAct?.kind === 'guarded' && !isActSatisfied && state.status !== 'done';

  const renderActCard = (
    <>
      {def.dataNotice && (
        <div className="case-data-notice" data-case-data-notice={def.slug}>
          <span className="font-medium">数据声明 · </span>
          {def.dataNotice}
        </div>
      )}

      {/* 角色行 */}
      <div className="case-ranger-row">
        <img src={def.rangerImage} alt="科考员" className="case-ranger" />
        <div className="role-note">{def.roleNote}</div>
      </div>

      {/* 章节旁白 */}
      <div className="case-act-title">{currentAct?.title ?? def.acts[0]?.title}</div>
      <p className="case-narration">{currentAct?.narration ?? def.acts[0]?.narration}</p>
      {(currentAct?.tip ?? def.acts[0]?.tip) ? (
        <div className="case-tip" data-case-guide="act-tip">
          <span className="text-success font-medium">操作提示 · </span>
          {(currentAct?.tip ?? def.acts[0]?.tip)!}
        </div>
      ) : null}

      {/* 出发前的坐标提问（NPC 交互） */}
      {showCover && coordPhase && def.coverPrompt && (
        <div className="case-coord-block">
          <div className="case-coord-q">
            <span className="text-warning font-semibold">科考队长提问 · </span>
            {def.coverPrompt.question}
          </div>
          <div className="case-coord-form">
            <input
              className="case-coord-input"
              value={coordText}
              onChange={(e) => {
                setCoordText(e.target.value);
                setCoordError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCoordSubmit();
              }}
              placeholder={def.coverPrompt.placeholder}
            />
            <button className="case-btn-primary" onClick={handleCoordSubmit}>
              确认方位 ✓
            </button>
          </div>
          {coordError && <div className="case-coord-error">{coordError}</div>}
        </div>
      )}

      {/* 严格门禁目标清单 */}
      {!showCover && currentAct?.kind === 'guarded' && (currentStatus?.goals?.length ?? 0) > 0 && (
        <div className="case-goals">
          <div className="case-goals-title">当前任务清单</div>
          <ul className="case-goals-list">
            {currentStatus?.goals?.map((g) => {
              const met = currentStatus?.goalMet?.[g.id] ?? false;
              const unavailable = currentStatus?.goalUnavailable?.[g.id] ?? false;
              return (
                <li
                  key={g.id}
                  className={met || unavailable ? 'case-goal-done' : 'case-goal-pending'}
                  data-case-goal-unavailable={unavailable ? 'true' : undefined}
                >
                  <span className="case-goal-mark">{met ? '✓' : unavailable ? '—' : '○'}</span>
                  <span>
                    {g.label}
                    {unavailable && !met ? '（数据未提供，本步可直接继续）' : ''}
                  </span>
                </li>
              );
            })}
          </ul>
          {gateMessage && !isActSatisfied && <div className="case-gate-msg">{gateMessage}</div>}
        </div>
      )}

      {/* 满足状态（常用于用户已完成操作） */}
      {currentAct?.kind !== 'intro' && !showCover && isActSatisfied && (
        <div className="case-satisfied">✓ 检测到你已完成该操作，可以进入下一幕了</div>
      )}

      {/* 操作按钮 */}
      {!(showCover && coordPhase && hasCoverPrompt) && (
        <div className="case-actions case-actions-wrap">
          {def.slug !== 'tianmu-dem-contour' && !showCover && state.status !== 'done' && currentAct && settings.caseGuideEnabled && (
            <button
              type="button"
              className="case-btn-ghost case-guide-start-btn"
              onClick={() => setGuideOpen(true)}
              title="按本幕目标高亮正确操作；开启期间屏蔽无关操作"
              data-case-guide="start"
            >
              按键指引
            </button>
          )}
          {needsNpcAnswer && onOpenNpc && (
            <button className="case-btn-amber" data-case-guide="npc-open" onClick={onOpenNpc} title="打开技术员小山的对话">
              <ThemedIcon name="person" emoji="🧑‍🔬" size={13} className="inline-block align-[-2px] mr-1" />
              找小山聊聊
            </button>
          )}
          {pendingQuickLoads.map((ql) =>
            ql.openSourceUnavailable ? (
              <button
                key={ql.id}
                type="button"
                className="case-btn-ghost"
                disabled
                data-case-quick-load={ql.id}
                data-case-quickload-unavailable={ql.id}
                title={ql.unavailableReason ?? '该数据未随开源版提供'}
                style={{ cursor: 'not-allowed', opacity: 0.65 }}
              >
                <ThemedIcon emoji={ql.icon} size={13} className="inline-block align-[-2px] mr-1" />
                {ql.name} · 该数据未随开源版提供
              </button>
            ) : (
              <button
                key={ql.id}
                className="case-btn-ghost"
                data-case-quick-load={ql.id}
                onClick={() => void onQuickLoad(ql)}
                title={ql.description}
              >
                <ThemedIcon emoji={ql.icon} size={13} className="inline-block align-[-2px] mr-1" />
                加载{ql.name}
              </button>
            ),
          )}
          <button className="case-btn-primary" data-case-guide="act-next" onClick={handlePrimary} disabled={primaryDisabled}>
            {primaryLabel}
          </button>
        </div>
      )}
    </>
  );

  return (
    <>
      {!hidden && (
      <div className="case-stage" style={{ position: 'fixed', inset: 0, zIndex: 1760, pointerEvents: 'none' }}>
      <div
        className="case-panel"
        data-case-act={currentAct?.id ?? 'done'}
        style={{ left: panelDrag.x, top: panelDrag.y, width: size.w, height: size.h, pointerEvents: 'auto' }}
        {...panelDrag.handlers}
      >
        {/* 背景层：复用 NPC 场景图，低透明度铺底（cover 拉伸留出延展空间） */}
        {def.panelBg && (
          <div
            className="case-panel-bg"
            style={{ backgroundImage: `url(${def.panelBg})` }}
            aria-hidden
          />
        )}
        {/* 顶部条（按住标题区可拖动，交互按钮自动排除） */}
        <div className="case-panel-head">
          <div className="flex items-center gap-2">
            <img src={def.coverImage} alt="" className="case-head-cover" draggable={false} />
            <div>
              <div className="text-sm font-semibold text-on-surface leading-tight">{def.title}</div>
              <div className="text-[11px] text-on-surface-variant">{def.subtitle}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {progress.done && <span className="case-badge-chip">✓ 已完成</span>}
            {def.gisLesson && (
              <button
                type="button"
                className="case-icon-btn case-gis-lesson-reopen"
                onClick={() => openGisLesson(false)}
                title="查看 GIS 操作流程与实际应用"
                aria-label="查看 GIS 教学"
                data-case-gis-lesson-reopen={def.slug}
              >
                GIS
              </button>
            )}
            {/* 回顾过场插画 */}
            {currentAct?.storyImage && (
              <button className="case-icon-btn" onClick={() => setStoryOpen(true)} title="回顾剧情插画">
                ▤
              </button>
            )}
            <button className="case-icon-btn" onClick={() => setCollapsed(true)} title="折叠" data-case-guide="collapse">
              —
            </button>
          </div>
        </div>

        {/* 进度 */}
        <div className="case-progress-row">
          <div className="case-progress-track">
            <div className="case-progress-fill" style={{ width: `${Math.max(3, progress.done ? 100 : progress.ratio)}%` }} />
          </div>
          <span className="case-progress-text">
            {progress.done ? '旅程完成' : `${progress.step}/${progress.total} 步`}
          </span>
        </div>

        {/* 内容 */}
        <div className="case-panel-body">
          {state.status === 'done' ? (
            <DoneView def={def} onAgain={handleReplay} onClose={() => setCollapsed(true)} />
          ) : (
            renderActCard
          )}
        </div>
        {/* 缩放手柄（右下角拖动调整边长） */}
        <div
          className="case-resize-handle"
          style={{ touchAction: 'none', cursor: 'nwse-resize' }}
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          title="拖拽调整窗口大小"
        >
          <svg viewBox="0 0 16 16" className="w-full h-full text-on-surface-variant">
            <path d="M15 15 L8 8 M15 15 L12 12 M15 15 L5 5" stroke="currentColor" strokeWidth="1.5" fill="none" />
          </svg>
        </div>
      </div>
      </div>
      )}

      {/* 任务开始前的 GIS 教学：可滚动长页，不参与门禁 */}
      {lessonOpen && def.gisLesson && (
        <CaseGisLessonModal def={def} atTaskStart={lessonAtStart} onClose={closeGisLesson} />
      )}

      {/* 剧情大图弹窗（进入新一幕时展示，浏览完毕收敛回小卡） */}
      {storyOpen && currentAct?.storyImage && (
        <CaseStudyStoryModal
          act={currentAct}
          stepNo={Math.max(1, state.actIndex + 1)}
          stepTotal={Math.max(1, def.acts.length)}
          onDone={() => setStoryOpen(false)}
        />
      )}

      {guideOverlay}
    </>
  );
}

/** 结局报告 + 徽章 + 本次评分 */
const TIER_BADGE: Record<CaseBadgeTier, string> = {
  gold: '/case-study/hickory-badge-gold.jpg',
  silver: '/case-study/hickory-badge-silver.jpg',
  bronze: '/case-study/hickory-badge-bronze.jpg',
  none: '/case-study/hickory-badge.jpg',
};

function DoneView({ def, onAgain, onClose }: { def: CaseDef; onAgain: () => void; onClose: () => void }) {
  const [records, setRecords] = useState<CaseScoreRecord[]>(() => caseScoreStore.getRecords(def.slug));
  const [generating, setGenerating] = useState(false);
  const autoRef = useRef<string | null>(null);

  useEffect(() => {
    const sync = () => setRecords(caseScoreStore.getRecords(def.slug));
    sync();
    return caseScoreStore.subscribe(sync);
  }, [def.slug]);

  const latest = records[0] ?? null;

  const generate = useCallback(async (record: CaseScoreRecord) => {
    setGenerating(true);
    try {
      const comment = await requestCaseComment(record);
      caseScoreStore.updateComment(record.id, record.caseSlug, comment);
    } finally {
      setGenerating(false);
    }
  }, []);

  // 首次展示时自动生成一次 AI 评语（已有则跳过）
  useEffect(() => {
    if (!latest || latest.aiComment || autoRef.current === latest.id) return;
    autoRef.current = latest.id;
    void generate(latest);
  }, [latest, generate]);

  const badgeSrc = latest && def.slug === 'tianmu-hickory' ? TIER_BADGE[latest.tier] : def.badgeImage;

  return (
    <div className="case-done">
      <div className="case-badge-wrap">
        <img src={badgeSrc} alt="徽章" className="case-badge" />
        <div className="case-badge-title">{def.badgeTitle ?? '天目山测绘者'}</div>
        {latest && def.slug === 'tianmu-hickory' && (
          <div className="case-badge-tier">{TIER_LABELS[latest.tier]}</div>
        )}
      </div>
      <div className="text-sm font-semibold text-on-surface">{def.finaleTitle ?? '《野外踏勘报告》'}已归档</div>
      <p className="case-narration">{def.finaleReport}</p>
      <ul className="case-highlights">
        {def.finaleHighlights.map((h) => (
          <li key={h}>· {h}</li>
        ))}
      </ul>
      {latest && def.slug === 'tianmu-hickory' && (
        <CaseScoreCard
          record={latest}
          history={records}
          showHistory
          variant="dark"
          generating={generating}
          onRegenerate={() => void generate(latest)}
        />
      )}
      {/* 内嵌于虚拟实验平台且握手成功后，才出现「导出到平板」 */}
      <TabletExportButton
        kind="evaluation"
        containerClassName="relative mt-2 flex items-center justify-end gap-2"
      />
      <div className="case-actions">
        <button className="case-btn-ghost" onClick={onAgain}>再走一遍</button>
        <button className="case-btn-primary" onClick={onClose}>完成 · 收起</button>
      </div>
    </div>
  );
}