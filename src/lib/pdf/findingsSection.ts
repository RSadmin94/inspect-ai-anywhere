import { PDFContext, FindingStatus, severityToStatus, findingStatusLabels, findingStatusColors } from './reportTypes';
import { PhotoRecord, InspectionRecord } from '@/lib/db';
import { Language, translations } from '@/lib/i18n';
import { blobToDataUrl } from '@/lib/imageUtils';
import { drawSectionHeader, drawSubsectionHeader, checkNewPage, addPageFooter, getRoomName, addTocEntry } from './pdfUtils';
import { sectionDisclaimers, roomToSection, severityToCondition, getConditionLabel } from '@/lib/reportConfig';
import { addPageHeaderWithTabs, roomToTabId, checkNewPageWithHeader } from './pageHeader';
import { getFindingProvenance, hasCompletedAiFinding, hasManualFinding, provenanceLabel } from '@/lib/findingProvenance';

async function drawPhoto(ctx: PDFContext, photo: PhotoRecord, lang: Language): Promise<void> {
  const { pdf, margin, contentWidth } = ctx;
  
  checkNewPage(ctx, 50);
  
  // Photo image
  try {
    const imageBlob = photo.annotatedImageBlob || photo.thumbnailBlob;
    const imageUrl = await blobToDataUrl(imageBlob);
    pdf.addImage(imageUrl, 'JPEG', margin, ctx.yPos, 35, 26);
  } catch {
    pdf.setFillColor(240, 240, 240);
    pdf.rect(margin, ctx.yPos, 35, 26, 'F');
    pdf.setFontSize(8);
    pdf.text('Image unavailable', margin + 5, ctx.yPos + 13);
  }

  const textX = margin + 40;
  let textY = ctx.yPos + 4;

  // Finding title
  const useAiFinding = hasCompletedAiFinding(photo) && !hasManualFinding(photo);
  const title = lang === 'es'
    ? (photo.manualTitleEs || (useAiFinding ? photo.aiFindingTitleEs : undefined) || photo.manualTitle || (useAiFinding ? photo.aiFindingTitle : undefined))
    : (photo.manualTitle || (useAiFinding ? photo.aiFindingTitle : undefined) || photo.manualTitleEs || (useAiFinding ? photo.aiFindingTitleEs : undefined));

  if (title) {
    pdf.setFontSize(10);
    pdf.setFont('helvetica', 'bold');
    pdf.text(title, textX, textY);
    textY += 5;
  }

  // Status label with color
  const severity = photo.manualSeverity || (useAiFinding ? photo.aiSeverity : undefined);
  if (severity) {
    const status = severityToStatus(severity);
    const statusLabel = findingStatusLabels[status][lang];
    const statusColor = findingStatusColors[status];
    
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'bold');
    pdf.setFillColor(statusColor[0], statusColor[1], statusColor[2]);
    
    // Draw status badge
    const badgeWidth = pdf.getTextWidth(statusLabel) + 6;
    pdf.roundedRect(textX, textY - 3, badgeWidth, 5, 1, 1, 'F');
    
    pdf.setTextColor(255, 255, 255);
    pdf.text(statusLabel, textX + 3, textY);
    pdf.setTextColor(0);
    textY += 7;
  }

  // Category
  const category = photo.manualCategory || (useAiFinding ? photo.aiCategory : undefined);
  if (category) {
    const categoryKey = category as keyof typeof translations.en;
    const categoryText = translations[lang][categoryKey] || category;
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100);
    pdf.text(`Category: ${categoryText}`, textX, textY);
    textY += 4;
    pdf.setTextColor(0);
  }

  const provenance = getFindingProvenance(photo);
  if (provenance && (hasManualFinding(photo) || useAiFinding)) {
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100);
    const sourceLabel = lang === 'es' ? 'Origen:' : 'Source:';
    pdf.text(`${sourceLabel} ${provenanceLabel(provenance, lang === 'es' ? 'es' : 'en')}`, textX, textY);
    textY += 4;
    pdf.setTextColor(0);
  }

  if (photo.aiStatus === 'failed' && !hasManualFinding(photo)) {
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'italic');
    pdf.setTextColor(180, 40, 40);
    pdf.text(lang === 'es' ? 'Análisis fallido — sin hallazgo' : 'Analysis failed — no finding', textX, textY);
    pdf.setTextColor(0);
    textY += 4;
  }

  // Observation/Description (What is visible)
  const desc = lang === 'es'
    ? (photo.manualDescriptionEs || (useAiFinding ? photo.aiDescriptionEs : undefined) || photo.manualDescription || (useAiFinding ? photo.aiDescription : undefined))
    : (photo.manualDescription || (useAiFinding ? photo.aiDescription : undefined));

  if (desc) {
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'bold');
    const obsLabel = lang === 'es' ? 'Observación:' : 'Observation:';
    pdf.text(obsLabel, textX, textY);
    textY += 4;
    
    pdf.setFont('helvetica', 'normal');
    const descLines = pdf.splitTextToSize(desc, contentWidth - 45);
    for (let i = 0; i < Math.min(descLines.length, 3); i++) {
      pdf.text(descLines[i], textX, textY);
      textY += 3.5;
    }
  }

  // Recommendation (What to do next)
  const rec = lang === 'es'
    ? (photo.manualRecommendationEs || (useAiFinding ? photo.aiRecommendationEs : undefined) || photo.manualRecommendation || (useAiFinding ? photo.aiRecommendation : undefined))
    : (photo.manualRecommendation || (useAiFinding ? photo.aiRecommendation : undefined));

  if (rec) {
    textY += 2;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    const recLabel = lang === 'es' ? 'Recomendación:' : 'Recommendation:';
    pdf.text(recLabel, textX, textY);
    textY += 4;
    
    pdf.setFont('helvetica', 'italic');
    const recLines = pdf.splitTextToSize(rec, contentWidth - 45);
    for (let i = 0; i < Math.min(recLines.length, 2); i++) {
      pdf.text(recLines[i], textX, textY);
      textY += 3.5;
    }
  }

  ctx.yPos += 35;
}

export async function addFindingsSection(
  ctx: PDFContext,
  inspection: InspectionRecord,
  photos: PhotoRecord[],
  roomOrder: string[],
  lang: Language
): Promise<void> {
  const { pdf, margin, contentWidth } = ctx;
  
  // Group photos by room first to determine sections
  const groupedByRoom = new Map<string, PhotoRecord[]>();
  for (const room of roomOrder) {
    groupedByRoom.set(room, []);
  }
  for (const photo of photos) {
    const existing = groupedByRoom.get(photo.room) || [];
    existing.push(photo);
    groupedByRoom.set(photo.room, existing);
  }
  
  // Group rooms by their tab section
  const roomsByTab = new Map<string, string[]>();
  for (const [room, roomPhotos] of groupedByRoom) {
    if (roomPhotos.length === 0) continue;
    const tabId = roomToTabId(room);
    const existing = roomsByTab.get(tabId) || [];
    existing.push(room);
    roomsByTab.set(tabId, existing);
  }
  
  let systemNumber = 0;
  
  // Iterate through each section (tab)
  for (const [tabId, rooms] of roomsByTab) {
    // Start new page for each major section with header tabs
    ctx.pdf.addPage();
    ctx.pageNumber++;
    ctx.yPos = ctx.margin;
    
    // Register this section's page number for clickable navigation
    if (!ctx.sectionPageNumbers.has(tabId)) {
      ctx.sectionPageNumbers.set(tabId, ctx.pageNumber);
    }
    
    // Add tabbed header for this section
    addPageHeaderWithTabs(ctx, inspection, tabId, lang);
    
    // Add to TOC
    const sectionTitle = lang === 'es' 
      ? (tabId === 'summary' ? 'RESUMEN' : tabId.toUpperCase())
      : tabId.toUpperCase();
    addTocEntry(ctx, sectionTitle, 1);
    
    // Process each room in this section
    for (const room of rooms) {
      const roomPhotos = groupedByRoom.get(room) || [];
      if (roomPhotos.length === 0) continue;
      
      systemNumber++;
      const sectionInfo = roomToSection[room] || { section: 'interior', title: { en: room, es: room } };
      const disclaimer = sectionDisclaimers[sectionInfo.section];
      
      // Check if we need a new page (with header)
      checkNewPageWithHeader(ctx, inspection, tabId, lang, 50);
      
      // Add to ToC at level 2
      const roomName = getRoomName(room, lang, ctx.customRoomMap);
      addTocEntry(ctx, `  ${roomName}`, 2);
      
      // System header with background
      pdf.setFillColor(230, 240, 250);
      pdf.rect(margin, ctx.yPos - 2, contentWidth, 12, 'F');
      
      pdf.setFontSize(13);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`${systemNumber}. ${roomName}`, margin + 3, ctx.yPos + 6);
      ctx.yPos += 16;
      
      // System overview
      pdf.setFontSize(10);
      pdf.setFont('helvetica', 'bold');
      const overviewLabel = lang === 'es' ? 'Resumen del Sistema' : 'System Overview';
      pdf.text(overviewLabel, margin, ctx.yPos);
      ctx.yPos += 6;
      
      // General condition based on findings
      const severities = roomPhotos.map(p => p.manualSeverity || (hasCompletedAiFinding(p) ? p.aiSeverity : undefined)).filter(Boolean);
      let generalCondition = lang === 'es' ? 'Satisfactorio' : 'Satisfactory';
      if (severities.some(s => s === 'severe')) {
        generalCondition = lang === 'es' ? 'Deficiente' : 'Deficient';
      } else if (severities.some(s => s === 'moderate')) {
        generalCondition = lang === 'es' ? 'Marginal' : 'Marginal';
      }
      
      pdf.setFontSize(9);
      pdf.setFont('helvetica', 'normal');
      const conditionLabel = lang === 'es' ? 'Condición General:' : 'General Condition:';
      pdf.text(`${conditionLabel} ${generalCondition}`, margin, ctx.yPos);
      ctx.yPos += 5;
      
      const itemsLabel = lang === 'es' ? 'Elementos Documentados:' : 'Items Documented:';
      pdf.text(`${itemsLabel} ${roomPhotos.length}`, margin, ctx.yPos);
      ctx.yPos += 8;
      
      // Section disclaimer (once per section)
      if (disclaimer) {
        pdf.setFontSize(8);
        pdf.setFont('helvetica', 'italic');
        pdf.setTextColor(80);
        const disclaimerLines = pdf.splitTextToSize(disclaimer[lang], contentWidth);
        for (let i = 0; i < Math.min(disclaimerLines.length, 3); i++) {
          checkNewPageWithHeader(ctx, inspection, tabId, lang, 6);
          pdf.text(disclaimerLines[i], margin, ctx.yPos);
          ctx.yPos += 3.5;
        }
        pdf.setTextColor(0);
        ctx.yPos += 5;
      }
      
      // Observations header
      pdf.setFontSize(10);
      pdf.setFont('helvetica', 'bold');
      const obsHeader = lang === 'es' ? 'Observaciones y Hallazgos' : 'Observations & Findings';
      pdf.text(obsHeader, margin, ctx.yPos);
      ctx.yPos += 8;
      
      // Photos in this room (max 10 per room as per spec)
      let findingNumber = 0;
      for (const photo of roomPhotos.slice(0, 10)) {
        findingNumber++;
        
        // Finding subheader
        const findingTitle = lang === 'es'
          ? (photo.manualTitleEs || (hasCompletedAiFinding(photo) ? photo.aiFindingTitleEs : undefined) || photo.manualTitle || (hasCompletedAiFinding(photo) ? photo.aiFindingTitle : undefined) || (photo.aiStatus === 'failed' ? 'Análisis fallido' : 'Observación'))
          : (photo.manualTitle || (hasCompletedAiFinding(photo) ? photo.aiFindingTitle : undefined) || (photo.aiStatus === 'failed' ? 'Analysis failed' : 'Observation'));
        
        // Check for new page with header before drawing
        checkNewPageWithHeader(ctx, inspection, tabId, lang, 50);
        
        drawSubsectionHeader(ctx, `${systemNumber}.${findingNumber}`, findingTitle);
        
        // Draw the photo with all details
        await drawPhoto(ctx, photo, lang);
        
        // Comments/Notes
        if (photo.notes) {
          pdf.setFontSize(8);
          pdf.setFont('helvetica', 'bold');
          const commentsLabel = lang === 'es' ? 'Comentarios:' : 'Comments:';
          pdf.text(commentsLabel, margin, ctx.yPos);
          ctx.yPos += 4;
          
          pdf.setFont('helvetica', 'normal');
          const noteLines = pdf.splitTextToSize(photo.notes, contentWidth);
          for (const line of noteLines.slice(0, 2)) {
            checkNewPageWithHeader(ctx, inspection, tabId, lang, 5);
            pdf.text(line, margin, ctx.yPos);
            ctx.yPos += 3.5;
          }
          ctx.yPos += 3;
        }
      }
      
      ctx.yPos += 5;
    }
    
    addPageFooter(ctx);
  }
}
