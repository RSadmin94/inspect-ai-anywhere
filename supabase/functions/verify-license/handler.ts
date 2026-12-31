import { evaluateLicense, type LicenseRow } from "../_shared/license.ts";
import { getCorsHeaders } from "../_shared/http.ts";

const DEFAULT_ALLOWED_DEVICES = 2;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RESET_COOLDOWN_MS = 30 * DAY_MS;

const VALID_INPUT_PATTERN = /^[A-Za-z0-9\-_]+$/;
const isValidInput = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length <= maxLength && VALID_INPUT_PATTERN.test(value);

interface LicenseState {
  status: "active" | "inactive" | "invalid" | "device_limit" | "error";
  valid: boolean;
  message?: string;
  productIdOrPermalink: string;
  lastVerifiedAt: number;
  nextCheckAt: number;
  graceDays: number;
  allowCreateNew: boolean;
  allowAI: boolean;
  allowExport: boolean;
  device: { allowed: number; used: number };
}

/** Database access. Every method except the two best-effort ones throws on failure. */
export interface LicenseStore {
  findLicense(licenseKey: string): Promise<LicenseRow | null>;
  listDevices(licenseHash: string): Promise<string[]>;
  clearDevices(licenseHash: string): Promise<void>;
  recordReset(licenseKey: string, resetCount: number, at: string): Promise<void>; // best effort
  saveDevice(licenseHash: string, deviceId: string, isNew: boolean): Promise<void>; // best effort
}

export interface VerifyLicenseDeps {
  store: () => LicenseStore | null;
  allowRequest: (deviceId: string) => boolean;
  now: () => number;
}

async function hashLicenseKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `lh_${hex.substring(0, 32)}`;
}

export async function handleVerifyLicense(req: Request, deps: VerifyLicenseDeps): Promise<Response> {
  const corsHeaders = getCorsHeaders(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Starts from "nothing allowed"; each answer states only what it grants.
  const reply = (httpStatus: number, state: Partial<LicenseState> & Pick<LicenseState, "status">) => {
    const now = deps.now();
    const full: LicenseState = {
      valid: false,
      message: "License verification failed",
      productIdOrPermalink: "",
      lastVerifiedAt: now,
      nextCheckAt: now + HOUR_MS,
      graceDays: 7,
      allowCreateNew: false,
      allowAI: false,
      allowExport: true,
      device: { allowed: DEFAULT_ALLOWED_DEVICES, used: 0 },
      ...state,
    };
    return new Response(JSON.stringify(full), {
      status: httpStatus,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  };

  try {
    const store = deps.store();
    if (!store) {
      console.error("Missing configuration");
      return reply(500, { status: "error", message: "License service not configured" });
    }

    const { licenseKey, productIdOrPermalink, deviceId, action } = await req.json();

    if (!deps.allowRequest(String(deviceId))) return reply(429, { status: "error" });

    if (
      !isValidInput(licenseKey, 100) ||
      !isValidInput(deviceId, 64) ||
      (productIdOrPermalink && !isValidInput(productIdOrPermalink, 50))
    ) {
      return reply(200, { status: "invalid" });
    }

    let row: LicenseRow | null;
    try {
      row = await store.findLicense(licenseKey);
    } catch {
      // Our fault, not the customer's: never tell them their key is invalid.
      console.error("License lookup failed");
      return reply(503, { status: "error", message: "License service unavailable" });
    }

    // Checked before anything else happens, including a device reset.
    const license = evaluateLicense(row, productIdOrPermalink, deps.now());
    if (!row || !license.valid) {
      console.log("License rejected"); // reason is not returned, to prevent key guessing
      return reply(200, { status: "invalid" });
    }

    const productId = row.product_id ?? "";
    const allowedDevices = row.max_devices || DEFAULT_ALLOWED_DEVICES;
    const granted = {
      valid: true,
      productIdOrPermalink: productId,
      allowCreateNew: true,
      allowAI: license.allowAI,
    };
    const licenseHash = await hashLicenseKey(licenseKey);

    if (action === "reset_devices") {
      if (row.last_reset_at) {
        const nextAvailable = new Date(row.last_reset_at).getTime() + RESET_COOLDOWN_MS;
        if (deps.now() < nextAvailable) {
          const nextDate = new Date(nextAvailable).toISOString().split("T")[0];
          return reply(200, {
            ...granted, // still a valid license, it just can't be reset yet
            status: "error",
            message: `Device reset is available once every 30 days. Next reset available on ${nextDate}.`,
            device: { allowed: allowedDevices, used: 0 },
          });
        }
      }
      try {
        await store.clearDevices(licenseHash);
      } catch {
        console.error("Device reset failed");
        return reply(500, { status: "error", message: "Failed to reset devices" });
      }
      await store.recordReset(licenseKey, (row.reset_count || 0) + 1, new Date(deps.now()).toISOString());
    }

    let devices: string[];
    try {
      devices = await store.listDevices(licenseHash);
    } catch {
      console.error("Device lookup failed");
      return reply(503, { status: "error", message: "License service unavailable" });
    }

    const known = devices.includes(deviceId);
    if (!known && devices.length >= allowedDevices) {
      return reply(200, {
        status: "device_limit",
        message: `Device limit reached (${allowedDevices} devices). Reset activations to use on a new device.`,
        productIdOrPermalink: productId,
        device: { allowed: allowedDevices, used: devices.length },
      });
    }
    await store.saveDevice(licenseHash, deviceId, !known);

    return reply(200, {
      ...granted,
      status: "active",
      message: "License verified successfully",
      nextCheckAt: deps.now() + DAY_MS,
      device: { allowed: allowedDevices, used: devices.length + (known ? 0 : 1) },
    });
  } catch {
    console.error("Verification error");
    return reply(500, { status: "error", message: "Verification failed" });
  }
}
