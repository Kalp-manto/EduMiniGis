/**
 * 浮动经纬度 / 方里网标尺
 *
 * - 水平标尺：紧贴顶部菜单栏下沿（top = topOffset）
 * - 竖直标尺：紧贴左侧「地图管理器」面板右外边框（left = 面板右边界）
 * - 刻度随地图平移 / 缩放动态重算（moveend / zoomend / resize），不是固定间隔
 * - 纯覆盖层，pointer-events: none，不拦截地图交互；不属于布局纸张 DOM，因此不进布局导出
 */
import { useEffect, useState } from 'react';
import L from 'leaflet';
import { buildGrid, formatGridLabel, type GridMode, type GridLabelFormat } from '../../utils/graticule';

export interface MapRulerProps {
  map: L.Map | null;
  /** 是否显示（布局视图 / 关闭开关时隐藏） */
  visible: boolean;
  /** 工具栏高度（水平标尺 top、竖直标尺 top） */
  topOffset: number;
  /** 底部状态栏高度（竖直标尺 bottom 避让） */
  bottomOffset: number;
  /** 网格类型：经纬网 / 方里网 */
  mode: GridMode;
  /** 方里网投影坐标系 */
  crs?: string;
  /** 地理坐标标注格式 */
  labelFormat?: GridLabelFormat;
  /** 读取左侧面板右边界（面板未停靠左侧时返回 0） */
  getLeftPanelRight: () => number;
  /** 读取右侧分析工具面板左边界（未停靠右侧时返回视口宽度），顶部标尺不得覆盖面板 */
  getRightPanelLeft?: () => number;
}

interface RulerData {
  meridian: Array<{ x: number; text: string }>;
  parallel: Array<{ y: number; text: string }>;
}

/** 主刻度之间插入的次刻度数量（等分主刻度间距） */
const MINOR_DIVISIONS = 4;

/** 由主刻度像素位置生成细分刻度：间距过小时跳过，避免刻度过密 */
function minorPositions(positions: number[]): number[] {
  const sorted = [...positions].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    const gap = b - a;
    if (!Number.isFinite(gap) || gap < 24) continue;
    for (let k = 1; k <= MINOR_DIVISIONS; k += 1) {
      out.push(a + (gap * k) / (MINOR_DIVISIONS + 1));
    }
  }
  return out;
}

export default function MapRuler({
  map,
  visible,
  topOffset,
  bottomOffset,
  mode,
  crs,
  labelFormat = 'decimal',
  getLeftPanelRight,
  getRightPanelLeft,
}: MapRulerProps) {
  const [data, setData] = useState<RulerData | null>(null);
  const [panelRight, setPanelRight] = useState(0);
  const [panelLeft, setPanelLeft] = useState(0);
  // 底部状态栏真实高度：两套皮肤不同，竖直标尺底部要与其顶端严密贴合
  const [bottomInset, setBottomInset] = useState(bottomOffset);

  // 两侧面板边界 + 状态栏高度：面板锁定后位置稳定，低频轮询即可（不触发地图重绘）
  useEffect(() => {
    if (!visible) {
      setPanelRight(0);
      setPanelLeft(0);
      return;
    }
    let timer: number | null = null;
    const read = () => {
      const next = Math.max(0, getLeftPanelRight());
      setPanelRight((prev) => (Math.abs(prev - next) > 0.5 ? next : prev));
      const nextLeft = Math.max(
        0,
        Math.min(window.innerWidth, getRightPanelLeft ? getRightPanelLeft() : window.innerWidth)
      );
      setPanelLeft((prev) => (Math.abs(prev - nextLeft) > 0.5 ? nextLeft : prev));
      const bar = document.querySelector('.app-status-bar')?.getBoundingClientRect().height ?? 0;
      const nextBottom = bar > 0 ? bar : bottomOffset;
      setBottomInset((prev) => (Math.abs(prev - nextBottom) > 0.5 ? nextBottom : prev));
      timer = window.setTimeout(read, 300);
    };
    read();
    window.addEventListener('resize', read);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('resize', read);
    };
  }, [visible, getLeftPanelRight, getRightPanelLeft, bottomOffset]);

  // 刻度：随视野变化重算
  useEffect(() => {
    if (!map || !visible) {
      setData(null);
      return;
    }
    const rebuild = () => {
      try {
        const grid = buildGrid(map, { mode, crs, step: 0 });
        setData({
          meridian: grid.meridianLabels.map((m) => ({
            x: m.x,
            text: formatGridLabel(m.value, 'meridian', grid, labelFormat),
          })),
          parallel: grid.parallelLabels.map((p) => ({
            y: p.y,
            text: formatGridLabel(p.value, 'parallel', grid, labelFormat),
          })),
        });
      } catch {
        // 方里网坐标系不覆盖视野：隐藏刻度，不显示错误数值
        setData(null);
      }
    };
    rebuild();
    map.on('moveend zoomend resize', rebuild);
    return () => {
      map.off('moveend zoomend resize', rebuild);
    };
  }, [map, visible, mode, crs, labelFormat]);

  if (!visible) return null;

  const offset = panelRight;
  const showVertical = panelRight > 0;
  // 右侧分析工具面板停靠时，顶部标尺以面板左边界为终点，不覆盖面板
  const rightInset = panelLeft > 0 ? Math.max(0, window.innerWidth - panelLeft) : 0;
  const minorX = minorPositions(data?.meridian.map((m) => m.x) ?? []);
  const minorY = minorPositions(data?.parallel.map((p) => p.y) ?? []);

  return (
    <>
      {/* 水平标尺 */}
      <div
        className="map-ruler map-ruler-h"
        style={{ top: topOffset, left: offset, right: rightInset }}
        aria-hidden="true"
      >
        {minorX.map((x, i) => {
          const px = x - offset;
          if (px < 0) return null;
          return <div key={`mx-minor-${i}`} className="map-ruler-minor map-ruler-minor-x" style={{ left: px }} />;
        })}
        {data?.meridian.map((m) => {
          const x = m.x - offset;
          if (x < 0) return null;
          return (
            <div key={`mx-${m.x}`} className="map-ruler-tick map-ruler-tick-x" style={{ left: x }}>
              <span className="map-ruler-label">{m.text}</span>
            </div>
          );
        })}
      </div>

      {/* 竖直标尺：贴左侧面板右外边框 */}
      {showVertical && (
        <div
          className="map-ruler map-ruler-v"
          style={{ top: topOffset, left: offset, bottom: bottomInset }}
          aria-hidden="true"
        >
          {minorY.map((y, i) => {
            const py = y - topOffset;
            if (py < 0) return null;
            return <div key={`py-minor-${i}`} className="map-ruler-minor map-ruler-minor-y" style={{ top: py }} />;
          })}
          {data?.parallel.map((p) => {
            const y = p.y - topOffset;
            if (y < 0) return null;
            return (
              <div key={`py-${p.y}`} className="map-ruler-tick map-ruler-tick-y" style={{ top: y }}>
                <span className="map-ruler-label map-ruler-label-v">{p.text}</span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
