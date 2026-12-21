import { LLMOutput } from '../types/llmOutput';
import { generateFallbackFeedback } from './fallbackTemplates';

// 配置管理（仅当前页面内存，刷新即清空，不写入 localStorage / sessionStorage）
interface LLMConfig {
  enabled: boolean;
  apiKey: string;
  model: string;
  baseUrl?: string;
}

// 默认配置
const DEFAULT_CONFIG: LLMConfig = {
  enabled: false,
  apiKey: '',
  model: 'gpt-4-turbo',
  baseUrl: 'https://api.openai.com/v1',
};

let memoryConfig: LLMConfig = { ...DEFAULT_CONFIG };

// 获取配置
export function getLLMConfig(): LLMConfig {
  return { ...memoryConfig };
}

// 保存配置（仅内存）
export function saveLLMConfig(config: Partial<LLMConfig>): void {
  memoryConfig = { ...memoryConfig, ...config };
}

// 简化的转换函数，将现有的诊断结果转换为需要的格式
export function convertToDiagnosisResult(
  diagnosisResults: any[], 
  events: any[]
) {
  // 计算总分
  const totalScore = diagnosisResults.reduce((sum, r) => sum + (r.scoreDelta || 0), 0);
  
  // 转换触发的规则
  const firedRules = diagnosisResults.map((r, index) => ({
    ruleId: r.ruleId || `R${String(index + 1).padStart(3, '0')}`,
    name: r.ruleName || '未知规则',
    dimension: r.tags?.[0] || '综合能力',
    scoreDelta: r.scoreDelta || 0,
    tags: r.tags || [],
    evidenceEvents: [`evt_${index}`]
  }));
  
  // 各维度得分（简化）
  const aggregatedScores: { [key: string]: number } = {};
  diagnosisResults.forEach(r => {
    const dim = r.tags?.[0] || '综合能力';
    aggregatedScores[dim] = (aggregatedScores[dim] || 0) + (r.scoreDelta || 0);
  });
  
  // 推荐建议（基于事件）
  const recommendedActions: string[] = [];
  if (events.length > 0) {
    recommendedActions.push('尝试更多空间分析工具');
    recommendedActions.push('探索不同的数据可视化方式');
  }
  
  return {
    resultId: 'result_' + Date.now(),
    sessionId: 'sess_' + Math.random().toString(36).substr(2, 9),
    timestamp: Date.now(),
    firedRules,
    aggregatedScores,
    totalScore,
    recommendedActions
  };
}

// 真实 LLM 调用函数
async function callLLMApi(config: LLMConfig, diagnosisResult: any): Promise<LLMOutput> {
  try {
    // 构建提示词
    const prompt = buildPrompt(diagnosisResult);
    
    // 调用 API
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: 'system',
            content: '你是一名专业的地理教学辅导助手，擅长用鼓励性、启发性的语言为学生提供学习反馈。你的任务是根据提供的诊断数据，生成一段自然、流畅的评语。你只负责文本组织和语言润色，不进行任何分析、推理或判断。',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 1000,
      }),
    });

    if (!response.ok) {
      throw new Error(`API request failed: ${response.status}`);
    }

    const data = await response.json();
    const content = data.choices[0].message.content;
    
    // 尝试解析 LLM 输出的 JSON
    try {
      return JSON.parse(content);
    } catch {
      // 如果解析失败，尝试提取 JSON
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      throw new Error('Failed to parse LLM output');
    }
  } catch (error) {
    console.error('LLM API call failed:', error);
    throw error;
  }
}

// 构建提示词
function buildPrompt(diagnosisResult: any): string {
  return `以下是本次诊断的事实数据，请基于这些数据生成评语：

1. 触发规则列表：${JSON.stringify(diagnosisResult.firedRules)}
2. 各维度得分：${JSON.stringify(diagnosisResult.aggregatedScores)}
3. 总分：${diagnosisResult.totalScore}
4. 推荐建议：${JSON.stringify(diagnosisResult.recommendedActions)}

请严格按照以下JSON格式输出，不得添加任何额外字段：
{
  "summary": "一句话总结（不超过50字）",
  "highlights": ["亮点1", "亮点2", ...],
  "suggestions": ["建议1", "建议2", ...],
  "overallFeedback": "总体评价（不超过100字）"
}

⚠️ 严格遵守以下规则：
1. 禁止引用事实数据区以外的任何信息。
2. 禁止添加事实数据区中不存在的标签、事件或评价。
3. 禁止修改、省略或曲解事实数据区中的任何内容。
4. "建议"部分只能使用recommendedActions中的内容，不得自行创造建议。`;
}

// 简化的评语生成函数（根据配置选择是否使用真实 LLM）
export async function generateFeedback(
  diagnosisResult: any
): Promise<LLMOutput> {
  const config = getLLMConfig();
  
  // 如果启用了真实 LLM 且有 API key，尝试调用真实 LLM
  if (config.enabled && config.apiKey) {
    try {
      return await callLLMApi(config, diagnosisResult);
    } catch (error) {
      console.warn('Falling back to template:', error);
      // 如果失败，使用降级模板
    }
  }
  
  // 使用模板引擎
  return new Promise((resolve) => {
    setTimeout(() => {
      const feedback = generateFallbackFeedback(diagnosisResult);
      resolve(feedback);
    }, 500);
  });
}
