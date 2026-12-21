/**
 * 情景案例·地图任务点图层
 *
 * 复用"功能点"范式：独立 layerGroup + 自定义 divIcon，不纳入图层管理器。
 * 应用启动（map 就绪）即挂载；图标仅在小缩放（zoom ≤ 阈值）下显示，放大到高缩放
 * 后自动隐藏，避免遮挡视野。点击图标 → 跳转到数据位置。
 */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { CaseDef } from './types';

interface Props {
  map: L.Map | null;
  def: CaseDef;
  onPointClick: (pointId: string, label: string) => void;
}

export function CaseTaskPoints({ map, def, onPointClick }: Props) {
  const groupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!map) return;
    const group = L.layerGroup().addTo(map);
    groupRef.current = group;

    const hideZoomAbove = def.taskPointHideZoomAbove ?? 9;
    const markers: L.Marker[] = [];

    // 依据当前缩放等级控制图标显隐：zoom ≤ 阈值显示，否则隐藏
    const syncVisibility = (zoom: number) => {
      const show = zoom <= hideZoomAbove;
      markers.forEach((m) => m.setOpacity(show ? 1 : 0));
    };

    def.taskPoints.forEach((tp) => {
      const icon = L.divIcon({
        className: 'case-taskpoint-wrap',
        html: `<div class="case-taskpoint-pin" title="${tp.label}">
                 <img src="${def.taskpointImage}" alt="${tp.label}" />
                 <span>${tp.label}</span>
               </div>`,
        iconSize: [46, 54],
        iconAnchor: [23, 50],
        popupAnchor: [0, -46],
      });
      const marker = L.marker(tp.position, { icon }).addTo(group);
      markers.push(marker);
      marker.bindTooltip(tp.detail, { direction: 'top', offset: [0, -48], className: 'case-taskpoint-tip' });
      marker.on('click', () => {
        onPointClick(tp.id, tp.label);
        // 点击任务点 → 视角转跳到数据位置，缩放到案例建议的等级
        map.flyTo(tp.position, def.focusZoom, { duration: 0.8 });
      });
    });

    // 地图缩放变化时同步图标显隐
    const onZoom = () => syncVisibility(map.getZoom());
    map.on('zoomend', onZoom);
    syncVisibility(map.getZoom());

    return () => {
      map.off('zoomend', onZoom);
      map.removeLayer(group);
      groupRef.current = null;
    };
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}