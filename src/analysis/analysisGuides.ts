/**
 * 空间分析引导元数据
 *
 * 一处维护「适用数据 / 参数影响方向 / 结果指标 / 可信度 / 下游 / 失败修复」，
 * 结果卡、失败卡、使用指南第 13 章与助手共用；新增工具只需补一个描述对象。
 *
 * 新增一个分析工具时的固定改动点（漏改由 tsc 报错，不会静默失效）：
 *   1. `ANALYSIS_TOOL_KEYS` 加 key（本文件，唯一权威清单）；
 *   2. `ANALYSIS_TOOL_CATEGORY`、`ANALYSIS_GUIDES` 各加一行（本文件，Record 强制穷举）；
 *   3. `analysisResultStore.ts` 的 `ANALYSIS_TOOL_PAGE`、`ANALYSIS_TOOL_SHORT` 各加一行（Record 强制穷举）；
 *   4. 若该工具挂在分析面板上：`AnalysisPanel.tsx` 的 `OWNED_TOOLS_BY_SCOPE` 与 `TOOLS_BY_TAB` 同步加（双向断言强制）；
 *   5. `diagnosis/featureDepth.ts` 的 `FEATURE_DEFS` 加一行，或把它列进 `RAW_TOOL_KEY_FEATURES`（完备性断言强制二选一）；
 *   6. 若接入情景任务链：`chain/toolCatalog.ts` 的 `TOOL_CATALOG` 与 `executors.ts` 的 `executeStep` 同步加（由 `scripts/verify-chain-slots.mjs` 校验）。
 */
import type { Expect, Covers } from '../types/staticAssert';

/** 全部分析工具 key（唯一权威清单；联合类型由它派生，新增/删除只改这里） */
export const ANALYSIS_TOOL_KEYS = [
  'idw',
  'tin',
  'contour',
  'buffer',
  'project-check',
  'reproject',
  'georef',
  'raster',
  'dem-render',
  'dem-contour',
  'dem-profile',
  'slope',
  'aspect',
  'precip-idw',
  'precip-isoline',
  'plant-factors',
  'plant-zoning',
  'raster-reclass',
  'raster-grade',
  'raster-overlay',
  'raster-mask',
  'raster-clip',
  'raster-resample',
  'zonal-stats',
  'hydro-fill',
  'hydro-flowdir',
  'hydro-flowacc',
  'hydro-stream',
  'hydro-watershed',
  'hydro-stream2feature',
  'hydro-hand',
  'hydro-inundation',
  'flood-hydrology',
  'flood-hand',
  'flood-inundation',
  'flood-depth-class',
  'flood-risk-zoning',
] as const;

export type AnalysisToolKey = (typeof ANALYSIS_TOOL_KEYS)[number];

/** 工具分类：结果分析页签的三级筛选与统计按此归类 */
export type AnalysisToolCategory = 'vector' | 'terrain' | 'hydro' | 'plant' | 'raster' | 'disaster';

export const ANALYSIS_CATEGORY_LABEL: Record<AnalysisToolCategory, string> = {
  vector: '矢量与插值',
  terrain: 'DEM 与地形',
  hydro: '水文分析',
  plant: '植物生态',
  raster: '降水与栅格',
  disaster: '灾害评估',
};

export const ANALYSIS_TOOL_CATEGORY: Record<AnalysisToolKey, AnalysisToolCategory> = {
  idw: 'vector',
  tin: 'vector',
  contour: 'vector',
  buffer: 'vector',
  'project-check': 'vector',
  reproject: 'vector',
  georef: 'vector',
  raster: 'raster',
  'dem-render': 'terrain',
  'dem-contour': 'terrain',
  'dem-profile': 'terrain',
  slope: 'terrain',
  aspect: 'terrain',
  'precip-idw': 'raster',
  'precip-isoline': 'raster',
  'plant-factors': 'plant',
  'plant-zoning': 'plant',
  'raster-reclass': 'raster',
  'raster-grade': 'raster',
  'raster-overlay': 'raster',
  'raster-mask': 'raster',
  'raster-clip': 'raster',
  'raster-resample': 'raster',
  'zonal-stats': 'raster',
  'hydro-fill': 'hydro',
  'hydro-flowdir': 'hydro',
  'hydro-flowacc': 'hydro',
  'hydro-stream': 'hydro',
  'hydro-watershed': 'hydro',
  'hydro-stream2feature': 'hydro',
  'hydro-hand': 'hydro',
  'hydro-inundation': 'hydro',
  'flood-hydrology': 'disaster',
  'flood-hand': 'disaster',
  'flood-inundation': 'disaster',
  'flood-depth-class': 'disaster',
  'flood-risk-zoning': 'disaster',
};

/** 指南章节 id（第 13 章） */
export const SPATIAL_GUIDE_CHAPTER_ID = 'spatial-analysis';

export interface AnalysisParamGuide {
  name: string;
  defaultValue: string;
  recommended: string;
  /** 调大后果（一句话） */
  increase: string;
  /** 调小后果（一句话） */
  decrease: string;
}

export interface AnalysisGuide {
  key: AnalysisToolKey;
  title: string;
  icon: string;
  /** 点 / 线 / 面 / 栅格 */
  inputTypes: string[];
  whatItDoes: string;
  /** 最少要求 */
  minimum: string[];
  /** 推荐条件 */
  recommended: string[];
  params: AnalysisParamGuide[];
  /** 结果卡固定指标（label + 说明） */
  metrics: Array<{ label: string; hint: string }>;
  /** 该看哪几个数 / 哪里不可信 */
  credibility: string[];
  downstream: string[];
  /** 失败现象 → 可执行修复动作 */
  failures: Array<{ symptom: string; fix: string }>;
  guideChapterId: string;
}

export const ANALYSIS_GUIDES: Record<AnalysisToolKey, AnalysisGuide> = {
  idw: {
    key: 'idw',
    title: 'IDW 反距离加权插值',
    icon: '🌐',
    inputTypes: ['点'],
    whatItDoes: '把离散站点的数值按距离反比加权，推算到规则网格的每个像元，得到连续面。',
    minimum: ['至少 3 个几何为 Point 的站点', '站点含可解析的数值字段', '所有站点使用同一坐标系（WGS84 可）'],
    recommended: [
      '10 个以上站点，且覆盖分析范围的外围（避免只在中心堆叠）',
      '像元大小取平均站距的 1/5–1/10，既不过度平滑也不出现空斑',
      '先用半径 0（不限）+ 最近 k=12 跑通，再按需要收紧',
    ],
    params: [
      {
        name: '像元大小',
        defaultValue: '自动（按范围取 7875 m）',
        recommended: '自动，或平均站距的 1/5–1/10',
        increase: '像元变大：网格更少、速度更快，但细节被抹平、站点局部差异丢失。',
        decrease: '像元变小：细节更多、文件更大，超过 25 万像元会直接拒绝执行。',
      },
      {
        name: '幂次 power',
        defaultValue: '2',
        recommended: '2（降水/气温等连续场）',
        increase: '调大：结果更贴最近站点、过渡更尖锐，远处容易出现“牛眼”斑块。',
        decrease: '调小：权重更平均、面更平滑，但会低估极值。',
      },
      {
        name: '搜索半径',
        defaultValue: '0（不限）',
        recommended: '0；站点密集时才设 1–3 倍平均站距',
        increase: '调大：参与加权的站点更多，边缘更平滑；过大等于不限制。',
        decrease: '调小：超出半径的像元变成空值，可能出现大片空洞或只剩少数像元。',
      },
      {
        name: '最近 k 点',
        defaultValue: '12',
        recommended: '8–16；k=0 表示用全部站点',
        increase: '调大：更多站点参与，结果更平滑、计算更慢。',
        decrease: '调小：更依赖最近几站，局部细节强但抗噪性差。',
      },
      {
        name: '数值字段',
        defaultValue: '自动识别 value/z/precip_mm',
        recommended: '显式选择含单位含义的字段',
        increase: '不适用（字段选择不改变数值大小）。',
        decrease: '不适用；选错字段会得到与主题无关的值域。',
      },
    ],
    metrics: [
      { label: '网格与像元', hint: '行列数与像元边长（米）' },
      { label: '分析投影', hint: '距离在该投影平面内按米计算' },
      { label: '参与站数', hint: '有效站 / 输入站' },
      { label: '有效像元占比', hint: '低于 10% 视为半径或范围有问题' },
      { label: '值域与单位', hint: '源字段原单位，不是像元总量' },
      { label: 'LOO RMSE / MAE / R²', hint: '留一法交叉验证，衡量站点回代误差' },
    ],
    credibility: [
      '先看 LOO RMSE 与值域的比例：RMSE 接近或超过值域跨度的 20%，说明站点太少或分布太差。',
      '站点稀疏（平均站距远大于像元）时，站点之间的面是内插出来的示意性分布，不能当作实测结论。',
      '有效像元占比应接近 100%；明显偏低通常是搜索半径过小。',
      '像元值是源字段原单位（降水示例为 mm），不是像元面积上的总量。',
    ],
    downstream: ['生成等降水量线', '栅格分级 / 重分类', '按面裁剪与掩膜', '布局制图导出'],
    failures: [
      { symptom: '提示像元会生成超过 25 万像元', fix: '把像元调到提示值（示例 ≥ 7875 m），或缩小分析范围。' },
      { symptom: '没有有效点 / 字段非数值', fix: '补足 ≥3 个点，并在「数值字段」中选择真正含数值的字段。' },
      { symptom: '有效像元很少或出现大片空白', fix: '把搜索半径改回 0（不限制），或减小半径值。' },
      { symptom: '站点共线导致结果异常', fix: '补足不共线的站点，或改用 TIN 先看拓扑。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  tin: {
    key: 'tin',
    title: 'TIN 不规则三角网',
    icon: '🔺',
    inputTypes: ['点'],
    whatItDoes: '把站点按 Delaunay 规则连成三角形骨架；带数值字段时每个三角形可读出 a/b/c 与均值。',
    minimum: ['至少 3 个点', '点不能全部共线（否则无法构成有效三角形）'],
    recommended: ['10 个以上且覆盖边界凸包', '选择数值字段，让三角形可读值', '先看边长与退化告警，再决定是否转 DEM'],
    params: [
      {
        name: '数值字段',
        defaultValue: '未选择（仅拓扑）',
        recommended: '选择与主题一致的数值字段（如 precip_mm）',
        increase: '不适用（字段选择不改变数值大小）。',
        decrease: '不适用；不选字段时三角形只有拓扑，没有可读数值与配色。',
      },
    ],
    metrics: [
      { label: '三角形数 / 顶点数', hint: '拓扑规模' },
      { label: '值域', hint: '三角形均值的最小值~最大值' },
      { label: '平均 / 最大边长', hint: '边长越大，插值越粗糙' },
      { label: '退化告警', hint: '共线、零面积或极短边' },
    ],
    credibility: [
      'TIN 是插值骨架或 DEM 的前一步，不是最终结论；不要直接拿三角形当分析成果。',
      '最大边长明显大于平均边长时，说明外围站点稀疏，边缘三角形不可信。',
      '出现共线/零面积告警时，先清理重复点或补站，再重跑。',
      '不选数值字段时只能看拓扑，不能读值。',
    ],
    downstream: ['导出 TIN 到 GIS', '转 DEM / 格网', '坡度坡向', '剖面与体积估算'],
    failures: [
      { symptom: '三角形数为 0 或报错', fix: '检查是否不足 3 点或全部共线；补足不共线站点。' },
      { symptom: '三角形没有 a/b/c 或均值', fix: '在「数值字段」中选择一个数值字段后重跑。' },
      { symptom: '出现极短边/零面积', fix: '删除重复坐标或近重合站点后重跑。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  contour: {
    key: 'contour',
    title: '通用等值线',
    icon: '〰️',
    inputTypes: ['点', '线', '面', '栅格', 'DEM'],
    whatItDoes: '对任意带数值字段的矢量图层或栅格按固定等值距追踪等值线；矢量字段先按 IDW 铺成趋势面，再逐字段各自成层。',
    minimum: [
      '矢量：所选字段至少 3 个可解析数值（线/面按质心取代表点）',
      '栅格 / DEM：值域有明显差异',
      '等值距 > 0，且小于字段值域跨度',
    ],
    recommended: [
      '等值距取值域的 1/10 左右（默认即按「约 10 条线」建议）',
      '多字段时确认各单位含义，避免同屏线色混淆',
      '矢量字段若需调幂次/像元/半径，先用「插值」页签出栅格，再来抽线',
    ],
    params: [
      {
        name: '数值字段（可多选）',
        defaultValue: '默认勾选第一个数值字段',
        recommended: '1 个字段对应 1 个线图层；多选时逐字段成层',
        increase: '勾选更多字段：图层数与计算量线性增加，图层名自动带字段名。',
        decrease: '只选 1 个字段：最易读，适合单主题制图。',
      },
      {
        name: '等值距',
        defaultValue: '自动（按值域约 10 条线）',
        recommended: '值域的 1/10–1/20',
        increase: '调大：线更少、图更干净，但梯度被概括。',
        decrease: '调小：线更密、细节更多，但可能满屏碎线。',
      },
      {
        name: '插值参数（仅矢量）',
        defaultValue: '幂次 2 / 半径 0 / 最近 12 站 / 像元自动',
        recommended: '先用默认值跑通，再按站点密度调整',
        increase: '幂次或最近站数调大：更贴站点、更平滑，但趋势面更钝。',
        decrease: '半径调小或站数调少：局部细节强，但容易出现空洞。',
      },
    ],
    metrics: [
      { label: '字段与图层', hint: '每个数值字段独立成层，图层名带字段名' },
      { label: '等值距', hint: '相邻等值线的数值差（源字段单位）' },
      { label: '等值线条数 / 顶点数', hint: '该字段成功生成的线要素数与顶点总数' },
      { label: '值域', hint: '插值面或栅格的 min ~ max' },
      { label: '参与站数 / 网格', hint: '矢量路径的有效站点数与 IDW 网格行列' },
    ],
    credibility: [
      '等值线是插值面的切割，不等于实测等值线。',
      '线/面图层按质心取值，只表达趋势，不能当作面内真实分布。',
      '每个字段独立成层；线色只用于区分字段，不代表统一分级标准。',
      '站点稀疏区或质心间距大的区域，等值线应视为示意。',
    ],
    downstream: ['叠加地形底图', '按等值线分区统计', '布局制图与图例'],
    failures: [
      { symptom: '提示有效值不足 3 个', fix: '换一个数值字段，或补足带数值的要素。' },
      { symptom: '生成 0 条等值线', fix: '把等值距调小到值域跨度以内（面板会给出建议值）。' },
      { symptom: '线很碎或与要素分布不符', fix: '调大等值距；线/面数据先确认质心代表性，必要时改用点图层。' },
      { symptom: '提示超过 25 万像元', fix: '缩小研究区，或先用「插值」页签以更大像元出栅格再抽线。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  buffer: {
    key: 'buffer',
    title: '缓冲区分析',
    icon: '⭕',
    inputTypes: ['点', '线', '面'],
    whatItDoes: '在分析投影平面内，按给定米制半径把点/线/面外扩成缓冲面，可融合重叠部分。',
    minimum: ['至少 1 个有效几何', '缓冲距离 > 0'],
    recommended: ['要素已落在合理经纬度范围', '线/面缓冲使用自动分析投影', '需要面积统计时开启融合'],
    params: [
      {
        name: '缓冲距离',
        defaultValue: '1000 米',
        recommended: '按业务尺度取 100–5000 米',
        increase: '调大：覆盖范围迅速扩大（面积近似按半径平方增长），相邻缓冲更易重叠。',
        decrease: '调小：缓冲带变窄，可能细到无法表达业务含义。',
      },
      {
        name: '融合 dissolve',
        defaultValue: '关闭',
        recommended: '统计总面积时开启',
        increase: '开启：重叠部分合并，输出要素更少、总面积不重复计算。',
        decrease: '关闭：逐要素保留，便于按来源区分但面积会重复。',
      },
      {
        name: '分段 steps',
        defaultValue: '128（全圆 512 段）',
        recommended: '128',
        increase: '调大：圆更平滑、顶点更多、计算更慢。',
        decrease: '调小：圆变成多边形近似，径向误差变大。',
      },
    ],
    metrics: [
      { label: '缓冲半径', hint: '米制，统一换算' },
      { label: '投影平面面积', hint: '在分析投影下量算，避免度当米' },
      { label: '顶点数', hint: '影响文件大小与渲染' },
      { label: '径向误差', hint: '实际顶点半径与目标半径的最大偏差' },
      { label: '输入 / 失败要素', hint: '逐要素捕获失败原因' },
    ],
    credibility: [
      '面积以分析投影平面为准；与球面面积存在约 ±0.3% 的基准差，不要混用。',
      '径向误差大于半径的 1% 时，圆度已明显失真，可提高 steps。',
      '端点/连接/单侧选项当前仅圆头圆角生效，面板会给出提示。',
    ],
    downstream: ['矢量叠加 / 裁剪', '按面栅格裁剪', '面积统计', '布局制图'],
    failures: [
      { symptom: '提示缓冲距离必须大于 0', fix: '输入大于 0 的距离，并确认单位（米/千米）。' },
      { symptom: '缓冲结果为空或全部失败', fix: '检查要素几何是否为空或退化；删除空几何或先修复数据。' },
      { symptom: '面积与手算差很多', fix: '确认使用的是投影平面面积，并检查半径单位换算。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'project-check': {
    key: 'project-check',
    title: '投影校验',
    icon: '🧭',
    inputTypes: ['点', '线', '面'],
    whatItDoes: '把当前要素范围换到目标 EPSG 下核对范围与宽高，只做校验，不产出新图层。',
    minimum: ['至少 1 个矢量要素', '目标 EPSG 在支持列表内'],
    recommended: ['已知业务要求的投影带', '校验后再决定数据加载阶段的真正重投影'],
    params: [
      {
        name: '目标 EPSG',
        defaultValue: '当前分析投影（按范围自动选择）',
        recommended: '与出图/量算要求一致的投影',
        increase: '不适用（EPSG 是标识，不是大小）。',
        decrease: '不适用；选错 EPSG 会得到无意义的范围数字。',
      },
    ],
    metrics: [
      { label: '源范围', hint: 'EPSG:4326 经纬度' },
      { label: '目标范围', hint: '目标投影下的 x/y 范围' },
      { label: '宽高', hint: '投影平面公里数' },
    ],
    credibility: [
      '当前只校验范围与参数，不生成新图层，原始数据仍保存为 EPSG:4326。',
      '宽高用于判断量算基准是否合理，不代表数据已被重投影。',
    ],
    downstream: ['量算面积/长度', '缓冲与叠加', '布局制图'],
    failures: [
      { symptom: '没有可校验的要素', fix: '先在左侧选择一个含要素的矢量图层。' },
      { symptom: 'EPSG 无效', fix: '改用面板给出的分析投影（如 EPSG:4545）。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  reproject: {
    key: 'reproject',
    title: '坐标系重投影',
    icon: '🌐',
    inputTypes: ['点', '线', '面', '栅格'],
    whatItDoes:
      '把图层从源坐标系（GCS 或 PCS）逐顶点 / 逐像元变换到目标坐标系，覆盖 GCS↔GCS、PCS↔PCS、GCS↔PCS；' +
      '矢量产出新图层，栅格产出新的内存 RasterGrid 或新栅格图层。',
    minimum: ['选中 1 个矢量或栅格图层', '目标 EPSG 在支持列表内（4326/4490/4534–4554/4491–4501/32601–32660 等）'],
    recommended: [
      '目标带号与数据范围匹配（3° 带优于 6° 带的变形控制）',
      '线 / 面跨界时开启边界加密（0.01 度或 100 米级）',
      '连续栅格用双线性，类别栅格用最近邻',
    ],
    params: [
      {
        name: '目标 EPSG',
        defaultValue: '按图层范围自动选择的分析投影',
        recommended: '与出图 / 量算要求一致的投影带',
        increase: '不适用（EPSG 是标识，不是大小）。',
        decrease: '不适用；选错 EPSG 会得到无意义的坐标与面积。',
      },
      {
        name: '边界加密步长',
        defaultValue: '0（不加密）',
        recommended: '跨带或大范围线 / 面用 0.01 度 / 100 米',
        increase: '顶点数上升，边界更贴近真实投影曲线，但数据量变大。',
        decrease: '顶点更少；为 0 时直线段在大范围投影下会切掉边界鼓出部分。',
      },
      {
        name: '重采样方式',
        defaultValue: '双线性',
        recommended: '连续场双线性 / 块均值，类别码必须最近邻',
        increase: '不适用（类别型参数）。',
        decrease: '不适用；类别栅格用双线性会插出无意义的中间码值。',
      },
    ],
    metrics: [
      { label: '源 / 目标坐标系', hint: '类型（GCS/PCS）与单位' },
      { label: '源 / 目标范围', hint: '各自 CRS 单位下的西/南/东/北' },
      { label: '往返最大误差', hint: 'from→to→from 回原坐标的最大偏离' },
      { label: '面积/长度 理论 vs 平面', hint: '椭球理论值与目标投影平面值的偏差百分比' },
      { label: '有效像元配额', hint: '栅格：源有效像元 → 目标有效像元与覆盖率' },
    ],
    credibility: [
      '往返误差只反映坐标变换往返的一致性，不代表投影变形；投影变形要看面积/长度偏差。',
      '跨带变换远离目标带中央经线时变形放大，量算以中央经线附近为准。',
      'turf 的面积 / 长度是球面近似（平均半径 6371 km），比椭球理论值低约 0.1%~0.2%，不能当理论值。',
      '栅格 warp 的有效像元减少可能来自目标范围外扩、边缘无源数据或 NoData 传播。',
    ],
    downstream: ['面积 / 长度量算', '栅格分区统计与掩膜', '地理配准（统一目标坐标系）'],
    failures: [
      { symptom: '目标 EPSG 不支持', fix: '改用面板常用列表里的坐标系，或确认 EPSG 号在支持范围内。' },
      { symptom: '图层没有要素 / 栅格', fix: '先在左侧选择含要素或 rasterData 的图层。' },
      { symptom: '目标栅格过大', fix: '调大目标像元尺寸或缩小范围（单次上限 4000 万像元）。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  georef: {
    key: 'georef',
    title: '地理配准（控制点 / 多项式）',
    icon: '🎯',
    inputTypes: ['点', '线', '面'],
    whatItDoes:
      '用一组同名控制点求解从图层源坐标到目标坐标的映射（仿射或一 / 二 / 三阶多项式），' +
      '把整层要素变换到统一目标坐标系后作为新图层写入，并给出 RMS、逐点残差与自由度。',
    minimum: [
      '1 个含要素的矢量图层',
      '启用的控制点数：仿射 / 一阶 ≥ 3，二阶 ≥ 6，三阶 ≥ 10',
      '控制点不共线，且尽量覆盖图幅四角',
    ],
    recommended: [
      '控制点 6~15 个，四角 + 中部均匀分布',
      '用参考图层拾取目标点，避免手输误差',
      '总 RMS 小于 1 个源像元（或小于业务允许误差）再写入',
    ],
    params: [
      {
        name: '配准模型',
        defaultValue: '仿射',
        recommended: '有旋转/错切用仿射；局部形变明显再用二阶 / 三阶',
        increase: '阶数调高：能吸收局部形变，但需要更多控制点，外推区更不稳定。',
        decrease: '阶数调低：更稳健、外推可控，但无法拟合非线性形变。',
      },
      {
        name: '残差阈值',
        defaultValue: '10',
        recommended: '按目标坐标系单位取 1 个像元或 1/2 允许中误差',
        increase: '阈值调大：更多点被判为合格，但可能放过粗差点。',
        decrease: '阈值调小：更严格，容易把正常噪声判成超限。',
      },
      {
        name: '共用控制点',
        defaultValue: '开启',
        recommended: '同一底图、同源偏移的批量图层共用',
        increase: '不适用（开关型参数）。',
        decrease: '关闭后每层独立维护控制点，适合各层偏移不同的情况。',
      },
    ],
    metrics: [
      { label: '总 RMS', hint: '全部启用控制点的均方根残差' },
      { label: '最大残差 / 最差点', hint: '最差的点编号与残差，表格内高亮' },
      { label: '控制点数 / 自由度', hint: '自由度 = 2×(n − 参数数)' },
      { label: '变换后控制点偏差', hint: '逐点源→目标的重合偏差' },
      { label: '目标 CRS', hint: '结果图层统一落入的坐标系' },
    ],
    credibility: [
      'RMS 只反映控制点处的拟合程度，图幅中部与外推区可能更差。',
      '二阶 / 三阶在控制点稀疏的外围会剧烈外推，边界外不要直接使用。',
      '控制点全落在一条线或一个小范围内时，法方程病态，残差会虚低。',
      '控制点数量等于参数个数时 RMS 必然为 0，此时没有多余观测可检验。',
    ],
    downstream: ['叠加到参考图层', '面积 / 长度量算', '出图与导出'],
    failures: [
      { symptom: '控制点不足', fix: '按模型补到最少点数（仿射 3 / 二阶 6 / 三阶 10）。' },
      { symptom: '控制点共线', fix: '把点分散到图幅四角与中部，避免同一条直线。' },
      { symptom: '残差超阈值', fix: '检查并禁用 / 删除粗差点，或改用低阶模型。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  raster: {
    key: 'raster',
    title: '栅格裁剪 / 掩膜 / 分级',
    icon: '🧱',
    inputTypes: ['栅格', '面（可选）'],
    whatItDoes: '按面或范围截取栅格、剔除不需要的像元，或把连续值分为若干类别。',
    minimum: ['1 个带数值矩阵的栅格图层', '裁剪/掩膜需要一个面图层（按范围时可省略）'],
    recommended: ['先做分级再查看属性表', '掩膜面与栅格范围有重叠', '连续栅格先确认 NoData 规则'],
    params: [
      {
        name: '分级方法',
        defaultValue: '等间距',
        recommended: '偏态分布用 Jenks，均匀分布用等间距',
        increase: '级数调大：类别更细、图例更长，但每类样本变少。',
        decrease: '级数调小：类别更粗、概括性更强，但细节被合并。',
      },
      {
        name: '阈值 / 保留类别',
        defaultValue: '按业务规则',
        recommended: '先看直方图再定阈值',
        increase: '阈值调大：保留更多像元，结果更宽。',
        decrease: '阈值调小：剔除更多像元，结果更窄。',
      },
    ],
    metrics: [
      { label: '尺寸与像元', hint: '输出行列数与像元大小' },
      { label: '有效像元', hint: '参与计算/保留的像元数' },
      { label: '取值区间', hint: 'min ~ max' },
      { label: '类别数', hint: '分级后的类别数量' },
    ],
    credibility: [
      '裁剪后 bbox 应是实际交集范围，不是原栅格范围。',
      '掩膜按像元中心判定，边缘可能有一圈像元差异，属正常。',
      '分级结果带码表，才能打开属性表查看面积。',
    ],
    downstream: ['属性表与面积统计', '加权叠加', '植物适宜性分析', '布局制图'],
    failures: [
      { symptom: '裁剪结果为空', fix: '确认面与栅格范围有重叠，并检查面是否闭合。' },
      { symptom: '属性表提示没有类别码表', fix: '先对连续栅格执行「分级」，再打开属性表。' },
      { symptom: '掩膜后像元数异常', fix: '检查保留类别码是否与栅格码表一致。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'dem-render': {
    key: 'dem-render',
    title: 'DEM 地形渲染',
    icon: '🌄',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '把 DEM 按高程分层设色、灰阶或山体阴影渲染，用于判读山脊、沟谷与宏观起伏。',
    minimum: ['工作区已加载 1 个 DEM 图层'],
    recommended: ['先用分层设色确认高程区间是否合理', '山体阴影从方位角 315°、高度角 45° 起步', '垂直夸大 1–2 倍，过高会放大噪声'],
    params: [
      {
        name: '渲染方式',
        defaultValue: '分层设色',
        recommended: '判读起伏用山体阴影，读高程用分层设色',
        increase: '不适用（方式切换不是数值大小）。',
        decrease: '不适用；切到山体阴影会隐藏高程色带，只保留明暗。',
      },
      {
        name: '光照方位角 / 高度角',
        defaultValue: '315° / 45°',
        recommended: '315°、45°，模拟西北方向斜射光',
        increase: '方位角调大：亮面转向另一侧，山脊判读方向随之改变。',
        decrease: '高度角调小：阴影更长、对比更强，低角度容易把噪声当沟谷。',
      },
      {
        name: '垂直夸大',
        defaultValue: '1',
        recommended: '1–2',
        increase: '调大：起伏更夸张、细节更醒目，但坡度感被放大失真。',
        decrease: '调到 1 以下会压平地形，不利于判读沟谷。',
      },
    ],
    metrics: [
      { label: '渲染方式', hint: '分层设色 / 灰阶 / 山体阴影' },
      { label: '高程区间', hint: '有效像元 min ~ max' },
      { label: '有效像元', hint: '参与渲染的像元数' },
      { label: '光照参数', hint: '仅山体阴影显示方位角/高度角/夸大' },
      { label: '像元尺寸', hint: '约算为米，影响细节可信度' },
    ],
    credibility: [
      '渲染只是显示，不改变 DEM 数值；颜色好看不代表高程正确。',
      '山体阴影的明暗是光照模拟，不是真实日照；方位角换了，亮暗面会整体翻转。',
      '像元尺寸越大，山脊线越粗糙，阴影边缘会出现明显锯齿。',
    ],
    downstream: ['生成等高线', '坡度 / 坡向', '剖面分析', '水文分析'],
    failures: [
      { symptom: '工作区没有 DEM', fix: '先在图层面板加载 DEM 示例数据或导入 GeoTIFF。' },
      { symptom: '山体阴影一片灰、看不出地形', fix: '把高度角降到 30°–45°，并检查垂直夸大是否为 1。' },
      { symptom: '地形明显发糊', fix: '换更高分辨率 DEM，或减小垂直夸大避免噪声被放大。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'dem-contour': {
    key: 'dem-contour',
    title: '等高线生成',
    icon: '🗺️',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '按固定等高距在 DEM 上追踪等值线，把连续高程切成一条条可读的线要素。',
    minimum: ['已加载 DEM', 'DEM 有效像元的高程有起伏（不是全平）'],
    recommended: ['等高距取高程跨度的 1/20–1/50', '生成后检查条数与覆盖区间是否合理'],
    params: [
      {
        name: '等高距',
        defaultValue: '自动（按高程跨度估算）',
        recommended: '高程跨度的 1/20–1/50',
        increase: '调大：线更少、图面更干净，但小沟谷会被忽略。',
        decrease: '调小：线更密、细节更多，但顶点数和文件体积迅速增加。',
      },
    ],
    metrics: [
      { label: '等高距', hint: '相邻两条线的高程差（米）' },
      { label: '等高线条数', hint: '生成成功的线要素数' },
      { label: '覆盖高程区间', hint: '首条 ~ 末条高程' },
      { label: '顶点数', hint: '全部线要素顶点总数，影响渲染' },
    ],
    credibility: [
      '等高线值来自 DEM 采样，DEM 不准时线也会跟着偏。',
      '等高距过大时，几条线之间的大片区域没有信息，不能据此判断坡度。',
      '平顶 / 洼地可能出现闭合小环，属于正常地形表达，不一定是错误。',
    ],
    downstream: ['叠加到地形底图', '坡度坡向校核', '剖面端点选择', '布局制图'],
    failures: [
      { symptom: '生成 0 条等高线', fix: '把等高距调小到高程跨度的 1/50 左右，或换有起伏的 DEM。' },
      { symptom: 'DEM 没有有效高程', fix: '检查 DEM 是否全为 NoData，重新加载数据。' },
      { symptom: '线条过密卡顿', fix: '调大等高距，或先裁剪到目标范围再生成。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'dem-profile': {
    key: 'dem-profile',
    title: '地形剖面',
    icon: '📈',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '在地图上点选起终点，沿直线采样 DEM 高程，输出距离—高程剖面曲线。',
    minimum: ['已加载 DEM', '起终点都在 DEM 覆盖范围内'],
    recommended: ['两点跨越目标地形单元', '结合等高线确认端点位置'],
    params: [
      {
        name: '剖面起终点',
        defaultValue: '在地图上点选',
        recommended: '选择跨越山脊或沟谷的代表性断面',
        increase: '距离越长：剖面覆盖越广，单点细节被拉平。',
        decrease: '距离越短：局部细节更多，但代表性下降。',
      },
    ],
    metrics: [
      { label: 'DEM 尺寸', hint: '参与采样的行列数' },
      { label: '高程区间', hint: '全 DEM 的 min ~ max' },
      { label: '有效像元', hint: '可参与采样的像元数' },
      { label: '剖面长度', hint: '起终点的大圆距离' },
    ],
    credibility: [
      '剖面只沿一条线采样，不能代表整片区域。',
      '起点或终点落在 NoData 上时，曲线会出现断点。',
      '像元越粗，剖面台阶感越强，微小起伏会被抹掉。',
    ],
    downstream: ['坡度坡向复核', '水文路径判读', '剖面图导出', '布局制图'],
    failures: [
      { symptom: '剖面没有曲线', fix: '确认起终点都在 DEM 范围内，并重新点选。' },
      { symptom: '曲线大段空白', fix: '避开 NoData 区域，或换一条穿过有效像元的线。' },
      { symptom: '曲线过于阶梯化', fix: '换更高分辨率 DEM，或缩短剖面长度。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  slope: {
    key: 'slope',
    title: '坡度分析',
    icon: '⛰️',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '用 3×3 邻域计算每个像元的高程变化率，输出坡度（度或百分比）。',
    minimum: ['已加载 DEM', 'DEM 像元尺寸已知'],
    recommended: ['先确认投影与像元尺寸', '城市/工程尺度常用度制，坡面统计可用百分比'],
    params: [
      {
        name: '输出单位',
        defaultValue: '度（°）',
        recommended: '工程可读性用度；连续性统计用百分比',
        increase: '百分比数值随坡度非线性放大，60° 约等于 173%。',
        decrease: '换成度制可避免大坡度被夸大观感。',
      },
    ],
    metrics: [
      { label: '输出单位', hint: '度 / 百分比' },
      { label: '坡度统计', hint: '最小 / 平均 / 最大 / 中位数' },
      { label: '无效像元占比', hint: '边缘与 NoData 邻域无法计算' },
      { label: '像元尺寸', hint: '约算米制，直接决定坡度灵敏度' },
    ],
    credibility: [
      '边缘一圈像元通常无效，占比明显偏高说明 DEM 太小或 NoData 太多。',
      '像元尺寸越大，坡度被平均得越平缓；换个分辨率数值会变。',
      '中位数比平均值更抗极端值，报告坡度时优先看中位数。',
    ],
    downstream: ['坡向分析', '适宜性评价', '水土保持分级', '布局制图'],
    failures: [
      { symptom: '没有 DEM，无法计算', fix: '先加载 DEM 示例数据或导入栅格。' },
      { symptom: '结果全为 NoData', fix: '检查 DEM 是否全平或全空；换有起伏的 DEM。' },
      { symptom: '坡度整体偏小', fix: '确认像元尺寸单位是否为米，而不是误把度当米。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  aspect: {
    key: 'aspect',
    title: '坡向分析',
    icon: '🌗',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '按 3×3 邻域的最大下坡方向，把每个像元归入八方位或连续角度。',
    minimum: ['已加载 DEM', 'DEM 有可分辨的起伏'],
    recommended: ['用八方位便于统计与配色', '平缓区要单独标注，不要强行给方向'],
    params: [
      {
        name: '输出形式',
        defaultValue: '八方位（N/NE/E…）',
        recommended: '统计占比用八方位，连续分析用 0–360°',
        increase: '连续角度信息更细，但图例更难读。',
        decrease: '八方位概括性更强，适合做朝向占比。',
      },
    ],
    metrics: [
      { label: '输出形式', hint: '八方位 / 连续角度' },
      { label: '主导坡向', hint: '占比最高的方位' },
      { label: '主导占比', hint: '主导方位像元 / 有效像元' },
      { label: '平缓像元占比', hint: '坡度接近 0 时方向无意义' },
      { label: '无效像元占比', hint: '边缘与 NoData 邻域' },
    ],
    credibility: [
      '平地没有明确坡向，平缓像元占比高时不要过度解读主导方位。',
      '坡向是局部 3×3 方向，不代表整座山体的朝向。',
      'DEM 噪声会让坡向在相邻像元间来回跳，成片一致性差时先平滑 DEM。',
    ],
    downstream: ['光照/日照分析', '植被适宜性', '坡向分区统计', '布局制图'],
    failures: [
      { symptom: '没有 DEM，无法计算', fix: '先加载 DEM 示例数据或导入栅格。' },
      { symptom: '大面积平地仍显示方向', fix: '这是算法按极小坡度给的近似方向，解读时结合坡度筛选。' },
      { symptom: '坡向跳变严重', fix: '先对 DEM 做平滑或换更高精度数据。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'precip-idw': {
    key: 'precip-idw',
    title: '降水 IDW 插值',
    icon: '🌧️',
    inputTypes: ['点（站点）'],
    whatItDoes: '把降水站点数值按距离反比加权，插值成规则降水网格。',
    minimum: ['至少 3 个降水站点', '站点含 precip_mm 等数值字段'],
    recommended: ['10 站以上且覆盖边界', '像元取平均站距的 1/5–1/10', '幂次 2 起步'],
    params: [
      {
        name: '网格分辨率',
        defaultValue: '64 × 64',
        recommended: '64–128；更大网格更细但更慢',
        increase: '调大：像元更小、细节更多、文件更大。',
        decrease: '调小：网格更粗、速度快，但站点差异被抹平。',
      },
      {
        name: '幂次 power',
        defaultValue: '2',
        recommended: '2',
        increase: '调大：更贴最近站点，容易出现“牛眼”。',
        decrease: '调小：更平滑，但极值被低估。',
      },
    ],
    metrics: [
      { label: '参与站数', hint: '有效站 / 输入站' },
      { label: '网格尺寸', hint: '列 × 行与像元大小' },
      { label: '值域', hint: '降水 mm 的 min ~ max' },
      { label: '有效像元占比', hint: '接近 100% 为正常' },
      { label: '幂次', hint: '距离衰减强度' },
    ],
    credibility: [
      '站点之间的降水是内插示意值，不是实测。',
      '站点稀疏时，山区地形对降水的抬升效应无法体现。',
      '值域明显超出站点实测范围时，检查幂次是否过大。',
    ],
    downstream: ['生成等降水量线', '降水栅格分级', '按面统计', '叠加植被/地形'],
    failures: [
      { symptom: '站点不足 3 个', fix: '加载降水站点示例数据，或补足站点后重跑。' },
      { symptom: '没有有效数值', fix: '选择 precip_mm 字段，排除空值/文本值。' },
      { symptom: '结果大片空值', fix: '检查站点是否落在网格范围外，或降低幂次。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'precip-isoline': {
    key: 'precip-isoline',
    title: '等降水量线',
    icon: '〰️',
    inputTypes: ['降水栅格'],
    whatItDoes: '在降水网格上按固定间隔追踪等值线，得到等降水量线要素。',
    minimum: ['已生成降水栅格', '栅格值域有明显差异'],
    recommended: ['等高距取值域的 1/10 左右', '结合 IDW 的 RMSE 判断可信度'],
    params: [
      {
        name: '等值距',
        defaultValue: '自动（按值域估算）',
        recommended: '值域的 1/10–1/20',
        increase: '调大：线更少、图更干净，但降水梯度被概括。',
        decrease: '调小：线更密、细节更多，但可能满屏碎线。',
      },
    ],
    metrics: [
      { label: '等值距', hint: '相邻等值线的降水差（mm）' },
      { label: '等值线条数', hint: '成功生成的线要素数' },
      { label: '值域', hint: '降水栅格的 min ~ max' },
      { label: '顶点数', hint: '全部等值线顶点总数' },
    ],
    credibility: [
      '等值线只是插值面的切割，不代表真实观测等值线。',
      '值域跨度过小时，等值线可能只有几条甚至为零。',
      '站点稀疏区的等值线应视为示意，不要用于工程定量。',
    ],
    downstream: ['叠加地形底图', '降水分区统计', '布局制图'],
    failures: [
      { symptom: '生成 0 条等值线', fix: '调小等值距，或先检查降水栅格值域是否有差异。' },
      { symptom: '等值线集中在很小区域', fix: '检查插值时网格范围是否过窄。' },
      { symptom: '线条碎且乱', fix: '调大等值距，或对降水栅格先做平滑。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'plant-factors': {
    key: 'plant-factors',
    title: '植物生态因子生成',
    icon: '🌱',
    inputTypes: ['DEM', '降水栅格', '土壤/植被图层'],
    whatItDoes: '把高程、坡度、坡向、降水、土壤与植被等转换为同一分析网格上的评价因子。',
    minimum: ['已加载 DEM', '至少 1 个可用的降水或土壤/植被因子'],
    recommended: ['统一到同一网格与范围', '先检查各因子是否覆盖研究区'],
    params: [
      {
        name: '分析网格',
        defaultValue: '按 DEM 分辨率自动',
        recommended: '与 DEM 同网格，避免二次重采样',
        increase: '网格越细：因子更精细，但计算量与内存上升。',
        decrease: '网格越粗：速度快，但小斑块生境丢失。',
      },
    ],
    metrics: [
      { label: '分析网格', hint: '列 × 行' },
      { label: '参与因子', hint: '成功生成的因子 / 可用因子' },
      { label: '土壤因子', hint: '是否有土壤类型栅格' },
      { label: '有效像元', hint: '全部因子都有效的像元数' },
    ],
    credibility: [
      '因子只是评价输入，不是结论；因子缺失时结论会明显偏。',
      '土壤/植被图层缺失时，只能用地形与降水因子，适用范围要写清。',
      '不同来源因子先统一网格，否则叠加会出现错位。',
    ],
    downstream: ['加权叠加', '适宜性分级', '综合区划', '布局制图'],
    failures: [
      { symptom: '没有 DEM，无法生成地形因子', fix: '先加载 DEM 示例数据。' },
      { symptom: '参与因子过少', fix: '补充降水栅格或土壤/植被图层后再生成。' },
      { symptom: '因子范围不一致', fix: '先裁剪到同一研究区，再重新生成因子。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'plant-zoning': {
    key: 'plant-zoning',
    title: '植物适宜性加权叠加与区划',
    icon: '🧩',
    inputTypes: ['评价因子栅格'],
    whatItDoes: '按权重把多个生态因子加权求和，再用分级方法划成适宜/较适宜/不适宜区。',
    minimum: ['至少 2 个参与因子', '权重为正且总和不为 0'],
    recommended: ['权重来自同一套 AHP/文献体系', '用土地利用掩膜剔除建成区/水体', '分级后检查各类占比是否合理'],
    params: [
      {
        name: '权重来源',
        defaultValue: '内置 AHP 权重（可归一化）',
        recommended: '与研究对象匹配的文献/AHP 体系',
        increase: '某因子权重调大：该类条件在结果中更强势，容易压过其他因子。',
        decrease: '某因子权重调小：该条件影响减弱，可能被其他因子掩盖。',
      },
      {
        name: '分级方法',
        defaultValue: 'Jenks 自然断点（3 类）',
        recommended: '偏态分布用 Jenks，均匀分布用等间距',
        increase: '级数调大：分区更细，图例更长，每类样本变少。',
        decrease: '级数调小：分区更概括，细节被合并。',
      },
    ],
    metrics: [
      { label: '参与因子', hint: '实际进入加权的因子数' },
      { label: '权重来源', hint: '内置 AHP / 自定义归一化' },
      { label: '分级方法', hint: 'Jenks / 等间距与级数' },
      { label: '各类面积占比', hint: '适宜 / 较适宜 / 不适宜' },
      { label: '土地利用掩膜剔除', hint: '被剔除像元占比' },
      { label: '有效像元', hint: '最终参与分级的像元数' },
    ],
    credibility: [
      '权重是主观/文献假设，结果对权重极敏感，必须做敏感性说明。',
      '分级边界是统计断点，不是生态阈值；不要当作硬性红线。',
      '掩膜剔除比例过高时，剩余区域可能只代表局部，结论不能外推。',
    ],
    downstream: ['分区统计', '导出区划图层', '叠加现状植被校验', '布局制图'],
    failures: [
      { symptom: '参与因子不足 2 个', fix: '先回到因子生成，补齐降水或土壤因子。' },
      { symptom: '权重和为 0 或含负值', fix: '把权重改为正数并归一化后再叠加。' },
      { symptom: '掩膜后没有剩余像元', fix: '检查土地利用保留类别是否选反，或缩小掩膜范围。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-reclass': {
    key: 'raster-reclass',
    title: '栅格重分类',
    icon: '🎨',
    inputTypes: ['栅格'],
    whatItDoes: '按给定的区间/阈值把连续值映射成新的类别码值。',
    minimum: ['1 个数值栅格', '至少 1 条有效的分类区间'],
    recommended: ['先看直方图再定断点', '区间要覆盖全部有效值域', '重分类后检查码表'],
    params: [
      {
        name: '分类区间',
        defaultValue: '按业务阈值填写',
        recommended: '相邻区间首尾相接、不重叠',
        increase: '上限调大：更多像元落入高值类。',
        decrease: '下限调大：低值像元被归入更高类别。',
      },
    ],
    metrics: [
      { label: '分类区间数', hint: '成功应用的区间条数' },
      { label: '有效像元', hint: '参与重分类的像元数' },
      { label: '输出值域', hint: '新码值的 min ~ max' },
      { label: '像元尺寸', hint: '重分类不改变分辨率' },
    ],
    credibility: [
      '断点位置决定类别，换一组阈值结果会整体变化。',
      '区间未覆盖的像元会保留 NoData，检查有效像元是否明显减少。',
      '重分类不改变空间分辨率，别把类别边界当精确边界。',
    ],
    downstream: ['分区统计', '掩膜', '加权叠加', '布局制图'],
    failures: [
      { symptom: '没有可用的分类区间', fix: '至少填一条下限/上限都有效的区间。' },
      { symptom: '有效像元大幅减少', fix: '让区间覆盖完整值域，避免值落在区间外。' },
      { symptom: '输出只有一个类别', fix: '检查区间是否过宽或断点重复。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-grade': {
    key: 'raster-grade',
    title: '栅格分级',
    icon: '🪜',
    inputTypes: ['栅格'],
    whatItDoes: '按等间距或 Jenks 自然断点把连续栅格分成若干级别，并生成码表与配色。',
    minimum: ['1 个数值栅格', '有效像元至少有 2 种不同取值'],
    recommended: ['偏态分布用 Jenks', '级数 2–12（常用 3–7 便于读图）', '分级后打开属性表核对占比'],
    params: [
      {
        name: '分级方法',
        defaultValue: 'Jenks',
        recommended: '偏态用 Jenks，均匀分布用等间距',
        increase: '不适用（方法切换不是数值大小）。',
        decrease: '不适用；等间距在长尾分布上会让中间类过宽。',
      },
      {
        name: '分级级数',
        defaultValue: '5',
        recommended: '2–12（常用 3–7）',
        increase: '调大：类别更细，图例更长，每类样本变少。',
        decrease: '调小：类别更粗，概括性更强，细节被合并。',
      },
    ],
    metrics: [
      { label: '分级方法', hint: 'Jenks / 等间距' },
      { label: '级数', hint: '实际生成的类别数' },
      { label: '有效像元', hint: '参与分级的像元数' },
      { label: '各类占比', hint: '最高/最低类的面积占比' },
      { label: '像元尺寸', hint: '分级不改变分辨率' },
    ],
    credibility: [
      'Jenks 断点由样本分布决定，换范围重跑断点会变，跨区不可直接比较。',
      '级数越多，单类样本越少，小类占比可能只是噪声。',
      'NoData 不参与分级，占比统计以有效像元为分母。',
    ],
    downstream: ['属性表面积统计', '重分类', '加权叠加', '布局制图'],
    failures: [
      { symptom: '有效像元不足或值域为 0', fix: '换有差异的栅格，或先检查 NoData 比例。' },
      { symptom: '只有 1 个类别', fix: '把级数调大，或改用 Jenks 适应偏态分布。' },
      { symptom: '图例过长', fix: '把级数调到 5 左右再出图。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-overlay': {
    key: 'raster-overlay',
    title: '栅格加权叠加',
    icon: '➕',
    inputTypes: ['栅格（2 个及以上）'],
    whatItDoes: '把多个栅格按权重逐像元加权求和，得到综合评价值栅格。',
    minimum: ['至少 2 个栅格', '每个栅格都有非零权重', '所有栅格网格一致'],
    recommended: ['先统一网格与范围', '权重归一化到总和 1', '叠加前检查各图层值域是否同量级'],
    params: [
      {
        name: '图层权重',
        defaultValue: '按业务/AHP 设定',
        recommended: '归一化后总和为 1',
        increase: '某层权重调大：该层在综合值中占比更高。',
        decrease: '某层权重调小：该层影响减弱，极端值被其他层掩盖。',
      },
    ],
    metrics: [
      { label: '输入栅格数', hint: '实际参与叠加的图层数' },
      { label: '权重和', hint: '归一化前/后的权重合计' },
      { label: '有效像元', hint: '全部输入都有效的像元数' },
      { label: '输出值域', hint: '加权结果的 min ~ max' },
    ],
    credibility: [
      '不同量级的栅格直接相加会被大量级图层主导，先标准化。',
      '任一输入为 NoData 时该像元通常也变 NoData，有效像元会减少。',
      '权重是假设，叠加结果不是客观真值。',
    ],
    downstream: ['分级', '适宜性区划', '属性统计', '布局制图'],
    failures: [
      { symptom: '参与图层不足 2 个', fix: '再添加一个同网格的栅格图层。' },
      { symptom: '权重和异常或含负值', fix: '把权重改为正数并归一化。' },
      { symptom: '有效像元很少', fix: '先裁剪/重采样到同一网格与范围。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-mask': {
    key: 'raster-mask',
    title: '栅格掩膜',
    icon: '🎭',
    inputTypes: ['栅格 + 面/类别栅格'],
    whatItDoes: '按掩膜面或保留类别剔除不需要的像元，只留下目标区域。',
    minimum: ['1 个输入栅格', '1 个掩膜面或带码表的类别栅格'],
    recommended: ['掩膜与栅格范围有重叠', '先确认保留类别码', '掩膜后检查剔除比例'],
    params: [
      {
        name: '保留类别',
        defaultValue: '按业务选择',
        recommended: '只保留需要分析的类别码',
        increase: '保留更多类别：剩余像元更多、范围更宽。',
        decrease: '保留更少类别：剔除更多、有效像元更少。',
      },
    ],
    metrics: [
      { label: '掩膜来源', hint: '面图层或类别栅格' },
      { label: '保留像元', hint: '掩膜后剩余像元数' },
      { label: '剔除比例', hint: '被剔除像元 / 原有效像元' },
      { label: '像元尺寸', hint: '掩膜不改变分辨率' },
    ],
    credibility: [
      '掩膜按像元中心判定，边界会有一圈像元级差异。',
      '剔除比例过高时，剩余样本可能只代表局部。',
      '掩膜只做空间筛选，不改变像元值。',
    ],
    downstream: ['分级', '加权叠加', '适宜性分析', '布局制图'],
    failures: [
      { symptom: '没有掩膜图层', fix: '先加载一个面图层或类别栅格作为掩膜。' },
      { symptom: '掩膜后像元为 0', fix: '检查掩膜范围是否与栅格重叠，或保留类别是否选反。' },
      { symptom: '剔除比例异常', fix: '核对类别码与栅格码表是否一致。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-clip': {
    key: 'raster-clip',
    title: '栅格裁剪',
    icon: '✂️',
    inputTypes: ['栅格 + 面'],
    whatItDoes: '按面要素的包围盒截取栅格，输出只覆盖目标范围的新栅格。',
    minimum: ['1 个输入栅格', '1 个面图层且与栅格有重叠'],
    recommended: ['面尽量接近研究区边界', '裁剪后核对 bbox 与有效像元'],
    params: [
      {
        name: '裁剪面',
        defaultValue: '当前选中的面图层',
        recommended: '单个、闭合、与研究区一致的面',
        increase: '范围调大：输出更大、像元更多。',
        decrease: '范围调小：输出更小，但可能裁掉缓冲区。',
      },
    ],
    metrics: [
      { label: '输出范围', hint: '裁剪后的 bbox' },
      { label: '输出尺寸', hint: '列 × 行' },
      { label: '有效像元', hint: '裁剪后剩余像元数' },
      { label: '像元尺寸', hint: '裁剪不改变分辨率' },
    ],
    credibility: [
      '当前按包围盒裁剪，不是按面边界逐像元裁切，角落可能包含面外像元。',
      'bbox 应是实际交集范围，不是原栅格范围。',
      '裁剪不重采样，像元值保持原样。',
    ],
    downstream: ['分级', '掩膜', '叠加分析', '布局制图'],
    failures: [
      { symptom: '裁剪结果为空', fix: '确认面与栅格范围有重叠，且面已闭合。' },
      { symptom: '输出范围仍是整幅栅格', fix: '检查是否选中了正确的面图层。' },
      { symptom: '边缘出现多余像元', fix: '这是包围盒裁剪的正常现象；需要精确边界请改用掩膜。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'raster-resample': {
    key: 'raster-resample',
    title: '栅格重采样',
    icon: '🔍',
    inputTypes: ['栅格'],
    whatItDoes: '按最近邻或双线性把栅格缩放到新的行列数，统一到目标分辨率。',
    minimum: ['1 个数值栅格', '目标宽高大于 0'],
    recommended: ['连续场用双线性，类别栅格用最近邻', '放大倍数不宜超过 4 倍'],
    params: [
      {
        name: '目标尺寸',
        defaultValue: '按当前行列数',
        recommended: '与下游分析网格一致',
        increase: '行列调大：像元更小，细节被插值“造”出来，文件更大。',
        decrease: '行列调小：速度快，但小斑块被平均掉。',
      },
      {
        name: '重采样方法',
        defaultValue: '双线性',
        recommended: '连续值双线性，类别值最近邻',
        increase: '不适用（方法切换不是数值大小）。',
        decrease: '最近邻会保留原值但产生锯齿；双线性更平滑但会改值。',
      },
    ],
    metrics: [
      { label: '原尺寸', hint: '重采样前行列数' },
      { label: '新尺寸', hint: '重采样后行列数' },
      { label: '像元变化', hint: '放大/缩小倍数' },
      { label: '有效像元', hint: '重采样后有效像元数' },
    ],
    credibility: [
      '重采样不会创造真实细节，放大只是插值估计。',
      '类别栅格用双线性会产生不存在的中间码值，必须用最近邻。',
      '多次重采样会累积误差，尽量一次到位。',
    ],
    downstream: ['栅格叠加', '分级', '适宜性分析', '布局制图'],
    failures: [
      { symptom: '目标尺寸无效', fix: '输入大于 0 的宽高，且不要超过内存上限。' },
      { symptom: '结果出现新码值', fix: '类别栅格改用最近邻重采样。' },
      { symptom: '结果明显发糊', fix: '减小放大倍数，或换原始高分辨率数据。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'zonal-stats': {
    key: 'zonal-stats',
    title: '栅格分区统计',
    icon: '🧮',
    inputTypes: ['栅格 + 面'],
    whatItDoes: '按面要素逐区统计栅格的 count / min / max / mean / std / area，并可选写回分区面属性表。',
    minimum: ['1 个数值栅格', '1 个 Polygon / MultiPolygon 面图层', '两者范围有重叠'],
    recommended: ['栅格与分区面使用同一坐标系', '像元中心落在面内才计入，边界像元需接受这一偏差', '先小范围试跑，再全量统计'],
    params: [
      {
        name: '写回分区面属性表',
        defaultValue: 'true',
        recommended: '需要后续按区制图或导出时开启',
        increase: '开启：统计值写入 zones 图层字段 zs_<栅格名>_count/min/max/mean/std，重复执行覆盖同名字段。',
        decrease: '关闭：只在结果卡与统计表中出现，不改动 zones 图层属性。',
      },
    ],
    metrics: [
      { label: '分区数', hint: '参与统计的面要素数' },
      { label: '有效分区', hint: '至少含 1 个有效像元的分区' },
      { label: '像元总数', hint: '所有分区命中的有效像元合计' },
      { label: '统计面积', hint: '按像元度数尺寸与中心纬度换算的 km²' },
      { label: '均值区间', hint: '各分区均值的最小值~最大值' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '按像元中心采样，边界像元的归属与按面积加权统计不同，小面误差更明显。',
      '统计面积由像元数与像元尺寸换算，不是面要素几何面积。',
      '无有效像元的分区 count=0、其余统计值为空，不能当作 0 值参与平均。',
    ],
    downstream: ['按区制图', '分区属性表导出', '进一步分级与叠加', '布局出图'],
    failures: [
      { symptom: '分区统计缺少栅格输入', fix: '把数值栅格接到该步骤的 raster 槽位。' },
      { symptom: '分区统计缺少面要素输入', fix: '把 Polygon / MultiPolygon 面图层接到 zones 槽位。' },
      { symptom: '分区统计缺少 guideKey', fix: '在工作流里为该节点设置结果卡归属（guideKey）。' },
      { symptom: '某些分区统计为空', fix: '检查面与栅格是否重叠，或面是否闭合、是否为面要素。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-fill': {
    key: 'hydro-fill',
    title: '水文 · 填洼',
    icon: '💧',
    inputTypes: ['DEM 栅格'],
    whatItDoes: '把 DEM 中的封闭洼地抬升到出口高程，保证后续水流能连续流出。',
    minimum: ['已加载 DEM', 'DEM 范围完整、没有大片 NoData'],
    recommended: ['先填洼再做流向', '记录修复像元数，过大说明 DEM 有异常'],
    params: [
      {
        name: '填洼方式',
        defaultValue: 'Priority-Flood',
        recommended: '默认即可',
        increase: '不适用（算法切换不是数值大小）。',
        decrease: '不适用；不同算法对平原区修复量略有差异。',
      },
    ],
    metrics: [
      { label: '输入 DEM', hint: '参与填洼的图层名' },
      { label: '填洼像元数', hint: '被抬升的像元数' },
      { label: '修复占比', hint: '填洼像元 / 有效像元' },
      { label: '产出图层', hint: '生成的填洼 DEM' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '填洼会改高程，修复占比很高时先检查 DEM 是否有大片洼地/噪声。',
      '平原区天然微洼地也会被填，可能改变真实汇流路径。',
      '填洼结果只服务于水文，不要当作原始高程使用。',
    ],
    downstream: ['流向', '汇流累积', '河网提取', '集水区'],
    failures: [
      { symptom: 'DEM 未加载', fix: '先在工作区加载一个 DEM 图层。' },
      { symptom: '填洼像元数异常大', fix: '检查 DEM 是否有 NoData 孔洞或人工坑，先修复数据。' },
      { symptom: '执行报错', fix: '缩小 DEM 范围或换更规整的 DEM 后重试。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-flowdir': {
    key: 'hydro-flowdir',
    title: '水文 · 流向',
    icon: '➡️',
    inputTypes: ['填洼 DEM'],
    whatItDoes: '按 D8 规则为每个像元指定最陡下坡方向，输出 1–8 方向编码。',
    minimum: ['已有填洼 DEM（或可直接用原始 DEM）'],
    recommended: ['先填洼再算流向', '检查边缘像元是否有效'],
    params: [
      {
        name: '流向算法',
        defaultValue: 'D8',
        recommended: 'D8（与后续汇流累积配套）',
        increase: '不适用（算法切换不是数值大小）。',
        decrease: '不适用；D8 在平缓区容易产生长直路径。',
      },
    ],
    metrics: [
      { label: '输入 DEM', hint: '参与计算的 DEM' },
      { label: '有效像元', hint: '成功赋方向的像元数' },
      { label: '方向编码', hint: '1–8 对应八方向' },
      { label: '产出图层', hint: '流向栅格' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      'D8 只取最陡一个方向，平缓区路径可能被人为拉直。',
      '边缘像元没有完整邻域，通常无效，属正常。',
      '流向依赖填洼结果，未填洼时洼地会变成“死点”。',
    ],
    downstream: ['汇流累积', '河网提取', '集水区'],
    failures: [
      { symptom: '没有可用 DEM', fix: '先加载 DEM，必要时先执行填洼。' },
      { symptom: '有效像元明显偏少', fix: '检查 DEM 边缘 NoData 与范围是否完整。' },
      { symptom: '流向大面积指向同一方向', fix: '检查 DEM 是否过于平坦，先填洼或换数据。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-flowacc': {
    key: 'hydro-flowacc',
    title: '水文 · 汇流累积',
    icon: '🌊',
    inputTypes: ['流向栅格'],
    whatItDoes: '沿流向把上游像元逐个累加，得到每个像元的上游汇水像元数。',
    minimum: ['已有流向栅格'],
    recommended: ['先确认流向有效像元比例', '汇流累积值越大表示汇水越集中'],
    params: [
      {
        name: '权重方式',
        defaultValue: '按像元数累计',
        recommended: '默认即可；有降雨权重时再改',
        increase: '权重调大：累积值整体抬高，阈值需同步调整。',
        decrease: '权重调小：累积值降低，河网更难提取。',
      },
    ],
    metrics: [
      { label: '输入流向', hint: '参与累积的流向图层' },
      { label: '有效像元', hint: '成功累积的像元数' },
      { label: '最大汇流累积', hint: '全图最大上游像元数' },
      { label: '产出图层', hint: '汇流累积栅格' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '累积值是相对上游像元数，不是流量（缺少降雨/面积权重）。',
      '流向错误会被累积放大，先检查流向图。',
      '边缘与 NoData 会把累积截断，最大值可能偏小。',
    ],
    downstream: ['河网提取', '集水区', '汇流分析'],
    failures: [
      { symptom: '没有流向栅格', fix: '先执行「流向」生成流向图层。' },
      { symptom: '累积值全为 1', fix: '检查流向是否全部指向图外或 DEM 是否平坦。' },
      { symptom: '最大累积值异常小', fix: '确认 DEM 范围完整、边缘 NoData 不过多。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-stream': {
    key: 'hydro-stream',
    title: '水文 · 河网提取',
    icon: '🛰️',
    inputTypes: ['汇流累积栅格'],
    whatItDoes: '以汇流累积阈值筛出河道像元，并按 Strahler 规则分级。',
    minimum: ['已有汇流累积栅格'],
    recommended: ['阈值先按最大累积的 0.5%–2% 试算', '对比不同阈值看河网密度'],
    params: [
      {
        name: '河网阈值',
        defaultValue: '按最大累积的 1%',
        recommended: '最大累积的 0.5%–2%',
        increase: '阈值调大：只保留主河道，河网更稀、河段更少。',
        decrease: '阈值调小：支流更多、河网更密，也更容易把噪声当河道。',
      },
    ],
    metrics: [
      { label: '阈值', hint: '提取河网所用的累积阈值' },
      { label: '河段数', hint: '提取出的河段要素数' },
      { label: '分级', hint: 'Strahler 最大分级' },
      { label: '产出图层', hint: '河网栅格/矢量' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '河网是阈值筛选结果，不是实测水系；阈值变了河网就变。',
      '阈值过小会把坡面噪声当成河道，过大会漏掉支流。',
      '平原区 D8 路径不可靠，河网形态仅供参考。',
    ],
    downstream: ['集水区划分', '河网转矢量', '水系制图'],
    failures: [
      { symptom: '没有河段（河网为空）', fix: '把阈值调小到最大累积的 0.5% 左右。' },
      { symptom: '河网密得像蛛网', fix: '把阈值调大，过滤坡面噪声。' },
      { symptom: '没有汇流累积栅格', fix: '先执行「汇流累积」。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-watershed': {
    key: 'hydro-watershed',
    title: '水文 · 集水区划分',
    icon: '🏞️',
    inputTypes: ['流向栅格', '出水口（点/坐标）'],
    whatItDoes: '从出水口沿流向反向追溯所有上游像元，划出该出水口的集水区。',
    minimum: ['已有流向栅格', '至少 1 个位于 DEM 范围内的出水口'],
    recommended: ['出水口放在河道上', '一次划分多个出水口便于对比'],
    params: [
      {
        name: '出水口',
        defaultValue: '地图点选或经纬度输入',
        recommended: '放在河网像元上',
        increase: '出水口越多：集水区越多，边界可能重叠。',
        decrease: '出水口越少：只得到局部集水区。',
      },
    ],
    metrics: [
      { label: '出水口数', hint: '参与划分的出水口数量' },
      { label: '集水区数', hint: '成功划出的集水区数量' },
      { label: '产出图层', hint: '集水区栅格' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '集水区边界依赖流向，流向错误会直接反映为错误边界。',
      '出水口不在河道上时，划出的可能是局部坡面汇水。',
      '多个出水口可能产生嵌套/重叠集水区，统计前先去重。',
    ],
    downstream: ['集水区统计', '河网转矢量', '水系制图', '布局制图'],
    failures: [
      { symptom: '出水口在 DEM 范围外', fix: '重新点选范围内的河道像元，或修正经纬度。' },
      { symptom: '没有流向栅格', fix: '先执行「流向」。' },
      { symptom: '集水区为空', fix: '检查出水口是否落在有效像元上。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-stream2feature': {
    key: 'hydro-stream2feature',
    title: '水文 · 河网转矢量',
    icon: '🗺️',
    inputTypes: ['河网栅格'],
    whatItDoes: '把河网像元抽成线要素，并按 Strahler 分级保留属性，便于制图与统计。',
    minimum: ['已有河网栅格'],
    recommended: ['先确认河网阈值与分级合理', '转换后检查线要素数与顶点数'],
    params: [
      {
        name: '简化容差',
        defaultValue: '0（不简化）',
        recommended: '制图可设 0.5–1 个像元',
        increase: '容差调大：线更平滑、顶点更少，但河道细节丢失。',
        decrease: '容差调小：更贴合栅格锯齿，顶点更多。',
      },
    ],
    metrics: [
      { label: '河段要素数', hint: '转换出的线要素数量' },
      { label: '顶点数', hint: '全部线要素顶点总数' },
      { label: '分级', hint: '保留的 Strahler 最大分级' },
      { label: '产出图层', hint: '河网矢量图层' },
      { label: '耗时', hint: '本次执行耗时' },
    ],
    credibility: [
      '矢量河网仍是阈值提取结果，不是实测河流中心线。',
      '简化容差过大会把弯曲河道拉直，影响长度统计。',
      '栅格锯齿转成矢量后会更明显，制图前可适当简化。',
    ],
    downstream: ['河网长度统计', '水系制图', '集水区叠加', '布局制图'],
    failures: [
      { symptom: '没有河网栅格', fix: '先执行「河网提取」。' },
      { symptom: '转换后没有线要素', fix: '检查河网阈值是否过大导致河网为空。' },
      { symptom: '线条锯齿严重', fix: '把简化容差调到 0.5–1 个像元。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-hand': {
    key: 'hydro-hand',
    title: '水文 · HAND 距河高差',
    icon: '📏',
    inputTypes: ['DEM', '河网栅格', 'D8 流向'],
    whatItDoes:
      '沿 D8 下游逐级累加相对高差，得到每个像元比它最终汇入的河道高出多少米（Height Above Nearest Drainage）。',
    minimum: ['已载入 DEM', '已提取河网（可自动补齐）'],
    recommended: ['河网阈值用面积制，山区取 0.2–1 km²', '先确认流向在边界处不再被强行拉向图外'],
    params: [
      {
        name: '河网阈值',
        defaultValue: '1000 像元',
        recommended: '30 m DEM 约 0.5 km²',
        increase: '阈值调大：河网更稀，HAND 整体变大，淹没更集中在下游主河道。',
        decrease: '阈值调小：支流更多，HAND 变小，淹没范围容易偏大。',
      },
    ],
    metrics: [
      { label: '有效像元', hint: '能汇入河网、具有 HAND 值的像元数' },
      { label: '河道像元', hint: '河网掩膜中的像元数' },
      { label: 'HAND 最小值', hint: '河道为 0，其他越接近 0 越易淹' },
      { label: 'HAND 最大值', hint: '离河道最远/最高的位置' },
      { label: 'HAND 平均值', hint: '整体距河高差的平均状况' },
    ],
    credibility: [
      'HAND 用的是填洼面算相对高差、原始 DEM 算河道基准，水深不会被低估。',
      '不汇入河网的像元（流向图外/NoData）不参与后续淹没，避免虚假连通。',
      '30 m DEM 下 HAND 有约 1–2 个像元的量化误差，不能用于地块级判定。',
    ],
    downstream: ['洪水淹没模拟', '水深分级', '风险区划'],
    failures: [
      { symptom: '没有 DEM', fix: '先在面板顶部选择并载入 DEM。' },
      { symptom: '河网为空', fix: '把河网阈值调小后重试。' },
      { symptom: '有效像元远少于总像元', fix: '检查 DEM 是否有大片 NoData 或流向是否大量指向图外。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'hydro-inundation': {
    key: 'hydro-inundation',
    title: '水文 · 洪水淹没模拟',
    icon: '🌊',
    inputTypes: ['DEM', '河网栅格', 'HAND'],
    whatItDoes:
      '给定河道水深 d0（或绝对水面高程 H0），用「水面高程 − 原始 DEM」算水深，并从河道出发做连通性 BFS，输出淹没范围、深度、面积与体积。',
    minimum: ['已载入 DEM', '已有 HAND 与河网（可自动补齐）'],
    recommended: ['先固定河网阈值做 1/2/3 m 情景对比', '山区务必保持连通性开启'],
    params: [
      {
        name: '水位模式',
        defaultValue: '河道水深 d0',
        recommended: '无实测水位时用 d0 做情景对比',
        increase: 'd0 调大：淹没范围与深度同步增加。',
        decrease: 'd0 调小：只在主河道附近淹没。',
      },
      {
        name: '连通性过滤',
        defaultValue: '开',
        recommended: '开（山区误判主要来自内陆洼地）',
        increase: '关闭后会把远离河道的内陆洼地也算成淹没区。',
        decrease: '开启后只保留与河道连通的淹没像元。',
      },
    ],
    metrics: [
      { label: '水位设定', hint: '本次使用的 d0 或 H0（m）' },
      { label: '淹没面积', hint: '按投影平面像元面积累加（km²）' },
      { label: '最大水深', hint: '原始 DEM 与水面高程之差的最大值（m）' },
      { label: '平均水深', hint: '淹没像元水深的平均值（m）' },
      { label: '水体体积', hint: 'Σdepth × 像元面积（万 m³）' },
      { label: '连通区域数', hint: '独立淹没斑块数量' },
    ],
    credibility: [
      '这是情景模拟，不是洪水预报；无实测流量/水位率定时只能做相对比较。',
      '均匀水位假设在山区会高估上游、低估下游。',
      '深度用原始 DEM 计算，填洼面只用于路由，避免系统性低估。',
    ],
    downstream: ['深度分级', '淹没 × 土地利用影响统计', '风险区划'],
    failures: [
      { symptom: '没有 DEM', fix: '先在面板顶部选择并载入 DEM。' },
      { symptom: '淹没面积为 0', fix: '把 d0 调大，或改用绝对水位 H0 模式。' },
      { symptom: '淹没斑块异常多', fix: '确认连通性已开启，并检查河网阈值是否过小。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'flood-hydrology': {
    key: 'flood-hydrology',
    title: '灾害 · 洪水水文预处理',
    icon: '💧',
    inputTypes: ['DEM'],
    whatItDoes:
      '按顺序执行填洼 → D8 流向 → 汇流累积 → 河网提取，为 HAND 与淹没模拟准备路由与河道数据；已算过的步骤直接复用。',
    minimum: ['已载入 DEM'],
    recommended: ['河网阈值先用 1000 像元跑通，再按流域面积调整', '确认 DEM 无大片 NoData'],
    params: [
      {
        name: '河网阈值',
        defaultValue: '1000 像元',
        recommended: '30 m DEM 约 0.5–1 km²',
        increase: '阈值调大：只保留主河道，河网更稀，后续淹没更集中在下游。',
        decrease: '阈值调小：支流被提取出来，淹没范围会向上游扩展。',
      },
    ],
    metrics: [
      { label: '填洼像元', hint: '被抬高的洼地像元数' },
      { label: '边界流出像元', hint: '流向指向图外的像元数' },
      { label: '最大汇流累积', hint: '全图最大的上游汇水像元数' },
      { label: '河网像元', hint: '达到阈值被判定为河道的像元数' },
      { label: '河段数', hint: '河网矢量化分段数' },
    ],
    credibility: [
      '填洼面只用于路由，不用于水深，避免系统性低估。',
      'D8 在平缓区可能把路径拉直，河网形态与阈值强相关。',
    ],
    downstream: ['HAND 计算', '淹没模拟'],
    failures: [
      { symptom: '请先选择 DEM 图层', fix: '在步骤 1 选择并载入 DEM。' },
      { symptom: '河网为空', fix: '把河网阈值调小后重试。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'flood-hand': {
    key: 'flood-hand',
    title: '灾害 · 洪水 HAND 计算',
    icon: '📏',
    inputTypes: ['DEM', '河网栅格', 'D8 流向'],
    whatItDoes:
      '沿 D8 下游累加相对高差，算出每个像元比最近河道高出多少米，作为淹没判定的相对高程指标。',
    minimum: ['已载入 DEM', '已提取河网'],
    recommended: ['先完成水文预处理', '保持河网阈值与淹没模拟一致'],
    params: [
      {
        name: '河网阈值',
        defaultValue: '1000 像元',
        recommended: '与水文预处理保持一致',
        increase: '阈值调大：只算主河道，HAND 整体偏大，淹没更保守。',
        decrease: '阈值调小：支流参与，HAND 偏小，淹没范围偏大。',
      },
    ],
    metrics: [
      { label: '有效像元', hint: '能汇入河网的像元数' },
      { label: '河道像元', hint: '河网掩膜像元数' },
      { label: 'HAND 最小值', hint: '河道为 0' },
      { label: 'HAND 平均值', hint: '整体距河高差' },
      { label: 'HAND 最大值', hint: '最远离河/最高的位置' },
    ],
    credibility: ['HAND 是相对高差，不是水深。', '不汇入河网的像元不参与淹没，避免虚假连通。'],
    downstream: ['淹没模拟', '深度分级'],
    failures: [
      { symptom: '没有 DEM', fix: '先在步骤 1 选择并载入 DEM。' },
      { symptom: '河网为空', fix: '先完成水文预处理或调小河网阈值。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'flood-inundation': {
    key: 'flood-inundation',
    title: '灾害 · 洪水淹没模拟',
    icon: '🌊',
    inputTypes: ['DEM', 'HAND', '河网栅格'],
    whatItDoes:
      '给定河槽以上水深 d0 或绝对水面高程 H0，用「水面高程 − 原始 DEM」算水深，并从河道出发做连通性过滤，输出范围、深度、面积与体积。',
    minimum: ['已载入 DEM', '已完成 HAND'],
    recommended: ['用 1/2/3 m 做情景对比，而不是给单一确定性结论', '山区保持连通性开启'],
    params: [
      {
        name: '水位模式',
        defaultValue: '河槽以上水深 d0 = 2 m',
        recommended: '无实测水位时用 d0 情景对比；有警戒水位时用 H0',
        increase: 'd0 调大：水面抬升，淹没范围与深度同步增加。',
        decrease: 'd0 调小：只在主河道附近浅层淹没。',
      },
      {
        name: '连通性过滤',
        defaultValue: '开',
        recommended: '开',
        increase: '关闭会把远离河道的内陆洼地也算成淹没区。',
        decrease: '开启只保留与河道连通的像元。',
      },
    ],
    metrics: [
      { label: '淹没面积', hint: '投影平面累加（km²）' },
      { label: '最大水深', hint: '原始 DEM 与水面高程之差' },
      { label: '平均水深', hint: '淹没像元平均' },
      { label: '水体体积', hint: 'Σdepth × 像元面积（万 m³）' },
      { label: '连通区域数', hint: '独立淹没片数量' },
    ],
    credibility: [
      '情景模拟，不是洪水预报。',
      '均匀水位假设会高估上游、低估下游。',
      '深度用原始 DEM，填洼面只用于路由。',
    ],
    downstream: ['深度分级', '风险区划'],
    failures: [
      { symptom: 'd0 必须为正数', fix: '填 1/2/3 m 做情景对比。' },
      { symptom: '淹没面积为 0', fix: '调大 d0 或改用 H0 模式。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'flood-depth-class': {
    key: 'flood-depth-class',
    title: '灾害 · 洪水深度分级',
    icon: '📊',
    inputTypes: ['淹没深度栅格'],
    whatItDoes: '把连续水深按等间距 / Jenks / 分位数切成若干级，统计各级面积与占比，并输出分级栅格。',
    minimum: ['已完成淹没模拟且淹没面积大于 0'],
    recommended: ['先用等间距 4 级做汇报，再用 Jenks 对比自然断点'],
    params: [
      {
        name: '分级方法',
        defaultValue: '等间距',
        recommended: '等间距（可解释）/ Jenks（贴合分布）',
        increase: 'Jenks 更贴合数据分布，但断点随情景变化，不利于跨情景比较。',
        decrease: '等间距断点稳定，但可能某些级面积很小。',
      },
      {
        name: '级数',
        defaultValue: '4',
        recommended: '2–12（常用 4–5 级）',
        increase: '级数调大：分级更细，单级面积变小，图例变长。',
        decrease: '级数调小：分级更粗，容易掩盖深浅差异（最少 2 级）。',
      },
    ],
    metrics: [
      { label: '级数', hint: '本次分级数量' },
      { label: '淹没面积', hint: '参与分级的淹没面积' },
      { label: '最大一级占比', hint: '面积最大的等级占比' },
    ],
    credibility: ['分级只改变表达，不改变水深数值。', '跨情景比较时固定同一套断点。'],
    downstream: ['风险区划'],
    failures: [
      { symptom: '没有淹没像元', fix: '先完成淹没模拟。' },
      { symptom: '级数必须是 2–12', fix: '把级数改为 4。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },

  'flood-risk-zoning': {
    key: 'flood-risk-zoning',
    title: '灾害 · 洪水风险区划',
    icon: '⚠️',
    inputTypes: ['深度分级栅格', '土地利用类别栅格'],
    whatItDoes:
      '危险度（深度分级归一到 1–5）乘以土地利用易损性权重，得到 4 级风险区，并统计各级面积、主要风险地类与受影响土地利用。',
    minimum: ['已完成深度分级', '已加载土地利用类别栅格'],
    recommended: ['易损性权重按本地灾损资料校准', '把耕地与建设用地权重单独核对'],
    params: [
      {
        name: '易损性权重',
        defaultValue: '耕地 0.85 / 建设用地 0.95 / 林地 0.35',
        recommended: '教学假设；有本地资料时替换',
        increase: '权重调大：该地类更容易被判为高风险。',
        decrease: '权重调小：该地类风险等级下降。',
      },
    ],
    metrics: [
      { label: '风险区面积', hint: '参与评价的淹没面积' },
      { label: '最高风险占比', hint: '极高风险面积占比' },
      { label: '主要风地类', hint: '面积最大的风险等级中的主导地类' },
    ],
    credibility: [
      '风险值是相对值，不是经济损失。',
      '易损性为教学假设，未经本地灾损率定。',
      '风险等级是**情景内相对等级，跨情景不可比**：水位、深度分级方法/级数、易损性权重任一变化都会改变等级。',
      '断点来源：风险值 = 危险度（深度分级归一化到 1–5）× 易损性权重，按 1.0 / 2.0 / 3.2 切成低/中/高/极高 4 级；断点本身是固定教学假设，不代表实测评判标准。',
    ],
    downstream: ['评估结论', '报告导出'],
    failures: [
      { symptom: '没有土地利用图层', fix: '先加载土地利用类别栅格（rasterKind=categorical）。' },
      { symptom: '权重必须是 0–1', fix: '检查输入框，恢复默认值后重试。' },
    ],
    guideChapterId: SPATIAL_GUIDE_CHAPTER_ID,
  },
};

/**
 * 编译期完备性自检（不产生运行时代码）：
 * 分类表与指南表必须覆盖全部工具 key，且不得出现未登记的 key。
 * 两张表本身已用 `Record<AnalysisToolKey, …>` 约束，这里把「必须穷举」写成显式断言，
 * 防止后续有人把它改成 Partial 之后静默漏项。
 */
export type AnalysisToolTableCheck = [
  Expect<Covers<AnalysisToolKey, keyof typeof ANALYSIS_TOOL_CATEGORY>>,
  Expect<Covers<AnalysisToolKey, keyof typeof ANALYSIS_GUIDES>>,
  Expect<Covers<keyof typeof ANALYSIS_TOOL_CATEGORY, AnalysisToolKey>>,
  Expect<Covers<keyof typeof ANALYSIS_GUIDES, AnalysisToolKey>>,
];

export interface ResultCardMetric {
  label: string;
  value: string;
  hint?: string;
  tone?: 'normal' | 'warn';
}

export interface ResultCardLegendItem {
  color: string;
  label: string;
}

/** 结果解读卡：固定四块 */
export interface AnalysisResultCardModel {
  tool: AnalysisToolKey;
  title: string;
  /** ① 我做了什么：方法 */
  method: string;
  /** ① 参数 */
  params: Array<{ label: string; value: string }>;
  /** ② 关键数字 */
  metrics: ResultCardMetric[];
  /** ② 可选图例 */
  legend?: ResultCardLegendItem[];
  /** ③ 怎么看这张图 */
  read: string[];
  /** ④ 下一步 */
  next: string[];
  warnings?: string[];
}

/** 失败提示：原因 + 可执行修复动作 */
export interface AnalysisFailureModel {
  tool: AnalysisToolKey;
  title: string;
  reason: string;
  fixes: string[];
  detail?: string;
}
