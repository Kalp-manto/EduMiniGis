/**
 * 教学站内嵌桥的 React 封装。
 *
 * 用法（App.tsx 里一行）：useTeachingBridge(executeAssistantStep);
 * 执行器用 ref 保存，避免频繁变更依赖导致反复注册监听。
 */
import { useEffect, useRef } from 'react';
import type { AssistantStep, ActionResult } from '../assistant/types';
import { teachingBridge } from './bridge';
import { guideAnchorReporter } from './guideReporter';

export function useTeachingBridge(run: (step: AssistantStep) => Promise<ActionResult>): void {
  const runnerRef = useRef(run);

  useEffect(() => {
    runnerRef.current = run;
  }, [run]);

  useEffect(() => {
    teachingBridge.setRunner((step) => runnerRef.current(step));
    teachingBridge.start();
    // 引导锚点上报：只在宿主发来 guide-start 后才开始，平台 UI 不变
    guideAnchorReporter.install();
    return () => {
      teachingBridge.setRunner(null);
      teachingBridge.stop();
      guideAnchorReporter.uninstall();
    };
  }, []);
}
