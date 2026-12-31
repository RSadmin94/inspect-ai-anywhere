import { PhotoRecord, updatePhotoAI, getPhoto } from '@/lib/db';
import { blobToDataUrl } from '@/lib/imageUtils';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { loadLicenseKey } from '@/lib/licenseCache';
import { getDeviceId } from '@/lib/license';
import { clearedAiFindingFields } from '@/lib/findingProvenance';
import { enqueueFailedAnalysis } from '@/lib/offlineSyncQueue';

// AI Analysis — live analyze-photo only. Failures never write a finding.

const ANALYSIS_TIMEOUT_MS = 60_000;

export type FindingStatus = 'safety' | 'repair' | 'maintenance' | 'monitor';

interface AIFinding {
  title: string;
  title_es?: string;
  observation?: string;
  observation_es?: string;
  implication?: string;
  implication_es?: string;
  description: string;
  description_es?: string;
  recommendation: string;
  recommendation_es?: string;
  severity: PhotoRecord['aiSeverity'];
  status?: FindingStatus;
  category: PhotoRecord['aiCategory'];
  confidence: number;
}

interface AIAnalysisResult {
  findings: AIFinding[];
  overallCondition: 'good' | 'fair' | 'poor' | 'satisfactory' | 'marginal' | 'deficient';
  summary: string;
  summary_es?: string;
  error?: string;
}

export class PhotoAnalysisError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'PhotoAnalysisError';
    this.status = status;
  }
}

/**
 * Returns the result only if the service really analyzed the photo.
 * Older deployments of analyze-photo answered HTTP 200 with a made-up
 * "no defect" result when the AI call failed; those are rejected here.
 */
function requireRealResult(data: unknown): AIAnalysisResult {
  const result = data as (AIAnalysisResult & { status?: string; gate_failed?: unknown }) | null;
  if (!result || typeof result !== 'object' || result.error) {
    throw new PhotoAnalysisError(result?.error || 'AI analysis failed');
  }
  if (result.status !== undefined || result.gate_failed !== undefined || !Array.isArray(result.findings)) {
    throw new PhotoAnalysisError('AI analysis unavailable');
  }

  if (result.findings.length === 0) {
    const satisfactory = result.overallCondition === 'good' || result.overallCondition === 'satisfactory';
    if (!satisfactory || !result.summary?.trim()) {
      throw new PhotoAnalysisError('AI analysis returned no findings');
    }
    return result;
  }

  const [primary] = result.findings;
  if (!primary?.title?.trim() || !['minor', 'moderate', 'severe'].includes(primary.severity as string)) {
    throw new PhotoAnalysisError('AI analysis returned an incomplete finding');
  }
  return result;
}

async function readInvokeError(error: unknown): Promise<{ message: string; status?: number }> {
  if (error instanceof FunctionsHttpError) {
    const status = error.context?.status;
    try {
      const body = await error.context.json();
      const message = typeof body?.error === 'string' ? body.error : error.message;
      return { message: message || 'AI analysis failed', status };
    } catch {
      return { message: error.message || 'AI analysis failed', status };
    }
  }

  if (error instanceof Error) {
    return { message: error.message || 'AI analysis failed' };
  }

  return { message: 'AI analysis failed' };
}

async function markAnalysisFailed(photoId: string, message: string, language: 'en' | 'es'): Promise<void> {
  const photo = await getPhoto(photoId);
  await updatePhotoAI(photoId, {
    aiStatus: 'failed',
    aiError: message,
    ...clearedAiFindingFields(),
    findingProvenance: photo?.manualTitle ? 'manual' : undefined,
  });

  try {
    await enqueueFailedAnalysis(photoId, language);
  } catch (queueError) {
    console.error('Failed to queue analysis retry:', queueError);
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new PhotoAnalysisError('Analysis timed out'));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function analyzePhoto(
  photoId: string,
  _useRealAI: boolean = true,
  language: 'en' | 'es' = 'en'
): Promise<void> {
  const photo = await getPhoto(photoId);
  if (!photo) return;

  await updatePhotoAI(photoId, { aiStatus: 'analyzing', aiError: undefined });

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new PhotoAnalysisError('No network connection');
    }

    if (!isSupabaseConfigured || !supabase) {
      throw new PhotoAnalysisError('AI service is not configured');
    }

    const licenseKey = (await loadLicenseKey()).trim();
    const deviceId = getDeviceId();

    if (!licenseKey) {
      throw new PhotoAnalysisError('License key required');
    }
    if (!deviceId) {
      throw new PhotoAnalysisError('Device ID required');
    }

    const imageBase64 = await blobToDataUrl(photo.fullImageBlob);

    const { data, error } = await withTimeout(
      supabase.functions.invoke('analyze-photo', {
        body: {
          imageBase64,
          room: photo.room,
          language,
          licenseKey,
          deviceId,
        },
      }),
      ANALYSIS_TIMEOUT_MS
    );

    if (error) {
      const parsed = await readInvokeError(error);
      throw new PhotoAnalysisError(parsed.message, parsed.status);
    }

    const result = requireRealResult(data);
    const primaryFinding = result.findings[0];

    if (primaryFinding) {
      const fullDescription = primaryFinding.observation && primaryFinding.implication
        ? `${primaryFinding.observation} ${primaryFinding.implication}`
        : primaryFinding.description;

      const fullDescriptionEs = primaryFinding.observation_es && primaryFinding.implication_es
        ? `${primaryFinding.observation_es} ${primaryFinding.implication_es}`
        : primaryFinding.description_es || primaryFinding.description;

      await updatePhotoAI(photoId, {
        aiStatus: 'complete',
        aiError: undefined,
        aiFindingTitle: primaryFinding.title,
        aiFindingTitleEs: primaryFinding.title_es || primaryFinding.title,
        aiSeverity: primaryFinding.severity,
        aiConfidence: primaryFinding.confidence,
        aiDescription: fullDescription,
        aiDescriptionEs: fullDescriptionEs,
        aiRecommendation: primaryFinding.recommendation,
        aiRecommendationEs: primaryFinding.recommendation_es || primaryFinding.recommendation,
        aiCategory: primaryFinding.category,
        aiFullAnalysis: JSON.stringify(result),
        findingProvenance: 'ai',
      });
      return;
    }

    // The AI looked and reported nothing. Record only what it said: no
    // severity, confidence or recommendation, because it gave none.
    await updatePhotoAI(photoId, {
      ...clearedAiFindingFields(),
      aiStatus: 'complete',
      aiError: undefined,
      aiFindingTitle: 'No Significant Issues Observed',
      aiFindingTitleEs: 'Sin Problemas Significativos Observados',
      aiDescription: result.summary,
      aiDescriptionEs: result.summary_es || result.summary,
      aiCategory: 'general',
      aiFullAnalysis: JSON.stringify(result),
      findingProvenance: 'ai',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'AI analysis failed';
    console.error('Analysis failed:', error);
    await markAnalysisFailed(photoId, message, language);
    throw error instanceof Error ? error : new PhotoAnalysisError(message);
  }
}

export async function analyzeAllPending(
  photos: PhotoRecord[],
  onProgress?: (completed: number, total: number) => void,
  language: 'en' | 'es' = 'en'
): Promise<{ succeeded: number; failed: number }> {
  const pending = photos.filter(p => p.aiStatus === 'pending_offline' || p.aiStatus === 'failed');
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < pending.length; i++) {
    try {
      await analyzePhoto(pending[i].id, true, language);
      succeeded++;
    } catch {
      failed++;
    }
    onProgress?.(i + 1, pending.length);
  }

  return { succeeded, failed };
}
