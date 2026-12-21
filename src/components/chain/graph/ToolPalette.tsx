/**
 * 工具库（左栏）：分析 / 辅助 / 占位三档。
 * 占位默认隐藏；只有 EXEC_STATUS='not-wired' 的工具才进第三档，且放置后不可连线。
 */
import React, { useMemo, useState } from 'react';
import { TOOL_CATALOG } from '../../../chain/toolCatalog';
import type { ToolNodeSpec, ExecStatus } from '../../../chain/toolCatalog';
import { useWorkflowStore } from '../../../chain/workflowStore';
import { SLOT_KIND_LABEL } from '../../../chain/graph/ports';
import { ThemedIcon } from '../../../ui/FlatIcon';

type Tab = 'ready' | 'helper' | 'not-wired';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'ready', label: '分析' },
  { key: 'helper', label: '辅助' },
  { key: 'not-wired', label: '占位' },
];

const BADGE: Record<ExecStatus, string> = {
  ready: 'bg-primary/15 text-primary',
  helper: 'bg-amber-500/15 text-amber-700',
  'not-wired': 'bg-surface-container-highest text-on-surface-variant',
};

export function ToolPalette() {
  const [tab, setTab] = useState<Tab>('ready');
  const [query, setQuery] = useState('');
  const showNotWired = useWorkflowStore((s) => s.showNotWired);
  const setShowNotWired = useWorkflowStore((s) => s.setShowNotWired);
  const addNode = useWorkflowStore((s) => s.addNode);
  const addControl = useWorkflowStore((s) => s.addControl);
  const graph = useWorkflowStore((s) => s.graph);
  const mode = useWorkflowStore((s) => s.mode);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOOL_CATALOG.filter((s) => {
      if (s.execStatus !== tab) return false;
      if (tab === 'not-wired' && !showNotWired) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.tool.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q)
      );
    });
  }, [tab, query, showNotWired]);

  const onDragStart = (e: React.DragEvent, spec: ToolNodeSpec) => {
    e.dataTransfer.setData('application/x-minigis-tool', spec.tool);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const add = (spec: ToolNodeSpec) => {
    const count = graph?.nodes.length ?? 0;
    addNode(spec.tool, { x: 80, y: 80 + (count % 8) * 60 });
  };

  return (
    <div className="flex w-48 shrink-0 flex-col border-r border-outline-variant bg-surface-container">
      <div className="border-b border-outline-variant p-1.5">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索工具 / 端口"
          className="w-full rounded border border-outline-variant bg-surface px-1.5 py-1 text-[10px] text-on-surface"
          data-testid="graph-palette-search"
        />
        <div className="mt-1 flex gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setTab(t.key);
                if (t.key === 'not-wired') setShowNotWired(true);
              }}
              className={`flex-1 rounded px-1 py-0.5 text-[10px] ${
                tab === t.key
                  ? 'bg-primary text-primary-foreground'
                  : 'text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="mt-1 flex items-center gap-1 text-[9px] text-on-surface-variant">
          <input
            type="checkbox"
            checked={showNotWired}
            onChange={(e) => setShowNotWired(e.target.checked)}
            data-testid="graph-show-not-wired"
          />
          显示未接入工具
        </label>
        {mode === 'builtin' && (
          <div className="mt-1 rounded bg-amber-500/10 px-1 py-0.5 text-[9px] leading-relaxed text-amber-700">
            内置链只读，先「创建副本」才能加节点
          </div>
        )}
      </div>

      <div className="border-b border-outline-variant p-1">
        <div className="mb-0.5 text-[9px] font-semibold text-on-surface-variant">控制结构</div>
        <div className="flex gap-0.5">
          {(
            [
              { kind: 'condition', label: '条件分支', icon: '◇' },
              { kind: 'merge', label: '合流', icon: '⋈' },
              { kind: 'loop', label: '循环', icon: '↻' },
            ] as const
          ).map((c) => (
            <button
              key={c.kind}
              type="button"
              disabled={mode === 'builtin'}
              onClick={() => addControl(c.kind)}
              className="flex-1 rounded border border-outline-variant bg-surface px-0.5 py-1 text-[9px] text-on-surface-variant hover:border-primary/60 disabled:opacity-40"
              title={`放置${c.label}节点（不占数据端口）`}
              data-testid={`graph-add-${c.kind}`}
            >
              <span className="mr-0.5 text-primary">
                <ThemedIcon name="layout" emoji={c.icon} size={10} />
              </span>
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {items.length === 0 && (
          <div className="p-2 text-[10px] leading-relaxed text-on-surface-variant">
            {tab === 'not-wired' && !showNotWired ? '占位工具默认隐藏，勾选上方开关后显示' : '没有匹配的工具'}
          </div>
        )}
        {items.map((spec) => {
          const inCount = Object.keys(spec.inputs).length;
          const outCount = spec.outputs.length;
          return (
            <div
              key={spec.tool}
              draggable={spec.execStatus !== 'not-wired'}
              onDragStart={(e) => onDragStart(e, spec)}
              onDoubleClick={() => add(spec)}
              className={`mb-1 rounded border border-outline-variant bg-surface p-1.5 ${
                spec.execStatus === 'not-wired' ? 'opacity-70' : 'cursor-grab hover:border-primary/60'
              }`}
              title={spec.execNote ?? spec.summary}
              data-testid={`graph-palette-${spec.tool}`}
            >
              <div className="flex items-center gap-1">
                <ThemedIcon emoji={spec.icon ?? '▢'} size={12} />
                <span className="min-w-0 flex-1 truncate text-[10px] font-semibold text-on-surface">{spec.title}</span>
                <span className={`shrink-0 rounded px-1 text-[8px] ${BADGE[spec.execStatus]}`}>
                  {spec.execStatus === 'ready' ? '分析' : spec.execStatus === 'helper' ? '辅助' : '未接入'}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[9px] text-on-surface-variant">{spec.summary}</div>
              <div className="mt-0.5 flex items-center gap-1 text-[8px] text-on-surface-variant">
                <span>端口 {inCount}→{outCount}</span>
                {Object.values(spec.inputs).slice(0, 2).map((r) => (
                  <span key={r.label} className="rounded bg-surface-container-high px-1">
                    {SLOT_KIND_LABEL[r.kind]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default ToolPalette;
