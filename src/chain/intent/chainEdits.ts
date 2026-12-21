import type { Layer } from '../../types';
import type {
  ChainRuntime,
  ChainStep,
  ChainTemplate,
  ChainValidationIssue,
  DataRequirement,
  SlotKind,
} from '../types';
import { validateChain } from '../validate';
import { CHAIN_TEMPLATES } from '../chains';
import type { ChainEdit, VariantId } from './types';

/**
 * 对话式改链（P1-4）
 *
 * 流程：话术 → ChainEdit[] → 应用到链副本 → 立即跑契约校验 → 合法才生成预览。
 * 不合法时拒绝应用，并说明具体规则名与 1–2 个可行替代。
 */

export interface ChainEditParseResult {
  edits: ChainEdit[];
  /** 已识别但需要说明的文字 */
  note?: string;
  rejected?: { message: string; rule?: string; alternatives: string[] };
}

export interface ChainEditApplyResult {
  ok: boolean;
  template?: ChainTemplate;
  runtime?: ChainRuntime;
  /** 人类可读的变更摘要 */
  summary: string[];
  issues?: ChainValidationIssue[];
  rejected?: { message: string; rule?: string; alternatives: string[] };
}

const TOOL_OUTPUT_KINDS: Record<string, SlotKind[]> = {
  'dem-render': ['raster-continuous'],
  'dem-contour': ['vector-line'],
  'dem-profile': ['table'],
  symbol: ['vector-line'],
  label: ['vector-line'],
  layout: ['layout'],
  summary: ['table'],
  slope: ['raster-continuous'],
  aspect: ['raster-continuous'],
  relief: ['raster-continuous'],
  idw: ['raster-continuous'],
  buffer: ['vector-polygon'],
  'vector-clip': ['vector-any'],
  'vector-overlay': ['vector-any'],
  'precip-idw': ['raster-continuous'],
  tin: ['vector-polygon'],
  'raster-grade': ['raster-categorical'],
  'raster-reclass': ['raster-categorical'],
  'hydro-stream': ['raster-continuous'],
  'hydro-hand': ['raster-continuous'],
  'hydro-inundation': ['raster-continuous', 'raster-categorical'],
  'flood-depth-class': ['raster-categorical'],
  'flood-risk-zoning': ['raster-categorical'],
};

const TOOL_LABEL: Record<string, string> = {
  tin: 'TIN 三角网',
  idw: 'IDW 插值',
  buffer: '缓冲区分析',
  'vector-clip': '矢量裁剪',
  'vector-overlay': '矢量叠加',
  'precip-idw': '降雨 IDW 插值',
  'raster-grade': '栅格分级',
  'dem-contour': '等高线',
  slope: '坡度',
  aspect: '坡向',
  layout: '布局出图',
  summary: '结果汇总',
  symbol: '符号化',
  label: '标注',
};

const CN_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const parseOrdinal = (raw: string): number | undefined => {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  if (raw.length === 1) return CN_NUM[raw];
  if (/^十[一二三四五六七八九]$/.test(raw)) return 10 + CN_NUM[raw[1]];
  if (/^[一二三四五六七八九]十$/.test(raw)) return CN_NUM[raw[0]] * 10;
  return undefined;
};

const ordinalPattern = '(\\d+|[一二三四五六七八九十]{1,3})';

const toolOfWord = (word: string): string | undefined => {
  if (/tin|三角网|不规则三角/.test(word)) return 'tin';
  if (/idw|反距离/.test(word)) return 'idw';
  if (/缓冲/.test(word)) return 'buffer';
  if (/裁剪|裁切/.test(word)) return 'vector-clip';
  if (/叠加|求交|并集|差集/.test(word)) return 'vector-overlay';
  if (/分级|重分类/.test(word)) return 'raster-grade';
  if (/等高线/.test(word)) return 'dem-contour';
  if (/坡度/.test(word)) return 'slope';
  if (/坡向/.test(word)) return 'aspect';
  if (/出图|布局|排版/.test(word)) return 'layout';
  if (/汇总|统计表/.test(word)) return 'summary';
  if (/符号/.test(word)) return 'symbol';
  if (/标注|注记/.test(word)) return 'label';
  return undefined;
};

const cloneStep = (step: ChainStep, id: string): ChainStep => ({
  ...step,
  id,
  inputs: Object.fromEntries(
    Object.entries(step.inputs).map(([k, v]) => [k, { ...v } as DataRequirement])
  ),
  outputs: step.outputs.map((o) => ({ ...o })),
  params: step.params.map((p) => ({ ...p, options: p.options?.map((o) => ({ ...o })) })),
  invalidates: [...step.invalidates],
});

const uniqueId = (base: string, steps: ChainStep[]): string => {
  let id = base;
  let n = 2;
  while (steps.some((s) => s.id === id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
};

/** 新建步骤：优先从默认链里找同工具步骤克隆，找不到时用最小定义 */
function blueprintOf(tool: string, steps: ChainStep[]): ChainStep | undefined {
  for (const template of CHAIN_TEMPLATES) {
    const found = template.steps.find((s) => s.tool === tool);
    if (found) return cloneStep(found, uniqueId(tool, steps));
  }
  const outputs = TOOL_OUTPUT_KINDS[tool];
  if (!outputs) return undefined;
  const id = uniqueId(tool, steps);
  const inputs: Record<string, DataRequirement> =
    tool === 'idw' || tool === 'tin'
      ? {
          points: {
            kind: 'vector-point',
            required: true,
            label: '点图层',
            hint: '需要至少 3 个有效点，并指定数值字段。',
          },
        }
      : tool === 'buffer'
        ? {
            features: {
              kind: 'vector-any',
              required: true,
              label: '待缓冲图层',
              hint: '点 / 线 / 面均可。',
            },
          }
        : tool === 'vector-clip'
          ? {
              input: { kind: 'vector-polygon', required: true, label: '待裁剪图层', hint: '面图层。' },
              clip: { kind: 'vector-polygon', required: true, label: '裁剪边界', hint: '另一个面图层。' },
            }
          : tool === 'vector-overlay'
            ? {
                a: { kind: 'vector-polygon', required: true, label: '图层 A', hint: '主面图层。' },
                b: { kind: 'vector-polygon', required: true, label: '图层 B', hint: '参照面图层。' },
              }
            : tool === 'raster-grade'
        ? {
            raster: {
              kind: 'raster-continuous',
              required: true,
              label: '连续值栅格',
              hint: '来自上游的连续值结果。',
            },
          }
        : {};
  return {
    id,
    title: TOOL_LABEL[tool] ?? tool,
    tool,
    role: 'compute',
    purpose: '由对话式改链新增的步骤。',
    inputs,
    outputs: outputs.map((kind, i) => ({ slot: `${id}-${i}`, kind, name: TOOL_LABEL[tool] ?? tool })),
    params: [],
    invalidates: [],
  };
}

/** 解析中文改链指令 */
export function parseChainEdits(raw: string, template: ChainTemplate): ChainEditParseResult {
  const text = raw.trim();
  if (!text) return { edits: [] };

  // 变体切换
  if (/教学版|教学档|教学模/.test(text)) {
    return { edits: [{ op: 'switchVariant', variantId: 'teaching' }] };
  }
  if (/科研版|科研档|科研模/.test(text)) {
    return { edits: [{ op: 'switchVariant', variantId: 'research' }] };
  }
  if (/规划版|规划档|规划模/.test(text)) {
    return { edits: [{ op: 'switchVariant', variantId: 'planning' }] };
  }

  // 没有土地利用 → 删除风险区划步骤
  if (/(没有|没|缺|不用|不做).{0,4}土地利用|不做风险区划|去掉风险区划/.test(text)) {
    const riskStep = template.steps.find((s) =>
      Object.values(s.inputs).some(
        (r) => r.required && r.kind === 'raster-categorical' && /土地利用|地类/.test(r.label)
      )
    );
    if (!riskStep) {
      return {
        edits: [],
        rejected: {
          message: '这条链里没有依赖「土地利用类别栅格」的步骤，不需要降级。',
          alternatives: ['直接按当前链执行', '如果想删其他步骤，可以说「删掉第 N 步」'],
        },
      };
    }
    return { edits: [{ op: 'remove', stepId: riskStep.id }], note: `将移除「${riskStep.title}」并降级结论。` };
  }

  // 改分级级数：改成 5 级 / 分 5 级
  const levelMatch = text.match(new RegExp(`(改成|改为|分成|分成|用|要)\\s*${ordinalPattern}\\s*级`));
  if (levelMatch) {
    const level = parseOrdinal(levelMatch[2]);
    const step = template.steps.find((s) => s.params.some((p) => p.key === 'levels'));
    if (!level || !step) {
      return {
        edits: [],
        rejected: {
          message: step ? '级数没看懂，请说「改成 5 级」。' : '这条链没有可调级数的步骤。',
          alternatives: step ? ['改成 4 级', '改成 5 级'] : ['看看「深度分级」步骤是否存在'],
        },
      };
    }
    return { edits: [{ op: 'setParam', stepId: step.id, key: 'levels', value: level }] };
  }

  // 换成/改用 X
  const replaceMatch = text.match(
    new RegExp(`(?:把\\s*)?第\\s*${ordinalPattern}\\s*步\\s*(?:换成|改用|替换为)\\s*([^，。；\\s]{1,12})`)
  );
  if (replaceMatch) {
    const index = parseOrdinal(replaceMatch[1]);
    const tool = toolOfWord(replaceMatch[3]);
    const target = index ? template.steps[index - 1] : undefined;
    if (!tool || !target) {
      return {
        edits: [],
        rejected: {
          message: target ? `没识别出要换成什么工具（「${replaceMatch[3]}」）。` : `没找到第 ${replaceMatch[1]} 步。`,
          rule: 'R2',
          alternatives: ['可以说「第 2 步换成 TIN」', '或「把插值那步换成 TIN」'],
        },
      };
    }
    return { edits: [{ op: 'replace', stepId: target.id, tool }] };
  }

  if (/换成\s*(tin|三角网)/i.test(text)) {
    const target =
      template.steps.find((s) => s.tool === 'idw' || s.tool === 'precip-idw' || s.tool === 'tin') ??
      template.steps.find((s) => s.inputs.points);
    if (!target) {
      return {
        edits: [],
        rejected: {
          message: 'TIN 不能替代这个步骤：它需要点数据并输出三角网，不能直接当分级或淹没结果。',
          rule: 'R4',
          alternatives: ['可以把上游 IDW 插值换成 TIN', '或者先保留当前步骤，另外加一步 TIN'],
        },
      };
    }
    return { edits: [{ op: 'replace', stepId: target.id, tool: 'tin' }] };
  }

  // 加一步
  const addMatch = text.match(/(加|补|增加|添加)(上|一)?(步|个)?\s*(出图|布局|排版|汇总|统计|符号|标注|插值|idw|tin|分级)/i);
  if (addMatch) {
    const tool = toolOfWord(addMatch[4]);
    if (!tool) {
      return {
        edits: [],
        rejected: {
          message: `暂不支持在链内新增「${addMatch[4]}」。`,
          alternatives: ['目前可加：出图 / 汇总 / 符号化 / 标注 / 插值'],
        },
      };
    }
    return { edits: [{ op: 'add', tool }] };
  }

  // 删除第 N 步
  const removeMatch = text.match(new RegExp(`(删掉|删除|去掉|不要)\\s*第\\s*${ordinalPattern}\\s*步`));
  if (removeMatch) {
    const index = parseOrdinal(removeMatch[2]);
    const target = index ? template.steps[index - 1] : undefined;
    if (!target) {
      return {
        edits: [],
        rejected: {
          message: `没找到第 ${removeMatch[2]} 步。`,
          rule: 'R2',
          alternatives: [`这条链只有 ${template.steps.length} 步`],
        },
      };
    }
    return { edits: [{ op: 'remove', stepId: target.id }] };
  }

  // 移到第 N 步
  const reorderMatch = text.match(new RegExp(`(把|将)?\\s*第\\s*${ordinalPattern}\\s*步\\s*(放到|移到|挪到)\\s*第\\s*${ordinalPattern}\\s*步`));
  if (reorderMatch) {
    const from = parseOrdinal(reorderMatch[2]);
    const to = parseOrdinal(reorderMatch[4]);
    const target = from ? template.steps[from - 1] : undefined;
    if (!target || !to) {
      return {
        edits: [],
        rejected: {
          message: '排序指令没看懂，请说「把第 3 步移到第 1 步」。',
          rule: 'R5',
          alternatives: ['先确认步骤编号（浮窗里从上到下）'],
        },
      };
    }
    return { edits: [{ op: 'reorder', stepId: target.id, toIndex: to - 1 }] };
  }

  return { edits: [] };
}

function applyVariant(runtime: ChainRuntime, variantId: VariantId): string[] {
  const notes: string[] = [];
  const values: Record<string, string> =
    variantId === 'research' ? { levels: '5', method: 'jenks' } : { levels: '4', method: 'equal' };
  if (variantId === 'default') return notes;
  for (const key of Object.keys(runtime.params)) {
    const paramKey = key.split(':')[1];
    const stepId = key.split(':')[0];
    if (paramKey === 'levels' || paramKey === 'method') {
      runtime.params[key] = values[paramKey];
      notes.push(`${stepId}.${paramKey} → ${values[paramKey]}`);
    }
  }
  return notes;
}

const STRUCTURAL_RULES = new Set(['R1', 'R2', 'R4', 'R5', 'R11']);

/** 应用编辑到链副本并重新校验；结构性问题直接拒绝 */
export function applyChainEdits(
  template: ChainTemplate,
  runtime: ChainRuntime,
  edits: ChainEdit[],
  layers: Layer[]
): ChainEditApplyResult {
  const summary: string[] = [];
  let steps = template.steps.map((s) => cloneStep(s, s.id));
  const nextRuntime: ChainRuntime = {
    ...runtime,
    slots: { ...runtime.slots },
    params: { ...runtime.params },
    steps: { ...runtime.steps },
  };

  for (const edit of edits) {
    switch (edit.op) {
      case 'add': {
        const blueprint = blueprintOf(edit.tool, steps);
        if (!blueprint) {
          return {
            ok: false,
            summary,
            rejected: {
              message: `链内还不能新增「${TOOL_LABEL[edit.tool] ?? edit.tool}」。`,
              alternatives: ['目前支持：出图 / 汇总 / 符号化 / 标注 / 插值 / TIN'],
            },
          };
        }
        const index = edit.afterStepId
          ? Math.max(0, steps.findIndex((s) => s.id === edit.afterStepId) + 1)
          : steps.length;
        steps = [...steps.slice(0, index), blueprint, ...steps.slice(index)];
        for (const p of blueprint.params) {
          nextRuntime.params[`${blueprint.id}:${p.key}`] = p.default;
        }
        nextRuntime.steps[blueprint.id] = { status: 'idle' };
        summary.push(`新增「${blueprint.title}」到第 ${index + 1} 步`);
        break;
      }
      case 'remove': {
        const target = steps.find((s) => s.id === edit.stepId);
        if (!target) {
          return {
            ok: false,
            summary,
            rejected: { message: `找不到步骤 ${edit.stepId}。`, rule: 'R2', alternatives: ['刷新后重试'] },
          };
        }
        const dependents = steps.filter(
          (s) => s.id !== target.id && Object.values(s.inputs).some((r) => r.autoFrom === target.id)
        );
        const requiredDependent = dependents.find((s) =>
          Object.values(s.inputs).some((r) => r.autoFrom === target.id && r.required)
        );
        if (requiredDependent) {
          return {
            ok: false,
            summary,
            rejected: {
              message: `不能删除「${target.title}」：下游「${requiredDependent.title}」把它当作必需输入。`,
              rule: 'R5',
              alternatives: ['先删掉下游步骤，再删这一步', '或保留该步但换一个可执行参数'],
            },
          };
        }
        steps = steps.filter((s) => s.id !== target.id);
        for (const s of steps) {
          for (const req of Object.values(s.inputs)) {
            if (req.autoFrom === target.id) req.autoFrom = undefined;
          }
        }
        delete nextRuntime.steps[target.id];
        for (const key of Object.keys(nextRuntime.params)) {
          if (key.startsWith(`${target.id}:`)) delete nextRuntime.params[key];
        }
        for (const key of Object.keys(nextRuntime.slots)) {
          if (key.startsWith(`${target.id}:`)) delete nextRuntime.slots[key];
        }
        summary.push(`删除「${target.title}」`);
        break;
      }
      case 'replace': {
        const index = steps.findIndex((s) => s.id === edit.stepId);
        if (index < 0) {
          return {
            ok: false,
            summary,
            rejected: { message: `找不到步骤 ${edit.stepId}。`, rule: 'R2', alternatives: ['刷新后重试'] },
          };
        }
        const old = steps[index];
        const blueprint = blueprintOf(edit.tool, steps.filter((s) => s.id !== old.id));
        if (!blueprint) {
          return {
            ok: false,
            summary,
            rejected: {
              message: `暂不支持换成「${TOOL_LABEL[edit.tool] ?? edit.tool}」。`,
              alternatives: ['目前可换成：TIN / IDW / 分级 / 等高线 / 坡度 / 坡向'],
            },
          };
        }
        const oldKinds = new Set(old.outputs.map((o) => o.kind));
        const newKinds = new Set(blueprint.outputs.map((o) => o.kind));
        const compatible = [...newKinds].some((k) => oldKinds.has(k));
        if (!compatible) {
          return {
            ok: false,
            summary,
            rejected: {
              message: `「${TOOL_LABEL[edit.tool] ?? edit.tool}」的产出类型与「${old.title}」不兼容（规则 R4）。`,
              rule: 'R4',
              alternatives: [
                `换一个同样产出「${[...oldKinds].join('/')}」的工具`,
                '或者先删掉下游依赖该产出的步骤',
              ],
            },
          };
        }
        const replaced = cloneStep({ ...blueprint, id: old.id }, old.id);
        replaced.title = blueprint.title;
        // 保留旧步骤中同名的参数取值
        for (const p of replaced.params) {
          const oldParam = old.params.find((o) => o.key === p.key);
          if (oldParam) p.default = oldParam.default;
        }
        replaced.outputs = blueprint.outputs.map((o) => ({ ...o }));
        replaced.invalidates = [...old.invalidates, ...blueprint.invalidates];
        steps = [...steps.slice(0, index), replaced, ...steps.slice(index + 1)];
        const nextSteps = { ...nextRuntime.steps, [replaced.id]: { status: 'idle' as const } };
        nextRuntime.steps = nextSteps;
        for (const p of replaced.params) {
          const key = `${replaced.id}:${p.key}`;
          if (nextRuntime.params[key] === undefined) nextRuntime.params[key] = p.default;
        }
        summary.push(`把「${old.title}」换成「${replaced.title}」`);
        break;
      }
      case 'setParam': {
        const step = steps.find((s) => s.id === edit.stepId);
        const spec = step?.params.find((p) => p.key === edit.key);
        if (!step || !spec) {
          return {
            ok: false,
            summary,
            rejected: {
              message: '要修改的参数不存在。',
              rule: 'R6',
              alternatives: ['先看一眼该步的参数列表'],
            },
          };
        }
        nextRuntime.params[`${step.id}:${spec.key}`] = String(edit.value);
        nextRuntime.steps[step.id] = { status: 'idle' };
        summary.push(`把「${step.title}」的「${spec.label}」改为 ${String(edit.value)}`);
        break;
      }
      case 'setSource': {
        if (!edit.layerId) {
          return {
            ok: false,
            summary,
            rejected: {
              message: '对话里还不能按名称安全绑定图层，请在数据槽里直接选择。',
              rule: 'R8',
              alternatives: ['在浮窗里点「选择图层」', '或先导入数据再选'],
            },
          };
        }
        nextRuntime.slots[`${edit.stepId}:${edit.slotId}`] = {
          state: 'user',
          layerId: edit.layerId,
        };
        summary.push(`更改「${edit.stepId}」的数据来源`);
        break;
      }
      case 'reorder': {
        const from = steps.findIndex((s) => s.id === edit.stepId);
        if (from < 0) {
          return {
            ok: false,
            summary,
            rejected: { message: `找不到步骤 ${edit.stepId}。`, rule: 'R2', alternatives: ['刷新后重试'] },
          };
        }
        const to = Math.max(0, Math.min(steps.length - 1, edit.toIndex));
        const moved = steps[from];
        steps = [...steps.slice(0, from), ...steps.slice(from + 1)];
        steps = [...steps.slice(0, to), moved, ...steps.slice(to)];
        summary.push(`把「${moved.title}」移到第 ${to + 1} 步`);
        break;
      }
      case 'switchVariant': {
        const notes = applyVariant(nextRuntime, edit.variantId);
        summary.push(`切换为${edit.variantId === 'research' ? '科研' : edit.variantId === 'teaching' ? '教学' : edit.variantId === 'planning' ? '规划' : '默认'}档`);
        summary.push(...notes);
        break;
      }
      default:
        break;
    }
  }

  if (!edits.length) return { ok: false, summary, rejected: { message: '没有识别到可执行的改链指令。', alternatives: ['试试「改成 5 级」「加一步出图」「换成 TIN」'] } };

  const nextTemplate: ChainTemplate = { ...template, steps };
  const validation = validateChain(nextTemplate, nextRuntime, layers);
  const structural = validation.issues.find((i) => i.level === 'error' && STRUCTURAL_RULES.has(i.rule));
  if (structural) {
    return {
      ok: false,
      summary,
      issues: validation.issues,
      rejected: {
        message: `改动不合法（${structural.rule}）：${structural.message}`,
        rule: structural.rule,
        alternatives: structural.fixes,
      },
    };
  }

  return { ok: true, template: nextTemplate, runtime: nextRuntime, summary, issues: validation.issues };
}
