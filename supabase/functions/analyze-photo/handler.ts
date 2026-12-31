import type { AiConfig } from "../_shared/aiConfig.ts";
import { askGemini } from "../_shared/gemini.ts";
import { evaluateLicense, type LicenseRow } from "../_shared/license.ts";
import { getCorsHeaders } from "../_shared/http.ts";
import { buildSystemPrompt, buildUserPrompt, FINDINGS_TOOLS } from "./prompt.ts";
import { parseAnalysisReply } from "./result.ts";

// RULE: this function returns 200 only when the AI really answered with a
// complete, well-formed result. Everything else is an error status. There is
// no placeholder, "no defect" or fallback result anywhere in this file.

const MAX_BASE64_SIZE = 10 * 1024 * 1024;

// The previous deployed version (v28) had two modes with separate failure
// paths. Both names are still accepted and both run through this one path.
const ANALYSIS_MODES = ["default", "home_inspection_perspective"];

export interface AnalyzePhotoDeps {
  ai: () => AiConfig | null;
  /** Throws if the license table cannot be read. */
  findLicense: (licenseKey: string) => Promise<LicenseRow | null>;
  allowRequest: (deviceId: string) => boolean;
  fetch: typeof fetch;
  now: () => number;
}

export async function handleAnalyzePhoto(req: Request, deps: AnalyzePhotoDeps): Promise<Response> {
  const corsHeaders = getCorsHeaders(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  const reject = (status: number, code: string, error: string) => json(status, { error, code });
  const unavailable = (code: string, status = 503, error = "AI analysis is unavailable. This photo was not analyzed.") => {
    console.error("Photo analysis unavailable:", code);
    return json(status, { status: "unavailable", code, error });
  };

  try {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return reject(400, "bad_request", "Invalid request");
    }
    if (!body || typeof body !== "object") return reject(400, "bad_request", "Invalid request");

    const { imageBase64, room, language = "en", licenseKey, deviceId, analysis_mode = "default" } = body;

    if (!imageBase64 || typeof imageBase64 !== "string") return reject(400, "no_image", "No image provided");
    if (!licenseKey || typeof licenseKey !== "string") return reject(400, "no_license", "License key required");
    if (!deviceId || typeof deviceId !== "string") return reject(400, "no_device", "Device ID required");

    if (!deps.allowRequest(deviceId)) {
      return reject(429, "rate_limited", "Too many requests. Please try again later.");
    }

    let row: LicenseRow | null;
    try {
      row = await deps.findLicense(licenseKey);
    } catch {
      return unavailable("license_check_failed");
    }
    const license = evaluateLicense(row, null, deps.now());
    if (!license.valid || !license.allowAI) {
      return reject(403, "license_denied", "This license does not allow AI analysis.");
    }

    if (imageBase64.length > MAX_BASE64_SIZE) {
      return reject(413, "image_too_large", "Image too large. Maximum size is 10MB.");
    }
    if (typeof language !== "string" || !["en", "es"].includes(language)) {
      return reject(400, "bad_language", "Unsupported language");
    }
    if (typeof analysis_mode !== "string" || !ANALYSIS_MODES.includes(analysis_mode)) {
      return reject(400, "bad_mode", "Unsupported analysis mode");
    }

    const ai = deps.ai();
    if (!ai) return unavailable("ai_not_configured");

    const answer = await askGemini(ai, {
      messages: [
        { role: "system", content: buildSystemPrompt(typeof room === "string" ? room : undefined) },
        {
          role: "user",
          content: [
            { type: "text", text: buildUserPrompt(language) },
            {
              type: "image_url",
              image_url: {
                url: imageBase64.startsWith("data:") ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`,
              },
            },
          ],
        },
      ],
      tools: FINDINGS_TOOLS,
      tool_choice: { type: "function", function: { name: "suggest_findings" } },
    }, deps.fetch);
    if (answer.ok === false) return unavailable(answer.code, answer.status, answer.message);

    const result = parseAnalysisReply(answer.reply);
    if (!result) return unavailable("ai_invalid_response");
    if (result === "not_assessable") {
      return unavailable("photo_not_assessable", 422, "This photo could not be assessed. Please retake it showing the area clearly.");
    }

    console.log(`Analysis complete: ${result.findings.length} findings`);
    return json(200, result);
  } catch {
    return unavailable("internal_error", 500);
  }
}
