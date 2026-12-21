/** 第一节 什么是 GIS（教材 p56–p61） */
import type { LearnPage } from '../types.ts';

export const S1_PAGES: LearnPage[] = [
  {
    id: 'ch5-start',
    sectionId: 's1',
    sectionTitle: '第五章 导语',
    title: '数字时代的产物——地理信息系统（GIS）',
    textbookPages: 'p55',
    blocks: [
      {
        kind: 'lead',
        text: '地理信息系统（GIS）是一种重要的信息系统。它具有采集、存储、管理、分析、建模和描述地理数据的功能。GIS 与国家经济建设和社会事业发展等密切相关。',
      },
      { kind: 'figure', figureId: 'fig-cover' },
      { kind: 'heading', text: '本章学习目标' },
      {
        kind: 'list',
        items: [
          '熟悉 GIS 的基本构成。',
          '认识 GIS 的基本功能。',
          '了解地图数字化的基本方法。',
          '认识 GIS 的数据库及其建立。',
          '尝试应用 GIS 软件。',
        ],
      },
      {
        kind: 'note',
        title: '关键词',
        text: '地理信息系统　地理数据　数据组织　数据管理　地图数字化　GIS 数据库　空间查询　空间分析　虚拟 GIS　WebGIS',
      },
    ],
  },
  {
    id: 's1-map-to-digital',
    sectionId: 's1',
    sectionTitle: '第一节 什么是 GIS',
    title: '从模拟地图到电子地图',
    textbookPages: 'p56',
    blocks: [
      {
        kind: 'quote',
        text: '[[gis]]既是管理和分析地理数据的应用技术，又是跨越地球科学、信息科学和空间科学的应用基础学科。GIS 由计算机硬件、软件等组成，用以支持地理数据的输入、管理、处理、分析和输出。',
        source: '教材 p56 引言',
        side: true,
      },
      {
        kind: 'p',
        text: '常规的地图一般绘制在纸张等介质上，这种地图统称为模拟地图。模拟地图制图工艺过程复杂，成图周期长，不易保存和及时更新。自 20 世纪 60 年代以来，随着计算机技术的发展，人们开始用数字化方法来制作地图，产生了电子地图。',
      },
      { kind: 'figure', figureId: 'fig-5-1' },
      {
        kind: 'p',
        text: '电子地图与模拟地图相比，具有很多优势。首先，电子地图以计算机屏幕为显示设备，以存储器为存储设备，易于保存和更新；其次，电子地图动态生成，表达方法多种多样；再次，电子地图缩放自如，便于浏览地理信息；最后，电子地图与数据库相连接，具有查询、计算和统计、分析功能。',
      },
    ],
  },
  {
    id: 's1-make-digital-map',
    sectionId: 's1',
    sectionTitle: '第一节 什么是 GIS',
    title: '电子地图是怎么做出来的',
    textbookPages: 'p57',
    blocks: [
      {
        kind: 'p',
        text: '制作电子地图分两步进行。第一步，利用数字化仪把模拟地图的图形转换为数据；第二步，将图形数据通过计算机软件显示在计算机屏幕上。',
      },
      { kind: 'carousel', figureIds: ['fig-5-2', 'fig-5-3'] },
      {
        kind: 'p',
        text: '电子地图虽然只是地图大家庭中的一员，但是它的数字化表示和图形管理方法，为地理数据的输入和输出提供了依据，而且其制图系统也是 GIS 产品输出的重要组成部分。因此，它的原理和技术为 GIS 的诞生和发展奠定了重要基础。',
      },
      { kind: 'note', title: '教材思考题', text: '电子地图与模拟地图相比较，有哪些优点？', side: true },
    ],
  },
  {
    id: 's1-what-is-gis',
    sectionId: 's1',
    sectionTitle: '第一节 什么是 GIS',
    title: '地理信息系统由哪几部分组成',
    textbookPages: 'p58',
    blocks: [
      {
        kind: 'quote',
        text: '地理信息系统是以数据库为基础，在计算机软硬件支持下，对地理数据进行输入、存储、管理、处理、分析和输出的计算机技术系统。它一般由计算机系统、地理数据和应用人员三部分组成。',
        source: '教材 p58',
        side: true,
      },
      { kind: 'figure', figureId: 'fig-5-4' },
      { kind: 'heading', text: '（一）计算机系统——GIS 的核心' },
      { kind: 'p', text: 'GIS 的计算机系统包括硬件系统和软件系统。' },
      {
        kind: 'p',
        text: '硬件系统用以存储、处理、传输和显示地理数据，其基本设备包括输入设备、处理设备和输出设备三部分。其中，输入设备包括数字化仪和扫描仪等；处理设备有服务器和工作站；输出设备有绘图机和打印机等。',
      },
      {
        kind: 'p',
        text: '软件系统用于执行 GIS 的各种操作，包括地理数据的采集、输入、处理，数据库建立与管理，空间分析，产品制作与输出等。',
      },
      { kind: 'figure', figureId: 'fig-5-5' },
    ],
  },
  {
    id: 's1-geo-data',
    sectionId: 's1',
    sectionTitle: '第一节 什么是 GIS',
    title: '地理数据：GIS 的操作对象',
    textbookPages: 'p59–p60',
    blocks: [
      { kind: 'heading', text: '（二）地理数据——GIS 的操作对象' },
      {
        kind: 'p',
        text: '地理数据是地球表层所有涉及地理位置的事物和现象的数字表达。它是 GIS 的操作对象，也是 GIS 数据库的主要内容。将地理数据作为操作对象，是 GIS 区别于其他信息系统的主要标志。',
      },
      { kind: 'p', text: '地理数据具有定位、属性和时态三个基本特征。' },
      {
        kind: 'p',
        text: '地理数据具有定位特征。计算机能识别的地理事物和现象，常有两种表达定位特征的方法，一种是[[vector]]数据表达法，另一种是[[raster]]数据表达法。',
      },
      { kind: 'figure', figureId: 'fig-5-6' },
      {
        kind: 'p',
        text: '在矢量数据表达法中，地理事物和现象的位置和分布采用点、线、面表达，与它们在地图上的表示方法相似，每一个地理事物和现象的定位数据就是这些点、线、面的坐标数值。在栅格数据表达法中，空间被规则地划分为网格单元，地理事物和现象的位置和分布由它们占据的网格单元来定义。',
      },
      { kind: 'concept', conceptId: 'vector-raster' },
      {
        kind: 'p',
        text: '地理数据的[[attribute]]特征，即地理事物和现象的定性和定量指标，例如居民点的人口数、河流的长度、湖泊的面积等；时态特征，即地理事物和现象发生变化的时刻或时段。',
      },
      { kind: 'p', text: '综上所述，地理数据表示地理事物和现象的定位、定性和时态等信息。' },
      {
        kind: 'note',
        title: '教材活动',
        text: '1. 试用自己的语言描述地理数据的基本特征。2. 试用矢量和栅格两种方法表示图 5.7 中的地理事物的位置和分布，图中数字表示它们的编码。',
      },
      { kind: 'figure', figureId: 'fig-5-7' },
    ],
  },
  {
    id: 's1-people',
    sectionId: 's1',
    sectionTitle: '第一节 什么是 GIS',
    title: '应用人员：GIS 最活跃的因素',
    textbookPages: 'p60–p61',
    blocks: [
      { kind: 'heading', text: '（三）应用人员——GIS 最活跃的因素' },
      {
        kind: 'p',
        text: '无论计算机和 GIS 技术如何发展，人在 GIS 的构成中仍处于主导地位，而且始终是 GIS 最活跃的因素。GIS 应用人员主要有以下几类。',
      },
      {
        kind: 'list',
        items: [
          '系统分析员。从全局观点出发，对 GIS 用户进行需求调查，确定 GIS 的功能，提出各种可行方案，为系统设计提供依据。',
          '系统设计员。根据用户需求，确定系统的开发目标、任务、总体结构和功能，完成 GIS 设计方案，为专家论证提供依据。',
          '系统开发员。根据 GIS 设计方案，开发出 GIS 软件。',
          '数据生产者。根据数据库设计的要求，调查和选择 GIS 数据源，进行数据的采集、处理，最后提供符合质量标准的地理数据。',
          '应用分析员。对具体地理问题进行分析，提出可行的 GIS 应用方案，以解决地理问题。',
          '系统管理员。对 GIS 计算机系统进行管理和维护，更新 GIS 数据库，保证系统的正常运行。',
        ],
      },
      {
        kind: 'note',
        title: '课堂想一想',
        text: '教材把应用人员分成上面几类。做一次完整的空间分析，通常要用到其中哪几类人的成果？',
        side: true,
      },
    ],
  },
];
