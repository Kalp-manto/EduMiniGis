import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AI_MODEL_SERIES,
  getAiSeriesMeta,
  isAiConfigComplete,
  resetAiConfig,
  setAiConfig,
  useAiConfig,
  type AiModelSeries,
} from '../utils/aiConfig.ts';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * 教学站 AI 设置弹窗。
 * 用户只需在浏览器前端填写 API 地址、API Key 并选择模型即可开启 AI；
 * 所有配置只保存在当前页面内存中，刷新或关闭页面即消失。
 */
export function AiSettingsModal({ open, onClose }: Props) {
  const config = useAiConfig();
  const [series, setSeries] = useState<AiModelSeries>(config.series);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [model, setModel] = useState(config.model);
  const [accessCodeEnabled, setAccessCodeEnabled] = useState(config.accessCodeEnabled);
  const [accessCode, setAccessCode] = useState(config.accessCode);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSeries(config.series);
    setBaseUrl(config.baseUrl);
    setApiKey(config.apiKey);
    setModel(config.model);
    setAccessCodeEnabled(config.accessCodeEnabled);
    setAccessCode(config.accessCode);
    setShowKey(false);
    setError('');
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  const seriesMeta = useMemo(() => getAiSeriesMeta(series), [series]);
  const modelOptions = seriesMeta.models;
  const knownModel = modelOptions.some((item) => item.id === model);
  const complete = isAiConfigComplete(config);

  if (!open) return null;

  const changeSeries = (next: AiModelSeries) => {
    const nextMeta = getAiSeriesMeta(next);
    setSeries(next);
    setBaseUrl(nextMeta.baseUrl);
    setModel(nextMeta.models[0]?.id ?? '');
    setError('');
  };

  const handleSave = () => {
    const nextBaseUrl = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
    const nextKey = apiKey.trim();
    const nextModel = model.trim();
    const nextCode = accessCode.trim();
    if (!nextBaseUrl || !/^https?:\/\//i.test(nextBaseUrl)) {
      setError('请填写以 http:// 或 https:// 开头的 API 地址。');
      return;
    }
    if (!nextKey) {
      setError('请填写 API Key。');
      return;
    }
    if (!nextModel) {
      setError('请选择或填写模型名称。');
      return;
    }
    if (accessCodeEnabled && !nextCode) {
      setError('已开启访问码验证，请填写访问码；不需要验证时可关闭该开关。');
      return;
    }
    setAiConfig({
      series,
      baseUrl: nextBaseUrl,
      apiKey: nextKey,
      model: nextModel,
      accessCodeEnabled,
      accessCode: nextCode,
    });
    setError('');
    onClose();
  };

  const handleClear = () => {
    resetAiConfig();
    setSeries('zhipu');
    setBaseUrl('https://open.bigmodel.cn/api/paas/v4');
    setApiKey('');
    setModel('glm-4-flash');
    setAccessCodeEnabled(false);
    setAccessCode('');
    setError('');
  };

  return createPortal(
    <div
      className="ai-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 模型与密钥设置"
      data-testid="ai-settings-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="ai-settings-modal">
        <header className="ai-settings-head">
          <div>
            <p className="ai-settings-eyebrow">AI 设置</p>
            <h3>用自己的 API 开启课堂助手</h3>
          </div>
          <button
            type="button"
            className="ai-settings-close"
            onClick={onClose}
            aria-label="关闭 AI 设置"
            data-testid="ai-settings-close"
          >
            ×
          </button>
        </header>

        <div className="ai-settings-body">
          <div className="ai-settings-note">
            <span className={`ai-settings-status${complete ? ' is-ready' : ''}`} data-testid="ai-settings-status">
              {complete ? '已启用内存配置' : '未配置用户 API'}
            </span>
            <p>
              填写自己的 API 地址、API Key 和模型即可使用，无需修改代码或配置服务器。
              <strong>所有数据仅保存在当前页面内存，刷新或关闭页面即消失。</strong>
            </p>
          </div>

          <div className="ai-settings-field">
            <label htmlFor="ai-settings-series">模型系列</label>
            <select
              id="ai-settings-series"
              data-testid="ai-settings-series"
              value={series}
              onChange={(event) => changeSeries(event.target.value as AiModelSeries)}
            >
              {AI_MODEL_SERIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <p className="ai-settings-hint">{seriesMeta.description}</p>
          </div>

          <div className="ai-settings-field">
            <label htmlFor="ai-settings-model">模型</label>
            {series === 'custom' ? (
              <input
                id="ai-settings-model"
                data-testid="ai-settings-model"
                type="text"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="例如 deepseek-chat / glm-4-flash"
                spellCheck={false}
              />
            ) : (
              <select
                id="ai-settings-model"
                data-testid="ai-settings-model"
                value={knownModel ? model : modelOptions[0]?.id ?? ''}
                onChange={(event) => setModel(event.target.value)}
              >
                {modelOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                    {item.hint ? `（${item.hint}）` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="ai-settings-field">
            <label htmlFor="ai-settings-base-url">API 地址（Base URL）</label>
            <input
              id="ai-settings-base-url"
              data-testid="ai-settings-base-url"
              type="text"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://open.bigmodel.cn/api/paas/v4"
              spellCheck={false}
            />
            <p className="ai-settings-hint">选择模型系列后会自动填入，也可手动改为兼容接口地址。</p>
          </div>

          <div className="ai-settings-field">
            <label htmlFor="ai-settings-api-key">API Key</label>
            <div className="ai-settings-key-row">
              <input
                id="ai-settings-api-key"
                data-testid="ai-settings-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="off"
                placeholder="只保存在当前页面内存"
              />
              <button type="button" className="ai-settings-ghost-btn" onClick={() => setShowKey((v) => !v)}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
          </div>

          <div className="ai-settings-access">
            <label className="ai-settings-check">
              <input
                type="checkbox"
                data-testid="ai-settings-access-toggle"
                checked={accessCodeEnabled}
                onChange={(event) => {
                  setAccessCodeEnabled(event.target.checked);
                  setError('');
                }}
              />
              <span>
                开启访问码验证
                <small>关闭时，只需填写 API 地址、API Key 和模型；开启后需输入访问码才能使用 AI。</small>
              </span>
            </label>
            {accessCodeEnabled && (
              <input
                data-testid="ai-settings-access-code"
                type="password"
                value={accessCode}
                onChange={(event) => setAccessCode(event.target.value)}
                autoComplete="off"
                placeholder="访问码（只保存在当前页面内存）"
              />
            )}
          </div>

          {error && (
            <p className="ai-settings-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="ai-settings-actions">
          <button type="button" className="ai-settings-ghost-btn" onClick={handleClear} data-testid="ai-settings-clear">
            清空配置
          </button>
          <span className="ai-settings-spacer" />
          <button type="button" className="ai-settings-ghost-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="ai-settings-primary-btn" onClick={handleSave} data-testid="ai-settings-save">
            保存并启用
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
