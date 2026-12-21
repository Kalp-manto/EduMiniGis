import { LLMOutput } from '../types/llmOutput';

export function generateFallbackFeedback(input: Record<string, unknown>): LLMOutput {
  const scores = (input.dimensionScores ?? input.aggregatedScores ?? {}) as Record<string, number>;
  const totalScore = Object.values(scores).reduce((sum, s) => sum + (s ?? 0), 0);
  return {
    summary: `你已完成本次任务，共触发 ${totalScore} 分的能力评估。`,
    highlights: [],
    suggestions: ['请查看诊断面板中的详细结果。'],
    overallFeedback: '继续加油！'
  };
}

export function generateEmptyFeedback(): LLMOutput {
  return {
    summary: '',
    highlights: [],
    suggestions: [],
    overallFeedback: ''
  };
}
