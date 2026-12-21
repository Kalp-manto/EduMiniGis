import { useEffect, useMemo, useRef, useState } from 'react';
import { useChainStore } from '../../chain/chainStore';
import { useWorkflowStore } from '../../chain/workflowStore';
import WorkflowGraphView from './graph/WorkflowGraphView';
import { useAppStore } from '../../hooks/useAppStore';
import { getChainTemplate } from '../../chain/chains';
import { getParamValue, layerMatchesRequirement } from '../../chain/validate';
import { slotKey } from '../../chain/types';
import type { ChainStepStatus, DataRequirement } from '../../chain/types';
import { describeProgram } from '../../chain/graph/control';
import type { Layer } from '../../types';
import { ANALYSIS_GUIDES, SPATIAL_GUIDE_CHAPTER_ID } from '../../analysis/analysisGuides';
import { AdvancedParamSection } from '../analysis/AdvancedParamSection';
import { AssistantConversation } from '../assistant/AssistantConversation';
import { chatService } from '../../services/chatService';
import { Z } from '../../utils/zLayers';

interface ChainWindowProps {
  onOpenGuide?: (chapterId: string) => void;
}

const STATUS_TEXT: Record<ChainStepStatus, string> = {
  idle: '待执行',
  ready: '可执行',
  blocked: '被阻塞',
  running: '执行中',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const STATUS_CLASS: Record<ChainStepStatus, string> = {
  idle: 'bg-surface-container-highest text-on-surface-variant',
  ready: 'bg-primary/15 text-primary',
  blocked: 'bg-error/15 text-error',
  running: 'bg-primary/20 text-primary',
  done: 'bg-emerald-500/15 text-emerald-600',
  failed: 'bg-error/15 text-error',
  skipped: 'bg-surface-container-highest text-on-surface-variant',
};

const SLOT_STATE_TEXT: Record<string, string> = {
  empty: '未满足',
  user: '已选图层',
  sample: '示例数据',
  upstream: '上游产出',
};

function layerSummary(layer: Layer): string {
  if (layer.type === 'dem') return 'DEM';
  if (layer.type === 'raster') return layer.rasterKind === 'categorical' ? '类别栅格' : '连续栅格';
  const geo = layer.features?.[0]?.geometry?.type ?? '';
  if (/LineString/.test(geo)) return '线图层';
  if (/Polygon/.test(geo)) return '面图层';
  if (/Point/.test(geo)) return '点图层';
  return '矢量';
}

/**
 * 模型构建器非阻塞浮窗：
 * 无模态遮罩、可拖动 / 最小化 / 关闭后从入口重开、位置记忆；
 * 手动默认，自动模式需二次确认。
 */
export function ChainWindow({ onOpenGuide }: ChainWindowProps) {
  const chainId = useChainStore((s) => s.chainId);
  const runtime = useChainStore((s) => s.runtime);
  const overrideTemplate = useChainStore((s) => s.overrideTemplate);
  const purposeNotes = useChainStore((s) => s.purposeNotes);
  const editsPreview = useChainStore((s) => s.editsPreview);
  const confirmEdits = useChainStore((s) => s.confirmEdits);
  const discardEdits = useChainStore((s) => s.discardEdits);
  const chainOpen = useChainStore((s) => s.chainOpen);
  const minimized = useChainStore((s) => s.minimized);
  const pos = useChainStore((s) => s.pos);
  const autoPending = useChainStore((s) => s.autoPending);
  const slotErrors = useChainStore((s) => s.slotErrors);

  const closeWindow = useChainStore((s) => s.closeWindow);
  const minimizeWindow = useChainStore((s) => s.minimizeWindow);
  const restoreWindow = useChainStore((s) => s.restoreWindow);
  const setPos = useChainStore((s) => s.setPos);
  const persistPos = useChainStore((s) => s.persistPos);
  const selectSlot = useChainStore((s) => s.selectSlot);
  const clearSlot = useChainStore((s) => s.clearSlot);
  const loadChainSampleData = useChainStore((s) => s.useSampleData);
  const setParam = useChainStore((s) => s.setParam);
  const setActiveStep = useChainStore((s) => s.setActiveStep);
  const runNext = useChainStore((s) => s.runNext);
  const requestAuto = useChainStore((s) => s.requestAuto);
  const cancelAuto = useChainStore((s) => s.cancelAuto);
  const confirmAuto = useChainStore((s) => s.confirmAuto);
  const resumeAutoAfterDecision = useChainStore((s) => s.resumeAutoAfterDecision);
  const stopRun = useChainStore((s) => s.stopRun);
  const resetChain = useChainStore((s) => s.resetChain);

  const layers = useAppStore((s) => s.layers);
  const template = useMemo(
    () => overrideTemplate ?? (chainId ? getChainTemplate(chainId) : undefined),
    [overrideTemplate, chainId]
  );

  const dragRef = useRef<{ mx: number; my: number; x: number; y: number } | null>(null);
  const [viewMode, setViewMode] = useState<'text' | 'graph'>('text');
  // 面板内嵌 AI：文字视图用可折叠底栏，图视图用右侧固定栏；窄屏默认收起，优先保证画布
  const [aiExpanded, setAiExpanded] = useState(() => typeof window === 'undefined' || window.innerWidth > 1024);
  const [aiRailOpen, setAiRailOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 1024);
  const graph = useWorkflowStore((s) => s.graph);

  // 把「用户正看着哪条链/哪一步/哪张图」写进共享会话，面板内提问不再被反问
  useEffect(() => {
    if (!chainOpen || !chainId || !template) {
      chatService.setScene(null);
      return;
    }
    const rt = useChainStore.getState().runtime;
    const wf = useWorkflowStore.getState();
    const stepId = rt?.activeStepId;
    chatService.setScene({
      surface: 'chain',
      chainId,
      chainTitle: template.title,
      viewMode,
      stepId,
      stepTitle: template.steps.find((s) => s.id === stepId)?.title,
      graphId: wf.graph?.id,
      graphTitle: wf.graph?.title,
      mode: wf.mode,
      nodeCount: wf.graph?.nodes.length,
      edgeCount: wf.graph?.edges.length,
    });
  }, [chainOpen, chainId, template, viewMode, runtime?.activeStepId, graph?.id, graph?.nodes.length, graph?.edges.length]);

  // 面板卸载/关闭时回到主面板场景
  useEffect(() => () => chatService.setScene(null), []);

  // 图视图与文字视图共用同一条链的执行态；切到图时以内置链为只读基线重载
  useEffect(() => {
    if (!chainId) return;
    // 用户工作流的 chainId 是 wf-*，没有内置模板；此时图视图自己维护图，不回退内置链
    if (!getChainTemplate(chainId)) return;
    const st = useWorkflowStore.getState();
    if (!st.graph || st.mode === 'builtin' || st.builtinId !== chainId) st.openBuiltin(chainId);
  }, [chainId]);

  // 窗口重新打开时若位置越界（窗口尺寸变化），拉回可视范围
  useEffect(() => {
    if (!chainOpen) return;
    setPos(pos.x, pos.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainOpen]);

  // 从历史记录定位工作流节点：直接切到图视图（画布会按 graphFocus 居中）
  const graphFocus = useWorkflowStore((s) => s.graphFocus);
  useEffect(() => {
    if (!graphFocus) return;
    setViewMode('graph');
  }, [graphFocus]);

  // 视口变化（如手机竖屏）时重新夹取位置，避免浮窗超出屏幕右侧
  useEffect(() => {
    if (!chainOpen) return;
    const onResize = () => {
      const p = useChainStore.getState().pos;
      setPos(p.x, p.y);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [chainOpen, setPos]);

  if (!runtime || !template || !chainId || !chainOpen) return null;

  const progress = template.steps.reduce(
    (acc, step) => {
      const status = runtime.steps[step.id]?.status ?? 'idle';
      if (status === 'done' || status === 'skipped') acc.done += 1;
      return acc;
    },
    { done: 0 }
  );

  if (minimized) {
    return (
      <div
        className="fixed flex max-w-[calc(100vw-16px)] items-center gap-2 rounded-full border border-outline-variant bg-surface px-3 py-1.5 text-[11px] shadow-lg"
        style={{ left: pos.x, top: pos.y, zIndex: Z.DETACHED + 50 }}
        data-ui-dialog="true"
        data-testid="chain-window-minimized"
      >
        <span className="font-semibold text-on-surface">{template.title}</span>
        <span className="text-on-surface-variant">
          {progress.done}/{template.steps.length} 步
        </span>
        <button
          type="button"
          onClick={restoreWindow}
          className="rounded bg-primary px-2 py-0.5 text-primary-foreground"
        >
          展开
        </button>
        <button
          type="button"
          onClick={closeWindow}
          className="text-on-surface-variant hover:text-on-surface"
          aria-label="关闭模型构建器浮窗"
        >
          ×
        </button>
      </div>
    );
  }

  const activeStep =
    template.steps.find((s) => s.id === runtime.activeStepId) ??
    template.steps.find((s) => {
      const st = runtime.steps[s.id]?.status ?? 'idle';
      return st !== 'done' && st !== 'skipped';
    }) ??
    template.steps[template.steps.length - 1]!;
  const activeStatus = runtime.steps[activeStep.id]?.status ?? 'idle';
  const stop = runtime.stop;
  const stopStep = stop ? template.steps.find((s) => s.id === stop.stepId) : undefined;
  const stopHasDem = !!stopStep && Object.values(stopStep.inputs).some((r) => r.kind === 'dem');

  const slotOptions = (reqId: string, req: DataRequirement): { good: Layer[]; bad: Layer[]; taken: Array<{ layer: Layer; owner: string }> } => {
    // 同一步内多个槽位不允许选同一图层（例如风险区划的深度分级与土地利用）
    const occupied = new Map<string, string>();
    for (const [otherId, otherReq] of Object.entries(activeStep.inputs)) {
      if (otherId === reqId) continue;
      const other = runtime.slots[slotKey(activeStep.id, otherId)];
      if (other?.layerId) occupied.set(other.layerId, otherReq.label);
    }
    const good: Layer[] = [];
    const bad: Layer[] = [];
    const taken: Array<{ layer: Layer; owner: string }> = [];
    for (const l of layers) {
      const owner = occupied.get(l.id);
      if (owner) taken.push({ layer: l, owner });
      else if (layerMatchesRequirement(l, req).ok) good.push(l);
      else bad.push(l);
    }
    return { good, bad, taken };
  };

  const stepIndex = template.steps.findIndex((s) => s.id === activeStep.id);
  // 全部步骤完成后不再允许点「执行下一步」：否则会触发一次空跑，用户看到没有反馈
  const hasNextStep = template.steps.some((s) => {
    const st = runtime.steps[s.id]?.status ?? 'idle';
    return st !== 'done' && st !== 'skipped';
  });

  return (
    <div
      className="fixed flex flex-col overflow-hidden rounded-lg border border-outline-variant bg-surface shadow-2xl"
      data-guide-anchor="chain-window"
      style={{
        left: pos.x,
        top: pos.y,
        width: viewMode === 'graph' ? 'min(1120px, calc(100vw - 16px))' : 'min(340px, calc(100vw - 16px))',
        height: viewMode === 'graph' ? 'min(660px, calc(100vh - 24px))' : undefined,
        maxHeight: viewMode === 'graph' ? 'calc(100vh - 24px)' : 'min(78vh, calc(100vh - 24px))',
        zIndex: Z.DETACHED + 50,
      }}
      data-ui-dialog="true"
      data-testid="chain-window"
    >
      {/* 标题栏：可拖动 */}
      <div
        className="flex shrink-0 cursor-move select-none items-center gap-2 border-b border-outline-variant bg-surface-container px-2 py-1.5"
        data-ui-dialog-header="true"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          // 标题栏上的最小化 / 关闭按钮不参与拖动，否则 pointer capture 会吞掉点击
          if ((e.target as HTMLElement).closest('button')) return;
          dragRef.current = { mx: e.clientX, my: e.clientY, x: pos.x, y: pos.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          setPos(d.x + (e.clientX - d.mx), d.y + (e.clientY - d.my));
        }}
        onPointerUp={() => {
          dragRef.current = null;
          persistPos();
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          persistPos();
        }}
      >
        <span className="truncate text-xs font-semibold text-on-surface">{template.title}</span>
        <div className="ml-auto flex shrink-0 overflow-hidden rounded border border-outline-variant text-[10px]">
          <button
            type="button"
            onClick={() => setViewMode('text')}
            className={`px-1.5 py-0.5 ${viewMode === 'text' ? 'bg-primary text-primary-foreground' : 'text-on-surface-variant hover:bg-surface-container-high'}`}
            data-testid="chain-view-text"
          >
            文字
          </button>
          <button
            type="button"
            onClick={() => {
              if (viewMode === 'text') {
                const st = useWorkflowStore.getState();
                if (!st.graph || st.mode === 'builtin') st.openBuiltin(chainId);
                setViewMode('graph');
              } else {
                setViewMode('text');
              }
            }}
            className={`px-1.5 py-0.5 ${viewMode === 'graph' ? 'bg-primary text-primary-foreground' : 'text-on-surface-variant hover:bg-surface-container-high'}`}
            data-testid="chain-view-graph"
          >
            图
          </button>
        </div>
        <span
          className="shrink-0 text-[10px] text-on-surface-variant"
          data-testid="chain-progress"
        >
          {progress.done}/{template.steps.length} 步
        </span>
        <button
          type="button"
          onClick={minimizeWindow}
          className="shrink-0 rounded px-1 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          aria-label="最小化模型构建器浮窗"
        >
          —
        </button>
        <button
          type="button"
          onClick={closeWindow}
          className="shrink-0 rounded px-1 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          aria-label="关闭模型构建器浮窗"
        >
          ×
        </button>
      </div>

      {viewMode === 'graph' ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <WorkflowGraphView onBackToText={() => setViewMode('text')} />
          </div>
          {aiRailOpen ? (
            <div
              className="flex w-[320px] shrink-0 flex-col border-l border-outline-variant"
              data-testid="chain-ai-rail"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-outline-variant bg-surface-container px-2 py-1">
                <span className="text-[11px] font-semibold text-on-surface">AI 编排</span>
                <button
                  type="button"
                  onClick={() => setAiRailOpen(false)}
                  className="text-[10px] text-on-surface-variant hover:text-on-surface"
                >
                  收起
                </button>
              </div>
              <AssistantConversation
                onOpenGuide={onOpenGuide}
                className="min-h-0 flex-1"
                placeholder="说要加/删/连什么…"
                emptyHint="直接说需求，我改当前这张图。"
                testIdPrefix="chain-ai"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAiRailOpen(true)}
              className="shrink-0 border-l border-outline-variant bg-surface-container px-1 text-[10px] text-on-surface-variant hover:bg-surface-container-high"
              title="展开 AI 编排"
            >
              AI
            </button>
          )}
        </div>
      ) : (
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {/* 改链预览：确认后才生效 */}
        {editsPreview && (
          <div
            className="mb-2 rounded border border-primary/50 bg-primary/5 p-2 text-[10px] leading-relaxed text-on-surface"
            data-testid="chain-edits-preview"
          >
            <div className="font-semibold">改链预览（尚未生效）</div>
            <ul className="mt-1 list-disc pl-4 text-on-surface-variant">
              {editsPreview.summary.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {editsPreview.issues.filter((i) => i.level === 'warn').length > 0 && (
              <div className="mt-1 text-amber-600">
                {editsPreview.issues
                  .filter((i) => i.level === 'warn')
                  .map((i) => i.message)
                  .join('；')}
              </div>
            )}
            {editsPreview.issues.filter((i) => i.level === 'error').length > 0 && (
              <div className="mt-1 text-red-600">
                参数还不合法：{editsPreview.issues
                  .filter((i) => i.level === 'error')
                  .map((i) => `${i.rule} ${i.message}`)
                  .join('；')}
                （确认后仍可在该步改回，执行时会被拦下）
              </div>
            )}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={confirmEdits}
                className="rounded bg-primary px-2 py-1 text-primary-foreground hover:opacity-90"
              >
                确认应用
              </button>
              <button
                type="button"
                onClick={discardEdits}
                className="rounded border border-outline-variant px-2 py-1 text-on-surface-variant hover:bg-surface-container-high"
              >
                放弃
              </button>
            </div>
          </div>
        )}

        {/* 目的层档位说明 */}
        {purposeNotes.length > 0 && (
          <div className="mb-2 rounded bg-surface-container p-1.5 text-[10px] leading-relaxed text-on-surface-variant">
            {purposeNotes.map((note, i) => (
              <p key={i}>• {note}</p>
            ))}
          </div>
        )}

        {/* 控制结构（只读）：与图共用同一份编译产物，文字视图只展示，不允许在这里增删 */}
        {template.program?.length ? (
          <div
            className="mb-2 rounded border border-dashed border-primary/40 bg-primary/5 p-1.5"
            data-testid="chain-control-summary"
          >
            <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-primary">
              <span>控制结构（只读，在图视图编辑）</span>
              <button type="button" className="underline" onClick={() => setViewMode('graph')}>
                在图里编辑
              </button>
            </div>
            <div className="space-y-0.5 whitespace-pre-wrap font-mono text-[9px] leading-relaxed text-on-surface-variant">
              {describeProgram(template.program, (id) => template.steps.find((s) => s.id === id)?.title ?? id).map(
                (line, i) => (
                  <div key={i}>{line}</div>
                )
              )}
            </div>
            {runtime.controlRuns && Object.keys(runtime.controlRuns).length > 0 && (
              <div className="mt-1 space-y-0.5 border-t border-primary/20 pt-1 text-[9px] text-on-surface-variant">
                {Object.values(runtime.controlRuns).map((run) => (
                  <div key={run.id}>
                    {run.title}：{run.status === 'done' ? '完成' : run.status === 'failed' ? '失败' : run.status === 'skipped' ? '跳过' : '进行中'}
                    {run.branch ? `（走「${run.branch === 'true' ? '是' : '否'}」分支）` : ''}
                    {run.message ? ` · ${run.message}` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* 步骤列表 */}
        <div className="space-y-1">
          {template.steps.map((step, idx) => {
            const status = runtime.steps[step.id]?.status ?? 'idle';
            const selected = step.id === activeStep.id;
            const pending = idx === stepIndex;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => setActiveStep(step.id)}
                className={`flex w-full items-center gap-2 rounded border px-2 py-1 text-left text-[11px] ${
                  selected
                    ? 'border-primary bg-surface-container-high'
                    : pending
                      ? 'border-primary/40 bg-surface-container'
                      : 'border-transparent hover:bg-surface-container'
                }`}
                data-testid={`chain-step-${step.id}`}
                data-status={status}
              >
                <span className="w-4 shrink-0 text-center text-on-surface-variant">{idx + 1}</span>
                <span className="min-w-0 flex-1 truncate text-on-surface">{step.title}</span>
                <span className={`shrink-0 rounded px-1 py-0.5 text-[10px] ${STATUS_CLASS[status]}`}>
                  {STATUS_TEXT[status]}
                </span>
              </button>
            );
          })}
        </div>

        {/* 当前步骤详情 */}
        <div className="mt-2 rounded border border-outline-variant p-2" data-case-guide="chain-step-detail">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-semibold text-on-surface">
              {stepIndex + 1}. {activeStep.title}
            </div>
            <span className={`shrink-0 rounded px-1 py-0.5 text-[10px] ${STATUS_CLASS[activeStatus]}`}>
              {STATUS_TEXT[activeStatus]}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] leading-relaxed text-on-surface-variant">{activeStep.purpose}</p>
          {activeStep.honesty && (
            <p className="mt-1 rounded bg-surface-container p-1.5 text-[10px] leading-relaxed text-on-surface-variant">
              注意：{activeStep.honesty}
            </p>
          )}

          {/* 数据槽 */}
          {Object.entries(activeStep.inputs).length > 0 && (
            <div className="mt-2 space-y-2">
              <div className="text-[10px] font-semibold text-on-surface-variant">需要的数据</div>
              {Object.entries(activeStep.inputs).map(([reqId, req]) => {
                const key = slotKey(activeStep.id, reqId);
                const slot = runtime.slots[key];
                const error = slotErrors[key];
                const options = slotOptions(reqId, req);
                // 槽位引用的图层可能已被用户删除，此时不能继续显示「已选图层」绿灯
                const missingLayer = !!slot?.layerId && !layers.some((l) => l.id === slot.layerId);
                return (
                  <div key={reqId} className="rounded bg-surface-container p-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-on-surface">
                        {req.label}
                        {!req.required && <span className="ml-1 text-[10px] text-on-surface-variant">（可选）</span>}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 text-[10px] ${
                          missingLayer
                            ? 'bg-error/15 text-error'
                            : slot && slot.state !== 'empty'
                              ? 'bg-emerald-500/15 text-emerald-600'
                              : 'bg-surface-container-highest text-on-surface-variant'
                        }`}
                      >
                        {missingLayer ? '图层已删除' : SLOT_STATE_TEXT[slot?.state ?? 'empty']}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1">
                      <select
                        className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-1 py-1 text-[11px] text-on-surface"
                        value={slot?.layerId ?? ''}
                        onChange={(e) => {
                          if (e.target.value) selectSlot(activeStep.id, reqId, e.target.value);
                          else clearSlot(activeStep.id, reqId);
                        }}
                        data-testid={`chain-slot-${activeStep.id}-${reqId}`}
                      >
                        <option value="">未选择</option>
                        {options.good.length > 0 && (
                          <optgroup label="可用图层">
                            {options.good.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}（{layerSummary(l)}）
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {options.bad.length > 0 && (
                          <optgroup label="类型不匹配（选中会提示原因）">
                            {options.bad.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}（{layerSummary(l)}）
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {options.taken.length > 0 && (
                          <optgroup label="已被本步其他槽位占用（不可选）">
                            {options.taken.map(({ layer, owner }) => (
                              <option key={layer.id} value={layer.id} disabled>
                                {layer.name}（已用于「{owner}」）
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      {req.kind === 'dem' && (
                        <button
                          type="button"
                          onClick={() => void loadChainSampleData()}
                          className="shrink-0 rounded border border-outline-variant px-1 py-1 text-[10px] text-on-surface-variant hover:bg-surface-container-high"
                        >
                          用示例
                        </button>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] leading-relaxed text-on-surface-variant">{req.hint}</div>
                    {error && <div className="mt-1 text-[10px] leading-relaxed text-error">{error}</div>}
                  </div>
                );
              })}
            </div>
          )}

          {/* 参数 */}
          {activeStep.params.length > 0 && (
            <div className="mt-2 space-y-2">
              <div className="text-[10px] font-semibold text-on-surface-variant">参数</div>
              {activeStep.params.filter((spec) => !spec.advanced).map((spec) => {
                const value = getParamValue(activeStep, runtime, spec.key);
                return (
                  <label key={spec.key} className="block rounded bg-surface-container p-1.5">
                    <span className="text-[11px] text-on-surface">{spec.label}</span>
                    <div className="mt-1">
                      {spec.kind === 'select' ? (
                        <select
                          className="w-full rounded border border-outline-variant bg-surface px-1 py-1 text-[11px] text-on-surface"
                          value={value}
                          onChange={(e) => setParam(activeStep.id, spec.key, e.target.value)}
                          data-testid={`chain-param-${activeStep.id}-${spec.key}`}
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
                          className="w-full rounded border border-outline-variant bg-surface px-1 py-1 text-[11px] text-on-surface"
                          value={value}
                          min={spec.min}
                          max={spec.max}
                          onChange={(e) => setParam(activeStep.id, spec.key, e.target.value)}
                          data-testid={`chain-param-${activeStep.id}-${spec.key}`}
                        />
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] leading-relaxed text-on-surface-variant">{spec.help}</div>
                    {spec.effect && (
                      <div className="mt-0.5 text-[10px] leading-relaxed text-on-surface-variant">{spec.effect}</div>
                    )}
                  </label>
                );
              })}
              {activeStep.params.some((spec) => spec.advanced) && (
                <AdvancedParamSection
                  toolKey={activeStep.tool}
                  specs={activeStep.params}
                  values={Object.fromEntries(
                    activeStep.params.map((spec) => [spec.key, getParamValue(activeStep, runtime, spec.key)])
                  )}
                  onChange={(key, value) => setParam(activeStep.id, key, value)}
                />
              )}
            </div>
          )}

          {activeStep.needsDecision && (
            <div className="mt-2 rounded bg-amber-500/10 p-1.5 text-[10px] leading-relaxed text-amber-700">
              这一步需要你确认数据与参数；自动模式会在这里停下来询问，不会替你决定。
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => void runNext()}
              disabled={runtime.running || !hasNextStep}
              className="rounded bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-50"
              data-testid="chain-run-next"
            >
              {runtime.running ? '执行中…' : hasNextStep ? '执行下一步' : '已完成'}
            </button>
            <button
              type="button"
              onClick={() => {
                const key = activeStep.guideKey;
                const chapter =
                  key && key in ANALYSIS_GUIDES
                    ? ANALYSIS_GUIDES[key as keyof typeof ANALYSIS_GUIDES].guideChapterId
                    : SPATIAL_GUIDE_CHAPTER_ID;
                onOpenGuide?.(chapter);
              }}
              className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container-high"
            >
              该步说明
            </button>
          </div>
        </div>

        {/* 失效提示 */}
        {runtime.dirtyFrom && !stop && (
          <div className="mt-2 rounded bg-amber-500/10 p-1.5 text-[10px] leading-relaxed text-amber-700">
            参数或数据已改动，相关下游步骤已标记为「待执行」，需要重新运行才能更新结果。
          </div>
        )}

        {/* 阻塞 / 停止原因 */}
        {stop && (
          <div className="mt-2 rounded border border-error/40 bg-error/10 p-2 text-[10px] leading-relaxed text-error">
            <div className="font-semibold">
              已停下：{stopStep?.title ?? stop.stepId} · {stop.reason === 'needs-decision' ? '需要你决定' : stop.reason === 'missing-data' ? '缺少数据' : stop.reason === 'missing-param' ? '缺少参数' : stop.reason === 'invalid-param' ? '参数不合法' : stop.reason === 'user-stopped' ? '用户中止' : '执行失败'}
            </div>
            <div className="mt-0.5">{stop.message}</div>
            {stop.fixes.length > 0 && <div className="mt-0.5">建议：{stop.fixes.join('；')}</div>}
            <div className="mt-1 flex flex-wrap gap-1">
              {stop.stepId !== '-' && (
                <button
                  type="button"
                  onClick={() => setActiveStep(stop.stepId)}
                  className="rounded border border-error/40 px-1.5 py-0.5 text-error hover:bg-error/10"
                >
                  去处理这一步
                </button>
              )}
              {stop.reason === 'missing-data' && stopHasDem && (
                <button
                  type="button"
                  onClick={() => void loadChainSampleData()}
                  className="rounded border border-error/40 px-1.5 py-0.5 text-error hover:bg-error/10"
                >
                  使用示例数据
                </button>
              )}
              {stop.reason === 'needs-decision' && (
                <button
                  type="button"
                  onClick={() => void resumeAutoAfterDecision()}
                  className="rounded border border-error/40 px-1.5 py-0.5 text-error hover:bg-error/10"
                >
                  按当前设置继续自动
                </button>
              )}
            </div>
          </div>
        )}

        {/* 自动模式确认条 */}
        {autoPending && (
          <div className="mt-2 rounded border border-primary/40 bg-primary/10 p-2 text-[10px] leading-relaxed text-on-surface">
            <div className="font-semibold">开启自动模式？</div>
            <div className="mt-0.5 text-on-surface-variant">
              会从当前步骤起连续执行；遇到缺数据、缺参数、校验不通过、执行失败或需要你决定时会立即停下询问。
              不会替你选数据、猜参数，也不会用示例数据顶替你的数据。仅本次会话有效。
            </div>
            <div className="mt-1 flex gap-1">
              <button
                type="button"
                onClick={() => void confirmAuto()}
                className="rounded bg-primary px-2 py-0.5 text-primary-foreground"
              >
                确认开启
              </button>
              <button
                type="button"
                onClick={cancelAuto}
                className="rounded border border-outline-variant px-2 py-0.5 text-on-surface-variant"
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* AI 编排（文字视图）：可折叠底栏，与主面板共用同一段会话 */}
      {viewMode === 'text' && (
        <div className="shrink-0 border-t border-outline-variant" data-testid="chain-ai-dock">
          <button
            type="button"
            onClick={() => setAiExpanded((v) => !v)}
            className="flex w-full items-center justify-between bg-surface-container px-2 py-1 text-[11px] font-semibold text-on-surface"
          >
            <span>AI 编排</span>
            <span className="text-[10px] font-normal text-on-surface-variant">{aiExpanded ? '收起' : '展开'}</span>
          </button>
          {aiExpanded && (
            <div className="h-[220px] min-h-0">
              <AssistantConversation
                onOpenGuide={onOpenGuide}
                className="h-full"
                placeholder="说要改哪一步/参数…"
                emptyHint="直接说需求，我改当前这条链。"
                testIdPrefix="chain-ai"
              />
            </div>
          )}
        </div>
      )}

      {/* 底栏（文字视图） */}
      {viewMode === 'text' && (
      <div className="shrink-0 border-t border-outline-variant bg-surface-container px-2 py-1.5">
        <div className="flex items-center gap-1">
          {runtime.auto ? (
            <button
              type="button"
              onClick={stopRun}
              className="rounded bg-error/15 px-2 py-1 text-[11px] text-error"
              data-testid="chain-auto-stop"
            >
              停止自动
            </button>
          ) : runtime.running ? (
            <button
              type="button"
              disabled
              className="rounded bg-error/10 px-2 py-1 text-[11px] text-error/70"
              data-testid="chain-auto-stopping"
              title="当前步骤执行完才会停，剩余步骤保持待执行"
            >
              停止中…
            </button>
          ) : (
            <button
              type="button"
              onClick={requestAuto}
              className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container-high"
              data-testid="chain-auto-toggle"
            >
              自动模式
            </button>
          )}
          <span className="ml-auto text-[10px] text-on-surface-variant">
            {runtime.auto
              ? '自动执行中（会随时停下）'
              : runtime.running
                ? '已请求停止：当前步骤执行完就停'
                : '手动模式'}
          </span>
          <button
            type="button"
            onClick={resetChain}
            className="rounded px-1 text-[10px] text-on-surface-variant hover:text-on-surface"
          >
            重置
          </button>
        </div>
        <div className="mt-1 truncate text-[10px] text-on-surface-variant" title={template.honesty}>
          {template.honesty}
        </div>
      </div>
      )}
    </div>
  );
}

export default ChainWindow;
