// The ONLY place the AI provider, models and timeout are set.
// To change a model without a code change, set the matching secret.

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

// Chosen by live test on Dec 31, 2026 with this project's key: 3.5-flash-lite
// answered every time in 3-5s, while the larger Flash models kept returning
// "overloaded" (503) or timing out.
export const MODELS = {
  vision: { name: "gemini-3.5-flash-lite", overrideSecret: "AI_VISION_MODEL" },
  rewrite: { name: "gemini-3.5-flash-lite", overrideSecret: "AI_REWRITE_MODEL" },
} as const;

// Tried once, only when the main model is overloaded, down or too slow.
export const BACKUP_MODEL = "gemini-3.8-flash";

// Per attempt. Two attempts must stay below the app's own 60s limit, so the
// user sees our error, not a hang.
export const AI_TIMEOUT_MS = 25_000;

export interface AiConfig {
  url: string;
  models: string[];
  timeoutMs: number;
  apiKey: string;
}

/** Returns null when the Gemini key is missing: callers must report "unavailable". */
export function readAiConfig(
  env: (name: string) => string | undefined,
  use: keyof typeof MODELS,
): AiConfig | null {
  const apiKey = env("GEMINI_API_KEY")?.trim();
  if (!apiKey) return null;
  return {
    url: GEMINI_URL,
    models: [env(MODELS[use].overrideSecret)?.trim() || MODELS[use].name, BACKUP_MODEL],
    timeoutMs: AI_TIMEOUT_MS,
    apiKey,
  };
}
