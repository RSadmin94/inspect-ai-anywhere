import type { AiConfig } from "./aiConfig.ts";

export type GeminiAnswer =
  | { ok: true; reply: unknown }
  | { ok: false; status: number; code: string; message?: string };

const WORTH_ANOTHER_MODEL = ["ai_overloaded", "ai_timeout", "ai_request_failed"];

/**
 * Asks Gemini, moving to the backup model if the main one is overloaded or slow.
 * Any failure comes back as ok: false, never as a result.
 */
export async function askGemini(
  ai: AiConfig,
  request: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<GeminiAnswer> {
  let answer: GeminiAnswer = { ok: false, status: 503, code: "ai_not_configured" };
  for (const model of ai.models) {
    answer = await askModel(ai, model, request, fetcher);
    if (answer.ok === true || !WORTH_ANOTHER_MODEL.includes(answer.code)) return answer;
    console.error(`${model} failed: ${answer.code}`);
  }
  return answer;
}

async function askModel(
  ai: AiConfig,
  model: string,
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
      body: JSON.stringify({ model, reasoning_effort: "low", ...request }),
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
    if (response.status === 503) return { ok: false, status: 503, code: "ai_overloaded" };
    return { ok: false, status: 503, code: "ai_request_failed" };
  } catch {
    return { ok: false, status: 503, code: controller.signal.aborted ? "ai_timeout" : "ai_request_failed" };
  } finally {
    clearTimeout(timer);
  }
}
