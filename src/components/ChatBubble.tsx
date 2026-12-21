/**
 * ChatBubble -- AI 教学助手
 *
 * 默认入口在底部状态栏（由 App 控制 `open`），不再默认显示悬浮泡；
 * 设置面板可重新开启悬浮泡。悬浮球支持鼠标与触屏拖动，并限制在地图可视区内、
 * 始终避让底部状态栏。对话区复用 AssistantConversation，与任务链面板内嵌的
 * AI 输入框共享 chatService 同一段会话。
 */

import { useState, useEffect, useRef, useCallback, type PointerEvent as ReactPointerEvent } from 'react';
import { chatService, type ChatMessage } from '../services/chatService';
import { AssistantConversation } from './assistant/AssistantConversation';
import { useChainStore } from '../chain/chainStore';

interface ChatBubbleProps {
  /** 对话面板是否打开（底部状态栏入口控制） */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 是否显示可拖动的悬浮球（设置面板控制，默认关闭） */
  bubbleEnabled: boolean;
  onOpenGuide?: (chapterId: string) => void;
}

const BUBBLE_SIZE = 48;
const BUBBLE_MARGIN = 8;

function getStatusBarHeight(): number {
  if (typeof document === 'undefined') return 34;
  return document.querySelector('.app-status-bar')?.getBoundingClientRect().height || 34;
}

/** 悬浮球位置收敛：不超出左右边缘，不压住底部状态栏 */
function clampBubblePosition(x: number, y: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y };
  const maxX = Math.max(BUBBLE_MARGIN, window.innerWidth - BUBBLE_SIZE - BUBBLE_MARGIN);
  const maxY = Math.max(
    BUBBLE_MARGIN,
    window.innerHeight - getStatusBarHeight() - BUBBLE_SIZE - BUBBLE_MARGIN,
  );
  return {
    x: Math.min(Math.max(BUBBLE_MARGIN, x), maxX),
    y: Math.min(Math.max(BUBBLE_MARGIN, y), maxY),
  };
}

// ============================================================================
// 组件
// ============================================================================

export default function ChatBubble({ open, onOpenChange, bubbleEnabled, onOpenGuide }: ChatBubbleProps) {
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [position, setPosition] = useState(() => {
    if (typeof window === 'undefined') return { x: 0, y: 0 };
    return clampBubblePosition(
      window.innerWidth - BUBBLE_SIZE - 24,
      window.innerHeight - getStatusBarHeight() - BUBBLE_SIZE - 24,
    );
  });
  const [isDragging, setIsDragging] = useState(false);
  const [unread, setUnread] = useState(0); // 未读的主动消息数（红色角标）
  const dragOffsetRef = useRef({ dx: 0, dy: 0 });
  const hasDraggedRef = useRef(false);
  const openRef = useRef(false);
  const lastReadTsRef = useRef(Date.now());

  // 任务链浮窗展开时，AI 入口在面板内，避免同一段会话出现两个输入框
  const chainOpen = useChainStore((s) => s.chainOpen);
  const chainMinimized = useChainStore((s) => s.minimized);

  // 关闭悬浮泡时不允许停留在「最小化条」状态，否则底部入口无法再次展开
  useEffect(() => {
    if (!bubbleEnabled) setIsMinimized(false);
  }, [bubbleEnabled]);

  // 视口变化后把悬浮球拉回可视区（键盘弹出/收起、旋转屏幕等）
  useEffect(() => {
    const onResize = () => setPosition((p) => clampBubblePosition(p.x, p.y));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 订阅消息变化
  useEffect(() => {
    const computeUnread = () => {
      const msgs = chatService.getMessages();
      let c = 0;
      for (const m of msgs) {
        if (m.role === 'assistant' && m.timestamp > lastReadTsRef.current && m.content.trim()) c++;
      }
      return c;
    };
    const unsubscribe = chatService.subscribe(() => {
      const msgs = chatService.getMessages();
      setMessages(msgs);
      // 面板打开时视为已读；关闭时才累计红色未读角标
      if (openRef.current) {
        lastReadTsRef.current = Date.now();
        setUnread(0);
      } else {
        setUnread(computeUnread());
      }
    });
    // 初始加载
    setMessages(chatService.getMessages());
    return unsubscribe;
  }, []);

  // 打开面板时视为已读，清除红色角标
  useEffect(() => {
    openRef.current = open && !isMinimized;
    if (openRef.current) {
      lastReadTsRef.current = Date.now();
      setUnread(0);
    }
  }, [open, isMinimized]);

  // 拖拽逻辑（Pointer Events：鼠标 / 触屏 / 触控笔统一处理）
  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      hasDraggedRef.current = false;
      dragOffsetRef.current = {
        dx: e.clientX - position.x,
        dy: e.clientY - position.y,
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setIsDragging(true);
    },
    [position],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      const nx = e.clientX - dragOffsetRef.current.dx;
      const ny = e.clientY - dragOffsetRef.current.dy;
      if (Math.abs(nx - position.x) > 4 || Math.abs(ny - position.y) > 4) {
        hasDraggedRef.current = true;
      }
      setPosition(clampBubblePosition(nx, ny));
    },
    [isDragging, position.x, position.y],
  );

  const handlePointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
  }, []);

  // 点击悬浮球
  const handleBubbleClick = useCallback(() => {
    if (hasDraggedRef.current) return;
    if (isMinimized) {
      setIsMinimized(false);
    } else {
      onOpenChange(true);
    }
  }, [isMinimized, onOpenChange]);

  // 清空对话
  const handleClear = useCallback(() => {
    chatService.clearHistory();
    setMessages([]);
  }, []);

  // ========================================================================
  // 渲染
  // ========================================================================

  // 任务链浮窗展开时不再显示全局气泡（面板内已有同一段会话的入口）
  if (chainOpen && !chainMinimized) return null;
  // 未打开且关闭了悬浮泡：不渲染任何内容（底部状态栏入口仍可随时打开）
  if (!open && !bubbleEnabled) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const statusBarH = getStatusBarHeight();
  const panelLeft = Math.max(8, Math.min(position.x - 160, vw - 380));
  const panelTop = Math.max(8, Math.min(position.y - 360, vh - statusBarH - 440));

  return (
    <div className="fixed z-[1820] pointer-events-none" style={{ inset: 0 }}>
      {/* 悬浮球 */}
      {!open && bubbleEnabled && (
        <div
          data-testid="chat-bubble-ball"
          className={`pointer-events-auto absolute ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{ left: position.x, top: position.y, touchAction: 'none' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={handleBubbleClick}
        >
          <div className="w-12 h-12 rounded-full bg-primary shadow-card flex items-center justify-center hover:scale-110 transition-transform">
            <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
            </svg>
            {/* 未读红点提示（与诊断面板一致，位于右上角） */}
            {unread > 0 && (
              <div data-testid="chat-unread-badge" className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-error border-2 border-surface flex items-center justify-center">
                <span className="text-[10px] font-bold text-white leading-none">{unread > 99 ? '99+' : unread}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 对话面板 */}
      {open && !isMinimized && (
        <div
          className="pointer-events-auto absolute flex flex-col bg-surface/95 border border-outline-variant rounded-xl shadow-dialog backdrop-blur-sm"
          data-ui-dialog="true"
          data-testid="chat-bubble-panel"
          style={{
            left: panelLeft,
            top: panelTop,
            width: 360,
            height: 420,
          }}
        >
          {/* 标题栏 */}
          <div className="flex items-center justify-between px-3 py-2 border-b border-outline-variant" data-ui-dialog-header="true">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
              </div>
              <span className="text-sm font-medium text-on-surface">GIS 助手</span>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  onClick={handleClear}
                  className="text-on-surface-variant hover:text-primary text-xs px-1.5 py-0.5 rounded hover:bg-surface-container-high transition-colors"
                  title="清空对话"
                >
                  清空
                </button>
              )}
              {bubbleEnabled && (
                <button
                  onClick={() => setIsMinimized(true)}
                  className="text-on-surface-variant hover:text-primary text-sm px-1 transition-colors"
                  title="最小化"
                >
                  _
                </button>
              )}
              <button
                onClick={() => {
                  onOpenChange(false);
                  setIsMinimized(false);
                }}
                className="text-on-surface-variant hover:text-primary text-sm px-1 transition-colors"
                title="关闭"
              >
                x
              </button>
            </div>
          </div>

          <AssistantConversation
            onOpenGuide={onOpenGuide}
            className="min-h-0 flex-1"
            placeholder="输入问题..."
            emptyHint="你好！我是 GIS 教学助手，可以问我关于地图操作的问题。"
            testIdPrefix="chat-bubble"
            autoFocus={open && !isMinimized}
          />
        </div>
      )}

      {/* 最小化条（仅悬浮泡开启时可最小化） */}
      {open && isMinimized && bubbleEnabled && (
        <div
          className="pointer-events-auto absolute cursor-pointer"
          style={{ left: position.x, top: position.y }}
          onClick={() => setIsMinimized(false)}
        >
          <div className="bg-surface/95 border border-outline-variant rounded-lg shadow-card flex items-center gap-2 px-3 py-1.5 hover:border-primary transition-colors">
            <div className="w-5 h-5 rounded-full bg-primary flex items-center justify-center">
              <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
            <span className="text-xs text-on-surface-variant">GIS 助手</span>
          </div>
        </div>
      )}
    </div>
  );
}
