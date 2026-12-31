// The ONLY place the AI model, gateway and timeout are set.
// To change model without a code change, set the AI_VISION_MODEL secret.

export const AI_GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
export const DEFAULT_VISION_MODEL = "google/gemini-3.8-flash";

// Must stay below the app's own 60s limit so the user sees our error, not a hang.
export const AI_TIMEOUT_MS = 45_000;

export interface AiConfig {
  url: string;
  model: string;
  timeoutMs: number;
  apiKey: string;
}

/** Returns null when the gateway key is missing: callers must report "unavailable". */
export function readAiConfig(env: (name: string) => string | undefined): AiConfig | null {
  const apiKey = env("LOVABLE_API_KEY")?.trim();
  if (!apiKey) return null;
  return {
    url: AI_GATEWAY_URL,
    model: env("AI_VISION_MODEL")?.trim() || DEFAULT_VISION_MODEL,
    timeoutMs: AI_TIMEOUT_MS,
    apiKey,
  };
}
