/**
 * 情景操作引导步骤
 *
 * 只描述「做什么、指哪里、怎么算完成」，不复制教材正文，也不改任务卡文字。
 * 锚点分两类：
 *   - platform：平台通过 data-guide-anchor 上报的实际矩形（iframe 内）；
 *   - host：教学站自己的元素（打开平台、准备按钮、平台窗口）。
 * 位置全部实时测量，不使用固定坐标。
 */

export type GuideAnchorScope = 'platform' | 'host';

export interface GuideAnchorRef {
  scope: GuideAnchorScope;
  id: string;
}

export type GuideAuto =
  | { kind: 'preset-done' }
  | { kind: 'anchor-visible'; anchor: GuideAnchorRef }
  | { kind: 'anchor-click'; anchor: GuideAnchorRef };

export interface GuideStep {
  id: string;
  /** 对应教材的分屏与任务卡，仅用于引导层显示 */
  card: string;
  title: string;
  body: string;
  /** 要指的区域或按键；缺省表示本步没有平台侧目标（如最后写答复单） */
  anchor?: GuideAnchorRef;
  /** 能自动判定的完成条件；没有就让学生点「下一步」 */
  auto?: GuideAuto;
  /** 完成依据，必须如实写明能观察到什么 */
  basis: string;
  /** 锚点找不到时的替代做法 */
  fallback?: string;
}

const platform = (id: string): GuideAnchorRef => ({ scope: 'platform', id });
const host = (id: string): GuideAnchorRef => ({ scope: 'host', id });

export const S5_GUIDE: GuideStep[] = [
  {
    id: 's5-prepare',
    card: '任务卡 1 · 第 1 屏',
    title: '先让教学站把 5 套数据摆好',
    body: '点「按这一节准备平台」，教学站会依次打开地形面板、载入高程/地表覆盖/研究区/主河道线/情景点位（7 点）、切卫星影像底图并定位到事故点。只摆数据，不执行分析。',
    anchor: host('host-prepare'),
    auto: { kind: 'preset-done' },
    basis: '状态区出现 4 行“[完成]”（打开地形面板、载入数据、切底图、定位），即视为准备完成。',
    fallback: '若按钮不可用，先确认平台窗口显示「已连接」；仍不行就手动在平台「数据 → 示例数据」里载入。',
  },
  {
    id: 's5-layers',
    card: '任务卡 1 · 第 1 屏',
    title: '核对 5 个图层是否都进来了',
    body: '在左侧「地图管理器」里应能看到：高程、地表覆盖、研究区、主河道线、情景点位（7 点）。少一个就回到上一步重新准备。',
    anchor: platform('layer-manager'),
    basis: '左侧图层列表出现上述 5 个图层名称；这一条只能人工核对，请点「下一步」。',
  },
  {
    id: 's5-opacity',
    card: '任务卡 1 · 第 1 屏',
    title: '把高程与地表覆盖调到半透明',
    body: '展开「高程」图层，把透明度滑块拖到 40%～60%；「地表覆盖」同样处理。否则栅格会盖住河道与点位。',
    anchor: platform('layer-manager'),
    basis: '两个栅格图层的透明度读数都在 40%～60%，地图上能同时看到河道与点位；人工确认后点「下一步」。',
  },
  {
    id: 's5-dem-open',
    card: '任务卡 1 · 第 1 屏',
    title: '打开分析工具集',
    body: '点顶栏「分析工具」，会弹出工具选择窗口。',
    anchor: platform('top-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('analysis-tool-modal') },
    basis: '工具选择窗口出现（能看到「DEM 分析」「水文分析」等卡片）时自动进入下一步。',
  },
  {
    id: 's5-dem-pick',
    card: '任务卡 1 · 第 1 屏',
    title: '选「DEM 分析」',
    body: '在工具选择窗里点「DEM 分析」，右侧分析容器会打开地形面板。',
    anchor: platform('analysis-tool-dem'),
    auto: { kind: 'anchor-visible', anchor: platform('dem-panel') },
    basis: '右侧出现「DEM 数据分析」面板时自动进入下一步。',
    fallback: '若工具窗已关闭，重新点顶栏「分析工具」再选一次。',
  },
  {
    id: 's5-dem-run',
    card: '任务卡 1 · 第 1 屏',
    title: '做地形配色与坡度',
    body: '在 DEM 面板里先把渲染样式设为「地形配色」并应用，观察新安江谷地走向；再切换到「坡度」跑一次。结果会作为新图层出现在左侧。',
    anchor: platform('dem-panel'),
    basis: '左侧新增地形配色图层；坡度结果出现且能看出城区台阶与山地陡坡；人工确认后点「下一步」。',
    fallback: '若面板没有「应用/生成」按钮，先确认已选中高程图层。平台没有把该按钮单独暴露为稳定锚点，所以本步不自动判定。',
  },
  {
    id: 's5-jump-open',
    card: '任务卡 1 · 第 1 屏',
    title: '打开「跳转到坐标」',
    body: '在底部状态栏点「跳转到坐标」。',
    anchor: platform('jump-coordinate'),
    auto: { kind: 'anchor-visible', anchor: platform('jump-coordinate-modal') },
    basis: '坐标弹窗出现时自动进入下一步。',
    fallback: '如果预置已完成定位，事故点已经在视图中心，可以点「跳过本步」。',
  },
  {
    id: 's5-jump-input',
    card: '任务卡 1 · 第 1 屏',
    title: '输入事故点坐标并跳转',
    body: '纬度填 29.4725，经度填 119.2963，点「跳转」。地图中心应落在西岸临江位置。',
    anchor: platform('jump-coordinate-lat'),
    basis: '地图中心与事故点重合、缩放仍为 13 级左右；人工核对坐标后点「下一步」。',
    fallback: '输入框不是稳定按键，本步只高亮纬度输入框作为定位参考，不自动判定。',
  },
  {
    id: 's5-hydro-open',
    card: '任务卡 2 · 第 2 屏',
    title: '再打开分析工具集',
    body: '点顶栏「分析工具」，准备进入水文分析。',
    anchor: platform('top-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('analysis-tool-modal') },
    basis: '工具选择窗口再次出现时自动进入下一步。',
  },
  {
    id: 's5-hydro-pick',
    card: '任务卡 2 · 第 2 屏',
    title: '选「水文分析」',
    body: '在工具窗里点「水文分析」，右侧会出现填洼、流向、河网、河网矢量化等工具。',
    anchor: platform('analysis-tool-hydrology'),
    auto: { kind: 'anchor-visible', anchor: platform('hydro-panel') },
    basis: '右侧出现水文面板时自动进入下一步。',
  },
  {
    id: 's5-hydro-river',
    card: '任务卡 2 · 第 2 屏',
    title: '提取河流，阈值 3000',
    body: '在水文面板选择高程图层，找到「提取河流 / 河网」并执行，阈值填 3000，得到河网栅格。',
    anchor: platform('hydro-panel'),
    basis: '左侧新增河网栅格图层，主河道在谷底连续；人工确认后点「下一步」。',
    fallback: '面板内的具体按钮未逐一标记锚点，本步高亮整个水文面板；按面板文字操作即可。',
  },
  {
    id: 's5-hydro-vector',
    card: '任务卡 2 · 第 2 屏',
    title: '河网矢量化，阈值同样 3000',
    body: '继续用「河网矢量化」把上一步的河网转成线，阈值仍填 3000。',
    anchor: platform('hydro-panel'),
    basis: '左侧出现河网线图层，可与预置主河道线叠合比较；人工确认后点「下一步」。',
  },
  {
    id: 's5-compare',
    card: '任务卡 2 · 第 2 屏',
    title: '叠合真实河道，指出三处',
    body: '把矢量化河网与预置「新安江—富春江主河道线」叠在一起，确认主河道基本重合；在图上指出事故点河段、梅城三江口、分水江汇入口。',
    anchor: platform('map-canvas'),
    basis: '地图上能同时看到提取河网与真实河道线，三处位置能说清；人工确认后点「下一步」。',
  },
  {
    id: 's5-buffer-open',
    card: '任务卡 3 · 第 3 屏',
    title: '打开空间分析工具',
    body: '点顶栏「分析工具」，准备做圆形区域、缓冲区、矢量叠加与裁剪。',
    anchor: platform('top-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('analysis-tool-modal') },
    basis: '工具选择窗口出现时自动进入下一步。',
  },
  {
    id: 's5-buffer-tools',
    card: '任务卡 3 · 第 3 屏',
    title: '选「空间分析」',
    body: '在工具窗里点「空间分析」，右侧容器会出现缓冲区、叠加、裁剪等工具页。',
    anchor: platform('analysis-tool-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('spatial-panel') },
    basis: '右侧出现空间分析面板时自动进入下一步。',
  },
  {
    id: 's5-buffer-run',
    card: '任务卡 3 · 第 3 屏',
    title: '1 km 排查圈 → 500 m 缓冲 → 并集 → 裁剪',
    body: '按顺序：圆形区域（中心 119.2963,29.4725，半径 1000 m，命名「事故点排查圈」）→ 缓冲区（绑定主河道线，500 m，融合重叠）→ 矢量叠加选并集 → 矢量裁剪到研究区。',
    anchor: platform('analysis-dock'),
    basis: '结果卡出现「排查范围」面积，且是裁剪后的读数；人工确认后点「下一步」。',
    fallback: '四个工具共用一个容器，无法逐个稳定定位；本步高亮整个分析容器，按面板顺序操作。',
  },
  {
    id: 's5-sensitive',
    card: '任务卡 4 · 第 4 屏',
    title: '做 100 km 周边检索',
    body: '在左侧选中「情景点位（7 点）」图层，展开第一个点（事故点），点该点的「周边」，半径填 100000 m、最多 20、仅同图层，再按距离排序。',
    anchor: platform('layer-manager'),
    basis: '结果表出现 6 个点位，最近为江湾村约 5.2 km；人工确认后点「下一步」。',
    fallback: '周边检索入口在点图层展开后的点位行内，未单独标记锚点；本步高亮图层管理器。',
  },
  {
    id: 's5-read-overlay',
    card: '任务卡 5 · 第 5 屏',
    title: '把范围与地形、地表覆盖叠在一起判读',
    body: '保留「排查范围」在最上层，叠上地形配色与地表覆盖：沿江 500 m 带里哪些是农田、哪些是林地、哪些是居民点；哪一段河道最窄、下游最近敏感受体是谁。',
    anchor: platform('map-canvas'),
    basis: '能说出至少两段优先排查河段及理由，并指出下游最近敏感受体；人工判读后点「下一步」。',
    fallback: '这是判读任务，界面没有可自动识别的完成事件，必须由学生自己确认。',
  },
  {
    id: 's5-symbolize',
    card: '任务卡 6 · 第 6 屏',
    title: '给范围与点位做符号化',
    body: '把排查范围面改为半透明红、描边深红；情景点位按类型给不同符号（取水口/敏感点/事故点）；主河道线保持蓝色。',
    anchor: platform('layer-manager'),
    basis: '地图上范围不遮底图、三类点位能一眼区分；人工确认后点「下一步」。',
    fallback: '符号面板入口在图层行内，未单独标记锚点；本步高亮图层管理器。',
  },
  {
    id: 's5-legend',
    card: '任务卡 6 · 第 6 屏',
    title: '进布局视图加图例与标题',
    body: '点顶栏「布局」，加标题「建德新安江泄漏 · 沿江排查范围（第 1 版）」、图例、比例尺、指北针，再导出图片。',
    anchor: platform('top-layout'),
    auto: { kind: 'anchor-visible', anchor: platform('layout-view') },
    basis: '布局视图打开时自动进入下一步；出图与导出仍需人工完成。',
  },
  {
    id: 's5-export',
    card: '任务卡 6 · 第 6 屏',
    title: '导出可打印的图',
    body: '在布局视图右侧点「导出 PNG」，检查图例文字在打印尺寸下是否清楚。',
    anchor: platform('layout-view'),
    basis: '浏览器下载得到 PNG，且图例、比例尺、标题都在图上；人工确认后点「下一步」。',
    fallback: '导出按钮在布局侧栏内，未单独标记锚点；本步高亮布局视图整体。',
  },
  {
    id: 's5-report',
    card: '任务卡 7 · 第 7 屏',
    title: '回到教材写答复单',
    body: '引导到此结束。请回到本屏，按任务卡 7 写一页答复：范围面积、敏感点数量与最近点、处置先后，并注明哪些是算出来的、哪些是判读的、哪些只能等实测。',
    basis: '本步没有平台操作，点「完成引导」关闭遮罩即可继续写答复。',
  },
];

export const S6_GUIDE: GuideStep[] = [
  {
    id: 's6-prepare', card: '任务卡 1 · 第 1 屏',
    title: '载入中国人口 AI 测试数据',
    body: '点“按这一节准备平台”，载入中国人口测试图层、切换自然色卫星影像底图并定位中国全图。人口数值完全 AI 生成，不是真实统计。',
    anchor: host('host-prepare'), auto: { kind: 'preset-done' },
    basis: '状态区出现 3 行完成结果，即准备完成。',
    fallback: '也可在 GIS 的“示例数据与情景任务”中手动加载中国人口测试数据。',
  },
  {
    id: 's6-layers', card: '任务卡 1 · 第 1 屏',
    title: '确认测试图层与 warning 字段',
    body: '左侧图层管理器应出现“中国人口数据（完全 AI 生成 · 仅测试）”。打开属性表，确认 pop_ai_test、area_km2_sim、density_ai_test 与 warning。',
    anchor: platform('layer-manager'),
    basis: '能看到图层，并能说出这些字段都是测试值；人工确认后继续。',
  },
  {
    id: 's6-attr', card: '任务卡 2 · 第 2 屏',
    title: '检查并排序 density_ai_test',
    body: '打开属性表，按 density_ai_test 排序；若前几列没有该字段，可导出 CSV 查看。不要把空值改成 0，也不要据此描述真实人口。',
    anchor: platform('attribute-export-csv'),
    basis: '找到密度测试字段并完成排序或 CSV 检查；人工确认后继续。',
  },
  {
    id: 's6-symbol', card: '任务卡 3 · 第 3 屏',
    title: '用 density_ai_test 设置分级色彩',
    body: '打开符号化，选择“分级色彩”，字段为 density_ai_test，方法 Jenks，尝试 5 级与顺序色带，生成并应用。可把填充不透明度调到 80%～100%。',
    anchor: platform('symbology-controls'),
    basis: '地图按模拟密度显示分级色，图例字段为 density_ai_test；人工确认后继续。',
  },
  {
    id: 's6-layout', card: '任务卡 4 · 第 4 屏',
    title: '进入布局并写明 AI 测试性质',
    body: '进入布局视图，添加标题“中国人口密度（AI 模拟测试数据）”、图例、比例尺和指北针，并添加“非真实统计，仅供软件测试”的明显说明。',
    anchor: platform('layout-view'), auto: { kind: 'anchor-visible', anchor: platform('layout-view') },
    basis: '布局视图已打开，图面包含标题、图例和 AI 测试数据声明；人工核对后继续。',
  },
  {
    id: 's6-export', card: '任务卡 4 · 第 4 屏',
    title: '导出 PNG 并完成汇报',
    body: '导出 PNG 或打印 PDF，检查缩小后“AI 生成、非真实统计”仍清晰。提交布局图，并说明真实人口研究还需要核对来源、年份、口径、面积与许可。',
    anchor: platform('layout-view'),
    basis: '成功导出图片，且图面保留测试数据声明；完成后关闭引导。',
  },
];

export const S7_GUIDE: GuideStep[] = [
  {
    id: 's7-prepare',
    card: '任务卡 1 · 第 1 屏',
    title: '先载入乐山 9 套真数据',
    body: '点「按这一节准备平台」，教学站会打开灾害评估面板、载入高程/地表覆盖/研究区/行政区/主河道/居民点/建成区/道路/洪水参考点，切卫星影像底图并定位到三江汇流。',
    anchor: host('host-prepare'),
    auto: { kind: 'preset-done' },
    basis: '状态区出现 5 行“[完成]”（打开灾害评估面板、两批数据、切底图、定位），即视为准备完成。',
    fallback: '若按钮不可用，先确认平台窗口显示「已连接」；仍不行就到「数据 → 示例数据」手动载入 9 份乐山数据。',
  },
  {
    id: 's7-layers',
    card: '任务卡 1 · 第 1 屏',
    title: '核对 9 个图层与数据来源',
    body: '左侧应同时看到高程、2020 地表覆盖、研究区、行政区、主河道线、居民点、建成区、道路、洪水参考点；图层名均为含“乐山”的中文名，河道是岷江、青衣江、大渡河，不是建德或天目山数据。',
    anchor: platform('layer-manager'),
    basis: '9 个图层齐全且名称与任务卡一致；人工核对后点「下一步」。',
  },
  {
    id: 's7-opacity',
    card: '任务卡 1 · 第 1 屏',
    title: '把高程与地表覆盖调到半透明',
    body: '展开「高程」与「地表覆盖」，把透明度滑块拖到 40%～60%，让河道、居民点与建成区露出来。',
    anchor: platform('layer-manager'),
    basis: '两个栅格图层透明度读数都在 40%～60%，地图能同时看到底图与承灾体；人工确认后点「下一步」。',
  },
  {
    id: 's7-disaster-open',
    card: '任务卡 1 · 第 1 屏',
    title: '打开灾害评估面板',
    body: '点顶栏「分析工具」，准备进入灾害评估。',
    anchor: platform('top-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('analysis-tool-modal') },
    basis: '分析工具选择窗出现时自动进入下一步。',
  },
  {
    id: 's7-disaster-pick',
    card: '任务卡 1 · 第 1 屏',
    title: '选「灾害评估」',
    body: '在工具窗里点「灾害评估」，右侧出现「洪水灾害链」7 个步骤。',
    anchor: platform('analysis-tool-disaster'),
    auto: { kind: 'anchor-visible', anchor: platform('disaster-panel') },
    basis: '右侧出现灾害评估面板时自动进入下一步。',
  },
  {
    id: 's7-step-prepare',
    card: '任务卡 2 · 第 2 屏',
    title: '步骤 1：确认 DEM 与河网阈值 1000',
    body: '展开「数据准备」，DEM 选乐山 30 m 高程，河网阈值填 1000，核对 CRS 4326 与分辨率约 30 m，点「确认数据准备」。',
    anchor: platform('disaster-step-prepare'),
    basis: '步骤 1 状态变为完成；人工确认后点「下一步」。',
    fallback: '面板内输入框未逐一标记锚点，本步高亮整个步骤卡；展开后按文字填写。',
  },
  {
    id: 's7-step-hydro',
    card: '任务卡 2 · 第 2 屏',
    title: '步骤 2：跑水文预处理，得到河网',
    body: '展开「水文预处理」并执行，依次填洼 → 流向 → 汇流 → 河网。本次基线约 61,353 个河网像元、1,428 段。',
    anchor: platform('disaster-step-hydro'),
    basis: '步骤 2 显示完成，结果卡给出河网像元数与河段数；人工核对后点「下一步」。',
  },
  {
    id: 's7-hydro-tune',
    card: '任务卡 2 · 第 2 屏',
    title: '用 500 与 2000 各试一次，和主河道线比',
    body: '把阈值改成 500 重跑，再改成 2000 重跑，分别与「乐山主河道线」叠加：500 时城区小沟是否被当主河道，2000 时主 stem 是否断流。看完把阈值改回 1000。',
    anchor: platform('disaster-step-hydro'),
    basis: '三档结果都跑过，能指出哪一档三条主 stem 最连续；人工判断后点「下一步」。',
  },
  {
    id: 's7-step-hand',
    card: '任务卡 3 · 第 3 屏',
    title: '步骤 3：计算 HAND',
    body: '展开「HAND 计算」执行。基线：有效像元 2,583,611，最小 0.00 m、平均 33.15 m、最大 818.00 m。',
    anchor: platform('disaster-step-hand'),
    basis: '步骤 3 完成，结果卡给出上述统计值；人工核对后点「下一步」。',
  },
  {
    id: 's7-hand-read',
    card: '任务卡 3 · 第 3 屏',
    title: '在图上找三类区域并解释 NaN',
    body: '在三江汇流河漫滩、乐山城区、西南部山地各读一次 HAND 大致范围；NaN 表示“不汇入已提取河网”，不是没有高程。',
    anchor: platform('map-canvas'),
    basis: '能说出河漫滩接近 0～2 m、城区几米到十几米、山地数十到数百米；人工判读后点「下一步」。',
  },
  {
    id: 's7-step-inundation',
    card: '任务卡 4 · 第 4 屏',
    title: '步骤 4：d0 = 4 m 淹没模拟',
    body: '展开「淹没模拟」，模式选「河槽以上水深 d0」，d0 填 4，勾选连通性过滤，执行。基线：面积 407.11 km²、体积 12.36 亿 m³、平均水深 3.04 m、最大 76.00 m、连通区 26 个、剔除孤立像元 5,886 个。',
    anchor: platform('disaster-step-inundation'),
    basis: '步骤 4 完成，结果卡出现上述指标；人工核对后点「下一步」。',
    fallback: 'd0 默认是 2，务必先改成 4 再执行；输入框未单独标记锚点，本步高亮整个步骤卡。',
  },
  {
    id: 's7-inundation-alt',
    card: '任务卡 4 · 第 4 屏',
    title: '把 d0 改成 2 或 6，再跑一次',
    body: '只改 d0（建议 6），其他设置不动，再执行一次，记录面积与平均水深的变化方向。看完把 d0 改回 4。',
    anchor: platform('disaster-step-inundation'),
    basis: '另一档结果已记录，能说明 d0 是情景参数而不是实测；人工确认后点「下一步」。',
  },
  {
    id: 's7-step-depth',
    card: '任务卡 5 · 第 5 屏',
    title: '步骤 5：4 级等间距深度分级',
    body: '展开「深度分级」，级数 4、方法「等间距」、深度绑定上一步淹没深度，执行。检查断点单调递增，四级面积相加应等于淹没面积 407.11 km²（差 ≤ 1e-6）。',
    anchor: platform('disaster-step-depth'),
    basis: '步骤 5 完成，各级面积与占比出现且合计可勾稽；人工核对后点「下一步」。',
  },
  {
    id: 's7-depth-jenks',
    card: '任务卡 5 · 第 5 屏',
    title: '把方法改成 Jenks 再跑，比较两张图',
    body: '方法切到「Jenks 自然断点」再执行一次：颜色分布会变，但淹没边界不变。',
    anchor: platform('disaster-step-depth'),
    basis: '两种方法的图都看过，能指出边界相同、分级不同；人工确认后点「下一步」。',
  },
  {
    id: 's7-step-risk',
    card: '任务卡 6 · 第 6 屏',
    title: '步骤 6：风险区划，绑定地表覆盖',
    body: '展开「风险区划」，分级绑定上一步深度分级，土地利用手动绑定「乐山 2020 地表覆盖」，执行。记录 4 级风险面积与占比，确认风险总面积 ≤ 淹没面积。',
    anchor: platform('disaster-step-risk'),
    basis: '步骤 6 完成，出现 4 级风险统计与主要风险地类；人工核对后点「下一步」。',
  },
  {
    id: 's7-risk-weight',
    card: '任务卡 6 · 第 6 屏',
    title: '把耕地权重从 0.85 改成 0.70 重跑',
    body: '打开易损性权重表，耕地由 0.85 改为 0.70，重跑风险区划，比较高风险面积变化。看完把权重改回 0.85。',
    anchor: platform('disaster-step-risk'),
    basis: '权重调整前后各有一组 4 级统计，能说明权重是教学假设；人工确认后点「下一步」。',
  },
  {
    id: 's7-step-summary',
    card: '任务卡 7 · 第 7 屏',
    title: '步骤 7：生成结果汇总',
    body: '展开「结果汇总」生成结论行，核对面积、深度、风险与承灾体数字是否与前面一致。',
    anchor: platform('disaster-step-summary'),
    basis: '汇总区出现可读的结论行，数字与前面结果卡一致；人工确认后点「下一步」。',
  },
  {
    id: 's7-exposure',
    card: '任务卡 7 · 第 7 屏',
    title: '统计三类受淹承灾体',
    body: '在「受淹承灾体统计」里依次选乐山居民点、建成区、道路，每选一个点「统计受淹承灾体」。基线：居民点 45 / 369 个、建成区 3.65 km²、道路 426.97 / 1,748.66 km。',
    anchor: platform('disaster-exposure-run'),
    basis: '三类各有一行统计，数字与上述基线一致；人工核对后点「下一步」。',
  },
  {
    id: 's7-export-geojson',
    card: '任务卡 7 · 第 7 屏',
    title: '导出淹没面 GeoJSON',
    body: '点「导出淹没面 GeoJSON」，记录导出要素数（应大于 0）。',
    anchor: platform('disaster-export-geojson'),
    basis: '浏览器下载得到 GeoJSON，要素数大于 0；人工确认后点「下一步」。',
  },
  {
    id: 's7-layout',
    card: '任务卡 7 · 第 7 屏',
    title: '进入布局出图',
    body: '点顶栏「布局」，准备加标题、图例、比例尺、指北针。',
    anchor: platform('top-layout'),
    auto: { kind: 'anchor-visible', anchor: platform('layout-view') },
    basis: '布局视图打开时自动进入下一步；图面要素仍需人工添加。',
  },
  {
    id: 's7-layout-edit',
    card: '任务卡 7 · 第 7 屏',
    title: '补齐标题、图例、比例尺、指北针与无数据条目',
    body: '标题写「乐山三江汇流洪水淹没（d0=4 m，情景模拟、未率定）」，打开图例/比例尺/指北针；在左侧「图例 → 自定义图例条目」点「＋ 无数据（灰）」新增一条。',
    anchor: platform('layout-view'),
    basis: '标题、图例、比例尺、指北针齐全，图例含无数据条目；人工确认后点「下一步」。',
    fallback: '图例面板内的具体按钮未单独标记锚点，本步高亮整个布局视图；按左侧栏文字操作。',
  },
  {
    id: 's7-layout-export',
    card: '任务卡 7 · 第 7 屏',
    title: '导出 PNG（≥2000 px）并打印 PDF',
    body: '在布局视图导出 PNG，检查宽度不小于 2000 px；再打印/导出 PDF，确认 PDF 能打开、图例含无数据条目。',
    anchor: platform('layout-view'),
    basis: 'PNG 宽度 ≥ 2000 px、PDF 可打开且图例完整；人工确认后点「下一步」。',
    fallback: '导出按钮在布局侧栏内，未单独标记锚点；本步高亮布局视图整体。',
  },
  {
    id: 's7-compare8',
    card: '任务卡 8 · 第 8 屏',
    title: '对照：只把 d0 改成 8 再跑一遍',
    body: '回到「淹没模拟」，只把 d0 从 4 改成 8，其他不动，执行。基线：面积 663.76 km²、平均水深 5.38 m、体积 35.69 亿 m³、连通区 25 个；再到承灾体统计重跑三类，并选「乐山洪水参考点（7 点）」核对只有安谷镇为 1/1。',
    anchor: platform('disaster-step-inundation'),
    basis: '8 m 的面积、体积、承灾体都已记录，并能说明 8 m 仍是情景假设；人工确认后点「下一步」。',
    fallback: '若面板已滚动到别处，点「上一步/下一步」或用面板滚动条回到步骤 4；本步锚点会跟着步骤卡实际位置走。',
  },
  {
    id: 's7-report',
    card: '任务卡 8 · 第 8 屏',
    title: '回教材写结论',
    body: '引导到此结束。按任务卡 8 写 100 字以内判断：8 m 是否更接近报道里的“城区受淹”、依据是什么、模型仍解释不了什么。不要写成“百年一遇”。',
    basis: '本步没有平台操作，点「完成引导」关闭遮罩即可继续写结论。',
  },
];

export const S9_GUIDE: GuideStep[] = [
  {
    id: 's9-prepare',
    card: '任务卡 1 · 第 1 屏',
    title: '准备选址分析平台与 OpenStreetMap 整理数据',
    body: '点「按这一节准备平台」，教学站会打开选址分析面板、载入研究区/候选地块/道路/地铁站/现有门店/需求点/居住区/限制区 8 份基于 OpenStreetMap 整理的教学情景数据，切自然色卫星影像底图并定位到五角场—大学路片区。',
    anchor: host('host-prepare'),
    auto: { kind: 'preset-done' },
    basis: '状态区出现 4 行“[完成]”（打开选址分析面板、载入数据、切底图、定位），即视为准备完成。',
    fallback: '若按钮不可用，先确认平台窗口显示「已连接」；仍不行就到「数据 → 示例数据 → 上海—五角场选址」手动载入 8 份数据。',
  },
  {
    id: 's9-tool',
    card: '任务卡 3 · 第 3 屏',
    title: '打开选址分析面板',
    body: '点顶栏「分析工具」，在工具窗里选择「选址分析」。',
    anchor: platform('top-analysis'),
    auto: { kind: 'anchor-visible', anchor: platform('analysis-tool-modal') },
    basis: '分析工具选择窗出现后，下一步选择「选址分析」。',
  },
  {
    id: 's9-tool-pick',
    card: '任务卡 3 · 第 3 屏',
    title: '选择「选址分析」',
    body: '在工具窗里点击「选址分析」，右侧会出现选址分析面板。',
    anchor: platform('analysis-tool-siting'),
    auto: { kind: 'anchor-visible', anchor: platform('siting-panel') },
    basis: '右侧出现选址分析面板后自动进入下一步。',
  },
  {
    id: 's9-configure',
    card: '任务卡 3 · 第 3 屏',
    title: '配置选址规则',
    body: '候选地块选「候选地块（30 块）」，研究区选「上海五角场—大学路选址研究区」。属性筛选：land_use 属于 商业,办公；限制条件：现有咖啡/奶茶店 200 m、水域与绿地限制区 0 m；适宜条件：地铁站 600 m（权重 30，必需，最小覆盖度 0.5）、主干道 150 m（权重 20）、需求点 400 m（权重 30）、居住区 400 m（权重 20）；最小面积填 1.0。',
    anchor: platform('siting-panel'),
    basis: '规则配置完成后，人工确认点「下一步」。',
    fallback: '面板内各输入框未逐一标记锚点，本步高亮整个选址分析面板；按文字逐项填写。',
  },
  {
    id: 's9-run',
    card: '任务卡 3 · 第 3 屏',
    title: '运行选址分析',
    body: '点击「运行选址分析」，等待结果区出现候选数量、最高分/平均分、筛选过程与候选排名表。',
    anchor: platform('siting-run'),
    auto: { kind: 'anchor-visible', anchor: platform('siting-result') },
    basis: '结果区出现后自动进入下一步。',
  },
  {
    id: 's9-verify',
    card: '任务卡 4 · 第 4 屏',
    title: '把结果加入图层并核验',
    body: '点击结果区「结果加入图层」，叠加现有门店、限制区、地铁与主干道，检查高分地块是否避开限制区，并查看属性表中的 site_score、site_area_ha、site_rank 字段。',
    anchor: platform('siting-apply'),
    basis: '候选地块图层已加入地图且能说明排名依据；人工确认后点「下一步」。',
  },
  {
    id: 's9-layout',
    card: '任务卡 5 · 第 5 屏',
    title: '进入布局视图出图',
    body: '点击顶栏「布局」，添加标题（注明数据来源：© OpenStreetMap contributors，ODbL；教学整理版本）、图例、比例尺与指北针，检查图面清晰后导出 PNG 或打印 PDF。',
    anchor: platform('top-layout'),
    basis: '布局视图打开并完成导出；人工确认后点「完成引导」。',
  },
];

export const GUIDES: Record<string, GuideStep[]> = {
  s5: S5_GUIDE,
  s6: S6_GUIDE,
  s7: S7_GUIDE,
  s9: S9_GUIDE,
};

export function guideFor(sectionId: string): GuideStep[] {
  return GUIDES[sectionId] ?? [];
}
