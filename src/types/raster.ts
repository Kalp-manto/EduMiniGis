/**
 * 数值栅格引擎类型定义
 *
 * 采用 Float32Array 行优先一维数组存储（index = row * width + col），
 * 追求大栅格分析的内存密度与访问性能。所有栅格分析函数均基于 RasterGrid。
 */

/** 栅格基础统计 */
export interface RasterStats {
  min: number;
  max: number;
  mean: number;
  median: number;
  /** 总体标准差 */
  std: number;
  /** 有效像元数 */
  validCount: number;
  /** NoData / NaN 像元数 */
  missingCount: number;
}

/** 像元分辨率 */
export interface RasterCellSize {
  /** 经度方向（度/像元） */
  x: number;
  /** 纬度方向（度/像元） */
  y: number;
}

/** 直方图结果 */
export interface RasterHistogram {
  /** 各区间计数 */
  counts: number[];
  /** 各区间下边界 */
  edges: number[];
  bins: number;
  /** 参与统计的有效像元总数 */
  total: number;
}

/**
 * 导入时的栅格降采样/裁剪信息。
 * 只在导入链路发生裁剪或降采样时存在，用于在分析入口如实标注分辨率来源。
 */
export interface RasterImportMeta {
  /** 源文件完整行列数 */
  originalWidth: number;
  originalHeight: number;
  /** 裁剪窗口在源栅格中的像元范围 [x0, y0, x1, y1]；整幅导入时省略 */
  window?: [number, number, number, number];
  /** 每 n×n 源像元合成 1 个目标像元；1 表示原始分辨率 */
  factor: number;
}

/**
 * 统一数值栅格（Float32 行优先）
 *
 * 定位：普通栅格图层的数值承载。DEM 图层继续使用 DEMData，但可通过 gridFromDEM
 * 桥接为 RasterGrid 参与统一分析，二者互不迁移。
 */
export interface RasterGrid {
  /** 行优先一维数值数组，index = row * width + col */
  data: Float32Array;
  width: number;
  height: number;
  /** 地理范围 [west, south, east, north] */
  bbox: [number, number, number, number];
  cellSize: RasterCellSize;
  /** NoData 标记值（NaN 亦视为 NoData） */
  noDataValue: number;
  format?: string;
  name?: string;
  /** 数值网格所在坐标系（导入后统一为 EPSG:4326；缺省按 4326 处理） */
  crs?: string;
  /**
   * 位置是否可信。
   * 手动指定 / 仅按范围推断的数据为 false：核对位置前不参与坡度、面积等
   * 依赖真实空间尺度的计算，避免“把米当度”静默算错。
   */
  crsVerified?: boolean;
  /** 惰性统计缓存，由 buildStats 填充 */
  stats?: RasterStats;
  /** 导入时的裁剪/降采样信息（未发生时为 undefined，即原始分辨率） */
  importMeta?: RasterImportMeta;
}

/** 类别栅格中的一个地类（码值 → 名称/颜色） */
export interface RasterCategory {
  code: number;
  name: string;
  color: string;
  /** 像元数（渲染/图例统计用，可缺省） */
  count?: number;
  /** 占比 0~1（渲染/图例统计用，可缺省） */
  ratio?: number;
}

/** 色带色标（t 为 0~1 归一化位置） */
export interface RasterColorStop {
  t: number;
  color: string;
}

/** 栅格渲染配置（连续色带 / 类别配色） */
export interface RasterRenderOptions {
  kind: 'continuous' | 'categorical';
  /** 当前使用的预设色带 id（仅连续栅格） */
  presetId?: string;
  /** 自定义色标（仅连续栅格，优先于预设） */
  stops?: RasterColorStop[];
  /** 类别颜色覆盖（仅类别栅格，缺省用 categories 自带颜色） */
  classColors?: Record<number, string>;
  /** 色带反向 */
  reverse?: boolean;
}

/** 重分类规则：一个区间映射一个值 */
export interface ReclassRange {
  /** 区间下限（含） */
  min: number;
  /** 区间上限（不含） */
  max: number;
  /** 映射分值 */
  score: number;
}

/** 栅格代数操作符 */
export type RasterOperator = 'add' | 'subtract' | 'multiply' | 'divide' | 'max' | 'min' | 'avg';