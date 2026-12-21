/**
 * 情景任务教学 AI · 服务端请求清洗、提示词与引用约束
 * （纯函数，便于随 server/routes 一起打包；不暴露任何模型凭据。）
 */
import {
  buildCaseKnowledgeText,
  citationText,
  createLocalTeachingAnswer,
  findUnsupportedIdentifiers,
  getCaseTeachingProfile,
  isDirectCitationExplanation,
  isResearchQuestion,
  validateCitation,
  type CaseTeachingCitation,
  type CaseTeachingProfile,
} from '../src/caseStudy/caseTeachingKnowledge';

export interface CleanTeachingRequest {
  profile: CaseTeachingProfile;
  question: string;
  citation: CaseTeachingCitation | null;
  researchIntent: boolean;
  directCitation: boolean;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export function cleanTeachingRequest(body: unknown): CleanTeachingRequest | { error: string } {
  if (!body || typeof body !== 'object') return { error: '请求体必须是 JSON 对象' };
  const raw = body as {
    slug?: unknown;
    question?: unknown;
    citation?: unknown;
    history?: unknown;
  };
  if (typeof raw.slug !== 'string') return { error: 'slug 必须是字符串' };
  const profile = getCaseTeachingProfile(raw.slug);
  if (!profile) return { error: '未知的情景任务' };

  const citation = validateCitation(profile, raw.citation);
  const question = typeof raw.question === 'string' ? raw.question.trim().slice(0, 1000) : '';
  if (!question && !citation) return { error: '问题不能为空' };

  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((item): item is { role: string; content: string } => {
          return (
            !!item &&
            typeof item === 'object' &&
            ['user', 'assistant'].includes(String((item as { role?: unknown }).role)) &&
            typeof (item as { content?: unknown }).content === 'string'
          );
        })
        .slice(-8)
        .map((item) => ({
          role: item.role as 'user' | 'assistant',
          content: item.content.slice(0, 1600),
        }))
    : [];

  const researchIntent = citation?.kind === 'research' || isResearchQuestion(question);
  const directCitation = isDirectCitationExplanation(question, citation);
  return { profile, question, citation, researchIntent, directCitation, history };
}

export function buildTeachingSystemPrompt(profile: CaseTeachingProfile): string {
  return `你是“MiniGIS 情景任务教学助手”，只服务于当前这一条任务，不是主界面的 GIS 操作代理，也不是 NPC 小山。

【最高优先级：事实边界】
1. 只能依据下方“本任务教学资料库”回答。平台按钮、参数、输入输出以“平台操作清单”为准；外部文献只解释方法原理、数据口径和研究方向。
2. 不得编造资料库之外的 DOI、URL、书名、统计数字、年份、数据精度、平台功能或“最新研究”。不得声称进行了实时文献检索、联网搜索或本地数据验证。
3. 被问到目录外的具体论文、数值、政策、实时灾情、代码实现或其他任务时，明确说“本任务资料库没有可核验依据”，再给出可以确认的相关内容；不要凭印象补全。
4. 研究前沿问题只能从“人工核验的研究导读”展开，并说明这是精选方向而非实时综述。不要把研究方法说成平台已经实现的功能。
5. 严格区分：几何排查范围≠污染范围，也不要把“排查范围”改称为“可能受污染/受影响范围”；人口数≠人口密度；适宜性/风险/淹没情景≠实测、产量、损失或官方预报。不得替用户作最终审批、赔付或安全结论。

【回答方式】
- 使用简洁、清楚的中文，通常 3~6 个短段或编号点；先直接回答，再解释操作/意义/应用。
- 操作步骤要具体，但只能复述或温和重组资料库中的平台路径；不知道的按钮位置不要猜测。
- 可在句末用 [来源: 来源id] 标注依据，来源 id 只能使用资料库“可引用来源”中的 id。
- 不执行地图操作，不修改任务进度，不输出“已为你加载/分析”等行为声明。
- 不使用 Markdown 标题、加粗或代码块；可用“1. 2. 3.”编号和短段落。
- 结尾不要追加寒暄或“还有什么问题”。

【本任务教学资料库】
${buildCaseKnowledgeText(profile)}`;
}

export function buildTeachingUserPrompt(
  profile: CaseTeachingProfile,
  question: string,
  citation: CaseTeachingCitation | null,
): string {
  const quoted = citation
    ? `\n\n【用户从教学页点击引用的内容】\n类型：${citation.kind}，序号：${citation.index + 1}\n${citationText(profile, citation)}`
    : '';
  return `【本次问题】\n${question || '请解释我引用的这段内容。'}${quoted}\n\n请只围绕“${profile.scope}”回答。若引用内容与问题不同，优先回答问题，并结合引用内容。`;
}

export function teachingSourceIds(
  profile: CaseTeachingProfile,
  answer: string,
  citation: CaseTeachingCitation | null,
): string[] {
  const ids = new Set<string>();
  for (const source of profile.sources) {
    if (source.id === 'task-lesson') continue;
    if (answer.includes(source.id) || answer.includes(source.doi ?? '___none___')) ids.add(source.id);
  }
  if (citation || ids.size === 0) ids.add('task-lesson');
  return [...ids];
}

export function safeLocalTeachingReply(
  profile: CaseTeachingProfile,
  question: string,
  citation: CaseTeachingCitation | null,
  notice: string,
) {
  const local = createLocalTeachingAnswer(profile.slug, question, citation);
  return {
    answer: local.answer,
    sourceIds: local.sourceIds,
    mode: 'local' as const,
    notice,
  };
}

export function containsUnsupportedCitations(profile: CaseTeachingProfile, answer: string): string[] {
  return findUnsupportedIdentifiers(profile, answer);
}

/** 删除模型自造的来源标记；可点击参考资料由接口 sourceIds 单独返回。 */
export function sanitizeTeachingAnswer(profile: CaseTeachingProfile, answer: string): string {
  const allowed = new Set(profile.sources.map((source) => source.id));
  return answer
    .replace(/\[来源:\s*([^\]]+)\]/g, (whole, rawIds: string) => {
      const ids = rawIds
        .split(/[,，、\s]+/)
        .map((id) => id.trim())
        .filter((id) => allowed.has(id));
      return ids.length ? `[来源: ${ids.join(', ')}]` : '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
