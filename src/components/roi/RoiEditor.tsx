import type { Layer, RoiSpec } from '../../types';
import { describeRoi, normalizeRotation } from '../../utils/roi';

interface RoiEditorProps {
  layer: Layer;
  onChange: (patch: Partial<RoiSpec>) => void;
}

/**
 * ROI 参数面板：参数是真源，修改后由 store 重算派生面。
 * 地图侧只提供中心拖拽，尺寸/旋转全部在这里编辑。
 */
export default function RoiEditor({ layer, onChange }: RoiEditorProps) {
  const spec = layer.roi;
  if (!spec) return null;

  const areaKm2 = (layer.features?.[0]?.properties as Record<string, unknown> | undefined)?.areaKm2 as
    | number
    | undefined;

  const numRow = (
    label: string,
    value: number,
    onCommit: (v: number) => void,
    opts: { min?: number; step?: number; suffix?: string } = {},
  ) => (
    <label className="flex items-center gap-1 text-[11px] text-on-surface-variant">
      <span className="w-14 shrink-0">{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        min={opts.min}
        step={opts.step ?? 1}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) onCommit(v);
        }}
        onClick={(e) => e.stopPropagation()}
        className="w-full min-w-0 px-1 py-0.5 bg-surface-container border border-outline-variant rounded text-xs text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
      />
      {opts.suffix && <span className="shrink-0">{opts.suffix}</span>}
    </label>
  );

  return (
    <div className="space-y-1 rounded bg-surface-container/60 p-1.5" data-testid={`roi-editor-${layer.id}`}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-on-surface">ROI 参数</span>
        <span className="text-[10px] text-on-surface-variant">
          {areaKm2 !== undefined ? `${areaKm2.toFixed(4)} km²` : describeRoi(spec)}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange({ kind: 'rect', width: spec.width ?? 1000, height: spec.height ?? 1000, rotation: spec.rotation ?? 0 });
          }}
          className={`px-1.5 py-0.5 rounded text-[10px] ${
            spec.kind === 'rect' ? 'bg-primary text-primary-foreground' : 'bg-surface-container-high text-on-surface-variant'
          }`}
        >
          矩形
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange({ kind: 'circle', radius: spec.radius ?? 500 });
          }}
          className={`px-1.5 py-0.5 rounded text-[10px] ${
            spec.kind === 'circle' ? 'bg-primary text-primary-foreground' : 'bg-surface-container-high text-on-surface-variant'
          }`}
        >
          圆形
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1">
        {numRow('中心经度', spec.center[0], (v) => onChange({ center: [v, spec.center[1]] }), {
          step: 0.0001,
          suffix: '°',
        })}
        {numRow('中心纬度', spec.center[1], (v) => onChange({ center: [spec.center[0], v] }), {
          step: 0.0001,
          suffix: '°',
        })}
      </div>

      {spec.kind === 'rect' ? (
        <>
          <div className="grid grid-cols-2 gap-1">
            {numRow('宽度', spec.width ?? 0, (v) => onChange({ width: v }), { min: 1, suffix: 'm' })}
            {numRow('高度', spec.height ?? 0, (v) => onChange({ height: v }), { min: 1, suffix: 'm' })}
          </div>
          {numRow('旋转角', normalizeRotation(spec.rotation), (v) => onChange({ rotation: v }), {
            step: 1,
            suffix: '°',
          })}
        </>
      ) : (
        <>
          {numRow('半径', spec.radius ?? 0, (v) => onChange({ radius: v }), { min: 1, suffix: 'm' })}
          <p className="text-[10px] text-on-surface-variant">圆形按 64 边形近似，面积偏差约 -0.16%</p>
        </>
      )}
    </div>
  );
}
