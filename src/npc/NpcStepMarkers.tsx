/**
 * 小山的感叹号提问标记
 *
 * - 数据加载 / 操作完成后，在对应位置出现「！」；点击才弹出小山的连环提问；
 * - 解锁顺序由 resolvePendingSteps 决定：afterGoals 达成 + 同系列前序已答对；
 * - 不同任务系列用不同颜色，方便在地图上区分；
 * - 已答对（或当前无前置条件）的步骤不再显示感叹号。
 */
import { useEffect } from 'react';
import L from 'leaflet';
import { caseStudyStore } from '../caseStudy/caseStudyStore';
import { TECH_XIAOSHAN } from './techXiaoshan';
import { resolvePendingSteps } from './npcSteps';
import { npcStore } from './npcStore';
import { NPC_SERIES_META } from './types';
import type { NpcStepScript } from './types';

const STEPS = TECH_XIAOSHAN.steps ?? [];

function stepIcon(step: NpcStepScript): L.DivIcon {
  const color = NPC_SERIES_META[step.series].color;
  return L.divIcon({
    className: 'npc-step-marker-wrap',
    html: `<div class="npc-step-marker" style="background:${color};--step-color:${color}">!</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

interface Props {
  map: L.Map | null;
  /** 是否处于山核桃任务中 */
  active: boolean;
}

export function NpcStepMarkers({ map, active }: Props) {
  useEffect(() => {
    if (!map || !active) return;
    const group = L.layerGroup().addTo(map);
    let renderedKey = '';

    const render = () => {
      const caseSnap = caseStudyStore.getSnapshot();
      const npcSnap = npcStore.getSnapshot();
      const pending = resolvePendingSteps(STEPS, caseSnap.metGoalIds, npcSnap.answeredStepIds);
      const key = pending.map((s) => s.id).join('|');
      if (key === renderedKey) return;
      renderedKey = key;
      group.clearLayers();

      pending.forEach((step) => {
        const position = step.marker?.position ?? TECH_XIAOSHAN.position;
        const marker = L.marker(position, {
          icon: stepIcon(step),
          zIndexOffset: 950,
        });
        marker.on('add', () => {
          marker.getElement()?.setAttribute('data-npc-step-id', step.id);
        });
        marker.addTo(group);
        marker.bindTooltip(`${NPC_SERIES_META[step.series].label} · ${step.marker?.hint ?? '小山有疑问'}`, {
          direction: 'top',
          offset: [0, -14],
          className: 'case-taskpoint-tip',
        });
        marker.on('click', () => {
          npcStore.openStep(step);
          map.flyTo(position, Math.max(map.getZoom(), 12), { duration: 0.6 });
        });
      });
    };

    render();
    const unsubCase = caseStudyStore.subscribe(render);
    const unsubNpc = npcStore.subscribe(render);

    return () => {
      unsubCase();
      unsubNpc();
      map.removeLayer(group);
    };
  }, [map, active]);

  return null;
}
