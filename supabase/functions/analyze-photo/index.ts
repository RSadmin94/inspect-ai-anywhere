import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { readAiConfig } from "../_shared/aiConfig.ts";
import { createRateLimiter } from "../_shared/http.ts";
import { findLicense } from "../_shared/licenseLookup.ts";
import { handleAnalyzePhoto } from "./handler.ts";

// JWT verification is disabled for this function - security enforced via:
// 1. License validation (active, unexpired, this product, AI allowed)
// 2. Max payload size limit
// 3. Rate limiting per device
// 4. Generic error messages
export const config = {
  jwt: {
    verify: false,
  },
};

const allowRequest = createRateLimiter(5);

serve((req) =>
  handleAnalyzePhoto(req, {
    ai: () => readAiConfig((name) => Deno.env.get(name), "vision"),
    findLicense,
    allowRequest,
    fetch,
    now: Date.now,
  })
);
