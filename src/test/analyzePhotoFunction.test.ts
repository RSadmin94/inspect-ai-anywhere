import { describe, expect, it, vi } from 'vitest';
import { handleAnalyzePhoto, type AnalyzePhotoDeps } from '../../supabase/functions/analyze-photo/handler.ts';
import { BACKUP_MODEL, GEMINI_URL, MODELS, readAiConfig } from '../../supabase/functions/_shared/aiConfig.ts';
import type { LicenseRow } from '../../supabase/functions/_shared/license.ts';

const license = (over: Partial<LicenseRow> = {}): LicenseRow => ({
  is_active: true, expires_at: null, product_id: 'inspectai-pro', allow_ai: true,
  max_devices: 2, last_reset_at: null, reset_count: 0, ...over,
});

const finding = {
  title: 'Leak Observed', description: 'A leak was observed.', recommendation: 'Recommend evaluation.',
  severity: 'moderate', category: 'plumbing', confidence: 88,
};
const goodResult = { photoAssessable: true, findings: [finding], overallCondition: 'marginal', summary: 'Leak present' };

const aiReply = (args: unknown) => new Response(JSON.stringify({
  choices: [{ message: { tool_calls: [{ function: {
    name: 'suggest_findings', arguments: typeof args === 'string' ? args : JSON.stringify(args),
  } }] } }],
}));

function deps(over: Partial<AnalyzePhotoDeps> = {}): AnalyzePhotoDeps {
  return {
    ai: () => ({ url: 'https://ai.test', models: ['main', 'backup'], timeoutMs: 30, apiKey: 'k' }),
    findLicense: async () => license(),
    allowRequest: () => true,
    fetch: vi.fn(async () => aiReply(goodResult)) as unknown as typeof fetch,
    now: Date.now,
    ...over,
  };
}

const request = (over: Record<string, unknown> = {}) => new Request('https://fn.test', {
  method: 'POST',
  body: JSON.stringify({ imageBase64: 'abc', licenseKey: 'KEY', deviceId: 'dev', language: 'en', ...over }),
});

const failures: Array<[string, () => Partial<AnalyzePhotoDeps>, string]> = [
  ['network error', () => ({ fetch: async () => { throw new Error('down'); } }), 'ai_request_failed'],
  ['timeout', () => ({
    fetch: ((_: string, init: RequestInit) => new Promise((_ok, fail) => {
      init.signal!.addEventListener('abort', () => fail(new Error('aborted')));
    })) as unknown as typeof fetch,
  }), 'ai_timeout'],
  ['retired model (404)', () => ({ fetch: async () => new Response('no model', { status: 404 }) }), 'ai_model_not_found'],
  ['bad key (400)', () => ({ fetch: async () => new Response('API key not valid', { status: 400 }) }), 'ai_key_rejected'],
  ['blocked key (403)', () => ({ fetch: async () => new Response('x', { status: 403 }) }), 'ai_key_rejected'],
  ['both models overloaded', () => ({ fetch: async () => new Response('busy', { status: 503 }) }), 'ai_overloaded'],
  ['provider 500', () => ({ fetch: async () => new Response('x', { status: 500 }) }), 'ai_request_failed'],
  ['provider rate limit', () => ({ fetch: async () => new Response('x', { status: 429 }) }), 'ai_rate_limited'],
  ['reply is not JSON', () => ({ fetch: async () => new Response('<html>') }), 'ai_request_failed'],
  ['reply has no tool call', () => ({ fetch: async () => new Response('{"choices":[{"message":{"content":"Looks fine"}}]}') }), 'ai_invalid_response'],
  ['tool call is cut off', () => ({ fetch: async () => aiReply('{"findings":[') }), 'ai_invalid_response'],
  ['findings missing', () => ({ fetch: async () => aiReply({ photoAssessable: true, overallCondition: 'satisfactory', summary: 'ok' }) }), 'ai_invalid_response'],
  ['empty object', () => ({ fetch: async () => aiReply({}) }), 'ai_invalid_response'],
  ['no findings but deficient', () => ({ fetch: async () => aiReply({ photoAssessable: true, findings: [], overallCondition: 'deficient', summary: 's' }) }), 'ai_invalid_response'],
  ['photo cannot be judged', () => ({ fetch: async () => aiReply({ photoAssessable: false, findings: [], overallCondition: 'satisfactory', summary: 'A logo.' }) }), 'photo_not_assessable'],
  ['AI does not say if it could judge', () => ({ fetch: async () => aiReply({ findings: [], overallCondition: 'satisfactory', summary: 's' }) }), 'ai_invalid_response'],
  ['one finding unusable', () => ({ fetch: async () => aiReply({ ...goodResult, findings: [finding, { title: 'x' }] }) }), 'ai_invalid_response'],
  ['AI key not set', () => ({ ai: () => null }), 'ai_not_configured'],
  ['license table unreadable', () => ({ findLicense: async () => { throw new Error('column does not exist'); } }), 'license_check_failed'],
];

describe.each([['default'], ['home_inspection_perspective']])('analyze-photo, %s mode', (analysis_mode) => {
  it.each(failures)('AI failure never looks clean: %s', async (_name, over, code) => {
    const res = await handleAnalyzePhoto(request({ analysis_mode }), deps(over()));
    const body = await res.json();

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(body).toEqual({ status: 'unavailable', code, error: expect.any(String) });
  });

  it('returns the real findings when the AI answers', async () => {
    const res = await handleAnalyzePhoto(request({ analysis_mode }), deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ findings: [finding], overallCondition: 'fair', summary: 'Leak present' });
  });
});

describe('analyze-photo', () => {
  it('accepts "nothing found" only when the AI really said so', async () => {
    const res = await handleAnalyzePhoto(request(), deps({
      fetch: async () => aiReply({ photoAssessable: true, findings: [], overallCondition: 'satisfactory', summary: 'No visible defects.' }),
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ findings: [], overallCondition: 'good', summary: 'No visible defects.' });
  });

  it.each<[string, LicenseRow | null]>([
    ['unknown key', null],
    ['inactive', license({ is_active: false })],
    ['expired', license({ expires_at: '2020-01-01T00:00:00Z' })],
    ['other product', license({ product_id: 'propiq' })],
    ['AI not allowed', license({ allow_ai: false })],
    ['AI permission empty', license({ allow_ai: null })],
  ])('refuses without calling the AI: %s', async (_name, row) => {
    const d = deps({ findLicense: async () => row });
    const res = await handleAnalyzePhoto(request(), d);
    expect(res.status).toBe(403);
    expect(d.fetch).not.toHaveBeenCalled();
  });

  const modelsAsked = (f: unknown) =>
    (f as ReturnType<typeof vi.fn>).mock.calls.map(([, init]) => JSON.parse(init.body).model);

  it('uses the backup model when the main one is overloaded', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(aiReply(goodResult));
    const res = await handleAnalyzePhoto(request(), deps({ fetch }));
    expect(res.status).toBe(200);
    expect(modelsAsked(fetch)).toEqual(['main', 'backup']);
  });

  it('does not hide a bad key, missing model or usage limit behind the backup', async () => {
    for (const status of [403, 404, 429]) {
      const fetch = vi.fn(async () => new Response('x', { status }));
      await handleAnalyzePhoto(request(), deps({ fetch }));
      expect(modelsAsked(fetch)).toEqual(['main']);
    }
  });

  it('refuses an unknown mode and an unreadable request', async () => {
    expect((await handleAnalyzePhoto(request({ analysis_mode: 'x' }), deps())).status).toBe(400);
    expect((await handleAnalyzePhoto(new Request('https://f.t', { method: 'POST', body: '{' }), deps())).status).toBe(400);
  });
});

describe('AI config', () => {
  const env = (vars: Record<string, string>) => (n: string) => vars[n];

  it('calls Google directly with current models', () => {
    expect(new URL(GEMINI_URL).host).toBe('generativelanguage.googleapis.com');
    for (const name of [BACKUP_MODEL, ...Object.values(MODELS).map((m) => m.name)]) expect(name).not.toMatch(/^google\/|gemini-[12]\./);
  });

  it('allows an override and needs the Gemini key', () => {
    expect(readAiConfig(env({ GEMINI_API_KEY: 'k' }), 'vision')?.models).toEqual([MODELS.vision.name, BACKUP_MODEL]);
    expect(readAiConfig(env({ GEMINI_API_KEY: 'k', AI_VISION_MODEL: 'm' }), 'vision')?.models).toEqual(['m', BACKUP_MODEL]);
    expect(readAiConfig(env({ LOVABLE_API_KEY: 'k' }), 'vision')).toBeNull();
  });
});
