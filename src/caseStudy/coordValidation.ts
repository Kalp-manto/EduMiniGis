/**
 * 情景案例·坐标输入校验
 * NPC 在“出发”前提示用户在左下角读取天目山坐标并输入。
 * 判定从宽：只要存在一个纬度数字四舍五入≈30、一个经度数字四舍五入≈119 即判对，小数位数不限制。
 */

/** 期望的区域（天目山东经≈119、北纬≈30） */
const EXPECT_LAT = 30;
const EXPECT_LNG = 119;

export interface CoordParseResult {
  ok: boolean;
  lat: number | null;
  lng: number | null;
  hint: string | null;
}

/** 从用户输入中抽取数字（忽略文字/单位/方向符号） */
function extractNumbers(input: string): number[] {
  const matches = input.match(/-?\d+(?:\.\d+)?/g) || [];
  return matches.map(Number);
}

/** 区域判定：取整数部分（用户只要"纬30、经119"那个区域，小数位忽略） */
const region = (n: number) => Math.floor(n);

/**
 * 解析并校验坐标输入。
 * - ok: 是否判对（整数部分存在纬≈30 与经≈119）
 * - hint: 未通过时的友好提示
 */
export function parseCoordInput(input: string): CoordParseResult {
  const nums = extractNumbers(input);

  // 判定：存在整数部分===30 的候选（纬度）与 ===119 的候选（经度）
  let lat: number | null = null;
  let lng: number | null = null;
  for (const n of nums) {
    const r = region(n);
    if (r === EXPECT_LAT && lat === null) lat = n;
    if (r === EXPECT_LNG && lng === null) lng = n;
  }
  // 若只给了两个数且唯一配对成功，也视为通过
  if (lat === null && lng === null && nums.length >= 2) {
    const a = region(nums[0]);
    const b = region(nums[1]);
    if (a === EXPECT_LAT && b === EXPECT_LNG) {
      lat = nums[0];
      lng = nums[1];
    } else if (a === EXPECT_LNG && b === EXPECT_LAT) {
      lng = nums[0];
      lat = nums[1];
    }
  }

  if (lat !== null && lng !== null) {
    return { ok: true, lat, lng, hint: null };
  }
  return {
    ok: false,
    lat,
    lng,
    hint: '提示：经纬度就写在左下角哦，纬度在 30°N、经度在 119°E 附近，小数点后几位没关系，输入「30, 119」即可。',
  };
}