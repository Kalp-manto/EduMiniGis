/**
 * 大栅格导入降采样选择对话框（整幅导入路径）
 *
 * 导入前给出预计内存与不同降采样倍率的结果尺寸，让用户显式选择降级路径，
 * 避免"导入后卡死/OOM"或"长时间白屏"。低于像元/显示预算要求的倍率会被禁用，
 * 保证用户选到的倍率一定在可导入范围内。取消时整批导入跳过该文件。
 */
import { createPortal } from 'react-dom';
import { Z } from '../utils/zLayers';
import { formatBytes, type RasterImportPlan } from '../utils/raster/rasterProbe';

interface RasterImportDialogProps {
  plan: RasterImportPlan;
  fileName: string;
  kind: 'dem' | 'raster';
  onConfirm: (factor: number) => void;
  onCancel: () => void;
}

export function RasterImportDialog({ plan, fileName, kind, onConfirm, onCancel }: RasterImportDialogProps) {
  const rows = plan.downsampleFactors.map((f) => {
    const w = Math.max(1, Math.floor(plan.width / f));
    const h = Math.max(1, Math.floor(plan.height / f));
    const bytes = plan.estimatedBytes / (f * f);
    return {
      factor: f,
      width: w,
      height: h,
      bytes,
      allowed: f >= plan.requiredFactor,
    };
  });

  return createPortal(
    <div
      className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="w-[480px] max-h-[86vh] overflow-y-auto bg-surface border border-outline-variant rounded-xl shadow-dialog"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-outline-variant">
          <h3 className="text-sm font-semibold text-on-surface">大栅格导入选项（整幅）</h3>
          <p className="text-xs text-on-surface-variant mt-1 break-all">
            {fileName} · {plan.width}×{plan.height} 像元（{(plan.pixels / 1e6).toFixed(1)} MP）
            {plan.samplesPerPixel > 1 ? ` · ${plan.samplesPerPixel} 波段` : ' · 单波段'}
          </p>
        </div>

        <div className="px-4 py-3 space-y-3">
          <div className="text-xs text-on-surface-variant">
            原始分辨率峰值内存约 <span className="font-semibold text-on-surface">{formatBytes(plan.estimatedBytes)}</span>
            ，需至少 <span className="font-semibold text-on-surface">{plan.requiredFactor}×</span> 降采样
            才能进入预算（像元 {formatBytes(plan.estimatedBytes / (plan.requiredFactor * plan.requiredFactor))}）。
            低于该倍率的选项已禁用：
          </div>

          <div className="space-y-1.5">
            {rows.map((r) => (
              <button
                key={r.factor}
                onClick={() => r.allowed && onConfirm(r.factor)}
                disabled={!r.allowed}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-colors ${
                  r.factor === plan.requiredFactor
                    ? 'border-primary bg-primary/10'
                    : 'border-outline-variant hover:bg-surface-container'
                } ${!r.allowed ? 'opacity-45 cursor-not-allowed' : ''}`}
              >
                <span className="flex flex-col">
                  <span className="text-xs font-medium text-on-surface">
                    {r.factor === 1 ? '原始分辨率（1×）' : `降采样 ${r.factor}×`}
                    {r.factor === plan.requiredFactor && (
                      <span className="ml-1.5 text-[10px] text-primary">推荐</span>
                    )}
                    {!r.allowed && (
                      <span className="ml-1.5 text-[10px] text-red-400">超出预算</span>
                    )}
                  </span>
                  <span className="text-[10px] text-on-surface-variant mt-0.5">
                    {r.width}×{r.height} 像元 · 约 {formatBytes(r.bytes)}
                  </span>
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  {r.allowed ? '选择' : '禁用'}
                </span>
              </button>
            ))}
          </div>

          <p className="text-[10px] leading-relaxed text-on-surface-variant">
            {kind === 'dem'
              ? 'DEM 降采样后高程为邻域均值，坡度/坡向/剖面等分析基于降采样网格。'
              : '降采样不改变取值范围；分区统计与导出基于降采样网格结果。'}
            如需尽量保留原始像元，请返回并改用「框选区域」只导入感兴趣范围。
          </p>

          <div className="text-[10px] leading-relaxed text-on-surface-variant bg-surface-container rounded px-2 py-1.5 whitespace-pre-wrap">
            {'也可先离线处理：\n' + plan.gdalHint}
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-outline-variant flex justify-end">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded text-xs text-on-surface-variant hover:bg-surface-container"
          >
            取消导入
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
