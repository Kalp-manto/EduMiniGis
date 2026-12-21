import { useMemo, useState } from 'react';
import { useChainStore } from '../../chain/chainStore';
import { CHAIN_TEMPLATES, getChainTemplate } from '../../chain/chains';
import type { ChainId } from '../../chain/types';
import { useAppStore } from '../../hooks/useAppStore';
import { parsePurposeIntent } from '../../chain/intent/purposeRules';
import { purposeDefaultsFor } from '../../chain/intent/purposeDefaults';
import type { PurposeParseResult } from '../../chain/intent/types';

interface ChainLauncherProps {
  onOpenGuide?: (chapterId: string) => void;
  /** 链浮窗打开后通知宿主（顶部菜单栏弹窗据此自动收起） */
  onOpened?: () => void;
}

/**
 * 模型构建器入口（顶部菜单栏「模型构建器」弹窗内）：
 * 选一条链 → 打开非阻塞浮窗；默认手动，自动模式必须在浮窗内显式确认。
 */
export function ChainLauncher({ onOpenGuide, onOpened }: ChainLauncherProps) {
  const chainId = useChainStore((s) => s.chainId);
  const chainOpen = useChainStore((s) => s.chainOpen);
  const openLauncherChain = useChainStore((s) => s.openLauncherChain);
  const openChainWithDefaults = useChainStore((s) => s.openChainWithDefaults);
  const runtime = useChainStore((s) => s.runtime);
  const layers = useAppStore((s) => s.layers);

  const [goal, setGoal] = useState('');
  const [parsed, setParsed] = useState<PurposeParseResult | null>(null);

  const hasLanduse = useMemo(
    () => layers.some((l) => l.type === 'raster' && l.rasterKind === 'categorical'),
    [layers]
  );

  const analyzeGoal = () => {
    if (!goal.trim()) return;
    setParsed(
      parsePurposeIntent(goal, {
        layerNames: layers.map((l) => l.name),
        hasDem: layers.some((l) => l.type === 'dem' && !!l.demData),
        hasLanduse,
        hasVectorLine: layers.some((l) =>
          (l.features ?? []).some((f) => /LineString/.test(f.geometry?.type ?? ''))
        ),
      })
    );
  };

  const openWithPurpose = (id: ChainId) => {
    const template = getChainTemplate(id);
    if (!template) return;
    const intent = parsed ?? parsePurposeIntent(goal, { hasDem: true, hasLanduse });
    const defaults = purposeDefaultsFor(template, intent.intent, { hasLanduse });
    openChainWithDefaults(id, defaults);
    onOpened?.();
  };

  const progressOf = (id: ChainId): string => {
    if (chainId !== id || !runtime) return '未开始';
    const total = CHAIN_TEMPLATES.find((c) => c.id === id)?.steps.length ?? 0;
    const done = Object.values(runtime.steps).filter(
      (s) => s.status === 'done' || s.status === 'skipped'
    ).length;
    return `${done}/${total} 步`;
  };

  return (
    <div className="space-y-3" data-guide-anchor="chain-launcher">
      <div>
        <h3 className="text-xs font-semibold text-on-surface">模型构建器</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">
          把多个分析工具串成一条可检查的流程。默认<strong className="text-on-surface">手动执行</strong>
          ，只有你点「执行下一步」才会运行；自动模式需要你显式确认开启。
        </p>
      </div>

      {/* 目的层：一句话描述目标 → 候选链 + 默认档位 */}
      <div className="rounded border border-outline-variant p-2">
        <label className="block text-[11px] font-semibold text-on-surface" htmlFor="chain-goal">
          一句话描述你的目标
        </label>
        <div className="mt-1 flex gap-1">
          <input
            id="chain-goal"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') analyzeGoal();
            }}
            placeholder="例：把这份 DEM 做成可打印的等高线图"
            className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-2 py-1 text-[11px] text-on-surface"
          />
          <button
            type="button"
            onClick={analyzeGoal}
            className="shrink-0 rounded border border-primary px-2 py-1 text-[11px] text-primary hover:bg-primary/10"
          >
            推荐
          </button>
        </div>
        {parsed && (
          <div className="mt-2 space-y-1">
            {parsed.clarify ? (
              <p className="text-[11px] leading-relaxed text-on-surface-variant">{parsed.clarify.question}</p>
            ) : (
              <p className="text-[10px] text-on-surface-variant">
                已按规则理解为：{parsed.intent.goal}（置信度 {Math.round(parsed.intent.confidence * 100)}%）
              </p>
            )}
            {parsed.candidates.slice(0, 3).map((c, i) => (
              <div
                key={c.chainId}
                className={`rounded border p-1.5 text-[10px] ${
                  i === 0 && !parsed.clarify
                    ? 'border-primary/60 bg-primary/5'
                    : 'border-outline-variant'
                }`}
              >
                <div className="flex items-center gap-1">
                  <span className="font-semibold text-on-surface">{c.title}</span>
                  {i === 0 && !parsed.clarify && (
                    <span className="rounded bg-primary/15 px-1 text-primary">推荐</span>
                  )}
                  <span className="ml-auto text-on-surface-variant">{Math.round(c.score * 100)}%</span>
                </div>
                <div className="mt-0.5 text-on-surface-variant">
                  {c.stepCount} 步 · {c.goal}
                </div>
                <div className="mt-0.5 text-on-surface-variant">
                  需要：{c.requires.slice(0, 3).join('、') || '无特殊数据'}
                </div>
                <button
                  type="button"
                  onClick={() => openWithPurpose(c.chainId)}
                  className="mt-1 rounded bg-primary px-2 py-0.5 text-primary-foreground hover:opacity-90"
                >
                  打开并套用默认档位
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        {CHAIN_TEMPLATES.map((template) => {
          const active = chainId === template.id;
          return (
            <div
              key={template.id}
              className={`rounded border p-2 ${
                active ? 'border-primary/60 bg-surface-container-high' : 'border-outline-variant bg-surface-container'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-on-surface">{template.title}</div>
                  <div className="mt-0.5 text-[11px] text-on-surface-variant">{template.goal}</div>
                </div>
                <span className="shrink-0 rounded bg-surface-container-highest px-1.5 py-0.5 text-[10px] text-on-surface-variant">
                  {progressOf(template.id)}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-on-surface-variant">
                {template.steps.length} 步 · 适合：{template.audience}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  data-case-chain-open={template.id}
                  onClick={() => {
                    openLauncherChain(template.id);
                    onOpened?.();
                  }}
                  className="rounded bg-primary px-2 py-1 text-[11px] text-primary-foreground hover:opacity-90"
                >
                  {active && chainOpen ? '回到浮窗' : active ? '打开浮窗（继续）' : '选择并打开'}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenGuide?.('task-chain')}
                  className="rounded border border-outline-variant px-2 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container-high"
                >
                  怎么用
                </button>
              </div>
              {active && (
                <div className="mt-2 rounded bg-surface-container-highest p-1.5 text-[10px] leading-relaxed text-on-surface-variant">
                  {template.honesty}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded border border-outline-variant p-2 text-[10px] leading-relaxed text-on-surface-variant">
        数据槽默认是空的：可以选已有图层、导入自己的数据，或点「使用示例数据」做演示。
        <br />
        示例数据不会自动填入，也不会被当成你的数据参与结论。
      </div>
    </div>
  );
}

export default ChainLauncher;
