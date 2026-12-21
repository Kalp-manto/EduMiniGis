/**
 * 山核桃虚拟仿真实验：《天目山山核桃种植区调查》
 *
 * 九幕全部严格门禁：每幕 = 真实 GIS 操作 + 回答技术员小山的阶段提问（CASE_ANSWER 诊断事件）。
 * 主线按「明确研究区 → 生境密码（高程/坡度/坡向/气候/评价规则）→ 土壤 → 综合区划 → 掩膜校验与提交」推进，
 * 评分仍走既有规则引擎（hickoryScoring）。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { TECH_XIAOSHAN } from '../npc/techXiaoshan';
import { HICKORY_GIS_LESSON } from './caseGisLessons';

const LOAD_BOUNDARY: CaseQuickLoad = {
  id: 'tianmu-study-area',
  name: '天目山调查区边界',
  category: '矢量面',
  icon: '🗺️',
  format: 'GeoJSON',
  sizeKB: 2,
  description: '天目山山核桃调查区范围面（依据 DEM 范围内缩绘制，EPSG:4326）。',
  url: '/demo-data/tianmu_study_area.geojson',
  action: 'DATA_IMPORT',
};

const LOAD_DEM: CaseQuickLoad = {
  id: 'dem-hangzhou-tianmu',
  name: '杭州天目山 DEM',
  category: 'DEM',
  icon: '⛰️',
  format: 'GeoTIFF',
  sizeKB: 3609,
  description: '天目山区域数字高程模型（EPSG:4326，约 30m）。',
  url: '/demo-data/dem_hangzhou_tianmu.tif',
  action: 'DEM_LOAD',
};

const LOAD_LANDUSE: CaseQuickLoad = {
  id: 'tianmu-landuse-2020',
  name: '天目山地区土地利用类型',
  category: '其他栅格',
  icon: '🧩',
  format: 'GeoTIFF',
  sizeKB: 1575,
  description: '天目山 2020 年土地利用类型（GlobeLand30 十类编码，约 30m）。',
  url: '/demo-data/tianmu_landuse_2020.tif',
  action: 'DATA_IMPORT',
};

const LOAD_SOIL_TYPE: CaseQuickLoad = {
  id: 'tianmu-soil-type-sim',
  name: '天目山模拟土壤类型',
  category: '其他栅格',
  icon: '🟫',
  format: 'GeoTIFF',
  sizeKB: 1802,
  description: '教学模拟土壤类型栅格（1 红壤 … 9 钙质紫砂土）。',
  url: '/demo-data/tianmu_soil_type_sim.tif',
  action: 'DATA_IMPORT',
};

const LOAD_SOIL_TYPE_REAL: CaseQuickLoad = {
  id: 'tianmu-soil-type-real',
  name: '天目山真实土壤类型',
  category: '其他栅格',
  icon: '🟤',
  format: 'GeoTIFF',
  sizeKB: 3,
  description: '天目山真实土壤类型（RESDC《1:100 万中国土壤图》亚类码，约 1km；219 红壤 / 224 黄壤 / 176 水稻土 等，名称系推断待核实）。',
  url: '/demo-data/tianmu_soil_type_real.tif',
  action: 'DATA_IMPORT',
};

const LOAD_SOIL_TEXTURE: CaseQuickLoad = {
  id: 'tianmu-soil-texture-sim',
  name: '天目山模拟土壤质地',
  category: '其他栅格',
  icon: '🪨',
  format: 'GeoTIFF',
  sizeKB: 1802,
  description: '教学模拟土壤质地栅格（1 壤土 … 7 壤质黏土）。',
  url: '/demo-data/tianmu_soil_texture_sim.tif',
  action: 'DATA_IMPORT',
};

/** 通用「答对小山这一问」门禁（id 全案例唯一，供感叹号步骤 afterGoals 引用） */
const answerGoal = (actId: string, id: string, label = '回答小山的问题（答对）') => ({
  id,
  label,
  actions: ['CASE_ANSWER'],
  mode: 'event' as const,
  exact: { actId, correct: 'true' },
});

/** 通用「加载某示例数据」门禁 */
const loadGoal = (id: string, label: string, sampleId: string) => ({
  id,
  label,
  actions: ['DATA_IMPORT', 'DEM_LOAD'],
  mode: 'event' as const,
  exact: { sampleId },
});

export const HICKORY_CASE: CaseDef = {
  slug: 'tianmu-hickory',
  title: '山核桃种植区调查',
  subtitle: '和小山一起，把能种的地找出来',
  gisLesson: HICKORY_GIS_LESSON,
  roleNote:
    '学校把你派到临安天目山实习基地，跟 GIS 技术员小山对接。小山会一步步带你走完「明确研究区 → 地形与气候判读 → 土壤补充 → 综合区划 → 掩膜校验」的完整空间分析流程，最后交出一份说得清依据的山核桃宜林地成果。',
  coverImage: '/case-study/hickory-cover.jpg',
  rangerImage: '/case-study/xiaoshan-idle.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/hickory-badge.jpg',
  badgeTitle: '山核桃种植规划师',
  panelBg: '/case-study/xiaoshan-bg-slope.jpg',
  npcId: TECH_XIAOSHAN.id,
  focusCenter: [30.3828, 119.5337],
  focusZoom: 11,
  taskPointHideZoomAbove: 9,
  taskPoints: [
    {
      id: 'hickory-area',
      label: '山核桃调查区',
      position: [30.3828, 119.5337],
      detail: '天目山山核桃种植调查区：DEM、土地利用与土壤数据都覆盖这片山域。',
    },
  ],
  acts: [
    {
      id: 'hickory-prepare',
      kind: 'guarded',
      title: '第一幕 · 备图识区',
      narration:
        '小山把资料摊在桌上：「我们的基础资料已经准备好了。但地图数据之间只有建立正确的空间联系，才能为后面的适宜性评价提供可靠依据。」「请先明确研究区域，加载基础数据。」',
      tip: '用右侧「示例数据」依次加载【天目山调查区边界】【杭州天目山 DEM】【天目山地区土地利用类型】，并用底图切换器切换一次底图观察差异；然后点地图上的小山，回答他第一问。',
      quickLoads: [LOAD_BOUNDARY, LOAD_DEM, LOAD_LANDUSE],
      goals: [
        loadGoal('boundary', '加载调查区边界', 'tianmu-study-area'),
        loadGoal('dem', '加载天目山 DEM', 'dem-hangzhou-tianmu'),
        loadGoal('landuse', '加载天目山土地利用类型', 'tianmu-landuse-2020'),
        {
          id: 'basemap',
          label: '切换一次底图观察差异',
          actions: ['BASEMAP_SWITCH'],
          mode: 'event',
        },
        answerGoal('hickory-prepare', 'answer-prepare', '回答小山「地形与土地利用是否完全一致」'),
      ],
      praise: '第一步走对了：先框定研究区，再谈种什么。',
    },
    {
      id: 'hickory-elevation',
      kind: 'guarded',
      title: '第二幕 · 生境密码 · 高程',
      narration:
        '小山把 DEM 切成分层设色：「先看高程。颜色对应实际数值，别只凭印象判断哪里高、哪里低。」',
      tip: '打开 DEM 面板，把渲染方式切到分层设色；再在地图上长按（电脑可按住右键），查询至少 2 个点的高程（最高处与河谷）；然后到小山那里回答海拔那一问。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'dem-query',
          label: '长按地图（电脑右键）查询至少 2 个点的高程',
          actions: ['DEM_QUERY_ELEVATION'],
          mode: 'count',
          count: 2,
        },
        answerGoal('hickory-elevation', 'answer-elevation', '回答小山「海拔高就一定不适宜吗」'),
      ],
      praise: '高程读出来了：单一指标只说明一部分问题。',
    },
    {
      id: 'hickory-slope',
      kind: 'guarded',
      title: '第三幕 · 生境密码 · 坡度',
      narration:
        '小山点开分析工具：「坡度决定水怎么走、土留不留得住。这一步要看清限制条件，而不是直接下结论。」',
      tip: '打开【坡度坡向分析】面板，执行坡度计算；再到小山那里回答坡度带来的限制。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'slope',
          label: '完成坡度计算',
          actions: ['DEM_SLOPE_CALCULATE'],
          mode: 'event',
        },
        answerGoal('hickory-slope', 'answer-slope', '回答小山「陡坡有哪些限制」'),
      ],
      praise: '坡度是限制条件，不是决定条件。',
    },
    {
      id: 'hickory-aspect',
      kind: 'guarded',
      title: '第四幕 · 生境密码 · 坡向',
      narration:
        '小山调出坡向图层：「坡向改变的是水热组合。阳坡更晒更干，阴坡更凉更湿——但不能把朝向直接等同于适宜性。」',
      tip: '在【坡度坡向分析】面板执行坡向计算；对比两个朝向相反的区域；再到小山那里回答坡向那一问。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'aspect',
          label: '完成坡向计算',
          actions: ['DEM_ASPECT_CALCULATE'],
          mode: 'event',
        },
        answerGoal('hickory-aspect', 'answer-aspect', '回答小山「阴坡一定比阳坡好吗」'),
      ],
      praise: '坡向要和海拔、坡度、水分一起看。',
    },
    {
      id: 'hickory-climate',
      kind: 'guarded',
      title: '第五幕 · 生境密码 · 气候',
      narration:
        '小山敲了敲屏幕：「天目山的气温、降水不是实测站点插值，而是浙江本地气候回归模型结合 DEM 高程推算出来的。在面板里生成因子，C1~C4 就是即时算出来的气候因子。」',
      tip: '打开【植物生态分析】面板，选择 DEM 并生成评价因子（C1~C4 气候因子即时生成）；查看因子表里标注的单位、来源与时间尺度；再到小山那里回答时间尺度那一问。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'factors',
          label: '即时生成评价因子（含 C1~C4 气候因子）',
          actions: ['PLANT_FACTORS_GENERATE'],
          mode: 'event',
        },
        answerGoal('hickory-climate', 'answer-climate', '回答小山「多年平均降水与一次强降雨能否混用」'),
      ],
      praise: '数据的时间尺度决定它能回答什么问题。',
    },
    {
      id: 'hickory-rules',
      kind: 'guarded',
      title: '第六幕 · 生境密码 · 评价规则',
      narration:
        '小山打开指标依据表：「很好。我们已经掌握了建立初步适宜性评价的必要资料。先看清每一项的分级阈值、单位和依据。」',
      tip: '在【植物生态分析】面板点开「评价指标依据表」，浏览 9 项指标的分级阈值与来源；再到小山那里回答 C1 适宜区间。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'rules-view',
          label: '打开评价指标依据表',
          actions: ['CASE_RULES_VIEW'],
          mode: 'event',
        },
        answerGoal('hickory-rules', 'answer-rules', '回答小山「C1 年平均气温的适宜区间」'),
      ],
      praise: '不过，你有没有发现，目前的分析还存在一个重要的信息缺口？',
    },
    {
      id: 'hickory-soil',
      kind: 'guarded',
      title: '第七幕 · 土壤密码',
      narration:
        '小山把镜头转向脚下：「地形和气候之外，还有一层藏在土层里的信息：土壤。它决定养分、排水和扎根条件。」',
      tip: '加载【天目山模拟土壤类型】与【天目山模拟土壤质地】两份示例数据；再到小山那里回答土壤如何影响适宜性。',
      quickLoads: [LOAD_SOIL_TYPE, LOAD_SOIL_TEXTURE, LOAD_SOIL_TYPE_REAL],
      goals: [
        loadGoal('soilType', '加载模拟土壤类型', 'tianmu-soil-type-sim'),
        loadGoal('soilTexture', '加载模拟土壤质地', 'tianmu-soil-texture-sim'),
        answerGoal('hickory-soil', 'answer-soil', '回答小山「土壤如何影响适宜性」'),
      ],
      praise: '信息缺口补上了：土壤按类别映射后参与评价。',
    },
    {
      id: 'hickory-zoning',
      kind: 'guarded',
      title: '第八幕 · 综合区划',
      narration:
        '小山把九项指标摆开：「加权叠加，再按自然断点分成三级。但得分高只代表条件更好，不等于一定能种。」',
      tip: '在【植物生态分析】里确认权重，运行加权叠加与三级区划；再到小山那里回答区划结果该怎么读。',
      goals: [
        {
          id: 'zoning',
          label: '运行加权叠加与三级区划',
          actions: ['PLANT_ZONING_RUN'],
          mode: 'event',
        },
        answerGoal('hickory-zoning', 'answer-zoning', '回答小山「综合得分与三级区划怎么读」'),
      ],
      praise: '从一堆图到一张区划图，这一步已经像规划师了。',
    },
    {
      id: 'hickory-finale',
      kind: 'guarded',
      title: '第九幕 · 掩膜校验与成果提交',
      narration:
        '小山指着图上的水库和村子：「这些地方不能栽树。用土地利用做掩膜把它们剔掉，然后把成果加入地图，再说清你的依据链。」',
      tip: '先在【植物生态分析】里用土地利用掩膜剔除水体、湿地与人造地表，再把「综合得分」与「三级区划」加入地图（或导出专题图）；同时回答小山关于土地利用的两问与最后的依据链提问。',
      goals: [
        {
          id: 'mask',
          label: '用土地利用掩膜剔除不可种植地类',
          actions: ['PLANT_MASK_APPLY'],
          mode: 'event',
        },
        {
          id: 'export',
          label: '把区划成果加入地图',
          actions: ['PLANT_ZONING_EXPORT'],
          mode: 'event',
        },
        answerGoal('landuse-q1', 'answer-landuse-q1', '回答小山「粉、蓝、青色块各是什么地」'),
        answerGoal('landuse-q2', 'answer-landuse-q2', '回答小山「这些地类要不要剔除」'),
        answerGoal('hickory-finale', 'answer-finale', '回答小山「你的评价依据链」'),
      ],
      praise: '条件说得清、不能种的地方也剔干净了——这张图，可以交付。',
    },
  ],
  finaleReport:
    '你按「明确研究区 → 高程 → 坡度 → 坡向 → 气候 → 评价规则 → 土壤 → 综合区划 → 掩膜校验」的顺序，把天目山这片山场的空间条件逐层摆开，又用土地利用把水体、湿地和村子公路剔了出去，最终得到一份能落到地块上的山核桃宜林地成果。小山把图交给村里时特意说明：每一项结论都能追溯到指标、阈值和数据来源。',
  finaleHighlights: [
    '明确研究区：边界、DEM 与土地利用建立空间联系',
    '读懂高程：分层设色读高低，长按地图（电脑右键）查高程',
    '看懂地形：坡度与坡向是限制条件，不是决定条件',
    '看清气候：即时生成 C1~C4 因子，核对来源与时间尺度',
    '尊重规则：指标阈值与依据表统一，结果才可复核',
    '补上土壤：C8/C9 按类别映射后参与评价',
    '完成区划：9 项指标加权叠加，得到三级宜林地',
    '完成校验：用土地利用掩膜剔除水体、湿地与人造地表',
  ],
};
