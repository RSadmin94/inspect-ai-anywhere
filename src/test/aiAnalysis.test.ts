import { beforeEach, describe, expect, it, vi } from 'vitest';

const updatePhotoAI = vi.fn();
const getPhoto = vi.fn();
const loadLicenseKey = vi.fn();
const invoke = vi.fn();
const enqueueFailedAnalysis = vi.fn();

vi.mock('@/lib/db', () => ({
  getPhoto: (...args: unknown[]) => getPhoto(...args),
  updatePhotoAI: (...args: unknown[]) => updatePhotoAI(...args),
}));

vi.mock('@/lib/licenseCache', () => ({
  loadLicenseKey: (...args: unknown[]) => loadLicenseKey(...args),
}));

vi.mock('@/lib/license', () => ({
  getDeviceId: () => 'device_test_1',
}));

vi.mock('@/lib/imageUtils', () => ({
  blobToDataUrl: async () => 'data:image/jpeg;base64,abc',
}));

vi.mock('@/integrations/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => invoke(...args),
    },
  },
}));

vi.mock('@/lib/offlineSyncQueue', () => ({
  enqueueFailedAnalysis: (...args: unknown[]) => enqueueFailedAnalysis(...args),
}));

vi.mock('@supabase/supabase-js', () => ({
  FunctionsHttpError: class FunctionsHttpError extends Error {
    context: { status: number; json: () => Promise<{ error: string }> };
    constructor(message: string) {
      super(message);
      this.context = {
        status: 402,
        json: async () => ({ error: message }),
      };
    }
  },
}));

describe('analyzePhoto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPhoto.mockResolvedValue({
      id: 'photo-1',
      room: 'kitchen',
      fullImageBlob: new Blob(),
    });
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('sends stored license key and device ID', async () => {
    loadLicenseKey.mockResolvedValue('TEST-LICENSE');
    invoke.mockResolvedValue({
      data: {
        findings: [{
          title: 'Leak Observed',
          observation: 'A leak was observed.',
          implication: 'Moisture may spread.',
          description: 'A leak was observed. Moisture may spread.',
          recommendation: 'Recommend evaluation by a licensed plumber.',
          severity: 'moderate',
          category: 'plumbing',
          confidence: 88,
        }],
        summary: 'Leak present',
      },
      error: null,
    });

    const { analyzePhoto } = await import('@/lib/aiAnalysis');
    await analyzePhoto('photo-1', true, 'en');

    expect(invoke).toHaveBeenCalledWith('analyze-photo', {
      body: expect.objectContaining({
        licenseKey: 'TEST-LICENSE',
        deviceId: 'device_test_1',
        room: 'kitchen',
        language: 'en',
      }),
    });
    expect(updatePhotoAI).toHaveBeenCalledWith('photo-1', expect.objectContaining({
      aiStatus: 'complete',
      findingProvenance: 'ai',
      aiFindingTitle: 'Leak Observed',
    }));
  });

  it('marks analysis failed and writes no finding when license is withheld', async () => {
    loadLicenseKey.mockResolvedValue('');
    const { analyzePhoto } = await import('@/lib/aiAnalysis');

    await expect(analyzePhoto('photo-1', true, 'en')).rejects.toThrow('License key required');
    expect(invoke).not.toHaveBeenCalled();
    expect(updatePhotoAI).toHaveBeenCalledWith('photo-1', expect.objectContaining({
      aiStatus: 'failed',
      aiFindingTitle: undefined,
      aiConfidence: undefined,
    }));
    expect(enqueueFailedAnalysis).toHaveBeenCalled();
  });

  it('marks analysis failed on network loss and writes no finding', async () => {
    loadLicenseKey.mockResolvedValue('TEST-LICENSE');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const { analyzePhoto } = await import('@/lib/aiAnalysis');

    await expect(analyzePhoto('photo-1', true, 'en')).rejects.toThrow('No network connection');
    expect(invoke).not.toHaveBeenCalled();
    expect(updatePhotoAI).toHaveBeenCalledWith('photo-1', expect.objectContaining({
      aiStatus: 'failed',
      aiFindingTitle: undefined,
    }));
  });

  it('marks analysis failed on gateway 402 and writes no finding', async () => {
    loadLicenseKey.mockResolvedValue('TEST-LICENSE');
    const { FunctionsHttpError } = await import('@supabase/supabase-js');
    invoke.mockResolvedValue({
      data: null,
      error: new FunctionsHttpError('AI credits exhausted. Please add credits.'),
    });
    const { analyzePhoto } = await import('@/lib/aiAnalysis');

    await expect(analyzePhoto('photo-1', true, 'en')).rejects.toThrow('AI credits exhausted. Please add credits.');
    expect(updatePhotoAI).toHaveBeenCalledWith('photo-1', expect.objectContaining({
      aiStatus: 'failed',
      aiFindingTitle: undefined,
      aiFullAnalysis: undefined,
    }));
  });
});
