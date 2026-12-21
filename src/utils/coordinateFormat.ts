/**
 * 坐标格式化与解析工具
 *
 * 支持十进制度（116.3975）与度分秒（116°23′51″E / E116 23 51 / 116 23 51）两种写法。
 * 解析顺序统一为「纬度、经度」，与底部状态栏的展示顺序保持一致。
 */

export type CoordKind = 'lat' | 'lng';

/** 十进制度 → 度分秒各分量（含方向字符） */
export function decimalToDmsParts(
  value: number,
  kind: CoordKind,
): { deg: number; min: number; sec: number; dir: string } {
  const abs = Math.abs(value);
  let deg = Math.floor(abs);
  let min = Math.floor((abs - deg) * 60);
  let sec = (abs - deg - min / 60) * 3600;
  // 四舍五入到 0.1 秒后可能进位到 60 秒
  sec = Math.round(sec * 10) / 10;
  if (sec >= 60) {
    sec -= 60;
    min += 1;
  }
  if (min >= 60) {
    min -= 60;
    deg += 1;
  }
  const dir = kind === 'lat' ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'W';
  return { deg, min, sec, dir };
}

/** 十进制度 → 度分秒字符串（如 30°15′32.4″N） */
export function formatDms(value: number, kind: CoordKind, withSeconds = true): string {
  if (!Number.isFinite(value)) return '—';
  const { deg, min, sec, dir } = decimalToDmsParts(value, kind);
  if (!withSeconds) return `${deg}°${String(min).padStart(2, '0')}′${dir}`;
  const secText = sec < 10 ? `0${sec.toFixed(1)}` : sec.toFixed(1);
  return `${deg}°${String(min).padStart(2, '0')}′${secText}″${dir}`;
}

/** 「纬度, 经度」度分秒格式 */
export function formatLatLngDms(lat: number, lng: number): string {
  return `${formatDms(lat, 'lat')}, ${formatDms(lng, 'lng')}`;
}

/** 「纬度, 经度」十进制度格式（6 位小数） */
export function formatLatLngDecimal(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '—';
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

/**
 * 解析用户输入的坐标（十进制或度分秒），返回十进制度；无效返回 null。
 * 支持：116.3975 / 116°23′51″E / E116 23 51 / 116 23 51 / 116°23.5' / 116°23'51"N
 */
export function parseCoordinate(input: string, kind: CoordKind): number | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;

  // 方位字母（含中文）→ 符号
  let sign = 1;
  let text = raw.toUpperCase();
  const positive = kind === 'lat' ? 'N' : 'E';
  const negative = kind === 'lat' ? 'S' : 'W';
  // 允许方向字母出现在首尾
  const dirMatch = text.match(/[NSEW]/);
  if (dirMatch) {
    if (dirMatch[0] === negative) sign = -1;
    else if (dirMatch[0] !== positive) return null; // 错误的方位（如纬度写 E）
    text = text.replace(/[NSEW]/g, '');
  }
  if (/[北南东西]/.test(raw)) {
    if (raw.includes(kind === 'lat' ? '南' : '西')) sign = -1;
    text = text.replace(/\s/g, '').replace(/[北南东西]/g, '');
  }

  // 去除度分秒符号与常见分隔符，统一成空格
  text = text
    .replace(/[°º˚]/g, ' ')
    .replace(/[′'’]/g, ' ')
    .replace(/[″"”]/g, ' ')
    .replace(/[,，:：]/g, ' ')
    .trim();
  if (!text) return null;

  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  let value: number;
  if (nums.length === 1) {
    value = nums[0]!;
  } else if (nums.length === 2) {
    // 度 + 分（允许带小数分）
    value = nums[0]! + nums[1]! / 60;
  } else {
    // 度 + 分 + 秒
    value = nums[0]! + nums[1]! / 60 + nums[2]! / 3600;
  }

  value *= sign;
  const limit = kind === 'lat' ? 90 : 180;
  if (Math.abs(value) > limit + 1e-9) return null;
  return value;
}

/** 「纬度, 经度」整体解析：任一项失败返回 null */
export function parseLatLng(latText: string, lngText: string): { lat: number; lng: number } | null {
  const lat = parseCoordinate(latText, 'lat');
  const lng = parseCoordinate(lngText, 'lng');
  if (lat === null || lng === null) return null;
  return { lat, lng };
}
