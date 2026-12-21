/**
 * 情景案例（Case Study）类型定义
 *
 * 剧情只讲故事、不参与原则评分：进度推进仅依赖"行为是否发生"，评分仍走既有规则引擎。
 */

/** 快捷加载的数据项（结构与示例数据清单 SampleDataset 兼容） */
export interface CaseQuickLoad {
  id: string;
  name: string;
  category: string;
  icon: string;
  format: string;
  sizeKB: number;
  description: string;
  url: string;
  action?: string;
  /** 开源版未提供该数据文件：只展示状态，不发起请求 */
  openSourceUnavailable?: boolean;
  unavailableReason?: string;
}

/** 一个门禁目标：判定该幕"是否真正被用户达成"的规则 */
export interface CaseGoal {
  /** 唯一 id */
  id: string;
  /** 目标描述（NPC 引导 / 门禁清单展示） */
  label: string;
  /** 命中该目标需要出现的若干诊断动作（任一命中即可计数/满足） */
  actions: string[];
  /** 判定模式 */
  mode: 'event' | 'count';
  /** 精确标量过滤：参数名 → 期望值（事件该参数 === 期望值才算命中） */
  exact?: Record<string, string>;
  /** 数值下限过滤：参数名 → 阈值（事件该参数 >= 阈值才算命中） */
  atLeast?: Record<string, number>;
  /** mode=count：至少命中 count 次（默认 1） */
  count?: number;
  /** 该目标依赖的数据未随开源版提供：明确标记为可演示跳过，不视为用户已完成 */
  openSourceUnavailable?: boolean;
}

/** GIS 教学中的单个操作步骤 */
export interface CaseGisLessonStep {
  /** 步骤标题，如「加载 DEM」 */
  title: string;
  /** 在平台中的操作路径与关键参数 */
  operation: string;
  /** 这一步为什么要做、输出结果代表什么 */
  meaning: string;
}

/** 任务开始前的 GIS 教学说明 */
export interface CaseGisLesson {
  /** 教学导语：本任务最终要解决什么问题 */
  intro: string;
  /** 本次任务的主要操作流程 */
  steps: CaseGisLessonStep[];
  /** 这组方法在实际工作与生活中的应用 */
  applications: string[];
  /** 数据口径、结果边界或常见误区 */
  cautions?: string[];
}

/** 一幕（剧情章节） */
export interface CaseAct {
  /** 唯一 id */
  id: string;
  /** 幕类别：intro=开篇(点下一步即过) / guarded=需触发行为或加载图层 / finale=结局 */
  kind: 'intro' | 'guarded' | 'finale';
  /** 章节标题 */
  title: string;
  /** 剧情旁白（轻松带故事口吻） */
  narration: string;
  /** 操作提示（说明用户需要在地图上做什么） */
  tip?: string;
  /** 该幕剧情大图（居中大弹窗展示），写实动画风 */
  storyImage?: string;
  /** 任一诊断 action 出现即视为"该幕行为已完成"（宽松判定，未设 locked/goals 时生效） */
  detectedActions?: string[];
  /**
   * 通过诊断事件参数精确匹配（用于组件级 store 隔离下仍能识别"加载了哪份数据"）。
   * 规则：存在满足 action 相同、且 (paramKey? 存在→其参数值 === paramValue) 的事件即满足。
   */
  detectedEvents?: { action: string; paramKey?: string; paramValue?: string }[];
  /** 若该名称的 DEM 图层已加载，也视为满足（仅当能拿到共享图层状态时可靠） */
  requireLayerMatch?: string;
  /**
   * 严格门禁目标集：设置了本字段时，本幕必须"全部目标达成"才能 next()，
   * 且界面不再提供跳过入口（任务不可被绕过）。
   * 缺省则沿用 detectedActions/detectedEvents 的宽松判定。
   */
  goals?: CaseGoal[];
  /** 快捷加载按钮：对应目标未达成时展示（替代原先写死的“一键加载 DEM”） */
  quickLoads?: CaseQuickLoad[];
  /** 该幕完成时的鼓励语（正反馈） */
  praise: string;
}

/** 案例定义 */
export interface CaseDef {
  slug: string;
  title: string;
  subtitle: string;
  /** 角色设定旁白 */
  roleNote: string;
  /** 案例页常驻数据声明（开源版数据缺失/性质说明） */
  dataNotice?: string;
  /** 美术资源（相对 URL，随构建静态内置） */
  coverImage: string;
  rangerImage: string;
  taskpointImage: string;
  badgeImage: string;
  /** 结局徽章名称（缺省为“天目山测绘者”） */
  badgeTitle?: string;
  /** 剧情面板背景图（低透明度铺底，cover 拉伸留出延展空间） */
  panelBg?: string;
  /** 关联的 NPC id（有此字段时，剧情面板提供“打开对话”入口） */
  npcId?: string;
  /** 领取任务前的方位提问（缺省则直接开始，不做坐标校验） */
  coverPrompt?: { question: string; placeholder: string };
  /** 首次聚焦区域（中心点 + 缩放） */
  focusCenter: [number, number];
  focusZoom: number;
  /** 地图任务点 */
  taskPoints: { id: string; label: string; position: [number, number]; detail: string }[];
  /**
   * 隐藏缩放的阈值：当缩放等级 > 该值时隐藏任务点图标（避免大缩放下遮挡视野）；
   * 缩放 ≤ 该值时显示。缺省为 9。
   */
  taskPointHideZoomAbove?: number;
  /** 任务刚开始时展示的 GIS 操作流程与实际应用教学 */
  gisLesson?: CaseGisLesson;
  /** 章节序列（第一幕为封面/开篇） */
  acts: CaseAct[];
  /** 结局成果标题（如《野外踏勘报告》） */
  finaleTitle?: string;
  /** 结局报告（踏勘报告/成就文案） */
  finaleReport: string;
  /** 结局报告的分点（如"你完成了…"） */
  finaleHighlights: string[];
}

/** 案例运行状态机对外暴露的状态 */
export interface CaseRunState {
  status: 'idle' | 'running' | 'done';
  /** 当前展示的幕下标；-1 表示尚未进入（展示封面） */
  actIndex: number;
  /** 已完成的幕 id（有序） */
  completedActs: string[];
  /** 是否已领取过引导（首次进入） */
  started: boolean;
  /** 开始时间戳 */
  startedAt: number | null;
  /** 完成时间戳 */
  finishedAt: number | null;
}

/** 案例当前幕的"是否已满足行为"即时状态 */
export interface CaseActStatus {
  satisfiedByAction: boolean;
  satisfiedByLayer: boolean;
  satisfiedByEvent: boolean;
  /** 本幕门禁目标（用于清单展示） */
  goals: CaseGoal[];
  /** 各门禁目标是否已达成（key=目标 id） */
  goalMet: Record<string, boolean>;
  /** 因开源版未提供数据而无法实际完成、仅作流程演示的目标 */
  goalUnavailable: Record<string, boolean>;
  /** 是否仍有未达成的门禁目标 */
  pendingGoals: CaseGoal[];
  /** 全部门禁目标达成（无 goals 时等价于宽松 satisfied） */
  goalsSatisfied: boolean;
  satisfied: boolean;
}