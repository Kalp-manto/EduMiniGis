/**
 * 情景任务选择面板
 *
 * 顶栏「情景」→ 本面板；每张卡对应一条完整任务线（天目山测绘 / 山核桃调查 /
 * 建德泄漏排查 / 人口密度制图 / 乐山洪水评估）。
 * 选择后由 App 挂载对应的 CaseTaskPoints / CaseStudyPanel / NPC。
 */
import { ThemedIcon } from '../ui/FlatIcon';
import type { CaseDef } from './types';
import { caseStudyStore } from './caseStudyStore';

interface Props {
  open: boolean;
  cases: CaseDef[];
  activeSlug: string | null;
  onPick: (slug: string) => void;
  onClose: () => void;
}

export function CaseSelectPanel({ open, cases, activeSlug, onPick, onClose }: Props) {
  if (!open) return null;
  const snap = caseStudyStore.getSnapshot();

  return (
    <div className="case-select-mask" onClick={onClose}>
      <div className="case-select" data-ui-dialog="true" onClick={(e) => e.stopPropagation()}>
        <div className="case-select-head">
          <div>
            <div className="case-select-title">情景任务</div>
            <div className="case-select-sub">选择一条情景线开始，各条任务互不影响</div>
          </div>
          <button className="case-icon-btn" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="case-select-grid">
          {cases.map((c) => {
            const isActive = c.slug === activeSlug;
            return (
              <button
                key={c.slug}
                className={`case-select-card${isActive ? ' is-active' : ''}`}
                onClick={() => onPick(c.slug)}
              >
                <div className="case-select-cover">
                  <img src={c.coverImage} alt="" draggable={false} />
                  <span className="case-select-icon">
                    <ThemedIcon name={c.npcId ? 'person' : 'compass'} emoji={c.npcId ? '🧑‍🔬' : '🧭'} size={18} />
                  </span>
                </div>
                <div className="case-select-body">
                  <div className="case-select-name">{c.title}</div>
                  <div className="case-select-desc">{c.subtitle}</div>
                  <div className="case-select-meta">
                    <span>{c.acts.length} 幕</span>
                    <span>{c.npcId ? '含技术员 NPC 对话' : '情景探究流程'}</span>
                  </div>
                  {isActive ? (
                    <span className="case-select-tag">
                      {snap.completed ? '已完成 · 点击查看' : `进行中 · ${snap.currentActName ?? '待出发'}`}
                    </span>
                  ) : (
                    <span className="case-select-tag case-select-tag-ghost">点击开始</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="case-select-foot">
          提示：任务开启后可随时点顶栏「情景」重新打开剧情面板；进入或切换任务不会清理已加载的图层，已加载的情景数据会被自动识别。需要清空重来时可在任务内点「再走一遍」。
        </div>
      </div>
    </div>
  );
}
