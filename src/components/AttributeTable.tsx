import { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'react';
import type { Feature, Point, LineString, Polygon, MultiPoint, MultiLineString, MultiPolygon } from 'geojson';
import type { Layer } from '../types';
import FieldCalculatorModal from './FieldCalculatorModal';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { toCsv } from '../utils/dataExporter';
import { downloadText, fileStamp, safeFileBase } from '../utils/download';
import { ThemedIcon } from '../ui/FlatIcon';

/** 属性列固定宽度，配合横向虚拟化计算可视区间 */
const COL_WIDTH = 150;
const IDX_WIDTH = 36;
const TYPE_WIDTH = 92;
const COORD_WIDTH = 110;
const ACTION_WIDTH = 80;
const FIXED_LEFT_WIDTH = IDX_WIDTH + TYPE_WIDTH + COORD_WIDTH;
/** 可视区之外多渲染的列数，避免快速滚动时出现空白 */
const COL_OVERSCAN = 2;
/** 行虚拟化：首帧测量前的兜底行高（p-2 + text-xs + 1px 边框），测得真实行高后覆盖 */
const ROW_HEIGHT_FALLBACK = 33;
/** 可视区上下多渲染的行数，避免快速滚动时出现空白 */
const ROW_OVERSCAN = 8;

interface AttributeTableProps {
  layers: Layer[];
  selectedLayerId: string | null;
  selectedFeature: Feature | null;
  onFeatureSelect: (feature: Feature | null) => void;
  onFeatureDelete: (layerId: string, featureId: string) => void;
  onFeatureUpdate?: (layerId: string, featureId: string, feature: Feature) => void;
  onUpdateLayer?: (layerId: string, updates: Partial<Layer>) => void;
}

export default function AttributeTable({
  layers,
  selectedLayerId,
  selectedFeature,
  onFeatureSelect,
  onFeatureDelete,
  onFeatureUpdate,
  onUpdateLayer,
}: AttributeTableProps) {
  const [editingFeature, setEditingFeature] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [sortField, setSortField] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [filterText, setFilterText] = useState('');
  const [showCalculator, setShowCalculator] = useState(false);

  // 横向滚动：用于按列虚拟化（只渲染可视区列），滚动条与 Shift + 滚轮均可横向移动
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  // 纵向滚动：用于按行虚拟化（只渲染可视区行），行高首帧测量后固定，保证滚动位置不漂移
  const bodyRowRef = useRef<HTMLTableRowElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT_FALLBACK);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setViewportWidth(el.clientWidth);
      setViewportHeight(el.clientHeight);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    const onWheel = (event: WheelEvent) => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;
      // 普通滚轮保持纵向；Shift + 滚轮或触控板横向滑动才接管为横向
      const trackpadHorizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!event.shiftKey && !trackpadHorizontal) return;
      const delta = trackpadHorizontal ? event.deltaX : event.deltaY;
      const next = Math.max(0, Math.min(maxScroll, el.scrollLeft + delta));
      if (next !== el.scrollLeft) {
        el.scrollLeft = next;
        event.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  // 切换图层时回到最左侧
  useEffect(() => {
    setScrollLeft(0);
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, [selectedLayerId]);

  // 属性筛选埋点
  useEffect(() => {
    if (filterText) {
      diagnosisBus.emit({
        projectId: 'attribute-table',
        action: 'ATTRIBUTE_FILTER',
        target: 'filter_input',
        parameters: { keyword: filterText },
        metadata: { source: 'user' },
      });
    }
  }, [filterText]);

  const selectedLayer = layers.find(l => l.id === selectedLayerId);
  const features = selectedLayer?.features || [];

  // Get all unique property keys（含 fields 元数据里已建但当前全为空的字段）
  // 3 万要素时这一步要遍历 15 万个属性键，必须缓存：否则每次滚动重渲染都重算
  const propertyKeys = useMemo(() => Array.from(
    new Set([
      ...(selectedLayer?.fields || []).map((field) => field.name),
      ...(selectedLayer?.features || []).flatMap(f => Object.keys(f.properties || {})),
    ])
  ).filter(k => k !== 'id' && k !== 'layerId'), [selectedLayer]);

  // 可视列区间（列虚拟化）：所有字段都参与滚动，只把可视区附近的列挂到 DOM
  const totalCols = propertyKeys.length;
  const measuredWidth = viewportWidth > 0
    ? viewportWidth
    : FIXED_LEFT_WIDTH + totalCols * COL_WIDTH + ACTION_WIDTH;
  const colStart = Math.max(
    0,
    Math.floor((scrollLeft - FIXED_LEFT_WIDTH) / COL_WIDTH) - COL_OVERSCAN,
  );
  const colEnd = Math.min(
    totalCols,
    Math.ceil((scrollLeft + measuredWidth - FIXED_LEFT_WIDTH) / COL_WIDTH) + COL_OVERSCAN,
  );
  const visibleKeys = propertyKeys.slice(colStart, colEnd);
  const leftSpacerWidth = colStart * COL_WIDTH;
  const rightSpacerWidth = (totalCols - colEnd) * COL_WIDTH;
  const canScrollHorizontally =
    FIXED_LEFT_WIDTH + totalCols * COL_WIDTH + ACTION_WIDTH > measuredWidth;

  // 字段计算器的作用范围：地图当前选中要素 + 子图层多选
  const selectedFeatureIds = Array.from(
    new Set([
      ...(selectedFeature?.properties?.id ? [String(selectedFeature.properties.id)] : []),
      ...((selectedLayer?.featureSubsets || []).flatMap((sub) => sub.selectedFeatureIds)),
    ]),
  );

  const handleApplyFieldLayer = (nextLayer: Layer) => {
    if (!selectedLayerId) return;
    onUpdateLayer?.(selectedLayerId, nextLayer);
    const selectedId = selectedFeature?.properties?.id;
    if (selectedId) {
      const updated = nextLayer.features.find((feature) => feature.properties?.id === selectedId);
      if (updated) onFeatureSelect(updated);
    }
  };

  // Filter and sort features（缓存：滚动重渲染时不再整表复制/过滤/排序）
  const displayFeatures = useMemo(() => {
    let list = selectedLayer?.features ? [...selectedLayer.features] : [];

    if (filterText) {
      const keyword = filterText.toLowerCase();
      list = list.filter(f => {
        const props = f.properties || {};
        return Object.values(props).some(v =>
          String(v).toLowerCase().includes(keyword)
        );
      });
    }

    if (sortField) {
      list.sort((a, b) => {
        const aVal = a.properties?.[sortField];
        const bVal = b.properties?.[sortField];
        if (aVal === undefined || bVal === undefined) return 0;
        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
        }
        const aStr = String(aVal);
        const bStr = String(bVal);
        return sortOrder === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr);
      });
    }

    return list;
  }, [selectedLayer, filterText, sortField, sortOrder]);

  // 行虚拟化：按滚动位置切出可视区（含 overscan），上下用空行占位保持总高度
  const rowCount = displayFeatures.length;
  const rowStart = Math.min(rowCount, Math.max(0, Math.floor(scrollTop / rowHeight) - ROW_OVERSCAN));
  const rowEnd = Math.min(
    rowCount,
    Math.ceil((scrollTop + (viewportHeight || 600)) / rowHeight) + ROW_OVERSCAN,
  );
  const visibleRows = displayFeatures.slice(rowStart, rowEnd);
  const topSpacerHeight = rowStart * rowHeight;
  const bottomSpacerHeight = (rowCount - rowEnd) * rowHeight;
  const columnCount = 3
    + (leftSpacerWidth > 0 ? 1 : 0)
    + visibleKeys.length
    + (rightSpacerWidth > 0 ? 1 : 0)
    + 1;

  // 首帧量一次真实行高（含内边距与边框），之后所有行按同一高度切片，滚动位置不漂移
  // 容器宽高变化时重新量（窄面板下文本可能换行，行高会变），否则切片高度与实际行高不符
  useLayoutEffect(() => {
    const el = bodyRowRef.current;
    if (!el) return;
    const measured = el.getBoundingClientRect().height;
    if (measured > 0 && Math.abs(measured - rowHeight) > 0.5) setRowHeight(measured);
  }, [rowHeight, selectedLayerId, rowCount, viewportWidth, viewportHeight]);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
    diagnosisBus.emit({
      projectId: 'attribute-table',
      action: 'ATTRIBUTE_SORT',
      target: `field_${field}`,
      parameters: { field, order: sortField === field ? (sortOrder === 'asc' ? 'desc' : 'asc') : 'asc' },
      metadata: { source: 'user' },
    });
  };

  const handleEdit = (feature: Feature) => {
    setEditingFeature(feature.properties?.id as string);
    const values: Record<string, string> = {};
    Object.entries(feature.properties || {}).forEach(([k, v]) => {
      values[k] = String(v ?? '');
    });
    setEditValues(values);
  };

  const handleSave = () => {
    if (!editingFeature || !selectedLayerId) return;
    
    const feature = features.find(f => (f.properties?.id as string) === editingFeature);
    if (feature) {
      const updatedProps: Record<string, unknown> = {};
      Object.entries(editValues).forEach(([k, v]) => {
        const num = parseFloat(v);
        updatedProps[k] = isNaN(num) ? v : num;
      });
      
      onFeatureUpdate?.(selectedLayerId, editingFeature, {
        ...feature,
        properties: updatedProps,
      });
      diagnosisBus.emit({
        projectId: selectedLayerId,
        action: 'ATTRIBUTE_EDIT',
        target: `feature_${editingFeature}`,
        parameters: { layerId: selectedLayerId, featureId: editingFeature, fields: Object.keys(editValues) },
        metadata: { source: 'user' },
      });
    }
    setEditingFeature(null);
    setEditValues({});
  };

  const handleCancel = () => {
    setEditingFeature(null);
    setEditValues({});
  };

  /** 导出当前筛选 + 排序后的结果（全部属性字段，不受表格只显示前 5 列的限制） */
  const handleExportCsv = () => {
    if (!selectedLayer || displayFeatures.length === 0) return;
    const headers = ['要素ID', '几何类型', '坐标摘要', ...propertyKeys];
    const rows = displayFeatures.map((f) => [
      String(f.properties?.id ?? ''),
      f.geometry?.type ?? '',
      getCoordinateSummary(f),
      ...propertyKeys.map((k) => f.properties?.[k] ?? ''),
    ]);
    // BOM：Excel 打开中文表头不乱码
    const csv = `\uFEFF${toCsv(headers, rows)}`;
    downloadText(
      csv,
      `${safeFileBase(selectedLayer.name)}-属性表-${fileStamp()}.csv`,
      'text/csv;charset=utf-8',
    );
    diagnosisBus.emit({
      projectId: selectedLayerId || 'attribute-table',
      action: 'ATTRIBUTE_EXPORT',
      target: 'attribute_csv',
      parameters: {
        layerId: selectedLayerId,
        rowCount: displayFeatures.length,
        totalCount: features.length,
        filtered: Boolean(filterText),
        fieldCount: propertyKeys.length,
      },
      metadata: { source: 'user' },
    });
  };

  const getGeometryType = (feature: Feature): string => {
    return feature.geometry.type;
  };

  const getCoordinateSummary = (feature: Feature): string => {
    const geom = feature.geometry;
    
    if (geom.type === 'Point') {
      const coords = (geom as Point).coordinates;
      return `${coords[0].toFixed(4)}, ${coords[1].toFixed(4)}`;
    }
    
    if (geom.type === 'LineString') {
      const coords = (geom as LineString).coordinates;
      return `${coords.length} 个顶点`;
    }
    
    if (geom.type === 'Polygon') {
      const coords = (geom as Polygon).coordinates;
      return `${coords[0].length - 1} 个顶点`;
    }
    
    if (geom.type === 'MultiPoint') {
      return `${(geom as MultiPoint).coordinates.length} 个点`;
    }
    
    if (geom.type === 'MultiLineString') {
      return `${(geom as MultiLineString).coordinates.length} 条线`;
    }
    
    if (geom.type === 'MultiPolygon') {
      return `${(geom as MultiPolygon).coordinates.length} 个多边形`;
    }
    
    return '-';
  };

  return (
    <div className="flex flex-col h-full bg-surface text-on-surface" data-guide-anchor="attribute-table">
      {/* Header */}
      <div className="p-3 border-b border-outline-variant">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">属性表</h2>
          {selectedLayer && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowCalculator(true)}
                className="px-2 py-1 rounded text-[11px] leading-none bg-primary/85 text-primary-foreground hover:bg-primary"
                title="新建字段、按表达式重算字段或重命名字段"
              >
                <ThemedIcon name="analysis" emoji="🧮" size={12} className="inline-block align-[-1px] mr-1" />
                字段计算器
              </button>
              <button
                onClick={handleExportCsv}
                disabled={displayFeatures.length === 0}
                className="px-2 py-1 rounded text-[11px] leading-none bg-surface-container hover:bg-surface-container-high disabled:opacity-40 disabled:cursor-not-allowed"
                title={`导出当前筛选结果（${displayFeatures.length} 行，含全部属性字段）为 CSV`}
                data-guide-anchor="attribute-export-csv"
              >
                导出 CSV
              </button>
            </div>
          )}
        </div>
        {selectedLayer && (
          <p className="text-xs text-on-surface-variant mt-1">
            图层: {selectedLayer.name} ({features.length} 要素) · 属性字段 {propertyKeys.length} 个
          </p>
        )}
      </div>

      {/* Filter + 全字段排序（含未进入可视列虚拟化窗口的字段） */}
      <div className="p-3 border-b border-outline-variant space-y-2">
        <input
          type="text"
          placeholder="筛选..."
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          className="w-full px-3 py-1 bg-surface-container rounded text-sm placeholder:text-on-surface-variant"
        />
        {selectedLayer && propertyKeys.length > 0 && (
          <select
            value={sortField ?? ''}
            data-case-guide="attribute-sort-field"
            onChange={(e) => { if (e.target.value) handleSort(e.target.value); }}
            className="w-full px-2 py-1 bg-surface-container rounded text-xs text-on-surface-variant"
            title="按任意属性字段排序；再次选择同字段可通过表头切换升降序"
          >
            <option value="">按字段排序…</option>
            {propertyKeys.map((key) => (
              <option key={key} value={key}>{key}{sortField === key ? (sortOrder === 'asc' ? ' ↑' : ' ↓') : ''}</option>
            ))}
          </select>
        )}
      </div>

      {/* Table */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-auto"
        onScroll={(e) => {
          setScrollLeft(e.currentTarget.scrollLeft);
          setScrollTop(e.currentTarget.scrollTop);
        }}
        data-guide-anchor="attribute-table-scroll"
      >
        {!selectedLayer ? (
          <div className="flex items-center justify-center h-full text-on-surface-variant text-sm">
            请先选择图层
          </div>
        ) : features.length === 0 ? (
          <div className="flex items-center justify-center h-full text-on-surface-variant text-sm">
            图层中无要素
          </div>
        ) : (
          <table
            className="text-xs"
            style={{
              tableLayout: 'fixed',
              // 固定总宽：避免长文本字段把表格撑宽导致滚动过程中列位置跳动
              width: FIXED_LEFT_WIDTH + totalCols * COL_WIDTH + ACTION_WIDTH,
              minWidth: '100%',
            }}
          >
            <colgroup>
              <col style={{ width: IDX_WIDTH }} />
              <col style={{ width: TYPE_WIDTH }} />
              <col style={{ width: COORD_WIDTH }} />
              {leftSpacerWidth > 0 && <col style={{ width: leftSpacerWidth }} />}
              {visibleKeys.map((key) => (
                <col key={key} style={{ width: COL_WIDTH }} />
              ))}
              {rightSpacerWidth > 0 && <col style={{ width: rightSpacerWidth }} />}
              <col style={{ width: ACTION_WIDTH }} />
            </colgroup>
            <thead className="bg-surface-container sticky top-0 z-10">
              <tr>
                <th className="p-2 text-left font-semibold text-on-surface-variant border-b border-outline-variant">
                  #
                </th>
                <th className="p-2 text-left font-semibold text-on-surface-variant border-b border-outline-variant">
                  类型
                </th>
                <th className="p-2 text-left font-semibold text-on-surface-variant border-b border-outline-variant">
                  坐标
                </th>
                {leftSpacerWidth > 0 && (
                  <th aria-hidden className="p-0 border-b border-outline-variant" />
                )}
                {visibleKeys.map(key => (
                  <th
                    key={key}
                    onClick={() => handleSort(key)}
                    title={key}
                    className="p-2 text-left font-semibold text-on-surface-variant border-b border-outline-variant cursor-pointer hover:text-primary overflow-hidden whitespace-nowrap"
                    data-guide-anchor={`attribute-sort-${key}`}
                  >
                    <span className="flex items-center gap-1 min-w-0">
                      <span className="truncate">{key}</span>
                      {sortField === key && (
                        <span className="shrink-0">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      )}
                    </span>
                  </th>
                ))}
                {rightSpacerWidth > 0 && (
                  <th aria-hidden className="p-0 border-b border-outline-variant" />
                )}
                <th className="p-2 text-left font-semibold text-on-surface-variant border-b border-outline-variant">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {topSpacerHeight > 0 && (
                <tr aria-hidden style={{ height: topSpacerHeight }}>
                  <td colSpan={columnCount} style={{ padding: 0, border: 0 }} />
                </tr>
              )}
              {visibleRows.map((feature, idx) => {
                const rowIndex = rowStart + idx;
                const featureId = feature.properties?.id as string;
                const isEditing = editingFeature === featureId;
                const isSelected = selectedFeature?.properties?.id === featureId;

                return (
                  <tr
                    key={featureId || rowIndex}
                    ref={idx === 0 ? bodyRowRef : undefined}
                    className={`border-b border-outline-variant/60 hover:bg-surface-container ${
                      isSelected ? 'bg-primary/10' : ''
                    }`}
                  >
                    <td className="p-2 text-on-surface-variant">{rowIndex + 1}</td>
                    <td className="p-2">
                      <span className={`px-1 rounded text-xs ${
                        getGeometryType(feature) === 'Point' ? 'bg-primary/85 text-primary-foreground' :
                        getGeometryType(feature) === 'LineString' ? 'bg-secondary/85 text-primary-foreground' :
                        'bg-success/85 text-primary-foreground'
                      }`}>
                        {getGeometryType(feature)}
                      </span>
                    </td>
                    <td className="p-2 text-on-surface-variant">
                      {getCoordinateSummary(feature)}
                    </td>
                    {leftSpacerWidth > 0 && <td aria-hidden className="p-0" />}
                    {visibleKeys.map(key => {
                      const rawValue = feature.properties?.[key];
                      const cellText = rawValue === undefined || rawValue === null || rawValue === ''
                        ? '-'
                        : String(rawValue);
                      return (
                        <td key={key} className="p-2 overflow-hidden">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editValues[key] || ''}
                              onChange={(e) => setEditValues(prev => ({
                                ...prev,
                                [key]: e.target.value,
                              }))}
                              className="w-full min-w-0 px-1 py-0.5 bg-surface-container-high rounded text-xs"
                            />
                          ) : (
                            <span className="truncate block" title={cellText}>
                              {cellText}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    {rightSpacerWidth > 0 && <td aria-hidden className="p-0" />}
                    <td className="p-2">
                      <div className="flex gap-1">
                        {isEditing ? (
                          <>
                            <button
                              onClick={handleSave}
                              className="px-1 py-0.5 bg-success text-primary-foreground rounded text-xs"
                            >
                              <ThemedIcon name="check" emoji="✓" size={12} />
                            </button>
                            <button
                              onClick={handleCancel}
                              className="px-1 py-0.5 bg-surface-container-high rounded text-xs"
                            >
                              <ThemedIcon name="close" emoji="×" size={12} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => handleEdit(feature)}
                              className="px-1 py-0.5 bg-primary/85 text-primary-foreground rounded text-xs hover:bg-primary"
                            >
                              <ThemedIcon name="draw" emoji="✎" size={12} />
                            </button>
                            <button
                              onClick={() => selectedLayerId && onFeatureDelete(selectedLayerId, featureId)}
                              className="px-1 py-0.5 bg-error/85 text-primary-foreground rounded text-xs hover:bg-error"
                            >
                              <ThemedIcon name="close" emoji="✕" size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {bottomSpacerHeight > 0 && (
                <tr aria-hidden style={{ height: bottomSpacerHeight }}>
                  <td colSpan={columnCount} style={{ padding: 0, border: 0 }} />
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer */}
      <div className="p-2 border-t border-outline-variant text-xs text-on-surface-variant flex items-center justify-between gap-2">
        <span className="shrink-0">
          显示 {displayFeatures.length} / {features.length} 条记录 · 属性字段 {propertyKeys.length} 个
        </span>
        {canScrollHorizontally && (
          <span className="truncate text-[11px]" title="拖动表格底部横向滚动条，或按住 Shift 滚动鼠标滚轮">
            横向查看：拖动底部滚动条 / Shift + 滚轮
          </span>
        )}
      </div>

      {showCalculator && selectedLayer && (
        <FieldCalculatorModal
          layer={selectedLayer}
          selectedFeatureIds={selectedFeatureIds}
          onApply={handleApplyFieldLayer}
          onClose={() => setShowCalculator(false)}
        />
      )}
    </div>
  );
}
