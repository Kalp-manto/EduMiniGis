import { useState } from 'react';
import type { Layer } from '../../types';
import { ThemedIcon } from '../../ui/FlatIcon';
import {
  formatDistance,
  nearbyPois,
  poiFromFeature,
  type NearbyPoi,
  type PoiInput,
  type PoiRecord,
} from '../../utils/roi';

interface PoiPanelProps {
  layer: Layer;
  /** 新建点的默认坐标（地图中心，[lat, lng]） */
  mapCenter: [number, number];
  onAdd: (input: PoiInput) => void;
  onUpdate: (featureId: string, patch: Partial<PoiInput>) => void;
  onRemove: (featureId: string) => void;
  onLocate: (lng: number, lat: number) => void;
  /** 周边检索结果连线（from/to 均为 [lng, lat]），传空数组清除 */
  onNearbyLinks?: (links: { from: [number, number]; to: [number, number] }[]) => void;
}

interface PoiFormState {
  name: string;
  category: string;
  note: string;
  lng: string;
  lat: string;
}

/**
 * POI 点位列表：只做点位管理（增删改、定位），不参与任何区域统计。
 */
export default function PoiPanel({ layer, mapCenter, onAdd, onUpdate, onRemove, onLocate, onNearbyLinks }: PoiPanelProps) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nearbyRadius, setNearbyRadius] = useState('1000');
  const [nearby, setNearby] = useState<{ center: PoiRecord; radius: number; results: NearbyPoi[] } | null>(null);
  const [form, setForm] = useState<PoiFormState>({
    name: '',
    category: '',
    note: '',
    lng: String(mapCenter[1].toFixed(6)),
    lat: String(mapCenter[0].toFixed(6)),
  });

  const pois: PoiRecord[] = layer.features
    .map((f) => poiFromFeature(f, layer.id))
    .filter((p): p is PoiRecord => p !== null);

  const resetForm = () =>
    setForm({
      name: '',
      category: '',
      note: '',
      lng: String(mapCenter[1].toFixed(6)),
      lat: String(mapCenter[0].toFixed(6)),
    });

  const parseForm = (): PoiInput | null => {
    const lng = parseFloat(form.lng);
    const lat = parseFloat(form.lat);
    if (!form.name.trim() || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
    return {
      name: form.name.trim(),
      ...(form.category.trim() ? { category: form.category.trim() } : {}),
      ...(form.note.trim() ? { note: form.note.trim() } : {}),
      lng,
      lat,
    };
  };

  const handleAdd = () => {
    const input = parseForm();
    if (!input) return;
    onAdd(input);
    resetForm();
    setAdding(false);
  };

  const handleSaveEdit = (id: string) => {
    const input = parseForm();
    if (!input) return;
    onUpdate(id, input);
    setEditingId(null);
  };

  const startEdit = (poi: PoiRecord) => {
    setForm({
      name: poi.name,
      category: poi.category ?? '',
      note: poi.note ?? '',
      lng: String(poi.lng),
      lat: String(poi.lat),
    });
    setEditingId(poi.id);
    setAdding(false);
  };

  const runNearby = (center: PoiRecord) => {
    const radius = Math.max(1, parseFloat(nearbyRadius) || 1000);
    const results = nearbyPois([center.lng, center.lat], pois, radius, { excludeId: center.id, limit: 20 });
    setNearby({ center, radius, results });
    onNearbyLinks?.(
      results.map((r) => ({
        from: [center.lng, center.lat] as [number, number],
        to: [r.lng, r.lat] as [number, number],
      })),
    );
  };

  const field = (key: keyof PoiFormState, placeholder: string, width = 'w-full') => (
    <input
      type="text"
      value={form[key]}
      placeholder={placeholder}
      onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
      onClick={(e) => e.stopPropagation()}
      className={`${width} min-w-0 px-1 py-0.5 bg-surface-container border border-outline-variant rounded text-[11px] text-on-surface focus:outline-none focus:ring-1 focus:ring-primary`}
    />
  );

  const formBlock = (onConfirm: () => void, confirmLabel: string, onCancel: () => void) => (
    <div className="space-y-1 rounded bg-surface-container-high/60 p-1.5">
      {field('name', '名称（必填）')}
      <div className="grid grid-cols-2 gap-1">
        {field('category', '类别')}
        {field('lng', '经度')}
      </div>
      <div className="grid grid-cols-2 gap-1">
        {field('lat', '纬度')}
        {field('note', '备注')}
      </div>
      <div className="flex gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onConfirm();
          }}
          className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px]"
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
          className="px-2 py-0.5 rounded bg-surface-container text-on-surface-variant text-[10px]"
        >
          取消
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-1 rounded bg-surface-container/60 p-1.5" data-testid={`poi-panel-${layer.id}`}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-on-surface">POI 点位</span>
        <div className="flex items-center gap-1">
          <input
            type="number"
            value={nearbyRadius}
            min={1}
            onChange={(e) => setNearbyRadius(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            title="周边检索半径（m）"
            className="w-14 px-1 py-0.5 bg-surface-container border border-outline-variant rounded text-[10px] text-on-surface"
          />
          <span className="text-[10px] text-on-surface-variant">m</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAdding((v) => !v);
              setEditingId(null);
              resetForm();
            }}
            className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px]"
          >
            + 新增
          </button>
        </div>
      </div>

      {adding && formBlock(handleAdd, '添加', () => setAdding(false))}

      {pois.length === 0 && !adding && (
        <p className="text-[10px] text-on-surface-variant text-center py-1">暂无兴趣点，点击「+ 新增」或用地图 POI 工具打点</p>
      )}

      {pois.map((poi) => (
        <div key={poi.id} className="rounded bg-surface-container p-1 text-[11px]">
          {editingId === poi.id ? (
            formBlock(() => handleSaveEdit(poi.id), '保存', () => setEditingId(null))
          ) : (
            <div className="flex items-center gap-1">
              <span className="truncate flex-1 text-on-surface" title={poi.name}>
                {poi.name}
                {poi.category ? <span className="ml-1 text-on-surface-variant">· {poi.category}</span> : null}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  runNearby(poi);
                }}
                className="px-1 rounded hover:bg-surface-container-high text-on-surface-variant"
                title="以此点为中心做周边检索"
              >
                ◎
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onLocate(poi.lng, poi.lat);
                }}
                className="px-1 rounded hover:bg-surface-container-high text-on-surface-variant"
                title="定位到此点"
              >
                ⊕
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startEdit(poi);
                }}
                className="px-1 rounded hover:bg-surface-container-high text-on-surface-variant"
                title="编辑"
              >
                <ThemedIcon name="draw" emoji="✎" size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(poi.id);
                }}
                className="px-1 rounded hover:bg-surface-container-high text-error"
                title="删除"
              >
                ×
              </button>
            </div>
          )}
        </div>
      ))}

      {nearby && (
        <div className="rounded bg-surface-container p-1 text-[10px]" data-testid={`poi-nearby-${layer.id}`}>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant truncate">
              周边 · {nearby.center.name} · ≤ {nearby.radius} m
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNearby(null);
                onNearbyLinks?.([]);
              }}
              className="px-1 rounded hover:bg-surface-container-high text-on-surface-variant"
              title="清除检索结果与指引线"
            >
              清除
            </button>
          </div>
          {nearby.results.length === 0 ? (
            <p className="text-on-surface-variant py-0.5">半径内没有其他 POI</p>
          ) : (
            nearby.results.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onLocate(r.lng, r.lat);
                }}
                className="w-full flex items-center justify-between gap-1 py-0.5 hover:bg-surface-container-high rounded"
              >
                <span className="truncate text-on-surface">{r.name}</span>
                <span className="shrink-0 text-on-surface-variant">
                  {formatDistance(r.distanceM)} · {Math.round(r.bearingDeg)}°
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
