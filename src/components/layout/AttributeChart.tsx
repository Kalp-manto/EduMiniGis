/**
 * 布局视图 - 属性图表（饼图 / 柱状图）
 *
 * 约束：布局导出走 html2canvas + print，因此这里只用内联 SVG 与普通 DOM，
 * 不使用 Canvas、backdrop-filter、blend-mode。拖拽/缩放由外层容器负责。
 *
 * 可编辑项：
 * - 图表背景色 / 边框色（'none' 表示无颜色 / 无边框）
 * - 图例横向 / 竖向排列
 * - 柱状图方向（横向 / 纵向）
 * - 图表内数值文字（双击删减、换行），大数值自动转万/亿
 * 数据与配色由 utils/chartData 统一聚合，分类色可与地图分类符号化同源。
 */
import type { ChartDataResult } from '../../utils/chartData';
import { formatCompactNumber } from '../../utils/chartData';
import { EditableText } from './EditableText';

export type ChartKind = 'pie' | 'bar';
export type ChartLegendOrientation = 'horizontal' | 'vertical';
export type ChartBarDirection = 'horizontal' | 'vertical';

export interface AttributeChartProps {
  kind: ChartKind;
  title: string;
  width: number;
  height: number;
  showLegend: boolean;
  data: ChartDataResult;
  emptyHint?: string;
  /** 'none' = 无背景（透明） */
  background?: string;
  /** 'none' = 无边框 */
  borderColor?: string;
  legendOrientation?: ChartLegendOrientation;
  barDirection?: ChartBarDirection;
  /** 用户改写的图表数值文字 */
  textOverrides?: Record<string, string>;
  onTextChange?: (id: string, text: string) => void;
  onTitleChange?: (text: string) => void;
}

function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
  const rad = ((angle - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function pieSlice(cx: number, cy: number, r: number, start: number, end: number): string {
  const [x1, y1] = polar(cx, cy, r, end);
  const [x2, y2] = polar(cx, cy, r, start);
  const large = end - start > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 0 ${x2} ${y2} Z`;
}

export function AttributeChart({
  kind,
  title,
  width,
  height,
  showLegend,
  data,
  emptyHint,
  background = '#ffffff',
  borderColor = '#9aa0a6',
  legendOrientation = 'horizontal',
  barDirection = 'horizontal',
  textOverrides,
  onTextChange,
  onTitleChange,
}: AttributeChartProps) {
  const { groups, series } = data;
  const total = groups.reduce((s, g) => s + g.total, 0);
  const titleH = title ? 22 : 0;
  const multiSeries = series.length > 1;
  const legendRowCount = multiSeries ? series.length : groups.length;
  const legendH = showLegend && legendRowCount > 0
    ? (legendOrientation === 'vertical'
        ? Math.min(130, legendRowCount * 14 + 8)
        : Math.min(80, Math.ceil(legendRowCount / 4) * 14 + 8))
    : 0;
  const bodyH = Math.max(40, height - titleH - legendH - 12);
  const maxValue = Math.max(1, ...groups.flatMap((g) => (multiSeries ? g.values : [g.total])));
  // 单系列时图例列分类（与地图图例同色），多系列时列数值字段
  const legendItems = multiSeries
    ? series.map((s) => ({ color: s.color, label: s.label }))
    : groups.map((g) => ({ color: g.color, label: g.label }));

  const valueText = (id: string, fallback: string) => textOverrides?.[id] ?? fallback;

  const hasBg = !!background && background !== 'none';
  const hasBorder = !!borderColor && borderColor !== 'none';

  return (
    <div
      style={{
        width,
        height,
        background: hasBg ? background : 'transparent',
        border: hasBorder ? `1px solid ${borderColor}` : 'none',
        borderRadius: 3,
        boxShadow: hasBg || hasBorder ? '0 1px 4px rgba(0,0,0,0.18)' : 'none',
        padding: 6,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {title && (
        <EditableText
          id="chart-title"
          text={valueText('chart-title', title)}
          onCommit={(_id, text) => onTitleChange?.(text)}
          style={{
            display: 'block',
            fontSize: 13,
            fontWeight: 700,
            color: '#222',
            height: titleH,
            lineHeight: `${titleH - 4}px`,
            textAlign: 'center',
          }}
        />
      )}

      {groups.length === 0 || total <= 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#888', textAlign: 'center', padding: '0 8px' }}>
          {emptyHint || '所选字段无可用数值'}
        </div>
      ) : kind === 'pie' ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: bodyH }}>
          {(() => {
            const pie = Math.max(40, Math.min(width - 12, bodyH));
            const r = pie / 2 - 2;
            const cx = pie / 2;
            const cy = pie / 2;
            let angle = 0;
            const slices = groups.map((g) => {
              const sweep = (g.total / total) * 360;
              const mid = angle + sweep / 2;
              const [lx, ly] = polar(cx, cy, r * 0.62, mid);
              const item = { g, start: angle, sweep, mid, lx, ly, pct: (g.total / total) * 100 };
              angle += sweep;
              return item;
            });
            return (
              <div style={{ position: 'relative', width: pie, height: pie }}>
                <svg width={pie} height={pie} viewBox={`0 0 ${pie} ${pie}`}>
                  {slices.map((s, i) => {
                    const path = s.sweep >= 359.999 ? null : pieSlice(cx, cy, r, s.start, s.start + s.sweep);
                    return path ? (
                      <path key={i} d={path} fill={s.g.color} stroke="#ffffff" strokeWidth={1.2} />
                    ) : (
                      <circle key={i} cx={cx} cy={cy} r={r} fill={s.g.color} stroke="#ffffff" strokeWidth={1.2} />
                    );
                  })}
                  <circle cx={cx} cy={cy} r={pie * 0.16} fill="#ffffff" />
                </svg>
                {slices.map((s) => (s.pct >= 7 ? (
                  <span
                    key={s.g.key}
                    style={{
                      position: 'absolute',
                      left: s.lx,
                      top: s.ly,
                      transform: 'translate(-50%, -50%)',
                      color: '#fff',
                      fontSize: 10,
                      fontWeight: 700,
                      textShadow: '0 0 2px rgba(0,0,0,0.55)',
                      whiteSpace: 'pre-wrap',
                      textAlign: 'center',
                    }}
                  >
                    <EditableText
                      id={`chart-pie-${s.g.key}`}
                      text={valueText(`chart-pie-${s.g.key}`, `${s.pct.toFixed(0)}%`)}
                      onCommit={onTextChange}
                      style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit', textShadow: 'inherit', textAlign: 'center' }}
                    />
                  </span>
                ) : null))}
                <span
                  style={{
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    transform: 'translate(-50%, -50%)',
                    color: '#333',
                    fontSize: 11,
                    fontWeight: 700,
                    textAlign: 'center',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  <EditableText
                    id="chart-total"
                    text={valueText('chart-total', formatCompactNumber(total))}
                    onCommit={onTextChange}
                    style={{ color: 'inherit', fontSize: 'inherit', fontWeight: 'inherit', textAlign: 'center' }}
                  />
                </span>
              </div>
            );
          })()}
        </div>
      ) : barDirection === 'vertical' ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 4, minHeight: bodyH }}>
          {groups.map((g) => {
            const values = multiSeries ? g.values : [g.total];
            return (
              <div key={g.key} style={{ flex: '1 1 0', minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <EditableText
                  id={`chart-bar-${g.key}`}
                  text={valueText(`chart-bar-${g.key}`, formatCompactNumber(g.total))}
                  onCommit={onTextChange}
                  style={{ fontSize: 9, color: '#444', textAlign: 'center', maxWidth: '100%' }}
                />
                <div style={{ flex: 1, width: '100%', minHeight: 8, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 1 }}>
                  {values.map((v, si) => (
                    <div
                      key={si}
                      title={`${multiSeries ? series[si]!.label + '：' : ''}${formatCompactNumber(v)}`}
                      style={{
                        width: multiSeries ? Math.max(2, Math.floor(22 / Math.max(1, values.length))) : 14,
                        height: `${Math.max(1, (v / maxValue) * 100)}%`,
                        background: multiSeries ? series[si]!.color : g.color,
                        borderRadius: 1,
                        minHeight: 1,
                      }}
                    />
                  ))}
                </div>
                <div style={{ fontSize: 9, color: '#333', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.label}>
                  {g.label}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, minHeight: bodyH }}>
          {groups.map((g) => (
            <div key={g.key} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <div style={{ width: 64, fontSize: 10, color: '#333', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.label}>
                {g.label}
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                {(multiSeries ? g.values : [g.total]).map((v, si) => (
                  <div
                    key={si}
                    title={`${multiSeries ? series[si]!.label + '：' : ''}${formatCompactNumber(v)}`}
                    style={{
                      width: `${Math.max(1, (v / maxValue) * 100)}%`,
                      height: multiSeries ? 5 : 12,
                      background: multiSeries ? series[si]!.color : g.color,
                      borderRadius: 2,
                      minWidth: 1,
                    }}
                  />
                ))}
              </div>
              <EditableText
                id={`chart-bar-${g.key}`}
                text={valueText(`chart-bar-${g.key}`, formatCompactNumber(g.total))}
                onCommit={onTextChange}
                style={{ width: 48, flex: '0 0 auto', fontSize: 10, color: '#444', textAlign: 'right' }}
              />
            </div>
          ))}
        </div>
      )}

      {showLegend && legendRowCount > 0 && (
        <div style={{ height: legendH, overflow: 'hidden', borderTop: '1px solid #eee', paddingTop: 3 }}>
          <div
            style={{
              display: 'flex',
              flexDirection: legendOrientation === 'vertical' ? 'column' : 'row',
              flexWrap: legendOrientation === 'vertical' ? 'nowrap' : 'wrap',
              alignContent: 'flex-start',
              gap: legendOrientation === 'vertical' ? '1px 0' : '2px 8px',
              height: '100%',
              overflow: 'hidden',
            }}
          >
            {legendItems.map((item, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, color: '#333', minWidth: 0, flex: '0 0 auto', height: 13 }}>
                <span style={{ display: 'inline-block', width: 9, height: 9, background: item.color, borderRadius: 1, flexShrink: 0 }} />
                <span style={{ maxWidth: legendOrientation === 'vertical' ? '100%' : 88, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.label}>
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
