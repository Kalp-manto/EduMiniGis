/**
 * 「跳转到坐标」弹窗
 *
 * 输入顺序固定为「纬度、经度」，支持十进制度与度分秒两种写法：
 *   30.2561 / 30 15 22 / 30°15′22″N / N30°15'22"
 * 跳转时保持当前缩放级别，仅移动地图中心。
 */
import React, { useMemo, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import { Z } from '../utils/zLayers';
import { formatDms, parseLatLng } from '../utils/coordinateFormat';

interface Props {
  /** 当前地图中心，用于占位提示 */
  center: [number, number];
  onJump: (lat: number, lng: number) => void;
  onClose: () => void;
}

export const JumpToCoordinateModal: React.FC<Props> = ({ center, onJump, onClose }) => {
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');

  const parsed = useMemo(() => parseLatLng(latText, lngText), [latText, lngText]);
  const hasInput = latText.trim() !== '' || lngText.trim() !== '';
  const valid = !!parsed;

  const submit = () => {
    if (!parsed) return;
    onJump(parsed.lat, parsed.lng);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-on-surface/55 p-4"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-sm overflow-hidden rounded-xl bg-surface shadow-dialog"
        data-guide-anchor="jump-coordinate-modal"
        data-ui-dialog="true"
      >
        <div
          className="jump-coordinate-header flex items-center justify-between border-b border-outline-variant px-4 py-2.5"
          data-ui-dialog-header="true"
        >
          <div className="flex items-center gap-1.5 text-sm font-semibold text-on-surface">
            <ThemedIcon name="target" emoji="🎯" size={14} />
            跳转到坐标
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-on-surface-variant hover:bg-surface-container"
            title="关闭"
          >
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-on-surface">纬度（-90 ~ 90）</label>
            <input
              autoFocus
              data-guide-anchor="jump-coordinate-lat"
              value={latText}
              onChange={(e) => setLatText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={`如 ${formatDms(center[0], 'lat')} 或 ${center[0].toFixed(4)}`}
              className="w-full rounded-md border border-outline-variant px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-on-surface">经度（-180 ~ 180）</label>
            <input
              data-guide-anchor="jump-coordinate-lng"
              value={lngText}
              onChange={(e) => setLngText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={`如 ${formatDms(center[1], 'lng')} 或 ${center[1].toFixed(4)}`}
              className="w-full rounded-md border border-outline-variant px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <div className="min-h-[20px] text-xs">
            {hasInput && valid && parsed ? (
              <span className="text-success">
                解析结果：{formatDms(parsed.lat, 'lat')}, {formatDms(parsed.lng, 'lng')}
              </span>
            ) : hasInput ? (
              <span className="text-error">坐标格式无效，请检查纬度/经度是否填写且数值在范围内</span>
            ) : (
              <span className="text-on-surface-variant">支持“30.2561”或“30°15′22″N”写法，纬度在前、经度在后</span>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-outline-variant px-3 py-1.5 text-xs text-on-surface-variant hover:bg-surface-container"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submit}
              data-guide-anchor="jump-coordinate-submit"
              disabled={!valid}
              className={`rounded-md px-3 py-1.5 text-xs ${
                valid ? 'bg-primary text-white hover:bg-primary/90' : 'cursor-not-allowed bg-surface-container-highest text-on-surface-variant'
              }`}
            >
              跳转
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
