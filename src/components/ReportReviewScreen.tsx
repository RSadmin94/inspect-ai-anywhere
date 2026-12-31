 import { useState, useEffect, useMemo } from 'react';
 import { 
   X, FileText, Download, ChevronDown, ChevronUp, MapPin, User, Calendar, 
   Building, AlertTriangle, CheckCircle, Clock, Camera, MessageSquare,
  Loader2, Eye, EyeOff, BookOpen, Mic, Pencil
 } from 'lucide-react';
import { PhotoRecord, InspectionRecord, Phrase, getAllPhrases, Category, Severity } from '@/lib/db';
 import { blobToDataUrl } from '@/lib/imageUtils';
 import { Language } from '@/lib/i18n';
 import { generateProfessionalReportPDF } from '@/lib/professionalReportPdf';
 import { cn } from '@/lib/utils';
 import { PhraseLibrary } from './PhraseLibrary';
import { useVoiceDictation } from '@/hooks/useVoiceDictation';
import { Textarea } from './ui/textarea';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { ImageLightbox } from './ImageLightbox';
import { getFindingProvenance, photoHasReportableFinding, provenanceLabel } from '@/lib/findingProvenance';
 
 interface ReportReviewScreenProps {
   isOpen: boolean;
   onClose: () => void;
   inspection: InspectionRecord | null;
   photos: PhotoRecord[];
   language: Language;
   t: (key: string) => string;
  onUpdateRoomNotes?: (room: string, notes: string) => Promise<void>;
  onUpdatePhoto?: (photoId: string, updates: Partial<PhotoRecord>) => Promise<void>;
  onRetryAnalysis?: (photoId: string) => Promise<void>;
 }
 
 type ReportLanguage = 'en' | 'es' | 'both';
type TabType = 'overview' | 'findings' | 'photos';
 
 const SEVERITY_ORDER: Severity[] = ['severe', 'moderate', 'minor'];
 const SEVERITY_COLORS: Record<Severity, string> = {
   severe: 'text-destructive',
   moderate: 'text-amber-500',
   minor: 'text-muted-foreground',
 };
 
export function ReportReviewScreen({ isOpen, onClose, inspection, photos, language, t, onUpdateRoomNotes, onUpdatePhoto, onRetryAnalysis }: ReportReviewScreenProps) {
   const [activeTab, setActiveTab] = useState<TabType>('overview');
   const [reportLanguage, setReportLanguage] = useState<ReportLanguage>('en');
   const [isGenerating, setIsGenerating] = useState(false);
   const [disclaimers, setDisclaimers] = useState<string[]>([]);
   const [showPhraseLibrary, setShowPhraseLibrary] = useState(false);
   const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
   const [includedPhotos, setIncludedPhotos] = useState<Set<string>>(new Set(photos.map(p => p.id)));
  const [editingRoom, setEditingRoom] = useState<string | null>(null);
  const [editNoteText, setEditNoteText] = useState('');
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [editFinding, setEditFinding] = useState<{
    title: string;
    description: string;
    severity: Severity;
    category: Category;
  }>({ title: '', description: '', severity: 'minor', category: 'general' });
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoRecord | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Sync includedPhotos when photos change
  useEffect(() => {
    setIncludedPhotos(new Set(photos.map(p => p.id)));
  }, [photos]);

  // Load full resolution image for lightbox
  useEffect(() => {
    if (lightboxPhoto) {
      blobToDataUrl(lightboxPhoto.fullImageBlob).then(url => {
        setLightboxUrl(url);
      });
    } else {
      setLightboxUrl(null);
    }
  }, [lightboxPhoto]);
  const [dictatingRoom, setDictatingRoom] = useState<string | null>(null);
  
  const {
    isListening,
    transcript,
    isSupported: voiceSupported,
    toggleListening,
    resetTranscript,
  } = useVoiceDictation(language);

  // Handle voice dictation completion
  useEffect(() => {
    if (!inspection || !isListening || !transcript || !dictatingRoom) return;
    const currentNote = inspection.roomNotes?.[dictatingRoom] || '';
    const newNote = currentNote ? `${currentNote} ${transcript}` : transcript;
    onUpdateRoomNotes?.(dictatingRoom, newNote);
    resetTranscript();
    setDictatingRoom(null);
  }, [inspection, isListening, transcript, dictatingRoom, onUpdateRoomNotes, resetTranscript]);
 
   // Load photo thumbnails
   useEffect(() => {
     photos.forEach(async (photo) => {
       if (!photoUrls[photo.id]) {
         const url = await blobToDataUrl(photo.thumbnailBlob);
         setPhotoUrls(prev => ({ ...prev, [photo.id]: url }));
       }
     });
   }, [photos]);
 
   // Statistics
   const stats = useMemo(() => {
     const analyzed = photos.filter(p => p.aiStatus === 'complete');
     const findings = photos.filter(photoHasReportableFinding);
     const failed = photos.filter(p => p.aiStatus === 'failed');
     const bySeverity = {
       severe: findings.filter(p => (p.aiSeverity || p.manualSeverity) === 'severe').length,
       moderate: findings.filter(p => (p.aiSeverity || p.manualSeverity) === 'moderate').length,
       minor: findings.filter(p => (p.aiSeverity || p.manualSeverity) === 'minor').length,
     };
     const byCategory = photos.reduce((acc, p) => {
       const cat = p.aiCategory || p.manualCategory || 'general';
       acc[cat] = (acc[cat] || 0) + 1;
       return acc;
     }, {} as Record<string, number>);
     
     return { analyzed: analyzed.length, findings: findings.length, failed: failed.length, bySeverity, byCategory };
   }, [photos]);
 
   // Group photos by room
   const photosByRoom = useMemo(() => {
     return photos.reduce((acc, photo) => {
       if (!acc[photo.room]) acc[photo.room] = [];
       acc[photo.room].push(photo);
       return acc;
     }, {} as Record<string, PhotoRecord[]>);
   }, [photos]);

  if (!inspection) return null;

   // Room notes
   const roomNotes = inspection?.roomNotes || {};
   const roomsWithNotes = Object.entries(roomNotes).filter(([_, notes]) => notes?.trim());
 
  const handleGenerate = async () => {
    setIsGenerating(true);
    try {
      const selectedPhotos = photos
        .filter(p => includedPhotos.has(p.id))
        .map((p, idx) => ({ ...p, reportOrder: idx, includeInReport: true }));

      const pdfBlob = await generateProfessionalReportPDF({
        inspection,
        photos: selectedPhotos,
        reportLanguage,
        disclaimers,
        roomOrder: Object.keys(photosByRoom),
        includeTableOfContents: true,
        includeIntroduction: true,
        includeConclusion: true,
      });
 
       const url = URL.createObjectURL(pdfBlob);
       const a = document.createElement('a');
       a.href = url;
       a.download = `inspection-${inspection.propertyAddress.replace(/[^a-z0-9]/gi, '-')}-${Date.now()}.pdf`;
       document.body.appendChild(a);
       a.click();
       document.body.removeChild(a);
       URL.revokeObjectURL(url);
       onClose();
     } catch (e) {
       console.error('Failed to generate PDF:', e);
     }
     setIsGenerating(false);
   };
 
   const togglePhoto = (photoId: string) => {
     setIncludedPhotos(prev => {
       const next = new Set(prev);
       if (next.has(photoId)) next.delete(photoId);
       else next.add(photoId);
       return next;
     });
   };
 
   const handleAddDisclaimer = (phrase: Phrase) => {
     const text = language === 'es' && phrase.textEs ? phrase.textEs : phrase.text;
     setDisclaimers(prev => [...prev, text]);
     setShowPhraseLibrary(false);
   };
 
   if (!isOpen) return null;
 
   const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
     { id: 'overview', label: t('overview'), icon: <FileText className="w-4 h-4" /> },
      { id: 'findings', label: `${t('findings')} & ${t('notes')}`, icon: <AlertTriangle className="w-4 h-4" /> },
     { id: 'photos', label: t('photos'), icon: <Camera className="w-4 h-4" /> },
   ];
 
   return (
     <div className="fixed inset-0 z-50 bg-background flex flex-col">
       {/* Header */}
       <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card">
         <div className="flex items-center gap-3">
           <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
             <FileText className="w-5 h-5 text-primary" />
           </div>
           <div>
             <h1 className="font-semibold">{t('reportReview')}</h1>
             <p className="text-xs text-muted-foreground truncate max-w-[200px]">
               {inspection.propertyAddress}
             </p>
           </div>
         </div>
         <button onClick={onClose} className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-muted">
           <X className="w-5 h-5" />
         </button>
       </div>
 
       {/* Tabs */}
       <div className="flex border-b border-border bg-card">
         {tabs.map(tab => (
           <button
             key={tab.id}
             onClick={() => setActiveTab(tab.id)}
             className={cn(
               "flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium transition-colors",
               activeTab === tab.id 
                 ? "text-primary border-b-2 border-primary" 
                 : "text-muted-foreground"
             )}
           >
             {tab.icon}
             <span className="hidden sm:inline">{tab.label}</span>
           </button>
         ))}
       </div>
 
       {/* Content */}
       <div className="flex-1 overflow-y-auto">
         {activeTab === 'overview' && (
           <div className="p-4 space-y-6">
             {/* Inspection Details */}
             <div className="bg-card rounded-xl p-4 border border-border">
               <h2 className="font-semibold mb-4">{t('inspectionDetails')}</h2>
               <div className="space-y-3">
                 <div className="flex items-center gap-3">
                   <MapPin className="w-4 h-4 text-muted-foreground" />
                   <span className="text-sm">{inspection.propertyAddress}</span>
                 </div>
                 {inspection.clientName && (
                   <div className="flex items-center gap-3">
                     <User className="w-4 h-4 text-muted-foreground" />
                     <span className="text-sm">{inspection.clientName}</span>
                   </div>
                 )}
                 {inspection.inspectorName && (
                   <div className="flex items-center gap-3">
                     <Building className="w-4 h-4 text-muted-foreground" />
                     <span className="text-sm">{inspection.inspectorName}</span>
                   </div>
                 )}
                 <div className="flex items-center gap-3">
                   <Calendar className="w-4 h-4 text-muted-foreground" />
                   <span className="text-sm">{new Date(inspection.createdAt).toLocaleDateString()}</span>
                 </div>
               </div>
             </div>
 
             {/* Statistics */}
             <div className="bg-card rounded-xl p-4 border border-border">
               <h2 className="font-semibold mb-4">{t('summary')}</h2>
               <div className="grid grid-cols-2 gap-4">
                 <div className="bg-muted/50 rounded-lg p-3 text-center">
                   <div className="text-2xl font-bold text-primary">{photos.length}</div>
                   <div className="text-xs text-muted-foreground">{t('totalPhotos')}</div>
                 </div>
                 <div className="bg-muted/50 rounded-lg p-3 text-center">
                   <div className="text-2xl font-bold text-primary">{stats.findings}</div>
                   <div className="text-xs text-muted-foreground">{t('findings')}</div>
                 </div>
               </div>
               
               {/* Severity breakdown */}
               <div className="mt-4 space-y-2">
                 <div className="flex items-center justify-between text-sm">
                   <span className="flex items-center gap-2">
                     <span className="w-3 h-3 rounded-full bg-destructive" />
                     {t('severe')}
                   </span>
                   <span className="font-medium">{stats.bySeverity.severe}</span>
                 </div>
                 <div className="flex items-center justify-between text-sm">
                   <span className="flex items-center gap-2">
                     <span className="w-3 h-3 rounded-full bg-amber-500" />
                     {t('moderate')}
                   </span>
                   <span className="font-medium">{stats.bySeverity.moderate}</span>
                 </div>
                 <div className="flex items-center justify-between text-sm">
                   <span className="flex items-center gap-2">
                     <span className="w-3 h-3 rounded-full bg-muted-foreground" />
                     {t('minor')}
                   </span>
                   <span className="font-medium">{stats.bySeverity.minor}</span>
                 </div>
               </div>
             </div>
 
             {/* Language Selection */}
             <div className="bg-card rounded-xl p-4 border border-border">
               <h2 className="font-semibold mb-3">{t('reportLanguage')}</h2>
               <div className="grid grid-cols-3 gap-2">
                 {(['en', 'es', 'both'] as ReportLanguage[]).map(lang => (
                   <button
                     key={lang}
                     onClick={() => setReportLanguage(lang)}
                     className={cn(
                       "py-2 px-3 rounded-lg text-sm font-medium transition-colors",
                       reportLanguage === lang
                         ? "bg-primary text-primary-foreground"
                         : "bg-muted text-muted-foreground"
                     )}
                   >
                     {lang === 'en' ? t('english') : lang === 'es' ? t('spanish') : t('both')}
                   </button>
                 ))}
               </div>
             </div>
           </div>
         )}
 
         {activeTab === 'findings' && (
           <div className="p-4 space-y-4">
              {/* Findings & Notes grouped by Room */}
              {Object.entries(photosByRoom).map(([room, roomPhotos]) => {
                const roomFindings = roomPhotos.filter(photoHasReportableFinding);
                const roomFailed = roomPhotos.filter(p => p.aiStatus === 'failed' && !p.manualTitle);
                const roomNote = roomNotes[room];
                
                if (roomFindings.length === 0 && roomFailed.length === 0 && !roomNote?.trim()) return null;
                
                return (
                  <div key={room} className="bg-card rounded-xl border border-border overflow-hidden">
                    <div className="flex items-center justify-between p-3 bg-muted/50">
                      <span className="font-medium">{t(room)}</span>
                       <div className="flex items-center gap-2">
                         {roomFindings.length > 0 && (
                           <span className="text-xs text-muted-foreground">
                             {roomFindings.length} {t('findings').toLowerCase()}
                           </span>
                         )}
                         {voiceSupported && (
                           <button
                             onClick={() => {
                               if (isListening && dictatingRoom === room) {
                                 toggleListening();
                               } else if (!isListening) {
                                 setDictatingRoom(room);
                                 toggleListening();
                               }
                             }}
                             className={cn(
                               "w-9 h-9 flex items-center justify-center rounded-full transition-all",
                               isListening && dictatingRoom === room
                                 ? "bg-destructive text-destructive-foreground animate-pulse"
                                 : "hover:bg-muted text-muted-foreground"
                             )}
                           >
                              <Mic className="w-5 h-5" />
                           </button>
                         )}
                         <button
                           onClick={() => {
                             setEditingRoom(room);
                             setEditNoteText(roomNote || '');
                           }}
                           className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-muted"
                         >
                           <Pencil className="w-5 h-5 text-muted-foreground" />
                         </button>
                       </div>
                    </div>
                    
                    <div className="p-3 space-y-3">
                      {/* Room Note */}
                       {editingRoom === room ? (
                         <div className="space-y-2">
                           <Textarea
                             value={editNoteText}
                             onChange={(e) => setEditNoteText(e.target.value)}
                             placeholder={t('addNotes')}
                             className="min-h-[80px] text-sm"
                           />
                           <div className="flex gap-2 justify-end">
                             <button
                               onClick={() => setEditingRoom(null)}
                               className="px-3 py-1.5 text-xs rounded-lg bg-muted text-muted-foreground"
                             >
                               {t('cancel')}
                             </button>
                             <button
                               onClick={async () => {
                                 await onUpdateRoomNotes?.(room, editNoteText);
                                 setEditingRoom(null);
                               }}
                               className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground"
                             >
                               {t('save')}
                             </button>
                           </div>
                         </div>
                       ) : roomNote?.trim() ? (
                         <div className="bg-muted/30 rounded-lg p-3 border-l-2 border-primary">
                           <p className="text-sm text-muted-foreground">{roomNote}</p>
                         </div>
                       ) : (
                         <button
                           onClick={() => {
                             setEditingRoom(room);
                             setEditNoteText('');
                           }}
                           className="w-full text-left text-sm text-muted-foreground italic bg-muted/20 rounded-lg p-3 hover:bg-muted/40 transition-colors"
                         >
                           + {t('addNotes')}
                         </button>
                      )}
                      
                      {/* Room Findings */}
                      {roomFindings.map(photo => {
                        const severity = photo.aiSeverity || photo.manualSeverity;
                        const title = photo.manualTitle || (photo.aiStatus === 'complete' ? photo.aiFindingTitle : '') || '';
                        const description = photo.manualDescription || (photo.aiStatus === 'complete' ? photo.aiDescription : '') || '';
                        const category = photo.manualCategory || photo.aiCategory || 'general';
                        
                        if (editingPhotoId === photo.id) {
                          return (
                            <div key={photo.id} className="bg-muted/30 rounded-lg p-3 space-y-3">
                              <div className="flex gap-3">
                                {photoUrls[photo.id] && (
                                  <img 
                                    src={photoUrls[photo.id]} 
                                    className="w-16 h-16 rounded-lg object-cover flex-shrink-0 cursor-pointer"
                                    onClick={() => setLightboxPhoto(photo)}
                                  />
                                )}
                                <div className="flex-1 space-y-2">
                                  <Input
                                    value={editFinding.title}
                                    onChange={(e) => setEditFinding(prev => ({ ...prev, title: e.target.value }))}
                                    placeholder={t('findingTitle')}
                                    className="text-sm"
                                  />
                                  <Textarea
                                    value={editFinding.description}
                                    onChange={(e) => setEditFinding(prev => ({ ...prev, description: e.target.value }))}
                                    placeholder={t('description')}
                                    className="min-h-[60px] text-sm"
                                  />
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <Select
                                  value={editFinding.severity}
                                  onValueChange={(v) => setEditFinding(prev => ({ ...prev, severity: v as Severity }))}
                                >
                                  <SelectTrigger className="flex-1 h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="minor">{t('minor')}</SelectItem>
                                    <SelectItem value="moderate">{t('moderate')}</SelectItem>
                                    <SelectItem value="severe">{t('severe')}</SelectItem>
                                  </SelectContent>
                                </Select>
                                <Select
                                  value={editFinding.category}
                                  onValueChange={(v) => setEditFinding(prev => ({ ...prev, category: v as Category }))}
                                >
                                  <SelectTrigger className="flex-1 h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="general">{t('general')}</SelectItem>
                                    <SelectItem value="roofing">{t('roofing')}</SelectItem>
                                    <SelectItem value="plumbing">{t('plumbing')}</SelectItem>
                                    <SelectItem value="electrical">{t('electrical')}</SelectItem>
                                    <SelectItem value="hvac">{t('hvac')}</SelectItem>
                                    <SelectItem value="foundation">{t('foundation')}</SelectItem>
                                    <SelectItem value="safety">{t('safety')}</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="flex gap-2 justify-end">
                                <button
                                  onClick={() => setEditingPhotoId(null)}
                                  className="px-3 py-1.5 text-xs rounded-lg bg-muted text-muted-foreground"
                                >
                                  {t('cancel')}
                                </button>
                                <button
                                  onClick={async () => {
                                    await onUpdatePhoto?.(photo.id, {
                                      manualTitle: editFinding.title,
                                      manualDescription: editFinding.description,
                                      manualSeverity: editFinding.severity,
                                      manualCategory: editFinding.category,
                                      findingProvenance: photo.findingProvenance === 'demo' ? 'demo' : 'manual',
                                    });
                                    setEditingPhotoId(null);
                                  }}
                                  className="px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground"
                                >
                                  {t('save')}
                                </button>
                              </div>
                            </div>
                          );
                        }
                        
                        return (
                          <div key={photo.id} className="flex gap-3 group">
                            {photoUrls[photo.id] && (
                              <img 
                                src={photoUrls[photo.id]} 
                                className="w-16 h-16 rounded-lg object-cover flex-shrink-0 cursor-pointer hover:ring-2 hover:ring-primary transition-all"
                                onClick={() => setLightboxPhoto(photo)}
                              />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 justify-between">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className={cn("w-2 h-2 rounded-full flex-shrink-0", {
                                    'bg-destructive': severity === 'severe',
                                    'bg-amber-500': severity === 'moderate',
                                    'bg-muted-foreground': severity === 'minor',
                                  })} />
                                  <h4 className="font-medium text-sm truncate">
                                    {title}
                                  </h4>
                                </div>
                                <button
                                  onClick={() => {
                                    setEditingPhotoId(photo.id);
                                    setEditFinding({
                                      title,
                                      description,
                                      severity: severity || 'minor',
                                      category,
                                    });
                                  }}
                                  className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-muted opacity-0 group-hover:opacity-100 transition-opacity"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                                </button>
                              </div>
                              <p className="text-xs text-muted-foreground line-clamp-2 mt-1">
                                {description}
                              </p>
                              <div className="flex items-center gap-2 mt-2">
                                {severity && (
                                  <span className={cn("text-xs px-2 py-0.5 rounded capitalize", SEVERITY_COLORS[severity], "bg-muted")}>
                                    {t(severity)}
                                  </span>
                                )}
                                <span className="text-xs bg-muted px-2 py-0.5 rounded">
                                  {t(photo.aiCategory || photo.manualCategory || 'general')}
                                </span>
                                <span className="text-xs bg-muted px-2 py-0.5 rounded">
                                  {t('provenance')}: {provenanceLabel(getFindingProvenance(photo), language === 'es' ? 'es' : 'en')}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {roomFailed.map(photo => (
                        <div key={`failed-${photo.id}`} className="flex items-center justify-between gap-3 bg-destructive/10 rounded-lg p-3">
                          <div>
                            <p className="text-sm font-medium text-destructive">{t('aiFailed')}</p>
                            <p className="text-xs text-destructive/80">{photo.aiError || t('analysisFailedVisible')}</p>
                          </div>
                          {onRetryAnalysis && (
                            <button
                              onClick={() => onRetryAnalysis(photo.id)}
                              className="px-3 py-1.5 text-xs rounded-lg bg-destructive text-destructive-foreground"
                            >
                              {t('retryAnalysis')}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
              
              {stats.findings === 0 && stats.failed === 0 && roomsWithNotes.length === 0 && (
               <div className="text-center py-12 text-muted-foreground">
                 <CheckCircle className="w-12 h-12 mx-auto mb-3 opacity-50" />
                 <p>{t('noFindingsYet')}</p>
               </div>
             )}

              {/* Disclaimers Section */}
              <div className="bg-card rounded-xl p-4 border border-border">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-semibold">{t('disclaimers')}</h2>
                  <button
                    onClick={() => setShowPhraseLibrary(true)}
                    className="text-xs text-primary flex items-center gap-1"
                  >
                    <BookOpen className="w-3 h-3" />
                    {t('addFromLibrary')}
                  </button>
                </div>
                {disclaimers.length > 0 ? (
                  <div className="space-y-2">
                    {disclaimers.map((text, idx) => (
                      <div key={idx} className="bg-muted/50 rounded-lg p-3 flex items-start gap-2">
                        <p className="flex-1 text-sm">{text}</p>
                        <button
                          onClick={() => setDisclaimers(prev => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-muted-foreground hover:text-destructive"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground italic">{t('noDisclaimers')}</p>
                )}
              </div>
           </div>
         )}
 
         {activeTab === 'photos' && (
           <div className="p-4 space-y-4">
             {Object.entries(photosByRoom).map(([room, roomPhotos]) => (
               <div key={room} className="bg-card rounded-xl border border-border overflow-hidden">
                 <div className="flex items-center justify-between p-3 bg-muted/50">
                   <span className="font-medium">{t(room)}</span>
                   <span className="text-xs text-muted-foreground">
                     {roomPhotos.filter(p => includedPhotos.has(p.id)).length}/{roomPhotos.length}
                   </span>
                 </div>
                 <div className="p-3 grid grid-cols-4 gap-2">
                   {roomPhotos.map(photo => (
                      <div
                       key={photo.id}
                       className={cn(
                          "relative aspect-square rounded-lg overflow-hidden border-2 transition-all cursor-pointer",
                         includedPhotos.has(photo.id) ? "border-primary" : "border-transparent opacity-40"
                       )}
                     >
                       {photoUrls[photo.id] && (
                          <img 
                            src={photoUrls[photo.id]} 
                            className="w-full h-full object-cover"
                            onClick={() => setLightboxPhoto(photo)}
                          />
                       )}
                       {!includedPhotos.has(photo.id) && (
                         <div className="absolute inset-0 bg-background/50 flex items-center justify-center">
                           <EyeOff className="w-4 h-4" />
                         </div>
                       )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePhoto(photo.id);
                          }}
                          className="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-background/80 flex items-center justify-center"
                        >
                          {includedPhotos.has(photo.id) ? (
                            <Eye className="w-3 h-3 text-primary" />
                          ) : (
                            <EyeOff className="w-3 h-3 text-muted-foreground" />
                          )}
                        </button>
                      </div>
                   ))}
                 </div>
               </div>
             ))}
           </div>
         )}
       </div>
 
       {/* Generate Button */}
       <div className="p-4 border-t border-border bg-card safe-bottom">
         <button
           onClick={handleGenerate}
           disabled={isGenerating || includedPhotos.size === 0}
           className="w-full h-14 bg-primary text-primary-foreground rounded-xl font-semibold text-lg flex items-center justify-center gap-2 disabled:opacity-50"
         >
           {isGenerating ? (
             <>
               <Loader2 className="w-5 h-5 animate-spin" />
               {t('generating')}
             </>
           ) : (
             <>
               <Download className="w-5 h-5" />
               {t('downloadPdf')} ({includedPhotos.size} {t('photos')})
             </>
           )}
         </button>
       </div>
 
       {showPhraseLibrary && (
         <PhraseLibrary
           isOpen={true}
           onClose={() => setShowPhraseLibrary(false)}
           onSelect={handleAddDisclaimer}
           language={language}
           t={t}
           filterCategory="disclaimer"
         />
       )}

        {/* Image Lightbox */}
        <ImageLightbox
          imageUrl={lightboxUrl || ''}
          isOpen={!!lightboxPhoto && !!lightboxUrl}
          onClose={() => setLightboxPhoto(null)}
        />
     </div>
   );
 }