// AI 访问码管理（仅内存）
// 访问码只保存在当前页面内存中，刷新/关闭页面即清空；不再写入 sessionStorage。
// 用户自己的 API 地址 / Key / 模型同样由 aiConfig.ts 以内存方式统一管理。
import { getAiConfig, getAiRequestHeaders, setAiConfig } from './aiConfig';

export function getAiAccessCode(): string {
  return getAiConfig().accessCode;
}

export function setAiAccessCode(code: string): void {
  setAiConfig({ accessCode: code });
}

export function clearAiAccessCode(): void {
  setAiConfig({ accessCode: '' });
}

/** 给 fetch 请求附加访问码与用户内存 API 配置请求头的便捷包装 */
export function aiAccessHeaders(): Record<string, string> {
  return getAiRequestHeaders();
}
