/**
 * 情景任务：《建德新安江泄漏排查》
 *
 * 与教学网站第五节「新安江泄漏事故排查」配套；平台侧只做“排查范围 + 敏感点清单 + 出图”，
 * 浓度、到达时间与真实污染边界明确标注为不可判定，不假装可算。
 * 判定复用 CASE 既有 CASE_GOAL / diagnosisBus 机制：数据加载用 sampleId，链步骤用 CHAIN_STEP_END。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { JIANDE_GIS_LESSON } from './caseGisLessons';

const LOAD_DEM: CaseQuickLoad = {
  id: 'jiande-dem-30m',
  name: '建德—富阳新安江流域 DEM 30m',
  category: 'DEM',
  icon: '⛰️',
  format: 'GeoTIFF',
  sizeKB: 15321,
  description: '建德新安江泄漏情景研究区 DEM（3025×2593，约 30m，EPSG:4326）。',
  url: '/demo-data/jiande_dem_30m.tif',
  action: 'DEM_LOAD',
};

const LOAD_RIVER: CaseQuickLoad = {
  id: 'jiande-river-main',
  name: '新安江—富春江主河道线',
  category: '矢量线',
  icon: '🌊',
  format: 'GeoJSON',
  sizeKB: 327,
  description: '新安江干流及主要支流、溪流线（251 条），用于沿江缓冲。',
  url: '/demo-data/jiande_river_main.geojson',
  action: 'DATA_IMPORT',
};

const LOAD_STUDY_AREA: CaseQuickLoad = {
  id: 'jiande-study-area',
  name: '建德新安江研究区边界',
  category: '矢量面',
  icon: '🗺️',
  format: 'GeoJSON',
  sizeKB: 0.5,
  description: '与 DEM 完全同框的研究区范围面（约 6496 km²），用于裁剪。',
  url: '/demo-data/jiande_study_area.geojson',
  action: 'DATA_IMPORT',
};

const LOAD_LEAK_SITES: CaseQuickLoad = {
  id: 'jiande-leak-sites',
  name: '情景点位（7 点）',
  category: '矢量点',
  icon: '📍',
  format: 'GeoJSON',
  sizeKB: 3,
  description: '首要素为事故点，另含江湾村、江湾小学、梅城三江口、桐庐/富阳取水口等敏感点。',
  url: '/demo-data/jiande_leak_sites.geojson',
  action: 'DATA_IMPORT',
};

/** 加载某示例数据（DEM_LOAD / DATA_IMPORT 任一出现即可） */
const loadGoal = (id: string, label: string, sampleId: string) => ({
  id,
  label,
  actions: ['DATA_IMPORT', 'DEM_LOAD'],
  mode: 'event' as const,
  exact: { sampleId },
});

/** 内置链 jiande-leak 的某一步执行完成 */
const chainGoal = (id: string, label: string, stepId: string) => ({
  id,
  label,
  actions: ['CHAIN_STEP_END'],
  mode: 'event' as const,
  exact: { chainId: 'jiande-leak', stepId, status: 'done' },
});

export const JIANDE_CASE: CaseDef = {
  slug: 'jiande-leak-scenario',
  title: '建德新安江泄漏排查',
  subtitle: '一条江、两个水厂，先把该查的地方圈准',
  gisLesson: JIANDE_GIS_LESSON,
  roleNote:
    '你是建德市应急指挥部的空间分析员。深夜接到槽罐车侧翻、苯酚入江的报告，下游桐庐、富阳取水口都在江边。你要先把「该查哪里、先查谁」用地图说清楚，再交出一张能直接进指挥部的排查图。',
  coverImage: '/case-study/case-cover.png',
  rangerImage: '/case-study/ranger.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/badge.png',
  badgeTitle: '泄漏排查分析员',
  focusCenter: [29.75, 119.62],
  focusZoom: 8,
  taskPointHideZoomAbove: 9,
  taskPoints: [
    {
      id: 'jiande-leak-point',
      label: '泄漏事故点',
      position: [29.4725, 119.2963],
      detail: '新安江畔槽罐车侧翻位置，预置情景点位的第一个要素。',
    },
  ],
  acts: [
    {
      id: 'jiande-intro',
      kind: 'intro',
      title: '开篇 · 深夜的槽罐车',
      narration:
        '凌晨的电话把指挥部叫醒：一辆槽罐车在新安江畔侧翻，约 20 吨苯酚进入江中。下游桐庐、富阳的取水口都在这条江上，5 家水厂先后停水。你手里有一幅 30 m DEM、一条真实河道线、一张研究区边界和 7 个关键点位——现在要把「排查范围」先圈出来。',
      tip:
        '本任务只回答三件事：沿江排查带和 1 km 排查圈覆盖哪里、哪些敏感点要先处置、怎样出一张可交付的排查图。浓度、到达时间、真实污染边界平台算不了，只能等实测。',
      praise: '先分清“能算的”和“只能等的”，是应急分析的第一步。',
    },
    {
      id: 'jiande-base',
      kind: 'guarded',
      title: '第一幕 · 铺开底图',
      narration:
        '你把四份资料摊开：地形用来提河网和看岸坡，真实河道线用来做沿江缓冲，研究区边界负责最后的裁剪口径，7 个点位则告诉你事故点、村镇、学校和取水口在哪里。',
      tip:
        '用右侧快捷按钮依次加载四份数据：DEM 用于提取河网与坡度；主河道线用于 500 m 缓冲；研究区边界用于裁剪；情景点位用于确定事故点与敏感点清单。',
      quickLoads: [LOAD_DEM, LOAD_RIVER, LOAD_STUDY_AREA, LOAD_LEAK_SITES],
      goals: [
        loadGoal('jiande-dem', '加载建德—富阳新安江流域 DEM', 'jiande-dem-30m'),
        loadGoal('jiande-river', '加载新安江—富春江主河道线', 'jiande-river-main'),
        loadGoal('jiande-area', '加载建德新安江研究区边界', 'jiande-study-area'),
        loadGoal('jiande-sites', '加载情景点位（7 点）', 'jiande-leak-sites'),
      ],
      praise: '底图齐了：接下来每一步都有明确的数据来源。',
    },
    {
      id: 'jiande-boundary',
      kind: 'intro',
      title: '第二幕 · 先说清算不了什么',
      narration:
        '指挥部的同志问：「污染物现在到哪了？浓度多少？」你需要在动手前把边界说清楚。这个平台能算的是几何与距离：沿江 500 m 缓冲、事故点 1 km 圆、两者并集、裁剪到研究区，以及敏感点的直线距离排序。',
      tip:
        '三类结论要分开写：①算出来的——缓冲面积、直线距离、点位清单；②判读出来的——哪条是主河道、污染带可能朝哪边走、直线距离不等于沿河距离；③只能等实测的——浓度、到达时间、真实污染边界。',
      praise: '把“算不了”写在成果里，比给一个假数更专业。',
    },
    {
      id: 'jiande-chain',
      kind: 'guarded',
      title: '第三幕 · 跑通泄漏排查链',
      narration:
        '你把内置的「建德泄漏排查」链打开。它会把提取河网、真实河道缓冲、事故点排查圈、并集、裁剪和敏感点检索串成一条可复核的流程——每一步都能回看输入与参数。',
      tip:
        '手动打开模型构建器：顶部菜单「模型构建器」→ 选择「建德泄漏排查」。教学模式以内嵌窗口打开时，该入口可能看不到；这时在独立浏览器窗口打开平台，再从顶部菜单进入。绑定：DEM=建德—富阳新安江流域 DEM；待缓冲图层=新安江—富春江主河道线；裁剪边界=建德新安江研究区边界；中心点/POI=情景点位（7 点，首要素为事故点）。沿江缓冲距离取 500 m（本情景唯一需要按情景确认的参数），叠加运算取「并集」，其余保持默认，然后执行整条链。预期得到：沿江排查带、1 km 排查圈、圈与带的并集、裁到研究区的排查范围、按直线距离排序的周边点表。',
      goals: [
        chainGoal('jiande-stream', '完成「提取河流」并得到河网', 'extract-stream'),
        chainGoal('jiande-buffer', '完成「沿河排查带」（500 m 缓冲）', 'buffer'),
        chainGoal('jiande-overlay', '完成「圈 + 带并集」', 'overlay'),
        chainGoal('jiande-clip', '完成「裁到研究区」', 'clip'),
        chainGoal('jiande-nearby', '完成「敏感点清单」', 'nearby'),
      ],
      praise: '排查范围不是污染范围——这句话你已经在成果里守住了。',
    },
    {
      id: 'jiande-deliver',
      kind: 'guarded',
      title: '第四幕 · 读结果、出交付图',
      narration:
        '周边点表按直线距离排好了序：谁最近、谁最远一目了然。但你在结论里特意补了一句：直线距离不等于沿河距离，真正先到谁，还要看河道走向和流速。',
      tip:
        '先读链的结果卡与周边点表，写清“排查范围面积、敏感点清单、处置先后”。再进入布局视图，加上标题、图例、比例尺和指北针，导出 PNG 交指挥部。图例里不要把排查范围写成污染范围；浓度、到达时间、真实污染边界仍标注为“待实测”。',
      goals: [
        {
          id: 'jiande-export',
          label: '导出排查范围布局图（PNG 或打印）',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
        },
      ],
      praise: '这张图能进指挥部：范围、清单、处置顺序和限制条件都在。',
    },
    {
      id: 'jiande-finale',
      kind: 'finale',
      title: '收官 · 交出排查图',
      narration:
        '天快亮了。你把排查图、敏感点清单和一页“能算/不能算”的说明交上去。指挥部按这份清单先通知最近的取水口，再沿江布点取样——浓度和到达时间，交给实测去回答。',
      praise: '你完成了建德新安江泄漏排查：范围圈得准，话说得清。',
    },
  ],
  finaleTitle: '新安江泄漏排查成果图',
  finaleReport:
    '你以事故点为起点，用真实河道线做 500 m 沿江缓冲，用 1 km 排查圈覆盖近岸设施，两者并集后裁到研究区，得到一张口径统一的排查范围；再用情景点位检索出下游敏感点并按直线距离排序。成果里明确区分了“几何上能算的”与“只能等实测的”——排查范围不是污染范围，浓度、到达时间与真实污染边界都没有被假装算出来。本案例配套教学网站第 5 节《新安江泄漏事故排查》。',
  finaleHighlights: [
    '分清数据用途：DEM 提河网/坡度，真实河道线做缓冲，边界管裁剪，点位定清单',
    '沿江 500 m 缓冲 + 事故点 1 km 圈，并集后裁到研究区',
    '用情景点位得到按直线距离排序的敏感点清单',
    '成果明确标注：排查范围≠污染范围，浓度/到达时间/真实边界待实测',
    '布局图带标题、图例、比例尺与指北针，可直接进指挥部',
  ],
};
