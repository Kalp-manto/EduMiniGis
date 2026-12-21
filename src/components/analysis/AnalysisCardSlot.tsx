/**
 * 单个工具的结果卡槽渲染器
 *
 * 每个工具 key 一个槽位：未关闭时显示结果卡 / 失败卡；
 * 关闭后只移除当前页面的卡，保留「最近一次结果」入口，历史记录不动。
 */
import type { AnalysisToolKey } from '../../analysis/analysisGuides';
import type { ToolCardSlot } from '../../analysis/useToolCards';
import { AnalysisFailureCard, AnalysisResultCard } from './AnalysisCards';
import { useAppSettings } from '../../ui/appSettings';

interface AnalysisCardSlotProps {
  slot?: ToolCardSlot;
  onOpenGuide?: (chapterId: string) => void;
  onUpdateSlot: (tool: AnalysisToolKey, patch: Partial<ToolCardSlot>) => void;
}

export function AnalysisCardSlot({ slot, onOpenGuide, onUpdateSlot }: AnalysisCardSlotProps) {
  const { settings } = useAppSettings();
  if (!slot || !settings.analysisResultCardsEnabled) return null;
  if (slot.createdAt < settings.analysisCardsEnabledAt) return null;
  const tool = slot.card?.tool ?? slot.failure?.tool;
  if (!tool) return null;

  if (slot.closed) {
    return (
      <div className="analysis-card-reopen" role="status">
        <span className="analysis-card-reopen__label">已关闭 · 最近一次结果</span>
        <span className="analysis-card-reopen__summary" title={slot.summary}>
          {slot.summary}
        </span>
        <button
          type="button"
          className="analysis-card-reopen__btn"
          onClick={() => onUpdateSlot(tool, { closed: false, collapsed: true })}
          title="重新展开最近一次结果（历史记录仍保留）"
        >
          展开
        </button>
      </div>
    );
  }

  const toggle = () => onUpdateSlot(tool, { collapsed: !slot.collapsed });
  const close = () => onUpdateSlot(tool, { closed: true });

  if (slot.failure) {
    return (
      <AnalysisFailureCard
        failure={slot.failure}
        onOpenGuide={onOpenGuide}
        collapsed={slot.collapsed}
        onToggleCollapse={toggle}
        onClose={close}
        summary={slot.summary}
      />
    );
  }

  if (slot.card) {
    return (
      <AnalysisResultCard
        card={slot.card}
        onOpenGuide={onOpenGuide}
        collapsed={slot.collapsed}
        onToggleCollapse={toggle}
        onClose={close}
        summary={slot.summary}
      />
    );
  }

  return null;
}

export default AnalysisCardSlot;
