/**
 * 常驻 GIS 助手 · 意图与执行类型
 *
 * 本地规则引擎、chatService 执行器与 App runner 共用同一套结构，
 * 避免各层各自定义字符串导致动作对不上。
 */
import type { RightPanel } from '../components/AppTypes';
import type { HydroToolId } from '../utils/hydro/hydroManager';

export type AssistantActionId =
  | 'load-sample'
  | 'switch-basemap'
  | 'toggle-layer'
  | 'zoom-location'
  | 'render-dem'
  | 'generate-contours'
  | 'slope-aspect'
  | 'hydro-chain'
  | 'raster-classify'
  | 'raster-mask'
  | 'buffer-analysis'
  | 'vector-overlay'
  | 'raster-clip'
  | 'idw-interpolate'
  | 'reproject-vector'
  | 'plant-suitability'
  | 'open-layout'
  | 'open-case'
  | 'open-guide'
  | 'open-analysis'
  | 'clear-layers'
  | 'reset-view'
  /** 地形剖面 */
  | 'terrain-profile'
  /** 栅格重分类 / 重采样 / 加权叠加 */
  | 'raster-reclass'
  | 'raster-resample'
  | 'raster-algebra'
  /** 水文单步（填洼/流向/汇流/河网/集水区/HAND/淹没） */
  | 'hydro-step'
  /** 灾害评估链单步 */
  | 'flood-depth-class'
  | 'flood-risk-zoning'
  /** 降水插值与等降水量线 */
  | 'precip-interpolate'
  | 'precip-isoline'
  /** 通用等值线（矢量数值字段，多字段时逐字段成层） */
  | 'contour'
  /** 分区统计 / 投影校验 */
  | 'zonal-stats'
  | 'crs-check'
  /** 符号化八类 */
  | 'symbol-set'
  /** 地理配准（人工交互，需确认） */
  | 'georef'
  /** 任务链编排 */
  | 'open-chain'
  | 'chain-config'
  | 'chain-bind'
  | 'run-chain'
  /** 图编辑器编排 */
  | 'graph-fork'
  | 'graph-add-node'
  | 'graph-connect'
  | 'graph-bind'
  | 'graph-remove-node'
  | 'graph-disconnect'
  | 'graph-set-param'
  | 'graph-rename-node'
  | 'graph-layout'
  | 'graph-undo'
  | 'graph-redo'
  | 'graph-save'
  | 'graph-new'
  /** 按预存方案一次性搭建/补齐工作流 */
  | 'graph-playbook'
  | 'run-graph'
  | 'run-node';

export interface GuideLink {
  chapterId: string;
  label: string;
}

export interface AssistantSlots {
  datasetIds?: string[];
  datasetName?: string;
  basemapId?: string;
  layerId?: string;
  layerName?: string;
  visible?: boolean;
  lat?: number;
  lng?: number;
  zoom?: number;
  regionName?: string;
  demStyle?: 'elevation' | 'hillshade' | 'composite';
  interval?: number;
  /** 通用等值线要处理的数值字段（缺省取第一个数值字段） */
  contourFields?: string[];
  terrainMode?: 'slope' | 'aspect' | 'both';
  hydroTools?: HydroToolId[];
  threshold?: number;
  classCount?: number;
  maskKeepCodes?: number[];
  caseSlug?: string;
  guideChapterId?: string;
  analysisTool?: RightPanel;
  /** 打开投影与变换面板时要定位的页签（配准） */
  analysisTab?: 'transform' | 'georef';
  /** 缓冲区半径（米） */
  bufferDistanceMeters?: number;
  bufferDissolve?: boolean;
  /** 叠加操作 */
  overlayOperation?: 'intersect' | 'union' | 'difference' | 'clip';
  otherLayerId?: string;
  otherLayerName?: string;
  /** IDW 像元大小（米）/ 幂次 / 搜索半径（米）/ 最近 k 点 */
  cellSizeMeters?: number;
  idwPower?: number;
  idwRadiusMeters?: number;
  idwK?: number;
  /** 目标 EPSG（投影转换） */
  targetEpsg?: string;
  /** 源 EPSG（投影校验） */
  sourceEpsg?: string;
  /** 符号类型（八类）与字段/级数/色带/颜色 */
  symbolKind?: string;
  symbolField?: string;
  symbolClasses?: number;
  symbolRamp?: string;
  symbolColor?: string;
  /** 重采样倍率 / 重分类级数 */
  rasterFactor?: number;
  /** 单步水文工具 */
  hydroTool?: HydroToolId;
  /** 分区统计字段 */
  statField?: string;
  /** 任务链 / 图编排 */
  chainId?: string;
  stepId?: string;
  paramKey?: string;
  paramValue?: string;
  portId?: string;
  nodeTool?: string;
  nodeId?: string;
  fromNodeId?: string;
  fromPort?: string;
  toNodeId?: string;
  toPort?: string;
  /** 图编辑器：待删除的连线 / 节点新标题 */
  edgeId?: string;
  nodeTitle?: string;
  /** 编排引导方案 id（见 assistant/playbooks/catalog） */
  playbookId?: string;
}

export interface AssistantStep {
  action: AssistantActionId;
  slots: AssistantSlots;
  /** 命中该动作的原文片段（用于结果说明/调试） */
  sourceText: string;
  /** 静态破坏性动作：执行前必须二次确认 */
  requiresConfirm?: boolean;
}

export interface AssistantPlan {
  steps: AssistantStep[];
  rawText: string;
  source: 'local' | 'llm' | 'guide';
  confidence: 'high' | 'medium' | 'low';
  guideLinks: GuideLink[];
  /** 意图类型：动作 / 指南问答 / 澄清追问 / 概念问答 / 明确不支持 / 寒暄 */
  intentKind?: AssistantIntentKind;
  /** 澄清追问的原话（表达层优先使用） */
  clarifyText?: string;
  /** 缺失的槽位标记，用于澄清后续接 */
  missingSlots?: string[];
  /** guide / unsupported：引擎给出的兜底说明（表达层可用可不用） */
  reply?: string;
  /** 概念型问题：交给原 LLM 通道 */
  toLlm?: boolean;
}

export type AssistantIntentKind =
  | 'action'
  | 'guide'
  | 'clarify'
  | 'concept'
  | 'unsupported'
  | 'smalltalk'
  | 'unknown';

/** 多轮记忆：最近动作、图层与参数，支撑「再大一点」「那个图层」 */
export interface AssistantMemory {
  lastAction?: AssistantActionId;
  lastLayerName?: string;
  lastSlots?: AssistantSlots;
  lastOutputLayerNames?: string[];
}

/** 意图层可用的环境上下文（不包含任何执行副作用） */
export interface IntentContext {
  hasLayers: boolean;
  layerNames: string[];
  selectedLayerName?: string;
  memory?: AssistantMemory;
}


export type StepStatus = 'ok' | 'fail' | 'need-confirm';

export interface ActionResult {
  status: StepStatus;
  action: AssistantActionId;
  title: string;
  /** 做了什么 */
  summary: string;
  /** 结果在哪 / 关键数字 */
  detail?: string;
  /** 下一步建议 */
  next?: string;
  error?: string;
  layerIds?: string[];
  /** 本次执行新增的图层（执行层自动采集，供附件与表达层使用） */
  outputs?: Array<{ id: string; name: string }>;
  /** 本次实际使用的槽位（用于多轮参数承接） */
  params?: AssistantSlots;
  guideChapterId?: string;
}

export interface ChatActionButton {
  id: 'confirm' | 'cancel';
  label: string;
}

/** 气泡下方附件行：与正文分离，最多 2 个 */
export type ChatAttachmentType = 'guide' | 'action' | 'result' | 'confirm';

export interface ChatAttachment {
  type: ChatAttachmentType;
  label: string;
  /** guide：指南章节 */
  chapterId?: string;
  /** action/result：关联动作，用于取面板映射 */
  actionId?: AssistantActionId;
  /** result：要定位的结果图层 */
  layerIds?: string[];
  /** result：打开哪个分析面板 */
  panel?: RightPanel;
  /** action/confirm：点击后作为新指令执行 */
  text?: string;
  /** confirm：确认/取消挂起操作 */
  confirmAction?: 'confirm' | 'cancel';
}


/** App 注册的动作执行器；confirmed=true 表示用户已确认覆盖/清空 */
export type AssistantRunner = (
  step: AssistantStep,
  opts?: { confirmed?: boolean },
) => Promise<ActionResult>;

/** 白名单槽位键（LLM 结果校验用） */
export const SLOT_KEYS: Array<keyof AssistantSlots> = [
  'datasetIds',
  'datasetName',
  'basemapId',
  'layerId',
  'layerName',
  'visible',
  'lat',
  'lng',
  'zoom',
  'regionName',
  'demStyle',
  'interval',
  'terrainMode',
  'hydroTools',
  'threshold',
  'classCount',
  'maskKeepCodes',
  'caseSlug',
  'guideChapterId',
  'analysisTool',
  'analysisTab',
  'bufferDistanceMeters',
  'bufferDissolve',
  'overlayOperation',
  'otherLayerId',
  'otherLayerName',
  'cellSizeMeters',
  'idwPower',
  'idwRadiusMeters',
  'idwK',
  'targetEpsg',
  'sourceEpsg',
  'symbolKind',
  'symbolField',
  'symbolClasses',
  'symbolRamp',
  'symbolColor',
  'rasterFactor',
  'hydroTool',
  'statField',
  'chainId',
  'stepId',
  'paramKey',
  'paramValue',
  'portId',
  'nodeTool',
  'nodeId',
  'fromNodeId',
  'fromPort',
  'toNodeId',
  'toPort',
  'edgeId',
  'nodeTitle',
  'playbookId',
];
