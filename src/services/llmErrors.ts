/**
 * LLM 调用失败的类型与用户可读映射（前端服务层专用）
 *
 * 背景：原先 /api/chat、/api/npc/chat 等接口失败时，前端把错误吞掉并返回模板话术，
 * 用户看到的是一条「正常」回复，无法判断模型到底有没有接通。
 * 本模块统一错误码与展示文案，让「未配置 / 调用失败 / 超时 / 空响应」在日志与界面都可见。
 */

export type LlmFailureCode =
  | 'llm_not_configured'
  | 'llm_invalid_config'
  | 'llm_upstream_http_error'
  | 'llm_timeout'
  | 'llm_network_error'
  | 'llm_empty_response'
  | 'llm_invalid_output'
  | 'llm_error';

export interface LlmFailureInfo {
  code: LlmFailureCode;
  /** 上游 HTTP 状态码（若来自后端错误体） */
  status?: number;
  /** 给用户看的一句话原因（不包含任何密钥） */
  label: string;
  /** 原始信息，仅用于 console.error */
  detail: string;
}

/** 带错误码的 LLM 客户端异常（后端错误体或 SSE error 事件映射而来） */
export class LlmClientError extends Error {
  code: LlmFailureCode;
  status?: number;

  constructor(code: LlmFailureCode, message: string, status?: number) {
    super(message);
    this.name = 'LlmClientError';
    this.code = code;
    this.status = status;
  }
}

/** 把非 2xx 的接口响应转成带 code 的异常（后端已返回 { code, error }） */
export async function readApiFailure(response: Response): Promise<LlmClientError> {
  let code: LlmFailureCode = response.status === 503 ? 'llm_not_configured' : 'llm_error';
  let message = `HTTP ${response.status}`;
  try {
    const text = await response.text();
    if (text.trim()) {
      try {
        const body = JSON.parse(text) as { code?: string; error?: string };
        if (typeof body.code === 'string' && body.code.trim()) code = body.code.trim() as LlmFailureCode;
        if (typeof body.error === 'string' && body.error.trim()) message = body.error.trim();
        else message = `${message}：${text.trim().slice(0, 120)}`;
      } catch {
        message = `${message}：${text.trim().slice(0, 120)}`;
      }
    }
  } catch {
    // 读取失败体失败时保留状态码信息
  }
  return new LlmClientError(code, message, response.status);
}

/** 把任意异常归一成 LlmFailureInfo（含用户可读原因与日志用详情） */
export function describeLlmFailure(error: unknown): LlmFailureInfo {
  if (error instanceof LlmClientError) {
    return {
      code: error.code,
      status: error.status,
      label: labelOf(error.code, error.status),
      detail: error.message,
    };
  }
  const name = error instanceof Error ? error.name : '';
  const detail = error instanceof Error ? error.message : String(error);
  if (name === 'AbortError' || name === 'TimeoutError') {
    return { code: 'llm_timeout', label: labelOf('llm_timeout'), detail };
  }
  return { code: 'llm_error', label: labelOf('llm_error'), detail };
}

function labelOf(code: LlmFailureCode, status?: number): string {
  switch (code) {
    case 'llm_not_configured':
      return '服务端未配置模型密钥（LLM_API_KEY）';
    case 'llm_invalid_config':
      return '模型接口地址配置不合法（LLM_BASE_URL）';
    case 'llm_timeout':
      return '模型调用超时';
    case 'llm_network_error':
      return '无法连接模型服务';
    case 'llm_empty_response':
      return '模型返回空内容';
    case 'llm_invalid_output':
      return '模型输出格式异常';
    default:
      if (status === 401 || status === 403) return `模型密钥无效或无权限（HTTP ${status}）`;
      if (status === 429) return '模型调用额度或频率受限（HTTP 429）';
      if (status && status >= 500) return `模型服务异常（HTTP ${status}）`;
      return status ? `模型服务返回错误（HTTP ${status}）` : '模型服务调用失败';
  }
}

/** 在本地兜底话术前加一行明确标识，避免被误认为模型正常输出 */
export function withFailureNotice(text: string, info: LlmFailureInfo): string {
  return `【AI 模型未接通｜${info.label}】\n${text}`;
}

/** 在兜底话术末尾追加一行系统提示（用于 NPC 等需要保持人设语气的场景） */
export function appendFailureNotice(text: string, info: LlmFailureInfo): string {
  return `${text}\n\n（系统提示：AI 模型未接通，以上为预设回复。原因：${info.label}）`;
}
