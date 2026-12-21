/**
 * “GIS 科创前沿”拓展资料。
 *
 * 编写口径：
 * - 事实性表述对应 SOURCES 中的论文、标准或官方资料；
 * - 不把研究原型、建设目标写成已经全面实现的能力；
 * - 配图来自所列机构页面，仅用于课堂评论与教学，不冒充自制数据成果；
 * - accessedAt 为本轮检索核验日期（2026-12-13）。
 */

export interface FrontierSource {
  id: string;
  index: number;
  title: string;
  author: string;
  year: string;
  type: '论文' | '标准' | '官方资料';
  url: string;
  doi?: string;
  usedFor: string;
}

export const FRONTIER_UPDATED = '2026-12-13';

export const SOURCES: FrontierSource[] = [
  {
    id: 'geoai-editorial',
    index: 1,
    title: 'GeoAI: spatially explicit artificial intelligence techniques for geographic knowledge discovery and beyond',
    author: 'Janowicz, K.; Gao, S.; McKenzie, G.; Hu, Y.; Bhaduri, B.',
    year: '2020',
    type: '论文',
    url: 'https://doi.org/10.1080/13658816.2019.1684500',
    doi: '10.1080/13658816.2019.1684500',
    usedFor: 'GeoAI 的空间显式特征与地理知识发现',
  },
  {
    id: 'prithvi',
    index: 2,
    title: 'Prithvi-EO-2.0: A Versatile Multi-Temporal Foundation Model for Earth Observation Applications',
    author: 'Szwarcman, D.; Roy, S.; Fraccaro, P.; et al.',
    year: '2024/2026',
    type: '论文',
    url: 'https://arxiv.org/abs/2412.02732',
    doi: '10.48550/arXiv.2412.02732',
    usedFor: '420 万 HLS 时序样本、30 m、时序与位置编码及下游任务',
  },
  {
    id: 'ibm-prithvi',
    index: 3,
    title: "Photos: How IBM and NASA’s new geospatial model is changing our view of the world",
    author: 'IBM Research；Kim Martineau',
    year: '2024',
    type: '官方资料',
    url: 'https://research.ibm.com/blog/prithvi2-geospatial',
    usedFor: '玻利维亚森林变化、瓦伦西亚洪水与城市热岛案例及配图',
  },
  {
    id: 'destine',
    index: 4,
    title: 'Destination Earth (DestinE) — digital model of the Earth',
    author: 'European Commission, Shaping Europe’s digital future',
    year: '检索于 2026',
    type: '官方资料',
    url: 'https://digital-strategy.ec.europa.eu/en/policies/destination-earth',
    usedFor: '全球地球系统数字模型、自然过程与人类活动相互作用及适应目标',
  },
  {
    id: 'destine-phase3',
    index: 5,
    title: 'Third phase of Destination Earth confirmed',
    author: 'ECMWF',
    year: '2026',
    type: '官方资料',
    url: 'https://www.ecmwf.int/en/about/media-centre/news/2026/third-phase-destination-earth-confirmed',
    usedFor: '气候适应、极端天气数字孪生与数字孪生引擎；第三阶段时间和配图',
  },
  {
    id: 'res3d',
    index: 6,
    title: '实景三维中国2025年初步建成',
    author: '中国政府网 / 光明日报',
    year: '2024',
    type: '官方资料',
    url: 'https://www.gov.cn/lianbo/bumen/202408/content_6971339.htm',
    usedFor: '实景三维中国的定义、建设目标、量测分析能力与应用场景',
  },
  {
    id: 'res3d-cases',
    index: 7,
    title: '2024年实景三维数据赋能高质量发展创新应用典型案例发布',
    author: '自然资源部、国家数据局',
    year: '2024',
    type: '官方资料',
    url: 'https://www.mnr.gov.cn/dt/ywbb/202408/t20240830_2856475.html',
    usedFor: '60 个典型案例与灾害、规划等应用方向',
  },
  {
    id: 'gee',
    index: 8,
    title: 'Google Earth Engine: Planetary-scale geospatial analysis for everyone',
    author: 'Gorelick, N.; Hancher, M.; Dixon, M.; Ilyushchenko, S.; Thau, D.; Moore, R.',
    year: '2017',
    type: '论文',
    url: 'https://doi.org/10.1016/j.rse.2017.06.031',
    doi: '10.1016/j.rse.2017.06.031',
    usedFor: '云端行星尺度地理空间分析平台的原始论文',
  },
  {
    id: 'stac',
    index: 9,
    title: 'STAC: SpatioTemporal Asset Catalogs',
    author: 'STAC 社区 / Radiant Earth',
    year: '规范站点，检索于 2026',
    type: '标准',
    url: 'https://stacspec.org/en',
    usedFor: '以统一结构描述、索引和发现时空资产；Item、Catalog、Collection 等概念',
  },
  {
    id: 'ogc-features',
    index: 10,
    title: 'OGC API — Features',
    author: 'Open Geospatial Consortium',
    year: '标准页面，检索于 2026',
    type: '标准',
    url: 'https://www.ogc.org/standards/ogcapi-features/',
    usedFor: '通过 Web API 创建、修改和查询地理要素',
  },
  {
    id: 'sensorthings',
    index: 11,
    title: 'OGC SensorThings API 2.0（23-019）',
    author: 'Open Geospatial Consortium；Hylke van der Schaaf（编辑）',
    year: '2026',
    type: '标准',
    url: 'https://docs.ogc.org/is/23-019/23-019.html',
    usedFor: '传感设备、观测、数据与应用之间的开放地理空间互联；HTTP 与 MQTT 绑定',
  },
  {
    id: 'copernicus',
    index: 12,
    title: 'Access to data — Copernicus',
    author: 'European Commission / Copernicus',
    year: '官方页面，检索于 2026',
    type: '官方资料',
    url: 'https://www.copernicus.eu/en/access-data',
    usedFor: 'Sentinel 观测、地面段、数据档案、云存储与访问门户的关系及配图',
  },
  {
    id: 'ogc-stac',
    index: 13,
    title: 'SpatioTemporal Asset Catalog (STAC) — OGC standards page',
    author: 'Open Geospatial Consortium',
    year: '标准页面，检索于 2026',
    type: '标准',
    url: 'https://www.ogc.org/standards/stac/',
    usedFor: 'STAC 对影像、无人机、雷达、点云、LiDAR、DEM、矢量与机器学习标签等资产的覆盖',
  },
];

export interface FrontierImage {
  src: string;
  alt: string;
  caption: string;
  credit: string;
  sourceUrl: string;
  /** 许可仅记录已核验或页面声明的情况；未核实时明确写“使用条款待复核”。 */
  license: string;
}

export interface FrontierDirection {
  id: string;
  number: string;
  en: string;
  title: string;
  subtitle: string;
  textbook: string;
  citations: number[];
  lead: string;
  points: Array<{ title: string; text: string }>;
  example: { label: string; text: string; citation: number };
  myth: string;
  image?: FrontierImage;
  diagram: 'geoai' | 'twin' | 'cloud' | 'realtime';
}

export const DIRECTIONS: FrontierDirection[] = [
  {
    id: 'geoai',
    number: '01',
    en: 'GEOAI + FOUNDATION MODELS',
    title: 'GeoAI：让模型理解“空间位置”',
    subtitle: '从手工分类到遥感基础模型，改变的是特征提取与知识发现的方式。',
    textbook: '连接教材：第一节 矢量/栅格 · 第二节 叠加分析与专题制图',
    citations: [1, 2, 3],
    lead:
      'GeoAI 是人工智能与地理空间科学的交叉方向。它不只是把地图图片交给神经网络，还要显式处理位置、距离、尺度、空间关系与地理过程。研究综述把“空间显式”的方法视为 GeoAI 服务地理知识发现的关键。[1]',
    points: [
      {
        title: '遥感基础模型',
        text:
          'Prithvi-EO-2.0 使用 NASA HLS 数据的 420 万个全球时序样本预训练，数据为 30 m 分辨率，并加入时间与位置编码。论文报告其在 GEO-Bench 等任务上的改进；这些数值属于特定基准，不等于任意地区都能达到同样精度。[2]',
      },
      {
        title: '下游任务要微调与验证',
        text:
          '洪水范围、火烧迹地、土地覆盖、作物与生态系统监测等任务，可以在预训练模型上用本地样本微调。训练标签质量、云与季节差异、研究区迁移和空间泄漏仍会影响结果，必须用独立样本与地面资料检验。[2][3]',
      },
    ],
    example: {
      label: '真实研究案例',
      text:
        'IBM Research 展示了 Prithvi 在玻利维亚森林变化、西班牙瓦伦西亚洪水和巴尔的摩城市热岛中的应用。森林案例用时间序列表现树冠覆盖变化；洪水案例结合 Sentinel-1 雷达与 Sentinel-2 光学数据，以减少云雨对光学观测的影响。[3]',
      citation: 3,
    },
    myth: '“AI 自动识别的图就是最终事实。” 错。模型输出是待验证的专题结果；训练区、分辨率、时相和分类体系都会改变边界与面积。',
    image: {
      src: '/frontier/geoai-amazon.webp',
      alt: 'IBM Prithvi 用于玻利维亚森林变化研究的时间序列案例动图',
      caption:
        '玻利维亚亚马孙地区的森林变化案例：IBM 研究人员用 Prithvi 相关方法估算树冠高度，时间跨度为 2016—2024 年。此处展示压缩后的案例动图，用于说明“多时相观测 + AI”，不是课堂制作的土地覆盖图。',
      credit: 'Image courtesy of Thomas Brunschwiler and Levente Klein / IBM Research；取自 IBM Research 报道。',
      sourceUrl: 'https://research.ibm.com/blog/prithvi2-geospatial',
      license: '版权归原作者/机构；本页仅作课堂教学评论与来源说明，其他复用需按原页面条款核实。',
    },
    diagram: 'geoai',
  },
  {
    id: 'twin',
    number: '02',
    en: '3D REAL-SCENE + DIGITAL TWINS',
    title: '实景三维与数字孪生：从“看见”到“模拟”',
    subtitle: '三维场景提供空间基底，实时数据与模型让数字世界能够参与推演。',
    textbook: '连接教材：第二节 数字地形模型 · 第三节 图层与数据库 · 第四节 虚拟 GIS',
    citations: [4, 5, 6, 7, 11],
    lead:
      '实景三维中国被定义为对现实中国的真实、立体、时序化反映，通过“人机兼容、物联感知、泛在服务”关联数字空间与现实空间；它不仅用于展示，还包括精细量测、地理空间统计分析和辅助决策。[6]',
    points: [
      {
        title: '三维不等于数字孪生',
        text:
          '精细的城市模型可以只是静态场景。数字孪生还需要与现实对象持续关联的数据、状态更新，以及用于模拟、预测或“如果……会怎样”的模型。欧盟 Destination Earth 的目标是监测、模拟和预测自然现象与人类活动的相互作用。[4]',
      },
      {
        title: '地球系统尺度的孪生',
        text:
          'Destination Earth 已建设气候变化适应、极端天气影响两类数字孪生和数字孪生引擎。ECMWF 2026 年公告说明，第三阶段（2026 年 6 月至 2028 年 6 月）将继续运行和演进这些系统，并推进 AI 地球系统模型与 AI-ready 数据。[5]',
      },
      {
        title: '国内应用从基底走向场景',
        text:
          '2024 年自然资源部、国家数据局发布 60 个实景三维创新应用典型案例，覆盖地质灾害、国土空间规划等方向。政府报道同时列出灾害防治、历史文化保护、耕地保护等应用；案例数量和应用目录是 2024 年发布口径。[7][6]',
      },
    ],
    example: {
      label: '课堂辨析',
      text:
        '同一座城市的倾斜摄影模型、地下管线数据库和积水传感器可以组成三维基底；只有接入降雨、管网与水位数据，并运行经过率定的淹水模型，才进一步接近可用于情景推演的数字孪生。',
      citation: 4,
    },
    myth: '“画面越逼真，模拟结果越可靠。” 错。视觉真实不等于高程、拓扑、传感器数据和物理模型准确；孪生结果同样需要不确定性说明与实测验证。',
    image: {
      src: '/frontier/destine-earth.webp',
      alt: 'Destination Earth 高分辨率全球云系模拟可视化',
      caption:
        '欧盟 Destination Earth 的全球云系模拟可视化。原图说明为 5 km 分辨率模拟，展示液态与冰水分布；它是科学数据的渲染，不是普通卫星照片，也不能直接当作某一天的实时天气预报。',
      credit: 'Created by Andreas Mueller, ECMWF；Destination Earth Initiative， acknowledgement to EuroHPC JU；Credit: ECMWF Destination Earth。',
      sourceUrl: 'https://www.ecmwf.int/en/about/media-centre/news/2026/third-phase-destination-earth-confirmed',
      license: 'ECMWF / Destination Earth 版权所有；本页保留署名与来源，其他复用请核对 ECMWF 使用条款。',
    },
    diagram: 'twin',
  },
  {
    id: 'cloud',
    number: '03',
    en: 'CLOUD-NATIVE GEOSPATIAL',
    title: '云原生 GIS：把数据目录搬到网上',
    subtitle: '从“下载整幅影像”到“按时间、位置和波段取用分析数据”。',
    textbook: '连接教材：第三节 按图幅/按图层组织 · 第四节 WebGIS · 第二节 专题输出',
    citations: [8, 9, 10, 12, 13],
    lead:
      'Google Earth Engine 在 2017 年提出面向所有人的行星尺度地理空间分析平台，核心是把海量数据与云端计算结合，减少个人计算机存储和处理大规模影像的门槛。[8] 今天的“云原生”还强调统一的时空资产描述、按需访问和开放 API。',
    points: [
      {
        title: 'STAC：给时空资产一套共同语言',
        text:
          'STAC 规范用统一结构描述和编目某一地点、某一时间的地球观测文件。STAC Item 是核心原子单元，以 GeoJSON 要素加上时间与链接表达资产；其覆盖范围已从卫星影像扩展到雷达、点云、LiDAR、DEM、矢量和机器学习标签等。[9][13]',
      },
      {
        title: 'Web API：按需要查询要素',
        text:
          'OGC API Features 提供在 Web 上创建、修改和查询地理要素的构建块；OGC API 系列按模块组织，便于把地图、要素等能力组合进现有系统。[10] 这使浏览器和脚本可以使用同一套服务，而不必为每种数据格式安装专用客户端。',
      },
      {
        title: '数据门户连接云端处理',
        text:
          'Copernicus 的数据访问体系包括 Sentinel 卫星、地面段、长期归档、云存储和不同用途的访问门户。官方资料同时说明，CDSE 提供数据发现、可视化、下载以及按需处理和云处理环境。[12]',
      },
    ],
    example: {
      label: '研究方式变化',
      text:
        '研究一个湖区的多年变化时，可以先用 STAC 按空间范围、时间和云量筛选影像，再在云端计算指数与时间序列，最后只把统计结果或专题图带回本地。它减少重复下载，但不自动解决辐射校正、云污染、分辨率和可比性问题。',
      citation: 9,
    },
    myth: '“上云以后就不需要管理数据了。” 错。坐标参考、时间、单位、云量、分辨率、许可与复现实验记录仍然必须由分析者核查。',
    image: {
      src: '/frontier/copernicus-untersee.webp',
      alt: 'Sentinel-2 拍摄的德国与瑞士之间 Untersee 低水位卫星影像，2026 年 10 月 12 日',
      caption:
        'Copernicus 数据访问页面使用的 Sentinel-2 影像：2026 年 10 月 12 日，德国与瑞士之间的 Untersee 低水位。图中信息可用于理解“同一地点的长时间序列观测”；单幅图不能单独证明长期气候变化。',
      credit: 'Copernicus Programme / Sentinel-2；图片来自 European Commission Copernicus 数据访问页。',
      sourceUrl: 'https://www.copernicus.eu/en/access-data',
      license: 'Copernicus 数据与信息按其官方数据/信息许可使用；商标与标识另受许可约束，详见来源页的版权说明。',
    },
    diagram: 'cloud',
  },
  {
    id: 'realtime',
    number: '04',
    en: 'LIVE SENSORS + SPATIAL SERVICES',
    title: '实时感知与 WebGIS：地图成为事件界面',
    subtitle: '传感器、位置与标准协议，让地图从“结果展示”走向“现场更新”。',
    textbook: '连接教材：第一节 地理数据的时态特征 · 第二节 空间查询 · 第三节 数据库',
    citations: [10, 11, 12],
    lead:
      'WebGIS 把地理信息服务放到浏览器与网络应用中，而实时传感器网络进一步让地图能够随观测更新。OGC SensorThings API 2.0 提供开放、具有地理空间能力的统一方式，连接传感器数据生产设备、数据与应用，并包含 HTTP 和 MQTT 绑定。[11]',
    points: [
      {
        title: '传感器不只是一个点',
        text:
          '一个监测站至少包含位置、传感器或观测过程、观测时间、观测值与单位等信息。SensorThings 的数据模型基于观测、测量与采样相关标准，使不同厂商的设备和应用能够以统一方式描述与检索这些信息。[11]',
      },
      {
        title: '从“人找数据”到“事件驱动”',
        text:
          'HTTP 适合查询站点、历史观测与元数据，MQTT 适合发布/订阅实时消息。二者结合后，水位、雨量或空气质量的变化可以触发地图符号、空间查询和预警流程；是否预警、阈值如何设定仍属于业务规则与公共安全决策。',
      },
      {
        title: '与云端数据和 Web API 协同',
        text:
          '卫星遥感提供面状观测，地面传感器提供连续的点位观测，OGC API Features 等服务管理地理要素。多源数据可以在统一的空间基准下互补，但时间同步、设备故障、空间代表性与传输延迟必须记录。[10][12]',
      },
    ],
    example: {
      label: '校园可迁移案例',
      text:
        '若在校园不同位置布置气温或土壤湿度传感器，可用统一字段记录站点编号、经纬度、观测时间、数值与单位，再在地图上按时间播放。课堂演示可以用手工录入的模拟数据，但必须明确标注“教学模拟”，不能冒充真实监测。',
      citation: 11,
    },
    myth: '“地图上的红点闪烁就代表灾害已经确认。” 错。实时数据可能有缺测、异常和延迟；预警需要质量控制、阈值依据、复核机制与责任流程。',
    diagram: 'realtime',
  },
];

export const RESEARCH_TASKS = [
  {
    id: 'task-ai',
    tag: 'A / 遥感与 AI',
    title: '同一地区、两个时相的变化证据',
    question: 'AI 变化检测给出的“变化区”，有多少能被前后影像或其他资料支持？',
    steps: ['选择同一季节或相近时相的两景影像', '记录分辨率、云量与预处理方式', '抽取 20 个变化/未变化样本人工复核', '列出误判类型与不确定区域'],
    output: '一张对照图 + 样本复核表 + 一段误差说明。不得只交面积数字。',
    sourceIds: [2, 3],
  },
  {
    id: 'task-twin',
    tag: 'B / 三维与孪生',
    title: '给“数字孪生”画一条能力边界',
    question: '一个三维校园场景要增加哪些数据和模型，才能支持暴雨积水情景推演？',
    steps: ['列出建筑、地形、管网与传感器对象', '区分静态底座、实时状态和预测模型', '标出缺失的高程、管径、水位与率定资料', '说明模型结果不能用于哪些决策'],
    output: '一张“对象—数据—更新频率—用途”表 + 系统结构图。',
    sourceIds: [4, 5, 6],
  },
  {
    id: 'task-cloud',
    tag: 'C / 云原生数据',
    title: '为一次湖区变化研究建立数据目录',
    question: '怎样让别人能够复现你选中的影像与处理过程？',
    steps: ['记录空间范围、时间范围与资产 ID', '记录坐标参考、分辨率、波段和云量', '保留筛选条件、指数公式与统计区间', '附上数据来源和访问日期'],
    output: '一份 STAC 风格的元数据卡（无需真正部署服务器）。',
    sourceIds: [8, 9, 12],
  },
  {
    id: 'task-sensor',
    tag: 'D / 实时感知',
    title: '设计一个可核验的校园监测站',
    question: '观测值在什么时间、什么位置、由什么设备测得？',
    steps: ['设计站点、传感器、观测时间和单位字段', '加入缺测、异常值与设备编号', '写一条“超过阈值后先复核”的处置流程', '区分实测、模拟和人工补录数据'],
    output: '一张观测数据表 + 一张站点地图 + 数据质量说明。',
    sourceIds: [10, 11],
  },
];

export const IMAGE_CREDITS = DIRECTIONS.filter((d) => d.image).map((d) => ({
  direction: d.title,
  ...d.image!,
}));
