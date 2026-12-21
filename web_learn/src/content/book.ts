/**
 * 教材元信息（人教版 选修7 第五章）
 *
 * 页码口径：印刷页码。本地 PDF 为扫描件（文件名 59-86），PDF 第 1 页 = 印刷 p55。
 * 章节名、页码范围来自教材章首页与页脚，录入正文时逐页核对。
 */
import type { BookMeta } from './types.ts';

export const BOOK: BookMeta = {
  edition: '人教版 · 普通高中课程标准实验教科书 · 地理 · 选修7',
  bookTitle: '地理信息技术应用',
  chapterNumber: '第五章',
  chapterTitle: '数字时代的产物——地理信息系统（GIS）',
  chapterPages: 'p55–p82',
  sections: [
    {
      id: 's1',
      title: '第一节 什么是 GIS',
      textbookPages: 'p56–p61',
      summary: '从电子地图说起，认识地理信息系统的构成、地理数据的三个特征，以及矢量与栅格两种表达方式。',
    },
    {
      id: 's2',
      title: '第二节 GIS 的基本功能',
      textbookPages: 'p62–p72',
      summary: '数据输入与编辑、存储与管理、空间查询、空间分析（缓冲区、叠加、数字地形模型）与制图输出。',
    },
    {
      id: 's3',
      title: '第三节 GIS 的数据库及其应用',
      textbookPages: 'p73–p79',
      summary: '数据的两种组织方式、地图数字化的步骤，以及 GIS 在政府管理、公众服务、科研与国防中的应用。',
    },
    {
      id: 's4',
      title: '第四节 GIS 的发展',
      textbookPages: 'p80–p82',
      summary: '虚拟 GIS 与 WebGIS：地理信息系统正在向三维、网络化方向发展。',
    },
    {
      id: 's5',
      title: '第五节 情景任务：新安江泄漏事故排查',
      textbookPages: '课外情景',
      kind: 'scenario',
      summary:
        '以 2011 年建德苯酚泄漏为背景，用两小时交出一张沿江排查范围图和三个数，分清哪些是算出来的、哪些是判读出来的、哪些只能等实测。',
    },
    {
      id: 's6',
      title: '第六节 情景任务：人口密度专题制图',
      textbookPages: '课外情景',
      kind: 'scenario',
      summary:
        '使用一份完全 AI 生成的中国人口测试数据，练习字段检查、分级设色与布局出图，并明确模拟数据不能用于真实人口分析。',
    },
    {
      id: 's7',
      title: '第七节 情景任务：乐山三江汇流洪水风险',
      textbookPages: '课外情景',
      kind: 'scenario',
      summary:
        '以 2020 年乐山“8·18”洪水为背景，用 30 m DEM 做给定水位情景的淹没、分级、风险与承灾体统计，分清“情景假设、公开报道、模型输出”三件事；另设 8 m 水位对照。',
    },
    {
      id: 's8',
      title: '第八节 情景任务：山核桃种植区调查',
      textbookPages: '课外情景',
      kind: 'scenario',
      summary:
        '跟随天目山实习基地 GIS 技术员小山，从明确研究区、高程/坡度/坡向/气候判读、评价规则核对、土壤补充，到加权叠加、综合区划与土地利用掩膜校验，完成一份说得清依据的山核桃宜林地成果；15 个小山问答与 MiniGIS 双向同步。',
    },
    {
      id: 's9',
      title: '第九节 情景任务：上海五角场咖啡店选址',
      textbookPages: '课外情景',
      kind: 'scenario',
      summary:
        '为上海五角场—大学路片区的咖啡店（兼奶茶）选址：把商业/办公用地、避开现有门店与禁建区、地铁/主干道/客源覆盖、最小面积等条件转成空间规则，用通用选址分析面板完成属性筛选、限制区擦除、加权评分与候选排序，并核验出图。情景数据基于 OpenStreetMap 公开地理数据整理（© OpenStreetMap contributors，ODbL）。',
    },
  ],
};
