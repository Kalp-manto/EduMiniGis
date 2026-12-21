# MiniGIS 地理教学站

面向高中地理课堂的阅读、实操与情景学习网站。教学站将教材正文、插图、术语、思考题、情景任务和 GIS 操作引导放在同一条学习路径中，并可通过 iframe 嵌入独立部署的 [MiniGIS 平台](../README.md)。

- 教学站原创代码：**AGPL-3.0-only**，详见 [LICENSE](LICENSE)。
- 教材正文与插图、外部机构图片和商标不当然适用 AGPL，来源及再分发说明见 [NOTICE.md](NOTICE.md)。
- 教学站可独立安装、构建和部署，不读取 MiniGIS 源码或本机绝对路径；两站只通过 URL 与 `postMessage` 通信。

## 目录

- [功能特性](#功能特性)
- [学习内容](#学习内容)
- [运行架构](#运行架构)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [打开与使用](#打开与使用)
- [与 MiniGIS 联动](#与-minigis-联动)
- [AI 问答（可选）](#ai-问答可选)
- [配置说明](#配置说明)
- [生产构建与部署](#生产构建与部署)
- [API 说明](#api-说明)
- [目录结构](#目录结构)
- [内容维护](#内容维护)
- [隐私与数据](#隐私与数据)
- [常见问题](#常见问题)
- [开发与贡献](#开发与贡献)
- [许可证与素材](#许可证与素材)

## 功能特性

### 教材阅读

- 收录人教版高中地理选修 7《地理信息技术应用》第五章的四节主体内容。
- 提供连续阅读、章节目录、小节导航和阅读进度条。
- 支持输入**教材印刷页码**或小节序号直接跳转。
- 自动记录最近阅读的小节、页内偏移和百分比，可从首页“继续上次阅读”恢复。
- 保留教材章首页及教材插图共 41 张（部分插图未随仓库提供），以及对应的图名、章节、印刷页码和图注。
- 支持行内术语解释、思考题、活动卡、表格、时间线和图文轮播等内容块。
- 阅读区会根据 AI 面板、GIS 抽屉和窗口宽度自动调整栏宽与信息密度，并尊重系统“减少动态效果”设置。
- AI 面板支持拖动调整宽度，宽度会在本机记住。

### 情景任务

内置三个课外情景，每个情景包含背景、任务卡、操作步骤和汇报要求：

1. **建德新安江泄漏事故排查**：练习河道与居民点判读、缓冲、裁剪、敏感设施检索、叠置分析和专题出图。
2. **中国人口密度专题制图**：使用一份完全 AI/程序生成的中国省级人口测试数据，练习字段检查、排序、分级设色、图例与布局输出。
3. **乐山三江汇流洪水风险**：练习 DEM 水文预处理、HAND 与淹没情景、水深分级、承灾体统计和风险表达。

情景结论用于教学讨论。模拟结果不能替代实测、专业评估或官方应急信息；人口测试数据也不是真实统计。

### GIS 实操引导

- 可在阅读器内打开 MiniGIS 平台抽屉；宽屏时与正文并排，窄屏时覆盖显示。
- “按这一节准备平台”可自动完成当前章节需要的准备工作：
  - 打开指定分析面板；
  - 载入情景数据；
  - 切换底图；
  - 定位到研究区或事故点。
- 引导模式可标出 GIS 中当前步骤对应的按钮、面板或地图区域。
- MiniGIS 回传连接状态、指令确认和锚点位置；教学站校验消息来源与 `iframe` 窗口。
- 平台首次打开后保持挂载，关闭抽屉只隐藏而不重新加载，避免已载入图层和分析状态丢失。
- **预置不会代替学生执行缓冲、水文、淹没、分级或符号化分析**，这些步骤需要按任务卡手动完成。

### 科创前沿

“GIS 科创前沿”专题覆盖：

- GeoAI 与地理空间人工智能；
- 遥感基础模型；
- 实景三维与数字孪生；
- 云原生 GIS、空间数据标准与感知网络。

资料页保留论文、DOI、标准、官方页面、作者或机构及检索日期，便于从课堂结论追溯原始来源。外部图片仅用于教学评论和来源说明，不代表相关机构为本项目背书。

### 可选 AI 问答

- 提供当前章节上下文问答，包括正在阅读的页面、专业词和插图信息。
- 前端只调用本站 `/api/chat`，模型密钥保存在服务端。
- 支持可选访问码；访问码只保存在当前浏览器会话的 `sessionStorage`。
- 支持流式输出、停止生成、错误提示和基础频率限制。
- 未配置模型密钥时，阅读、插图、情景内容和 GIS 联动仍可正常使用。

## 学习内容

| 部分 | 内容 | 教材页码/性质 |
| --- | --- | --- |
| 第五章章首页 | GIS 软件工作界面与本章导入 | 印刷 p55 |
| 第一节 | 什么是 GIS：构成、地理数据、矢量与栅格表达 | p56–p61 |
| 第二节 | GIS 的基本功能：输入编辑、存储管理、查询分析、地形模型与制图输出 | p62–p72 |
| 第三节 | GIS 的数据库及其应用 | p73–p79 |
| 第四节 | GIS 的发展：虚拟 GIS、WebGIS、三维与网络化 | p80–p82 |
| 第五至第七节 | 建德、人口、乐山三个课外情景 | 课外教学任务，不占教材页码 |

页码均指教材**印刷页码**，不是 PDF 文件页码。本仓库不包含原始教材 PDF、扫描工程或裁切脚本。

## 运行架构

教学站自身是一个 Express 服务：

```text
浏览器
  │
  ├── /                     → React 阅读界面
  ├── /figures/*            → 教材插图
  ├── /frontier/*           → 前沿专题图片
  ├── /api/ai-status        → AI 配置状态（不泄露密钥）
  ├── /api/chat             → AI 问答代理与 SSE 流式响应
  │
  └── iframe ───────────────→ 独立 MiniGIS 服务
                               默认使用本地端口 5000
```

- 开发模式：Express 集成 Vite 中间件，不单独运行 Vite 端口。
- 生产模式：Express 托管 `dist/`，并为前端路由提供 `index.html` 回退。
- AI 请求由教学站服务端转发到 OpenAI 兼容的模型接口。
- MiniGIS 与教学站是两个独立 origin，不是一个已经合并的单端口应用。

## 环境要求

- [Node.js](https://nodejs.org/) **20.19+**，推荐 Node.js 22 LTS。
- **pnpm 9+**。
- 首次安装依赖需要访问 npm 软件源。
- 仅阅读教材时不需要 MiniGIS；需要 GIS 实操时还需启动 MiniGIS。

检查版本：

```bash
node --version
pnpm --version
```

启用 pnpm：

```bash
corepack enable
corepack prepare pnpm@9 --activate
```

Windows PowerShell 若阻止运行 `pnpm.ps1`，可使用 `pnpm.cmd` 或 `corepack pnpm`。无需为运行本项目修改系统全局执行策略。

## 快速开始

### 方式一：在完整仓库中一键启动双站（推荐）

在仓库根目录双击：

```text
start-all.cmd
```

或执行：

```bash
node start-all.cjs
```

启动器会检查并安装两个项目的缺失依赖，然后同时运行教学站和 MiniGIS。实际访问地址以启动器输出为准，默认端口分别为 `5174` 和 `5000`。

启动完成后会自动打开教学站。未自动打开时，请在服务运行期间访问终端显示的地址；服务停止后本地地址无法打开。按 `Ctrl+C` 停止由启动器创建的服务。

只启动 GIS、不启动教学站：

```bash
node start-all.cjs --mini-only
```

不自动打开浏览器：

```bash
node start-all.cjs --no-browser
```

### 方式二：只启动教学站

进入 `web_learn` 目录：

```bash
cd web_learn
pnpm install --frozen-lockfile
pnpm dev
```

在浏览器中打开终端输出的教学站本地地址（默认端口为 `5174`）。

此时可以阅读全部教材和情景内容；如果 MiniGIS 未启动，平台窗口会一直等待连接。需要联动时，请另开终端，在仓库根目录执行 `pnpm dev` 启动 MiniGIS，然后刷新教学站。

### 方式三：将 `web_learn` 作为独立项目复制或部署

`web_learn` 自带：

- `package.json` 与 `pnpm-lock.yaml`；
- `LICENSE`、`NOTICE.md`；
- 前端、服务端和全部公开图片。

因此可以单独复制该目录或使用其子目录部署流程。若 MiniGIS 未使用默认本地端口 `5000`，必须通过 `VITE_PLATFORM_URL` 或运行时配置指定实际地址。

## 打开与使用

### AI 辅助打开

本节写给下载或克隆仓库后的 AI 助手与自动化代理，按部分执行即可：

1. **准备**：确认 `node --version` 不低于 `20.19`、`pnpm --version` 不低于 `9`；缺少 pnpm 时执行 `corepack enable` 与 `corepack prepare pnpm@9 --activate`。在 `web_learn/` 目录执行 `pnpm install --frozen-lockfile`。只阅读教材时不需要创建 `.env`，也不需要启动 MiniGIS。
2. **只开教学站**：在 `web_learn/` 目录执行 `pnpm dev`，等待终端输出本地地址（默认端口 `5174`），确认首页返回 `200`。此时教材、插图、情景和前沿内容可用；平台窗口会等待 MiniGIS。
3. **需要 GIS 联动**：另开终端，在仓库根目录执行 `pnpm install --frozen-lockfile` 与 `pnpm dev`；或直接在根目录执行 `node start-all.cjs --no-browser` 同时启动两站。验证 MiniGIS 的 `/api/health` 返回 `status: ok`，教学站的 `/api/ai-status` 返回 `ok: true`。
4. **修改后验证**：在 `web_learn/` 执行 `pnpm typecheck` 与 `pnpm build`；生产启动需先 `pnpm build`，再 `pnpm start`。
5. **执行边界**：不要结束非本次启动的进程；端口冲突时询问用户；不要输出或提交 `.env`、`LLM_API_KEY`、`AI_ACCESS_CODE` 等凭据；不要删除用户本地阅读记录或已有 `.env`。

### 开始阅读

1. 确认教学站已启动，并在浏览器中打开终端显示的教学站地址。
2. 点击“开始阅读”，或在课程目录中选择某一节。
3. 使用顶部目录、章节进度轨或页码输入框跳转。
4. 点击带虚线或术语标记的词语查看解释。
5. 离开后再次打开首页，可点击“继续上次阅读”。

阅读进度只保存在当前浏览器中，不跨设备同步，也不需要账号。

### 打开 GIS 并完成准备

1. 在首页点击“打开 MiniGIS 平台”，或进入情景章节后点击阅读器右上角“打开平台”。
2. 等待平台状态显示“已连接”。
3. 点击“按这一节准备平台”。
4. 查看每项预置的完成状态；失败时按提示检查 MiniGIS 服务或数据文件。
5. 阅读“需要手动完成”的说明，再按任务卡执行分析。
6. 完成后可收起平台抽屉，地图和分析状态通常仍保留在已挂载的 iframe 中。

### 使用 AI 问答（可选）

1. 由部署者在服务端配置 `LLM_API_KEY`。
2. 如设置了 `AI_ACCESS_CODE`，在 AI 面板输入访问码。
3. 针对当前页面提问，例如“解释这张图中的矢量与栅格表达”。
4. 需要中断回答时使用停止按钮；请求异常时可稍后重试。

## 与 MiniGIS 联动

### 默认地址与 origin

| 项目 | 默认值 |
| --- | --- |
| 教学站 URL | 启动后由终端输出，默认端口为 `5174` |
| MiniGIS URL | 默认使用本地端口 `5000`；部署时改为实际可访问地址 |
| 教学站发送消息的目标 origin | 从 MiniGIS URL 推导 |
| MiniGIS 接受的宿主 origin | 默认接受教学站的本地 origin（端口 `5174`） |

教学站只向明确的 `PLATFORM_ORIGIN` 发送消息，并校验回信的 `event.origin` 与 `event.source`，不使用 `*`。

### 修改 MiniGIS 地址

开发或构建前设置 `VITE_PLATFORM_URL`：

```bash
# PowerShell
$env:VITE_PLATFORM_URL = "https://gis.example.edu/"
pnpm build
```

```bash
# macOS / Linux
VITE_PLATFORM_URL=https://gis.example.edu/ pnpm build
```

也可以在应用入口加载前注入运行时配置，无需重新打包：

```html
<script>
  window.__LEARN_CONFIG__ = {
    platformUrl: 'https://gis.example.edu/'
  };
</script>
```

`platformOrigin` 为可选项；未提供时会从 `platformUrl` 自动推导。若两站之间存在特殊代理或 origin 映射，再显式设置：

```html
<script>
  window.__LEARN_CONFIG__ = {
    platformUrl: 'https://gis.example.edu/app/',
    platformOrigin: 'https://gis.example.edu'
  };
</script>
```

### 配置 MiniGIS 宿主白名单

如果教学站改用其他域名、端口或协议，还需要让 MiniGIS 接受新的宿主 origin。可在 MiniGIS 的应用入口加载前设置：

```html
<script>
  window.__MINIGIS_TEACHING__ = {
    hosts: [
      'https://learn.example.edu'
    ]
  };
</script>
```

不要使用 `'*'`。也可以修改 MiniGIS 的 `src/teachingBridge/config.ts` 默认值后重新构建。

### 局域网课堂

学生设备上的 `localhost` 指向学生自己的电脑。若教学站运行在教师电脑，应将 MiniGIS 地址设置为教师电脑的局域网 IP，例如：

```text
VITE_PLATFORM_URL=http://192.168.1.20:5000/
```

同时：

- 重新构建教学站；
- 在防火墙中允许 `5000` 和 `5174`；
- 让 MiniGIS 接受 `http://192.168.1.20:5174`；
- 学生访问 `http://192.168.1.20:5174`。

### 公网与 HTTPS

- 教学站为 HTTPS 时，MiniGIS 也必须使用 HTTPS，否则浏览器会拦截混合内容 iframe。
- `VITE_PLATFORM_URL` 必须是最终用户浏览器可访问的公网地址。
- 两站均需配置有效证书、反向代理和持久运行的进程。
- 修改构建期变量后必须重新构建；修改运行时配置后刷新页面。
- 当前默认架构仍是两个独立服务、两个 origin。若要合并为单端口同源应用，需要另行调整 API 前缀、静态资源 `base` 和桥接策略。

## AI 问答（可选）

不配置密钥不会影响阅读和 GIS 联动。AI 接口在未配置时返回 `503`，前端显示本地提示。

服务端具有以下约束：

- 固定模型为 `glm-4-flash`，不接受客户端指定模型；
- 只读取服务端环境变量，前端包不包含密钥；
- 仅保留最近 12 条对话，并限制单条消息长度；
- 请求体上限为 `512 KB`；
- 每次请求携带当前章节上下文；
- 按 IP 在内存中记录每分钟请求次数；
- 访问码通过 `x-ai-access-code` 请求头校验。

限流计数在进程重启后清空，多实例之间不共享。公网或多实例部署时，可根据需要在反向代理层增加更严格的限流，或改用共享存储实现分布式计数。

## 配置说明

将 `.env.example` 复制为 `.env`，按需修改：

```bash
cp .env.example .env
```

Windows PowerShell 可使用：

```powershell
Copy-Item .env.example .env
```

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LEARN_PORT` | `5174` | Express 监听端口 |
| `VITE_PLATFORM_URL` | 本地 MiniGIS 默认地址（端口 `5000`） | 构建期写入前端的 MiniGIS 完整 URL；部署时改为实际地址 |
| `LLM_API_KEY` | 空 | 模型服务密钥；为空时禁用 AI 问答 |
| `LLM_BASE_URL` | `https://open.bigmodel.cn/api/paas/v4` | OpenAI 兼容接口基址，可填写到 `/v1` 或 `/v4`，服务端会清理尾部路径 |
| `AI_ACCESS_CODE` | 空 | 可选访问码；公网开放 AI 时建议设置 |
| `LLM_TIMEOUT_MS` | `60000` | 上游请求超时，低于 `3000` 时按默认值处理 |
| `LEARN_AI_RATE_MAX` | `20` | 每个 IP 每分钟最大提问数 |

注意：

- `VITE_PLATFORM_URL` 是构建期变量，修改后需重新执行 `pnpm build`。
- `LEARN_PORT`、密钥和限流变量由服务端读取，修改后需重启服务。
- 不要提交 `.env`、真实密钥或访问码。
- 如果密钥曾进入 Git 历史，仅删除最新文件不够，应立即到模型服务平台吊销并轮换。

## 生产构建与部署

### 构建

```bash
pnpm install --frozen-lockfile
pnpm build
```

产物输出到 `dist/`。

### 启动

```bash
pnpm start
```

该命令实际执行：

```bash
tsx server/server.ts --prod
```

因此：

- 生产运行仍需要 `server/` 源码和 `tsx`；
- 请保留 `devDependencies`，不要使用 `pnpm install --prod` 后直接执行该命令；
- 如需更小的生产镜像，可先自行将服务端打包为 JavaScript，再调整启动脚本；当前仓库未提供这一构建产物；
- 启动前必须存在 `dist/index.html`，否则服务会提示先执行构建并退出。

### 反向代理示例要求

使用 Nginx、Caddy、IIS 或云平台网关时：

- 将教学站域名的请求转发到 `127.0.0.1:5174` 或实际监听地址；
- 保留 `/api/chat` 的流式响应，关闭代理缓冲或启用相应的 SSE 支持；
- 不要把 `/api/chat` 错误转发到 MiniGIS；
- 为 `/figures/`、`/frontier/` 和静态资源设置合理缓存；
- 为 HTML 入口避免长期强缓存，确保发布后能获取新的资源引用；
- 同时为 MiniGIS 配置独立的 HTTPS 入口和正确的宿主白名单。

## API 说明

### `GET /api/ai-status`

返回当前 AI 配置状态，不返回密钥或访问码：

```json
{
  "ok": true,
  "configured": false,
  "gate": false,
  "model": "glm-4-flash"
}
```

### `POST /api/chat`

请求示例：

```http
Content-Type: application/json
x-ai-access-code: optional-access-code
```

```json
{
  "messages": [
    { "role": "user", "content": "请解释什么是矢量数据。" }
  ],
  "context": {
    "chapter": "第一节 什么是 GIS",
    "pageTitle": "地理事物及其表达方法",
    "textbookPages": "p59",
    "terms": [],
    "figures": []
  }
}
```

`context` 由前端按当前页面生成，字段可省略；`messages` 至少需要一条有效消息。

成功时返回 `text/event-stream`，事件数据为 JSON：

```text
data: {"type":"delta","text":"矢量数据"}

data: {"type":"done"}
```

常见 HTTP 错误：

| 状态码 | 含义 |
| --- | --- |
| `400` | 没有有效问题或请求格式不正确 |
| `401` | 访问码缺失或错误 |
| `429` | 提问过于频繁 |
| `503` | 服务端未配置模型密钥 |

上游超时或网络异常通常通过 SSE `error` 事件返回，随后发送 `done`。

## 目录结构

```text
web_learn/
├── src/
│   ├── components/
│   │   ├── Home.tsx              # 首页、课程目录与入口
│   │   ├── FlowReader.tsx        # 连续阅读、目录、进度与面板布局
│   │   ├── PlatformWindow.tsx    # MiniGIS iframe、预置与引导通信
│   │   ├── AiPanel.tsx           # AI 问答与访问码
│   │   ├── GuideOverlay.tsx      # GIS 锚点高亮与操作引导
│   │   ├── Term.tsx              # 行内术语解释
│   │   ├── flow/                 # 正文块、插图、封面渲染
│   │   └── frontier/             # 科创前沿页面与可视化
│   ├── content/
│   │   ├── book.ts               # 教材元信息与章节结构
│   │   ├── outline.ts            # 小节大纲与页码索引
│   │   ├── sections/             # 四节教材正文与三个情景
│   │   ├── figures.ts            # 插图清单、图注和页码
│   │   ├── glossary.ts           # 术语词典
│   │   └── frontier.ts           # 前沿资料、来源与图片署名
│   ├── guide/
│   │   └── steps.ts              # 各章节 GIS 实操步骤
│   ├── lib/
│   │   └── readingPosition.ts    # 本机阅读位置
│   ├── styles/                   # 阅读界面与响应式样式
│   ├── App.tsx                   # 首页、阅读器、前沿页切换
│   ├── config.ts                 # MiniGIS URL/origin 配置
│   └── main.tsx                  # React 入口
├── server/
│   ├── server.ts                 # Express、AI 代理、限流与静态托管
│   └── teachingPrompt.ts         # 教学问答系统提示词
├── public/
│   ├── figures/                  # 教材插图
│   └── frontier/                 # 前沿专题图片
├── index.html
├── vite.config.ts
├── package.json
├── pnpm-lock.yaml
├── LICENSE
└── NOTICE.md
```

## 内容维护

### 修改教材或情景正文

正文位于 `src/content/sections/`，由 `src/components/flow/Blocks.tsx` 按内容块类型渲染。修改时应保持现有内容模型，不要把大段正文直接写入 React 组件。

### 增加或替换插图

1. 将图片放入 `public/figures/`。
2. 在 `src/content/figures.ts` 中维护文件名、图名、章节、教材页码和图注。
3. 在对应小节内容块中通过 `figureId` 引用。
4. 确认图片具有公开再分发所需的授权，并同步更新 `NOTICE.md`。

### 修改 GIS 预置或引导

- 章节预置位于 `src/components/PlatformWindow.tsx` 的 `SECTION_PRESETS`。
- 引导步骤位于 `src/guide/steps.ts`。
- 可用消息类型与 MiniGIS 侧 `src/teachingBridge/` 的实现必须同步。
- 新增指令时应校验 origin、窗口来源、参数和超时，并避免让预置自动执行完整分析或评分。
- 修改后需实际验证“发送—执行—回执—锚点更新”整条链路。

## 隐私与数据

教学站默认采用**本地优先、浏览器内存处理、无账号、无云端数据库**的设计：阅读行为、界面偏好和 GIS 交互状态默认只存在于当前浏览器内存或本机存储中，不会自动上传到教学站服务端。

### 数据在哪里处理

| 数据 | 默认位置 | 是否上传 |
| --- | --- | --- |
| 当前阅读位置、界面偏好、AI 面板宽度 | 浏览器 localStorage（本机） | 不上传；本站没有账号系统，不跨设备同步 |
| AI 访问码 | 浏览器 sessionStorage | 不上传；关闭当前浏览器会话后通常失效 |
| 教材正文、插图、情景与前沿内容 | 随站点静态资源加载 | 只读内容，不收集用户数据 |
| MiniGIS 平台中的地图、图层、分析结果 | MiniGIS 页面内存与本机存储 | 不经教学站上传；两站只通过 `postMessage` 传递预置与引导事件 |
| AI 问答的最近对话与当前页面上下文 | 仅在用户主动提问时经教学站服务端转发 | 不写入教学站数据库；服务端无数据库 |
| 限流计数（按 IP） | 教学站服务端进程内存 | 不持久化；重启或关闭服务即清空 |

教学站不包含统计分析、广告 SDK 或第三方遥测脚本，也不设置 Cookie 或账号会话。

### 仅内存与默认不上传说明

- 教学站自身不保存用户数据到磁盘或数据库；服务端只负责托管静态页面和可选的 AI 转发。内存中的限流计数在进程重启后清空，多实例之间不共享。
- 阅读位置、AI 面板宽度等少量偏好仅写入当前浏览器的 `localStorage`；AI 访问码仅写入 `sessionStorage`。清除浏览器站点数据即可删除这些记录。
- 嵌入式 MiniGIS 中的导入数据、编辑状态、空间分析与栅格结果只在 MiniGIS 浏览器页面内存或本机 IndexedDB 中处理，不会因为打开教学站而上传到教学站服务端。两站通信仅用于打开面板、载入示例数据、切换底图和操作引导等预置事件，不包含用户导入的数据内容。
- 使用 AI 问答时，最近 12 条对话和当前章节上下文会经教学站服务端转发给部署者配置的模型服务；服务端只保留请求处理所需的临时状态，不落库。未配置 `LLM_API_KEY` 时接口返回 `503`，页面显示本地提示，阅读与 GIS 联动不受影响。
- 模型密钥只从教学站服务端 `.env` 读取，不会下发到前端；`AI_ACCESS_CODE` 只用于请求头校验。服务端日志仅在异常时记录上游状态或错误摘要，部署者应根据实际日志策略设置保留周期。
- 请勿在问题、截图、测试数据或公开 Issue 中输入个人敏感信息、真实密钥或未经授权的地理数据。

### 使用与部署建议

- 共用电脑使用后，可通过浏览器“清除站点数据”删除本地 `localStorage` 与 `sessionStorage` 记录。
- 公网部署时，请自行配置 HTTPS、反向代理访问控制、日志保留周期和限流。
- 如果密钥曾进入 Git 历史，应立即在模型服务平台吊销并重新生成，仅删除最新文件并不足够。
- 本项目的“无云端上传”指教学站与 MiniGIS 自身的服务端和前端行为；浏览器扩展、共享设备、在线底图服务商及部署者配置的第三方模型服务仍应按其各自规则评估风险。

## 常见问题

### 首页能打开，但平台一直显示等待连接

依次检查：

1. MiniGIS 是否已启动，并能通过其终端显示的地址单独打开；
2. `VITE_PLATFORM_URL` 或 `window.__LEARN_CONFIG__` 是否正确；
3. 教学站 origin 是否在 MiniGIS 白名单中；
4. 浏览器是否阻止了第三方 iframe、混合内容或不安全脚本；
5. 修改配置后是否重新构建并刷新页面。

### 局域网其他设备无法打开平台

将 `localhost` 改为服务器局域网 IP，并同步修改 MiniGIS 白名单与防火墙。仅把教学站地址发给学生不够，iframe 中的平台地址也必须是学生可访问的地址。

### HTTPS 部署后 iframe 空白

如果教学站是 HTTPS、MiniGIS 是 HTTP，浏览器会按混合内容阻止加载。请为 MiniGIS 配置 HTTPS，并更新 `VITE_PLATFORM_URL` 后重新构建。

### 修改了 `LEARN_PORT` 但访问失败

请确认访问的是新端口，并检查防火墙和反向代理。`VITE_PLATFORM_URL` 指向的是 MiniGIS，不受教学站 `LEARN_PORT` 影响；但 MiniGIS 宿主白名单需要使用新的教学站 origin。

### 生产启动提示 `dist` 不存在

先执行 `pnpm build`，再执行 `pnpm start`。如果使用独立部署目录，请确认 `dist/`、`server/`、`package.json`、锁文件和已安装依赖均已保留。

### AI 返回未配置、401 或 429

- `503`：未配置 `LLM_API_KEY`；
- `401`：访问码错误或缺失；
- `429`：超过当前 IP 的每分钟限制；
- 超时或网络错误：检查 `LLM_BASE_URL`、密钥额度、服务器出网和 `LLM_TIMEOUT_MS`。

AI 不可用不影响本地阅读和 GIS 功能。

### 阅读进度没有恢复

浏览器可能禁用了站点存储、清理了站点数据，或更换了浏览器/设备。隐私模式下也可能无法持久保存；这不影响正文阅读。

## 开发与贡献

### 常用命令

```bash
pnpm dev        # 开发模式，默认 5174
pnpm typecheck  # TypeScript 类型检查
pnpm build      # 构建前端到 dist/
pnpm start      # 生产模式启动，需先构建
```

提交前建议执行：

```bash
pnpm typecheck
pnpm build
```

修改平台联动时，还应同时启动 MiniGIS，验证至少一个情景的预置、回执和引导定位。

欢迎通过 Issue 报告内容错误、链接失效、无障碍问题或部署问题。提交 Pull Request 时请：

- 保持改动聚焦，避免无关格式化和依赖升级；
- 说明修改的章节、组件或接口；
- 附上类型检查、构建和必要的浏览器验证结果；
- 不加入真实密钥、个人数据、内部维护资料或来源不明的图片；
- 教材内容与外部资料修改应核对原始来源，并保留署名。

贡献的原创代码按 AGPL-3.0-only 提交；贡献者应确保有权授权所提交的内容。

## 许可证与素材

- 教学站原创源代码采用 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）**，完整文本见 [LICENSE](LICENSE)。
- 网络服务形式的使用同样涉及 AGPL 对应源码提供义务。修改教学站并通过网络提供服务时，应向用户提供对应源码及构建、运行所需配置。
- 第三方依赖、教材正文与插图、外部机构图片、论文、商标和地图服务不当然适用 AGPL。
- 教材与图片的具体来源、授权确认和署名要求见 [NOTICE.md](NOTICE.md)；MiniGIS 数据与第三方资源见 [../NOTICE.md](../NOTICE.md)。
- 下游单独复制、商用、修改或再分发教材内容和外部图片前，应自行核对原权利人的授权范围。
