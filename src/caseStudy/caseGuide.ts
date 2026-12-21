/**
 * 情景任务「按键指引」步骤定义。
 *
 * 只负责指路与完成判定，不修改 CaseDef 门禁、不代点按钮、不伪造诊断事件。
 * target/allow 都是当前文档中的 CSS 选择器；地图、3D 画布等无 DOM 子元素的目标
 * 只开放其容器，不虚构具体按钮或地物锚点。
 */
import type { CaseAct, CaseDef } from './types';
import { CHAIN_TEMPLATES } from '../chain/chains';

export type GuideCompletion =
  | { kind: 'manual' }
  | { kind: 'click'; target: string }
  | { kind: 'visible'; target: string; absent?: string }
  | { kind: 'absent'; target: string; alsoAbsent?: string }
  | { kind: 'goal'; goalId: string }
  | { kind: 'event'; action: string | string[]; exact?: Record<string, string | number>; count?: number }
  | { kind: 'chain-done'; chainId: string; stepId: string }
  | { kind: 'chain-param'; chainId: string; stepId: string; paramKey: string }
  | { kind: 'chain-slot'; chainId: string; stepId: string; reqId: string }
  | { kind: 'dom-change'; target: string; value?: string }
  | { kind: 'nonempty-value'; target: string };

export interface CaseGuideStep {
  id: string;
  title: string;
  body: string;
  /** 主高亮目标；缺省时仅显示提示卡 */
  target?: string;
  /** 同一一步还允许操作的其他区域/控件 */
  allow?: string[];
  completion: GuideCompletion;
  /** 当前门禁目标此前已达成时跳过本步及关联步骤 */
  skipIfGoalMet?: string;
  /** 对下拉、参数核对等步骤，允许人工确认已设置 */
  allowManual?: boolean;
  manualLabel?: string;
}

export interface GuideBuildOptions {
  modelEditorEnabled: boolean;
}

const SEL = {
  topAnalysis: '[data-guide-anchor="top-analysis"]',
  analysisModal: '[data-guide-anchor="analysis-tool-modal"]',
  tool: (id: string) => `[data-guide-anchor="analysis-tool-${id}"]`,
  topLayout: '[data-guide-anchor="top-layout"]',
  layoutRoot: '[data-guide-anchor="layout-view"]',
  layoutExport: '[data-testid="layout-export-png"]',
  layoutPrint: '[data-case-guide="layout-print"]',
  layoutExit: '[data-case-guide="layout-exit"]',
  topChain: '[data-guide-anchor="top-chain"]',
  chainLauncher: '[data-guide-anchor="chain-launcher"]',
  chainWindow: '[data-testid="chain-window"]',
  chainStep: (id: string) => `[data-testid="chain-step-${id}"]`,
  chainDetail: '[data-case-guide="chain-step-detail"]',
  settings: '[data-testid="settings-panel"]',
  settingsOpen: '[data-testid="bottom-settings"]',
  settingsModel: '[data-testid="settings-feature-modelEditor"]',
  settingsClose: '[data-case-guide="settings-close"]',
  topGlobe: '[data-guide-anchor="top-globe"]',
  globeRoot: '[data-testid="globe-root"]',
  highresRoot: '[data-case-guide="highres-root"]',
  highresBack: '[data-case-guide="highres-back"]',
  map: '[data-guide-anchor="map-canvas"]',
  npcOpen: '[data-case-guide="npc-open"]',
  npcStage: '.npc-dialog',
  npcClose: '.npc-dialog button[title="关闭对话"]',
  casePanel: '.case-panel',
  caseCollapse: '[data-case-guide="collapse"]',
  caseExpand: '[data-case-guide="expand"]',
  actNext: '[data-case-guide="act-next"]',
  actTip: '[data-case-guide="act-tip"]',
  quickLoad: (id: string) => `[data-case-quick-load="${id}"]`,
  npcMarker: (id: string) => `[data-npc-step-id="${id}"]`,
};

const event = (
  id: string,
  title: string,
  body: string,
  target: string,
  action: string | string[],
  exact?: Record<string, string | number>,
): CaseGuideStep => ({ id, title, body, target, completion: { kind: 'event', action, exact } });

const goal = (
  id: string,
  title: string,
  body: string,
  target: string,
  goalId: string,
  allow?: string[],
): CaseGuideStep => ({ id, title, body, target, allow, completion: { kind: 'goal', goalId }, skipIfGoalMet: goalId });

const click = (id: string, title: string, body: string, target: string): CaseGuideStep => ({
  id, title, body, target, completion: { kind: 'click', target },
});

function openTool(tool: string, panel: string): CaseGuideStep[] {
  return [
    {
      id: `open-${tool}-menu`,
      title: '打开分析工具',
      body: '点击顶栏「分析工具」。其他菜单暂不可点。',
      target: SEL.topAnalysis,
      completion: { kind: 'visible', target: SEL.analysisModal },
    },
    {
      id: `choose-${tool}`,
      title: '选择对应工具',
      body: `点击工具卡片，打开后会自动继续。若面板已经打开，本步会自动跳过。`,
      target: SEL.tool(tool),
      completion: { kind: 'visible', target: panel, absent: SEL.analysisModal },
    },
  ];
}

function selectPlantDem(): CaseGuideStep {
  return {
    id: 'select-plant-dem',
    title: '选择植物分析使用的 DEM',
    body: '在“① 数据与模型”的 DEM 图层下拉中选择天目山 DEM。已有有效选择时本步自动继续。',
    target: '[data-case-guide="plant-dem-select"]',
    completion: { kind: 'nonempty-value', target: '[data-case-guide="plant-dem-select"]' },
    allow: ['[data-case-guide="plant-panel"]'],
  };
}

function quickLoad(goalId: string, sampleId: string, label: string): CaseGuideStep {
  return goal(
    `load-${goalId}`,
    `加载${label}`,
    `点击本幕的「加载${label}」快捷按钮。加载完成后自动继续，无需在示例数据浏览器里重新搜索。`,
    SEL.quickLoad(sampleId),
    goalId,
  );
}

function answerSteps(goalId: string, markerId?: string): CaseGuideStep[] {
  const openTarget = markerId ? SEL.npcMarker(markerId) : SEL.npcOpen;
  const openTitle = markerId ? '打开地图上的感叹号提问' : '找小山聊聊';
  const steps: CaseGuideStep[] = [];
  if (markerId) {
    steps.push({
      id: `clear-map-for-${goalId}`,
      title: '露出地图上的提问标记',
      body: '若剧情卡或右侧分析窗口挡住地图，请点击剧情卡的「—」和分析窗口右上角 × 将它们收起；已收起时本步自动继续。',
      target: SEL.caseCollapse,
      allow: [SEL.caseCollapse, SEL.caseExpand, '[data-case-guide="analysis-dock-close"]'],
      completion: { kind: 'absent', target: SEL.casePanel, alsoAbsent: '[data-case-guide="analysis-dock-close"]' },
    });
  } else {
    steps.push({
      id: `expand-case-for-npc-${goalId}`,
      title: '展开剧情卡以找到小山',
      body: '若剧情卡已收起，先点击左侧情景任务锚点展开；已展开时本步自动继续。',
      target: SEL.caseExpand,
      completion: { kind: 'visible', target: SEL.casePanel },
    });
  }
  steps.push(
    {
      id: `open-npc-${goalId}`,
      title: openTitle,
      body: markerId
        ? '点击地图上高亮的感叹号。只开放该标记周围的地图区域。'
        : '点击「找小山聊聊」，打开当前幕的问题。',
      target: openTarget,
      completion: { kind: 'visible', target: SEL.npcStage },
      allow: markerId
        ? [SEL.map, SEL.caseExpand, '[data-case-guide="analysis-dock-close"]']
        : [SEL.npcOpen],
      skipIfGoalMet: goalId,
    },
    goal(
      `answer-${goalId}`,
      '完成当前提问',
      '在 NPC 对话区阅读并选择你的判断。可以重试；引导不代替你选择答案。答对后自动继续。',
      '[data-case-guide="npc-choices"]',
      goalId,
      ['[data-case-guide="npc-choices"]', SEL.npcClose],
    ),
    {
      id: `close-npc-${goalId}`,
      title: '收起小山对话',
      body: '点击 NPC 对话窗右上角 ×，露出后续分析工具。若对话窗已自动关闭，本步会自动继续。',
      target: SEL.npcClose,
      completion: { kind: 'absent', target: SEL.npcStage },
    },
  );
  return steps;
}

function layoutSteps(exportGoalId: string): CaseGuideStep[] {
  return [
    {
      id: `open-layout-${exportGoalId}`,
      title: '进入布局视图',
      body: '点击顶栏「布局」。进入后按任务要求检查标题、图例、比例尺、指北针与需要补充的图例条目。',
      target: SEL.topLayout,
      completion: { kind: 'visible', target: SEL.layoutRoot },
      skipIfGoalMet: exportGoalId,
    },
    goal(
      `export-${exportGoalId}`,
      '导出布局成果',
      '先核对图面与任务说明，再点击右上「导出 PNG」；若 PNG 因跨域底图或内存问题失败，可点击旁边的「打印」。导出动作被检测到后自动继续。',
      SEL.layoutExport,
      exportGoalId,
      [SEL.layoutRoot, SEL.layoutPrint],
    ),
    {
      id: `exit-layout-${exportGoalId}`,
      title: '退出布局',
      body: '导出后点击「退出布局」，回到情景剧情卡进入下一幕。若布局已关闭，本步自动继续。',
      target: SEL.layoutExit,
      completion: { kind: 'absent', target: SEL.layoutRoot },
    },
  ];
}

function modelSettingsSteps(): CaseGuideStep[] {
  return [
    {
      id: 'open-settings-for-chain',
      title: '先开启模型构建器入口',
      body: '当前「模型构建器」入口默认隐藏。先点击底部「界面设置」。',
      target: SEL.settingsOpen,
      completion: { kind: 'visible', target: SEL.settings },
    },
    click(
      'enable-model-editor',
      '勾选「模型编辑器」',
      '在功能开关中勾选「模型编辑器」。只开放这一项；开启后继续。',
      SEL.settingsModel,
    ),
    click(
      'close-settings-for-chain',
      '完成设置',
      '点击「完成」或右上角 × 关闭界面设置。',
      SEL.settingsClose,
    ),
  ];
}

function chainSteps(chainId: 'jiande-leak' | 'flood-risk', options: GuideBuildOptions): CaseGuideStep[] {
  const template = CHAIN_TEMPLATES.find((c) => c.id === chainId);
  const steps: CaseGuideStep[] = [];
  if (!options.modelEditorEnabled) steps.push(...modelSettingsSteps());
  steps.push(
    {
      id: `open-chain-menu-${chainId}`,
      title: '打开模型构建器',
      body: '点击顶栏「模型构建器」。若刚在设置中开启，入口已经出现。',
      target: SEL.topChain,
      completion: { kind: 'visible', target: SEL.chainLauncher },
    },
    {
      id: `choose-chain-${chainId}`,
      title: chainId === 'jiande-leak' ? '选择「建德泄漏排查」' : '选择「洪水淹没与风险」',
      body: '点击该链卡片中的「选择并打开 / 打开浮窗」，链窗口出现后自动继续。',
      target: `[data-case-chain-open="${chainId}"]`,
      completion: { kind: 'visible', target: SEL.chainStep(template?.steps[0]?.id ?? '') },
    },
  );
  for (const step of template?.steps ?? []) {
    steps.push(
      click(
        `chain-select-${chainId}-${step.id}`,
        `链步骤：${step.title}`,
        '点击高亮的步骤行，查看它的数据槽和参数。',
        SEL.chainStep(step.id),
      ),
    );
    for (const [reqId, input] of Object.entries(step.inputs)) {
      if (input.autoFrom || input.required === false) continue;
      steps.push({
        id: `chain-slot-${chainId}-${step.id}-${reqId}`,
        title: `绑定数据：${input.label}`,
        body: `在「${step.title}」的数据槽中选择本任务已加载的对应图层。若已自动填好，可直接点“已完成，下一步”；不要使用其他案例图层。`,
        target: `[data-testid="chain-slot-${step.id}-${reqId}"]`,
        completion: { kind: 'chain-slot', chainId, stepId: step.id, reqId },
        allow: [SEL.chainDetail],
        allowManual: true,
        manualLabel: '数据槽已核对，继续',
      });
    }
    if (chainId === 'flood-risk' && step.id === 'inundation') {
      steps.push(
        {
          id: `chain-d0-${step.id}`,
          title: '确认情景水深 d0',
          body: '在当前步骤中把河槽以上水深 d0 改为任务给定值（例如 3 m）。只需修改一次；其他参数保持默认。',
          target: SEL.chainDetail,
          completion: { kind: 'chain-param', chainId, stepId: step.id, paramKey: 'd0' },
        },
      );
    }
    steps.push(
      {
        id: `chain-run-${chainId}-${step.id}`,
        title: `执行并完成「${step.title}」`,
        body: '核对当前步骤的数据槽与参数（缺失项可在本区域选择），然后点击「执行下一步」。本步骤详情区内的槽位、参数和执行按钮均允许操作；完成后自动继续。若弹出数据或决策确认，请按实际提示处理。',
        target: SEL.chainDetail,
        completion: { kind: 'chain-done', chainId, stepId: step.id },
      },
    );
  }
  if (chainId === 'jiande-leak') {
    // 链的 layout 节点会自动打开全屏布局；先导出并退出，才能回到剧情卡。
    steps.push(...layoutSteps('jiande-export'));
  }
  return steps;
}

/** 每幕末尾：让玩家自己点击启用的“下一幕/完成”按钮，引导随幕切换退出。 */
function closeModalStep(kind: 'attribute' | 'symbol'): CaseGuideStep {
  const attribute = kind === 'attribute';
  return {
    id: `close-${kind}-modal`,
    title: attribute ? '关闭属性表' : '关闭符号化窗口',
    body: attribute
      ? '字段排序已完成。点击属性表右上角 ×，回到剧情卡继续。若属性表已关闭，本步自动继续。'
      : '符号化操作已完成。点击符号化面板右上角 ×，露出后续布局入口。若面板已关闭，本步自动继续。',
    target: attribute ? '[data-case-guide="attribute-close"]' : '[data-case-guide="symbol-close"]',
    completion: {
      kind: 'absent',
      target: attribute ? '[data-guide-anchor="attribute-table"]' : '[data-guide-anchor="symbol-editor"]',
    },
  };
}

function finishStep(act: CaseAct): CaseGuideStep {
  return click(
    `finish-${act.id}`,
    '进入下一幕',
    act.goals?.length
      ? '当前幕的操作已完成。点击剧情卡上的「进入下一幕」；若按钮仍禁用，请检查是否还有未完成目标。'
      : '阅读完本幕后，点击剧情卡上的「进入下一幕」。',
    SEL.actNext,
  );
}

function hickorySteps(act: CaseAct): CaseGuideStep[] {
  const steps: CaseGuideStep[] = [];
  const markerByGoal: Record<string, string> = {
    'answer-landuse-q1': 'landuse-q1',
    'answer-landuse-q2': 'landuse-q2',
  };
  const addAnswers = (...goalIds: string[]) => goalIds.forEach((id) => steps.push(...answerSteps(id, markerByGoal[id])));
  switch (act.id) {
    case 'hickory-prepare':
      steps.push(
        quickLoad('boundary', 'tianmu-study-area', '天目山调查区边界'),
        quickLoad('dem', 'dem-hangzhou-tianmu', '杭州天目山 DEM'),
        quickLoad('landuse', 'tianmu-landuse-2020', '天目山土地利用类型'),
        {
          id: 'basemap-pick-open',
          title: '打开底图类型窗口',
          body: '点击「底图」右侧的 ⚙。注意：单击底图开关只控制显示/隐藏，切换底图类型才会完成本目标。',
          target: '[data-testid="basemap-settings-open"]',
          completion: { kind: 'visible', target: '[data-case-guide="basemap-picker"]' },
        },
        goal(
          'basemap-switch',
          '选择一种不同的底图',
          '在底图类型窗口中点击任一底图（如影像或地形）。选择后窗口关闭，目标自动完成。',
          '[data-case-guide="basemap-option"]',
          'basemap',
          ['[data-case-guide="basemap-picker"]'],
        ),
      );
      addAnswers('answer-prepare');
      break;
    case 'hickory-elevation':
      steps.push(
        click(
          'collapse-case-for-dem-query',
          '收起剧情卡，露出地图',
          '点击剧情卡标题栏右侧的「—」折叠面板。折叠后指引不会退出；查询完成后再展开剧情卡回答问题。',
          SEL.caseCollapse,
        ),
        goal(
          'dem-query',
          '查询两个点的高程',
          '在 DEM 覆盖的地图区域长按或右键按住约半秒，查询两个点；读数浮层出现“高程 … m”才算有效。若 NPC 对话窗挡住地图，可先点其右上角 × 关闭（不会丢失答题进度）。',
          SEL.map,
          'dem-query',
          ['.npc-dialog', '.npc-dialog button[title="关闭对话"]', SEL.caseExpand],
        ),
        {
          id: 'expand-case-after-dem-query',
          title: '展开剧情卡',
          body: '高程查询完成后，点击左侧的情景任务锚点展开剧情卡，继续回答小山的问题。若剧情卡已展开，本步自动继续。',
          target: SEL.caseExpand,
          completion: { kind: 'visible', target: SEL.casePanel },
        },
      );
      addAnswers('answer-elevation');
      break;
    case 'hickory-slope':
      steps.push(
        ...openTool('terrain', '[data-case-guide="terrain-panel"]'),
        event('slope-run', '计算坡度', '点击「计算坡度并加入图层」。', '[data-case-guide="terrain-slope-run"]', 'DEM_SLOPE_CALCULATE'),
      );
      addAnswers('answer-slope');
      break;
    case 'hickory-aspect':
      steps.push(
        ...openTool('terrain', '[data-case-guide="terrain-panel"]'),
        event('aspect-run', '计算坡向', '点击「计算坡向并加入图层」。', '[data-case-guide="terrain-aspect-run"]', 'DEM_ASPECT_CALCULATE'),
      );
      addAnswers('answer-aspect');
      break;
    case 'hickory-climate':
      steps.push(
        ...openTool('plant', '[data-case-guide="plant-panel"]'),
        selectPlantDem(),
        goal('generate-factors', '生成评价因子', '点击「生成因子」，等待 C1–C9 中可用的因子生成。', '[data-case-guide="plant-generate"]', 'factors', ['[data-case-guide="plant-panel"]']),
      );
      addAnswers('answer-climate');
      break;
    case 'hickory-rules':
      steps.push(
        ...openTool('plant', '[data-case-guide="plant-panel"]'),
        event('open-rules', '打开评价指标依据表', '点击「评价指标依据表」。', '[data-case-guide="plant-rules"]', 'CASE_RULES_VIEW'),
        click('close-rules', '核对后关闭依据表', '查看 C1–C9 的阈值与来源，然后关闭依据表。', '[data-case-guide="plant-rules-close"]'),
      );
      addAnswers('answer-rules');
      break;
    case 'hickory-soil':
      steps.push(
        quickLoad('soilType', 'tianmu-soil-type-sim', '天目山模拟土壤类型'),
        quickLoad('soilTexture', 'tianmu-soil-texture-sim', '天目山模拟土壤质地'),
      );
      addAnswers('answer-soil');
      break;
    case 'hickory-zoning':
      steps.push(
        ...openTool('plant', '[data-case-guide="plant-panel"]'),
        selectPlantDem(),
        event('regenerate-factors', '重新生成评价因子', '加载土壤后，再次点击「生成因子」，让 C8/C9 土壤指标参与本次区划；等待因子列表刷新。', '[data-case-guide="plant-generate"]', 'PLANT_FACTORS_GENERATE'),
        goal('run-zoning', '运行加权叠加与三级区划', '确认因子与权重有效，然后点击「运行 加权叠加 + 区划」。', '[data-case-guide="plant-run-zoning"]', 'zoning', ['[data-case-guide="plant-panel"]']),
      );
      addAnswers('answer-zoning');
      break;
    case 'hickory-finale':
      steps.push(
        ...openTool('plant', '[data-case-guide="plant-panel"]'),
        selectPlantDem(),
        event('regenerate-factors-mask', '确认评价因子完整', '如需更新土壤、地形或气候因子，请再次点击「生成因子」；随后继续设置掩膜。', '[data-case-guide="plant-generate"]', 'PLANT_FACTORS_GENERATE'),
        {
          id: 'configure-mask',
          title: '确认土地利用掩膜',
          body: '在「土地利用掩膜」中选择天目山土地利用图层；若已选择可直接继续。',
          target: '[data-case-guide="plant-mask-select"]',
          completion: { kind: 'manual' },
          allowManual: true,
          manualLabel: '掩膜已确认',
          allow: ['[data-case-guide="plant-panel"]'],
        },
        event('rerun-mask-zoning', '重新运行掩膜区划', '点击「运行 加权叠加 + 区划」，让最新因子与土地利用掩膜生成可导出的区划结果。', '[data-case-guide="plant-run-zoning"]', 'PLANT_ZONING_RUN'),
        goal('export-zoning', '把区划成果加入地图', '区划完成后，点击「将综合得分Y + 三级区划加入地图」。若按钮尚未出现，请等待计算完成。', '[data-case-guide="plant-export-zoning"]', 'export', ['[data-case-guide="plant-panel"]']),
      );
      addAnswers('answer-landuse-q1', 'answer-landuse-q2', 'answer-finale');
      break;
    default:
      break;
  }
  return steps;
}

function tianmuSteps(act: CaseAct): CaseGuideStep[] {
  const steps: CaseGuideStep[] = [];
  switch (act.id) {
    case 'act-terrain':
      steps.push(
        quickLoad('dem', 'dem-hangzhou-tianmu', '杭州天目山 DEM'),
        click('open-globe', '打开 3D 地球', '点击顶栏「3D」。', SEL.topGlobe),
        {
          id: 'open-highres',
          title: '进入天目山高精度地形',
          body: '点击顶栏「天目山高精度地形」按钮；也可以点击地球上的天目山区域入口。进入后继续。',
          target: '[data-case-globe-region="tianmu"]',
          completion: { kind: 'visible', target: SEL.highresRoot },
        },
        goal('mark-peaks', '标注 3 座高峰', '在 3D 地形上移动鼠标，依据左下角读数找到海拔 ≥1400 m 的位置，单击打点；不同位置共标 3 个。画布内可旋转、缩放。', '[data-case-guide="highres-canvas"]', 'peaks', ['[data-case-guide="highres-root"]']),
        click('leave-highres', '返回地球', '点击「← 返回」。', SEL.highresBack),
        click('close-globe', '关闭 3D 地球', '返回地球后点击右上角「关闭」，回到任务面板。', '[data-testid="globe-close"]'),
      );
      break;
    case 'act-contour':
      steps.push(
        ...openTool('dem', '[data-guide-anchor="dem-panel"]'),
        goal('generate-contour', '生成等高线', '保持推荐等高距，点击「原始生成」或「生成（高级）」。等高线参数区已开放。', '[data-case-guide="dem-contour-section"]', 'contour'),
        ...openTool('symbol', '[data-guide-anchor="symbol-editor"]'),
        goal('symbol-contour', '美化等高线', '在面板顶部“选择编辑目标”中选中等高线图层，调整颜色/线型；分级模式点「生成并应用」，单一符号模式点「应用到整个图层」。', '[data-guide-anchor="symbology-controls"]', 'symContour', ['[data-guide-anchor="symbol-editor"]', '[data-guide-anchor="symbology-apply"]', '[data-case-guide="symbol-apply-layer"]']),
        closeModalStep('symbol'),
        ...layoutSteps('exportContour'),
      );
      break;
    case 'act-hydro': {
      const tools: Array<[string, string, string]> = [
        ['fill', 'fill', '填洼'],
        ['flowdir', 'flowdir', '流向'],
        ['flowacc', 'flowacc', '流量'],
        ['stream', 'stream', '河网提取'],
        ['watershed', 'watershed', '集水区'],
        ['stream2feature', 'stream2feature', '河网矢量化'],
      ];
      steps.push(
        ...openTool('hydrology', '[data-guide-anchor="hydro-panel"]'),
        {
          id: 'select-hydro-dem',
          title: '选择水文分析 DEM',
          body: '在右侧“选择 DEM 数据”下拉中选择天目山 DEM。若已显示 DEM 统计信息，本步自动继续。',
          target: '[data-case-guide="hydro-dem-select"]',
          completion: { kind: 'nonempty-value', target: '[data-case-guide="hydro-dem-select"]' },
          allow: ['[data-guide-anchor="hydro-panel"]'],
        },
      );
      for (const [tool, goalId, label] of tools) {
        steps.push(click(`hydro-tab-${tool}`, `切换到${label}`, `点击「${label}」工具页。`, `[data-case-hydro-tool="${tool}"]`));
        steps.push(goal(`hydro-run-${tool}`, `运行${label}`, `点击「运行${label}」。若提示前置数据缺失，允许等待自动补齐。集水区默认自动盆域模式即可。`, '[data-case-hydro-run]', goalId));
      }
      steps.push(
        ...openTool('symbol', '[data-guide-anchor="symbol-editor"]'),
        goal('symbol-hydro', '美化河网与流域', '在面板顶部“选择编辑目标”中选择河网或流域图层；分级模式点「生成并应用」，单一符号模式点「应用到整个图层」。完成一次有效符号变更即可通过本幕门禁。', '[data-guide-anchor="symbology-controls"]', 'symHydro', ['[data-guide-anchor="symbol-editor"]', '[data-guide-anchor="symbology-apply"]', '[data-case-guide="symbol-apply-layer"]']),
        closeModalStep('symbol'),
        ...layoutSteps('exportHydro'),
      );
      break;
    }
    default:
      break;
  }
  return steps;
}

function populationSteps(act: CaseAct): CaseGuideStep[] {
  const steps: CaseGuideStep[] = [];
  // 整幕目标都因开源版缺少数据而豁免时，不引导不存在的文件、字段或导出流程。
  if (act.goals?.length && act.goals.every((g) => g.openSourceUnavailable)) return steps;
  const symbolSteps = (prefix: string): CaseGuideStep[] => [
    ...openTool('symbol', '[data-guide-anchor="symbol-editor"]'),
    {
      id: `${prefix}-mode`, title: '选择分级色彩', body: '在「符号模式」中选择「分级色彩」。',
      target: '[data-guide-anchor="symbology-mode"]',
      completion: { kind: 'dom-change', target: '[data-guide-anchor="symbology-mode"]', value: 'graduated' },
      allowManual: true,
    },
    {
      id: `${prefix}-field`, title: '选择 density 字段', body: '在字段下拉中选择 density（人口密度）。',
      target: '[data-guide-anchor="symbology-field"]',
      completion: { kind: 'dom-change', target: '[data-guide-anchor="symbology-field"]', value: 'density' },
      allowManual: true,
    },
    {
      id: `${prefix}-classes`, title: '设置 5 级与 Jenks', body: '方法选 Jenks 自然断点，级数选 5，选择单向色带。',
      target: '[data-guide-anchor="symbology-method"]',
      allow: ['[data-guide-anchor="symbology-classes"]', '[data-guide-anchor="symbology-ramp"]'],
      completion: { kind: 'manual' },
      allowManual: true,
      manualLabel: '参数已设置',
    },
    click(`${prefix}-apply`, '生成并应用', '点击「生成并应用」，检查地图分级效果。', '[data-guide-anchor="symbology-apply"]'),
    closeModalStep('symbol'),
  ];
  switch (act.id) {
    case 'pop-china-load':
      steps.push(quickLoad('pop-china-load', 'pop-density-china-prov', '中国人口密度'));
      break;
    case 'pop-china-fields':
      steps.push(
        ...openTool('attributes', '[data-guide-anchor="attribute-table"]'),
        event('sort-density', '按 density 排序', '在新增的「字段排序」下拉中选择 density；再点一次可切换升降序。旧表格横向滚动到 density 列也可点击排序。', '[data-case-guide="attribute-sort-field"]', 'ATTRIBUTE_SORT', { field: 'density' }),
        closeModalStep('attribute'),
      );
      break;
    case 'pop-china-symbol':
      steps.push(...symbolSteps('china-symbol'));
      break;
    case 'pop-china-layout':
      steps.push(...layoutSteps('pop-china-export'));
      break;
    case 'pop-shanghai-load':
      steps.push(quickLoad('pop-shanghai-load', 'pop-density-shanghai-district', '上海人口密度'));
      break;
    case 'pop-shanghai-symbol':
      steps.push(...symbolSteps('shanghai-symbol'));
      break;
    default:
      break;
  }
  return steps;
}

function coffeeSitingSteps(act: CaseAct): CaseGuideStep[] {
  const steps: CaseGuideStep[] = [];
  if (act.id === 'coffee-data') {
    steps.push(
      quickLoad('coffee-area', 'wjc-osm-study-area', '选址研究区边界'),
      quickLoad('coffee-parcels', 'wjc-osm-parcels', '候选地块'),
      quickLoad('coffee-roads', 'wjc-osm-roads', '主干道'),
      quickLoad('coffee-metro', 'wjc-osm-metro', '地铁站点'),
      quickLoad('coffee-competitors', 'wjc-osm-competitors', '现有咖啡/奶茶店'),
      quickLoad('coffee-demand', 'wjc-osm-demand', '需求点'),
      quickLoad('coffee-residential', 'wjc-osm-residential', '居住区'),
      quickLoad('coffee-restricted', 'wjc-osm-restricted', '水域与绿地限制区'),
    );
  } else if (act.id === 'coffee-run') {
    steps.push(
      ...openTool('siting', '[data-testid="site-selection-panel"]'),
      {
        id: 'coffee-configure-rules',
        title: '配置选址规则',
        body: '候选地块选「候选地块（30 块）」，研究区选「上海五角场—大学路选址研究区」。添加属性筛选 land_use 属于 商业,办公；限制条件：现有咖啡/奶茶店 200 m、水域与绿地限制区 0 m；适宜条件：地铁站 600 m（权重 30，勾选必需，最小覆盖度 0.5）、主干道 150 m（权重 20）、需求点 400 m（权重 30）、居住区 400 m（权重 20）；最小面积填 1.0。',
        target: '[data-testid="site-selection-panel"]',
        completion: { kind: 'manual' },
        allowManual: true,
        manualLabel: '规则已配置',
      },
      goal(
        'coffee-run',
        '运行选址分析',
        '点击「运行选址分析」。运行完成后会自动检查候选数量、最高分、最小面积与规则数量；若结果不满足，按提示调整阈值后重试。',
        '[data-testid="siting-run"]',
        'coffee-run-final',
        ['[data-testid="site-selection-panel"]', '[data-testid="siting-result"]'],
      ),
    );
  } else if (act.id === 'coffee-deliver') {
    steps.push(
      goal(
        'coffee-apply',
        '把候选地块加入图层',
        '在结果区点击「结果加入图层」，候选地块会作为新图层加入地图，便于叠加核验。',
        '[data-testid="siting-apply"]',
        'coffee-apply',
        ['[data-testid="siting-result"]'],
      ),
      ...layoutSteps('coffee-export'),
    );
  }
  return steps;
}

/** 为一个幕生成完整指引；未知业务幕仍可阅读提示并使用剧情卡下一步。 */
export function buildCaseGuideSteps(def: CaseDef, act: CaseAct, options: GuideBuildOptions): CaseGuideStep[] {
  let steps: CaseGuideStep[] = [];
  if (def.slug === 'tianmu-hickory') steps = hickorySteps(act);
  else if (def.slug === 'sh-coffee-siting') steps = coffeeSitingSteps(act);
  else if (def.slug === 'tianmu-dem-contour') steps = tianmuSteps(act);
  else if (def.slug === 'jiande-leak-scenario' && act.id === 'jiande-base') {
    steps = [
      quickLoad('jiande-dem', 'jiande-dem-30m', '建德 DEM'),
      quickLoad('jiande-river', 'jiande-river-main', '主河道线'),
      quickLoad('jiande-area', 'jiande-study-area', '研究区边界'),
      quickLoad('jiande-sites', 'jiande-leak-sites', '情景点位'),
    ];
  } else if (def.slug === 'jiande-leak-scenario' && act.id === 'jiande-chain') {
    steps = chainSteps('jiande-leak', options);
  } else if (def.slug === 'jiande-leak-scenario' && act.id === 'jiande-deliver') {
    steps = layoutSteps('jiande-export');
  } else if (def.slug === 'leshan-flood-scenario' && act.id === 'leshan-data') {
    steps = [
      quickLoad('leshan-dem', 'leshan-dem-30m', '乐山 DEM'),
      quickLoad('leshan-landcover', 'leshan-landcover-2020', '地表覆盖'),
    ];
  } else if (def.slug === 'leshan-flood-scenario' && act.id === 'leshan-chain') {
    steps = chainSteps('flood-risk', options);
  } else if (def.slug === 'leshan-flood-scenario' && act.id === 'leshan-deliver') {
    steps = layoutSteps('leshan-export');
  } else if (def.slug === 'population-density-scenario') {
    steps = populationSteps(act);
  }

  // 未专门展开的门禁目标：保留真实目标清单与任务提示，不伪造动作选择器。
  const covered = new Set(steps.flatMap((s) => (s.completion.kind === 'goal' ? [s.completion.goalId] : [])));
  for (const g of act.goals ?? []) {
    if (g.openSourceUnavailable || covered.has(g.id)) continue;
    steps.push(goal(
      `fallback-goal-${g.id}`,
      g.label,
      `按本幕操作提示完成：${g.label}。当前使用任务提示区作为引导范围；完成后自动继续。`,
      SEL.actTip,
      g.id,
      ['.case-actions'],
    ));
  }
  steps.push(finishStep(act));
  return steps;
}

export const CASE_GUIDE_SELECTORS = SEL;
