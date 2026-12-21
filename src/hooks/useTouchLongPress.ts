/**
 * 触摸长按 → 等价右键操作
 *
 * 只处理 pointerType=touch 的主指针；鼠标右键仍由各组件的 onContextMenu 处理。
 * - 按住约 560ms 触发，给正常滚动/点按留出取消空间；
 * - 移动超过容差、出现第二指、pointercancel 或松手前未达时长则取消；
 * - 触发后拦截紧随其后的 click，避免菜单打开同时选中图层/切换开关；
 * - 按钮、输入框、链接等交互控件不启动容器长按，避免与它们自己的点击冲突。
 */
import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export const TOUCH_LONG_PRESS_MS = 560;
export const TOUCH_LONG_PRESS_MOVE_TOLERANCE = 10;

/** 识别由触摸长按派生的 contextmenu，避免与应用自定义菜单重复弹出。 */
export function isTouchGeneratedContextMenu(event: MouseEvent): boolean {
  return !!event.sourceCapabilities?.firesTouchEvents;
}

interface LongPressPoint {
  pointerId: number;
  x: number;
  y: number;
  timer: number;
  fired: boolean;
}

interface Options {
  onLongPress: (point: { x: number; y: number; pointerId: number }) => void;
  disabled?: boolean;
  delay?: number;
  moveTolerance?: number;
  /** 容器内这些选择器上的触摸不启动长按；默认排除常见交互控件 */
  ignoreSelector?: string;
}

const DEFAULT_IGNORE = 'button, input, label, select, textarea, a, summary, [data-no-touch-long-press]';

export function useTouchLongPress<T extends HTMLElement = HTMLElement>({
  onLongPress,
  disabled = false,
  delay = TOUCH_LONG_PRESS_MS,
  moveTolerance = TOUCH_LONG_PRESS_MOVE_TOLERANCE,
  ignoreSelector = DEFAULT_IGNORE,
}: Options) {
  const holdRef = useRef<LongPressPoint | null>(null);
  const suppressClickRef = useRef(false);
  const suppressResetTimer = useRef<number | null>(null);
  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;

  const clearTimer = useCallback(() => {
    const hold = holdRef.current;
    if (hold) window.clearTimeout(hold.timer);
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    holdRef.current = null;
  }, [clearTimer]);

  const suppressNextClick = useCallback(() => {
    suppressClickRef.current = true;
    if (suppressResetTimer.current !== null) window.clearTimeout(suppressResetTimer.current);
    // 某些浏览器长按后不派发 click；稍后复位，避免残留状态。
    // 下一次新的 pointerdown 会提前解除，因此用户随后主动点击菜单项不会被吞掉。
    suppressResetTimer.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressResetTimer.current = null;
    }, 900);
  }, []);

  useEffect(() => {
    const onWindowBlur = () => cancel();
    // 菜单通过 Portal 渲染到 body，容器上的 onClickCapture 无法覆盖它。
    // 在 document 捕获阶段只吞掉“本次长按松手所收尾”的那一个 click。
    const onDocumentClickCapture = (event: MouseEvent) => {
      // detail=0 通常来自键盘 Enter/Space 或辅助技术，不应被触摸收尾抑制。
      if (!suppressClickRef.current || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClickRef.current = false;
      if (suppressResetTimer.current !== null) {
        window.clearTimeout(suppressResetTimer.current);
        suppressResetTimer.current = null;
      }
    };
    // 新按下的手指/鼠标属于下一次主动操作，应允许其随后的 click。
    const onDocumentPointerDown = () => {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      if (suppressResetTimer.current !== null) {
        window.clearTimeout(suppressResetTimer.current);
        suppressResetTimer.current = null;
      }
    };
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('click', onDocumentClickCapture, true);
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    return () => {
      cancel();
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('click', onDocumentClickCapture, true);
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      if (suppressResetTimer.current !== null) window.clearTimeout(suppressResetTimer.current);
    };
  }, [cancel]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<T>) => {
      if (disabled || event.pointerType !== 'touch') return;
      // 第二指（非主指针）加入时立即取消第一指长按，把多指手势留给缩放/滚动。
      if (!event.isPrimary) {
        cancel();
        return;
      }
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(ignoreSelector)) return;

      // 第二指加入时取消第一指长按（多指缩放/滚动优先）。
      if (holdRef.current) cancel();
      const { clientX, clientY, pointerId } = event;
      const timer = window.setTimeout(() => {
        const hold = holdRef.current;
        if (!hold || hold.pointerId !== pointerId) return;
        hold.fired = true;
        // 长按触发时给一次轻微触感（支持的设备）；不依赖它完成功能。
        try {
          navigator.vibrate?.(12);
        } catch {
          /* ignore */
        }
        callbackRef.current({ x: clientX, y: clientY, pointerId });
      }, delay);
      holdRef.current = { pointerId, x: clientX, y: clientY, timer, fired: false };
    },
    [cancel, delay, disabled, ignoreSelector],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      const hold = holdRef.current;
      if (!hold || hold.pointerId !== event.pointerId) return;
      if (
        Math.abs(event.clientX - hold.x) > moveTolerance ||
        Math.abs(event.clientY - hold.y) > moveTolerance
      ) {
        cancel();
      }
    },
    [cancel, moveTolerance],
  );

  const finishPointer = useCallback(
    (event: ReactPointerEvent<T>) => {
      const hold = holdRef.current;
      if (!hold || hold.pointerId !== event.pointerId) return;
      if (hold.fired) suppressNextClick();
      cancel();
    },
    [cancel, suppressNextClick],
  );

  const onPointerCancel = useCallback(() => cancel(), [cancel]);

  const onClickCapture = useCallback(
    (event: React.MouseEvent<T>) => {
      if (!suppressClickRef.current || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClickRef.current = false;
      if (suppressResetTimer.current !== null) {
        window.clearTimeout(suppressResetTimer.current);
        suppressResetTimer.current = null;
      }
    },
    [],
  );

  const onContextMenu = useCallback((event: React.MouseEvent<T>) => {
    // 触屏长按的系统右键菜单不应覆盖应用自己的操作菜单；鼠标右键不在这里拦截。
    if (event.nativeEvent instanceof MouseEvent && event.nativeEvent.sourceCapabilities?.firesTouchEvents) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: finishPointer,
    onPointerCancel,
    onClickCapture,
    onContextMenu,
    /** 供组合组件在长按触发后额外抑制自身 click */
    didLongPress: () => suppressClickRef.current,
  };
}

declare global {
  interface MouseEvent {
    sourceCapabilities?: { firesTouchEvents?: boolean } | null;
  }
}
