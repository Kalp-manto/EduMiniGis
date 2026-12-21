/**
 * 栅格源坐标系选择对话框
 *
 * 触发场景：
 * - 文件缺少 CRS 定义、bbox 又不像经纬度（投影坐标）；
 * - 文件声明的坐标系系统不认识（未登记 EPSG / 只有 WKT 且解析失败）；
 * - 导入失败并提示坐标系问题时的“重试入口”。
 *
 * 手动指定后：
 * - 系统按该坐标系 warp 到 EPSG:4326；
 * - 图层标记为「位置未核对」，核对前不参与坡度、水文面积、分区面积等米制分析。
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Z } from '../utils/zLayers';
import { listCommonCrs } from '../utils/spatial/crsRegistry';

interface RasterSourceCrsDialogProps {
  fileName: string;
  /** 触发原因 / 失败说明 */
  reason: string;
  onConfirm: (code: string) => void;
  onCancel: () => void;
}

export function RasterSourceCrsDialog({
  fileName,
  reason,
  onConfirm,
  onCancel,
}: RasterSourceCrsDialogProps) {
  const [value, setValue] = useState('');
  const groups = listCommonCrs();
  const trimmed = value.trim();
  const ready = trimmed.length > 0;

  return createPortal(
    <div
      className="fixed inset-0 bg-on-surface/55 flex items-center justify-center"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="w-[520px] max-h-[86vh] overflow-y-auto bg-surface border border-outline-variant rounded-xl shadow-dialog"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-outline-variant">
          <h3 className="text-sm font-semibold text-on-surface">指定源坐标系</h3>
          <p className="text-xs text-on-surface-variant mt-1 break-all">{fileName}</p>
        </div>

        <div className="px-4 py-3 space-y-3">
          <p className="text-xs text-on-surface-variant leading-relaxed whitespace-pre-wrap">{reason}</p>

          <label className="block text-xs text-on-surface-variant">
            源坐标系（EPSG 号 / ESRI 号，可直接输入）
          </label>
          <input
            list="minigis-crs-codes"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="例如 EPSG:4547（CGCS2000 3°带 39带）或 EPSG:32650（UTM 50N）"
            className="w-full px-2.5 py-1.5 rounded border border-outline-variant bg-surface-container text-xs text-on-surface outline-none focus:border-primary"
            autoFocus
          />
          <datalist id="minigis-crs-codes">
            {groups.map((g) =>
              g.items.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              )),
            )}
          </datalist>

          <div className="text-[10px] leading-relaxed text-on-surface-variant bg-surface-container rounded px-2 py-1.5">
            常见选择：WGS84 经纬度 EPSG:4326；CGCS2000 经纬度 EPSG:4490；
            CGCS2000 3°带 4534–4554（带号前缀）或 4513–4533（中央经线）；
            Xian80 3°/6°带 2327–2390；WGS84 UTM 32601–32660。
          </div>

          <p className="text-[10px] leading-relaxed text-amber-500">
            手动指定后，导入时自动转换到 EPSG:4326，但位置未经核对：
            在核对位置前，坡度/坡向、水文面积、分区面积等依赖真实空间尺度的分析会被拒绝，
            避免“把米当度”算错。核对无误后可在图层上确认坐标系。
          </p>
        </div>

        <div className="px-4 py-2.5 border-t border-outline-variant flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded text-xs text-on-surface-variant hover:bg-surface-container"
          >
            取消导入
          </button>
          <button
            onClick={() => ready && onConfirm(trimmed)}
            disabled={!ready}
            className={`px-3 py-1.5 rounded text-xs font-medium ${
              ready
                ? 'bg-primary text-on-primary hover:opacity-90'
                : 'bg-surface-container text-on-surface-variant opacity-60 cursor-not-allowed'
            }`}
          >
            按此坐标系导入
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
