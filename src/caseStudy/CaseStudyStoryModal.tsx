/**
 * 情景案例 · 剧情大图弹窗（屏幕居中）
 *
 * 进入新的一幕时弹出：展示该幕剧情插画（写实动画风）+ 章节号 + 旁白 + 操作提示。
 * 底部提供「浏览完毕」——点击后大弹窗收敛回右下角小卡，停留在当前幕继续操作，
 * 不影响门禁判定（该幕必须真实完成才能解锁下一步）。
 */
import { ThemedIcon } from '../ui/FlatIcon';
import type { CaseAct } from './types';

interface Props {
  act: CaseAct;
  stepNo: number;
  stepTotal: number;
  onDone: () => void;
}

export function CaseStudyStoryModal({ act, stepNo, stepTotal, onDone }: Props) {
  return (
    <div className="case-story-overlay" onClick={onDone}>
      <div
        className="case-story-modal"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        {/* 头部 */}
        <div className="case-story-head">
          <span className="case-story-step">
            第 {stepNo}/{stepTotal} 幕
          </span>
          <h2 className="case-story-title">{act.title}</h2>
          <button className="case-icon-btn" onClick={onDone} title="关闭">
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </div>

        {/* 剧情大图 */}
        {act.storyImage && (
          <div className="case-story-figure">
            <img src={act.storyImage} alt={act.title} className="case-story-img" />
          </div>
        )}

        {/* 旁白 + 提示 */}
        <div className="case-story-body">
          <p className="case-story-narration">{act.narration}</p>
          {act.tip && (
            <div className="case-story-tip">
              <span className="text-success font-semibold">操作提示 · </span>
              {act.tip}
            </div>
          )}
        </div>

        {/* 底部 */}
        <div className="case-story-foot">
          <button className="case-btn-primary" onClick={onDone}>
            浏览完毕，开始操作
          </button>
        </div>
      </div>
    </div>
  );
}