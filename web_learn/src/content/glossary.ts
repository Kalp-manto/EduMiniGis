/**
 * 术语词典（学生可见文案的唯一来源之一）
 *
 * 规则（对应 spec 第 7 节）：
 *   - 教材本身在用的专业词保留原词，首次出现给一句课堂解释；
 *   - 内部 ID、英文参数名不进这里，也不进任何学生可见文案；
 *   - 解释用高中生能懂的话，不引入教材没有的结论。
 */

export interface TermEntry {
  /** 展示用词（教材原词） */
  term: string;
  /** 一句课堂解释 */
  explain: string;
}

export const GLOSSARY: Record<string, TermEntry> = {
  gis: {
    term: '地理信息系统（GIS）',
    explain: '专门用来存地图数据、查地图数据、算地图数据的计算机系统。',
  },
  rs: {
    term: '遥感（RS）',
    explain: '不接触物体，用卫星或飞机上的传感器给地表拍照并分析。',
  },
  gnss: {
    term: '全球卫星导航系统（GNSS）',
    explain: '用卫星告诉你「我在哪」，北斗、GPS 都属于这一类。',
  },
  digitalEarth: {
    term: '数字地球',
    explain: '把整个地球的信息放进电脑，能缩放、能查询。',
  },
  vector: {
    term: '矢量',
    explain: '用点、线、面来表示地物，每个地物还带一张属性表。',
  },
  raster: {
    term: '栅格',
    explain: '把地面切成一个个小方格，每格记录一个数值。',
  },
  pixel: {
    term: '像元',
    explain: '栅格图上最小的一个方格。',
  },
  attribute: {
    term: '属性',
    explain: '地物除了位置以外的信息，比如名称、人口、面积。',
  },
  buffer: {
    term: '缓冲区',
    explain: '以某个地物为中心，向外扩出一圈得到的范围。',
  },
  overlay: {
    term: '叠加分析',
    explain: '把两张图叠在一起，看同一位置上两边的信息怎么组合。',
  },
  dem: {
    term: '数字高程模型（DEM）',
    explain: '每个小方格记录一个海拔高度，用来表示地形起伏。',
  },
  projection: {
    term: '投影',
    explain: '把球面的地球画到平面地图上的一套规则。',
  },
  mapScale: {
    term: '比例尺',
    explain: '地图上的距离与实际距离的比值。',
  },
};
