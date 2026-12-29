import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { AppConfig } from './config.ts';

/**
 * Source:
 * - https://opencode.ai/docs/console/go.md (base URL https://opencode.ai/inference/go, required x-opencode-session and custom User-Agent)
 * - https://opencode.ai/docs/console/harnesses.md (OpenAI Responses path /openai/v1/responses)
 * - https://opencode.ai/inference/go/v1/models (muse-ember-1.1 recommended_api: "responses", aisdk: "@ai-sdk/openai")
 */
export const AI_API_FORMAT = 'openai-responses' as const;
export const AI_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';
export const AI_USER_AGENT = 'movify/0.1';

export type ModelFactory = (sessionId: string) => LanguageModel;

export function createModel(config: AppConfig, sessionId: string): LanguageModel {
  if (!config.openCodeApiKey) {
    throw new Error('AI is not configured: OPENCODE_API_KEY is missing.');
  }
  if (config.aiModel.toLowerCase().includes('-fast')) {
    throw new Error('Fast model variants ("-fast") are disallowed.');
  }

  const provider = createOpenAI({
    name: 'opencode-go',
    baseURL: AI_BASE_URL,
    apiKey: config.openCodeApiKey,
    headers: {
      'x-opencode-session': sessionId,
      'User-Agent': AI_USER_AGENT,
    },
  });

  return provider.responses(config.aiModel);
}

export function getReasoningProviderOptions(config: AppConfig) {
  return {
    openai: {
      reasoningEffort: config.aiReasoningEffort,
      // The SDK does not know this model reasons and would silently drop the effort.
      forceReasoning: true,
      // OpenCode keeps no responses, so each step must resend its items in full.
      store: false,
    },
  };
}
