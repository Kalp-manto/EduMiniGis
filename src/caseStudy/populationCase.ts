/**
 * 情景任务：《中国与上海人口密度制图》
 *
 * 与教学网站第六节「人口密度分级设色」配套。该情景没有专用内置链，步骤按
 * “加载数据 → 属性表看字段 → 分级色彩 → 布局出图”组织。
 * 注意：符号面板的“分级色彩 → 生成并应用”不发送诊断事件，因此该步写成 intro 幕并
 * 在提示里明确“平台不自动判定”，只用加载/属性表排序/布局导出做门禁。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { POPULATION_GIS_LESSON } from './caseGisLessons';

const LOAD_CHINA: CaseQuickLoad = {
  id: 'pop-density-china-prov',
  name: '中国人口密度（2020，省级）',
  category: '矢量面',
  icon: '🇨🇳',
  format: 'GeoJSON',
  sizeKB: 573,
  description: '2020 年七普 31 个省级行政区常住人口，含 name/pop/area_km2/density 等字段。',
  url: '/demo-data/pop_density_china_prov.geojson',
  action: 'DATA_IMPORT',
  openSourceUnavailable: true,
  unavailableReason: '该数据未随开源版提供',
};

const LOAD_SHANGHAI: CaseQuickLoad = {
  id: 'pop-density-shanghai-district',
  name: '上海市人口密度（2020，16 区）',
  category: '矢量面',
  icon: '🏙️',
  format: 'GeoJSON',
  sizeKB: 83,
  description: '2020 年上海 16 区人口密度，面积与人口取自《上海统计年鉴 2021》同源口径。',
  url: '/demo-data/pop_density_shanghai_district.geojson',
  action: 'DATA_IMPORT',
  openSourceUnavailable: true,
  unavailableReason: '该数据未随开源版提供',
};

const loadGoal = (id: string, label: string, sampleId: string, openSourceUnavailable = false) => ({
  id,
  label,
  actions: ['DATA_IMPORT'],
  mode: 'event' as const,
  exact: { sampleId },
  ...(openSourceUnavailable ? { openSourceUnavailable: true } : {}),
});

export const POPULATION_CASE: CaseDef = {
  slug: 'population-density-scenario',
  title: '中国与上海人口密度制图',
  subtitle: '同一套颜色，两幅图不能共用一组断点',
  gisLesson: POPULATION_GIS_LESSON,
  roleNote:
    '你是规划院的地图编辑。桌上摆着两套 2020 年人口数据：一套是 31 个省级行政区，一套是上海 16 个区。你要用同一套制图流程做出两幅人口密度图，并说清为什么它们不能共用同一组分级断点。',
  dataNotice:
    '内部测试数据，仅供参考。数据状态：该数据未随开源版提供；页面仅保留教学流程，不会加载数据文件。',
  coverImage: '/case-study/case-cover.png',
  rangerImage: '/case-study/ranger.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/badge.png',
  badgeTitle: '人口密度制图师',
  focusCenter: [35.1, 110.74],
  focusZoom: 4,
  taskPointHideZoomAbove: 9,
  taskPoints: [
    { id: 'pop-china', label: '中国省级人口密度', position: [35.1, 110.74], detail: '31 个省级行政区，东密西疏。' },
    { id: 'pop-shanghai', label: '上海 16 区人口密度', position: [31.23, 121.47], detail: '中心城区密、崇明最低。' },
  ],
  acts: [
    {
      id: 'pop-intro',
      kind: 'intro',
      title: '开篇 · 东密西疏与中心城区',
      narration:
        '全国图上一眼看到的是“东密西疏”；切到上海，又变成“中心城区一圈深色、崇明最浅”。两幅图用的是同一个人口密度指标，但直接套同一组断点，全国图会把上海压成一个色块，上海图又会把大部分区挤进最低一级。',
      tip:
        '先记住三件事：人口数不等于人口密度；分级断点是人选的，不是数据自带的；面积口径会改变密度。本任务用平台现有功能完成“加载数据 → 属性表看字段 → 分级色彩 → 布局出图”。',
      praise: '先质疑断点，再动手配色——这是专题制图的起点。',
    },
    {
      id: 'pop-china-load',
      kind: 'guarded',
      title: '第一幕 · 认识中国省级人口密度数据',
      narration:
        '在完整教学数据中，全国省级图层有 35 个要素，其中 31 个含 2020 年七普常住人口与面积，台湾、香港、澳门和南海诸岛保留边界但密度为空。开源版不提供这份人口数据文件。',
      tip:
        '本步仅演示数据检查流程：开源版的快捷加载已禁用，也不会请求缺失文件，可直接进入下一幕。若你有合法的同结构数据，可自行导入并核对 density（人/km²）；没有数据的要素不要当成 0。',
      quickLoads: [LOAD_CHINA],
      goals: [loadGoal('pop-china-load', '加载中国省级人口密度图层', 'pop-density-china-prov', true)],
      praise: '先分清人口数、面积与密度，再谈配色。',
    },
    {
      id: 'pop-china-fields',
      kind: 'guarded',
      title: '第二幕 · 属性表看字段',
      narration:
        '你打开属性表，按 density 排了一次序：最高的是上海、北京、天津一带，最低的是西藏、青海、新疆。人口总数最大的省份，密度却不一定最高——这正是这幅图要讲的事。',
      tip:
        '打开中国人口密度图层的属性表，点 density 列排序，核对 name/pop/area_km2/density/year/source 字段，记下密度最高与最低的省级行政区。注意：平台只检测“属性表排序”这个动作，不校验你按的是哪个字段，请自己确认按 density 排。',
      goals: [
        {
          id: 'pop-china-sort',
          label: '在属性表中排序查看 density 字段（需自备数据）',
          actions: ['ATTRIBUTE_SORT'],
          mode: 'event',
          openSourceUnavailable: true,
        },
      ],
      praise: '字段读懂了：人口数、面积、密度是三件事。',
    },
    {
      id: 'pop-china-symbol',
      kind: 'intro',
      title: '第三幕 · 分级色彩',
      narration:
        '你选择分级色彩：字段 density、5 级、Jenks 自然断点、浅黄到深红的顺序色带。全国图的分级要把极端值拉开，否则东部沿海会糊成一片。',
      tip:
        '操作：选中中国图层 → 符号化 → 分级色彩 → 字段 density → 5 级 → Jenks → 生成并应用。平台不会自动判定这一步是否完成，请按提示操作后点“进入下一幕”。随后到布局视图，在「自定义图例条目」里手动加一条「无数据（灰）」——台湾、香港、澳门、南海诸岛的 density 为空，不能混进最低一级。',
      praise: '配色不是装饰：断点和色带都在替你解释数据。',
    },
    {
      id: 'pop-china-layout',
      kind: 'guarded',
      title: '第四幕 · 布局出图（中国）',
      narration:
        '你把全国图放进布局：标题、图例、比例尺、指北针，一个都不少。图例里那条灰色“无数据”提醒读者：空白不是 0。',
      tip:
        '进入布局视图，添加标题「中国人口密度（2020）」，确认图例含 5 级色带和手动添加的「无数据（灰）」条目，再加比例尺与指北针，导出 PNG。平台只检测“布局导出”动作，图面内容请自己逐项核对。',
      goals: [
        {
          id: 'pop-china-export',
          label: '导出中国人口密度布局图（需自备数据；PNG 或打印）',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
          openSourceUnavailable: true,
        },
      ],
      praise: '全国图完成：空白、色带、断点都有交代。',
    },
    {
      id: 'pop-shanghai-load',
      kind: 'guarded',
      title: '第五幕 · 城市尺度的人口密度',
      narration:
        '在完整教学数据中，上海 16 区使用同一年鉴口径：浦东人口最多，但密度并不靠前；崇明面积大、人口少，密度较低；中心城区几个区则处于高位。开源版不提供这份区级数据文件。',
      tip:
        '本步仅演示城市尺度的比较思路：快捷加载已禁用，可直接继续。若使用自行导入的上海区级数据，请先核对面积、年末常住人口与 density 字段的口径，再进行设色。',
      quickLoads: [LOAD_SHANGHAI],
      goals: [loadGoal('pop-shanghai-load', '加载上海 16 区人口密度图层', 'pop-density-shanghai-district', true)],
      praise: '换到城市尺度，密度的含义又变了。',
    },
    {
      id: 'pop-shanghai-symbol',
      kind: 'intro',
      title: '第六幕 · 上海分级色彩与对比',
      narration:
        '你给上海单独设了 5 级断点。若沿用全国图那组断点，除了中心城区，几乎所有区都会掉进最低一级，整幅图只剩一个深色块——这就是“不能共用断点”的直接证据。',
      tip:
        '重复分级色彩：字段 density、5 级、Jenks、同一色带。对比三件事：浦东“人口最多但密度不靠前”、崇明“密度最低”、中心城区“面积小但密度高”。平台同样不会自动判定这一步，请自己核对图面后再进入结局。如需再导出一张上海布局图，可在布局视图继续导出（平台不会重复计分）。',
      praise: '两幅图、两套断点，结论才站得住。',
    },
    {
      id: 'pop-finale',
      kind: 'finale',
      title: '收官 · 两幅图一条结论',
      narration:
        '两幅图并排放在评审桌上：全国图讲“东密西疏”，上海图讲“中心城区高、崇明低”。每幅图都有自己的断点、自己的图例和自己的“无数据”说明。',
      praise: '你已了解中国与上海人口密度制图的流程与关键口径。',
    },
  ],
  finaleTitle: '中国与上海人口密度专题图',
  finaleReport:
    '本案例演示“全国图与上海图分别制定分级断点”的完整思路：人口数不等于人口密度；分级断点需要按数据分布选择，不同尺度不宜共用同一组断点；无数据要素应单列图例，不能当成 0。开源版未提供中国省级与上海区级人口数据，因此没有实际生成这两幅地图，也不会把演示步骤记为已完成的数据成果；若导入自有同结构数据，可按前述流程实操。',
  finaleHighlights: [
    '了解中国省级与上海 16 区人口密度数据的字段口径（文件未随开源版提供）',
    '了解如何在属性表核对 name/pop/area_km2/density 等字段',
    '了解按 density 做 5 级 Jenks 分级色彩与断点选择的方法',
    '了解如何为无数据要素单独设置灰色图例，避免把空值当 0',
    '理解全国与上海不宜共用同一组分段断点的原因',
  ],
};
