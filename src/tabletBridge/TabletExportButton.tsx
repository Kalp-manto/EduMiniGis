/**
 * 「导出到平板」按钮
 *
 * 仅在宿主页完成握手（status='connected'）后渲染；独立运行时按钮不存在。
 * 评价导出：无 AI 评语时先询问「生成评语后导出 / 仅导出评分」；
 * 地图导出：由调用方注入截图构建函数（布局视图），导出动作不计入情景评分行为。
 * 宿主 3 秒未确认时自动下载 JSON / JPEG 兜底，保证数据不丢。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import { downloadDataUrl, downloadJson, tabletBridge } from './bridge';
import { useTabletBridge } from './useTabletBridge';
import { buildEvaluationPayload, ensureAiComment, fileStamp } from './payload';
import type { BridgeCapability } from './protocol';

/** 导出内容由调用方构建（地图需要截图，评价由组件内部构建） */
export interface TabletExportBundle {
  payload: unknown;
  filename: string;
  /** 存在时表示兜底下载图片，否则下载 JSON */
  imageDataUrl?: string;
}

interface TabletExportButtonProps {
  kind: BridgeCapability;
  label?: string;
  className?: string;
  /** 外层容器样式（默认行内弹性；放入块级面板时可传 justify-end 等） */
  containerClassName?: string;
  /** 地图导出必填：返回 null 表示当前无法导出（例如纸张未就绪） */
  buildPayload?: () => Promise<TabletExportBundle | null>;
}

type NoteTone = 'ok' | 'warn' | 'err';

const NOTE_DURATION_MS = 4000;
const BUTTON_CLASS =
  'px-3 py-1.5 rounded bg-primary-container text-primary text-sm font-medium hover:bg-primary/10 transition-colors disabled:opacity-60 disabled:cursor-not-allowed';

const TONE_CLASS: Record<NoteTone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  err: 'text-error',
};

export function TabletExportButton({ kind, label, className, containerClassName, buildPayload }: TabletExportButtonProps) {
  const bridgeState = useTabletBridge();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: NoteTone } | null>(null);
  const [askAi, setAskAi] = useState(false);
  const noteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
    };
  }, []);

  const showNote = useCallback((text: string, tone: NoteTone) => {
    if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
    setNote({ text, tone });
    noteTimerRef.current = window.setTimeout(() => {
      setNote(null);
      noteTimerRef.current = null;
    }, NOTE_DURATION_MS);
  }, []);

  const sendBundle = useCallback(
    async (bundle: TabletExportBundle) => {
      const result = await tabletBridge.send(kind, bundle.payload);
      if (result.acked) {
        showNote('已发送到平板', 'ok');
        return;
      }
      if (bundle.imageDataUrl) downloadDataUrl(bundle.imageDataUrl, bundle.filename);
      else downloadJson(bundle.payload, bundle.filename);
      showNote('平板未响应，已下载备份文件', 'warn');
    },
    [kind, showNote],
  );

  const exportEvaluation = useCallback(
    async (withAi: boolean) => {
      setAskAi(false);
      setBusy(true);
      try {
        let payload = buildEvaluationPayload();
        if (!payload.record) {
          showNote('暂无可导出的情景评分', 'warn');
          return;
        }
        if (withAi && !payload.record.aiComment) {
          const updated = await ensureAiComment(payload.record);
          payload = { ...buildEvaluationPayload(), record: updated };
        }
        await sendBundle({
          payload,
          filename: `GIS情景评价-${payload.cropName}-${fileStamp()}.json`,
        });
      } catch (error) {
        console.warn('[tabletBridge] 评价导出失败:', error);
        showNote('导出失败，请稍后重试', 'err');
      } finally {
        setBusy(false);
      }
    },
    [sendBundle, showNote],
  );

  const handleClick = useCallback(async () => {
    if (busy) return;
    if (kind === 'evaluation') {
      const payload = buildEvaluationPayload();
      if (!payload.record) {
        showNote('暂无可导出的情景评分', 'warn');
        return;
      }
      if (!payload.record.aiComment) {
        setAskAi(true);
        return;
      }
      await exportEvaluation(false);
      return;
    }

    if (!buildPayload) return;
    setBusy(true);
    try {
      const bundle = await buildPayload();
      if (!bundle) {
        showNote('布局尚未就绪，无法导出', 'warn');
        return;
      }
      await sendBundle(bundle);
    } catch (error) {
      console.warn('[tabletBridge] 地图导出失败:', error);
      showNote('导出失败（底图可能存在跨域限制）', 'err');
    } finally {
      setBusy(false);
    }
  }, [busy, kind, buildPayload, exportEvaluation, sendBundle, showNote]);

  // 未握手成功（含独立运行）时不渲染任何内容
  if (bridgeState.status !== 'connected') return null;

  const buttonLabel = label ?? (kind === 'map' ? '导出布局到平板' : '导出到平板');

  return (
    <span className={containerClassName ?? 'relative inline-flex items-center gap-2'}>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={busy}
        className={className ?? BUTTON_CLASS}
        title={kind === 'map' ? '将当前布局视图导出到虚拟实验平板' : '将情景评分与指标导出到虚拟实验平板'}
      >
        <ThemedIcon name="upload" emoji="📤" size={13} className="inline-block align-[-2px] mr-1" />
        {busy ? '导出中…' : buttonLabel}
      </button>

      {note && <span className={`text-xs ${TONE_CLASS[note.tone]}`}>{note.text}</span>}

      {askAi && (
        <span className="absolute right-0 top-full z-[10050] mt-1 block w-60 rounded-lg border border-outline-variant bg-surface p-3 text-xs text-on-surface shadow-dialog">
          <span className="mb-2 block">本次评分尚未生成 AI 评语，请选择导出方式：</span>
          <span className="flex gap-2">
            <button
              type="button"
              className="flex-1 px-2 py-1.5 rounded bg-primary text-primary-foreground"
              onClick={() => void exportEvaluation(true)}
            >
              生成评语后导出
            </button>
            <button
              type="button"
              className="flex-1 px-2 py-1.5 rounded bg-surface-container-high text-on-surface"
              onClick={() => void exportEvaluation(false)}
            >
              仅导出评分
            </button>
          </span>
          <button type="button" className="mt-2 block w-full text-on-surface-variant" onClick={() => setAskAi(false)}>
            取消
          </button>
        </span>
      )}
    </span>
  );
}
