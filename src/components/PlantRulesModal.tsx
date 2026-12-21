/**
 * 评价指标依据表（只读弹窗）
 *
 * 把模板里的 9 项指标一次性摊开：编号、名称、单位、权重、数据来源与分级阈值，
 * 让学生能逐项核对「每一项结论凭什么」。打开动作由调用方上报 CASE_RULES_VIEW。
 */
import type { PlantFactor } from '../types/plant';
import type { ReclassRange } from '../types/raster';
import { factorFallbackScore } from '../utils/plantTemplates';

interface Props {
  factors: PlantFactor[];
  weights: Record<string, number>;
  onClose: () => void;
}

/** 指标单位（论文表3） */
const UNITS: Record<string, string> = {
  C1: '°C',
  C2: 'mm',
  C3: 'h',
  C4: 'd',
  C5: 'm',
  C6: '°',
  C7: '°',
  C8: '类别',
  C9: '类别',
};

/** 数据来源说明 */
const SOURCE_TEXT: Record<PlantFactor['source'], string> = {
  'climate-regression': '浙江气候回归模型 + DEM 推算（多年平均）',
  'dem-elevation': 'DEM 高程采样',
  'dem-slope': 'DEM 坡度计算',
  'dem-aspect': 'DEM 坡向计算',
  'soil-vector': '土壤图层按论文表3类别名称映射',
};

const LEVELS = [
  { score: 3 as const, label: '最适宜', className: 'best' },
  { score: 2 as const, label: '适宜', className: 'ok' },
  { score: 1 as const, label: '不适宜', className: 'bad' },
];

const fmtNum = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '∞');

/** 与 reclassify 一致：[min, max)；无穷端点按论文写作 ≥ / <。 */
function formatRange(r: ReclassRange): string {
  if (r.max === Number.POSITIVE_INFINITY) return `≥ ${fmtNum(r.min)}`;
  if (r.min === Number.NEGATIVE_INFINITY) return `< ${fmtNum(r.max)}`;
  return `${fmtNum(r.min)} ~ ${fmtNum(r.max)}`;
}

export interface PlantRuleRow {
  score: 1 | 2 | 3;
  label: string;
  text: string;
}

/** 把分级阈值按 3/2/1 合并；C7 使用论文的坡向文字，不生成“其余=不适宜”。 */
export function getPlantRuleRows(f: PlantFactor): PlantRuleRow[] {
  if (f.source === 'soil-vector') {
    const byScore = new Map<number, string[]>();
    Object.entries(f.classify ?? {}).forEach(([name, score]) => {
      byScore.set(score, [...(byScore.get(score) ?? []), name]);
    });
    return LEVELS.flatMap(({ score, label }) => {
      const names = byScore.get(score);
      return names?.length ? [{ score, label, text: names.join('、') }] : [];
    });
  }

  return LEVELS.flatMap(({ score, label }) => {
    const override = f.gradeText?.[score];
    // 坡向等已有论文原文式名称时，以名称为准，不再补一串角度区间。
    const parts = override
      ? [override]
      : (f.thresholds ?? [])
        .filter((r) => r.score === score)
        .map(formatRange);
    if (factorFallbackScore(f) === score) {
      parts.push(f.fallbackText ?? '其余区间');
    }
    if (override) parts.unshift(override);
    const unique = [...new Set(parts.filter(Boolean))];
    return unique.length ? [{ score, label, text: unique.join(' 或 ') }] : [];
  });
}

export function PlantRulesModal({ factors, weights, onClose }: Props) {
  return (
    <div className="plant-rules-mask" onClick={onClose}>
      <div className="plant-rules-card" onClick={(e) => e.stopPropagation()}>
        <div className="plant-rules-head">
          <div>
            <h3>评价指标依据表</h3>
            <p>9 项指标的分级阈值、单位与数据来源；阈值统一，结果才可比、可复核。</p>
          </div>
          <button className="plant-rules-close" data-case-guide="plant-rules-close" onClick={onClose} title="关闭">×</button>
        </div>

        <div className="plant-rules-body">
          {factors.map((f) => {
            const rows = getPlantRuleRows(f);
            return (
              <div key={f.id} className="plant-rules-item" data-factor-id={f.id}>
                <div className="plant-rules-item-head">
                  <span className="plant-rules-code">{f.id}</span>
                  <span className="plant-rules-name">{f.name}</span>
                  <span className="plant-rules-unit">{UNITS[f.id] ?? ''}</span>
                  <span className="plant-rules-weight">权重 {(weights[f.id] ?? f.weight).toFixed(4)}</span>
                </div>
                <div className="plant-rules-source">来源：{SOURCE_TEXT[f.source]}</div>
                <div className="plant-rules-ranges">
                  {rows.map((r) => {
                    const level = LEVELS.find((l) => l.score === r.score)!;
                    return (
                      <span
                        key={`${r.score}-${r.text}`}
                        className={`plant-rules-range is-${level.className}`}
                        data-score={r.score}
                      >
                        <b>{r.label}</b>
                        {r.text}
                      </span>
                    );
                  })}
                </div>
                {f.source === 'soil-vector' && (
                  <div className="plant-rules-source">
                    计算说明：论文表3未列出的类别不评分（NoData），不等同于“不适宜”；只有表3明确列为不适宜的类别计 1 分。
                  </div>
                )}
                {f.source !== 'soil-vector' && (
                  <div className="plant-rules-source">
                    区间按左闭右开 [最小值, 最大值) 匹配；未命中已列区间时按本表该因子的兜底等级赋值。
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="plant-rules-foot">
          <button className="plant-rules-btn" data-case-guide="plant-rules-close" onClick={onClose}>知道了</button>
        </div>
      </div>
    </div>
  );
}
