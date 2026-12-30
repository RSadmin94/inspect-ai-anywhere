import { describe, it, expect } from 'vitest';
import {
  getFindingProvenance,
  photoHasReportableFinding,
  provenanceLabel,
} from '@/lib/findingProvenance';
import type { PhotoRecord } from '@/lib/db';

function photo(overrides: Partial<PhotoRecord>): PhotoRecord {
  return {
    id: 'p1',
    inspectionId: 'i1',
    room: 'kitchen',
    timestamp: Date.now(),
    notes: '',
    thumbnailBlob: new Blob(),
    fullImageBlob: new Blob(),
    aiStatus: 'pending_offline',
    ...overrides,
  };
}

describe('finding provenance', () => {
  it('does not treat failed analysis as a reportable finding', () => {
    const failed = photo({
      aiStatus: 'failed',
      aiFindingTitle: 'Water Staining Observed',
      aiDescription: 'fabricated',
    });
    expect(photoHasReportableFinding(failed)).toBe(false);
    expect(getFindingProvenance(failed)).toBeUndefined();
  });

  it('stamps completed AI findings as ai', () => {
    const analyzed = photo({
      aiStatus: 'complete',
      aiFindingTitle: 'Active Drainpipe Leak',
      findingProvenance: 'ai',
    });
    expect(photoHasReportableFinding(analyzed)).toBe(true);
    expect(getFindingProvenance(analyzed)).toBe('ai');
    expect(provenanceLabel('ai')).toBe('AI');
  });

  it('stamps manual and demo findings', () => {
    const manual = photo({ manualTitle: 'Inspector note', findingProvenance: 'manual' });
    const demo = photo({
      aiStatus: 'complete',
      aiFindingTitle: 'Demo finding',
      findingProvenance: 'demo',
    });
    expect(getFindingProvenance(manual)).toBe('manual');
    expect(getFindingProvenance(demo)).toBe('demo');
    expect(provenanceLabel('demo', 'es')).toBe('Demo');
  });
});
