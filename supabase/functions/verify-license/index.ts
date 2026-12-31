import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createRateLimiter } from "../_shared/http.ts";
import { LICENSE_COLUMNS, type LicenseRow } from "../_shared/license.ts";
import { handleVerifyLicense, type LicenseStore } from "./handler.ts";

// JWT verification is disabled for this function - security enforced via:
// 1. License rules in _shared/license.ts (active, unexpired, this product)
// 2. Device limit logic
// 3. Rate limiting per device
// 4. Generic error messages to prevent enumeration
export const config = {
  jwt: {
    verify: false,
  },
};

const allowRequest = createRateLimiter(10);

function createStore(): LicenseStore | null {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  const db = createClient(url, serviceKey);

  return {
    async findLicense(licenseKey) {
      const { data, error } = await db
        .from("licenses")
        .select(LICENSE_COLUMNS)
        .eq("license_key", licenseKey)
        .maybeSingle();
      if (error) throw new Error("License lookup failed");
      return data as LicenseRow | null;
    },
    async listDevices(licenseHash) {
      const { data, error } = await db
        .from("license_devices")
        .select("device_id")
        .eq("license_hash", licenseHash);
      if (error) throw new Error("Device lookup failed");
      return (data ?? []).map((d: { device_id: string }) => d.device_id);
    },
    async clearDevices(licenseHash) {
      const { error } = await db.from("license_devices").delete().eq("license_hash", licenseHash);
      if (error) throw new Error("Device reset failed");
    },
    async recordReset(licenseKey, resetCount, at) {
      const { error } = await db
        .from("licenses")
        .update({ last_reset_at: at, reset_count: resetCount })
        .eq("license_key", licenseKey);
      if (error) console.error("Reset tracking update failed");
    },
    async saveDevice(licenseHash, deviceId, isNew) {
      const { error } = isNew
        ? await db.from("license_devices").insert({ license_hash: licenseHash, device_id: deviceId })
        : await db
          .from("license_devices")
          .update({ last_seen_at: new Date().toISOString() })
          .eq("license_hash", licenseHash)
          .eq("device_id", deviceId);
      if (error) console.error("Device registration failed");
    },
  };
}

serve((req) => handleVerifyLicense(req, { store: createStore, allowRequest, now: Date.now }));
