# GIS「一键导出到平板」跨网页桥接协议 v1

本协议用于 GIS 平台（被 iframe 内嵌）与虚拟实验平台（宿主页）之间的纯前端数据传递，不依赖后端接口。

- 协议版本：`1`
- 通道：`window.postMessage`
- 文件兜底：宿主 3 秒未确认时，GIS 自动下载 JSON（评价）或 JPEG（地图），不丢数据
- 安全：GIS 只接受 `event.source === window.parent`；宿主只接受 origin 白名单内的消息

## 1. 消息类型

| 方向 | type | 说明 |
| --- | --- | --- |
| GIS → 宿主 | `minigis:bridge-ready` | 就绪广播，携带能力声明；可能重复发送 |
| GIS → 宿主 | `tms:gis-export` | 导出数据（`kind: 'evaluation' \| 'map'`） |
| 宿主 → GIS | `tms:bridge-hello` | 握手问候，携带 `nonce` |
| 宿主 → GIS | `tms:gis-ack` | 接收确认，`ok` 与失败原因 |
| 宿主 → GIS | `tms:gis-request` | 主动拉取（预留，v1 仅支持 `evaluation`） |

### 通用字段

所有消息都带 `version: 1`。版本不匹配时双方应忽略该消息。

## 2. 握手流程（nonce 确认）

```
GIS(iframe)                      宿主页
    |  minigis:bridge-ready          |
    |  (无 replyTo，启动广播)         |
    |------------------------------->|
    |                                | 收到 ready，回 hello（带 nonce）
    |  tms:bridge-hello {nonce}      |
    |<-------------------------------|
    |  minigis:bridge-ready {replyTo}|
    |------------------------------->| 校验 replyTo === 本次 nonce
    |                                | → connected，开始渲染平板列表
```

要点：

1. GIS 在 iframe 内启动时广播 `bridge-ready`，并在未握手前每 800ms 重试（最多 6 次）。
2. 宿主 `attachFrame` 后立即发 `hello`，并在 iframe `load` 后再发一次；未收到确认时每 800ms 重试（最多 6 次）。
3. 宿主只有在收到 `replyTo === 已发送的 nonce` 的 `bridge-ready` 时才认为握手成功。这样可避免把 GIS 的早期广播误判为确认。
4. GIS 只有在收到 `tms:bridge-hello` 后才把状态置为 `connected`，此时才会渲染「导出到平板」按钮。
5. 页面在 iframe 内刷新时握手会重新进行，无需宿主做额外处理。

## 3. 导出消息

```ts
interface BridgeExportMessage {
  type: 'tms:gis-export';
  version: 1;
  id: string;            // 唯一 ID，宿主按此去重
  kind: 'evaluation' | 'map';
  sentAt: number;        // 毫秒时间戳
  payload: EvaluationPayload | MapPayload;
}
```

宿主处理完成后回：

```ts
interface BridgeAckMessage {
  type: 'tms:gis-ack';
  version: 1;
  id: string;
  ok: boolean;
  reason?: 'invalid-payload' | 'storage-failed' | string;
}
```

GIS 等待 3 秒；未收到 `ok: true` 的 ack 时自动下载备份文件并在按钮旁提示。

## 4. 评价负载 `EvaluationPayload`

```ts
interface EvaluationPayload {
  generatedAt: number;
  templateId: string;          // 评价模型标识（如 shanhetao-zhejiang）
  cropName: string;            // 作物名（山核桃）
  weightsSum: number;          // AHP 权重和，约 1.0001
  consistencyRatio: number;    // AHP 一致性比率 CR
  factors: ExportFactorSpec[]; // 9 个指标：权重 + 分级阈值 / 分类映射
  record: CaseScoreRecord | null; // 最近一次完整评分记录
  labels: { grade: string; tier: string } | null; // 中文等级 / 徽章档位
  history: ScoreHistoryPoint[];   // 同案例历史成绩，新→旧，最多 10 条
  zoning: ZoningSnapshot | null;  // 最近一次综合区划统计
}
```

### 4.1 指标 `ExportFactorSpec`

```ts
interface ExportFactorSpec {
  id: string;        // C1..C9
  name: string;      // 指标中文名
  group: 'climate' | 'terrain' | 'soil';
  weight: number;    // AHP 权重 Pj
  ranges?: { min: number; max: number | null; score: number }[]; // 连续因子分级，max=null 表示正无穷
  classify?: Record<string, number>; // 分类因子（土壤）类别→分值
}
```

### 4.2 评分记录 `CaseScoreRecord`

```ts
interface CaseScoreRecord {
  id: string;
  caseSlug: string;      // 如 tianmu-hickory
  caseName: string;
  finishedAt: number;
  durationSec: number;
  total: number;         // 0~100
  grade: 'excellent' | 'good' | 'pass' | 'improve';
  tier: 'gold' | 'silver' | 'bronze' | 'none';
  sections: {
    id: 'answers' | 'completion' | 'behavior';
    label: string;
    score: number;
    max: number;
    items: { id: string; label: string; score: number; max: number; state: 'full' | 'partial' | 'miss'; detail?: string }[];
  }[];
  summary: {
    questionsTotal: number;
    questionsCorrect: number;
    questionsFirstTry: number;
    wrongAnswers: number;
    actsDone: number;
    actsTotal: number;
    milestones: { id: string; label: string; met: boolean }[];
    keyActions: { id: string; label: string; met: boolean }[];
    toolCategories: string[];
    errorCount: number;
    reworkCount: number;
    labelCount: number;
    durationSec: number;
    skipped: boolean;
    behaviorNotes: string[];
  };
  aiComment?: string;
  aiCommentAt?: number;
}
```

### 4.3 区划快照 `ZoningSnapshot`

```ts
interface ZoningSnapshot {
  ranAt: number;
  masked: boolean;                     // 是否应用土地利用掩膜
  maskLayer: string | null;
  totalPixels: number;
  beforeValid: number;
  afterValid: number;
  breaks: { min: number; max: number; score: number }[]; // Jenks 三分类
  factors: { id: string; name: string; weight: number }[]; // 参与区划的归一化权重
  zones: { level: number; label: string; count: number; ratio: number }[]; // 3 最适宜 / 2 适宜 / 1 不适宜
}
```

> 本会话未运行过综合区划时 `zoning` 为 `null`，接收端需做空值处理。

## 5. 地图负载 `MapPayload`

```ts
interface MapPayload {
  generatedAt: number;
  title: string;
  image: { dataUrl: string; width: number; height: number; mime: 'image/jpeg' };
  map: {
    zoom: number | null;
    center: [number, number] | null;                    // [lat, lng]
    bounds: [[number, number], [number, number]] | null;
  };
  layers: { id: string; name: string; type: string; visible: boolean }[];
}
```

约定：`image.dataUrl` 为 JPEG，长边 ≤ 1600px、质量 0.85；单张体积通常在 100~500KB。

## 6. 宿主侧接收模块

`tabletReceiver.ts`（同目录，另附编译好的 `tabletReceiver.js`）为自包含实现，无第三方依赖：

```ts
import { createTabletReceiver } from './tabletReceiver';

const receiver = createTabletReceiver({
  allowedOrigins: ['https://gis.example.com'],
  maxItems: 12,
  onChange: (items) => renderList(items),
  onWarn: (msg) => console.warn(msg),
});

receiver.start();
receiver.attachFrame(iframeEl);   // iframe 挂载后调用
receiver.getItems();              // 列表（新→旧）
await receiver.getImage(id);      // 地图 JPEG dataURL
await receiver.removeItem(id);    // 删除单条
receiver.isConnected();           // 握手状态
receiver.stop();                  // 组件卸载
```

存储策略：

- 评价数据存 `localStorage`（默认 key `tablet_bridge_items_v1`）；
- 地图图片存 IndexedDB（库 `tablet_bridge_images`，store `images`）；
- 列表上限默认 12 条，超出淘汰最旧一条并清理其图片。

## 7. 接入检查清单

1. iframe 的 `src` 指向 GIS 平台地址，并允许其运行（无需 `sandbox`；如需请保留 `allow-scripts allow-same-origin allow-forms`）。
2. `allowedOrigins` 填写 GIS 平台的真实 origin（协议 + 域名 + 端口），不要使用 `*`。
3. 在 iframe `load` 完成后调用 `attachFrame`，否则握手会延迟到 load 事件触发。
4. 地图导出必须由用户在 GIS 的「布局视图」内主动点击，宿主无法远程触发截图。
5. 若宿主页存在 CSP，需允许 GIS origin 的 `frame-src`。
