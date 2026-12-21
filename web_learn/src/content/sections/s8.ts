import type { LearnPage } from '../types.ts';
import {
  HICKORY_ACTS,
  HICKORY_ACT_MAP,
  HICKORY_QUESTIONS,
  HICKORY_ROLE_NOTE,
  HICKORY_SUBTITLE,
  HICKORY_TITLE,
} from '../hickory.ts';

const SECTION = 's8';
const SECTION_TITLE = `情景任务：${HICKORY_TITLE}`;

const questionBlock = (questionId: string) => ({ kind: 'hickory-question' as const, questionId });
const overviewBlock = { kind: 'hickory-overview' as const };

/** 用九幕元数据生成教学站正文，保证标题、旁白、目标与平台任务一致 */
export const S8_PAGES: LearnPage[] = [
  {
    id: 's8-1',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 1 屏 · 备图识区：先明确研究区',
    textbookPages: '第 1 屏',
    kind: 'scenario',
    blocks: [
      {
        kind: 'lead',
        text: `${HICKORY_ROLE_NOTE} 任务主题：${HICKORY_SUBTITLE}。`,
      },
      overviewBlock,
      {
        kind: 'note',
        title: '任务卡 1 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-prepare'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '打开站内 MiniGIS 平台，在顶部「情景」选择「山核桃种植区调查」，或在平台右侧点「按这一节准备平台」。',
          '在「数据 → 示例数据」加载【天目山调查区边界】【杭州天目山 DEM】【天目山地区土地利用类型】；也可用剧情面板里的快捷加载按钮。',
          '用底图切换器切换一次底图（例如 Landsat 与自然色卫星影像底图），观察河谷、村庄与山坡林地的位置差异。',
          '同时打开 DEM 与土地利用，比较同一山谷里河床、居民点与山坡林地的差别。',
          '点地图上的小山回答第一问；也可以直接在下方问答卡作答，MiniGIS 会同步判定完成。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['研究区边界的作用', '限定评价范围，后续 DEM、土地利用和土壤结果才有统一口径', '不设边界就开始分析'],
          ['三份基础数据各做什么', '边界=范围，DEM=地形，土地利用=后续掩膜；底图只帮助核对位置', '把底图当成评价数据'],
          ['地形与土地利用是否一致', '河谷、村庄与山坡林地的高程和地类明显不同，环境存在空间差异', '认为“都是山地”所以差不多'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-prepare'].intro,
      },
      questionBlock('hickory-prepare'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中三项基础数据加载完成并切换过一次底图；小山第一问答对后，本页问答卡会显示「已完成」。',
      },
    ],
  },
  {
    id: 's8-2',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 2 屏 · 生境密码 · 高程',
    textbookPages: '第 2 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-elevation'].narration },
      {
        kind: 'note',
        title: '任务卡 2 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-elevation'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '打开 DEM 面板，把渲染方式切到分层设色，观察颜色与高程的对应关系。',
          '在地图上长按（电脑按住右键）查询至少 2 个点的高程：最高处与河谷最低处，各记一个数值。',
          '比较亮色区与深色区的高程数值，确认颜色不是凭印象判断。',
          '回答小山「海拔高就一定不适宜吗」与感叹号追问「高程颜色判读」；可在平台或下方问答卡完成。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['分层设色怎么读', '越亮越白通常代表海拔越高，颜色越深代表海拔越低；要以图例与读取数值为准', '只凭颜色深浅猜高低'],
          ['海拔如何影响生长', '海拔通过气温、降水等间接影响生长，最终要结合其他指标和评价规则判断', '认为海拔越高一定越不适宜，或越高越适宜'],
          ['单一指标的解释边界', '任何单一指标都只说明一部分问题，不能单独决定适宜性', '用海拔一个指标下结论'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-elevation'].intro,
      },
      questionBlock('hickory-elevation'),
      questionBlock('dem-q1'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中完成至少 2 个点的高程查询，并答对「高程」阶段提问与「高程颜色判读」追问。',
      },
    ],
  },
  {
    id: 's8-3',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 3 屏 · 生境密码 · 坡度',
    textbookPages: '第 3 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-slope'].narration },
      {
        kind: 'note',
        title: '任务卡 3 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-slope'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '打开【坡度坡向分析】面板，基于天目山 DEM 执行坡度计算。',
          '查看坡度结果图层，比较陡坡与缓坡的分布，注意陡坡在水土流失、土层变薄、水分保持和机械运输方面的限制。',
          '回答小山「陡坡有哪些限制」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['坡度影响什么', '影响水土流失、土层厚度、水分保持与机械/运输作业条件', '以为坡度只影响人走上去'],
          ['坡度是限制条件还是决定条件', '坡度是限制条件，不是决定条件；不能仅凭坡度判断土壤肥力或山核桃实际长势', '坡度越大越适宜/越不适宜'],
          ['光照由谁决定', '光照主要跟坡向有关，坡度影响的是水土和作业条件', '把坡度和光照混为一谈'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-slope'].intro,
      },
      questionBlock('hickory-slope'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中完成坡度计算，并答对「坡度 · 陡坡的限制条件」提问。',
      },
    ],
  },
  {
    id: 's8-4',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 4 屏 · 生境密码 · 坡向',
    textbookPages: '第 4 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-aspect'].narration },
      {
        kind: 'note',
        title: '任务卡 4 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-aspect'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '在【坡度坡向分析】面板执行坡向计算。',
          '查看坡向图与图例，确认各颜色对应的朝向；挑两个朝向相反的区域对比阳坡与阴坡。',
          '回答小山「阴坡一定比阳坡好吗」与感叹号追问「坡向 · 阳坡与阴坡的水热差别」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['阳坡与阴坡的水热差别', '阳坡日照更多、更干更热；阴坡日照少、更凉更湿', '以为两者温湿度差不多'],
          ['坡向能否单独决定适宜性', '坡向只改变水热组合的一个方面，还要综合海拔、坡度、实际水分和气候条件', '认为阴坡一定比阳坡好，或阳坡一定好'],
          ['山核桃的敏感点', '山核桃对高温干旱较为敏感，阳坡光照强、蒸发大，未必更合适', '只按“向阳=光照足=更好”判断'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-aspect'].intro,
      },
      questionBlock('hickory-aspect'),
      questionBlock('aspect-q1'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中完成坡向计算，并答对「坡向」阶段提问与「阳坡与阴坡的水热差别」追问。',
      },
    ],
  },
  {
    id: 's8-5',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 5 屏 · 生境密码 · 气候',
    textbookPages: '第 5 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-climate'].narration },
      {
        kind: 'note',
        title: '任务卡 5 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-climate'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '打开【植物生态分析】面板，选择天目山 DEM 并生成评价因子（C1~C4 气候因子即时生成）。',
          '查看因子表中 C1~C4 的单位、来源与时间尺度；注意气温、降水由浙江本地气候回归模型结合 DEM 高程推算，不是实测站点插值。',
          '回答小山「多年平均降水与一次强降雨能否混用」与感叹号追问「气候因子来源与时间尺度」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['气候因子从哪来', '由浙江本地气候回归模型结合 DEM 高程推算，不是每个像元都有气象站实测值', '把推算结果当成实测站点数据'],
          ['时间尺度为什么重要', '多年平均气候态与单次强降雨事件用途不同，不能混用；缺数据时也不能虚构评价结果', '名字都叫“降水”就直接混用'],
          ['数据来源要核对什么', '单位、来源、时间尺度都要核对，来源决定结论能不能站住', '只看数值能用就行'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-climate'].intro,
      },
      questionBlock('hickory-climate'),
      questionBlock('climate-q1'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中生成含 C1~C4 的评价因子，并答对「气候」阶段提问与「气候因子来源与时间尺度」追问。',
      },
    ],
  },
  {
    id: 's8-6',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 6 屏 · 生境密码 · 评价规则',
    textbookPages: '第 6 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-rules'].narration },
      {
        kind: 'note',
        title: '任务卡 6 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-rules'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '在【植物生态分析】面板点开「评价指标依据表」。',
          '浏览 9 项指标的分级阈值、单位与来源，重点核对 C1 年平均气温的适宜区间。',
          '回答小山「C1 年平均气温的适宜区间」与感叹号追问「分级阈值能否随手改动」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['C1 年平均气温的适宜区间', '按评价指标依据表：14~16 ℃', '凭印象填 10~12 ℃ 或 18~20 ℃'],
          ['分级阈值能否随手改', '不能凭经验随手改动；应按依据表执行，改动会改变结果的可比性', '觉得不合适就随手改阈值'],
          ['为什么规则要统一', '阈值直接决定每个像元落到哪一级，规则统一结果才可比、可复核', '把阈值当成装饰'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-rules'].intro,
      },
      questionBlock('hickory-rules'),
      questionBlock('rules-q1'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中打开评价指标依据表，并答对「评价规则」阶段提问与「分级阈值能否随手改动」追问。',
      },
    ],
  },
  {
    id: 's8-7',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 7 屏 · 土壤密码',
    textbookPages: '第 7 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-soil'].narration },
      {
        kind: 'note',
        title: '任务卡 7 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-soil'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '在示例数据加载【天目山模拟土壤类型】与【天目山模拟土壤质地】（可另加载真实土壤类型作对照）。',
          '查看土壤类型与质地的类别编码，理解它们以 C8、C9 的形式进入评价，需要按类别映射成分值。',
          '回答小山「土壤如何影响适宜性」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['土壤影响什么', '通过养分供给、排水与根系条件影响生长', '认为土壤对山核桃没有影响'],
          ['类别变量怎么参与评价', '土壤是类别变量，要按类别映射成分值，不能只看颜色深浅', '越黑越肥，黑色土肯定最好'],
          ['质地怎么看', '透气是好事，但石砾太多存不住水肥，要看质地类别的整体表现', '碎石越多越透气所以越好'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-soil'].intro,
      },
      questionBlock('hickory-soil'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中加载模拟土壤类型与质地两份数据，并答对「土壤 · 如何影响适宜性」提问。',
      },
    ],
  },
  {
    id: 's8-8',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 8 屏 · 综合区划',
    textbookPages: '第 8 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-zoning'].narration },
      {
        kind: 'note',
        title: '任务卡 8 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-zoning'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '在【植物生态分析】面板确认 9 项指标及权重。',
          '运行加权叠加得到综合得分，再按自然断点分成三级，查看区划结果图层。',
          '回答小山「综合得分与三级区划怎么读」。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['综合得分怎么来的', '由气候、地形、土壤等多项指标分级后加权叠加得到', '把颜色当成随意配图'],
          ['高分等于一定能种吗', '高分代表综合条件更优，但仍要结合地块实际和土地利用掩膜校验', '认为得分最高的一定能种、绿色区域可直接种'],
          ['三级区划怎么读', '按自然断点的相对等级，描述“哪里条件更好”，不是产量或收益预测', '把区划等级当成实际产量'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-zoning'].intro,
      },
      questionBlock('hickory-zoning'),
      {
        kind: 'note',
        title: '本屏完成标志',
        text: '平台中运行加权叠加与三级区划，并答对「综合区划 · 得分与三级区划怎么读」提问。',
      },
    ],
  },
  {
    id: 's8-9',
    sectionId: SECTION,
    sectionTitle: SECTION_TITLE,
    title: '第 9 屏 · 掩膜校验与成果提交',
    textbookPages: '第 9 屏',
    kind: 'scenario',
    blocks: [
      { kind: 'lead', text: HICKORY_ACT_MAP['hickory-finale'].narration },
      {
        kind: 'note',
        title: '任务卡 9 · 本屏目标',
        text: HICKORY_ACT_MAP['hickory-finale'].goals.join('；'),
      },
      {
        kind: 'list',
        ordered: true,
        items: [
          '在【植物生态分析】里把土地利用选作掩膜，剔除水体、湿地与人造地表（不可种植地类）。',
          '把「综合得分」与「三级区划」加入地图，或导出专题图作为成果。',
          '结合土地利用配色辨认：粉红=人造地表（村庄与公路），深蓝=水体（水库河塘），青色=湿地。',
          '按「用了哪些指标 → 怎么加权分级 → 剔除了哪些地类」整理依据链，回答小山关于土地利用的两问与最后的依据链提问。',
          '走完九幕后，MiniGIS 会生成「小山问答 / 任务完成度 / 行为与规则」三段评分，本页会同步显示平台完成幕数与成绩。',
        ],
      },
      {
        kind: 'table',
        head: ['要判断的问题', '正确理解', '常见错误'],
        rows: [
          ['粉红、深蓝、青色分别是什么', '粉红=人造地表（村庄与公路），深蓝=水体（水库河塘），青色=湿地', '把粉红当裸地、深蓝当草地'],
          ['这些地类要不要剔除', '要剔除：水体无法种植，湿地易积水且生态敏感，人造地表已被占用', '只剔水体，保留湿地或人造地表'],
          ['评价依据链怎么表述', '气候、地形、土壤逐项分级加权 → 土地利用掩膜剔除水体/湿地/人造地表 → 按自然断点分级', '只说“综合得分高”或“面积最大”'],
        ],
      },
      {
        kind: 'dialogue',
        speaker: '小山',
        role: '天目山实习基地 · GIS 技术员',
        lines: HICKORY_QUESTIONS['hickory-finale'].intro,
      },
      questionBlock('landuse-q1'),
      questionBlock('landuse-q2'),
      questionBlock('hickory-finale'),
      overviewBlock,
      {
        kind: 'note',
        title: '本屏完成标志',
        text: `平台九幕全部完成并生成评分；教学站会显示 ${HICKORY_ACTS.length} 幕完成情况与全部 15 个小山问答的完成记录。`,
      },
    ],
  },
];
