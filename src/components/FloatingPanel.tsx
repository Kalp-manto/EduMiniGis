import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { probeCount } from '../utils/perfProbe';
import { ThemedIcon } from '../ui/FlatIcon';
import { useUiTheme } from '../ui/uiTheme';

/** 触屏可拖拽区域禁用浏览器手势（滚动/缩放），保证 pointer 捕获不被打断；桌面指针行为不受影响 */
const DRAG_STYLE: React.CSSProperties = { touchAction: 'none' };

/**
 * FloatingPanel - 通用可拖动 / 可缩放 / 可最小化悬浮面板（非阻塞）
 *
 * - 容器 fixed inset-0 + pointer-events-none，面板本体 pointer-events-auto，
 *   不阻挡地图交互（同 TaskModal 模式）
 * - 拖动：按住头部拖拽；缩放：右下角手柄；最小化：折叠为标题条
 * - 边缘吸附：拖拽释放时若靠近视口边缘（阈值由 snapDistance 控制，默认 12px），自动吸附贴边
 *   · 吸附到左/右边缘 → 水平贴边 + 垂直拉满贴合上下边缘（形成停靠栏）
 *   · 吸附到上/下边缘 → 垂直贴边（不横向拉满）
 * - 面板间吸附：传入 snapTargets（其它面板 bounds），释放时若本面板边缘与某面板边缘接近，
 *   自动对齐到该边缘（优先级低于视口边缘吸附）
 * - 最小化面板拖动到吸附区：仅吸附对齐，不自动展开、不拉满高度
 * - 停靠避让底部状态栏：底部吸附 / 拉满时预留状态栏实际高度，不遮挡状态栏
 * - 锁定（locked）：锁定后不可拖拽 / 缩放（位置固定），仍可最小化 / 关闭；父级一般同时置顶
 * - 置顶：交互（拖拽 / 缩放 / 最小化 / 置顶按钮）触发 onInteract()，父级提升 zIndex；
 *   pinned 置顶态在标题栏以图钉高亮展示
 * - 多标签（tabs）：传入 tabs + activeTabId 时，标题栏下方渲染标签栏
 * - zIndex 可配，通过 onInteract 由父级统一管理层级
 * - onBoundsChange 持续上报位置/尺寸；onDragEnd 在拖拽/缩放结束时上报（供合并检测）
 */

export interface FloatingPanelTab {
  id: string;
  label: string;
  icon?: string;
  /** 是否允许长按删除（默认允许；首页等常驻标签传 false） */
  closable?: boolean;
}

export interface PanelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingPanelProps {
  title: string;
  icon?: string;
  initialPosition?: { x: number; y: number };
  initialSize?: { width: number; height: number };
  /** 初始即停靠：left/right 贴边并垂直铺满（菜单栏底边 ~ 状态栏顶边） */
  initialDock?: 'left' | 'right';
  minWidth?: number;
  minHeight?: number;
  zIndex?: number;
  onClose?: () => void;
  /** 可选：为关闭按钮附加按键指引锚点，不影响窗口行为 */
  closeGuideAnchor?: string;
  headerExtra?: ReactNode;
  /** 内容区背景类名，默认 `bg-surface-container`。深色主题面板可传 `bg-transparent` */
  bodyClassName?: string;
  /** 多标签（合并弹窗）。仅当 tabs.length > 1 时渲染标签栏 */
  tabs?: FloatingPanelTab[];
  activeTabId?: string;
  onActiveTabChange?: (id: string) => void;
  /** 长按标签后点「删除」回调；未提供时标签不支持长按删除 */
  onTabDelete?: (id: string) => void;
  /** 位置/尺寸持续变化（含初始挂载）时上报 */
  onBoundsChange?: (bounds: PanelBounds) => void;
  /** 拖拽或缩放结束时上报最终 bounds（用于面板合并检测） */
  onDragEnd?: (bounds: PanelBounds) => void;
  /** 缩放结束单独上报（与拖拽区分；父级可用它做「不触发合并」的尺寸落位） */
  onResizeEnd?: (bounds: PanelBounds) => void;
  /** 锁定：位置固定不可拖拽/缩放（父级通常同时将其置顶） */
  locked?: boolean;
  /** 用户点击锁定/解锁按钮 */
  onLockChange?: (locked: boolean) => void;
  /** 当前是否为「置顶」态（标题栏图钉高亮） */
  pinned?: boolean;
  /** 用户点击置顶按钮 */
  onPinToggle?: (pinned: boolean) => void;
  /** 任意交互（拖拽/缩放/最小化/置顶/点击标题栏）触发，用于父级晋升层级 */
  onInteract?: () => void;
  /** 其它面板的 bounds，用于面板间吸附对齐 */
  snapTargets?: PanelBounds[];
  /** 吸附距离阈值（px），默认 12 */
  snapDistance?: number;
  /** 顶部固定菜单栏高度（px）。吸附顶部/拖拽最上缘时只能对齐到其底边，不覆盖菜单栏 */
  topBarOffset?: number;
  /** 教学引导锚点 id（只写 data-guide-anchor，不改变面板行为） */
  anchorId?: string;
  children: ReactNode;
  footer?: ReactNode;
}

interface PanelState {
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
}

type SnapEdge = 'left' | 'right' | 'top' | 'bottom' | null;

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);
const DEF_SNAP_THRESHOLD = 12;
const MINIMIZED_HEIGHT = 44; // 标题栏高度 h-11
/** 标签长按判定时长（与项目内其它长按交互保持一致：650ms） */
const TAB_LONG_PRESS_MS = 650;
/** 长按过程中指针移动超过该距离即视为滚动，取消长按 */
const TAB_LONG_PRESS_MOVE_TOLERANCE = 8;
/** 底部状态栏高度（避让预留） */
/** 底部状态栏高度兜底值（实际高度在运行时量取） */
const BOTTOM_BAR_FALLBACK = 34;

/** 面板默认可拉伸最小宽度（集中导出，供调用方把初始宽度设成最小值） */
export const FLOATING_PANEL_MIN_WIDTH = 280;

/**
 * 读取底部状态栏真实高度。
 * 经典皮肤与蓝白皮肤的 padding / 字号不同，固定 34px 会让面板底边与状态栏之间留缝。
 */
function getBottomBarHeight(): number {
  if (typeof document === 'undefined') return BOTTOM_BAR_FALLBACK;
  const el = document.querySelector('.app-status-bar');
  const h = el?.getBoundingClientRect().height ?? 0;
  return h > 0 ? h : BOTTOM_BAR_FALLBACK;
}

/** 初始位置保护：若传入位置超出当前视口，则 clamp 到视口内 */
function clampInitialPosition(pos: { x: number; y: number }, size: { width: number; height: number }) {
  if (typeof window === 'undefined') return pos;
  const maxX = Math.max(8, window.innerWidth - size.width - 8);
  const maxY = Math.max(8, window.innerHeight - size.height - getBottomBarHeight() - 8);
  return { x: clamp(pos.x, 8, maxX), y: clamp(pos.y, 8, maxY) };
}

type AlignCand = { val: number; diff: number };

/** 缩放手柄方向：se=右下角（调宽高）、e=右侧竖边（调宽）、w=左侧竖边（调宽 + 移动左边界） */
type ResizeEdge = 'se' | 'e' | 'w';

/** resize 过程中记录的起始信息（一次拖拽内不变） */
interface ResizeInfo {
  edge: ResizeEdge;
  startX: number;
  startY: number;
  startW: number;
  startH: number;
  /** 拖拽开始时的面板左边界 x，用于左/右侧竖边拖拽时保持对侧不动 */
  startXPos: number;
  /** 拖拽开始时的面板上边界 y，用于限制下边界不越过底部状态栏 */
  startYPos: number;
}

/**
 * 根据当前指针位置与缩放手柄方向，计算新宽/高/左边界。
 * - se：右下角，宽高同时变化
 * - e：右侧竖边，仅调宽（左边界固定；贴右屏时左侧向内收）
 * - w：左侧竖边，调宽并移动左边界（右边界固定；贴右屏时整体贴屏）
 */
function computeResize(
  r: ResizeInfo,
  clientX: number,
  clientY: number,
  opts: { minWidth: number; minHeight: number; snap: SnapEdge; viewportW: number; viewportH: number; y: number },
): { w: number; hh: number; nx: number } {
  const { minWidth, minHeight, snap, viewportW, viewportH, y } = opts;
  const rightEdge = r.startXPos + r.startW; // 左缘拖拽时保持的右边界
  // 下边界最多到状态栏顶端：viewportH 已扣除状态栏，再减去面板自身的 y
  const maxH = Math.max(minHeight, viewportH - y);
  let w = r.startW;
  let hh = r.startH;
  let nx = r.startXPos;

  if (r.edge === 'se') {
    w = clamp(r.startW + (clientX - r.startX), minWidth, viewportW - 16);
    hh = clamp(r.startH + (clientY - r.startY), minHeight, maxH);
    nx = snap === 'left' ? 0 : snap === 'right' ? viewportW - w : r.startXPos;
  } else if (r.edge === 'e') {
    // 右侧竖边：左边界固定，仅调宽
    const maxW = snap === 'right' ? viewportW - r.startXPos : viewportW - 16 - r.startXPos;
    w = clamp(r.startW + (clientX - r.startX), minWidth, maxW);
    nx = snap === 'right' ? viewportW - w : r.startXPos;
  } else {
    // 左侧竖边：右边界固定，调宽 + 同步移动左边界
    const maxX = rightEdge - minWidth;
    nx = clamp(r.startXPos + (clientX - r.startX), 0, maxX);
    w = rightEdge - nx;
    if (snap === 'right') nx = viewportW - w;
  }
  return { w, hh, nx };
}

export default function FloatingPanel({
  title,
  icon,
  initialPosition = { x: 24, y: 24 },
  initialSize = { width: 340, height: 480 },
  initialDock,
  minWidth = FLOATING_PANEL_MIN_WIDTH,
  minHeight = 180,
  zIndex = 1400,
  onClose,
  closeGuideAnchor,
  headerExtra,
  bodyClassName = 'bg-surface-container',
  tabs,
  activeTabId,
  onActiveTabChange,
  onTabDelete,
  onBoundsChange,
  onDragEnd,
  onResizeEnd,
  locked = false,
  onLockChange,
  pinned = false,
  onPinToggle,
  onInteract,
  snapTargets = [],
  snapDistance = DEF_SNAP_THRESHOLD,
  topBarOffset = 0,
  anchorId,
  children,
  footer,
}: FloatingPanelProps) {
  // 扁平皮肤：标题栏收紧到 32px（经典皮肤保持原 44px），不改变拖拽/缩放/吸附逻辑
  const { theme } = useUiTheme();
  const flat = theme === 'flat';
  const headerHeight = flat ? 32 : MINIMIZED_HEIGHT;
  probeCount(`panel.render:${title}`);
  const initSize = { width: Math.max(initialSize.width, minWidth), height: Math.max(initialSize.height, minHeight) };
  // 初始即停靠：贴边 + 垂直铺满（顶部菜单栏底边 → 底部状态栏顶边），无需用户拖拽吸附
  const computeInitialState = (): PanelState => {
    if (typeof window === 'undefined') {
      return { x: initialPosition.x, y: initialPosition.y, width: initSize.width, height: initSize.height, minimized: false };
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 视口收敛：iframe 被宿主压缩（约 500px）或宿主侧栏展开时，初始尺寸不得超出可视区。
    // 宽屏（vw ≥ 640）下各上限远大于默认值，结果与原行为完全一致。
    const widthCap = initialDock ? Math.max(200, Math.round(vw * 0.55)) : Math.max(240, vw - 24);
    const dockHeightCap = Math.max(160, vh - getBottomBarHeight() - topBarOffset);
    const heightCap = initialDock ? dockHeightCap : Math.max(160, vh - getBottomBarHeight() - topBarOffset - 16);
    const fitSize = {
      width: Math.min(initSize.width, widthCap),
      height: Math.min(initSize.height, heightCap),
    };
    if (initialDock) {
      return {
        x: initialDock === 'left' ? 0 : Math.max(0, vw - fitSize.width),
        y: topBarOffset,
        width: fitSize.width,
        height: Math.max(fitSize.height, dockHeightCap),
        minimized: false,
      };
    }
    const pos = clampInitialPosition(initialPosition, fitSize);
    return { x: pos.x, y: pos.y, width: fitSize.width, height: fitSize.height, minimized: false };
  };
  const [state, setState] = useState<PanelState>(computeInitialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [snap, setSnap] = useState<SnapEdge>(initialDock ?? null);
  const [dragging, setDragging] = useState(false);
  const dragOffsetRef = useRef({ dx: 0, dy: 0 });
  const posRef = useRef({ x: state.x, y: state.y });
  const snapRef = useRef<SnapEdge>(initialDock ?? null);
  const preSnapHeightRef = useRef<number | null>(null);
  const resizeRef = useRef<ResizeInfo | null>(null);
  // 视口上次可用高度 / 软键盘收起前高度：用于键盘关闭后还原普通面板的高度
  const prevAvailRef = useRef<number | null>(null);
  const heightBeforeShrinkRef = useRef<number | null>(null);

  // 标签长按删除：长按后该标签原位显示「删除 / 取消」，标签随内容自动伸长容纳按钮
  const [confirmTabId, setConfirmTabId] = useState<string | null>(null);
  const tabHoldRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressTabClickRef = useRef(false);
  const clearTabHold = useCallback(() => {
    if (tabHoldRef.current) {
      window.clearTimeout(tabHoldRef.current.timer);
      tabHoldRef.current = null;
    }
  }, []);
  const startTabHold = useCallback(
    (tab: FloatingPanelTab, x: number, y: number) => {
      if (!onTabDelete || tab.closable === false) return;
      clearTabHold();
      suppressTabClickRef.current = false;
      const timer = window.setTimeout(() => {
        suppressTabClickRef.current = true;
        setConfirmTabId(tab.id);
        tabHoldRef.current = null;
      }, TAB_LONG_PRESS_MS);
      tabHoldRef.current = { timer, x, y };
    },
    [clearTabHold, onTabDelete],
  );
  const moveTabHold = useCallback((x: number, y: number) => {
    const hold = tabHoldRef.current;
    if (!hold) return;
    if (
      Math.abs(x - hold.x) > TAB_LONG_PRESS_MOVE_TOLERANCE ||
      Math.abs(y - hold.y) > TAB_LONG_PRESS_MOVE_TOLERANCE
    ) {
      clearTabHold();
    }
  }, [clearTabHold]);
  useEffect(() => () => clearTabHold(), [clearTabHold]);

  const onBoundsChangeRef = useRef(onBoundsChange);
  const onDragEndRef = useRef(onDragEnd);
  const onResizeEndRef = useRef(onResizeEnd);
  const onInteractRef = useRef(onInteract);
  useEffect(() => {
    onBoundsChangeRef.current = onBoundsChange;
    onDragEndRef.current = onDragEnd;
    onResizeEndRef.current = onResizeEnd;
    onInteractRef.current = onInteract;
  });

  useEffect(() => {
    posRef.current = { x: state.x, y: state.y };
  }, [state.x, state.y]);

  // 首帧渲染时状态栏可能尚未挂载，底部高度会回退到兜底值；
  // 挂载/切换皮肤后按真实状态栏高度重新校正：停靠面板铺满到状态栏顶端，普通面板不越界。
  useEffect(() => {
    const bottom = getBottomBarHeight();
    const viewportH = window.innerHeight - bottom;
    setState((s) => {
      if (s.minimized) return s;
      const dockedLR = snapRef.current === 'left' || snapRef.current === 'right';
      if (!dockedLR && s.y + s.height <= viewportH + 0.5) return s;
      const y = dockedLR ? topBarOffset : s.y;
      const height = Math.max(minHeight, viewportH - y);
      if (y === s.y && height === s.height) return s;
      return { ...s, y, height };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat, minHeight, topBarOffset]);

  useEffect(() => {
    onBoundsChangeRef.current?.({
      x: state.x,
      y: state.y,
      width: state.width,
      height: state.minimized ? headerHeight : state.height,
    });
  }, [state.x, state.y, state.width, state.height, state.minimized, headerHeight]);

  // 视口尺寸变化（宿主窗口缩放 / 软键盘弹出与收起 / 屏幕旋转）：
  // - 左右停靠面板始终重新铺满「菜单栏底边 → 状态栏顶边」，键盘收起后恢复原高度；
  // - 普通面板收敛到可视区，并记录键盘收起前的高度，视口恢复后还原；
  // - 锁定面板同样按视口重算，避免键盘收起后停留在被压缩的高度。
  // 宿主 display:none 时 innerWidth/innerHeight 可能读作 0，此时直接跳过，恢复可见后再校正。
  useEffect(() => {
    let timer: number | null = null;
    const onViewportResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const vw = window.innerWidth;
        const vv = window.visualViewport;
        // 软键盘在部分 WebView 中只改变 visualViewport：取两者较小值作为有效高度
        const vh = vv && vv.height > 0
          ? Math.min(window.innerHeight, vv.height + vv.offsetTop)
          : window.innerHeight;
        if (!vw || !vh) return;
        const bottom = getBottomBarHeight();
        const dockHeight = Math.max(minHeight, vh - bottom - topBarOffset);
        const floatAvail = Math.max(120, vh - bottom - topBarOffset - 8);
        const s = stateRef.current;
        const dockedLR = snapRef.current === 'left' || snapRef.current === 'right';
        const width = Math.min(s.width, Math.max(200, vw - 8));
        let height = s.height;
        let x = s.x;
        let y = s.y;

        if (dockedLR && !s.minimized) {
          // 停靠面板：重新铺满，确保键盘收起后恢复原竖直长度
          height = dockHeight;
          y = topBarOffset;
          x = snapRef.current === 'left' ? 0 : Math.max(0, vw - width);
        } else if (!s.minimized) {
          const prevFloat = prevAvailRef.current;
          // 因键盘/窗口收缩而变矮时记住原高度
          if (prevFloat !== null && floatAvail < prevFloat - 1 && heightBeforeShrinkRef.current === null) {
            heightBeforeShrinkRef.current = s.height;
          }
          height = Math.min(s.height, floatAvail);
          // 视口恢复后按记忆高度还原
          if (heightBeforeShrinkRef.current !== null && floatAvail > (prevFloat ?? floatAvail) + 1) {
            height = Math.min(heightBeforeShrinkRef.current, floatAvail);
            if (floatAvail >= heightBeforeShrinkRef.current) heightBeforeShrinkRef.current = null;
          }
          height = Math.max(minHeight, Math.min(height, floatAvail));
          if (snapRef.current === 'left') x = Math.min(s.x, 0);
          else if (snapRef.current === 'right') x = Math.max(0, vw - width);
          else x = clamp(s.x, -(width - 120), Math.max(0, vw - Math.min(width, 160)));
          y = clamp(s.y, topBarOffset, Math.max(topBarOffset, vh - bottom - height - 8));
        } else {
          // 最小化：只收敛标题条位置
          if (snapRef.current === 'left') x = Math.min(s.x, 0);
          else if (snapRef.current === 'right') x = Math.max(0, vw - width);
          else x = clamp(s.x, -(width - 120), Math.max(0, vw - Math.min(width, 160)));
          y = clamp(s.y, topBarOffset, Math.max(topBarOffset, vh - bottom - headerHeight - 8));
        }

        prevAvailRef.current = floatAvail;
        if (x === s.x && y === s.y && width === s.width && height === s.height) return;
        setState((prev) => ({ ...prev, x, y, width, height }));
      }, 120);
    };
    window.addEventListener('resize', onViewportResize);
    window.visualViewport?.addEventListener('resize', onViewportResize);
    return () => {
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [topBarOffset, minHeight, headerHeight]);

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (locked) return;
      if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
      onInteractRef.current?.();
      dragOffsetRef.current = {
        dx: e.clientX - posRef.current.x,
        dy: e.clientY - posRef.current.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    [locked],
  );

  const onHeaderPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      const w = state.minimized ? headerHeight : state.width;
      const maxX = window.innerWidth - Math.min(w, 200);
      const minY = topBarOffset;
      const maxY = window.innerHeight - getBottomBarHeight() - 8;
      const nx = clamp(e.clientX - dragOffsetRef.current.dx, -(state.width - 120), maxX);
      const ny = clamp(e.clientY - dragOffsetRef.current.dy, minY, maxY);
      posRef.current = { x: nx, y: ny };
      setState((s) => ({ ...s, x: nx, y: ny }));
    },
    [dragging, state.minimized, state.width, topBarOffset],
  );

  const onHeaderPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      setDragging(false);
      if (!dragging) return;
      const p = posRef.current;
      const w = state.width;
      const h = state.minimized ? headerHeight : state.height;
      const vw = window.innerWidth;
      const vh = window.innerHeight - getBottomBarHeight(); // 有效视口高度（不含底部状态栏）
      let edge: SnapEdge = null;
      const th = snapDistance;
      if (p.x <= th) edge = 'left';
      else if (vw - (p.x + Math.min(w, vw)) <= th) edge = 'right';
      else if (snapRef.current === 'left' || snapRef.current === 'right') {
        edge = null;
      } else if (p.y <= topBarOffset + th) edge = 'top';
      else if ((window.innerHeight - getBottomBarHeight()) - (p.y + h) <= th) edge = 'bottom';

      let nx = p.x;
      let ny = p.y;
      let nh = h;
      let nMin = state.minimized;

      if (edge) {
        // 左右停靠：面板垂直铺满（从菜单栏底边到状态栏顶边），高度需扣除顶部菜单栏高度
        const dockFullHeight = window.innerHeight - getBottomBarHeight() - topBarOffset;
        if ((edge === 'left' || edge === 'right') && state.height < dockFullHeight - 2) {
          preSnapHeightRef.current = state.height;
        }
        if (edge === 'left') {
          nx = 0;
          if (state.minimized) {
            ny = clamp(ny, topBarOffset, window.innerHeight - getBottomBarHeight() - headerHeight);
            nMin = true;
          } else {
            ny = topBarOffset; // 铺满时顶部对齐菜单栏底边，避免被菜单栏覆盖
            nh = dockFullHeight;
            nMin = false;
          }
        } else if (edge === 'right') {
          nx = vw - Math.min(w, vw);
          if (state.minimized) {
            ny = clamp(ny, topBarOffset, window.innerHeight - getBottomBarHeight() - headerHeight);
            nMin = true;
          } else {
            ny = topBarOffset; // 铺满时顶部对齐菜单栏底边，避免被菜单栏覆盖
            nh = dockFullHeight;
            nMin = false;
          }
        } else if (edge === 'top') {
          ny = topBarOffset;
        } else if (edge === 'bottom') {
          ny = window.innerHeight - getBottomBarHeight() - (state.minimized ? headerHeight : state.height);
        }
      } else {
        // 解除吸附
        const wasDockedLR = snapRef.current === 'left' || snapRef.current === 'right';
        if (wasDockedLR && !state.minimized && state.height >= window.innerHeight - getBottomBarHeight() - 2) {
          const target =
            preSnapHeightRef.current && preSnapHeightRef.current > minHeight
              ? preSnapHeightRef.current
              : Math.round((window.innerHeight - getBottomBarHeight()) * 0.7);
          nh = Math.min(target, window.innerHeight - getBottomBarHeight() - 24);
          nMin = false;
        }

        // 面板间吸附（无视口边缘吸附时才启用）：沿横/纵轴分别找最近对齐候选
        if (snapTargets.length) {
          const best: { axis: 'x' | 'y' } & AlignCand = { axis: 'x', val: nx, diff: th + 1 };
          const bestY: AlignCand & { axis: 'y' } = { axis: 'y', val: ny, diff: th + 1 };
          for (const t of snapTargets) {
            // 横向对齐：左缘对齐其左缘 / 左缘对其右缘 / 右缘对其左缘 / 右缘对其右缘
            const candsX: AlignCand[] = [
              { val: t.x, diff: Math.abs(nx - t.x) },
              { val: t.x + t.width, diff: Math.abs(nx - (t.x + t.width)) },
              { val: t.x - w, diff: Math.abs((nx + w) - t.x) },
              { val: t.x + t.width - w, diff: Math.abs((nx + w) - (t.x + t.width)) },
            ];
            // 纵向对齐：上缘对齐上方 / 上缘对其下缘 / 下缘对其上缘 / 下缘对其下缘
            const candsY: AlignCand[] = [
              { val: t.y, diff: Math.abs(ny - t.y) },
              { val: t.y + t.height, diff: Math.abs(ny - (t.y + t.height)) },
              { val: t.y - h, diff: Math.abs((ny + h) - t.y) },
              { val: t.y + t.height - h, diff: Math.abs((ny + h) - (t.y + t.height)) },
            ];
            for (const c of candsX) {
              if (!state.minimized && c.diff < best.diff) {
                // 用「垂直是否重叠」提升对齐合理度：重叠或接近时更倾向水平对齐
                best.val = c.val;
                best.diff = c.diff;
              }
            }
            for (const c of candsY) {
              if (c.diff < bestY.diff) {
                bestY.val = c.val;
                bestY.diff = c.diff;
              }
            }
          }
          if (best.diff <= th) nx = clamp(best.val, 0, vw - Math.min(w, vw));
          if (bestY.diff <= th) ny = clamp(bestY.val, topBarOffset, window.innerHeight - getBottomBarHeight() - h);
        }
      }

      snapRef.current = edge;
      setSnap(edge);
      setState({ ...state, x: nx, y: ny, height: nh, minimized: nMin });

      onDragEndRef.current?.({
        x: nx,
        y: ny,
        width: w,
        height: nMin ? headerHeight : nh,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dragging, state, minHeight, snapTargets, snapDistance],
  );

  const onResizePointerDown = useCallback(
    (edge: ResizeEdge, e: ReactPointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (locked) return;
      onInteractRef.current?.();
      resizeRef.current = {
        edge,
        startX: e.clientX,
        startY: e.clientY,
        startW: state.width,
        startH: state.minimized ? minHeight : state.height,
        startXPos: state.x,
        startYPos: state.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [state.width, state.height, state.minimized, minHeight, locked],
  );

  const onResizePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const r = resizeRef.current;
      if (!r) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight - getBottomBarHeight();
      const { w, hh, nx } = computeResize(r, e.clientX, e.clientY, {
        // 窄视口（iframe 压缩）下同步下调最小宽度，避免缩放时被弹回并超出可视区
        minWidth: Math.min(minWidth, Math.max(200, Math.round(vw * 0.6))),
        minHeight,
        snap,
        viewportW: vw,
        viewportH: vh,
        y: snap === 'left' || snap === 'right' ? topBarOffset : r.startYPos,
      });
      setState((s) => ({
        ...s,
        width: w,
        height: hh,
        minimized: false,
        x: nx,
        // 左右停靠缩放时，顶部同样对齐菜单栏底边，避免被菜单栏覆盖
        y: snap === 'left' || snap === 'right' ? topBarOffset : s.y,
      }));
    },
    [minWidth, minHeight, snap, topBarOffset],
  );

  const onResizePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const r = resizeRef.current;
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      resizeRef.current = null;
      if (!r) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight - getBottomBarHeight();
      const { w, hh, nx } = computeResize(r, e.clientX, e.clientY, {
        // 窄视口（iframe 压缩）下同步下调最小宽度，避免缩放时被弹回并超出可视区
        minWidth: Math.min(minWidth, Math.max(200, Math.round(vw * 0.6))),
        minHeight,
        snap,
        viewportW: vw,
        viewportH: vh,
        y: snap === 'left' || snap === 'right' ? topBarOffset : r.startYPos,
      });
      // 缩放结束：优先上报 onResizeEnd（父级可据此只落位、不触发拖拽合并逻辑），
      // 未提供时回退到 onDragEnd 以保持旧行为。
      (onResizeEndRef.current ?? onDragEndRef.current)?.({
        x: nx,
        y: snap === 'left' || snap === 'right' ? topBarOffset : state.y,
        width: w,
        height: hh,
      });
    },
    [minWidth, minHeight, snap, state.y, topBarOffset],
  );

  return (
    <div className="fixed inset-0 pointer-events-none" style={{ zIndex }}>
      <div
        className="pointer-events-auto absolute flex flex-col bg-surface rounded-lg shadow-dialog border border-outline-variant overflow-hidden"
        data-guide-anchor={anchorId}
        data-ui-dialog="true"
        style={{
          left: state.x,
          top: state.y,
          width: state.width,
          height: state.minimized ? headerHeight : state.height,
        }}
      >
        {/* 标题栏（拖动手柄） */}
        <div
          className={`flex items-center gap-2 shrink-0 bg-surface-container text-on-surface border-b border-outline-variant ${
            flat ? 'px-2' : 'px-3'
          } ${locked || !onInteract ? 'cursor-default' : 'cursor-move'} select-none`}
          data-ui-dialog-header="true"
          style={{ ...DRAG_STYLE, height: headerHeight }}
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerUp}
          onClick={() => !locked && onInteract?.()}
          title={locked ? '已锁定（位置固定）' : '拖动可移动，拖到窗口边缘可吸附停靠'}
        >
          {icon && (
            <ThemedIcon
              emoji={icon}
              size={flat ? 14 : 16}
              className={flat ? 'leading-none' : 'text-base leading-none'}
            />
          )}
          <span className={`${flat ? 'text-xs' : 'text-sm'} font-semibold truncate flex-1`}>{title}</span>
          {snap && (
            <span className="text-[10px] bg-surface-container-highest text-on-surface-variant rounded px-1 leading-4" title="已吸附，拖动即可解除">
              已停靠
            </span>
          )}
          <div className="flex items-center gap-1" data-no-drag>
            {headerExtra}
            {(onPinToggle || onLockChange) && (
              <button
                type="button"
                title={pinned ? '取消置顶' : '置顶'}
                onClick={() => {
                  onInteract?.();
                  onPinToggle?.(!pinned);
                }}
                className={`${flat ? 'w-5 h-5' : 'w-6 h-6'} flex items-center justify-center rounded hover:bg-surface-container-highest text-xs ${pinned ? 'bg-warning text-white' : ''}`}
              >
                <ThemedIcon name="pin" emoji="📌" size={flat ? 12 : 14} />
              </button>
            )}
            {onLockChange && (
              <button
                type="button"
                title={locked ? '解锁（可拖动）' : '锁定位置'}
                onClick={() => {
                  onInteract?.();
                  onLockChange(!locked);
                }}
                className={`${flat ? 'w-5 h-5' : 'w-6 h-6'} flex items-center justify-center rounded hover:bg-surface-container-highest text-xs ${locked ? 'bg-success text-white' : ''}`}
              >
                <ThemedIcon name={locked ? 'lock' : 'unlock'} emoji={locked ? '🔒' : '🔓'} size={flat ? 12 : 14} />
              </button>
            )}
            <button
              type="button"
              title={state.minimized ? '还原' : '最小化'}
              className={`${flat ? 'w-5 h-5' : 'w-6 h-6'} flex items-center justify-center rounded hover:bg-surface-container-highest text-xs`}
              onClick={() => {
                onInteract?.();
                setState((s) => ({ ...s, minimized: !s.minimized }));
              }}
            >
              <ThemedIcon
                name={state.minimized ? 'restore' : 'minimize'}
                emoji={state.minimized ? '▣' : '▁'}
                size={flat ? 12 : 14}
              />
            </button>
            {onClose && (
              <button
                type="button"
                title="关闭"
                data-case-guide={closeGuideAnchor}
                className={`${flat ? 'w-5 h-5' : 'w-6 h-6'} flex items-center justify-center rounded hover:bg-error/80 text-xs`}
                onClick={() => onClose()}
              >
                <ThemedIcon name="close" emoji="✕" size={flat ? 12 : 14} />
              </button>
            )}
          </div>
        </div>

        {/* 多标签栏（合并后的弹窗） */}
        {tabs && tabs.length > 1 && (
          <div
            data-testid="floating-panel-tabs"
            className="flex items-stretch shrink-0 bg-surface-container-high border-t border-outline-variant overflow-x-auto"
            onWheel={(e) => {
              // 鼠标滚轮横向滚动标签：向下滚 = 向右滚
              const el = e.currentTarget;
              if (el.scrollWidth <= el.clientWidth) return;
              el.scrollLeft += e.deltaY;
            }}
          >
            {tabs.map((t) => {
              const active = t.id === activeTabId;
              const confirming = confirmTabId === t.id;
              const deletable = Boolean(onTabDelete) && t.closable !== false;
              return (
                <div
                  key={t.id}
                  role="tab"
                  data-testid={`floating-tab-${t.id}`}
                  aria-selected={active}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    // 新的主动点按开始，上一次长按的收尾抑制状态可以解除。
                    suppressTabClickRef.current = false;
                    startTabHold(t, e.clientX, e.clientY);
                  }}
                  onPointerMove={(e) => moveTabHold(e.clientX, e.clientY)}
                  onPointerUp={clearTabHold}
                  onPointerCancel={clearTabHold}
                  onPointerLeave={clearTabHold}
                  onClickCapture={(e) => {
                    // 长按结束、确认按钮刚替换出来时，松手的 click 可能落在新按钮上。
                    // 在捕获阶段吞掉这一次收尾 click；下一次主动点按会因 pointerdown 重置而正常执行。
                    if (!suppressTabClickRef.current || e.detail === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    suppressTabClickRef.current = false;
                  }}
                  onContextMenu={(e) => {
                    // 触屏长按可能触发系统菜单，可删除标签时抑制掉
                    if (deletable) e.preventDefault();
                  }}
                  onClick={() => {
                    if (suppressTabClickRef.current) {
                      suppressTabClickRef.current = false;
                      return;
                    }
                    setConfirmTabId(null);
                    onActiveTabChange?.(t.id);
                  }}
                  className={`flex items-center gap-1 px-3 py-1.5 text-xs whitespace-nowrap border-r border-outline-variant transition-colors select-none ${
                    confirming
                      ? 'bg-error/10 text-on-surface'
                      : active
                        ? 'bg-primary/10 text-primary font-semibold'
                        : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  {t.icon && <ThemedIcon emoji={t.icon} size={flat ? 12 : 14} className="leading-none" />}
                  {t.label}
                  {deletable && !confirming && (
                    <button
                      type="button"
                      className="floating-tab-close ml-0.5 flex h-5 w-5 items-center justify-center rounded text-[12px] leading-none text-on-surface-variant hover:bg-error/15 hover:text-error"
                      title="关闭此标签（也可长按标签）"
                      aria-label={`关闭标签 ${t.label}`}
                      data-testid={`floating-tab-close-${t.id}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        // 清除上一次长按可能残留的收尾点击抑制，保证 × 立刻可点。
                        suppressTabClickRef.current = false;
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmTabId(t.id);
                      }}
                    >
                      ×
                    </button>
                  )}
                  {confirming && (
                    <span className="flex items-center gap-1 pl-1">
                      <button
                        type="button"
                        data-testid="tab-delete-confirm"
                        className="rounded bg-error px-1.5 py-0.5 text-[11px] leading-none text-white"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmTabId(null);
                          onTabDelete?.(t.id);
                        }}
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        data-testid="tab-delete-cancel"
                        className="rounded bg-success px-1.5 py-0.5 text-[11px] leading-none text-white"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmTabId(null);
                        }}
                      >
                        取消
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 内容区 */}
        {!state.minimized && <div className={`flex-1 overflow-auto min-h-0 ${bodyClassName}`}>{children}</div>}
        {!state.minimized && footer && (
          <div className="shrink-0 border-t border-outline-variant bg-surface px-3 py-2">{footer}</div>
        )}

        {/* 缩放手柄：左/右竖边（水平拖拽调宽）+ 右下角（调宽高） */}
        {!state.minimized && !locked && (
          <>
            {/* 左侧竖边缩放手柄（从标题栏底边开始，避免遮挡标题栏按钮） */}
            <div
              className="absolute left-0 bottom-0 w-1.5 cursor-ew-resize"
              style={{ ...DRAG_STYLE, top: headerHeight }}
              onPointerDown={(e) => onResizePointerDown('w', e)}
              onPointerMove={onResizePointerMove}
              onPointerUp={onResizePointerUp}
              title="拖拽调节宽度"
            />
            {/* 右侧竖边缩放手柄（从标题栏底边开始，避免遮挡标题栏按钮） */}
            <div
              className="absolute right-0 bottom-0 w-1.5 cursor-ew-resize"
              style={{ ...DRAG_STYLE, top: headerHeight }}
              onPointerDown={(e) => onResizePointerDown('e', e)}
              onPointerMove={onResizePointerMove}
              onPointerUp={onResizePointerUp}
              title="拖拽调节宽度"
            />
            {/* 右下角缩放手柄 */}
            <div
              className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-10"
              style={DRAG_STYLE}
              onPointerDown={(e) => onResizePointerDown('se', e)}
              onPointerMove={onResizePointerMove}
              onPointerUp={onResizePointerUp}
              title="拖拽调整大小"
            >
              <svg viewBox="0 0 16 16" className="w-full h-full text-on-surface-variant">
                <path d="M14 14 L8 8 M14 14 L11 11 M14 14 L5 5" stroke="currentColor" strokeWidth="1.5" fill="none" />
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  );
}