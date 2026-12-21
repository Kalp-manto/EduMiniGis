# 第三方资源与数据说明

MiniGIS 与教学站源代码按 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）** 发布，完整条款见 [LICENSE](./LICENSE)。AGPL 不覆盖第三方库、教材内容、图片、地图底图、外部数据及商标。

## 代码依赖

主要依赖包括 React、React DOM、Zustand、Leaflet、Leaflet Draw、Turf.js、Three.js、GeoTIFF、georaster、shpjs、proj4、JSZip、html2canvas、Express、Vite、TypeScript 等。具体版本以 `pnpm-lock.yaml` 为准，许可证以各依赖包内的 LICENSE 与 package.json 为准。再分发时请保留依赖自身的版权和许可声明。

## 当前随包内容与来源

本仓库当前先提供功能性代码，**不包含任何中国地图、中国边界几何、行政区边界图形、地图瓦片或相关地图素材**。示例数据文件暂未随本次提交，后续补充时将同步更新本说明与清单元数据。

| 资源 | 来源与性质 | 使用要求 |
| --- | --- | --- |
| `public/demo-data/region-tree.json` | 仅含行政区名称与代码的纯文本筛选索引，不含几何、边界或坐标；市级名称与代码来自 HDX / UN OCHA *China – Subnational Administrative Boundaries* COD-AB v01（2024-02-22） | 市级名称/代码遵循 HDX 数据集 CC BY-IGO 3.0 许可，来源：https://data.humdata.org/dataset/cod-ab-chn ；`adm2_pcode` 是数据集内部代码，不是 GB/T 2260 行政区划代码；索引仅用于界面筛选 |
| `web_learn/public/figures/` | 人教版高中地理选修 7 教材章首页及插图（41 张），已排除未随包提供的插图 | 教材正文与插图的权利归原权利人；公开再分发依据见 [web_learn/NOTICE.md](./web_learn/NOTICE.md)，下游单独复制、商用或修改前仍应自行核对授权范围 |
| `web_learn/public/frontier/` | 前沿专题外部机构图片（5 个文件） | 来源、署名与使用说明见 [web_learn/NOTICE.md](./web_learn/NOTICE.md)；仅用于教学评论和来源说明，不代表相关机构背书 |
| `public/case-study/` | 项目制作与 AI 辅助的教学情景插图（封面、角色、徽章、任务点等） | 仅用于教学情景演示，不代表真实人物、机构或测绘成果；其中未启用情景的图片随原始界面保留 |
| `public/guide/` | 软件操作截图，仅用于界面说明；截图中可能包含在线底图或示例地图画面 | 截图本身不构成地图数据；使用在线底图时仍须遵守对应服务商条款与署名要求 |
| `public/diagnosis/expert-avatar.jpg` | 诊断页面头像插图 | 仅用于界面展示 |

## 未随本次提交的内容

- 示例数据文件（`public/demo-data/` 下的数据文件、`public/art/`、`public/globe/` 等）暂未提交；后续仅补充来源、许可和署名清晰的素材。
- `art/` 源图、数据生成脚本、验证脚本、设计文档与开发过程文档不属于公开功能代码，不随本次提交。
- 本仓库不包含任何中国地图或中国行政区划边界数据；后续也不会添加此类地图素材。

## 在线底图

本项目不托管在线底图。Esri、OpenStreetMap、Carto、OpenTopoMap、天地图等服务由用户浏览器直接请求，使用时应遵守各服务商条款、署名与配额要求。天地图 token 由用户自行配置。

## 商标与背书

项目名称、机构名称、地图服务商和数据提供方名称不构成商标授权，也不表示相关机构为该项目或衍生产品背书。
