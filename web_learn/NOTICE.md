# 第三方资源与教学素材说明

教学站源代码按 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）** 发布，完整条款见 [LICENSE](./LICENSE)。AGPL 不覆盖第三方库、教材内容、图片、商标及其他外部资源的原有权利。

## 代码依赖

依赖及精确版本以 `pnpm-lock.yaml` 和各依赖包内的 LICENSE 为准。主要组件包括：

- React、React DOM — MIT
- Express、dotenv — MIT
- Vite、TypeScript、tsx、@vitejs/plugin-react — MIT / Apache-2.0（以各包 LICENSE 为准）

发布或再分发依赖时，应保留依赖包内的版权与许可声明。

## 教材正文与插图

- 教材：人教版《普通高中课程标准实验教科书·地理·选修7·地理信息技术应用》第五章。
- `src/content/book.ts`、`src/content/sections/s1.ts` 至 `s4.ts` 含章节内容、原文引用、活动与表格转录。
- `public/figures/` 含 41 张从教材扫描页裁切的章首页及插图；`src/content/figures.ts` 保留图名、章节与印刷页码。部分未随仓库提供的插图已从清单与正文中移除。
- 项目负责人已于 **2026-12-13** 确认上述教材正文与图片具备随本开源包公开再分发的条件，因此本次全部保留。
- 原始教材 PDF、裁切工程、校对图、设计报告和维护日志不属于本交付目录。下游修改、商用或单独复用这些内容时，仍应遵守原权利人的要求并自行核对授权范围；不得把 AGPL 声明解释为对教材权利的转移。

## 前沿专题与外部机构图片

`src/content/frontier.ts` 已列出论文、标准和官方资料的标题、作者、链接、用途及图片署名。`public/frontier/` 的 5 个文件对应以下来源：

| 资源 | 来源 | 说明 |
| --- | --- | --- |
| `geoai-amazon.webp`、`geoai-amazon-poster.webp` | IBM Research，Prithvi-EO-2.0 相关报道 | 版权归原作者/机构；保留署名与来源链接 |
| `destine-earth.webp` | ECMWF / Destination Earth，Andreas Mueller | 保留 ECMWF、Destination Earth、EuroHPC JU 相关署名与来源链接 |
| `copernicus-untersee.webp` | Copernicus Programme / Sentinel-2，European Commission Copernicus 数据访问页 | 保留 Copernicus / Sentinel 署名；数据、信息与标识分别遵守其适用条款 |
| `stac-official.webp` | STAC 项目官方站点 | 仅用于说明 STAC 规范与来源，不表示 STAC 项目为本站或产品背书 |

项目负责人已确认上述外部图片随本包保留。下游单独复制、修改、商用或再分发前，仍应访问 `frontier.ts` 中的原始来源，核对当时有效的使用条款、署名和商标要求。

## 文献与标准

`src/content/frontier.ts` 中的论文、标准和官方资料用于事实核验与课堂评论，链接指向原始发布页面。引用文字与数据不代表相关作者、机构或标准组织为本教学站背书。

## MiniGIS 名称与接口

MiniGIS 平台本体另行发布。本工程仅通过浏览器 URL 与既有 `tms:teach-*` 消息协议与其交互，不包含平台源码。项目名称、标识及合作方名称不因 AGPL 许可证获得商标授权。
