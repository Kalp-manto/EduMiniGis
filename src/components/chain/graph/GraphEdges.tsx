/**
 * 边层（SVG）：贝塞尔连线 + 拖拽中的临时线 + 控制流边（虚线）。
 * 与节点共用 geometry.ts 的端口坐标，保证 DOM 与 SVG 对齐。
 * 流边不占数据端口：起点是控制节点的流出口，终点是目标节点左上角的流入口。
 */
import React from 'react';
import type { ControlNode, FlowEdge, WorkflowEdge, WorkflowNode } from '../../../chain/graph/types';
import type { NodeLayout } from '../../../chain/graph/geometry';
import { NODE_HEADER, portPoint } from '../../../chain/graph/geometry';
import { controlPortPoint } from '../../../chain/graph/control';

interface GraphEdgesProps {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  controls: ControlNode[];
  flowEdges: FlowEdge[];
  layouts: Map<string, NodeLayout>;
  selectedEdgeIds: string[];
  pending: { from: { nodeId: string; port: string }; x: number; y: number } | null;
  onEdgePointerDown: (e: React.PointerEvent, edgeId: string) => void;
  width: number;
  height: number;
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = Math.max(36, Math.abs(b.x - a.x) * 0.45);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

export function GraphEdges({
  nodes,
  edges,
  controls,
  flowEdges,
  layouts,
  selectedEdgeIds,
  pending,
  onEdgePointerDown,
  width,
  height,
}: GraphEdgesProps) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const controlById = new Map(controls.map((c) => [c.id, c]));
  const selected = new Set(selectedEdgeIds);
  const inPointOf = (nodeId: string): { x: number; y: number } | null => {
    const node = byId.get(nodeId);
    if (node) return { x: node.position.x, y: node.position.y + NODE_HEADER / 2 };
    const ctrl = controlById.get(nodeId);
    if (ctrl) return { x: ctrl.position.x, y: ctrl.position.y + NODE_HEADER / 2 };
    return null;
  };

  return (
    <svg className="pointer-events-none absolute left-0 top-0" width={width} height={height}>
      {edges.map((e) => {
        const from = byId.get(e.from.nodeId);
        const to = byId.get(e.to.nodeId);
        if (!from || !to) return null;
        const a = portPoint(from, layouts.get(from.id)!, 'out', e.from.port);
        const b = portPoint(to, layouts.get(to.id)!, 'in', e.to.port);
        if (!a || !b) return null;
        const d = curve(a, b);
        const isSel = selected.has(e.id);
        return (
          <g key={e.id}>
            <path
              d={d}
              className="pointer-events-auto cursor-pointer"
              stroke="transparent"
              strokeWidth={12}
              fill="none"
              onPointerDown={(ev) => onEdgePointerDown(ev, e.id)}
            />
            <path
              d={d}
              stroke={isSel ? 'rgb(var(--primary, 37 99 235))' : 'currentColor'}
              className={isSel ? 'text-primary' : 'text-outline'}
              strokeWidth={isSel ? 2.4 : 1.6}
              fill="none"
              markerEnd="url(#graph-arrow)"
            />
          </g>
        );
      })}
      {flowEdges.map((e) => {
        const ctrl = controlById.get(e.from.nodeId);
        if (!ctrl) return null;
        const a = controlPortPoint(ctrl, e.from.port);
        const b = inPointOf(e.to.nodeId);
        if (!a || !b) return null;
        const d = curve(a, b);
        const isSel = selected.has(e.id);
        const label =
          e.from.port === 'true' ? '是' : e.from.port === 'false' ? '否' : e.from.port === 'body' ? '循环体' : e.from.port === 'next' ? '继续' : '';
        return (
          <g key={e.id}>
            <path
              d={d}
              className="pointer-events-auto cursor-pointer"
              stroke="transparent"
              strokeWidth={12}
              fill="none"
              onPointerDown={(ev) => onEdgePointerDown(ev, e.id)}
            />
            <path
              d={d}
              stroke={isSel ? 'rgb(var(--primary, 37 99 235))' : 'currentColor'}
              className={isSel ? 'text-primary' : 'text-primary/50'}
              strokeWidth={isSel ? 2.2 : 1.4}
              strokeDasharray="5 3"
              fill="none"
              markerEnd="url(#graph-arrow-flow)"
            />
            {label && (
              <text
                x={(a.x + b.x) / 2}
                y={(a.y + b.y) / 2 - 4}
                className="fill-current text-primary"
                fontSize={9}
                textAnchor="middle"
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
      {pending &&
        (() => {
          const ctrl = controlById.get(pending.from.nodeId);
          const node = byId.get(pending.from.nodeId);
          const a = ctrl
            ? controlPortPoint(ctrl, pending.from.port)
            : node
              ? portPoint(node, layouts.get(node.id)!, 'out', pending.from.port)
              : null;
          if (!a) return null;
          return (
            <path
              d={curve(a, { x: pending.x, y: pending.y })}
              className="text-primary"
              stroke="currentColor"
              strokeDasharray="4 4"
              strokeWidth={1.6}
              fill="none"
            />
          );
        })()}
      <defs>
        <marker id="graph-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" className="text-outline" />
        </marker>
        <marker id="graph-arrow-flow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" className="text-primary/60" />
        </marker>
      </defs>
    </svg>
  );
}

export default GraphEdges;
