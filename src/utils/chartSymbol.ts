import type { Feature } from 'geojson';
import type { ChartSymbolConfig } from '../types';
import { categoryPalette } from './symbols';

export interface ChartSymbolValue {
  label: string;
  value: number;
  color: string;
}

/** 取单要素的图表数值（颜色与布局图表共用 categoryPalette，保证同源） */
export function chartSymbolValues(feature: Feature, cfg: ChartSymbolConfig): ChartSymbolValue[] {
  const colors = cfg.colors && cfg.colors.length ? cfg.colors : categoryPalette(cfg.valueFields.length);
  return cfg.valueFields.map((f, i) => ({
    label: f,
    value: Math.max(0, Number(feature.properties?.[f]) || 0),
    color: colors[i % colors.length]!,
  }));
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 生成图标符号的内联 SVG（饼图 / 柱状图）。
 * viewBox 固定 100×100，外部按 size 缩放，保证图例与地图取同一几何。
 */
export function chartSymbolSvg(
  values: ChartSymbolValue[],
  type: 'pie' | 'bar',
  size: number,
  showLabels = false,
): string {
  const dim = Math.max(12, Math.round(size));
  const total = values.reduce((s, v) => s + v.value, 0);
  const bg = '<circle cx="50" cy="50" r="49" fill="#ffffff" fill-opacity="0.9" stroke="rgba(0,0,0,0.25)" stroke-width="1"/>';
  let body = '';

  if (type === 'pie') {
    if (total <= 0) {
      body = '<circle cx="50" cy="50" r="46" fill="#e0e0e0"/>';
    } else {
      let angle = -Math.PI / 2;
      for (const v of values) {
        if (v.value <= 0) continue;
        const sweep = (v.value / total) * Math.PI * 2;
        const end = angle + sweep;
        const x1 = 50 + 46 * Math.cos(angle);
        const y1 = 50 + 46 * Math.sin(angle);
        const x2 = 50 + 46 * Math.cos(end);
        const y2 = 50 + 46 * Math.sin(end);
        const large = sweep > Math.PI ? 1 : 0;
        const d =
          values.filter((x) => x.value > 0).length === 1
            ? `M50 50 m-46 0 a46 46 0 1 0 92 0 a46 46 0 1 0 -92 0`
            : `M50 50 L${x1.toFixed(2)} ${y1.toFixed(2)} A46 46 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
        body += `<path d="${d}" fill="${v.color}" stroke="#ffffff" stroke-width="1"/>`;
        angle = end;
      }
    }
  } else {
    const n = Math.max(1, values.length);
    const max = Math.max(1e-9, ...values.map((v) => v.value));
    const slot = 92 / n;
    const barW = Math.max(2, slot * 0.62);
    values.forEach((v, i) => {
      const h = Math.max(1, (v.value / max) * 82);
      const x = 4 + i * slot + (slot - barW) / 2;
      body += `<rect x="${x.toFixed(2)}" y="${(92 - h).toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" fill="${v.color}" rx="1"/>`;
    });
    body += '<line x1="4" y1="93" x2="96" y2="93" stroke="rgba(0,0,0,0.35)" stroke-width="1"/>';
  }

  const tip = showLabels
    ? `<title>${esc(values.map((v) => `${v.label}: ${v.value}`).join(' | '))}</title>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 100 100">${tip}${bg}${body}</svg>`;
}
