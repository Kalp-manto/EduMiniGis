/**
 * 超大栅格裁剪导入对话框。
 *
 * 优先让用户「框选感兴趣区域」，只导入该窗口的原始像元；区域仍超预算时再降采样。
 * 总览图通过按行/按带稀疏采样生成，不整幅解码；生成超时或失败时降级为手动输入经纬度。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Z } from '../utils/zLayers';
import { formatBytes, type RasterImportLimits, type RasterImportPlan } from '../utils/raster/rasterProbe';
import { buildRasterOverview, OverviewTimeoutError, type RasterOverview } from '../utils/raster/rasterOverview';
import { renderGridToImage } from '../utils/raster/rasterRender';

type WindowPx = [number, number, number, number];

interface RasterCropDialogProps {
  file: File;
  plan: RasterImportPlan;
  kind: 'dem' | 'raster';
  limits: RasterImportLimits;
  onConfirm: (windowPx: WindowPx, factor: number) => void;
  /** 放弃裁剪，改走「整幅降采样」对话框 */
  onFullDownsample: () => void;
  onCancel: () => void;
}

interface RangeText {
  minLng: string;
  minLat: string;
  maxLng: string;
  maxLat: string;
}

function powerOfTwoAtLeast(value: number, budget: number): number {
  let f = 1;
  while (value / (f * f) > budget && f < 1024) f *= 2;
  return f;
}

function powerOfTwoEdgeAtLeast(width: number, height: number, maxEdge: number): number {
  const edge = Math.max(width, height);
  let f = 1;
  while (edge / f > maxEdge && f < 1024) f *= 2;
  return f;
}

export function RasterCropDialog({
  file,
  plan,
  kind,
  limits,
  onConfirm,
  onFullDownsample,
  onCancel,
}: RasterCropDialogProps) {
  const bytesPerPixel = kind === 'dem' ? 20 : 8;
  const bbox = plan.bbox;

  const [overview, setOverview] = useState<RasterOverview | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [overviewNote, setOverviewNote] = useState<string | null>(null);
  const [windowPx, setWindowPx] = useState<WindowPx | null>(null);
  const [factor, setFactor] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [rangeText, setRangeText] = useState<RangeText>({
    minLng: '',
    minLat: '',
    maxLng: '',
    maxLat: '',
  });
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragRect, setDragRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const formatLngLat = useCallback(
    (win: WindowPx): RangeText | null => {
      if (!bbox) return null;
      const [west, south, east, north] = bbox;
      const [x0, y0, x1, y1] = win;
      const minLng = west + ((east - west) * x0) / plan.width;
      const maxLng = west + ((east - west) * x1) / plan.width;
      const maxLat = north - ((north - south) * y0) / plan.height;
      const minLat = north - ((north - south) * y1) / plan.height;
      return {
        minLng: minLng.toFixed(6),
        minLat: minLat.toFixed(6),
        maxLng: maxLng.toFixed(6),
        maxLat: maxLat.toFixed(6),
      };
    },
    [bbox, plan.width, plan.height],
  );

  // 生成总览（只稀疏采样，不整幅解码）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await buildRasterOverview(file, { maxEdge: 768, timeoutMs: 20000 });
        if (cancelled) return;
        setOverview(result);
        setImageUrl(renderGridToImage(result.grid, { maxDim: 1024 }));
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setOverviewNote(
          err instanceof OverviewTimeoutError
            ? '总览生成超时（超过 20 秒），已降级为手动输入经纬度范围。'
            : `总览生成失败（${(err as Error)?.message || '未知错误'}），请手动输入经纬度范围。`,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file]);

  // 初始默认选中整幅的一半（居中），让用户有可编辑的起点
  useEffect(() => {
    if (!bbox) return;
    const w = Math.floor(plan.width / 2);
    const h = Math.floor(plan.height / 2);
    const win: WindowPx = [
      Math.floor((plan.width - w) / 2),
      Math.floor((plan.height - h) / 2),
      Math.floor((plan.width - w) / 2) + w,
      Math.floor((plan.height - h) / 2) + h,
    ];
    setWindowPx(win);
    const text = formatLngLat(win);
    if (text) setRangeText(text);
  }, [bbox, plan.width, plan.height, formatLngLat]);

  const selected = useMemo(() => {
    if (!windowPx) return null;
    const [x0, y0, x1, y1] = windowPx;
    const cols = Math.max(0, x1 - x0);
    const rows = Math.max(0, y1 - y0);
    if (cols <= 0 || rows <= 0) return null;
    const rawBytes = cols * rows * bytesPerPixel;
    const required = Math.max(
      powerOfTwoAtLeast(rawBytes, limits.maxEstimatedBytes),
      powerOfTwoEdgeAtLeast(cols, rows, limits.maxDisplayEdge),
    );
    return { cols, rows, rawBytes, required };
  }, [windowPx, bytesPerPixel, limits.maxEstimatedBytes, limits.maxDisplayEdge]);

  const maxFactor = Math.max(...plan.downsampleFactors);
  const effectiveFactor = selected ? Math.max(factor, selected.required) : factor;
  const overSupported = selected ? selected.required > maxFactor : false;
  const outCols = selected ? Math.max(1, Math.floor(selected.cols / effectiveFactor)) : 0;
  const outRows = selected ? Math.max(1, Math.floor(selected.rows / effectiveFactor)) : 0;
  const outBytes = selected ? selected.rawBytes / (effectiveFactor * effectiveFactor) : 0;

  /** 把浏览器事件坐标转成窗口像元（对齐到整像元） */
  const toPixelWindow = useCallback(
    (a: { x: number; y: number }, b: { x: number; y: number }): WindowPx | null => {
      const img = imageRef.current;
      if (!img) return null;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const nx0 = Math.min(a.x, b.x);
      const nx1 = Math.max(a.x, b.x);
      const ny0 = Math.min(a.y, b.y);
      const ny1 = Math.max(a.y, b.y);
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      const x0 = Math.floor(clamp(nx0 / rect.width) * plan.width);
      const x1 = Math.ceil(clamp(nx1 / rect.width) * plan.width);
      const y0 = Math.floor(clamp(ny0 / rect.height) * plan.height);
      const y1 = Math.ceil(clamp(ny1 / rect.height) * plan.height);
      if (x1 - x0 < 1 || y1 - y0 < 1) return null;
      return [
        Math.max(0, Math.min(plan.width - 1, x0)),
        Math.max(0, Math.min(plan.height - 1, y0)),
        Math.min(plan.width, Math.max(x0 + 1, x1)),
        Math.min(plan.height, Math.max(y0 + 1, y1)),
      ];
    },
    [plan.width, plan.height],
  );

  const rectFromPoints = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overview) return;
    const img = imageRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    dragStart.current = p;
    setDragging(true);
    setDragRect(rectFromPoints(p, p));
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStart.current) return;
    const img = imageRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setDragRect(rectFromPoints(dragStart.current, p));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStart.current) return;
    const img = imageRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const win = toPixelWindow(dragStart.current, p);
    dragStart.current = null;
    setDragging(false);
    setDragRect(null);
    if (!win) {
      setError('框选区域为空或过小，请重新拖框（至少覆盖 1 个像元）。');
      return;
    }
    setError(null);
    setWindowPx(win);
    const text = formatLngLat(win);
    if (text) setRangeText(text);
  };

  /** 手动输入经纬度 → 像元窗口 */
  const applyManualRange = () => {
    if (!bbox) {
      setError('该文件没有可用的地理范围，无法按经纬度裁剪。');
      return;
    }
    const [west, south, east, north] = bbox;
    const minLng = Number(rangeText.minLng);
    const minLat = Number(rangeText.minLat);
    const maxLng = Number(rangeText.maxLng);
    const maxLat = Number(rangeText.maxLat);
    if (![minLng, minLat, maxLng, maxLat].every((v) => Number.isFinite(v))) {
      setError('经纬度必须都是数字。');
      return;
    }
    if (minLng >= maxLng || minLat >= maxLat) {
      setError('范围无效：最小经纬度必须小于最大经纬度。');
      return;
    }
    if (maxLng <= west || minLng >= east || maxLat <= south || minLat >= north) {
      setError('输入范围与文件范围没有交集。');
      return;
    }
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // 经纬度输入通常只保留 6 位小数，回算到像元时可能在整像元边界附近产生 <0.01 px 的误差；
    // 先吸附到最近的整像元再 floor/ceil，避免“输入正好是第 8000 列却得到 7999 列”的偏移。
    const snap = (v: number) => {
      const r = Math.round(v);
      return Math.abs(v - r) < 0.05 ? r : v;
    };
    const x0 = Math.floor(snap(((clamp(minLng, west, east) - west) / (east - west)) * plan.width));
    const x1 = Math.ceil(snap(((clamp(maxLng, west, east) - west) / (east - west)) * plan.width));
    const y0 = Math.floor(snap(((north - clamp(maxLat, south, north)) / (north - south)) * plan.height));
    const y1 = Math.ceil(snap(((north - clamp(minLat, south, north)) / (north - south)) * plan.height));
    if (x1 - x0 < 1 || y1 - y0 < 1) {
      setError('输入范围过小，至少需要覆盖 1 个像元。');
      return;
    }
    const win: WindowPx = [
      Math.max(0, Math.min(plan.width - 1, x0)),
      Math.max(0, Math.min(plan.height - 1, y0)),
      Math.min(plan.width, Math.max(x0 + 1, x1)),
      Math.min(plan.height, Math.max(y0 + 1, y1)),
    ];
    setError(null);
    setWindowPx(win);
    const text = formatLngLat(win);
    if (text) setRangeText(text);
  };

  const handleConfirm = () => {
    if (!windowPx || !selected) {
      setError('请先在总览图上拖框选择区域，或输入经纬度范围。');
      return;
    }
    if (overSupported) {
      setError(
        `所选区域仍超出预算（需至少 ${selected.required}× 降采样，超过对话框上限 ${maxFactor}×）。` +
          `请缩小框选范围，或改用「整幅降采样导入」。`,
      );
      return;
    }
    setError(null);
    onConfirm(windowPx, effectiveFactor);
  };

  // 选中框在总览图上的显示位置
  const selectionBox = useMemo(() => {
    if (!windowPx) return null;
    const [x0, y0, x1, y1] = windowPx;
    return {
      left: `${(x0 / plan.width) * 100}%`,
      top: `${(y0 / plan.height) * 100}%`,
      width: `${((x1 - x0) / plan.width) * 100}%`,
      height: `${((y1 - y0) / plan.height) * 100}%`,
    };
  }, [windowPx, plan.width, plan.height]);

  return createPortal(
    <div
      className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="w-[760px] max-w-[94vw] max-h-[90vh] overflow-y-auto bg-surface border border-outline-variant rounded-xl shadow-dialog"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-outline-variant">
          <h3 className="text-sm font-semibold text-on-surface">大栅格导入：框选区域 / 降采样</h3>
          <p className="text-xs text-on-surface-variant mt-1 break-all">
            {file.name} · 源 {plan.width}×{plan.height} 像元（{(plan.pixels / 1e6).toFixed(1)} MP）
            {plan.samplesPerPixel > 1 ? ` · ${plan.samplesPerPixel} 波段` : ' · 单波段'}
            · 估算峰值 {formatBytes(plan.estimatedBytes)}
          </p>
          <p className="text-[10px] text-on-surface-variant mt-0.5">
            像元预算 {formatBytes(limits.maxEstimatedBytes)} · 显示网格最长边 {limits.maxDisplayEdge}
          </p>
        </div>

        <div className="px-4 py-3 space-y-3">
          <div className="text-xs text-on-surface-variant leading-relaxed">
            只导入框选窗口的<strong className="text-on-surface">原始像元</strong>；分析使用导入后的实际网格，
            不做“显示图代替原值”。区域仍超预算时，可在下方选择降采样倍率。
          </div>

          {/* 总览 / 拖框区 */}
          <div className="border border-outline-variant rounded-lg overflow-hidden">
            <div className="px-3 py-2 text-[11px] text-on-surface-variant border-b border-outline-variant flex items-center justify-between">
              <span>总览图（稀疏采样{overview ? `，${overview.elapsedMs} ms` : ''}）</span>
              {overview && (
                <span>
                  {overview.grid.width}×{overview.grid.height}，每像素约 {overview.sampleStep[0].toFixed(1)}×
                  {overview.sampleStep[1].toFixed(1)} 源像元
                </span>
              )}
            </div>
            <div className="relative bg-surface-container select-none">
              {loading && (
                <div className="h-[280px] flex items-center justify-center text-xs text-on-surface-variant">
                  正在生成总览（只读取抽样行，不整幅解码）…
                </div>
              )}
              {!loading && imageUrl && (
                <div
                  className="relative cursor-crosshair touch-none"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                >
                  <img
                    ref={imageRef}
                    src={imageUrl}
                    alt="栅格总览"
                    draggable={false}
                    className="block w-full h-auto"
                  />
                  {selectionBox && (
                    <div
                      className="absolute border-2 border-primary bg-primary/20 pointer-events-none"
                      style={selectionBox}
                    />
                  )}
                  {dragRect && (
                    <div
                      className="absolute border border-primary/80 bg-primary/10 pointer-events-none"
                      style={{
                        left: dragRect.left,
                        top: dragRect.top,
                        width: dragRect.width,
                        height: dragRect.height,
                      }}
                    />
                  )}
                </div>
              )}
              {!loading && !imageUrl && (
                <div className="px-3 py-6 text-xs text-amber-300">{overviewNote || '总览不可用，请手动输入经纬度范围。'}</div>
              )}
            </div>
          </div>

          {/* 手动输入范围 */}
          <div className="border border-outline-variant rounded-lg px-3 py-2 space-y-2">
            <div className="text-[11px] text-on-surface-variant">手动输入范围（拖框不可用时的保底方式）</div>
            <div className="grid grid-cols-2 gap-2">
              {([
                ['minLng', '最小经度 west'],
                ['minLat', '最小纬度 south'],
                ['maxLng', '最大经度 east'],
                ['maxLat', '最大纬度 north'],
              ] as const).map(([key, label]) => (
                <label key={key} className="text-[10px] text-on-surface-variant">
                  {label}
                  <input
                    value={rangeText[key]}
                    onChange={(e) => setRangeText((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="mt-0.5 w-full px-2 py-1 bg-surface-container-high rounded text-xs text-on-surface"
                    inputMode="decimal"
                  />
                </label>
              ))}
            </div>
            <button
              onClick={applyManualRange}
              className="px-3 py-1.5 rounded border border-outline-variant text-xs hover:bg-surface-container"
            >
              应用范围
            </button>
          </div>

          {/* 选择结果 */}
          {selected ? (
            <div className="text-xs text-on-surface-variant space-y-0.5">
              <div>
                选定区域：{selected.cols}×{selected.rows} 像元 · 原始估算 {formatBytes(selected.rawBytes)}
              </div>
              <div>
                按 {effectiveFactor}× 导入后：{outCols}×{outRows} 像元 · 约 {formatBytes(outBytes)}
                {overSupported && (
                  <span className="text-red-400"> · 仍超出预算，请缩小范围</span>
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs text-on-surface-variant">尚未选择有效区域。</div>
          )}

          {/* 降采样倍率 */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-on-surface-variant">区域降采样：</span>
            {plan.downsampleFactors.map((f) => (
              <button
                key={f}
                onClick={() => setFactor(f)}
                className={`px-2.5 py-1 rounded text-xs border ${
                  f === factor
                    ? 'border-primary bg-primary/10 text-on-surface'
                    : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'
                }`}
              >
                {f === 1 ? '1×（原始）' : `${f}×`}
              </button>
            ))}
            {selected && (
              <span className="text-[10px] text-on-surface-variant">
                该区域至少需要 {selected.required}×
              </span>
            )}
          </div>

          {error && <div className="text-xs text-red-400">{error}</div>}
        </div>

        <div className="px-4 py-2.5 border-t border-outline-variant flex items-center justify-between gap-2">
          <button
            onClick={onFullDownsample}
            className="px-3 py-1.5 rounded border border-outline-variant text-xs text-on-surface-variant hover:bg-surface-container"
          >
            不裁剪，整幅降采样导入…
          </button>
          <div className="flex gap-2">
            <button
              onClick={onCancel}
              className="px-3 py-1.5 rounded text-xs text-on-surface-variant hover:bg-surface-container"
            >
              取消导入
            </button>
            <button
              onClick={handleConfirm}
              disabled={!selected || overSupported}
              className="px-3 py-1.5 rounded bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              裁剪并导入
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
