export interface LLMOutput {
  summary: string;
  highlights: string[];
  suggestions: string[];
  overallFeedback: string;
}

export interface LLMFeedback {
  summary: string;
  highlights: string[];
  suggestions: string[];
  overallFeedback: string;
}

export interface LLMServiceConfig {
  apiKey?: string;
  model?: string;
  timeout?: number;
  templatePath?: string;
}
