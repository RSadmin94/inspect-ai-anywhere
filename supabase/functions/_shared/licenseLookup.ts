import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { LICENSE_COLUMNS, type LicenseRow } from "./license.ts";

/** Reads one license record. Throws if the table cannot be read. */
export async function findLicense(licenseKey: string): Promise<LicenseRow | null> {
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
