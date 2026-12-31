// Turns the model's raw reply into a trusted result, or null.
// null always means "analysis unavailable". It must never become a clean result.

const SEVERITIES = ["minor", "moderate", "severe"];
const CATEGORIES = ["roofing", "plumbing", "electrical", "hvac", "foundation", "safety", "general"];
const CONDITIONS = new Map<unknown, "good" | "fair" | "poor">([
  ["satisfactory", "good"],
  ["marginal", "fair"],
  ["deficient", "poor"],
]);

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const hasText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export interface PhotoResult {
  findings: Json[];
  overallCondition: "good" | "fair" | "poor";
  summary: string;
  summary_es?: string;
}

export function parseAnalysisReply(reply: unknown): PhotoResult | "not_assessable" | null {
  if (!isObject(reply) || !Array.isArray(reply.choices)) return null;
  const message = isObject(reply.choices[0]) ? reply.choices[0].message : null;
  const calls = isObject(message) && Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const fn = isObject(calls[0]) ? calls[0].function : null;
  if (!isObject(fn) || fn.name !== "suggest_findings" || typeof fn.arguments !== "string") return null;

  let raw: unknown;
  try {
    raw = JSON.parse(fn.arguments);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  if (raw.photoAssessable === false) return "not_assessable";
  if (raw.photoAssessable !== true || !Array.isArray(raw.findings) || !hasText(raw.summary)) return null;

  const condition = CONDITIONS.get(raw.overallCondition);
  if (!condition) return null;

  const findings: Json[] = [];
  for (const f of raw.findings) {
    // One unusable finding rejects the whole reply: dropping it could hide a defect.
    if (!isObject(f)) return null;
    if (!hasText(f.title) || !hasText(f.description) || !hasText(f.recommendation)) return null;
    if (!SEVERITIES.includes(f.severity as string)) return null;
    findings.push({
      ...f,
      category: CATEGORIES.includes(f.category as string) ? f.category : "general",
    });
  }

  // "Nothing found" counts only when the model also says the condition is satisfactory.
  if (findings.length === 0 && condition !== "good") return null;

  return {
    findings,
    overallCondition: condition,
    summary: raw.summary,
    ...(hasText(raw.summary_es) ? { summary_es: raw.summary_es } : {}),
  };
}
