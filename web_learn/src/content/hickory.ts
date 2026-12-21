/**
 * 山核桃情景任务 · 教学站侧题库与九幕元数据
 *
 * 内容与 MiniGIS 平台 src/caseStudy/hickoryCase.ts、src/npc/techXiaoshan.ts 保持一致：
 * 同一个问题 id、同一组选项与判定、同一段反馈，保证教学站作答与平台判定互通。
 * 教学站不引用平台源码，只通过 iframe 消息同步作答记录与任务进度。
 */

export type HickoryVerdict = 'best' | 'partial' | 'wrong';

export interface HickoryOptionDef {
  id: string;
  text: string;
  verdict: HickoryVerdict;
  reply: string;
}

export interface HickoryQuestionDef {
  id: string;
  kind: 'act' | 'step';
  /** 所属幕 id */
  actId: string;
  /** 感叹号提问系列（对应平台侧的颜色分组） */
  series?: string;
  /** 简短进度标签 */
  label: string;
  intro: string[];
  question: string;
  options: HickoryOptionDef[];
  hint: string;
  praise: string;
  tipAfter?: string;
}

export interface HickoryActMeta {
  id: string;
  order: number;
  title: string;
  narration: string;
  tip: string;
  goals: string[];
  praise: string;
  /** 本屏展示的问题（幕题 + 相关感叹号题） */
  questionIds: string[];
}

export const HICKORY_SLUG = 'tianmu-hickory';
export const HICKORY_TITLE = '山核桃种植区调查';
export const HICKORY_SUBTITLE = '和小山一起，把能种的地找出来';
export const HICKORY_ROLE_NOTE =
  '学校把你派到临安天目山实习基地，跟 GIS 技术员小山对接。小山会一步步带你走完「明确研究区 → 地形与气候判读 → 土壤补充 → 综合区划 → 掩膜校验」的完整空间分析流程，最后交出一份说得清依据的山核桃宜林地成果。';

export const HICKORY_QUESTIONS: Record<string, HickoryQuestionDef> = {
  'hickory-prepare': {
    id: 'hickory-prepare',
    kind: 'act',
    actId: 'hickory-prepare',
    label: '备图识区 · 地形与土地利用是否一致',
    intro: [
      '我们的基础资料已经准备好了。但地图数据之间只有建立正确的空间联系，才能为后面的适宜性评价提供可靠依据。',
      '请先明确研究区域，加载基础数据：调查区边界、天目山 DEM 和土地利用。',
    ],
    question: '从地图上看，这片山地的地形和土地利用是否完全一致？不同区域可能存在哪些环境差异？',
    options: [
      {
        id: 'a',
        text: '不完全一致：河谷、村庄与山坡林地的高程和地类明显不同，环境存在空间差异',
        verdict: 'best',
        reply:
          '对。同一条山谷里，河床、居民点和山坡林地的条件差别很大——这正是后面要逐项拆开分析的原因。',
      },
      {
        id: 'b',
        text: '看起来差不多，都是山地',
        verdict: 'partial',
        reply:
          '再叠一次图看：把 DEM 和土地利用同时打开，河谷和居民点那一带的地类与高程明显不一样。',
      },
      {
        id: 'c',
        text: '完全一致，没有差别',
        verdict: 'wrong',
        reply: '先对比河网与居民点的位置，再看高程配色，你会发现差异其实很大。',
      },
      {
        id: 'd',
        text: '差异只跟天气有关，跟地形地类无关',
        verdict: 'wrong',
        reply: '天气是外部条件，地形和地类本身就是空间差异的来源。先把两套数据叠加看清楚。',
      },
    ],
    hint: '把 DEM 与土地利用同时打开，盯着河谷、村庄和山坡三处对比。',
    praise: '好。研究区已经框定，基础数据也到位了——这就是后面所有分析的底图。',
  },
  'hickory-elevation': {
    id: 'hickory-elevation',
    kind: 'act',
    actId: 'hickory-elevation',
    label: '高程 · 海拔高就一定不适宜吗',
    intro: [
      '先看高程。把 DEM 换成分层设色，先按颜色建立一个整体印象。',
      '再在地图上长按（电脑按住右键），读几个点的高程：最高处、河谷最低处，还有你打算分析的坡面。',
    ],
    question: '海拔较高的地方，就一定不适合山核桃生长吗？',
    options: [
      {
        id: 'a',
        text: '不一定：海拔通过气温、降水等间接影响生长，最终要结合其他指标和评价规则判断',
        verdict: 'best',
        reply: '很好。自然地理环境具有综合性，任何单一指标都有其解释范围。',
      },
      {
        id: 'b',
        text: '海拔越高一定越不适宜',
        verdict: 'partial',
        reply:
          '这个判断有些绝对。海拔可能通过气温等因素影响生长，但最终适宜程度还需要结合研究区条件及既定评价规则。',
      },
      {
        id: 'c',
        text: '海拔和山核桃生长没有关系',
        verdict: 'wrong',
        reply: '也不能说无关。海拔会改变气温和降水，只是它不是唯一的决定因素。',
      },
      {
        id: 'd',
        text: '海拔越高越适宜，山顶通风好',
        verdict: 'wrong',
        reply: '山地高处风大土薄、热量不足，不能一概说越高越好。要把海拔放进整条依据链里。',
      },
    ],
    hint: '想一想：同一海拔上，坡向和土壤不同的两块地，长势会一样吗？',
    praise: '很好。自然地理环境具有综合性，任何单一指标都有其解释范围。',
  },
  'hickory-slope': {
    id: 'hickory-slope',
    kind: 'act',
    actId: 'hickory-slope',
    label: '坡度 · 陡坡的限制条件',
    intro: [
      '高程只是第一层。坡度决定水怎么走、土留不留得住。',
      '打开【坡度坡向分析】，先做坡度计算。',
    ],
    question: '坡度较大的地区，可能面临哪些生长环境或经营方面的限制？',
    options: [
      {
        id: 'a',
        text: '水土流失、土层变薄、水分保持差，机械与运输作业也受限',
        verdict: 'best',
        reply:
          '对。坡度可能通过土层、水分和地表稳定性等因素产生间接影响，但不能仅凭坡度判断土壤肥力或山核桃实际长势。',
      },
      {
        id: 'b',
        text: '主要就是人不好走上去',
        verdict: 'partial',
        reply:
          '通行确实受影响，但更关键的是水土过程：雨一大，陡坡上的土和水都留不住。再往这层想。',
      },
      {
        id: 'c',
        text: '坡度越大光照越足，所以越适宜',
        verdict: 'wrong',
        reply: '光照主要跟坡向有关，坡度影响的是水土和作业条件，不是越多越好。',
      },
      {
        id: 'd',
        text: '坡度只影响景观，不影响生长',
        verdict: 'wrong',
        reply: '坡度会直接影响土层厚度和水分条件，是实打实的生长限制因素。',
      },
    ],
    hint: '想一想大雨之后，陡坡和缓坡上的土分别去哪儿了。',
    praise: '对。坡度是限制条件，不是决定条件。',
  },
  'hickory-aspect': {
    id: 'hickory-aspect',
    kind: 'act',
    actId: 'hickory-aspect',
    label: '坡向 · 阴坡一定比阳坡好吗',
    intro: [
      '接着做坡向计算。坡向改变的是水热组合：阳坡更晒更干，阴坡更凉更湿。',
      '算完之后，挑两个朝向相反的区域对比一下。',
    ],
    question: '山核桃对高温干旱较为敏感。那么，是否所有阴坡都一定比阳坡更适合生长？',
    options: [
      {
        id: 'a',
        text: '不一定，还要综合海拔、坡度、实际水分和气候条件判断',
        verdict: 'best',
        reply:
          '对。坡向只改变水热组合的一个方面，不能把坡向和生长适宜性简单等同，还得把海拔、坡度、水分和气候一起看。',
      },
      {
        id: 'b',
        text: '阴坡一定更好，更湿润也凉快',
        verdict: 'partial',
        reply:
          '方向不能说死。阴坡更湿润，但如果海拔偏低、排水不畅，同样可能不适合；要放进整条依据链里看。',
      },
      {
        id: 'c',
        text: '阳坡一定更好，光照足',
        verdict: 'wrong',
        reply: '山核桃开花期怕高温干旱，阳坡光照强、蒸发大，未必更合适。',
      },
      {
        id: 'd',
        text: '坡向对生长没有影响',
        verdict: 'wrong',
        reply: '坡向改变日照和水分条件，影响是实实在在的，只是不能单独决定适宜性。',
      },
    ],
    hint: '把坡向和海拔、坡度、水分放在一起想，别只盯着朝向。',
    praise: '好。把坡向和适宜性简单等同，是最常见的误判之一。',
  },
  'hickory-climate': {
    id: 'hickory-climate',
    kind: 'act',
    actId: 'hickory-climate',
    label: '气候 · 多年平均与单次强降雨能否混用',
    intro: [
      '地形之外，气候是另一组关键变量。天目山的气温、降水不是实测站点插值，而是用浙江本地气候回归模型结合 DEM 高程推算出来的。',
      '在【植物生态分析】里生成因子，C1~C4 就是即时算出来的气候因子。',
    ],
    question: '多年平均降水量和一次强降雨，能否直接作为同一种评价指标？',
    options: [
      {
        id: 'a',
        text: '不能：时间尺度不同、用途不同，不能混用；缺数据时也不能虚构评价结果',
        verdict: 'best',
        reply:
          '对。不同时间尺度的数据用途不同，不能随意混用；只展示我们实际具备的指标。',
      },
      {
        id: 'b',
        text: '都是降水，可以直接混用',
        verdict: 'partial',
        reply:
          '名字里都有“降水”，但一个是多年平均气候态，一个是单次事件，代表的时间尺度完全不同。',
      },
      {
        id: 'c',
        text: '强降雨更能代表当地气候',
        verdict: 'wrong',
        reply: '一次强降雨是极端事件，不能代表多年的气候平均水平。评价要用同一时间尺度的数据。',
      },
      {
        id: 'd',
        text: '只要有降水数据就行，尺度不重要',
        verdict: 'wrong',
        reply: '尺度决定这个数据能回答什么问题，混用会让结论站不住。',
      },
    ],
    hint: '看面板里 C2 年降水量标注的时间范围：是「多年平均」还是「某一次事件」？',
    praise: '对。数据从哪来、覆盖多长时间，决定它能回答什么问题。',
  },
  'hickory-rules': {
    id: 'hickory-rules',
    kind: 'act',
    actId: 'hickory-rules',
    label: '评价规则 · C1 年平均气温适宜区间',
    intro: [
      '很好。我们已经掌握了建立初步适宜性评价的必要资料。',
      '在【植物生态分析】里点开「评价指标依据表」，先看清每一项的分级阈值、单位和来源。',
    ],
    question: '按评价指标依据表，C1 年平均气温的最适区间是哪一段？',
    options: [
      {
        id: 'a',
        text: '14~16 ℃',
        verdict: 'best',
        reply: '对。阈值写在依据表里，评价时就按这一段判级。',
      },
      {
        id: 'b',
        text: '10~12 ℃',
        verdict: 'partial',
        reply: '偏低了。再核对一次依据表里 C1 的区间。',
      },
      {
        id: 'c',
        text: '18~20 ℃',
        verdict: 'wrong',
        reply: '偏高了。天目山多年平均气温达不到这个区间，按表里的阈值来。',
      },
      {
        id: 'd',
        text: '越高越好，不需要区间',
        verdict: 'wrong',
        reply: '适宜性评价用的是区间阈值，不是单调关系，否则会得出「越热越好」的错误结论。',
      },
    ],
    hint: '打开「评价指标依据表」，看 C1 那一行的适宜区间。',
    praise: '记住这个区间。不过，你有没有发现，目前的分析还存在一个重要的信息缺口？',
  },
  'hickory-soil': {
    id: 'hickory-soil',
    kind: 'act',
    actId: 'hickory-soil',
    label: '土壤 · 如何影响适宜性',
    intro: [
      '地形和气候之外，还有一层藏在脚下的信息：土壤。',
      '加载【天目山模拟土壤类型】与【天目山模拟土壤质地】，它们会以 C8、C9 的形式进入评价。',
    ],
    question: '土壤类型与质地，会怎样影响山核桃的适宜性？',
    options: [
      {
        id: 'a',
        text: '通过养分供给、排水与根系条件影响生长，需按类别映射成分值后参与评价',
        verdict: 'best',
        reply: '对。土壤是类别变量，要按类别映射成分值，不能只看颜色深浅。',
      },
      {
        id: 'b',
        text: '越黑越肥，黑色土肯定最好',
        verdict: 'partial',
        reply: '肥力只是其中一面，排水和根系条件同样关键。类别不同的土，要按依据表分别映射。',
      },
      {
        id: 'c',
        text: '土壤对山核桃没有影响',
        verdict: 'wrong',
        reply: '土壤直接决定养分、水分和扎根条件，影响很大。',
      },
      {
        id: 'd',
        text: '碎石越多越透气，所以越好',
        verdict: 'wrong',
        reply: '透气是好事，但石砾太多存不住水肥，得看质地类别的整体表现。',
      },
    ],
    hint: '想一想：同样下雨，黏土和壤土哪个更容易积水？',
    praise: '对。土壤要按类别映射，不能只看颜色。',
  },
  'hickory-zoning': {
    id: 'hickory-zoning',
    kind: 'act',
    actId: 'hickory-zoning',
    label: '综合区划 · 得分与三级区划怎么读',
    intro: [
      '现在九项指标都齐了。做加权叠加，再按自然断点分成三级。',
      '得分高，代表综合条件更好——但先别急着下结论。',
    ],
    question: '加权叠加得到的综合得分和三级区划，应该怎么读？',
    options: [
      {
        id: 'a',
        text: '它是多指标综合的结果，高分代表条件更优，但仍要结合地块实际和掩膜校验',
        verdict: 'best',
        reply: '对。区划告诉你「哪里条件更好」，不等于「哪里一定能种」。',
      },
      {
        id: 'b',
        text: '绿色区域就可以直接种',
        verdict: 'partial',
        reply: '绿色是条件更优，但水里、湿地里和人造地表上显然不能种，还得做掩膜校验。',
      },
      {
        id: 'c',
        text: '颜色只是配图，没有实际含义',
        verdict: 'wrong',
        reply: '区划颜色来自综合得分的自然断点分级，是有数值依据的。',
      },
      {
        id: 'd',
        text: '得分最高的一定能种',
        verdict: 'wrong',
        reply: '得分高只说明指标条件好，不代表地类可用、地块可达。',
      },
    ],
    hint: '区划描述的是「条件」，而「能不能种」还要看地类是否可用。',
    praise: '区划告诉你「哪里条件更好」，不等于「哪里一定能种」。',
  },
  'hickory-finale': {
    id: 'hickory-finale',
    kind: 'act',
    actId: 'hickory-finale',
    label: '成果提交 · 评价依据链',
    intro: [
      '最后一步：把不能种的地方剔掉，再交付成果。',
      '用土地利用做掩膜，剔除水体、湿地和人造地表，然后说出你的依据链。',
    ],
    question: '请说出你的评价依据链：凭什么判定这几片最适宜？',
    options: [
      {
        id: 'a',
        text: '气候、地形、土壤逐项分级加权，再用土地利用掩膜剔除水体、湿地与人造地表，最后按自然断点分级',
        verdict: 'best',
        reply:
          '完整。条件说得清、不能种的地方也剔干净了——这张图可以交付给村里讨论。',
      },
      {
        id: 'b',
        text: '因为综合得分高，所以最适宜',
        verdict: 'partial',
        reply: '这只是结论的一半。还要说清分数由哪些指标加权而来，以及掩膜剔除了什么。',
      },
      {
        id: 'c',
        text: '颜色好看，图面舒服',
        verdict: 'wrong',
        reply: '图面效果不是依据。要说清指标、权重、分级和掩膜各起了什么作用。',
      },
      {
        id: 'd',
        text: '面积最大的一片就是最适宜的',
        verdict: 'wrong',
        reply: '面积大小和适宜性没有因果关系，关键看综合条件与地类是否可用。',
      },
    ],
    hint: '按顺序说：用了哪些指标 → 怎么加权分级 → 剔除了哪些地类。',
    praise: '好。有依据链，这张图才经得起追问。',
  },
  'dem-q1': {
    id: 'dem-q1',
    kind: 'step',
    actId: 'hickory-elevation',
    series: 'terrain',
    label: '高程颜色判读',
    intro: [
      '分层设色高程图出来了。颜色不是随便配的，它对应实际的高程数值。',
      '你看这块接近白色的区域，还有东南边那片深色的河谷。',
    ],
    question: '这张图上，越亮、越白的区域代表什么？',
    options: [
      {
        id: 'a',
        text: '越亮越白代表海拔越高，颜色越深代表海拔越低',
        verdict: 'best',
        reply: '对。亮高暗低，这是分层设色最直接的读法。',
      },
      {
        id: 'b',
        text: '白色是云和水汽，跟高程无关',
        verdict: 'partial',
        reply: '云不会按地形这么整齐地分布。再看图例的数值范围，白色对应的是高值端。',
      },
      {
        id: 'c',
        text: '颜色是随机配的，跟高低没关系',
        verdict: 'wrong',
        reply: '分层设色的配色按高程数值映射，不是随机的。',
      },
      {
        id: 'd',
        text: '越深代表越高，白色是最低处',
        verdict: 'wrong',
        reply: '反了。看读取的高程数值就能验证：白色区域读出来更高。',
      },
    ],
    hint: '在地图上长按（电脑右键）读两个点的高程，一个在白色区，一个在深色区。',
    praise: '对。会读颜色，这张图就活了一半。',
    tipAfter: '再到地图上长按（电脑右键），读几个点的高程：最高处、河谷最低处，各记一个数值。',
  },
  'aspect-q1': {
    id: 'aspect-q1',
    kind: 'step',
    actId: 'hickory-aspect',
    series: 'terrain',
    label: '坡向 · 阳坡与阴坡的水热差别',
    intro: [
      '坡向图出来了，每块颜色对应一个朝向。',
      '山核桃开花期怕高温干旱，但也不能只看朝向。',
    ],
    question: '在坡向图上，同一片山坡的阳坡和阴坡，水热条件有什么差别？',
    options: [
      {
        id: 'a',
        text: '阳坡日照更多、更干更热；阴坡日照少、更凉更湿',
        verdict: 'best',
        reply: '对。坡向改变的是水热组合，而不是单一因素。',
      },
      {
        id: 'b',
        text: '两者温度和湿度差不多',
        verdict: 'partial',
        reply: '朝向不同，接受到的太阳辐射差别很大，水热条件也随之不同。',
      },
      {
        id: 'c',
        text: '阴坡日照更强',
        verdict: 'wrong',
        reply: '阴坡背向太阳，日照时间明显更短。',
      },
      {
        id: 'd',
        text: '坡向只影响地图配色',
        verdict: 'wrong',
        reply: '坡向影响日照与蒸发，进而影响土壤水分和小气候。',
      },
    ],
    hint: '看图例，确认哪种颜色对应北、东、南、西。',
    praise: '对。坡向改变的是水热组合。',
  },
  'climate-q1': {
    id: 'climate-q1',
    kind: 'step',
    actId: 'hickory-climate',
    series: 'climate',
    label: '气候因子来源与时间尺度',
    intro: [
      'C1~C4 已经生成好了，它们不是实测站点的插值。',
      '面板里标了单位、来源和时间尺度，可以逐项核对。',
    ],
    question: '气候因子表里标注的数据来源与时间尺度，应该怎么理解？',
    options: [
      {
        id: 'a',
        text: '由浙江本地气候回归模型结合 DEM 高程推算，代表多年平均气候态，不是某一次天气事件',
        verdict: 'best',
        reply: '对。数据从哪来、覆盖多长时间，决定它能回答什么问题。',
      },
      {
        id: 'b',
        text: '就是最近一次降雨的实测值',
        verdict: 'partial',
        reply: '不是。它是多年平均气候态的推算结果，跟单次天气事件不是一回事。',
      },
      {
        id: 'c',
        text: '来源不重要，数值能用就行',
        verdict: 'wrong',
        reply: '来源和尺度决定结论能不能站住，这恰恰是评价的一部分。',
      },
      {
        id: 'd',
        text: '反正是推算的，可以随便改',
        verdict: 'wrong',
        reply: '推算模型有明确系数与假设，不能随手改动；改了结果就不可复核。',
      },
    ],
    hint: '看面板里 C1、C2 标注的单位与时间范围说明。',
    praise: '对。数据从哪来、覆盖多长时间，决定它能回答什么问题。',
    tipAfter: '把 C1~C4 各保存为图层，对比气温和降水的空间分布。',
  },
  'rules-q1': {
    id: 'rules-q1',
    kind: 'step',
    actId: 'hickory-rules',
    series: 'rules',
    label: '分级阈值能否随手改动',
    intro: [
      '指标依据表你已经打开了。',
      '每一项的分级阈值、单位和依据都在表里。',
    ],
    question: '评价指标的分级阈值，能不能凭经验随手改动？',
    options: [
      {
        id: 'a',
        text: '不能：应按依据表的阈值执行，改动会改变结果的可比性',
        verdict: 'best',
        reply: '对。规则统一，结果才可比、可复核。',
      },
      {
        id: 'b',
        text: '觉得不合适时可以随手改',
        verdict: 'partial',
        reply: '要改也得有依据并说明理由，否则前后两次评价没法比较。',
      },
      {
        id: 'c',
        text: '阈值只是装饰，不影响结果',
        verdict: 'wrong',
        reply: '阈值直接决定每个像元落到哪一级，影响很大。',
      },
      {
        id: 'd',
        text: '谁改都行，反正结果差不多',
        verdict: 'wrong',
        reply: '阈值变动会成片改变分级结果，差别并不小。',
      },
    ],
    hint: '对照依据表里 C3 年日照的适宜区间，想想它改变后分级会怎么变。',
    praise: '对。规则统一，结果才可比、可复核。',
  },
  'landuse-q1': {
    id: 'landuse-q1',
    kind: 'step',
    actId: 'hickory-finale',
    series: 'landuse',
    label: '土地利用配色分类',
    intro: [
      '这张土地利用图上有几块颜色你应该眼熟。',
      '粉红的、深蓝的、青色的，各是什么地？',
    ],
    question: '粉红、深蓝、青色分别对应哪类用地？',
    options: [
      {
        id: 'a',
        text: '粉红是人造地表（村庄与公路），深蓝是水体（水库河塘），青色是湿地',
        verdict: 'best',
        reply: '对。这三类都不适合栽树，后面要一起剔掉。',
      },
      {
        id: 'b',
        text: '深蓝是水没错，粉红我拿不准',
        verdict: 'partial',
        reply: '粉红那一片沿着公路和村子分布，是人造地表。可以点开属性表核对地类名。',
      },
      {
        id: 'c',
        text: '粉红是裸地，深蓝是草地',
        verdict: 'wrong',
        reply: '对照图例：深蓝是水体，粉红是人造地表，青色才是湿地。',
      },
      {
        id: 'd',
        text: '颜色只是装饰，没有含义',
        verdict: 'wrong',
        reply: '土地利用的配色按地类编码映射，每一色对应一个类别。',
      },
    ],
    hint: '点开图层的属性表，看每一类的名称与像元数。',
    praise: '对。这三类都不能用来种山核桃。',
  },
  'landuse-q2': {
    id: 'landuse-q2',
    kind: 'step',
    actId: 'hickory-finale',
    series: 'landuse',
    label: '不可种植地类判定与剔除',
    intro: [
      '既然认出来了，就得处理。',
      '水体、湿地、人造地表都不适合栽树。',
    ],
    question: '这些地类要不要从宜林地结果里剔除？为什么？',
    options: [
      {
        id: 'a',
        text: '要剔除：水体无法种植，湿地易积水且生态敏感，人造地表已被占用',
        verdict: 'best',
        reply: '对。先划掉不能种的，剩下的才是真宜林地。',
      },
      {
        id: 'b',
        text: '湿地可以保留，反正也是绿的',
        verdict: 'partial',
        reply: '湿地的绿色来自地类配色，不是评价得分。它长期积水，不适合栽树，还要考虑生态保护。',
      },
      {
        id: 'c',
        text: '都不用剔，图上颜色好看就行',
        verdict: 'wrong',
        reply: '不剔除会把水库、村道也算成宜林地，成果就不能用了。',
      },
      {
        id: 'd',
        text: '只剔水体，其他都保留',
        verdict: 'wrong',
        reply: '湿地和人造地表同样不可用，需要一并剔除。',
      },
    ],
    hint: '在【植物生态分析】里把土地利用选作掩膜，看看哪些地类被剔除。',
    praise: '对。先划掉不能种的，剩下的才是真宜林地。',
  },
};

/** 按九幕与分屏顺序排列的 15 个问题 */
export const HICKORY_QUESTION_ORDER: string[] = [
  'hickory-prepare',
  'hickory-elevation',
  'dem-q1',
  'hickory-slope',
  'hickory-aspect',
  'aspect-q1',
  'hickory-climate',
  'climate-q1',
  'hickory-rules',
  'rules-q1',
  'hickory-soil',
  'hickory-zoning',
  'landuse-q1',
  'landuse-q2',
  'hickory-finale',
];

export const HICKORY_ACTS: HickoryActMeta[] = [
  {
    id: 'hickory-prepare',
    order: 1,
    title: '第一幕 · 备图识区',
    narration:
      '小山把资料摊在桌上：「我们的基础资料已经准备好了。但地图数据之间只有建立正确的空间联系，才能为后面的适宜性评价提供可靠依据。」「请先明确研究区域，加载基础数据。」',
    tip: '用右侧「示例数据」依次加载【天目山调查区边界】【杭州天目山 DEM】【天目山地区土地利用类型】，并用底图切换器切换一次底图观察差异；然后点地图上的小山，回答他第一问。',
    goals: [
      '加载调查区边界',
      '加载天目山 DEM',
      '加载天目山土地利用类型',
      '切换一次底图观察差异',
      '回答小山「地形与土地利用是否完全一致」',
    ],
    praise: '第一步走对了：先框定研究区，再谈种什么。',
    questionIds: ['hickory-prepare'],
  },
  {
    id: 'hickory-elevation',
    order: 2,
    title: '第二幕 · 生境密码 · 高程',
    narration:
      '小山把 DEM 切成分层设色：「先看高程。颜色对应实际数值，别只凭印象判断哪里高、哪里低。」',
    tip: '打开 DEM 面板，把渲染方式切到分层设色；再在地图上长按（电脑可按住右键），查询至少 2 个点的高程（最高处与河谷）；然后到小山那里回答海拔那一问。',
    goals: [
      '长按地图（电脑右键）查询至少 2 个点的高程',
      '回答小山「海拔高就一定不适宜吗」',
      '完成感叹号提问「高程颜色判读」',
    ],
    praise: '高程读出来了：单一指标只说明一部分问题。',
    questionIds: ['hickory-elevation', 'dem-q1'],
  },
  {
    id: 'hickory-slope',
    order: 3,
    title: '第三幕 · 生境密码 · 坡度',
    narration:
      '小山点开分析工具：「坡度决定水怎么走、土留不留得住。这一步要看清限制条件，而不是直接下结论。」',
    tip: '打开【坡度坡向分析】面板，执行坡度计算；再到小山那里回答坡度带来的限制。',
    goals: ['完成坡度计算', '回答小山「陡坡有哪些限制」'],
    praise: '坡度是限制条件，不是决定条件。',
    questionIds: ['hickory-slope'],
  },
  {
    id: 'hickory-aspect',
    order: 4,
    title: '第四幕 · 生境密码 · 坡向',
    narration:
      '小山调出坡向图层：「坡向改变的是水热组合。阳坡更晒更干，阴坡更凉更湿——但不能把朝向直接等同于适宜性。」',
    tip: '在【坡度坡向分析】面板执行坡向计算；对比两个朝向相反的区域；再到小山那里回答坡向那一问。',
    goals: [
      '完成坡向计算',
      '回答小山「阴坡一定比阳坡好吗」',
      '完成感叹号提问「坡向 · 阳坡与阴坡的水热差别」',
    ],
    praise: '坡向要和海拔、坡度、水分一起看。',
    questionIds: ['hickory-aspect', 'aspect-q1'],
  },
  {
    id: 'hickory-climate',
    order: 5,
    title: '第五幕 · 生境密码 · 气候',
    narration:
      '小山敲了敲屏幕：「天目山的气温、降水不是实测站点插值，而是浙江本地气候回归模型结合 DEM 高程推算出来的。在面板里生成因子，C1~C4 就是即时算出来的气候因子。」',
    tip: '打开【植物生态分析】面板，选择 DEM 并生成评价因子（C1~C4 气候因子即时生成）；查看因子表里标注的单位、来源与时间尺度；再到小山那里回答时间尺度那一问。',
    goals: [
      '即时生成评价因子（含 C1~C4 气候因子）',
      '回答小山「多年平均降水与一次强降雨能否混用」',
      '完成感叹号提问「气候因子来源与时间尺度」',
    ],
    praise: '数据的时间尺度决定它能回答什么问题。',
    questionIds: ['hickory-climate', 'climate-q1'],
  },
  {
    id: 'hickory-rules',
    order: 6,
    title: '第六幕 · 生境密码 · 评价规则',
    narration:
      '小山打开指标依据表：「很好。我们已经掌握了建立初步适宜性评价的必要资料。先看清每一项的分级阈值、单位和依据。」',
    tip: '在【植物生态分析】面板点开「评价指标依据表」，浏览 9 项指标的分级阈值与来源；再到小山那里回答 C1 适宜区间。',
    goals: [
      '打开评价指标依据表',
      '回答小山「C1 年平均气温的适宜区间」',
      '完成感叹号提问「分级阈值能否随手改动」',
    ],
    praise: '不过，你有没有发现，目前的分析还存在一个重要的信息缺口？',
    questionIds: ['hickory-rules', 'rules-q1'],
  },
  {
    id: 'hickory-soil',
    order: 7,
    title: '第七幕 · 土壤密码',
    narration:
      '小山把镜头转向脚下：「地形和气候之外，还有一层藏在土层里的信息：土壤。它决定养分、排水和扎根条件。」',
    tip: '加载【天目山模拟土壤类型】与【天目山模拟土壤质地】两份示例数据；再到小山那里回答土壤如何影响适宜性。',
    goals: [
      '加载模拟土壤类型',
      '加载模拟土壤质地',
      '回答小山「土壤如何影响适宜性」',
    ],
    praise: '信息缺口补上了：土壤按类别映射后参与评价。',
    questionIds: ['hickory-soil'],
  },
  {
    id: 'hickory-zoning',
    order: 8,
    title: '第八幕 · 综合区划',
    narration:
      '小山把九项指标摆开：「加权叠加，再按自然断点分成三级。但得分高只代表条件更好，不等于一定能种。」',
    tip: '在【植物生态分析】里确认权重，运行加权叠加与三级区划；再到小山那里回答区划结果该怎么读。',
    goals: ['运行加权叠加与三级区划', '回答小山「综合得分与三级区划怎么读」'],
    praise: '从一堆图到一张区划图，这一步已经像规划师了。',
    questionIds: ['hickory-zoning'],
  },
  {
    id: 'hickory-finale',
    order: 9,
    title: '第九幕 · 掩膜校验与成果提交',
    narration:
      '小山指着图上的水库和村子：「这些地方不能栽树。用土地利用做掩膜把它们剔掉，然后把成果加入地图，再说清你的依据链。」',
    tip: '先在【植物生态分析】里用土地利用掩膜剔除水体、湿地与人造地表，再把「综合得分」与「三级区划」加入地图（或导出专题图）；同时回答小山关于土地利用的两问与最后的依据链提问。',
    goals: [
      '用土地利用掩膜剔除不可种植地类',
      '把区划成果加入地图',
      '回答小山「粉、蓝、青色块各是什么地」',
      '回答小山「这些地类要不要剔除」',
      '回答小山「你的评价依据链」',
    ],
    praise: '条件说得清、不能种的地方也剔干净了——这张图，可以交付。',
    questionIds: ['landuse-q1', 'landuse-q2', 'hickory-finale'],
  },
];

export const HICKORY_ACT_MAP: Record<string, HickoryActMeta> = Object.fromEntries(
  HICKORY_ACTS.map((act) => [act.id, act]),
);

export const HICKORY_FINALE_REPORT =
  '你按「明确研究区 → 高程 → 坡度 → 坡向 → 气候 → 评价规则 → 土壤 → 综合区划 → 掩膜校验」的顺序，把天目山这片山场的空间条件逐层摆开，又用土地利用把水体、湿地和村子公路剔了出去，最终得到一份能落到地块上的山核桃宜林地成果。小山把图交给村里时特意说明：每一项结论都能追溯到指标、阈值和数据来源。';
