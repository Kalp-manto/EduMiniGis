/**
 * 预设任务定义
 * 包含 GIS Editor 教学任务系统的所有预设任务集和子任务
 */

import type { TaskSet, SubTaskDefinition } from '../types/task';

// ============================================================================
// 任务集 1：DEM 数据分析
// ============================================================================

const subtaskDEMBasic: SubTaskDefinition = {
  id: 'subtask-dem-basic',
  name: 'DEM 数据分析',
  description: '学习加载 DEM 数据、生成等高线、查看高程剖面',
  taskSetId: 'taskset-dem',
  type: 'sequential',
  sequentialTasks: [
    {
      order: 1,
      name: '加载示例 DEM 数据',
      triggerAction: 'DEM_LOAD',
      hints: ['点击图层列表顶部的 📊 示例数据按钮', '在弹窗中选择 DEM 示例数据'],
    },
    {
      order: 2,
      name: '打开 DEM 分析工具',
      triggerAction: 'DEM_PANEL_OPEN',
      hints: ['点击工具栏中的 🔧 分析工具按钮', '在弹窗中选择 DEM 分析'],
    },
    {
      order: 3,
      name: '使用"原始生成"生成等高线',
      triggerAction: 'DEM_CONTOUR_GENERATE',
      hints: ['在 DEM 分析面板中找到等高线生成区域', '点击"原始生成"按钮'],
    },
    {
      order: 4,
      name: '查看高程剖面',
      triggerAction: 'DEM_PROFILE_OPEN',
      hints: ['在 DEM 分析面板中找到高程剖面区域', '点击"打开弹窗"查看高程剖面'],
    },
  ],
  freeTasks: [],
  baselineTime: 120,
  associatedFeatures: ['DEM_LOAD', 'DEM_PANEL_OPEN', 'DEM_CONTOUR_GENERATE', 'DEM_PROFILE_OPEN'],
};

const subtaskDEMAdvanced: SubTaskDefinition = {
  id: 'subtask-dem-advanced',
  name: 'DEM 高级操作',
  description: '使用高级设置生成平滑等高线、符号化、剖面分析',
  taskSetId: 'taskset-dem',
  type: 'free',
  sequentialTasks: [],
  freeTasks: [
    {
      name: '启用 DEM 预平滑生成高级等高线',
      triggerAction: 'DEM_CONTOUR_ADVANCED',
      requiredCount: 1,
    },
    {
      name: '对等高线图层应用"绿色慢行"符号样式',
      triggerAction: 'SYMBOL_PRESET_APPLY',
      requiredCount: 1,
    },
    {
      name: '修改采样点数并重新采样剖面',
      triggerAction: 'DEM_PROFILE_RESAMPLE',
      requiredCount: 1,
    },
    {
      name: '自定义剖面线并重新采样',
      triggerAction: 'DEM_PROFILE_CUSTOM',
      requiredCount: 1,
    },
  ],
  baselineTime: 180,
  associatedFeatures: [
    'DEM_CONTOUR_ADVANCED',
    'SYMBOL_PRESET_APPLY',
    'DEM_PROFILE_RESAMPLE',
    'DEM_PROFILE_CUSTOM',
  ],
};

// ============================================================================
// 任务集 2：降水量分析
// ============================================================================

const subtaskPrecipBasic: SubTaskDefinition = {
  id: 'subtask-precip-basic',
  name: '降水量分析',
  description: '学习加载降水数据、查看属性、生成插值栅格、切换配色方案',
  taskSetId: 'taskset-precip',
  type: 'sequential',
  sequentialTasks: [
    {
      order: 1,
      name: '加载降水站点示例数据',
      triggerAction: 'PRECIP_LOAD_DEMO_DATA',
      hints: ['点击图层列表顶部的 📊 示例数据按钮', '在弹窗中选择降水示例数据'],
    },
    {
      order: 2,
      name: '打开属性表查看示例数据',
      triggerAction: 'ATTRIBUTE_PANEL_OPEN',
      hints: ['点击工具栏中的 🔧 分析工具按钮', '在弹窗中选择属性表'],
    },
    {
      order: 3,
      name: '选择降水站点图层',
      triggerAction: 'LAYER_SELECT',
      hints: ['在图层列表中找到降水站点图层', '点击选择该图层'],
    },
    {
      order: 4,
      name: '生成降水插值栅格',
      triggerAction: 'PRECIP_INTERPOLATE',
      hints: ['点击工具栏中的 🔧 分析工具按钮', '在弹窗中选择降水分析', '点击"生成降水插值栅格"按钮'],
    },
    {
      order: 5,
      name: '更换配色方案并重新生成',
      triggerAction: 'PRECIP_COLOR_SCHEME_CHANGE',
      hints: ['在降水分析面板中查看配色方案列表', '选择一个不同的配色方案', '再次点击"生成降水插值栅格"'],
    },
  ],
  freeTasks: [],
  baselineTime: 150,
  associatedFeatures: [
    'PRECIP_LOAD_DEMO_DATA',
    'ATTRIBUTE_PANEL_OPEN',
    'LAYER_SELECT',
    'PRECIP_INTERPOLATE',
    'PRECIP_COLOR_SCHEME_CHANGE',
  ],
};

// ============================================================================
// 任务集 3：水文分析
// ============================================================================

const subtaskHydroBasic: SubTaskDefinition = {
  id: 'subtask-hydro-basic',
  name: '水文分析',
  description: '完成 D8 水文分析全流程：填洼 → 流向 → 流量 → 河网 → 集水区 → 矢量化',
  taskSetId: 'taskset-hydro',
  type: 'sequential',
  sequentialTasks: [
    {
      order: 1,
      name: '加载 DEM 数据',
      triggerAction: 'DEM_LOAD',
      hints: ['点击图层列表顶部的 📊 示例数据按钮', '在弹窗中选择 DEM 示例数据（或通过"+"加载本地 DEM 文件）'],
    },
    {
      order: 2,
      name: '打开水文分析工具集',
      triggerAction: 'HYDRO_PANEL_OPEN',
      hints: ['点击工具栏中的 🔧 分析工具按钮', '在弹窗中选择"水文分析"'],
    },
    {
      order: 3,
      name: '执行填洼分析',
      triggerAction: 'HYDRO_FILL_SINKS',
      hints: ['在水文分析面板中选择 DEM 图层', '点击"填洼"工具卡片打开面板', '点击"运行填洼"按钮'],
    },
    {
      order: 4,
      name: '计算 D8 流向',
      triggerAction: 'HYDRO_FLOW_DIRECTION',
      hints: ['在水文分析面板点击"流向"工具卡片', '点击"运行流向"按钮'],
    },
    {
      order: 5,
      name: '计算汇流累积量',
      triggerAction: 'HYDRO_FLOW_ACCUMULATION',
      hints: ['在水文分析面板点击"流量"工具卡片', '点击"运行流量"按钮'],
    },
    {
      order: 6,
      name: '提取河网',
      triggerAction: 'HYDRO_STREAM_EXTRACT',
      hints: ['在水文分析面板点击"河网提取"工具卡片', '设置（或推荐）汇流累积阈值', '点击"运行河网提取"按钮'],
    },
    {
      order: 7,
      name: '提取集水区',
      triggerAction: 'HYDRO_WATERSHED_EXTRACT',
      hints: ['在水文分析面板点击"集水区"工具卡片', '选择"自动盆域划分"或指定出水口', '点击"运行集水区"按钮'],
    },
    {
      order: 8,
      name: '栅格河网矢量化',
      triggerAction: 'HYDRO_STREAM_TO_FEATURE',
      hints: ['在水文分析面板点击"河网矢量化"工具卡片', '可选设置简化容差', '点击"运行矢量化"按钮生成矢量河网图层'],
    },
  ],
  freeTasks: [
    {
      name: '调整河网阈值重新提取更密/更疏的河网',
      triggerAction: 'HYDRO_STREAM_EXTRACT',
      requiredCount: 2,
    },
    {
      name: '使用地图点选功能指定出水口提取集水区',
      triggerAction: 'HYDRO_WATERSHED_EXTRACT',
      requiredCount: 1,
    },
  ],
  baselineTime: 300,
  associatedFeatures: [
    'HYDRO_PANEL_OPEN',
    'HYDRO_FILL_SINKS',
    'HYDRO_FLOW_DIRECTION',
    'HYDRO_FLOW_ACCUMULATION',
    'HYDRO_STREAM_EXTRACT',
    'HYDRO_WATERSHED_EXTRACT',
    'HYDRO_STREAM_TO_FEATURE',
  ],
};

// ============================================================================
// 导出
// ============================================================================

/**
 * 所有预设任务集
 */
export const presetTaskSets: TaskSet[] = [
  {
    id: 'taskset-dem',
    name: 'DEM 数据分析',
    type: 'sequential',
    subTasks: [subtaskDEMBasic, subtaskDEMAdvanced],
  },
  {
    id: 'taskset-precip',
    name: '降水量分析',
    type: 'sequential',
    subTasks: [subtaskPrecipBasic],
  },
  {
    id: 'taskset-hydro',
    name: '水文分析',
    type: 'sequential',
    subTasks: [subtaskHydroBasic],
  },
];

/**
 * 根据 ID 查找子任务定义
 */
export function getSubTaskDefinition(id: string): SubTaskDefinition | undefined {
  for (const taskSet of presetTaskSets) {
    const found = taskSet.subTasks.find(st => st.id === id);
    if (found) return found;
  }
  return undefined;
}

/**
 * 获取所有子任务定义（扁平列表）
 */
export function getAllSubTaskDefinitions(): SubTaskDefinition[] {
  return presetTaskSets.flatMap(ts => ts.subTasks);
}

export function getAllTaskSets(): TaskSet[] {
  return presetTaskSets;
}
