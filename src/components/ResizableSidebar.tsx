'use client';

import { useState, useCallback, useRef, useEffect, ReactNode } from 'react';

interface ResizableSidebarProps {
  leftPanel: ReactNode;
  rightPanel: ReactNode;
  minLeftWidth?: number;
  maxLeftWidth?: number;
  defaultLeftWidth?: number;
  minRightWidth?: number;
  maxRightWidth?: number;
  defaultRightWidth?: number;
  totalWidth?: number;
}

export default function ResizableSidebar({
  leftPanel,
  rightPanel,
  minLeftWidth = 220,
  maxLeftWidth = 450,
  defaultLeftWidth = 320,
  minRightWidth = 140,
  maxRightWidth = 300,
  defaultRightWidth = 176,
  totalWidth = 496,
}: ResizableSidebarProps) {
  const [leftWidth, setLeftWidth] = useState(defaultLeftWidth);
  const [rightWidth, setRightWidth] = useState(defaultRightWidth);
  const [isDraggingLeft, setIsDraggingLeft] = useState(false);
  const [isDraggingRight, setIsDraggingRight] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Handle left divider drag
  const handleLeftMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingLeft(true);
  }, []);

  // Handle right divider drag
  const handleRightMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingRight(true);
  }, []);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!containerRef.current) return;
    
    const containerRect = containerRef.current.getBoundingClientRect();
    // Calculate divider positions: left divider at leftWidth, right divider at leftWidth + 1 + rightWidth
    const rightDividerPos = leftWidth + 1 + rightWidth;
    
    if (isDraggingLeft) {
      const newWidth = e.clientX - containerRect.left;
      setLeftWidth(Math.min(Math.max(newWidth, minLeftWidth), maxLeftWidth));
    }
    
    if (isDraggingRight) {
      // For right divider: toolbar width = mouseX - (leftPanel + leftDivider) = mouseX - leftWidth - 1
      const newWidth = e.clientX - leftWidth - 1;
      setRightWidth(Math.min(Math.max(newWidth, minRightWidth), maxRightWidth));
    }
  }, [isDraggingLeft, isDraggingRight, leftWidth, minLeftWidth, maxLeftWidth, minRightWidth, maxRightWidth]);

  const handleMouseUp = useCallback(() => {
    setIsDraggingLeft(false);
    setIsDraggingRight(false);
  }, []);

  useEffect(() => {
    if (isDraggingLeft || isDraggingRight) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }
    
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDraggingLeft, isDraggingRight, handleMouseMove, handleMouseUp]);

  const isDragging = isDraggingLeft || isDraggingRight;

  return (
    <div 
      ref={containerRef} 
      className="flex h-full flex-shrink-0" 
      style={{ width: leftWidth + rightWidth + 8 }} // 8px for two dividers
    >
      {/* Left Panel */}
      <div 
        className="h-full overflow-hidden border-r border-outline-variant"
        style={{ width: leftWidth }}
      >
        {leftPanel}
      </div>

      {/* Left Resizable Divider */}
      <div
        onMouseDown={handleLeftMouseDown}
        className={`w-1 h-full cursor-col-resize flex-shrink-0 group relative ${
          isDraggingLeft ? 'bg-primary' : 'bg-outline-variant hover:bg-primary'
        } transition-colors`}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-8 flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
        </div>
        <div 
          className="absolute inset-0" 
          onDoubleClick={() => setLeftWidth(defaultLeftWidth)}
          title="双击恢复默认宽度"
        />
      </div>

      {/* Right Panel (Toolbar) */}
      <div 
        className="h-full overflow-hidden border-r border-outline-variant"
        style={{ width: rightWidth }}
      >
        {rightPanel}
      </div>

      {/* Right Resizable Divider */}
      <div
        onMouseDown={handleRightMouseDown}
        className={`w-1 h-full cursor-col-resize flex-shrink-0 group relative ${
          isDraggingRight ? 'bg-primary' : 'bg-outline-variant hover:bg-primary'
        } transition-colors`}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-8 flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
          <div className="w-1 h-1 bg-primary-foreground rounded-full" />
        </div>
        <div 
          className="absolute inset-0" 
          onDoubleClick={() => setRightWidth(defaultRightWidth)}
          title="双击恢复默认宽度"
        />
      </div>

      {/* Spacer to balance */}
      <div className="flex-1" />
    </div>
  );
}
