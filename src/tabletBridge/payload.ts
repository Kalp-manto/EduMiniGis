/**
 * 导出负载构建
 *
 * - 评价包：最近一次山核桃情景评分（完整记录）+ 9 因子权重/阈值 + 最近一次区划统计；
 * - 地图包：布局视图 JPEG 压缩图 + 视图元数据 + 图层简表。
 */
import { caseScoreStore } from '../caseStudy/caseScoreStore';
import { GRADE_LABELS, TIER_LABELS } from '../caseStudy/caseScoreTypes';
import type { CaseScoreRecord } from '../caseStudy/caseScoreTypes';
import { requestCaseComment } from '../caseStudy/caseEvaluationService';
import { SHAN_HE_TAO_ZHEJIANG } from '../utils/plantTemplates';
import type { PlantFactor } from '../types/plant';
import { getLatestZoning } from './zoningSnapshot';
import type {
  EvaluationPayload,
  ExportFactorSpec,
  MapPayload,
  ScoreHistoryPoint,
  ZoningSnapshot,
} from './protocol';

/** 历史成绩简表最多条数 */
const HISTORY_LIMIT = 10;

function factorSpecOf(f: PlantFactor): ExportFactorSpec {
  const spec: ExportFactorSpec = { id: f.id, name: f.name, group: f.group, weight: f.weight };
  if (f.thresholds?.length) {
    spec.ranges = f.thresholds.map((r) => ({
      min: r.min,
      // Infinity 无法通过 postMessage 的 JSON 语义展示，统一转为 null 表示开区间
      max: Number.isFinite(r.max) ? r.max : null,
      score: r.score,
    }));
  }
  if (f.classify) spec.classify = f.classify;
  return spec;
}

/** 跨案例取最近一次评分记录（新→旧排序后取首条） */
export function getLatestScoreRecord(): CaseScoreRecord | null {
  const snapshot = caseScoreStore.getSnapshot();
  let best: CaseScoreRecord | null = null;
  for (const list of Object.values(snapshot.recordsByCase)) {
    const first = list[0];
    if (!first) continue;
    if (!best || first.finishedAt > best.finishedAt) best = first;
  }
  return best;
}

/** 构建情景评价导出负载 */
export function buildEvaluationPayload(): EvaluationPayload {
  const record = getLatestScoreRecord();
  const history: ScoreHistoryPoint[] = record
    ? caseScoreStore
        .getRecords(record.caseSlug)
        .slice(0, HISTORY_LIMIT)
        .map((r) => ({
          id: r.id,
          finishedAt: r.finishedAt,
          total: r.total,
          grade: GRADE_LABELS[r.grade],
          tier: TIER_LABELS[r.tier],
        }))
    : [];

  return {
    generatedAt: Date.now(),
    templateId: SHAN_HE_TAO_ZHEJIANG.id,
    cropName: SHAN_HE_TAO_ZHEJIANG.cropName,
    weightsSum: SHAN_HE_TAO_ZHEJIANG.weightSum,
    consistencyRatio: SHAN_HE_TAO_ZHEJIANG.consistencyRatio ?? 0,
    factors: SHAN_HE_TAO_ZHEJIANG.factors.map(factorSpecOf),
    record,
    labels: record ? { grade: GRADE_LABELS[record.grade], tier: TIER_LABELS[record.tier] } : null,
    history,
    zoning: getLatestZoning(),
  };
}

/**
 * 为评分记录补齐 AI 评语（无则请求服务端生成，失败自动回退本地模板），
 * 回写成绩存储并返回最新记录。
 */
export async function ensureAiComment(record: CaseScoreRecord): Promise<CaseScoreRecord> {
  const comment = await requestCaseComment(record);
  caseScoreStore.updateComment(record.id, record.caseSlug, comment);
  return caseScoreStore.find(record.caseSlug, record.id) ?? {
    ...record,
    aiComment: comment,
    aiCommentAt: Date.now(),
  };
}

/** 最近一次区划统计（本会话未运行时为 null） */
export function getZoningForExport(): ZoningSnapshot | null {
  return getLatestZoning();
}

export interface MapExportImage {
  dataUrl: string;
  width: number;
  height: number;
}

export interface MapExportMeta {
  title: string;
  zoom: number | null;
  center: [number, number] | null;
  bounds: [[number, number], [number, number]] | null;
  layers: { id: string; name: string; type: string; visible: boolean }[];
}

/** 构建地图布局导出负载 */
export function buildMapPayload(image: MapExportImage, meta: MapExportMeta): MapPayload {
  return {
    generatedAt: Date.now(),
    title: meta.title || '地图布局',
    image: { ...image, mime: 'image/jpeg' },
    map: { zoom: meta.zoom, center: meta.center, bounds: meta.bounds },
    layers: meta.layers,
  };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 导出文件名时间戳：20261025-1830 */
export function fileStamp(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}
