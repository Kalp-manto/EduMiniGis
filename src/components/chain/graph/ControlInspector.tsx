/**
 * 控制节点检查器：条件的结构化谓词编辑 / 合流方式 / 循环次数与命名策略。
 *
 * 条件只能从「上游节点已声明的事实」里选，没有自由文本表达式输入框，
 * 因此不存在 eval 与注入面；比较值只是字面量。
 */
import React from 'react';
import type { ControlNode, GraphIssue, WorkflowGraph } from '../../../chain/graph/types';
import type { PredicateCmp, PredicateLeaf } from '../../../chain/types';
import { CONTROL_KIND_LABEL, upstreamFactSources } from '../../../chain/graph/control';
import { factsOfTool } from '../../../chain/control/facts';
import { useWorkflowStore } from '../../../chain/workflowStore';

interface Props {
  control: ControlNode;
  graph: WorkflowGraph;
  readOnly: boolean;
  issues: GraphIssue[];
}

const CMPS: Array<{ value: PredicateCmp; label: string }> = [
  { value: '>', label: '>' },
  { value: '>=', label: '≥' },
  { value: '<', label: '<' },
  { value: '<=', label: '≤' },
  { value: '==', label: '=' },
  { value: '!=', label: '≠' },
  { value: 'truthy', label: '为真' },
  { value: 'falsy', label: '为假' },
];

const inputCls =
  'w-full rounded border border-outline-variant bg-surface px-1 py-0.5 text-[10px] text-on-surface disabled:opacity-60';

export function ControlInspector({ control, graph, readOnly, issues }: Props) {
  const setControlPatch = useWorkflowStore((s) => s.setControlPatch);
  const removeSelection = useWorkflowStore((s) => s.removeSelection);
  const sources = upstreamFactSources(graph, control.id);
  const factOptions = sources.flatMap((src) =>
    factsOfTool(src.tool).map((f) => ({
      value: `${src.nodeId}.${f.key}`,
      label: `${src.title} · ${f.label}${f.hint ? `（${f.hint}）` : ''}`,
    }))
  );
  const predicate = control.predicate ?? { op: 'and' as const, children: [] as PredicateLeaf[] };
  const patchPredicate = (next: typeof predicate) => setControlPatch(control.id, { predicate: next });
  const patchLeaf = (index: number, patch: Partial<PredicateLeaf>) =>
    patchPredicate({
      ...predicate,
      children: predicate.children.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    });

  return (
    <div className="space-y-2">
      <label className="block text-[10px] text-on-surface-variant">
        控制节点标题
        <input
          value={control.title}
          disabled={readOnly}
          onChange={(e) => setControlPatch(control.id, { title: e.target.value })}
          className={`mt-0.5 ${inputCls}`}
          data-testid={`control-title-${control.id}`}
        />
      </label>
      <div className="rounded bg-surface-container-high p-1.5 text-[9px] leading-relaxed text-on-surface-variant">
        <div>类型：{CONTROL_KIND_LABEL[control.kind]}</div>
        <div>id：{control.id}</div>
        <div className="mt-0.5">
          {control.kind === 'condition'
            ? '条件只读取上游执行器声明的事实；事实缺失时默认停止，不会被当作 false。'
            : control.kind === 'merge'
              ? '合流只做流同步，不合并数据；数据连接请走各自的端口。'
              : '循环体是容器：每轮输出图层名追加「#轮次」，缓存按轮次隔离。'}
        </div>
      </div>

      {control.kind === 'condition' && (
        <>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-on-surface-variant">条件</span>
              <select
                value={predicate.op}
                disabled={readOnly}
                onChange={(e) => patchPredicate({ ...predicate, op: e.target.value === 'or' ? 'or' : 'and' })}
                className="rounded border border-outline-variant bg-surface px-1 py-0.5 text-[9px] text-on-surface"
                data-testid={`control-op-${control.id}`}
              >
                <option value="and">全部满足（且）</option>
                <option value="or">任一满足（或）</option>
              </select>
            </div>
            {predicate.children.map((leaf, i) => (
              <div key={i} className="rounded bg-surface-container-high p-1">
                <select
                  value={leaf.fact}
                  disabled={readOnly}
                  onChange={(e) => patchLeaf(i, { fact: e.target.value })}
                  className="mb-1 w-full rounded border border-outline-variant bg-surface px-1 py-0.5 text-[9px] text-on-surface"
                  data-testid={`control-fact-${control.id}-${i}`}
                >
                  <option value="">选择事实…</option>
                  {factOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  <select
                    value={leaf.cmp}
                    disabled={readOnly}
                    onChange={(e) => patchLeaf(i, { cmp: e.target.value as PredicateCmp })}
                    className="w-16 rounded border border-outline-variant bg-surface px-1 py-0.5 text-[9px] text-on-surface"
                  >
                    {CMPS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  {leaf.cmp !== 'truthy' && leaf.cmp !== 'falsy' && (
                    <input
                      value={leaf.value ?? ''}
                      disabled={readOnly}
                      onChange={(e) => patchLeaf(i, { value: e.target.value })}
                      placeholder="比较值"
                      className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-1 py-0.5 text-[9px] text-on-surface"
                      data-testid={`control-value-${control.id}-${i}`}
                    />
                  )}
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => patchPredicate({ ...predicate, children: predicate.children.filter((_, k) => k !== i) })}
                    className="rounded border border-outline-variant px-1 text-[9px] text-on-surface-variant disabled:opacity-40"
                    title="删除这条事实"
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
            {!factOptions.length && (
              <div className="rounded bg-amber-500/10 px-1 py-0.5 text-[9px] leading-relaxed text-amber-700">
                该条件上游还没有可声明事实的节点：先把条件放到数据节点下游，或先连一条流边。
              </div>
            )}
            <button
              type="button"
              disabled={readOnly || !factOptions.length}
              onClick={() =>
                patchPredicate({
                  ...predicate,
                  children: [...predicate.children, { fact: factOptions[0].value, cmp: '>', value: '0' }],
                })
              }
              className="w-full rounded border border-outline-variant px-1 py-0.5 text-[9px] text-on-surface-variant disabled:opacity-40"
              data-testid={`control-add-leaf-${control.id}`}
            >
              + 添加事实
            </button>
          </div>
          <label className="block text-[10px] text-on-surface-variant">
            条件不满足时
            <select
              value={control.onFalse ?? 'skip'}
              disabled={readOnly}
              onChange={(e) => setControlPatch(control.id, { onFalse: e.target.value as ControlNode['onFalse'] })}
              className={`mt-0.5 ${inputCls}`}
            >
              <option value="skip">走「否」分支（默认）</option>
              <option value="stop">整链停止</option>
              <option value="warn">仅告警后继续走「否」</option>
            </select>
          </label>
          <label className="block text-[10px] text-on-surface-variant">
            事实缺失时
            <select
              value={control.onUnknown ?? 'stop'}
              disabled={readOnly}
              onChange={(e) => setControlPatch(control.id, { onUnknown: e.target.value as ControlNode['onUnknown'] })}
              className={`mt-0.5 ${inputCls}`}
            >
              <option value="stop">停止并说明（默认）</option>
              <option value="false">按「否」处理</option>
            </select>
          </label>
        </>
      )}

      {control.kind === 'merge' && (
        <label className="block text-[10px] text-on-surface-variant">
          合流方式
          <select
            value={control.mergeMode ?? 'and'}
            disabled={readOnly}
            onChange={(e) => setControlPatch(control.id, { mergeMode: e.target.value as ControlNode['mergeMode'] })}
            className={`mt-0.5 ${inputCls}`}
            data-testid={`control-merge-mode-${control.id}`}
          >
            <option value="and">全部入流激活才继续</option>
            <option value="or">任一入流激活即继续</option>
          </select>
        </label>
      )}

      {control.kind === 'loop' && (
        <>
          <label className="block text-[10px] text-on-surface-variant">
            循环次数（1–20）
            <input
              type="number"
              min={1}
              max={20}
              value={control.loopCount ?? '1'}
              disabled={readOnly}
              onChange={(e) => setControlPatch(control.id, { loopCount: e.target.value })}
              className={`mt-0.5 ${inputCls}`}
              data-testid={`control-loop-count-${control.id}`}
            />
          </label>
          <label className="block text-[10px] text-on-surface-variant">
            每轮产出
            <select
              value={control.accumulate ?? 'separate'}
              disabled={readOnly}
              onChange={(e) => setControlPatch(control.id, { accumulate: e.target.value as ControlNode['accumulate'] })}
              className={`mt-0.5 ${inputCls}`}
              data-testid={`control-loop-accumulate-${control.id}`}
            >
              <option value="separate">每轮保留（原名 #1、#2…）</option>
              <option value="last-only">只保留最后一轮</option>
            </select>
          </label>
        </>
      )}

      {issues.length > 0 && (
        <div className="space-y-0.5">
          <div className="text-[10px] font-semibold text-on-surface-variant">本节点问题</div>
          {issues.map((i) => (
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
        disabled={readOnly}
        className="mt-1 w-full rounded border border-error/40 px-1.5 py-0.5 text-[10px] text-error disabled:opacity-50"
      >
        删除控制节点
      </button>
    </div>
  );
}

export default ControlInspector;
