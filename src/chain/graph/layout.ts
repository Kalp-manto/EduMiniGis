/**
 * 分层自动布局（纯函数）
 *
 * 算法：拓扑最长路径分层（左→右）+ 层内重心排序 2 轮。
 * 不引入力导向/径向布局，保证同一输入重复执行结果完全一致（确定性）。
 * 有环时：无法分层的节点统一落在第 0 层，由校验环节报 R14。
 */
import type { WorkflowEdge, WorkflowNode } from './types';

export const NODE_WIDTH = 208;
export const NODE_HEIGHT = 104;
export const COL_GAP = 88;
export const ROW_GAP = 28;

export interface LayoutOptions {
  originX?: number;
  originY?: number;
  nodeWidth?: number;
  nodeHeight?: number;
  colGap?: number;
  rowGap?: number;
  /**
   * 节点实际高度（含端口行 / 外部数据锚）。不传则一律按 nodeHeight 估。
   * 端口数不同的节点高度差很大（68~130），固定高度会让同列节点互相压住。
   */
  heightOf?: (node: WorkflowNode) => number;
  /**
   * 一行最多放几列。超出则折到下一带（band），避免线性长链把节点排到画布外、
   * 而纵向大片空白闲置。不传即不折行（老行为）。
   */
  maxColumns?: number;
}

/** 用 Kahn 分层：layer[v] = max(layer[u] + 1)。返回层号；环上节点层号为 -1 */
export function computeLayers(nodes: WorkflowNode[], edges: WorkflowEdge[]): Map<string, number> {
  const ids = nodes.map((n) => n.id);
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  const valid = new Set(ids);
  for (const e of edges) {
    if (!valid.has(e.from.nodeId) || !valid.has(e.to.nodeId)) continue;
    indegree.set(e.to.nodeId, (indegree.get(e.to.nodeId) ?? 0) + 1);
    out.get(e.from.nodeId)!.push(e.to.nodeId);
  }
  const layer = new Map<string, number>();
  const queue = [...ids].filter((id) => (indegree.get(id) ?? 0) === 0).sort();
  for (const id of queue) layer.set(id, 0);
  const pending = new Map(indegree);
  while (queue.length) {
    const id = queue.shift()!;
    const base = layer.get(id) ?? 0;
    for (const next of out.get(id) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, base + 1));
      const left = (pending.get(next) ?? 1) - 1;
      pending.set(next, left);
      if (left === 0) queue.push(next);
    }
  }
  // 环上节点：层号记为 -1，布局时并入第 0 层
  for (const id of ids) if (!layer.has(id)) layer.set(id, -1);
  return layer;
}

function groupByLayer(nodes: WorkflowNode[], layer: Map<string, number>): Map<number, string[]> {
  const groups = new Map<number, string[]>();
  for (const n of nodes) {
    const raw = layer.get(n.id) ?? 0;
    const l = raw < 0 ? 0 : raw;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l)!.push(n.id);
  }
  return groups;
}

function barycenterOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  groups: Map<number, string[]>,
  layers: number[]
): Map<string, number> {
  const order = new Map<string, number>();
  const seq = (list: string[]) => list.forEach((id, i) => order.set(id, i));
  for (const l of layers) seq(groups.get(l) ?? []);
  const preds = new Map<string, string[]>();
  for (const e of edges) {
    if (!preds.has(e.to.nodeId)) preds.set(e.to.nodeId, []);
    preds.get(e.to.nodeId)!.push(e.from.nodeId);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (let round = 0; round < 2; round++) {
    for (const l of layers) {
      const list = groups.get(l) ?? [];
      const scored = list.map((id, i) => {
        const ps = preds.get(id) ?? [];
        const known = ps.map((p) => order.get(p)).filter((v): v is number => v !== undefined);
        const bary = known.length ? known.reduce((s, v) => s + v, 0) / known.length : i;
        return { id, bary, tie: byId.get(id)?.position.y ?? 0, i };
      });
      scored.sort((a, b) => a.bary - b.bary || a.tie - b.tie || a.id.localeCompare(b.id));
      groups.set(
        l,
        scored.map((s) => s.id)
      );
      seq(groups.get(l) ?? []);
    }
  }
  return order;
}

/** 返回带新坐标的节点副本；输入不被修改 */
export function layeredLayout(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  options: LayoutOptions = {}
): WorkflowNode[] {
  const nodeWidth = options.nodeWidth ?? NODE_WIDTH;
  const nodeHeight = options.nodeHeight ?? NODE_HEIGHT;
  const colGap = options.colGap ?? COL_GAP;
  const rowGap = options.rowGap ?? ROW_GAP;
  const originX = options.originX ?? 40;
  const originY = options.originY ?? 40;

  const layer = computeLayers(nodes, edges);
  const groups = groupByLayer(nodes, layer);
  const layers = [...groups.keys()].sort((a, b) => a - b);
  barycenterOrder(nodes, edges, groups, layers);

  const heightOf = (node: WorkflowNode) => Math.max(1, options.heightOf?.(node) ?? nodeHeight);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const columnHeight = (list: string[]) => {
    let sum = 0;
    list.forEach((id, i) => {
      const n = byId.get(id);
      sum += (n ? heightOf(n) : nodeHeight) + (i ? rowGap : 0);
    });
    return sum;
  };

  // 列 → 带：一行放不下就折到下一带，纵向空间才用得上。
  // 奇数带反向排列（蛇形），让相邻两层的连线尽量是一段落差，而不是横穿整幅。
  const maxColumns = Math.max(1, Math.floor(options.maxColumns ?? Number.POSITIVE_INFINITY));
  const bandOf = (l: number) => Math.floor(l / maxColumns);
  const layersInBand = new Map<number, number[]>();
  for (const l of layers) {
    const b = bandOf(l);
    if (!layersInBand.has(b)) layersInBand.set(b, []);
    layersInBand.get(b)!.push(l);
  }
  const bandGap = rowGap * 2;
  const bandHeight = new Map<number, number>();
  const bandTop = new Map<number, number>();
  for (const [b, ls] of layersInBand) {
    bandHeight.set(b, Math.max(...ls.map((l) => columnHeight(groups.get(l) ?? []))));
  }
  let cursor = originY;
  for (const b of [...bandHeight.keys()].sort((a, c) => a - c)) {
    bandTop.set(b, cursor);
    cursor += (bandHeight.get(b) ?? 0) + bandGap;
  }

  const positions = new Map<string, { x: number; y: number }>();
  for (const [band, ls] of layersInBand) {
    ls.forEach((l, idx) => {
      const list = groups.get(l) ?? [];
      const reversed = band % 2 === 1;
      const visualCol = reversed ? ls.length - 1 - idx : idx;
      // 带内垂直居中：短列相对该带最高列居中，视觉更稳定
      const offset = ((bandHeight.get(band) ?? 0) - columnHeight(list)) / 2;
      let y = (bandTop.get(band) ?? originY) + offset;
      list.forEach((id) => {
        const n = byId.get(id);
        positions.set(id, {
          x: originX + visualCol * (nodeWidth + colGap),
          y,
        });
        y += (n ? heightOf(n) : nodeHeight) + rowGap;
      });
    });
  }
  return nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? { ...n.position } }));
}

/** 便于测试：布局签名字符串（层号 + 层内顺序） */
export function layoutSignature(nodes: WorkflowNode[], edges: WorkflowEdge[]): string {
  const layer = computeLayers(nodes, edges);
  const groups = groupByLayer(nodes, layer);
  const layers = [...groups.keys()].sort((a, b) => a - b);
  barycenterOrder(nodes, edges, groups, layers);
  return layers
    .map((l) => `${l}:${(groups.get(l) ?? []).join(',')}`)
    .join('|');
}
