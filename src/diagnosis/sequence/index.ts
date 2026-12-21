/** 序列层统一出口 */
export {
  SEQUENCE_CONFIG,
  segmentWindows,
  type BehaviorWindow,
  type SequenceConfig,
} from './windowBuffer';
export {
  THEME_RULES,
  THEME_MIN_SCORE,
  THEME_COMPOSITE_GAP,
  type ThemeRule,
  type ThemeFamily,
  type ThemeTransition,
} from './themeRules';
export { detectTheme, type ThemeResult, type ThemeEvidence } from './themeDetector';
export { SequenceAggregator, type SequenceAggregatorDeps } from './sequenceAggregator';
