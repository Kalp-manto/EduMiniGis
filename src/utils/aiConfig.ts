/**
 * 浏览器内存级 AI 配置。
 *
 * 用户在界面设置中填写自己的 API 地址、API Key、模型，可选开启访问码验证。
 * 所有数据只保存在当前页面的 JS 内存中，不写入 localStorage / sessionStorage / Cookie，
 * 刷新或关闭页面即自动清空；服务端仅在单次请求中透传这些凭据，不做持久化。
 */
import { useSyncExternalStore } from 'react';

export type AiModelSeries = 'zhipu' | 'deepseek' | 'openai' | 'qwen' | 'siliconflow' | 'custom';

export interface AiModelOption {
  id: string;
  label: string;
  hint?: string;
}

export interface AiModelSeriesOption {
  id: AiModelSeries;
  label: string;
  description: string;
  baseUrl: string;
  models: AiModelOption[];
}

export const AI_MODEL_SERIES: AiModelSeriesOption[] = [
  {
    id: 'zhipu',
    label: '智谱系（GLM）',
    description: '智谱 BigModel，OpenAI 兼容接口',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-4-flash', label: 'glm-4-flash', hint: '免费 / 推荐' },
      { id: 'glm-4-flashx', label: 'glm-4-flashx', hint: '更快' },
      { id: 'glm-4-air', label: 'glm-4-air' },
      { id: 'glm-4-plus', label: 'glm-4-plus', hint: '能力更强' },
      { id: 'glm-4-long', label: 'glm-4-long', hint: '长文本' },
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 系（DS）',
    description: 'DeepSeek 开放平台，OpenAI 兼容接口',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-chat', label: 'deepseek-chat', hint: '通用对话' },
      { id: 'deepseek-reasoner', label: 'deepseek-reasoner', hint: '推理模型' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI 系',
    description: 'OpenAI 官方接口',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini', hint: '轻量 / 推荐' },
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'gpt-4.1', label: 'gpt-4.1' },
    ],
  },
  {
    id: 'qwen',
    label: '通义千问系（Qwen）',
    description: '阿里云百炼 DashScope，OpenAI 兼容接口',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-turbo', label: 'qwen-turbo', hint: '快速 / 推荐' },
      { id: 'qwen-plus', label: 'qwen-plus' },
      { id: 'qwen-max', label: 'qwen-max', hint: '能力更强' },
      { id: 'qwen-long', label: 'qwen-long', hint: '长文本' },
    ],
  },
  {
    id: 'siliconflow',
    label: '硅基流动系（SiliconFlow）',
    description: 'SiliconFlow 开放平台，OpenAI 兼容接口',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: [
      { id: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen2.5-7B-Instruct', hint: '轻量' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', label: 'Qwen2.5-72B-Instruct' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek-V3' },
      { id: 'deepseek-ai/DeepSeek-R1', label: 'DeepSeek-R1', hint: '推理模型' },
    ],
  },
  {
    id: 'custom',
    label: '自定义（OpenAI 兼容）',
    description: '任意 OpenAI 兼容 /chat/completions 接口',
    baseUrl: '',
    models: [],
  },
];

export interface AiRuntimeConfig {
  series: AiModelSeries;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 是否要求输入访问码后才允许调用 AI */
  accessCodeEnabled: boolean;
  /** 访问码（同样只保存在内存中） */
  accessCode: string;
}

export const DEFAULT_AI_CONFIG: AiRuntimeConfig = {
  series: 'zhipu',
  baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  apiKey: '',
  model: 'glm-4-flash',
  accessCodeEnabled: false,
  accessCode: '',
};

let current: AiRuntimeConfig = { ...DEFAULT_AI_CONFIG };
const listeners = new Set<() => void>();

export function getAiConfig(): AiRuntimeConfig {
  return current;
}

export function subscribeAiConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function setAiConfig(patch: Partial<AiRuntimeConfig>): void {
  current = { ...current, ...patch };
  emit();
}

export function resetAiConfig(): void {
  current = { ...DEFAULT_AI_CONFIG };
  emit();
}

export function useAiConfig(): AiRuntimeConfig {
  return useSyncExternalStore(subscribeAiConfig, getAiConfig, () => DEFAULT_AI_CONFIG);
}

export function getAiSeriesMeta(series: AiModelSeries): AiModelSeriesOption {
  return AI_MODEL_SERIES.find((item) => item.id === series) ?? AI_MODEL_SERIES[0];
}

export function normalizeAiBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
}

export function isAiConfigComplete(config: AiRuntimeConfig = current): boolean {
  return Boolean(config.apiKey.trim() && config.baseUrl.trim() && config.model.trim());
}

export function isAccessCodeSatisfied(config: AiRuntimeConfig = current): boolean {
  if (isAiConfigComplete(config)) {
    return !config.accessCodeEnabled || Boolean(config.accessCode.trim());
  }
  // 没有填写自己的 API 时，回退到服务端共享模型；仍沿用原有访问码输入。
  return Boolean(config.accessCode.trim());
}

export function getAiConfigLabel(config: AiRuntimeConfig = current): string {
  if (!isAiConfigComplete(config)) return '服务端默认模型';
  const series = getAiSeriesMeta(config.series);
  return `${series.label} / ${config.model}`;
}

/**
 * 生成 AI 请求头。
 * - 用户配置完整时，把 Base URL / API Key / 模型 / 访问码开关随请求带给本机服务端；
 * - 仅填写访问码时，保持旧的服务端共享模型 + 访问码流程。
 */
export function getAiRequestHeaders(): Record<string, string> {
  const config = current;
  const headers: Record<string, string> = {};
  if (isAiConfigComplete(config)) {
    headers['x-ai-api-key'] = config.apiKey.trim();
    headers['x-ai-base-url'] = normalizeAiBaseUrl(config.baseUrl);
    headers['x-ai-model'] = config.model.trim();
    headers['x-ai-require-access-code'] = config.accessCodeEnabled ? '1' : '0';
  }
  if (config.accessCode.trim()) {
    headers['x-ai-access-code'] = config.accessCode.trim();
  }
  return headers;
}
