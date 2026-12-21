import { useEffect, useMemo, useState } from 'react';
import {
  AI_MODEL_SERIES,
  getAiSeriesMeta,
  isAiConfigComplete,
  resetAiConfig,
  setAiConfig,
  useAiConfig,
  type AiModelSeries,
} from '../utils/aiConfig';

/**
 * 界面设置中的 AI 模型配置表单。
 * 只写入浏览器内存，不写入 localStorage / sessionStorage；刷新即清空。
 */
export function AiSettingsForm() {
  const config = useAiConfig();
  const [series, setSeries] = useState<AiModelSeries>(config.series);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [model, setModel] = useState(config.model);
  const [accessCodeEnabled, setAccessCodeEnabled] = useState(config.accessCodeEnabled);
  const [accessCode, setAccessCode] = useState(config.accessCode);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');
  const [savedTip, setSavedTip] = useState('');

  // 其他入口（例如 AI 助手清除配置）更新了内存配置时，同步表单草稿。
  useEffect(() => {
    setSeries(config.series);
    setBaseUrl(config.baseUrl);
    setApiKey(config.apiKey);
    setModel(config.model);
    setAccessCodeEnabled(config.accessCodeEnabled);
    setAccessCode(config.accessCode);
  }, [config]);

  const seriesMeta = useMemo(() => getAiSeriesMeta(series), [series]);
  const modelOptions = seriesMeta.models;
  const knownModel = modelOptions.some((item) => item.id === model);
  const complete = isAiConfigComplete(config);

  const changeSeries = (next: AiModelSeries) => {
    const nextMeta = getAiSeriesMeta(next);
    setSeries(next);
    setBaseUrl(nextMeta.baseUrl);
    setModel(nextMeta.models[0]?.id ?? '');
    setError('');
    setSavedTip('');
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
    setSavedTip('已保存到当前页面内存，刷新后自动清除。');
  };

  const handleClear = () => {
    resetAiConfig();
    setError('');
    setSavedTip('已清空内存中的 AI 配置。');
  };

  return (
    <div className="space-y-3 select-text" data-testid="ai-settings-form">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] leading-relaxed text-on-surface-variant opacity-80">
          填写自己的 API 地址、API Key 和模型即可开启 AI，无需改代码或配置服务器。
          <span className="block font-medium text-on-surface">
            所有数据仅保存在当前页面内存，刷新或关闭页面即消失。
          </span>
        </p>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
            complete ? 'bg-primary/15 text-primary' : 'bg-surface-container-high text-on-surface-variant'
          }`}
          data-testid="ai-settings-status"
        >
          {complete ? '已启用内存配置' : '未配置用户 API'}
        </span>
      </div>

      <div>
        <label className="block text-[11px] text-on-surface-variant mb-1" htmlFor="ai-settings-series">
          模型系列
        </label>
        <select
          id="ai-settings-series"
          data-testid="ai-settings-series"
          value={series}
          onChange={(e) => changeSeries(e.target.value as AiModelSeries)}
          className="w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
        >
          {AI_MODEL_SERIES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[10px] text-on-surface-variant opacity-70">{seriesMeta.description}</p>
      </div>

      <div>
        <label className="block text-[11px] text-on-surface-variant mb-1" htmlFor="ai-settings-model">
          模型
        </label>
        {series === 'custom' ? (
          <input
            id="ai-settings-model"
            data-testid="ai-settings-model"
            type="text"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setSavedTip('');
            }}
            placeholder="例如 deepseek-chat / glm-4-flash"
            className="w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
          />
        ) : (
          <select
            id="ai-settings-model"
            data-testid="ai-settings-model"
            value={knownModel ? model : modelOptions[0]?.id ?? ''}
            onChange={(e) => {
              setModel(e.target.value);
              setSavedTip('');
            }}
            className="w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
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

      <div>
        <label className="block text-[11px] text-on-surface-variant mb-1" htmlFor="ai-settings-base-url">
          API 地址（Base URL）
        </label>
        <input
          id="ai-settings-base-url"
          data-testid="ai-settings-base-url"
          type="text"
          value={baseUrl}
          onChange={(e) => {
            setBaseUrl(e.target.value);
            setSavedTip('');
          }}
          placeholder="https://open.bigmodel.cn/api/paas/v4"
          spellCheck={false}
          className="w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
        />
        <p className="mt-1 text-[10px] text-on-surface-variant opacity-70">
          选择模型系列后会自动填入，可手动修改为兼容接口地址。
        </p>
      </div>

      <div>
        <label className="block text-[11px] text-on-surface-variant mb-1" htmlFor="ai-settings-api-key">
          API Key
        </label>
        <div className="flex gap-1.5">
          <input
            id="ai-settings-api-key"
            data-testid="ai-settings-api-key"
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              setSavedTip('');
            }}
            autoComplete="off"
            placeholder="只保存在当前页面内存"
            className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="shrink-0 rounded border border-outline-variant px-2 py-1 text-[10px] text-on-surface-variant hover:bg-surface-container"
          >
            {showKey ? '隐藏' : '显示'}
          </button>
        </div>
      </div>

      <div className="rounded border border-outline-variant bg-surface-container/50 p-2.5">
        <label className="flex items-start gap-2 text-xs text-on-surface-variant cursor-pointer">
          <input
            type="checkbox"
            data-testid="ai-settings-access-toggle"
            className="accent-primary mt-0.5"
            checked={accessCodeEnabled}
            onChange={(e) => {
              setAccessCodeEnabled(e.target.checked);
              setError('');
              setSavedTip('');
            }}
          />
          <span>
            开启访问码验证
            <span className="block text-[10px] opacity-70 mt-0.5">
              关闭时，使用自己的 API 只需填写 API 地址、API Key 和模型；开启后需输入访问码才能使用 AI。
            </span>
          </span>
        </label>
        {accessCodeEnabled && (
          <input
            data-testid="ai-settings-access-code"
            type="password"
            value={accessCode}
            onChange={(e) => {
              setAccessCode(e.target.value);
              setSavedTip('');
            }}
            autoComplete="off"
            placeholder="访问码（只保存在当前页面内存）"
            className="mt-2 w-full rounded border border-outline-variant bg-surface px-2 py-1.5 text-xs text-on-surface focus:border-primary focus:outline-none"
          />
        )}
      </div>

      {error && (
        <p className="text-[11px] text-error" role="alert">
          {error}
        </p>
      )}
      {savedTip && <p className="text-[11px] text-success">{savedTip}</p>}

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="ai-settings-save"
          onClick={handleSave}
          className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          保存并启用
        </button>
        <button
          type="button"
          data-testid="ai-settings-clear"
          onClick={handleClear}
          className="rounded-lg border border-outline-variant px-3 py-1.5 text-xs text-on-surface-variant hover:bg-surface-container"
        >
          清空配置
        </button>
        <span className="ml-auto text-[10px] text-on-surface-variant opacity-70">
          仅当前页面有效
        </span>
      </div>
    </div>
  );
}
