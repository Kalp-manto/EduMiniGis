/**
 * 植物生态分析 —— 数据模型类型定义
 *
 * 对应论文《基于GIS的浙江山核桃栽植综合区划》：
 *   - 模型A：气候区划指标空间分布（多元回归趋势面 + 残差 IDW）
 *   - 模型B：综合区划评估（AHP 权重 + 加权求和 Y=ΣPj·Xj + 分级 + 掩膜）
 *
 * 说明：本文件定义领域数据结构，不包含任何可执行逻辑（逻辑见 utils/plant* 与 utils/raster/*）。
 * 所有外部依赖数据（气象站 / 土壤图 / 土地利用图）在文档与代码中以「可选输入」承接，
 * 未引入时相应因子/掩膜按占位处理，不影响整体链路先跑通。
 */

import type { ReclassRange } from './raster';

/** 指标分组 */
export type PlantFactorGroup = 'climate' | 'terrain' | 'soil';

/**
 * 单个评价指标
 * 分级阈值使用 ReclassRange 数组（左闭右开、最适宜优先）：score 取 1/2/3。
 */
export interface PlantFactor {
  /** 指标编号，如 C1..C9 */
  id: string;
  /** 中文名称 */
  name: string;
  /** 所属分组 */
  group: PlantFactorGroup;
  /** 数据来源类型：决定该因子的栅格如何产生 */
  source:
    | 'climate-regression' // 模型A 气候回归 + 残差 IDW（C1..C4）
    | 'dem-elevation'      // DEM 海拔（C5）
    | 'dem-slope'          // DEM 坡度（C6）
    | 'dem-aspect'         // DEM 坡向（C7）
    | 'soil-vector'        // 上传土壤矢量/栅格（C8、C9）
  /** AHP 权重 Pj（由模板权重表带入，或 AHP 计算器生成） */
  weight: number;
  /** 分级阈值表（连续值因子用）。分类因子（土壤）见 classify 映射 */
  thresholds?: ReclassRange[];
  /** 未命中 thresholds 的连续值分值；缺省为 1。论文 C7 坡向“其他”为适宜=2。 */
  fallbackScore?: 1 | 2 | 3;
  /** 依据表中未命中 thresholds 区间的说明；不填则按区间补集生成。 */
  fallbackText?: string;
  /** 依据表等级文案覆盖（如 C7 用坡向名称代替角度区间）。 */
  gradeText?: Partial<Record<1 | 2 | 3, string>>;
  /**
   * 分类因子映射：离散类别名 → 分值。
   * 仅 source=soil-vector 使用；连续因子忽略该字段。
   * 论文未列出的类别不进入映射，计算时保持 NoData；不得擅自按不适宜=1 处理。
   */
  classify?: Record<string, number>;
  /**
   * 待补充数据标记：为 true 表示该因子当前缺乏可直接来源的数据，
   * 需用户上传（如土壤类型、土壤质地）或后续接入，开发按占位跳过。
   */
  pendingData?: boolean;
}

/**
 * 气候多元回归式（浙江本地模型，论文表2）
 *
 * y = constant + phi·φ + lambda·λ + h·h + h2·h²
 * 其中 φ=纬度(°N), λ=经度(°E), h=海拔(m)
 */
export interface ClimateRegression {
  /** 各气候指标名称，如 年平均气温T / 年降水量R / 年日照时数S / 开花期晴天数t */
  indicator: string;
  constant: number;
  /** φ 系数（纬度） */
  phi: number;
  /** λ 系数（经度） */
  lambda: number;
  /** h 系数（海拔, m） */
  h: number;
  /** h² 系数（仅年平均气温含此项，其余为 undefined） */
  h2?: number;
}

/**
 * 植被的年日照要求等参数（山核桃特异性阈值），用于 Y 分级与约束。
 * 目前主要承载 Y 综合分级的断点来源，可扩展。
 */
export interface PlantEcologyParams {
  /** 综合得分 Y 分级阈值（论文未给，默认由 Jenks 三分类自动求，或用面积校准比例） */
  yBreaks?: { min: number; max: number; label: string }[];
}

/**
 * 地区气候回归模型
 * 默认内置「浙江」并用论文表2系数填充；其他地区由用户在地区模型页自行输入。
 */
export interface RegionModel {
  /** 地区标识（唯一），如 'zhejiang' */
  id: string;
  /** 地区名称 */
  name: string;
  /** 是否使用论文内置系数（浙江=true） */
  builtIn: boolean;
  /** 四类气候指标的回归式。缺省某式表示该地区该项待补充 */
  regressions: Partial<Record<'temp' | 'precip' | 'sunshine' | 'flowering', ClimateRegression>>;
  /** 模型说明 / 数据完整性备注 */
  notes?: string;
}

/**
 * 作物适宜性评价模板
 * 绑定一套完整的 指标(9) + 权重 + 阈值 + 分类映射，可整体复用/切换作物。
 */
export interface PlantTemplate {
  id: string;
  /** 作物名称，如 山核桃 */
  cropName: string;
  /** 关联地区模型 id（默认 zhejiang） */
  regionId: string;
  /** 指标集合（通常 9 个：C1..C9），从模板导入后其 weight/thresholds/classify 以此为基准 */
  factors: PlantFactor[];
  /** 权重和（校验用，山核桃≈1.0001） */
  weightSum: number;
  /** 一致性比率 CR（论文 0.0024，用于 AHP 校验参考） */
  consistencyRatio?: number;
  /** Y 综合分级与生态参数 */
  ecology: PlantEcologyParams;
  /** 土地利用掩膜：待用户导入数据后按类别屏蔽 */
  mask?: {
    /** 参与评价的允许类别；空数组表示暂不掩膜（默认全参与） */
    excludedClasses: string[];
  };
  /** 模板说明 */
  notes?: string;
}

/** AHP 判断矩阵（9×9）与一致性检验结果 */
export interface AhpResult {
  /** 计算得到的权重向量（长度=指标数） */
  weights: number[];
  /** 权重和 */
  weightSum: number;
  /** 最大特征根 λmax */
  lambdaMax: number;
  /** 一致性指数 CI */
  ci: number;
  /** 随机一致性指标 RI（查表，维度相关） */
  ri: number;
  /** 一致性比率 CR = CI / RI，<0.1 认为一致 */
  cr: number;
  /** 是否通过一致性检验 */
  consistent: boolean;
}

/** 站点（气象站/土壤样点）经纬度与观测值，用于模型A残差插值等 */
export interface GeoStation {
  id: string;
  name: string;
  lon: number;
  lat: number;
  elev: number;
  /** 各指标实测观测值 */
  values: Record<string, number>;
}