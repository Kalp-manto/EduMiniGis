/**
 * 色带设置浮动面板
 *
 * 入口：地图管理器图层行的水平色带条上右键 / 触摸长按，或点「配色」按钮。
 * 能力：
 * - 连续栅格 / DEM：预设色带选择 + 自定义「位置% + 颜色」色标编辑 + 一键反向
 * - 类别栅格：逐类别颜色编辑 + 类别色板预设 + 恢复默认
 * - DEM 图层写入 demRenderOptions.colorScheme（与 DEM 分析面板双向一致）
 * - 普通栅格写入 rasterRenderOptions 并重渲染 rasterUrl（地图即时刷新）
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import FloatingPanel, { type PanelBounds } from './FloatingPanel';
import type { Layer, DEMColorScheme } from '../types';
import type { RasterColorStop } from '../types/raster';
import {
  CONTINUOUS_RAMPS,
  CATEGORY_PALETTES,
  DEM_SCHEME_TO_RAMP,
  getRamp,
  renderRasterUrl,
  stopsToCss,
} from '../utils/raster/colorRamps';
import { GLOBELAND30_CLASSES } from '../utils/raster/rasterCategory';

interface Props {
  layer: Layer;
  onUpdateLayer: (layerId: string, updates: Partial<Layer>) => void;
  onClose: () => void;
  zIndex?: number;
  onInteract?: () => void;
  onBoundsChange?: (b: PanelBounds) => void;
  onDragEnd?: (b: PanelBounds) => void;
}

const DEFAULT_STOPS: RasterColorStop[] = [
  { t: 0, color: '#1a237e' },
  { t: 0.5, color: '#43d17a' },
  { t: 1, color: '#e3351b' },
];

export default function RasterColorRampPanel({
  layer,
  onUpdateLayer,
  onClose,
  zIndex = 1700,
  onInteract,
  onBoundsChange,
  onDragEnd,
}: Props) {
  const isDem = layer.type === 'dem';
  const isCategorical = layer.type === 'raster' && layer.rasterKind === 'categorical';
  const opts = layer.rasterRenderOptions;

  // 当前色标（连续栅格自定义编辑用）
  const [stops, setStops] = useState<RasterColorStop[]>(() => {
    if (opts?.stops) return opts.stops;
    if (isDem) return getRamp(DEM_SCHEME_TO_RAMP[layer.demRenderOptions?.colorScheme ?? 'terrain']).stops;
    return getRamp(opts?.presetId).stops;
  });
  const [reverse, setReverse] = useState<boolean>(!!opts?.reverse);
  const [classColors, setClassColors] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    (layer.categories || []).forEach((c) => { initial[c.code] = opts?.classColors?.[c.code] ?? c.color; });
    return initial;
  });

  // 图层切换时重置本地状态
  useEffect(() => {
    setStops(opts?.stops ?? getRamp(isDem ? DEM_SCHEME_TO_RAMP[layer.demRenderOptions?.colorScheme ?? 'terrain'] : opts?.presetId).stops);
    setReverse(!!opts?.reverse);
    const cc: Record<number, string> = {};
    (layer.categories || []).forEach((c) => { cc[c.code] = opts?.classColors?.[c.code] ?? c.color; });
    setClassColors(cc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.id]);

  // 渲染节流：色标/颜色拖动时避免每次 input 事件都全栅格重绘
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<(() => void) | null>(null);
  const schedule = (fn: () => void) => {
    pendingRef.current = fn;
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const run = pendingRef.current;
      pendingRef.current = null;
      run?.();
    }, 140);
  };
  useEffect(() => () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
  }, []);

  /** 应用连续色带（仅普通栅格；DEM 由预设按钮直接写 colorScheme） */
  const applyContinuous = (nextStops: RasterColorStop[], nextReverse = reverse, presetId?: string) => {
    if (!layer.rasterData) return;
    const nextOpts = { kind: 'continuous' as const, presetId, stops: nextStops, reverse: nextReverse };
    schedule(() => {
      const url = renderRasterUrl(layer.rasterData!, undefined, nextOpts);
      onUpdateLayer(layer.id, { rasterRenderOptions: nextOpts, ...(url ? { rasterUrl: url } : {}) });
    });
  };

  /** 应用类别配色（保留反向状态，C7） */
  const applyCategorical = (next: Record<number, string>) => {
    const reversePrev = !!layer.rasterRenderOptions?.reverse;
    if (!layer.rasterData) {
      onUpdateLayer(layer.id, { rasterRenderOptions: { kind: 'categorical', classColors: next, reverse: reversePrev } });
      return;
    }
    const nextOpts = { kind: 'categorical' as const, classColors: next, reverse: reversePrev };
    schedule(() => {
      const url = renderRasterUrl(layer.rasterData!, layer.categories, nextOpts);
      onUpdateLayer(layer.id, { rasterRenderOptions: nextOpts, ...(url ? { rasterUrl: url } : {}) });
    });
  };

  // 编辑/删除统一基于排序后的色标，避免「排序后改错行」（C3）
  const orderedStops = useMemo(() => [...stops].sort((a, b) => a.t - b.t), [stops]);

  // DEM 只列出可写回 colorScheme 的预设；blues/heat 无对应 scheme，选了也不生效（C1）
  const presetRamps = useMemo(
    () =>
      isDem
        ? CONTINUOUS_RAMPS.filter((r) => Object.values(DEM_SCHEME_TO_RAMP).includes(r.id))
        : CONTINUOUS_RAMPS,
    [isDem],
  );

  // preselected ramp id（连续）
  const activeRampId = isDem
    ? DEM_SCHEME_TO_RAMP[layer.demRenderOptions?.colorScheme ?? 'terrain']
    : (opts?.presetId ?? null);

  const body = (
    <div className="p-3 space-y-3 text-xs">
      {/* 当前色带预览 */}
      <div>
        <div className="text-on-surface-variant mb-1">当前色带（{layer.name}）</div>
        <div
          data-testid="ramp-preview"
          style={{
            height: 14, borderRadius: 3,
            background: isCategorical
              ? `linear-gradient(90deg, ${(layer.categories || []).map((c, i, arr) => {
                  const col = classColors[c.code] ?? c.color;
                  return `${col} ${(i / arr.length * 100).toFixed(2)}% ${((i + 1) / arr.length * 100).toFixed(2)}%`;
                }).join(', ')})`
              : stopsToCss(stops, reverse),
            border: '1px solid var(--color-outline-variant)',
          }}
        />
      </div>

      {isCategorical ? (
        <>
          {/* 类别配色预设 */}
          <div>
            <div className="text-on-surface-variant mb-1">类别色板预设</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                className="flex items-center gap-1 p-1 rounded border border-outline-variant hover:bg-surface-container-high"
                onClick={() => {
                  const next: Record<number, string> = {};
                  // 恢复码表自带颜色，并立即重渲染地图（C2）
                  (layer.categories || []).forEach((c) => { next[c.code] = c.color; });
                  setClassColors(next);
                  applyCategorical(next);
                }}
                title="恢复为码表自带颜色（GlobeLand30 官方配色）"
              >
                <span className="w-10 h-2.5 rounded" style={{ background: 'linear-gradient(90deg,#ffd600,#2b8c40,#0050ff,#ff5a5a)' }} />
                <span>官方默认</span>
              </button>
              {CATEGORY_PALETTES.map((p) => (
                <button
                  key={p.id}
                  className="flex items-center gap-1 p-1 rounded border border-outline-variant hover:bg-surface-container-high"
                  onClick={() => {
                    const next: Record<number, string> = {};
                    (layer.categories || []).forEach((c, i) => {
                      next[c.code] = p.colors[i % p.colors.length]!;
                    });
                    setClassColors(next);
                    applyCategorical(next);
                  }}
                >
                  <span
                    className="w-10 h-2.5 rounded"
                    style={{ background: `linear-gradient(90deg, ${(layer.categories || []).map((_, i, arr) => `${p.colors[i % p.colors.length]} ${(i / Math.max(1, arr.length) * 100).toFixed(0)}%`).join(', ')})` }}
                  />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 逐类别颜色 */}
          <div>
            <div className="text-on-surface-variant mb-1">类别颜色（码值 · 地类 · 占比）</div>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {(layer.categories || []).map((c) => {
                const gl = GLOBELAND30_CLASSES.find((g) => g.code === c.code);
                return (
                  <label key={c.code} className="flex items-center gap-2" title={gl?.name || c.name}>
                    <input
                      type="color"
                      value={classColors[c.code] ?? c.color}
                      onChange={(e) => {
                        const next = { ...classColors, [c.code]: e.target.value };
                        setClassColors(next);
                        applyCategorical(next);
                      }}
                      className="w-6 h-5 p-0 border border-outline-variant rounded cursor-pointer"
                    />
                    <span className="w-8 text-right text-on-surface-variant">{c.code}</span>
                    <span className="flex-1 truncate">{gl?.name || c.name}</span>
                    <span className="text-on-surface-variant">
                      {c.ratio != null ? `${(c.ratio * 100).toFixed(2)}%` : ''}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <>
          {/* 预设色带 */}
          <div>
            <div className="text-on-surface-variant mb-1">预设色带</div>
            <div className="grid grid-cols-2 gap-1.5">
              {presetRamps.map((r) => (
                <button
                  key={r.id}
                  data-testid={`ramp-preset-${r.id}`}
                  className={`flex items-center gap-1 p-1 rounded border ${activeRampId === r.id ? 'border-primary bg-primary-container' : 'border-outline-variant hover:bg-surface-container-high'}`}
                  onClick={() => {
                    setStops(r.stops);
                    setReverse(false);
                    if (isDem) {
                      const scheme = (Object.keys(DEM_SCHEME_TO_RAMP) as DEMColorScheme[])
                        .find((k) => DEM_SCHEME_TO_RAMP[k] === r.id) ?? 'terrain';
                      onUpdateLayer(layer.id, {
                        demRenderOptions: {
                          ...(layer.demRenderOptions ?? { style: 'composite', colorScheme: 'terrain' }),
                          colorScheme: scheme,
                        },
                      });
                    } else {
                      applyContinuous(r.stops, false, r.id);
                    }
                  }}
                >
                  <span className="w-10 h-2.5 rounded" style={{ background: stopsToCss(r.stops) }} />
                  <span className="truncate">{r.name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 自定义色标 */}
          {!isDem && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-on-surface-variant">自定义色标（位置 % · 颜色）</span>
                <button
                  className="px-1.5 py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest"
                  onClick={() => {
                    const next = [...stops, { t: 0.5, color: '#ffffff' }].sort((a, b) => a.t - b.t);
                    setStops(next);
                    applyContinuous(next, reverse);
                  }}
                >
                  ＋ 添加
                </button>
              </div>
              <div className="space-y-1">
                {orderedStops
                  .map((s, idx) => (
                    <div key={idx} className="flex items-center gap-1">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(s.t * 100)}
                        onChange={(e) => {
                          const t = Number(e.target.value) / 100;
                          const next = orderedStops.map((x, i) => (i === idx ? { ...x, t } : x));
                          setStops(next);
                          applyContinuous(next, reverse);
                        }}
                        className="flex-1"
                      />
                      <span className="w-9 text-right text-on-surface-variant">{Math.round(s.t * 100)}%</span>
                      <input
                        type="color"
                        value={s.color}
                        onChange={(e) => {
                          const next = orderedStops.map((x, i) => (i === idx ? { ...x, color: e.target.value } : x));
                          setStops(next);
                          applyContinuous(next, reverse);
                        }}
                        className="w-6 h-5 p-0 border border-outline-variant rounded cursor-pointer"
                      />
                      <button
                        className="text-error hover:text-error/80 disabled:opacity-30"
                        disabled={stops.length <= 2}
                        onClick={() => {
                          const next = orderedStops.filter((_, i) => i !== idx);
                          setStops(next);
                          applyContinuous(next, reverse);
                        }}
                        title="删除该色标"
                      >
                        ×
                      </button>
                    </div>
                  ))}
              </div>
              <div className="flex items-center justify-between mt-1">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={reverse}
                    onChange={(e) => {
                      setReverse(e.target.checked);
                      applyContinuous(stops, e.target.checked);
                    }}
                  />
                  <span>反向</span>
                </label>
                <button
                  className="px-1.5 py-0.5 rounded bg-surface-container-high hover:bg-surface-container-highest"
                  onClick={() => {
                    const def = DEFAULT_STOPS;
                    setStops(def);
                    setReverse(false);
                    applyContinuous(def, false, 'heat');
                  }}
                >
                  恢复默认
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <div className="text-[10px] text-on-surface-variant pt-1 border-t border-outline-variant">
        {isDem
          ? 'DEM 图层：色带预设写入 demRenderOptions.colorScheme，与 DEM 分析面板双向同步'
          : '修改即时生效；色带配置保存在当前图层对象（内存）中'}
      </div>
    </div>
  );

  return (
    <FloatingPanel
      title={`色带设置 · ${layer.name}`}
      icon="🎨"
      initialPosition={{ x: 400, y: 120 }}
      initialSize={{ width: 320, height: 460 }}
      minWidth={300}
      minHeight={280}
      zIndex={zIndex}
      onClose={onClose}
      onInteract={onInteract}
      onBoundsChange={onBoundsChange}
      onDragEnd={onDragEnd}
      bodyClassName="bg-surface-container"
    >
      {body}
    </FloatingPanel>
  );
}
