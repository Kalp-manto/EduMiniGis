/**
 * 栅格属性表（类别栅格像元属性）
 *
 * 展示码值 → 类别名 / 颜色 / 像元数 / 占比 / 面积，支持列排序、CSV 导出，
 * 点击某行可在地图上高亮该类像元（再次点击取消）。
 * 连续栅格无码表时返回提示「需先分级」。
 */
import React, { useMemo, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import { Z } from '../utils/zLayers';
import type { RasterCategory, RasterGrid } from '../types/raster';
import {
  buildRasterAttributeTable,
  rasterAttrTableToCsv,
  type RasterAttrRow,
} from '../utils/raster/rasterAttributeTable';

type SortKey = 'code' | 'name' | 'count' | 'ratio' | 'areaKm2';

interface TableProps {
  grid: RasterGrid;
  categories?: RasterCategory[];
  layerName?: string;
  /** 点击行高亮该类像元；传 null 表示取消高亮 */
  onHighlight?: (code: number | null) => void;
  /** 当前高亮的码值（受控显示） */
  highlightedCode?: number | null;
  /** 表格最大高度（px），默认 320 */
  maxHeight?: number;
}

const fmtCount = (n: number) => n.toLocaleString();
const fmtRatio = (r: number) => `${(r * 100).toFixed(2)}%`;
const fmtArea = (a: number) => (a >= 100 ? a.toFixed(1) : a >= 1 ? a.toFixed(2) : a.toFixed(3));

/** 属性表主体（可嵌入面板或弹窗） */
export const RasterAttributeTable: React.FC<TableProps> = ({
  grid,
  categories,
  layerName,
  onHighlight,
  highlightedCode = null,
  maxHeight = 320,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('code');
  const [asc, setAsc] = useState(true);

  const table = useMemo(
    () => buildRasterAttributeTable(grid, categories, layerName),
    [grid, categories, layerName],
  );

  const sorted = useMemo(() => {
    if (!table) return [];
    const rows = [...table.rows];
    rows.sort((a, b) => {
      const diff =
        sortKey === 'name' ? a.name.localeCompare(b.name, 'zh') : (a[sortKey] as number) - (b[sortKey] as number);
      return asc ? diff : -diff;
    });
    return rows;
  }, [table, sortKey, asc]);

  if (!table || table.rows.length === 0) {
    return (
      <div className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-relaxed text-warning">
        当前栅格没有类别码表（连续栅格）。可先在「栅格分析 → 分级」中把连续值分级为类别栅格，再查看属性表。
      </div>
    );
  }

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(true);
    }
  };

  const exportCsv = () => {
    const csv = rasterAttrTableToCsv(table, layerName ?? '栅格');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(layerName ?? '栅格属性表').replace(/[\\/:*?"<>|]/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sortMark = (key: SortKey) => (sortKey === key ? (asc ? ' ▲' : ' ▼') : '');

  const cols: { key: SortKey; label: string; align?: string; width?: string }[] = [
    { key: 'code', label: '码值', width: '56px' },
    { key: 'name', label: '类别名' },
    { key: 'count', label: '像元数', align: 'text-right' },
    { key: 'ratio', label: '占比', align: 'text-right', width: '64px' },
    { key: 'areaKm2', label: '面积 km²', align: 'text-right', width: '80px' },
  ];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-on-surface-variant">
        <span>
          共 {table.rows.length} 类 · 有效像元 {fmtCount(table.totalValid)} · 像元 {table.cellAreaKm2.toFixed(4)} km²
        </span>
        <button
          type="button"
          onClick={exportCsv}
          className="rounded border border-outline-variant bg-surface px-2 py-0.5 text-[11px] text-on-surface-variant hover:bg-surface-container"
          title="导出属性表为 CSV"
        >
          导出 CSV
        </button>
      </div>
      <div className="overflow-auto rounded-md border border-outline-variant" style={{ maxHeight }}>
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-surface-container">
            <tr>
              <th className="w-8 border-b border-outline-variant px-1 py-1 text-left font-medium text-on-surface-variant">色</th>
              {cols.map((c) => (
                <th
                  key={c.key}
                  onClick={() => toggleSort(c.key)}
                  className={`cursor-pointer select-none border-b border-outline-variant px-1.5 py-1 font-medium text-on-surface-variant hover:bg-surface-container-high ${
                    c.align ?? 'text-left'
                  }`}
                  style={c.width ? { width: c.width } : undefined}
                  title="点击排序"
                >
                  {c.label}
                  {sortMark(c.key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r: RasterAttrRow) => {
              const active = highlightedCode === r.code;
              return (
                <tr
                  key={r.code}
                  onClick={() => onHighlight?.(active ? null : r.code)}
                  className={`cursor-pointer border-b border-outline-variant/60 last:border-0 ${
                    active ? 'bg-primary/10' : 'hover:bg-surface-container'
                  }`}
                  title={onHighlight ? '点击在地图上高亮该类像元（再次点击取消）' : undefined}
                >
                  <td className="px-1 py-1">
                    <span
                      className="inline-block h-3.5 w-3.5 rounded-sm border border-outline/30"
                      style={{ background: r.color }}
                    />
                  </td>
                  <td className="px-1.5 py-1 font-mono text-on-surface">{r.code}</td>
                  <td className="px-1.5 py-1 text-on-surface">{r.name}</td>
                  <td className="px-1.5 py-1 text-right text-on-surface">{fmtCount(r.count)}</td>
                  <td className="px-1.5 py-1 text-right text-on-surface-variant">{fmtRatio(r.ratio)}</td>
                  <td className="px-1.5 py-1 text-right text-on-surface-variant">{fmtArea(r.areaKm2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onHighlight && (
        <div className="text-[10px] text-on-surface-variant">点击表格行可在地图上高亮该类像元；再次点击取消高亮。</div>
      )}
    </div>
  );
};

interface ModalProps extends TableProps {
  onClose: () => void;
}

/** 属性表弹窗（供图层管理器右键打开） */
export const RasterAttributeTableModal: React.FC<ModalProps> = ({
  onClose,
  layerName,
  ...rest
}) => (
  <div
    className="fixed inset-0 flex items-center justify-center bg-on-surface/50 p-4"
    style={{ zIndex: Z.MODAL }}
    onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-surface shadow-dialog">
      <div className="flex items-center justify-between border-b border-outline-variant px-4 py-2.5">
        <div className="text-sm font-semibold text-on-surface">
          <ThemedIcon name="list" emoji="🧾" size={13} className="inline-block align-[-2px] mr-1" />
          栅格属性表{layerName ? ` · ${layerName}` : ''}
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
      <div className="overflow-auto p-3">
        <RasterAttributeTable {...rest} layerName={layerName} maxHeight={480} />
      </div>
    </div>
  </div>
);
