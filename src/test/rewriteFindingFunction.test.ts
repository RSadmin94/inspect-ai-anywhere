import { describe, expect, it, vi } from 'vitest';
import { handleRewriteFinding, type RewriteDeps } from '../../supabase/functions/rewrite-finding/handler.ts';
import type { LicenseRow } from '../../supabase/functions/_shared/license.ts';

const license: LicenseRow = {
  is_active: true, expires_at: null, product_id: 'inspectai-pro', allow_ai: true,
  max_devices: 2, last_reset_at: null, reset_count: 0,
};
const rewritten = { description: 'D', description_es: 'DE', recommendation: 'R', recommendation_es: 'RE' };
const reply = (content: string) => async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }));

const deps = (over: Partial<RewriteDeps> = {}): RewriteDeps => ({
  ai: () => ({ url: 'https://ai.test', models: ['m'], timeoutMs: 30, apiKey: 'k' }),
  findLicense: async () => license,
  allowRequest: () => true,
  fetch: vi.fn(reply(JSON.stringify(rewritten))) as unknown as typeof fetch,
  now: Date.now,
  ...over,
});
const request = (over: Record<string, unknown> = {}) => new Request('https://fn.test', {
  method: 'POST',
  body: JSON.stringify({ description: 'Leak', recommendation: 'Fix it', mode: 'technical', licenseKey: 'K', deviceId: 'd', ...over }),
});

describe('rewrite-finding', () => {
  it('returns the rewritten text, with or without a code fence', async () => {
    for (const text of [JSON.stringify(rewritten), '```json\n' + JSON.stringify(rewritten) + '\n```']) {
      const res = await handleRewriteFinding(request(), deps({ fetch: reply(text) }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(rewritten);
    }
  });

  it.each<[string, Partial<RewriteDeps>]>([
    ['network error', { fetch: async () => { throw new Error('down'); } }],
    ['provider error', { fetch: async () => new Response('x', { status: 500 }) }],
    ['plain text instead of JSON', { fetch: reply('Here is your text') }],
    ['missing translation', { fetch: reply('{"description":"D"}') }],
    ['empty reply', { fetch: async () => new Response('{}') }],
    ['no key', { ai: () => null }],
  ])('never passes off the original as rewritten: %s', async (_name, over) => {
    const res = await handleRewriteFinding(request(), deps(over));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: 'unavailable' });
  });

  it('refuses without a license that allows AI', async () => {
    for (const row of [null, { ...license, allow_ai: false }]) {
      const d = deps({ findLicense: async () => row });
      expect((await handleRewriteFinding(request(), d)).status).toBe(403);
      expect(d.fetch).not.toHaveBeenCalled();
    }
    expect((await handleRewriteFinding(request({ licenseKey: '' }), deps())).status).toBe(400);
  });

  it('does not invent a recommendation', async () => {
    const res = await handleRewriteFinding(request({ recommendation: '' }), deps());
    expect(await res.json()).toMatchObject({ recommendation: '', recommendation_es: '' });
  });
});
