// The ONLY place the AI provider, models and timeout are set.
// To change a model without a code change, set the matching secret.

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

export const MODELS = {
  vision: { name: "gemini-3.8-flash", overrideSecret: "AI_VISION_MODEL" },
  rewrite: { name: "gemini-3.8-flash", overrideSecret: "AI_REWRITE_MODEL" },
} as const;

// Must stay below the app's own 60s limit so the user sees our error, not a hang.
export const AI_TIMEOUT_MS = 45_000;

export interface AiConfig {
  url: string;
  model: string;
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
    model: env(MODELS[use].overrideSecret)?.trim() || MODELS[use].name,
    timeoutMs: AI_TIMEOUT_MS,
    apiKey,
  };
}
