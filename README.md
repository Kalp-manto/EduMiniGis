# EduMiniGIS（开源版 MiniGIS 与地理教学站）

浏览器端轻量 GIS 地图编辑器与高中地理教学站。两个应用均由 React、TypeScript、Vite 与 Express 构建，可以分别运行、分别部署，也可以通过 `iframe` 与 `postMessage` 联动。

- **MiniGIS**：地图编辑、矢量与栅格分析、DEM 与水文分析、专题制图、模型构建器和情景任务。
- **地理教学站**（`web_learn/`）：教材阅读、术语解释、插图与前沿专题、学习进度、可选 AI 问答，以及嵌入式 GIS 实操。

> 本仓库**包含五组情景教学数据，不包含任何中国行政边界、全国尺度或省级地图数据**（情景组为：天目山、山核桃、建德、乐山、上海五角场选址）。常规数据使用“全国 / 省 / 市”纯文本分级筛选表格，不附带常规数据几何文件。仓库不包含工作脚本、开发文档或隐私数据。

- 代码许可证：**AGPL-3.0-only**，详见 [LICENSE](LICENSE)。
- 第三方依赖、教材内容、图片与数据说明见 [NOTICE.md](NOTICE.md) 与 [教学站素材说明](web_learn/NOTICE.md)。

## 目录

- [功能概览](#功能概览)
- [常规数据分级筛选](#常规数据分级筛选)
- [技术栈](#技术栈)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [打开与使用](#打开与使用)
- [AI 辅助打开](#ai-辅助打开)
- [配置说明](#配置说明)
- [生产构建与部署](#生产构建与部署)
- [开发与检查](#开发与检查)
- [隐私与数据保护](#隐私与数据保护)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 功能概览

### MiniGIS

- 地图浏览与数据管理：图层显隐、排序、重命名、透明度、定位、删除；无行政界线卫星影像底图切换、经纬网、比例尺与坐标显示。
- 数据导入与导出：GeoJSON、TopoJSON、KML、GPX、CSV、Shapefile（ZIP）、GeoTIFF、ASC、GRD；矢量导出 GeoJSON，栅格导出 GeoTIFF / ESRI ASCII Grid，工程保存为 `.minigis.json`。
- 绘制、编辑与属性表：点线面绘制与编辑、字段计算器、属性查询排序、CSV 导出、分级符号化与标注。
- 矢量空间分析：缓冲区、融合、叠加、裁剪、合并、等值线、空间插值、分区统计等。
- DEM、地形与水文分析：坡度、坡向、等高线、地形剖面、填洼、D8 流向、汇流累积、河网提取、流域提取、淹没分析等。
- 情景任务、模型构建器、学习诊断与可选 AI 助手。
- 专题制图：布局视图、标题、图例、比例尺、指北针、经纬网、文本与插图地图，支持打印和 PNG 导出。
- 3D 地球与高精度地形模块（相关静态数据文件暂未随本次代码提交，可后续补充）。

### 地理教学站

- 教材连续阅读、章节目录、页码跳转、阅读进度与本机偏好记忆。
- 行内术语解释、思考题、活动卡、表格、时间线和图文轮播。
- 建德、人口、乐山等教学情景，以及嵌入式 MiniGIS 平台与“按这一节准备平台”预置。
- 科创前沿资料、论文与来源链接。
- 可选 AI 问答：密钥只保存在服务端，未配置时不影响阅读和 GIS 实操。

## 常规数据分级筛选

示例数据浏览器保留“常规数据 / 情景数据 / 我的数据库”三个页签。常规数据页左侧使用**纯表格**展示：

- 全国；
- 34 个省级行政区名称与代码；
- 各省下属市级名称与代码（可展开 / 收起）。

表格只包含行政区名称与代码，用于筛选右侧常规数据列表；不加载、不绘制任何地图，也不包含边界几何、坐标或地图图片。筛选索引位于 `public/demo-data/region-tree.json`。

- 每个尺度只显示该尺度专属的数据：全国筛选下只显示全国尺度数据，省 / 市筛选下只显示对应省 / 市的专属数据，不会混入全国或通用数据。
- 市级名称使用中文名（如“杭州市”“湖州市”），香港、澳门下属区名同样为中文；台湾省暂无下属市级名称清单。
- 开源版不保留占位条目或来源受限的行政区衍生数据，清单中的条目均为可直接加载的数据。

`public/demo-data/sample-manifest.json` 已登记五组情景教学数据（天目山/山核桃共用 6 个文件、建德 8 个、乐山 9 个、上海五角场选址 8 个，共 31 个数据文件，清单 31 条），均位于 `public/demo-data/` 根目录；常规数据文件、原仓库艺术线稿及 `public/globe/` 静态高程素材暂未提交。各条目来源、数据性质与许可署名见清单字段及 [NOTICE.md](NOTICE.md)。

## 底图设置

开源版只提供以下底图，均**不含国界、省界、行政区划边界、道路地名注记或边界注记层**：

- **关闭底图**：只显示画布和已绘制要素，不加载任何瓦片。
- **Esri 卫星影像**（默认）：Esri World Imagery 纯卫星影像，不叠加 World Boundaries and Places 等参考层。
- **NASA 蓝色弹珠（自然色）**：NASA GIBS 全球自然色卫星影像。
- **NASA 蓝色弹珠（地形晕渲）**：NASA GIBS 全球地形晕渲与海底地形影像。
- **Esri 道路图（无行政界线）**：Esri World Shaded Relief 地形底图叠加 World Transportation 透明道路网。
- **Esri 地形晕渲**：Esri World Shaded Relief 纯地形晕渲。
- **Esri 山体阴影**：Esri World Hillshade 纯地形阴影。

### 关于 OpenStreetMap 与 Esri 的确认结果

- **OpenStreetMap 标准瓦片**：国界、省界等行政边界已经绘制在渲染瓦片中，没有 URL 参数可以关闭；因此不用于本项目的无行政界线底图。OpenStreetMap/Carto 瓦片服务在当前网络下也常超时，Carto 现需 API Key。
- **Esri World Street Map、World Topo Map、World Boundaries and Places、World Light Gray Base**：瓦片内置行政边界或地名注记，无法在保留底图的同时去掉边界，因此不使用。
- **Esri World Imagery、World Shaded Relief、World Hillshade、World Transportation**：已逐层核对样图，均为纯卫星影像、纯地形渲染或透明道路线，不含国界、省界等行政界线与地名注记；使用时也不叠加任何 Esri 参考/边界注记层。

底图瓦片由浏览器直接向 Esri 或 NASA EOSDIS GIBS 请求并保留相应署名；低缩放级瓦片在更高缩放级别下由浏览器放大显示。Esri 影像/地形/道路瓦片不包含任何行政界线或注记叠加。

## 技术栈

| 部分 | 主要技术 |
| --- | --- |
| MiniGIS 前端 | React 19、TypeScript、Vite、Zustand、Leaflet、Leaflet Draw、Turf.js、Three.js |
| 空间数据处理 | GeoTIFF / georaster、shpjs、proj4、TopoJSON、toGeoJSON、JSZip、simple-statistics |
| 制图与导出 | HTML Canvas、html2canvas、SVG、浏览器打印 |
| MiniGIS 服务端 | Node.js、Express、tsx、tsup |
| 教学站 | React 19、TypeScript、Vite、Express |
| 包管理 | pnpm 9，锁文件随仓库提供 |

## 目录结构

```text
EduMiniGis/
├── src/                    # MiniGIS 前端
├── server/                 # MiniGIS Express API、AI 代理与生产静态托管
├── public/
│   ├── demo-data/
│   │   ├── region-tree.json    # 全国 / 省 / 市纯文本分级筛选索引（无几何）
│   │   └── sample-manifest.json # 示例数据清单（五组情景教学数据，共 31 条）
│   ├── case-study/         # 情景任务插图
│   ├── guide/              # 使用指南截图
│   └── diagnosis/          # 诊断页头像
├── scripts/
│   ├── start.cjs                 # 生产启动入口
│   └── verify-no-map-data.mjs    # 地图数据门禁：31 个情景文件白名单、禁用标记与经纬度跨度校验
├── tablet-bridge/          # 平板 / 虚拟实验宿主桥接模块
├── web_learn/              # 地理教学站独立工程
├── start-all.cjs           # 双服务启动器
├── start-all.cmd           # Windows 双击入口
├── package.json
├── pnpm-lock.yaml
├── LICENSE
├── NOTICE.md
└── README.md
```

## 快速开始

### 环境要求

- [Node.js](https://nodejs.org/) **20.19 或更高版本**，推荐 Node.js 22 LTS。
- **pnpm 9 或更高版本**。
- 首次安装依赖需要访问 npm 软件源。

```bash
node --version
pnpm --version
```

如果尚未安装 pnpm：

```bash
corepack enable
corepack prepare pnpm@9 --activate
```

Windows PowerShell 若提示 `pnpm.ps1` 被执行策略阻止，可改用 `pnpm.cmd` 或 `corepack pnpm`，不要随意放宽系统脚本执行策略。

### 一键启动双站（Windows 推荐）

双击根目录的 `start-all.cmd`，或在仓库根目录执行：

```bash
node start-all.cjs
```

启动器会检查 Node.js 版本，必要时按锁文件安装两个项目的依赖，然后同时启动 MiniGIS 与教学站，等待健康检查通过并打开教学站。实际访问地址以终端输出为准；默认端口分别为 `5000` 和 `5174`。服务未启动或已停止时，本地地址无法打开。

其他选项：

```bash
node start-all.cjs --no-browser   # 不自动打开浏览器
node start-all.cjs --mini-only    # 只启动 MiniGIS
node start-all.cjs --help         # 查看全部参数
```

在启动器窗口按 `Ctrl+C` 会停止由它创建的服务。

### 分别启动

终端一（仓库根目录，MiniGIS）：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

终端二（教学站）：

```bash
cd web_learn
pnpm install --frozen-lockfile
pnpm dev
```

启动后以终端输出的地址为准；默认端口分别为 `5000` 和 `5174`。

## 打开与使用

### 直接使用 MiniGIS

1. 启动 MiniGIS，在浏览器中打开终端显示的本地地址（默认端口 `5000`）。
2. 打开“示例数据”，切换到“情景数据”页签即可查看并加载五组情景教学数据；常规数据页左侧仍提供“全国 / 省 / 市分级筛选”纯文本表格。
3. 常规数据页当前无随包常规数据文件；情景数据可直接加载到地图。
4. 通过“分析工具”“DEM”“水文”“布局”等面板继续操作。
5. 需要保留进度时，保存 `.minigis.json` 工程文件。

### 从教学站进入 GIS

1. 确认教学站已启动，在浏览器中打开终端显示的教学站地址。
2. 点击“开始阅读”或“继续阅读”。
3. 进入需要实操的章节或情景，点击阅读器右上角“打开平台”。
4. 等待状态变为“已连接”，再点击“按这一节准备平台”或按引导操作。

## AI 辅助打开

本节写给下载或克隆仓库后的 AI 编程助手与自动化代理。请按“准备检查 → 选择启动部分 → 验证 → 停止”的顺序执行；不要擅自结束不是本次启动的进程，也不要把 `.env`、`server/local-secrets.json`、真实密钥或访问码写入仓库、日志或回复。

### 1. 准备检查

1. 确认当前目录是仓库根目录：应同时存在 `package.json`、`start-all.cjs`、`web_learn/`。
2. 检查运行环境：`node --version` 应为 `v20.19.0` 或更高，`pnpm --version` 应为 `9.x` 或更高。缺少 pnpm 时优先执行 `corepack enable` 与 `corepack prepare pnpm@9 --activate`，不要修改系统全局执行策略。
3. 检查端口 `5000`（MiniGIS）与 `5174`（教学站）：已有健康实例时直接复用；被其他程序占用时先询问用户或改用其他端口，不要自动结束陌生进程。
4. 安装依赖（首次使用或锁文件变更后）：
   ```bash
   pnpm install --frozen-lockfile
   cd web_learn
   pnpm install --frozen-lockfile
   cd ..
   ```
   也可以直接执行 `node start-all.cjs`，启动器会在依赖缺失时按锁文件补装。
5. AI 功能是可选的：本地运行不需要 `.env`。需要配置模型时，再复制 `.env.example` 为 `.env`、`web_learn/.env.example` 为 `web_learn/.env` 并填写服务端密钥；不要提交这些文件。

### 2. 按部分启动

| 目标 | 执行位置 | 命令 | 验证 |
| --- | --- | --- | --- |
| 双站联动（推荐） | 仓库根目录 | `node start-all.cjs --no-browser` | `GET /api/health`（5000）返回 `status: ok`；教学站 `/`（5174）返回 200 |
| 只开教学站（阅读教材） | `web_learn/` | `pnpm dev` | `GET /`（5174）返回 200；平台窗口会等待 MiniGIS |
| 只开 MiniGIS | 仓库根目录 | `pnpm dev` 或 `node start-all.cjs --mini-only --no-browser` | `GET /api/health`（5000）返回 `status: ok` |
| 生产模式 | 根目录 / `web_learn/` | 先 `pnpm build`，再 `pnpm start` | 与上表相同的健康检查 |

- 启动后以终端输出为准打开教学站或 MiniGIS 页面；在 CI 或自动化环境中使用 `--no-browser`，不要依赖自动弹窗。
- 需要停止时，只停止本次启动的终端进程（`Ctrl+C` 或结束本次命令）；启动器会停止它创建的子进程。
- 仅阅读教材时不必启动 MiniGIS；需要“打开平台”或情景预置时，两个服务必须同时运行。
- 五组情景教学数据（天目山/山核桃、建德、乐山、上海五角场选址）已随包提供，可直接在“情景数据”页签加载；常规分级数据与人口密度案例未随包提供，对应入口会提示缺少文件。

### 3. 修改代码后的验证

```bash
pnpm validate
pnpm build
cd web_learn
pnpm typecheck
pnpm build
```

验证通过后，如服务仍在运行且修改了服务端代码，需要重启对应服务；仅修改前端资源时刷新页面即可（开发模式由 Vite 提供热更新）。

### 4. 执行边界

- 不要输出、转储或提交 `.env`、`server/local-secrets.json`、`LLM_API_KEY`、`AI_ACCESS_CODE` 等凭据。
- 不要删除或覆盖用户导入的数据、本地工程库和已有 `.env`。
- 不要为了“清理端口”而结束不属于本次任务的进程；遇到端口冲突时向用户说明并等待确认。
- 不要添加任何中国地图、中国边界几何或相关地图素材。

## 配置说明

### MiniGIS 环境变量

将根目录 `.env.example` 复制为 `.env` 后按需修改。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `5000` | Express 监听端口；云平台通常自动注入 |
| `LLM_BASE_URL` | `https://open.bigmodel.cn/api/paas/v4` | OpenAI 兼容模型服务基址 |
| `LLM_API_KEY` | 空 | 服务端模型密钥；未配置时 AI 功能不可用或降级为本地规则 |
| `LLM_MODEL` | `glm-4-flash` | 健康检查展示的模型名；实际调用模型由服务端固定 |
| `LLM_TIMEOUT_MS` | `60000` | 模型请求超时时间 |
| `AI_ACCESS_CODE` | 空 | 可选的 AI 与诊断上报访问码；公网部署建议设置 |
| `AI_RATE_WINDOW_SEC` | `60` | AI 限流窗口长度 |
| `AI_RATE_MAX_PER_WINDOW` | `10` | 每个窗口的最大请求数 |
| `AI_RATE_DAILY_MAX` | `200` | 每进程每日 AI 请求上限 |

### 教学站环境变量

将 `web_learn/.env.example` 复制为 `web_learn/.env`。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `LEARN_PORT` | `5174` | 教学站监听端口 |
| `VITE_PLATFORM_URL` | 本地 MiniGIS 默认地址（端口 `5000`） | 构建期写入前端的 MiniGIS 完整地址；部署时改为实际地址 |
| `LLM_BASE_URL` | `https://open.bigmodel.cn/api/paas/v4` | OpenAI 兼容模型服务基址 |
| `LLM_API_KEY` | 空 | 教学问答服务端密钥 |
| `AI_ACCESS_CODE` | 空 | 可选 AI 访问码 |
| `LLM_TIMEOUT_MS` | `60000` | 上游模型超时时间 |
| `LEARN_AI_RATE_MAX` | `20` | 每 IP 每分钟最大提问数 |

`VITE_*` 变量会在构建时进入前端；修改 `VITE_PLATFORM_URL` 后必须重新执行 `pnpm build`。**不要提交真实 `.env`、API 密钥、访问码、`server/local-secrets.json` 或用户数据。**

## 生产构建与部署

### MiniGIS

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

- `pnpm build` 同时构建前端 `dist/` 与服务端 `dist-server/`。
- `pnpm start` 默认以生产模式运行 Express 并托管前端。
- 云端平台通常通过 `PORT` 注入端口；本地未设置时使用 `5000`。
- 健康检查地址为 `/api/health`。

### 教学站

```bash
cd web_learn
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

默认端口 `5174`。`pnpm start` 通过 `tsx` 直接运行 `server/server.ts --prod`，请保留 `devDependencies` 与 `server/` 源码。

### 联动配置

- 教学站默认嵌入本地端口 `5000` 的 MiniGIS；跨机或公网部署时，将 `VITE_PLATFORM_URL` 设为最终用户浏览器可访问的地址并重新构建。
- 教学站改用其他 origin 时，需把该 origin 加入 MiniGIS 宿主白名单（`src/teachingBridge/config.ts` 或 `index.html` 中的 `window.__MINIGIS_TEACHING__`）。不要使用 `*`。
- 公网部署时两站均应启用 HTTPS，避免混合内容拦截 iframe。

## 开发与检查

| 命令 | 所在目录 | 说明 |
| --- | --- | --- |
| `pnpm dev` | 根目录 | 启动 MiniGIS 开发服务 |
| `pnpm build` | 根目录 | 构建 MiniGIS 前端与服务端 |
| `pnpm start` | 根目录 | 以生产模式启动已构建的 MiniGIS |
| `pnpm ts-check` | 根目录 | TypeScript 类型检查 |
| `pnpm lint` | 根目录 | 运行 ESLint |
| `pnpm lint:build` | 根目录 | 仅检查 ESLint 错误 |
| `pnpm validate` | 根目录 | 依次执行类型检查和错误级 ESLint |
| `pnpm verify:no-map-data` | 根目录 | 地图数据门禁：扫描空间数据文件，校验 31 个情景数据白名单、禁用来源标记与单要素/栅格 bbox 经纬度跨度（> 6° 判失败） |
| `pnpm dev` | `web_learn/` | 启动教学站开发服务 |
| `pnpm typecheck` | `web_learn/` | 教学站 TypeScript 检查 |
| `pnpm build` | `web_learn/` | 构建教学站前端 |
| `pnpm start` | `web_learn/` | 以生产模式启动教学站 |

提交前建议至少执行：

```bash
pnpm verify:no-map-data
pnpm validate
pnpm build
cd web_learn
pnpm typecheck
pnpm build
```

仓库当前未配置 GitHub Actions 等 CI workflow，因此地图数据门禁不会在远端流水线自动运行；本地提交、合并或推送前请手动执行 `pnpm verify:no-map-data`（即 `node scripts/verify-no-map-data.mjs`）。该脚本基于 `git ls-files` 枚举受版本控制及未忽略的空间数据文件，不读取 `node_modules` 或构建产物，构建前后均可运行。

## 隐私与数据保护

本项目默认采用**本地优先、浏览器内存处理、无账号、无云端数据库**的设计：用户导入的数据、地图编辑状态、空间分析结果和教学阅读行为默认只存在于当前浏览器内存或本机存储中，不会自动上传到 MiniGIS 或教学站服务端。

### 数据在哪里处理

| 数据 | 默认位置 | 是否上传 |
| --- | --- | --- |
| 导入的 GeoJSON、Shapefile、CSV、GeoTIFF、ASC 等 | 浏览器内存（解析、渲染、分析） | 不上传；只有用户主动导出文件或保存到本机工程库时写入本机 |
| 地图图层、样式、编辑与撤销状态、分析结果、模型构建器执行状态 | 浏览器内存 | 不上传；刷新或关闭页面即清空（已保存工程除外） |
| 工程历史、我的数据库、导入字体 | 浏览器 IndexedDB（本机） | 不上传；可随浏览器站点数据一并清除 |
| 界面偏好、阅读进度、上次底图、教学桥接设置 | 浏览器 localStorage（本机） | 不上传 |
| AI 访问码、会话 ID | 浏览器 sessionStorage | 不上传；关闭浏览器会话后通常清除 |
| 服务端诊断事件（可选） | 服务端进程内存（最多 10000 条） | 默认关闭上报；开启后需访问码校验，重启即清空，不写数据库或文件 |

MiniGIS 服务端没有数据库，也没有将用户数据写入磁盘的业务逻辑；教学站服务端同样不设账号和数据库。项目不包含统计分析、广告 SDK 或第三方遥测脚本。

### 默认不上传与“仅内存”说明

- 导入、编辑、栅格计算、矢量分析、DEM/水文分析和布局制图都在浏览器端完成；这些数据不会发送到 MiniGIS 服务端，也不会发送到教学站服务端。
- 图层、栅格矩阵、分析结果等大对象主要驻留在浏览器内存中；刷新、关闭标签页或浏览器后即释放，不形成云端副本。需要长期保留时，请由用户主动保存 `.minigis.json` 工程或导出结果文件。
- 诊断与行为记录默认关闭（`enableReport: false`）。只有显式设置 `localStorage['minigis.diagnosis.report'] = 'on'` 后才会向本机服务端上报；上报前会隐藏密码、令牌、访问码等敏感键和自由文本，坐标降精度到约百米级，且接口要求访问码。事件仅保存在服务进程内存中，重启即清空。
- 卫星影像、地形与道路底图由浏览器直接向 Esri 或 NASA EOSDIS GIBS 请求瓦片；请求会按常规 HTTP 行为向服务商暴露 IP 和所请求的瓦片范围。选择“关闭底图”或离线运行时不会产生这类请求。
- 可选 AI 问答/助手仅在用户主动提问且服务端配置了 `LLM_API_KEY` 时工作：问题与当前页面/章节上下文会经本机服务端转发给所配置的模型服务，不会写入本项目的数据库。未配置密钥时相关接口返回 `503`，前端降级为本地规则或提示。模型密钥只从服务端环境变量或 `server/local-secrets.json`（已忽略提交）读取，不会下发到前端。
- 教学站阅读进度、AI 面板宽度等仅保存在本机；教学站没有账号系统，不跨设备同步。

### 使用与部署建议

- 在共用电脑上使用后，可通过浏览器“清除站点数据”删除本地 `localStorage` 与 `IndexedDB` 记录；服务端内存事件会随服务重启清空。
- 请勿在公开 Issue、截图、测试数据、问题文本或日志中放入真实密钥、个人信息或未经授权的地理数据。
- 公网部署时，请自行配置 HTTPS、反向代理访问控制、日志保留周期与限流。
- 如果发现密钥曾进入 Git 历史，应立即在模型服务平台吊销并重新生成，仅删除最新文件并不足够。
- 本项目的“无云端上传”指本项目自身的服务端与前端行为；浏览器扩展、共享设备、卫星影像/地形服务商（Esri、NASA GIBS）及用户主动启用的第三方模型服务仍应按其各自规则评估风险。

## 常见问题

### 提示端口被占用

启动器不会自动结束占用端口的陌生进程。请关闭占用 `5000` 或 `5174` 的程序，或分别手动启动并修改端口。修改 MiniGIS 端口后，还需同步修改教学站的 `VITE_PLATFORM_URL`。

### 示例数据页显示“没有匹配的常规数据”

当前仓库包含五组情景教学数据，不含任何中国行政边界或全国尺度地图数据，因此“常规数据”页没有可筛选的常规数据文件（分级筛选表格仅含行政区名称与代码文本）。请切换到“情景数据”页签加载天目山/山核桃、建德、乐山或上海五角场选址情景数据。

### 教学站显示“未连接”或平台区域空白

按顺序检查：MiniGIS 是否已启动并可单独打开；两站是否都已启动；`VITE_PLATFORM_URL` 是否指向可访问地址；教学站 origin 是否在 MiniGIS 白名单中；HTTPS 页面是否尝试嵌入 HTTP 平台。

### AI 问答不可用

检查 `LLM_API_KEY` 是否已填写且有效、模型服务地址与网络是否可用、访问码是否正确、是否触发限流。AI 不可用不会阻止地图、空间分析和教材阅读等本地功能。

## 参与贡献

欢迎通过 Issue 报告问题或提出改进建议。提交 Pull Request 时请保持改动聚焦，说明改动内容、验证结果及是否影响数据许可；不要加入真实密钥、个人信息、内部文档或来源不明、禁止再分发的数据与图片。

提交代码即表示你有权以本项目的 AGPL-3.0-only 许可证贡献该改动。

## 许可证

MiniGIS 与教学站的原创源代码采用 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）**，完整文本见 [LICENSE](LICENSE)。

如果修改本项目并通过网络向用户提供服务，应按照 AGPLv3 的要求向这些用户提供对应源码，包括修改内容及构建、运行所需的源代码和配置。

以下内容不当然适用 AGPL，仍需遵守各自许可与署名要求：第三方开源库及其许可证；教材正文与插图；外部机构图片、商标和卫星影像底图服务；用户自行导入的数据。具体说明见 [NOTICE.md](NOTICE.md) 与 [web_learn/NOTICE.md](web_learn/NOTICE.md)。
