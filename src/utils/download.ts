/**
 * 浏览器端文件下载统一入口。
 *
 * 为什么单独一层：站内已有十余处各自 new Blob + createObjectURL + a.click 的写法，
 * 新增导出能力若再各写一份，后续改行为（例如统一加 BOM、统一回收 URL）必然漏改。
 * 本模块只做「Blob → 本地文件」，不做任何业务判断。
 */

/** 文件时间戳：20261113-164530 */
export function fileStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 去掉文件名中的非法字符，空名回退 fallback */
export function safeFileBase(name: string, fallback = 'untitled'): string {
  const cleaned = (name || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

/** 触发一次浏览器下载（不返回 Promise：下载是同步触发的） */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立即回收在部分浏览器会中断下载，延迟释放
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 文本下载（CSV/SVG/JSON 等） */
export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}
