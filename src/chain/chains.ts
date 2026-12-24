import type { Layer } from '../types';
import type { ChainTemplate } from './types';
import { suggestContourInterval } from '../utils/demRenderer';
import { symbolNodeInputs, symbolNodeOutputs, symbolNodeParams } from './symbologyNode';

/** 三条 P0 默认任务链（对应 specs/task-chain/chains.md 第 1/2/4 条） */

const demInput = {
  kind: 'dem' as const,
  required: true,
  label: 'DEM 高程数据',
  hint: '可由上游导入，或使用示例数据；地形/水文/等高线都以它为唯一高程来源。',
};

const findFirstDem = (layers: Layer[]): Layer | undefined => layers.find((l) => l.type === 'dem' && l.demData);

export const contourMapChain: ChainTemplate = {
  id: 'contour-map',
  title: '等高线制图',
  goal: '把一份 DEM 做成可读、可打印的等高线专题图',
  audience: '教学、规划前期底图',
  honesty:
    '等高线由 DEM 等值抽取得到，精度不会超过 DEM 本身；等高距只改变表达密度，不改变地形。',
  cannotClaim:
    '不能把插值生成的 DEM 当作实测地形；不能声称等高线精度高于原始 DEM；出图美观不等于数据精度提升。',
  intentTags: ['等高线', '地形图', '制图', '专题图', '等高距', '地势表达', '教学制图'],
  steps: [
    {
      id: 'render',
      title: '地形底图渲染',
      tool: 'dem-render',
      role: 'compute',
      purpose: '先把高程面渲染成底图，为等高线提供可读的地形背景。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'base', kind: 'raster-continuous', name: '地形底图' }],
      params: [
        {
          key: 'style',
          label: '渲染方式',
          kind: 'select',
          default: 'composite',
          options: [
            { value: 'composite', label: '综合（高程 + 晕渲）' },
            { value: 'elevation', label: '高程配色' },
            { value: 'hillshade', label: '晕渲' },
          ],
          help: '综合渲染同时保留高程色与立体感，适合叠等高线读图。',
          effect: '晕渲越强立体感越好，但会夸大起伏。',
        },
      ],
      invalidates: [],
      guideKey: 'dem-render',
    },
    {
      id: 'contour',
      title: '生成等高线',
      tool: 'dem-contour',
      role: 'compute',
      purpose: '按等高距从 DEM 抽取等值线，得到后续符号化与标注的线要素。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'contours', kind: 'vector-line', name: '等高线' }],
      params: [
        {
          key: 'interval',
          label: '等高距（m，0=自动）',
          kind: 'number',
          default: '0',
          min: 0,
          help: '留 0 时按 DEM 高差自动取建议值（约 10 条线），避免线过密或过稀；也可手填，例如 10。',
          effect: '调小：线更密、细节更多、可读性下降且计算更慢；调大：线更稀、趋势更清晰。',
        },
      ],
      invalidates: ['symbolize', 'label', 'layout'],
      guideKey: 'dem-contour',
    },
    {
      id: 'symbolize',
      title: '符号化（八类）',
      tool: 'symbol',
      role: 'compute',
      purpose:
        '按单一/唯一值/分级色彩/分级符号/比例/点密度/图标/组合八类符号表达图层，参数与符号面板同一套结构。',
      inputs: symbolNodeInputs(),
      outputs: symbolNodeOutputs(),
      params: symbolNodeParams(),
      invalidates: ['label', 'layout'],
    },
    {
      id: 'label',
      title: '标注高程',
      tool: 'label',
      role: 'compute',
      purpose: '沿等高线放置高程注记，让读图不依赖图例换算。',
      inputs: {
        lines: {
          kind: 'vector-line',
          required: true,
          label: '等高线图层',
          hint: '来自「生成等高线」；标注会按间隔抽样放置。',
          autoFrom: 'contour',
        },
      },
      outputs: [{ slot: 'labeled', kind: 'vector-line', name: '等高线（带注记）' }],
      params: [
        {
          key: 'every',
          label: '标注间隔（每隔 N 条）',
          kind: 'number',
          default: '8',
          min: 1,
          max: 100,
          help: '默认每 8 条线放一个注记，避免标注打架。',
          effect: '调小：注记更密、更易重叠。',
        },
        {
          key: 'fontSize',
          label: '注记字号（px）',
          kind: 'number',
          default: '12',
          min: 8,
          max: 24,
          help: '12 px 在 A4 出图中可读。',
        },
      ],
      invalidates: ['layout'],
    },
    {
      id: 'layout',
      title: '布局出图',
      tool: 'layout',
      role: 'ui',
      purpose: '把底图、等高线与注记组合成正式版面，加入图例、比例尺与指北针。',
      inputs: {
        layers: {
          kind: 'vector-any',
          required: false,
          label: '可见图层',
          hint: '布局会读取当前可见图层生成图例；至少需要 1 个。',
        },
      },
      outputs: [{ slot: 'map', kind: 'layout', name: '布局图' }],
      params: [],
      invalidates: [],
      uiPanel: 'layout',
    },
  ],
  initialParams(layers) {
    const dem = findFirstDem(layers);
    // 打开链时若还没有 DEM，必须回落到 0（执行时按真实高差自动定等高距）；
    // 固定写 10 会在稍后载入的高分辨率 DEM 上产生上百层级，直接卡死主线程。
    const interval = dem?.demData?.stats?.range ? suggestContourInterval(dem.demData.stats.range) : 0;
    return {
      contour: { interval: String(interval) },
      // 等高线默认按高程做分级色彩：开箱即得可读的专题图，同时演示八类符号节点。
      symbolize: { mode: 'graduated', field: 'elevation', method: 'jenks', classes: '5', ramp: 'viridis' },
    };
  },
};

export const terrainBasicChain: ChainTemplate = {
  id: 'terrain-basic',
  title: '地形基础分析',
  goal: '从同一份 DEM 派生坡度、坡向与起伏度，并按需做地形剖面',
  audience: '教学、科研、规划',
  honesty: '所有因子都从同一份 DEM 派生；坡度对分辨率敏感，粗 DEM 会低估陡坡。',
  cannotClaim: '不能声称坡度/坡向精度高于 DEM；平坦区坡向无意义；起伏度不能替代地貌分类。',
  intentTags: ['坡度', '坡向', '起伏度', '起伏', '地形剖面', '地形因子', '陡坡', '太陡', '坡度坡向', '地形分析', '选址'],
  steps: [
    {
      id: 'slope',
      title: '坡度',
      tool: 'slope',
      role: 'compute',
      purpose: '计算地表坡度，用于判断陡坡、工程适宜性与水土流失风险。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'slope', kind: 'raster-continuous', name: '坡度' }],
      params: [],
      invalidates: [],
      guideKey: 'slope',
    },
    {
      id: 'aspect',
      title: '坡向',
      tool: 'aspect',
      role: 'compute',
      purpose: '计算坡面朝向，用于光照、植被与雪线分析。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'aspect', kind: 'raster-continuous', name: '坡向' }],
      params: [],
      invalidates: [],
      guideKey: 'aspect',
    },
    {
      id: 'relief',
      title: '起伏度',
      tool: 'relief',
      role: 'compute',
      purpose: '用邻域高差衡量局部地形起伏，辅助地貌与易发性分析。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'relief', kind: 'raster-continuous', name: '起伏度' }],
      params: [
        {
          key: 'radius',
          label: '邻域半径（像元）',
          kind: 'number',
          default: '1',
          min: 1,
          max: 10,
          help: '半径 1 表示 3×3 窗口，反映局部起伏。',
          effect: '调大：结果更平滑，但会掩盖小尺度地形。',
        },
      ],
      invalidates: [],
    },
    {
      id: 'profile',
      title: '地形剖面（可选）',
      tool: 'dem-profile',
      role: 'compute',
      purpose: '沿指定剖面线采样高程，直观查看地形起伏。',
      inputs: {
        dem: demInput,
        line: {
          kind: 'vector-line',
          required: false,
          label: '剖面线',
          hint: '可选：没有剖面线时本步会跳过，不影响前三个因子。',
        },
      },
      outputs: [{ slot: 'profile', kind: 'table', name: '剖面曲线' }],
      params: [
        {
          key: 'samples',
          label: '采样点数',
          kind: 'number',
          default: '120',
          min: 10,
          max: 2000,
          help: '点数越多曲线越平滑，但不会增加真实精度。',
        },
      ],
      invalidates: [],
      optional: true,
      guideKey: 'dem-profile',
    },
  ],
};

export const floodRiskChain: ChainTemplate = {
  id: 'flood-risk',
  title: '洪水淹没与风险',
  goal: '给定水位情景，计算淹没范围/深度/面积，并叠土地利用做风险区划',
  audience: '教学、规划（科研需率定）',
  honesty:
    '这是基于 DEM 与 HAND 的情景模拟，未经实测水文资料率定，不是洪水预报；土地利用易损性为教学权重。',
  cannotClaim:
    '不能给绝对重现期；不能作为赔付或规划审批依据；无土地利用时只能给淹没范围与深度，不能给风险等级。',
  intentTags: ['洪水', '淹没', '内涝', '水深', '水位', '洪水风险', '风险区划', '易损性', 'hand'],
  steps: [
    {
      id: 'hydrology',
      title: '水文预处理与河网',
      tool: 'hydro-stream',
      role: 'compute',
      purpose: '填洼 → 流向 → 汇流 → 河网，得到 HAND 所需的河道位置。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'stream', kind: 'raster-continuous', name: '河网' }],
      params: [
        {
          key: 'threshold',
          label: '河网阈值（像元）',
          kind: 'number',
          default: '1000',
          min: 1,
          help: '汇流累积超过该值才判为河道；阈值越大河网越稀。',
          effect: '调小：河网更密；调大：只保留主河道。',
        },
      ],
      invalidates: ['hand', 'inundation', 'depth-class', 'risk-zone', 'summary'],
      guideKey: 'hydro-stream',
    },
    {
      id: 'hand',
      title: 'HAND 距河高差',
      tool: 'hydro-hand',
      role: 'compute',
      purpose: '计算每个像元相对最近河道的高差，作为淹没判据。',
      inputs: {
        dem: demInput,
        stream: {
          kind: 'raster-continuous',
          required: true,
          label: '河网',
          hint: '来自上一步；HAND 无河网无法计算。',
          autoFrom: 'hydrology',
        },
      },
      outputs: [{ slot: 'hand', kind: 'raster-continuous', name: 'HAND' }],
      params: [],
      invalidates: ['inundation', 'depth-class', 'risk-zone', 'summary'],
      guideKey: 'hydro-hand',
    },
    {
      id: 'inundation',
      title: '淹没模拟',
      tool: 'hydro-inundation',
      role: 'compute',
      purpose: '给定河槽以上水深 d0，算淹没范围、深度、面积与体积。',
      inputs: {
        hand: {
          kind: 'raster-continuous',
          required: true,
          label: 'HAND',
          hint: '来自上一步；HAND 失效时本步会重算。',
          autoFrom: 'hand',
        },
      },
      outputs: [
        { slot: 'depth', kind: 'raster-continuous', name: '淹没深度' },
        { slot: 'mask', kind: 'raster-categorical', name: '淹没范围' },
      ],
      params: [
        {
          key: 'd0',
          label: '河槽以上水深 d0（m）',
          kind: 'number',
          default: '2',
          min: 0.01,
          max: 200,
          help: '水面高程 = 河道基准高程 + d0，比绝对水位更易解释。',
          effect: '调大：淹没范围与深度增加。',
        },
      ],
      invalidates: ['depth-class', 'risk-zone', 'summary'],
      guideKey: 'hydro-inundation',
    },
    {
      id: 'depth-class',
      title: '深度分级',
      tool: 'flood-depth-class',
      role: 'compute',
      purpose: '把连续水深分成可读的等级，用于风险危险度计算。',
      inputs: {
        depth: {
          kind: 'raster-continuous',
          required: true,
          label: '淹没深度',
          hint: '来自淹没模拟。',
          autoFrom: 'inundation',
        },
      },
      outputs: [{ slot: 'classes', kind: 'raster-categorical', name: '深度分级' }],
      params: [
        {
          key: 'levels',
          label: '级数',
          kind: 'number',
          default: '4',
          min: 2,
          max: 12,
          help: '允许 2–12 级；教学建议 4–5 级。',
          effect: '调大：分级更细、图例更长。',
        },
        {
          key: 'method',
          label: '分级方法',
          kind: 'select',
          default: 'equal',
          options: [
            { value: 'equal', label: '等间距' },
            { value: 'jenks', label: 'Jenks 自然断点' },
            { value: 'quantile', label: '分位数' },
          ],
          help: '等间距便于跨情景比较；Jenks 更贴合当前分布。',
        },
      ],
      invalidates: ['risk-zone', 'summary'],
      guideKey: 'flood-depth-class',
    },
    {
      id: 'risk-zone',
      title: '风险区划',
      tool: 'flood-risk-zoning',
      role: 'compute',
      purpose: '危险度（深度等级）× 易损性（土地利用）得到风险等级。',
      inputs: {
        classes: {
          kind: 'raster-categorical',
          required: true,
          label: '深度分级',
          hint: '来自上一步。',
          autoFrom: 'depth-class',
        },
        landuse: {
          kind: 'raster-categorical',
          required: true,
          label: '土地利用类别栅格',
          hint: '需带分类码值（如 GlobeLand30 的 10/20/80）。可自行导入；没有时请停在淹没结果，不要用示例顶替。',
        },
      },
      outputs: [{ slot: 'risk', kind: 'raster-categorical', name: '洪水风险区划' }],
      params: [],
      invalidates: ['summary'],
      needsDecision: true,
      guideKey: 'flood-risk-zoning',
    },
    {
      id: 'summary',
      title: '结果汇总',
      tool: 'summary',
      role: 'compute',
      purpose: '把淹没面积、各级面积与风险占比转成可读结论，并做数值勾稽。',
      inputs: {
        depth: {
          kind: 'raster-continuous',
          required: false,
          label: '淹没深度',
          hint: '接「淹没模拟」的淹没深度；用于汇总淹没面积与体积。',
          autoFrom: 'inundation',
        },
        classes: {
          kind: 'raster-categorical',
          required: false,
          label: '深度分级',
          hint: '接「深度分级」；用于勾稽各级面积合计。',
          autoFrom: 'depth-class',
        },
        risk: {
          kind: 'raster-categorical',
          required: false,
          label: '风险区划',
          hint: '接「风险区划」；用于风险面积占比与主要风险地类。',
          autoFrom: 'risk-zone',
        },
      },
      outputs: [{ slot: 'report', kind: 'table', name: '洪水评估结论' }],
      params: [],
      invalidates: [],
      // 汇总必须有输入才能写结论，但不是必填端口；显式 false 避免被派生成「可跳过」
      optional: false,
      guideKey: 'flood-hydrology',
    },
  ],
};

/**
 * 建德新安江泄漏情景（specs/teaching-site/factory-leak-scenario.md 第 8.1 节）
 *
 * 9 步主链，全部使用既有工具，不改执行器与输出命名：
 * - 缓冲只保留 1 个节点、固定绑定预置真实河道线，绕开「缓冲区」同名覆盖；
 * - 分区统计不进学生自建链（缺结果卡归属参数会报错）；
 * - 叠加 → 裁剪用 autoFrom 连好依赖，面积口径以研究区为准。
 */
export const leakResponseChain: ChainTemplate = {
  id: 'jiande-leak',
  title: '建德泄漏排查',
  goal: '从事故点出发，圈出沿江排查范围，列出下游敏感点，并出图交卷',
  audience: '教学、应急演练',
  honesty:
    '排查范围是按「真实河道线 500 m 缓冲 + 事故点 1 km 圈」并集再裁到研究区的范围，不是污染范围；浓度、到达时间与真实污染边界只能等实测。',
  cannotClaim:
    '不能把排查范围当成污染带；不能给浓度或到达时间；直线距离不等于沿河距离；点位清单不含带内落点判定。',
  intentTags: ['泄漏', '事故', '排查', '缓冲区', '周边检索', '敏感点', '应急', '河流', '水厂', '建德'],
  steps: [
    {
      id: 'extract-stream',
      title: '提取河流',
      tool: 'hydro-stream',
      role: 'compute',
      purpose: '用高程提河网，和真实河道对照，先判断哪条是主河道。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'stream', kind: 'raster-continuous', name: '河网' }],
      params: [
        {
          key: 'threshold',
          label: '河网阈值（像元）',
          kind: 'number',
          default: '3000',
          min: 1,
          help: '本情景按设计取 3000，只保留主河道，便于与预置真实河道线对照。',
          effect: '调小：支流更多、河网更密；调大：只剩干流。',
        },
      ],
      invalidates: [],
      guideKey: 'hydro-stream',
    },
    {
      id: 'stream-vector',
      title: '河网矢量化',
      tool: 'hydro-stream2feature',
      role: 'compute',
      purpose: '把提取出的栅格河网转成线，和预置真实河道线叠在一起比较走向。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'stream_vec', kind: 'vector-line', name: '河网矢量' }],
      params: [
        {
          key: 'threshold',
          label: '河网阈值（像元）',
          kind: 'number',
          default: '3000',
          min: 1,
          help: '与「提取河流」保持一致，避免两套河网对不上。',
          effect: '调小：线更多更碎；调大：只保留干流。',
        },
      ],
      invalidates: [],
    },
    {
      id: 'buffer',
      title: '沿河排查带',
      tool: 'buffer',
      role: 'compute',
      purpose: '对预置真实河道线做两侧各 500 m 缓冲，得到沿江排查带。',
      inputs: {
        features: {
          // 端口类型以 toolCatalog 为准（buffer 声明 vector-any）；「只绑真实河道线」由 hint 约束，
          // 否则图编辑器编译回链时会丢失收窄，造成内置链往返结构不等价。
          kind: 'vector-any',
          required: true,
          label: '待缓冲图层',
          hint: '绑定预置的「新安江—富春江主河道线」；不要绑全河网或上游河段，本链只允许这一个缓冲节点。',
        },
      },
      outputs: [{ slot: 'buffer', kind: 'vector-polygon', name: '缓冲区' }],
      params: [
        {
          key: 'distance',
          label: '缓冲距离',
          kind: 'number',
          default: '500',
          min: 0.001,
          required: true,
          help: '本情景取 500 m，单位在下一项选「米」。',
          effect: '调大：排查带更宽、面积增长很快。',
        },
        {
          key: 'unit',
          label: '距离单位',
          kind: 'select',
          default: 'meters',
          required: true,
          options: [
            { value: 'meters', label: '米' },
            { value: 'kilometers', label: '千米' },
            { value: 'miles', label: '英里' },
            { value: 'feet', label: '英尺' },
          ],
          help: '统一换算成米后计算。',
        },
        {
          key: 'dissolve',
          label: '融合重叠区域',
          kind: 'checkbox',
          default: 'true',
          help: '必须融合，否则重叠段面积会重复计算。',
        },
        {
          key: 'side',
          label: '单双侧',
          kind: 'select',
          default: 'both',
          advanced: true,
          options: [
            { value: 'both', label: '双侧' },
            { value: 'left', label: '左侧（仅线）' },
            { value: 'right', label: '右侧（仅线）' },
          ],
          help: '平台不能自动判上下游，这里取双侧，课堂上再讨论只留下游会怎样。',
        },
      ],
      invalidates: ['overlay', 'clip', 'layout'],
      guideKey: 'buffer',
    },
    {
      id: 'roi',
      title: '设定排查圈',
      tool: 'roi-define',
      role: 'compute',
      purpose: '以事故点为中心画 1 km 圆，覆盖临江岸段与近岸设施。',
      inputs: {
        region: {
          kind: 'vector-polygon',
          required: false,
          label: '已有区域图层（可选）',
          hint: '留空即按下方中心与半径生成；绑定面图层会忽略形状参数。',
        },
      },
      outputs: [{ slot: 'region', kind: 'vector-polygon', name: 'ROI 区域' }],
      params: [
        {
          key: 'name',
          label: '区域名称',
          kind: 'text',
          default: '事故点排查圈',
          help: '同名区域重复执行只覆盖、不堆叠。',
        },
        {
          key: 'shape',
          label: '形状',
          kind: 'select',
          default: 'circle',
          options: [
            { value: 'rect', label: '矩形' },
            { value: 'circle', label: '圆形' },
          ],
          help: '本情景用圆形。',
        },
        {
          key: 'centerLng',
          label: '中心经度',
          kind: 'number',
          default: '119.2963',
          help: '预置事故点（119.2963, 29.4725），EPSG:4326。',
        },
        {
          key: 'centerLat',
          label: '中心纬度',
          kind: 'number',
          default: '29.4725',
          help: '预置事故点，EPSG:4326。',
        },
        {
          key: 'radius',
          label: '圆形半径（m）',
          kind: 'number',
          default: '1000',
          min: 1,
          help: '本情景取 1000 m。',
        },
      ],
      invalidates: ['overlay', 'clip', 'layout'],
      guideKey: 'roi-define',
    },
    {
      id: 'overlay',
      title: '圈 + 带并集',
      tool: 'vector-overlay',
      role: 'compute',
      purpose: '把 1 km 排查圈与沿河排查带合并成一张排查范围面。',
      inputs: {
        // 端口类型以 toolCatalog 为准（vector-overlay 声明 vector-any）；收窄成 vector-polygon
        // 会在图编辑器编译回链时丢失，造成内置链往返结构不等价。
        a: {
          kind: 'vector-any',
          required: true,
          label: '图层 A',
          hint: '接上一步「设定排查圈」。',
          autoFrom: 'roi',
        },
        b: {
          kind: 'vector-any',
          required: true,
          label: '图层 B',
          hint: '接「沿河排查带」的缓冲区。',
          autoFrom: 'buffer',
        },
      },
      outputs: [{ slot: 'overlay', kind: 'vector-any', name: '叠加结果' }],
      params: [
        {
          key: 'operation',
          label: '叠加运算',
          kind: 'select',
          default: 'union',
          required: true,
          options: [
            { value: 'intersect', label: '求交（A ∩ B）' },
            { value: 'union', label: '并集（A ∪ B）' },
            { value: 'difference', label: '差集（A − B）' },
          ],
          help: '本情景要并集：事故点周边和沿江带都要管。',
        },
        {
          key: 'tolerance',
          label: '吸附容差（m）',
          kind: 'number',
          default: '0.01',
          min: 0,
          advanced: true,
          group: 'precision',
          help: '按该容差吸附坐标，减少碎片。',
        },
        {
          key: 'joinAttributes',
          label: '连接属性',
          kind: 'select',
          default: 'index-only',
          advanced: true,
          group: 'output',
          options: [
            { value: 'index-only', label: '只保留 A 字段' },
            { value: 'all', label: '回填 B 字段（b_ 前缀）' },
          ],
          help: '保留 A 侧字段即可。',
        },
      ],
      invalidates: ['clip', 'layout'],
    },
    {
      id: 'clip',
      title: '裁到研究区',
      tool: 'vector-clip',
      role: 'compute',
      purpose: '把排查范围裁到研究区边界内，保证面积口径一致。',
      inputs: {
        // 同 buffer / overlay：待裁剪图层按 toolCatalog 的 vector-any 声明，
        // 裁剪边界仍是面口；否则编译回链时端口类型会被目录值覆盖。
        input: {
          kind: 'vector-any',
          required: true,
          label: '待裁剪图层',
          hint: '接「圈 + 带并集」的叠加结果。',
          autoFrom: 'overlay',
        },
        clip: {
          kind: 'vector-polygon',
          required: true,
          label: '裁剪边界',
          hint: '绑定预置的「研究区」面。',
        },
      },
      outputs: [{ slot: 'clipped', kind: 'vector-any', name: '裁剪结果' }],
      params: [
        {
          key: 'tolerance',
          label: '吸附容差（m）',
          kind: 'number',
          default: '0.01',
          min: 0,
          advanced: true,
          group: 'precision',
          help: '按该容差吸附坐标，减少碎片。',
        },
        {
          key: 'joinAttributes',
          label: '连接属性',
          kind: 'select',
          default: 'index-only',
          advanced: true,
          group: 'output',
          options: [
            { value: 'index-only', label: '只保留 A 字段' },
            { value: 'all', label: '回填 B 字段（b_ 前缀）' },
          ],
          help: '研究区边界不需要带回属性。',
        },
      ],
      invalidates: ['layout'],
      guideKey: 'vector-clip',
    },
    {
      id: 'nearby',
      title: '敏感点清单',
      tool: 'poi-nearby',
      role: 'compute',
      purpose: '以事故点为圆心检索 100 km 内敏感点，按直线距离排序，得到处置先后清单。',
      inputs: {
        poi: {
          kind: 'vector-point',
          required: true,
          label: '中心点 / POI 图层',
          hint: '绑定预置「情景点位」；圆心取图层第一个要素（事故点），类别字段必须是 category。',
        },
      },
      outputs: [{ slot: 'nearby', kind: 'table', name: '周边点表' }],
      params: [
        {
          key: 'radius',
          label: '搜索半径（m）',
          kind: 'number',
          default: '100000',
          min: 1,
          help: '本情景取 100000 m（100 km），覆盖桐庐、富阳两个水厂。',
        },
        {
          key: 'limit',
          label: '最多返回',
          kind: 'number',
          default: '20',
          min: 1,
          help: '按距离升序截断。',
        },
        {
          key: 'sameLayerOnly',
          label: '仅同图层检索',
          kind: 'checkbox',
          default: 'true',
          help: '只检索绑定的情景点位图层，避免混入其他 POI。',
        },
      ],
      invalidates: ['layout'],
      guideKey: 'poi-nearby',
    },
    {
      id: 'slope',
      title: '坡度',
      tool: 'slope',
      role: 'compute',
      purpose: '看事故点岸坡与城区段、山区段的陡缓差异，辅助判断上岸与入河风险。',
      inputs: { dem: demInput },
      outputs: [{ slot: 'slope', kind: 'raster-continuous', name: '坡度' }],
      params: [],
      invalidates: [],
      guideKey: 'slope',
    },
    {
      id: 'layout',
      title: '布局出图',
      tool: 'layout',
      role: 'ui',
      purpose: '把排查范围、敏感点与底图组合成带图例、比例尺、指北针的交付图。',
      inputs: {
        layers: {
          kind: 'vector-any',
          required: false,
          label: '可见图层',
          hint: '布局读取当前可见图层生成图例；至少保留排查范围与敏感点。',
        },
      },
      outputs: [{ slot: 'map', kind: 'layout', name: '布局图' }],
      params: [],
      invalidates: [],
      uiPanel: 'layout',
    },
  ],
  initialParams() {
    return {
      'extract-stream': { threshold: '3000' },
      'stream-vector': { threshold: '3000' },
      buffer: { distance: '500', unit: 'meters', dissolve: 'true', side: 'both' },
      roi: {
        name: '事故点排查圈',
        shape: 'circle',
        centerLng: '119.2963',
        centerLat: '29.4725',
        radius: '1000',
      },
      overlay: { operation: 'union', tolerance: '0.01', joinAttributes: 'index-only' },
      clip: { tolerance: '0.01', joinAttributes: 'index-only' },
      nearby: { radius: '100000', limit: '20', sameLayerOnly: 'true' },
    };
  },
};

export const CHAIN_TEMPLATES: ChainTemplate[] = [
  contourMapChain,
  terrainBasicChain,
  floodRiskChain,
  leakResponseChain,
];

export function getChainTemplate(id: string): ChainTemplate | undefined {
  return CHAIN_TEMPLATES.find((c) => c.id === id);
}
