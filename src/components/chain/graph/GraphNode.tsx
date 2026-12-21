/**
 * 图节点（DOM 层）：标题 / 输入端口 / 输出端口 / 外部数据锚 / 状态徽标。
 * 只负责显示与事件上报，所有状态变更走 workflowStore。
 */
import React from 'react';
import { useAppStore } from '../../../hooks/useAppStore';
import { layerMatchesRequirement } from '../../../chain/validate';
import type { DataRequirement } from '../../../chain/types';
import type { WorkflowNode } from '../../../chain/graph/types';
import type { NodeLayout } from '../../../chain/graph/geometry';
import { ANCHOR_ROW, NODE_HEADER, NODE_WIDTH, PORT_ROW } from '../../../chain/graph/geometry';
import { toolSpec } from '../../../chain/toolCatalog';
import { SLOT_KIND_LABEL } from '../../../chain/graph/ports';
import { ThemedIcon } from '../../../ui/FlatIcon';
import { useChainStore } from '../../../chain/chainStore';
import { useWorkflowStore } from '../../../chain/workflowStore';

interface GraphNodeProps {
  node: WorkflowNode;
  layout: NodeLayout;
  selected: boolean;
  errors: number;
  warns: number;
  dimmed?: boolean;
  onNodePointerDown: (e: React.PointerEvent, nodeId: string) => void;
  onOutputPointerDown: (e: React.PointerEvent, nodeId: string, port: string) => void;
  onBindingChange: (nodeId: string, port: string, layerId: string | null) => void;
}

const STATUS_STYLE: Record<string, string> = {
  ready: 'border-primary/60',
  helper: 'border-amber-500/50',
  'not-wired': 'border-dashed border-outline-variant',
};

export function GraphNode({
  node,
  layout,
  selected,
  errors,
  warns,
  dimmed,
  onNodePointerDown,
  onOutputPointerDown,
  onBindingChange,
}: GraphNodeProps) {
  const layers = useAppStore((s) => s.layers);
  const spec = toolSpec(node.tool);
  const status = spec?.execStatus ?? 'not-wired';
  const border = errors ? 'border-error' : warns ? 'border-amber-500' : STATUS_STYLE[status] ?? 'border-outline-variant';

  // 执行态：只在"当前面板对应的链"上显示，避免把别的链的状态串到图上
  const activeChainId = useWorkflowStore((s) => (s.mode === 'builtin' ? s.builtinId : s.graph?.id));
  const stepRt = useChainStore((s) => (s.chainId === activeChainId ? s.runtime?.steps[node.id] : undefined));
  const runStatus = stepRt?.status;
  const runBadge =
    runStatus === 'running'
      ? { text: '执行中', cls: 'bg-primary/15 text-primary animate-pulse' }
      : runStatus === 'done'
        ? { text: '完成', cls: 'bg-emerald-500/15 text-emerald-600' }
        : runStatus === 'failed'
          ? { text: '失败', cls: 'bg-error/15 text-error' }
          : runStatus === 'blocked'
            ? { text: '阻塞', cls: 'bg-error/15 text-error' }
            : runStatus === 'skipped'
              ? { text: '跳过', cls: 'bg-surface-container-highest text-on-surface-variant' }
              : null;

  return (
    <div
      className={`absolute select-none rounded-md border bg-surface shadow-md ${border} ${
        selected ? 'ring-2 ring-primary ring-offset-1 ring-offset-surface' : ''
      } ${dimmed ? 'opacity-45' : ''}`}
      style={{ left: node.position.x, top: node.position.y, width: NODE_WIDTH }}
      data-node-id={node.id}
      data-testid={`graph-node-${node.id}`}
      onPointerDown={(e) => onNodePointerDown(e, node.id)}
    >
      <div
        className="flex items-center gap-1 rounded-t-md border-b border-outline-variant bg-surface-container px-2"
        style={{ height: NODE_HEADER }}
      >
        {/* 流入口：只接控制流边（分支/循环从哪里开始），不是数据端口 */}
        <span
          className="-ml-[6px] h-[9px] w-[9px] shrink-0 cursor-crosshair rounded-full border border-primary/60 bg-surface"
          data-flow-port={node.id}
          data-node-id={node.id}
          title="流入口（控制流边落点，不占数据端口）"
          onPointerDown={(e) => e.stopPropagation()}
        />
        <ThemedIcon emoji={spec?.icon ?? '▢'} size={12} />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-on-surface" title={node.title}>
          {node.title}
        </span>
        {runBadge && (
          <span className={`shrink-0 rounded px-1 text-[9px] ${runBadge.cls}`} data-testid={`graph-run-status-${node.id}`}>
            {runBadge.text}
          </span>
        )}
        {errors > 0 && (
          <span className="shrink-0 rounded bg-error/15 px-1 text-[9px] text-error" title={`${errors} 条错误`}>
            {errors}
          </span>
        )}
        {errors === 0 && warns > 0 && (
          <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[9px] text-amber-700" title={`${warns} 条告警`}>
            {warns}
          </span>
        )}
      </div>

      <div className="relative" style={{ minHeight: Math.max(layout.inputs.length, layout.outputs.length, 1) * PORT_ROW }}>
        {layout.inputs.map((p, i) => (
          <div
            key={`in-${p.port}`}
            className="absolute left-0 flex w-[calc(50%-6px)] items-center gap-1"
            style={{ top: i * PORT_ROW, height: PORT_ROW }}
            title={`${p.label} · ${SLOT_KIND_LABEL[p.kind as keyof typeof SLOT_KIND_LABEL] ?? p.kind}`}
          >
            <span
              className={`-ml-[5px] h-[9px] w-[9px] shrink-0 rounded-full border ${
                p.connected ? 'border-primary bg-primary' : 'border-on-surface-variant bg-surface'
              }`}
              data-input-port={p.port}
              data-node-id={node.id}
            />
            <span className="min-w-0 truncate text-[9px] text-on-surface-variant">
              {p.label}
              {!p.required && '（可选）'}
            </span>
          </div>
        ))}
        {layout.outputs.map((p, i) => (
          <div
            key={`out-${p.port}`}
            className="absolute right-0 flex w-[calc(50%-6px)] items-center justify-end gap-1"
            style={{ top: i * PORT_ROW, height: PORT_ROW }}
            title={`${p.label} · ${SLOT_KIND_LABEL[p.kind as keyof typeof SLOT_KIND_LABEL] ?? p.kind}`}
          >
            <span className="min-w-0 truncate text-[9px] text-on-surface-variant">{p.label}</span>
            <span
              className={`-mr-[5px] h-[9px] w-[9px] shrink-0 cursor-crosshair rounded-full border ${
                p.connected ? 'border-primary bg-primary' : 'border-primary bg-surface'
              }`}
              data-output-port={p.port}
              data-node-id={node.id}
              onPointerDown={(e) => onOutputPointerDown(e, node.id, p.port)}
            />
          </div>
        ))}
      </div>

      {layout.anchors.length > 0 && (
        <div className="border-t border-dashed border-outline-variant px-1.5 py-0.5">
          {layout.anchors.map((a, i) => {
            const req: DataRequirement = {
              kind: a.kind as DataRequirement['kind'],
              required: a.required,
              label: a.label,
              hint: '',
            };
            const good = layers.filter((l) => layerMatchesRequirement(l, req).ok);
            const bad = layers.filter((l) => !layerMatchesRequirement(l, req).ok);
            return (
              <div
                key={`anchor-${a.port}`}
                className="flex items-center gap-1"
                style={{ height: ANCHOR_ROW }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span className="shrink-0 text-[9px] text-on-surface-variant" title={a.label}>
                  锚
                </span>
                <select
                  className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-0.5 text-[9px] text-on-surface"
                  value={a.bound ?? ''}
                  onChange={(e) => onBindingChange(node.id, a.port, e.target.value || null)}
                  data-testid={`graph-bind-${node.id}-${a.port}`}
                  title={a.label}
                >
                  <option value="">未绑定 · {a.label}</option>
                  {good.length > 0 && (
                    <optgroup label="可用图层">
                      {good.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {bad.length > 0 && (
                    <optgroup label="类型不匹配（不可选）">
                      {bad.map((l) => (
                        <option key={l.id} value={l.id} disabled>
                          {l.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <span className="shrink-0 text-[8px] text-on-surface-variant">{SLOT_KIND_LABEL[a.kind as keyof typeof SLOT_KIND_LABEL] ?? a.kind}</span>
              </div>
            );
          })}
        </div>
      )}

      <div
        className="flex items-center justify-between border-t border-outline-variant px-1.5 text-[8px] text-on-surface-variant"
        style={{ height: 18 }}
      >
        <span className="truncate">{node.tool}</span>
        <span className={status === 'not-wired' ? 'text-error' : status === 'helper' ? 'text-amber-600' : 'text-primary'}>
          {status === 'ready' ? '可执行' : status === 'helper' ? '辅助' : '未接入'}
        </span>
      </div>
    </div>
  );
}

export default GraphNode;
