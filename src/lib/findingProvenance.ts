import type { FindingProvenance, PhotoRecord } from '@/lib/db';

export type { FindingProvenance };

export function isCompletedAnalysis(photo: PhotoRecord): boolean {
  return photo.aiStatus === 'complete';
}

export function isFailedAnalysis(photo: PhotoRecord): boolean {
  return photo.aiStatus === 'failed';
}

export function hasManualFinding(photo: PhotoRecord): boolean {
  return Boolean(photo.manualTitle?.trim());
}

export function hasCompletedAiFinding(photo: PhotoRecord): boolean {
  return isCompletedAnalysis(photo) && Boolean(photo.aiFindingTitle?.trim());
}

export function photoHasReportableFinding(photo: PhotoRecord): boolean {
  return hasManualFinding(photo) || hasCompletedAiFinding(photo);
}

/** True only when a person or a completed AI analysis has actually assessed the photo. */
export function isAssessed(photo: PhotoRecord): boolean {
  return photoHasReportableFinding(photo) || Boolean(photo.manualSeverity);
}

export type AreaCondition = 'severe' | 'moderate' | 'minor' | 'not_assessed' | 'satisfactory';

/**
 * Condition to print for a group of photos. "satisfactory" needs every photo
 * to have been assessed: a failed or pending analysis is not a clean result.
 */
export function getAreaCondition(photos: PhotoRecord[]): AreaCondition {
  const severities = photos.map(
    p => p.manualSeverity || (hasCompletedAiFinding(p) ? p.aiSeverity : undefined)
  );
  if (severities.includes('severe')) return 'severe';
  if (severities.includes('moderate')) return 'moderate';
  if (photos.length === 0 || !photos.every(isAssessed)) return 'not_assessed';
  return severities.includes('minor') ? 'minor' : 'satisfactory';
}

/** Sentence for reports that include photos nobody assessed, or null. */
export function unassessedNotice(photos: PhotoRecord[], lang: 'en' | 'es'): string | null {
  const missing = photos.filter(p => !isAssessed(p)).length;
  if (missing === 0) return null;
  return lang === 'es'
    ? `${missing} de ${photos.length} fotos no fueron evaluadas. Este informe no indica su condición.`
    : `${missing} of ${photos.length} photos were not assessed. This report does not state their condition.`;
}

export function getFindingProvenance(photo: PhotoRecord): FindingProvenance | undefined {
  if (photo.findingProvenance === 'demo') return 'demo';
  if (hasManualFinding(photo)) return 'manual';
  if (photo.findingProvenance === 'ai' || photo.findingProvenance === 'manual') {
    return photo.findingProvenance;
  }
  if (hasCompletedAiFinding(photo)) return 'ai';
  return undefined;
}

export function provenanceLabel(
  provenance: FindingProvenance | undefined,
  lang: 'en' | 'es' = 'en'
): string {
  if (!provenance) return '';
  if (lang === 'es') {
    if (provenance === 'ai') return 'IA';
    if (provenance === 'manual') return 'Manual';
    return 'Demo';
  }
  if (provenance === 'ai') return 'AI';
  if (provenance === 'manual') return 'Manual';
  return 'Demo';
}

export function clearedAiFindingFields(): Pick<
  PhotoRecord,
  | 'aiFindingTitle'
  | 'aiFindingTitleEs'
  | 'aiSeverity'
  | 'aiConfidence'
  | 'aiDescription'
  | 'aiDescriptionEs'
  | 'aiRecommendation'
  | 'aiRecommendationEs'
  | 'aiCategory'
  | 'aiFullAnalysis'
  | 'findingProvenance'
> {
  return {
    aiFindingTitle: undefined,
    aiFindingTitleEs: undefined,
    aiSeverity: undefined,
    aiConfidence: undefined,
    aiDescription: undefined,
    aiDescriptionEs: undefined,
    aiRecommendation: undefined,
    aiRecommendationEs: undefined,
    aiCategory: undefined,
    aiFullAnalysis: undefined,
    findingProvenance: undefined,
  };
}
