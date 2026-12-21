/**
 * 「一键导出到平板」桥接 Hook
 *
 * 在 App 根部调用一次即可：负责启动 iframe 握手监听，并把握手状态提供给导出按钮。
 * 独立运行（非 iframe）时 start() 会直接返回，不产生任何监听或定时器。
 */
import { useEffect, useSyncExternalStore } from 'react';
import { tabletBridge } from './bridge';
import type { TabletBridgeState } from './bridge';

export function useTabletBridge(): TabletBridgeState {
  const state = useSyncExternalStore(tabletBridge.subscribe, tabletBridge.getSnapshot, tabletBridge.getSnapshot);

  useEffect(() => {
    tabletBridge.start();
  }, []);

  return state;
}
