// CORS and rate limiting shared by the edge functions.

const ALLOWED_ORIGINS = [
  "https://inspect-ai-anywhere.lovable.app",
  "https://id-preview--8cd0f791-ce4c-4a88-8c8b-73979d499fed.lovable.app",
  "http://localhost:5173",
  "http://localhost:8080",
  "https://365-inspect-ai.netlify.app",
  // add your custom domain when ready:
  // 'https://app.365inspectai.com',
];

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (origin.endsWith(".lovable.app")) return true;
  if (origin.endsWith(".netlify.app")) return true;
  return false;
}

export function getCorsHeaders(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": isAllowedOrigin(origin) ? origin! : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** In-memory limiter: max requests per key per minute, per function instance. */
export function createRateLimiter(maxRequests: number) {
  const seen = new Map<string, { count: number; resetTime: number }>();
  return (key: string, now: number = Date.now()): boolean => {
    const entry = seen.get(key);
    if (!entry || now > entry.resetTime) {
      seen.set(key, { count: 1, resetTime: now + 60_000 });
      return true;
    }
    if (entry.count >= maxRequests) return false;
    entry.count++;
    return true;
  };
}
