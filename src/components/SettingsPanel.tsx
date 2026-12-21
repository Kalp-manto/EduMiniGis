/**
 * 界面设置面板
 *
 * 由底部状态栏「界面设置」打开，集中管理：
 * - 外观：经典 / 蓝白扁平
 * - AI 助手：是否显示悬浮泡（底部状态栏入口始终保留）
 * - 地图交互：缩放吸附（默认关闭；关闭时不显示缩放等级）
 * - 分析结果：是否显示分析面板结果卡（默认关闭；仅显示开启后的新分析）
 * - 情景任务按键指引（默认开启；关闭后隐藏每幕指引按钮并停止遮罩）
 * - 功能开关：教学任务、3D 地球、地图标尺、模型编辑器（其余核心入口固定显示）
 *
 * 所有开关即时生效并写入 localStorage（`minigis.uiTheme` / `minigis.appSettings`）。
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useUiTheme } from '../ui/uiTheme';
import { useAppSettings, type AppFeatureKey } from '../ui/appSettings';
import { ThemedIcon } from '../ui/FlatIcon';
import { Z } from '../utils/zLayers';
import { AiSettingsForm } from './AiSettingsForm';

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
}

const FEATURE_ITEMS: Array<{ key: AppFeatureKey; label: string; hint: string }> = [
  { key: 'teachingTask', label: '教学任务', hint: '顶部菜单栏「任务」入口' },
  { key: 'globe', label: '3D 地球', hint: '顶部菜单栏「3D」入口' },
  { key: 'ruler', label: '标尺', hint: '地图边缘的经纬度 / 方里网刻度' },
  { key: 'modelEditor', label: '模型编辑器', hint: '顶部菜单栏「模型构建器」入口（默认关闭）' },
];

export default function SettingsPanel({ open, onClose }: SettingsPanelProps) {
  const { theme, setTheme } = useUiTheme();
  const {
    settings,
    setBubbleEnabled,
    setZoomSnapEnabled,
    setAnalysisResultCardsEnabled,
    setCaseGuideEnabled,
    setFeatureEnabled,
  } = useAppSettings();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/40"
      style={{ zIndex: Z.MODAL }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-surface shadow-dialog rounded-xl border border-outline-variant w-[440px] max-w-[94vw] max-h-[86vh] overflow-hidden flex flex-col select-none"
        data-ui-dialog="true"
        data-testid="settings-panel"
      >
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b border-outline-variant bg-surface-container"
          data-ui-dialog-header="true"
        >
          <span className="text-sm font-semibold text-on-surface">界面设置</span>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded hover:bg-surface-container-high text-on-surface leading-none"
            title="关闭"
            data-case-guide="settings-close"
          >
            <ThemedIcon name="close" emoji="✕" size={14} />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-4 space-y-4">
          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">外观</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="settings-theme-flat"
                onClick={() => setTheme('flat')}
                className={`px-3 py-2 rounded-lg border text-xs text-left transition-colors ${
                  theme === 'flat'
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'
                }`}
              >
                蓝白扁平
                <span className="block text-[10px] opacity-70 mt-0.5">尖角、小字号、浅蓝高亮</span>
              </button>
              <button
                type="button"
                data-testid="settings-theme-classic"
                onClick={() => setTheme('classic')}
                className={`px-3 py-2 rounded-lg border text-xs text-left transition-colors ${
                  theme === 'classic'
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'
                }`}
              >
                经典
                <span className="block text-[10px] opacity-70 mt-0.5">圆角、原皮肤配色</span>
              </button>
            </div>
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">AI 助手</div>
            <label className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                data-testid="settings-bubble"
                className="accent-primary mt-0.5"
                checked={settings.bubbleEnabled}
                onChange={(e) => setBubbleEnabled(e.target.checked)}
              />
              <span>
                显示悬浮泡
                <span className="block text-[10px] opacity-70 mt-0.5">
                  关闭时仅保留底部状态栏「GIS 助手」入口，避免遮挡地图与工具窗口
                </span>
              </span>
            </label>
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">AI 模型与密钥（浏览器内存）</div>
            <AiSettingsForm />
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">地图交互</div>
            <label className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                data-testid="settings-zoom-snap"
                className="accent-primary mt-0.5"
                checked={settings.zoomSnapEnabled}
                onChange={(e) => setZoomSnapEnabled(e.target.checked)}
              />
              <span>
                缩放吸附
                <span className="block text-[10px] opacity-70 mt-0.5">
                  默认关闭：滚轮连续缩放且不显示缩放等级；开启后吸附到整级并显示等级
                </span>
              </span>
            </label>
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">分析结果</div>
            <label className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                data-testid="settings-analysis-result-cards"
                className="accent-primary mt-0.5"
                checked={settings.analysisResultCardsEnabled}
                onChange={(e) => setAnalysisResultCardsEnabled(e.target.checked)}
              />
              <span>
                在分析面板中显示结果卡 / 失败卡
                <span className="block text-[10px] opacity-70 mt-0.5">
                  默认关闭，避免与面板自身的分析功能混淆。每次重新开启后，只显示开启之后新执行的分析；
                  此前结果仍可在「学习系统 → 结果分析」和历史记录中查看。
                </span>
              </span>
            </label>
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">情景任务指引</div>
            <label className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                data-testid="settings-case-guide"
                className="accent-primary mt-0.5"
                checked={settings.caseGuideEnabled}
                onChange={(e) => setCaseGuideEnabled(e.target.checked)}
              />
              <span>
                启用每幕「按键指引」
                <span className="block text-[10px] opacity-70 mt-0.5">
                  默认开启。点击每幕的指引按钮后，只允许操作高亮目标与指引卡；关闭会立即退出当前指引。
                </span>
              </span>
            </label>
          </section>

          <section>
            <div className="text-xs font-semibold text-on-surface mb-2">功能开关</div>
            <div className="space-y-2">
              {FEATURE_ITEMS.map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer"
                >
                  <input
                    type="checkbox"
                    data-testid={`settings-feature-${item.key}`}
                    className="accent-primary mt-0.5"
                    checked={settings.features[item.key]}
                    onChange={(e) => setFeatureEnabled(item.key, e.target.checked)}
                  />
                  <span>
                    {item.label}
                    <span className="block text-[10px] opacity-70 mt-0.5">{item.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-[10px] leading-relaxed text-on-surface-variant opacity-70 mt-3">
              固定入口（不可隐藏）：情景、绘制、分析工具、学习系统、视图布局、指南、底图、经纬线。
            </p>
          </section>
        </div>

        <div className="px-4 py-2.5 border-t border-outline-variant bg-surface-container flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90"
          >
            完成
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
