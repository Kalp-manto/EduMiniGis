/**
 * SiteSelectionPanel — 通用选址分析面板
 *
 * 不绑定具体情景：任意面图层都可作为候选地块，任意矢量图层都可作为
 * 限制条件（缓冲后擦除）或适宜条件（缓冲覆盖度加权评分），并支持
 * 属性条件筛选、研究区裁剪与最小面积阈值。
 *
 * 面板只负责参数收集与结果展示；核心算法在 utils/spatial/siteSelection.ts。
 */
import { useEffect, useMemo, useState } from 'react';
import type { Feature } from 'geojson';
import type { Layer } from '../types';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import {
  runSiteSelection,
  type SiteAttributeFilter,
  type SiteFilterOp,
  type SiteSelectionResult,
  type SiteSuitabilityRule,
} from '../utils/spatial/siteSelection';

interface SiteSelectionPanelProps {
  layers: Layer[];
  onAddResult: (features: Feature[], name: string, crs?: string) => void;
  onSelectLayer?: (id: string | null) => void;
  onOpenGuide?: (chapterId: string) => void;
}

interface ConstraintRow {
  id: string;
  layerId: string;
  bufferMeters: string;
  label: string;
}

interface SuitabilityRow {
  id: string;
  layerId: string;
  bufferMeters: string;
  weight: string;
  required: boolean;
  minCoverage: string;
  label: string;
}

interface FilterRow extends SiteAttributeFilter {
  id: string;
}

const FILTER_OPS: Array<{ value: SiteFilterOp; label: string }> = [
  { value: '=', label: '等于 =' },
  { value: '!=', label: '不等于 ≠' },
  { value: 'in', label: '属于（逗号分隔）' },
  { value: 'contains', label: '包含' },
  { value: '>', label: '大于 >' },
  { value: '>=', label: '大于等于 ≥' },
  { value: '<', label: '小于 <' },
  { value: '<=', label: '小于等于 ≤' },
];

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now()}-${(seq += 1)}`;

function isPolygonLayer(layer: Layer): boolean {
  if (layer.type !== 'vector') return false;
  return layer.features.some(
    (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
  );
}

function isVectorLayer(layer: Layer): boolean {
  return layer.type === 'vector' && layer.features.length > 0;
}

function geometryLabel(layer: Layer): string {
  const f = layer.features.find((item) => item.geometry);
  const type = f?.geometry?.type ?? '';
  if (type.includes('Polygon')) return '面';
  if (type.includes('LineString')) return '线';
  if (type.includes('Point')) return '点';
  return '矢量';
}

function fieldOptionsOf(layer: Layer | undefined): string[] {
  if (!layer) return [];
  const keys = new Set<string>();
  for (const field of layer.fields ?? []) {
    if (field.name) keys.add(field.name);
  }
  for (const feature of layer.features.slice(0, 30)) {
    for (const key of Object.keys((feature.properties ?? {}) as Record<string, unknown>)) {
      if (key !== 'id' && key !== 'layerId') keys.add(key);
    }
  }
  return [...keys].sort();
}

export default function SiteSelectionPanel({
  layers,
  onAddResult,
  onSelectLayer,
  onOpenGuide,
}: SiteSelectionPanelProps) {
  const vectorLayers = useMemo(() => layers.filter(isVectorLayer), [layers]);
  const polygonLayers = useMemo(() => layers.filter(isPolygonLayer), [layers]);

  const [candidateLayerId, setCandidateLayerId] = useState('');
  const [studyAreaLayerId, setStudyAreaLayerId] = useState('');
  const [constraints, setConstraints] = useState<ConstraintRow[]>([]);
  const [suitability, setSuitability] = useState<SuitabilityRow[]>([]);
  const [filters, setFilters] = useState<FilterRow[]>([]);
  const [minAreaHa, setMinAreaHa] = useState('0');
  const [maxAreaHa, setMaxAreaHa] = useState('');
  const [result, setResult] = useState<SiteSelectionResult | null>(null);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (candidateLayerId && polygonLayers.some((l) => l.id === candidateLayerId)) return;
    const preferred = polygonLayers.find((l) => /地块|parcel|candidate/i.test(l.name)) ?? polygonLayers[0];
    if (preferred) setCandidateLayerId(preferred.id);
  }, [polygonLayers, candidateLayerId]);

  const candidateLayer = layers.find((l) => l.id === candidateLayerId);
  const fieldOptions = useMemo(() => fieldOptionsOf(candidateLayer), [candidateLayer]);

  const layerName = (id: string) => layers.find((l) => l.id === id)?.name ?? '未选择图层';

  const addConstraint = () => {
    setConstraints((prev) => [
      ...prev,
      { id: nextId('constraint'), layerId: '', bufferMeters: '200', label: '' },
    ]);
  };

  const addSuitability = () => {
    setSuitability((prev) => [
      ...prev,
      {
        id: nextId('suit'),
        layerId: '',
        bufferMeters: '500',
        weight: '20',
        required: false,
        minCoverage: '0.5',
        label: '',
      },
    ]);
  };

  const addFilter = () => {
    setFilters((prev) => [
      ...prev,
      { id: nextId('filter'), field: fieldOptions[0] ?? '', op: '=', value: '' },
    ]);
  };

  const runAnalysis = () => {
    setError('');
    setApplied(false);
    if (!candidateLayer) {
      setError('请先选择候选地块图层（面图层）');
      return;
    }
    const minArea = Number(minAreaHa);
    if (!Number.isFinite(minArea) || minArea < 0) {
      setError('最小面积阈值必须是不小于 0 的数字（单位：公顷）');
      return;
    }
    const maxArea = maxAreaHa.trim() === '' ? undefined : Number(maxAreaHa);
    if (maxArea !== undefined && (!Number.isFinite(maxArea) || maxArea < 0)) {
      setError('最大面积阈值必须是不小于 0 的数字（单位：公顷）');
      return;
    }
    const validConstraints = constraints
      .filter((row) => row.layerId && layers.some((l) => l.id === row.layerId))
      .map((row) => {
        const layer = layers.find((l) => l.id === row.layerId)!;
        const buffer = Number(row.bufferMeters);
        return {
          rule: {
            id: row.id,
            label: row.label.trim() || layer.name,
            layerId: row.layerId,
            bufferMeters: Number.isFinite(buffer) && buffer > 0 ? buffer : 0,
          },
          layer,
        };
      });
    const validSuitability = suitability
      .filter((row) => row.layerId && layers.some((l) => l.id === row.layerId))
      .map((row) => {
        const layer = layers.find((l) => l.id === row.layerId)!;
        const buffer = Number(row.bufferMeters);
        const weight = Number(row.weight);
        const minCov = Number(row.minCoverage);
        const rule: SiteSuitabilityRule = {
          id: row.id,
          label: row.label.trim() || layer.name,
          layerId: row.layerId,
          bufferMeters: Number.isFinite(buffer) && buffer > 0 ? buffer : 0,
          weight: Number.isFinite(weight) ? weight : 0,
          required: row.required,
          minCoverage: Number.isFinite(minCov) ? Math.max(0, Math.min(1, minCov)) : 0.5,
        };
        return { rule, layer };
      });
    if (!validSuitability.length) {
      setError('请至少添加 1 条适宜性条件（例如：距离地铁站 600 m 内）');
      return;
    }
    const studyLayer = layers.find((l) => l.id === studyAreaLayerId) ?? null;
    const validFilters = filters
      .filter((row) => row.field.trim() && row.value.trim())
      .map(({ field, op, value }) => ({ field, op, value }));
    const startedAt = performance.now();
    setRunning(true);
    try {
      const output = runSiteSelection({
        parcels: { id: candidateLayer.id, name: candidateLayer.name, features: candidateLayer.features },
        studyArea: studyLayer ? { id: studyLayer.id, name: studyLayer.name, features: studyLayer.features } : null,
        constraints: validConstraints,
        suitability: validSuitability,
        attributeFilters: validFilters,
        minAreaHa: minArea,
        maxAreaHa: maxArea,
      });
      setResult(output);
      const elapsedMs = Math.round(performance.now() - startedAt);
      diagnosisBus.emit({
        projectId: 'project-1',
        action: 'SITE_SELECTION_RUN',
        target: 'site_selection_panel',
        parameters: {
          candidateLayer: candidateLayer.name,
          inputCount: output.summary.inputCount,
          finalCount: output.summary.finalCount,
          topScore: output.summary.topScore,
          averageScore: output.summary.averageScore,
          minAreaHa: minArea,
          constraintCount: validConstraints.length,
          suitabilityCount: validSuitability.length,
          attributeFilterCount: validFilters.length,
          analysisEpsg: output.summary.analysisEpsg,
          elapsedMs,
        },
        metadata: { source: 'user', duration: elapsedMs },
      });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const applyResult = () => {
    if (!result || !result.features.length || !candidateLayer) return;
    const name = `选址候选地块_${candidateLayer.name}`;
    onAddResult(result.features, name);
    setApplied(true);
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'SITE_SELECTION_APPLY',
      target: 'site_selection_panel',
      parameters: {
        layerName: name,
        finalCount: result.summary.finalCount,
        topScore: result.summary.topScore,
      },
      metadata: { source: 'user' },
    });
  };

  const inputClass =
    'w-full rounded border border-outline-variant bg-surface px-2 py-1 text-xs text-on-surface outline-none focus:border-primary';
  const labelClass = 'text-[11px] text-on-surface-variant';

  return (
    <div
      className="space-y-3 p-3 text-sm text-on-surface"
      data-testid="site-selection-panel"
      data-guide-anchor="siting-panel"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">选址分析</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-on-surface-variant">
            候选地块 → 属性筛选 / 研究区裁剪 → 限制条件排除 → 适宜条件加权评分 → 面积筛选与排序
          </p>
        </div>
        {onOpenGuide && (
          <button
            type="button"
            className="shrink-0 rounded border border-outline-variant px-2 py-1 text-[11px] hover:bg-surface-container"
            onClick={() => onOpenGuide('spatial-analysis')}
          >
            使用指南
          </button>
        )}
      </div>

      {/* 数据选择 */}
      <section className="space-y-2 rounded border border-outline-variant p-2">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className={labelClass}>候选地块图层（面）*</span>
            <select
              className={inputClass}
              data-testid="siting-candidate-layer"
              value={candidateLayerId}
              onChange={(e) => {
                setCandidateLayerId(e.target.value);
                setResult(null);
                setApplied(false);
                if (e.target.value) onSelectLayer?.(e.target.value);
              }}
            >
              <option value="">请选择面图层</option>
              {polygonLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}（{l.features.length} 个面）
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className={labelClass}>研究区边界（可选，面）</span>
            <select
              className={inputClass}
              data-testid="siting-study-area"
              value={studyAreaLayerId}
              onChange={(e) => setStudyAreaLayerId(e.target.value)}
            >
              <option value="">不裁剪研究区</option>
              {polygonLayers
                .filter((l) => l.id !== candidateLayerId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {!polygonLayers.length && (
          <p className="text-[11px] text-amber-600">当前没有面图层，请先加载候选地块数据（示例数据或导入 GeoJSON）。</p>
        )}
      </section>

      {/* 属性筛选 */}
      <section className="space-y-2 rounded border border-outline-variant p-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold">属性条件筛选（同时满足）</h4>
          <button
            type="button"
            className="rounded border border-outline-variant px-2 py-0.5 text-[11px] hover:bg-surface-container"
            data-testid="siting-add-filter"
            onClick={addFilter}
          >
            ＋ 添加条件
          </button>
        </div>
        {!filters.length && <p className="text-[11px] text-on-surface-variant">未设置属性筛选；例如：land_use 属于 商业,办公</p>}
        {filters.map((row) => (
          <div key={row.id} className="grid grid-cols-[1.2fr_1.2fr_1.4fr_auto] items-center gap-1">
            <select
              className={inputClass}
              data-testid={`siting-filter-field-${row.id}`}
              value={row.field}
              onChange={(e) =>
                setFilters((prev) => prev.map((r) => (r.id === row.id ? { ...r, field: e.target.value } : r)))
              }
            >
              <option value="">选择字段</option>
              {fieldOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <select
              className={inputClass}
              data-testid={`siting-filter-op-${row.id}`}
              value={row.op}
              onChange={(e) =>
                setFilters((prev) =>
                  prev.map((r) => (r.id === row.id ? { ...r, op: e.target.value as SiteFilterOp } : r)),
                )
              }
            >
              {FILTER_OPS.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
            <input
              className={inputClass}
              data-testid={`siting-filter-value-${row.id}`}
              placeholder="筛选值"
              value={row.value}
              onChange={(e) =>
                setFilters((prev) => prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)))
              }
            />
            <button
              type="button"
              className="px-1 text-xs text-on-surface-variant hover:text-red-500"
              title="删除条件"
              onClick={() => setFilters((prev) => prev.filter((r) => r.id !== row.id))}
            >
              ✕
            </button>
          </div>
        ))}
      </section>

      {/* 限制条件 */}
      <section className="space-y-2 rounded border border-outline-variant p-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold">限制条件（缓冲后从候选地块中擦除）</h4>
          <button
            type="button"
            className="rounded border border-outline-variant px-2 py-0.5 text-[11px] hover:bg-surface-container"
            data-testid="siting-add-constraint"
            onClick={addConstraint}
          >
            ＋ 添加限制
          </button>
        </div>
        {!constraints.length && (
          <p className="text-[11px] text-on-surface-variant">例如：现有同类门店 250 m 内不选址；水域/绿地 0 m 直接排除</p>
        )}
        {constraints.map((row) => (
          <div key={row.id} className="space-y-1 rounded bg-surface-container/50 p-1.5">
            <div className="grid grid-cols-[1.6fr_0.8fr_auto] items-center gap-1">
              <select
                className={inputClass}
                data-testid={`siting-constraint-layer-${row.id}`}
                value={row.layerId}
                onChange={(e) =>
                  setConstraints((prev) => prev.map((r) => (r.id === row.id ? { ...r, layerId: e.target.value } : r)))
                }
              >
                <option value="">选择限制图层</option>
                {vectorLayers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}（{geometryLabel(l)}）
                  </option>
                ))}
              </select>
              <input
                className={inputClass}
                data-testid={`siting-constraint-buffer-${row.id}`}
                type="number"
                min={0}
                placeholder="缓冲(m)"
                title="缓冲距离（米）；0 表示直接使用面图层"
                value={row.bufferMeters}
                onChange={(e) =>
                  setConstraints((prev) =>
                    prev.map((r) => (r.id === row.id ? { ...r, bufferMeters: e.target.value } : r)),
                  )
                }
              />
              <button
                type="button"
                className="px-1 text-xs text-on-surface-variant hover:text-red-500"
                title="删除限制条件"
                onClick={() => setConstraints((prev) => prev.filter((r) => r.id !== row.id))}
              >
                ✕
              </button>
            </div>
            <input
              className={inputClass}
              placeholder="规则名称（可选）"
              value={row.label}
              onChange={(e) =>
                setConstraints((prev) => prev.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r)))
              }
            />
          </div>
        ))}
      </section>

      {/* 适宜条件 */}
      <section className="space-y-2 rounded border border-outline-variant p-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold">适宜条件（缓冲覆盖度 × 权重，归一化到 100 分）</h4>
          <button
            type="button"
            className="rounded border border-outline-variant px-2 py-0.5 text-[11px] hover:bg-surface-container"
            data-testid="siting-add-suitability"
            onClick={addSuitability}
          >
            ＋ 添加适宜条件
          </button>
        </div>
        {!suitability.length && (
          <p className="text-[11px] text-on-surface-variant">例如：地铁站 600 m（权重 30）、主干道 200 m（权重 20）、需求点 500 m（权重 30）</p>
        )}
        {suitability.map((row) => (
          <div key={row.id} className="space-y-1 rounded bg-surface-container/50 p-1.5">
            <div className="grid grid-cols-[1.5fr_0.7fr_0.6fr_auto] items-center gap-1">
              <select
                className={inputClass}
                data-testid={`siting-suit-layer-${row.id}`}
                value={row.layerId}
                onChange={(e) =>
                  setSuitability((prev) => prev.map((r) => (r.id === row.id ? { ...r, layerId: e.target.value } : r)))
                }
              >
                <option value="">选择适宜图层</option>
                {vectorLayers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}（{geometryLabel(l)}）
                  </option>
                ))}
              </select>
              <input
                className={inputClass}
                data-testid={`siting-suit-buffer-${row.id}`}
                type="number"
                min={0}
                placeholder="缓冲(m)"
                title="缓冲距离（米）；0 表示直接使用面图层"
                value={row.bufferMeters}
                onChange={(e) =>
                  setSuitability((prev) =>
                    prev.map((r) => (r.id === row.id ? { ...r, bufferMeters: e.target.value } : r)),
                  )
                }
              />
              <input
                className={inputClass}
                data-testid={`siting-suit-weight-${row.id}`}
                type="number"
                min={0}
                placeholder="权重"
                title="权重（正数）"
                value={row.weight}
                onChange={(e) =>
                  setSuitability((prev) => prev.map((r) => (r.id === row.id ? { ...r, weight: e.target.value } : r)))
                }
              />
              <button
                type="button"
                className="px-1 text-xs text-on-surface-variant hover:text-red-500"
                title="删除适宜条件"
                onClick={() => setSuitability((prev) => prev.filter((r) => r.id !== row.id))}
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-[1.4fr_0.7fr_0.8fr] items-center gap-1">
              <input
                className={inputClass}
                placeholder="规则名称（可选）"
                value={row.label}
                onChange={(e) =>
                  setSuitability((prev) => prev.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r)))
                }
              />
              <label className="flex items-center gap-1 text-[11px] text-on-surface-variant">
                <input
                  type="checkbox"
                  checked={row.required}
                  onChange={(e) =>
                    setSuitability((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, required: e.target.checked } : r)),
                    )
                  }
                />
                必需
              </label>
              <input
                className={inputClass}
                type="number"
                step={0.05}
                min={0}
                max={1}
                disabled={!row.required}
                title="必需条件的最小覆盖度（0~1）"
                placeholder="最小覆盖度"
                value={row.minCoverage}
                onChange={(e) =>
                  setSuitability((prev) =>
                    prev.map((r) => (r.id === row.id ? { ...r, minCoverage: e.target.value } : r)),
                  )
                }
              />
            </div>
          </div>
        ))}
      </section>

      {/* 面积阈值 */}
      <section className="grid grid-cols-2 gap-2 rounded border border-outline-variant p-2">
        <label className="space-y-1">
          <span className={labelClass}>最小面积（公顷 ha）</span>
          <input
            className={inputClass}
            data-testid="siting-min-area"
            type="number"
            min={0}
            step={0.01}
            value={minAreaHa}
            onChange={(e) => setMinAreaHa(e.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span className={labelClass}>最大面积（公顷，可选）</span>
          <input
            className={inputClass}
            data-testid="siting-max-area"
            type="number"
            min={0}
            step={0.01}
            placeholder="不限制"
            value={maxAreaHa}
            onChange={(e) => setMaxAreaHa(e.target.value)}
          />
        </label>
      </section>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="siting-run"
          data-guide-anchor="siting-run"
          disabled={running}
          onClick={runAnalysis}
          className="flex-1 rounded bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {running ? '分析中…' : '运行选址分析'}
        </button>
        {result && result.features.length > 0 && (
          <button
            type="button"
            data-testid="siting-apply"
            data-guide-anchor="siting-apply"
            onClick={applyResult}
            className="rounded border border-primary px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10"
          >
            {applied ? '已加入图层' : '结果加入图层'}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded border border-red-300 bg-red-50 p-2 text-[11px] text-red-700" data-testid="siting-error">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-2" data-testid="siting-result" data-guide-anchor="siting-result">
          <div className="grid grid-cols-3 gap-1.5 text-center" data-testid="siting-summary">
            <div className="rounded border border-outline-variant p-1.5">
              <div className="text-[10px] text-on-surface-variant">候选 → 最终</div>
              <div className="text-sm font-semibold">
                {result.summary.inputCount} → {result.summary.finalCount}
              </div>
            </div>
            <div className="rounded border border-outline-variant p-1.5">
              <div className="text-[10px] text-on-surface-variant">最高分 / 平均分</div>
              <div className="text-sm font-semibold">
                {result.summary.topScore} / {result.summary.averageScore}
              </div>
            </div>
            <div className="rounded border border-outline-variant p-1.5">
              <div className="text-[10px] text-on-surface-variant">最终面积（ha）</div>
              <div className="text-sm font-semibold">{result.summary.totalFinalAreaHa}</div>
            </div>
          </div>
          <div className="text-[11px] leading-relaxed text-on-surface-variant">
            筛选过程：属性排除 {result.summary.excludedByAttribute} 个 · 限制区排除{' '}
            {result.summary.excludedByConstraint} 个 · 必需条件排除 {result.summary.excludedByRequired} 个 ·
            面积阈值排除 {result.summary.excludedByArea} 个 · 分析投影 {result.summary.analysisEpsg}
          </div>

          {result.topSites.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]" data-testid="siting-results-table">
                <thead>
                  <tr className="border-b border-outline-variant text-left text-on-surface-variant">
                    <th className="py-1 pr-1">排名</th>
                    <th className="py-1 pr-1">地块</th>
                    <th className="py-1 pr-1">面积(ha)</th>
                    <th className="py-1">得分</th>
                  </tr>
                </thead>
                <tbody>
                  {result.topSites.map((site) => (
                    <tr key={site.rank} className="border-b border-outline-variant/50">
                      <td className="py-1 pr-1">#{site.rank}</td>
                      <td className="py-1 pr-1">{site.name}</td>
                      <td className="py-1 pr-1">{site.areaHa.toFixed(2)}</td>
                      <td className="py-1 font-semibold">{site.score.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result.ruleStats.length > 0 && (
            <div className="space-y-1 rounded border border-outline-variant p-1.5">
              <div className="text-[11px] font-semibold">适宜条件统计（最终候选）</div>
              {result.ruleStats.map((stat) => (
                <div key={stat.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate">
                    {stat.label}
                    {stat.required ? '（必需）' : ''}
                  </span>
                  <span className="shrink-0 text-on-surface-variant">
                    覆盖 {(stat.avgCoverage * 100).toFixed(0)}% · 权重 {stat.weight} · 均距{' '}
                    {stat.avgDistanceM === null ? '—' : `${stat.avgDistanceM} m`}
                  </span>
                </div>
              ))}
            </div>
          )}

          {result.features.length === 0 && (
            <div className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-800">
              没有满足全部条件的候选地块：可适当放宽限制距离、降低最小面积或调整属性筛选条件后重试。
            </div>
          )}

          {result.warnings.length > 0 && (
            <details className="text-[11px] text-on-surface-variant">
              <summary className="cursor-pointer">提示（{result.warnings.length}）</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {result.warnings.slice(0, 12).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
