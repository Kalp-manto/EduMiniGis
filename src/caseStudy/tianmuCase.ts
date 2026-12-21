/**
 * 天目山情景案例：《天目山测绘与水文探索》
 *
 * 四幕流程均采用【严格门禁】：用户必须真实完成相应操作（加载 DEM / 3D 地形打点 /
 * 等高线 / 水文工具链 / 布局导出专题图等）才会解锁下一步，界面无"跳过"绕过入口。
 *
 * 幕间在"进入下一幕"时弹出屏幕居中的剧情大图弹窗（写实动画风插画），
 * 用户点"浏览完毕"后收敛回右下角小卡，继续操作。
 *
 * 未完成目标时"下一步"置灰并提示缺项。
 */
import type { CaseDef, CaseQuickLoad } from './types';
import { TIANMU_GIS_LESSON } from './caseGisLessons';

const LOAD_DEM: CaseQuickLoad = {
  id: 'dem-hangzhou-tianmu',
  name: '杭州天目山 DEM',
  category: 'DEM',
  icon: '🏔️',
  format: 'GeoTIFF',
  sizeKB: 3609,
  description: '杭州天目山区域数字高程模型（EPSG:4326，单波段）。',
  url: '/demo-data/dem_hangzhou_tianmu.tif',
  action: 'DEM_LOAD',
};

export const TIANMU_CASE: CaseDef = {
  slug: 'tianmu-dem-contour',
  title: '天目山测绘与水文探索',
  subtitle: '从坐标到河网的完整测绘科考',
  gisLesson: TIANMU_GIS_LESSON,
  roleNote:
    '你刚调入浙江临安天目山的野外测绘小队，担任首席科考员。队长把一张任务卡塞进你手里：「先定位进山，再把天目山的『骨架、轮廓、血脉』一层层摸清楚，最后给我交一份能扛事的山河专题图。」一场从坐标到河网的测绘冒险，现在开始。',
  coverImage: '/case-study/case-cover.png',
  rangerImage: '/case-study/ranger.png',
  taskpointImage: '/case-study/icon-taskpoint.png',
  badgeImage: '/case-study/badge.png',
  badgeTitle: '天目山测绘者',
  panelBg: '/case-study/xiaoshan-bg-station.jpg',
  finaleTitle: '《野外踏勘报告》',
  coverPrompt: {
    question:
      '天目山区域的大致经纬度是多少？读数就在页面左下角（纬度 ☰ 北、经度 ☷ 东），输入「纬, 经」即可。',
    placeholder: '例如：30.38, 119.53',
  },
  // 天目山 DEM（项目内真实 GeoTIFF）：范围 lng 119.327~119.752 / lat 30.206~30.541，
  // bbox 中心约 (lat 30.3731, lng 119.5395)；有效高程 23~1582m
  focusCenter: [30.3828, 119.5337],
  focusZoom: 11,
  // 缩放 > 9 时隐藏任务点图标，避免遮挡视野
  taskPointHideZoomAbove: 9,
  taskPoints: [
    {
      id: 'survey',
      label: '天目山测绘',
      position: [30.3828, 119.5337],
      detail: '任务卡上的目标区域：天目山高程数据（EPSG:4326）与全部水文分析都在这片山域。',
    },
  ],
  acts: [
    {
      id: 'act-enter',
      kind: 'guarded',
      title: '第一幕 · 定位入山',
      storyImage: '/case-study/story-1.png',
      narration:
        '队长递来指南针：「进山第一步，先给天目山定个『坐标』——看清楚它大概在多少纬度、多少经度，把读数报上来。报准了，咱们才敢往里走。」',
      tip: '页面左下角有鼠标指向位置的经纬度读数（纬度 ☰ 北、经度 ☷ 东）；在封面"领取任务"时已输入过（如 30.38,119.53），从宽判定。',
      goals: [
        {
          id: 'coord',
          label: '输入天目山坐标（纬度≈30、经度≈119）',
          actions: ['CASE_COORD_INPUT'],
          mode: 'event',
          exact: { matched: 'true' },
        },
      ],
      detectedActions: ['CASE_COORD_INPUT'],
      praise: '坐标记牢，方向不迷——队员全队出发！',
    },
    {
      id: 'act-terrain',
      kind: 'guarded',
      title: '第二幕 · 认识天目山（3D 地形）',
      storyImage: '/case-study/story-2.png',
      narration:
        '队长指着远处连绵的山影：「光有坐标不算真认识天目山。先调出高程数据给山『充上电』，再用 3D 地形把它立起来看——对了，这模型是依山高分层设色的，说不定那些高峰的颜色跟其他山体一对比就格外扎眼。你在模型上点出 3 座海拔 1400 米以上的高峰，就算把它认全了。」',
      tip: '① 示例数据加载【杭州天目山 DEM】；② 点右上角 🌍 打开 3D 地球 → 点「⛰️ 天目山」入口进入高精度地形页；③ 在模型上点击标注 3 个海拔 ≥1400m 的高峰（峰顶更亮/偏白的区域）。',
      quickLoads: [LOAD_DEM],
      goals: [
        {
          id: 'dem',
          label: '加载天目山 DEM（示例数据）',
          actions: ['DATA_IMPORT', 'DEM_LOAD'],
          mode: 'event',
          exact: { sampleId: 'dem-hangzhou-tianmu' },
        },
        {
          id: 'demo3d',
          label: '打开 3D 高精度地形查看',
          actions: ['CASE_3D_TERRAIN_OPEN'],
          mode: 'event',
        },
        {
          id: 'peaks',
          label: '在 3D 地形上标注 3 个海拔 ≥1400m 的高峰',
          actions: ['CASE_PEAK_MARK'],
          mode: 'count',
          atLeast: { elev: 1400 },
          count: 3,
        },
      ],
      detectedActions: ['CASE_3D_TERRAIN_OPEN', 'CASE_PEAK_MARK', 'DATA_IMPORT'],
      praise: '三座高峰尽收眼底——天目山的骨骼，你真正读出来了！',
    },
    {
      id: 'act-contour',
      kind: 'guarded',
      title: '第三幕 · 描绘天目山（等高线专题图）',
      storyImage: '/case-study/story-3.png',
      narration:
        '队长摊开一张空白的测绘纸：「把山的『轮廓』描下来——生成等高线，一圈圈把山脊、山谷、分水岭标出来。再给这些线裁一身醒目的衣裳（符号化），最后切到布局视图，做一张能上墙的『等高线专题图』。这一版，就算咱队的门面了。」',
      tip: '① DEM 分析面板 → 生成等高线；② 选中等高线图层用符号化编辑器美化（改颜色/线型）；③ 进入布局视图，加上标题/图例/指北针并导出。',
      goals: [
        {
          id: 'contour',
          label: '生成天目山等高线',
          actions: ['DEM_CONTOUR_GENERATE', 'DEM_CONTOUR_ADVANCED'],
          mode: 'event',
        },
        {
          id: 'symContour',
          label: '用符号化美化等高线图层',
          actions: ['SYMBOL_CHANGE', 'SYMBOL_PRESET_APPLY'],
          mode: 'event',
        },
        {
          id: 'exportContour',
          label: '在布局视图导出等高线专题图',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
        },
      ],
      detectedActions: ['DEM_CONTOUR_GENERATE', 'SYMBOL_CHANGE', 'LAYOUT_EXPORT'],
      praise: '这张等高线专题图又清又美——天目山的轮廓正式成稿！',
    },
    {
      id: 'act-hydro',
      kind: 'guarded',
      title: '终幕 · 天目山水文探索',
      storyImage: '/case-study/story-4.png',
      narration:
        '队长把水文队的电话塞给你：「山东头连着水。用同一份高程做水文分析——先认识填洼、流向、流量这三张栅格图各是什么意思；再在流量大的地方提取出河网，选中任意一条河段做它的汇水区；最后给河网和流域各配一套符号，出『河网专题图』和『流域专题图』。天目山的血脉，就由你来画。」',
      tip: '① 水文分析工具（DEM 上依次：填洼→流向→流量）观察栅格图；② 河网提取→按阈值抽出河流；③ 集水区/流域→在地图上选定一条河段出水口生成汇水区；④ 河网矢量化；⑤ 符号化分别美化河网与汇水区；⑥ 布局视图导出两张专题图。',
      goals: [
        {
          id: 'fill',
          label: '水文填洼（认识填洼栅格）',
          actions: ['HYDRO_FILL_SINKS'],
          mode: 'event',
        },
        {
          id: 'flowdir',
          label: '水文流向（认识流向栅格）',
          actions: ['HYDRO_FLOW_DIRECTION'],
          mode: 'event',
        },
        {
          id: 'flowacc',
          label: '水文汇流/流量（认识流量栅格）',
          actions: ['HYDRO_FLOW_ACCUMULATION'],
          mode: 'event',
        },
        {
          id: 'stream',
          label: '河网提取（抽出河流）',
          actions: ['HYDRO_STREAM_EXTRACT'],
          mode: 'event',
        },
        {
          id: 'watershed',
          label: '选定任一河段，生成汇水区',
          actions: ['HYDRO_WATERSHED_EXTRACT'],
          mode: 'event',
        },
        {
          id: 'stream2feature',
          label: '河网矢量化（做出河网要素）',
          actions: ['HYDRO_STREAM_TO_FEATURE'],
          mode: 'event',
        },
        {
          id: 'symHydro',
          label: '用符号化分别美化河网与流域',
          actions: ['SYMBOL_CHANGE', 'SYMBOL_PRESET_APPLY'],
          mode: 'event',
        },
        {
          id: 'exportHydro',
          label: '在布局视图导出水文专题图',
          actions: ['LAYOUT_EXPORT'],
          mode: 'event',
        },
      ],
      detectedActions: ['HYDRO_FILL_SINKS', 'HYDRO_STREAM_TO_FEATURE', 'HYDRO_WATERSHED_EXTRACT'],
      praise: '从雨滴到河网、再到一片汇水区——天目山的血脉，被你完整画了出来！',
    },
    {
      id: 'act-finale',
      kind: 'finale',
      title: '收官 · 山河入图',
      narration:
        '你把定位、3D 地形、等高线专题图和河网、流域专题图一张张贴上墙。队长挨张看完，把帽子摘下又戴上，最后拍着你的肩膀：「坐标定得准、山形读得透、水脉画得全——这活儿，我给你打满分。」小屋里响起了掌声。天目山测绘者，就是你。',
      tip: '',
      praise: '漂亮！你从一串坐标开始，把一座山读到了它的血脉深处。',
    },
  ],
  finaleReport:
    '《天目山测绘与水文探索报告》已归档。你完成了定位入山、3D 地形认峰、等高线专题图，以及从填洼到流域的天目山水文全流程探索，真正把一座山"从骨架读到血脉"。',
  finaleHighlights: [
    '定位天目山坐标并加载真实高程 DEM',
    '3D 地形分层设色认读，标注 3 座 1400m+ 高峰',
    '生成等高线并符号化，布局导出等高线专题图',
    '完整走通填洼→流向→流量→河网提取→汇水区→矢量化水文链',
    '分别符号化并布局导出河网专题图与流域专题图',
  ],
};