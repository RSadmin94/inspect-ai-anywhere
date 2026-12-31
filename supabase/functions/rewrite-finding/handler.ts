import type { AiConfig } from "../_shared/aiConfig.ts";
import { askGemini } from "../_shared/gemini.ts";
import { evaluateLicense, type LicenseRow } from "../_shared/license.ts";
import { getCorsHeaders } from "../_shared/http.ts";

// RULE: 200 only when the AI really rewrote the text. The original text is
// never handed back as if it had been rewritten.

const MAX_TEXT = 5000;

const INSTRUCTIONS: Record<string, string> = {
  technical:
    "Rewrite the following home inspection finding to use more technical, professional language suitable for inspectors and contractors. Use precise terminology and court-defensible phrasing. Keep the same meaning and scope.",
  client_friendly:
    "Rewrite the following home inspection finding in plain, client-friendly language that a homeowner can easily understand. Avoid jargon. Keep the same meaning.",
};

export interface RewriteDeps {
  ai: () => AiConfig | null;
  /** Throws if the license table cannot be read. */
  findLicense: (licenseKey: string) => Promise<LicenseRow | null>;
  allowRequest: (deviceId: string) => boolean;
  fetch: typeof fetch;
  now: () => number;
}

const hasText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

function parseRewrite(reply: unknown, needsRecommendation: boolean) {
  try {
    const content = (reply as { choices: Array<{ message: { content: string } }> }).choices[0].message.content;
    const r = JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    if (!hasText(r.description) || !hasText(r.description_es)) return null;
    if (needsRecommendation && (!hasText(r.recommendation) || !hasText(r.recommendation_es))) return null;
    return {
      description: r.description,
      description_es: r.description_es,
      // Without an original recommendation there is nothing to rewrite, so none is added.
      recommendation: needsRecommendation ? r.recommendation : "",
      recommendation_es: needsRecommendation ? r.recommendation_es : "",
    };
  } catch {
    return null;
  }
}

export async function handleRewriteFinding(req: Request, deps: RewriteDeps): Promise<Response> {
  const corsHeaders = getCorsHeaders(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  const reject = (status: number, code: string, error: string) => json(status, { error, code });
  const unavailable = (code: string, status = 503, error = "Rewrite is unavailable. The text was not changed.") => {
    console.error("Rewrite unavailable:", code);
    return json(status, { status: "unavailable", code, error });
  };

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return reject(400, "bad_request", "Invalid request");
    const { description, recommendation, mode, licenseKey, deviceId } = body;

    if (!hasText(description)) return reject(400, "no_description", "Description required");
    if (recommendation && typeof recommendation !== "string") return reject(400, "bad_request", "Invalid request");
    if (description.length + (recommendation?.length ?? 0) > MAX_TEXT) return reject(413, "text_too_long", "Text too long");
    if (typeof mode !== "string" || !Object.keys(INSTRUCTIONS).includes(mode)) return reject(400, "bad_mode", "Invalid mode");
    if (!hasText(licenseKey)) return reject(400, "no_license", "License key required");
    if (!hasText(deviceId)) return reject(400, "no_device", "Device ID required");
    if (!deps.allowRequest(deviceId)) return reject(429, "rate_limited", "Too many requests. Please try again later.");

    let row: LicenseRow | null;
    try {
      row = await deps.findLicense(licenseKey);
    } catch {
      return unavailable("license_check_failed");
    }
    const license = evaluateLicense(row, null, deps.now());
    if (!license.valid || !license.allowAI) {
      return reject(403, "license_denied", "This license does not allow AI features.");
    }

    const ai = deps.ai();
    if (!ai) return unavailable("ai_not_configured");

    const needsRecommendation = hasText(recommendation);
    const original = needsRecommendation ? `${description}\n\nRecommendation: ${recommendation}` : description;
    const answer = await askGemini(ai, {
      messages: [
        {
          role: "system",
          content:
            "You are a professional home inspector. Return only valid JSON with keys: description, description_es, recommendation, recommendation_es.",
        },
        {
          role: "user",
          content: `${INSTRUCTIONS[mode]}

Original text:
${original}

Return a JSON object with:
- description: the rewritten description/observation (no label)
- description_es: Spanish translation
- recommendation: the rewritten recommendation (empty if the original has none)
- recommendation_es: Spanish translation

Change the wording only. Do not add any fact, location, component, cause, consequence, measurement or recommendation that is not in the original text, and do not leave any out. If the original is short, the rewrite is short.

Use professional inspection language. Output ONLY valid JSON, no markdown.`,
        },
      ],
    }, deps.fetch);
    if (answer.ok === false) return unavailable(answer.code, answer.status, answer.message);

    const result = parseRewrite(answer.reply, needsRecommendation);
    return result ? json(200, result) : unavailable("ai_invalid_response");
  } catch {
    return unavailable("internal_error", 500);
  }
}
