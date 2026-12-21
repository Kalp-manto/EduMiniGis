/**
 * 阅读位置记忆
 *
 * 只存小节锚点、小节内偏移和阅读百分比；不存任何个人信息，
 * localStorage 不可用时静默降级为「本次有效」。
 */
const KEY = 'learn.readingPosition.v2';

export interface SavedPosition {
  anchor: string;
  offset: number;
  percent: number;
  title: string;
  sectionTitle: string;
  updatedAt: number;
}

export function loadPosition(): SavedPosition | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedPosition>;
    if (!data || typeof data.anchor !== 'string' || typeof data.offset !== 'number') return null;
    return {
      anchor: data.anchor,
      offset: Math.max(0, data.offset),
      percent: typeof data.percent === 'number' ? Math.min(100, Math.max(0, data.percent)) : 0,
      title: typeof data.title === 'string' ? data.title : '',
      sectionTitle: typeof data.sectionTitle === 'string' ? data.sectionTitle : '',
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function savePosition(position: SavedPosition): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(position));
  } catch {
    /* 隐私模式或存储已满：跳过，不影响阅读 */
  }
}

export function clearPosition(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
