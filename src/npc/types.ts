/**
 * NPC 智能体类型定义
 *
 * 每个 NPC 由一份「固定剧本 + 人设」驱动：
 *   - 固定台词与选择题用于阶段性任务门禁（确定性判分，不依赖 LLM）；
 *   - 自由提问才交给服务端 LLM，并受 persona / knowledgeBoundary 约束。
 */

/** 选项判定：best=正确，partial=部分对，wrong=错误 */
export type NpcOptionVerdict = 'best' | 'partial' | 'wrong';

export interface NpcOption {
  id: string;
  text: string;
  verdict: NpcOptionVerdict;
  /** 选择后的固定反馈台词 */
  reply: string;
}

/** 一幕的 NPC 剧本 */
export interface NpcActScript {
  /** 与 CaseAct.id 一致 */
  actId: string;
  /** 进入该幕时依次推送的固定台词 */
  intro: string[];
  /** 阶段提问 */
  question: string;
  options: NpcOption[];
  /** 答错两次后追加的更明确提示 */
  hint?: string;
  /** 答对后的表扬台词 */
  praise: string;
}

export interface NpcDef {
  id: string;
  name: string;
  /** 头像：Emoji 或图片 URL（以 http / / 开头视为图片） */
  avatar: string;
  /** 地图图标位置 [lat, lng] */
  position: [number, number];
  /** 角色简介 */
  roleNote: string;
  /** 身份副标题（对话框标题栏小字） */
  roleLabel?: string;
  /** 人物立绘四态（透明 PNG）：待机 / 对话 / 答对 / 答错 */
  portrait?: { idle: string; talk: string; correct: string; wrong: string };
  /** 对话窗背景层（独立于人物，可多张按幕轮换） */
  backgrounds?: string[];
  /** 打开面板时的问候（仅首次或重新打开时） */
  greeting: string;
  /** 人设与知识边界（供服务端 system prompt 使用） */
  persona: string;
  /** 无法回答时的兜底话术 */
  unknownReply: string;
  acts: NpcActScript[];
  /** 感叹号提问步骤（完成某项操作后小山在图上的连环提问） */
  steps?: NpcStepScript[];
}

/** 任务系列：不同系列的感叹号使用不同配色，并各自按顺序解锁 */
export type NpcStepSeries = 'terrain' | 'climate' | 'rules' | 'landuse';

/** 系列配色（感叹号与面板标签共用） */
export const NPC_SERIES_META: Record<NpcStepSeries, { label: string; color: string }> = {
  terrain: { label: '地形判读', color: '#f59e0b' },
  climate: { label: '气候与时间尺度', color: '#0f766e' },
  rules: { label: '评价规则', color: '#0d9488' },
  landuse: { label: '土地利用', color: '#3b82f6' },
};

/**
 * 一次「感叹号提问」的剧本。
 *
 * - 解锁：afterGoals 全部达成，且同系列上一步已答对（保证循序渐进、逐个出现）；
 * - 点击地图感叹号才弹出提问，作答走与其他幕一致的确定性判分；
 * - id 同时作为 CASE_ANSWER 的 actId，供情景门禁匹配。
 */
export interface NpcStepScript {
  id: string;
  series: NpcStepSeries;
  /** 解锁前置：这些 CaseGoal.id 均已达成；缺省 = 开场即可出现 */
  afterGoals?: string[];
  /** 地图感叹号位置与悬停提示 */
  marker?: { position: [number, number]; hint?: string };
  /** 点击感叹号后依次推送的台词 */
  intro: string[];
  question: string;
  options: NpcOption[];
  /** 答错两次后追加的更明确提示 */
  hint?: string;
  /** 答对后的表扬台词 */
  praise: string;
  /** 答对后给出的下一步操作指引 */
  tipAfter?: string;
}


export interface NpcMessage {
  id: string;
  role: 'npc' | 'user' | 'system';
  content: string;
  timestamp: number;
  /** 消息类别：固定剧本 / 自由对话 / 系统提示 */
  kind?: 'script' | 'chat' | 'feedback';
}
