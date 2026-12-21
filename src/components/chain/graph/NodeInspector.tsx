/**
 * 右栏检查器：图信息 / 节点参数 / 端口状态 / 边详情。
 * 参数错误（R6/R7）直接显示在对应控件下方，定位到具体键。
 */
import React from 'react';
import { useWorkflowStore } from '../../../chain/workflowStore';
import { toolSpec } from '../../../chain/toolCatalog';
import { SLOT_KIND_LABEL } from '../../../chain/graph/ports';
import { bindingKey } from '../../../chain/graph/types';
import { AdvancedParamSection } from '../../analysis/AdvancedParamSection';
import ControlInspector from './ControlInspector';

export function NodeInspector() {
  const graph = useWorkflowStore((s) => s.graph);
  const mode = useWorkflowStore((s) => s.mode);
  const selection = useWorkflowStore((s) => s.selection);
  const issues = useWorkflowStore((s) => s.issues);
  const setNodeParam = useWorkflowStore((s) => s.setNodeParam);
  const setNodeTitle = useWorkflowStore((s) => s.setNodeTitle);
  const setBinding = useWorkflowStore((s) => s.setBinding);
  const disconnect = useWorkflowStore((s) => s.disconnect);
  const disconnectFlow = useWorkflowStore((s) => s.disconnectFlow);
  const removeSelection = useWorkflowStore((s) => s.removeSelection);
  const setGraphTitle = useWorkflowStore((s) => s.setGraphTitle);

  if (!graph) {
    return <div className="w-60 shrink-0 border-l border-outline-variant bg-surface-container p-2 text-[10px] text-on-surface-variant">没有打开的工作流</div>;
  }

  const nodeId = selection.nodes.length === 1 ? selection.nodes[0] : null;
  const edgeId = !nodeId && selection.edges.length === 1 ? selection.edges[0] : null;
  const node = nodeId ? graph.nodes.find((n) => n.id === nodeId) : null;
  const control = nodeId && !node ? (graph.controls ?? []).find((c) => c.id === nodeId) ?? null : null;
  const edge = edgeId ? graph.edges.find((e) => e.id === edgeId) : null;
  const flowEdge = edgeId && !edge ? (graph.flowEdges ?? []).find((e) => e.id === edgeId) : null;
  const nodeIssues = node ? issues.filter((i) => i.nodeId === node.id) : [];
  const controlIssues = control ? issues.filter((i) => i.nodeId === control.id) : [];

  return (
    <div className="flex w-60 shrink-0 flex-col border-l border-outline-variant bg-surface-container">
      <div className="border-b border-outline-variant px-2 py-1.5 text-[10px] font-semibold text-on-surface">
        {control
          ? '控制节点'
          : node
            ? '节点'
            : edge || flowEdge
              ? '连线'
              : selection.nodes.length > 1
                ? '多选'
                : '图信息'}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {control && (
          <ControlInspector
            control={control}
            graph={graph}
            readOnly={mode === 'builtin'}
            issues={controlIssues}
          />
        )}

        {!control && !node && !edge && !flowEdge && selection.nodes.length <= 1 && (
          <>
            <label className="block text-[10px] text-on-surface-variant">
              标题
              <input
                value={graph.title}
                disabled={mode === 'builtin'}
                onChange={(e) => setGraphTitle(e.target.value)}
                data-testid="graph-title"
                className="mt-0.5 w-full rounded border border-outline-variant bg-surface px-1 py-0.5 text-[10px] text-on-surface disabled:opacity-60"
              />
            </label>
            <div className="mt-1 text-[9px] leading-relaxed text-on-surface-variant">{graph.goal}</div>
            <div className="mt-2 rounded bg-surface-container-high p-1.5 text-[9px] leading-relaxed text-on-surface-variant">
              <div>节点 {graph.nodes.length} · 连线 {graph.edges.length} · 外部锚 {Object.keys(graph.bindings).length}</div>
              <div className="mt-1">id：{graph.id}</div>
              {graph.builtinOf && <div className="mt-0.5">来源：{graph.builtinOf}</div>}
              <div className="mt-0.5">{mode === 'builtin' ? '内置链只读视图' : '可编辑工作流'}</div>
            </div>
            <div className="mt-2 text-[9px] leading-relaxed text-on-surface-variant">
              提示：点节点查看端口与参数；选中连线可断开；Delete 删除选中项。
            </div>
          </>
        )}

        {selection.nodes.length > 1 && !node && (
          <div className="space-y-1">
            <div className="text-[10px]">已选 {selection.nodes.length} 个节点</div>
            <button
              type="button"
              onClick={removeSelection}
              disabled={mode === 'builtin'}
              className="rounded border border-error/40 px-1.5 py-0.5 text-[10px] text-error disabled:opacity-50"
            >
              删除选中节点
            </button>
          </div>
        )}

        {node && (
          <>
            <label className="block text-[10px] text-on-surface-variant">
              节点标题
              <input
                value={node.title}
                disabled={mode === 'builtin'}
                onChange={(e) => setNodeTitle(node.id, e.target.value)}
                className="mt-0.5 w-full rounded border border-outline-variant bg-surface px-1 py-0.5 text-[10px] text-on-surface disabled:opacity-60"
              />
            </label>
            <div className="mt-1 rounded bg-surface-container-high p-1.5 text-[9px] leading-relaxed text-on-surface-variant">
              <div>工具：{node.tool}</div>
              <div>id：{node.id}</div>
              <div className="mt-0.5">{toolSpec(node.tool)?.summary}</div>
            </div>

            {toolSpec(node.tool)?.params.length ? (
              <div className="mt-2 space-y-1.5">
                <div className="text-[10px] font-semibold text-on-surface-variant">参数</div>
                {toolSpec(node.tool)!.params.filter((spec) => !spec.advanced).map((spec) => {
                  const value = node.params[spec.key] ?? spec.defaultValue ?? spec.default;
                  const paramIssues = nodeIssues.filter((i) => i.port === `param:${spec.key}`);
                  return (
                    <label key={spec.key} className="block rounded bg-surface-container-high p-1.5">
                      <span className="text-[10px] text-on-surface">{spec.label}</span>
                      <div className="mt-0.5">
                        {spec.kind === 'select' ? (
                          <select
                            value={value}
                            onChange={(e) => setNodeParam(node.id, spec.key, e.target.value)}
                            className="w-full rounded border border-outline-variant bg-surface px-1 py-0.5 text-[10px] text-on-surface"
                            data-testid={`graph-param-${node.id}-${spec.key}`}
                          >
                            {(spec.options ?? []).map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={spec.kind === 'number' ? 'number' : 'text'}
                            value={value}
                            min={spec.min}
                            max={spec.max}
                            onChange={(e) => setNodeParam(node.id, spec.key, e.target.value)}
                            className={`w-full rounded border bg-surface px-1 py-0.5 text-[10px] text-on-surface ${
                              paramIssues.length ? 'border-error' : 'border-outline-variant'
                            }`}
                            data-testid={`graph-param-${node.id}-${spec.key}`}
                          />
                        )}
                      </div>
                      {spec.help && <div className="mt-0.5 text-[8px] leading-relaxed text-on-surface-variant">{spec.help}</div>}
                      {paramIssues.map((i) => (
                        <div key={i.rule + i.message} className="mt-0.5 text-[9px] leading-relaxed text-error">
                          {i.rule}：{i.message}
                        </div>
                      ))}
                    </label>
                  );
                })}
                {toolSpec(node.tool)!.params.some((spec) => spec.advanced) && (
                  <AdvancedParamSection
                    toolKey={node.tool}
                    specs={toolSpec(node.tool)!.params}
                    values={Object.fromEntries(
                      toolSpec(node.tool)!.params.map((spec) => [
                        spec.key,
                        node.params[spec.key] ?? spec.defaultValue ?? spec.default,
                      ])
                    )}
                    onChange={(key, value) => setNodeParam(node.id, key, value)}
                  />
                )}
                {nodeIssues
                  .filter((i) => i.port?.startsWith('param:') && toolSpec(node.tool)!.params.some((s) => s.advanced && i.port === `param:${s.key}`))
                  .map((i) => (
                    <div key={i.rule + i.message} className="text-[9px] leading-relaxed text-error">
                      {i.rule}：{i.message}
                    </div>
                  ))}
              </div>
            ) : (
              <div className="mt-2 text-[9px] text-on-surface-variant">该工具没有可调参数。</div>
            )}

            <div className="mt-2 space-y-1">
              <div className="text-[10px] font-semibold text-on-surface-variant">端口</div>
              {Object.entries(toolSpec(node.tool)?.inputs ?? {}).map(([port, req]) => {
                const key = bindingKey(node.id, port);
                const incoming = graph.edges.find((e) => e.to.nodeId === node.id && e.to.port === port);
                const bound = graph.bindings[key];
                return (
                  <div key={port} className="rounded bg-surface-container-high p-1 text-[9px] leading-relaxed">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-on-surface">{req.label}</span>
                      <span className="rounded bg-surface-container-highest px-1 text-on-surface-variant">
                        {SLOT_KIND_LABEL[req.kind]}
                      </span>
                    </div>
                    <div className="text-on-surface-variant">
                      {incoming ? `← ${incoming.from.nodeId}.${incoming.from.port}` : bound ? `外部锚：${bound}` : req.required ? '未连接（必填）' : '未连接（可选）'}
                    </div>
                    {!incoming && bound && (
                      <button
                        type="button"
                        onClick={() => setBinding(node.id, port, null)}
                        className="mt-0.5 rounded border border-outline-variant px-1 text-[8px] text-on-surface-variant hover:bg-surface-container"
                      >
                        清除绑定
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {nodeIssues.length > 0 && (
              <div className="mt-2 space-y-0.5">
                <div className="text-[10px] font-semibold text-on-surface-variant">本节点问题</div>
                {nodeIssues.map((i) => (
                  <div
                    key={`${i.rule}-${i.port ?? ''}-${i.message}`}
                    className={`rounded px-1 py-0.5 text-[9px] leading-relaxed ${
                      i.level === 'error' ? 'bg-error/10 text-error' : 'bg-amber-500/10 text-amber-700'
                    }`}
                  >
                    {i.rule}：{i.message}
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={removeSelection}
              disabled={mode === 'builtin'}
              className="mt-3 w-full rounded border border-error/40 px-1.5 py-0.5 text-[10px] text-error disabled:opacity-50"
            >
              删除节点
            </button>
          </>
        )}

        {edge && (
          <>
            <div className="rounded bg-surface-container-high p-1.5 text-[10px] leading-relaxed text-on-surface">
              <div className="font-semibold">连线</div>
              <div className="mt-0.5 text-[9px] text-on-surface-variant">{edge.id}</div>
              <div className="mt-1">
                {edge.from.nodeId}.{edge.from.port} → {edge.to.nodeId}.{edge.to.port}
              </div>
            </div>
            <button
              type="button"
              onClick={() => disconnect(edge.id)}
              disabled={mode === 'builtin'}
              className="mt-2 w-full rounded border border-error/40 px-1.5 py-0.5 text-[10px] text-error disabled:opacity-50"
            >
              断开连线
            </button>
          </>
        )}
        {flowEdge && (
          <>
            <div className="rounded bg-surface-container-high p-1.5 text-[10px] leading-relaxed text-on-surface">
              <div className="font-semibold">控制流边</div>
              <div className="mt-0.5 text-[9px] text-on-surface-variant">{flowEdge.id}</div>
              <div className="mt-1">
                {flowEdge.from.nodeId}.{flowEdge.from.port} → {flowEdge.to.nodeId}
              </div>
              <div className="mt-0.5 text-[9px] text-on-surface-variant">
                流边只表示控制顺序，不搬运数据，也不占用任何数据端口。
              </div>
            </div>
            <button
              type="button"
              onClick={() => disconnectFlow(flowEdge.id)}
              disabled={mode === 'builtin'}
              className="mt-2 w-full rounded border border-error/40 px-1.5 py-0.5 text-[10px] text-error disabled:opacity-50"
              data-testid="graph-disconnect-flow"
            >
              断开流边
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default NodeInspector;
