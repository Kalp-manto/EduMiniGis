/**
 * SampleDataModal - 示例数据浏览器（开源版）
 *
 * 结构：
 *  - 常规数据：左侧使用“全国 / 省 / 市”分级筛选表格按地区筛选，表格只包含
 *    行政区名称与代码，不加载、不绘制任何地图；右侧列出清单条目；
 *  - 情景数据：按地区分栏目（天目山 / 建德—新安江 / 乐山 / 五角场），栏目内再分
 *    矢量数据 / 栅格数据；
 *  - 我的数据库：用户自建数据库（浏览器 IndexedDB），可增删数据并加载到地图；
 *  - 数据文件仍然只在用户点「加载」时 fetch 单条 url；清单按需加载并缓存。
 *
 * 开源版不包含占位条目与来源受限的行政区衍生数据；每个尺度只显示该尺度专属的数据。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import SampleRegionTable from './SampleRegionTable';
import type {
  SampleCity,
  SampleCitySelection,
  SampleProvince,
  SampleProvinceSelection,
} from './sampleRegionTypes';
import SampleLibraryPanel from './SampleLibraryPanel';
import {
  listDatabases,
  readItemFile,
  type RegionLevel,
  type RegionTag,
  type SampleLibraryDatabase,
  type SampleLibraryItemMeta,
} from '../utils/sampleLibraryStore';

export interface SampleDataset {
  id: string;
  name: string;
  category: string;
  icon: string;
  format: string;
  sizeKB: number;
  description: string;
  url?: string;
  generator?: string;
  action?: string;
  /** 属性字段名（矢量数据由清单登记；栅格为空表示无字段表） */
  fields?: string[];
  /** 数据来源说明 */
  source?: string;
  /** 本地数据库条目的原始文件名（下载/加载时用于推断扩展名） */
  filename?: string;
  /** 常规数据 / 情景数据（决定常规页归属） */
  dataClass?: 'regular' | 'scenario';
  /** 同一文件还可出现在哪些情景栏目；不复制条目、不改变常规分类 */
  scenarioGroups?: string[];
  /** 行政区覆盖级别 */
  regionLevel?: 'national' | 'province' | 'city' | 'county';
  /** 覆盖的省级行政区代码（6 位） */
  provinceCodes?: string[];
  /** 占位条目：缺少可加载文件，只做说明 */
  placeholder?: boolean;
  /** 开源版未提供：该数据集依赖来源受限的行政区几何，不做网络请求 */
  openSourceUnavailable?: boolean;
  /** 开源版未提供时的说明 */
  unavailableReason?: string;
  /** 地区分类标签（纯文本名称 + 行政区代码） */
  regionTags?: RegionTag[];
  /** 用户本地库条目来源（用于直接读取 Blob 并加载） */
  library?: {
    databaseId: string;
    databaseName: string;
    itemId: string;
  };
  /** 结构化来源元信息（机构 / 数据集 / 年份 / 分辨率 / 许可 / 引用） */
  sourceMeta?: {
    org?: string;
    dataset?: string;
    year?: string;
    resolution?: string;
    license?: string;
    citation?: string;
    url?: string;
    notes?: string;
  };
  /** 数据性质标注 */
  dataNature?: 'ai-derived-sample' | 'internal-test' | 'public-source';
  /** 免责声明：仅 AI 处理生成 / 内部测试数据使用 */
  disclaimer?: string;
  /** 第三方数据署名（如 OpenStreetMap ODbL） */
  attribution?: string;
}

interface SampleDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoadSampleItem: (item: SampleDataset) => void;
  /** 仅 DEM 数据：加载为图层后进入 3D 地形预览 */
  onViewSample3D?: (item: SampleDataset) => void | Promise<void>;
}

type Tab = 'regular' | 'scenario' | 'library';

interface ScenarioGroup {
  key: string;
  name: string;
  description: string;
  total: number;
  vector: SampleDataset[];
  raster: SampleDataset[];
  /** 栏目级免责声明（情景数据统一标注） */
  disclaimer?: string;
  /** 栏目级第三方署名（乐山 OSM 数据） */
  attribution?: string;
}

const MANIFEST_URL = '/demo-data/sample-manifest.json';
const REGION_TREE_URL = '/demo-data/region-tree.json';

/** 同一个 JSON 只请求一次；失败后允许重试 */
const jsonCache = new Map<string, Promise<unknown>>();
function fetchJson<T>(url: string): Promise<T> {
  const cached = jsonCache.get(url);
  if (cached) return cached as Promise<T>;
  const request = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`加载失败 (${response.status})`);
      return response.json();
    })
    .catch((error) => {
      jsonCache.delete(url);
      throw error;
    });
  jsonCache.set(url, request);
  return request as Promise<T>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '加载失败';
}

const SCENARIO_REGION_META: Record<string, { name: string; description: string }> = {
  tianmu: {
    name: '天目山',
    description: '山核桃适宜性评价：DEM、土壤、土地利用与调查区边界。',
  },
  jiande: {
    name: '建德—新安江',
    description: '新安江流域污染泄漏排查：DEM、地表覆盖、行政区划与情景点位。',
  },
  leshan: {
    name: '乐山—三江汇流',
    description: '三江洪水淹没分析：DEM、地表覆盖、河流、道路与洪水参考点。',
  },
  coffee: {
    name: '上海—五角场选址',
    description: '咖啡店/奶茶店选址分析：基于 OpenStreetMap 真实路网、建筑/用地轮廓整理的地块、道路、地铁站、现有门店、需求点、居住区与限制区（© OpenStreetMap contributors，ODbL）。',
  },
};
const SCENARIO_REGION_ORDER = ['tianmu', 'jiande', 'leshan', 'coffee'];

/** 类别节点的展示顺序与图标 */
const CATEGORY_META: Record<string, { icon: string; order: number }> = {
  DEM: { icon: '🗻', order: 0 },
  其他栅格: { icon: '🧮', order: 1 },
  矢量面: { icon: '🧩', order: 2 },
  矢量线: { icon: '🌊', order: 3 },
  矢量点: { icon: '📍', order: 4 },
};

const REGION_LEVEL_META: Record<RegionLevel, { label: string; icon: string }> = {
  province: { label: '省', icon: '🏛️' },
  city: { label: '市', icon: '🏙️' },
  county: { label: '区县', icon: '🏘️' },
};

const DATA_NATURE_META: Record<
  'ai-derived-sample' | 'internal-test' | 'public-source',
  { label: string; className: string }
> = {
  'ai-derived-sample': { label: 'AI 处理生成', className: 'bg-error/10 text-error' },
  'internal-test': { label: '内部测试', className: 'bg-surface-container-high text-on-surface-variant' },
  'public-source': { label: '公开来源', className: 'bg-primary/10 text-primary' },
};

function DataNatureBadge({
  nature,
}: {
  nature?: 'ai-derived-sample' | 'internal-test' | 'public-source';
}) {
  if (!nature) return null;
  const meta = DATA_NATURE_META[nature];
  return (
    <span
      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${meta.className}`}
      data-data-nature={nature}
    >
      {meta.label}
    </span>
  );
}

function DataNatureNotice() {
  return (
    <div
      className="shrink-0 border-b border-outline-variant bg-surface-container-low px-5 py-2"
      data-data-nature-notice="true"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 text-[10px] leading-relaxed text-on-surface-variant">
        <span>
          <span className="font-medium text-on-surface">AI 处理生成：</span>
          AI 处理生成的示例数据，仅供参考，不保证真实性与科学性（天目山、建德、乐山等情景数据）。
        </span>
        <span>
          <span className="font-medium text-on-surface">内部测试：</span>
          内部测试数据，仅供参考。
        </span>
        <span>
          <span className="font-medium text-on-surface">公开来源：</span>
          Natural Earth、USGS、CHELSA、WorldCover 等按原始来源与许可标注，不标为 AI 生成。
        </span>
      </div>
    </div>
  );
}

/** 从内置清单纯文本推断地区标签；不查外部名称表，也不含任何几何/坐标 */
function builtinRegionOf(item: SampleDataset): RegionTag | null {
  const level = item.regionLevel;
  if (!level || level === 'national') return null;
  const code = item.provinceCodes?.[0] ?? '';
  const parts = item.name.split('·');
  let name = parts.length > 1 ? parts[parts.length - 1].trim() : '';
  if (!name) {
    if (/^全国/.test(item.name)) {
      // 全国汇总类数据不强行归属到某个地区
      return { level: level as RegionLevel, name: '', code };
    }
    const matched = item.name.match(/^(.+?(?:省|市|自治区|特别行政区|自治州|地区|盟|区|县))/);
    if (matched) name = matched[1];
  }
  return { level: level as RegionLevel, name, code };
}

function libraryItemToDataset(
  database: SampleLibraryDatabase,
  item: SampleLibraryItemMeta,
): SampleDataset {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    icon:
      item.category === '本地栅格' ? '🗻' : item.category === '本地矢量' ? '🧩' : '📄',
    format: item.format,
    sizeKB: item.sizeKB,
    description: item.description,
    fields: item.fields,
    filename: item.filename,
    source: `本地数据库「${database.name}」`,
    regionTags: item.regionTags,
    library: {
      databaseId: database.id,
      databaseName: database.name,
      itemId: item.id,
    },
  };
}

interface RegularEntry {
  key: string;
  dataset: SampleDataset;
  origin: 'builtin' | 'library';
  region: RegionTag | null;
  scopeLabel: string;
}

const CLAMP_STYLE: CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
};

const SEARCH_LIMIT = 60;

function formatSize(sizeKB: number): string {
  if (!sizeKB || sizeKB <= 0) return '运行时生成';
  return sizeKB >= 1024 ? `${(sizeKB / 1024).toFixed(2)} MB` : `${sizeKB.toFixed(1)} KB`;
}

function matchesKeyword(item: SampleDataset, keyword: string): boolean {
  return (
    item.name.toLowerCase().includes(keyword) ||
    item.id.toLowerCase().includes(keyword) ||
    item.description.toLowerCase().includes(keyword)
  );
}

function isVectorCategory(category: string): boolean {
  return category.startsWith('矢量');
}

function scopeLabelOf(item: SampleDataset): string {
  if (item.dataClass === 'scenario') return '情景';
  if (item.regionLevel === 'national') return '全国';
  if (item.regionLevel === 'city') return '市级';
  if (item.regionLevel === 'county') return '县级';
  if (item.regionLevel === 'province') return '省级';
  return '通用示例';
}

function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-on-surface-variant">
      <span className="inline-block h-4 w-4 rounded-full border-2 border-outline border-t-transparent animate-spin" />
      {label ?? '加载中...'}
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-outline-variant bg-surface-container-low px-3 py-4">
      <p className="text-sm font-medium text-on-surface">{title}</p>
      {description && (
        <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">{description}</p>
      )}
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-3">
      <p className="text-xs leading-relaxed text-error">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 rounded border border-error/40 px-2.5 py-1 text-xs text-error hover:bg-error/10"
      >
        重试
      </button>
    </div>
  );
}

function TestDataNotice() {
  return (
    <div className="mt-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 text-[11px] leading-relaxed text-on-surface-variant">
      <span className="font-medium text-on-surface">数据声明：</span>
      AI 处理生成的示例数据不保证真实性与科学性；内部测试数据仅供参考；
      Natural Earth / USGS / HydroSHEDS 等公开来源按原始来源与许可标注。
      开源版仅保留可直接加载的条目，不包含占位数据或来源受限的行政区衍生数据。
    </div>
  );
}

interface DatasetRowProps {
  item: SampleDataset;
  scopeLabel?: string;
  regionLabel?: string;
  loading: boolean;
  onOpen: () => void;
  onLoad: () => void;
}

function DatasetRow({ item, scopeLabel, regionLabel, loading, onOpen, onLoad }: DatasetRowProps) {
  return (
    <div
      className="rounded-lg border border-outline-variant bg-surface p-2.5 transition-colors hover:border-primary/60"
      data-sample-dataset-name={item.name}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-start gap-2 text-left"
        title="查看详情"
      >
        <span className="mt-0.5 shrink-0">
          <ThemedIcon emoji={item.icon} size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-on-surface">{item.name}</span>
            {scopeLabel && (
              <span className="shrink-0 rounded-full bg-surface-container-high px-1.5 py-0.5 text-[10px] text-on-surface-variant">
                {scopeLabel}
              </span>
            )}
            {regionLabel && (
              <span className="shrink-0 rounded-full bg-secondary-container px-1.5 py-0.5 text-[10px] text-secondary">
                {regionLabel}
              </span>
            )}
            <DataNatureBadge nature={item.dataNature} />
            {item.openSourceUnavailable && (
              <span className="shrink-0 rounded-full bg-error/10 px-1.5 py-0.5 text-[10px] text-error">
                开源版未提供
              </span>
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-on-surface-variant">
            <span>{item.category}</span>
            <span>{item.format}</span>
            <span>
              {item.openSourceUnavailable
                ? '无数据文件'
                : item.placeholder
                  ? '占位'
                  : formatSize(item.sizeKB)}
            </span>
          </span>
        </span>
      </button>
      <p
        className="mt-1.5 text-xs leading-relaxed text-on-surface-variant"
        style={CLAMP_STYLE}
        title={item.description}
      >
        {item.description}
      </p>
      <div className="mt-2 flex justify-end">
        {item.openSourceUnavailable ? (
          <span
            className="rounded bg-surface-container-high px-3 py-1 text-xs text-on-surface-variant"
            data-sample-unavailable="true"
          >
            开源版未提供
          </span>
        ) : item.placeholder ? (
          <span className="rounded bg-surface-container-high px-3 py-1 text-xs text-on-surface-variant">
            占位数据
          </span>
        ) : (
          <button
            type="button"
            onClick={onLoad}
            disabled={loading}
            className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            {loading ? '加载中...' : '加载'}
          </button>
        )}
      </div>
    </div>
  );
}

function ScenarioItemCard({
  item,
  loading,
  onOpen,
  onLoad,
  onView3D,
}: {
  item: SampleDataset;
  loading: boolean;
  onOpen: () => void;
  onLoad: () => void;
  onView3D?: () => void;
}) {
  return (
    <div className="rounded-lg border border-outline-variant bg-surface p-2.5 transition-colors hover:border-primary/60">
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-2 text-left">
        <span className="mt-0.5 shrink-0">
          <ThemedIcon emoji={item.icon} size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-on-surface">{item.name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-on-surface-variant">
            <DataNatureBadge nature={item.dataNature} />
            <span>{item.format} · {formatSize(item.sizeKB)}</span>
          </span>
        </span>
      </button>
      <p
        className="mt-1.5 text-xs leading-relaxed text-on-surface-variant"
        style={CLAMP_STYLE}
        title={item.description}
      >
        {item.description}
      </p>
      <div className="mt-2 flex gap-1.5">
        {onView3D && (
          <button
            type="button"
            data-testid={`sample-3d-${item.id}`}
            onClick={onView3D}
            disabled={loading}
            title="加载该 DEM 图层并进入 3D 地形预览"
            className="shrink-0 rounded border border-primary/50 px-2 py-1 text-xs text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
          >
            3D 预览
          </button>
        )}
        <button
          type="button"
          onClick={onLoad}
          disabled={loading}
          className="flex-1 rounded bg-primary py-1 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
        >
          {loading ? '加载中...' : '加载'}
        </button>
      </div>
    </div>
  );
}

function ItemDetail({
  item,
  loading,
  onLoad,
  onBack,
  onView3D,
}: {
  item: SampleDataset;
  loading: boolean;
  onLoad: () => void;
  onBack: () => void;
  onView3D?: () => void;
}) {
  return (
    <div className="p-4">
      <button
        type="button"
        onClick={onBack}
        className="mb-3 text-xs text-on-surface-variant transition-colors hover:text-primary"
      >
        ← 返回列表
      </button>

      <div className="flex items-start gap-2">
        <div className="text-3xl leading-none">
          <ThemedIcon emoji={item.icon} size={30} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold text-on-surface">{item.name}</h3>
          <div className="mt-1 break-all text-xs text-on-surface-variant">{item.id}</div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {item.dataClass && (
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] ${
              item.dataClass === 'regular'
                ? 'bg-primary/10 text-primary'
                : 'bg-secondary-container text-secondary'
            }`}
          >
            {item.dataClass === 'regular' ? '常规数据' : '情景数据'}
          </span>
        )}
        <span className="rounded-full bg-surface-container-high px-2 py-0.5 text-[11px] text-on-surface-variant">
          {item.category}
        </span>
        <span className="rounded-full bg-surface-container-high px-2 py-0.5 text-[11px] text-on-surface-variant">
          {item.format}
        </span>
        <DataNatureBadge nature={item.dataNature} />
        <span className="rounded-full bg-surface-container-high px-2 py-0.5 text-[11px] text-on-surface-variant">
          {item.placeholder ? '占位' : formatSize(item.sizeKB)}
        </span>
      </div>

      <section className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold text-primary">完整描述</h4>
        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-on-surface">
          {item.description}
        </p>
      </section>

      {item.disclaimer && (
        <p className="mt-2 rounded border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-[11px] leading-relaxed text-on-surface-variant">
          <span className="font-medium text-on-surface">数据性质：</span>
          {item.disclaimer}
        </p>
      )}
      {item.attribution && (
        <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">
          {item.attribution}
        </p>
      )}
      {item.openSourceUnavailable && (
        <p className="mt-2 rounded border border-error/30 bg-error/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-error">
          <span className="font-medium">该数据集未随开源版提供。</span>
          {item.unavailableReason ?? '请使用完整版，或自行导入合规数据后使用。'}
        </p>
      )}

      <section className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold text-primary">字段说明</h4>
        {item.fields && item.fields.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {item.fields.map((field) => (
              <span
                key={field}
                className="rounded border border-outline-variant px-2 py-0.5 font-mono text-[11px] text-on-surface-variant"
              >
                {field}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-on-surface-variant">
            {item.category === 'DEM' ||
            item.category === 'GeoTIFF' ||
            item.category === '其他栅格' ||
            item.category === '本地栅格'
              ? '栅格数据没有独立字段表：每个像元的值就是数据本身，渲染/分析时按像元读取。'
              : '清单未登记字段说明；加载后可在属性表查看实际字段。'}
          </p>
        )}
      </section>

      {item.regionTags && item.regionTags.length > 0 && (
        <section className="mt-4">
          <h4 className="mb-1.5 text-xs font-semibold text-primary">地区分类标签</h4>
          <div className="flex flex-wrap gap-1.5">
            {item.regionTags.map((tag) => (
              <span
                key={`${tag.level}-${tag.name}-${tag.code}`}
                className="rounded-full bg-secondary-container px-2 py-0.5 text-[11px] text-secondary"
              >
                {REGION_LEVEL_META[tag.level].label} · {tag.name || '未填写名称'}
                {tag.code ? `（${tag.code}）` : ''}
              </span>
            ))}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">
            标签仅保存名称与代码文本，不含边界几何、坐标中心或 bbox。
          </p>
        </section>
      )}

      <section className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold text-primary">来源</h4>
        <p className="break-words text-xs leading-relaxed text-on-surface-variant">
          {item.source ?? (item.generator ? `运行时生成（${item.generator}）` : '仓库内置教学示例')}
        </p>
      </section>

      {item.sourceMeta && (
        <section className="mt-4">
          <h4 className="mb-1.5 text-xs font-semibold text-primary">来源与许可</h4>
          <dl className="space-y-1 text-xs leading-relaxed text-on-surface-variant">
            {item.sourceMeta.org && (
              <div>
                <dt className="inline text-on-surface">机构：</dt>
                <dd className="inline">{item.sourceMeta.org}</dd>
              </div>
            )}
            {item.sourceMeta.dataset && (
              <div>
                <dt className="inline text-on-surface">数据集：</dt>
                <dd className="inline">{item.sourceMeta.dataset}</dd>
              </div>
            )}
            {item.sourceMeta.year && (
              <div>
                <dt className="inline text-on-surface">年份：</dt>
                <dd className="inline">{item.sourceMeta.year}</dd>
              </div>
            )}
            {item.sourceMeta.resolution && (
              <div>
                <dt className="inline text-on-surface">分辨率：</dt>
                <dd className="inline">{item.sourceMeta.resolution}</dd>
              </div>
            )}
            {item.sourceMeta.license && (
              <div>
                <dt className="inline text-on-surface">许可：</dt>
                <dd className="inline">{item.sourceMeta.license}</dd>
              </div>
            )}
            {item.sourceMeta.citation && (
              <div>
                <dt className="inline text-on-surface">引用：</dt>
                <dd className="inline break-all">{item.sourceMeta.citation}</dd>
              </div>
            )}
            {item.sourceMeta.notes && (
              <div>
                <dt className="inline text-on-surface">说明：</dt>
                <dd className="inline">{item.sourceMeta.notes}</dd>
              </div>
            )}
          </dl>
        </section>
      )}

      <section className="mt-4">
        <h4 className="mb-1.5 text-xs font-semibold text-primary">数据地址</h4>
        <p className="break-all font-mono text-[11px] text-on-surface-variant">
          {item.openSourceUnavailable
            ? '（开源版未提供数据文件）'
            : item.url ||
              (item.library
                ? `本地数据库文件：${item.filename ?? item.name}`
                : item.placeholder
                  ? '（占位说明，无数据文件）'
                  : '（无文件，运行时生成）')}
        </p>
      </section>

      {item.openSourceUnavailable ? (
        <p className="mt-4 rounded border border-dashed border-error/30 bg-error/5 px-3 py-2 text-xs leading-relaxed text-error">
          该数据集未随开源版提供，因此「加载」按钮已禁用，也不会发起网络请求。
        </p>
      ) : item.placeholder ? (
        <p className="mt-4 rounded border border-dashed border-outline-variant bg-surface-container-low px-3 py-2 text-xs leading-relaxed text-on-surface-variant">
          该条为占位说明：缺少可加载的源数据文件，平台不提供可加载文件，也不填充估计值。
        </p>
      ) : (
        <div className="mt-4 space-y-2">
          {onView3D && (
            <button
              type="button"
              data-testid={`sample-detail-3d-${item.id}`}
              onClick={onView3D}
              disabled={loading}
              className="w-full rounded border border-primary bg-primary/10 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-60"
            >
              ⛰️ 加载并 3D 预览高程
            </button>
          )}
          <button
            type="button"
            onClick={onLoad}
            disabled={loading}
            className="w-full rounded bg-primary py-2 text-sm text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            {loading ? '加载中...' : '加载此数据'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function SampleDataModal({
  isOpen,
  onClose,
  onLoadSampleItem,
  onViewSample3D,
}: SampleDataModalProps) {
  const [tab, setTab] = useState<Tab>('regular');
  const [keyword, setKeyword] = useState('');
  const [active, setActive] = useState<SampleDataset | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [selectedProvince, setSelectedProvince] = useState<SampleProvinceSelection | null>(null);
  const [selectedCity, setSelectedCity] = useState<SampleCitySelection | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [manifest, setManifest] = useState<SampleDataset[] | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [regionTree, setRegionTree] = useState<
    Array<{ code: string; name: string; cities: SampleCity[] }>
  >([]);

  // 用户本地数据库（用于把用户条目并入艺术索引与列表）
  const [libraryDatabases, setLibraryDatabases] = useState<SampleLibraryDatabase[] | null>(null);
  const [libraryVersion, setLibraryVersion] = useState(0);

  const refreshLibrary = useCallback(async () => {
    try {
      setLibraryDatabases(await listDatabases());
    } catch {
      setLibraryDatabases([]);
    }
  }, []);

  useEffect(() => {
    if (isOpen) void refreshLibrary();
  }, [isOpen, refreshLibrary, libraryVersion]);

  const resetRef = useRef(false);
  const manifestRequestedRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // 关闭时清理本次会话的选择与错误；已加载的清单保留在内存中复用
  useEffect(() => {
    if (isOpen) {
      resetRef.current = false;
      return;
    }
    if (resetRef.current) return;
    resetRef.current = true;
    setTab('regular');
    setKeyword('');
    setActive(null);
    setLoadingId(null);
    setSelectedProvince(null);
    setSelectedCity(null);
    setCategoryFilter('all');
    setManifestError(null);
    manifestRequestedRef.current = false;
  }, [isOpen]);

  // 清单：打开弹窗后按需读取一次（用 ref 防止 loading 状态变化重复触发）
  useEffect(() => {
    if (!isOpen || manifest || manifestError || manifestRequestedRef.current) return;
    manifestRequestedRef.current = true;
    setManifestLoading(true);
    fetchJson<{ datasets?: SampleDataset[] }>(MANIFEST_URL)
      .then((payload) => {
        setManifest((payload?.datasets ?? []) as SampleDataset[]);
      })
      .catch((error) => {
        manifestRequestedRef.current = false;
        if (isOpenRef.current) setManifestError(`示例数据清单加载失败：${messageOf(error)}`);
      })
      .finally(() => {
        setManifestLoading(false);
      });
  }, [isOpen, manifest, manifestError]);

  // 分级筛选表格的省 / 市名称索引（纯文本，无地图几何或坐标）。
  useEffect(() => {
    if (!isOpen || regionTree.length > 0) return;
    fetchJson<{
      provinces?: Array<{
        code?: string;
        name?: string;
        cities?: Array<{ code?: string; name?: string }>;
      }>;
    }>(REGION_TREE_URL)
      .then((payload) => {
        const list = (payload.provinces ?? [])
          .filter((province) => /^\d{6}$/.test(province.code ?? '') && province.name)
          .map((province) => ({
            code: province.code!,
            name: province.name!,
            cities: (province.cities ?? [])
              .filter((city) => city.code && city.name)
              .map((city) => ({ code: city.code!, name: city.name! })),
          }));
        if (list.length > 0) setRegionTree(list);
      })
      .catch(() => {
        // 索引加载失败时仍可浏览清单条目，筛选表会由清单中的地区标签回退构建。
      });
  }, [isOpen, regionTree.length]);

  const retryManifest = () => {
    manifestRequestedRef.current = false;
    setManifestError(null);
  };

  const regularItems = useMemo(
    () => (manifest ?? []).filter((item) => item.dataClass !== 'scenario'),
    [manifest],
  );
  const scenarioItems = useMemo(
    () =>
      (manifest ?? []).filter(
        (item) => item.dataClass === 'scenario' || (item.scenarioGroups?.length ?? 0) > 0,
      ),
    [manifest],
  );

  const builtinEntries = useMemo<RegularEntry[]>(
    () =>
      regularItems.map((item) => ({
        key: `builtin:${item.id}`,
        dataset: item,
        origin: 'builtin' as const,
        region: builtinRegionOf(item),
        scopeLabel: scopeLabelOf(item),
      })),
    [regularItems],
  );

  const libraryEntries = useMemo<RegularEntry[]>(
    () =>
      (libraryDatabases ?? []).flatMap((database) =>
        database.items.map((item) => ({
          key: `library:${database.id}:${item.id}`,
          dataset: libraryItemToDataset(database, item),
          origin: 'library' as const,
          region: item.regionTags?.[0] ?? null,
          scopeLabel: '我的库',
        })),
      ),
    [libraryDatabases],
  );

  const regularEntries = useMemo(
    () => [...libraryEntries, ...builtinEntries],
    [libraryEntries, builtinEntries],
  );

  const entryRegionTags = (entry: RegularEntry): RegionTag[] => {
    if (entry.origin === 'library') return entry.dataset.regionTags ?? [];
    return entry.region ? [entry.region] : [];
  };

  const provinceCodesOfEntry = (entry: RegularEntry): string[] => {
    if (entry.origin === 'builtin') {
      if (entry.dataset.regionLevel !== 'province') return [];
      return entry.dataset.provinceCodes ?? [];
    }
    return entryRegionTags(entry)
      .filter((tag) => tag.level === 'province')
      .map((tag) => tag.code)
      .filter((code) => /^\d{6}$/.test(code));
  };

  const isNationalEntry = (entry: RegularEntry): boolean => {
    if (entry.origin === 'builtin') {
      return (
        entry.dataset.regionLevel === 'national' ||
        (!entry.dataset.regionLevel && (entry.dataset.provinceCodes?.length ?? 0) === 0)
      );
    }
    return entryRegionTags(entry).length === 0;
  };

  const matchesProvinceLevel = (entry: RegularEntry, province: SampleProvinceSelection): boolean => {
    if (entry.origin === 'builtin') {
      return (
        entry.dataset.regionLevel === 'province' &&
        (entry.dataset.provinceCodes ?? []).includes(province.code)
      );
    }
    return entryRegionTags(entry).some(
      (tag) => tag.level === 'province' && (tag.code === province.code || tag.name === province.name),
    );
  };

  const matchesCityLevel = (entry: RegularEntry, city: SampleCitySelection): boolean => {
    if (entry.origin === 'builtin') {
      const cityTags = entryRegionTags(entry).filter((tag) => tag.level === 'city');
      if (cityTags.length > 0) {
        return cityTags.some((tag) => tag.code === city.code || tag.name === city.name);
      }
      return (
        entry.dataset.regionLevel === 'city' &&
        (entry.dataset.provinceCodes ?? []).includes(city.provinceCode) &&
        entry.dataset.name.includes(city.name)
      );
    }
    return entryRegionTags(entry).some(
      (tag) => tag.level === 'city' && (tag.code === city.code || tag.name === city.name),
    );
  };

  const nationalAvailableCount = useMemo(
    () =>
      regularEntries.filter(
        (entry) => !entry.dataset.openSourceUnavailable && isNationalEntry(entry),
      ).length,
    [regularEntries],
  );

  const provinces = useMemo<SampleProvince[]>(() => {
    const names = new Map<string, string>();
    const citiesByCode = new Map<string, SampleCity[]>();
    for (const province of regionTree) {
      names.set(province.code, province.name);
      citiesByCode.set(province.code, province.cities);
    }
    for (const entry of regularEntries) {
      for (const tag of entryRegionTags(entry)) {
        if (tag.level === 'province' && /^\d{6}$/.test(tag.code) && tag.name) {
          names.set(tag.code, tag.name);
        }
      }
    }
    const records = new Map<string, SampleProvince>();
    for (const entry of regularEntries) {
      const codes = provinceCodesOfEntry(entry);
      if (codes.length === 0) continue;
      const available = !entry.dataset.openSourceUnavailable;
      for (const code of codes) {
        const record = records.get(code) ?? {
          code,
          name: names.get(code) ?? code,
          availableCount: 0,
          localCount: 0,
          cities: citiesByCode.get(code) ?? [],
        };
        if (available) {
          record.availableCount += 1;
          record.localCount += 1;
        }
        records.set(code, record);
      }
    }
    for (const [code, name] of names) {
      if (!records.has(code)) {
        records.set(code, {
          code,
          name,
          availableCount: 0,
          localCount: 0,
          cities: citiesByCode.get(code) ?? [],
        });
      }
    }
    return [...records.values()]
      .map((record) => ({
        ...record,
        name: names.get(record.code) ?? record.name,
        cities: citiesByCode.get(record.code) ?? record.cities,
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [regularEntries, regionTree]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of regularEntries) {
      counts.set(entry.dataset.category, (counts.get(entry.dataset.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => {
      const orderA = CATEGORY_META[a[0]]?.order ?? 99;
      const orderB = CATEGORY_META[b[0]]?.order ?? 99;
      return orderA - orderB || a[0].localeCompare(b[0]);
    });
  }, [regularEntries]);

  const filteredRegular = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return regularEntries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.dataset.category !== categoryFilter) return false;
      if (selectedCity) {
        if (!matchesCityLevel(entry, selectedCity)) return false;
      } else if (selectedProvince) {
        if (!matchesProvinceLevel(entry, selectedProvince)) return false;
      } else if (!isNationalEntry(entry)) {
        return false;
      }
      return !kw || matchesKeyword(entry.dataset, kw);
    });
  }, [regularEntries, categoryFilter, selectedProvince, selectedCity, keyword]);

  const visibleRegular = filteredRegular.slice(0, SEARCH_LIMIT);

  const scenarioGroups = useMemo<ScenarioGroup[]>(() => {
    const buckets = new Map<string, SampleDataset[]>();
    for (const item of scenarioItems) {
      // 显式情景分组优先；未配置的旧清单继续按 ID 前缀归类。
      const keys = item.scenarioGroups?.length
        ? item.scenarioGroups
        : [item.id.split('-')[0] || 'other'];
      for (const key of keys) {
        const list = buckets.get(key) ?? [];
        list.push(item);
        buckets.set(key, list);
      }
    }
    const keys = [...buckets.keys()].sort((a, b) => {
      const indexA = SCENARIO_REGION_ORDER.indexOf(a);
      const indexB = SCENARIO_REGION_ORDER.indexOf(b);
      if (indexA === -1 && indexB === -1) return a.localeCompare(b);
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
    return keys.map((key) => {
      const items = buckets.get(key) ?? [];
      const meta = SCENARIO_REGION_META[key] ?? { name: key, description: '情景数据' };
      const attributes = [
        ...new Set(items.map((item) => item.attribution).filter((value): value is string => Boolean(value))),
      ];
      return {
        key,
        name: meta.name,
        description: meta.description,
        total: items.length,
        vector: items.filter((item) => isVectorCategory(item.category)),
        raster: items.filter((item) => !isVectorCategory(item.category)),
        disclaimer: items.find((item) => item.disclaimer)?.disclaimer,
        attribution: attributes.length > 0 ? attributes.join(' · ') : undefined,
      };
    });
  }, [scenarioItems]);

  const visibleScenarioGroups = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return scenarioGroups;
    return scenarioGroups
      .map((group) => {
        const vector = group.vector.filter((item) => matchesKeyword(item, kw));
        const raster = group.raster.filter((item) => matchesKeyword(item, kw));
        return { ...group, vector, raster, total: vector.length + raster.length };
      })
      .filter((group) => group.total > 0);
  }, [scenarioGroups, keyword]);

  const helpScenarioGroups = keyword.trim()
    ? visibleScenarioGroups.map((group) => ({ key: group.key, total: group.total }))
    : SCENARIO_REGION_ORDER.map((key) => ({
        key,
        total: scenarioGroups.find((group) => group.key === key)?.total ?? 0,
      }));

  if (!isOpen) return null;

  const handleView3D = (item: SampleDataset) => {
    if (!onViewSample3D || item.placeholder || item.openSourceUnavailable || item.category !== 'DEM') return;
    setLoadingId(item.id);
    try {
      void Promise.resolve(onViewSample3D(item)).finally(() => {
        window.setTimeout(() => setLoadingId(null), 400);
      });
    } catch {
      window.setTimeout(() => setLoadingId(null), 400);
    }
  };

  const handleLoad = (item: SampleDataset) => {
    if (item.placeholder || item.openSourceUnavailable) return;
    setLoadingId(item.id);
    const library = item.library;
    if (library) {
      void (async () => {
        try {
          const file = await readItemFile(library.databaseId, library.itemId);
          const url = URL.createObjectURL(file);
          onLoadSampleItem({ ...item, url, filename: item.filename ?? file.name });
          // 地图加载器会立即 fetch；保留足够时间后释放临时 URL
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (error) {
          alert(`加载本地数据库数据失败：${error instanceof Error ? error.message : '未知错误'}`);
        } finally {
          window.setTimeout(() => setLoadingId(null), 400);
        }
      })();
      return;
    }
    try {
      onLoadSampleItem(item);
    } finally {
      window.setTimeout(() => setLoadingId(null), 400);
    }
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    setKeyword('');
    setActive(null);
    setSelectedProvince(null);
    setSelectedCity(null);
    setCategoryFilter('all');
  };

  const loadingActive = active ? loadingId === active.id : false;

  const listTitle = selectedCity
    ? `${selectedCity.name} · 常规数据`
    : selectedProvince
      ? `${selectedProvince.name} · 常规数据`
      : '全国 · 常规数据';
  const selectedProvinceInfo = selectedProvince
    ? provinces.find((province) => province.code === selectedProvince.code) ?? null
    : null;

  const regionLabelOf = (entry: RegularEntry): string | undefined => {
    const tags = entryRegionTags(entry);
    if (tags.length === 0) return undefined;
    const tag = tags[0];
    return `${REGION_LEVEL_META[tag.level].label}·${tag.name || '未标注地区'}`;
  };

  const hasFilter =
    Boolean(selectedProvince) || Boolean(selectedCity) || categoryFilter !== 'all';

  const renderRegularList = () => (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-on-surface">
            {listTitle}
            <span className="ml-2 text-xs font-normal text-on-surface-variant">
              {manifestLoading ? '正在读取清单...' : `${filteredRegular.length} 条`}
            </span>
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">
            使用左侧“全国 / 省 / 市”分级筛选表格按地区筛选；该表只列名称与代码，不显示任何地图。
          </p>
        </div>
        {hasFilter && (
          <button
            type="button"
            onClick={() => {
              setSelectedProvince(null);
              setSelectedCity(null);
              setCategoryFilter('all');
            }}
            className="rounded border border-outline-variant px-2.5 py-1 text-xs text-on-surface-variant transition-colors hover:border-primary hover:text-primary"
          >
            清除筛选
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2">
        <label className="block text-[11px] text-on-surface-variant">
          数据类型
          <select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            className="mt-1 w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
          >
            <option value="all">全部类型</option>
            {categoryOptions.map(([category, count]) => (
              <option key={category} value={category}>
                {category}（{count} 条）
              </option>
            ))}
          </select>
        </label>
      </div>

      {selectedProvinceInfo && (
        <div className="mt-3 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-[11px] leading-relaxed text-on-surface-variant">
          <span className="font-medium text-on-surface">
            {selectedCity ? `${selectedProvinceInfo.name} · ${selectedCity.name}` : selectedProvinceInfo.name}
          </span>
          ：当前尺度数据 {filteredRegular.length} 条。
          {selectedProvinceInfo.localCount === 0 &&
            ' 当前开源版未提供该地区专属数据；全国尺度数据只在“全国”筛选下显示。'}
        </div>
      )}

      <TestDataNotice />

      {manifestLoading && !manifest && libraryEntries.length === 0 && (
        <div className="mt-3">
          <Spinner label="正在读取示例数据清单..." />
        </div>
      )}
      {manifestError && (
        <div className="mt-3">
          <ErrorState message={manifestError} onRetry={retryManifest} />
        </div>
      )}
      {!manifestLoading && visibleRegular.length === 0 && (
        <div className="mt-3">
          <EmptyState
            title="没有匹配的常规数据"
            description="试试更短的关键词、切换省 / 市或数据类型，或清除筛选后重新浏览。"
          />
        </div>
      )}
      {visibleRegular.length > 0 && (
        <>
          <div className="mt-3 space-y-2">
            {visibleRegular.map((entry) => (
              <DatasetRow
                key={entry.key}
                item={entry.dataset}
                scopeLabel={entry.scopeLabel}
                regionLabel={regionLabelOf(entry)}
                loading={loadingId === entry.dataset.id}
                onOpen={() => setActive(entry.dataset)}
                onLoad={() => handleLoad(entry.dataset)}
              />
            ))}
          </div>
          {filteredRegular.length > SEARCH_LIMIT && (
            <p className="mt-2 text-[11px] text-on-surface-variant">
              仅显示前 {SEARCH_LIMIT} 条，共 {filteredRegular.length} 条；请用搜索或省 / 市、类型筛选缩小范围。
            </p>
          )}
        </>
      )}
    </div>
  );

  const renderScenarioHelp = () => (
    <div className="p-4">
      <h3 className="text-sm font-semibold text-on-surface">情景数据</h3>
      <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">
        按地区分栏目，每个栏目内再分矢量数据 / 栅格数据。点选条目查看详情，点「加载」只下载该条文件。
      </p>
      <div className="mt-3 space-y-2">
        {helpScenarioGroups.length === 0 && (
          <EmptyState
            title="没有匹配的地区栏目"
            description="试试更短的关键词，或清空搜索查看全部地区。"
          />
        )}
        {helpScenarioGroups.map((group) => {
          const meta = SCENARIO_REGION_META[group.key] ?? {
            name: group.key,
            description: '情景数据',
          };
          return (
            <div
              key={group.key}
              className="rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-on-surface">{meta.name}</span>
                <span className="text-[11px] text-on-surface-variant">
                  {manifest ? `${group.total} 条` : '按需加载'}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-on-surface-variant">
                {meta.description}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-on-surface-variant">
        情景数据为仓库内置教学示例，仅用于测试与课程练习；不会预取未点开的数据文件。
      </p>
    </div>
  );

  const renderScenarioContent = () => {
    if (manifestLoading && !manifest) {
      return (
        <div className="p-4">
          <Spinner label="正在读取情景数据..." />
        </div>
      );
    }
    if (manifestError && !manifest) {
      return (
        <div className="p-4">
          <ErrorState message={manifestError} onRetry={retryManifest} />
        </div>
      );
    }
    if (!manifest) return null;
    if (visibleScenarioGroups.length === 0) {
      return (
        <div className="p-4">
          <EmptyState
            title={keyword.trim() ? '没有匹配的情景数据' : '暂无情景数据'}
            description={
              keyword.trim()
                ? '试试更短的关键词，或清空搜索查看全部地区栏目。'
                : '清单中还没有登记情景数据。'
            }
          />
        </div>
      );
    }
    return (
      <div className="space-y-3 p-4">
        {keyword.trim() && (
          <p className="text-xs text-on-surface-variant">
            搜索“{keyword.trim()}” · 匹配{' '}
            {visibleScenarioGroups.reduce((sum, group) => sum + group.total, 0)} 条
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleScenarioGroups.map((group) => (
            <section
              key={group.key}
              className="flex min-w-0 flex-col rounded-lg border border-outline-variant bg-surface-container-low"
            >
              <div className="border-b border-outline-variant px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-on-surface">{group.name}</h3>
                  <span className="shrink-0 text-[11px] text-on-surface-variant">
                    {group.total} 条
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-on-surface-variant">
                  {group.description}
                </p>
                {group.disclaimer && (
                  <p
                    className="mt-1 text-[10px] leading-relaxed text-on-surface-variant/80"
                    title={group.disclaimer}
                    data-scenario-disclaimer={group.key}
                  >
                    <span className="font-medium text-on-surface-variant">数据性质：</span>
                    {group.disclaimer}
                  </p>
                )}
                {group.attribution && (
                  <p
                    className="mt-0.5 break-all text-[10px] leading-relaxed text-on-surface-variant/70"
                    data-scenario-attribution={group.key}
                  >
                    {group.attribution}
                  </p>
                )}
              </div>
              <div className="flex-1 space-y-3 p-2.5">
                {[
                  { title: '矢量数据', items: group.vector },
                  { title: '栅格数据', items: group.raster },
                ].map((subgroup) =>
                  subgroup.items.length > 0 ? (
                    <div key={subgroup.title}>
                      <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-on-surface-variant">
                        {subgroup.title}
                        <span className="ml-1.5 font-normal normal-case tracking-normal opacity-70">
                          {subgroup.items.length}
                        </span>
                      </h4>
                      <div className="space-y-1.5">
                        {subgroup.items.map((item) => (
                          <ScenarioItemCard
                            key={item.id}
                            item={item}
                            loading={loadingId === item.id}
                            onOpen={() => setActive(item)}
                            onLoad={() => handleLoad(item)}
                            onView3D={
                              onViewSample3D && item.category === 'DEM' && !item.placeholder && !item.openSourceUnavailable
                                ? () => handleView3D(item)
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    </div>
                  ) : null,
                )}
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  };

  const headerStatus = manifest
    ? `常规 ${regularEntries.length} · 情景 ${scenarioItems.length}`
    : manifestLoading
      ? '元数据加载中…'
      : manifestError
        ? '元数据加载失败'
        : '元数据按需加载';

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-on-surface/55 p-4">
      <div
        className="relative flex h-[86vh] w-[94vw] max-w-6xl flex-col overflow-hidden rounded-lg bg-surface shadow-dialog"
        data-ui-dialog="true"
        data-sample-data-modal="true"
      >
        {/* Header */}
        <div
          className="sample-data-header flex shrink-0 items-center justify-between gap-3 border-b border-outline-variant px-5 py-3"
          data-ui-dialog-header="true"
        >
          <div className="flex min-w-0 items-baseline gap-3">
            <h2 className="flex items-center gap-1.5 whitespace-nowrap text-lg font-semibold text-on-surface">
              <ThemedIcon name="box" emoji="📦" size={17} />
              示例数据浏览器
            </h2>
            <span className="whitespace-nowrap rounded-full bg-surface-container-high px-2 py-0.5 text-[10px] text-on-surface-variant">
              示例数据 · 按性质标注
            </span>
            <span className="whitespace-nowrap text-xs text-on-surface-variant">
              {headerStatus}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={
                tab === 'regular'
                  ? '搜索常规数据（名称 / 标识 / 描述）'
                  : tab === 'scenario'
                    ? '搜索情景数据'
                    : '搜索请在常规 / 情景页使用'
              }
              disabled={tab === 'library'}
              className="w-44 rounded border border-outline-variant bg-surface-container-low px-3 py-1.5 text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:border-primary focus:outline-none disabled:opacity-60 sm:w-60"
            />
            <button
              onClick={onClose}
              className="px-2 text-xl leading-none text-on-surface-variant transition-colors hover:text-primary"
              title="关闭"
            >
              <ThemedIcon name="close" emoji="✕" size={16} />
            </button>
          </div>
        </div>

        {/* 三类筛选 */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-outline-variant px-5 py-2.5">
          {[
            {
              id: 'regular' as const,
              label: '常规数据',
              count: manifest || libraryDatabases ? regularEntries.length : undefined,
            },
            { id: 'scenario' as const, label: '情景数据', count: manifest ? scenarioItems.length : undefined },
            { id: 'library' as const, label: '我的数据库', count: undefined },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => switchTab(item.id)}
              className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${
                tab === item.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
              }`}
            >
              {item.label}
              {typeof item.count === 'number' && (
                <span className="ml-1.5 text-xs opacity-70">{item.count}</span>
              )}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-on-surface-variant">
            {tab === 'regular'
              ? '使用全国 / 省 / 市分级筛选表格；每个尺度只显示该尺度专属数据，不含任何地图'
              : tab === 'scenario'
                ? '按地区分栏目，栏目内分矢量 / 栅格'
                : '本地自建数据库，数据不上传服务器'}
          </span>
        </div>

        {tab !== 'library' && <DataNatureNotice />}

        {/* Content */}
        {tab === 'library' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SampleLibraryPanel
              onLoadItem={onLoadSampleItem}
              onChanged={() => setLibraryVersion((version) => version + 1)}
            />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
            <div
              className={
                tab === 'regular'
                  ? 'h-[320px] w-full shrink-0 overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1'
                  : 'w-full lg:min-h-0 lg:flex-1 lg:overflow-y-auto'
              }
            >
              {tab === 'regular' ? (
                <SampleRegionTable
                  provinces={provinces}
                  selectedProvince={selectedProvince}
                  selectedCity={selectedCity}
                  nationalCount={nationalAvailableCount}
                  loading={manifestLoading}
                  onSelectProvince={(province) => {
                    setSelectedProvince(province);
                    setSelectedCity(null);
                  }}
                  onSelectCity={(city) => {
                    if (!city) {
                      setSelectedCity(null);
                      return;
                    }
                    setSelectedProvince({ code: city.provinceCode, name: city.provinceName });
                    setSelectedCity(city);
                  }}
                />
              ) : (
                renderScenarioContent()
              )}
            </div>

            {/* 右侧：列表 / 详情 */}
            <aside className="w-full shrink-0 border-t border-outline-variant bg-surface-container-low lg:h-full lg:w-[370px] lg:overflow-y-auto lg:border-l lg:border-t-0">
              {active ? (
                <ItemDetail
                  item={active}
                  loading={loadingActive}
                  onLoad={() => handleLoad(active)}
                  onBack={() => setActive(null)}
                  onView3D={
                    onViewSample3D && active.category === 'DEM' && !active.placeholder && !active.openSourceUnavailable
                      ? () => handleView3D(active)
                      : undefined
                  }
                />
              ) : tab === 'regular' ? (
                <div className="p-4">{renderRegularList()}</div>
              ) : (
                renderScenarioHelp()
              )}
            </aside>
          </div>
        )}

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-outline-variant px-5 py-3">
          <p className="text-xs text-on-surface-variant">
            请按条目上的数据性质标签使用示例数据；公开来源数据遵循其原始许可；「加载」只下载单条数据。
          </p>
          <button
            onClick={onClose}
            className="rounded bg-surface-container-high px-5 py-1.5 text-sm text-on-surface transition-colors hover:bg-surface-container-highest"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
