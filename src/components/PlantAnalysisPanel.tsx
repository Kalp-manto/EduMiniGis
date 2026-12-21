/**
 * PlantAnalysisPanel — 植物生态分析面板（模型B：综合区划）
 *
 * 实现论文《基于GIS的浙江山核桃栽植综合区划》的全流程：
 *   ① 数据与模型：选择 DEM（地形+气候趋势面输入）、地区气候模型（默认浙江、系数内置）、
 *                   AHP 权重（论文内置、可编辑并一键恢复默认）
 *   ② 因子与分级：由 DEM 生成 气候(4) + 海拔/坡度/坡向(3) 连续栅格 → 按表3 阈值重分类为 1/2/3；
 *                  每个因子的连续栅格 / 分级栅格都可单独「生成并保存」到图层管理器
 *                  土壤 C8/C9 由所选类别栅格按类别名称映射为 1/2/3，未选图层时不参与
 *   ③ 综合区划：加权叠加 Y=ΣPj·Xj → 土地利用掩膜（可选）→ Jenks 三分类 → 结果入库
 *
 * 关键健壮性设计：
 *   - 大数据 DEM 自动降采样（MAX_GRID）：天目山等全分辨率 DEM 可达百万像元，
 *     直接同步遍历 + Jenks O(k·n²) 会卡死页面。这里先统一缩放到分析网格再计算。
 *   - 所有标注「已内置」的数据（浙江回归系数 / 表3阈值 / 9权重）均来自 utils/plantTemplates，
 *     无需手动填写；下拉/输入框仅用于覆盖或微调。
 */
import React, { useMemo, useState } from 'react';
import { ThemedIcon } from '../ui/FlatIcon';
import type { Layer } from '../types';
import type { DEMData } from '../types';
import type { RasterGrid } from '../types/raster';
import type { PlantFactor, RegionModel } from '../types/plant';
import {
  ZHEJIANG_REGION,
  BUILTIN_REGIONS,
  SHAN_HE_TAO_ZHEJIANG,
  MASK_EXCLUDED_CLASSES,
} from '../utils/plantTemplates';
import { buildStats } from '../utils/raster/rasterGrid';
import { reclassify } from '../utils/raster/rasterReclass';
import { buildLanduseMaskGrid, runMask, runOverlay } from '../analysis/tools/rasterComposite';
import {
  CLIMATE_KEY,
  LANDUSE_RE,
  PLANT_MAX_GRID as MAX_GRID,
  SOIL_TEXTURE_RE,
  SOIL_TYPE_RE,
  analysisGridFromDem,
  buildRawFactorGrid,
  buildSoilFactorGrid,
  standardizeFactorGrid,
} from '../analysis/tools/plantFactorAssembly';
import { renderGridToImage, PRESETS } from '../utils/raster/rasterRender';
import { jenksBreaks, collectValidValues } from '../utils/jenks';
import { normalizeWeights } from '../utils/ahp';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import { emitPlantFeature } from '../diagnosis/featureEvents';
import { PlantRulesModal } from './PlantRulesModal';
import { setLatestZoning } from '../tabletBridge/zoningSnapshot';
import { useToolCards } from '../analysis/useToolCards';
import { AnalysisCardSlot } from './analysis/AnalysisCardSlot';

interface Props {
  layers: Layer[];
  onAddLayer: (layer: Layer) => void;
  onSelectLayer?: (id: string | null) => void;
  /** 删除指定图层（保存前先清掉同前缀旧图层，避免旧数据/旧配色图层残留堆积） */
  onRemoveLayer?: (id: string) => void;
  /** 打开使用指南对应章节 */
  onOpenGuide?: (chapterId: string) => void;
}

/** 下拉框「不使用」哨兵值（区别于空串=自动选择首个候选） */
const NONE = '__none__';

/** 三级区划配色（1 不适宜红 / 2 适宜黄 / 3 最适宜绿） */
const ZONE_COLORS: Record<number, string> = { 3: '#14532d', 2: '#b7791f', 1: '#b4463f' };
const ZONE_LABELS: Record<number, string> = { 3: '最适宜', 2: '适宜', 1: '不适宜' };

/** 掩膜/区划统计卡数据 */
interface ZoningStats {
  masked: boolean;
  total: number;
  beforeValid: number;
  afterValid: number;
  zones: { level: number; count: number; ratio: number }[];
}

/** 连续因子的默认配色 */
const PRESET_BY_FACTOR: Record<string, keyof typeof PRESETS> = {
  // 连续值取「不含白」的彩色细分渐变，避免大面积白色：低估/高值都能区分
  C1: 'viridis', // 年平均气温（7~16℃ → 紫→黄连续）
  C2: 'viridis', // 年降水量（数值连续）
  C3: 'viridis', // 年日照时数
  C4: 'viridis', // 开花期晴天数
  C5: 'terrain', // 海拔用地形配色（低海拔绿 → 高峰积雪白，语义自然）
  C6: 'viridis', // 坡度（0~90° → 连续）
  C7: 'aspect', // 坡向用色相环 0~360°（首尾闭合，相邻坡向连续过渡）
};

const toBounds = (bbox: [number, number, number, number]) => ({
  west: bbox[0],
  south: bbox[1],
  east: bbox[2],
  north: bbox[3],
});

/** 从候选列表中按名称关键字优先匹配；无匹配时回退为全部类别栅格 */
function candidatesByKeyword(all: Layer[], re: RegExp): Layer[] {
  const hit = all.filter((l) => re.test(l.name));
  return hit.length ? hit : all;
}

/** 解析下拉选择：''=按关键字自动匹配，NONE=不使用 */
function resolveLayer(id: string, list: Layer[], keyword: RegExp): Layer | null {
  if (id === NONE) return null;
  if (id) return list.find((l) => l.id === id) ?? null;
  return list.find((l) => keyword.test(l.name)) ?? null;
}

/** “自动”选项展示的默认图层名（未匹配到则不参与） */
function autoName(list: Layer[], keyword: RegExp, fallback: string): string {
  return list.find((l) => keyword.test(l.name))?.name ?? fallback;
}

/** 下拉框 value：候选已不存在时回到“自动” */
function selectValue(id: string, list: Layer[]): string {
  if (id === NONE) return NONE;
  return list.some((l) => l.id === id) ? id : '';
}

/**
 * 分类因子（C8/C9）：把所选类别栅格按「类别名称 → 分值」映射为 1/2/3 栅格。
 * 先 alignTo 到统一分析网格，保证与其它因子逐像元对齐；未列入论文量表的类别保持 NoData。
 */
function buildSoilClassGrid(f: PlantFactor, target: RasterGrid, layer: Layer): RasterGrid | null {
  // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
  return buildSoilFactorGrid(f, target, layer);
}

/**
 * 土地利用掩膜：类别栅格 → 二值掩膜（1 保留 / 0 剔除）。
 * 保留 GlobeLand30 耕地10/林地20/草地30/灌木地40/裸地90，其余（水体/湿地/人造地表/海域/0 空洞）剔除。
 */
function buildLanduseMask(layer: Layer, target: RasterGrid): RasterGrid | null {
  // 装配已收口到 analysis/tools/rasterComposite；旧入口保留，行为不变
  return buildLanduseMaskGrid(layer, target);
}

/**
 * 计算某因子的原始连续栅格（未分级）。土壤因子由所选类别图层单独构建，这里返回 null。
 *
 * 重要——所有因子都在【统一分析网格 demGrid】上生成（同一 尺寸/bbox/分辨率）：
 * 气候由 demGrid 得 (lon,lat,海拔)；海拔 = demGrid 本身；坡度/坡向由 demGrid 高程 Horn 计算。
 * 这样加权叠加 weightedSum 才能逐像元对齐，否则气候(降采样)与地形(全分辨率)错位，
 * 会产生大片 NoData（白色）与残影斑点。
 */
function buildRawFactor(f: PlantFactor, demGrid: RasterGrid, region: RegionModel): RasterGrid | null {
  // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
  return buildRawFactorGrid(f, demGrid, region);
}

export const PlantAnalysisPanel: React.FC<Props> = ({
  layers,
  onAddLayer,
  onSelectLayer,
  onRemoveLayer,
  onOpenGuide,
}) => {
  const template = SHAN_HE_TAO_ZHEJIANG;
  const demLayers = useMemo(
    () => layers.filter((l) => l.type === 'dem' && !!l.demData),
    [layers]
  );

  const [demId, setDemId] = useState<string>('');
  const [regionId, setRegionId] = useState<string>(ZHEJIANG_REGION.id);
  // 分类土壤图层 / 土地利用掩膜图层（'' = 自动匹配首个候选，NONE = 不使用）
  const [soilTypeId, setSoilTypeId] = useState<string>('');
  const [soilTextureId, setSoilTextureId] = useState<string>('');
  const [maskId, setMaskId] = useState<string>('');
  const [weights, setWeights] = useState<Record<string, number>>(() =>
    Object.fromEntries(template.factors.map((f) => [f.id, f.weight]))
  );
  // 连续栅格 / 已分级(1/2/3) 因子
  const [rawFactors, setRawFactors] = useState<Record<string, RasterGrid | null>>({});
  const [classFactors, setClassFactors] = useState<Record<string, RasterGrid | null>>({});
  const [overlay, setOverlay] = useState<RasterGrid | null>(null);
  const [zoning, setZoning] = useState<RasterGrid | null>(null);
  const [zoningStats, setZoningStats] = useState<ZoningStats | null>(null);
  const [msg, setMsg] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [rulesOpen, setRulesOpen] = useState<boolean>(false);
  const { slots, pushCard, pushFailure, updateSlot } = useToolCards([
    'plant-factors',
    'plant-zoning',
  ]);

  const activeDem = demLayers.find((l) => l.id === demId) ?? null;
  const activeDemData: DEMData | null = activeDem?.demData ?? null;

  /** 已加载的类别栅格图层（土地利用/土壤等） */
  const categoricalLayers = useMemo(
    () => layers.filter((l) => l.type === 'raster' && !!l.rasterData && (l.rasterKind === 'categorical' || (l.categories?.length ?? 0) > 0)),
    [layers]
  );
  const soilTypeCandidates = useMemo(() => candidatesByKeyword(categoricalLayers, SOIL_TYPE_RE), [categoricalLayers]);
  const soilTextureCandidates = useMemo(() => candidatesByKeyword(categoricalLayers, SOIL_TEXTURE_RE), [categoricalLayers]);
  const landuseCandidates = useMemo(() => candidatesByKeyword(categoricalLayers, LANDUSE_RE), [categoricalLayers]);

  const soilTypeLayer = resolveLayer(soilTypeId, soilTypeCandidates, SOIL_TYPE_RE);
  const soilTextureLayer = resolveLayer(soilTextureId, soilTextureCandidates, SOIL_TEXTURE_RE);
  const landuseLayer = resolveLayer(maskId, landuseCandidates, LANDUSE_RE);
  const region: RegionModel = useMemo(
    () => BUILTIN_REGIONS.find((r) => r.id === regionId) ?? ZHEJIANG_REGION,
    [regionId]
  );

  const weightTotal = useMemo(
    () => template.factors.reduce((s, f) => s + (weights[f.id] ?? 0), 0),
    [weights, template]
  );

  /** 恢复论文默认权重 */
  const restoreWeights = () => {
    setWeights(Object.fromEntries(template.factors.map((f) => [f.id, f.weight])));
    setMsg('已恢复论文表3 的默认 AHP 权重。');
  };

  /** 把 DEM 统一到一个可控的分析网格，避免百万像元同步计算卡死 */
  const analysisGrid = (dem: DEMData, name: string): RasterGrid => {
    // 装配已收口到 analysis/tools/plantFactorAssembly；旧入口保留，行为不变
    return analysisGridFromDem(dem, name);
  };

  /* ---------------- ① 因子生成（连续 + 分级） ---------------- */
  const generateFactors = () => {
    const startedAt = performance.now();
    setMsg('');
    if (!activeDemData) {
      const reason = '未选择 DEM 图层，无法生成地形与气候因子。';
      setMsg('请先在“① 数据与模型”选择一张 DEM 图层');
      pushFailure(
        'plant-factors',
        '生态因子无法生成',
        reason,
        [
          '在「① 数据与模型」的 DEM 下拉框选择一张 DEM',
          '若列表为空，先加载「天目山 DEM」示例数据',
          '确认该图层类型为 DEM，而不是普通栅格',
        ],
        undefined,
        { layerName: '—', durationMs: performance.now() - startedAt }
      );
      return;
    }
    setBusy(true);
    try {
      const demGrid = analysisGrid(activeDemData, activeDem?.name ?? 'DEM');
      const downsampled = Math.max(activeDemData.width, activeDemData.height) > MAX_GRID;
      const nextRaw: Record<string, RasterGrid | null> = {};
      const nextCls: Record<string, RasterGrid | null> = {};
      for (const f of template.factors) {
        if (f.pendingData) {
          nextRaw[f.id] = null;
          nextCls[f.id] = null;
          continue;
        }
        // C8/C9：由所选类别栅格按类别名称映射为 1/2/3
        if (f.source === 'soil-vector') {
          const layer = f.id === 'C8' ? soilTypeLayer : f.id === 'C9' ? soilTextureLayer : null;
          nextRaw[f.id] = null;
          nextCls[f.id] = layer ? buildSoilClassGrid(f, demGrid, layer) : null;
          continue;
        }
        const raw = buildRawFactor(f, demGrid, region);
        if (!raw) {
          nextRaw[f.id] = null;
          nextCls[f.id] = null;
          continue;
        }
        // 连续 -> 分级（1/2/3；论文坡向“其他=适宜=2”，elseValue=2）
        const cls = standardizeFactorGrid(raw, f);
        nextRaw[f.id] = raw;
        nextCls[f.id] = cls;
      }
      setRawFactors(nextRaw);
      setClassFactors(nextCls);
      setOverlay(null);
      setZoning(null);
      setZoningStats(null);
      const names = template.factors.filter((f) => nextCls[f.id]).map((f) => f.name);
      const soilNames = [
        nextCls.C8 ? `C8 土壤类型（${soilTypeLayer?.name}）` : null,
        nextCls.C9 ? `C9 土壤质地（${soilTextureLayer?.name}）` : null,
      ].filter((s): s is string => !!s);
      const msgText =
        `因子已生成（网格 ${demGrid.width}×${demGrid.height}）。参与因子：${names.join('、')}；` +
        (soilNames.length
          ? `土壤因子：${soilNames.join('、')}（按类别映射 1/2/3）`
          : 'C8/C9 未选择土壤图层，或所选图层没有论文表3可评分像元，暂不参与（其余因子权重归一化）') +
        '。每个因子可在下方单独「保存为图层」。';
      setMsg(msgText);
      emitPlantFeature(
        'factors',
        {
          tool: 'plant-factor-build',
          factorCount: names.length,
          totalFactors: template.factors.length,
          gridSize: `${demGrid.width}x${demGrid.height}`,
          soilType: !!nextCls.C8,
          soilTexture: !!nextCls.C9,
        },
        'plant_analysis_panel'
      );

      const gridStats = buildStats(demGrid);
      const warnings: string[] = [];
      if (names.length < template.factors.length) {
        warnings.push(
          `有 ${template.factors.length - names.length} 个因子未参与（未选择图层、图层未匹配，或整层无论文可评分像元）；部分像元未列类别时按 NoData 处理，不进入综合评分。`
        );
      }
      if (downsampled) {
        warnings.push(`DEM 已缩放到分析网格上限 ${MAX_GRID}，小斑块细节会丢失。`);
      }
      pushCard(
        {
          tool: 'plant-factors',
          title: `植物生态因子（${template.cropName}）`,
          method: `以 ${activeDem?.name ?? 'DEM'} 为统一网格，生成气候 4 项 + 海拔/坡度/坡向，并按论文表 3 阈值分级为 1/2/3。`,
          params: [
            { label: 'DEM 图层', value: activeDem?.name ?? 'DEM' },
            { label: '地区模型', value: region.name },
            { label: '分析网格', value: `${demGrid.width} × ${demGrid.height}（上限 ${MAX_GRID}）` },
            {
              label: '土壤图层',
              value:
                [nextCls.C8 ? '土壤类型' : null, nextCls.C9 ? '土壤质地' : null]
                  .filter(Boolean)
                  .join(' + ') || '未参与',
            },
          ],
          metrics: [
            { label: '分析网格', value: `${demGrid.width} × ${demGrid.height}` },
            {
              label: '参与因子',
              value: `${names.length} / ${template.factors.length}`,
              hint: '未选土壤图层或整层无论文可评分像元时数量会减少',
            },
            { label: '土壤因子', value: nextCls.C8 || nextCls.C9 ? '已参与（未列类别为NoData）' : '未参与 / 无可评分像元' },
            { label: '栅格值域', value: `${fmt(gridStats.min)} ~ ${fmt(gridStats.max)}` },
            { label: '有效像元', value: gridStats.validCount.toLocaleString() },
          ],
          read: [
            '因子只是评价输入，不是结论；缺失因子会让结论明显偏。',
            '所有因子都在同一分析网格上，加权叠加才能逐像元对齐。',
            '分级 1/2/3 来自论文阈值，换研究对象要重新核对阈值。',
          ],
          warnings,
          next: ['调整 AHP 权重', '运行加权叠加与区划', '保存关键因子为图层', '布局制图导出'],
        },
        { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      const reason = '因子生成失败：' + (e as Error).message;
      setMsg(reason);
      pushFailure(
        'plant-factors',
        '生态因子生成失败',
        reason,
        ['确认 DEM 有效像元充足', '检查土壤图层是否为类别栅格', '换一张范围更规整的 DEM 后重试'],
        undefined,
        { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
      );
    } finally {
      setBusy(false);
    }
  };

  /** 删除图层管理器中「同前缀」的旧栅格图层，避免旧数据/旧配色图层残留堆积为“白色块” */
  const removeByPrefix = (prefix: string) => {
    if (!onRemoveLayer) return;
    layers.filter((l) => l.id.startsWith(prefix)).forEach((l) => onRemoveLayer(l.id));
  };

  /** 把某个因子的连续栅格 + 分级栅格保存为两个图层到图层管理器 */
  const saveFactorLayer = (f: PlantFactor) => {
    const raw = rawFactors[f.id];
    const cls = classFactors[f.id];
    if (!raw && !cls) {
      setMsg(`因子 ${f.id}（${f.name}）尚未生成`);
      return;
    }
    const sid = Math.random().toString(36).slice(2, 6);
    const addOne = (grid: RasterGrid, suffix: string, preset: keyof typeof PRESETS | null, key: 'cont' | 'cls') => {
      const url = renderGridToImage(grid, preset ? { stops: PRESETS[preset] } : { noDataColor: '#eee' });
      if (!url) return;
      onAddLayer({
        id: `plant-${f.id}-${key}-${Date.now()}-${sid}`,
        name: `${f.name}${suffix}`,
        type: 'raster',
        visible: true,
        opacity: f.id === 'C5' ? 0.85 : 1,
        features: [],
        rasterUrl: url,
        rasterData: grid,
        bounds: toBounds(grid.bbox),
      });
    };
    if (raw) {
      removeByPrefix(`plant-${f.id}-cont-`);
      addOne(raw, '（连续）', PRESET_BY_FACTOR[f.id] ?? 'viridis', 'cont');
    }
    if (cls) {
      removeByPrefix(`plant-${f.id}-cls-`);
      addOne(cls, '（分级1/2/3）', null, 'cls'); // 分级用默认满彩渲染
    }
    setMsg(`已保存「${f.name}」${raw ? '连续 + 分级' : '分级'} 图层到图层管理器。`);
  };

  /** 保存全部已生成因子（连续版）到图层管理器 */
  const saveAllFactors = () => {
    const ready = template.factors.filter((f) => rawFactors[f.id]);
    if (!ready.length) {
      setMsg('请先生成因子');
      return;
    }
    for (const f of ready) {
      const raw = rawFactors[f.id]!;
      removeByPrefix(`plant-${f.id}-cont-`);
      const url = renderGridToImage(raw, { stops: PRESETS[PRESET_BY_FACTOR[f.id] ?? 'viridis'] });
      if (url) {
        onAddLayer({
          id: `plant-${f.id}-cont-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `${f.name}`,
          type: 'raster',
          visible: true,
          opacity: 1,
          features: [],
          rasterUrl: url,
          rasterData: raw,
          bounds: toBounds(raw.bbox),
        });
      }
    }
    setMsg(`已把 ${ready.length} 个因子栅格（海拔/坡度/坡向/气候）保存到图层管理器。`);
  };

  /* ---------------- ② 综合区划 ---------------- */
  const runZoning = () => {
    const startedAt = performance.now();
    setMsg('');
    const participating = template.factors.filter((f) => classFactors[f.id]);
    if (participating.length < 2) {
      const reason = `当前只有 ${participating.length} 个可用因子，加权叠加至少需要 2 个。`;
      setMsg('请先在“② 因子与分级”生成可用的因子栅格（至少两项）');
      pushFailure(
        'plant-zoning',
        '适宜性区划无法执行',
        reason,
        [
          '回到「② 因子与分级」点击「生成因子」',
          '按要求加载 DEM，必要时补充土壤类型/质地图层',
          '确认至少 2 个因子显示「已分级」',
        ],
        undefined,
        { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
      );
      return;
    }
    setBusy(true);
    try {
      // 参与因子权重归一化（土壤因子未参与时权重整体缩放，总和仍为 1）
      const rawW = participating.map((f) => weights[f.id] ?? 0);
      const norm = normalizeWeights(rawW);
      const grids = participating.map((f) => classFactors[f.id] as RasterGrid);
      const Y0 = runOverlay(grids, norm);
      const beforeValid = buildStats(Y0).validCount;

      // 土地利用掩膜：保留可种植地类（1），剔除水体/湿地/人造地表等（0）
      const useMask = !!landuseLayer?.rasterData;
      let Y = Y0;
      if (useMask) {
        const maskGrid = buildLanduseMask(landuseLayer, Y0);
        if (maskGrid) {
          Y = runMask(Y0, maskGrid, { min: 1, max: 1, name: `${template.cropName}·综合得分Y（掩膜后）` });
        }
      }

      // Jenks 三分类（论文未给 Y 阈值，默认自然断点；大数据内部已抽样，不会卡死）
      const vals = collectValidValues(Y);
      if (!vals.length) {
        const reason = beforeValid === 0
          ? '没有像元具备全部参与因子的有效评分；请检查土壤未列类别、图层覆盖和 DEM 范围。'
          : '土地利用掩膜后没有剩余有效像元。';
        setMsg(beforeValid === 0
          ? '综合评分没有有效像元：请检查所选土壤类别是否属于论文表3，以及图层与 DEM 是否重叠。'
          : '掩膜后没有剩余有效像元，请检查土地利用图层与掩膜类别设置。');
        pushFailure(
          'plant-zoning',
          '适宜性区划失败',
          reason,
          beforeValid === 0
            ? [
                '查看 C8/C9 依据表，确认土壤图层类别名称属于论文表3',
                '检查土壤图层与 DEM 的坐标、范围是否重叠',
                '暂时将土壤因子设为「不使用」，先用气候与地形因子验证区划链路',
              ]
            : [
                '检查「土地利用掩膜」是否选反了保留类别',
                '把掩膜改为「不使用」后重试，确认区划本身可运行',
                '确认掩膜图层与 DEM 网格范围有重叠',
              ],
          `掩膜前有效像元 ${beforeValid.toLocaleString()}，掩膜后 0。`,
          { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
        );
        return;
      }
      const breaks = jenksBreaks(vals, 3); // score 低→高 = 不适宜/适宜/最适宜
      const zone = reclassify(Y, breaks, { elseValue: 1 });

      setOverlay(Y);
      setZoning(zone);

      // 统计：掩膜前/后有效像元 + 各级像元数与占比
      const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
      for (let i = 0; i < zone.data.length; i++) {
        const v = zone.data[i] as number;
        if (v === 1 || v === 2 || v === 3) counts[v]++;
      }
      const afterValid = vals.length;
      const zoneStats = [3, 2, 1].map((level) => ({
        level,
        count: counts[level] ?? 0,
        ratio: afterValid > 0 ? ((counts[level] ?? 0) / afterValid) * 100 : 0,
      }));
      setZoningStats({
        masked: useMask,
        total: Y0.data.length,
        beforeValid,
        afterValid,
        zones: zoneStats,
      });
      // 同步「导出到平板」用的区划快照（仅内存，不落盘）
      setLatestZoning({
        ranAt: Date.now(),
        masked: useMask,
        maskLayer: landuseLayer?.name ?? null,
        totalPixels: Y0.data.length,
        beforeValid,
        afterValid,
        breaks: breaks.map((r) => ({
          min: Number.isFinite(r.min) ? Math.round(r.min * 1000) / 1000 : 0,
          max: Number.isFinite(r.max) ? Math.round(r.max * 1000) / 1000 : 0,
          score: r.score,
        })),
        factors: participating.map((f, i) => ({
          id: f.id,
          name: f.name,
          weight: Math.round((norm[i] ?? 0) * 10000) / 10000,
        })),
        zones: zoneStats.map((z) => ({ ...z, label: ZONE_LABELS[z.level] ?? '' })),
      });

      const stY = buildStats(Y);
      setMsg(
        `综合得分 Y ∈ [${fmt(stY.min)} ~ ${fmt(stY.max)}]（${afterValid} 个有效像元` +
          `${useMask ? `，掩膜前 ${beforeValid} 个` : ''}），已按 Jenks 三分类区划。参与指标：${participating
            .map((f) => f.name)
            .join('、')}（权重已归一化）`
      );

      if (useMask) {
        emitPlantFeature(
          'mask',
          {
            tool: 'landuse-mask',
            maskLayer: landuseLayer?.name,
            validBefore: beforeValid,
            validAfter: afterValid,
            excludedClasses: MASK_EXCLUDED_CLASSES,
          },
          'plant_analysis_panel'
        );
      }
      emitPlantFeature(
        'zoning',
        {
          tool: 'plant-zoning',
          zoneCount: 3,
          validCount: afterValid,
          factorCount: participating.length,
          masked: useMask,
        },
        'plant_analysis_panel'
      );

      const excluded = beforeValid - afterValid;
      const excludedRatio = useMask && beforeValid > 0 ? (excluded / beforeValid) * 100 : 0;
      const zoneText = zoneStats
        .map((z) => `${ZONE_LABELS[z.level] ?? z.level} ${z.ratio.toFixed(1)}%`)
        .join(' · ');
      const warnings: string[] = [];
      if (useMask && excludedRatio > 60) {
        warnings.push(`掩膜剔除 ${excludedRatio.toFixed(1)}%，剩余区域可能只代表局部，结论不能外推。`);
      }
      if (participating.length < template.factors.length) {
        warnings.push(`仅 ${participating.length} / ${template.factors.length} 个因子参与，缺失因子会影响结论。`);
      }
      pushCard(
        {
          tool: 'plant-zoning',
          title: `适宜性加权叠加与区划（${template.cropName}）`,
          method: `对 ${participating.length} 个分级因子按${
            useMask ? '土地利用掩膜后' : ''
          }权重归一化加权求和，再用 Jenks 三分类划成不适宜 / 适宜 / 最适宜。`,
          params: [
            { label: 'DEM 图层', value: activeDem?.name ?? 'DEM' },
            { label: '地区模型', value: region.name },
            { label: '参与因子', value: participating.map((f) => f.id).join(' / ') },
            { label: '土地利用掩膜', value: useMask ? landuseLayer?.name ?? '已启用' : '未启用' },
            { label: '权重来源', value: '论文内置 AHP（归一化）' },
            { label: '分级方法', value: 'Jenks 自然断点（3 类）' },
          ],
          metrics: [
            { label: '参与因子', value: `${participating.length} 个` },
            { label: '权重来源', value: '内置 AHP（归一化）' },
            { label: '分级方法', value: 'Jenks · 3 类' },
            { label: '各类面积占比', value: zoneText },
            {
              label: '土地利用掩膜剔除',
              value: useMask ? `${excludedRatio.toFixed(1)}%` : '未启用',
              hint: useMask ? `剔除 ${excluded.toLocaleString()} 个像元` : undefined,
              tone: useMask && excludedRatio > 60 ? 'warn' : 'normal',
            },
            { label: '有效像元', value: afterValid.toLocaleString() },
            { label: '综合得分值域', value: `${fmt(stY.min)} ~ ${fmt(stY.max)}` },
          ],
          read: [
            '权重是文献/主观假设，结果对权重极敏感，需要做敏感性说明。',
            '分级边界是统计断点，不是生态阈值，不能当硬性红线。',
            '面积占比以掩膜后的有效像元为分母。',
          ],
          warnings,
          next: ['导出综合得分 Y 与三级区划图层', '叠加现状植被校验', '分区统计', '布局制图导出'],
        },
        { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
      );
    } catch (e) {
      const reason = '区划计算失败：' + (e as Error).message;
      setMsg(reason);
      pushFailure(
        'plant-zoning',
        '适宜性区划失败',
        reason,
        ['检查参与因子是否都为同网格栅格', '把权重改为正数', '关闭土地利用掩膜后重试以定位问题'],
        undefined,
        { layerName: activeDem?.name ?? 'DEM', durationMs: performance.now() - startedAt }
      );
    } finally {
      setBusy(false);
    }
  };

  /** 将综合得分图 + 三级区划图入库为栅格图层 */
  const exportZoning = () => {
    if (!overlay || !zoning) {
      setMsg('请先执行“③ 综合区划”生成结果');
      return;
    }
    const yUrl = renderGridToImage(overlay, { stops: PRESETS.viridis });
    const zoneUrl = renderGridToImage(zoning, { noDataColor: '#eee', colorFn: zoneColor });
    if (yUrl) {
      removeByPrefix('plant-y-');
      onAddLayer({
        id: `plant-y-${Date.now()}`,
        name: `${template.cropName}·综合得分Y`,
        type: 'raster',
        visible: true,
        opacity: 0.85,
        features: [],
        rasterUrl: yUrl,
        rasterData: overlay,
        bounds: toBounds(overlay.bbox),
      });
    }
    if (zoneUrl) {
      removeByPrefix('plant-zone-');
      onAddLayer({
        id: `plant-zone-${Date.now()}`,
        name: `${template.cropName}·三级区划`,
        type: 'raster',
        visible: true,
        opacity: 0.9,
        features: [],
        rasterUrl: zoneUrl,
        rasterData: zoning,
        bounds: toBounds(zoning.bbox),
        // 三级区划为类别栅格：附带码表，属性表可查看各级像元数/面积
        rasterKind: 'categorical',
        categories: [
          { code: 1, name: '不适宜', color: ZONE_COLORS[1]! },
          { code: 2, name: '适宜', color: ZONE_COLORS[2]! },
          { code: 3, name: '最适宜', color: ZONE_COLORS[3]! },
        ],
        rasterRenderOptions: {
          kind: 'categorical',
          classColors: { 1: ZONE_COLORS[1]!, 2: ZONE_COLORS[2]!, 3: ZONE_COLORS[3]! },
        },
      });
    }
    onSelectLayer?.(null);
    setMsg(
      `已将「综合得分Y」与「三级区划」${zoningStats?.masked ? '（掩膜后）' : ''}加入地图图层，` +
        '可继续在栅格分析面板点查/直方图。'
    );
    emitPlantFeature(
      'export',
      {
        tool: 'plant-zoning-export',
        zoneCount: 3,
        validCount: zoningStats?.afterValid ?? buildStats(zoning).validCount,
        masked: !!zoningStats?.masked,
        landed: true,
      },
      'plant_analysis_panel'
    );
  };

  const updateWeight = (id: string, v: string) => {
    const n = Number(v);
    setWeights((p) => ({ ...p, [id]: Number.isFinite(n) ? n : 0 }));
  };

  const readyCount = template.factors.filter((f) => classFactors[f.id]).length;

  /** 打开评价指标依据表（情景任务据此完成「评价规则」门禁） */
  const openRules = () => {
    setRulesOpen(true);
    diagnosisBus.emit({
      projectId: 'project-1',
      action: 'CASE_RULES_VIEW',
      target: 'plant_analysis_panel',
      parameters: { totalFactors: template.factors.length },
      metadata: { source: 'user' },
    });
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto rounded-lg bg-surface p-4 text-sm text-on-surface" data-case-guide="plant-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold flex items-center gap-1.5">
          <ThemedIcon name="leaf" emoji="🌿" size={15} />
          植物生态分析 · {template.cropName}
        </h3>
        <button
          className="rounded border border-outline-variant px-2 py-1 text-xs text-primary hover:bg-surface-container"
          onClick={openRules}
          data-case-guide="plant-rules"
        >
          <ThemedIcon name="list" emoji="📋" size={12} className="inline-block align-[-1px] mr-1" />
          评价指标依据表
        </button>
      </div>

      {/* ① 数据与模型 */}
      <section className="rounded-md border border-outline-variant p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-medium">① 数据与模型</span>
          <span className="text-[11px] text-on-surface-variant">回归系数/阈值/权重论文内置，无需手动填</span>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <label className="w-16 shrink-0 text-on-surface-variant">DEM 图层</label>
            <select
              className="flex-1 rounded border border-outline-variant px-2 py-1"
              value={demId}
              data-case-guide="plant-dem-select"
              onChange={(e) => setDemId(e.target.value)}
            >
              <option value="">请选择 DEM（作为地形与气候输入）</option>
              {demLayers.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
          {activeDemData && (
            <p className="text-xs text-on-surface-variant">
              DEM {activeDem?.name} · {activeDemData.width}×{activeDemData.height} 像元（分析时自动缩放到 ≤{MAX_GRID}，避免百万像元卡死）
            </p>
          )}

          {/* 土壤分类因子 + 土地利用掩膜图层 */}
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-on-surface-variant">土壤类型图层</label>
            <select
              className="flex-1 rounded border border-outline-variant px-2 py-1"
              value={selectValue(soilTypeId, soilTypeCandidates)}
              onChange={(e) => setSoilTypeId(e.target.value)}
            >
              <option value="">自动（{autoName(soilTypeCandidates, SOIL_TYPE_RE, '未匹配，C8 不参与')}）</option>
              <option value={NONE}>不使用（C8 不参与）</option>
              {soilTypeCandidates.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}{SOIL_TYPE_RE.test(l.name) ? '' : '（类别栅格）'}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-on-surface-variant">土壤质地图层</label>
            <select
              className="flex-1 rounded border border-outline-variant px-2 py-1"
              value={selectValue(soilTextureId, soilTextureCandidates)}
              onChange={(e) => setSoilTextureId(e.target.value)}
            >
              <option value="">自动（{autoName(soilTextureCandidates, SOIL_TEXTURE_RE, '未匹配，C9 不参与')}）</option>
              <option value={NONE}>不使用（C9 不参与）</option>
              {soilTextureCandidates.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}{SOIL_TEXTURE_RE.test(l.name) ? '' : '（类别栅格）'}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-on-surface-variant">土地利用掩膜</label>
            <select
              className="flex-1 rounded border border-outline-variant px-2 py-1"
              value={selectValue(maskId, landuseCandidates)}
              data-case-guide="plant-mask-select"
              onChange={(e) => setMaskId(e.target.value)}
            >
              <option value="">自动（{autoName(landuseCandidates, LANDUSE_RE, '未匹配，不掩膜')}）</option>
              <option value={NONE}>不使用（不掩膜）</option>
              {landuseCandidates.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}{LANDUSE_RE.test(l.name) ? '' : '（类别栅格）'}
                </option>
              ))}
            </select>
          </div>
          <p className="text-[11px] text-on-surface-variant">
            土壤因子仅映射论文表3列出的类别；未列类别不评分（NoData），不等同于“不适宜”。土地利用掩膜保留 耕地/林地/草地/灌木地/裸地，剔除 水体/湿地/人造地表/未覆盖。
          </p>

          <div className="flex items-center gap-2">
            <label className="w-16 shrink-0 text-on-surface-variant">地区模型</label>
            <select
              className="flex-1 rounded border border-outline-variant px-2 py-1"
              value={regionId}
              onChange={(e) => setRegionId(e.target.value)}
            >
              {BUILTIN_REGIONS.map((r) => (
                <option key={r.id} value={r.id}>{r.name}{r.builtIn ? '（内置回归系数）' : ''}</option>
              ))}
            </select>
          </div>
          {region.notes && <p className="text-xs text-on-surface-variant">{region.notes}</p>}

          {/* 气候回归系数（内置只读展示） */}
          <div className="rounded bg-surface-container p-2 text-xs text-on-surface-variant">
            <div className="mb-1 font-medium text-on-surface-variant">内置浙江气候回归式（表2）</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              {template.factors
                .filter((f) => f.source === 'climate-regression')
                .map((f) => {
                  const reg = region.regressions[CLIMATE_KEY[f.id]];
                  if (!reg) return null;
                  return (
                    <span key={f.id} className="truncate" title={region.notes}>
                      {f.name}：{reg.constant.toFixed(2)}
                      {reg.phi !== 0 ? `${reg.phi! >= 0 ? '+' : ''}${reg.phi.toFixed(3)}φ` : ''}
                      {reg.lambda !== 0 ? `${reg.lambda! >= 0 ? '+' : ''}${reg.lambda.toFixed(3)}λ` : ''}
                      {reg.h !== 0 ? `${reg.h! >= 0 ? '+' : ''}${reg.h.toPrecision(3)}h` : ''}
                      {reg.h2 ? `${reg.h2 >= 0 ? '+' : ''}${reg.h2.toExponential(1)}h²` : ''}
                    </span>
                  );
                })}
            </div>
          </div>

          {/* AHP 权重（内置可编辑 + 恢复默认） */}
          <div className="rounded bg-surface-container p-2 text-xs text-on-surface-variant">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-on-surface-variant">AHP 权重（论文内置，和约 {fmt(weightTotal)}）</span>
              <button className="text-primary hover:underline" onClick={restoreWeights}>
                恢复论文默认
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {template.factors.map((f) => (
                <label key={f.id} className="flex items-center gap-1" title={`${f.name}（${f.group === 'soil' ? '论文表3分类映射' : '论文表3阈值'}）`}>
                  <span className="w-8 shrink-0">{f.id}</span>
                  <input
                    type="number"
                    step="0.0001"
                    className="w-full min-w-0 rounded border border-outline-variant px-1 py-0.5"
                    value={weights[f.id] ?? 0}
                    onChange={(e) => updateWeight(f.id, e.target.value)}
                  />
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-on-surface-variant">
              一致性参考 CR≈0.0024（论文）。C8/C9 在①选择土壤图层后参与区划；未选择时不参与。
            </p>
          </div>
        </div>
      </section>

      {/* ② 因子与分级 */}
      <section className="rounded-md border border-outline-variant p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-medium">② 因子与分级（已就绪 {readyCount}/{template.factors.length}）</span>
          <button
            className="rounded bg-primary px-3 py-1 text-primary-foreground disabled:opacity-50"
            disabled={busy || !activeDemData}
            onClick={generateFactors}
            data-case-guide="plant-generate"
          >
            {busy ? '生成中…' : '生成因子'}
          </button>
        </div>
        <div className="flex flex-col gap-1 text-xs">
          {template.factors.map((f) => {
            const done = !!classFactors[f.id];
            return (
              <div key={f.id} className="flex items-center justify-between rounded bg-surface-container px-2 py-1">
                <span className="flex items-center gap-1">
                  <span className="font-medium">{f.id}</span>{f.name}
                  <span className="text-on-surface-variant">({w(f.source)})</span>
                </span>
                <span className="flex items-center gap-2">
                  {f.pendingData ? (
                    <span className="text-warning">待上传土壤数据</span>
                  ) : done ? (
                    <span className="text-success">已分级</span>
                  ) : (
                    <span className="text-on-surface-variant">未生成</span>
                  )}
                  {!f.pendingData && done && (
                    <button
                      className="rounded border border-primary px-1.5 py-0.5 text-primary"
                      onClick={() => saveFactorLayer(f)}
                    >
                      保存为图层
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        <button
          className="mt-2 w-full rounded border border-primary px-3 py-1 text-sm text-primary disabled:opacity-50"
          disabled={readyCount === 0}
          onClick={saveAllFactors}
        >
          保存全部因子（海拔/坡度/坡向/气候）到图层管理器
        </button>
        <p className="mt-1 text-[11px] text-on-surface-variant">
          点击单个“保存为图层”可生成并保存海拔、坡度、坡向、气候等文件到图层管理器，便于后续分析调用。
        </p>
        <AnalysisCardSlot
          slot={slots['plant-factors']}
          onOpenGuide={onOpenGuide}
          onUpdateSlot={updateSlot}
        />
      </section>

      {/* ③ 综合区划 */}
      <section className="rounded-md border border-outline-variant p-3">
        <div className="mb-2 font-medium">③ 综合区划（Jenks 三分类）</div>
        <div className="flex flex-col gap-2">
          <button
            className="rounded bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50"
            disabled={busy || readyCount < 2}
            onClick={runZoning}
            data-case-guide="plant-run-zoning"
          >
            {busy ? '计算中…' : '运行 加权叠加 + 区划'}
          </button>
          {(overlay || zoning) && (
            <button
              className="rounded border border-primary px-3 py-1.5 text-primary"
              onClick={exportZoning}
              data-case-guide="plant-export-zoning"
            >
              将「综合得分Y」+「三级区划」加入地图
            </button>
          )}
          {zoning && (
            <div className="flex items-center gap-2 text-xs">
              <span>{zoneLegend('最适宜', '#14532d')}</span>
              <span>{zoneLegend('适宜', '#b7791f')}</span>
              <span>{zoneLegend('不适宜', '#b4463f')}</span>
            </div>
          )}

          {/* 掩膜/区划统计卡 */}
          {zoningStats && (
            <div className="rounded bg-surface-container p-2 text-xs text-on-surface-variant">
              <div className="mb-1 font-medium text-on-surface">区划结果统计</div>
              <div className="flex flex-col gap-0.5">
                <span>总像元：{zoningStats.total.toLocaleString()}</span>
                <span>掩膜前有效像元：{zoningStats.beforeValid.toLocaleString()}</span>
                <span>掩膜后有效像元：{zoningStats.afterValid.toLocaleString()}</span>
                <span className="text-on-surface-variant">
                  {zoningStats.masked
                    ? `掩膜剔除 ${(zoningStats.beforeValid - zoningStats.afterValid).toLocaleString()} 个像元（${pct(
                        zoningStats.beforeValid > 0
                          ? ((zoningStats.beforeValid - zoningStats.afterValid) / zoningStats.beforeValid) * 100
                          : 0
                      )}）`
                    : '未启用土地利用掩膜，掩膜前后一致'}
                </span>
              </div>
              <div className="mt-1 flex flex-col gap-0.5">
                {zoningStats.zones.map((z) => (
                  <span key={z.level} className="flex items-center justify-between">
                    <span>{zoneLegend(ZONE_LABELS[z.level] ?? '', ZONE_COLORS[z.level] ?? '#ccc')}</span>
                    <span>
                      {z.count.toLocaleString()} 个 · {z.ratio.toFixed(1)}%
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
          <AnalysisCardSlot
            slot={slots['plant-zoning']}
            onOpenGuide={onOpenGuide}
            onUpdateSlot={updateSlot}
          />
        </div>
      </section>

      {msg && <p className="text-xs text-on-surface-variant">{msg}</p>}

      {rulesOpen && (
        <PlantRulesModal
          factors={template.factors}
          weights={weights}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </div>
  );
};

/* ---------------- 工具函数 ---------------- */

/** 区划 3 色（1 不适宜红 / 2 适宜黄 / 3 最适宜绿） */
function zoneColor(v: number): string | null {
  if (v === 3) return '#14532d';
  if (v === 2) return '#b7791f';
  if (v === 1) return '#b4463f';
  return null;
}

function zoneLegend(label: string, color: string) {
  return (
    <span className="flex items-center gap-1">
      <span className="inline-block h-3 w-3 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}

const w = (s: string): string => {
  const map: Record<string, string> = {
    'climate-regression': '回归',
    'dem-elevation': '海拔',
    'dem-slope': '坡度',
    'dem-aspect': '坡向',
    'soil-vector': '土壤',
  };
  return map[s] ?? s;
};

const fmt = (v: number): string => {
  if (Number.isNaN(v)) return '—';
  return Number(v.toFixed(4)).toString();
};

const pct = (v: number): string => `${v.toFixed(1)}%`;