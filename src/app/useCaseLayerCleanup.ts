/**
 * 情景案例示例图层的登记与清理
 *
 * 从 App.tsx 抽出：这段逻辑只做两件事——监听诊断事件把「情景案例入口加载的示例图层」
 * 记下来，以及「再走一遍 / 切换任务」时按这份清单清理。它与 App 的其它状态无关，
 * 抽成独立 hook 后 App 只保留一句调用。
 *
 * 行为约定（与原实现完全一致）：
 * - 只登记来自情景案例示例数据的图层（按 sampleId 白名单 + DATA_IMPORT/DEM_LOAD + target=layer_<id>）；
 * - 清理只删图层，不清诊断埋点历史；
 * - 只有真的删掉了图层才复位视图。
 */
import { useCallback, useEffect, useRef } from 'react';
import { diagnosisBus } from '../utils/diagnosisEventBus';
import type { Layer } from '../types';

/** 覆盖全部任务线用到的示例数据（天目山 / 山核桃 / 建德 / 人口密度 / 乐山 / 咖啡选址） */
const CASE_SAMPLE_IDS: string[] = [
  'dem-hangzhou-tianmu',
  'tianmu-landuse-2020',
  'tianmu-soil-type-sim',
  'tianmu-soil-texture-sim',
  'tianmu-soil-type-real',
  'jiande-dem-30m',
  'jiande-river-main',
  'jiande-study-area',
  'jiande-leak-sites',
  'leshan-dem-30m',
  'leshan-landcover-2020',
  'pop-density-china-prov',
  'pop-density-shanghai-district',
  'wjc-osm-study-area',
  'wjc-osm-parcels',
  'wjc-osm-roads',
  'wjc-osm-metro',
  'wjc-osm-competitors',
  'wjc-osm-demand',
  'wjc-osm-residential',
  'wjc-osm-restricted',
];

/** 中国全貌视图，清理后复位用 */
const DEFAULT_CENTER: [number, number] = [35.1019, 110.7422];
const DEFAULT_ZOOM = 4;

export interface CaseLayerCleanupDeps {
  layers: Layer[];
  removeLayer: (id: string) => void;
  setMapView: (center: [number, number], zoom: number) => void;
}

/** 返回「清理情景案例图层」的函数；返回值为本次清理掉的图层数 */
export function useCaseLayerCleanup({
  layers,
  removeLayer,
  setMapView,
}: CaseLayerCleanupDeps): () => number {
  const caseLayerIdsRef = useRef<string[]>([]);

  useEffect(() => {
    // 仅当通过情景案例入口加载示例数据时才纳入清理清单
    const unsubCase = diagnosisBus.on((ev) => {
      const sampleId = (ev.parameters as { sampleId?: string })?.sampleId;
      if (
        (ev?.action === 'DATA_IMPORT' || ev?.action === 'DEM_LOAD')
        && ev.target?.startsWith('layer_')
        && !!sampleId
        && CASE_SAMPLE_IDS.includes(sampleId)
      ) {
        const id = ev.target.slice('layer_'.length);
        if (id && !caseLayerIdsRef.current.includes(id)) caseLayerIdsRef.current.push(id);
      }
    });
    return unsubCase;
  }, []);

  return useCallback(() => {
    const ids = caseLayerIdsRef.current;
    let removed = 0;
    ids.forEach((id) => {
      if (layers.some((l) => l.id === id)) {
        removeLayer(id);
        removed += 1;
      }
    });
    caseLayerIdsRef.current = [];
    if (removed > 0) {
      // 复位视图到中国全貌，方便重新出发
      setMapView(DEFAULT_CENTER, DEFAULT_ZOOM);
    }
    return removed;
  }, [layers, removeLayer, setMapView]);
}
