import { z } from 'zod';

const optionalKey = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : undefined;
  });

const envSchema = z.object({
  OPENCODE_API_KEY: optionalKey,
  TMDB_API_TOKEN: optionalKey,
  MDBLIST_API_KEY: optionalKey,
  TAVILY_API_KEY: optionalKey,
  OMDB_API_KEY: optionalKey,
  AI_MODEL: z
    .string()
    .optional()
    .transform((value) => value?.trim() || 'muse-ember-1.1')
    .refine((model) => !model.toLowerCase().includes('-fast'), {
      message: 'Fast model variants ("-fast") are disallowed',
    }),
  AI_REASONING_EFFORT: z
    .enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    .default('high'),
  PORT: z
    .string()
    .optional()
    .transform((value) => (value?.trim() ? Number(value.trim()) : 8788))
    .refine((port) => Number.isInteger(port) && port >= 1 && port <= 65535, {
      message: 'PORT must be an integer between 1 and 65535',
    }),
});

export type AppConfig = {
  openCodeApiKey: string | undefined;
  tmdbApiToken: string | undefined;
  mdbListApiKey: string | undefined;
  tavilyApiKey: string | undefined;
  omdbApiKey: string | undefined;
  aiModel: string;
  aiReasoningEffort: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  port: number;
};

export type ConfigStatus = {
  ai: boolean;
  tmdb: boolean;
  mdblist: boolean;
  omdb: boolean;
  ratings: boolean;
  web: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse({
    OPENCODE_API_KEY: env.OPENCODE_API_KEY,
    TMDB_API_TOKEN: env.TMDB_API_TOKEN,
    MDBLIST_API_KEY: env.MDBLIST_API_KEY,
    TAVILY_API_KEY: env.TAVILY_API_KEY,
    OMDB_API_KEY: env.OMDB_API_KEY,
    AI_MODEL: env.AI_MODEL,
    AI_REASONING_EFFORT: env.AI_REASONING_EFFORT?.trim() || undefined,
    PORT: env.PORT,
  });

  return {
    openCodeApiKey: parsed.OPENCODE_API_KEY,
    tmdbApiToken: parsed.TMDB_API_TOKEN,
    mdbListApiKey: parsed.MDBLIST_API_KEY,
    tavilyApiKey: parsed.TAVILY_API_KEY,
    omdbApiKey: parsed.OMDB_API_KEY,
    aiModel: parsed.AI_MODEL,
    aiReasoningEffort: parsed.AI_REASONING_EFFORT,
    port: parsed.PORT,
  };
}

export function getConfigStatus(config: AppConfig): ConfigStatus {
  return {
    ai: Boolean(config.openCodeApiKey),
    tmdb: Boolean(config.tmdbApiToken),
    mdblist: Boolean(config.mdbListApiKey),
    omdb: Boolean(config.omdbApiKey),
    ratings: Boolean(config.mdbListApiKey || config.omdbApiKey),
    web: Boolean(config.tavilyApiKey),
  };
}

export function collectSecrets(config: AppConfig): string[] {
  return [
    config.openCodeApiKey,
    config.tmdbApiToken,
    config.mdbListApiKey,
    config.tavilyApiKey,
    config.omdbApiKey,
  ].filter((value): value is string => Boolean(value && value.length >= 6));
}

export function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}
