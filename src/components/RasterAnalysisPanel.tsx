/**
 * RasterAnalysisPanel - 独立栅格分析面板
 *
 * 依托栅格引擎（RasterGrid / Float32Array）提供：
 *  - 属性查看：统计 / 尺寸 / bbox / 直方图 / 分类统计
 *  - 像元点查（经纬度）
 *  - 分析操作：重分类、加权叠加、掩膜、降采样（结果作为栅格图层入库）
 *
 * 输入源：普通栅格图层（rasterData，含降水插值等）与 DEM 图层（自动桥接）。
 */
import React, { useMemo, useRef, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import type { Layer } from '../types';
import type { RasterCategory, RasterGrid, ReclassRange } from '../types/raster';
import { buildStats, histogram, sampleValue, gridFromDEM, gridSizeOf } from '../utils/raster/rasterGrid';
import { reclassify } from '../utils/raster/rasterReclass';
import { runMask as runRasterMask, runOverlay as runRasterOverlay } from '../analysis/tools/rasterComposite';
import { resample, resampleAverage, resampleBilinear } from '../utils/raster/rasterTransform';
import { clipGridToPolygon } from '../utils/raster/rasterMask';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { renderRasterUrl } from '../utils/raster/colorRamps';
import { classifyCount } from '../utils/raster/rasterZonal';
import { detectCategories, withCategoryStats } from '../utils/raster/rasterCategory';
import { describeImportResolution } from '../utils/raster/rasterProbe';
import { jenksBreaks, collectValidValues } from '../utils/jenks';
import { RasterAttributeTable } from './RasterAttributeTable';
import { HistogramChart } from './RasterHistogram';
import { useToolCards } from '../analysis/useToolCards';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';
import type { AnalysisToolKey } from '../analysis/analysisGuides';

interface Props {
  layers: Layer[];
  onAddLayer: (layer: Layer) => void;
  onSelectLayer?: (id: string | null) => void;
  /** 请求地图单击拾取坐标：回调参数为 (lat, lng) */
  onStartMapPick?: (cb: (lat: number, lng: number) => void) => void;
  /** 属性表行点击：高亮该类像元（null 取消） */
  onHighlightClass?: (layerId: string, code: number | null) => void;
  /** 当前高亮的码值（受控） */
  highlightCode?: number | null;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
}

type InfoTab = 'info' | 'attr' | 'analyze';
type RasterOp = 'reclass' | 'grade' | 'overlay' | 'mask' | 'resample' | 'clip';
type GradeMethod = 'equal' | 'quantile' | 'jenks';
/** 降采样聚合方式：最近邻（原行为）/ 块均值 / 双线性 */
type ResampleMethod = 'nearest' | 'average' | 'bilinear';

const RESAMPLE_METHOD_LABEL: Record<ResampleMethod, string> = {
  nearest: '最近邻（抽取）',
  average: '块均值',
  bilinear: '双线性',
};

/** 栅格操作 → 统一结果卡工具 key */
const OP_TOOL: Record<RasterOp, AnalysisToolKey> = {
  reclass: 'raster-reclass',
  grade: 'raster-grade',
  overlay: 'raster-overlay',
  mask: 'raster-mask',
  resample: 'raster-resample',
  clip: 'raster-clip',
};

const OP_TOOL_TO_OP: Record<string, RasterOp> = Object.fromEntries(
  Object.entries(OP_TOOL).map(([op, key]) => [key, op as RasterOp])
) as Record<string, RasterOp>;

const OP_LABEL: Record<RasterOp, string> = {
  reclass: '重分类',
  grade: '分级',
  overlay: '加权叠加',
  mask: '掩膜',
  resample: '降采样',
  clip: '按面裁剪',
};

const OP_FIXES: Record<RasterOp, string[]> = {
  reclass: ['至少填写一条有效区间（min/max/score 都为数值）', '让区间覆盖完整值域，避免值落在区间外', '检查区间是否重叠或上下限写反'],
  grade: ['把级数调到 2~12 的整数', '换一个有效像元充足、取值多样的栅格', '取值种类过少时改用重分类'],
  overlay: ['至少添加 1 个参与叠加的栅格', '把权重改为正数', '先裁剪/重采样到同一网格'],
  mask: ['选择一个掩膜栅格并设置 min/max', '检查掩膜范围与输入栅格是否重叠', '确认保留区间没有把全部像元排除'],
  resample: ['把降采样因子填为不小于 1 的整数', '因子过大时改小，避免输出网格过粗', '换一个有效像元充足的栅格'],
  clip: ['先导入或绘制一个闭合面图层', '确认面与栅格范围有重叠', '检查面要素几何是否有效'],
};

/** 分级配色（2~12 级，由冷到暖表达低→高） */
const GRADE_COLORS = [
  '#2c7bb6',
  '#6baed6',
  '#abd9e9',
  '#ffffbf',
  '#fdae61',
  '#f46d43',
  '#d73027',
  '#a50026',
  '#67001f',
  '#0f766e',
  '#b45309',
  '#3f3f46',
];
/** 分级方法中文名 */
const GRADE_METHOD_LABEL: Record<GradeMethod, string> = {
  equal: '等间距',
  quantile: '分位数',
  jenks: 'Jenks 自然断点',
};

interface OverlayInput {
  key: number;
  gridId: string;
  weight: number;
}
interface ReclassRow {
  min: number;
  max: number;
  score: number;
}

/** 解析图层为可分析栅格（DEM 桥接） */
export function resolveRasterGrid(l: Layer): RasterGrid | null {
  if (l.type === 'raster' && l.rasterData) return l.rasterData;
  if (l.type === 'dem' && l.demData) return gridFromDEM(l.demData, l.name);
  return null;
}

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

const num = (v: string): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

export const RasterAnalysisPanel: React.FC<Props> = ({
  layers,
  onAddLayer,
  onSelectLayer,
  onStartMapPick,
  onHighlightClass,
  highlightCode = null,
  onOpenGuide,
}) => {
  // 可作为栅格源分析的图层（有数值矩阵 或 DEM）
  const sources = useMemo(
    () =>
      layers.filter(
        (l) => (l.type === 'raster' && !!l.rasterData) || (l.type === 'dem' && !!l.demData)
      ),
    [layers]
  );

  const [tab, setTab] = useState<InfoTab>('info');
  const [selectedId, setSelectedId] = useState<string>('');

  const activeSource = sources.find((l) => l.id === selectedId) ?? sources[0];

  const grid = useMemo<RasterGrid | null>(
    () => (activeSource ? resolveRasterGrid(activeSource) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSource?.id, layers]
  );

  const stats = useMemo(() => (grid ? buildStats(grid) : null), [grid]);
  const hist = useMemo(() => (grid ? histogram(grid, 40) : null), [grid]);
  const classes = useMemo(() => {
    if (!grid || !stats || stats.validCount === 0) return [];
    const c = classifyCount(grid);
    return c.length <= 12 ? c : [];
  }, [grid, stats]);

  // 类别码表：优先图层自带，否则按名称/文件名现场检测（土壤类型、土地利用等）
  const attrCategories = useMemo<RasterCategory[] | null>(() => {
    if (!grid || !activeSource) return null;
    if (activeSource.categories && activeSource.categories.length > 0) return activeSource.categories;
    return detectCategories(activeSource.name, grid);
  }, [grid, activeSource]);

  // ---- 点查 ----
  const [lng, setLng] = useState('');
  const [lat, setLat] = useState('');
  const [query, setQuery] = useState<{ value: number; row: number; col: number; valid: boolean; noData: boolean } | null>(null);

  // ---- 分析操作 ----
  const [op, setOp] = useState<RasterOp>('reclass');
  const [resultMsg, setResultMsg] = useState<string>('');
  // 重分类
  const [rows, setRows] = useState<ReclassRow[]>([
    { min: 0, max: 1000, score: 1 },
  ]);
  const [elseValue, setElseValue] = useState('0');
  // 加权叠加
  const [overlayInputs, setOverlayInputs] = useState<OverlayInput[]>([]);
  const [pickGridId, setPickGridId] = useState(sources[0]?.id ?? '');
  // 掩膜
  const [maskId, setMaskId] = useState('');
  const [maskMin, setMaskMin] = useState('');
  const [maskMax, setMaskMax] = useState('');
  // 降采样
  const [factor, setFactor] = useState('2');
  // 默认保持旧的最近邻抽取，避免迁移后既有结果数值变化
  const [resampleMethod, setResampleMethod] = useState<ResampleMethod>('nearest');
  // 按面裁剪
  const [clipLayerId, setClipLayerId] = useState('');
  // 分级（连续 → 类别）
  const [gradeMethod, setGradeMethod] = useState<GradeMethod>('jenks');
  const [gradeLevels, setGradeLevels] = useState('5');
  const msgRef = useRef('');
  const { slots, pushCard, pushFailure, updateSlot } = useToolCards(
    ['raster-reclass', 'raster-grade', 'raster-overlay', 'raster-mask', 'raster-resample', 'raster-clip'],
    {
      onRestore: (record) => {
        const target = OP_TOOL_TO_OP[record.tool];
        if (target) {
          setOp(target);
          setTab('analyze');
        }
      },
    }
  );

  // 当 sources 变化时修正默认 pick
  const overlayCandidates = sources.map((s) => ({ id: s.id, name: s.name }));

  /** 记录失败原因（同时用于结果卡与内联提示，避免重复报错） */
  const reportError = (message: string) => {
    msgRef.current = message;
    setResultMsg(message);
  };
  const maskCandidates = overlayCandidates;

  const pickAvailable = sources.find((s) => s.id === pickGridId) ? true : sources.length > 0;
  void pickAvailable;

  const switchSource = (id: string) => {
    setSelectedId(id);
    setQuery(null);
    onSelectLayer?.(null);
  };

  const doQuery = () => {
    if (!grid) return;
    const l = num(lng);
    const a = num(lat);
    if (Number.isNaN(l) || Number.isNaN(a)) {
      setQuery({ value: NaN, row: -1, col: -1, valid: false, noData: true });
      return;
    }
    setQuery(sampleValue(grid, l, a));
  };

  /** 地图单击拾取：点击地图后回填经纬度并立即点查 */
  const startMapPick = () => {
    if (!grid) return;
    if (!onStartMapPick) {
      setResultMsg('当前环境不支持地图拾取');
      return;
    }
    setResultMsg('已进入地图拾取：请在地图上单击目标像元（点“取消拾取”、右键或 Esc 退出）');
    onStartMapPick((pickLat, pickLng) => {
      setLat(pickLat.toFixed(6));
      setLng(pickLng.toFixed(6));
      setQuery(sampleValue(grid, pickLng, pickLat));
      setResultMsg('');
    });
  };

  const addOverlay = () => {
    if (!pickGridId || overlayInputs.some((i) => i.gridId === pickGridId)) return;
    setOverlayInputs((prev) => [...prev, { key: Date.now() + Math.random(), gridId: pickGridId, weight: 1 }]);
  };
  const updateOverlayWeight = (key: number, weight: number) =>
    setOverlayInputs((prev) => prev.map((i) => (i.key === key ? { ...i, weight } : i)));
  const removeOverlay = (key: number) =>
    setOverlayInputs((prev) => prev.filter((i) => i.key !== key));

  const genName = (opKind: RasterOp): string => {
    const base = activeSource?.name ?? '栅格';
    switch (opKind) {
      case 'reclass': return `${base}·重分类`;
      case 'grade': return `${base}·分级`;
      case 'overlay': return '加权叠加结果';
      case 'mask': return `${base}·掩膜`;
      case 'resample': return `${base}·降采样`;
      case 'clip': return `${base}·按面裁剪`;
    }
  };

  const runReclass = (): RasterGrid | null => {
    if (!grid) return null;
    const clean: ReclassRow[] = rows
      .map((r) => ({ min: r.min, max: r.max, score: r.score }))
      .filter((r) => Number.isFinite(r.min) && Number.isFinite(r.max) && Number.isFinite(r.score))
      .sort((a, b) => a.min - b.min);
    if (clean.length === 0) {
      reportError('请至少填写一条有效重分类区间');
      return null;
    }
    return reclassify(grid, clean, { elseValue: num(elseValue), name: genName('reclass') });
  };

  /** 连续栅格分级：等间距 / 分位数 / Jenks，产出 1..n 级类别栅格（可查看属性表） */
  const runGrade = (): { grid: RasterGrid; categories: RasterCategory[] } | null => {
    if (!grid) return null;
    const n = Math.round(num(gradeLevels));
    if (Number.isNaN(n) || n < 2 || n > 12) {
      reportError('分级级数需为 2~12 的整数');
      return null;
    }
    const values = collectValidValues(grid);
    if (values.length === 0) {
      reportError('栅格没有有效像元，无法分级');
      return null;
    }

    let breaks: number[] = [];
    if (gradeMethod === 'jenks') {
      const jr = jenksBreaks(values, n);
      breaks = jr.slice(0, -1).map((r) => r.max);
    } else if (gradeMethod === 'equal') {
      const sorted = values.slice().sort((a, b) => a - b);
      const min = sorted[0]!;
      const max = sorted[sorted.length - 1]!;
      for (let i = 1; i < n; i++) breaks.push(min + ((max - min) * i) / n);
    } else {
      const sorted = values.slice().sort((a, b) => a - b);
      for (let i = 1; i < n; i++) {
        const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((i / n) * sorted.length) - 1));
        breaks.push(sorted[idx]!);
      }
    }
    // 去掉重复/非递增断点（分位数在取值种类少时会重复）
    const unique = breaks.filter((b, i) => Number.isFinite(b) && (i === 0 || b > breaks[i - 1]!));
    if (unique.length === 0) {
      reportError('该栅格取值种类过少，无法分级为多类');
      return null;
    }

    const ranges: ReclassRange[] = [];
    let lower = Number.NEGATIVE_INFINITY;
    unique.forEach((b, i) => {
      ranges.push({ min: lower, max: b, score: i + 1 });
      lower = b;
    });
    ranges.push({ min: lower, max: Number.POSITIVE_INFINITY, score: unique.length + 1 });

    const out = reclassify(grid, ranges, { elseValue: Number.NaN, name: `${activeSource?.name ?? '栅格'}·${ranges.length}级分级` });
    const categories: RasterCategory[] = ranges.map((r, i) => {
      const color = GRADE_COLORS[Math.round((i * (GRADE_COLORS.length - 1)) / Math.max(1, ranges.length - 1))]!;
      const lo = i === 0 ? '最小' : t(r.min);
      const hi = i === ranges.length - 1 ? '最大' : t(r.max);
      return { code: r.score, name: `${r.score} 级（${lo} ~ ${hi}）`, color };
    });
    return { grid: out, categories: withCategoryStats(out, categories, out.noDataValue) };
  };

  const runOverlay = (): RasterGrid | null => {
    if (!grid) return null;
    const valid = overlayInputs.filter((i) => Number.isFinite(i.weight));
    if (valid.length === 0) {
      reportError('请至少添加一个参与叠加的栅格');
      return null;
    }
    const gs = valid
      .map((i) => sources.find((s) => s.id === i.gridId))
      .filter((s): s is Layer => !!s)
      .map((s) => resolveRasterGrid(s)!);
    if (gs.length === 0) return null;
    const ws = valid.slice(0, gs.length).map((i) => i.weight);
    return runRasterOverlay(gs, ws, { name: genName('overlay') });
  };

  const runMask = (): RasterGrid | null => {
    if (!grid) return null;
    const m = sources.find((s) => s.id === maskId);
    const mg = m ? resolveRasterGrid(m) : null;
    if (!mg) {
      reportError('请选择一个掩膜栅格');
      return null;
    }
    const lo = maskMin === '' ? undefined : num(maskMin);
    const hi = maskMax === '' ? undefined : num(maskMax);
    return runRasterMask(grid, mg, {
      min: lo !== undefined && !Number.isNaN(lo) ? lo : undefined,
      max: hi !== undefined && !Number.isNaN(hi) ? hi : undefined,
      name: genName('mask'),
    });
  };

  // 可作为裁剪面的矢量图层（含 Polygon / MultiPolygon）
  const polygonCandidates = layers.filter(
    (l) =>
      l.type !== 'raster' &&
      l.type !== 'dem' &&
      l.features.some((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon')
  );

  const runClip = (): RasterGrid | null => {
    if (!grid) return null;
    const layer = polygonCandidates.find((l) => l.id === clipLayerId) ?? polygonCandidates[0];
    if (!layer) {
      reportError('没有可用于裁剪的多边形图层（请先导入或绘制一个面图层）');
      return null;
    }
    try {
      return clipGridToPolygon(grid, layer.features, { name: genName('clip') });
    } catch (error) {
      reportError(`裁剪失败：${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };

  const runResample = (): RasterGrid | null => {
    if (!grid) return null;
    const f = Math.round(num(factor));
    if (Number.isNaN(f) || f < 1) {
      reportError('降采样因子需为不小于 1 的整数');
      return null;
    }
    if (f === 1) return resample(grid, 1, { name: genName('resample') });
    if (resampleMethod === 'average') {
      return resampleAverage(grid, f, { name: genName('resample') });
    }
    if (resampleMethod === 'bilinear') {
      // 面板的因子是“缩小倍数”，resampleBilinear 的 scale 是缩放比（<1 为缩小）
      return resampleBilinear(grid, 1 / f, { name: genName('resample') });
    }
    return resample(grid, f, { name: genName('resample') });
  };

  const runAnalysis = () => {
    const startedAt = performance.now();
    msgRef.current = '';
    if (!grid) {
      pushFailure(
        OP_TOOL[op],
        `${OP_LABEL[op]}无法执行`,
        '当前没有可分析的栅格图层。',
        [
          '先加载 DEM 示例数据，或运行「降水分析」生成插值栅格',
          '在「栅格源」下拉中选择一个图层',
          '确认图层带有数值矩阵（栅格或 DEM）',
        ],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
      setResultMsg('请先选择一个栅格图层');
      return;
    }
    let out: RasterGrid | null = null;
    let outCategories: RasterCategory[] | undefined;
    if (op === 'reclass') out = runReclass();
    else if (op === 'grade') {
      const g = runGrade();
      if (g) {
        out = g.grid;
        outCategories = g.categories;
      }
    } else if (op === 'overlay') out = runOverlay();
    else if (op === 'mask') out = runMask();
    else if (op === 'resample') out = runResample();
    else if (op === 'clip') out = runClip();
    if (!out) {
      pushFailure(
        OP_TOOL[op],
        `${OP_LABEL[op]}失败`,
        msgRef.current || '未能生成结果。',
        OP_FIXES[op],
        undefined,
        { layerName: activeSource?.name ?? '栅格', durationMs: performance.now() - startedAt }
      );
      return;
    }
    const st = buildStats(out);
    const inputStats = stats ?? buildStats(grid);
    const label = out.name ?? '栅格分析结果';

    // 分级结果 → 类别栅格（带码表，可查看属性表 / 按类别配色）
    let rasterUrl = '';
    let renderOptions: Layer['rasterRenderOptions'] | undefined;
    if (outCategories && outCategories.length > 0) {
      const classColors: Record<number, string> = {};
      outCategories.forEach((c) => { classColors[c.code] = c.color; });
      renderOptions = { kind: 'categorical', classColors };
      rasterUrl = renderRasterUrl(out, outCategories, renderOptions) || '';
    } else {
      rasterUrl = renderGridToImage(out, { stops: PRESETS.viridis }) || '';
    }

    onAddLayer({
      id: `raster-analysis-${Date.now()}`,
      name: label,
      type: 'raster',
      visible: true,
      opacity: 0.85,
      features: [],
      rasterUrl,
      rasterData: out,
      bounds: toBounds(out.bbox),
      ...(outCategories && outCategories.length > 0
        ? { rasterKind: 'categorical' as const, categories: outCategories, rasterRenderOptions: renderOptions }
        : {}),
    });
    const elapsed = performance.now() - startedAt;
    const sourceName = activeSource?.name ?? '栅格';
    const ws = overlayInputs
      .filter((i) => Number.isFinite(i.weight))
      .reduce((a, i) => a + i.weight, 0);
    const validRanges = rows.filter(
      (r) => Number.isFinite(r.min) && Number.isFinite(r.max) && Number.isFinite(r.score)
    ).length;
    const maskLayer = sources.find((s) => s.id === maskId);
    const clipLayer = polygonCandidates.find((l) => l.id === clipLayerId) ?? polygonCandidates[0];
    const excludedRatio =
      inputStats.validCount > 0
        ? Math.max(0, (inputStats.validCount - st.validCount) / inputStats.validCount) * 100
        : 0;

    let metrics: Array<{ label: string; value: string; hint?: string; tone?: 'warn' | 'normal' }> = [];
    let params: Array<{ label: string; value: string }> = [];
    let method = '';
    let read: string[] = [];
    const warnings: string[] = [];
    let next: string[] = [];

    if (op === 'reclass') {
      params = [
        { label: '输入栅格', value: sourceName },
        { label: '分类区间', value: `${validRanges} 条` },
        { label: '其余值', value: String(elseValue) },
      ];
      method = `把 ${sourceName} 按 ${validRanges} 条区间映射成新的类别码值。`;
      metrics = [
        { label: '分类区间数', value: String(validRanges) },
        { label: '有效像元', value: st.validCount.toLocaleString() },
        { label: '输出值域', value: `${t(st.min)} ~ ${t(st.max)}` },
        { label: '输出尺寸', value: gridSizeOf(out) },
      ];
      read = ['断点位置决定类别，换一组阈值结果会整体变化。', '区间未覆盖的像元会按「其余值」处理。'];
      next = ['按类别统计面积', '继续做掩膜或加权叠加', '布局制图导出'];
    } else if (op === 'grade') {
      const ratioText = (outCategories ?? [])
        .map((c) => `${((c.ratio ?? 0) * 100).toFixed(1)}%`)
        .join(' / ');
      params = [
        { label: '输入栅格', value: sourceName },
        { label: '分级方法', value: GRADE_METHOD_LABEL[gradeMethod] },
        { label: '级数', value: String(outCategories?.length ?? gradeLevels) },
      ];
      method = `用 ${GRADE_METHOD_LABEL[gradeMethod]} 把 ${sourceName} 分成 ${outCategories?.length ?? gradeLevels} 级类别栅格。`;
      metrics = [
        { label: '分级方法', value: GRADE_METHOD_LABEL[gradeMethod] },
        { label: '级数', value: String(outCategories?.length ?? 0) },
        { label: '有效像元', value: st.validCount.toLocaleString() },
        { label: '各类占比', value: ratioText || '—', hint: '按级数从低到高' },
        { label: '输出尺寸', value: gridSizeOf(out) },
      ];
      read = ['Jenks 断点由样本分布决定，换范围重跑断点会变。', '级数越多，单类样本越少，小类占比可能只是噪声。'];
      next = ['查看属性表面积统计', '按类别配色制图', '导出区划成果'];
    } else if (op === 'overlay') {
      const inputCount = overlayInputs.filter((i) => Number.isFinite(i.weight)).length;
      params = [
        { label: '输入栅格', value: `${inputCount} 个` },
        { label: '权重和', value: ws.toFixed(3) },
        { label: '参与图层', value: overlayInputs.map((i) => sources.find((s) => s.id === i.gridId)?.name ?? '?').join('、') },
      ];
      method = `把 ${inputCount} 个栅格按权重逐像元加权求和（Y = Σ Wi · Xi）。`;
      metrics = [
        { label: '输入栅格数', value: String(inputCount) },
        { label: '权重和', value: ws.toFixed(3) },
        { label: '有效像元', value: st.validCount.toLocaleString() },
        { label: '输出值域', value: `${t(st.min)} ~ ${t(st.max)}` },
      ];
      read = ['不同量级的栅格直接相加会被大量级图层主导，先标准化。', '任一输入为 NoData 时该像元通常也变 NoData。'];
      if (Math.abs(ws - 1) > 1e-6) warnings.push(`权重和为 ${ws.toFixed(3)}，不等于 1；解读前先确认是否忘记归一化。`);
      next = ['对结果分级', '做适宜性区划', '属性统计'];
    } else if (op === 'mask') {
      const lo = maskMin === '' ? '不限' : maskMin;
      const hi = maskMax === '' ? '不限' : maskMax;
      params = [
        { label: '输入栅格', value: sourceName },
        { label: '掩膜栅格', value: maskLayer?.name ?? '—' },
        { label: '保留区间', value: `[${lo}, ${hi}]` },
      ];
      method = `用 ${maskLayer?.name ?? '掩膜栅格'} 的 [${lo}, ${hi}] 区间筛选 ${sourceName}，剔除区间外像元。`;
      metrics = [
        { label: '掩膜来源', value: maskLayer?.name ?? '—' },
        { label: '保留像元', value: st.validCount.toLocaleString() },
        { label: '剔除比例', value: `${excludedRatio.toFixed(1)}%`, hint: '相对输入有效像元', tone: excludedRatio > 50 ? 'warn' : 'normal' },
        { label: '输出尺寸', value: gridSizeOf(out) },
      ];
      read = ['掩膜按像元值筛选，边界会有一圈像元级差异。', '剔除比例过高时，剩余样本可能只代表局部。'];
      if (excludedRatio > 50) warnings.push(`剔除比例 ${excludedRatio.toFixed(1)}%，剩余区域可能只代表局部。`);
      next = ['对掩膜结果分级', '做加权叠加', '适宜性分析'];
    } else if (op === 'resample') {
      const f = Math.round(num(factor));
      params = [
        { label: '输入栅格', value: sourceName },
        { label: '降采样因子', value: `${f}×` },
        { label: '聚合方式', value: RESAMPLE_METHOD_LABEL[resampleMethod] },
      ];
      method =
        resampleMethod === 'average'
          ? `把 ${sourceName} 按 ${f}× 因子降采样：每个输出像元取 ${f}×${f} 源块内有效像元的平均值。`
          : resampleMethod === 'bilinear'
            ? `把 ${sourceName} 按 ${f}× 因子降采样：按输出像元中心在源网格做双线性插值。`
            : `把 ${sourceName} 按 ${f}× 因子降采样到更粗网格（每 ${f}×${f} 像元抽取 1 个，最近邻）。`;
      metrics = [
        { label: '原尺寸', value: gridSizeOf(grid) },
        { label: '新尺寸', value: gridSizeOf(out) },
        { label: '像元变化', value: `${f}×` },
        { label: '聚合方式', value: RESAMPLE_METHOD_LABEL[resampleMethod] },
        { label: '有效像元', value: st.validCount.toLocaleString() },
      ];
      read =
        resampleMethod === 'average'
          ? [
              '块均值对连续场（DEM、水深、降雨）更稳，能压低单像元噪声。',
              '输出是源块的平均，极值会被平滑；需要保留极值时改用最近邻。',
              '降采样不会创造真实细节，只是把多个像元聚合。',
            ]
          : resampleMethod === 'bilinear'
            ? [
                '双线性按输出像元中心插值，结果比最近邻平滑，但会轻微改变极值。',
                '四邻域含 NoData 时退化为最近的单个有效值，边缘可能出现台阶。',
                '降采样不会创造真实细节，只是把多个像元聚合。',
              ]
            : [
                '最近邻直接抽取每块左上像元，速度快但会丢掉块内其他像元的信息。',
                '连续场建议改用「块均值」，分类栅格才适合最近邻。',
                '多次降采样会累积误差，尽量一次到位。',
              ];
      const outPixels = out.width * out.height;
      if (outPixels <= 4) {
        warnings.push(`降采样后仅剩 ${out.width}×${out.height} 像元，基本无法继续分析；请把因子调小。`);
      } else if (f >= 100) {
        warnings.push(`因子 ${f}× 偏大，输出只剩 ${out.width}×${out.height} 像元，细节损失明显。`);
      }
      next = ['在更粗网格上做分级', '跨图层对齐分辨率', '制图输出'];
    } else {
      params = [
        { label: '输入栅格', value: sourceName },
        { label: '裁剪面', value: clipLayer?.name ?? '—' },
      ];
      method = `用 ${clipLayer?.name ?? '面图层'} 的包围盒裁剪 ${sourceName}，面外像元置 NoData。`;
      metrics = [
        { label: '裁剪面', value: clipLayer?.name ?? '—' },
        { label: '输出范围', value: `Lon ${t(out.bbox[0])}~${t(out.bbox[2])} · Lat ${t(out.bbox[1])}~${t(out.bbox[3])}` },
        { label: '输出尺寸', value: gridSizeOf(out) },
        { label: '有效像元', value: st.validCount.toLocaleString() },
      ];
      read = ['输出范围是面 bbox ∩ 栅格范围，不是面边界逐像元裁切。', '裁剪不重采样，像元值保持原样。'];
      warnings.push('角落可能包含面外像元；需要精确边界请改用掩膜。');
      next = ['做栅格分级', '做掩膜精裁', '布局制图导出'];
    }

    pushCard(
      {
        tool: OP_TOOL[op],
        title: `栅格${OP_LABEL[op]} · ${label}`,
        method,
        params,
        metrics,
        read,
        warnings,
        next,
      },
      { layerName: sourceName, durationMs: elapsed }
    );

    setResultMsg(
      `已生成「${label}」：${gridSizeOf(out)}，有效像元 ${st.validCount.toLocaleString()}，取值 [${t(st.min)} ~ ${t(st.max)}]` +
        (outCategories && outCategories.length > 0 ? `，共 ${outCategories.length} 级（可在「属性表」页查看）` : '')
    );
  };

  const addResultRow = () => setRows((p) => [...p, { min: 0, max: 1000, score: 1 }]);
  const setRow = (i: number, patch: Partial<ReclassRow>) =>
    setRows((p) => p.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const removeRow = (i: number) => setRows((p) => p.filter((_, idx) => idx !== i));

  const t = (v: number): string => {
    if (Number.isNaN(v)) return '—';
    if (Math.abs(v) >= 10000) return v.toExponential(2).toString();
    return Number(v.toFixed(5)).toString();
  };

  const weightSum = overlayInputs
    .filter((i) => Number.isFinite(i.weight))
    .reduce((a, i) => a + i.weight, 0);

  return (
    <div className="p-3 space-y-3 text-sm">
      {/* Tab 切换 */}
      <div className="flex gap-1.5">
        {(
          [
            ['info', '属性查看'],
            ['attr', '属性表'],
            ['analyze', '栅格分析'],
          ] as [InfoTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setTab(k);
              setResultMsg('');
            }}
            className={`flex-1 text-xs py-1.5 rounded-md border transition-colors ${
              tab === k ? 'bg-primary text-primary-foreground border-primary' : 'bg-surface text-on-surface-variant border-outline-variant hover:bg-surface-container'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {sources.length === 0 && (
        <div className="text-xs text-on-surface-variant leading-relaxed bg-warning/10 border border-warning/30 rounded-lg p-2.5">
          当前没有可分析的栅格数据。可先加载 DEM，或运行「降水分析」生成插值栅格。
        </div>
      )}

      {sources.length > 0 && activeSource && (
        <>
          {/* 源选择 */}
          <div>
            <label className="block text-xs font-semibold text-on-surface mb-1">栅格源</label>
            <select
              value={activeSource.id}
              onChange={(e) => switchSource(e.target.value)}
              className="w-full text-xs border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}（{s.type === 'dem' ? 'DEM' : '栅格'}）
                </option>
              ))}
            </select>
          </div>
          {grid?.importMeta && (
            <div className="text-[10px] leading-relaxed text-amber-300 bg-warning/10 border border-warning/30 rounded px-2 py-1.5">
              {describeImportResolution(grid.importMeta, grid.width, grid.height)}
              {' 点查、直方图、分类统计与重分类均读取该网格，而不是显示用 PNG。'}
            </div>
          )}
        </>
      )}

      {grid && tab === 'info' && (
        <div className="space-y-3">
          {/* 属性网格 */}
          <div className="grid grid-cols-2 gap-2">
            <InfoItem label="尺寸" value={gridSizeOf(grid)} />
            <InfoItem label="NoData 值" value={t(grid.noDataValue)} />
            <InfoItem label="最小值" value={t(stats?.min ?? NaN)} accent />
            <InfoItem label="最大值" value={t(stats?.max ?? NaN)} accent />
            <InfoItem label="平均值" value={t(stats?.mean ?? NaN)} />
            <InfoItem label="中位数" value={t(stats?.median ?? NaN)} />
            <InfoItem label="标准差" value={t(stats?.std ?? NaN)} />
            <InfoItem label="有效像元" value={(stats?.validCount ?? 0).toLocaleString()} />
            <InfoItem
              label="地理范围"
              value={`Lon ${t(grid.bbox[0])}~${t(grid.bbox[2])}\nLat ${t(grid.bbox[1])}~${t(grid.bbox[3])}`}
            />
            <InfoItem label="缺失像元" value={(stats?.missingCount ?? 0).toLocaleString()} />
          </div>

          {/* 点查 */}
          <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-2">
            <div className="text-xs font-semibold text-on-surface">像元点查</div>
            <div className="flex gap-1.5">
              <input
                type="number"
                placeholder="经度"
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                className="flex-1 min-w-0 text-xs border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none"
              />
              <input
                type="number"
                placeholder="纬度"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                className="flex-1 min-w-0 text-xs border border-outline-variant rounded-md px-2 py-1.5 focus:outline-none"
              />
              <button
                type="button"
                onClick={doQuery}
                className="shrink-0 text-xs px-2.5 py-1.5 rounded-md bg-primary-container border border-primary text-primary hover:bg-primary/10"
              >
                查询
              </button>
            </div>
            {onStartMapPick && (
              <button
                type="button"
                onClick={startMapPick}
                className="w-full text-xs py-1.5 rounded-md bg-surface border border-outline-variant text-on-surface-variant hover:bg-surface-container"
                title="进入拾取模式后在地图上单击目标像元"
              >
                <ThemedIcon name="target" emoji="🎯" size={12} className="inline-block align-[-1px] mr-1" />
              在地图上单击拾取像元
              </button>
            )}
            {query && (
              <div className="text-xs text-on-surface">
                {query.valid ? (
                  <span>
                    行列 ({query.row}, {query.col}) · 值 <b className="text-primary">{t(query.value)}</b>
                    {(() => {
                      const cat = attrCategories?.find((c) => c.code === Math.round(query.value));
                      return cat ? (
                        <span className="ml-1 text-on-surface-variant">
                          · <span className="inline-block h-2.5 w-2.5 rounded-sm border border-black/10 align-middle" style={{ background: cat.color }} /> {cat.name}
                        </span>
                      ) : null;
                    })()}
                    {query.noData ? '（NoData）' : ''}
                  </span>
                ) : (
                  <span className="text-warning">该点不在栅格范围内或坐标无效</span>
                )}
              </div>
            )}
          </div>

          {/* 直方图 */}
          {hist && (
            <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-1.5">
              <div className="text-xs font-semibold text-on-surface">取值直方图</div>
              <HistogramChart hist={hist} />
            </div>
          )}

          {/* 分类统计 */}
          {classes.length > 0 && (
            <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-1.5">
              <div className="text-xs font-semibold text-on-surface">分类统计</div>
              <div className="grid grid-cols-2 gap-1.5">
                {classes.map((c) => {
                  const cat = attrCategories?.find((x) => x.code === c.value);
                  return (
                    <div key={c.value} className="flex justify-between items-center gap-1 text-xs bg-surface-container rounded px-2 py-1">
                      <span className="flex items-center gap-1 min-w-0">
                        {cat && (
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm border border-black/10"
                            style={{ background: cat.color }}
                          />
                        )}
                        <span className="truncate" title={cat?.name ?? `码值 ${t(c.value)}`}>
                          {cat?.name ?? t(c.value)}
                        </span>
                      </span>
                      <span className="shrink-0 text-on-surface-variant">{c.count} 像元</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {grid && tab === 'attr' && activeSource && (
        <div className="bg-surface border border-outline-variant rounded-lg p-2.5 space-y-1.5">
          <div className="text-xs font-semibold text-on-surface">像元属性表</div>
          <RasterAttributeTable
            grid={grid}
            categories={attrCategories ?? undefined}
            layerName={activeSource.name}
            onHighlight={onHighlightClass ? (code) => onHighlightClass(activeSource.id, code) : undefined}
            highlightedCode={highlightCode}
            maxHeight={300}
          />
        </div>
      )}

      {grid && tab === 'analyze' && (
        <div className="space-y-3">
          {/* 操作类型 */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['reclass', '重分类'],
                ['grade', '分级'],
                ['overlay', '加权叠加'],
                ['mask', '掩膜'],
                ['resample', '降采样'],
                ['clip', '按面裁剪'],
              ] as [RasterOp, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setOp(k);
                  setResultMsg('');
                }}
                className={`text-xs px-2.5 py-1.5 rounded-md border ${
                  op === k ? 'bg-primary text-primary-foreground border-primary' : 'bg-surface text-on-surface-variant border-outline-variant'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {op === 'reclass' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">重分类区间（命中首个 [min, max)）</div>
              {rows.map((r, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={Number.isFinite(r.min) ? r.min : ''}
                    onChange={(e) => setRow(i, { min: num(e.target.value) })}
                    placeholder="min"
                    className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                  />
                  <span className="text-on-surface-variant">~</span>
                  <input
                    type="number"
                    value={Number.isFinite(r.max) ? r.max : ''}
                    onChange={(e) => setRow(i, { max: num(e.target.value) })}
                    placeholder="max"
                    className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                  />
                  <span className="text-on-surface-variant">→</span>
                  <input
                    type="number"
                    value={r.score}
                    onChange={(e) => setRow(i, { score: num(e.target.value) })}
                    placeholder="score"
                    className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(i)}
                    className="text-xs text-error hover:bg-error/10 rounded px-1.5 py-1"
                    title="删除该行"
                  >
                    <ThemedIcon name="close" emoji="✕" size={12} />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={addResultRow}
                  className="text-xs px-2 py-1 rounded-md bg-surface-container hover:bg-surface-container-high text-on-surface"
                >
                  + 区间
                </button>
                <label className="flex items-center gap-1 text-xs text-on-surface-variant">
                  其余
                  <input
                    type="number"
                    value={elseValue}
                    onChange={(e) => setElseValue(e.target.value)}
                    className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                  />
                </label>
              </div>
            </div>
          )}

          {op === 'grade' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">连续栅格分级 → 类别栅格</div>
              <div className="flex items-center gap-1.5">
                {(Object.keys(GRADE_METHOD_LABEL) as GradeMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setGradeMethod(m)}
                    className={`flex-1 text-xs px-1.5 py-1.5 rounded-md border ${
                      gradeMethod === m ? 'bg-primary text-primary-foreground border-primary' : 'bg-surface text-on-surface-variant border-outline-variant'
                    }`}
                  >
                    {GRADE_METHOD_LABEL[m]}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-on-surface-variant">级数</label>
                <input
                  type="number"
                  min={2}
                  max={12}
                  value={gradeLevels}
                  onChange={(e) => setGradeLevels(e.target.value)}
                  className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                />
                <span className="text-[11px] text-on-surface-variant">2~12 级，生成带码表的类别栅格（可查看属性表）</span>
              </div>
            </div>
          )}

          {op === 'overlay' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">多栅格加权叠加（Y = Σ Wi · Xi）</div>
              <div className="flex gap-1.5">
                <select
                  value={pickGridId || sources[0]?.id || ''}
                  onChange={(e) => setPickGridId(e.target.value)}
                  className="flex-1 min-w-0 text-xs border border-outline-variant rounded px-2 py-1.5"
                >
                  {overlayCandidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={addOverlay}
                  className="shrink-0 text-xs px-2.5 py-1.5 rounded-md bg-primary-container border border-primary text-primary hover:bg-primary/10"
                >
                  添加
                </button>
              </div>
              {overlayInputs.length > 0 && (
                <div className="space-y-1.5">
                  {overlayInputs.map((i) => (
                    <div key={i.key} className="flex items-center gap-1.5 bg-surface-container rounded px-2 py-1.5">
                      <span className="flex-1 text-xs text-on-surface truncate">
                        {sources.find((s) => s.id === i.gridId)?.name ?? '?'}
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        value={i.weight}
                        onChange={(e) => updateOverlayWeight(i.key, num(e.target.value))}
                        className="w-16 text-xs border border-outline-variant rounded px-1.5 py-1"
                        title="权重"
                      />
                      <button
                        type="button"
                        onClick={() => removeOverlay(i.key)}
                        className="text-xs text-error px-1"
                      >
                        <ThemedIcon name="close" emoji="✕" size={12} />
                      </button>
                    </div>
                  ))}
                  <div className="text-[11px] text-on-surface-variant">权重总和：{Number(weightSum.toFixed(3)) || 0}</div>
                </div>
              )}
            </div>
          )}

          {op === 'mask' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">掩膜（保留掩膜取值范围内的像元）</div>
              <select
                value={maskId || ''}
                onChange={(e) => setMaskId(e.target.value)}
                className="w-full text-xs border border-outline-variant rounded px-2 py-1.5"
              >
                <option value="">选择掩膜栅格…</option>
                {maskCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <label className="text-xs text-on-surface-variant">min</label>
                <input
                  type="number"
                  value={maskMin}
                  onChange={(e) => setMaskMin(e.target.value)}
                  className="w-20 text-xs border border-outline-variant rounded px-1.5 py-1"
                />
                <label className="text-xs text-on-surface-variant">max</label>
                <input
                  type="number"
                  value={maskMax}
                  onChange={(e) => setMaskMax(e.target.value)}
                  className="w-20 text-xs border border-outline-variant rounded px-1.5 py-1"
                />
              </div>
            </div>
          )}

          {op === 'clip' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">按面裁剪（空间掩膜 + 窗口裁剪）</div>
              <select
                value={clipLayerId || polygonCandidates[0]?.id || ''}
                onChange={(e) => setClipLayerId(e.target.value)}
                className="w-full text-xs border border-outline-variant rounded px-2 py-1.5"
              >
                {polygonCandidates.length === 0 && <option value="">没有可用面图层</option>}
                {polygonCandidates.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}（{l.features.length} 要素）
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-on-surface-variant">
                输出范围 = 面 bbox ∩ 栅格范围；面外像元置 NoData。像元中心落在面内即保留。
              </p>
            </div>
          )}

          {op === 'resample' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-on-surface">降采样（整数因子）</div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  value={factor}
                  onChange={(e) => setFactor(e.target.value)}
                  className="w-20 text-xs border border-outline-variant rounded px-1.5 py-1"
                />
                <span className="text-xs text-on-surface-variant">×（越大网格越粗）</span>
              </div>
              <div>
                <label className="text-xs text-on-surface-variant block mb-1">聚合方式</label>
                <select
                  value={resampleMethod}
                  onChange={(e) => setResampleMethod(e.target.value as ResampleMethod)}
                  className="w-full text-xs border border-outline-variant rounded px-1.5 py-1 bg-surface-container-high"
                >
                  <option value="nearest">最近邻（抽取，保留原行为）</option>
                  <option value="average">块均值（连续场推荐）</option>
                  <option value="bilinear">双线性（按像元中心插值）</option>
                </select>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={runAnalysis}
            className="w-full text-xs py-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            运行并生成图层
          </button>
          {resultMsg && !slots[OP_TOOL[op]]?.failure && (
            <div className="text-[11px] text-success bg-success/10 border border-success/30 rounded-lg p-2">
              {resultMsg}
            </div>
          )}
          <AnalysisCardSlot
            slot={slots[OP_TOOL[op]]}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
      )}
    </div>
  );
};

const InfoItem: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div className={`rounded-md border px-2 py-1.5 ${accent ? 'border-primary/30 bg-primary-container' : 'border-outline-variant bg-surface'}`}>
    <div className="text-[10px] text-on-surface-variant">{label}</div>
    <div className="text-xs text-on-surface whitespace-pre-line font-medium">{value}</div>
  </div>
);