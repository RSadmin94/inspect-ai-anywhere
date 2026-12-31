import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { readAiConfig } from "../_shared/aiConfig.ts";
import { createRateLimiter } from "../_shared/http.ts";
import { findLicense } from "../_shared/licenseLookup.ts";
import { handleRewriteFinding } from "./handler.ts";

// Gateway JWT verification stays on (see config.toml). A license that allows
// AI is also required, so the Gemini key cannot be spent by outsiders.

const allowRequest = createRateLimiter(10);

serve((req) =>
  handleRewriteFinding(req, {
    ai: () => readAiConfig((name) => Deno.env.get(name), "rewrite"),
    findLicense,
    allowRequest,
    fetch,
    now: Date.now,
  })
);
