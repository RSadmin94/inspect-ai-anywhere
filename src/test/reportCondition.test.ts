import { jsPDF } from 'jspdf';
import { describe, expect, it, vi } from 'vitest';
import type { InspectionRecord, PhotoRecord } from '@/lib/db';
import { createPDFContext } from '@/lib/pdf';
import type { PDFContext } from '@/lib/pdf/reportTypes';
import { addAgentSummarySection } from '@/lib/pdf/agentSummarySection';
import { addFindingsSection } from '@/lib/pdf/findingsSection';
import { addSummarySection } from '@/lib/pdf/summarySection';
import { getAreaCondition } from '@/lib/findingProvenance';
import { getDefaultCompanyProfile } from '@/lib/companyProfile';

vi.mock('@/lib/imageUtils', () => ({ blobToDataUrl: async () => { throw new Error('no image'); } }));

const photo = (over: Partial<PhotoRecord>): PhotoRecord =>
  ({ id: 'p', room: 'kitchen', timestamp: 0, notes: '', aiStatus: 'complete', ...over }) as PhotoRecord;

const clean = photo({ aiFindingTitle: 'No Significant Issues Observed', aiFindingTitleEs: 'Sin Problemas' });
const failed = photo({ aiStatus: 'failed', aiError: 'AI analysis is unavailable.' });
const pending = photo({ aiStatus: 'pending_offline' });
const severe = photo({ aiFindingTitle: 'Exposed Wiring', aiSeverity: 'severe' });

/** Builds the real report sections and returns every piece of text printed. */
async function reportText(photos: PhotoRecord[], lang: 'en' | 'es'): Promise<string> {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const printed: string[] = [];
  const original = pdf.text.bind(pdf);
  pdf.text = ((text: string | string[], ...rest: unknown[]) => {
    printed.push(...[text].flat());
    return (original as (...a: unknown[]) => jsPDF)(text, ...rest);
  }) as typeof pdf.text;

  const ctx = {
    ...createPDFContext(pdf), pdf, companyProfile: getDefaultCompanyProfile(), companyLogo: null,
    customRoomMap: new Map(), sectionNumber: 0, tocEntries: [], language: lang,
    sectionPageNumbers: new Map(), tabbedPages: [],
  } as unknown as PDFContext;
  const inspection = { id: 'i', propertyAddress: '1 Main St', createdAt: 0, inspectorName: 'Pat' } as unknown as InspectionRecord;

  addAgentSummarySection(ctx, inspection, photos, lang);
  await addSummarySection(ctx, inspection, photos, ['kitchen'], lang);
  await addFindingsSection(ctx, inspection, photos, ['kitchen'], lang);
  return printed.join('\n');
}

describe('failed analysis in the printed report', () => {
  it.each<[string, PhotoRecord[]]>([
    ['every photo failed', [failed, failed]],
    ['one failed among clean photos', [clean, failed]],
    ['still pending', [pending]],
  ])('is never printed as satisfactory: %s', async (_name, photos) => {
    const en = await reportText(photos, 'en');
    expect(en).not.toMatch(/satisfactory/i);
    expect(en).toContain('Not Fully Assessed');
    expect(en).toMatch(/photos were not assessed/);

    const es = await reportText(photos, 'es');
    expect(es).not.toMatch(/satisfactori/i);
    expect(es).toContain('No Evaluado Totalmente');
  });

  it('keeps a serious finding visible and still says what was not assessed', async () => {
    expect(getAreaCondition([failed, severe])).toBe('severe');
    const text = await reportText([failed, severe], 'en');
    expect(text).toContain('Needs Attention');
    expect(text).toMatch(/1 of 2 photos were not assessed/);
  });

  it('prints satisfactory when every photo was assessed clean', async () => {
    const text = await reportText([clean], 'en');
    expect(text).toContain('generally satisfactory condition');
    expect(text).not.toMatch(/not assessed/i);
  });

  it('treats an area with no photos as not assessed', () => {
    expect(getAreaCondition([])).toBe('not_assessed');
  });
});
