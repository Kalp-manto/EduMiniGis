import { useMemo, useRef, useState } from 'react';
import type { Feature } from 'geojson';
import * as turf from '@turf/turf';
import type { Layer } from '../../types';
import { ThemedIcon } from '../../ui/FlatIcon';
import { layerCrs } from '../../utils/spatial/layerCrs';
import { transformPosition } from '../../utils/spatial/reprojectService';
import { describeCrs } from '../../utils/spatial/crsRegistry';
import {
  MODEL_LABEL,
  MIN_POINTS,
  applyGeoref,
  affineScale,
  controlPointsFromCsv,
  controlPointsToCsv,
  createControlPointId,
  fitGeoref,
  type ControlPoint,
  type GeorefModel,
} from '../../utils/spatial/georef';
import type { AnalysisResultCardModel } from '../../analysis/analysisGuides';

interface GeorefPanelProps {
  layers: Layer[];
  selectedLayerId: string | null;
  /** 结果入库（crs 为目标坐标系） */
  onApply: (features: Feature[], name: string, crs: string) => void;
  onRequestMapPick?: (cb: (lat: number, lng: number) => void) => void;
  onSuccessCard: (model: AnalysisResultCardModel, durationMs: number) => void;
  onFailureCard: (reason: string, fixes: string[], detail?: string) => void;
  onOpenGuide?: (chapterId: string) => void;
}

const SHARED = '_shared';

type CoordField = 'sx' | 'sy' | 'tx' | 'ty';

export default function GeorefPanel({
  layers,
  selectedLayerId,
  onApply,
  onRequestMapPick,
  onSuccessCard,
  onFailureCard,
  onOpenGuide,
}: GeorefPanelProps) {
  const vectorLayers = useMemo(
    () => layers.filter((l) => l.type === 'vector' && l.features.length > 0),
    [layers]
  );
  const [activeLayerId, setActiveLayerId] = useState<string | null>(selectedLayerId);
  const activeLayer = vectorLayers.find((l) => l.id === (activeLayerId ?? selectedLayerId)) ?? vectorLayers[0];
  const layer = activeLayer;
  const sourceCrs = layer ? layerCrs(layer) : 'EPSG:4326';

  const [refLayerId, setRefLayerId] = useState<string>('');
  const refLayer = layers.find((l) => l.id === refLayerId) ?? null;
  const targetCrs = refLayer ? layerCrs(refLayer) : 'EPSG:4326';

  const [model, setModel] = useState<GeorefModel>('affine');
  const [thresholdStr, setThresholdStr] = useState('10');
  const threshold = Number(thresholdStr);
  const [sharedMode, setSharedMode] = useState(true);
  const [cpSets, setCpSets] = useState<Record<string, ControlPoint[]>>({});

  const key = sharedMode ? SHARED : layer?.id ?? SHARED;
  const points = cpSets[key] ?? [];
  const [batchIds, setBatchIds] = useState<string[]>([]);

  const [form, setForm] = useState<Record<CoordField, string>>({ sx: '', sy: '', tx: '', ty: '' });
  const [note, setNote] = useState('');
  const [pickHint, setPickHint] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const fit = useMemo(
    () => fitGeoref(points, model, Number.isFinite(threshold) ? threshold : 10),
    [points, model, threshold]
  );
  const solution = fit.ok ? fit.solution : null;
  const worstId = solution?.worstId ?? null;

  const updatePoints = (next: ControlPoint[]) => {
    setCpSets((prev) => ({ ...prev, [key]: next }));
  };

  const setPointCoord = (id: string, which: 's' | 't', axis: 0 | 1, value: string) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return;
    updatePoints(
      points.map((p) =>
        p.id === id
          ? {
              ...p,
              source: which === 's' ? (axis === 0 ? [num, p.source[1]] : [p.source[0], num]) : p.source,
              target: which === 't' ? (axis === 0 ? [num, p.target[1]] : [p.target[0], num]) : p.target,
            }
          : p
      )
    );
  };

  const toDisplay = (lng: number, lat: number, crs: string): [number, number] => {
    if (crs === 'EPSG:4326') return [lng, lat];
    try {
      const p = transformPosition([lng, lat], 'EPSG:4326', crs);
      return [p[0], p[1]];
    } catch {
      return [lng, lat];
    }
  };

  const pick = (which: 's' | 't') => {
    if (!onRequestMapPick) {
      setPickHint('当前环境不支持地图拾取，请手动输入坐标。');
      return;
    }
    setPickHint(`请在地图上单击${which === 's' ? '源' : '目标'}点…`);
    onRequestMapPick((lat, lng) => {
      const crs = which === 's' ? sourceCrs : targetCrs;
      const [x, y] = toDisplay(lng, lat, crs);
      setForm((prev) => ({
        ...prev,
        ...(which === 's' ? { sx: String(x), sy: String(y) } : { tx: String(x), ty: String(y) }),
      }));
      setPickHint(`已拾取${which === 's' ? '源' : '目标'}点：${x.toFixed(6)}, ${y.toFixed(6)}（${crs}）`);
    });
  };

  const pickFromRef = () => {
    if (!refLayer || !refLayer.features.length) {
      setPickHint('请先选择参考图层（含要素）。');
      return;
    }
    const feature = refLayer.features[0];
    let coord: [number, number];
    if (feature.geometry.type === 'Point') {
      coord = feature.geometry.coordinates as [number, number];
    } else {
      const c = turf.centroid(feature as Feature).geometry.coordinates as [number, number];
      coord = c;
    }
    setForm((prev) => ({ ...prev, tx: String(coord[0]), ty: String(coord[1]) }));
    setPickHint(`已从参考图层取第 1 个要素（${feature.geometry.type}）的位置：${coord[0].toFixed(6)}, ${coord[1].toFixed(6)}`);
  };

  const addPoint = () => {
    const sx = Number(form.sx);
    const sy = Number(form.sy);
    const tx = Number(form.tx);
    const ty = Number(form.ty);
    if (![sx, sy, tx, ty].every(Number.isFinite)) {
      setPickHint('源点与目标点坐标都要填数字，可用「图上拾取」或从参考图层取。');
      return;
    }
    const next: ControlPoint = {
      id: createControlPointId(),
      source: [sx, sy],
      target: [tx, ty],
      enabled: true,
      note: note.trim() || undefined,
    };
    updatePoints([...points, next]);
    setForm({ sx: '', sy: '', tx: '', ty: '' });
    setNote('');
    setPickHint(`已添加控制点（共 ${points.length + 1} 个），可继续添加下一个。`);
  };

  const exportCsv = () => {
    const csv = controlPointsToCsv(points, solution ?? undefined);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `控制点_${layer?.name ?? '配准'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importCsv = async (file: File) => {
    const text = await file.text();
    const parsed = controlPointsFromCsv(text);
    if (!parsed.points.length) {
      setPickHint(`CSV 未读到有效控制点（跳过 ${parsed.skipped} 行）。列顺序：id,sourceX,sourceY,targetX,targetY[,enabled,note]`);
      return;
    }
    updatePoints([...points, ...parsed.points]);
    setPickHint(`已导入 ${parsed.points.length} 个控制点，跳过 ${parsed.skipped} 行。`);
  };

  const buildCard = (title: string, appliedName: string, lName: string, elapsed: number) => {
    if (!solution) return;
    const scale = affineScale(solution);
    const unit = sourceCrs === 'EPSG:4326' ? '度' : '米';
    const metrics: AnalysisResultCardModel['metrics'] = [
      { label: '总 RMS', value: `${solution.rms.toPrecision(4)}`, hint: `源坐标单位（${unit}）换算到目标坐标单位的残差` },
      {
        label: '最大残差 / 最差点',
        value: `${solution.maxResidual.toPrecision(4)} / ${worstId ?? '—'}`,
        tone: solution.exceedsThreshold ? 'warn' : 'normal',
      },
      {
        label: '控制点 / 自由度',
        value: `${solution.count} / ${solution.dof}`,
        hint: `最少 ${solution.minPoints} 点；自由度 = 2×(控制点−参数)`,
      },
      {
        label: '阈值',
        value: `${solution.threshold}（${solution.exceedsThreshold ? '已超阈值' : '未超阈值'}）`,
        tone: solution.exceedsThreshold ? 'warn' : 'normal',
      },
      { label: '源 → 目标坐标系', value: `${sourceCrs} → ${targetCrs}` },
      { label: '新图层', value: appliedName },
      { label: '耗时', value: `${Math.round(elapsed)} ms` },
    ];
    if (scale !== null) {
      metrics.push({ label: '面积比 |det J|', value: scale.toPrecision(4), hint: '配准后面积 / 配准前面积' });
    }
    metrics.push({
      label: '控制点变换后偏差',
      value: solution.residuals
        .map((r) => `${(points.find((p) => p.id === r.id)?.note ?? r.id)}=${r.distance.toPrecision(3)}`)
        .join('，'),
    });

    onSuccessCard(
      {
        tool: 'georef',
        title,
        method: `${MODEL_LABEL[model]}最小二乘解算，把「${lName}」从 ${sourceCrs} 的源坐标映射到 ${targetCrs} 的目标坐标。`,
        params: [
          { label: '配准模型', value: MODEL_LABEL[model] },
          { label: '控制点', value: `${solution.count} 个（最少 ${solution.minPoints}）` },
          { label: '阈值', value: `${solution.threshold}` },
          { label: '源坐标系', value: describeCrs(sourceCrs) },
          { label: '目标坐标系', value: describeCrs(targetCrs) },
        ],
        metrics,
        read: [
          'RMS 是控制点残差的均方根，单位为目标坐标单位；它只反映控制点自身的拟合程度。',
          '控制点数等于参数个数时 RMS 恒为 0，不能当精度依据，至少多留 2~3 个检查点。',
          '最差点残差明显偏大时，多半是该点位置点错或跨越了地形/投影突变带，先核对再入库。',
          '高阶多项式在控制点未覆盖的角落会外推发散，控制点必须覆盖图幅四角。',
        ],
        next: ['把配准后的图层与参考图层叠合检查', '用检查点（未参与解算）复核残差', '再进入投影 / 量算 / 制图流程'],
        warnings: solution.warnings.length ? solution.warnings : undefined,
      },
      elapsed
    );
  };

  const requireReady = (): boolean => {
    if (!layer) {
      onFailureCard('没有可配准的矢量图层。', ['先在左侧导入或绘制一个矢量图层']);
      return false;
    }
    if (!fit.ok) {
      onFailureCard(fit.reason, [
        `补到至少 ${fit.need} 个启用的控制点（当前 ${fit.have} 个）`,
        '控制点分散到图幅四角，避免共线',
        '或改用仿射 / 一阶模型',
      ]);
      return false;
    }
    return true;
  };

  const apply = (preview: boolean) => {
    if (!requireReady() || !solution || !layer) return;
    const startedAt = performance.now();
    const features = applyGeoref(layer.features, solution);
    const name = `${layer.name}_${preview ? '配准预览' : '配准'}`;
    onApply(features, name, targetCrs);
    buildCard(preview ? '配准预览已生成' : '地理配准完成', name, layer.name, performance.now() - startedAt);
  };

  const batch = () => {
    if (!solution || !fit.ok) {
      if (!fit.ok) onFailureCard(fit.reason, ['先补齐控制点再批量处理']);
      return;
    }
    const ids = batchIds.length ? batchIds : layer ? [layer.id] : [];
    if (!ids.length) {
      onFailureCard('没有选择批量配准的图层。', ['在下方勾选要批量处理的图层']);
      return;
    }
    const startedAt = performance.now();
    const lines: string[] = [];
    let applied = 0;
    for (const id of ids) {
      const target = vectorLayers.find((l) => l.id === id);
      if (!target) continue;
      const own = sharedMode ? points : cpSets[id] ?? [];
      const local = fitGeoref(own, model, Number.isFinite(threshold) ? threshold : 10);
      if (!local.ok) {
        lines.push(`${target.name}：跳过（${local.reason}）`);
        continue;
      }
      const out = applyGeoref(target.features, local.solution);
      onApply(out, `${target.name}_配准`, targetCrs);
      lines.push(
        `${target.name}：RMS ${local.solution.rms.toPrecision(3)}，最差 ${local.solution.maxResidual.toPrecision(3)}（${local.solution.count} 点）`
      );
      applied += 1;
    }
    onSuccessCard(
      {
        tool: 'georef',
        title: `批量配准完成（${applied}/${ids.length}）`,
        method: `${MODEL_LABEL[model]}，${sharedMode ? '所有图层共用同一套控制点' : '各图层使用各自的控制点'}，模型参数与阈值一致。`,
        params: [
          { label: '模型', value: MODEL_LABEL[model] },
          { label: '控制点来源', value: sharedMode ? '共用一套' : '各图层独立' },
          { label: '目标坐标系', value: describeCrs(targetCrs) },
        ],
        metrics: lines.map((text) => ({ label: '图层', value: text })),
        read: [
          '批量只复用模型与阈值，不强行套用不相容的坐标空间；每个图层都重新用自己的控制点解算。',
          '某层跳过通常是控制点不足或法方程奇异，按提示补点即可。',
        ],
        next: ['逐层核对最差点残差', '把超阈值的图层单独重配准'],
        warnings: sharedMode
          ? ['共用控制点要求这些图层处于同一坐标空间；坐标系不同时请切换为「各图层独立」。']
          : undefined,
      },
      performance.now() - startedAt
    );
  };

  return (
    <div className="space-y-3">
      <div className="bg-surface-container-high/50 p-2 rounded space-y-2">
        <h3 className="text-xs font-semibold text-on-surface-variant">地理配准（控制点 → 多项式）</h3>
        {vectorLayers.length === 0 ? (
          <p className="text-xs text-amber-300">当前没有含要素的矢量图层。先导入或绘制一个图层再配准。</p>
        ) : (
          <>
            <label className="text-xs text-on-surface-variant block">待配准图层</label>
            <select
              value={layer?.id ?? ''}
              onChange={(e) => setActiveLayerId(e.target.value)}
              className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
            >
              {vectorLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}（{layerCrs(l)}，{l.features.length} 要素）
                </option>
              ))}
            </select>
            <div className="text-xs text-on-surface-variant">
              源坐标系：<span className="text-on-surface">{layer ? describeCrs(sourceCrs) : '—'}</span>
            </div>

            <label className="text-xs text-on-surface-variant block mt-1">参考图层（目标坐标系来源，可空）</label>
            <select
              value={refLayerId}
              onChange={(e) => setRefLayerId(e.target.value)}
              className="w-full px-2 py-1 bg-surface-container-high rounded text-sm"
            >
              <option value="">不指定（目标 = EPSG:4326）</option>
              {layers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}（{layerCrs(l)}）
                </option>
              ))}
            </select>
            <div className="text-xs text-on-surface-variant">
              目标坐标系：<span className="text-on-surface">{describeCrs(targetCrs)}</span>
            </div>

            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-xs text-on-surface-variant block">配准模型</label>
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value as GeorefModel)}
                  className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                >
                  {(Object.keys(MODEL_LABEL) as GeorefModel[]).map((m) => (
                    <option key={m} value={m}>
                      {MODEL_LABEL[m]}（≥{MIN_POINTS[m]} 点）
                    </option>
                  ))}
                </select>
              </div>
              <div className="w-24">
                <label className="text-xs text-on-surface-variant block">残差阈值</label>
                <input
                  type="number"
                  value={thresholdStr}
                  onChange={(e) => setThresholdStr(e.target.value)}
                  className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-on-surface-variant">
              <input type="checkbox" checked={sharedMode} onChange={(e) => setSharedMode(e.target.checked)} />
              批量时所有图层共用同一套控制点
            </label>
          </>
        )}
      </div>

      {layer && (
        <div className="bg-surface-container-high/50 p-2 rounded space-y-2">
          <h3 className="text-xs font-semibold text-on-surface-variant">控制点（{points.length} 个）</h3>
          <div className="text-xs text-on-surface-variant">
            源点填{layerCrs(layer)}坐标，目标点填{targetCrs}坐标；可用「图上拾取」或从参考图层取位置。
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-on-surface-variant block">源 X</label>
              <input
                value={form.sx}
                onChange={(e) => setForm({ ...form, sx: e.target.value })}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-on-surface-variant block">源 Y</label>
              <input
                value={form.sy}
                onChange={(e) => setForm({ ...form, sy: e.target.value })}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-on-surface-variant block">目标 X</label>
              <input
                value={form.tx}
                onChange={(e) => setForm({ ...form, tx: e.target.value })}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-on-surface-variant block">目标 Y</label>
              <input
                value={form.ty}
                onChange={(e) => setForm({ ...form, ty: e.target.value })}
                className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
              />
            </div>
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="备注（可选，如 左上角）"
            className="w-full px-2 py-1 bg-surface-container-high rounded text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <button onClick={() => pick('s')} className="px-2 py-1 bg-surface-container-high rounded text-xs">图上拾取源点</button>
            <button onClick={() => pick('t')} className="px-2 py-1 bg-surface-container-high rounded text-xs">图上拾取目标点</button>
            <button onClick={pickFromRef} className="px-2 py-1 bg-surface-container-high rounded text-xs">从参考图层取目标</button>
            <button onClick={addPoint} className="px-2 py-1 bg-primary text-primary-foreground rounded text-xs">添加并继续下一点</button>
          </div>
          {pickHint && <p className="text-[11px] text-amber-300">{pickHint}</p>}

          <div className="flex gap-2">
            <button onClick={exportCsv} className="flex-1 py-1 bg-surface-container-high rounded text-xs">导出 CSV</button>
            <button onClick={() => fileRef.current?.click()} className="flex-1 py-1 bg-surface-container-high rounded text-xs">导入 CSV</button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importCsv(f);
                e.target.value = '';
              }}
            />
          </div>

          {points.length === 0 ? (
            <p className="text-xs text-on-surface-variant">还没有控制点。至少 {MIN_POINTS[model]} 个才能解算。</p>
          ) : (
            <div className="max-h-64 overflow-auto border border-outline-variant rounded">
              <table className="w-full text-[11px]">
                <thead className="bg-surface-container-high sticky top-0">
                  <tr>
                    <th className="px-1 py-1 text-left">#</th>
                    <th className="px-1 py-1 text-left">源 X</th>
                    <th className="px-1 py-1 text-left">源 Y</th>
                    <th className="px-1 py-1 text-left">目标 X</th>
                    <th className="px-1 py-1 text-left">目标 Y</th>
                    <th className="px-1 py-1 text-left">残差</th>
                    <th className="px-1 py-1"></th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p, i) => {
                    const r = solution?.residuals.find((item) => item.id === p.id);
                    const worst = p.id === worstId;
                    return (
                      <tr key={p.id} className={worst ? 'bg-amber-500/20' : p.enabled ? '' : 'opacity-50'}>
                        <td className="px-1 py-0.5">
                          <input
                            type="checkbox"
                            checked={p.enabled}
                            onChange={() => updatePoints(points.map((q) => (q.id === p.id ? { ...q, enabled: !q.enabled } : q)))}
                            title={p.enabled ? '停用此点' : '启用此点'}
                          />
                        </td>
                        <td className="px-1 py-0.5">
                          <input
                            value={p.source[0]}
                            onChange={(e) => setPointCoord(p.id, 's', 0, e.target.value)}
                            className="w-20 bg-transparent border-b border-outline-variant"
                            title={`控制点 ${i + 1} 源 X`}
                          />
                        </td>
                        <td className="px-1 py-0.5">
                          <input
                            value={p.source[1]}
                            onChange={(e) => setPointCoord(p.id, 's', 1, e.target.value)}
                            className="w-20 bg-transparent border-b border-outline-variant"
                          />
                        </td>
                        <td className="px-1 py-0.5">
                          <input
                            value={p.target[0]}
                            onChange={(e) => setPointCoord(p.id, 't', 0, e.target.value)}
                            className="w-20 bg-transparent border-b border-outline-variant"
                          />
                        </td>
                        <td className="px-1 py-0.5">
                          <input
                            value={p.target[1]}
                            onChange={(e) => setPointCoord(p.id, 't', 1, e.target.value)}
                            className="w-20 bg-transparent border-b border-outline-variant"
                          />
                        </td>
                        <td className={`px-1 py-0.5 ${worst ? 'text-amber-300' : ''}`}>
                          {p.enabled && r ? r.distance.toPrecision(3) : '—'}
                        </td>
                        <td className="px-1 py-0.5">
                          <button
                            onClick={() => updatePoints(points.filter((q) => q.id !== p.id))}
                            className="text-red-300"
                            title="删除此点"
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="text-xs">
            {fit.ok ? (
              <div className="space-y-1">
                <div>
                  总 RMS <span className={solution?.exceedsThreshold ? 'text-amber-300' : 'text-on-surface'}>{solution?.rms.toPrecision(4)}</span>
                  ，最大残差 {solution?.maxResidual.toPrecision(4)}，自由度 {solution?.dof}
                </div>
                {solution?.warnings.map((w) => (
                  <p key={w} className="text-amber-300 leading-relaxed">
                    <ThemedIcon name="warning" emoji="⚠️" size={12} className="inline-block align-[-1px] mr-1" />
                    {w}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-amber-300">{fit.reason}</p>
            )}
            <p className="text-on-surface-variant mt-1">
              残差单位为目标坐标单位（{targetCrs === 'EPSG:4326' ? '度' : '米'}）。
            </p>
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => apply(true)}
              className="flex-1 py-1.5 bg-surface-container-high rounded text-xs"
            >
              预览叠合（临时图层）
            </button>
            <button
              onClick={() => apply(false)}
              className="flex-1 py-1.5 bg-primary text-primary-foreground rounded text-xs"
            >
              配准并写入图层
            </button>
          </div>
        </div>
      )}

      {vectorLayers.length > 0 && (
        <div className="bg-surface-container-high/50 p-2 rounded space-y-2">
          <h3 className="text-xs font-semibold text-on-surface-variant">批量配准</h3>
          <p className="text-xs text-on-surface-variant">
            {sharedMode
              ? '勾选多个图层，共用当前这套控制点与模型参数。'
              : '勾选多个图层；每个图层使用自己的控制点（在右上切换待配准图层后分别录入）。'}
          </p>
          <div className="max-h-40 overflow-auto space-y-1">
            {vectorLayers.map((l) => (
              <label key={l.id} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={batchIds.includes(l.id)}
                  onChange={(e) =>
                    setBatchIds((prev) => (e.target.checked ? [...prev, l.id] : prev.filter((id) => id !== l.id)))
                  }
                />
                {l.name}（{l.features.length} 要素{sharedMode ? '' : `，${(cpSets[l.id] ?? []).length} 控制点`}）
              </label>
            ))}
          </div>
          <button
            onClick={batch}
            className="w-full py-1.5 bg-primary text-primary-foreground rounded text-xs"
          >
            批量配准所选图层
          </button>
        </div>
      )}

      {onOpenGuide && (
        <button
          onClick={() => onOpenGuide('spatial-analysis')}
          className="w-full py-1 text-xs text-on-surface-variant hover:text-on-surface"
        >
          查看空间分析指南（投影 / 配准章节）
        </button>
      )}
    </div>
  );
}
