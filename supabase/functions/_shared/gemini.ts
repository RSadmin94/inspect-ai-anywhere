import type { AiConfig } from "./aiConfig.ts";

export type GeminiAnswer =
  | { ok: true; reply: unknown }
  | { ok: false; status: number; code: string; message?: string };

/** One request to Gemini. Any failure comes back as ok: false, never as a result. */
export async function askGemini(
  ai: AiConfig,
  request: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<GeminiAnswer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ai.timeoutMs);
  try {
    const response = await fetcher(ai.url, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${ai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: ai.model, ...request }),
    });
    if (response.ok) return { ok: true, reply: await response.json() };

    const detail = await response.text().catch(() => "");
    console.error("Gemini request failed with status:", response.status);
    if (response.status === 429) {
      return { ok: false, status: 429, code: "ai_rate_limited", message: "AI usage limit reached. Please try again later." };
    }
    // Gemini reports a bad key as 400 with this text, or as 401/403.
    if ([401, 403].includes(response.status) || /API_KEY_INVALID|API key/i.test(detail)) {
      return { ok: false, status: 503, code: "ai_key_rejected" };
    }
    if (response.status === 404) return { ok: false, status: 503, code: "ai_model_not_found" };
    return { ok: false, status: 503, code: "ai_request_failed" };
  } catch {
    return { ok: false, status: 503, code: controller.signal.aborted ? "ai_timeout" : "ai_request_failed" };
  } finally {
    clearTimeout(timer);
  }
}
