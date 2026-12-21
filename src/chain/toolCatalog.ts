/**
 * 图编辑器工具目录
 *
 * 三档：
 *   A 分析节点 — execStatus 'ready'，在 executors.ts 有真实 case
 *   B 辅助节点 — execStatus 'helper'，同样可执行，但通过 cardToolOf 借用结果卡
 *   C 占位节点 — execStatus 'not-wired'，默认隐藏，可放置但不可连线/执行
 *
 * 硬规则：任何新工具要进图，路径固定为「先在 executors.ts 加 case，再在此登记」。
 * 不允许"图里能拖、执行时走 default 报错"。
 *
 * 端口的 label / hint 与 chains.ts 保持一致，保证内置链往返转换后契约文本不变。
 */
import type { DataRequirement, SlotKind, StepOutput, StepParamSpec } from './types';
import { ANALYSIS_GUIDES, ANALYSIS_TOOL_CATEGORY, type AnalysisToolCategory } from '../analysis/analysisGuides';
import { symbolNodeInputs, symbolNodeOutputs, symbolNodeParams } from './symbologyNode';

export type ExecStatus = 'ready' | 'helper' | 'not-wired';

export interface ToolNodeSpec {
  tool: string;
  category: AnalysisToolCategory;
  title: string;
  icon?: string;
  /** 一句话用途，用于工具库 */
  summary: string;
  inputs: Record<string, DataRequirement>;
  outputs: StepOutput[];
  params: StepParamSpec[];
  execStatus: ExecStatus;
  /** not-wired 时给原因 */
  execNote?: string;
}

const req = (
  kind: SlotKind,
  label: string,
  hint: string,
  required = true
): DataRequirement => ({ kind, required, label, hint });

const DEM_INPUT = (): DataRequirement => ({
  kind: 'dem',
  required: true,
  label: 'DEM 高程数据',
  hint: '可由上游导入，或使用示例数据；地形/水文/等高线都以它为唯一高程来源。',
});

const helpers: ToolNodeSpec[] = [
  {
    tool: 'symbol',
    category: 'terrain',
    title: '符号化（八类）',
    icon: '✏️',
    summary:
      '单一/唯一值/分级色彩/分级符号/比例/点密度/图标/组合八类符号，与「符号化」面板同一套结构与参数。',
    inputs: symbolNodeInputs(),
    outputs: symbolNodeOutputs(),
    params: symbolNodeParams(),
    execStatus: 'helper',
  },
  {
    tool: 'label',
    category: 'terrain',
    title: '标注高程',
    icon: '🔤',
    summary: '沿等高线放置高程注记（借用等高线结果卡）',
    inputs: {
      lines: req('vector-line', '等高线图层', '来自「生成等高线」；标注会按间隔抽样放置。'),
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
    execStatus: 'helper',
  },
  {
    tool: 'layout',
    category: 'terrain',
    title: '布局出图',
    icon: '🗺️',
    summary: '把可见图层组合成正式版面，加入图例、比例尺与指北针',
    inputs: {
      layers: req('vector-any', '可见图层', '布局会读取当前可见图层生成图例；至少需要 1 个。', false),
    },
    outputs: [{ slot: 'map', kind: 'layout', name: '布局图' }],
    params: [],
    execStatus: 'helper',
  },
  {
    tool: 'relief',
    category: 'terrain',
    title: '起伏度',
    icon: '⛰️',
    summary: '用邻域高差衡量局部地形起伏（借用坡度结果卡）',
    inputs: { dem: DEM_INPUT() },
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
    execStatus: 'helper',
  },
  {
    tool: 'summary',
    category: 'disaster',
    title: '结果汇总',
    icon: '📊',
    summary: '把关键指标转成可读结论并做数值勾稽（借用洪水水文结果卡）',
    // 汇总必须能接收上游成果，否则节点只有输出端口、任何线都连不进去。
    // 三个输入都非必填：任一上游成果在，汇总就能写结论。
    inputs: {
      depth: req('raster-continuous', '淹没深度', '接「淹没模拟」的淹没深度；用于汇总淹没面积与体积。', false),
      classes: req('raster-categorical', '深度分级', '接「深度分级」；用于勾稽各级面积合计。', false),
      risk: req('raster-categorical', '风险区划', '接「风险区划」；用于风险面积占比与主要风险地类。', false),
    },
    outputs: [{ slot: 'report', kind: 'table', name: '洪水评估结论' }],
    params: [],
    execStatus: 'helper',
  },
];

const readySpecs: ToolNodeSpec[] = [
  {
    tool: 'data-input',
    category: 'vector',
    title: '导入数据',
    icon: '📥',
    summary: '把工程里已导入的点/线/面图层声明为流程数据源，并标注预期产出',
    inputs: {
      source: req(
        'vector-any',
        '数据源图层',
        '从已导入的点/线/面图层中选择（下拉里只列类型兼容的图层）；本节点只做流程入口声明，不复制数据。'
      ),
    },
    outputs: [{ slot: 'data', kind: 'vector-any', name: '数据（矢量）' }],
    params: [
      {
        key: 'expect',
        label: '预期产出',
        kind: 'text',
        default: '矢量数据',
        help: '写清这条数据在流程里的用途或预期形态，例如「调查区边界（面），用于裁切因子栅格」。',
        effect: '只影响节点说明与结果卡文字，不改变数据本身。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'dem-render',
    category: 'terrain',
    title: '地形底图渲染',
    icon: '🎨',
    summary: '把高程面渲染成底图，为等高线提供可读的地形背景',
    inputs: { dem: DEM_INPUT() },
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
    execStatus: 'ready',
  },
  {
    tool: 'dem-contour',
    category: 'terrain',
    title: '生成等高线',
    icon: '〰️',
    summary: '按等高距从 DEM 抽取等值线',
    inputs: { dem: DEM_INPUT() },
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
    execStatus: 'ready',
  },
  {
    tool: 'slope',
    category: 'terrain',
    title: '坡度',
    icon: '📐',
    summary: '计算地表坡度，用于判断陡坡与工程适宜性',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'slope', kind: 'raster-continuous', name: '坡度' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'aspect',
    category: 'terrain',
    title: '坡向',
    icon: '🧭',
    summary: '计算坡面朝向，用于光照与植被分析',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'aspect', kind: 'raster-continuous', name: '坡向' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'dem-profile',
    category: 'terrain',
    title: '地形剖面',
    icon: '📈',
    summary: '沿剖面线采样高程，查看地形起伏',
    inputs: {
      dem: DEM_INPUT(),
      line: req('vector-line', '剖面线', '可选：没有剖面线时本步会跳过，不影响其他因子。', false),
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
    execStatus: 'ready',
  },
  {
    tool: 'hydro-stream',
    category: 'hydro',
    title: '水文预处理与河网',
    icon: '🌊',
    summary: '填洼 → 流向 → 汇流 → 河网，得到 HAND 所需的河道位置',
    inputs: { dem: DEM_INPUT() },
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
    execStatus: 'ready',
  },
  {
    tool: 'hydro-fill',
    category: 'hydro',
    title: '填洼',
    icon: '🕳️',
    summary: '由 DEM 生成填洼深度，消除封闭洼地以便算流向',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'filled', kind: 'raster-continuous', name: '填洼深度' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-flowdir',
    category: 'hydro',
    title: '流向',
    icon: '➡️',
    summary: '在填洼 DEM 上算 D8 流向（单流向法）',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'flowdir', kind: 'raster-continuous', name: 'D8 流向' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-flowacc',
    category: 'hydro',
    title: '汇流累积',
    icon: '🔢',
    summary: '沿流向累计上游像元数，得到汇流累积量',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'flowacc', kind: 'raster-continuous', name: '汇流累计' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-watershed',
    category: 'hydro',
    title: '盆域 / 集水区',
    icon: '🗃️',
    summary: '按出口阈值自动划分盆域，或按指定出口追踪集水区',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'basin', kind: 'raster-categorical', name: '盆域划分' }],
    params: [
      {
        key: 'threshold',
        label: '出口阈值（像元）',
        kind: 'number',
        default: '1000',
        min: 1,
        help: '汇流累积超过该值的像元视为出口，按出口自动划分盆域。',
        effect: '调小：盆域更多更碎；调大：只保留大流域。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-stream2feature',
    category: 'hydro',
    title: '河网矢量化',
    icon: '〰️',
    summary: '把栅格河网转成线矢量，便于叠加与出图',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'stream_vec', kind: 'vector-line', name: '河网矢量' }],
    params: [
      {
        key: 'threshold',
        label: '河网阈值（像元）',
        kind: 'number',
        default: '1000',
        min: 1,
        help: '矢量化前会按该阈值提取栅格河网（与「水文预处理与河网」同口径）。',
        effect: '调小：河段更多；调大：只留主河道。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-hand',
    category: 'hydro',
    title: 'HAND 距河高差',
    icon: '📏',
    summary: '计算每个像元相对最近河道的高差，作为淹没判据',
    inputs: {
      dem: DEM_INPUT(),
      stream: req('raster-continuous', '河网', '来自上一步；HAND 无河网无法计算。'),
    },
    outputs: [{ slot: 'hand', kind: 'raster-continuous', name: 'HAND' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'hydro-inundation',
    category: 'hydro',
    title: '淹没模拟',
    icon: '💧',
    summary: '给定河槽以上水深，算范围 / 深度 / 面积 / 体积',
    inputs: {
      hand: req('raster-continuous', 'HAND', '来自上一步；HAND 失效时本步会重算。'),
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
    execStatus: 'ready',
  },
  {
    tool: 'flood-depth-class',
    category: 'disaster',
    title: '深度分级',
    icon: '🧱',
    summary: '把连续水深分成可读的等级，用于风险危险度计算',
    inputs: {
      depth: req('raster-continuous', '淹没深度', '来自淹没模拟。'),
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
    execStatus: 'ready',
  },
  {
    tool: 'flood-risk-zoning',
    category: 'disaster',
    title: '风险区划',
    icon: '⚠️',
    summary: '危险度（深度等级）× 易损性（土地利用）得到风险等级',
    inputs: {
      classes: req('raster-categorical', '深度分级', '来自上一步。'),
      landuse: req(
        'raster-categorical',
        '土地利用类别栅格',
        '需带分类码值（如 GlobeLand30 的 10/20/80）。可自行导入；没有时请停在淹没结果，不要用示例顶替。'
      ),
    },
    outputs: [{ slot: 'risk', kind: 'raster-categorical', name: '洪水风险区划' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'roi-define',
    category: 'vector',
    title: '设定区域',
    icon: '▣',
    summary: '用矩形/圆形参数或已有 ROI 图层定义分析区域，输出面给下游按区域内数据统计',
    inputs: {
      region: {
        kind: 'vector-polygon',
        required: false,
        label: '已有区域图层（可选）',
        hint: '绑定 ROI / 面图层后以该几何为准，并忽略下方形状参数。',
      },
    },
    outputs: [{ slot: 'region', kind: 'vector-polygon', name: 'ROI 区域' }],
    params: [
      {
        key: 'name',
        label: '区域名称',
        kind: 'text',
        default: 'ROI 区域',
        help: '同名区域重复执行只覆盖、不堆叠。',
      },
      {
        key: 'shape',
        label: '形状',
        kind: 'select',
        default: 'rect',
        options: [
          { value: 'rect', label: '矩形' },
          { value: 'circle', label: '圆形' },
        ],
        help: '矩形按中心 + 宽高 + 旋转；圆形按中心 + 半径（64 边形近似）。',
        effect: '切换形状后只有对应的尺寸参数生效。',
      },
      { key: 'centerLng', label: '中心经度', kind: 'number', default: '110.7422', help: 'EPSG:4326。' },
      { key: 'centerLat', label: '中心纬度', kind: 'number', default: '35.1019', help: 'EPSG:4326。' },
      { key: 'width', label: '矩形宽度（m）', kind: 'number', default: '2000', min: 1, help: '东西向边长。' },
      { key: 'height', label: '矩形高度（m）', kind: 'number', default: '2000', min: 1, help: '南北向边长。' },
      { key: 'rotation', label: '旋转角（°）', kind: 'number', default: '0', min: 0, max: 360, advanced: true, help: '绕中心顺时针旋转。' },
      { key: 'radius', label: '圆形半径（m）', kind: 'number', default: '1000', min: 1, help: '仅 shape=circle 时生效。' },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'poi-mark',
    category: 'vector',
    title: '标记兴趣点',
    icon: '📍',
    summary: '把带名称/类别的点写入 POI 图层，供定位与周边检索使用',
    inputs: {},
    outputs: [{ slot: 'poi', kind: 'vector-point', name: '兴趣点' }],
    params: [
      { key: 'poiLayer', label: 'POI 图层名', kind: 'text', default: '兴趣点', help: '不存在时自动创建；同名点视为同一对象。' },
      { key: 'name', label: '点位名称', kind: 'text', default: '兴趣点', required: true, help: '同名点会被覆盖更新。' },
      { key: 'category', label: '类别', kind: 'text', default: '', help: '如 学校 / 医院 / 避难点。' },
      { key: 'lng', label: '经度', kind: 'number', default: '110.7422', required: true, help: 'EPSG:4326。' },
      { key: 'lat', label: '纬度', kind: 'number', default: '35.1019', required: true, help: 'EPSG:4326。' },
      { key: 'note', label: '备注', kind: 'text', default: '', advanced: true, help: '自由文本。' },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'poi-nearby',
    category: 'vector',
    title: '周边检索',
    icon: '🧭',
    summary: '以输入 POI 为中心，按测地距离过滤排序，输出周边点表（只读）',
    inputs: {
      poi: req('vector-point', '中心点 / POI 图层', '取该图层第一个点作为圆心；网内其他点参与距离排序。'),
    },
    outputs: [{ slot: 'nearby', kind: 'table', name: '周边点表' }],
    params: [
      { key: 'radius', label: '搜索半径（m）', kind: 'number', default: '1000', min: 1, help: '只保留距离 ≤ 半径的点。' },
      { key: 'limit', label: '最多返回', kind: 'number', default: '20', min: 1, help: '按距离升序截断。' },
      {
        key: 'sameLayerOnly',
        label: '仅同图层检索',
        kind: 'checkbox',
        default: 'true',
        help: '取消后会在全部 POI 图层中检索。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'zonal-stats',
    category: 'raster',
    title: '栅格分区统计',
    icon: '🧮',
    summary: '按面要素逐区统计栅格的 count / min / max / mean / std / area',
    inputs: {
      raster: req('raster-continuous', '统计栅格', '要统计的数值栅格（如 DEM、淹没深度）。'),
      zones: req('vector-polygon', '分区面图层', '按面要素逐环提取像元；支持 Polygon / MultiPolygon。'),
    },
    outputs: [{ slot: 'stats', kind: 'table', name: '分区统计表' }],
    params: [
      {
        key: 'writeBack',
        label: '写回分区面属性表',
        kind: 'checkbox',
        default: 'true',
        group: 'output',
        advanced: true,
        help:
          '勾选后把统计值写入 zones 面图层每个要素的属性：字段名规则为 zs_<栅格图层名>_count/min/max/mean/std，' +
          '重复执行只覆盖同名字段，不会产生 mean_1 之类的冗余列。',
        effect: '属性表与保存的工程文件会同步更新；无有效像元的区域写入 count=0、其余统计值为空。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'buffer',
    category: 'vector',
    title: '缓冲区分析',
    icon: '⭕',
    summary: '在米制分析平面上按距离生成缓冲面，支持单双侧、端点/拐角样式与融合',
    inputs: {
      features: req(
        'vector-any',
        '待缓冲图层',
        '点 / 线 / 面均可；缓冲环在分析投影平面上构造，面积按投影平面量算。'
      ),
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
        help: '缓冲半径；单位由「距离单位」决定。',
        effect: '距离越大，缓冲面越宽，面积增长越快。',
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
        help: '距离会统一换算成米后再计算。',
      },
      {
        key: 'dissolve',
        label: '融合重叠区域',
        kind: 'checkbox',
        default: 'true',
        help: '勾选后把相互重叠的缓冲面合并，避免面积重复计算。',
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
        help: '单侧缓冲只对线要素有意义；点/面会按双侧处理。',
      },
      {
        key: 'cap',
        label: '端点样式',
        kind: 'select',
        default: 'round',
        advanced: true,
        options: [
          { value: 'round', label: '圆头' },
          { value: 'flat', label: '平头' },
          { value: 'square', label: '方头' },
        ],
        help: '线要素两端的封口方式。',
      },
      {
        key: 'join',
        label: '拐角样式',
        kind: 'select',
        default: 'round',
        advanced: true,
        options: [
          { value: 'round', label: '圆角' },
          { value: 'miter', label: '尖角' },
          { value: 'bevel', label: '斜角' },
        ],
        help: '折线拐角处的连接方式。',
      },
      {
        key: 'steps',
        label: '整圆分段数',
        kind: 'number',
        default: '128',
        min: 8,
        max: 1024,
        advanced: true,
        group: 'precision',
        help: '圆弧离散精度；越大越圆滑，计算量也越大。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'vector-clip',
    category: 'vector',
    title: '矢量裁剪',
    icon: '✂️',
    summary: '用面图层 B 裁剪图层 A：A 为面时保留落在 B 内的部分，A 为线时按边界切分，A 为点时按内外筛选',
    inputs: {
      input: req('vector-any', '待裁剪图层', '面 / 线 / 点均可；线会在边界处切开，点做内外筛选。'),
      clip: req('vector-polygon', '裁剪边界', '作为边界的面图层，不能与待裁剪图层是同一份数据。'),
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
        help: '拓扑运算前按该容差吸附坐标，减少碎片。',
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
        help: '是否把边界图层的属性带回结果。',
      },
      {
        key: 'keepEmpty',
        label: '无交集也保留空几何',
        kind: 'checkbox',
        default: 'false',
        advanced: true,
        group: 'output',
        help: '勾选后完全不相交时仍返回 A 侧空几何要素。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'vector-overlay',
    category: 'vector',
    title: '矢量叠加',
    icon: '🧩',
    summary: '两个图层求交 / 并集 / 差集：面 × 面输出面，面 × 点输出点，面 × 线输出线，线 × 线输出交点',
    inputs: {
      a: req('vector-any', '图层 A', '主图层，面 / 线 / 点均可。'),
      b: req('vector-any', '图层 B', '参照图层，面 / 线 / 点均可，不能与图层 A 是同一份数据。'),
    },
    outputs: [{ slot: 'overlay', kind: 'vector-any', name: '叠加结果' }],
    params: [
      {
        key: 'operation',
        label: '叠加运算',
        kind: 'select',
        default: 'intersect',
        required: true,
        options: [
          { value: 'intersect', label: '求交（A ∩ B）' },
          { value: 'union', label: '并集（A ∪ B）' },
          { value: 'difference', label: '差集（A − B）' },
        ],
        help: '求交保留公共部分；并集合并两组；差集从 A 中扣除 B。',
      },
      {
        key: 'tolerance',
        label: '吸附容差（m）',
        kind: 'number',
        default: '0.01',
        min: 0,
        advanced: true,
        group: 'precision',
        help: '拓扑运算前按该容差吸附坐标，减少碎片。',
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
        help: '是否把 B 图层属性带回结果。',
      },
      {
        key: 'keepEmpty',
        label: '无交集也保留空几何',
        kind: 'checkbox',
        default: 'false',
        advanced: true,
        group: 'output',
        help: '勾选后完全不相交时仍返回 A 侧空几何要素。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'idw',
    category: 'raster',
    title: 'IDW 插值',
    icon: '📶',
    summary: '反距离加权把带数值的点插值成连续栅格，自动像元、大网格走 Worker',
    inputs: {
      points: req('vector-point', '站点图层', '几何为 Point，且含数值字段（value / z / precip_mm / elevation 等）。'),
    },
    outputs: [{ slot: 'grid', kind: 'raster-continuous', name: 'IDW 栅格' }],
    params: [
      {
        key: 'cellSize',
        label: '像元大小（m，0=自动）',
        kind: 'number',
        default: '0',
        min: 0,
        required: true,
        help: '留 0 时按像元上限自动建议尺寸，避免网格超过 maxCells。',
      },
      {
        key: 'power',
        label: '幂次',
        kind: 'number',
        default: '2',
        min: 0.1,
        required: true,
        help: '幂次越大，近处站点权重越高，结果越“锐”。',
      },
      {
        key: 'searchRadius',
        label: '搜索半径（m，0=不限）',
        kind: 'number',
        default: '0',
        min: 0,
        help: '只使用该半径内的站点；0 表示使用全部站点。',
      },
      {
        key: 'k',
        label: '最近 k 点（0=全部）',
        kind: 'number',
        default: '12',
        min: 0,
        help: '限制参与加权的最近站点数，0 表示不限制。',
      },
      {
        key: 'valueField',
        label: '数值字段',
        kind: 'text',
        default: '',
        help: '留空时依次尝试 value / z / precip_mm / elevation / precip / rainfall。',
      },
      {
        key: 'maxCells',
        label: '像元上限',
        kind: 'number',
        default: '250000',
        min: 1000,
        advanced: true,
        group: 'precision',
        help: '超过上限会拒绝执行并给出建议像元尺寸。',
      },
      {
        key: 'minStations',
        label: '邻域最少站点数',
        kind: 'number',
        default: '1',
        min: 1,
        advanced: true,
        group: 'precision',
        help: '邻域内站点不足时输出无值。',
      },
      {
        key: 'crossValidate',
        label: '留一法交叉验证',
        kind: 'checkbox',
        default: 'true',
        advanced: true,
        group: 'precision',
        help: '计算 RMSE / MAE / R²；关闭可缩短大网格耗时。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'tin',
    category: 'vector',
    title: 'TIN 三角网',
    icon: '🔺',
    summary: '对点要素做 Delaunay 三角化，可写入 a/b/c 与三站均值',
    inputs: {
      points: req('vector-point', '站点图层', '至少 3 个不共线、不重合的点要素。'),
    },
    outputs: [{ slot: 'tin', kind: 'vector-polygon', name: 'TIN 三角网' }],
    params: [
      {
        key: 'valueField',
        label: '数值字段',
        kind: 'text',
        default: '',
        help: '留空只生成拓扑；填写后三角形带 a / b / c / mean 属性并按均值配色。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'reproject',
    category: ANALYSIS_TOOL_CATEGORY['reproject'],
    title: ANALYSIS_GUIDES['reproject'].title,
    icon: ANALYSIS_GUIDES['reproject'].icon,
    summary: '把矢量或栅格从源坐标系变换到目标 EPSG；栅格走逐像元反投影重采样',
    inputs: {
      layer: req('vector-any', '矢量图层', '要被重投影的矢量图层；与「栅格图层」二选一。', false),
      raster: req('raster-continuous', '栅格图层', '要被重投影的栅格图层；与「矢量图层」二选一。', false),
    },
    outputs: [
      { slot: 'reprojected', kind: 'vector-any', name: '重投影矢量' },
      { slot: 'warped', kind: 'raster-continuous', name: '重投影栅格' },
    ],
    params: [
      {
        key: 'targetEpsg',
        label: '目标 EPSG',
        kind: 'text',
        default: '',
        help: '如 4549（CGCS2000 3 度带）、32650（WGS84 50N）；留空时按图层范围自动选分析投影。',
        effect: '填投影坐标系后可量算米制长度 / 面积；填 4326 / 4490 则保持经纬度。',
      },
      {
        key: 'method',
        label: '栅格重采样',
        kind: 'select',
        default: 'bilinear',
        options: [
          { value: 'nearest', label: '最近邻' },
          { value: 'bilinear', label: '双线性' },
          { value: 'average', label: '块均值' },
        ],
        help: '仅对栅格输入生效；连续值用双线性或块均值，类别栅格必须用最近邻。',
        effect: '最近邻不产生新值；双线性更平滑但会插出中间值。',
      },
      {
        key: 'densify',
        label: '边界加密步长（0=不加密）',
        kind: 'number',
        default: '0',
        min: 0,
        advanced: true,
        group: 'precision',
        help: '仅对矢量输入生效：跨界长边按该步长插点，避免直线在投影后变弯。',
        effect: '步长越小边界越贴合真实形态，要素顶点数也越多。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'precip-idw',
    category: ANALYSIS_TOOL_CATEGORY['precip-idw'],
    title: ANALYSIS_GUIDES['precip-idw'].title,
    icon: ANALYSIS_GUIDES['precip-idw'].icon,
    summary: '用降水站点按距离反比插值成降水栅格（与降水面板同一套 IDW 实现）',
    inputs: {
      points: req('vector-point', '降水站点', '几何为 Point，且含降水数值字段（如 precip_mm）。'),
    },
    outputs: [{ slot: 'grid', kind: 'raster-continuous', name: '降水栅格' }],
    params: [
      {
        key: 'valueField',
        label: '降水数值字段',
        kind: 'text',
        default: 'precip_mm',
        help: '留空时按 降水 / precip / rain 关键词自动匹配数值字段。',
        effect: '选错字段会把经纬度等其它数值当成降水量。',
      },
      {
        key: 'power',
        label: '幂次',
        kind: 'number',
        default: '2',
        min: 0.1,
        required: true,
        help: '反距离权重的幂次，常用 2。',
        effect: '幂次越大，站点附近的斑块越明显、远处越平滑。',
      },
      {
        key: 'resolution',
        label: '网格分辨率（行=列）',
        kind: 'number',
        default: '128',
        min: 8,
        max: 512,
        help: '每边像元数；128 适合教学演示。',
        effect: '分辨率越高等值线越细腻，耗时按平方增长。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'precip-isoline',
    category: ANALYSIS_TOOL_CATEGORY['precip-isoline'],
    title: ANALYSIS_GUIDES['precip-isoline'].title,
    icon: ANALYSIS_GUIDES['precip-isoline'].icon,
    summary: '把降水栅格追踪成等降水量线（与等高线共用 marching squares）',
    inputs: {
      grid: req('raster-continuous', '降水栅格', '通常是「降水 IDW 插值」的输出。'),
    },
    outputs: [{ slot: 'contours', kind: 'vector-line', name: '等降水量线' }],
    params: [
      {
        key: 'interval',
        label: '等值距（mm，0=自动）',
        kind: 'number',
        default: '0',
        min: 0,
        required: true,
        help: '留 0 时按值域自动建议等值距。',
        effect: '等值距越小线越密、细节越多也越容易碎。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-reclass',
    category: ANALYSIS_TOOL_CATEGORY['raster-reclass'],
    title: ANALYSIS_GUIDES['raster-reclass'].title,
    icon: ANALYSIS_GUIDES['raster-reclass'].icon,
    summary: '按给定区间把连续栅格映射成新的类别码值，未覆盖像元置为指定值',
    inputs: {
      raster: req('raster-continuous', '输入栅格', '要重分类的数值栅格（降水、坡度、高程等）。'),
    },
    outputs: [{ slot: 'reclassed', kind: 'raster-categorical', name: '重分类栅格' }],
    params: [
      {
        key: 'ranges',
        label: '分类区间',
        kind: 'text',
        default: '0~1000:1',
        help: '格式 A~B:C（多组用逗号分隔），也支持 JSON：[{"min":0,"max":1000,"score":1}]。',
        effect: '断点位置决定类别划分；区间按 min 升序依次匹配，首个命中生效。',
      },
      {
        key: 'elseValue',
        label: '区间外取值（NaN=无数据）',
        kind: 'text',
        default: 'NaN',
        help: '不落在任何区间内的像元取该值；填 NaN 表示置为无数据。',
        effect: '填 0 会把区间外像元当成 0 类，容易被误读成有效类别。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-grade',
    category: ANALYSIS_TOOL_CATEGORY['raster-grade'],
    title: ANALYSIS_GUIDES['raster-grade'].title,
    icon: ANALYSIS_GUIDES['raster-grade'].icon,
    summary: '按 Jenks / 等间距 / 分位数把连续栅格分成 N 级类别栅格',
    inputs: {
      raster: req('raster-continuous', '输入栅格', '要分级的数值栅格。'),
    },
    outputs: [{ slot: 'graded', kind: 'raster-categorical', name: '分级栅格' }],
    params: [
      {
        key: 'method',
        label: '分级方法',
        kind: 'select',
        default: 'jenks',
        options: [
          { value: 'jenks', label: 'Jenks 自然断点' },
          { value: 'equal', label: '等间距' },
          { value: 'quantile', label: '分位数' },
        ],
        help: 'Jenks 贴合当前分布；等间距便于跨区比较；分位数保证各类样本量接近。',
        effect: '同一张栅格换方法，断点与配色都会变。',
      },
      {
        key: 'levels',
        label: '分级级数',
        kind: 'number',
        default: '5',
        min: 2,
        max: 12,
        required: true,
        help: '常用 3–7 级。',
        effect: '级数越多单类越薄，小类可能只是噪声。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-overlay',
    category: ANALYSIS_TOOL_CATEGORY['raster-overlay'],
    title: ANALYSIS_GUIDES['raster-overlay'].title,
    icon: ANALYSIS_GUIDES['raster-overlay'].icon,
    summary: '两个同基准栅格按权重逐像元加权求和（Y = Σ Wi·Xi）',
    inputs: {
      a: req('raster-continuous', '栅格 A', '第一个数值栅格。'),
      b: req('raster-continuous', '栅格 B', '第二个数值栅格，与 A 需有重叠范围。'),
    },
    outputs: [{ slot: 'overlay', kind: 'raster-continuous', name: '加权叠加栅格' }],
    params: [
      {
        key: 'weightA',
        label: '权重 A',
        kind: 'number',
        default: '0.5',
        min: 0,
        required: true,
        help: '栅格 A 的权重。',
        effect: '权重和应为 1；单侧调大会让结果被该图层主导。',
      },
      {
        key: 'weightB',
        label: '权重 B',
        kind: 'number',
        default: '0.5',
        min: 0,
        required: true,
        help: '栅格 B 的权重。',
        effect: '两权重都为 0 时结果全 0，没有意义。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-mask',
    category: ANALYSIS_TOOL_CATEGORY['raster-mask'],
    title: ANALYSIS_GUIDES['raster-mask'].title,
    icon: ANALYSIS_GUIDES['raster-mask'].icon,
    summary: '用面图层或类别栅格筛掉无关像元，被剔除像元置无数据',
    inputs: {
      raster: req('raster-continuous', '输入栅格', '要掩膜的数值栅格。'),
      maskPolygon: req('vector-polygon', '掩膜面', '按面保留像元；与「掩膜栅格」二选一。', false),
      maskRaster: req('raster-categorical', '掩膜栅格', '按码值区间保留像元；与「掩膜面」二选一。', false),
    },
    outputs: [{ slot: 'masked', kind: 'raster-continuous', name: '掩膜结果' }],
    params: [
      {
        key: 'keepMin',
        label: '保留类别最小值',
        kind: 'number',
        default: '1',
        min: 0,
        help: '仅对「掩膜栅格」生效：码值落在该区间内的像元保留。',
        effect: '默认只保留二值掩膜的 1；土地利用掩膜需按实际码值改区间。',
      },
      {
        key: 'keepMax',
        label: '保留类别最大值',
        kind: 'number',
        default: '1',
        min: 0,
        help: '仅对「掩膜栅格」生效：与最小值一起构成闭区间。',
        effect: '区间过窄会大量剔除像元，过宽则起不到筛选作用。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-clip',
    category: ANALYSIS_TOOL_CATEGORY['raster-clip'],
    title: ANALYSIS_GUIDES['raster-clip'].title,
    icon: ANALYSIS_GUIDES['raster-clip'].icon,
    summary: '按面图层截取栅格窗口，可只取包围盒或把面外像元置无数据',
    inputs: {
      raster: req('raster-continuous', '输入栅格', '要裁剪的数值栅格。'),
      polygon: req('vector-polygon', '裁剪面', 'Polygon / MultiPolygon 图层，需与栅格范围有重叠。'),
    },
    outputs: [{ slot: 'clipped', kind: 'raster-continuous', name: '裁剪栅格' }],
    params: [
      {
        key: 'mode',
        label: '裁剪方式',
        kind: 'select',
        default: 'polygon',
        options: [
          { value: 'polygon', label: '按面边界（面外置空）' },
          { value: 'bbox', label: '按包围盒（保留面外像元）' },
        ],
        help: '按面边界更贴合研究区；按包围盒更快但角落会带入面外像元。',
        effect: '按面边界输出仍是矩形网格，只是面外像元为无数据。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'raster-resample',
    category: ANALYSIS_TOOL_CATEGORY['raster-resample'],
    title: ANALYSIS_GUIDES['raster-resample'].title,
    icon: ANALYSIS_GUIDES['raster-resample'].icon,
    summary: '按整数因子降采样栅格，可选最近邻 / 块均值 / 双线性',
    inputs: {
      raster: req('raster-continuous', '输入栅格', '要重采样的数值栅格。'),
    },
    outputs: [{ slot: 'resampled', kind: 'raster-continuous', name: '重采样栅格' }],
    params: [
      {
        key: 'factor',
        label: '降采样因子',
        kind: 'number',
        default: '2',
        min: 1,
        max: 16,
        required: true,
        help: '1 表示不缩放；2 表示行列各取一半。',
        effect: '因子越大网格越粗、越快，细节损失也越多。',
      },
      {
        key: 'method',
        label: '聚合方式',
        kind: 'select',
        default: 'nearest',
        options: [
          { value: 'nearest', label: '最近邻' },
          { value: 'average', label: '块均值' },
          { value: 'bilinear', label: '双线性' },
        ],
        help: '类别栅格必须用最近邻；连续值可用块均值压低噪声。',
        effect: '块均值会平滑极值；最近邻保留原始像元值。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'flood-hydrology',
    category: ANALYSIS_TOOL_CATEGORY['flood-hydrology'],
    title: ANALYSIS_GUIDES['flood-hydrology'].title,
    icon: ANALYSIS_GUIDES['flood-hydrology'].icon,
    summary: '洪水分析前置的水文预处理：填洼 → 流向 → 汇流 → 河网（等价水文预处理）',
    inputs: { dem: DEM_INPUT() },
    outputs: [{ slot: 'stream', kind: 'raster-continuous', name: '河网' }],
    params: [
      {
        key: 'threshold',
        label: '河网阈值（像元）',
        kind: 'number',
        default: '1000',
        min: 1,
        help: '汇流累积超过该值才判为河道。',
        effect: '调小：河网更密；调大：只保留主河道。',
      },
    ],
    execStatus: 'ready',
  },
  {
    tool: 'flood-hand',
    category: ANALYSIS_TOOL_CATEGORY['flood-hand'],
    title: ANALYSIS_GUIDES['flood-hand'].title,
    icon: ANALYSIS_GUIDES['flood-hand'].icon,
    summary: '由 DEM 与河网算相对高度 HAND，作为洪水淹没的竖向基准（等价水文 HAND）',
    inputs: {
      dem: DEM_INPUT(),
      stream: req('raster-continuous', '河网栅格', '水文预处理输出的河网；不接时直接使用水文模块里已有的河网。', false),
    },
    outputs: [{ slot: 'hand', kind: 'raster-continuous', name: '相对高度 HAND' }],
    params: [],
    execStatus: 'ready',
  },
  {
    tool: 'flood-inundation',
    category: ANALYSIS_TOOL_CATEGORY['flood-inundation'],
    title: ANALYSIS_GUIDES['flood-inundation'].title,
    icon: ANALYSIS_GUIDES['flood-inundation'].icon,
    summary: '给定水位，把 HAND 换算成淹没水深与淹没范围（等价水文淹没）',
    inputs: {
      dem: req('dem', 'DEM 高程数据', '提供分析范围；不接时使用水文模块里当前加载的 DEM。', false),
      hand: req('raster-continuous', '相对高度 HAND', '上游 HAND 结果；不接时直接使用水文模块里已有的 HAND。', false),
    },
    outputs: [
      { slot: 'depth', kind: 'raster-continuous', name: '淹没水深' },
      { slot: 'mask', kind: 'raster-categorical', name: '淹没范围' },
    ],
    params: [
      {
        key: 'd0',
        label: '常水位（m）',
        kind: 'number',
        default: '5',
        min: 0,
        required: true,
        help: '淹没水位相对河道的高差，与 HAND 直接比较。',
        effect: '水位每提高 1 m，淹没范围都沿谷地扩张，不是简单比例放大。',
      },
    ],
    execStatus: 'ready',
  },
];

/**
 * C 档：已登记于 ANALYSIS_TOOL_KEY，但 executors.ts 没有 case，默认隐藏。
 *
 * 保留原因（逐条）：
 *   - georef        必须人工在图上拾取控制点并逐点校核残差，无法用槽位 + 参数表达；
 *                   控制点坐标是交互结果，不是可枚举的参数。
 *   - project-check 只做坐标 / 投影一致性校验，不产出任何图层，没有可声明的输出槽。
 *   - plant-factors 面板态强耦合：因子勾选顺序、土壤图层按名称关键词自动匹配（SOIL_*_RE）、
 *                   气候回归所需的区域模型，都来自面板内 useState；结果是 9 张按论文模板
 *                   阈值分级的中间因子栅格，只能成组存在，无法用单个具名输出槽表达。
 *   - plant-zoning  唯一输入 AHP 打分的分级因子栅格，正来自 plant-factors 面板内的
 *                   useState（跨步骤暂存），链里拿不到；权重也来自面板内可编辑的 AHP 矩阵。
 *
 * 注：`raster` 是 ANALYSIS_TOOL_KEYS 里的「聚合别名」（代表整个栅格类能力集合），
 * 它不是可执行的独立工具，不进图节点、不产出任何图层，因此也不在此列出。
 * ANALYSIS_TOOL_KEYS 仍保持 37 个，不要为了隐藏 `raster` 去改它。
 */
const NOT_WIRED_KEYS = [
  'project-check',
  'georef',
  'plant-factors',
  'plant-zoning',
] as const;

const placeholderSpecs: ToolNodeSpec[] = NOT_WIRED_KEYS.map((key) => ({
  tool: key,
  category: ANALYSIS_TOOL_CATEGORY[key],
  title: ANALYSIS_GUIDES[key].title,
  icon: ANALYSIS_GUIDES[key].icon,
  summary: '尚未接入模型构建器执行器；放置后不可连线、不可执行',
  inputs: {},
  outputs: [],
  params: [],
  execStatus: 'not-wired',
  execNote: 'executors.ts 中没有该工具的 case。要接入：先加 case，再在 toolCatalog.ts 登记端口与参数。',
}));

export const TOOL_CATALOG: ToolNodeSpec[] = [...readySpecs, ...helpers, ...placeholderSpecs];

const BY_TOOL = new Map(TOOL_CATALOG.map((s) => [s.tool, s]));

export function toolSpec(tool: string): ToolNodeSpec | undefined {
  return BY_TOOL.get(tool);
}

/** 可执行（含辅助）工具，供图编译与工具库 A/B 档使用 */
export function executableSpecs(): ToolNodeSpec[] {
  return TOOL_CATALOG.filter((s) => s.execStatus !== 'not-wired');
}

/** 端口声明：给下游用的输入端口 */
export function inputsOf(tool: string): Record<string, DataRequirement> {
  return toolSpec(tool)?.inputs ?? {};
}

/** 端口声明：上游产出 */
export function outputsOf(tool: string): StepOutput[] {
  return toolSpec(tool)?.outputs ?? [];
}

export function defaultParamValues(tool: string): Record<string, string> {
  const spec = toolSpec(tool);
  if (!spec) return {};
  const values: Record<string, string> = {};
  for (const p of spec.params) values[p.key] = p.defaultValue ?? p.default;
  return values;
}
