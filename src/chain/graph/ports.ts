/**
 * 端口类型兼容（唯一出口）
 *
 * 规则来自现有 R4 的严格相等，再放宽 4 条矢量子类型：
 * vector-any 接受任意矢量；具体矢量端口接受自身与 vector-any。
 * dem / raster-* / table / layout 保持同型，不做隐式类型提升
 * （例如 dem 产出不允许直连 raster-continuous 输入）。
 */
import type { SlotKind } from '../types';

export const SLOT_KINDS: SlotKind[] = [
  'dem',
  'raster-continuous',
  'raster-categorical',
  'vector-point',
  'vector-line',
  'vector-polygon',
  'vector-any',
  'table',
  'layout',
];

const ACCEPTS: Record<SlotKind, readonly SlotKind[]> = {
  dem: ['dem'],
  'raster-continuous': ['raster-continuous'],
  'raster-categorical': ['raster-categorical'],
  'vector-point': ['vector-point', 'vector-any'],
  'vector-line': ['vector-line', 'vector-any'],
  'vector-polygon': ['vector-polygon', 'vector-any'],
  'vector-any': ['vector-any', 'vector-point', 'vector-line', 'vector-polygon'],
  table: ['table'],
  layout: ['layout'],
};

/** target 端口是否接受 source 产出 */
export function kindAccepts(target: SlotKind, source: SlotKind): boolean {
  return (ACCEPTS[target] ?? []).includes(source);
}

export const SLOT_KIND_LABEL: Record<SlotKind, string> = {
  dem: 'DEM',
  'raster-continuous': '连续栅格',
  'raster-categorical': '类别栅格',
  'vector-point': '点图层',
  'vector-line': '线图层',
  'vector-polygon': '面图层',
  'vector-any': '任意矢量',
  table: '表格',
  layout: '布局',
};

/** 端口不兼容时给一行可读原因，例如「需要线图层，上游产出面图层」 */
export function describeIncompatibility(target: SlotKind, source: SlotKind): string {
  return `需要${SLOT_KIND_LABEL[target]}，上游产出${SLOT_KIND_LABEL[source]}`;
}
