/**
 * 编译期断言工具（纯类型，不产生任何运行时代码）
 *
 * 用途：给「多张表必须同时覆盖同一组 key」这类只能靠人工同步的地方加护栏。
 * 漏改时 `tsc` 直接报错，而不是运行期静默失效或在统计里悄悄少一项。
 *
 * 用法：
 *   type _Ok = Expect<Covers<'a' | 'b', 'a' | 'b' | 'c'>>; // true，通过
 *   type _Bad = Expect<Covers<'a' | 'b', 'a'>>;            // false，编译期报错
 */

/** 要求类型参数恰为 true；传 false 时在使用处报错 */
export type Expect<T extends true> = T;

/** A 的每个成员都能赋给 B（A ⊆ B）时返回 true，否则 false */
export type Covers<A, B> = [A] extends [B] ? true : false;
