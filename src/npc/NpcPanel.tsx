/**
 * NPC 游戏化对话面板（人物立绘 + 文本框）
 *
 * 视觉层三张互相独立的图层：
 *   1) 背景层：AI 生成的场景图（按幕轮换）；
 *   2) 人物层：小山立绘（透明 PNG），含待机 / 对话 / 答对 / 答错四态交叉淡化与动效；
 *   3) 交互层：标题、状态标签、文本框、选项、自由提问与对话记录。
 *
 * 逻辑与旧版完全一致：固定剧本 + 选择题确定性判分 + 自由提问走服务端 LLM。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import { npcStore } from './npcStore';
import { sendNpcMessage } from './npcService';
import { NPC_SERIES_META } from './types';
import type { NpcDef, NpcMessage, NpcActScript, NpcStepScript } from './types';

interface Props {
  def: NpcDef;
  /** 当前幕标题（供自由问答上下文） */
  actTitle?: string;
  /** 当前幕尚未完成的操作目标提示 */
  goalText?: string;
  onClose: () => void;
}

type PortraitState = 'idle' | 'talk' | 'correct' | 'wrong';

/** 立绘四态叠放（交叉淡化），缺图时回退到 avatar */
function PortraitStage({
  def,
  state,
  actIndex,
}: {
  def: NpcDef;
  state: PortraitState;
  actIndex: number;
}) {
  const sources: Record<PortraitState, string> = def.portrait ?? {
    idle: def.avatar,
    talk: def.avatar,
    correct: def.avatar,
    wrong: def.avatar,
  };
  const states: PortraitState[] = ['idle', 'talk', 'correct', 'wrong'];
  return (
    <div className="npc-portrait-wrap">
      {states.map((s) => (
        <img
          key={s}
          src={sources[s]}
          alt=""
          draggable={false}
          className={`npc-portrait npc-portrait-${s} ${state === s ? 'is-active' : ''}`}
          style={{ ['--npc-act-index' as string]: actIndex }}
        />
      ))}
    </div>
  );
}

export function NpcPanel({ def, actTitle, goalText, onClose }: Props) {
  const snap = npcStore.getSnapshot();
  const [messages, setMessages] = useState<NpcMessage[]>(snap.messages);
  const [pending, setPending] = useState(snap.pending);
  const [answered, setAnswered] = useState<string[]>(snap.answeredActIds);
  const [attempts, setAttempts] = useState<Record<string, number>>(snap.attempts);
  const [activeStepId, setActiveStepId] = useState<string | null>(snap.activeStepId);
  const [stepAnsweredIds, setStepAnsweredIds] = useState<string[]>(snap.answeredStepIds);
  const [stepAttempts, setStepAttempts] = useState<Record<string, number>>(snap.stepAttempts);
  const [input, setInput] = useState('');
  const [logOpen, setLogOpen] = useState(false);
  /** 答对 / 答错的一次性表情反馈（优先于说话态） */
  const [reaction, setReaction] = useState<'correct' | 'wrong' | null>(null);
  /** 新台词到达时的短时说话态 */
  const [talking, setTalking] = useState(false);
  const reactionTimer = useRef(0);
  const talkTimer = useRef(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // 订阅 store
  useEffect(() => {
    const sync = () => {
      const s = npcStore.getSnapshot();
      setMessages(s.messages);
      setPending(s.pending);
      setAnswered(s.answeredActIds);
      setAttempts(s.attempts);
      setActiveStepId(s.activeStepId);
      setStepAnsweredIds(s.answeredStepIds);
      setStepAttempts(s.stepAttempts);
    };
    sync();
    return npcStore.subscribe(sync);
  }, []);

  // 首次打开且没有任何台词时，先打个招呼
  useEffect(() => {
    if (npcStore.getSnapshot().messages.length === 0) {
      npcStore.push('npc', def.greeting, 'script');
    }
  }, [def.greeting]);

  const script: NpcActScript | null = useMemo(() => {
    const s = npcStore.getSnapshot();
    return def.acts.find((a) => a.actId === s.stageActId) ?? null;
  }, [messages, def.acts]);

  // 感叹号提问步骤（仅用于没有固定幕剧本的幕，避免覆盖当前幕问题）
  const step: NpcStepScript | null = useMemo(() => {
    if (!activeStepId) return null;
    const activeStep = def.steps?.find((s) => s.id === activeStepId) ?? null;
    if (!activeStep) return null;
    // 未答对的地图感叹号优先；已答对的旧步骤不再覆盖当前幕固定剧本。
    // 直接读 store，避免答题后 React 状态尚未同步时仍把旧步骤当作当前问题。
    if (!npcStore.isStepAnswered(activeStep.id)) return activeStep;
    return script ? null : activeStep;
  }, [activeStepId, messages, def.steps, script, stepAnsweredIds]);

  const actAnswered = !!script && answered.includes(script.actId);
  const stepAnswered = !!step && stepAnsweredIds.includes(step.id);

  const activeQuestion = step?.question ?? script?.question;
  const activeOptions = step?.options ?? script?.options ?? [];
  const activeAnswered = step ? stepAnswered : actAnswered;
  const activeAttempts = step ? stepAttempts[step.id] ?? 0 : script ? attempts[script.actId] ?? 0 : 0;
  const activeTag = step ? NPC_SERIES_META[step.series].label : actTitle ?? '当前阶段';
  const activeTagColor = step ? NPC_SERIES_META[step.series].color : undefined;

  // 文本框中展示的最新一条台词
  const lastNpcLine = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'npc' && messages[i].content) return messages[i];
    }
    return null;
  }, [messages]);
  const lastUserLine = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user' && messages[i].content) return messages[i];
    }
    return null;
  }, [messages]);

  // 新台词 / 流式回复 → 说话态；结束后回待机
  useEffect(() => {
    if (pending) {
      setTalking(true);
      return;
    }
    if (!lastNpcLine) return;
    setTalking(true);
    window.clearTimeout(talkTimer.current);
    talkTimer.current = window.setTimeout(() => setTalking(false), 1600);
    return () => window.clearTimeout(talkTimer.current);
  }, [lastNpcLine?.id, pending]);

  // 卸载时清理定时器
  useEffect(
    () => () => {
      window.clearTimeout(talkTimer.current);
      window.clearTimeout(reactionTimer.current);
    },
    []
  );

  const portraitState: PortraitState = reaction ?? (talking || pending ? 'talk' : 'idle');

  // 对话记录滚到底部
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending, logOpen]);

  const drag = useDraggable({
    initialX: typeof window !== 'undefined' ? Math.max(24, window.innerWidth - 520) : 24,
    initialY: 72,
    width: 480,
    height: 640,
  });

  const flashReaction = useCallback((verdict: 'best' | 'partial' | 'wrong') => {
    setReaction(verdict === 'best' ? 'correct' : 'wrong');
    window.clearTimeout(reactionTimer.current);
    reactionTimer.current = window.setTimeout(() => setReaction(null), 2200);
  }, []);

  const handleOption = useCallback(
    (optionId: string) => {
      if (step) {
        const option = step.options.find((o) => o.id === optionId);
        if (!option) return;
        const result = npcStore.submitStepAnswer(step, option);
        flashReaction(result.verdict);
        if (result.verdict === 'best' && npcStore.isStepAnswered(step.id)) {
          npcStore.pushPraise(step);
          if (step.tipAfter) npcStore.push('npc', step.tipAfter, 'feedback');
        }
        return;
      }
      if (!script) return;
      const option = script.options.find((o) => o.id === optionId);
      if (!option) return;
      const result = npcStore.submitAnswer(script, option);
      flashReaction(result.verdict);
      if (result.verdict === 'best' && npcStore.isAnswered(script.actId)) {
        npcStore.pushPraise(script);
      }
    },
    [script, step, flashReaction]
  );

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text || pending) return;
    setInput('');
    void sendNpcMessage(text, { actTitle, question: activeQuestion, goalText }, def.unknownReply);
  }, [input, pending, actTitle, goalText, activeQuestion, def.unknownReply]);

  const actIndex = useMemo(() => {
    const all = [...def.acts.map((a) => a.actId), ...(def.steps?.map((s) => s.id) ?? [])];
    const key = activeStepId ?? npcStore.getSnapshot().stageActId ?? '';
    const idx = all.indexOf(key);
    return idx < 0 ? 0 : idx;
  }, [activeStepId, messages, def.acts, def.steps]);

  const backgrounds = def.backgrounds ?? [];
  const background = backgrounds.length ? backgrounds[actIndex % backgrounds.length] : undefined;

  return (
    <div
      className="npc-dialog"
      style={{ left: drag.x, top: drag.y, pointerEvents: 'auto' }}
      {...drag.handlers}
    >
      {/* 1) 背景层（独立） */}
      <div className="npc-dialog-bg" aria-hidden="true">
        {background ? <img src={background} alt="" draggable={false} /> : null}
        <span className="npc-dialog-bg-veil" />
      </div>

      {/* 2) 人物层（独立，四态交叉淡化 + 动效） */}
      <PortraitStage def={def} state={portraitState} actIndex={actIndex} />

      {/* 3) 交互层 */}
      <div className="npc-dialog-top">
        <div className="npc-dialog-id">
          <span className="npc-dialog-name">{def.name}</span>
          <span className="npc-dialog-role">{def.roleLabel ?? '情景角色'}</span>
        </div>
        <div className="npc-dialog-actions">
          <button
            className={`case-icon-btn ${logOpen ? 'is-on' : ''}`}
            onClick={() => setLogOpen((v) => !v)}
            title={logOpen ? '收起对话记录' : '查看对话记录'}
          >
            ☰
          </button>
          <button className="case-icon-btn" data-case-guide="npc-close" onClick={onClose} title="关闭对话">
            ×
          </button>
        </div>
      </div>

      {/* 对话记录（默认收起，避免变成传统聊天界面） */}
      {logOpen && (
        <div className="npc-log" ref={bodyRef}>
          {messages.map((m) => (
            <div key={m.id} className={`npc-log-line npc-log-${m.role}`}>
              <span className="npc-log-who">{m.role === 'npc' ? def.name : m.role === 'user' ? '你' : '系统'}</span>
              <span className="npc-log-text">{m.content || (pending ? '…' : '')}</span>
            </div>
          ))}
        </div>
      )}

      {/* 文本框 + 选项 */}
      <div className="npc-dialog-bottom">
        {activeQuestion && (
          <div className="npc-dialog-status">
            <span
              className="npc-stage-tag"
              style={activeTagColor ? { background: activeTagColor, color: '#fff' } : undefined}
            >
              {activeTag}
            </span>
            <span className="npc-status-text">
              {activeAnswered ? '这一问已经答对' : `第 ${activeAttempts} 次尝试`}
            </span>
          </div>
        )}

        <div className="npc-textbox">
          <div className="npc-textbox-head">
            <span className="npc-textbox-name">{def.name}</span>
            {lastUserLine && <span className="npc-textbox-user">你：{lastUserLine.content}</span>}
          </div>
          <div className="npc-textbox-text">
            {lastNpcLine?.content || (pending ? '正在整理数据说明…' : '（等你提问）')}
          </div>
          {pending && (
            <div className="npc-typing">
              <span />
              <span />
              <span />
            </div>
          )}
          {lastNpcLine && !pending && <span className="npc-textbox-caret">▾</span>}
        </div>

        {activeQuestion && !activeAnswered && (
          <div className="npc-choices" data-case-guide="npc-choices" data-npc-active-step={step?.id ?? script?.actId ?? ''}>
            {activeOptions.map((o) => (
              <button key={o.id} className="npc-choice" onClick={() => handleOption(o.id)}>
                <span className="npc-choice-key">{o.id.toUpperCase()}</span>
                <span>{o.text}</span>
              </button>
            ))}
          </div>
        )}

        {activeQuestion && activeAnswered && (
          <div className="npc-done-line">✓ 这一步的依据说清了，继续去图上把操作做完。</div>
        )}

        <div className="npc-input-row">
          <input
            className="npc-input"
            value={input}
            placeholder={`问问${def.name}数据的事…`}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSend();
            }}
          />
          <button className="npc-send" onClick={handleSend} disabled={pending || !input.trim()}>
            说
          </button>
        </div>
      </div>
    </div>
  );
}
