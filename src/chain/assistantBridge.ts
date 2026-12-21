import type { ChatAttachment } from '../assistant/types';
import type { ChainId, ChainStop } from './types';
import { analysisResultStore } from '../analysis/analysisResultStore';
import { useAppStore } from '../hooks/useAppStore';
import { activeTemplate, useChainStore } from './chainStore';
import { getChainTemplate } from './chains';
import { describeCandidates, parsePurposeIntent, shouldRecommendChain } from './intent/purposeRules';
import { purposeDefaultsFor } from './intent/purposeDefaults';
import { parseChainEdits } from './intent/chainEdits';
import { matchPlaybook } from '../assistant/playbooks/catalog';

/**
 * 助手 ↔ 任务链桥
 *
 * 只读链状态回答问题、把「打开任务链 / 使用示例数据」转成链动作；
 * 不替用户开自动模式、不代填数据、不改参数。
 * 不 import chatService，避免循环依赖。
 */

export const CHAIN_ACTION_OPEN = '打开模型构建器';
export const CHAIN_ACTION_SAMPLE = '使用示例数据';

const STOP_LABEL: Record<ChainStop['reason'], string> = {
  'missing-data': '缺少数据',
  'missing-param': '缺少参数',
  'invalid-param': '参数不合法',
  'execution-failed': '执行失败',
  'needs-decision': '需要你决定',
  'precondition-failed': '前置条件未满足',
  'user-stopped': '用户中止',
};

const STEP_STATUS_LABEL: Record<string, string> = {
  idle: '待执行',
  ready: '可执行',
  blocked: '被阻塞',
  running: '执行中',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const TASK_CHAIN_GUIDE_CHAPTER_ID = 'task-chain';

function stepHasDemSlot(stepId: string): boolean {
  const template = activeTemplate();
  const step = template?.steps.find((s) => s.id === stepId);
  return !!step && Object.values(step.inputs).some((r) => r.kind === 'dem');
}

function lastResultText(chainId?: string): string | undefined {
  if (!chainId) return undefined;
  const record = analysisResultStore.getRecords().find((r) => r.chainId === chainId);
  if (!record) return undefined;
  const time = new Date(record.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return `${record.summary}（${record.status === 'success' ? '成功' : '失败'} · ${time}）`;
}

/** 生成阻塞/进度场景下的操作按钮（最多 2 个，和聊天气泡限制一致） */
export function chainAttachmentsForBlocker(stepId: string, stop: ChainStop): ChatAttachment[] {
  if (stop.reason === 'missing-data' && stepHasDemSlot(stepId)) {
    return [
      { type: 'action', label: '使用示例数据（仅演示）', text: CHAIN_ACTION_SAMPLE },
      { type: 'guide', label: '📖 模型构建器怎么用 / 怎么拼', chapterId: TASK_CHAIN_GUIDE_CHAPTER_ID },
    ];
  }
  return [
    { type: 'action', label: CHAIN_ACTION_OPEN, text: CHAIN_ACTION_OPEN },
    { type: 'guide', label: '📖 模型构建器怎么用 / 怎么拼', chapterId: TASK_CHAIN_GUIDE_CHAPTER_ID },
  ];
}

/** 对话中问「我做到哪了 / 为什么卡住 / 下一步做什么」时的回答；未命中返回 null */
export function answerChainQuestion(text: string): { text: string; attachments?: ChatAttachment[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  // 预存编排方案交给意图引擎 → graph-playbook，避免被链状态问答截走
  if (matchPlaybook(trimmed)) return null;
  const asksChain =
    /模型构建器|任务链|分析链|做到哪|进度|为什么卡|卡住|卡在|下一步做什么|下一步干什么|还差什么/.test(trimmed);
  if (!asksChain) return null;

  const store = useChainStore.getState();
  const snapshot = store.getSnapshot();
  const mentionsChain = /模型构建器|任务链|分析链/.test(trimmed);
  if (!snapshot) {
    if (!mentionsChain) return null;
    return {
      text:
        '你还没有打开模型构建器。点顶部菜单栏的「模型构建器」，选一条链（等高线制图 / 地形基础分析 / 洪水淹没与风险），确认后会以浮窗形式出现，默认手动执行。浮窗里就有 AI 输入框，刚才这段对话会接着用，不用重新说。',
      attachments: [
        { type: 'action', label: '打开模型构建器', text: CHAIN_ACTION_OPEN },
        { type: 'guide', label: '📖 模型构建器怎么用 / 怎么拼', chapterId: TASK_CHAIN_GUIDE_CHAPTER_ID },
      ],
    };
  }

  const next = snapshot.steps.find((s) => s.status !== 'done' && s.status !== 'skipped');
  const lines: string[] = [];
  lines.push(`当前模型构建器：《${snapshot.title}》，目标：${snapshot.goal}`);
  lines.push(`进度：已完成 ${snapshot.doneCount}/${snapshot.totalCount} 步。`);
  lines.push(
    `步骤状态：${snapshot.steps
      .map((s) => `${s.title}（${STEP_STATUS_LABEL[s.status] ?? s.status}）`)
      .join(' → ')}`
  );

  if (snapshot.blocker) {
    lines.push(
      `卡在「${snapshot.blocker.stepTitle}」：${STOP_LABEL[snapshot.blocker.reason]} — ${snapshot.blocker.message}`
    );
    if (snapshot.blocker.fixes.length) {
      lines.push(`可以这样解决：${snapshot.blocker.fixes.join('；')}。`);
    }
  } else if (next) {
    lines.push(`下一步是「${next.title}」，还没有执行。`);
  } else {
    lines.push('所有步骤都已完成，可以去查看结果卡或导图。');
  }

  const last = lastResultText(snapshot.chainId);
  if (last) lines.push(`最近一次结果：${last}`);

  if (snapshot.auto) {
    lines.push('自动模式当前处于开启状态（只在本会话有效，遇到缺数据/缺参数/需决策会立刻停下）。');
  } else {
    lines.push('当前是手动模式：只有你点「执行下一步」时才会执行。');
  }

  const attachments = snapshot.blocker
    ? chainAttachmentsForBlocker(snapshot.blocker.stepId, {
        reason: snapshot.blocker.reason,
        stepId: snapshot.blocker.stepId,
        message: snapshot.blocker.message,
        fixes: snapshot.blocker.fixes,
      })
    : ([{ type: 'action', label: CHAIN_ACTION_OPEN, text: CHAIN_ACTION_OPEN }] as ChatAttachment[]);

  return { text: lines.join('\n'), attachments };
}

/**
 * 目的层推荐（P1-1 / P1-3 / P1-5）
 *
 * - 目的不明：只问 1 个问题 + 2–3 条候选链，不打开、不执行；
 * - 目的明确：打开对应链并套用默认档位参数（仍为手动执行）。
 */
export function recommendChainReply(
  text: string
): { text: string; attachments?: ChatAttachment[] } | null {
  // 预存编排方案由 graph-playbook 负责搭图，不在这里只打开链
  if (matchPlaybook(text)) return null;
  if (!shouldRecommendChain(text)) return null;
  const layers = useAppStore.getState().layers;
  const parsed = parsePurposeIntent(text, {
    layerNames: layers.map((l) => l.name),
    hasDem: layers.some((l) => l.type === 'dem' && !!l.demData),
    hasLanduse: layers.some((l) => l.type === 'raster' && l.rasterKind === 'categorical'),
    hasVectorLine: layers.some((l) =>
      (l.features ?? []).some((f) => /LineString/.test(f.geometry?.type ?? ''))
    ),
  });

  if (!parsed.candidates.length) return null;

  if (parsed.clarify) {
    const lines = [parsed.clarify.question, '', ...describeCandidates(parsed.candidates, 3)];
    const attachments: ChatAttachment[] = [];
    for (const option of parsed.clarify.options.slice(0, 3)) {
      if (!option.chainId) continue;
      const template = getChainTemplate(option.chainId);
      attachments.push({
        type: 'action',
        label: `打开《${template?.title ?? option.chainId}》`,
        text: `打开模型构建器：${option.chainId}`,
      });
    }
    return { text: lines.join('\n'), attachments };
  }

  const top = parsed.candidates[0];
  const template = getChainTemplate(top.chainId);
  if (!template) return null;
  const defaults = purposeDefaultsFor(template, parsed.intent, {
    hasLanduse: layers.some((l) => l.type === 'raster' && l.rasterKind === 'categorical'),
  });
  const state = useChainStore.getState();
  const sameChainRunning =
    state.chainId === top.chainId &&
    !!state.runtime &&
    Object.values(state.runtime.steps).some((s) => s.status === 'done');
  // 当前链已有进度且要切到另一条链：先询问，不静默替换
  if (state.chainId && state.chainId !== top.chainId && state.runtime) {
    const doneCount = Object.values(state.runtime.steps).filter((s) => s.status === 'done').length;
    if (doneCount > 0) {
      const currentTitle = getChainTemplate(state.chainId)?.title ?? state.chainId;
      return {
        text: [
          `我按规则理解为：${parsed.intent.goal}`,
          `建议用《${template.title}》：${template.goal}（${template.steps.length} 步）。`,
          `但当前《${currentTitle}》已完成 ${doneCount} 步。要保留当前链，还是切换到《${template.title}》？`,
          '切换会丢掉当前链的进度（数据选择需要重做）。',
        ].join('\n'),
        attachments: [
          { type: 'action', label: `切换到《${template.title}》`, text: `切换模型构建器：${top.chainId}` },
          { type: 'action', label: '保留当前链', text: '保留当前模型构建器' },
        ],
      };
    }
  }
  if (!sameChainRunning) {
    state.openChainWithDefaults(top.chainId, defaults);
  }

  const lines = [
    `我按规则理解为：${parsed.intent.goal}`,
    `建议用《${template.title}》：${template.goal}（${template.steps.length} 步）。`,
    ...(sameChainRunning ? ['这条链已经在跑，我保留你当前的参数与进度，没有重置。'] : defaults.notes.map((n) => `• ${n}`)),
    sameChainRunning ? '' : '已打开模型构建器浮窗并套用默认档位；默认手动执行，不会自动跑。',
  ];
  const attachments: ChatAttachment[] = [
    { type: 'action', label: CHAIN_ACTION_OPEN, text: CHAIN_ACTION_OPEN },
    { type: 'guide', label: '📖 模型构建器怎么用 / 怎么拼', chapterId: TASK_CHAIN_GUIDE_CHAPTER_ID },
  ];
  return { text: lines.filter(Boolean).join('\n'), attachments };
}

const CHAIN_TITLE_TO_ID: Record<string, ChainId> = {
  等高线制图: 'contour-map',
  地形基础分析: 'terrain-basic',
  洪水淹没与风险: 'flood-risk',
  'contour-map': 'contour-map',
  'terrain-basic': 'terrain-basic',
  'flood-risk': 'flood-risk',
};

/**
 * 处理链相关指令。
 * 返回字符串表示已处理并要回复的内容；返回 null 表示不是链指令，交给原助手。
 */
export async function handleChainCommand(text: string): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const store = useChainStore.getState();

  // 候选链卡片：打开模型构建器：<id 或标题>
  const openMatch = trimmed.match(/打开(?:模型构建器|任务链)[：:]\s*([^\s，。；]+)/);
  if (openMatch) {
    const target = CHAIN_TITLE_TO_ID[openMatch[1]];
    if (target) {
      store.openLauncherChain(target);
      const template = getChainTemplate(target);
      return `已打开《${template?.title ?? target}》浮窗（默认手动）。数据槽需要你自己选择或导入，确认后点「执行下一步」。`;
    }
  }

  // 确认切换 / 保留当前链（由目的推荐里的确认按钮触发）
  const switchMatch = trimmed.match(/切换(?:模型构建器|任务链)[：:]\s*([^\s，。；]+)/);
  if (switchMatch) {
    const target = CHAIN_TITLE_TO_ID[switchMatch[1]];
    if (target) {
      store.openLauncherChain(target);
      const template = getChainTemplate(target);
      return `已切换到《${template?.title ?? target}》（默认参数、手动执行）。原链进度未保留。`;
    }
  }
  if (/保留当前(?:模型构建器|任务链)/.test(trimmed)) {
    const title = store.chainId ? getChainTemplate(store.chainId)?.title ?? store.chainId : '当前链';
    return `好的，保留《${title}》的进度不变，没有做任何切换。`;
  }

  // 对话式改链：先预览，确认后才生效
  if (store.chainId) {
    const template = activeTemplate();
    if (template) {
      const parsedEdits = parseChainEdits(trimmed, template);
      if (parsedEdits.rejected) {
        const { message, rule, alternatives } = parsedEdits.rejected;
        return [
          `这个改法我没有应用：${message}${rule ? `（规则 ${rule}）` : ''}`,
          alternatives.length ? `可以改成：${alternatives.join('；')}。` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }
      if (parsedEdits.edits.length) {
        const result = store.previewEdits(parsedEdits.edits);
        if (!result.ok) {
          const rejected = result.rejected;
          return [
            `改链预览校验没通过：${rejected?.message ?? '未知原因'}`,
            rejected?.alternatives?.length ? `替代方案：${rejected.alternatives.join('；')}。` : '',
          ]
            .filter(Boolean)
            .join('\n');
        }
        return [
          '已生成改链预览（还没有生效）：',
          ...result.summary.map((s) => `• ${s}`),
          '请在模型构建器浮窗点「确认应用」；点「放弃」则保持原链。',
        ].join('\n');
      }
    }
  }

  if (/^(打开|显示|查看|进入).*(模型构建器|任务链|分析链)/.test(trimmed) || trimmed === CHAIN_ACTION_OPEN) {
    if (!store.chainId) {
      store.openLauncherChain('contour-map');
      return '已打开《等高线制图》模型构建器浮窗（默认手动，需要你点「执行下一步」）。也可以在顶部菜单栏「模型构建器」换成地形基础分析或洪水风险链。';
    }
    store.openLauncherChain(store.chainId);
    return `已打开《${store.getSnapshot()?.title ?? '模型构建器'}》浮窗，当前进度 ${store.getSnapshot()?.doneCount ?? 0}/${store.getSnapshot()?.totalCount ?? 0}。`;
  }

  if (/使用示例数据|用示例数据|加载示例数据/.test(trimmed) && store.chainId) {
    const ok = await store.useSampleData();
    if (ok) {
      return '已把示例 DEM 填入模型构建器的高程数据槽（状态标记为「示例数据」）。这只用于演示，正式分析请换成你自己的 DEM。';
    }
    return '示例数据没有加载成功；你可以在数据槽里选择已有 DEM 或导入自己的数据。';
  }

  if (/重置(?:模型构建器|任务链)|清空(?:模型构建器|任务链)进度/.test(trimmed) && store.chainId) {
    store.resetChain();
    return '已重置模型构建器进度与数据槽，参数恢复默认值。';
  }

  return null;
}

// ---------------------------------------------------------------- 阻塞主动提醒（去重）

const notified = new Set<string>();

/** 同一条链、同一步、同一原因只主动提醒一次；参数/数据变化后再次失败可再次提醒 */
export function shouldNotifyChainStop(chainId: ChainId, stop: ChainStop): boolean {
  const key = `${chainId}|${stop.stepId}|${stop.reason}|${stop.message}`;
  if (notified.has(key)) return false;
  notified.add(key);
  return true;
}

export function resetChainStopNotifications(): void {
  notified.clear();
}
