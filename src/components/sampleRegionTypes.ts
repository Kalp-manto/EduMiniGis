/**
 * 示例数据常规页的地区筛选类型。
 * 这里只描述行政区名称与代码，不包含任何地图几何、边界或坐标。
 */
export interface SampleCity {
  code: string;
  name: string;
}

export interface SampleProvince {
  code: string;
  name: string;
  /** 该省可用的开放数据条目数（含全国 / 通用条目） */
  availableCount: number;
  /** 该省专属的开放数据条目数（不含全国 / 通用条目） */
  localCount: number;
  /** 下属市级名称与代码 */
  cities: SampleCity[];
}

export interface SampleProvinceSelection {
  code: string;
  name: string;
}

export interface SampleCitySelection {
  code: string;
  name: string;
  provinceCode: string;
  provinceName: string;
}
