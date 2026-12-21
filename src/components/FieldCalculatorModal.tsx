import { useMemo, useRef, useState } from 'react';
import type { Feature } from 'geojson';
import type { Layer, LayerField, LayerFieldType } from '../types';
import { ThemedIcon } from '../ui/FlatIcon';
import {
  FUNCTION_REFERENCE,
  applyFieldCompute,
  computeFieldValues,
  fieldTypeLabel,
  inferLayerFields,
  type FieldComputeResult,
} from '../utils/fieldCalculator';
import {
  refreshSymbologyAfterFieldChange,
  renameFieldInLayer,
  syncLayoutChartFieldRefs,
  validateFieldName,
} from '../utils/fieldOps';
import { Z } from '../utils/zLayers';

type Mode = 'new' | 'recalc' | 'rename';

interface FieldCalculatorModalProps {
  layer: Layer;
  /** 当前选中的要素 ID（来自地图选择 / 子图层多选） */
  selectedFeatureIds: string[];
  onApply: (nextLayer: Layer) => void;
  onClose: () => void;
}

const FIELD_TYPES: LayerFieldType[] = ['text', 'short', 'long', 'float', 'double'];

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '空';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e6) / 1e6);
  return String(value);
}

export default function FieldCalculatorModal({
  layer,
  selectedFeatureIds,
  onApply,
  onClose,
}: FieldCalculatorModalProps) {
  const fields = useMemo(() => inferLayerFields(layer), [layer]);
  const selection = useMemo(
    () => new Set(selectedFeatureIds.filter(Boolean)),
    [selectedFeatureIds],
  );
  const features = layer.features ?? [];

  const [mode, setMode] = useState<Mode>('new');
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<LayerFieldType>('double');
  const [length, setLength] = useState('255');
  const [scale, setScale] = useState('6');
  const [recalcField, setRecalcField] = useState(fields[0]?.name ?? '');
  const [outputMode, setOutputMode] = useState<'overwrite' | 'new'>('overwrite');
  const [outputName, setOutputName] = useState('');
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [expression, setExpression] = useState('');
  const [previewRows, setPreviewRows] = useState<FieldComputeResult | null>(null);
  const [runResult, setRunResult] = useState<FieldComputeResult | null>(null);
  const [appliedMessage, setAppliedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expressionRef = useRef<HTMLTextAreaElement>(null);

  const targetField = useMemo((): LayerField | null => {
    if (mode === 'rename') {
      return fields.find((f) => f.name === recalcField) ?? null;
    }
    if (mode === 'recalc') {
      const prev = fields.find((f) => f.name === recalcField);
      if (!prev) return null;
      const name = outputMode === 'new' ? outputName.trim() : prev.name;
      if (!name) return null;
      return { ...prev, name };
    }
    const name = newFieldName.trim();
    if (!name) return null;
    const len = Number(length);
    const sc = Number(scale);
    if (newFieldType === 'text') {
      return { name, type: 'text', length: Number.isFinite(len) && len > 0 ? Math.floor(len) : 255 };
    }
    if (newFieldType === 'short' || newFieldType === 'long') return { name, type: newFieldType };
    return {
      name,
      type: newFieldType,
      length: Number.isFinite(len) && len > 0 ? Math.floor(len) : undefined,
      scale: Number.isFinite(sc) && sc >= 0 ? Math.floor(sc) : undefined,
    };
  }, [mode, fields, recalcField, outputMode, outputName, newFieldName, newFieldType, length, scale]);

  const nameError = useMemo(() => {
    if (mode === 'rename') {
      if (!recalcField) return '请选择要重命名的字段';
      if (!newFieldName.trim()) return '请输入新的字段名';
      return validateFieldName(
        newFieldName,
        fields.map((f) => f.name).filter((n) => n !== recalcField),
      );
    }
    if (mode === 'recalc') {
      if (!recalcField) return '请选择要重算的字段';
      if (outputMode === 'new') {
        if (!outputName.trim()) return '请输入新字段名';
        return validateFieldName(outputName, fields.map((f) => f.name));
      }
      return null;
    }
    if (!newFieldName.trim()) return '请输入字段名';
    return validateFieldName(newFieldName, fields.map((f) => f.name));
  }, [mode, recalcField, newFieldName, outputName, outputMode, fields]);

  const targetFeatures: Feature[] = useMemo(() => {
    if (scope === 'selected' && selection.size > 0) {
      return features.filter((f) => selection.has(String(f.properties?.id ?? '')));
    }
    return features;
  }, [features, scope, selection]);

  const canRun =
    !nameError &&
    !!targetField &&
    (mode === 'rename' || expression.trim().length > 0) &&
    (mode === 'rename' || targetFeatures.length > 0);

  const runValidation = (): boolean => {
    if (nameError) {
      setError(nameError);
      return false;
    }
    if (!targetField) {
      setError('目标字段不完整，请检查字段名与类型');
      return false;
    }
    if (!expression.trim() && mode !== 'rename') {
      setError('请先输入表达式');
      return false;
    }
    if (mode !== 'rename' && targetFeatures.length === 0) {
      setError(scope === 'selected' ? '当前没有选中要素，请先在地图上选择要素' : '图层中没有要素');
      return false;
    }
    setError(null);
    return true;
  };

  const handlePreview = () => {
    if (!runValidation() || !targetField) return;
    const result = computeFieldValues(targetFeatures, expression, targetField, { limit: 20 });
    setPreviewRows(result);
    setRunResult(null);
    setAppliedMessage(null);
  };

  const handleRun = () => {
    if (!runValidation() || !targetField) return;
    if (mode === 'rename') {
      try {
        const renamed = renameFieldInLayer(layer, recalcField, newFieldName.trim());
        syncLayoutChartFieldRefs(layer.id, recalcField, newFieldName.trim());
        onApply(renamed);
        setAppliedMessage(
          `字段「${recalcField}」已重命名为「${newFieldName.trim()}」；引用该字段的符号化、标注与图表配置已同步。`,
        );
        setPreviewRows(null);
        setRunResult(null);
        setMode('recalc');
        setRecalcField(newFieldName.trim());
        setOutputMode('overwrite');
        setNewFieldName('');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    const targetIds =
      scope === 'selected' && selection.size > 0 ? selection : null;
    const result = computeFieldValues(features, expression, targetField, { targetIds });
    setRunResult(result);
    setPreviewRows(null);
    setAppliedMessage(null);
    if (result.parseError) {
      setError(result.parseError);
      return;
    }
    if (result.success + result.empty === 0) {
      setError('没有任何要素计算成功；请根据下方失败原因调整表达式或作用范围');
      return;
    }
    const overwrite = mode === 'recalc' && outputMode === 'overwrite';
    const next = applyFieldCompute(layer, targetField, result, overwrite);
    const refreshed = refreshSymbologyAfterFieldChange(next, targetField.name);
    onApply(refreshed);
    // 新字段已落地：切到「重算已有字段 / 覆盖」，避免继续提示字段重名
    if (!overwrite) {
      setMode('recalc');
      setRecalcField(targetField.name);
      setOutputMode('overwrite');
      setNewFieldName('');
    }
    setAppliedMessage(
      `已写入字段「${targetField.name}」：成功 ${result.success} 条，空值 ${result.empty} 条，失败 ${result.failed} 条` +
        (result.skipped > 0 ? `，跳过 ${result.skipped} 条` : '') +
        '。',
    );
  };

  const insertAtCursor = (text: string) => {
    const el = expressionRef.current;
    if (!el) {
      setExpression((prev) => prev + text);
      return;
    }
    const start = el.selectionStart ?? expression.length;
    const end = el.selectionEnd ?? expression.length;
    const next = expression.slice(0, start) + text + expression.slice(end);
    setExpression(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const displayRows = runResult?.rows ?? previewRows?.rows ?? [];
  const failureRows = displayRows.filter((row) => !row.ok);
  const summary = runResult ?? previewRows;

  const groupedFunctions = useMemo(() => {
    const groups = new Map<string, typeof FUNCTION_REFERENCE>();
    for (const item of FUNCTION_REFERENCE) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    return [...groups.entries()];
  }, []);

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-on-surface/50 p-4"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-surface shadow-dialog" data-ui-dialog="true">
        <div className="flex items-center justify-between border-b border-outline-variant px-4 py-2.5" data-ui-dialog-header="true">
          <div className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
            <ThemedIcon name="analysis" emoji="🧮" size={14} />
            字段计算器 · {layer.name}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-on-surface-variant hover:bg-surface-container"
            title="关闭"
          >
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            {(['new', 'recalc', 'rename'] as Mode[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setMode(item);
                  setPreviewRows(null);
                  setRunResult(null);
                  setAppliedMessage(null);
                  setError(null);
                }}
                className={`rounded px-3 py-1 ${
                  mode === item
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-surface-container hover:bg-surface-container-high'
                }`}
              >
                {item === 'new' ? '新建字段' : item === 'recalc' ? '重算已有字段' : '重命名字段'}
              </button>
            ))}
          </div>

          {fields.length === 0 && mode !== 'new' && (
            <div className="mb-3 rounded border border-outline-variant bg-surface-container p-2 text-xs text-on-surface-variant">
              当前图层还没有属性字段，请先用「新建字段」。
            </div>
          )}

          <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {mode === 'new' && (
              <>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">字段名</span>
                  <input
                    value={newFieldName}
                    onChange={(e) => setNewFieldName(e.target.value)}
                    placeholder="例如：人口密度"
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">类型</span>
                  <select
                    value={newFieldType}
                    onChange={(e) => {
                      const type = e.target.value as LayerFieldType;
                      setNewFieldType(type);
                      if (type === 'text') setLength('255');
                      else if (type === 'float' || type === 'double') {
                        setLength('18');
                        setScale('6');
                      }
                    }}
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  >
                    {FIELD_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {fieldTypeLabel(type)}
                      </option>
                    ))}
                  </select>
                </label>
                {newFieldType === 'text' && (
                  <label className="text-xs">
                    <span className="mb-1 block text-on-surface-variant">长度</span>
                    <input
                      type="number"
                      min={1}
                      value={length}
                      onChange={(e) => setLength(e.target.value)}
                      className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                    />
                  </label>
                )}
                {(newFieldType === 'float' || newFieldType === 'double') && (
                  <>
                    <label className="text-xs">
                      <span className="mb-1 block text-on-surface-variant">总位数</span>
                      <input
                        type="number"
                        min={1}
                        value={length}
                        onChange={(e) => setLength(e.target.value)}
                        className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                      />
                    </label>
                    <label className="text-xs">
                      <span className="mb-1 block text-on-surface-variant">小数位</span>
                      <input
                        type="number"
                        min={0}
                        value={scale}
                        onChange={(e) => setScale(e.target.value)}
                        className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                      />
                    </label>
                  </>
                )}
              </>
            )}

            {mode === 'recalc' && (
              <>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">要重算的字段</span>
                  <select
                    value={recalcField}
                    onChange={(e) => setRecalcField(e.target.value)}
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  >
                    {fields.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.name}（{fieldTypeLabel(field.type)}）
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">输出方式</span>
                  <select
                    value={outputMode}
                    onChange={(e) => setOutputMode(e.target.value as 'overwrite' | 'new')}
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  >
                    <option value="overwrite">覆盖原字段</option>
                    <option value="new">写入新字段</option>
                  </select>
                </label>
                {outputMode === 'new' && (
                  <label className="text-xs">
                    <span className="mb-1 block text-on-surface-variant">新字段名</span>
                    <input
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      placeholder="例如：密度_新"
                      className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                    />
                  </label>
                )}
              </>
            )}

            {mode === 'rename' && (
              <>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">要重命名的字段</span>
                  <select
                    value={recalcField}
                    onChange={(e) => setRecalcField(e.target.value)}
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  >
                    {fields.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.name}（{fieldTypeLabel(field.type)}）
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-on-surface-variant">新字段名</span>
                  <input
                    value={newFieldName}
                    onChange={(e) => setNewFieldName(e.target.value)}
                    placeholder="例如：人口密度"
                    className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                  />
                </label>
              </>
            )}

            {mode !== 'rename' && (
              <label className="text-xs">
                <span className="mb-1 block text-on-surface-variant">作用范围</span>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'all' | 'selected')}
                  className="w-full rounded bg-surface-container px-2 py-1 text-sm"
                >
                  <option value="all">全部要素（{features.length}）</option>
                  <option value="selected" disabled={selection.size === 0}>
                    选中要素（{selection.size}）
                    {selection.size === 0 ? ' · 当前无选中' : ''}
                  </option>
                </select>
              </label>
            )}
          </div>

          {nameError && (
            <div className="mb-2 rounded border border-error/40 bg-error/10 px-2 py-1 text-xs text-error">
              {nameError}
            </div>
          )}

          {mode !== 'rename' && (
            <div className="mb-2">
              <div className="mb-1 flex items-center justify-between text-xs text-on-surface-variant">
                <span>表达式</span>
                <span>{expression.length} 字符</span>
              </div>
              <textarea
                ref={expressionRef}
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder='例如：[人口] / area()   或   if(isNull([人口]), 0, [人口])'
                className="w-full rounded bg-surface-container px-3 py-2 font-mono text-sm"
              />
              <div className="mt-1 flex flex-wrap gap-1">
                {fields.slice(0, 12).map((field) => (
                  <button
                    key={field.name}
                    type="button"
                    onClick={() => insertAtCursor(`[${field.name}]`)}
                    className="rounded bg-surface-container-high px-1.5 py-0.5 text-[11px] hover:bg-primary/20"
                    title={`插入字段「${field.name}」`}
                  >
                    [{field.name}]
                  </button>
                ))}
                {['+', '-', '*', '/', 'if(', 'isNull(', 'coalesce(', 'round('].map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertAtCursor(token)}
                    className="rounded bg-surface-container-high px-1.5 py-0.5 font-mono text-[11px] hover:bg-primary/20"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>
          )}

          <details className="mb-3 rounded border border-outline-variant bg-surface-container">
            <summary className="cursor-pointer px-2 py-1 text-xs font-medium">
              函数速查（点击插入）
            </summary>
            <div className="max-h-56 overflow-auto px-2 pb-2">
              {groupedFunctions.map(([category, items]) => (
                <div key={category} className="mt-2">
                  <div className="mb-1 text-[11px] font-semibold text-on-surface-variant">
                    {category}
                  </div>
                  <div className="grid grid-cols-1 gap-1 md:grid-cols-2">
                    {items.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        onClick={() => insertAtCursor(`${item.name}(`)}
                        className="rounded bg-surface px-2 py-1 text-left text-[11px] hover:bg-primary/10"
                        title={item.example}
                      >
                        <span className="font-mono text-primary">{item.signature}</span>
                        <span className="ml-1 text-on-surface-variant">{item.description}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </details>

          {error && (
            <div className="mb-2 rounded border border-error/40 bg-error/10 px-2 py-1 text-xs text-error">
              {error}
            </div>
          )}
          {appliedMessage && (
            <div className="mb-2 rounded border border-success/40 bg-success/10 px-2 py-1 text-xs text-success">
              {appliedMessage}
            </div>
          )}

          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePreview}
              disabled={!canRun}
              className="rounded bg-surface-container-high px-3 py-1 text-xs hover:bg-surface-container disabled:opacity-40"
            >
              预览（前 20 条）
            </button>
            <button
              type="button"
              onClick={handleRun}
              disabled={!canRun}
              className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              {mode === 'rename' ? '执行重命名' : '执行计算'}
            </button>
            {summary && (
              <span className="text-xs text-on-surface-variant">
                成功 {summary.success} · 空值 {summary.empty} · 失败 {summary.failed}
                {summary.skipped > 0 ? ` · 跳过 ${summary.skipped}` : ''}
              </span>
            )}
          </div>

          {summary?.parseError && (
            <div className="mb-2 rounded border border-error/40 bg-error/10 px-2 py-1 text-xs text-error">
              表达式解析失败：{summary.parseError}
            </div>
          )}

          {displayRows.length > 0 && (
            <div className="max-h-64 overflow-auto rounded border border-outline-variant">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-surface-container">
                  <tr>
                    <th className="p-1.5 text-left font-semibold text-on-surface-variant">要素 ID</th>
                    {mode !== 'new' && (
                      <th className="p-1.5 text-left font-semibold text-on-surface-variant">原值</th>
                    )}
                    <th className="p-1.5 text-left font-semibold text-on-surface-variant">结果</th>
                    <th className="p-1.5 text-left font-semibold text-on-surface-variant">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {displayRows.map((row) => (
                    <tr key={`${row.featureId}-${row.index}`} className="border-t border-outline-variant/60">
                      <td className="p-1.5 font-mono">{row.featureId}</td>
                      {mode !== 'new' && <td className="p-1.5">{formatValue(row.oldValue)}</td>}
                      <td className="p-1.5">{row.ok && !row.skipped ? formatValue(row.value) : '—'}</td>
                      <td className="p-1.5">
                        {row.skipped ? (
                          <span className="text-on-surface-variant">跳过</span>
                        ) : row.ok ? (
                          <span className="text-success">
                            成功{row.warnings.length > 0 ? `：${row.warnings.join('；')}` : ''}
                          </span>
                        ) : (
                          <span className="text-error">{row.error ?? '失败'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {failureRows.length > 0 && (
            <div className="mt-2 text-xs text-error">
              失败 {failureRows.length} 条（最多显示 20 条原因）：
              <ul className="mt-1 list-inside list-disc">
                {failureRows.slice(0, 20).map((row) => (
                  <li key={`fail-${row.featureId}-${row.index}`}>
                    {row.featureId}：{row.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-outline-variant px-4 py-2 text-[11px] text-on-surface-variant">
          <span>
            字段值保存在要素属性中；符号化、图表与分区统计读取同一份字段，重算或改名后会同步。
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-surface-container px-3 py-1 text-xs hover:bg-surface-container-high"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
