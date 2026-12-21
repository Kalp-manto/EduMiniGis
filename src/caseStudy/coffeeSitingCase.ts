/**
 * 情景任务：《上海五角场咖啡店选址分析》
 *
 * 与教学网站情景任务配套：把“靠近地铁/主干道/客源、避开现有门店与禁建区、
 * 面积足够、位于商业或办公用地”转成可执行的空间规则，用通用「选址分析」
 * 面板完成属性筛选、研究区裁剪、限制区擦除、适宜性加权评分与面积筛选。
 *
 * 情景数据由 scripts/build-wujiaochang-scenario.mjs 从 OpenStreetMap（Overpass API）
 * 真实地理数据抓取并整理（© OpenStreetMap contributors，ODbL 许可），
 * 仅用于教学测试与检索参考，不作为真实选址或工程依据。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { SH_COFFEE_GIS_LESSON } from './caseGisLessons';

const quick = (
  id: string,
  name: string,
  category: string,
  icon: string,
  format: string,
  sizeKB: number,
  description: string,
  url: string,
): CaseQuickLoad => ({
  id,
  name,
  category,
  icon,
  format,
  sizeKB,
  description,
  url,
  action: 'DATA_IMPORT',
});

const LOAD_STUDY_AREA = quick(
  'wjc-osm-study-area',
  '上海五角场—大学路选址研究区',
  '矢量面',
  '🗺️',
  'GeoJSON',
  1,
  '基于 OpenStreetMap 道路与片区边界整理的研究区边界（约 4.8 km²），用于裁剪候选地块。',
  '/demo-data/wujiaochang_study_area.geojson',
);
const LOAD_PARCELS = quick(
  'wjc-osm-parcels',
  '候选地块（30 块）',
  '矢量面',
  '🧩',
  'GeoJSON',
  30,
  '30 个依据 OSM 真实用地/建筑轮廓整理的地块，含 land_use、buildable、rent_yuan_m2_day、area_ha 等字段。',
  '/demo-data/wujiaochang_parcels.geojson',
);
const LOAD_ROADS = quick(
  'wjc-osm-roads',
  '主干道与次干道（OSM 路网）',
  '矢量线',
  '🛣️',
  'GeoJSON',
  23,
  '15 条真实道路（中环路、淞沪路、邯郸路、四平路、黄兴路、翔殷路等），用于道路 150 m 可达性评分。',
  '/demo-data/wujiaochang_roads.geojson',
);
const LOAD_METRO = quick(
  'wjc-osm-metro',
  '地铁站点',
  '矢量点',
  '🚇',
  'GeoJSON',
  2,
  '4 个真实地铁站（五角场、江湾体育场、国权路、复旦大学），用于地铁站 600 m 可达性评分。',
  '/demo-data/wujiaochang_metro.geojson',
);
const LOAD_COMPETITORS = quick(
  'wjc-osm-competitors',
  '现有咖啡/奶茶店',
  '矢量点',
  '☕',
  'GeoJSON',
  6,
  '12 家现有咖啡/奶茶门店（8 家 OSM 实采 + 4 家商场内品牌门店示意），用于 200 m 避让限制条件。',
  '/demo-data/wujiaochang_competitors.geojson',
);
const LOAD_DEMAND = quick(
  'wjc-osm-demand',
  '需求点：高校/商圈/写字楼',
  '矢量点',
  '🎓',
  'GeoJSON',
  4,
  '9 个真实高校、商圈、写字楼与文体设施需求点，用于 400 m 需求覆盖评分。',
  '/demo-data/wujiaochang_demand.geojson',
);
const LOAD_RESIDENTIAL = quick(
  'wjc-osm-residential',
  '居住区/社区',
  '矢量面',
  '🏘️',
  'GeoJSON',
  8,
  '8 个依据 OSM 居住用地轮廓整理的居住区（面），用于 400 m 社区覆盖评分。',
  '/demo-data/wujiaochang_residential.geojson',
);
const LOAD_RESTRICTED = quick(
  'wjc-osm-restricted',
  '水域与绿地限制区',
  '矢量面',
  '🌳',
  'GeoJSON',
  7,
  '4 块真实水域与生态绿地限制区（虬江蓝线、江湾体育场水域、叶家花园、创智农园），用于 0 m 直接擦除（禁建区）。',
  '/demo-data/wujiaochang_restricted.geojson',
);

const loadGoal = (id: string, label: string, sampleId: string) => ({
  id,
  label,
  actions: ['DATA_IMPORT'],
  mode: 'event' as const,
  exact: { sampleId },
});

export const COFFEE_SITING_CASE: CaseDef = {
  slug: 'sh-coffee-siting',
  title: '上海五角场咖啡店选址',
  subtitle: '把“人流、交通、竞争、禁建”变成可复算的空间规则',
  gisLesson: SH_COFFEE_GIS_LESSON,
  roleNote:
    '你是连锁咖啡品牌（兼营奶茶）的选址分析师。品牌准备在上海五角场—大学路片区开一家新门店，手里有候选地块、道路、地铁站、现有咖啡/奶茶店、高校/商圈/写字楼需求点、居住区和禁建区等基于 OpenStreetMap 公开数据整理的教学情景数据。你要用选址分析工具筛出最值得实地踏勘的候选地块。',
  dataNotice:
    '基于 OpenStreetMap（© OpenStreetMap contributors，ODbL 许可）公开地理数据整理的教学情景数据，仅用于教学测试与检索参考，不作为真实选址或工程依据。',
  coverImage: '/case-study/case-cover.png',
  rangerImage: '/case-study/ranger.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/badge.png',
  badgeTitle: '咖啡选址分析师',
  focusCenter: [31.3012, 121.5063],
  focusZoom: 14,
  taskPointHideZoomAbove: 15,
  taskPoints: [
    {
      id: 'coffee-wujiaochang',
      label: '五角场商圈',
      position: [31.3015, 121.5115],
      detail: '地铁五角场站、万达广场、合生汇、百联又一城等商业与高校客源叠加的核心片区。',
    },
    {
      id: 'coffee-daxuelu',
      label: '大学路街区',
      position: [31.3050, 121.5048],
      detail: '高校与创智天地写字楼客源集中，沿街咖啡/奶茶门店较密集。',
    },
  ],
  acts: [
    {
      id: 'coffee-intro',
      kind: 'intro',
      title: '开篇 · 新店开在哪里',
      narration:
        '总部准备在五角场—大学路片区开一家咖啡店（兼售奶茶），预算只够先锁定 1 个首选点位和 2—3 个备选地块。运营同事说“要离地铁近、离客源近、别扎堆”，工程同事说“不能碰水域绿地和禁建区，地块还要够大”。你要把这几句话变成可复算的空间规则。',
      tip:
        '选址分析的基本思路：先确定限制条件（排除不能选的地方），再叠加适宜条件（越近越好），最后按面积与属性筛选可落地的候选地块，并按综合得分排序。',
      praise: '先把“选址诉求”翻译成空间规则，是 GIS 选址分析的第一步。',
    },
    {
      id: 'coffee-data',
      kind: 'guarded',
      title: '第一幕 · 备齐选址数据',
      narration:
        '你把片区资料摊上地图：研究区边界、30 块候选地块、15 条道路、4 个地铁站、12 家现有咖啡/奶茶店、9 个高校/商圈/写字楼需求点、8 个居住区（面）和 4 块水域/绿地限制区。',
      tip:
        '点击本幕的快捷加载按钮，依次加载 8 份基于 OpenStreetMap 公开数据整理的教学情景数据（真实路网、建筑/用地轮廓与地铁站位置；租金、户数等属性为教学估算值，不作为实地开店依据）。加载完成后，可在图层面板确认图层齐全。',
      quickLoads: [
        LOAD_STUDY_AREA,
        LOAD_PARCELS,
        LOAD_ROADS,
        LOAD_METRO,
        LOAD_COMPETITORS,
        LOAD_DEMAND,
        LOAD_RESIDENTIAL,
        LOAD_RESTRICTED,
      ],
      goals: [
        loadGoal('coffee-area', '加载选址研究区边界', 'wjc-osm-study-area'),
        loadGoal('coffee-parcels', '加载候选地块', 'wjc-osm-parcels'),
        loadGoal('coffee-roads', '加载主干道', 'wjc-osm-roads'),
        loadGoal('coffee-metro', '加载地铁站点', 'wjc-osm-metro'),
        loadGoal('coffee-competitors', '加载现有咖啡/奶茶店', 'wjc-osm-competitors'),
        loadGoal('coffee-demand', '加载需求点', 'wjc-osm-demand'),
        loadGoal('coffee-residential', '加载居住区', 'wjc-osm-residential'),
        loadGoal('coffee-restricted', '加载水域与绿地限制区', 'wjc-osm-restricted'),
      ],
      praise: '数据齐了：候选地块、限制区、适宜条件和需求点都各就各位。',
    },
    {
      id: 'coffee-rules',
      kind: 'intro',
      title: '第二幕 · 把选址条件翻译成规则',
      narration:
        '运营与工程把条件提了出来：只考虑商业或办公用地；避开现有咖啡/奶茶店 200 m 范围，避免直接扎堆；水域与绿地禁建区直接排除；必须在地铁站 600 m 内；主干道 150 m 内、需求点 400 m 内、居住区 400 m 内越近越好；地块面积至少 1.0 公顷。',
      tip:
        '规则拆解：① 属性筛选：land_use 属于 商业,办公；② 限制条件：现有咖啡/奶茶店 200 m（缓冲后擦除）、水域与绿地限制区 0 m（直接擦除）；③ 适宜条件（权重）：地铁站 600 m（30，必需，最小覆盖度 0.5）、主干道 150 m（20）、需求点 400 m（30）、居住区 400 m（20）；④ 最小面积 1.0 公顷；⑤ 研究区边界用于裁剪。',
      praise: '限制条件做排除、适宜条件做评分——两类条件不能混着叠加。',
    },
    {
      id: 'coffee-run',
      kind: 'guarded',
      title: '第三幕 · 运行通用选址分析',
      narration:
        '你打开「分析工具 → 选址分析」，把候选地块、研究区、两条限制条件和四条适宜条件逐项填好，点击「运行选址分析」。平台会在米制分析投影下完成裁剪、属性筛选、限制区擦除、覆盖度评分、必需条件过滤与面积筛选，并输出候选地块排名。',
      tip:
        '操作路径：顶栏「分析工具」→「选址分析」。候选地块选「候选地块（30 块）」，研究区选「上海五角场—大学路选址研究区」。按上一幕的规则添加：1 条属性筛选、2 条限制条件、4 条适宜条件（地铁站勾选「必需」），最小面积填 1.0。运行后查看筛选过程、最高分与候选列表。',
      goals: [
        {
          id: 'coffee-run-final',
          label: '运行选址分析并得到至少 1 个候选地块',
          actions: ['SITE_SELECTION_RUN'],
          mode: 'event',
          atLeast: { finalCount: 1 },
        },
        {
          id: 'coffee-run-score',
          label: '候选地块最高综合得分不低于 80 分',
          actions: ['SITE_SELECTION_RUN'],
          mode: 'event',
          atLeast: { topScore: 80 },
        },
        {
          id: 'coffee-run-area',
          label: '最小面积阈值不低于 1.0 公顷',
          actions: ['SITE_SELECTION_RUN'],
          mode: 'event',
          atLeast: { minAreaHa: 1 },
        },
        {
          id: 'coffee-run-rules',
          label: '设置属性筛选、限制条件与适宜条件',
          actions: ['SITE_SELECTION_RUN'],
          mode: 'event',
          atLeast: { suitabilityCount: 3, constraintCount: 1, attributeFilterCount: 1 },
        },
      ],
      praise: '筛选链路跑通了：候选地块从 30 块收敛到少量高分地块。',
    },
    {
      id: 'coffee-deliver',
      kind: 'guarded',
      title: '第四幕 · 核验结果并交付选址图',
      narration:
        '你把排名靠前的候选地块加入图层，对照底图核验：它们是否位于商业/办公用地、是否避开了现有门店 200 m 与水域绿地、是否真的靠近地铁和客源。随后把候选地块、限制区与道路叠加出图，交给运营同事去实地踏勘。',
      tip:
        '点击结果区的「结果加入图层」，把候选地块作为新图层加入地图并核对位置；再点击顶栏「布局」，添加标题（注明数据来源：© OpenStreetMap contributors，ODbL；教学整理版本）、图例、比例尺与指北针，导出 PNG 或打印 PDF。',
      goals: [
        {
          id: 'coffee-apply',
          label: '把选址候选地块结果加入图层',
          actions: ['SITE_SELECTION_APPLY'],
          mode: 'event',
        },
        {
          id: 'coffee-export',
          label: '导出选址分析布局图（PNG 或打印）',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
        },
      ],
      praise: '有排名、有图层、有出图：这份选址结果能直接进入实地踏勘清单。',
    },
    {
      id: 'coffee-finale',
      kind: 'finale',
      title: '收官 · 用规则解释推荐',
      narration:
        '你把排名前几的候选地块和筛选过程交给运营：为什么它们得分高、哪些地块因为靠近现有门店或不在商业/办公用地被排除、如果放宽某个阈值结果会怎么变。你也写清了前提：数据基于 OpenStreetMap 公开数据整理，租金与户数等属性为教学估算值，仅用于方法练习，不能直接用于真实开店决策。',
      praise: '你完成了上海五角场咖啡店选址分析：规则可解释、过程可复算、结果可核验。',
    },
  ],
  finaleTitle: '五角场咖啡店选址分析成果',
  finaleReport:
    '你以「商业/办公用地 + 避开现有门店 200 m + 避开水域绿地 + 地铁站 600 m 必需 + 主干道/需求点/居住区覆盖评分 + 面积不小于 1.0 公顷」为规则，用通用选址分析工具完成了研究区裁剪、属性筛选、限制区擦除、加权覆盖评分与候选排序，并把候选地块加入图层、导出布局图。分析过程与结果均基于 OpenStreetMap（© OpenStreetMap contributors，ODbL 许可）公开数据整理的教学情景数据，仅用于教学测试与检索参考，不作为真实选址或工程依据。',
  finaleHighlights: [
    '把选址诉求拆成属性筛选、限制条件与适宜条件三类可执行规则',
    '用缓冲区 + 擦除处理“避开现有门店/禁建区”，用覆盖度 × 权重做适宜性评分',
    '按面积阈值筛选可落地地块，并按综合得分排序输出候选',
    '把结果加入图层并用布局视图出图，注明数据来源与教学使用边界',
  ],
};
