import React, { useEffect, useRef } from 'react';
import type { RasterHistogram } from '../types/raster';

/** 栅格取值直方图（Canvas） */
export const HistogramChart: React.FC<{ hist: RasterHistogram }> = ({ hist }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(200, canvas.clientWidth || 260);
    const h = 96;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const { counts, edges } = hist;
    const max = Math.max(1, ...counts);
    const n = counts.length;
    const pad = 2;
    const bw = (w - pad * 2) / n;
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#14532d');
    grad.addColorStop(1, '#8a5a2b');
    ctx.fillStyle = grad;
    for (let i = 0; i < n; i++) {
      const c = counts[i] as number;
      if (c <= 0) continue;
      const barH = (c / max) * (h - 12);
      ctx.fillRect(pad + i * bw, h - 6 - barH, Math.max(1, bw - 1), barH);
    }
    // 网格辅助线
    ctx.strokeStyle = 'rgba(0,0,0,0.06)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = h - 6 - ((h - 12) * g) / 4;
      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(w - pad, y);
      ctx.stroke();
    }
  }, [hist]);

  const fmt = (v: number) => {
    if (Number.isNaN(v) || !Number.isFinite(v)) return '—';
    if (Math.abs(v) >= 10000) return v.toExponential(1);
    return Number(v.toFixed(3)).toString();
  };

  return (
    <div>
      <canvas ref={ref} className="w-full h-[96px]" />
      <div className="flex justify-between text-[10px] text-on-surface-variant mt-0.5">
        <span>{fmt(hist.edges[0] ?? NaN)}</span>
        <span>{hist.total} 有效像元</span>
        <span>{fmt(hist.edges[hist.edges.length - 1] ?? NaN)}</span>
      </div>
    </div>
  );
};