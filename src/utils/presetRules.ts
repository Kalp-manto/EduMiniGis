/**
 * 预设规则集
 * 基于 GIS 教学场景设计的诊断规则
 */

import type { DiagnosisRule } from '../types/ruleEngine';

/**
 * 预设规则集合
 */
export const presetRules: DiagnosisRule[] = [
  // ==================== 地图操作相关规则 ====================
  
  /**
   * R001: 地图探索活跃度
   * 当用户频繁点击地图时，表明积极的空间探索行为
   */
  {
    ruleId: 'R001',
    name: '地图探索活跃',
    description: '用户积极点击地图探索空间，体现良好的空间探索意识',
    priority: 5,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地图阅读',
    knowledgePoint: '空间探索',
    difficultyLevel: 'easy',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'MAP_CLICK_EXPLORE',
        operator: 'exists',
      },
      min: 3,
      withinTime: 60000, // 1分钟内点击3次
    },
    output: {
      scoreDelta: 2,
      dimensionScores: { '地理实践力': 2 },
      tags: ['积极探索', '空间感知'],
      feedbackTemplates: [
        '你正在积极探索地图空间，这是培养空间思维的好方法。',
        '通过多次点击探索不同区域，有助于建立空间认知。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R002: 地图缩放操作
   * 用户通过缩放理解比例尺概念
   */
  {
    ruleId: 'R002',
    name: '比例尺操作实践',
    description: '用户进行地图缩放操作，实践比例尺概念',
    priority: 5,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地图阅读',
    knowledgePoint: '比例尺应用',
    difficultyLevel: 'medium',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'MAP_ZOOM',
        operator: 'exists',
      },
      min: 2,
      withinTime: 120000,
    },
    output: {
      scoreDelta: 3,
      dimensionScores: { '地理实践力': 3 },
      tags: ['比例尺理解', '尺度变换'],
      feedbackTemplates: [
        '缩放操作帮助你理解不同尺度下的地理信息表达。',
        '通过调整比例尺，可以观察不同空间范围的地理特征。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 60000 },
  },

  // ==================== 图层管理相关规则 ====================

  /**
   * R003: 图层管理意识
   * 用户主动添加图层，表明对GIS数据组织的理解
   */
  {
    ruleId: 'R003',
    name: '图层添加操作',
    description: '用户主动添加图层，体现数据组织意识',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '图层概念',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'LAYER_ADD',
      operator: 'exists',
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['数据组织', '图层管理'],
      feedbackTemplates: [
        '添加图层是组织地理数据的重要方式，你正在建立数据分层思维。',
        '合理组织图层有助于多要素的对比分析。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 10000 },
  },

  /**
   * R004: 图层可见性控制
   * 用户切换图层可见性，理解图层叠加原理
   */
  {
    ruleId: 'R004',
    name: '图层可见性控制',
    description: '用户控制图层显示，理解图层叠加与信息筛选',
    priority: 5,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '图层叠加',
    difficultyLevel: 'easy',
    condition: {
      type: 'event',
      eventType: 'LAYER_TOGGLE_VISIBILITY',
      operator: 'exists',
    },
    output: {
      scoreDelta: 2,
      dimensionScores: { '综合思维': 2 },
      tags: ['信息筛选', '图层控制'],
      feedbackTemplates: [
        '通过控制图层显示，可以聚焦于关键信息进行分析。',
        '图层可见性控制是GIS数据分析的基本技能。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 5000 },
  },

  // ==================== 空间分析相关规则 ====================

  /**
   * R005: 缓冲区分析操作
   * 用户进行缓冲区分析，掌握核心GIS分析方法
   */
  {
    ruleId: 'R005',
    name: '缓冲区分析实践',
    description: '用户进行缓冲区分析，应用空间邻近性概念',
    priority: 8,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: '缓冲区分析',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'ANALYSIS_BUFFER',
      operator: 'exists',
    },
    output: {
      scoreDelta: 8,
      dimensionScores: { '综合思维': 8 },
      tags: ['空间分析', '邻近性分析', '核心技能'],
      feedbackTemplates: [
        '缓冲区分析是GIS中最经典的空间分析方法之一，用于分析要素的影响范围。',
        '你已掌握缓冲区分析，可以应用于选址、服务范围等实际问题。',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R006: 多次缓冲区分析（不同距离）
   * 表明用户理解缓冲距离的影响
   */
  {
    ruleId: 'R006',
    name: '缓冲距离对比实验',
    description: '用户尝试不同缓冲距离，深入理解距离参数的影响',
    priority: 9,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: '缓冲区参数',
    difficultyLevel: 'hard',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'ANALYSIS_BUFFER',
        operator: 'exists',
      },
      min: 3,
      withinTime: 300000, // 5分钟内进行3次缓冲区分析
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '综合思维': 5 },
      tags: ['参数敏感性', '实验思维', '深入探索'],
      feedbackTemplates: [
        '通过对比不同缓冲距离的结果，你正在培养空间分析的参数敏感性。',
        '实验不同参数是深入理解GIS分析方法的有效途径。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { maxTriggers: 5, cooldown: 60000 },
  },

  /**
   * R007: 面积计算
   * 用户使用面积计算工具
   */
  {
    ruleId: 'R007',
    name: '面积量算实践',
    description: '用户计算面积，应用空间度量概念',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '面积计算',
    difficultyLevel: 'easy',
    condition: {
      type: 'event',
      eventType: 'ANALYSIS_AREA',
      operator: 'exists',
    },
    output: {
      scoreDelta: 3,
      dimensionScores: { '地理实践力': 3 },
      tags: ['空间度量', '定量分析'],
      feedbackTemplates: [
        '面积量算是地理调查中的基本技能，你正在掌握定量分析方法。',
        '精确的面积计算是GIS分析的基础能力。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 10000 },
  },

  // ==================== 数据操作相关规则 ====================

  /**
   * R008: 数据导入操作
   * 用户导入外部数据，体现数据处理能力
   */
  {
    ruleId: 'R008',
    name: '数据导入操作',
    description: '用户导入外部地理数据，应用数据处理技能',
    priority: 7,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '数据获取与处理',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'DATA_IMPORT',
      operator: 'exists',
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '地理实践力': 5 },
      tags: ['数据处理', '数据集成'],
      feedbackTemplates: [
        '导入外部数据是GIS工作流程的重要环节。',
        '能够处理多种数据格式是GIS实践的关键能力。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R009: 要素绘制
   * 用户主动绘制地理要素
   */
  {
    ruleId: 'R009',
    name: '要素绘制实践',
    description: '用户绘制地理要素，实践数字化表达',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '数据采集',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'DRAW_COMPLETE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '地理实践力': 4 },
      tags: ['数据采集', '数字化'],
      feedbackTemplates: [
        '绘制地理要素是GIS数据采集的基本方式。',
        '你正在将空间信息数字化表达，这是GIS的核心操作。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 10000 },
  },

  /**
   * R010: 要素编辑
   * 用户编辑已有要素
   */
  {
    ruleId: 'R010',
    name: '要素编辑实践',
    description: '用户编辑地理要素，体现数据维护能力',
    priority: 5,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '数据编辑',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'EDIT_COMPLETE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 3,
      dimensionScores: { '地理实践力': 3 },
      tags: ['数据维护', '精确编辑'],
      feedbackTemplates: [
        '编辑要素是保持地理数据现势性的重要操作。',
        '精确的编辑能力是GIS数据质量保障的基础。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 10000 },
  },

  // ==================== 综合能力评估规则 ====================

  /**
   * R011: 工具使用多样性
   * 用户使用多种不同的工具
   */
  {
    ruleId: 'R011',
    name: '工具使用多样性',
    description: '用户尝试使用多种工具，展现综合操作能力',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '工具综合应用',
    difficultyLevel: 'medium',
    condition: {
      type: 'aggregate',
      function: 'count',
      fieldPath: 'action',
      operator: 'greaterOrEqual',
      value: 5,
      withinTime: 600000, // 10分钟内使用5种以上不同工具
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '综合思维': 6 },
      tags: ['综合应用', '工具熟练'],
      feedbackTemplates: [
        '你正在熟练使用多种GIS工具，综合操作能力不断提升。',
        '多种工具的综合应用是解决复杂地理问题的基础。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { maxTriggers: 3, cooldown: 120000 },
  },

  /**
   * R012: 错误操作后的修正（体现学习态度）
   * 用户删除后重新创建要素
   */
  {
    ruleId: 'R012',
    name: '试错学习行为',
    description: '用户在删除要素后重新创建，体现积极的学习态度',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: '问题解决',
    difficultyLevel: 'medium',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'FEATURE_DELETE', operator: 'exists' },
        { type: 'event', eventType: 'DRAW_COMPLETE', operator: 'exists' },
      ],
      timeWindow: 120000,
      orderMatters: true,
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['问题解决', '主动学习', '试错精神'],
      feedbackTemplates: [
        '通过试错来学习和改进是科学探索的重要方法。',
        '勇于尝试并修正错误，体现了良好的学习态度。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { maxTriggers: 10, cooldown: 30000 },
  },

  // ==================== 区域认知相关规则 ====================

  /**
   * R013: 图层定位操作
   * 用户使用定位功能，理解空间位置关系
   */
  {
    ruleId: 'R013',
    name: '空间定位实践',
    description: '用户对图层进行定位操作，理解空间位置',
    priority: 5,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '空间格局',
    knowledgePoint: '空间定位',
    difficultyLevel: 'easy',
    condition: {
      type: 'event',
      eventType: 'LAYER_ZOOM_TO',
      operator: 'exists',
    },
    output: {
      scoreDelta: 2,
      dimensionScores: { '区域认知': 2 },
      tags: ['空间定位', '位置感知'],
      feedbackTemplates: [
        '快速定位图层有助于建立空间位置认知。',
        '了解要素的空间位置是区域分析的基础。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 5000 },
  },

  /**
   * R014: 项目管理操作
   * 用户创建/切换项目，理解项目组织
   */
  {
    ruleId: 'R014',
    name: '项目管理能力',
    description: '用户进行项目管理操作，体现工作组织能力',
    priority: 4,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '区域特征',
    knowledgePoint: '项目组织',
    difficultyLevel: 'easy',
    condition: {
      type: 'or',
      conditions: [
        { type: 'event', eventType: 'PROJECT_CREATE', operator: 'exists' },
        { type: 'event', eventType: 'PROJECT_SWITCH', operator: 'exists' },
      ],
    },
    output: {
      scoreDelta: 2,
      dimensionScores: { '区域认知': 2 },
      tags: ['工作组织', '项目思维'],
      feedbackTemplates: [
        '良好的项目组织习惯有助于复杂任务的管理。',
        '多项目管理是实际GIS工作中的常见需求。',
      ],
      metadata: { confidence: 0.75 },
    },
    execution: { cooldown: 10000 },
  },

  /**
   * R015: 符号系统使用
   * 用户自定义符号，理解地图可视化
   */
  {
    ruleId: 'R015',
    name: '地图可视化定制',
    description: '用户使用符号系统定制地图表现，理解地图可视化原理',
    priority: 7,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '区域特征',
    knowledgePoint: '地图符号化',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'SYMBOL_CHANGE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '区域认知': 5 },
      tags: ['地图设计', '可视化', '专业表达'],
      feedbackTemplates: [
        '自定义符号是地图设计的重要技能，你正在学习专业表达方式。',
        '合理的符号设计能更清晰地传达地理信息。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 15000 },
  },

  // ==================== DEM 分析相关规则 ====================

  /**
   * R016: DEM 数据加载
   * 用户加载 DEM 数据，开始地形分析
   */
  {
    ruleId: 'R016',
    name: 'DEM 数据探索入门',
    description: '用户加载并开始探索 DEM 数据，体现地形分析学习意识',
    priority: 8,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: 'DEM 数据探索',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'DEM_LOAD',
      operator: 'exists',
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '地理实践力': 6 },
      tags: ['DEM 分析', '地形研究', '数据探索'],
      feedbackTemplates: [
        'DEM 数据是研究地形地貌的核心数据源，你正在开始学习地形分析。',
        '数字高程模型是 GIS 地形分析的基础，继续探索更多 DEM 的强大功能。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R017: 等高线生成
   * 用户使用等高线生成功能
   */
  {
    ruleId: 'R017',
    name: '等高线分析实践',
    description: '用户从 DEM 生成等高线，理解等高线原理',
    priority: 9,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: '等高线生成',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'DEM_CONTOUR_GENERATE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 8,
      dimensionScores: { '综合思维': 8 },
      tags: ['等高线分析', '地形表达', '核心技能'],
      feedbackTemplates: [
        '等高线是表达地形起伏的经典方法，你正在掌握地形可视化技能。',
        '从 DEM 生成等高线是地形分析的重要技能，继续尝试不同的等高距。',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R018: 坡度分析
   * 用户进行坡度计算
   */
  {
    ruleId: 'R018',
    name: '坡度分析实践',
    description: '用户查看坡度分析图，理解地形陡缓',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: '坡度分析',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'DEM_SLOPE_CALCULATE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '综合思维': 5 },
      tags: ['坡度分析', '地形因子', '定量分析'],
      feedbackTemplates: [
        '坡度分析能帮助理解地形的陡缓程度，是地形分析的基本要素。',
        '通过坡度图可以快速识别陡峭区域和平缓区域。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 20000 },
  },

  /**
   * R019: 坡向分析
   * 用户进行坡向计算
   */
  {
    ruleId: 'R019',
    name: '坡向分析实践',
    description: '用户查看坡向分析图，理解坡向分布',
    priority: 7,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '空间格局',
    knowledgePoint: '坡向分析',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'DEM_ASPECT_CALCULATE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '区域认知': 5 },
      tags: ['坡向分析', '光照分析', '生态因子'],
      feedbackTemplates: [
        '坡向分析能帮助理解光照、温度等生态因子的空间分布。',
        '不同坡向的地理环境特征差异显著。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 20000 },
  },

  /**
   * R020: 剖面分析
   * 用户生成地形剖面
   */
  {
    ruleId: 'R020',
    name: '剖面分析实践',
    description: '用户生成地形剖面图，理解地形剖面',
    priority: 8,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '剖面分析',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'DEM_PROFILE_GENERATE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 7,
      dimensionScores: { '地理实践力': 7 },
      tags: ['剖面分析', '地形研究', '深入探索'],
      feedbackTemplates: [
        '地形剖面是研究地形变化的重要方法，可以直观地看到高程变化。',
        '通过剖面分析能帮助你深入理解地形的垂直变化特征。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R021: DEM 可视化样式探索
   * 用户尝试多种 DEM 可视化样式
   */
  {
    ruleId: 'R021',
    name: 'DEM 可视化探索',
    description: '用户尝试多种 DEM 可视化方式，深入理解地形表达',
    priority: 7,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '空间格局',
    knowledgePoint: '地形可视化',
    difficultyLevel: 'medium',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'DEM_STYLE_CHANGE',
        operator: 'exists',
      },
      min: 3,
      withinTime: 180000, // 3分钟内
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '区域认知': 4 },
      tags: ['可视化探索', '多视角分析'],
      feedbackTemplates: [
        '通过探索不同的可视化方式，可以从多个角度理解地形特征。',
        '不同的 DEM 渲染方式能突出不同的地形特征。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { maxTriggers: 3, cooldown: 60000 },
  },

  /**
   * R022: DEM 综合分析能力
   * 用户使用多种 DEM 分析工具
   */
  {
    ruleId: 'R022',
    name: 'DEM 综合分析能力',
    description: '用户综合使用多种 DEM 分析工具，展现地形分析综合能力',
    priority: 10,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间综合',
    knowledgePoint: 'DEM 综合应用',
    difficultyLevel: 'hard',
    condition: {
      type: 'aggregate',
      function: 'count',
      fieldPath: 'action',
      operator: 'greaterOrEqual',
      value: 4,
      withinTime: 600000, // 10分钟内使用4种以上DEM分析工具
    },
    output: {
      scoreDelta: 10,
      dimensionScores: { '综合思维': 10 },
      tags: ['综合应用', 'DEM 专家', '地形分析'],
      feedbackTemplates: [
        '你正在综合运用多种 DEM 分析工具，地形分析能力不断提升！',
        'DEM 是地理信息系统中非常强大的工具，继续探索它的无限可能！',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { maxTriggers: 2, cooldown: 120000 },
  },

  // ==================== 底图切换相关规则 ====================

  /**
   * R023: 底图切换探索
   * 用户尝试多种底图，理解不同地图表现方式
   */
  {
    ruleId: 'R023',
    name: '底图切换探索',
    description: '用户切换多种在线底图，理解不同地图表现方式的适用场景',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地图阅读',
    knowledgePoint: '底图选择',
    difficultyLevel: 'easy',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'BASEMAP_SWITCH',
        operator: 'exists',
      },
      min: 3,
      withinTime: 300000, // 5分钟内切换3次
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '地理实践力': 4 },
      tags: ['底图探索', '地图表现', '对比分析'],
      feedbackTemplates: [
        '通过切换不同底图，可以从多个角度观察和理解地理空间信息。',
        '不同底图适用于不同场景，你正在培养地图选择的专业判断力。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { maxTriggers: 5, cooldown: 60000 },
  },

  // ==================== 子图层管理相关规则 ====================

  /**
   * R024: 子图层管理
   * 用户创建和管理命名子图层，理解精细化数据组织
   */
  {
    ruleId: 'R024',
    name: '子图层精细化管理',
    description: '用户创建命名子图层管理要素，体现精细化的数据组织能力',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '子图层组织',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'SUBLAYER_CREATE',
      operator: 'exists',
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '综合思维': 5 },
      tags: ['数据组织', '精细管理', '图层分层'],
      feedbackTemplates: [
        '命名子图层是精细化管理地理要素的专业方法，你正在建立数据分层思维。',
        '通过子图层组织要素，可以更灵活地控制不同类型数据的显示与编辑。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  // ==================== 布局视图相关规则 ====================

  /**
   * R025: 布局制图实践
   * 用户进入布局视图制作地图
   */
  {
    ruleId: 'R025',
    name: '布局制图实践',
    description: '用户进入布局视图进行地图制图，理解地图输出与制图规范',
    priority: 8,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '地图制图',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'LAYOUT_OPEN',
      operator: 'exists',
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '地理实践力': 6 },
      tags: ['地图制图', '输出设计', '专业表达'],
      feedbackTemplates: [
        '布局视图是制作正式地图产品的关键步骤，你正在学习专业制图流程。',
        '地图制图需要综合考虑指北针、比例尺、图例等元素，是GIS专业能力的体现。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R026: 地图导出
   * 用户导出布局视图成果
   */
  {
    ruleId: 'R026',
    name: '地图成果导出',
    description: '用户导出地图布局成果，完成从分析到输出的完整工作流',
    priority: 9,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '地图输出',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'LAYOUT_EXPORT',
      operator: 'exists',
    },
    output: {
      scoreDelta: 8,
      dimensionScores: { '地理实践力': 8 },
      tags: ['地图输出', '成果展示', '完整流程'],
      feedbackTemplates: [
        '成功导出地图成果，你已完成了从数据加载到地图输出的完整GIS工作流。',
        '地图导出是GIS项目的最终成果展示，体现了专业的制图能力。',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { cooldown: 30000 },
  },

  // ==================== 属性表操作相关规则 ====================

  /**
   * R027: 属性表操作
   * 用户使用属性表查看和编辑数据
   */
  {
    ruleId: 'R027',
    name: '属性表数据管理',
    description: '用户使用属性表查看、编辑、筛选要素属性，掌握数据管理能力',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '属性数据管理',
    difficultyLevel: 'medium',
    condition: {
      type: 'or',
      conditions: [
        { type: 'event', eventType: 'ATTRIBUTE_EDIT', operator: 'exists' },
        { type: 'event', eventType: 'ATTRIBUTE_FILTER', operator: 'exists' },
        { type: 'event', eventType: 'ATTRIBUTE_SORT', operator: 'exists' },
      ],
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['属性管理', '数据编辑', '信息筛选'],
      feedbackTemplates: [
        '属性表是管理地理要素属性信息的核心工具，你正在掌握数据管理技能。',
        '通过编辑、筛选和排序属性数据，可以深入分析地理要素的特征。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 15000 },
  },

  // ==================== 任务系统相关规则 ====================

  /**
   * R028: 教学任务参与
   * 用户开始并完成教学任务
   */
  {
    ruleId: 'R028',
    name: '教学任务参与',
    description: '用户主动参与教学任务，体现系统化学习的积极性',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '时空综合',
    knowledgePoint: '系统学习',
    difficultyLevel: 'medium',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'TASK_START', operator: 'exists' },
        { type: 'event', eventType: 'TASK_STEP_COMPLETE', operator: 'exists' },
      ],
      timeWindow: 600000, // 10分钟内
      orderMatters: true,
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '综合思维': 6 },
      tags: ['系统学习', '任务驱动', '积极学习'],
      feedbackTemplates: [
        '通过完成教学任务，你可以系统地掌握GIS操作技能和分析方法。',
        '任务驱动的学习方式能帮助你循序渐进地提升GIS能力。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { maxTriggers: 10, cooldown: 60000 },
  },

  // ==================== 水文分析相关规则 ====================

  /**
   * R029: 填洼
   */
  {
    ruleId: 'R029',
    name: '水文预处理·填洼',
    description: '用户完成 DEM 填洼，消除虚假洼地，是水文分析的第一步',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·填洼',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'HYDRO_FILL_SINKS', operator: 'exists' },
    output: {
      scoreDelta: 5,
      dimensionScores: { '地理实践力': 5 },
      tags: ['水文分析', '填洼', 'DEM处理'],
      feedbackTemplates: [
        '填洼是水文分析的前置步骤，它消除了地形中的虚假洼地，保证水流下游可达。',
        '理解 Priority-Flood 填洼算法有助于掌握水文分析的正确顺序。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R030: 流向
   */
  {
    ruleId: 'R030',
    name: '水文分析·流向计算',
    description: '用户计算 D8 水流方向，理解地表水的汇流路径',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·流向',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'HYDRO_FLOW_DIRECTION', operator: 'exists' },
    output: {
      scoreDelta: 5,
      dimensionScores: { '地理实践力': 5 },
      tags: ['水文分析', '流向', 'D8'],
      feedbackTemplates: [
        'D8 流向为每个像元指定最陡下坡方向，是汇流累计与河网提取的基础。',
        '流向是理解地表径流如何汇聚成河系的关键。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R031: 汇流累计
   */
  {
    ruleId: 'R031',
    name: '水文分析·汇流累计',
    description: '用户计算汇流累计量，反映上游汇水能力',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·汇流累计',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'HYDRO_FLOW_ACCUMULATION', operator: 'exists' },
    output: {
      scoreDelta: 5,
      dimensionScores: { '地理实践力': 5 },
      tags: ['水文分析', '汇流累计', '径流'],
      feedbackTemplates: [
        '汇流累计量反映上游汇水能力，数值越大代表越靠近河道主流水系。',
        '汇流累计是设定河网阈值、提取河网的重要依据。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R032: 河网提取
   */
  {
    ruleId: 'R032',
    name: '水文分析·河网提取',
    description: '用户基于汇流阈值提取河网，掌握阈值与河网密度的关系',
    priority: 7,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·河网提取',
    difficultyLevel: 'hard',
    condition: { type: 'event', eventType: 'HYDRO_STREAM_EXTRACT', operator: 'exists' },
    output: {
      scoreDelta: 6,
      dimensionScores: { '地理实践力': 6 },
      tags: ['水文分析', '河网提取', '阈值'],
      feedbackTemplates: [
        '河网提取通过汇流阈值二值化河道，阈值越小河网越密。',
        '掌握阈值调节能力是进行水文专题分析的重要技巧。',
      ],
      metadata: { confidence: 0.92 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R033: 集水区划分
   */
  {
    ruleId: 'R033',
    name: '水文分析·集水区划分',
    description: '用户划分集水区或盆域，理解流域分界与汇水范围',
    priority: 7,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '区域特征',
    knowledgePoint: '水文分析·集水区',
    difficultyLevel: 'hard',
    condition: { type: 'event', eventType: 'HYDRO_WATERSHED_EXTRACT', operator: 'exists' },
    output: {
      scoreDelta: 6,
      dimensionScores: { '区域认知': 6 },
      tags: ['水文分析', '集水区', '流域'],
      feedbackTemplates: [
        '集水区划分能界定每个出水口上游的汇水范围，是流域分析的核心。',
        '通过划分集水区可以识别分水岭与子流域的空间格局。',
      ],
      metadata: { confidence: 0.92 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R034: 河网矢量化
   */
  {
    ruleId: 'R034',
    name: '水文分析·河网矢量化',
    description: '用户将栅格河网转为矢量线要素，掌握栅格到矢量的数据转换',
    priority: 8,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '水文分析·矢量化',
    difficultyLevel: 'hard',
    condition: { type: 'event', eventType: 'HYDRO_STREAM_TO_FEATURE', operator: 'exists' },
    output: {
      scoreDelta: 7,
      dimensionScores: { '综合思维': 7 },
      tags: ['水文分析', '矢量化', '栅格矢量转换'],
      feedbackTemplates: [
        '栅格河网矢量化将像元网格转换为结构化的线要素，是空间分析的重要能力。',
        '矢量化的河网更便于叠加分析与制图表达。',
      ],
      metadata: { confidence: 0.93 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R035: 完整水文工具链
   */
  {
    ruleId: 'R035',
    name: '完整水文分析流程',
    description: '按填洼→流向→汇流→河网→集水区 顺序完成全套水文分析',
    priority: 9,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·完整流程',
    difficultyLevel: 'hard',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'HYDRO_STREAM_TO_FEATURE', operator: 'exists' },
        { type: 'event', eventType: 'HYDRO_WATERSHED_EXTRACT', operator: 'exists' },
        { type: 'event', eventType: 'HYDRO_STREAM_EXTRACT', operator: 'exists' },
      ],
      timeWindow: 900000,
      orderMatters: false,
      allowGaps: true,
      minMatches: 3,
    },
    output: {
      scoreDelta: 12,
      dimensionScores: { '地理实践力': 12 },
      tags: ['水文分析', '完整流程', '系统工程'],
      feedbackTemplates: [
        '你独立完成了从填洼到成图的水文分析全流程，展现了系统的分析能力。',
        '完整跑通水文工具链，是掌握 DEM 水文分析套件的最佳体现。',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { cooldown: 60000 },
  },

  /**
   * R036: 主动调参
   */
  {
    ruleId: 'R036',
    name: '水文参数探究',
    description: '用户主动调节河网阈值/简化容差等参数，体现对水文机理的探究',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '水文分析·参数探究',
    difficultyLevel: 'hard',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'HYDRO_PARAM_CHANGE', operator: 'exists' },
        { type: 'event', eventType: 'HYDRO_PARAM_CHANGE', operator: 'exists' },
      ],
      timeWindow: 600000,
      orderMatters: false,
      allowGaps: true,
      minMatches: 2,
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '综合思维': 5 },
      tags: ['参数探究', '阈值', '机理理解'],
      feedbackTemplates: [
        '你主动调整了分析参数，说明你能思考阈值与河网密度的量化关系，表现出了探究精神。',
        '参数调节体现了对水文过程机理的理解，是进阶的分析能力。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R037: 出水口定位
   */
  {
    ruleId: 'R037',
    name: '出水口定位分析',
    description: '用户指定出水口进行集水区分析，掌握流域出口的作用',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '区域综合',
    knowledgePoint: '水文分析·出水口',
    difficultyLevel: 'hard',
    condition: { type: 'event', eventType: 'HYDRO_OUTLET_MODE', operator: 'exists' },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['出水口', '流域定位', '精准分析'],
      feedbackTemplates: [
        '指定出水口进行集水区分析，能精准界定特定位置的汇水范围。',
        '理解出水口对集水区边界的影响，是流域精细化分析的关键。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 30000 },
  },

  /**
   * R038: 级联自动补齐
   */
  {
    ruleId: 'R038',
    name: '利用自动化级联',
    description: '用户直接运行下游工具，系统自动补齐前置步骤，体现对工具链的熟悉',
    priority: 5,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '水文分析·级联',
    difficultyLevel: 'easy',
    condition: { type: 'event', eventType: 'HYDRO_CASCADE', operator: 'exists' },
    output: {
      scoreDelta: 4,
      dimensionScores: { '地理实践力': 4 },
      tags: ['水文分析', '自动级联', '高效操作'],
      feedbackTemplates: [
        '你利用了系统自动补齐前置步骤的能力，提升了分析效率。',
        '理解工具间的数据依赖关系是高效使用水文工具集的体现。',
      ],
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 30000 },
  },

  // ==================== 布局制图相关规则 ====================

  /**
   * R039: 指北针
   */
  {
    ruleId: 'R039',
    name: '地图添加指北针',
    description: '用户在布局中添加并配置指北针，规范地图方向表达',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '地图制图·指北针',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'LAYOUT_NORTH_ARROW_CHANGE', operator: 'exists' },
    output: {
      scoreDelta: 4,
      dimensionScores: { '地理实践力': 4 },
      tags: ['地图制图', '指北针', '方向表达'],
      feedbackTemplates: [
        '指北针是地图方向性的重要符号，添加并放置指北针体现了规范的制图意识。',
        '合理的指北针样式与位置能提升地图的专业表达。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R040: 比例尺
   */
  {
    ruleId: 'R040',
    name: '地图添加比例尺',
    description: '用户在布局中添加并配置比例尺，体现地图比例尺规范',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '空间格局',
    knowledgePoint: '地图制图·比例尺',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'LAYOUT_SCALE_BAR_CHANGE', operator: 'exists' },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['地图制图', '比例尺', '尺度表达'],
      feedbackTemplates: [
        '比例尺反映了地图的缩放尺度，是量算与空间认知的基础。',
        '正确配置比例尺体现了对地图尺度表达的理解。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R041: 图例
   */
  {
    ruleId: 'R041',
    name: '地图配置图例',
    description: '用户在布局中配置图例并勾选参与图层，完善地图内容表达',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '地图制图·图例',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'LAYOUT_LEGEND_TOGGLE', operator: 'exists' },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['地图制图', '图例', '符号表达'],
      feedbackTemplates: [
        '图例是地图内容与符号的说明，配置图例能提升地图的可读性。',
        '合理组织图例图层体现了对地图信息表达的重视。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R042: 经纬网
   */
  {
    ruleId: 'R042',
    name: '地图添加经纬网',
    description: '用户在布局中开启并配置经纬网，辅助空间定位',
    priority: 6,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '空间定位',
    knowledgePoint: '地图制图·经纬网',
    difficultyLevel: 'medium',
    condition: { type: 'event', eventType: 'LAYOUT_GRATICULE_CHANGE', operator: 'exists' },
    output: {
      scoreDelta: 5,
      dimensionScores: { '区域认知': 5 },
      tags: ['地图制图', '经纬网', '空间定位'],
      feedbackTemplates: [
        '经纬网提供了精确的地理坐标参照，有助于空间定位与量算。',
        '配置经纬网与标注体现了对地理坐标准确性的把控。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 15000 },
  },

  /**
   * R043: 成图要素完整度
   */
  {
    ruleId: 'R043',
    name: '完整制图要素配置',
    description: '用户在同一布局中配置指北针、比例尺、图例、经纬网，构成完整制图规范',
    priority: 9,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '地图制图·完整度',
    difficultyLevel: 'hard',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'LAYOUT_NORTH_ARROW_CHANGE', operator: 'exists' },
        { type: 'event', eventType: 'LAYOUT_SCALE_BAR_CHANGE', operator: 'exists' },
        { type: 'event', eventType: 'LAYOUT_LEGEND_TOGGLE', operator: 'exists' },
        { type: 'event', eventType: 'LAYOUT_GRATICULE_CHANGE', operator: 'exists' },
      ],
      timeWindow: 1800000,
      orderMatters: false,
      allowGaps: true,
      minMatches: 4,
    },
    output: {
      scoreDelta: 10,
      dimensionScores: { '地理实践力': 10 },
      tags: ['地图制图', '完整要素', '专业表达'],
      feedbackTemplates: [
        '你在一幅地图中完整配置了指北针、比例尺、图例与经纬网，具备专业制图的能力。',
        '完整的地图要素配置是专业地图成果的标志。',
      ],
      metadata: { confidence: 0.95 },
    },
    execution: { cooldown: 60000 },
  },

  // ==================== 常规层（L1）：功能深度与联动 ====================
  // 口径：只看「同一功能做得多深 / 是否联动」，不看「功能种类多少」。
  // 种类广度由 featureDepth.ts 单独出标签，不进主分，也不在这里给分。

  /**
   * R-REG-001: 单功能重复成功（深度 1→熟练）
   * 同一功能成功 3 次以上，说明不是「点一下就走」
   */
  {
    ruleId: 'R-REG-001',
    name: '功能重复成功（熟练度）',
    description: '同一功能成功执行 3 次以上，体现操作熟练而非浅尝',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '功能熟练度',
    difficultyLevel: 'medium',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'L1_FEATURE_RUN',
        propertyPath: 'parameters.outcome',
        operator: 'equals',
        value: 'success',
      },
      min: 3,
      withinTime: 1800000,
    },
    output: {
      scoreDelta: 3,
      dimensionScores: { '地理实践力': 3 },
      tags: ['功能熟练', '重复练习'],
      feedbackTemplates: [
        '同一个功能你反复执行了多次，操作已经比较熟练。',
        '重复练习能固化操作路径，下一步可以尝试改变参数观察差异。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 120000 },
  },

  /**
   * R-REG-002: 参数迭代（深度 2）
   * 改参后再执行，说明在探究「参数如何影响结果」
   */
  {
    ruleId: 'R-REG-002',
    name: '参数迭代探究',
    description: '同一功能在改参后再次成功执行，体现参数与结果关系的探究',
    priority: 7,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '参数敏感性',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'L1_FEATURE_RUN',
      propertyPath: 'parameters.depth',
      operator: 'greaterOrEqual',
      value: 2,
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['参数探究', '对照实验'],
      feedbackTemplates: [
        '你调整参数后重新执行，并在对比中观察结果变化，这是典型的控制变量思路。',
      ],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 120000, maxTriggers: 5 },
  },

  /**
   * R-REG-003: 失败后重试成功（深度 3）
   */
  {
    ruleId: 'R-REG-003',
    name: '失败后重试成功',
    description: '功能失败后调整并成功执行，体现排错能力',
    priority: 8,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '错误恢复',
    difficultyLevel: 'medium',
    condition: {
      type: 'event',
      eventType: 'L1_FEATURE_RUN',
      propertyPath: 'parameters.depth',
      operator: 'greaterOrEqual',
      value: 3,
    },
    output: {
      scoreDelta: 5,
      dimensionScores: { '地理实践力': 5 },
      tags: ['排错', '重试成功'],
      feedbackTemplates: [
        '上一次失败后你调整了条件并成功完成，这种排错过程比一次成功更有价值。',
      ],
      judgment: 'advance',
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 120000, maxTriggers: 5 },
  },

  /**
   * R-REG-004: 成果落地（深度 4）
   */
  {
    ruleId: 'R-REG-004',
    name: '分析成果落地',
    description: '分析结果真正变成图层 / 导出成果，而不是只停留在结果卡里',
    priority: 9,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '成果产出',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'L1_FEATURE_RUN',
      propertyPath: 'parameters.landed',
      operator: 'equals',
      value: true,
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '地理实践力': 6 },
      tags: ['成果落地', '可交付'],
      feedbackTemplates: [
        '你把分析结果落成了可见成果，这比只跑一次工具更接近真实的 GIS 工作流。',
      ],
      metadata: { confidence: 0.9 },
    },
    execution: { cooldown: 120000, maxTriggers: 6 },
  },

  /**
   * R-REG-005: 功能联动深度（高程 → 符号化 → 出图）
   */
  {
    ruleId: 'R-REG-005',
    name: '分析到出图的联动链',
    description: '等高线生成后接符号化与布局导出，构成完整制图链路',
    priority: 9,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '区域综合',
    knowledgePoint: '分析-表达联动',
    difficultyLevel: 'hard',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'DEM_CONTOUR_GENERATE', operator: 'exists' },
        { type: 'event', eventType: 'SYMBOL_CHANGE', operator: 'exists' },
        { type: 'event', eventType: 'LAYOUT_EXPORT', operator: 'exists' },
      ],
      timeWindow: 1800000,
      orderMatters: true,
      allowGaps: true,
      minMatches: 3,
    },
    output: {
      scoreDelta: 8,
      dimensionScores: { '综合思维': 8 },
      tags: ['分析联动', '成果表达'],
      feedbackTemplates: [
        '你把等高线分析一路推进到符号化与出图，功能之间是连起来用的，不是各点一次。',
      ],
      judgment: 'advance',
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 300000, maxTriggers: 3 },
  },

  /**
   * R-REG-006: 求助过度（提示独立尝试）
   */
  {
    ruleId: 'R-REG-006',
    name: '求助频率偏高',
    description: '短时间内多次向 AI 提问，提示先自行尝试',
    priority: 6,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '自主学习',
    difficultyLevel: 'easy',
    condition: {
      type: 'count',
      condition: { type: 'event', eventType: 'L1_AI_TURN', operator: 'exists' },
      min: 5,
      withinTime: 600000,
    },
    output: {
      scoreDelta: 0,
      tags: ['求助偏多'],
      feedbackTemplates: [
        '短时间内你多次向 AI 提问，建议先自己按指南试一步，再带着具体现象去问。',
      ],
      judgment: 'hint',
      metadata: { confidence: 0.7 },
    },
    execution: { cooldown: 600000, maxTriggers: 2 },
  },

  // ==================== 序列层（L2）：主题级判定 ====================
  // 评语落在「这一段时间在做什么」上，而不是单条事件。

  /**
   * R-SEQ-001: 高程分析与等高线出图主题（有产出）
   */
  {
    ruleId: 'R-SEQ-001',
    name: '主题：高程分析与等高线出图',
    description: '一段行为集中在高程分析，并联动符号化/标注出图且有成果',
    priority: 10,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '区域综合',
    knowledgePoint: '主题化工作流',
    difficultyLevel: 'hard',
    condition: {
      type: 'and',
      conditions: [
        {
          type: 'event',
          eventType: 'L2_THEME',
          propertyPath: 'parameters.themeId',
          operator: 'equals',
          value: 'dem-contour-cartography',
        },
        {
          type: 'event',
          eventType: 'L2_THEME',
          propertyPath: 'parameters.outcomeCount',
          operator: 'greaterOrEqual',
          value: 1,
        },
      ],
    },
    output: {
      scoreDelta: 10,
      dimensionScores: { '综合思维': 10 },
      tags: ['主题明确', '高程分析', '等高线出图'],
      feedbackTemplates: [
        '这一段时间你的工作集中在高程分析，并联动等高线、符号化与出图，主题很完整。',
      ],
      judgment: 'advance',
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 600000, maxTriggers: 3 },
  },

  /**
   * R-SEQ-002: 主题成型但没有产出（提示收尾）
   */
  {
    ruleId: 'R-SEQ-002',
    name: '主题成型但未产出',
    description: '一段行为主题清楚，但没有形成图层/导出等成果',
    priority: 7,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '成果收尾',
    difficultyLevel: 'medium',
    condition: {
      type: 'and',
      conditions: [
        { type: 'event', eventType: 'L2_THEME', propertyPath: 'parameters.themeId', operator: 'exists' },
        { type: 'event', eventType: 'L2_THEME', propertyPath: 'parameters.outcomeCount', operator: 'equals', value: 0 },
      ],
    },
    output: {
      scoreDelta: 0,
      tags: ['待收尾'],
      feedbackTemplates: [
        '这段时间你一直在做同一件事，但还没有形成成果，建议把结果落到图层或出图收尾。',
      ],
      judgment: 'hint',
      metadata: { confidence: 0.7 },
    },
    execution: { cooldown: 900000, maxTriggers: 2 },
  },

  /**
   * R-SEQ-003: 水文分析全流程主题
   */
  {
    ruleId: 'R-SEQ-003',
    name: '主题：水文分析全流程',
    description: '一段行为集中在填洼→流向→汇流→河网→集水区的水文链路',
    priority: 9,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '水文链路',
    difficultyLevel: 'hard',
    condition: {
      type: 'event',
      eventType: 'L2_THEME',
      propertyPath: 'parameters.themeId',
      operator: 'equals',
      value: 'hydro-pipeline',
    },
    output: {
      scoreDelta: 8,
      dimensionScores: { '综合思维': 8 },
      tags: ['水文链路', '主题明确'],
      feedbackTemplates: ['这一段时间你在按水文分析的先后顺序推进，链路是完整的。'],
      judgment: 'advance',
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 600000, maxTriggers: 3 },
  },

  /**
   * R-SEQ-004: 求助型行为段
   */
  {
    ruleId: 'R-SEQ-004',
    name: '主题：查阅指南与求助',
    description: '一段行为以查阅指南/问 AI 为主，缺少自己的操作',
    priority: 6,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '区域特征',
    knowledgePoint: '自主学习',
    difficultyLevel: 'easy',
    condition: {
      type: 'event',
      eventType: 'L2_THEME',
      propertyPath: 'parameters.themeId',
      operator: 'equals',
      value: 'guided-help',
    },
    output: {
      scoreDelta: 0,
      tags: ['以求助为主'],
      feedbackTemplates: ['这段时间你主要在查资料和提问，建议照着指南自己动手走一遍。'],
      judgment: 'hint',
      metadata: { confidence: 0.65 },
    },
    execution: { cooldown: 900000, maxTriggers: 2 },
  },

  // ==================== 模块层（L3）：情景任务 ====================
  // 任务链与图编辑器暂不设具体规则（接口占位，待详设）。

  /**
   * R-MOD-001: 按任务列表顺序推进
   */
  {
    ruleId: 'R-MOD-001',
    name: '情景任务按序推进',
    description: '按幕次顺序推进并完成，没有跳步',
    priority: 8,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理调查',
    knowledgePoint: '流程执行',
    difficultyLevel: 'medium',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'CASE_START', operator: 'exists' },
        { type: 'event', eventType: 'CASE_STEP', operator: 'exists' },
        { type: 'event', eventType: 'CASE_ADVANCE', operator: 'exists' },
      ],
      timeWindow: 1800000,
      orderMatters: true,
      allowGaps: true,
      minMatches: 3,
    },
    output: {
      scoreDelta: 6,
      dimensionScores: { '地理实践力': 6 },
      tags: ['按序推进', '流程完整'],
      feedbackTemplates: ['你按任务列表一步步推进，没有跳过关键环节。'],
      judgment: 'advance',
      metadata: { confidence: 0.85 },
    },
    execution: { cooldown: 300000, maxTriggers: 3 },
  },

  /**
   * R-MOD-002: 被门禁拦截后改正
   */
  {
    ruleId: 'R-MOD-002',
    name: '受阻后改正并推进',
    description: '被任务门禁拦截后补齐目标再推进',
    priority: 8,
    enabled: true,
    teachingDimension: '综合思维',
    subDimension: '要素综合',
    knowledgePoint: '纠错改进',
    difficultyLevel: 'medium',
    condition: {
      type: 'sequence',
      events: [
        { type: 'event', eventType: 'CASE_STEP_BLOCKED', operator: 'exists' },
        { type: 'event', eventType: 'CASE_ADVANCE', operator: 'exists' },
      ],
      timeWindow: 1800000,
      orderMatters: true,
      allowGaps: true,
      minMatches: 2,
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '综合思维': 4 },
      tags: ['纠错', '推进'],
      feedbackTemplates: ['这一步被拦下后你补齐了缺的目标再推进，纠错过程是有效的。'],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 300000, maxTriggers: 4 },
  },

  /**
   * R-MOD-003: NPC 问答质量
   */
  {
    ruleId: 'R-MOD-003',
    name: 'NPC 问答答对三次',
    description: '与 NPC 的问答中三次以上答对',
    priority: 7,
    enabled: true,
    teachingDimension: '区域认知',
    subDimension: '区域特征',
    knowledgePoint: '知识问答',
    difficultyLevel: 'easy',
    condition: {
      type: 'count',
      condition: {
        type: 'event',
        eventType: 'CASE_ANSWER',
        propertyPath: 'parameters.correct',
        operator: 'equals',
        value: 'true',
      },
      min: 3,
      withinTime: 1800000,
    },
    output: {
      scoreDelta: 4,
      dimensionScores: { '区域认知': 4 },
      tags: ['问答正确', '概念清晰'],
      feedbackTemplates: ['你与 NPC 的问答答对了多次，说明相关概念已经掌握。'],
      metadata: { confidence: 0.8 },
    },
    execution: { cooldown: 300000, maxTriggers: 3 },
  },

  /**
   * R-MOD-004: 单步耗时过长（提示）
   */
  {
    ruleId: 'R-MOD-004',
    name: '单步停留过长',
    description: '某一步停留超过 5 分钟，可能存在卡点',
    priority: 6,
    enabled: true,
    teachingDimension: '地理实践力',
    subDimension: '地理实验',
    knowledgePoint: '步骤效率',
    difficultyLevel: 'easy',
    condition: {
      type: 'event',
      eventType: 'L3_CASE_STEP_EXIT',
      propertyPath: 'parameters.durationMs',
      operator: 'greaterThan',
      value: 300000,
    },
    output: {
      scoreDelta: 0,
      tags: ['步骤偏慢'],
      feedbackTemplates: ['这一步花了五分钟以上，如果卡住了可以先看指南对应小节。'],
      judgment: 'hint',
      metadata: { confidence: 0.6 },
    },
    execution: { cooldown: 600000, maxTriggers: 3 },
  },
];

/**
 * 获取所有预设规则
 */
export function getPresetRules(): DiagnosisRule[] {
  return [...presetRules];
}

/**
 * 按教学维度获取规则
 */
export function getRulesByDimension(dimension: string): DiagnosisRule[] {
  return presetRules.filter(rule => rule.teachingDimension === dimension);
}

/**
 * 按难度获取规则
 */
export function getRulesByDifficulty(difficulty: 'easy' | 'medium' | 'hard'): DiagnosisRule[] {
  return presetRules.filter(rule => rule.difficultyLevel === difficulty);
}

/**
 * 规则统计信息
 */
export const ruleStatistics = {
  total: presetRules.length,
  byDimension: {
    '地理实践力': presetRules.filter(r => r.teachingDimension === '地理实践力').length,
    '综合思维': presetRules.filter(r => r.teachingDimension === '综合思维').length,
    '区域认知': presetRules.filter(r => r.teachingDimension === '区域认知').length,
    '人地协调观': presetRules.filter(r => r.teachingDimension === '人地协调观').length,
  },
  byDifficulty: {
    easy: presetRules.filter(r => r.difficultyLevel === 'easy').length,
    medium: presetRules.filter(r => r.difficultyLevel === 'medium').length,
    hard: presetRules.filter(r => r.difficultyLevel === 'hard').length,
  },
};
