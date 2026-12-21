import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { ConceptId } from '../content/types.ts';

/* ==========================================================================
   教材概念交互原理图
   这些组件只演示教材中的概念与规则，不读取真实地理数据，也不执行 GIS 分析。
   ========================================================================== */

const BLUE = '#1f6feb';
const BLUE_DEEP = '#1557b0';
const BLUE_MID = '#58a6ff';
const BLUE_PALE = '#dceafe';
const INK = '#1f2a37';
const MUTED = '#6b7d91';
const GRID = '#dfe8f2';

function Shell({
  index,
  title,
  caption,
  children,
}: {
  index: string;
  title: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <figure className="concept-lab">
      <header className="concept-lab-head">
        <span className="concept-lab-kicker">
          <i aria-hidden="true" />
          交互原理图 {index}
        </span>
        <span className="concept-lab-badge">教学示意 · 非真实分析结果</span>
      </header>
      <div className="concept-lab-body">{children}</div>
      <figcaption>
        <strong>{title}</strong>
        <p>{caption}</p>
      </figcaption>
    </figure>
  );
}

function GridPattern() {
  const xs = Array.from({ length: 9 }, (_, i) => 20 + i * 40);
  const ys = Array.from({ length: 6 }, (_, i) => 15 + i * 40);
  return (
    <g className="concept-grid" aria-hidden="true">
      {xs.map((x) => (
        <line key={`x${x}`} x1={x} y1={15} x2={x} y2={215} stroke={GRID} strokeWidth="1" />
      ))}
      {ys.map((y) => (
        <line key={`y${y}`} x1={20} y1={y} x2={340} y2={y} stroke={GRID} strokeWidth="1" />
      ))}
      <path d="M20 215H340M20 215V15" fill="none" stroke="#9db3c9" strokeWidth="1.2" />
      <text x="330" y="228" fill={MUTED} fontSize="9">X</text>
      <text x="8" y="24" fill={MUTED} fontSize="9">Y</text>
      <rect x="20" y="15" width={320} height={200} fill="none" stroke="#c9d7e6" />
    </g>
  );
}

const RIVER_POINTS = [
  [30, 205],
  [70, 178],
  [92, 158],
  [125, 140],
  [158, 125],
  [174, 92],
  [210, 68],
  [252, 48],
];

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return Math.hypot(px - x, py - y);
}

function rasterCode(x: number, y: number): 0 | 1 | 2 | 3 {
  const lake = ((x - 128) / 34) ** 2 + ((y - 140) / 24) ** 2 <= 1;
  if (lake) return 3;
  if (Math.hypot(x - 264, y - 160) <= 12) return 1;
  for (let i = 0; i < RIVER_POINTS.length - 1; i += 1) {
    const [ax, ay] = RIVER_POINTS[i];
    const [bx, by] = RIVER_POINTS[i + 1];
    if (distanceToSegment(x, y, ax, ay, bx, by) <= 9) return 2;
  }
  return 0;
}

function VectorRasterLab() {
  const [mode, setMode] = useState<'both' | 'vector' | 'raster'>('both');
  const cells = useMemo(
    () =>
      Array.from({ length: 8 }, (_, row) =>
        Array.from({ length: 12 }, (_, col) => {
          const x = 20 + (col + 0.5) * (320 / 12);
          const y = 15 + (row + 0.5) * (200 / 8);
          return rasterCode(x, y);
        }),
      ),
    [],
  );

  const showVector = mode !== 'raster';
  const showRaster = mode !== 'vector';

  return (
    <Shell
      index="01"
      title="同一地理事物，两种定位表达"
      caption="矢量数据用点、线、面及坐标表示事物；栅格数据用规则网格中每个单元的值表示事物。图中编码对应教材图 5.6：1 为居民点，2 为河流，3 为湖泊；网格为重新绘制的简化示意。"
    >
      <div className="concept-toolbar">
        <div className="concept-segmented" role="group" aria-label="选择数据表达对照方式">
          {([
            ['both', '对照'],
            ['vector', '矢量'],
            ['raster', '栅格'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={mode === value ? 'is-active' : ''}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="concept-toolbar-note">切换观察两种数据结构</span>
      </div>

      <div className={`vr-panels${mode === 'both' ? ' is-pair' : ''}`}>
        {showVector && (
          <div className="concept-panel">
            <div className="concept-panel-title">
              <span>VECTOR</span>
              <strong>矢量：点 · 线 · 面</strong>
            </div>
            <svg viewBox="0 0 360 230" role="img" aria-label="矢量表达：居民点为点，河流为线，湖泊为面">
              <GridPattern />
              <path
                d="M30 205C62 184 72 174 92 158S118 145 125 140S151 130 158 125S166 103 174 92S196 76 210 68S240 54 252 48"
                fill="none"
                stroke={BLUE_MID}
                strokeWidth="3"
              />
              <path
                d="M101 133C108 116 132 111 149 122C164 132 161 151 145 158C126 167 102 155 101 133Z"
                fill={BLUE_PALE}
                stroke={BLUE}
                strokeWidth="2"
              />
              {[[101, 133], [149, 122], [145, 158], [102, 155]].map(([x, y], i) => (
                <rect key={i} x={x - 2.5} y={y - 2.5} width="5" height="5" fill="#fff" stroke={BLUE_DEEP} />
              ))}
              <rect x="258" y="154" width="12" height="12" fill={BLUE_DEEP} />
              <rect x="261" y="157" width="6" height="6" fill="#fff" />
              <text x="276" y="164" fontSize="11" fill={INK}>1 居民点</text>
              <text x="205" y="92" fontSize="11" fill={BLUE_DEEP}>2 河流</text>
              <text x="116" y="142" fontSize="11" fill={BLUE_DEEP}>3 湖泊</text>
            </svg>
            <p className="concept-panel-foot">定位数据：点、线、面的坐标</p>
          </div>
        )}

        {showRaster && (
          <div className="concept-panel">
            <div className="concept-panel-title">
              <span>RASTER</span>
              <strong>栅格：规则网格 + 像元值</strong>
            </div>
            <svg viewBox="0 0 360 230" role="img" aria-label="栅格表达：规则网格中的编码 1、2、3 分别表示居民点、河流和湖泊">
              {cells.map((row, r) =>
                row.map((code, c) => {
                  const w = 320 / 12;
                  const h = 200 / 8;
                  const x = 20 + c * w;
                  const y = 15 + r * h;
                  const fill = code === 1 ? BLUE_DEEP : code === 2 ? BLUE_MID : code === 3 ? BLUE_PALE : '#fff';
                  return (
                    <g key={`${r}-${c}`}>
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        fill={fill}
                        stroke={GRID}
                        strokeWidth="0.8"
                      />
                      {code > 0 && (
                        <text
                          x={x + w / 2}
                          y={y + h / 2 + 3.5}
                          textAnchor="middle"
                          fontSize="9"
                          fontFamily="Bahnschrift, sans-serif"
                          fill={code === 1 || code === 2 ? '#fff' : BLUE_DEEP}
                        >
                          {code}
                        </text>
                      )}
                    </g>
                  );
                }),
              )}
              <rect x="20" y="15" width="320" height="200" fill="none" stroke="#9db3c9" />
            </svg>
            <p className="concept-panel-foot">定位数据：事物占据的网格单元</p>
          </div>
        )}
      </div>
      <div className="concept-legend">
        <span><i className="legend-point" />1 居民点</span>
        <span><i className="legend-line" />2 河流</span>
        <span><i className="legend-area" />3 湖泊</span>
        <span className="concept-legend-note">空白网格为其他区域</span>
      </div>
    </Shell>
  );
}

function BufferLab() {
  const [kind, setKind] = useState<'point' | 'line' | 'polygon'>('point');
  const [distance, setDistance] = useState(1000);
  const expansion = 20 + (distance / 500) * 8;
  const kindLabel = kind === 'point' ? '点对象' : kind === 'line' ? '线对象' : '面对象';

  return (
    <Shell
      index="02"
      title="缓冲区：把“邻近”变成可量算的范围"
      caption="点、线、面都可以建立缓冲区。拖动距离滑块，观察对象周围范围的变化。这里只演示距离与范围的关系；真实 GIS 还会处理转折、重叠、融合和地图投影。"
    >
      <div className="concept-toolbar">
        <div className="concept-segmented" role="group" aria-label="选择缓冲对象类型">
          {([
            ['point', '点缓冲区'],
            ['line', '线缓冲区'],
            ['polygon', '面缓冲区'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={kind === value ? 'is-active' : ''}
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="buffer-layout">
        <div className="concept-panel buffer-canvas">
          <svg viewBox="0 0 520 240" role="img" aria-label={`${kindLabel}缓冲区示意，当前设定距离 ${distance} 米`}>
            {Array.from({ length: 12 }, (_, i) => (
              <line key={`v${i}`} x1={40 + i * 40} y1={20} x2={40 + i * 40} y2={220} stroke={GRID} />
            ))}
            {Array.from({ length: 6 }, (_, i) => (
              <line key={`h${i}`} x1={20} y1={20 + i * 40} x2={500} y2={20 + i * 40} stroke={GRID} />
            ))}

            {kind === 'point' && (
              <g className="buffer-shape">
                <circle cx="260" cy="120" r={expansion} fill="rgba(31,111,235,.16)" stroke={BLUE} strokeDasharray="5 4" />
                <circle cx="260" cy="120" r="5" fill={BLUE_DEEP} />
                <path d={`M260 ${120 - expansion}V120`} stroke={BLUE_DEEP} strokeDasharray="3 3" />
                <text x="270" y={120 - expansion / 2} fontSize="11" fill={BLUE_DEEP}>d</text>
              </g>
            )}
            {kind === 'line' && (
              <g className="buffer-shape">
                <path
                  d="M80 174C145 72 210 194 282 112S390 76 442 146"
                  fill="none"
                  stroke="rgba(31,111,235,.18)"
                  strokeWidth={expansion * 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M80 174C145 72 210 194 282 112S390 76 442 146"
                  fill="none"
                  stroke={BLUE_DEEP}
                  strokeWidth="3"
                />
              </g>
            )}
            {kind === 'polygon' && (
              <g className="buffer-shape">
                <polygon
                  points="180,70 300,55 356,130 300,190 190,175 140,125"
                  fill="rgba(31,111,235,.18)"
                  stroke={BLUE}
                  strokeWidth={expansion * 2}
                  strokeLinejoin="round"
                />
                <polygon
                  points="180,70 300,55 356,130 300,190 190,175 140,125"
                  fill={BLUE_PALE}
                  stroke={BLUE_DEEP}
                  strokeWidth="2.5"
                />
              </g>
            )}
            <text x="24" y="232" fontSize="10" fill={MUTED}>范围随设定距离变化 · 无实际比例尺</text>
          </svg>
        </div>

        <div className="buffer-control">
          <label htmlFor="buffer-distance">缓冲距离</label>
          <output htmlFor="buffer-distance">{distance.toLocaleString('zh-CN')} m</output>
          <input
            id="buffer-distance"
            type="range"
            min="500"
            max="2000"
            step="500"
            value={distance}
            onChange={(event) => setDistance(Number(event.target.value))}
          />
          <div className="buffer-range-labels"><span>500</span><span>1,000</span><span>1,500</span><span>2,000 m</span></div>
          <p>当前对象：<strong>{kindLabel}</strong></p>
          <p className="buffer-control-note">距离增大，邻近影响范围扩大。</p>
        </div>
      </div>
    </Shell>
  );
}

const OVERLAY_CELLS = [
  { slope: 1, soil: 1 },
  { slope: 1, soil: 2 },
  { slope: 1, soil: 1 },
  { slope: 2, soil: 3 },
  { slope: 2, soil: 2 },
  { slope: 2, soil: 1 },
  { slope: 3, soil: 1 },
  { slope: 3, soil: 2 },
  { slope: 3, soil: 3 },
];

const CAPABILITY: Record<string, { level: 1 | 2 | 3; label: string }> = {
  '1-1': { level: 1, label: '容易' },
  '1-2': { level: 1, label: '容易' },
  '2-3': { level: 2, label: '一般' },
  '2-2': { level: 3, label: '困难' },
  '2-1': { level: 3, label: '困难' },
  '3-1': { level: 3, label: '困难' },
  '3-2': { level: 3, label: '困难' },
  '3-3': { level: 3, label: '困难' },
};

function OverlayLab() {
  const [selected, setSelected] = useState(0);
  const cell = OVERLAY_CELLS[selected];
  const result = CAPABILITY[`${cell.slope}-${cell.soil}`];

  return (
    <Shell
      index="03"
      title="叠加分析：同一位置的多种属性组合"
      caption="坡度图层与土壤图层重叠后，每个单元同时获得坡度和土壤属性，再按教材列出的车辆通行能力规则分类。示例网格是重新编制的教学数据，不是某一真实地区的分析结果。"
    >
      <div className="overlay-grids">
        <div className="overlay-layer">
          <div className="concept-panel-title"><span>SLOPE</span><strong>坡度图层</strong></div>
          <div className="concept-grid-cells" aria-label="坡度示意网格">
            {OVERLAY_CELLS.map((item, i) => (
              <div key={i} className={`map-cell terrain-level-${item.slope}${selected === i ? ' is-selected' : ''}`}>
                {item.slope}
              </div>
            ))}
          </div>
        </div>
        <span className="overlay-operator" aria-hidden="true">＋</span>
        <div className="overlay-layer">
          <div className="concept-panel-title"><span>SOIL</span><strong>土壤图层</strong></div>
          <div className="concept-grid-cells" aria-label="土壤示意网格">
            {OVERLAY_CELLS.map((item, i) => (
              <div key={i} className={`map-cell soil-level-${item.soil}${selected === i ? ' is-selected' : ''}`}>
                {item.soil}
              </div>
            ))}
          </div>
        </div>
        <span className="overlay-operator" aria-hidden="true">＝</span>
        <div className="overlay-layer">
          <div className="concept-panel-title"><span>RESULT</span><strong>通行能力</strong></div>
          <div className="concept-grid-cells" role="group" aria-label="选择结果单元查看叠加规则">
            {OVERLAY_CELLS.map((item, i) => {
              const value = CAPABILITY[`${item.slope}-${item.soil}`];
              return (
                <button
                  key={i}
                  type="button"
                  className={`map-cell capability-level-${value.level}${selected === i ? ' is-selected' : ''}`}
                  aria-pressed={selected === i}
                  aria-label={`第 ${i + 1} 格，坡度 ${item.slope}，土壤 ${item.soil}，${value.label}`}
                  onClick={() => setSelected(i)}
                >
                  {value.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="overlay-readout" aria-live="polite">
        <span>当前第 {selected + 1} 格</span>
        <strong>
          坡度 {cell.slope} ＋ 土壤 {cell.soil}
          <i aria-hidden="true">→</i>
          {result.label}
        </strong>
        <span>点击右侧结果格逐格核对</span>
      </div>

      <div className="concept-legend overlay-legend">
        <span>坡度：1 平坦 / 2 中等 / 3 陡峻</span>
        <span>土壤：1 岩石 / 2 砂土 / 3 黏土</span>
        <span>结果：1 容易 / 2 一般 / 3 困难</span>
      </div>
    </Shell>
  );
}

const LAYERS = [
  { id: 'boundary', name: '县界', type: '线状', color: BLUE_DEEP },
  { id: 'settlement', name: '县城', type: '面状', color: '#c2410c' },
  { id: 'road', name: '公路', type: '线状', color: '#b7791f' },
  { id: 'water', name: '河湖', type: '面 / 线', color: BLUE_MID },
  { id: 'peak', name: '山峰', type: '点状', color: INK },
  { id: 'label', name: '注记', type: '文字', color: MUTED },
] as const;

type LayerId = (typeof LAYERS)[number]['id'];
const ALL_LAYERS = new Set<LayerId>(LAYERS.map((layer) => layer.id));

function LayersLab() {
  const [visible, setVisible] = useState<Set<LayerId>>(new Set(ALL_LAYERS));

  const toggle = (id: LayerId) => {
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const preset = (ids: LayerId[]) => setVisible(new Set(ids));

  return (
    <Shell
      index="04"
      title="图层开关：同一份数据，不同的地图表达"
      caption="按图层组织后，可以分别控制每一类地理要素的显示、隐藏与叠放。本图依据教材图 5.30—5.32 的图层思想重新绘制，只保留六类要素，不复刻普安县的真实位置与边界。"
    >
      <div className="layers-layout">
        <div className="layer-list">
          <div className="layer-list-head">
            <span>图层目录</span>
            <span>{visible.size} / {LAYERS.length} 可见</span>
          </div>
          {LAYERS.map((layer) => (
            <label key={layer.id} className={`layer-row${visible.has(layer.id) ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={visible.has(layer.id)}
                onChange={() => toggle(layer.id)}
              />
              <span className="layer-checkbox" aria-hidden="true">{visible.has(layer.id) ? '−' : ''}</span>
              <i className={`layer-swatch swatch-${layer.id}`} style={{ '--swatch': layer.color } as CSSProperties} />
              <span className="layer-name">{layer.name}</span>
              <span className="layer-type">{layer.type}</span>
            </label>
          ))}
          <div className="layer-presets">
            <button type="button" onClick={() => preset([...ALL_LAYERS])}>全部图层</button>
            <button type="button" onClick={() => preset(['boundary'])}>仅县界</button>
            <button type="button" onClick={() => preset(['boundary', 'settlement'])}>县界＋县城</button>
          </div>
        </div>

        <div className="concept-panel layers-map">
          <div className="concept-panel-title">
            <span>MAP VIEW</span>
            <strong>图层叠合视图</strong>
          </div>
          <svg viewBox="0 0 560 330" role="img" aria-label="可切换图层的简化地图">
            <rect x="0" y="0" width="560" height="330" fill="#f8fbff" />
            {Array.from({ length: 14 }, (_, i) => (
              <line key={`v${i}`} x1={i * 40} y1="0" x2={i * 40} y2="330" stroke="#e7eef6" />
            ))}
            {Array.from({ length: 9 }, (_, i) => (
              <line key={`h${i}`} x1="0" y1={i * 40} x2="560" y2={i * 40} stroke="#e7eef6" />
            ))}

            {visible.has('water') && (
              <g>
                <path d="M40 250C120 220 150 180 210 170S320 130 370 90S470 50 530 30" fill="none" stroke="#8fc6ff" strokeWidth="10" />
                <path d="M40 250C120 220 150 180 210 170S320 130 370 90S470 50 530 30" fill="none" stroke={BLUE_MID} strokeWidth="2" />
                <path d="M70 70C95 45 140 50 155 80C168 108 135 128 105 118C80 110 58 92 70 70Z" fill="#cfe7ff" stroke={BLUE_MID} strokeWidth="1.5" />
              </g>
            )}

            {visible.has('boundary') && (
              <g fill="none" stroke={BLUE_DEEP} strokeWidth="2" strokeDasharray="8 5">
                <path d="M80 35L265 22L420 70L500 190L430 292L245 306L92 260L35 150Z" />
                <path d="M265 22L250 140L245 306M35 150L160 155L250 140M250 140L380 160L500 190" strokeWidth="1.4" />
              </g>
            )}

            {visible.has('road') && (
              <g fill="none" strokeLinecap="round">
                <path d="M45 205L150 180L250 190L350 155L495 170" stroke="#fff" strokeWidth="8" />
                <path d="M45 205L150 180L250 190L350 155L495 170" stroke="#b7791f" strokeWidth="2.5" />
                <path d="M180 40L205 115L250 190L285 285" stroke="#fff" strokeWidth="6" />
                <path d="M180 40L205 115L250 190L285 285" stroke="#d29922" strokeWidth="2" />
              </g>
            )}

            {visible.has('settlement') && (
              <g fill="#c2410c">
                <path d="M232 177h20v8h7v14h-34v-14h7z" />
                <path d="M382 127h16v7h6v12h-28v-12h6z" />
                <path d="M122 217h15v6h5v11h-25v-11h5z" />
                <path d="M422 222h18v7h6v13h-30v-13h6z" />
              </g>
            )}

            {visible.has('peak') && (
              <g fill={INK}>
                {[[330, 62], [448, 102], [120, 112]].map(([x, y], i) => (
                  <path key={i} d={`M${x} ${y - 8}l8 14h-16z`} />
                ))}
              </g>
            )}

            {visible.has('label') && (
              <g fontSize="11" fontFamily="Noto Sans SC, Microsoft YaHei, sans-serif" fill={INK}>
                <text x="238" y="216">县城</text>
                <text x="388" y="164">县城</text>
                <text x="334" y="50">山峰</text>
                <text x="150" y="174" fill="#8a5a10">公路</text>
                <text x="320" y="118" fill={BLUE_DEEP}>河流</text>
                <text x="88" y="92" fill={BLUE_DEEP}>湖泊</text>
                <text x="86" y="282" fill={BLUE_DEEP}>县界</text>
              </g>
            )}

            <g transform="translate(500 278)">
              <path d="M0-22 6 0 0-4-6 0Z" fill={INK} />
              <text x="0" y="14" textAnchor="middle" fontSize="10" fill={INK}>N</text>
            </g>
            <path d="M42 306h80M42 301v10M122 301v10" stroke={INK} strokeWidth="1.5" />
            <text x="82" y="322" textAnchor="middle" fontSize="9" fill={MUTED}>示意比例尺</text>
          </svg>
        </div>
      </div>
      <p className="layers-status" aria-live="polite">
        当前显示：{LAYERS.filter((layer) => visible.has(layer.id)).map((layer) => layer.name).join('、') || '无图层'}
      </p>
    </Shell>
  );
}

export function ConceptDiagram({ conceptId }: { conceptId: ConceptId }) {
  if (conceptId === 'vector-raster') return <VectorRasterLab />;
  if (conceptId === 'buffer') return <BufferLab />;
  if (conceptId === 'overlay') return <OverlayLab />;
  return <LayersLab />;
}
