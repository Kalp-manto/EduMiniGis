/**
 * 节点几何（画布与连线共用，纯函数）
 *
 * 节点用 DOM 渲染，但边的端点必须与 DOM 像素严格对齐，所以行高/头部高度
 * 只能有一份来源。端口不落库，按 toolCatalog 的顺序生成。
 */
import type { WorkflowEdge, WorkflowNode } from './types';
import { bindingKey } from './types';
import { toolSpec } from '../toolCatalog';
import { NODE_WIDTH } from './layout';

export { NODE_WIDTH };
export const NODE_HEADER = 30;
export const PORT_ROW = 18;
export const ANCHOR_ROW = 22;
export const NODE_FOOTER = 18;
export const NODE_PADDING = 8;

export interface PortLayout {
  port: string;
  label: string;
  kind: string;
  required: boolean;
  connected: boolean;
  bound: string | null;
  y: number;
}

export interface NodeLayout {
  height: number;
  inputs: PortLayout[];
  outputs: PortLayout[];
  /** 未连线的输入（必填 + 可选）→ 外部数据锚 */
  anchors: PortLayout[];
}

export function layoutOfNode(
  node: WorkflowNode,
  edges: WorkflowEdge[],
  bindings: Record<string, string>
): NodeLayout {
  const spec = toolSpec(node.tool);
  const inputs: PortLayout[] = [];
  const outputs: PortLayout[] = [];
  const anchors: PortLayout[] = [];
  if (!spec) return { height: NODE_HEADER + PORT_ROW + NODE_FOOTER, inputs, outputs, anchors };

  Object.entries(spec.inputs).forEach(([port, req], i) => {
    const connected = edges.some((e) => e.to.nodeId === node.id && e.to.port === port);
    const bound = bindings[bindingKey(node.id, port)] ?? null;
    const p: PortLayout = {
      port,
      label: req.label,
      kind: req.kind,
      required: req.required,
      connected,
      bound,
      y: NODE_HEADER + i * PORT_ROW + PORT_ROW / 2,
    };
    inputs.push(p);
    if (!connected) anchors.push(p);
  });
  spec.outputs.forEach((o, i) => {
    outputs.push({
      port: o.slot,
      label: o.name,
      kind: o.kind,
      required: true,
      connected: edges.some((e) => e.from.nodeId === node.id && e.from.port === o.slot),
      bound: null,
      y: NODE_HEADER + i * PORT_ROW + PORT_ROW / 2,
    });
  });
  const rows = Math.max(inputs.length, outputs.length, 1);
  const anchorRows = anchors.length;
  const height =
    NODE_HEADER + rows * PORT_ROW + NODE_FOOTER + (anchorRows ? anchorRows * ANCHOR_ROW + 4 : 0) + NODE_PADDING;
  return { height, inputs, outputs, anchors };
}

/** 端口中心点（世界坐标） */
export function portPoint(
  node: WorkflowNode,
  layout: NodeLayout,
  side: 'in' | 'out',
  port: string
): { x: number; y: number } | null {
  const list = side === 'in' ? layout.inputs : layout.outputs;
  const p = list.find((v) => v.port === port);
  if (!p) return null;
  return { x: node.position.x + (side === 'in' ? 0 : NODE_WIDTH), y: node.position.y + p.y };
}
