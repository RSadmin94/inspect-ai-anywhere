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
