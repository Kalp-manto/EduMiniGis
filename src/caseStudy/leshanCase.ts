/**
 * 情景任务：《乐山洪水灾害评估》
 *
 * 与教学网站第七节「乐山三江汇流洪水风险」配套。平台侧只做情景模拟：
 * 给定河槽以上水深 d0，算淹没范围/深度/面积/体积与风险区划；
 * 降雨—径流、重现期、流速/到达时间、堤防与灾损明确标注为不可判定。
 * 判定复用既有机制：数据加载用 sampleId，链参数用 CHAIN_PARAM_CHANGE，链步骤用 CHAIN_STEP_END。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { LESHAN_GIS_LESSON } from './caseGisLessons';

const LOAD_DEM: CaseQuickLoad = {
  id: 'leshan-dem-30m',
  name: '乐山三江汇流研究区 DEM 30m',
  category: 'DEM',
  icon: '⛰️',
  format: 'GeoTIFF',
  sizeKB: 2572,
  description: 'Copernicus GLO-30 DEM（1621×1621，约 30m，EPSG:4326），用于河网、HAND 与淹没分析。',
  url: '/demo-data/leshan_dem_30m.tif',
  action: 'DEM_LOAD',
};

const LOAD_LANDCOVER: CaseQuickLoad = {
  id: 'leshan-landcover-2020',
  name: '乐山研究区 2020 年地表覆盖（ESA WorldCover 30m）',
  category: '其他栅格',
  icon: '🧩',
  format: 'GeoTIFF',
  sizeKB: 424,
  description: '已映射到平台十类的地表覆盖（与 DEM 逐像元对齐），用于风险区划的易损性。',
  url: '/demo-data/leshan_landcover_2020.tif',
  action: 'DATA_IMPORT',
};

const loadGoal = (id: string, label: string, sampleId: string) => ({
  id,
  label,
  actions: ['DATA_IMPORT', 'DEM_LOAD'],
  mode: 'event' as const,
  exact: { sampleId },
});

/** 内置链 flood-risk 的某一步执行完成 */
const chainGoal = (id: string, label: string, stepId: string) => ({
  id,
  label,
  actions: ['CHAIN_STEP_END'],
  mode: 'event' as const,
  exact: { chainId: 'flood-risk', stepId, status: 'done' },
});

export const LESHAN_CASE: CaseDef = {
  slug: 'leshan-flood-scenario',
  title: '乐山洪水灾害评估',
  subtitle: '三江汇流，先算清淹到哪、淹多深',
  gisLesson: LESHAN_GIS_LESSON,
  roleNote:
    '你是市防汛办的技术支撑。青衣江、大渡河、岷江在乐山汇流，一次夜里的洪水让大佛脚趾被淹、凤洲岛 1020 人受困。你要用地形与地表覆盖数据做一次情景模拟，回答“给定水位下会淹到哪、淹多深、哪些地类风险最高”，并把结论的前提写清楚。',
  coverImage: '/case-study/case-cover.png',
  rangerImage: '/case-study/ranger.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/badge.png',
  badgeTitle: '洪水风险评估员',
  focusCenter: [29.575, 103.725],
  focusZoom: 10,
  taskPointHideZoomAbove: 9,
  taskPoints: [
    {
      id: 'leshan-confluence',
      label: '三江汇流区',
      position: [29.575, 103.725],
      detail: '青衣江、大渡河与岷江汇流处，乐山城区与大佛位于此。',
    },
  ],
  acts: [
    {
      id: 'leshan-intro',
      kind: 'intro',
      title: '开篇 · 三江汇流的一夜',
      narration:
        '2020 年 8 月 18 日，青衣江、大渡河与岷江同时涨水，乐山城区沿江被淹，大佛脚趾没入水中，凤洲岛 1020 人被困。现在你手里有一幅 30 m DEM 和一张 2020 年地表覆盖图——不是当年的水文实测，而是一次可以复核的情景模拟。',
      tip:
        '本任务是静态情景：不复现“百年一遇”，也不做洪水预报。你要做的是给定河槽以上水深 d0，算清淹没范围、深度、面积体积与风险区划，并在结论里写明“情景模拟、非官方受淹面积”。',
      praise: '先把任务定性为情景模拟，后面每个数字才不会被误读。',
    },
    {
      id: 'leshan-data',
      kind: 'guarded',
      title: '第一幕 · 备好地形与地表覆盖',
      narration:
        '你把两份底图加载进来：DEM 负责回答“水往哪里流、哪里低”，地表覆盖负责回答“淹到的地类有多怕水”。两份数据像元对齐，后面的风险区划才能逐像元相乘。',
      tip:
        '用右侧快捷按钮加载「乐山三江汇流研究区 DEM 30m」与「乐山研究区 2020 年地表覆盖」。DEM 是 GLO-30 DSM（含建筑与植被高度）；地表覆盖已映射到平台十类，风险区划前建议目视抽查裸地占比。',
      quickLoads: [LOAD_DEM, LOAD_LANDCOVER],
      goals: [
        loadGoal('leshan-dem', '加载乐山三江汇流研究区 DEM', 'leshan-dem-30m'),
        loadGoal('leshan-landcover', '加载乐山 2020 年地表覆盖', 'leshan-landcover-2020'),
      ],
      praise: '地形与地表覆盖齐了：一个算危险度，一个算易损性。',
    },
    {
      id: 'leshan-boundary',
      kind: 'intro',
      title: '第二幕 · 平台能算什么、不能算什么',
      narration:
        '防汛办的同志问：「这能当预报用吗？」你摇头：这是给定水位的淹没模拟。能算的是几何与分级，不能算的是过程与概率。',
      tip:
        '能算：淹没面积、淹没体积、最大/平均水深、深度分级、风险各级面积、受淹承灾体。不能算：降雨—径流过程、重现期/频率、流速、到达时间、淹没历时、堤防与管网影响、灾损金额。把这些写进交付说明，不要用模拟值冒充实测值。',
      praise: '边界说清楚了，模拟结果才有被正确使用的可能。',
    },
    {
      id: 'leshan-chain',
      kind: 'guarded',
      title: '第三幕 · 跑通洪水风险链',
      narration:
        '你打开内置的「洪水淹没与风险」链：水文预处理与河网 → HAND 距河高差 → 淹没模拟 → 深度分级 → 风险区划 → 结果汇总。唯一需要你按情景确认的，是河槽以上水深 d0。',
      tip:
        '手动打开模型构建器：顶部菜单「模型构建器」→ 选择「洪水淹没与风险」。教学模式以内嵌窗口打开时，该入口可能看不到；这时在独立浏览器窗口打开平台，再从顶部菜单进入。绑定：DEM=乐山三江汇流研究区 DEM；土地利用类别栅格=乐山研究区 2020 年地表覆盖。把水位 d0 从默认 2 m 改成你设定的情景值（例如 3 m，本情景唯一需要调整的参数），河网阈值、分级级数与方法保持默认，然后执行整条链。执行到「风险区划」时若弹出确认，按提示确认继续。预期得到：河网、HAND、淹没范围与深度、深度分级、风险区划和洪水评估结论。',
      goals: [
        {
          id: 'leshan-d0',
          label: '调整一次水位 d0（本情景唯一可调参数）',
          actions: ['CHAIN_PARAM_CHANGE'],
          mode: 'event',
          exact: { chainId: 'flood-risk', paramKey: 'd0' },
        },
        chainGoal('leshan-hydrology', '完成「水文预处理与河网」', 'hydrology'),
        chainGoal('leshan-hand', '完成「HAND 距河高差」', 'hand'),
        chainGoal('leshan-inundation', '完成「淹没模拟」', 'inundation'),
        chainGoal('leshan-depth', '完成「深度分级」', 'depth-class'),
        chainGoal('leshan-risk', '完成「风险区划」', 'risk-zone'),
        chainGoal('leshan-summary', '完成「结果汇总」', 'summary'),
      ],
      praise: '从 DEM 到风险区划，每一步都能回看输入和参数。',
    },
    {
      id: 'leshan-deliver',
      kind: 'guarded',
      title: '第四幕 · 读结果并出图',
      narration:
        '结果卡给出淹没面积、体积、最大水深与各级风险面积。你又在灾害评估面板看了看受淹的居民点、建成区与道路——这些是承灾体，不是损失金额。',
      tip:
        '先读结果汇总：淹没面积、淹没体积、最大/平均水深、深度各级面积、风险各级占比。再到灾害评估面板查看受淹承灾体（该面板只作操作指引，平台不对它单独判定）。最后进入布局视图，加标题、图例、比例尺与指北针，导出 PNG，并在图上注明“情景模拟、非官方受淹面积”。',
      goals: [
        {
          id: 'leshan-export',
          label: '导出洪水风险布局图（PNG 或打印）',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
        },
      ],
      praise: '数字、图面和前提写在一起，这才是一份能交的评估。',
    },
    {
      id: 'leshan-finale',
      kind: 'finale',
      title: '收官 · 交一份说清前提的评估',
      narration:
        '你把评估交上去：给定 d0 的情景下，哪些片区会淹、淹多深、哪类用地风险最高；同时用一页纸写明它不能回答什么——没有降雨—径流，没有重现期，没有流速和到达时间，也没有灾损金额。',
      praise: '你完成了乐山洪水灾害评估：算得清，也说得清边界。',
    },
  ],
  finaleTitle: '乐山三江汇流洪水风险评估',
  finaleReport:
    '你以 30 m DEM 与 2020 年地表覆盖为输入，先做水文预处理与 HAND，再在给定河槽以上水深 d0 的情景下模拟淹没范围与深度，完成深度分级、风险区划与结果汇总，最后出一张带前提说明的风险图。成果能回答“给定水位下淹到哪、淹多深、哪类用地风险最高”；不能回答降雨—径流过程、重现期、流速/到达时间/历时、堤防与管网影响和灾损金额——这些都在结论里如实标注。本案例配套教学网站第 7 节《乐山三江汇流洪水风险》。',
  finaleHighlights: [
    '加载乐山 DEM 与 2020 年地表覆盖，建立同一像元网格',
    '跑通「洪水淹没与风险」链：河网 → HAND → 淹没 → 分级 → 风险 → 汇总',
    '只调整水位 d0，其余参数保持默认，保证情景可复核',
    '读取淹没面积/体积/最大水深/风险各级面积，并查看受淹承灾体',
    '布局图注明“情景模拟、非官方受淹面积”，不冒充预报或实测',
  ],
};
