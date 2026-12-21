/**
 * 助手 · 可执行编排方案目录
 *
 * 每条方案都经过 validatePlaybook 校验：
 * - 工具必须在 toolCatalog 登记且 execStatus 不是 not-wired；
 * - 参数 key / 取值范围 / 选项必须与工具参数表一致；
 * - 连线端口必须存在且类型兼容；
 * - 数据需求的绑定端口必须存在且类型兼容。
 *
 * 做不到的能力不写进方案；需要时在对话里明确说明是能力缺口。
 */
import type { Playbook } from './types';

export const PLAYBOOKS: Playbook[] = [
  {
    id: 'contour-map',
    title: '等高线专题图',
    purposes: ['从 DEM 出正式等高线地图', '需要地形底图 + 等高线 + 高程注记 + 版面'],
    keywords: ['等高线专题图', '等高线制图', '等高线成果图', '等高线地图', '等高线出图'],
    intentPatterns: ['(搭|做|出|生成|制作|整理).{0,8}等高线.{0,6}(专题图|制图|成果图|地图|出图)'],
    goal: '渲染地形底图、抽取等高线、按高程分级符号化并标注，最后组合成版面。',
    builtinChainId: 'contour-map',
    nodes: [
      { key: 'render', tool: 'dem-render', params: { style: 'composite' } },
      { key: 'contour', tool: 'dem-contour', params: { interval: '0' } },
      {
        key: 'symbolize',
        tool: 'symbol',
        title: '等高线符号化',
        params: {
          mode: 'graduated',
          field: 'elevation',
          method: 'jenks',
          classes: '5',
          ramp: 'viridis',
          width: '0.8',
        },
      },
      { key: 'label', tool: 'label', params: { every: '8', fontSize: '12' } },
      { key: 'layout', tool: 'layout' },
    ],
    edges: [
      { from: 'contour.contours', to: 'symbolize.lines' },
      { from: 'contour.contours', to: 'label.lines' },
      { from: 'label.labeled', to: 'layout.layers' },
    ],
    requires: [
      { key: 'dem', kind: 'dem', label: 'DEM 高程数据', bindTo: ['render.dem', 'contour.dem'] },
    ],
    askWhen: ['DEM 用哪一个图层？'],
    pitfalls: ['等高距默认 0（自动取约 10 条线）；要固定间隔直接说数值。'],
  },
  {
    id: 'terrain-basic',
    title: '地形基础分析',
    purposes: ['一次得到坡度 / 坡向 / 起伏度 / 地形剖面', '冻土与工程适宜性初判'],
    keywords: ['地形基础分析图', '地形因子专题图', '地形因子制图', '地形基础制图', '地形因子出图'],
    intentPatterns: ['(地形基础|地形因子).{0,6}(分析|专题|制图|出图)'],
    goal: '用同一份 DEM 并行计算坡度、坡向、起伏度，并可选做地形剖面。',
    builtinChainId: 'terrain-basic',
    nodes: [
      { key: 'slope', tool: 'slope' },
      { key: 'aspect', tool: 'aspect' },
      { key: 'relief', tool: 'relief', params: { radius: '1' } },
      { key: 'profile', tool: 'dem-profile', params: { samples: '120' } },
    ],
    edges: [],
    requires: [
      {
        key: 'dem',
        kind: 'dem',
        label: 'DEM 高程数据',
        bindTo: ['slope.dem', 'aspect.dem', 'relief.dem', 'profile.dem'],
      },
    ],
    askWhen: ['DEM 用哪一个图层？'],
    pitfalls: ['地形剖面如果没有剖面线图层会跳过，但坡度/坡向/起伏度照常执行。'],
  },
  {
    id: 'flood-risk',
    title: '洪水淹没与风险',
    purposes: ['从 DEM 算河网、HAND、淹没深度', '叠加土地利用得到风险区划并汇总'],
    keywords: ['洪水风险图', '洪水风险专题图', '淹没风险图', '洪水评估图', '洪水风险制图', '洪水风险出图'],
    intentPatterns: ['(洪水|淹没|内涝).{0,6}(风险|评估).{0,6}(图|制图|专题|出图)'],
    goal: '水文预处理 → HAND → 淹没模拟 → 深度分级 → 风险区划 → 结果汇总。',
    builtinChainId: 'flood-risk',
    nodes: [
      { key: 'hydrology', tool: 'hydro-stream', params: { threshold: '1000' } },
      { key: 'hand', tool: 'hydro-hand' },
      { key: 'inundation', tool: 'hydro-inundation', params: { d0: '2' } },
      { key: 'depthclass', tool: 'flood-depth-class', params: { levels: '4', method: 'equal' } },
      { key: 'risk', tool: 'flood-risk-zoning' },
      { key: 'summary', tool: 'summary' },
    ],
    edges: [
      { from: 'hydrology.stream', to: 'hand.stream' },
      { from: 'hand.hand', to: 'inundation.hand' },
      { from: 'inundation.depth', to: 'depthclass.depth' },
      { from: 'depthclass.classes', to: 'risk.classes' },
      { from: 'inundation.depth', to: 'summary.depth' },
      { from: 'depthclass.classes', to: 'summary.classes' },
      { from: 'risk.risk', to: 'summary.risk' },
    ],
    requires: [
      {
        key: 'dem',
        kind: 'dem',
        label: 'DEM 高程数据',
        bindTo: ['hydrology.dem', 'hand.dem'],
      },
      {
        key: 'landuse',
        kind: 'raster-categorical',
        label: '土地利用类别栅格',
        bindTo: ['risk.landuse'],
        hint: '需要带分类码值的类别栅格（如 GlobeLand30）；没有就停在淹没结果，不拿示例顶替。',
      },
    ],
    askWhen: ['DEM 和土地利用类别栅格分别用哪个图层？'],
    pitfalls: ['没有土地利用类别栅格时，风险区划与汇总会缺数据；淹没深度仍可先出。'],
  },
  {
    id: 'zone-stats',
    title: '区域分区统计',
    purposes: ['先圈定分析区域，再统计区域内栅格', '把统计值写回面属性表'],
    keywords: ['分区统计流程', '按区域统计栅格', '区域分区统计', '设定区域并统计', '分区统计出表'],
    intentPatterns: ['(设定|划|圈).{0,4}区域.{0,8}(分区)?统计'],
    goal: '用矩形/圆形或已有面定义 ROI，再按面逐区统计数值栅格并写回属性表。',
    nodes: [
      { key: 'roi', tool: 'roi-define', params: { name: '分析区域', shape: 'rect' } },
      { key: 'stats', tool: 'zonal-stats', params: { writeBack: 'true' } },
    ],
    edges: [{ from: 'roi.region', to: 'stats.zones' }],
    requires: [
      {
        key: 'raster',
        kind: 'raster-continuous',
        label: '统计栅格（如 DEM / 淹没深度）',
        bindTo: ['stats.raster'],
      },
    ],
    askWhen: ['要统计哪一份数值栅格？区域用哪个范围（或直接给中心与宽高）？'],
    pitfalls: ['ROI 默认是中心 110.7422, 35.1019 的 2 km 矩形；要换范围直接说中心经纬度或宽高。'],
  },
  {
    id: 'poi-nearby',
    title: '兴趣点周边检索',
    purposes: ['标记中心点并查周边设施', '按半径筛选最近的 POI'],
    keywords: ['周边检索流程', '附近有什么', '查找附近', '周边兴趣点', '附近设施', '按半径检索'],
    intentPatterns: ['(找|查|搜).{0,4}(附近|周边)'],
    goal: '写入一个中心兴趣点，再按测地距离检索半径内的其他点并排序。',
    nodes: [
      { key: 'center', tool: 'poi-mark', params: { name: '中心点', category: '调查点' } },
      { key: 'nearby', tool: 'poi-nearby', params: { radius: '1000', limit: '20', sameLayerOnly: 'true' } },
    ],
    edges: [{ from: 'center.poi', to: 'nearby.poi' }],
    requires: [],
    askWhen: ['中心点叫什么、在哪（经纬度）？搜索半径多大？'],
    pitfalls: ['中心点默认在 110.7422, 35.1019；同图层没有其他点时会检索不到结果。'],
  },
  {
    id: 'stream-network',
    title: '河网矢量化出图',
    purposes: ['从 DEM 提取河网并转成线', '给河网配色并组合版面'],
    keywords: ['河网专题图', '河网制图', '河网矢量化出图', '水系专题图', '提取河网并出图'],
    intentPatterns: ['(河网|水系).{0,6}(矢量化|制图|专题|出图)'],
    goal: '按阈值提取栅格河网、转成矢量线、统一线型配色后组合版面。',
    nodes: [
      { key: 'streams', tool: 'hydro-stream2feature', params: { threshold: '1000' } },
      { key: 'symbolize', tool: 'symbol', params: { mode: 'single', color: '#1d4ed8', width: '1.4' } },
      { key: 'layout', tool: 'layout' },
    ],
    edges: [
      { from: 'streams.stream_vec', to: 'symbolize.lines' },
      { from: 'symbolize.styled', to: 'layout.layers' },
    ],
    requires: [
      { key: 'dem', kind: 'dem', label: 'DEM 高程数据', bindTo: ['streams.dem'] },
    ],
    askWhen: ['DEM 用哪一个图层？河网阈值默认 1000 像元，要更密就说调小。'],
    pitfalls: ['阈值越小河网越密，出图时线会互相压盖。'],
  },
  {
    id: 'buffer-analysis',
    title: '缓冲区影响范围',
    purposes: ['按米制半径圈出点/线/面的影响范围', '为后续裁剪、统计或制图准备缓冲面'],
    keywords: ['缓冲区流程', '缓冲分析流程', '搭建缓冲区', '缓冲区节点', '缓冲区影响范围图', '做缓冲流程'],
    intentPatterns: ['(搭|建|做|配置|生成).{0,8}缓冲.{0,8}(流程|链|节点|图)'],
    goal: '把点/线/面图层按指定距离生成缓冲面，默认融合重叠区域，输出可直接使用的面图层。',
    nodes: [{ key: 'buffer', tool: 'buffer', params: { distance: '500', unit: 'meters', dissolve: 'true' } }],
    edges: [],
    requires: [
      {
        key: 'features',
        kind: 'vector-any',
        label: '待缓冲图层（点 / 线 / 面）',
        bindTo: ['buffer.features'],
      },
    ],
    askWhen: ['要对哪个图层做缓冲？缓冲半径多少（默认 500 米，可换千米）？'],
    pitfalls: [
      '点/线/面都能缓冲；单侧缓冲只对线要素有意义。',
      '面积按分析投影平面量算，不是球面面积。',
      '融合默认开启，重叠区域不会重复计面积。',
    ],
  },
  {
    id: 'vector-clip',
    title: '矢量裁剪',
    purposes: ['用面边界裁出目标区域', '把大面图层限制在调查区/行政区内'],
    keywords: ['裁剪流程', '矢量裁剪链', '按面裁剪节点', '裁剪面图层流程', '用边界裁剪'],
    intentPatterns: ['(搭|建|做|配置|生成).{0,8}(裁剪|裁切).{0,8}(流程|链|节点|图)'],
    goal: '用裁剪边界 B 裁掉 A 落在边界外的部分：A 为面时保留面，A 为线时按边界切分，A 为点时筛选内部点。',
    nodes: [
      {
        key: 'clip',
        tool: 'vector-clip',
        params: { tolerance: '0.01', joinAttributes: 'index-only', keepEmpty: 'false' },
      },
    ],
    edges: [],
    requires: [
      { key: 'input', kind: 'vector-any', label: '待裁剪图层', bindTo: ['clip.input'] },
      { key: 'clip', kind: 'vector-polygon', label: '裁剪边界面图层', bindTo: ['clip.clip'] },
    ],
    askWhen: ['要裁剪哪个图层（面 / 线 / 点）？用哪个面图层当裁剪边界？两个不能是同一份数据。'],
    pitfalls: [
      '裁剪边界必须是面图层；待裁剪图层可以是面、线或点。',
      '两个输入不能是同一图层；只有一份面数据时请先导入或绘制边界。',
      '完全不相交时输出为空结果，不会伪造要素。',
    ],
  },
  {
    id: 'vector-overlay',
    title: '矢量面叠加',
    purposes: ['求两个面图层的公共区域', '合并两组面或从 A 中扣除 B'],
    keywords: ['面叠加流程', '矢量叠加链', '叠加分析节点', '求交流程', '并集流程', '差集流程'],
    intentPatterns: ['(搭|建|做|配置|生成).{0,8}(叠加|求交|并集|差集).{0,8}(流程|链|节点|图)'],
    goal: '对两个图层执行求交 / 并集 / 差集：面 × 面输出面，面 × 点输出点，面 × 线输出线，线 × 线输出交点。',
    nodes: [
      {
        key: 'overlay',
        tool: 'vector-overlay',
        params: { operation: 'intersect', tolerance: '0.01', joinAttributes: 'index-only', keepEmpty: 'false' },
      },
    ],
    edges: [],
    requires: [
      { key: 'a', kind: 'vector-any', label: '图层 A', bindTo: ['overlay.a'] },
      { key: 'b', kind: 'vector-any', label: '图层 B', bindTo: ['overlay.b'] },
    ],
    askWhen: ['两个图层分别是谁（面 / 线 / 点）？要做求交、并集还是差集？'],
    pitfalls: [
      '并集只支持两个面图层；点 / 线请用求交或裁剪。',
      '两个输入不能是同一图层；只有一份面数据时会停在追问。',
      '求交 / 差集可能得到空结果，这代表两组图层不相交，不是执行失败。',
    ],
  },
  {
    id: 'idw-interpolation',
    title: 'IDW 插值栅格',
    purposes: ['把站点数值插值成连续栅格', '为等值线、分区统计或制图准备栅格'],
    keywords: ['IDW插值流程', 'IDW插值链', 'IDW插值节点', '反距离插值流程', '站点插值制图'],
    intentPatterns: ['(搭|建|做|配置|生成).{0,8}(IDW|反距离).{0,8}(流程|链|节点|图)'],
    goal: '用带数值字段的点图层做反距离加权插值，自动选像元并输出连续栅格。',
    nodes: [
      {
        key: 'idw',
        tool: 'idw',
        params: {
          cellSize: '0',
          power: '2',
          searchRadius: '0',
          k: '12',
          valueField: '',
          maxCells: '250000',
          minStations: '1',
          crossValidate: 'true',
        },
      },
    ],
    edges: [],
    requires: [
      {
        key: 'points',
        kind: 'vector-point',
        label: '带数值字段的站点图层',
        bindTo: ['idw.points'],
      },
    ],
    askWhen: ['用哪个点图层插值？数值字段叫什么（留空则自动识别 value / z / precip_mm / elevation）？像元大小多少（默认自动）？'],
    pitfalls: [
      '至少需要 3 个有效站点；缺少数值字段会失败并列出可用字段。',
      '像元大小 0 表示自动；网格超过像元上限会给出建议尺寸。',
      '大网格自动走 Worker，失败会回退主线程，结果仍可用。',
    ],
  },
  {
    id: 'tin-build',
    title: 'TIN 三角网构建',
    purposes: ['从站点生成不规则三角网', '检查站点覆盖与插值骨架'],
    keywords: ['TIN三角网流程', 'TIN三角网生成节点', '三角网构建流程', '生成TIN三角网', 'Delaunay三角网'],
    intentPatterns: ['(搭|建|做|配置|生成).{0,8}(TIN|三角网|Delaunay).{0,8}(流程|链|节点|图)'],
    goal: '对站点做 Delaunay 三角化，按数值字段写入 a/b/c 与三站均值并配色。',
    nodes: [{ key: 'tin', tool: 'tin', params: { valueField: '' } }],
    edges: [],
    requires: [
      {
        key: 'points',
        kind: 'vector-point',
        label: '站点图层',
        bindTo: ['tin.points'],
      },
    ],
    askWhen: ['用哪个点图层建三角网？数值字段叫什么（不填则只生成拓扑）？'],
    pitfalls: [
      '至少需要 3 个不重合、不共线的点。',
      '0.5 m 内的重合点会先去重，去重后不足 3 个会拒绝执行。',
      '不填数值字段时只生成拓扑骨架，三角形没有可读值。',
    ],
  },
];

const BY_ID = new Map(PLAYBOOKS.map((p) => [p.id, p]));

export function getPlaybook(id?: string | null): Playbook | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** 本地匹配：关键词 + 正则，返回得分最高的一条；没有命中返回 undefined */
export function matchPlaybook(text: string): Playbook | undefined {
  const raw = text.trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  let best: { playbook: Playbook; score: number } | undefined;
  for (const playbook of PLAYBOOKS) {
    let score = 0;
    for (const keyword of playbook.keywords) {
      if (lower.includes(keyword.toLowerCase())) score += keyword.length + 2;
    }
    for (const pattern of playbook.intentPatterns ?? []) {
      try {
        if (new RegExp(pattern, 'i').test(raw)) score += 6;
      } catch {
        // 方案里的正则写错时由校验脚本拦住，这里不影响其它方案匹配
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { playbook, score };
  }
  return best?.playbook;
}

/** 给对话用的方案清单 */
export function playbookCatalogText(): string {
  return PLAYBOOKS.map((p) => `《${p.title}》(${p.id})`).join(' / ');
}
