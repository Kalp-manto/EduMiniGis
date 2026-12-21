/**
 * 通用高级参数区（P0-0）
 *
 * 设计约束：
 * - 默认折叠，不提高基础使用门槛；
 * - 标题三态：已使用推荐默认值 / 已自定义 n 项 / 部分未实现；
 * - 按「方法 / 精度与性能 / 输出」三组展示；
 * - 每个参数带一句话说明 + 默认值理由 + 范围提示；
 * - implemented=false 的参数不可交互，并显示原因（不做“能点但无效”）；
 * - 展开状态按工具 key 记忆（localStorage），切页签返回后保持；
 * - 支持单项恢复与整组恢复。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  PARAM_GROUP_LABEL,
  specDefault,
  type ParamGroup,
  type StepParamSpec,
} from '../../chain/types';

const GROUP_ORDER: ParamGroup[] = ['method', 'precision', 'output'];
const STORAGE_PREFIX = 'analysis.advanced.open.';

export interface AdvancedParamSectionProps {
  /** 工具 key，用于记忆展开状态（如 buffer / overlay / idw） */
  toolKey: string;
  specs: StepParamSpec[];
  values: Record<string, string>;
  onChange(key: string, value: string): void;
  /** 额外禁用原因（如接线条件不满足），优先于参数自身 implemented */
  disabledReasons?: Record<string, string>;
  /** 无高级参数时不渲染 */
  className?: string;
}

function readOpenState(toolKey: string): boolean {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}${toolKey}`) === '1';
  } catch {
    return false;
  }
}

export function AdvancedParamSection({
  toolKey,
  specs,
  values,
  onChange,
  disabledReasons = {},
  className = '',
}: AdvancedParamSectionProps) {
  const advancedSpecs = useMemo(() => specs.filter((s) => s.advanced), [specs]);
  const [open, setOpen] = useState<boolean>(() => readOpenState(toolKey));

  useEffect(() => {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${toolKey}`, open ? '1' : '0');
    } catch {
      /* localStorage 不可用时忽略 */
    }
  }, [toolKey, open]);

  const customized = useMemo(
    () => advancedSpecs.filter((s) => (values[s.key] ?? specDefault(s)) !== specDefault(s)),
    [advancedSpecs, values]
  );
  const unimplemented = advancedSpecs.filter((s) => s.implemented === false);

  const title =
    unimplemented.length > 0
      ? `部分未实现（${unimplemented.length} 项）`
      : customized.length > 0
        ? `已自定义 ${customized.length} 项`
        : '已使用推荐默认值';

  if (!advancedSpecs.length) return null;

  const resetOne = (spec: StepParamSpec) => onChange(spec.key, specDefault(spec));
  const resetGroup = (group: ParamGroup) => {
    for (const spec of advancedSpecs.filter((s) => (s.group ?? 'method') === group)) {
      onChange(spec.key, specDefault(spec));
    }
  };

  return (
    <div className={`border-t border-outline-variant pt-3 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 py-1 text-left"
      >
        <span className="text-xs font-semibold text-on-surface">高级设置</span>
        <span className="flex items-center gap-2 min-w-0">
          <span
            className={`text-[11px] truncate ${
              unimplemented.length > 0
                ? 'text-amber-700'
                : customized.length > 0
                  ? 'text-primary'
                  : 'text-on-surface-variant'
            }`}
          >
            {title}
          </span>
          <span className="text-xs text-on-surface-variant shrink-0">{open ? '收起 ▴' : '展开 ▾'}</span>
        </span>
      </button>

      {open && (
        <div className="mt-2 space-y-3">
          {customized.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => advancedSpecs.forEach(resetOne)}
                className="text-[11px] px-2 py-1 rounded bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant"
              >
                全部恢复默认
              </button>
            </div>
          )}

          {GROUP_ORDER.map((group) => {
            const items = advancedSpecs.filter((s) => (s.group ?? 'method') === group);
            if (!items.length) return null;
            const groupCustomized = items.some(
              (s) => (values[s.key] ?? specDefault(s)) !== specDefault(s)
            );
            return (
              <section key={group} className="min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h5 className="text-[11px] font-semibold text-on-surface-variant">
                    {PARAM_GROUP_LABEL[group]}
                  </h5>
                  {groupCustomized && (
                    <button
                      type="button"
                      onClick={() => resetGroup(group)}
                      className="text-[11px] text-primary hover:underline shrink-0"
                    >
                      恢复本组默认
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {items.map((spec) => {
                    const value = values[spec.key] ?? specDefault(spec);
                    const isCustom = value !== specDefault(spec);
                    const disabledReason =
                      disabledReasons[spec.key] ??
                      (spec.implemented === false
                        ? spec.implementedReason ?? '该参数暂未实现'
                        : undefined);
                    const disabled = !!disabledReason;
                    return (
                      <div key={spec.key} className="min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs text-on-surface-variant truncate">
                            {spec.label}
                            {spec.rangeHint ? (
                              <span className="ml-1 text-[10px] text-on-surface-variant/70">
                                {spec.rangeHint}
                              </span>
                            ) : null}
                          </label>
                          {isCustom && !disabled && (
                            <button
                              type="button"
                              onClick={() => resetOne(spec)}
                              className="text-[11px] text-primary hover:underline shrink-0"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>

                        {spec.kind === 'select' ? (
                          <select
                            value={value}
                            disabled={disabled}
                            onChange={(e) => onChange(spec.key, e.target.value)}
                            className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {(spec.options ?? []).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : spec.kind === 'checkbox' ? (
                          <label className="mt-1 flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
                            <input
                              type="checkbox"
                              checked={value === 'true'}
                              disabled={disabled}
                              onChange={(e) => onChange(spec.key, e.target.checked ? 'true' : 'false')}
                              className="w-4 h-4 rounded bg-surface-container-high disabled:opacity-50"
                            />
                            {spec.label}
                          </label>
                        ) : (
                          <input
                            type={spec.kind === 'number' ? 'number' : 'text'}
                            value={value}
                            disabled={disabled}
                            min={spec.min}
                            max={spec.max}
                            onChange={(e) => onChange(spec.key, e.target.value)}
                            className="w-full mt-1 px-2 py-1 bg-surface-container-high rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                        )}

                        <p className="text-[11px] text-on-surface-variant mt-1 leading-snug">
                          {spec.help}
                          {spec.defaultReason ? ` 默认 ${specDefault(spec)}：${spec.defaultReason}` : ''}
                        </p>
                        {disabled && (
                          <p className="text-[11px] text-amber-700 mt-0.5">不可用：{disabledReason}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
