/**
 * 情景 NPC 地图图标 + 对话面板挂载
 *
 * - 仅当山核桃任务处于激活状态时出现（active=true）；
 * - 图标显示未读消息红点；
 * - 订阅 caseStudyStore.currentActId，进入新一幕时自动推送小山的固定台词与提问；
 * - 点击图标打开游戏化立绘对话面板。
 */
import { useEffect, useState } from 'react';
import L from 'leaflet';
import { caseStudyStore } from '../caseStudy/caseStudyStore';
import { HICKORY_CASE } from '../caseStudy/hickoryCase';
import { npcStore } from './npcStore';
import { TECH_XIAOSHAN } from './techXiaoshan';
import { NpcPanel } from './NpcPanel';
import { NpcStepMarkers } from './NpcStepMarkers';

interface Props {
  map: L.Map | null;
  /** 是否处于山核桃任务中 */
  active: boolean;
}

const NPC_DEF = TECH_XIAOSHAN;

function markerIcon(unread: number): L.DivIcon {
  return L.divIcon({
    className: 'farmer-marker-wrap',
    html: `<div class="farmer-marker" title="找小山聊两句">
             <img class="farmer-marker-photo" src="${NPC_DEF.portrait?.idle ?? NPC_DEF.avatar}" alt="小山" />
             <span class="farmer-marker-label">小山</span>
             ${unread > 0 ? `<span class="farmer-marker-badge">${unread > 9 ? '9+' : unread}</span>` : ''}
           </div>`,
    iconSize: [48, 56],
    iconAnchor: [24, 50],
    popupAnchor: [0, -46],
  });
}

export function FarmerNpc({ map, active }: Props) {
  const [actId, setActId] = useState<string | null>(caseStudyStore.getSnapshot().currentActId);
  const [open, setOpen] = useState(npcStore.getSnapshot().open);

  // 地图图标
  useEffect(() => {
    if (!map || !active) return;
    const group = L.layerGroup().addTo(map);
    let marker: L.Marker | null = null;

    const make = (unread: number) => {
      const m = L.marker(NPC_DEF.position, {
        icon: markerIcon(unread),
        zIndexOffset: 900,
      }).addTo(group);
      m.bindTooltip('找小山聊两句', {
        direction: 'top',
        offset: [0, -46],
        className: 'case-taskpoint-tip',
      });
      m.on('click', () => {
        npcStore.setOpen(true);
        map.flyTo(NPC_DEF.position, Math.max(map.getZoom(), 11), { duration: 0.6 });
      });
      return m;
    };

    marker = make(npcStore.getSnapshot().unread);
    let lastUnread = npcStore.getSnapshot().unread;
    const unsub = npcStore.subscribe(() => {
      // 仅在未读数变化时重建图标，避免流式回复期间每个 token 都重设 icon
      const unread = npcStore.getSnapshot().unread;
      if (unread === lastUnread) return;
      lastUnread = unread;
      marker?.setIcon(markerIcon(unread));
    });

    return () => {
      unsub();
      map.removeLayer(group);
      marker = null;
    };
  }, [map, active]);

  // 当前幕同步
  useEffect(() => {
    const sync = () => setActId(caseStudyStore.getSnapshot().currentActId);
    sync();
    return caseStudyStore.subscribe(sync);
  }, []);

  useEffect(() => {
    if (!active || !actId) return;
    const script = NPC_DEF.acts.find((a) => a.actId === actId);
    if (script) npcStore.enterStage(script);
    // 该幕没有问题剧本时（提问全部来自感叹号），仅同步幕 id，避免继续显示上一幕的提问
    else npcStore.setStageOnly(actId);
  }, [active, actId]);

  // 面板开关
  useEffect(() => {
    const sync = () => setOpen(npcStore.getSnapshot().open);
    sync();
    return npcStore.subscribe(sync);
  }, []);

  if (!active) return null;

  const currentAct = HICKORY_CASE.acts.find((a) => a.id === actId) ?? null;
  const goalText = currentAct?.tip ?? '';

  return (
    <>
      <NpcStepMarkers map={map} active={active} />
      {open && (
        <div className="npc-stage">
          <NpcPanel
            def={NPC_DEF}
            actTitle={currentAct?.title}
            goalText={goalText}
            onClose={() => npcStore.setOpen(false)}
          />
        </div>
      )}
    </>
  );
}
