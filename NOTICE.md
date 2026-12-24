# 第三方资源与数据说明

MiniGIS 与教学站源代码按 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）** 发布，完整条款见 [LICENSE](./LICENSE)。AGPL 不覆盖第三方库、教材内容、图片、地图底图、外部数据及商标。

## 代码依赖

主要依赖包括 React、React DOM、Zustand、Leaflet、Leaflet Draw、Turf.js、Three.js、GeoTIFF、georaster、shpjs、proj4、JSZip、html2canvas、Express、Vite、TypeScript 等。具体版本以 `pnpm-lock.yaml` 为准，许可证以各依赖包内的 LICENSE 与 package.json 为准。再分发时请保留依赖自身的版权和许可声明。

## 当前随包内容与来源

本仓库**包含五组情景教学数据，不包含任何中国行政边界、全国尺度或省级地图数据**。`public/demo-data/` 仅提供天目山、山核桃、建德、乐山、上海五角场选址五组情景教学数据（共 31 个数据文件，清单见 `sample-manifest.json` 的 31 条 `dataClass: "scenario"` 记录），不含全国/省级行政边界几何、DataV.GeoAtlas 派生几何、按省裁剪栅格或全国尺度地图素材；`region-tree.json` 仅为纯文本名称与代码索引。本仓库不托管地图瓦片。

| 资源 | 来源与性质 | 使用要求 |
| --- | --- | --- |
| `public/demo-data/region-tree.json` | 仅含行政区名称与代码的纯文本筛选索引，不含几何、边界或坐标；市级名称与代码依据 HDX / UN OCHA *China – Subnational Administrative Boundaries* COD-AB v01（2024-02-22）整理，英文名称已对照转为中文名 | 市级名称/代码遵循 HDX 数据集 CC BY-IGO 3.0 许可，来源：https://data.humdata.org/dataset/cod-ab-chn ；`adm2_pcode` 是数据集内部代码，不是 GB/T 2260 行政区划代码；索引仅用于界面筛选 |
| `public/demo-data/` 天目山 / 山核桃情景（6 个文件） | 研究区示意范围面、局地 DEM 及模拟土壤/土地利用栅格（`tianmu_*`、`dem_hangzhou_tianmu.tif`），`dataNature: "ai-derived-sample"`，山核桃情景复用同一组文件 | 免责声明：「AI 处理生成的示例数据，仅供参考，不保证真实性与科学性」；仅用于教学演示 |
| `public/demo-data/` 建德情景（8 个文件） | 局地 DEM、地表覆盖、新安江局地河道、居民点、设施与情景点位、研究区范围面，`dataNature: "ai-derived-sample"`；原始含省级界面的 `jiande_admin.geojson` 已按无省级边界原则剔除 | 免责声明：「AI 处理生成的示例数据，仅供参考，不保证真实性与科学性」；仅用于教学演示 |
| `public/demo-data/` 乐山情景（9 个文件） | 局地 DEM（Copernicus DEM GLO-30，© ESA / Copernicus DEM）、地表覆盖（ESA WorldCover，CC BY 4.0）、研究区范围内 OSM 行政区/河流/道路/居民地裁切数据（地级市/区县级，非省级）、洪水参考点与研究区范围面，`dataNature: "internal-test"` | 内部测试数据，仅供参考；涉及 OSM 的数据须署名 `© OpenStreetMap contributors, ODbL 1.0`（ODbL 1.0）；保留 Copernicus DEM 与 ESA WorldCover 来源说明 |
| `public/demo-data/` 上海五角场选址情景（8 个文件） | 五角场—大学路研究区内地块、道路、地铁、竞品、需求、居住区、限制区与研究区范围面，`dataNature: "ai-derived-sample"` | 免责声明：「AI 处理生成的示例数据，仅供参考，不保证真实性与科学性」；同时保留 `© OpenStreetMap contributors, ODbL 1.0` 署名 |
| `web_learn/public/figures/` | 人教版高中地理选修 7 教材章首页及插图（41 张），已排除未随包提供的插图 | 教材正文与插图的权利归原权利人；公开再分发依据见 [web_learn/NOTICE.md](./web_learn/NOTICE.md)，下游单独复制、商用或修改前仍应自行核对授权范围 |
| `web_learn/public/frontier/` | 前沿专题外部机构图片（5 个文件） | 来源、署名与使用说明见 [web_learn/NOTICE.md](./web_learn/NOTICE.md)；仅用于教学评论和来源说明，不代表相关机构背书 |
| `public/case-study/` | 项目制作与 AI 辅助的教学情景插图（封面、角色、徽章、任务点等） | 仅用于教学情景演示，不代表真实人物、机构或测绘成果；其中未启用情景的图片随原始界面保留 |
| `public/guide/` | 软件操作截图，仅用于界面说明；截图中可能包含卫星影像或示例地图画面 | 截图本身不构成地图数据；使用卫星影像底图时仍须遵守 NASA GIBS 署名与使用要求 |
| `public/diagnosis/expert-avatar.jpg` | 诊断页面头像插图 | 仅用于界面展示 |
| 卫星影像与地形底图（运行时请求） | Esri World Imagery / World Shaded Relief / World Hillshade / World Transportation；NASA EOSDIS GIBS Blue Marble Next Generation / Blue Marble Shaded Relief & Bathymetry | 保留 Esri 与 NASA EOSDIS GIBS 来源与署名；仅请求无行政界线的影像、地形与透明道路瓦片，不叠加边界或地名注记；Esri、NASA 均不背书 |

## 未随本次提交的内容

- 常规分级数据文件、含省级行政边界的文件（如 `jiande_admin.geojson`）、全国主要城市点/河流线/人口密度案例，以及原仓库艺术线稿、`public/globe/` 静态高程等素材均未提交；`public/demo-data/` 仅保留上述五组情景教学数据。
- `art/` 源图、数据生成脚本、验证脚本、设计文档与开发过程文档不属于公开功能代码，不随本次提交。
- 本仓库包含五组情景教学数据，不含任何中国行政边界或全国尺度地图数据；后续也不会添加全国或省级行政边界素材。

## 卫星影像与地形底图

本项目不托管底图瓦片，仅请求以下不含行政界线的公开底图服务：

- **Esri World Imagery**：纯卫星影像，不叠加 `World Boundaries and Places` 等参考层；
- **Esri World Shaded Relief**：纯地形晕渲；
- **Esri World Hillshade**：纯山体阴影；
- **Esri World Transportation**：透明道路网，仅与 `World Shaded Relief` 叠加为道路图；
- **NASA EOSDIS GIBS Blue Marble Next Generation**：自然色影像；
- **NASA EOSDIS GIBS Blue Marble Shaded Relief & Bathymetry**：地形晕渲影像。

Esri 瓦片由用户浏览器直接向 Esri 服务请求并保留 Esri 署名；NASA 瓦片由浏览器向 NASA EOSDIS GIBS 请求并保留 NASA GIBS 署名；Esri、NASA 均不为本项目背书。所有底图均不含国界、省界、行政区划边界、地名注记或边界注记层。

明确不使用：OpenStreetMap 标准瓦片（行政边界已绘制在瓦片中，无法关闭）、Carto 底图（需 API Key 且带注记）、Esri World Street Map / World Topo Map / World Boundaries and Places / World Light Gray Base（瓦片内置边界或地名注记）。

## 商标与背书

项目名称、机构名称、地图服务商和数据提供方名称不构成商标授权，也不表示相关机构为该项目或衍生产品背书。
