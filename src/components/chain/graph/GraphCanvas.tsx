/**
 * 画布：DOM 节点层 + SVG 边层 + 视口（缩放/平移）+ 拖拽/连线/框选。
 *
 * 交互约定：
 *   左键空白拖拽 = 框选；中键 / 空格 + 左键 = 平移；滚轮 = 以光标为中心缩放
 *   输出端口拖到输入端口 = 连线（类型不兼容立即拒绝并说明原因）
 *   点击边选中，Delete 删除；Ctrl/Cmd+Z / Shift+Z 撤销重做
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkflowStore } from '../../../chain/workflowStore';
import type { WorkflowEdge } from '../../../chain/graph/types';
import { layoutOfNode, NODE_WIDTH } from '../../../chain/graph/geometry';
import type { NodeLayout } from '../../../chain/graph/geometry';
import GraphNode from './GraphNode';
import GraphEdges from './GraphEdges';
import ControlNodeView from './ControlNodeView';
import { NODE_HEADER } from '../../../chain/graph/geometry';
import { factLabel } from '../../../chain/control/facts';

const WORLD_W = 4200;
const WORLD_H = 3000;
const MIN_SCALE = 0.35;
const MAX_SCALE = 1.8;

interface DragState {
  kind: 'pan' | 'marquee' | 'node';
  startClientX: number;
  startClientY: number;
  startViewX: number;
  startViewY: number;
  nodeIds: string[];
}

export function GraphCanvas() {
  const graph = useWorkflowStore((s) => s.graph);
  const mode = useWorkflowStore((s) => s.mode);
  const issues = useWorkflowStore((s) => s.issues);
  const selection = useWorkflowStore((s) => s.selection);
  const viewport = useWorkflowStore((s) => s.viewport);
  const setViewport = useWorkflowStore((s) => s.setViewport);
  const setSelection = useWorkflowStore((s) => s.setSelection);
  const moveNodes = useWorkflowStore((s) => s.moveNodes);
  const connect = useWorkflowStore((s) => s.connect);
  const connectFlow = useWorkflowStore((s) => s.connectFlow);
  const removeSelection = useWorkflowStore((s) => s.removeSelection);
  const undo = useWorkflowStore((s) => s.undo);
  const redo = useWorkflowStore((s) => s.redo);
  const setBinding = useWorkflowStore((s) => s.setBinding);
  const setCanvasSize = useWorkflowStore((s) => s.setCanvasSize);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const spaceRef = useRef(false);
  const [pending, setPending] = useState<{ from: { nodeId: string; port: string }; x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = () => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
      setCanvasSize(el.clientWidth, el.clientHeight);
    };
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    sync();
    return () => ro.disconnect();
  }, [setCanvasSize]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !spaceRef.current) spaceRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const layouts = useMemo(() => {
    const map = new Map<string, NodeLayout>();
    if (graph) {
      for (const n of graph.nodes) map.set(n.id, layoutOfNode(n, graph.edges, graph.bindings));
    }
    return map;
  }, [graph]);

  // 历史记录定位：把视口居中到目标节点
  const graphFocus = useWorkflowStore((s) => s.graphFocus);
  useEffect(() => {
    if (!graphFocus?.nodeId) return;
    const node = graph?.nodes.find((n) => n.id === graphFocus.nodeId);
    if (!node) return;
    const scale = viewport.scale;
    setViewport({
      scale,
      x: size.w / 2 - (node.position.x + NODE_WIDTH / 2) * scale,
      y: size.h / 2 - (node.position.y + 60) * scale,
    });
    // 只在定位信号变化时居中，用户手动平移后不再抢视口
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphFocus]);

  const issuesByNode = useMemo(() => {
    const map = new Map<string, { errors: number; warns: number }>();
    for (const issue of issues) {
      if (issue.nodeId === '-') continue;
      const cur = map.get(issue.nodeId) ?? { errors: 0, warns: 0 };
      if (issue.level === 'error') cur.errors += 1;
      else cur.warns += 1;
      map.set(issue.nodeId, cur);
    }
    return map;
  }, [issues]);

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const left = rect?.left ?? 0;
      const top = rect?.top ?? 0;
      return {
        x: (clientX - left - viewport.x) / viewport.scale,
        y: (clientY - top - viewport.y) / viewport.scale,
      };
    },
    [viewport]
  );

  const fitView = useCallback(() => {
    if (!graph || (!graph.nodes.length && !(graph.controls ?? []).length)) {
      setViewport({ x: 24, y: 24, scale: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of graph.nodes) {
      const h = layouts.get(n.id)?.height ?? 104;
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + NODE_WIDTH);
      maxY = Math.max(maxY, n.position.y + h);
    }
    for (const c of graph.controls ?? []) {
      minX = Math.min(minX, c.position.x);
      minY = Math.min(minY, c.position.y);
      maxX = Math.max(maxX, c.position.x + NODE_WIDTH);
      maxY = Math.max(maxY, c.position.y + NODE_HEADER + 18 * 2 + 18);
    }
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const scale = Math.min(1, Math.max(MIN_SCALE, Math.min((size.w - 64) / bw, (size.h - 64) / bh)));
    setViewport({
      x: (size.w - bw * scale) / 2 - minX * scale,
      y: (size.h - bh * scale) / 2 - minY * scale,
      scale,
    });
  }, [graph, layouts, setViewport, size.w, size.h]);

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const px = clientX - (rect?.left ?? 0);
      const py = clientY - (rect?.top ?? 0);
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, viewport.scale * factor));
      if (next === viewport.scale) return;
      const wx = (px - viewport.x) / viewport.scale;
      const wy = (py - viewport.y) / viewport.scale;
      setViewport({ x: px - wx * next, y: py - wy * next, scale: next });
    },
    [setViewport, viewport]
  );

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  const onCanvasPointerDown = (e: React.PointerEvent) => {
    containerRef.current?.focus();
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      e.preventDefault();
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewX: viewport.x,
        startViewY: viewport.y,
        nodeIds: [],
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    const x = e.clientX - (rect?.left ?? 0);
    const y = e.clientY - (rect?.top ?? 0);
    setSelection([], []);
    setMarquee({ x0: x, y0: y, x1: x, y1: y });
    dragRef.current = {
      kind: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewX: viewport.x,
      startViewY: viewport.y,
      nodeIds: [],
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (pending) {
      const p = toWorld(e.clientX, e.clientY);
      setPending({ ...pending, x: p.x, y: p.y });
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      setViewport({
        x: drag.startViewX + (e.clientX - drag.startClientX),
        y: drag.startViewY + (e.clientY - drag.startClientY),
        scale: viewport.scale,
      });
    } else if (drag.kind === 'marquee') {
      const rect = containerRef.current?.getBoundingClientRect();
      setMarquee((m) =>
        m ? { ...m, x1: e.clientX - (rect?.left ?? 0), y1: e.clientY - (rect?.top ?? 0) } : m
      );
    } else if (drag.kind === 'node') {
      setDragOffset({
        dx: (e.clientX - drag.startClientX) / viewport.scale,
        dy: (e.clientY - drag.startClientY) / viewport.scale,
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (pending) {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const isControlSource = !!graph?.controls?.some((c) => c.id === pending.from.nodeId);
      if (isControlSource) {
        const flowTarget = el?.closest('[data-flow-port]') as HTMLElement | null;
        const toNode = flowTarget?.dataset.flowPort;
        if (toNode) {
          const result = connectFlow({ nodeId: pending.from.nodeId, port: pending.from.port }, toNode);
          if (!result.ok && result.reason) {
            useWorkflowStore.setState({ toast: { kind: 'error', message: result.reason } });
          }
        }
        setPending(null);
        return;
      }
      const input = el?.closest('[data-input-port]') as HTMLElement | null;
      if (input) {
        const toNode = input.dataset.nodeId;
        const toPort = input.dataset.inputPort;
        if (toNode && toPort) {
          const result = connect(
            { nodeId: pending.from.nodeId, port: pending.from.port },
            { nodeId: toNode, port: toPort }
          );
          if (!result.ok && result.reason) {
            useWorkflowStore.setState({ toast: { kind: 'error', message: result.reason } });
          }
        }
      }
      setPending(null);
    }
    if (drag?.kind === 'marquee' && marquee) {
      const ax = Math.min(marquee.x0, marquee.x1);
      const ay = Math.min(marquee.y0, marquee.y1);
      const bx = Math.max(marquee.x0, marquee.x1);
      const by = Math.max(marquee.y0, marquee.y1);
      if (Math.abs(bx - ax) > 3 || Math.abs(by - ay) > 3) {
        const hit: string[] = [];
        if (graph) {
          for (const n of graph.nodes) {
            const h = layouts.get(n.id)?.height ?? 104;
            const sx = n.position.x * viewport.scale + viewport.x;
            const sy = n.position.y * viewport.scale + viewport.y;
            const ex = sx + NODE_WIDTH * viewport.scale;
            const ey = sy + h * viewport.scale;
            if (sx < bx && ex > ax && sy < by && ey > ay) hit.push(n.id);
          }
          for (const c of graph.controls ?? []) {
            const sx = c.position.x * viewport.scale + viewport.x;
            const sy = c.position.y * viewport.scale + viewport.y;
            const ex = sx + NODE_WIDTH * viewport.scale;
            const ey = sy + (NODE_HEADER + 36 + 18) * viewport.scale;
            if (sx < bx && ex > ax && sy < by && ey > ay) hit.push(c.id);
          }
        }
        setSelection(hit, []);
      }
      setMarquee(null);
    }
    if (drag?.kind === 'node' && dragOffset) {
      moveNodes(drag.nodeIds, dragOffset.dx, dragOffset.dy);
      setDragOffset(null);
    }
  };

  const onNodePointerDown = (e: React.PointerEvent, nodeId: string) => {
    e.stopPropagation();
    containerRef.current?.focus();
    if (mode === 'builtin') {
      setSelection([nodeId], []);
      return;
    }
    if (e.button !== 0) return;
    const already = selection.nodes.includes(nodeId);
    const ids = already ? selection.nodes : [nodeId];
    setSelection(ids, []);
    dragRef.current = {
      kind: 'node',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewX: viewport.x,
      startViewY: viewport.y,
      nodeIds: ids,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onOutputPointerDown = (e: React.PointerEvent, nodeId: string, port: string) => {
    e.stopPropagation();
    if (mode === 'builtin') {
      useWorkflowStore.setState({
        toast: { kind: 'error', message: '内置链只读：创建副本后才能改连线' },
      });
      return;
    }
    if (!graph) return;
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const layout = layouts.get(nodeId)!;
    const p = layout.outputs.find((o) => o.port === port);
    if (!p) return;
    const world = toWorld(e.clientX, e.clientY);
    setPending({ from: { nodeId, port }, x: world.x, y: world.y });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  const onControlFlowPointerDown = (e: React.PointerEvent, controlId: string, port: string) => {
    e.stopPropagation();
    if (mode === 'builtin') {
      useWorkflowStore.setState({
        toast: { kind: 'error', message: '内置链只读：创建副本后才能改控制流' },
      });
      return;
    }
    const world = toWorld(e.clientX, e.clientY);
    setPending({ from: { nodeId: controlId, port }, x: world.x, y: world.y });
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  const onEdgePointerDown = (e: React.PointerEvent, edgeId: string) => {
    e.stopPropagation();
    containerRef.current?.focus();
    setSelection([], [edgeId]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      if (graph) setSelection(graph.nodes.map((n) => n.id), []);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelection();
      return;
    }
    if (e.key === 'Escape') {
      setPending(null);
      setSelection([], []);
    }
  };

  const selectedEdges = new Set(selection.edges);
  const selectedNodes = new Set(selection.nodes);

  if (!graph) {
    return (
      <div className="flex h-full items-center justify-center text-[11px] text-on-surface-variant">
        没有打开的工作流
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className="relative h-full w-full overflow-hidden bg-surface outline-none"
      data-graph-canvas="true"
      style={{
        backgroundImage:
          'radial-gradient(circle, rgba(120,130,140,0.28) 1px, transparent 1px)',
        backgroundSize: `${Math.max(8, 20 * viewport.scale)}px ${Math.max(8, 20 * viewport.scale)}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        cursor: spaceRef.current ? 'grab' : 'default',
      }}
      onWheel={onWheel}
      onPointerDown={onCanvasPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        e.preventDefault();
        const tool = e.dataTransfer.getData('application/x-minigis-tool');
        if (!tool) return;
        const world = toWorld(e.clientX, e.clientY);
        useWorkflowStore.getState().addNode(tool, { x: Math.max(0, world.x), y: Math.max(0, world.y) });
      }}
      data-testid="graph-canvas"
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}
      >
        <GraphEdges
          nodes={graph.nodes}
          edges={graph.edges}
          controls={graph.controls ?? []}
          flowEdges={graph.flowEdges ?? []}
          layouts={layouts}
          selectedEdgeIds={[...selectedEdges]}
          pending={pending}
          onEdgePointerDown={onEdgePointerDown}
          width={WORLD_W}
          height={WORLD_H}
        />
        {graph.nodes.map((n) => {
          const stats = issuesByNode.get(n.id);
          const dragging = dragRef.current?.kind === 'node' && dragRef.current.nodeIds.includes(n.id);
          return (
            <div
              key={n.id}
              style={
                dragging && dragOffset
                  ? { transform: `translate(${dragOffset.dx}px, ${dragOffset.dy}px)` }
                  : undefined
              }
              className="absolute left-0 top-0"
            >
              <GraphNode
                node={n}
                layout={layouts.get(n.id)!}
                selected={selectedNodes.has(n.id)}
                errors={stats?.errors ?? 0}
                warns={stats?.warns ?? 0}
                onNodePointerDown={onNodePointerDown}
                onOutputPointerDown={onOutputPointerDown}
                onBindingChange={(nodeId, port, layerId) => setBinding(nodeId, port, layerId)}
              />
            </div>
          );
        })}
        {(graph.controls ?? []).map((c) => {
          const stats = issuesByNode.get(c.id);
          const dragging = dragRef.current?.kind === 'node' && dragRef.current.nodeIds.includes(c.id);
          return (
            <div
              key={c.id}
              style={
                dragging && dragOffset
                  ? { transform: `translate(${dragOffset.dx}px, ${dragOffset.dy}px)` }
                  : undefined
              }
              className="absolute left-0 top-0"
            >
              <ControlNodeView
                control={c}
                selected={selectedNodes.has(c.id)}
                errors={stats?.errors ?? 0}
                warns={stats?.warns ?? 0}
                labelOfFact={(ref) => {
                  const dot = ref.lastIndexOf('.');
                  const nodeId = dot > 0 ? ref.slice(0, dot) : '';
                  const node = graph.nodes.find((n) => n.id === nodeId);
                  return node ? `${node.title}·${factLabel(ref, node.tool)}` : factLabel(ref);
                }}
                onPointerDown={onNodePointerDown}
                onFlowPortPointerDown={onControlFlowPointerDown}
              />
            </div>
          );
        })}
      </div>

      {marquee && (
        <div
          className="pointer-events-none absolute border border-primary/70 bg-primary/10"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
          }}
        />
      )}

      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded border border-outline-variant bg-surface/95 px-1 py-0.5 shadow-sm">
        <button
          type="button"
          className="rounded px-1.5 text-[11px] text-on-surface-variant hover:bg-surface-container-high"
          onClick={() => zoomAt((containerRef.current?.getBoundingClientRect().left ?? 0) + size.w / 2, (containerRef.current?.getBoundingClientRect().top ?? 0) + size.h / 2, 1.2)}
          title="放大"
        >
          ＋
        </button>
        <span className="w-9 text-center text-[10px] text-on-surface-variant">{Math.round(viewport.scale * 100)}%</span>
        <button
          type="button"
          className="rounded px-1.5 text-[11px] text-on-surface-variant hover:bg-surface-container-high"
          onClick={() => zoomAt((containerRef.current?.getBoundingClientRect().left ?? 0) + size.w / 2, (containerRef.current?.getBoundingClientRect().top ?? 0) + size.h / 2, 1 / 1.2)}
          title="缩小"
        >
          －
        </button>
        <button
          type="button"
          className="rounded border border-outline-variant px-1.5 text-[10px] text-on-surface-variant hover:bg-surface-container-high"
          onClick={fitView}
        >
          适应
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-2 left-2 text-[9px] text-on-surface-variant">
        {mode === 'builtin' ? '内置链只读 · 可改参数/数据锚 · 结构编辑请先创建副本' : '左键框选 · 中键/空格平移 · 滚轮缩放 · Delete 删除'}
      </div>
    </div>
  );
}

export function edgeEndpoints(
  graph: { nodes: { id: string }[] },
  edge: WorkflowEdge
): { from: string; to: string } {
  return { from: edge.from.nodeId, to: edge.to.nodeId };
}

export default GraphCanvas;
