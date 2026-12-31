import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readAiConfig } from "../_shared/aiConfig.ts";
import { createRateLimiter } from "../_shared/http.ts";
import { LICENSE_COLUMNS, type LicenseRow } from "../_shared/license.ts";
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

async function findLicense(licenseKey: string): Promise<LicenseRow | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("Missing Supabase configuration");

  const { data, error } = await createClient(url, serviceKey)
    .from("licenses")
    .select(LICENSE_COLUMNS)
    .eq("license_key", licenseKey)
    .maybeSingle();
  if (error) throw new Error("License lookup failed");
  return data as LicenseRow | null;
}

serve((req) =>
  handleAnalyzePhoto(req, {
    ai: () => readAiConfig((name) => Deno.env.get(name)),
    findLicense,
    allowRequest,
    fetch,
    now: Date.now,
  })
);
