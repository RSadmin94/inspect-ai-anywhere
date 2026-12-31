import { describe, expect, it, vi } from 'vitest';
import { handleVerifyLicense, type LicenseStore } from '../../supabase/functions/verify-license/handler.ts';
import { PRODUCT_ID, type LicenseRow } from '../../supabase/functions/_shared/license.ts';
import { LICENSE_PRODUCT_ID } from '@/lib/license';

const NOW = Date.parse('2026-12-31T00:00:00Z');

const license = (over: Partial<LicenseRow> = {}): LicenseRow => ({
  is_active: true, expires_at: null, product_id: 'inspectai-pro', allow_ai: true,
  max_devices: 2, last_reset_at: null, reset_count: 0, ...over,
});

function store(row: LicenseRow | null, over: Partial<LicenseStore> = {}) {
  return {
    findLicense: vi.fn(async () => row),
    listDevices: vi.fn(async () => [] as string[]),
    clearDevices: vi.fn(async () => {}),
    recordReset: vi.fn(async () => {}),
    saveDevice: vi.fn(async () => {}),
    ...over,
  };
}

async function call(s: LicenseStore | null, body: Record<string, unknown> = {}) {
  const res = await handleVerifyLicense(new Request('https://fn.test', {
    method: 'POST',
    body: JSON.stringify({ licenseKey: 'KEY-1', productIdOrPermalink: PRODUCT_ID, deviceId: 'dev', action: 'verify', ...body }),
  }), { store: () => s, allowRequest: () => true, now: () => NOW });
  return { http: res.status, state: await res.json() };
}

describe('verify-license', () => {
  it('app and server name the same product', () => {
    expect(LICENSE_PRODUCT_ID).toBe(PRODUCT_ID);
  });

  it.each([[true, true], [false, false], [null, false]])('allow_ai %s gives allowAI %s', async (allow_ai, expected) => {
    const { state } = await call(store(license({ allow_ai })));
    expect(state).toMatchObject({ status: 'active', valid: true, allowCreateNew: true, allowAI: expected });
  });

  it.each<[string, LicenseRow | null, string]>([
    ['unknown key', null, PRODUCT_ID],
    ['inactive', license({ is_active: false }), PRODUCT_ID],
    ['expired', license({ expires_at: '2026-01-01T00:00:00Z' }), PRODUCT_ID],
    ['unreadable expiry', license({ expires_at: 'soon' }), PRODUCT_ID],
    ['key issued for another product', license({ product_id: 'propiq' }), PRODUCT_ID],
    ['key issued for another product, old app', license({ product_id: 'propiq' }), ''],
    ['caller names another product', license(), 'propiq'],
  ])('rejects and grants nothing: %s', async (_name, row, productIdOrPermalink) => {
    for (const action of ['verify', 'reset_devices']) {
      const s = store(row);
      const { state } = await call(s, { productIdOrPermalink, action });
      expect(state).toMatchObject({ status: 'invalid', valid: false, allowAI: false, allowCreateNew: false });
      expect(s.clearDevices).not.toHaveBeenCalled();
      expect(s.saveDevice).not.toHaveBeenCalled();
    }
  });

  it('accepts older app builds and the old underscore spelling', async () => {
    const { state } = await call(store(license({ product_id: 'inspectai_pro' })), { productIdOrPermalink: '' });
    expect(state.valid).toBe(true);
  });

  it('reset cooldown reply follows the license record for AI', async () => {
    const s = store(license({ allow_ai: false, last_reset_at: '2026-12-20T00:00:00Z' }));
    const { state } = await call(s, { action: 'reset_devices' });
    expect(state).toMatchObject({ status: 'error', valid: true, allowAI: false });
    expect(s.clearDevices).not.toHaveBeenCalled();
  });

  it('resets devices once the cooldown has passed', async () => {
    const s = store(license({ last_reset_at: '2026-11-01T00:00:00Z', reset_count: 1 }));
    const { state } = await call(s, { action: 'reset_devices' });
    expect(s.clearDevices).toHaveBeenCalled();
    expect(s.recordReset).toHaveBeenCalledWith('KEY-1', 2, '2026-12-31T00:00:00.000Z');
    expect(state.status).toBe('active');
  });

  it('enforces the device limit', async () => {
    const s = store(license(), { listDevices: async () => ['a', 'b'] });
    expect((await call(s)).state).toMatchObject({ status: 'device_limit', valid: false, allowAI: false });
    expect((await call(s, { deviceId: 'a' })).state).toMatchObject({ status: 'active', device: { allowed: 2, used: 2 } });
  });

  it('a database failure is reported as our error, not an invalid key', async () => {
    const down = async () => { throw new Error('db'); };
    for (const s of [store(null, { findLicense: down }), store(license(), { listDevices: down })]) {
      const { http, state } = await call(s);
      expect(http).toBe(503);
      expect(state).toMatchObject({ status: 'error', valid: false, allowAI: false });
    }
  });
});
