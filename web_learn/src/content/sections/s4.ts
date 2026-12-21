/** 第四节 GIS 的发展（教材 p80–p82） */
import type { LearnPage } from '../types.ts';

export const S4_PAGES: LearnPage[] = [
  {
    id: 's4-virtual-gis',
    sectionId: 's4',
    sectionTitle: '第四节 GIS 的发展',
    title: '虚拟 GIS',
    textbookPages: 'p80',
    blocks: [
      {
        kind: 'quote',
        text: '自 20 世纪 60 年代世界上诞生第一个 GIS——加拿大地理信息系统以来，GIS 已从一门技术发展为独立的新兴学科。虚拟 GIS 和 WebGIS 是这门学科中的两个热门研究领域。',
        source: '教材 p80 引言',
        side: true,
      },
      { kind: 'heading', text: '虚拟 GIS' },
      {
        kind: 'p',
        text: '虚拟 GIS 是虚拟现实（Virtual Reality，简称 VR）技术与 GIS 的结合，是一种以地球为研究对象的虚拟现实技术，也是 GIS 的一个新兴分支。',
      },
      {
        kind: 'p',
        text: '虚拟现实一般是由软件（三维物体建模）、硬件（头盔式显示器、数据手套、三维鼠标等）和参与者共同组成的人机交互系统。在该系统中，参与者可以通过多种感觉方式（视觉、听觉、触觉等）与计算机产生的立体影像进行交互作用。例如，可以在虚拟的立体场景中漫游、创建或移动虚拟物体等，其感觉和体验就如同在现实世界一样。图 5.38 是三维 GIS 与虚拟现实结合的实例，它既具有传统 GIS 的特点，如数据的存储、处理、查询和分析，又具有虚拟现实界面、空中漫游和交互功能。',
      },
      { kind: 'figure', figureId: 'fig-5-38', span: 'wide' },
    ],
  },
  {
    id: 's4-webgis',
    sectionId: 's4',
    sectionTitle: '第四节 GIS 的发展',
    title: '三种虚拟交互方式与 WebGIS',
    textbookPages: 'p81',
    blocks: [
      {
        kind: 'p',
        text: '利用虚拟 GIS 技术，可以建立三种虚拟交互操作方式。第一种是用户与由计算机创建的虚拟世界之间的交互。例如用于军事演示的虚拟 GIS，用户除了在虚拟场景中行走运动外，还可以查询场景中虚拟的飞机、坦克等物体。第二种是通过虚拟世界实现用户与用户之间的交互。例如城市规划工作可以利用虚拟 GIS 建立虚拟城市模型，使多个设计师同时参与协同设计和规划工作。第三种是通过虚拟世界与现实世界之间的交互。例如，将虚拟 GIS 与智能控制设备相结合，远程操控机器人进行科学探险等。',
      },
      { kind: 'figure', figureId: 'fig-5-39' },
      { kind: 'figure', figureId: 'fig-5-40' },
      { kind: 'figure', figureId: 'fig-5-41' },
      { kind: 'heading', text: 'WebGIS' },
      {
        kind: 'p',
        text: '飞速发展的因特网（Internet）技术不但改变了人们的生活方式，同时也对 GIS 的进一步发展提出了新的要求。例如，如何以因特网来构建新一代的 GIS 系统？如何在因特网上发布供大众使用的地理信息？等等。这些要求促进了 WebGIS 的发展。图 5.42 是一幅从 Web 浏览器上获得的地图，在这幅图上，用户可以进行图形缩放、地理信息查询和打印输出等交互操作。',
      },
      { kind: 'figure', figureId: 'fig-5-42' },
    ],
  },
  {
    id: 's4-webgis-features',
    sectionId: 's4',
    sectionTitle: '第四节 GIS 的发展',
    title: 'WebGIS 让地理信息走向公众',
    textbookPages: 'p82',
    blocks: [
      {
        kind: 'p',
        text: 'WebGIS 是 GIS 和因特网技术相结合产生的一项新技术。它具有更广泛的数据访问范围、不需要配备昂贵的专业 GIS 软件以及操作简单等优点。只要使用通用的 Web 浏览器，用户就可以访问因特网上提供 GIS 数据服务的网站，例如 Map Quest 和图行天下等，获得包括交通、旅游、餐饮、娱乐、房地产、购物等与空间位置有关的信息服务，使地理信息真正成为整个社会的共同财富，为人类造福。',
      },
      {
        kind: 'note',
        title: '教材活动',
        text: '试从图行天下网站，选择浏览 1～2 个你想去的中国大城市地图，查询宾馆、车站等设施，安排你去该城市旅游的路线和参观计划。',
      },
      {
        kind: 'note',
        title: '本章小结',
        side: true,
        text: '第五章从「什么是 GIS」讲到「GIS 的基本功能」「GIS 的数据库及其应用」，最后看「GIS 的发展」。四节连起来是一条线：认识它 → 会用它的四项功能 → 管好它的数据 → 看它往哪里发展。',
      },
    ],
  },
];
