/**
 * aiTopicMap - AI 教学助手提问主题词典
 *
 * 将用户提问文本与内置 GIS 功能主题做关键词/同义词匹配，
 * 命中后关联到「现有诊断规则」的 ruleId，计分时复用该规则的
 * scoreDelta（规则沿用、分值是规则的一半向上取整、递减至 0）。
 *
 * 多个主题可同时命中（全主题记分）；同一主题按提问次数去重并递减计分。
 */
import type { RuleId } from '../types/ruleEngine';

/** 主题定义 */
export interface AiTopicDef {
  /** 主题名（展示为「AI提问-{topic}」） */
  topic: string;
  /** 关键词 / 同义词（子串匹配，大小写不敏感） */
  keywords: string[];
  /** 关联的现有规则 id（计分取其 scoreDelta 的一半） */
  ruleId?: RuleId;
}

/** 主题词典 */
export const AI_TOPICS: AiTopicDef[] = [
  { topic: '地图探索', keywords: ['地图浏览', '漫游地图', '缩放地图', '平移地图', '浏览'], ruleId: 'R001' },
  { topic: '比例尺', keywords: ['比例尺', '缩放比例', '刻度尺', '图例比例', 'scale', 'scalebar'], ruleId: 'R002' },
  { topic: '图层管理', keywords: ['图层', '添加图层', '新建图层', '隐藏图层', '图层顺序', '图层管理器'], ruleId: 'R003' },
  { topic: '数据导入', keywords: ['数据导入', '导入数据', '加载数据', 'geojson', 'json', 'kml', 'gpx', 'shp', 'tif', 'dem', '导入'], ruleId: 'R008' },
  { topic: '绘制要素', keywords: ['绘制', '画点', '画线', '画多边形', '画圆', '画矩形', '要素绘制', '画图', 'draw'], ruleId: 'R009' },
  { topic: '要素编辑', keywords: ['编辑要素', '修改要素', '移动要素', '删除要素', '编辑点', '编辑线'], ruleId: 'R010' },
  { topic: '缓冲区分析', keywords: ['缓冲区', '缓冲距离', 'buffer', '缓冲'], ruleId: 'R005' },
  { topic: '空间量算', keywords: ['面积', '长度', '距离', '量算', '测量', '量测', '周长'], ruleId: 'R007' },
  { topic: '符号化', keywords: ['符号', '样式', '配色', '颜色', '图标', '符号化', '样式设置', 'symbol'], ruleId: 'R015' },
  { topic: '空间定位', keywords: ['坐标', '投影', '经纬度', '定位', '跳转', '飞到', '跳转到', '定位到'], ruleId: 'R013' },
  { topic: 'DEM分析', keywords: ['dem', '高程', '数字高程', '高程模型', '海拔', '地形', 'terrain'], ruleId: 'R016' },
  { topic: '等高线', keywords: ['等高线', '等值线', 'contour', '高程线'], ruleId: 'R017' },
  { topic: '坡度坡向', keywords: ['坡度', '坡向', 'slope', 'aspect'], ruleId: 'R018' },
  { topic: '剖面分析', keywords: ['剖面', '剖面线', '高程剖面', 'profile', '剖面图'], ruleId: 'R020' },
  { topic: '底图切换', keywords: ['底图', '地图切换', '换底图', '影像地图', '卫星地图', '矢量地图', '地形图', '米制图'], ruleId: 'R023' },
  { topic: '子图层', keywords: ['子图层', '子集', '要素分组', '命名子图层', '子图层管理'], ruleId: 'R024' },
  { topic: '布局制图', keywords: ['布局', '制图', '出图', '纸张', '图例', '指北针', '比例尺', '格网', '地图制图', 'print', 'layout'], ruleId: 'R025' },
  { topic: '地图导出', keywords: ['导出', '打印', '下载地图', 'png', '截图', '保存图片', 'export'], ruleId: 'R026' },
  { topic: '属性表', keywords: ['属性表', '属性', '字段', '字段名', '筛选', '排序属性', '表格'], ruleId: 'R027' },
  { topic: '水文分析', keywords: ['填洼', '流向', '流量', '汇流', '河网', '集水区', '流域', '水文', 'dem分析', '河流提取', 'd8', 'watershed', 'fill'], ruleId: 'R022' },
];

/** 命中结果 */
export interface AiTopicMatch {
  topic: string;
  ruleId?: RuleId;
}

/**
 * 匹配提问文本，返回命中的所有主题（多个主题同时命中则全部计入）。
 * 大小写不敏感；对英文关键词做小写子串匹配，中文直接子串匹配。
 */
export function matchAiTopics(text: string): AiTopicMatch[] {
  const lower = text.toLowerCase();
  const hits: AiTopicMatch[] = [];
  for (const def of AI_TOPICS) {
    const hit = def.keywords.some((kw) => lower.includes(kw.toLowerCase()));
    if (hit) {
      hits.push({ topic: def.topic, ruleId: def.ruleId });
    }
  }
  return hits;
}