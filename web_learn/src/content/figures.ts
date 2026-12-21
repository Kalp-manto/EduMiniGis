/**
 * 教材插图清单。
 *
 * 提取方式：教材 PDF 为扫描件（无文本层、每页仅一张整页扫描图），
 * 因此插图不是从 PDF 中抽取的独立对象，而是把 150 DPI 页面渲染图按版面位置裁切，
 * 保留教材原图注；每张图的教材名称、章节与印刷页码见下方记录。
 * caption 只解释教材图本身表达的内容，不补充教材没有的结论。
 */
import type { Figure } from './types.ts';

const EXTRACT = '扫描页 150 DPI 渲染后按版面裁切，保留教材原图注';
const S2 = '第二节 GIS 的基本功能';
const S3 = '第三节 GIS 的数据库及其应用';
const S4 = '第四节 GIS 的发展';

export const FIGURES: Figure[] = [
  {
    id: 'fig-cover',
    file: 'fig-cover.jpg',
    title: '教材章首页插图：GIS 软件工作界面',
    chapter: '第五章 章首页',
    textbookPage: 'p55',
    caption:
      '一套地理信息系统软件的工作界面：左侧是图层目录，主窗口显示北京市区地图，叠加了行政区、道路、绿地等要素。可以把它当作 GIS 的直观样例——同一幅地图由许多图层叠合而成，每个图层都能单独开关。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-1',
    file: 'fig-5-1.jpg',
    title: '图 5.1 电子地图示例',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p56',
    caption:
      '计算机屏幕上的电子地图。它由数字化的图形数据生成，可以缩放、平移，还能按图层调出不同内容，与画在纸上的模拟地图不同。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-2',
    file: 'fig-5-2.jpg',
    title: '图 5.2 电子地图的功能',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p57',
    caption:
      '地图数据库、图像数据库、属性数据库与电子地图相连，于是电子地图能提供浏览、查询、计算、统计、分析五类功能。这张图说明：电子地图不只是「能看的图」，背后还有可以查询和计算的数据。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-3',
    file: 'fig-5-3.jpg',
    title: '图 5.3 电子地图的制作过程',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p57',
    caption:
      '模拟地图先用数字化仪把图形转换为数据，存入地图数据库，再由计算机软件把图形数据显示成电子地图。对照正文「制作电子地图分两步」来读：先数字化，再显示。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-4',
    file: 'fig-5-4.jpg',
    title: '图 5.4 GIS 的基本构成',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p58',
    caption:
      'GIS 由计算机系统、地理数据、应用人员三部分构成，三者围绕 GIS 相互联系。读图时注意：只有计算机和数据还不够，还要有人在用。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-5',
    file: 'fig-5-5.jpg',
    title: '图 5.5 GIS 的计算机系统的组成',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p58',
    caption:
      '计算机系统分成输入、处理、输出三部分：输入设备有遥感与卫星定位设备、磁带与光盘、扫描仪、数字化仪；处理设备是工作站和服务器，用计算机网络连接；输出设备是绘图仪和打印机。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-6',
    file: 'fig-5-6.jpg',
    title: '图 5.6 地理事物及其表达方法',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p59',
    caption:
      '同一处地理事物可以有三种看法：(a) 现实中的河流、居民点、湖泊；(b) 矢量表达，用点、线、面和它们的坐标表示；(c) 栅格表达，把空间划成规则网格，用格子里的数值 1、2、3 分别表示居民点、河流、湖泊。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-7',
    file: 'fig-5-7.jpg',
    title: '图 5.7 活动用图',
    chapter: '第一节 什么是 GIS',
    textbookPage: 'p60',
    caption:
      '教材活动的底图：(a) 画有山地、居民点、河流的示意图；(b) 空白坐标系；(c) 空白网格。活动要求把 (a) 中的地理事物分别用矢量方法画到 (b)、用栅格方法画到 (c)，并标出图中数字所表示的编码。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-8',
    file: 'fig-5-8.jpg',
    title: '图 5.8 GIS 数据采集与编辑功能',
    chapter: S2,
    textbookPage: 'p62',
    caption:
      '数据输入与编辑分成两支：数据输入包括地图数字化、数字摄影测量、野外数据采集、遥感图像判读；数据编辑包括图形编辑、图形变换、属性编辑。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-9',
    file: 'fig-5-9.jpg',
    title: '图 5.9 数字化工作站示意',
    chapter: S2,
    textbookPage: 'p62',
    caption:
      '数字化工作站由图形屏幕、地图、数字化桌、键盘、鼠标和计算机组成。把地图贴在数字化桌上，用鼠标在桌面上跟踪图形，点的坐标就直接进入计算机。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-10',
    file: 'fig-5-10.jpg',
    title: '图 5.10 平台扫描仪示意',
    chapter: S2,
    textbookPage: 'p62',
    caption:
      '扫描图件平放在扫描平台上，扫描头沿 X 方向逐行扫描，Y 方向逐步移动，把整幅图面转换成一个个栅格[[pixel]]。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-11',
    file: 'fig-5-11.jpg',
    title: '图 5.11 地理数据的标准化处理',
    chapter: S2,
    textbookPage: 'p63',
    caption:
      '图形变换的四种处理：a 比例的变换；b 误差消除；c 地图投影转换；d 坐标旋转和平移。目的是把来源不同、规格不同的数据统一到同一套标准下。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-12',
    file: 'fig-5-12.jpg',
    title: '图 5.12 空间数据与属性数据的对应关系',
    chapter: S2,
    textbookPage: 'p63',
    caption:
      '空间数据中的多边形、弧段、点，各自对应一张属性表（多边形属性表、弧段属性表、点的属性表），靠编码一一关联。图上有对象，表里有记录，两边必须对得上。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-13',
    file: 'fig-5-13.jpg',
    title: '图 5.13 GIS 数据存储与管理功能',
    chapter: S2,
    textbookPage: 'p64',
    caption:
      'GIS 的数据存储与管理包括数据库定义、数据库建立、数据库维护三项功能。这三项都由数据库管理系统完成。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-14',
    file: 'fig-5-14.jpg',
    title: '图 5.14 空间和属性数据的文件管理方式',
    chapter: S2,
    textbookPage: 'p64',
    caption:
      '空间数据文件（ID＋坐标数据）与属性数据文件（ID＋属性1…属性n）分开存放，同一地物在两个文件里用相同的 ID 逻辑关联。这是最早的计算机文件管理方式。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-15',
    file: 'fig-5-15.jpg',
    title: '图 5.15 地理数据的文件与数据库混合管理',
    chapter: S2,
    textbookPage: 'p65',
    caption:
      '属性数据放进数据库，由数据库管理系统（DBMS）管理；空间数据仍然是数据文件。两部分分开管理，这就是混合管理。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-16',
    file: 'fig-5-16.jpg',
    title: '图 5.16 地理数据的数据库管理',
    chapter: S2,
    textbookPage: 'p65',
    caption:
      '空间数据和属性数据都进入数据库，统一由数据库管理系统管理。与图 5.15 对比，差别就在空间数据也「入库」了，完整性和安全性更有保障。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-17',
    file: 'fig-5-17.jpg',
    title: '图 5.17 常用的 GIS 空间查询与分析功能',
    chapter: S2,
    textbookPage: 'p65',
    caption:
      '空间查询包括定位数据查询、空间关系查询、属性数据查询；空间分析包括缓冲区分析、叠加分析、数字地形模型分析。这是本节后半部分的目录。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-18',
    file: 'fig-5-18.jpg',
    title: '图 5.18 空间查询的基本类型',
    chapter: S2,
    textbookPage: 'p66',
    caption:
      '一张对照表：行与列分别是点、线、面，交叉的每一格给出一个查询例子，例如「查询到水库的距离小于 3 千米的所有居民点」。横看查询对象，纵看比较对象，就能找到对应的查询类型。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-20',
    file: 'fig-5-20.jpg',
    title: '图 5.20 缓冲区分析',
    chapter: S2,
    textbookPage: 'p68',
    caption:
      '点、线、面三类对象分别向外扩出一定距离，得到点的缓冲区、线的缓冲区、面的缓冲区。斜线阴影就是缓冲范围。缓冲距离越大，影响范围越大。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-21',
    file: 'fig-5-21.jpg',
    title: '图 5.21 南京市道路缓冲区分析',
    chapter: S2,
    textbookPage: 'p69',
    caption:
      '以道路为中心，把 1 000 米的影响范围分成 10 个等级，逐级着色。颜色偏红表示离道路近、交通便利程度高；偏蓝表示离道路远、便利程度低。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-22',
    file: 'fig-5-22.jpg',
    title: '图 5.22 叠加分析',
    chapter: S2,
    textbookPage: 'p69',
    caption:
      '区域图层（1、2、3）与作物图层（A、B、C）重叠，产生新的组合单元（1A、1B、2B、3A、3B、3C），并生成一张新的属性表，记录每个组合单元的面积。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-23',
    file: 'fig-5-23.jpg',
    title: '图 5.23 叠加分析的原始图层',
    chapter: S2,
    textbookPage: 'p70',
    caption:
      'a 坡度图：1 平坦、2 中等、3 陡峻；b 土壤图：1 岩石、2 砂土、3 黏土。两张图叠在一起，才能判断车辆通行能力。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-24',
    file: 'fig-5-24.jpg',
    title: '图 5.24 车辆通行能力分析结果图',
    chapter: S2,
    textbookPage: 'p70',
    caption:
      '坡度图与土壤图叠加、综合后的结果：1 容易、2 一般、3 困难。对照正文给出的组合规则（如「平坦＋岩石→容易」「陡峻＋黏土→困难」）来读。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-25',
    file: 'fig-5-25.jpg',
    title: '图 5.25 数字高程模型',
    chapter: S2,
    textbookPage: 'p70',
    caption:
      'a 是一张网格，每个网格点记录一个高程数据点；b 是同一批高程数据的三维显示，能看到山体的起伏。DEM 就是把地面高程「数字化」后得到的数据。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-26',
    file: 'fig-5-26.jpg',
    title: '图 5.26 GIS 制图与产品输出功能',
    chapter: S2,
    textbookPage: 'p71',
    caption:
      '制图设计包括符号设计、色彩设计、注记设计、排版设计；产品输出包括专题图、普通图、影像图、统计图（表）。专题地图是 GIS 产品的主要表现形式。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-28',
    file: 'fig-5-28.jpg',
    title: '图 5.28 按图幅的数据组织方法',
    chapter: S3,
    textbookPage: 'p74',
    caption:
      'a 把库区区域分成若干多边形；b 按图幅划分为 W11、W12、W21、W22 四个单元；c 给每个单元编码；d 按单元分别存储数据。适合数据量大、需要分区管理的情况。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-29',
    file: 'fig-5-29.jpg',
    title: '图 5.29 按图层的数据组织方法',
    chapter: S3,
    textbookPage: 'p74',
    caption:
      '同一区域的数据按属性类别分成若干图层：等高线图层、街道图层、地下管线图层、建筑物图层。每个图层可以单独显示、隐藏和修改。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-30',
    file: 'fig-5-30.jpg',
    title: '图 5.30 普安县及其周边地区地图',
    chapter: S3,
    textbookPage: 'p75',
    caption:
      '县界、县城、公路、河流、湖泊、山峰等要素叠在同一幅图上。看起来是一张图，实际由 10 个图层组成。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-31',
    file: 'fig-5-31.jpg',
    title: '图 5.31 县界图层显示',
    chapter: S3,
    textbookPage: 'p75',
    caption: '只打开县界图层时看到的内容：只有行政边界，其他要素都不显示。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-32',
    file: 'fig-5-32.jpg',
    title: '图 5.32 县城图层显示',
    chapter: S3,
    textbookPage: 'p75',
    caption: '只打开县城图层时看到的内容：只剩下县城的符号。与图 5.31 对比，可以体会图层开关的作用。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-33',
    file: 'fig-5-33.jpg',
    title: '图 5.33 数字化仪示意',
    chapter: S3,
    textbookPage: 'p76',
    caption:
      '数字化桌通过数据线与计算机连接。台面上标出 X 轴、Y 轴和坐标原点；用鼠标（游标）对准图上的点按下按键，该点的坐标就输入计算机。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-34',
    file: 'fig-5-34.jpg',
    title: '图 5.34 某地土地利用图',
    chapter: S3,
    textbookPage: 'p76',
    caption:
      '要数字化的土地利用图：林地（101）、城镇用地（102）、耕地（103）。图上标出控制点 (0,0) 与 (5.00,5.00)，粗箭头表示数字化仪跟踪输入坐标的顺序和方向。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-35',
    file: 'fig-5-35.jpg',
    title: '图 5.35 深圳城市管网分布',
    chapter: S3,
    textbookPage: 'p78',
    caption:
      '密集的城市供水管网以网格形式分布。要解决居民区供水问题，就要在这样一张图里查管线位置、管径粗细和负荷情况。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-36',
    file: 'fig-5-36.jpg',
    title: '图 5.36 北京城区某快餐店的分布',
    chapter: S3,
    textbookPage: 'p78',
    caption:
      '图上的标记是各快餐店的位置。这类数据库输出图能帮顾客就近选择门店，是 GIS 服务公众生活的一个例子。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-37',
    file: 'fig-5-37.jpg',
    title: '图 5.37 交通事故救援分析',
    chapter: S3,
    textbookPage: 'p79',
    caption:
      '发生交通事故时，救援系统利用道路数据库算出从交警大队到出事地点的最短路径（图中红色路线），为急救抢险争取时间。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-38',
    file: 'fig-5-38.jpg',
    title: '图 5.38 GIS 与 VR 结合的三维显示与分析',
    chapter: S4,
    textbookPage: 'p80',
    caption:
      '三维建筑场景，可以在其中空中漫游；右侧弹出属性表，记录用途、名称、地址、邮编、高度、占地面积、容积率等。它既保留 GIS 的存储、处理、查询、分析能力，又有虚拟现实的界面与交互。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-39',
    file: 'fig-5-39.jpg',
    title: '图 5.39 用户与虚拟世界交互',
    chapter: S4,
    textbookPage: 'p81',
    caption:
      '参与者戴头盔式显示器、数据手套，直接与计算机生成的虚拟世界交互。这是第一种虚拟交互方式。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-40',
    file: 'fig-5-40.jpg',
    title: '图 5.40 通过虚拟世界用户与用户交互',
    chapter: S4,
    textbookPage: 'p81',
    caption:
      '两名参与者通过各自的计算机进入同一个虚拟世界，在虚拟世界里互相协作。这是第二种虚拟交互方式。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-41',
    file: 'fig-5-41.jpg',
    title: '图 5.41 通过虚拟世界与现实世界交互',
    chapter: S4,
    textbookPage: 'p81',
    caption:
      '虚拟世界与现实世界的设备相连，人可以在虚拟世界里操控现实中的设备。这是第三种虚拟交互方式。',
    extraction: EXTRACT,
  },
  {
    id: 'fig-5-42',
    file: 'fig-5-42.jpg',
    title: '图 5.42 一幅从浏览器上显示的 WebGIS 地图',
    chapter: S4,
    textbookPage: 'p81',
    caption:
      '网页浏览器里直接显示的地图，用户不需要安装专业 GIS 软件，就能缩放图形、查询地理信息、打印输出。',
    extraction: EXTRACT,
  },
];

export const FIGURE_MAP: Record<string, Figure> = Object.fromEntries(
  FIGURES.map((f) => [f.id, f]),
);
