import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * useDraggable - 通用指针拖拽 Hook（基于 Pointer Events + setPointerCapture，鼠标/触屏一套逻辑）
 *
 * 用于让任意浮层（面板/胶囊）整体可拖动：
 * - 返回 `x/y` 位置与一组绑到容器上的 pointer 事件处理器
 * - 触发拖拽的起点为编辑器容器本身；但命中可交互元素
 *   （button/input/textarea/select/a 或标记 `data-no-drag` 的子树）时跳过，
 *   避免拖拽吞掉点击/输入
 * - 位置按视口 clamp，保证浮层至少部分可见
 */

interface UseDraggableOptions {
  /** 初始位置（非受控），默认视口左上角附近 */
  initialX?: number;
  initialY?: number;
  /** 浮层宽高，用于位移 clamp（靠近边缘时限制留一部分在屏内） */
  width?: number;
  height?: number;
  /** 是否限制只能在视口内（默认 true） */
  clampToViewport?: boolean;
  /**
   * 自由纵向拖拽：为 true 时允许面板被拖出屏幕底部（不设纵向最大 clamp）。
   * 需配合 onDragOffBottom 使用 —— 拖到屏幕下方一定距离后，由父组件决定隐藏。
   */
  freeBottom?: boolean;
  /** 纵向被拖出屏幕下方的阈值 px（相对视口底部）。当 freeBottom 且 y 超过该阈值时触发一次 */
  offBottomThreshold?: number;
  /** 被拖出屏幕下方时触发（通常用于隐藏面板） */
  onDragOffBottom?: () => void;
}

export function useDraggable(options: UseDraggableOptions = {}) {
  const {
    width = 0,
    height = 0,
    clampToViewport = true,
    freeBottom = false,
    offBottomThreshold = 140,
    onDragOffBottom,
  } = options;

  // 初始位置：未提供时用视口中心偏上（先渲染，随后端布局再 clamp）
  const [pos, setPos] = useState(() => {
    if (typeof window === 'undefined') return { x: options.initialX ?? 0, y: options.initialY ?? 0 };
    const ix = options.initialX ?? window.innerWidth - 90;
    const iy = options.initialY ?? window.innerHeight - 260;
    return { x: ix, y: iy };
  });

  const draggingRef = useRef(false);
  const offsetRef = useRef({ dx: 0, dy: 0 });
  const posRef = useRef(pos);
  /** 本次指针会话是否发生了实际位移（供区分「点击」与「拖拽」，如胶囊） */
  const movedRef = useRef(false);
  const offBottomFiredRef = useRef(false);
  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  const onDragOffBottomRef = useRef(onDragOffBottom);
  useEffect(() => {
    onDragOffBottomRef.current = onDragOffBottom;
  });

  const clamp = useCallback(
    (x: number, y: number): { x: number; y: number } => {
      if (!clampToViewport || typeof window === 'undefined') return { x, y };
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // 允许部分拖出（至少保留 60px 在屏内），贴合"可从边缘拉出"
      const maxX = vw - Math.min(width, 60);
      // 自由纵向：不设底部上限（可被拖出屏幕下方触发消失）
      const maxY = freeBottom ? Number.POSITIVE_INFINITY : vh - Math.min(height, 40);
      return {
        x: Math.min(Math.max(x, 8 - Math.max(0, width - 200)), maxX),
        y: Math.min(Math.max(y, 8), maxY),
      };
    },
    [width, height, clampToViewport, freeBottom]
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      // 命中可交互元素或其子树 → 不触发拖拽（保留点击/输入）
      const t = e.target as HTMLElement;
      if (t.closest('button, input, textarea, select, a, [data-no-drag]')) return;
      if (e.button !== undefined && e.button !== 0) return; // 仅主键

      draggingRef.current = true;
      movedRef.current = false;
      offBottomFiredRef.current = false;
      offsetRef.current = { dx: e.clientX - posRef.current.x, dy: e.clientY - posRef.current.y };
      const el = e.currentTarget;
      el.setPointerCapture?.(e.pointerId);
    },
    []
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!draggingRef.current) return;
      const nx = e.clientX - offsetRef.current.dx;
      const ny = e.clientY - offsetRef.current.dy;
      if (Math.abs(nx - posRef.current.x) > 4 || Math.abs(ny - posRef.current.y) > 4) {
        movedRef.current = true;
      }
      const c = clamp(nx, ny);
      posRef.current = c;
      setPos(c);
      // 自由纵向：拖出屏幕下方 → 触发隐藏（一次）
      if (freeBottom && typeof window !== 'undefined' && !offBottomFiredRef.current) {
        if (ny > window.innerHeight - offBottomThreshold) {
          offBottomFiredRef.current = true;
          onDragOffBottomRef.current?.();
        }
      }
    },
    [clamp, freeBottom, offBottomThreshold]
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const el = e.currentTarget;
      if (el.hasPointerCapture?.(e.pointerId)) {
        el.releasePointerCapture(e.pointerId);
      }
    },
    []
  );

  // 拖拽被系统中断（如来电、手势、浏览器吞掉指针）时重置状态，避免"幽灵拖拽"
  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      draggingRef.current = false;
      const el = e.currentTarget;
      if (el.hasPointerCapture?.(e.pointerId)) {
        el.releasePointerCapture(e.pointerId);
      }
    },
    []
  );

  return {
    x: pos.x,
    y: pos.y,
    movedRef,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}