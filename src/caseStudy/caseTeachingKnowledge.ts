/**
 * 情景任务 · AI 教学助手的权威知识与文献目录
 *
 * 这份文件是前端本地检索与服务端提示词的共同事实来源：
 * - 平台操作只引用 caseGisLessons 中本任务的操作清单；
 * - 研究导读只展示下面人工核验过的文献，不进行实时文献检索；
 * - 模型不得补充目录外的 DOI、URL、统计数字或“最新研究”结论。
 *
 * 所有任务共用同一套校验、降级与引用规则，避免不同情景的 AI 保障不一致。
 */
import {
  TIANMU_GIS_LESSON,
  HICKORY_GIS_LESSON,
  JIANDE_GIS_LESSON,
  POPULATION_GIS_LESSON,
  LESHAN_GIS_LESSON,
  SH_COFFEE_GIS_LESSON,
} from './caseGisLessons';
import type { CaseGisLesson } from './types';

export type CaseTeachingSourceKind = 'lesson' | 'paper' | 'official' | 'data' | 'standard';

export interface CaseTeachingSource {
  id: string;
  title: string;
  publisher: string;
  year?: string;
  kind: CaseTeachingSourceKind;
  url?: string;
  doi?: string;
  note: string;
}

export interface CaseTeachingResearchTopic {
  title: string;
  keywords: string[];
  summary: string;
  sourceIds: string[];
}

export interface CaseTeachingProfile {
  slug: string;
  lesson: CaseGisLesson;
  scope: string;
  sources: CaseTeachingSource[];
  researchTopics: CaseTeachingResearchTopic[];
}

export interface CaseTeachingCitation {
  kind: 'step' | 'application' | 'caution' | 'research';
  index: number;
}

export interface CaseTeachingChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

const TASK_LESSON_SOURCE: CaseTeachingSource = {
  id: 'task-lesson',
  title: '本任务 GIS 操作流程、意义与结果边界',
  publisher: 'MiniGIS 内置教学资料',
  kind: 'lesson',
  note: '平台功能与操作路径以当前版本为准；外部文献用于解释原理和研究背景。',
};

const COMMON_SOURCES: Record<string, CaseTeachingSource> = {
  'contour-hydro': {
    id: 'contour-hydro',
    title: 'The extraction of drainage networks from digital elevation data',
    publisher: 'Computer Vision, Graphics, and Image Processing, 28, 323–344',
    year: '1984',
    kind: 'paper',
    doi: '10.1016/S0734-189X(84)80011-0',
    url: 'https://doi.org/10.1016/S0734-189X(84)80011-0',
    note: 'O’Callaghan & Mark：DEM 洼地处理与水系提取的经典方法文献。',
  },
  'flow-directions': {
    id: 'flow-directions',
    title: 'A new method for the determination of flow directions and upslope areas in grid digital elevation models',
    publisher: 'Water Resources Research, 33(2), 309–319',
    year: '1997',
    kind: 'paper',
    doi: '10.1029/96WR03137',
    url: 'https://doi.org/10.1029/96WR03137',
    note: 'Tarboton：基于三角面最陡坡向的 D∞ 方法；用于理解流向算法差异，不表示本平台采用 D∞。',
  },
  hand: {
    id: 'hand',
    title: 'Height Above the Nearest Drainage — a hydrologically relevant new terrain model',
    publisher: 'Journal of Hydrology, 404(1–2), 13–29',
    year: '2011',
    kind: 'paper',
    doi: '10.1016/j.jhydrol.2011.03.051',
    url: 'https://doi.org/10.1016/j.jhydrol.2011.03.051',
    note: 'Nobre 等：HAND 距河高差地形模型。',
  },
  colorbrewer: {
    id: 'colorbrewer',
    title: 'ColorBrewer.org: An Online Tool for Selecting Colour Schemes for Maps',
    publisher: 'The Cartographic Journal, 40(1), 27–37',
    year: '2003',
    kind: 'paper',
    doi: '10.1179/000870403235002042',
    url: 'https://doi.org/10.1179/000870403235002042',
    note: 'Harrower & Brewer：专题地图配色与色带选择。',
  },
  'soil-mapping': {
    id: 'soil-mapping',
    title: 'On digital soil mapping',
    publisher: 'Geoderma, 117(1–2), 3–52',
    year: '2003',
    kind: 'paper',
    doi: '10.1016/S0016-7061(03)00223-4',
    url: 'https://doi.org/10.1016/S0016-7061(03)00223-4',
    note: 'McBratney、Mendonça Santos & Minasny：数字土壤制图的框架与综述。',
  },
  'habitat-models': {
    id: 'habitat-models',
    title: 'Predictive habitat distribution models in ecology',
    publisher: 'Ecological Modelling, 135, 147–186',
    year: '2000',
    kind: 'paper',
    doi: '10.1016/S0304-3800(00)00354-9',
    url: 'https://doi.org/10.1016/S0304-3800(00)00354-9',
    note: 'Guisan & Zimmermann：物种/生境分布预测模型的概念、数据与评价。',
  },
  'mcda-survey': {
    id: 'mcda-survey',
    title: 'GIS-based multicriteria decision analysis: a survey of the literature',
    publisher: 'International Journal of Geographical Information Science, 20(7), 703–726',
    year: '2006',
    kind: 'paper',
    doi: '10.1080/13658810600661508',
    url: 'https://doi.org/10.1080/13658810600661508',
    note: 'Malczewski：GIS 多准则决策分析综述，可用于理解权重、准则与敏感性分析。',
  },
  worldcover: {
    id: 'worldcover',
    title: 'ESA WorldCover 10 m 2020 v100',
    publisher: 'European Space Agency / Zenodo',
    year: '2021',
    kind: 'data',
    doi: '10.5281/zenodo.5571936',
    url: 'https://doi.org/10.5281/zenodo.5571936',
    note: '2020 年 10 m 地表覆盖产品；本任务使用的是裁剪、重分类后的教学版本。',
  },
  worldpop: {
    id: 'worldpop',
    title: 'Disaggregating Census Data for Population Mapping Using Random Forests with Remotely-Sensed and Ancillary Data',
    publisher: 'PLOS ONE, 10(2), e0107042',
    year: '2015',
    kind: 'paper',
    doi: '10.1371/journal.pone.0107042',
    url: 'https://doi.org/10.1371/journal.pone.0107042',
    note: 'Stevens 等：人口统计数据空间化/网格人口制图的代表性研究。',
  },
  'census-2020': {
    id: 'census-2020',
    title: '第七次全国人口普查公报（第三号）',
    publisher: '国家统计局',
    year: '2021',
    kind: 'official',
    url: 'https://www.stats.gov.cn/sj/zxfb/202302/t20230203_1901083.html',
    note: '2020 年 11 月 1 日零时大陆 31 个省级行政区常住人口的官方口径。',
  },
  vgi: {
    id: 'vgi',
    title: 'Citizens as sensors: the world of volunteered geography',
    publisher: 'GeoJournal, 69, 211–221',
    year: '2007',
    kind: 'paper',
    doi: '10.1007/s10708-007-9111-y',
    url: 'https://doi.org/10.1007/s10708-007-9111-y',
    note: 'Goodchild： volunteered geographic information（VGI）与众包地理数据质量议题。',
  },
  'flood-exposure': {
    id: 'flood-exposure',
    title: 'Satellite imaging reveals increased proportion of population exposed to floods',
    publisher: 'Nature, 596, 80–86',
    year: '2021',
    kind: 'paper',
    doi: '10.1038/s41586-021-03695-w',
    url: 'https://doi.org/10.1038/s41586-021-03695-w',
    note: 'Tellman 等：利用卫星洪水观测研究人口暴露变化；不是本任务的本地验证数据。',
  },
  'flood-dl-review': {
    id: 'flood-dl-review',
    title: 'Deep learning methods for flood mapping: a review of existing applications and future research directions',
    publisher: 'Hydrology and Earth System Sciences, 26, 4345–4378',
    year: '2022',
    kind: 'paper',
    doi: '10.5194/hess-26-4345-2022',
    url: 'https://doi.org/10.5194/hess-26-4345-2022',
    note: 'Bentivoglio 等：洪水制图深度学习应用、数据需求与研究空白综述。',
  },
};

function profile(
  slug: string,
  lesson: CaseGisLesson,
  scope: string,
  sourceIds: string[],
  researchTopics: CaseTeachingResearchTopic[],
): CaseTeachingProfile {
  return {
    slug,
    lesson,
    scope,
    sources: [TASK_LESSON_SOURCE, ...sourceIds.map((id) => COMMON_SOURCES[id])],
    researchTopics,
  };
}

export const CASE_TEACHING_PROFILES: Record<string, CaseTeachingProfile> = {
  'tianmu-dem-contour': profile(
    'tianmu-dem-contour',
    TIANMU_GIS_LESSON,
    '天目山定位、DEM 与三维地形、等高线、水文分析及专题制图。',
    ['contour-hydro', 'flow-directions', 'hand', 'colorbrewer', 'flood-exposure'],
    [
      {
        title: 'DEM 分辨率与地形不确定性',
        keywords: ['分辨率', '精度', '误差', '尺度', 'uncertainty', 'dem'],
        summary:
          '研究通常关注格网大小、高程误差和洼地处理如何影响坡度、坡向、等高线与河网。可从“不同分辨率/填洼参数下，河网阈值和汇水边界是否稳定”入手，但本任务没有做这类对照实验，不能给出本地精度结论。',
        sourceIds: ['contour-hydro', 'flow-directions'],
      },
      {
        title: '河网提取算法与真实水系核对',
        keywords: ['河网', '水系', '流向', '算法', 'd8', 'd∞', 'research'],
        summary:
          'D8、D∞ 等流向算法以及汇流累计阈值会改变河网位置与密度。相关研究常比较算法在不同地形中的适用性，并用实测河道或高分辨率影像核对；本平台的操作结果也应与真实河道对照。',
        sourceIds: ['contour-hydro', 'flow-directions'],
      },
      {
        title: '从地形三维可视化到数字孪生流域',
        keywords: ['三维', '3d', '数字孪生', '可视化', '前沿'],
        summary:
          '三维地形正在与实时传感、降雨径流模型和 WebGIS 结合，用于流域情景展示与协同研判。研究重点不只是画面更逼真，还包括多源数据同步、模型不确定性表达和交互分析是否可靠；当前任务只涉及地形认知与静态情景分析。',
        sourceIds: ['hand', 'flood-exposure'],
      },
    ],
  ),
  'tianmu-hickory': profile(
    'tianmu-hickory',
    HICKORY_GIS_LESSON,
    '山核桃适宜性评价：研究区、地形、气候、土壤、权重叠加、土地利用掩膜与区划校验。',
    ['habitat-models', 'mcda-survey', 'soil-mapping', 'colorbrewer'],
    [
      {
        title: '适宜性评价中的权重与不确定性',
        keywords: ['权重', 'ahp', '不确定性', '敏感性', 'mcda', '前沿'],
        summary:
          'GIS 多准则决策研究常用敏感性分析检查权重、分级阈值和数据误差是否改变候选区域。AHP 一致性通过并不代表权重符合所有地区的实际情况，仍需独立样点、产量或专家知识验证。',
        sourceIds: ['mcda-survey', 'habitat-models'],
      },
      {
        title: '数字土壤制图与协变量',
        keywords: ['土壤', '数字土壤', '质地', '协变量', 'research'],
        summary:
          '数字土壤制图将土壤观测与地形、气候、遥感等环境协变量结合，用统计或机器学习方法预测土壤属性。本任务的土壤类别栅格是教学输入，不能等同于完成了区域土壤调查或模型验证。',
        sourceIds: ['soil-mapping'],
      },
      {
        title: '从物种分布模型到智慧农业选址',
        keywords: ['物种', '生境', '农业', '智慧', '遥感', '前沿'],
        summary:
          '生境分布模型和农业选址研究越来越多地使用长时间序列遥感、气象网格和机器学习，并通过独立样本评估外推能力。研究前沿包括空间交叉验证、可解释机器学习和未来气候情景；这些不能直接证明本任务的山核桃区划具有产量预测能力。',
        sourceIds: ['habitat-models', 'mcda-survey'],
      },
    ],
  ),
  'jiande-leak-scenario': profile(
    'jiande-leak-scenario',
    JIANDE_GIS_LESSON,
    '新安江泄漏排查：资料绑定、沿河缓冲、事故点圈、并集裁剪、敏感点排序与应急制图。',
    ['vgi', 'flow-directions', 'contour-hydro', 'flood-exposure'],
    [
      {
        title: '众包地理数据的质量与完整性',
        keywords: ['osm', '开放街道', '众包', 'vgi', '质量', '前沿'],
        summary:
          'OpenStreetMap 等 VGI 数据的研究关注贡献者结构、覆盖偏差、时效性与质量评价。用于应急时，道路、河道、学校和取水口可能存在遗漏，因此必须结合官方数据与现场核查，并保留署名和许可信息。',
        sourceIds: ['vgi'],
      },
      {
        title: '从直线邻近到路网/河网可达分析',
        keywords: ['路网', '可达', '距离', '河网', '应急', '前沿'],
        summary:
          '应急选址研究常把直线缓冲扩展为路网通行时间、河网传播路径和多目标资源调度。本任务只计算几何缓冲与直线距离，不能回答污染物到达时间，也不能把直线距离当成救援车程或沿河距离。',
        sourceIds: ['flow-directions', 'contour-hydro'],
      },
      {
        title: 'GeoAI 与应急空间决策',
        keywords: ['geoai', '人工智能', '应急', '决策', '研究', '前沿'],
        summary:
          'GeoAI 可辅助从遥感和文本中提取事故点、设施与道路信息，但研究落地需要样本质量、空间偏差、可解释性和人工复核。对泄漏应急而言，模型输出只能作为排查线索，浓度、迁移与处置仍需实测和专业模型。',
        sourceIds: ['vgi', 'flood-exposure'],
      },
    ],
  ),
  'population-density-scenario': profile(
    'population-density-scenario',
    POPULATION_GIS_LESSON,
    '人口密度字段与口径、分级色彩、Jenks 断点、无数据处理、全国与上海尺度对比及专题制图。',
    ['census-2020', 'worldpop', 'colorbrewer'],
    [
      {
        title: '人口统计数据空间化',
        keywords: ['空间化', '网格人口', '随机森林', '遥感', 'worldpop', '前沿'],
        summary:
          '人口空间化研究利用遥感、土地利用、道路和居民点等协变量，把行政单元的人口分配到规则网格。Stevens 等 2015 年的随机森林方法是代表性工作之一；网格估计仍有误差，不能当成逐栋建筑的真实人数。',
        sourceIds: ['worldpop'],
      },
      {
        title: '分级方法、可塑性面积单元问题与尺度依赖',
        keywords: ['断点', 'jenks', '尺度', 'maup', '分级', '研究'],
        summary:
          '专题制图研究关注分级数、断点方法和行政单元尺度如何改变空间格局。MAUP（可塑性面积单元问题）提醒我们：换一种边界或汇总尺度，统计关系与地图观感可能变化；全国与上海不应机械共用同一组断点。',
        sourceIds: ['colorbrewer', 'census-2020'],
      },
      {
        title: '细粒度人口估计与隐私保护',
        keywords: ['隐私', '细粒度', '人工智能', '大数据', '前沿'],
        summary:
          '大数据与机器学习可提高人口分布估计的细节，但也带来代表性偏差、验证困难和个人隐私风险。研究不仅追求更细分辨率，还需要误差报告、独立验证与合规的数据使用方式。',
        sourceIds: ['worldpop', 'census-2020'],
      },
    ],
  ),
  'sh-coffee-siting': profile(
    'sh-coffee-siting',
    SH_COFFEE_GIS_LESSON,
    '商业网点选址：候选地块属性筛选、限制区缓冲擦除、服务半径覆盖度加权评分、面积阈值与候选排序。',
    ['mcda-survey', 'colorbrewer', 'habitat-models'],
    [
      {
        title: '多准则选址与权重敏感性',
        keywords: ['选址', '权重', 'mcda', '敏感性', 'ahp', '多准则'],
        summary:
          '商业与公共服务设施选址常把交通、客流、竞争、用地与租金等因素转成空间图层，用加权叠加或多准则评价得到候选排序。权重和缓冲半径会直接改变排名，因此实际项目需要做敏感性分析并用实地调查验证，而不能只看一次运行结果。',
        sourceIds: ['mcda-survey', 'colorbrewer'],
      },
      {
        title: '服务半径与可达性建模',
        keywords: ['服务半径', '缓冲区', '可达性', '网络分析', '距离'],
        summary:
          '直线缓冲区计算简单、可复现，适合初步筛选；但它不等同于真实步行或车行可达性。更精细的研究会使用路网网络分析、步行时间或公共交通换乘时间，并考虑道路等级、过街设施与高峰拥堵。',
        sourceIds: ['mcda-survey', 'colorbrewer'],
      },
      {
        title: '选址模型的可解释性与公平性',
        keywords: ['可解释', '公平', '商业选址', '竞争', '前沿'],
        summary:
          '选址结果不仅影响经营收益，也会影响社区商业供给与空间公平。模型需要说明数据来源、指标口径、权重依据与排除规则，避免把模拟数据、历史偏差或单一目标包装成客观结论。',
        sourceIds: ['habitat-models', 'mcda-survey'],
      },
    ],
  ),
  'leshan-flood-scenario': profile(
    'leshan-flood-scenario',
    LESHAN_GIS_LESSON,
    '乐山洪水情景：DEM 与地表覆盖、河网/HAND、给定 d0 的淹没模拟、深度分级、风险区划与承灾体。',
    ['hand', 'worldcover', 'flood-exposure', 'flood-dl-review'],
    [
      {
        title: 'HAND 与地形驱动的淹没模拟',
        keywords: ['hand', '距河高差', '地形', '淹没', '研究'],
        summary:
          'HAND 研究通过距最近排水线的高差描述地形与河流的关系，常与流量频率或水位情景结合。其结果受河网提取、DEM 误差和出水口/河道位置影响；本任务给定 d0 的模拟不是经过实测率定的洪水预报。',
        sourceIds: ['hand'],
      },
      {
        title: '卫星观测、人口暴露与灾害风险',
        keywords: ['暴露', '人口', '卫星', '灾害', '风险', 'research'],
        summary:
          'Tellman 等 2021 年利用卫星洪水观测研究全球人口暴露变化，体现了实测洪水范围与人口数据结合的研究路径。风险评估还需要承灾体、脆弱性和适应能力，不能只凭淹没面积判断损失。',
        sourceIds: ['flood-exposure', 'worldcover'],
      },
      {
        title: '深度学习洪水制图与可迁移性',
        keywords: ['深度学习', '人工智能', 'geoai', '前沿', '研究'],
        summary:
          'Bentivoglio 等 2022 年的综述梳理了深度学习在洪水制图中的应用，并指出数据、跨区域迁移和验证等挑战。当前教学链没有使用深度学习；相关模型结论需要独立事件与地区数据验证，不能直接替代水动力模型或应急实测。',
        sourceIds: ['flood-dl-review', 'flood-exposure'],
      },
    ],
  ),
};

export function getCaseTeachingProfile(slug: string): CaseTeachingProfile | null {
  return CASE_TEACHING_PROFILES[slug] ?? null;
}

export function citationText(profile: CaseTeachingProfile, citation?: CaseTeachingCitation | null): string {
  if (!citation) return '';
  if (citation.kind === 'step') return profile.lesson.steps[citation.index]?.title ?? '';
  if (citation.kind === 'application') return profile.lesson.applications[citation.index] ?? '';
  if (citation.kind === 'research') {
    const topic = profile.researchTopics[citation.index];
    return topic ? `${topic.title}：${topic.summary}` : '';
  }
  return profile.lesson.cautions?.[citation.index] ?? '';
}

export function validateCitation(
  profile: CaseTeachingProfile,
  citation?: unknown,
): CaseTeachingCitation | null {
  if (!citation || typeof citation !== 'object') return null;
  const candidate = citation as { kind?: unknown; index?: unknown };
  if (!['step', 'application', 'caution', 'research'].includes(String(candidate.kind))) return null;
  const kind = candidate.kind as CaseTeachingCitation['kind'];
  const index = Number(candidate.index);
  if (!Number.isInteger(index) || index < 0) return null;
  const length =
    kind === 'step'
      ? profile.lesson.steps.length
      : kind === 'application'
        ? profile.lesson.applications.length
        : kind === 'research'
          ? profile.researchTopics.length
          : profile.lesson.cautions?.length ?? 0;
  return index < length ? { kind, index } : null;
}

export function buildCaseKnowledgeText(profile: CaseTeachingProfile): string {
  const { lesson } = profile;
  const lines: string[] = [
    `任务名称：${profile.slug}`,
    `任务范围：${profile.scope}`,
    `核心问题：${lesson.intro}`,
    '',
    '【平台操作清单】',
  ];
  lesson.steps.forEach((step, index) => {
    lines.push(`步骤 ${index + 1}：${step.title}`);
    lines.push(`操作：${step.operation}`);
    lines.push(`意义：${step.meaning}`);
  });
  lines.push('', '【生活与工作应用】');
  lesson.applications.forEach((item, index) => lines.push(`应用 ${index + 1}：${item}`));
  if (lesson.cautions?.length) {
    lines.push('', '【结论边界与常见误区】');
    lesson.cautions.forEach((item, index) => lines.push(`边界 ${index + 1}：${item}`));
  }
  lines.push('', '【人工核验的研究导读】');
  profile.researchTopics.forEach((topic) => {
    lines.push(`研究方向：${topic.title}`);
    lines.push(`导读：${topic.summary}`);
    lines.push(`资料：${topic.sourceIds.join(', ')}`);
  });
  lines.push('', '【可引用来源】');
  profile.sources.forEach((source) => {
    lines.push(
      `${source.id} | ${source.title} | ${source.publisher}${source.year ? ` (${source.year})` : ''}` +
        `${source.doi ? ` | DOI: ${source.doi}` : ''}${source.url ? ` | URL: ${source.url}` : ''}`,
    );
  });
  return lines.join('\n');
}

const STOP_BIGRAMS = new Set([
  '什么', '怎么', '怎样', '为什么', '为什', '么是', '如何', '可以', '哪些', '一下', '请解', '解释',
  '这一', '这个', '这步', '步骤', '操作', '意义', '作用', '相关', '研究', '前沿', '应用', '生活',
  '工作', '我们', '你们', '请问', '告诉', '需要', '应该', '是否', '有没有', '区别', '关系',
]);

function queryTerms(question: string): string[] {
  const normalized = question.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const terms = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i += 1) {
    const bigram = normalized.slice(i, i + 2);
    if (!STOP_BIGRAMS.has(bigram)) terms.add(bigram);
  }
  const english = question.toLowerCase().match(/[a-z][a-z0-9+-]{1,}/g) ?? [];
  english.forEach((word) => terms.add(word));
  return [...terms].filter((term) => term.length > 1);
}

function scoreText(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (lower.includes(term)) score += /^[a-z]/.test(term) ? 4 : 1;
  }
  return score;
}

/** 点击引用后直接询问“这段是什么”的固定问法：使用原文级解读，避免模型串步或扩写。 */
export function isDirectCitationExplanation(question: string, citation: CaseTeachingCitation | null): boolean {
  if (!citation) return false;
  const normalized = question.replace(/[\s，。？！、,.?!]/g, '');
  const genericByKind: Record<CaseTeachingCitation['kind'], string[]> = {
    step: ['请解释这一步的具体操作和意义', '解释这一步的具体操作和意义', '请说明这一步怎么做以及为什么', '这一步的具体操作和意义是什么'],
    application: [
      '这项应用如何对应本任务的GIS流程实际使用要注意什么',
      '这项应用如何对应本任务的GIS流程',
      '请解释这项生活工作应用',
    ],
    research: ['请展开这个研究方向并说明有哪些可核验的文献依据', '请展开这个研究方向', '这个研究方向有哪些文献依据'],
    caution: ['为什么有这个结论边界实际使用时应怎样避免误读', '为什么有这个结论边界', '这个边界应怎样避免误读'],
  };
  return genericByKind[citation.kind].some((item) => normalized === item.replace(/[\s，。？！、,.?!]/g, ''));
}

export function isResearchQuestion(question: string): boolean {
  // 避免把“研究区边界/研究范围怎么加载”误判为科研文献问题。
  return /科研|前沿|论文|文献|学术|review|research|doi|最新进展|研究(方向|进展|热点|综述|空白|趋势|问题)|相关研究|科学研究/i.test(
    question,
  );
}

/** 离线/模型故障时的确定性回答：只从本任务知识库检索，不生成新事实。 */
export function createLocalTeachingAnswer(
  slug: string,
  question: string,
  citation?: CaseTeachingCitation | null,
): { answer: string; sourceIds: string[] } {
  const profile = getCaseTeachingProfile(slug);
  if (!profile) {
    return { answer: '未找到该任务的教学资料，请返回任务列表重新进入。', sourceIds: ['task-lesson'] };
  }
  const { lesson } = profile;
  const terms = queryTerms(`${question} ${citationText(profile, citation)}`);
  const research = isResearchQuestion(question);

  if (research) {
    const ranked = profile.researchTopics
      .map((topic) => ({
        topic,
        score: scoreText(`${topic.title} ${topic.summary} ${topic.keywords.join(' ')}`, terms),
      }))
      .sort((a, b) => b.score - a.score);
    const picked = ranked[0] && ranked[0].score > 0 ? ranked[0].topic : null;
    const topics = picked ? [picked] : profile.researchTopics;
    const sourceIds = [...new Set(topics.flatMap((topic) => topic.sourceIds))];
    const body = topics
      .map((topic) => `【${topic.title}】\n${topic.summary}`)
      .join('\n\n');
    return {
      answer:
        `下面是本任务资料库中的研究导读（人工精选，非实时文献检索）：\n\n${body}\n\n` +
        '可在下方“本任务参考资料”中打开文献原文。研究方向用于拓展理解，不代表本平台已经实现相关模型，也不构成本地数据的验证结论。',
      sourceIds,
    };
  }

  if (citation?.kind === 'step') {
    const step = lesson.steps[citation.index];
    if (step) {
      return {
        answer:
          `你引用的是第 ${citation.index + 1} 步「${step.title}」。\n\n` +
          `具体操作：${step.operation}\n\n为什么这样做：${step.meaning}\n\n` +
          '操作时请同时留意任务面板中的门禁目标和“结论边界”；如果界面名称与教程略有差异，以当前版本的实际入口为准。',
        sourceIds: ['task-lesson'],
      };
    }
  }
  if (citation?.kind === 'application') {
    const application = lesson.applications[citation.index];
    if (application) {
      return {
        answer:
          `你引用的生活/工作应用是：${application}\n\n` +
          `它与本任务的连接点是：${lesson.intro}\n\n` +
          '可以把本任务中的数据准备、空间分析和结果表达，理解为这类实际工作的一套简化流程；真实项目还需要更新、更完整的数据以及现场核验。',
        sourceIds: ['task-lesson'],
      };
    }
  }
  if (citation?.kind === 'research') {
    const topic = profile.researchTopics[citation.index];
    if (topic) {
      return {
        answer:
          `你引用的研究方向是「${topic.title}」。\n\n${topic.summary}\n\n` +
          '这是人工精选的研究导读，不是实时文献检索。可在下方参考资料中查看对应论文/官方来源；研究方法并未因此自动接入本平台。',
        sourceIds: topic.sourceIds,
      };
    }
  }
  if (citation?.kind === 'caution') {
    const caution = lesson.cautions?.[citation.index];
    if (caution) {
      return {
        answer: `你引用的结论边界是：${caution}\n\n这条限制用于防止把教学结果扩大解释。请在成果说明中保留相应前提，并区分平台实际计算的结果与需要实测、审批或专业模型才能回答的内容。`,
        sourceIds: ['task-lesson'],
      };
    }
  }

  if (/应用|生活|工作|用途|就业|行业|application/i.test(question)) {
    return {
      answer: `这套流程在实际生活与工作中可以这样用：\n\n${lesson.applications
        .map((item, index) => `${index + 1}. ${item}`)
        .join('\n')}\n\n这些是方法迁移方向；具体项目仍需按行业规范补充数据、验证和审批。`,
      sourceIds: ['task-lesson'],
    };
  }

  const rankedSteps = lesson.steps
    .map((step, index) => ({
      step,
      index,
      score: scoreText(`${step.title} ${step.operation} ${step.meaning}`, terms),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const matched = rankedSteps.filter((item) => item.score > 0).slice(0, 2);
  const picked = matched.length ? matched : rankedSteps.slice(0, 1);
  const wantsMeaning = /意义|为什么|为何|作用|原理|understand/i.test(question);
  const wantsOperation = /怎么|怎样|如何|操作|步骤|在哪|按钮|do|how/i.test(question);
  const answer = picked
    .map(({ step, index }) => {
      if (wantsMeaning && !wantsOperation) {
        return `第 ${index + 1} 步「${step.title}」的意义：${step.meaning}`;
      }
      if (wantsOperation && !wantsMeaning) {
        return `第 ${index + 1} 步「${step.title}」的操作：${step.operation}`;
      }
      return `第 ${index + 1} 步「${step.title}」\n操作：${step.operation}\n意义：${step.meaning}`;
    })
    .join('\n\n');
  return {
    answer:
      `${answer}\n\n` +
      (matched.length
        ? '以上内容来自本任务操作清单。你也可以点击任意步骤旁的“引用提问”，针对该步继续追问。'
        : '我没有完全匹配到问题中的具体步骤，先给出最相关的一步；可以换成步骤标题，或点击该步骤的“引用提问”。'),
    sourceIds: ['task-lesson'],
  };
}

function normalizeDoi(value: string): string {
  let doi = value.replace(/[.,;，。；、]+$/g, '');
  // 只去掉比左括号多出的右括号（例如 Markdown 链接结尾），保留 DOI 自身的括号。
  const opens = (doi.match(/\(/g) ?? []).length;
  const closes = (doi.match(/\)/g) ?? []).length;
  if (closes > opens) doi = doi.slice(0, -(closes - opens));
  return doi.toLowerCase();
}

export function findUnsupportedIdentifiers(profile: CaseTeachingProfile, answer: string): string[] {
  const allowedDois = new Set(
    profile.sources.filter((source) => source.doi).map((source) => normalizeDoi(source.doi!)),
  );
  const found = new Set<string>();
  const doiPattern = /10\.\d{4,9}\/[^\s，。；、（）[\]{}"“”'<>]+/g;
  for (const match of answer.matchAll(doiPattern)) {
    const doi = normalizeDoi(match[0]);
    if (!allowedDois.has(doi)) found.add(doi);
  }
  const allowedUrls = new Set(
    profile.sources.filter((source) => source.url).map((source) => source.url!.replace(/\/$/, '')),
  );
  const urlPattern = /https?:\/\/[^\s，。；、（）()[\]{}"“”'<>]+/g;
  for (const match of answer.matchAll(urlPattern)) {
    const url = match[0].replace(/[.,;，。；、]+$/g, '').replace(/\/$/, '');
    if (!allowedUrls.has(url)) found.add(url);
  }
  return [...found];
}

export function listTeachingSources(profile: CaseTeachingProfile, ids?: string[]): CaseTeachingSource[] {
  if (!ids?.length) return profile.sources;
  const selected = ids
    .map((id) => profile.sources.find((source) => source.id === id))
    .filter((source): source is CaseTeachingSource => !!source);
  return selected.length ? selected : [TASK_LESSON_SOURCE];
}
