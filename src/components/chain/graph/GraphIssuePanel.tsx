/**
 * 问题面板：编辑期校验结果，按严重度分组；点击定位到节点/边。
 */
import React from 'react';
import { useWorkflowStore } from '../../../chain/workflowStore';

export function GraphIssuePanel({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const issues = useWorkflowStore((s) => s.issues);
  const setSelection = useWorkflowStore((s) => s.setSelection);

  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warn');

  const locate = (nodeId: string, edgeId?: string, relatedNodeIds?: string[], relatedEdgeIds?: string[]) => {
    if (relatedNodeIds?.length) {
      setSelection(relatedNodeIds, relatedEdgeIds ?? []);
      return;
    }
    if (edgeId) setSelection([], [edgeId]);
    else if (nodeId && nodeId !== '-') setSelection([nodeId], []);
    else setSelection([], []);
  };

  return (
    <div className="shrink-0 border-t border-outline-variant bg-surface-container">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-1 px-2 py-1 text-left text-[10px] text-on-surface-variant hover:bg-surface-container-high"
      >
        <span className="font-semibold text-on-surface">校验</span>
        <span className={errors.length ? 'text-error' : 'text-emerald-600'}>错误 {errors.length}</span>
        <span className={warns.length ? 'text-amber-700' : ''}>告警 {warns.length}</span>
        <span className="ml-auto">{collapsed ? '展开' : '收起'}</span>
      </button>
      {!collapsed && (
        <div className="max-h-28 overflow-y-auto px-2 pb-1">
          {issues.length === 0 && <div className="py-1 text-[9px] text-emerald-600">结构校验通过，可以编译。</div>}
          {issues.map((i, idx) => (
            <button
              key={`${i.rule}-${i.nodeId}-${i.port ?? ''}-${idx}`}
              type="button"
              onClick={() => locate(i.nodeId, i.edgeId, i.relatedNodeIds, i.relatedEdgeIds)}
              className={`mb-0.5 flex w-full items-start gap-1 rounded px-1 py-0.5 text-left text-[9px] leading-relaxed ${
                i.level === 'error' ? 'bg-error/10 text-error hover:bg-error/15' : 'bg-amber-500/10 text-amber-700 hover:bg-amber-500/15'
              }`}
            >
              <span className="shrink-0 font-semibold">{i.rule}</span>
              <span className="min-w-0 flex-1">{i.message}</span>
              <span className="shrink-0 opacity-70">{i.nodeId !== '-' ? i.nodeId : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default GraphIssuePanel;
