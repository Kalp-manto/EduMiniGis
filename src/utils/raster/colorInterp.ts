/**
 * 颜色插值（纯函数）
 *
 * 背景：色带插值此前有两份实现——`colorRamps.ts` 的 lerpRampColor（符号/图例用）
 * 与 `rasterRender.ts` 的 lerpColor（渲染像素用）。两者算法一致但各写一套 hex 解析，
 * 改一处容易漏另一处。这里收敛成一份，两个调用方都从这里取。
 *
 * 只做数学，不依赖任何 DOM / 栅格类型。
 */

export type ColorStopLike = { t: number; color: string };

/** #rgb / #rrggbb → [r, g, b]（非法输入返回白色，避免渲染出随机色） */
export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return [255, 255, 255];
  const n = parseInt(h, 16);
  if (Number.isNaN(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex2 = (n: number): string =>
  Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/**
 * 按色标插值取色（t 为 0~1）
 * 入参 stops 允许乱序，内部先排序一次。
 */
export function lerpStops(stops: ColorStopLike[], t: number): string {
  if (stops.length === 0) return '#ffffff';
  const sorted = stops.length > 1 ? [...stops].sort((a, b) => a.t - b.t) : stops;
  if (sorted.length === 1 || t <= sorted[0]!.t) return sorted[0]!.color;
  if (t >= sorted[sorted.length - 1]!.t) return sorted[sorted.length - 1]!.color;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (t >= a.t && t <= b.t) {
      const k = b.t - a.t === 0 ? 0 : (t - a.t) / (b.t - a.t);
      const ar = hexToRgb(a.color);
      const br = hexToRgb(b.color);
      return `#${toHex2(ar[0] + (br[0] - ar[0]) * k)}${toHex2(ar[1] + (br[1] - ar[1]) * k)}${toHex2(ar[2] + (br[2] - ar[2]) * k)}`;
    }
  }
  return sorted[sorted.length - 1]!.color;
}
