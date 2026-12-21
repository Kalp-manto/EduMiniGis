/**
 * 对话服务层
 * 
 * 管理多轮对话历史，收集实时上下文，调用后端 LLM API 生成回复。
 * 后端代理 OpenAI 兼容的 LLM 接口，API Key 仅保存在服务端。
 * 支持 SSE 流式输出，实现打字机效果。
 * 当后端不可用时，降级到模板回复。
 */

import { collectChatContext, formatContextForPrompt } from '../utils/chatContext';
import { aiAccessHeaders } from '../utils/aiAccess';
import {
  answerChainQuestion,
  handleChainCommand,
  recommendChainReply,
} from '../chain/assistantBridge';
import { answerGraphQuestion } from '../chain/graph/assistantBridge';
import type { ChatContext } from '../utils/chatContext';
import { matchAutoAction, type AutoActionId } from '../utils/autoActions';
import {
  LlmClientError,
  describeLlmFailure,
  readApiFailure,
  type LlmFailureInfo,
} from './llmErrors';
import {
  matchLayerName,
  parseBasemap,
  parseIntent,
  parseLocation,
  planFromLlmJson,
} from '../assistant/intentEngine';
import { ACTION_META, guideLinkForChapter } from '../assistant/actionCatalog';
import {
  buildAttachments,
  expressAnswer,
  localExpress,
  type ExpressInput,
} from '../assistant/express';
import type {
  ActionResult,
  AssistantActionId,
  AssistantMemory,
  AssistantPlan,
  AssistantRunner,
  AssistantStep,
  AssistantSlots,
  ChatActionButton,
  ChatAttachment,
  GuideLink,
  IntentContext,
} from '../assistant/types';

// ============================================================================
// 类型定义
// ============================================================================

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  /** 可点击的指南章节按钮 */
  guideLinks?: GuideLink[];
  /** 待确认操作的按钮 */
  actions?: ChatActionButton[];
  /** 气泡下方附件行（与正文分离，最多 2 个） */
  attachments?: ChatAttachment[];
  /** 消息类型：普通问答 / 待确认 / 执行结果 / 明确不支持 / 执行过渡 */
  kind?: 'normal' | 'confirm' | 'result' | 'unsupported' | 'progress';
}

export interface ChatSession {
  messages: ChatMessage[];
  createdAt: number;
}

/**
 * 当前对话所在界面。
 * 主面板悬浮球与任务链面板共用一段会话，用它告诉模型「用户正看着哪条链的哪一步/哪张图」，
 * 避免在面板里还被反问「你要改哪条链」。
 */
export interface ChatScene {
  surface: 'main' | 'chain';
  chainId?: string;
  chainTitle?: string;
  viewMode?: 'text' | 'graph';
  stepId?: string;
  stepTitle?: string;
  graphId?: string;
  graphTitle?: string;
  mode?: 'builtin' | 'user';
  nodeCount?: number;
  edgeCount?: number;
}

// ============================================================================
// System Prompt
// ============================================================================

const SYSTEM_PROMPT = `你是 GIS Editor 的 AI 教学助手，一个嵌入在轻量化地理信息系统编辑器中的智能对话助手。

## 你的职责
1. 引导用户完成 GIS 操作流程
2. 解答用户关于 GIS 概念和操作的问题
3. 根据用户当前操作上下文提供针对性建议
4. 在用户遇到困难时给予鼓励和帮助

## 你的能力范围
- 数据加载：GeoJSON、KML、GPX、GeoTIFF、DEM 等格式
- 绘制工具：点、线、面、矩形、圆的绘制和编辑
- 空间分析：缓冲区、合并、简化、旋转、缩放、平移、IDW/TIN 插值
- DEM 分析：等高线生成、高程剖面、坡度坡向、山体阴影
- 降水分析：站点插值、等降水量线
- 符号化：预设样式和自定义样式
- 底图切换：矢量、影像、地形三类底图
- 图编辑器：模型构建器浮窗的「图」视图，节点、端口、连线、外部数据锚、校验与执行；用户要求时你可以直接加节点、连线、绑锚、改节点参数、执行单节点或整图（内置链需先创建副本）
- 一级入口位置：空间分析、投影与变换、灾害评估并列在「分析工具」弹窗中；模型构建器入口在顶部菜单栏「模型构建器」弹窗（不再是分析面板里的页签），关闭浮窗后可从这里重新打开且进度保留
- 若上下文含「【当前界面】」，说明用户正在模型构建器浮窗里对话：直接针对当前链/当前步骤回答或执行动作，不要再说「请打开模型构建器面板」，也不要重问是哪条链

## 图编辑器术语口径
- 节点：图上的一个工具步骤；端口：节点左侧输入、右侧输出，带数据类型；边：节点之间的连线。
- 外部锚：必填输入端口没有连线时，直接绑定图层管理器里已有图层的声明；与文字视图的数据槽是同一套类型判定。
- 类型兼容：同类型互通；点/线/面与「任意矢量」互通；DEM、连续栅格、类别栅格之间互不互通。
- 占位工具：尚未接入执行器（execStatus=not-wired），默认隐藏，不可拖入图、不可编译。
- 图相关提问（为什么连不上、锚怎么绑、哪个工具不能用）依赖当前编辑状态，不要凭空推断；不确定时明确引导用户查看使用指南第 15 章「图编辑器：画布、节点、连线与锚」。
- 图层匹配分两层：先按名称/类型在图层列表里确定用户指的是哪张图层，再用与外部锚相同的类型判定确认它能否进入目标端口；不要自创第二套标准。

## 回复规范
1. 回复简洁明了，通常不超过 3 段
2. 如果用户正在执行任务，优先引导完成当前步骤
3. 使用鼓励性语言，但避免过度夸张
4. 涉及具体操作时，给出明确的操作路径（如"点击工具栏的 XX 按钮"）
5. 如果用户的问题超出你的能力范围，诚实告知并建议替代方案
6. **回答完用户问题后立即停止**：不要在结尾追加任何寒暄、询问（如"还有什么问题吗？""有其他需要吗？""欢迎继续提问"等）、复述或客套话，正文就是全部回复`;

/**
 * 模糊表达兜底：本地规则未命中时才调用。
 * 严格要求模型只输出 JSON，前端会做白名单/槽位校验，非法结果整体丢弃。
 */
const INTENT_SYSTEM_PROMPT = `你是 GIS 编辑器的意图解析器。把用户的一句话解析成可执行动作序列。
只输出 JSON，不要任何解释、Markdown 或代码块。格式：
{"steps":[{"action":"动作ID","slots":{}}]}
动作ID 只能取以下之一：
load-sample, switch-basemap, toggle-layer, zoom-location, render-dem, generate-contours,
slope-aspect, hydro-chain, raster-classify, raster-mask, plant-suitability,
open-layout, open-case, open-guide, open-analysis, clear-layers, reset-view,
open-chain, chain-config, chain-bind, run-chain,
graph-fork, graph-add-node, graph-connect, graph-bind,
graph-remove-node, graph-disconnect, graph-set-param, graph-rename-node,
graph-layout, graph-undo, graph-redo, graph-save, graph-new, run-graph, run-node。
槽位可用字段：
datasetIds(string[]), datasetName(string), basemapId(string), layerId(string), layerName(string),
visible(boolean), lat(number), lng(number), zoom(number), regionName(string),
demStyle("elevation"|"hillshade"|"composite"), interval(number), terrainMode("slope"|"aspect"|"both"),
hydroTools("fill"|"flowdir"|"flowacc"|"stream"|"watershed"|"stream2feature" 的数组),
threshold(number), classCount(2-12), caseSlug(string), guideChapterId(string),
analysisTool("analysis"|"transform"|"disaster"|"attributes"|"symbol"|"dem"|"terrain"|"precipitation"|"raster"|"plant"|"hydrology"),
chainId(string), stepId(string), paramKey(string), paramValue(string), portId(string),
nodeId(string), nodeTool(string，节点工具键如 slope/layout/data-input),
fromNodeId(string), fromPort(string), toNodeId(string), toPort(string),
edgeId(string), nodeTitle(string，节点新标题)。
规则：最多 5 步；不确定就不要编造槽位；无法解析则输出 {"steps":[]}。
模型构建器与图编辑：用户要改链或改图时直接用上面这些动作，不要只给指南入口。
节点用工具键或界面中文名（坡度→slope、布局出图→layout、等高线→dem-contour）；
内置链（mode=builtin）只读，用户要改结构时先输出 graph-fork 创建副本，再输出编辑动作。
端口不明确时不要编造 portId；缺关键槽位留给前端追问。`;


// ============================================================================
// 本地兜底
// ============================================================================

/** 本地兜底：短句结论 + 一句建议，不用预设模板段落 */
function getFallbackReply(userMessage: string): string {
  const msg = userMessage.toLowerCase();

  if (/你好|hi|hello|嗨/.test(msg)) {
    return '你好，我是 GIS 助手。直接说要做什么就行，比如「加载示例数据」或「给调查区做 500 米缓冲」。';
  }
  if (/帮助|help|怎么用|能做什么/.test(msg)) {
    return '我可以直接帮你加载示例数据、切底图、生成等高线、算坡度坡向、跑水文、做适宜性分析；具体步骤也能指给你。';
  }
  if (/任务|步骤|下一步/.test(msg)) {
    return '任务面板的步骤按顺序点就行；卡在哪一步告诉我，我帮你拆开。';
  }
  if (/分析|buffer|缓冲区/.test(msg)) {
    return '空间分析常用的是缓冲、叠加、栅格分级和掩膜。说清目标图层和参数，我直接跑。';
  }
  if (/dem|高程|等高线|剖面|坡度|坡向/.test(msg)) {
    return 'DEM 可以出等高线、坡度坡向和剖面。先说要做哪一种，我按当前 DEM 执行。';
  }
  return '模型暂时没接通，但常规操作我可以直接执行。说清图层和参数就行，比如「生成 200 米等高线」。';
}

/**
 * 清理回复末尾多余的"一句寒暄/询问"：
 * 模型常在自己完整回答后追加一句如"还有什么问题吗？祝你顺利！"等，
 * 因换行断开而被渲染成单独的气泡。本函数按句切分，移除结尾纯寒暄句。
 */
function trimTrailingSmallTalk(raw: string): string {
  const text = raw.trim();
  if (!text) return text;

  // 按换行/句号切分为"句段"
  const segments = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (segments.length <= 1) return text;

  // 常见寒暄/收尾追加（模型最常多出的那一类）
  const SMALLTALK =
    /^(还有什么(可以)?(帮|需要)?(您|你)?的?吗?\??|有其他[我]?可以(帮|为)|欢迎(随时|继续)?(提问|咨询|找我|再来)|如果需要[^，。]*可以|祝您?(工作|学习|一切|顺利)|希望对你有(所)?帮助|以上.*仅供参考)$/;

  const cleaned: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    // 仅当是末段且命中寒暄才剔除；末段是较长正文则保留
    if (isLast && seg.length <= 24 && SMALLTALK.test(seg)) {
      break;
    }
    cleaned.push(seg);
  }
  return cleaned.join('\n');
}

// ============================================================================
// 对话服务
// ============================================================================

/** 最大历史消息数（保留最近的 N 条） */
const MAX_HISTORY = 20;

class ChatService {
  private session: ChatSession;
  private getStoreState: (() => Record<string, unknown>) | null = null;
  private autoActionRunner: ((actionId: AutoActionId) => Promise<string | boolean>) | null = null;
  private assistantRunner: AssistantRunner | null = null;
  /** 已暂停、等待用户「确认/取消」的剩余步骤 */
  private pendingPlan: {
    remaining: AssistantStep[];
    done: ActionResult[];
    rawText: string;
    plan: AssistantPlan;
  } | null = null;
  /** 待澄清的意图：缺槽位时挂起，等用户补一句再继续 */
  private pendingClarify: AssistantPlan | null = null;
  /** 多轮记忆：最近动作/图层/参数 */
  private memory: AssistantMemory = {};
  /** 确认/取消后清掉其按钮 */
  private confirmMsgId: string | null = null;
  /** 附件点击（查看结果图层等）由 App 注册实现 */
  private attachmentRunner: ((a: ChatAttachment) => void) | null = null;
  /** 执行超过 1.5s 时的过渡消息 id */
  private progressMsgId: string | null = null;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private msgSeq = 0;
  private listeners: Set<() => void> = new Set();
  /** 当前界面（主面板 / 任务链面板），供提示词与拦截器读取 */
  private scene: ChatScene = { surface: 'main' };

  constructor() {
    this.session = {
      messages: [],
      createdAt: Date.now(),
    };
  }

  /** 注册 store 状态获取函数（在 App 初始化时调用） */
  setStoreGetter(getter: () => Record<string, unknown>): void {
    this.getStoreState = getter;
  }

  /** 注册"自动操作"执行器（App 层实现，返回执行结果文案或 true） */
  registerAutoActionRunner(runner: (actionId: AutoActionId) => Promise<string | boolean>): void {
    this.autoActionRunner = runner;
  }

  /** 注册新的自然语言动作执行器（App 层实现，复用现有 handler/service） */
  registerAssistantRunner(runner: AssistantRunner): void {
    this.assistantRunner = runner;
  }

  /** 注册附件点击处理（查看结果图层、打开面板等，App 层实现） */
  registerAttachmentHandler(handler: (a: ChatAttachment) => void): void {
    this.attachmentRunner = handler;
  }

  /** 设置当前界面；传 null 视为主面板 */
  setScene(scene: ChatScene | null): void {
    this.scene = scene ?? { surface: 'main' };
    this.notify();
  }

  getScene(): ChatScene {
    return this.scene;
  }

  /** 附件点击入口：确认/取消走挂起逻辑，其余按指令重跑或交给 App 跳转 */
  handleAttachment(a: ChatAttachment): void {
    if (a.confirmAction === 'confirm') {
      void this.confirmPending();
      return;
    }
    if (a.confirmAction === 'cancel') {
      this.cancelPending();
      return;
    }
    if (a.text) {
      void this.runAssistantCommand(a.text);
      return;
    }
    this.attachmentRunner?.(a);
  }

  /**
   * 尝试运行自动操作。由 ChatBubble 在用户消息命中自动操作意图后调用。
   * - 命中且执行成功：推一条助手消息说明执行结果，返回 true；
   * - 命中但执行器未注册/未命中：返回 false（调用方回退到正常 LLM 或给出提示）。
   */
  async runAutoAction(text: string): Promise<boolean> {
    const action = matchAutoAction(text);
    if (!action) return false;

    const runner = this.autoActionRunner;
    if (!runner) {
      this.pushAssistantText(`可以帮你执行"${action.name}"，但当前环境暂未生效，请稍后再试。`);
      return true;
    }

    try {
      const result = await runner(action.id);
      const confirmed = result === true || (typeof result === 'string' && result.trim().length > 0);
      const detail = typeof result === 'string' && result.trim() ? result.trim() : '';
      if (confirmed) {
        this.pushAssistantText(detail || `已为你自动完成【${action.name}】：${action.desc}。`);
      } else {
        this.pushAssistantText(`已为你执行【${action.name}】，请在地图上查看结果。`);
      }
      return true;
    } catch (err) {
      console.error('[ChatService] auto action failed:', err);
      this.pushAssistantText(`执行【${action.name}】时遇到问题：${err instanceof Error ? err.message : String(err)}`);
      return true;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* 自然语言动作：本地意图引擎 → 可选 LLM 兜底 → 顺序执行                       */
  /* ------------------------------------------------------------------------ */

  /**
   * 处理一条用户输入。
   * - 'handled'：本服务已完成回复（动作/指南/明确不支持）；
   * - 'llm'：概念型问题，交回 ChatBubble 调原 sendMessage。
   */
  async runAssistantCommand(text: string): Promise<'handled' | 'llm'> {
    const trimmed = text.trim();
    if (!trimmed) return 'handled';

    // 任务链：状态问答与链指令优先拦截（只读状态，不替用户开自动或填数据）
    const chainReply = answerChainQuestion(trimmed);
    if (chainReply) {
      this.pushUserText(trimmed);
      this.pushAssistantText(chainReply.text, { attachments: chainReply.attachments });
      return 'handled';
    }
    // 图编辑器：连线失败 / 锚绑定 / 占位工具依赖当前图状态，读状态回答并导流指南第 15 章
    const graphReply = answerGraphQuestion(trimmed);
    if (graphReply) {
      this.pushUserText(trimmed);
      this.pushAssistantText(graphReply.text, { attachments: graphReply.attachments });
      return 'handled';
    }

    const chainCommand = await handleChainCommand(trimmed);
    if (chainCommand) {
      this.pushUserText(trimmed);
      this.pushAssistantText(chainCommand);
      return 'handled';
    }

    // 目的层推荐：模糊问句只澄清 + 候选链；明确目标才打开链并套用默认档位
    const chainRecommend = recommendChainReply(trimmed);
    if (chainRecommend) {
      this.pushUserText(trimmed);
      this.pushAssistantText(chainRecommend.text, { attachments: chainRecommend.attachments });
      return 'handled';
    }

    if (this.pendingPlan) {
      if (/确认|确定|继续|执行/.test(trimmed)) {
        await this.confirmPending();
        return 'handled';
      }
      if (/取消|算了|不要|放弃|不用了/.test(trimmed)) {
        this.cancelPending();
        return 'handled';
      }
    }

    // 待澄清：用户补的一句话先尝试填槽，接不上就按新指令继续
    if (this.pendingClarify) {
      const resolved = this.resolveClarify(trimmed);
      this.pendingClarify = null;
      if (resolved) {
        this.pushUserText(trimmed);
        // 用原始问题交给表达层，模型才能说明「补齐数据后把原动作做完了」
        await this.executePlan(resolved, resolved.rawText || trimmed);
        return 'handled';
      }
    }

    let plan = parseIntent(trimmed, this.buildIntentContext());
    if (plan.toLlm) return 'llm';

    // 本地未命中时才给 LLM 一次结构化机会；校验失败即丢弃，不阻塞主流程
    if (plan.intentKind === 'unknown') {
      const llmPlan = await this.requestIntentPlan(trimmed);
      if (llmPlan) plan = llmPlan;
    }

    this.pushUserText(trimmed);

    if (plan.intentKind !== 'action' || plan.steps.length === 0) {
      if (plan.intentKind === 'clarify') this.pendingClarify = plan;
      await this.expressWithoutResults(plan, trimmed);
      return 'handled';
    }

    await this.executePlan(plan, trimmed);
    return 'handled';
  }

  /** 执行一个计划：动作超过约 1.5s 时先出过渡语，执行完由表达层接最终回答 */
  private async executePlan(plan: AssistantPlan, userText: string): Promise<void> {
    if (!this.assistantRunner) {
      this.pushAssistantText('动作执行器还没准备好，稍后再试。');
      return;
    }
    if (this.progressTimer) clearTimeout(this.progressTimer);
    this.progressMsgId = null;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.progressMsgId =
        this.pushAssistantText(this.progressLine(plan), { kind: 'progress' })?.id ?? null;
    }, 1500);

    const results = await this.runSteps(plan.steps, [], false, plan, userText);
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    // null 表示中途进入待确认，确认消息自己会说明
    if (!results) return;
    await this.finishWithExpression(plan, results, userText);
  }

  /**
   * 顺序执行步骤，返回结构化结果。
   * confirmedFirst=true 表示第一步骤已由用户确认（覆盖/清空可强制执行）。
   * 返回 null 表示中途需要确认，已挂起。
   */
  private async runSteps(
    steps: AssistantStep[],
    done: ActionResult[],
    confirmedFirst: boolean,
    plan: AssistantPlan,
    rawText: string,
  ): Promise<ActionResult[] | null> {
    const runner = this.assistantRunner;
    if (!runner) return done;
    const results = [...done];

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const isConfirmed = confirmedFirst && i === 0;

      if (step.requiresConfirm && !isConfirmed) {
        this.pendingPlan = { remaining: steps.slice(i), done: results, rawText, plan };
        this.pushConfirm(step, `${ACTION_META[step.action].label}会清理或切换现有数据`);
        return null;
      }

      const before = this.layerSnapshot();
      let result: ActionResult;
      try {
        result = await runner(step, { confirmed: isConfirmed });
      } catch (err) {
        result = {
          status: 'fail',
          action: step.action,
          title: ACTION_META[step.action].label,
          summary: '执行失败',
          error: err instanceof Error ? err.message : String(err),
          guideChapterId: ACTION_META[step.action].guideChapterId,
        };
      }

      if (result.status === 'need-confirm') {
        this.pendingPlan = { remaining: steps.slice(i), done: results, rawText, plan };
        this.pushConfirm(step, result.error || `${result.title}将覆盖已有结果`);
        return null;
      }

      result.params = step.slots;
      if (result.status === 'ok') {
        const after = this.layerSnapshot();
        result.outputs = [...after.entries()]
          .filter(([id]) => !before.has(id))
          .map(([id, name]) => ({ id, name }));
      }
      results.push(result);
      // 失败即停：缺数据 / 缺参数 / 前置未通过时不再往下跑，避免后续步骤在错误状态上「假装执行」
      if (result.status === 'fail') {
        const rest = steps.slice(i + 1);
        if (rest.length) {
          const tail = `因「${result.title}」未成功，剩余 ${rest.length} 步未执行：${rest
            .map((s) => ACTION_META[s.action].label)
            .join('、')}`;
          result.next = result.next ? `${result.next}；${tail}` : tail;
        }
        break;
      }
    }

    return results;
  }

  private async finishWithExpression(
    plan: AssistantPlan,
    results: ActionResult[],
    userText: string,
  ): Promise<void> {
    const input = this.buildExpressInput(plan, results, userText);
    const out = await expressAnswer(input);
    const attachments = buildAttachments(input, out.suggestion);
    this.deliverAssistantText(out.text, attachments, 'result');
    this.updateMemory(plan, results);
  }

  /** 没有执行动作时的表达：指南 / 澄清 / 寒暄 / 不支持 */
  private async expressWithoutResults(plan: AssistantPlan, userText: string): Promise<void> {
    const input = this.buildExpressInput(plan, [], userText);
    let text = plan.reply || plan.clarifyText || '';
    let suggestion: string | undefined;
    // 纯知识型交回原 LLM 通道；这里只处理指南/澄清/寒暄，让措辞自然
    if (
      plan.intentKind === 'guide' ||
      plan.intentKind === 'clarify' ||
      plan.intentKind === 'smalltalk'
    ) {
      const out = await expressAnswer(input);
      text = out.text;
      suggestion = out.suggestion;
    }
    if (!text || /^已执行/.test(text)) text = localExpress(input);
    const attachments = buildAttachments(input, suggestion);
    this.deliverAssistantText(text, attachments, 'normal');
  }

  private buildExpressInput(
    plan: AssistantPlan,
    results: ActionResult[],
    userText: string,
  ): ExpressInput {
    const prior = this.session.messages
      .filter((m) => m.role === 'assistant' || m.role === 'user')
      .slice(-8)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    return {
      userText,
      plan,
      results,
      contextText: this.contextSummary(),
      history: prior,
    };
  }

  private contextSummary(): string {
    try {
      const state = this.getStoreState?.() ?? {};
      const ctx = collectChatContext(
        () =>
          state as { layers: unknown[]; selectedLayerId: string | null; rightPanel?: string },
      );
      return formatContextForPrompt(ctx).replace(/\n+/g, ' ').slice(0, 400);
    } catch {
      return '';
    }
  }

  /** 过渡语：按动作自然描述，避免卡片式播报 */
  private progressLine(plan: AssistantPlan): string {
    const action = plan.steps[0]?.action;
    const lines: Partial<Record<AssistantActionId, string>> = {
      'buffer-analysis': '正在算缓冲范围，稍等…',
      'generate-contours': '正在生成等高线，数据量大时会慢一点…',
      'render-dem': '正在渲染 DEM…',
      'slope-aspect': '正在计算坡度坡向…',
      'hydro-chain': '正在跑水文链路，这一步会稍微久一些…',
      'raster-classify': '正在做栅格分级…',
      'raster-mask': '正在按掩膜剔除像元…',
      'raster-clip': '正在裁剪栅格…',
      'idw-interpolate': '正在做站点插值…',
      'plant-suitability': '正在算适宜性…',
      'load-sample': '正在加载示例数据…',
      'vector-overlay': '正在算矢量叠加…',
      'switch-basemap': '正在切换底图…',
      'zoom-location': '正在定位…',
    };
    return (action && lines[action]) || '正在处理，稍等…';
  }

  private deliverAssistantText(
    text: string,
    attachments: ChatAttachment[],
    kind: 'normal' | 'result',
    extra?: { guideLinks?: GuideLink[]; actions?: ChatActionButton[] },
  ): void {
    // 过渡气泡已存在：直接替换内容，最终回答不再叠一条
    if (this.progressMsgId) {
      const msg = this.session.messages.find((m) => m.id === this.progressMsgId);
      if (msg) {
        msg.content = text;
        msg.kind = kind;
        msg.attachments = attachments.length ? attachments : undefined;
        msg.guideLinks = extra?.guideLinks;
        msg.actions = extra?.actions;
        this.progressMsgId = null;
        this.notify();
        return;
      }
      this.progressMsgId = null;
    }
    this.pushAssistantText(text, {
      attachments,
      kind,
      guideLinks: extra?.guideLinks,
      actions: extra?.actions,
    });
  }

  private layerSnapshot(): Map<string, string> {
    const state = this.getStoreState?.() ?? {};
    const layers = (state.layers as Array<{ id: string; name: string }> | undefined) ?? [];
    return new Map(layers.map((l) => [l.id, l.name]));
  }

  private buildIntentContext(): IntentContext {
    const state = this.getStoreState?.() ?? {};
    const layers =
      (state.layers as Array<{ id: string; name: string; }> | undefined) ?? [];
    const selectedId = state.selectedLayerId as string | undefined;
    return {
      hasLayers: layers.length > 0,
      layerNames: layers.map((l) => l.name),
      selectedLayerName: layers.find((l) => l.id === selectedId)?.name,
      memory: this.memory,
    };
  }

  /** 用记忆承接「刚才那个图层 / 再大一点」 */
  private updateMemory(plan: AssistantPlan, results: ActionResult[]): void {
    const lastOk = [...results].reverse().find((r) => r.status === 'ok');
    if (!lastOk) return;
    const step =
      plan.steps.find((s) => s.action === lastOk.action) || plan.steps[plan.steps.length - 1];
    this.memory.lastAction = lastOk.action;
    this.memory.lastSlots = { ...(step?.slots ?? lastOk.params ?? {}) };
    if (step?.slots.layerName) this.memory.lastLayerName = step.slots.layerName;
    else if (!this.memory.lastLayerName) {
      this.memory.lastLayerName = this.buildIntentContext().selectedLayerName;
    }
    this.memory.lastOutputLayerNames = lastOk.outputs?.map((o) => o.name) ?? [];
  }

  /** 澄清后续接：把用户回答填回缺失槽位；失败返回 null */
  private resolveClarify(answer: string): AssistantPlan | null {
    const pending = this.pendingClarify;
    const step = pending?.steps[0];
    if (!pending || !step) return null;
    const slots: AssistantSlots = { ...step.slots };
    const missing = pending.missingSlots?.[0];

    if (missing === 'targetLayer') {
      const ctx = this.buildIntentContext();
      if (!ctx.hasLayers) {
        if (/先加载|加载|示例|可以|好|行|嗯|当然/.test(answer)) {
          // 先补齐数据，再把原来的动作接着做完，而不是只加载数据就结束
          return {
            ...pending,
            steps: [
              { action: 'load-sample', slots: {}, sourceText: answer },
              { ...step, slots },
            ],
            intentKind: 'action',
            confidence: 'high',
            clarifyText: undefined,
          };
        }
        return null;
      }
      const name = matchLayerName(answer, ctx.layerNames);
      if (!name) return null;
      slots.layerName = name;
    } else if (missing === 'basemapId') {
      const id = parseBasemap(answer);
      if (!id) return null;
      slots.basemapId = id;
    } else if (missing === 'location') {
      const loc = parseLocation(answer);
      if (!loc) return null;
      slots.lat = loc.lat;
      slots.lng = loc.lng;
      if (loc.zoom) slots.zoom = loc.zoom;
    } else {
      return null;
    }

    return {
      ...pending,
      steps: [{ ...step, slots }],
      intentKind: 'action',
      confidence: 'high',
      clarifyText: undefined,
    };
  }


  /** 推送确认消息并挂起后续步骤 */
  private pushConfirm(step: AssistantStep, reason: string): void {
    const meta = ACTION_META[step.action];
    const message = this.pushAssistantText(`${reason}。要继续吗？确认前不会改动任何数据。`, {
      attachments: [
        { type: 'confirm', label: '确认执行', confirmAction: 'confirm' },
        { type: 'confirm', label: '先不了', confirmAction: 'cancel' },
      ],
      guideLinks: guideLinkForChapter(meta.guideChapterId)
        ? [guideLinkForChapter(meta.guideChapterId)!]
        : [],
      kind: 'confirm',
    });
    this.confirmMsgId = message?.id ?? null;
  }

  /** 用户确认：执行挂起的步骤，再由表达层收尾 */
  async confirmPending(): Promise<void> {
    const pending = this.pendingPlan;
    if (!pending || !pending.remaining.length || !this.assistantRunner) {
      this.pushAssistantText('手上没有等你确认的操作。');
      return;
    }
    this.pendingPlan = null;
    this.clearConfirmActions();

    const results = await this.runSteps(
      pending.remaining,
      pending.done,
      true,
      pending.plan,
      pending.rawText,
    );
    if (!results) return;
    await this.finishWithExpression(pending.plan, results, pending.rawText);
  }

  /** 用户取消：丢弃挂起步骤，不做任何修改 */
  cancelPending(): void {
    if (!this.pendingPlan) {
      this.pushAssistantText('手上没有等你确认的操作。');
      return;
    }
    this.pendingPlan = null;
    this.clearConfirmActions();
    this.pushAssistantText('好，这次先不动数据。需要时再告诉我怎么做。');
  }

  /** 确认/取消后移除气泡上的按钮与附件，避免重复点击 */
  private clearConfirmActions(): void {
    if (!this.confirmMsgId) return;
    const msg = this.session.messages.find((m) => m.id === this.confirmMsgId);
    if (msg) {
      msg.actions = undefined;
      msg.attachments = undefined;
    }
    this.confirmMsgId = null;
    this.notify();
  }


  /** 调用后端 LLM 解析模糊意图；8 秒超时，失败返回 null */
  private async requestIntentPlan(text: string): Promise<AssistantPlan | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: INTENT_SYSTEM_PROMPT },
            { role: 'user', content: text },
          ],
        }),
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const reader = response.body?.getReader();
      if (!reader) return null;

      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const parsed = JSON.parse(data) as { content?: string; error?: string };
            if (parsed.error) return null;
            if (parsed.content) full += parsed.content;
          } catch {
            continue;
          }
        }
      }

      const start = full.indexOf('{');
      const end = full.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      const json = JSON.parse(full.slice(start, end + 1));
      return planFromLlmJson(json, text);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 本地动作路径也需要把用户消息入列（原自动动作路径不入列） */
  private pushUserText(text: string): void {
    this.session.messages.push({
      id: this.nextMessageId('user'),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    });
    this.trimHistory();
    this.notify();
  }

  private nextMessageId(role: string): string {
    this.msgSeq += 1;
    return `msg_${Date.now()}_${this.msgSeq}_${role}`;
  }

  /** 订阅消息变化 */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 通知所有监听者 */
  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  /** 获取当前消息列表 */
  getMessages(): ChatMessage[] {
    return [...this.session.messages];
  }

  /** 发送用户消息并获取 AI 回复（流式） */
  async sendMessage(userContent: string): Promise<ChatMessage> {
    // 添加用户消息
    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_user`,
      role: 'user',
      content: userContent,
      timestamp: Date.now(),
    };
    this.session.messages.push(userMsg);
    this.trimHistory();
    this.notify();

    // 收集上下文
    const context = this.collectContext();
    const contextText = formatContextForPrompt(context);

    // 构建消息列表
    const messages = this.buildMessages(contextText);

    // 创建助手消息占位（用于流式更新）
    const assistantMsg: ChatMessage = {
      id: `msg_${Date.now()}_assistant`,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
    };
    this.session.messages.push(assistantMsg);
    this.notify();

    // 调用后端 API（流式）
    try {
      await this.callBackendAPI(messages, assistantMsg);
      this.trimHistory();
      this.notify();
      return assistantMsg;
    } catch (error) {
      // 不再把故障伪装成正常回复：区分「未配置 / 调用失败 / 超时 / 空响应」并在日志与文案中体现
      const info = describeLlmFailure(error);
      console.error(`[ChatService] 模型调用未接通（${info.code}）：${info.detail}`);
      // 移除空的助手消息，添加降级回复
      const idx = this.session.messages.indexOf(assistantMsg);
      if (idx >= 0) this.session.messages.splice(idx, 1);
      return this.addFallbackReply(userContent, info);
    }
  }

  /** 构建发送给后端的消息列表 */
  private buildMessages(contextText: string): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [
      { role: 'system', content: SYSTEM_PROMPT },
    ];

    // 添加历史消息（最近 10 条，排除空内容的消息）
    const historyMessages = this.session.messages
      .filter((m) => m.role !== 'system' && m.content.length > 0)
      .slice(-10);
    
    for (const msg of historyMessages) {
      if (msg.role === 'user' || msg.role === 'assistant') {
        messages.push({ role: msg.role, content: msg.content });
      }
    }

    // 最后一条消息如果是用户消息，附带上下文
    const lastIdx = messages.length - 1;
    if (lastIdx >= 0 && messages[lastIdx].role === 'user') {
      messages[lastIdx].content = `${contextText}\n\n---\n\n用户问题：${messages[lastIdx].content}`;
    }

    return messages;
  }

  /** 调用后端 API（SSE 流式） */
  private async callBackendAPI(
    messages: Array<{ role: string; content: string }>,
    assistantMsg: ChatMessage
  ): Promise<void> {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...aiAccessHeaders() },
      body: JSON.stringify({ messages }),
    });

    if (!response.ok) {
      throw await readApiFailure(response);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new LlmClientError('llm_empty_response', '接口没有返回可读流');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // 保留未完成的行

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;

        // 只把「JSON 解析失败」当作可忽略的行；上游 error 事件必须抛出，不能被 continue 吞掉
        let parsed: { content?: string; error?: string; code?: string; status?: number } | null = null;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        if (parsed?.error) {
          throw new LlmClientError(
            (parsed.code as LlmClientError['code']) ?? 'llm_error',
            parsed.error,
            parsed.status,
          );
        }
        if (parsed?.content) {
          assistantMsg.content += parsed.content;
          this.notify(); // 每次收到内容时通知 UI 更新
        }
      }
    }

    // 上游 200 但没有内容同样是故障，不能悄悄用空字符串当模板输入
    if (!assistantMsg.content.trim()) {
      throw new LlmClientError('llm_empty_response', '模型返回 200 但没有内容');
    }

    // 去掉结尾多余的寒暄/询问一句（避免渲染成"多弹出一句"）
    assistantMsg.content = trimTrailingSmallTalk(assistantMsg.content);
  }

  /** 添加降级回复；传入失败信息时会在文首标明「模型未接通」及原因 */
  private addFallbackReply(userMessage: string, info?: LlmFailureInfo): ChatMessage {
    const base = getFallbackReply(userMessage);
    const reply = info ? `${base}（模型暂时没接通：${info.label}）` : base;
    const assistantMsg: ChatMessage = {
      id: `msg_${Date.now()}_assistant`,
      role: 'assistant',
      content: reply,
      timestamp: Date.now(),
    };
    this.session.messages.push(assistantMsg);
    this.trimHistory();
    this.notify();
    return assistantMsg;
  }

  /** 收集当前上下文 */
  private collectContext(): ChatContext {
    const scene = this.scene;
    if (this.getStoreState) {
      const state = this.getStoreState();
      return {
        ...collectChatContext(() => ({
          layers: (state.layers as unknown[]) || [],
          selectedLayerId: (state.selectedLayerId as string) || null,
          rightPanel: (state.rightPanel as string) || undefined,
        })),
        scene,
      };
    }
    return { ...collectChatContext(), scene };
  }

  /** 裁剪历史消息 */
  private trimHistory(): void {
    if (this.session.messages.length > MAX_HISTORY) {
      this.session.messages = this.session.messages.slice(-MAX_HISTORY);
    }
  }

  /** 清空对话历史 */
  clearHistory(): void {
    this.session = {
      messages: [],
      createdAt: Date.now(),
    };
    this.pendingPlan = null;
    this.pendingClarify = null;
    this.memory = {};
    this.confirmMsgId = null;
    this.progressMsgId = null;
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.notify();
  }

  /** 主动推送一条助手消息（用于情景案例/AI 主动鼓励/指南按钮），不经后端 LLM */
  pushAssistantText(
    text: string,
    meta?: {
      guideLinks?: GuideLink[];
      actions?: ChatActionButton[];
      attachments?: ChatAttachment[];
      kind?: ChatMessage['kind'];
    },
  ): ChatMessage | null {
    const msg = text.trim();
    if (!msg) return null;
    const message: ChatMessage = {
      id: this.nextMessageId('assistant'),
      role: 'assistant',
      content: msg,
      timestamp: Date.now(),
      ...(meta?.guideLinks?.length ? { guideLinks: meta.guideLinks } : {}),
      ...(meta?.actions?.length ? { actions: meta.actions } : {}),
      ...(meta?.attachments?.length ? { attachments: meta.attachments } : {}),
      ...(meta?.kind ? { kind: meta.kind } : {}),
    };
    this.session.messages.push(message);
    this.trimHistory();
    this.notify();
    return message;
  }
}

// 全局单例
export const chatService = new ChatService();
