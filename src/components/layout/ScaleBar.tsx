/**
 * 布局视图 - 比例尺图案集
 * 依据地图 zoom 与中心纬度实时换算米/像素，取 1-2-5 序列的"好数"
 *
 * 刻度标签按「累计值」生成（0、1/2、满量程），不再把分段值重复两次；
 * 单位可选 m / km / 英里 / 海里，自动模式在 m 与 km 间切换。
 * 标签文字可直接编辑，超出可用宽度时自动缩小字号。
 */
import L from 'leaflet';
import { useLayoutEffect, useRef, useState } from 'react';
import { EditableText } from './EditableText';

export type ScaleBarStyle = 'alternating' | 'simpleLine' | 'hatched' | 'endTicks' | 'doubleLine' | 'numeric';

export const SCALE_BAR_STYLES: Array<{ id: ScaleBarStyle; name: string }> = [
  { id: 'alternating', name: '黑白交替块' },
  { id: 'doubleLine', name: '双线段式' },
  { id: 'simpleLine', name: '单线刻度' },
  { id: 'hatched', name: '斜纹条' },
  { id: 'endTicks', name: '端点式' },
  { id: 'numeric', name: '数字式' },
];

/** 比例尺单位：auto 在 m / km 间自动切换 */
export type ScaleBarUnit = 'auto' | 'm' | 'km' | 'mile' | 'nautical';

export const SCALE_BAR_UNITS: Array<{ id: ScaleBarUnit; name: string }> = [
  { id: 'auto', name: '自动（m / km）' },
  { id: 'm', name: '米 (m)' },
  { id: 'km', name: '千米 (km)' },
  { id: 'mile', name: '英里 (mi)' },
  { id: 'nautical', name: '海里 (nmi)' },
];

const UNIT_DEFS: Record<Exclude<ScaleBarUnit, 'auto'>, { label: string; meters: number }> = {
  m: { label: 'm', meters: 1 },
  km: { label: 'km', meters: 1000 },
  mile: { label: 'mi', meters: 1609.344 },
  nautical: { label: '海里', meters: 1852 },
};

/** 米/像素（Web Mercator，按纬度修正） */
export function metersPerPixel(map: L.Map): number {
  const c = map.getCenter();
  return (156543.03392 * Math.cos((c.lat * Math.PI) / 180)) / Math.pow(2, map.getZoom());
}

/** 取 1-2-5×10^k 序列中不超过 raw 的最大值 */
function niceNumber(raw: number): number {
  if (raw <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [5, 2, 1]) {
    if (mag * m <= raw * 1.0001) return mag * m;
  }
  return mag;
}

function trimNumber(v: number): string {
  return v
    .toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)
    .replace(/\.0+$|(\.\d*?)0+$/, '$1');
}

export interface ScaleBarProps {
  map: L.Map;
  style: ScaleBarStyle;
  width?: number;
  segments?: number;
  /** 线条/文字主色 */
  color?: string;
  fontSize?: number;
  /** 单位（默认自动） */
  unit?: ScaleBarUnit;
  /** 条形厚度（px），拖动尺寸时同步变化 */
  barHeight?: number;
  /** 用户改写的刻度文字，键为 scale-<unit>-<segments>-<index> */
  textOverrides?: Record<string, string>;
  onTextChange?: (id: string, text: string) => void;
}

export function ScaleBar({
  map,
  style,
  width = 170,
  segments = 4,
  color = '#222222',
  fontSize = 11,
  unit = 'auto',
  barHeight = 10,
  textOverrides,
  onTextChange,
}: ScaleBarProps) {
  const mpp = metersPerPixel(map);
  const rawMeters = mpp * width;
  const autoKey: Exclude<ScaleBarUnit, 'auto'> = rawMeters >= 1000 ? 'km' : 'm';
  const unitKey = unit === 'auto' ? autoKey : unit;
  const def = UNIT_DEFS[unitKey];
  const rawUnit = rawMeters / def.meters;
  const segUnit = niceNumber(rawUnit / Math.max(1, segments));
  const segmentMeters = segUnit * def.meters;
  const totalMeters = segmentMeters * segments;
  const barPx = Number.isFinite(totalMeters / mpp) && mpp > 0 ? totalMeters / mpp : width;

  // 标签只显示 0 / 中点 / 满量程；宽度足够时展开每个分段边界，避免窄条上文字挤成一串
  const allIndexes = Array.from({ length: segments + 1 }, (_, i) => i);
  const narrow = barPx < 260;
  const labelIndexes = narrow
    ? Array.from(new Set([0, Math.round(segments / 2), segments])).sort((a, b) => a - b)
    : allIndexes;

  // 文字溢出时自动缩小字号；尺寸变化后重新从 100% 评估
  const labelRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const fitKey = `${width}|${segments}|${unit}|${fontSize}|${style}|${barHeight}`;
  const lastFitKeyRef = useRef(fitKey);
  useLayoutEffect(() => {
    const el = labelRef.current;
    if (!el) return;
    if (lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      if (fit !== 1) {
        setFit(1);
        return;
      }
    }
    if (el.scrollWidth > el.clientWidth + 1 && fit > 0.45) {
      setFit((f) => Math.max(0.45, Number((f - 0.08).toFixed(2))));
    }
  }, [fit, fitKey]);
  const fs = Math.max(1, fontSize * fit);

  const stroke = color;
  const fills = [color, '#ffffff'];
  const bh = Math.max(4, barHeight);

  const labelText = (i: number) => {
    const base = trimNumber(segUnit * i);
    return i === segments ? `${base} ${def.label}` : base;
  };

  const label = (
    <div
      ref={labelRef}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        columnGap: 2,
        width: '100%',
        fontSize: fs,
        color,
        fontWeight: 600,
        lineHeight: 1.15,
      }}
    >
      {labelIndexes.map((i) => (
        <EditableText
          key={i}
          id={`scale-${unitKey}-${segments}-${i}`}
          text={textOverrides?.[`scale-${unitKey}-${segments}-${i}`] ?? labelText(i)}
          onCommit={onTextChange}
          style={{ flex: '0 0 auto', whiteSpace: 'pre-wrap', overflowWrap: 'normal' }}
        />
      ))}
    </div>
  );

  const segmentBar = (height: number) => (
    <div style={{ display: 'flex', border: `1.5px solid ${stroke}` }}>
      {Array.from({ length: segments }).map((_, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height,
            background: i % 2 === 0 ? `repeating-linear-gradient(45deg, ${stroke} 0 2px, transparent 2px 5px)` : '#fff',
            borderRight: i < segments - 1 ? `1px solid ${stroke}` : 'none',
          }}
        />
      ))}
    </div>
  );

  if (style === 'alternating') {
    return (
      <div style={{ width: barPx, background: 'transparent' }}>
        {label}
        <div style={{ display: 'flex', border: `1.5px solid ${stroke}` }}>
          {Array.from({ length: segments }).map((_, i) => (
            <div key={i} style={{ flex: 1, height: bh, background: fills[i % 2], borderRight: i < segments - 1 ? `1px solid ${stroke}` : 'none' }} />
          ))}
        </div>
      </div>
    );
  }

  if (style === 'doubleLine') {
    // 双线段：上下两条分段条（0 点对齐），QGIS 常用的双排比例尺
    return (
      <div style={{ width: barPx, background: 'transparent' }}>
        {label}
        <div style={{ display: 'flex', border: `1.5px solid ${stroke}` }}>
          {Array.from({ length: segments }).map((_, i) => (
            <div key={i} style={{ flex: 1, height: Math.max(3, bh * 0.7), background: i % 2 === 0 ? stroke : '#fff', borderRight: i < segments - 1 ? `1px solid ${stroke}` : 'none' }} />
          ))}
        </div>
        <div style={{ display: 'flex', border: `1.5px solid ${stroke}`, borderTop: 'none' }}>
          {Array.from({ length: segments }).map((_, i) => (
            <div key={i} style={{ flex: 1, height: Math.max(3, bh * 0.7), background: i % 2 === 0 ? '#fff' : stroke, borderRight: i < segments - 1 ? `1px solid ${stroke}` : 'none' }} />
          ))}
        </div>
      </div>
    );
  }

  if (style === 'simpleLine') {
    const lineH = Math.max(6, bh * 0.7);
    return (
      <div style={{ width: barPx, background: 'transparent' }}>
        <div style={{ position: 'relative', height: lineH }}>
          <div style={{ position: 'absolute', top: lineH / 2 - 1, left: 0, right: 0, height: 2, background: stroke }} />
          {Array.from({ length: segments + 1 }, (_, i) => (
            <div key={i} style={{ position: 'absolute', left: `${(i / segments) * 100}%`, top: 0, width: 1.5, height: lineH, background: stroke, transform: 'translateX(-50%)' }} />
          ))}
        </div>
        {label}
      </div>
    );
  }

  if (style === 'hatched') {
    return (
      <div style={{ width: barPx, background: 'transparent' }}>
        {label}
        {segmentBar(Math.max(5, bh * 1.1))}
      </div>
    );
  }

  if (style === 'numeric') {
    // 数字式：比例尺分母 + 图上 1cm 对应的实地距离
    const denom = niceNumber(mpp * 3779.527559);
    const cmMeters = (mpp * 3779.527559 * 100) / 1000;
    const cmText = cmMeters >= 1000
      ? `${trimNumber(cmMeters / 1000)} km`
      : `${trimNumber(cmMeters)} m`;
    return (
      <div style={{ width: barPx, background: 'transparent', color, fontSize: fs, fontWeight: 600, lineHeight: 1.35 }}>
        <EditableText
          id="scale-numeric-denom"
          text={textOverrides?.['scale-numeric-denom'] ?? `比例尺 1 : ${denom.toLocaleString('zh-CN')}`}
          onCommit={onTextChange}
        />
        <div style={{ fontSize: Math.max(1, fs - 1), fontWeight: 400 }}>
          <EditableText
            id="scale-numeric-cm"
            text={textOverrides?.['scale-numeric-cm'] ?? `图上 1 cm ≈ ${cmText}`}
            onCommit={onTextChange}
          />
        </div>
        <div style={{ borderTop: `1px solid ${stroke}`, marginTop: 3 }}>
          {label}
        </div>
      </div>
    );
  }

  // endTicks
  const tickH = Math.max(8, bh * 1.2);
  return (
    <div style={{ width: barPx, background: 'transparent' }}>
      <div style={{ position: 'relative', height: tickH }}>
        <div style={{ position: 'absolute', top: tickH / 2 - 1, left: 0, right: 0, height: 2.5, background: stroke }} />
        <div style={{ position: 'absolute', left: 0, top: 0, width: 2.5, height: tickH, background: stroke }} />
        <div style={{ position: 'absolute', right: 0, top: 0, width: 2.5, height: tickH, background: stroke }} />
        <div style={{ position: 'absolute', left: '50%', top: 2, width: 1.5, height: Math.max(3, tickH - 4), background: stroke }} />
      </div>
      {label}
    </div>
  );
}
