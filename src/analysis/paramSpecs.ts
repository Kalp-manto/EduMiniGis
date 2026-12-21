/**
 * 分析参数唯一来源（P0-0）
 *
 * 面板、结果卡快照与任务链共用这里的 StepParamSpec，避免“面板一份、链一份”。
 * 规则：
 * - required=true 的参数在基础区常显；
 * - advanced=true 的参数收进「高级设置」，默认折叠；
 * - implemented=false 的参数 UI 不可交互，必须给出原因。
 */
import { specDefault, type StepParamSpec } from '../chain/types';

export type ParamValues = Record<string, string>;

export function defaultsOf(specs: StepParamSpec[]): ParamValues {
  const out: ParamValues = {};
  for (const spec of specs) out[spec.key] = specDefault(spec);
  return out;
}

/** 把外部输入（字符串/数字/布尔）规整成参数字符串表 */
export function toParamValues(specs: StepParamSpec[], raw: Record<string, unknown>): ParamValues {
  const out = defaultsOf(specs);
  for (const spec of specs) {
    const value = raw[spec.key];
    if (value === undefined || value === null) continue;
    out[spec.key] = typeof value === 'boolean' ? String(value) : String(value);
  }
  return out;
}

/** 参数默认值来源：用户设定 / 推荐默认 / 自动推断（自动推断由调用方显式标记） */
export type ParamSource = 'user' | 'default' | 'auto';

export interface ParamSnapshotEntry {
  key: string;
  label: string;
  value: string;
  unit?: string;
  source: ParamSource;
}

/** 生成“本次执行快照”：只记录执行时真正生效的值，不读取面板当前值 */
export function buildParamSnapshot(
  specs: StepParamSpec[],
  values: ParamValues,
  options: { autoKeys?: string[]; units?: Record<string, string> } = {}
): ParamSnapshotEntry[] {
  const autoKeys = new Set(options.autoKeys ?? []);
  return specs.map((spec) => {
    const value = values[spec.key] ?? specDefault(spec);
    const source: ParamSource = autoKeys.has(spec.key)
      ? 'auto'
      : value !== specDefault(spec)
        ? 'user'
        : 'default';
    return {
      key: spec.key,
      label: spec.label,
      value,
      unit: options.units?.[spec.key],
      source,
    };
  });
}

export const PARAM_SOURCE_LABEL: Record<ParamSource, string> = {
  user: '用户设定',
  default: '推荐默认',
  auto: '自动推断',
};

/** 快照转成结果卡 params（value 附默认值来源，便于用户判断可信度） */
export function snapshotToCardParams(
  entries: ParamSnapshotEntry[]
): Array<{ label: string; value: string }> {
  return entries.map((e) => ({
    label: e.label,
    value: `${e.value}${e.unit ? ` ${e.unit}` : ''}（${PARAM_SOURCE_LABEL[e.source]}）`,
  }));
}

// ============ 缓冲 ============

export const BUFFER_PARAM_SPECS: StepParamSpec[] = [
  {
    key: 'distance',
    label: '缓冲距离',
    kind: 'number',
    default: '1000',
    defaultValue: '1000',
    min: 0,
    required: true,
    help: '外扩距离；多环时可用逗号或分号分隔多个距离（如 500,1000,2000）。',
    effect: '距离越大，覆盖范围与面积按平方增长。',
  },
  {
    key: 'unit',
    label: '距离单位',
    kind: 'select',
    default: 'meters',
    defaultValue: 'meters',
    required: true,
    options: [
      { value: 'meters', label: '米' },
      { value: 'kilometers', label: '千米' },
      { value: 'miles', label: '英里' },
      { value: 'feet', label: '英尺' },
    ],
    help: '对外统一换算成米后，在分析投影平面内计算。',
  },
  {
    key: 'side',
    label: '缓冲侧',
    kind: 'select',
    default: 'both',
    defaultValue: 'both',
    required: true,
    options: [
      { value: 'both', label: '双侧（Both）' },
      { value: 'left', label: '左侧（Left）' },
      { value: 'right', label: '右侧（Right）' },
    ],
    help: '只有线要素区分左右；点 / 面要素只能双侧。',
    effect: '单侧缓冲面积约为双侧的一半。',
  },
  {
    key: 'dissolve',
    label: '融合重叠部分',
    kind: 'checkbox',
    default: 'false',
    defaultValue: 'false',
    required: true,
    help: '把多个要素的缓冲面合并成一个或按字段分组的面。',
  },
  {
    key: 'cap',
    label: '端点类型',
    kind: 'select',
    default: 'round',
    defaultValue: 'round',
    advanced: true,
    group: 'method',
    options: [
      { value: 'round', label: '圆头（Round）' },
      { value: 'flat', label: '平头（Flat）' },
      { value: 'square', label: '方头（Square）' },
    ],
    help: '只影响线要素端点；面对要素无端点，闭合线无端点。',
    defaultReason: '圆头与距离定义一致，端点处不产生额外面积。',
    implemented: true,
  },
  {
    key: 'join',
    label: '拐角类型',
    kind: 'select',
    default: 'round',
    defaultValue: 'round',
    advanced: true,
    group: 'method',
    options: [
      { value: 'round', label: '圆角（Round）' },
      { value: 'bevel', label: '斜角（Bevel）' },
      { value: 'miter', label: '尖角（Miter）' },
    ],
    help: '拐角处外扩形状；尖角在锐角处会变长，受尖角限制约束。',
    defaultReason: '圆角不会产生超出缓冲半径的尖刺。',
    implemented: true,
  },
  {
    key: 'miterLimit',
    label: '尖角限制',
    kind: 'number',
    default: '2',
    defaultValue: '2',
    min: 1,
    max: 10,
    advanced: true,
    group: 'method',
    rangeHint: '1–10',
    help: '尖角长度 / 缓冲半径的上限，超过则自动退回斜角。',
    defaultReason: '2.0 是 GIS 软件通用默认，锐角处不会拉出长刺。',
    implemented: true,
  },
  {
    key: 'multiRing',
    label: '多环 / 分级环带',
    kind: 'checkbox',
    default: 'false',
    defaultValue: 'false',
    advanced: true,
    group: 'method',
    help: '距离填多个值时，输出按距离分层的环带（内圈为实心，其余为环带）。',
    defaultReason: '默认关闭，单距离输出一个缓冲面。',
    implemented: true,
  },
  {
    key: 'distances',
    label: '多环距离（米）',
    kind: 'text',
    default: '',
    defaultValue: '',
    advanced: true,
    group: 'method',
    help: '逗号或分号分隔多个距离（如 500,1000,2000），需同时开启多环。',
    defaultReason: '留空表示只使用基础区的单个距离。',
    implemented: true,
  },
  {
    key: 'dissolveMethod',
    label: '融合方式',
    kind: 'select',
    default: 'all',
    defaultValue: 'all',
    advanced: true,
    group: 'method',
    options: [
      { value: 'all', label: '全部融合为一个' },
      { value: 'field', label: '按字段融合' },
      { value: 'none', label: '不融合' },
    ],
    help: '融合开启时的分组方式；按字段融合的结果要素数等于字段唯一值数。',
    defaultReason: '全部融合最常用，便于统计总面积。',
    implemented: true,
  },
  {
    key: 'dissolveField',
    label: '融合字段',
    kind: 'text',
    default: '',
    defaultValue: '',
    advanced: true,
    group: 'method',
    help: '融合方式选「按字段融合」时生效，留空则退回全部融合。',
    defaultReason: '空值表示不指定字段。',
    implemented: true,
  },
  {
    key: 'steps',
    label: '分段数（每圈）',
    kind: 'number',
    default: '64',
    defaultValue: '64',
    min: 8,
    max: 512,
    advanced: true,
    group: 'precision',
    rangeHint: '8–512',
    help: '整圆的分段数；越大圆越平滑，顶点越多（默认 64 段，平板/大数据更流畅）。',
    defaultReason: '64 段时径向偏差约 0.12%，在常见屏幕尺度下肉眼不可辨，同时顶点数减半。',
    implemented: true,
  },
  {
    key: 'maxDeviation',
    label: '最大偏离容差（米）',
    kind: 'number',
    default: '0',
    defaultValue: '0',
    min: 0,
    advanced: true,
    group: 'precision',
    rangeHint: '0 = 只用分段数',
    help: '填大于 0 时按容差反算分段数，与分段数取更严格的一方。',
    defaultReason: '0 表示不额外约束，避免与分段数互相覆盖。',
    implemented: true,
  },
  {
    key: 'dissolveTolerance',
    label: '融合吸附容差（米）',
    kind: 'number',
    default: '0.01',
    defaultValue: '0.01',
    min: 0,
    max: 1,
    advanced: true,
    group: 'precision',
    rangeHint: '0–1',
    help: '融合前把坐标吸附到该容差格网，缓解浮点缝隙导致融合失败。',
    defaultReason: '0.01 m 远小于制图精度，不会改变可见形态。',
    implemented: true,
  },
  {
    key: 'analysisEpsg',
    label: '分析投影',
    kind: 'text',
    default: '',
    defaultValue: '',
    advanced: true,
    group: 'output',
    help: '留空按范围自动选择（中国优先 CGCS2000 3° 带）；可填 EPSG:4545 等。',
    defaultReason: '自动选择能避免用户手填带号出错。',
    implemented: true,
  },
];

// ============ 矢量叠加 ============

export const OVERLAY_PARAM_SPECS: StepParamSpec[] = [
  {
    key: 'operation',
    label: '叠加操作',
    kind: 'select',
    default: 'intersect',
    defaultValue: 'intersect',
    required: true,
    options: [
      { value: 'intersect', label: '求交' },
      { value: 'union', label: '并集' },
      { value: 'difference', label: '差集（A − B）' },
      { value: 'clip', label: '用 B 裁剪 A' },
    ],
    help: 'A 为主图层，B 为参照图层；输入顺序决定属性归属。',
  },
  {
    key: 'tolerance',
    label: '容差（米）',
    kind: 'number',
    default: '0.01',
    defaultValue: '0.01',
    min: 0,
    max: 1,
    required: true,
    rangeHint: '0–1',
    help: '运算前坐标吸附容差，用于消除近重合边。',
    effect: '调大能减少碎片，但会轻微改变边界位置。',
  },
  {
    key: 'joinAttributes',
    label: '连接属性',
    kind: 'select',
    default: 'index-only',
    defaultValue: 'index-only',
    advanced: true,
    group: 'method',
    options: [
      { value: 'index-only', label: '仅保留 A 侧属性' },
      { value: 'all', label: '保留 A + B 两侧属性' },
    ],
    help: 'B 侧字段会加 b_ 前缀回填，字段重名时以 A 为准。',
    defaultReason: '只保留 A 侧可避免字段冲突，是叠加分析的常规默认。',
    implemented: true,
  },
  {
    key: 'outputGeometry',
    label: '输出几何类型',
    kind: 'select',
    default: 'auto',
    defaultValue: 'auto',
    advanced: true,
    group: 'output',
    options: [
      { value: 'auto', label: '自动（按输入推断）' },
      { value: 'polygon', label: '面（Polygon）' },
      { value: 'line', label: '线（Line）' },
      { value: 'point', label: '点（Point）' },
    ],
    help: '面 × 面输出面（选“线”只取结果边界）；面 × 点 / 面 × 线自动输出点 / 线；线 × 线求交输出点。',
    defaultReason: '自动推断可避免选错几何类型，面叠加仍是最常见用途。',
    implemented: true,
  },
  {
    key: 'keepEmpty',
    label: '保留空几何',
    kind: 'checkbox',
    default: 'false',
    defaultValue: 'false',
    advanced: true,
    group: 'output',
    help: '两组没有相交区域时，仍返回输入要素（几何为空）。',
    defaultReason: '默认不返回空结果，避免下游误判有产出。',
    implemented: true,
  },
  {
    key: 'analysisEpsg',
    label: '分析投影',
    kind: 'text',
    default: '',
    defaultValue: '',
    advanced: true,
    group: 'output',
    help: '留空按范围自动选择；叠加在米制投影平面内完成。',
    defaultReason: '自动选择避免手填带号出错。',
    implemented: true,
  },
];

// ============ IDW ============

export const IDW_PARAM_SPECS: StepParamSpec[] = [
  {
    key: 'power',
    label: '幂次',
    kind: 'number',
    default: '2',
    defaultValue: '2',
    min: 0.1,
    required: true,
    help: '权重 = 1 / 距离^幂次；越大越突出近站。',
    effect: '调大结果更“斑块化”，调小更平滑。',
  },
  {
    key: 'searchRadius',
    label: '搜索半径（米）',
    kind: 'number',
    default: '0',
    defaultValue: '0',
    min: 0,
    required: true,
    rangeHint: '0 = 不限制',
    help: '半径外的站点不参与插值；0 表示使用全部站点。',
    effect: '调小会产生更多无值像元，调大则更平滑。',
  },
  {
    key: 'k',
    label: '最近站点数',
    kind: 'number',
    default: '12',
    defaultValue: '12',
    min: 0,
    required: true,
    rangeHint: '0 = 全部',
    help: '每个像元只取最近的 k 个站点；0 表示全部。',
    effect: '调小局部细节更强，但可能出现不连续。',
  },
  {
    key: 'cellSize',
    label: '像元大小（米）',
    kind: 'number',
    default: '',
    defaultValue: '',
    min: 1,
    required: true,
    rangeHint: '留空 = 自动',
    help: '输出栅格像元边长；留空按范围与像元上限自动推断。',
  },
  {
    key: 'minStations',
    label: '最少站点数',
    kind: 'number',
    default: '1',
    defaultValue: '1',
    min: 1,
    max: 64,
    advanced: true,
    group: 'method',
    rangeHint: '1–64',
    help: '邻域内站点少于该值时输出无值，避免单站外推。',
    defaultReason: '1 与改造前行为一致（有站点即插值）。',
    implemented: true,
  },
  {
    key: 'sectors',
    label: '搜索扇区数',
    kind: 'select',
    default: '0',
    defaultValue: '0',
    advanced: true,
    group: 'method',
    options: [
      { value: '0', label: '不分扇区' },
      { value: '4', label: '4 扇区' },
      { value: '8', label: '8 扇区' },
    ],
    help: '限制站点方向分布，缓解单向聚集带来的方向偏置。',
    defaultReason: '本期未实现扇区选择，保持 0。',
    implemented: false,
    implementedReason: '扇区限制属 P2，算法尚未实现；选择其他值不会生效。',
  },
  {
    key: 'crossValidate',
    label: '留一法交叉验证',
    kind: 'checkbox',
    default: 'true',
    defaultValue: 'true',
    advanced: true,
    group: 'precision',
    help: '关闭后不计算 LOO RMSE/MAE/R²，可显著缩短大网格耗时。',
    defaultReason: '默认开启，便于判断插值面可信度。',
    implemented: true,
  },
  {
    key: 'maxCells',
    label: '最大像元数',
    kind: 'number',
    default: '250000',
    defaultValue: '250000',
    min: 1000,
    advanced: true,
    group: 'precision',
    help: '超过该像元数直接拒绝执行，并给出建议像元值。',
    defaultReason: '25 万像元是浏览器内存与耗时的安全上限。',
    implemented: true,
  },
  {
    key: 'analysisEpsg',
    label: '分析投影',
    kind: 'text',
    default: '',
    defaultValue: '',
    advanced: true,
    group: 'output',
    help: '留空按范围自动选择；距离在米制投影平面内计算。',
    defaultReason: '自动选择避免手填带号出错。',
    implemented: true,
  },
  {
    key: 'gridAlign',
    label: '网格对齐',
    kind: 'select',
    default: 'auto',
    defaultValue: 'auto',
    advanced: true,
    group: 'output',
    options: [
      { value: 'auto', label: '按范围自动' },
      { value: 'reference', label: '对齐参考栅格' },
    ],
    help: '对齐参考栅格可让结果与 DEM 逐像元配准。',
    defaultReason: '当前未接入参考栅格选择，保持自动。',
    implemented: false,
    implementedReason: '对齐参考栅格需要选择参考栅格并实现像元原点对齐（P1）。',
  },
];
