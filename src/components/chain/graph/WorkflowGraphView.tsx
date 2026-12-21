/**
 * 图视图容器（并入任务链面板）：工具栏 + 工具库 + 画布 + 检查器 + 问题面板。
 * 文字视图不受影响，由 ChainWindow 的「文字 / 图」切换控制。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkflowStore, workflowCanRedo, workflowCanUndo, compileWorkflow } from '../../../chain/workflowStore';
import { USER_STOP_MESSAGE, useChainStore } from '../../../chain/chainStore';
import { parseWorkflowFile, serializeWorkflow } from '../../../chain/graph/persist';
import ToolPalette from './ToolPalette';
import GraphCanvas from './GraphCanvas';
import NodeInspector from './NodeInspector';
import GraphIssuePanel from './GraphIssuePanel';

interface Props {
  onBackToText: () => void;
}

export function WorkflowGraphView({ onBackToText }: Props) {
  const graph = useWorkflowStore((s) => s.graph);
  const mode = useWorkflowStore((s) => s.mode);
  const dirty = useWorkflowStore((s) => s.dirty);
  const saved = useWorkflowStore((s) => s.saved);
  const toast = useWorkflowStore((s) => s.toast);
  const clearToast = useWorkflowStore((s) => s.clearToast);
  const canUndo = useWorkflowStore(workflowCanUndo);
  const canRedo = useWorkflowStore(workflowCanRedo);
  const newWorkflow = useWorkflowStore((s) => s.newWorkflow);
  const forkBuiltin = useWorkflowStore((s) => s.forkBuiltin);
  const openSaved = useWorkflowStore((s) => s.openSaved);
  const restoreDraft = useWorkflowStore((s) => s.restoreDraft);
  const refreshSaved = useWorkflowStore((s) => s.refreshSaved);
  const save = useWorkflowStore((s) => s.save);
  const autoLayout = useWorkflowStore((s) => s.autoLayout);
  const undo = useWorkflowStore((s) => s.undo);
  const redo = useWorkflowStore((s) => s.redo);
  const importGraph = useWorkflowStore((s) => s.importGraph);
  const builtinId = useWorkflowStore((s) => s.builtinId);
  const selectedCount = useWorkflowStore((s) => s.selection.nodes.length);
  const runGraph = useWorkflowStore((s) => s.runGraph);
  const runNode = useWorkflowStore((s) => s.runNode);
  const stopGraph = useWorkflowStore((s) => s.stopGraph);
  const syncFromRuntime = useWorkflowStore((s) => s.syncFromRuntime);

  // 执行态来自 chainStore：图与文字视图读同一份 runtime
  const chainId = useChainStore((s) => s.chainId);
  const runtime = useChainStore((s) => s.runtime);
  const running = useChainStore((s) => s.runtime?.running ?? false);
  const stopping = useChainStore((s) => s.runtime?.running === true && s.runtime?.auto === false);
  const doneCount = useChainStore((s) =>
    s.runtime ? Object.values(s.runtime.steps).filter((st) => st.status === 'done' || st.status === 'skipped').length : 0
  );
  const totalSteps = useChainStore((s) => s.runtime?.steps ? Object.keys(s.runtime.steps).length : 0);
  const activeId = mode === 'builtin' ? builtinId : graph?.id;
  const isActiveChain = !!activeId && chainId === activeId;

  const [issuesCollapsed, setIssuesCollapsed] = useState(false);
  // 窄屏优先保画布：左侧工具库 / 右侧检查器默认收起（<1024），工具栏可随时展开
  const [paletteOpen, setPaletteOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 1024);
  const [inspectorOpen, setInspectorOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 1024);
  const [compileText, setCompileText] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let wasNarrow = window.innerWidth <= 1024;
    const onResize = () => {
      const isNarrow = window.innerWidth <= 1024;
      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;
      setPaletteOpen(!isNarrow);
      setInspectorOpen(!isNarrow);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    refreshSaved();
  }, [refreshSaved]);

  // 文字视图里选的数据 / 改的参数，切到图后要落到外部锚与节点参数上
  useEffect(() => {
    syncFromRuntime();
  }, [syncFromRuntime, runtime, chainId, mode, graph?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => clearToast(), 3600);
    return () => clearTimeout(t);
  }, [toast, clearToast]);

  const compiled = useMemo(() => compileWorkflow(graph), [graph]);

  const onCompile = () => {
    if (!graph) {
      setCompileText('没有可编译的工作流');
      return;
    }
    const r = compileWorkflow(graph);
    const errors = r.issues.filter((i) => i.level === 'error');
    if (r.ok) {
      setCompileText(`编译通过：${r.template?.steps.length ?? 0} 步（与文字视图共用 executeStep）`);
    } else {
      setCompileText(`编译失败：${errors.length} 条错误，见下方校验面板`);
      useWorkflowStore.setState({ issues: r.issues });
    }
  };

  const onExport = () => {
    if (!graph) return;
    const blob = new Blob([serializeWorkflow(graph)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${graph.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onImportFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseWorkflowFile(text);
    if (!parsed.ok) {
      useWorkflowStore.setState({
        toast: { kind: 'error', message: `导入失败：${parsed.errors.slice(0, 3).join('；')}` },
      });
      return;
    }
    importGraph({ ...parsed.graph, updatedAt: Date.now() });
  };

  const btn = 'rounded border border-outline-variant px-1.5 py-0.5 text-[10px] text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40';

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-outline-variant bg-surface-container px-2 py-1">
        <button type="button" onClick={onBackToText} className={btn} data-testid="graph-back-to-text">
          ← 文字视图
        </button>
        <button
          type="button"
          onClick={() => setPaletteOpen((v) => !v)}
          className={`${btn} ${paletteOpen ? 'bg-primary/15 text-primary' : ''}`}
          title="显示/隐藏左侧工具库（窄屏默认收起，优先保证画布宽度）"
          data-testid="graph-toggle-palette"
        >
          工具库
        </button>
        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          className={`${btn} ${inspectorOpen ? 'bg-primary/15 text-primary' : ''}`}
          title="显示/隐藏右侧检查器（窄屏默认收起，优先保证画布宽度）"
          data-testid="graph-toggle-inspector"
        >
          检查器
        </button>
        <span className="ml-1 max-w-[220px] truncate text-[11px] font-semibold text-on-surface" title={graph?.title}>
          {graph?.title ?? '未打开工作流'}
        </span>
        <span
          className={`rounded px-1 text-[9px] ${
            mode === 'builtin' ? 'bg-surface-container-highest text-on-surface-variant' : 'bg-primary/15 text-primary'
          }`}
        >
          {mode === 'builtin' ? '内置只读' : '工作流'}
        </span>
        {dirty && <span className="text-[9px] text-amber-700">● 未保存</span>}
        <span className={`ml-1 text-[9px] ${compiled.ok ? 'text-emerald-600' : 'text-error'}`}>
          {compiled.ok ? `编译就绪 ${compiled.template?.steps.length ?? 0} 步` : `编译阻塞 ${compiled.issues.filter((i) => i.level === 'error').length}`}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {running ? (
            <button
              type="button"
              className={btn}
              onClick={stopGraph}
              disabled={stopping}
              data-testid="graph-stop"
              title="当前节点执行完成后停止，已完成的节点结果保留"
            >
              {stopping ? '停止中（当前节点完成后）' : '停止（当前节点完成后）'}
            </button>
          ) : (
            <>
              <button type="button" className={btn} onClick={() => void runGraph()} data-testid="graph-run">
                执行全部
              </button>
              <button
                type="button"
                className={btn}
                onClick={() => void runNode()}
                disabled={selectedCount !== 1}
                title="只执行选中节点，不自动跑下游"
                data-testid="graph-run-node"
              >
                试运行选中
              </button>
            </>
          )}
          <span className="text-[9px] text-on-surface-variant" data-testid="graph-run-progress">
            {isActiveChain ? `${doneCount}/${totalSteps}` : '未运行'}
          </span>
          <span className="mx-0.5 h-4 w-px bg-outline-variant" />
          <button type="button" className={btn} onClick={newWorkflow} data-testid="graph-new">
            新建
          </button>
          <button type="button" className={btn} onClick={forkBuiltin} disabled={mode !== 'builtin'} data-testid="graph-fork">
            创建副本
          </button>
          <select
            className="max-w-[120px] rounded border border-outline-variant bg-surface px-1 py-0.5 text-[10px] text-on-surface"
            value=""
            onChange={(e) => e.target.value && openSaved(e.target.value)}
            data-testid="graph-open-saved"
          >
            <option value="">打开已保存…</option>
            {saved.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
          <button type="button" className={btn} onClick={restoreDraft} data-testid="graph-restore-draft">
            恢复草稿
          </button>
          <button type="button" className={btn} onClick={() => save()} disabled={mode === 'builtin'} data-testid="graph-save">
            保存
          </button>
          <span className="mx-0.5 h-4 w-px bg-outline-variant" />
          <button type="button" className={btn} onClick={undo} disabled={!canUndo} title="Ctrl+Z" data-testid="graph-undo">
            撤销
          </button>
          <button type="button" className={btn} onClick={redo} disabled={!canRedo} title="Ctrl+Shift+Z / Ctrl+Y" data-testid="graph-redo">
            重做
          </button>
          <button type="button" className={btn} onClick={autoLayout} data-testid="graph-auto-layout">
            自动布局
          </button>
          <button type="button" className={btn} onClick={onCompile} data-testid="graph-compile">
            编译检查
          </button>
          <button type="button" className={btn} onClick={onExport} disabled={!graph} data-testid="graph-export">
            导出
          </button>
          <button type="button" className={btn} onClick={() => fileRef.current?.click()} data-testid="graph-import">
            导入
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              void onImportFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {running && (
        <div className="shrink-0 border-b border-outline-variant bg-primary/10 px-2 py-0.5 text-[9px] text-primary" data-testid="graph-run-hint">
          {stopping
            ? USER_STOP_MESSAGE
            : '执行中：点「停止」会在当前节点执行完成后生效，已完成节点的结果保留，不回滚。'}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {paletteOpen && <ToolPalette />}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <GraphCanvas />
          </div>
          <GraphIssuePanel collapsed={issuesCollapsed} onToggle={() => setIssuesCollapsed((v) => !v)} />
        </div>
        {inspectorOpen && <NodeInspector />}
      </div>

      {compileText && (
        <div className="shrink-0 border-t border-outline-variant bg-surface-container px-2 py-1 text-[9px] text-on-surface-variant">
          {compileText}
          <button type="button" className="ml-2 underline" onClick={() => setCompileText(null)}>
            关闭
          </button>
        </div>
      )}

      {toast && (
        <div
          className={`pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded px-2 py-1 text-[10px] shadow ${
            toast.kind === 'error'
              ? 'bg-error text-white'
              : toast.kind === 'ok'
                ? 'bg-emerald-600 text-white'
                : 'bg-on-surface text-surface'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default WorkflowGraphView;
