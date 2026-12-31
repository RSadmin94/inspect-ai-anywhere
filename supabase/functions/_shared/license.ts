// One set of license rules, used by both verify-license and analyze-photo.

export const PRODUCT_ID = "inspectai-pro";

export const LICENSE_COLUMNS =
  "is_active, expires_at, product_id, allow_ai, max_devices, last_reset_at, reset_count";

export interface LicenseRow {
  is_active: boolean;
  expires_at: string | null;
  product_id: string | null;
  allow_ai: boolean | null;
  max_devices: number | null;
  last_reset_at: string | null;
  reset_count: number | null;
}

export type LicenseDecision =
  | { valid: true; allowAI: boolean }
  | { valid: false; reason: "not_found" | "inactive" | "expired" | "wrong_product" };

// Early rows were stored as "inspectai_pro", the column default is "inspectai-pro".
export function normalizeProductId(value: string): string {
  return value.trim().toLowerCase().replace(/_/g, "-");
}

/**
 * A key is valid only if it is active, unexpired and issued for this product.
 * If the caller names a product, that must be this product too. Older app
 * builds send an empty product, which is checked against the record alone.
 */
export function evaluateLicense(
  row: LicenseRow | null | undefined,
  requestedProduct: string | null | undefined,
  now: number,
): LicenseDecision {
  if (!row) return { valid: false, reason: "not_found" };
  if (row.is_active !== true) return { valid: false, reason: "inactive" };

  if (row.expires_at) {
    const expires = new Date(row.expires_at).getTime();
    // An unreadable date counts as expired.
    if (!(expires > now)) return { valid: false, reason: "expired" };
  }

  if (!row.product_id || normalizeProductId(row.product_id) !== PRODUCT_ID) {
    return { valid: false, reason: "wrong_product" };
  }
  if (requestedProduct && normalizeProductId(requestedProduct) !== PRODUCT_ID) {
    return { valid: false, reason: "wrong_product" };
  }

  return { valid: true, allowAI: row.allow_ai === true };
}
