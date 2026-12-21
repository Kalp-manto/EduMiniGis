/**
 * 字段计算器：安全表达式解析 / 求值 / 批量落值。
 *
 * 设计要点：
 * - 不使用 eval；自写词法 + 递归下降，表达式只访问 feature.properties 与几何。
 * - 字段值仍存于 feature.properties，本模块只负责“算出来”，不定义第二套数据。
 * - 类型不匹配、除零、空值、越界都返回明确错误（不是静默 null）。
 */
import type { Feature, Geometry } from 'geojson';
import * as turf from '@turf/turf';
import type { Layer, LayerField, LayerFieldType } from '../types';

// ---------------------------------------------------------------- 对外类型

/** 单要素计算错误（消息可直接展示给用户） */
export class FieldExpressionError extends Error {}

export interface FieldEvalOk {
  ok: true;
  value: string | number | null;
  warnings: string[];
}

export interface FieldEvalFail {
  ok: false;
  error: string;
}

export type FieldEvalResult = FieldEvalOk | FieldEvalFail;

export interface FieldComputeRow {
  featureId: string;
  index: number;
  oldValue: unknown;
  ok: boolean;
  value: string | number | null;
  warnings: string[];
  error?: string;
  /** 不在计算范围内（如只算选中要素时的其它要素） */
  skipped?: boolean;
}

export interface FieldComputeResult {
  rows: FieldComputeRow[];
  success: number;
  failed: number;
  empty: number;
  skipped: number;
  /** 表达式整体解析失败（此时 rows 为空） */
  parseError?: string;
}

export interface FunctionReferenceItem {
  name: string;
  signature: string;
  category: '数值' | '字符串' | '条件与空值' | '类型转换' | '几何';
  description: string;
  example: string;
}

/** 函数速查（UI 展示 + 文档复用） */
export const FUNCTION_REFERENCE: FunctionReferenceItem[] = [
  { name: 'abs', signature: 'abs(x)', category: '数值', description: '绝对值', example: 'abs([变化量])' },
  { name: 'ceil', signature: 'ceil(x)', category: '数值', description: '向上取整', example: 'ceil([面积])' },
  { name: 'floor', signature: 'floor(x)', category: '数值', description: '向下取整', example: 'floor([人口]/1000)' },
  { name: 'round', signature: 'round(x[, 位数])', category: '数值', description: '四舍五入，可指定小数位', example: 'round([人口密度], 2)' },
  { name: 'trunc', signature: 'trunc(x)', category: '数值', description: '截断小数部分', example: 'trunc([长度])' },
  { name: 'sqrt', signature: 'sqrt(x)', category: '数值', description: '平方根（x 不能为负）', example: 'sqrt([面积])' },
  { name: 'pow', signature: 'pow(a, b)', category: '数值', description: 'a 的 b 次方', example: 'pow([半径], 2)' },
  { name: 'exp', signature: 'exp(x)', category: '数值', description: 'e 的 x 次方', example: 'exp([指数])' },
  { name: 'log', signature: 'log(x)', category: '数值', description: '自然对数（x > 0）', example: 'log([人口])' },
  { name: 'log10', signature: 'log10(x)', category: '数值', description: '常用对数（x > 0）', example: 'log10([人口])' },
  { name: 'sign', signature: 'sign(x)', category: '数值', description: '符号：-1 / 0 / 1', example: 'sign([差值])' },
  { name: 'mod', signature: 'mod(a, b)', category: '数值', description: '取余（b 不能为 0）', example: 'mod([编号], 2)' },
  { name: 'min', signature: 'min(a, b, ...)', category: '数值', description: '最小值', example: 'min([人口], [承载力])' },
  { name: 'max', signature: 'max(a, b, ...)', category: '数值', description: '最大值', example: 'max([人口], 0)' },
  { name: 'sum', signature: 'sum(a, b, ...)', category: '数值', description: '求和', example: 'sum([城镇人口], [农村人口])' },
  { name: 'avg', signature: 'avg(a, b, ...)', category: '数值', description: '平均值', example: 'avg([上半年], [下半年])' },
  { name: 'len', signature: 'len(s)', category: '字符串', description: '字符数', example: 'len([名称])' },
  { name: 'left', signature: 'left(s, n)', category: '字符串', description: '取左侧 n 个字符', example: 'left([行政区代码], 6)' },
  { name: 'right', signature: 'right(s, n)', category: '字符串', description: '取右侧 n 个字符', example: 'right([行政区代码], 3)' },
  { name: 'mid', signature: 'mid(s, 起始[, 长度])', category: '字符串', description: '从第 n 个字符起截取（1 开始）', example: 'mid([行政区代码], 3, 2)' },
  { name: 'upper', signature: 'upper(s)', category: '字符串', description: '转大写', example: 'upper([代码])' },
  { name: 'lower', signature: 'lower(s)', category: '字符串', description: '转小写', example: 'lower([代码])' },
  { name: 'trim', signature: 'trim(s)', category: '字符串', description: '去掉首尾空白', example: 'trim([名称])' },
  { name: 'ltrim', signature: 'ltrim(s)', category: '字符串', description: '去掉左侧空白', example: 'ltrim([名称])' },
  { name: 'rtrim', signature: 'rtrim(s)', category: '字符串', description: '去掉右侧空白', example: 'rtrim([名称])' },
  { name: 'concat', signature: 'concat(a, b, ...)', category: '字符串', description: '连接多个值', example: 'concat([省], [市])' },
  { name: 'replace', signature: 'replace(s, 旧, 新)', category: '字符串', description: '替换全部匹配文本', example: 'replace([名称], "市", "")' },
  { name: 'find', signature: 'find(s, 子串)', category: '字符串', description: '子串位置（1 开始，找不到为 0）', example: 'find([名称], "区")' },
  { name: 'str', signature: 'str(x[, 小数位])', category: '字符串', description: '转文本，可固定小数位', example: 'str([人口密度], 2)' },
  { name: 'if', signature: 'if(条件, 真值, 假值)', category: '条件与空值', description: '条件判断', example: 'if([人口] > 100, "高", "低")' },
  { name: 'isNull', signature: 'isNull(x)', category: '条件与空值', description: '是否为空（null / 空字符串）', example: 'isNull([人口])' },
  { name: 'isEmpty', signature: 'isEmpty(x)', category: '条件与空值', description: '是否为空文本或空值', example: 'isEmpty([名称])' },
  { name: 'coalesce', signature: 'coalesce(a, b, ...)', category: '条件与空值', description: '返回第一个非空值', example: 'coalesce([常住人口], 0)' },
  { name: 'nullif', signature: 'nullif(a, b)', category: '条件与空值', description: 'a 等于 b 时返回空值', example: 'nullif([人口], 0)' },
  { name: 'toNumber', signature: 'toNumber(x)', category: '类型转换', description: '转数字；无法转换时报错', example: 'toNumber([人口文本])' },
  { name: 'toInt', signature: 'toInt(x)', category: '类型转换', description: '转整数（四舍五入）', example: 'toInt([面积])' },
  { name: 'toText', signature: 'toText(x)', category: '类型转换', description: '转文本', example: 'toText([编号])' },
  { name: 'area', signature: 'area()', category: '几何', description: '面积（km²，经纬度按测地线计算）', example: '[人口] / area()' },
  { name: 'length', signature: 'length()', category: '几何', description: '线长度（km；面返回周长）', example: 'length()' },
  { name: 'perimeter', signature: 'perimeter()', category: '几何', description: '周长（km；线返回长度）', example: 'perimeter()' },
  { name: 'x', signature: 'x()', category: '几何', description: '点 X 坐标 / 要素质心 X', example: 'x()' },
  { name: 'y', signature: 'y()', category: '几何', description: '点 Y 坐标 / 要素质心 Y', example: 'y()' },
];

// ---------------------------------------------------------------- 词法

type TokenType = 'num' | 'str' | 'field' | 'ident' | 'op' | 'eof';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

const IDENT_START = /[A-Za-z_\u4e00-\u9fa5]/;
const IDENT_PART = /[A-Za-z0-9_\u4e00-\u9fa5]/;

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '[') {
      const end = input.indexOf(']', i + 1);
      if (end < 0) throw new FieldExpressionError(`第 ${i + 1} 个字符处的字段引用缺少「]」`);
      const name = input.slice(i + 1, end).trim();
      if (!name) throw new FieldExpressionError('字段引用不能为空，请写成 [字段名]');
      tokens.push({ type: 'field', value: name, pos: i });
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let text = '';
      let j = i + 1;
      let closed = false;
      while (j < input.length) {
        const c = input[j]!;
        if (c === '\\') {
          const next = input[j + 1];
          if (next === undefined) break;
          text += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          j += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          break;
        }
        text += c;
        j += 1;
      }
      if (!closed) throw new FieldExpressionError(`字符串缺少结束引号（第 ${i + 1} 个字符）`);
      tokens.push({ type: 'str', value: text, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] ?? ''))) {
      let j = i;
      let seenDot = false;
      while (j < input.length) {
        const c = input[j]!;
        if (/[0-9]/.test(c)) {
          j += 1;
          continue;
        }
        if (c === '.' && !seenDot) {
          seenDot = true;
          j += 1;
          continue;
        }
        if ((c === 'e' || c === 'E') && /^[0-9+-]/.test(input[j + 1] ?? '')) {
          j += 1;
          if (input[j] === '+' || input[j] === '-') j += 1;
          while (/[0-9]/.test(input[j] ?? '')) j += 1;
          break;
        }
        break;
      }
      tokens.push({ type: 'num', value: input.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < input.length && IDENT_PART.test(input[j]!)) j += 1;
      tokens.push({ type: 'ident', value: input.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = input.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '<=', '>=', '<>'].includes(two)) {
      tokens.push({ type: 'op', value: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%&()=<>!,:'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i += 1;
      continue;
    }
    throw new FieldExpressionError(`无法识别的字符「${ch}」（第 ${i + 1} 个字符）`);
  }
  tokens.push({ type: 'eof', value: '', pos: input.length });
  return tokens;
}

// ---------------------------------------------------------------- 语法树

type Node =
  | { kind: 'const'; value: string | number | boolean | null }
  | { kind: 'field'; name: string }
  | { kind: 'call'; name: string; args: Node[] }
  | { kind: 'bin'; op: string; a: Node; b: Node }
  | { kind: 'un'; op: string; a: Node };

class Parser {
  private index = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): Node {
    const node = this.parseOr();
    const t = this.peek();
    if (t.type !== 'eof') throw new FieldExpressionError(`表达式在「${t.value}」附近有多余内容`);
    return node;
  }

  private peek(): Token {
    return this.tokens[this.index] ?? { type: 'eof', value: '', pos: 0 };
  }

  private next(): Token {
    const t = this.peek();
    this.index += 1;
    return t;
  }

  private matchOp(...ops: string[]): string | null {
    const t = this.peek();
    if (t.type === 'op' && ops.includes(t.value)) {
      this.index += 1;
      return t.value;
    }
    return null;
  }

  private matchKeyword(...words: string[]): string | null {
    const t = this.peek();
    if (t.type === 'ident' && words.includes(t.value.toLowerCase())) {
      this.index += 1;
      return t.value.toLowerCase();
    }
    return null;
  }

  private parseOr(): Node {
    let left = this.parseAnd();
    while (this.matchOp('||') || this.matchKeyword('or')) {
      const right = this.parseAnd();
      left = { kind: 'bin', op: '||', a: left, b: right };
    }
    return left;
  }

  private parseAnd(): Node {
    let left = this.parseNot();
    while (this.matchOp('&&') || this.matchKeyword('and')) {
      const right = this.parseNot();
      left = { kind: 'bin', op: '&&', a: left, b: right };
    }
    return left;
  }

  private parseNot(): Node {
    if (this.matchOp('!') || this.matchKeyword('not')) {
      return { kind: 'un', op: '!', a: this.parseNot() };
    }
    return this.parseCompare();
  }

  private parseCompare(): Node {
    let left = this.parseConcat();
    const op = this.matchOp('=', '==', '!=', '<>', '<', '<=', '>', '>=');
    if (op) {
      const right = this.parseConcat();
      left = { kind: 'bin', op, a: left, b: right };
    }
    return left;
  }

  private parseConcat(): Node {
    let left = this.parseAdditive();
    while (this.matchOp('&')) {
      const right = this.parseAdditive();
      left = { kind: 'bin', op: '&', a: left, b: right };
    }
    return left;
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    for (;;) {
      const op = this.matchOp('+', '-');
      if (!op) break;
      left = { kind: 'bin', op, a: left, b: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    for (;;) {
      const op = this.matchOp('*', '/', '%');
      if (!op) break;
      left = { kind: 'bin', op, a: left, b: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Node {
    const op = this.matchOp('-', '+');
    if (op === '-') return { kind: 'un', op: '-', a: this.parseUnary() };
    if (op === '+') return this.parseUnary();
    return this.parsePrimary();
  }

  private parsePrimary(): Node {
    const t = this.next();
    if (t.type === 'num') {
      const n = Number(t.value);
      if (!Number.isFinite(n)) throw new FieldExpressionError(`数字「${t.value}」不合法`);
      return { kind: 'const', value: n };
    }
    if (t.type === 'str') return { kind: 'const', value: t.value };
    if (t.type === 'field') return { kind: 'field', name: t.value };
    if (t.type === 'ident') {
      const lower = t.value.toLowerCase();
      if (lower === 'true') return { kind: 'const', value: true };
      if (lower === 'false') return { kind: 'const', value: false };
      if (lower === 'null' || lower === 'none') return { kind: 'const', value: null };
      if (lower in CONSTANTS) return { kind: 'const', value: CONSTANTS[lower]! };
      if (this.matchOp('(')) {
        const args: Node[] = [];
        if (!this.matchOp(')')) {
          for (;;) {
            args.push(this.parseOr());
            if (this.matchOp(',')) continue;
            if (this.matchOp(')')) break;
            throw new FieldExpressionError(`函数「${t.value}」的参数列表缺少「)」`);
          }
        }
        return { kind: 'call', name: t.value, args };
      }
      return { kind: 'field', name: t.value };
    }
    if (t.type === 'op' && t.value === '(') {
      const inner = this.parseOr();
      if (!this.matchOp(')')) throw new FieldExpressionError('括号没有闭合');
      return inner;
    }
    const what = t.type === 'eof' ? '表达式结尾' : `「${t.value}」`;
    throw new FieldExpressionError(`表达式在 ${what} 处不完整`);
  }
}

export function parseExpression(expression: string): Node {
  const text = expression.trim();
  if (!text) throw new FieldExpressionError('表达式为空，请先输入计算公式');
  return new Parser(tokenize(text)).parse();
}

// ---------------------------------------------------------------- 求值

/** 字段值包装：保留来源字段名，用于生成「字段 X」级别的错误提示 */
interface FieldValue {
  __field: string;
  value: unknown;
}

type Value = number | string | boolean | null | FieldValue;

function isFieldValue(v: Value): v is FieldValue {
  return typeof v === 'object' && v !== null && '__field' in (v as unknown as Record<string, unknown>);
}

function rawOf(v: Value): unknown {
  return isFieldValue(v) ? v.value : v;
}

function fieldLabel(v: Value): string | null {
  return isFieldValue(v) ? v.__field : null;
}

function isBlank(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

function numberFrom(v: Value, action: string): number {
  const raw = rawOf(v);
  const field = fieldLabel(v);
  const prefix = field ? `字段「${field}」` : '值';
  if (isBlank(raw)) {
    throw new FieldExpressionError(
      `${prefix}为空，无法参与${action}；请用 isNull()/coalesce() 处理空值`,
    );
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new FieldExpressionError(`${prefix}不是有限数字`);
    return raw;
  }
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') {
    const n = Number(raw.trim());
    if (!Number.isFinite(n)) {
      throw new FieldExpressionError(`${prefix}的值「${raw}」不是数字，无法参与${action}`);
    }
    return n;
  }
  throw new FieldExpressionError(`${prefix}不是数字，无法参与${action}`);
}

function stringFrom(v: Value, warnings: string[]): string {
  const raw = rawOf(v);
  const field = fieldLabel(v);
  if (isBlank(raw)) {
    if (field) warnings.push(`字段「${field}」为空，按空字符串处理`);
    return '';
  }
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return String(raw);
}

function truthy(v: Value): boolean {
  const raw = rawOf(v);
  if (isBlank(raw)) throw new FieldExpressionError('条件为空，无法判断；请先用 isNull() 处理');
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const t = raw.trim().toLowerCase();
    if (t === 'true' || t === '1') return true;
    if (t === 'false' || t === '0' || t === '') return false;
    throw new FieldExpressionError(`条件「${raw}」不是布尔值`);
  }
  throw new FieldExpressionError('条件类型不支持');
}

interface EvalContext {
  feature: Feature;
  layer?: Layer;
}

function firstCoordinate(geometry: Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  const pick = (coords: unknown): [number, number] | null => {
    if (!Array.isArray(coords)) return null;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      return [coords[0], coords[1]];
    }
    for (const c of coords) {
      const found = pick(c);
      if (found) return found;
    }
    return null;
  };
  return pick((geometry as { coordinates?: unknown }).coordinates);
}

function isGeographic(feature: Feature): boolean {
  const c = firstCoordinate(feature.geometry);
  return !!c && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
}

function ringPlanarArea(ring: number[][]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    sum += (b[0] ?? 0) * (a[1] ?? 0) - (a[0] ?? 0) * (b[1] ?? 0);
  }
  return sum / 2;
}

function polygonPlanarArea(rings: number[][][]): number {
  if (rings.length === 0) return 0;
  let area = Math.abs(ringPlanarArea(rings[0]!));
  for (let i = 1; i < rings.length; i += 1) area -= Math.abs(ringPlanarArea(rings[i]!));
  return Math.abs(area);
}

function planarArea(feature: Feature): number {
  const g = feature.geometry;
  if (!g) return 0;
  if (g.type === 'Polygon') return polygonPlanarArea(g.coordinates as unknown as number[][][]);
  if (g.type === 'MultiPolygon') {
    return (g.coordinates as unknown as number[][][][]).reduce(
      (sum, poly) => sum + polygonPlanarArea(poly),
      0,
    );
  }
  return 0;
}

function planarLineLength(feature: Feature): number {
  const g = feature.geometry;
  if (!g) return 0;
  const lineLen = (coords: number[][]): number => {
    let total = 0;
    for (let i = 1; i < coords.length; i += 1) {
      const a = coords[i - 1]!;
      const b = coords[i]!;
      total += Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0));
    }
    return total;
  };
  if (g.type === 'LineString') return lineLen(g.coordinates as unknown as number[][]);
  if (g.type === 'MultiLineString') {
    return (g.coordinates as unknown as number[][][]).reduce((s, l) => s + lineLen(l), 0);
  }
  if (g.type === 'Polygon') {
    return (g.coordinates as unknown as number[][][]).reduce((s, r) => s + lineLen(r), 0);
  }
  if (g.type === 'MultiPolygon') {
    return (g.coordinates as unknown as number[][][][]).reduce(
      (s, poly) => s + poly.reduce((rs, r) => rs + lineLen(r), 0),
      0,
    );
  }
  return 0;
}

function areaKm2(feature: Feature): number {
  if (!feature.geometry) throw new FieldExpressionError('要素没有几何，无法计算面积');
  if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') {
    throw new FieldExpressionError('area() 仅适用于面要素');
  }
  if (isGeographic(feature)) return turf.area(feature) / 1_000_000;
  return planarArea(feature) / 1_000_000;
}

function lengthKm(feature: Feature): number {
  if (!feature.geometry) throw new FieldExpressionError('要素没有几何，无法计算长度');
  if (feature.geometry.type === 'Point' || feature.geometry.type === 'MultiPoint') {
    throw new FieldExpressionError('length()/perimeter() 不适用于点要素');
  }
  if (isGeographic(feature)) return turf.length(feature, { units: 'kilometers' });
  return planarLineLength(feature) / 1000;
}

function centroidOf(feature: Feature): [number, number] {
  if (!feature.geometry) throw new FieldExpressionError('要素没有几何，无法取坐标');
  if (feature.geometry.type === 'Point') {
    const c = (feature.geometry as { coordinates: number[] }).coordinates;
    return [c[0] ?? 0, c[1] ?? 0];
  }
  const c = turf.centroid(feature).geometry.coordinates;
  return [c[0] ?? 0, c[1] ?? 0];
}

type FunctionImpl = (args: Value[], ctx: EvalContext, warnings: string[]) => Value;

interface FunctionDef {
  impl: FunctionImpl;
  min: number;
  max: number;
}

function numericArgs(args: Value[], action: string): number[] {
  return args.map((a) => numberFrom(a, action));
}

function numericFn(action: string, fn: (nums: number[]) => number): FunctionImpl {
  return (args) => fn(numericArgs(args, action));
}

const FUNCTIONS: Record<string, FunctionDef> = {
  abs: { impl: numericFn('abs()', (n) => Math.abs(n[0]!)), min: 1, max: 1 },
  ceil: { impl: numericFn('ceil()', (n) => Math.ceil(n[0]!)), min: 1, max: 1 },
  floor: { impl: numericFn('floor()', (n) => Math.floor(n[0]!)), min: 1, max: 1 },
  round: {
    impl: (args) => {
      const values = numericArgs(args, 'round()');
      const digits = values.length > 1 ? Math.trunc(values[1]!) : 0;
      const m = 10 ** digits;
      return Math.round(values[0]! * m) / m;
    },
    min: 1,
    max: 2,
  },
  trunc: { impl: numericFn('trunc()', (n) => Math.trunc(n[0]!)), min: 1, max: 1 },
  sqrt: {
    impl: numericFn('sqrt()', (n) => {
      if (n[0]! < 0) throw new FieldExpressionError('sqrt() 的参数不能为负数');
      return Math.sqrt(n[0]!);
    }),
    min: 1,
    max: 1,
  },
  pow: {
    impl: numericFn('pow()', (n) => {
      const r = Math.pow(n[0]!, n[1]!);
      if (!Number.isFinite(r)) throw new FieldExpressionError('pow() 结果不是有限数字');
      return r;
    }),
    min: 2,
    max: 2,
  },
  exp: { impl: numericFn('exp()', (n) => Math.exp(n[0]!)), min: 1, max: 1 },
  log: {
    impl: numericFn('log()', (n) => {
      if (n[0]! <= 0) throw new FieldExpressionError('log() 的参数必须大于 0');
      return Math.log(n[0]!);
    }),
    min: 1,
    max: 1,
  },
  log10: {
    impl: numericFn('log10()', (n) => {
      if (n[0]! <= 0) throw new FieldExpressionError('log10() 的参数必须大于 0');
      return Math.log10(n[0]!);
    }),
    min: 1,
    max: 1,
  },
  sign: { impl: numericFn('sign()', (n) => Math.sign(n[0]!)), min: 1, max: 1 },
  mod: {
    impl: numericFn('mod()', (n) => {
      if (n[1] === 0) throw new FieldExpressionError('mod() 的除数不能为 0');
      return n[0]! % n[1]!;
    }),
    min: 2,
    max: 2,
  },
  min: { impl: (args) => Math.min(...numericArgs(args, 'min()')), min: 1, max: 64 },
  max: { impl: (args) => Math.max(...numericArgs(args, 'max()')), min: 1, max: 64 },
  sum: { impl: (args) => numericArgs(args, 'sum()').reduce((s, n) => s + n, 0), min: 1, max: 64 },
  avg: {
    impl: (args) => {
      const nums = numericArgs(args, 'avg()');
      return nums.reduce((s, n) => s + n, 0) / nums.length;
    },
    min: 1,
    max: 64,
  },
  len: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).length, min: 1, max: 1 },
  left: {
    impl: (args, _ctx, w) => {
      const s = stringFrom(args[0]!, w);
      const n = Math.max(0, Math.trunc(numberFrom(args[1]!, 'left()')));
      return s.slice(0, n);
    },
    min: 2,
    max: 2,
  },
  right: {
    impl: (args, _ctx, w) => {
      const s = stringFrom(args[0]!, w);
      const n = Math.max(0, Math.trunc(numberFrom(args[1]!, 'right()')));
      return n === 0 ? '' : s.slice(-n);
    },
    min: 2,
    max: 2,
  },
  mid: {
    impl: (args, _ctx, w) => {
      const s = stringFrom(args[0]!, w);
      const start = Math.max(1, Math.trunc(numberFrom(args[1]!, 'mid()')));
      const len = args.length > 2 ? Math.max(0, Math.trunc(numberFrom(args[2]!, 'mid()'))) : undefined;
      return s.slice(start - 1, len === undefined ? undefined : start - 1 + len);
    },
    min: 2,
    max: 3,
  },
  upper: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).toUpperCase(), min: 1, max: 1 },
  lower: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).toLowerCase(), min: 1, max: 1 },
  trim: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).trim(), min: 1, max: 1 },
  ltrim: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).replace(/^\s+/, ''), min: 1, max: 1 },
  rtrim: { impl: (args, _ctx, w) => stringFrom(args[0]!, w).replace(/\s+$/, ''), min: 1, max: 1 },
  concat: { impl: (args, _ctx, w) => args.map((a) => stringFrom(a, w)).join(''), min: 1, max: 64 },
  replace: {
    impl: (args, _ctx, w) => {
      const s = stringFrom(args[0]!, w);
      const from = stringFrom(args[1]!, w);
      const to = stringFrom(args[2]!, w);
      return from ? s.split(from).join(to) : s;
    },
    min: 3,
    max: 3,
  },
  find: {
    impl: (args, _ctx, w) => {
      const s = stringFrom(args[0]!, w);
      const sub = stringFrom(args[1]!, w);
      return sub ? s.indexOf(sub) + 1 : 0;
    },
    min: 2,
    max: 2,
  },
  str: {
    impl: (args) => {
      const raw = rawOf(args[0]!);
      if (isBlank(raw)) return '';
      const n = Number(raw);
      if (args.length > 1 && Number.isFinite(n)) {
        return n.toFixed(Math.max(0, Math.trunc(numberFrom(args[1]!, 'str()'))));
      }
      return String(raw);
    },
    min: 1,
    max: 2,
  },
  if: {
    impl: (args) => (truthy(args[0]!) ? args[1]! : args[2]!),
    min: 3,
    max: 3,
  },
  isnull: { impl: (args) => isBlank(rawOf(args[0]!)), min: 1, max: 1 },
  isempty: { impl: (args) => isBlank(rawOf(args[0]!)), min: 1, max: 1 },
  coalesce: {
    impl: (args) => {
      for (const a of args) {
        if (!isBlank(rawOf(a))) return a;
      }
      return null;
    },
    min: 1,
    max: 64,
  },
  nullif: {
    impl: (args) => {
      const a = rawOf(args[0]!);
      const b = rawOf(args[1]!);
      if (isBlank(a)) return null;
      return String(a) === String(b) ? null : (a as Value);
    },
    min: 2,
    max: 2,
  },
  tonumber: {
    impl: (args, _ctx, w) => Number(stringFrom(args[0]!, w).trim()),
    min: 1,
    max: 1,
  },
  toint: { impl: (args, _ctx, w) => Math.round(Number(stringFrom(args[0]!, w).trim())), min: 1, max: 1 },
  totext: { impl: (args, _ctx, w) => stringFrom(args[0]!, w), min: 1, max: 1 },
  area: { impl: (_args, ctx) => areaKm2(ctx.feature), min: 0, max: 0 },
  length: { impl: (_args, ctx) => lengthKm(ctx.feature), min: 0, max: 0 },
  perimeter: { impl: (_args, ctx) => lengthKm(ctx.feature), min: 0, max: 0 },
  x: { impl: (_args, ctx) => centroidOf(ctx.feature)[0], min: 0, max: 0 },
  y: { impl: (_args, ctx) => centroidOf(ctx.feature)[1], min: 0, max: 0 },
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

function evaluateNode(node: Node, ctx: EvalContext, warnings: string[]): Value {
  switch (node.kind) {
    case 'const':
      return node.value;
    case 'field': {
      const raw = ctx.feature.properties?.[node.name];
      return { __field: node.name, value: raw };
    }
    case 'un': {
      if (node.op === '-') return -numberFrom(evaluateNode(node.a, ctx, warnings), '取负');
      return !truthy(evaluateNode(node.a, ctx, warnings));
    }
    case 'bin':
      return evaluateBinary(node.op, node.a, node.b, ctx, warnings);
    case 'call':
      return evaluateCall(node.name, node.args, ctx, warnings);
    default:
      throw new FieldExpressionError('表达式节点无法识别');
  }
}

function evaluateBinary(op: string, aNode: Node, bNode: Node, ctx: EvalContext, warnings: string[]): Value {
  if (op === '&&') {
    return truthy(evaluateNode(aNode, ctx, warnings)) && truthy(evaluateNode(bNode, ctx, warnings));
  }
  if (op === '||') {
    return truthy(evaluateNode(aNode, ctx, warnings)) || truthy(evaluateNode(bNode, ctx, warnings));
  }
  const a = evaluateNode(aNode, ctx, warnings);
  const b = evaluateNode(bNode, ctx, warnings);
  switch (op) {
    case '+': {
      const ar = rawOf(a);
      const br = rawOf(b);
      // 任一侧为非数字文本时按字符串拼接（ArcGIS 用户最常写的 [省] + [市]）
      if (typeof ar === 'string' && Number.isNaN(Number(ar.trim())) && ar.trim() !== '') {
        return stringFrom(a, warnings) + stringFrom(b, warnings);
      }
      if (typeof br === 'string' && Number.isNaN(Number(br.trim())) && br.trim() !== '') {
        return stringFrom(a, warnings) + stringFrom(b, warnings);
      }
      return numberFrom(a, '加法') + numberFrom(b, '加法');
    }
    case '-':
      return numberFrom(a, '减法') - numberFrom(b, '减法');
    case '*':
      return numberFrom(a, '乘法') * numberFrom(b, '乘法');
    case '/': {
      const divisor = numberFrom(b, '除法');
      if (divisor === 0) {
        const field = fieldLabel(b);
        throw new FieldExpressionError(
          field ? `字段「${field}」的值为 0，不能作为除数` : '除数为 0，无法计算',
        );
      }
      return numberFrom(a, '除法') / divisor;
    }
    case '%': {
      const divisor = numberFrom(b, '取余');
      if (divisor === 0) throw new FieldExpressionError('取余的除数不能为 0');
      return numberFrom(a, '取余') % divisor;
    }
    case '&':
      return stringFrom(a, warnings) + stringFrom(b, warnings);
    case '=':
    case '==': {
      if (isBlank(rawOf(a)) || isBlank(rawOf(b))) {
        throw new FieldExpressionError('比较运算中有空值；请用 isNull()/coalesce() 处理后再比较');
      }
      return rawOf(a) === rawOf(b) || String(rawOf(a)) === String(rawOf(b));
    }
    case '!=':
    case '<>': {
      if (isBlank(rawOf(a)) || isBlank(rawOf(b))) {
        throw new FieldExpressionError('比较运算中有空值；请用 isNull()/coalesce() 处理后再比较');
      }
      return !(rawOf(a) === rawOf(b) || String(rawOf(a)) === String(rawOf(b)));
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      const an = numberFrom(a, '比较');
      const bn = numberFrom(b, '比较');
      if (op === '<') return an < bn;
      if (op === '<=') return an <= bn;
      if (op === '>') return an > bn;
      return an >= bn;
    }
    default:
      throw new FieldExpressionError(`不支持的运算符「${op}」`);
  }
}

function evaluateCall(name: string, argNodes: Node[], ctx: EvalContext, warnings: string[]): Value {
  const key = name.toLowerCase();
  if (key in CONSTANTS) {
    if (argNodes.length > 0) throw new FieldExpressionError(`常量「${name}」不能带参数`);
    return CONSTANTS[key]!;
  }
  // if 必须短路：未走到的分支不能因为除零/空值而报错
  if (key === 'if') {
    if (argNodes.length !== 3) {
      throw new FieldExpressionError(`函数「if」需要 3 个参数，当前为 ${argNodes.length} 个`);
    }
    const condition = evaluateNode(argNodes[0]!, ctx, warnings);
    return truthy(condition)
      ? evaluateNode(argNodes[1]!, ctx, warnings)
      : evaluateNode(argNodes[2]!, ctx, warnings);
  }
  const def = FUNCTIONS[key];
  if (!def) {
    throw new FieldExpressionError(`未知函数「${name}」；可在函数速查中查看可用函数`);
  }
  if (argNodes.length < def.min || argNodes.length > def.max) {
    const expect = def.min === def.max ? `${def.min}` : `${def.min}–${def.max}`;
    throw new FieldExpressionError(`函数「${name}」需要 ${expect} 个参数，当前为 ${argNodes.length} 个`);
  }
  const args = argNodes.map((n) => evaluateNode(n, ctx, warnings));
  try {
    const out = def.impl(args, ctx, warnings);
    if (typeof out === 'number' && !Number.isFinite(out)) {
      throw new FieldExpressionError(`函数「${name}」的结果不是有限数字`);
    }
    return out;
  } catch (error) {
    if (error instanceof FieldExpressionError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new FieldExpressionError(`函数「${name}」执行失败：${message}`);
  }
}

export interface CompiledExpression {
  /** 在指定要素上求值；错误以 FieldEvalFail 返回，不抛出 */
  evaluate(feature: Feature, layer?: Layer): FieldEvalResult;
}

/** 解析一次、逐要素求值（批量计算用） */
export function compileExpression(expression: string): CompiledExpression {
  const ast = parseExpression(expression);
  return {
    evaluate(feature, layer) {
      const warnings: string[] = [];
      try {
        const value = evaluateNode(ast, { feature, layer }, warnings);
        const raw = rawOf(value);
        const normalized =
          isBlank(raw) ? null : typeof raw === 'boolean' ? (raw ? 1 : 0) : (raw as string | number);
        return { ok: true, value: normalized, warnings };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

/** 单要素快捷求值（预览/调试用） */
export function evaluateExpression(expression: string, feature: Feature, layer?: Layer): FieldEvalResult {
  try {
    return compileExpression(expression).evaluate(feature, layer);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

// ---------------------------------------------------------------- 结果落字段

export interface CoerceResult {
  ok: boolean;
  value: string | number | null;
  warnings: string[];
  error?: string;
}

const INTEGER_RANGE: Record<'short' | 'long', [number, number]> = {
  short: [-32768, 32767],
  long: [-2147483648, 2147483647],
};

function numericRaw(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const t = value.trim();
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 按目标字段类型校验 / 截断 / 四舍五入；错误信息面向用户 */
export function coerceFieldValue(raw: unknown, field: LayerField): CoerceResult {
  const warnings: string[] = [];
  if (isBlank(raw)) return { ok: true, value: null, warnings, };

  if (field.type === 'text') {
    let text = typeof raw === 'string' ? raw : String(raw);
    const max = field.length && field.length > 0 ? Math.floor(field.length) : 0;
    if (max > 0 && text.length > max) {
      text = text.slice(0, max);
      warnings.push(`结果超过字段长度 ${max}，已截断`);
    }
    return { ok: true, value: text, warnings };
  }

  const n = numericRaw(raw);
  if (n === null) {
    return { ok: false, value: null, warnings, error: `结果「${String(raw)}」不是数值，无法写入${fieldTypeLabel(field.type)}字段` };
  }

  if (field.type === 'short' || field.type === 'long') {
    const rounded = Math.round(n);
    if (rounded !== n) warnings.push('结果已四舍五入为整数');
    const [min, max] = INTEGER_RANGE[field.type];
    if (rounded < min || rounded > max) {
      return {
        ok: false,
        value: null,
        warnings,
        error: `结果 ${rounded} 超出${fieldTypeLabel(field.type)}范围（${min} ~ ${max}）`,
      };
    }
    return { ok: true, value: rounded, warnings };
  }

  // float / double：按小数位四舍五入，按总位数校验
  const scale = field.scale !== undefined && field.scale >= 0 ? Math.floor(field.scale) : undefined;
  let value = n;
  if (scale !== undefined) {
    const m = 10 ** scale;
    value = Math.round(n * m) / m;
    if (value !== n) warnings.push(`结果已按小数位 ${scale} 四舍五入`);
  }
  if (field.length && field.length > 0) {
    const intDigits = Math.max(0, Math.floor(field.length) - (scale ?? 0));
    const limit = 10 ** intDigits;
    if (Math.abs(value) >= limit) {
      return {
        ok: false,
        value: null,
        warnings,
        error: `结果 ${value} 超出总位数 ${field.length}（含小数位 ${scale ?? 0}）`,
      };
    }
  }
  return { ok: true, value, warnings };
}

export function fieldTypeLabel(type: LayerFieldType): string {
  switch (type) {
    case 'text':
      return '文本';
    case 'short':
      return '短整型';
    case 'long':
      return '长整型';
    case 'float':
      return '浮点';
    case 'double':
      return '双精度';
  }
}

// ---------------------------------------------------------------- 批量计算

const INTERNAL_KEYS = new Set(['id', 'layerId', 'mapId', 'subLayerId', 'symbolOverride', 'pointStyle']);

/** 图层可用字段：layer.fields 元数据优先，未记录时按要素值推导（不迁移旧工程） */
export function inferLayerFields(layer: Layer): LayerField[] {
  const map = new Map<string, LayerField>();
  for (const field of layer.fields ?? []) {
    if (field?.name) map.set(field.name, { ...field });
  }
  for (const feature of layer.features ?? []) {
    const props = feature.properties ?? {};
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('_') || INTERNAL_KEYS.has(key) || map.has(key)) continue;
      if (value !== null && typeof value === 'object') continue;
      map.set(key, {
        name: key,
        type: typeof value === 'number' ? 'double' : 'text',
      });
    }
  }
  return [...map.values()];
}

export function createDefaultField(name: string): LayerField {
  return { name, type: 'double' };
}

export interface ComputeOptions {
  /** null / undefined = 全部要素；否则只算这些要素 ID */
  targetIds?: Set<string> | null;
  /** 预览条数（不传 = 全量） */
  limit?: number;
}

/** 批量计算：解析一次，逐要素求值 + 类型校验 */
export function computeFieldValues(
  features: Feature[],
  expression: string,
  field: LayerField,
  options: ComputeOptions = {},
): FieldComputeResult {
  const rows: FieldComputeRow[] = [];
  let compiled: CompiledExpression;
  try {
    compiled = compileExpression(expression);
  } catch (error) {
    return {
      rows,
      success: 0,
      failed: 0,
      empty: 0,
      skipped: 0,
      parseError: error instanceof Error ? error.message : String(error),
    };
  }

  const targetIds = options.targetIds ?? null;
  const limit = options.limit && options.limit > 0 ? options.limit : Number.POSITIVE_INFINITY;
  let success = 0;
  let failed = 0;
  let empty = 0;
  let skipped = 0;

  features.forEach((feature, index) => {
    const featureId = String(feature.properties?.id ?? `#${index + 1}`);
    const oldValue = feature.properties?.[field.name];
    if (targetIds && !targetIds.has(featureId)) {
      skipped += 1;
      if (rows.length < limit) {
        rows.push({ featureId, index, oldValue, ok: true, value: null, warnings: [], skipped: true });
      }
      return;
    }
    if (rows.length >= limit) return;
    const evaluated = compiled.evaluate(feature);
    if (!evaluated.ok) {
      failed += 1;
      rows.push({ featureId, index, oldValue, ok: false, value: null, warnings: [], error: evaluated.error });
      return;
    }
    const coerced = coerceFieldValue(evaluated.value, field);
    const warnings = [...evaluated.warnings, ...coerced.warnings];
    if (!coerced.ok) {
      failed += 1;
      rows.push({ featureId, index, oldValue, ok: false, value: null, warnings, error: coerced.error });
      return;
    }
    const isNull = coerced.value === null;
    if (isNull) empty += 1;
    else success += 1;
    rows.push({ featureId, index, oldValue, ok: true, value: coerced.value, warnings });
  });

  return { rows, success, failed, empty, skipped };
}

/** 把一次计算结果写回要素（不修改入参；同时补齐目标字段的元数据） */
export function applyFieldCompute(
  layer: Layer,
  field: LayerField,
  result: FieldComputeResult,
  overwrite: boolean,
): Layer {
  const byId = new Map(result.rows.map((row) => [row.featureId, row]));
  const features = (layer.features ?? []).map((feature) => {
    const id = String(feature.properties?.id ?? '');
    const row = byId.get(id);
    if (!row) {
      // 新建字段时范围外的要素补空值；覆盖重算时保持原值
      if (overwrite) return feature;
      return { ...feature, properties: { ...(feature.properties ?? {}), [field.name]: null } };
    }
    if (row.skipped) {
      if (overwrite) return feature;
      return { ...feature, properties: { ...(feature.properties ?? {}), [field.name]: null } };
    }
    if (!row.ok) return feature;
    return { ...feature, properties: { ...(feature.properties ?? {}), [field.name]: row.value } };
  });

  const fields = inferLayerFields(layer).filter((f) => f.name !== field.name);
  fields.push({ ...field });

  return { ...layer, features, fields };
}
