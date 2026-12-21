/**
 * 控制节点（画布窄条）：条件 / 合流 / 循环。
 *
 * 与 GraphNode 的区别：
 * - 只有流出口（无数据端口），出口连线走 flowEdges，不参与 kindAccepts；
 * - 左上角的小圆点是「流入口」，供合流 / 分支末端接流边（不占数据端口）；
 * - 运行态从 runtime.controlRuns 读取（不写 runtime.steps，避免污染步骤进度）。
 */
import React from 'react';
import type { ControlNode } from '../../../chain/graph/types';
import type { ChainId, ControlRunState } from '../../../chain/types';
import { CONTROL_ICON, CONTROL_KIND_LABEL, controlOutputs } from '../../../chain/graph/control';
import { describePredicate } from '../../../chain/control/facts';
import { NODE_HEADER, NODE_WIDTH, PORT_ROW } from '../../../chain/graph/geometry';
import { useChainStore } from '../../../chain/chainStore';
import { useWorkflowStore } from '../../../chain/workflowStore';

interface Props {
  control: ControlNode;
  selected: boolean;
  errors: number;
  warns: number;
  labelOfFact: (factRef: string) => string;
  onPointerDown: (e: React.PointerEvent, controlId: string) => void;
  onFlowPortPointerDown: (e: React.PointerEvent, controlId: string, port: string) => void;
}

function badgeOf(run?: ControlRunState): { text: string; cls: string } | null {
  if (!run) return null;
  if (run.status === 'running') {
    return {
      text: run.kind === 'loop' ? `第 ${run.completed ?? 1} 轮` : '判定中',
      cls: 'bg-primary/15 text-primary animate-pulse',
    };
  }
  if (run.status === 'failed') return { text: '失败', cls: 'bg-error/15 text-error' };
  if (run.status === 'skipped') return { text: '跳过', cls: 'bg-surface-container-highest text-on-surface-variant' };
  if (run.kind === 'loop') return { text: `${run.completed ?? 0} 轮`, cls: 'bg-emerald-500/15 text-emerald-600' };
  if (run.kind === 'condition') return { text: run.branch === 'true' ? '是' : '否', cls: 'bg-emerald-500/15 text-emerald-600' };
  return { text: '通过', cls: 'bg-emerald-500/15 text-emerald-600' };
}

export function ControlNodeView({
  control,
  selected,
  errors,
  warns,
  labelOfFact,
  onPointerDown,
  onFlowPortPointerDown,
}: Props) {
  const activeChainId = useWorkflowStore((s) => (s.mode === 'builtin' ? s.builtinId : s.graph?.id));
  const run = useChainStore((s) =>
    s.chainId === (activeChainId as ChainId | null) ? s.runtime?.controlRuns?.[control.id] : undefined
  );
  const badge = badgeOf(run);
  const ports = controlOutputs(control.kind);
  const summary =
    control.kind === 'condition'
      ? describePredicate(control.predicate, labelOfFact)
      : control.kind === 'merge'
        ? control.mergeMode === 'or'
          ? '任一入流激活即继续'
          : '全部入流激活才继续'
        : `× ${control.loopCount ?? '1'}（${control.accumulate === 'last-only' ? '只保留最后一轮' : '每轮保留'}）`;
  const border = errors ? 'border-error' : warns ? 'border-amber-500' : 'border-dashed border-primary/50';
  const rows = Math.max(ports.length, 1);

  return (
    <div
      className={`absolute select-none rounded-md border-2 bg-surface shadow-md ${border} ${
        selected ? 'ring-2 ring-primary ring-offset-1 ring-offset-surface' : ''
      }`}
      style={{ left: control.position.x, top: control.position.y, width: NODE_WIDTH }}
      data-node-id={control.id}
      data-control-kind={control.kind}
      data-testid={`graph-control-${control.id}`}
      onPointerDown={(e) => onPointerDown(e, control.id)}
    >
      <div
        className="flex items-center gap-1 rounded-t bg-primary/5 px-2"
        style={{ height: NODE_HEADER }}
      >
        <span
          className="-ml-[6px] h-[9px] w-[9px] shrink-0 cursor-crosshair rounded-full border border-primary/70 bg-surface"
          data-flow-port={control.id}
          data-node-id={control.id}
          title="流入口（分支末端 / 合流）"
          onPointerDown={(e) => e.stopPropagation()}
        />
        <span className="text-xs text-primary">{CONTROL_ICON[control.kind]}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-on-surface" title={control.title}>
          {control.title}
        </span>
        {badge && (
          <span className={`shrink-0 rounded px-1 text-[9px] ${badge.cls}`} data-testid={`graph-control-status-${control.id}`}>
            {badge.text}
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

      <div className="relative" style={{ minHeight: rows * PORT_ROW }}>
        <div className="absolute left-1.5 right-12 top-0.5 truncate text-[9px] text-on-surface-variant" title={summary}>
          {summary}
        </div>
        {ports.map((p, i) => (
          <div
            key={p.port}
            className="absolute right-0 flex w-[calc(50%-6px)] items-center justify-end gap-1"
            style={{ top: i * PORT_ROW, height: PORT_ROW }}
            title={`流出口：${p.label}`}
          >
            <span className="min-w-0 truncate text-[9px] text-primary">{p.label}</span>
            <span
              className="-mr-[5px] h-[9px] w-[9px] shrink-0 cursor-crosshair rounded-full border border-primary bg-surface"
              data-control-port={p.port}
              data-node-id={control.id}
              onPointerDown={(e) => onFlowPortPointerDown(e, control.id, p.port)}
            />
          </div>
        ))}
      </div>

      <div
        className="flex items-center justify-between border-t border-outline-variant px-1.5 text-[8px] text-on-surface-variant"
        style={{ height: 18 }}
      >
        <span className="truncate">{CONTROL_KIND_LABEL[control.kind]}</span>
        <span className="text-primary">流边</span>
      </div>
    </div>
  );
}

export default ControlNodeView;
