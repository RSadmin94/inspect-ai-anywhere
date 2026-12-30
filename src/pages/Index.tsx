import { useState, useCallback } from 'react';
import { useEffect } from 'react';
import { useLanguage } from '@/hooks/useLanguage';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useLicense } from '@/hooks/useLicense';
import { useInspection } from '@/hooks/useInspection';
import { PhotoRecord, InspectionType, getPhoto } from '@/lib/db';
import { analyzePhoto, analyzeAllPending } from '@/lib/aiAnalysis';
import { retryFailedAnalysis } from '@/lib/offlineSyncQueue';
import { loadDemoInspection } from '@/lib/demoData';

import { NewInspectionForm } from '@/components/NewInspectionForm';
import { WelcomePage, hasCompletedOnboarding } from '@/components/WelcomePage';
import { StatusBar } from '@/components/StatusBar';
import { InspectionHeader } from '@/components/InspectionHeader';
import { CameraCapture } from '@/components/CameraCapture';
import { PhotoGallery } from '@/components/PhotoGallery';
import { PhotoDetailPanel } from '@/components/PhotoDetailPanel';
import { ReportBuilder } from '@/components/ReportBuilder';
import { ReportReviewScreen } from '@/components/ReportReviewScreen';
import { QuickCaptureMode } from '@/components/QuickCaptureMode';
import { SideMenu } from '@/components/SideMenu';
import { AppSidebar } from '@/components/AppSidebar';
import { DashboardHub } from '@/components/DashboardHub';
import { RoomSelector } from '@/components/RoomSelector';
import { CompanyProfileSettings } from '@/components/CompanyProfileSettings';
import { ConfigWarningBanner } from '@/components/ConfigWarningBanner';
import { toast } from 'sonner';
import { seedDefaultData } from '@/lib/defaultData';
import { X } from 'lucide-react';

type Page = 'dashboard' | 'inspection' | 'reports' | 'settings';

export default function Index() {
  const { language, toggleLanguage, t, isLoaded } = useLanguage();
  const isOnline = useOnlineStatus();
  const { effectivePermissions } = useLicense();
  const {
    inspection,
    photos,
    isLoading,
    startInspection,
    capturePhoto,
    updatePhoto,
    deletePhoto,
    updatePhotoWithAI,
    finishInspection,
    refreshPhotos,
    loadInspection,
    appendRoomNotes,
    clearRoomNotes,
    updateRoomNotes,
  } = useInspection();

  const [selectedPhoto, setSelectedPhoto] = useState<PhotoRecord | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [isAnalyzingAll, setIsAnalyzingAll] = useState(false);
   const [showQuickCapture, setShowQuickCapture] = useState(false);
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [showNewInspectionForm, setShowNewInspectionForm] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState('other');
  const [showWelcome, setShowWelcome] = useState(() => !hasCompletedOnboarding());

  const handleDictation = useCallback(async (text: string, room: string) => {
    await appendRoomNotes(room, text);
    toast.success(`${t(room as any)}: "${text.slice(0, 25)}${text.length > 25 ? '...' : ''}"`);
  }, [appendRoomNotes, t]);

  const handleClearRoomNotes = useCallback(async (room: string) => {
    await clearRoomNotes(room);
    toast.success(`${t(room as any)} notes cleared`);
  }, [clearRoomNotes, t]);

  // Seed default data on first load
  useEffect(() => {
    seedDefaultData().catch(console.error);
  }, []);

  const pendingCount = (photos ?? []).filter(p => p.aiStatus === 'pending_offline' || p.aiStatus === 'failed').length;

  const handleCapture = useCallback(async (blob: Blob) => {
     const newPhoto = await capturePhoto(blob, selectedRoom);
    if (newPhoto) {
      toast.success(t('photoSaved'));
      
      // Auto-analyze if online and licensed for AI
      if (isOnline && newPhoto && effectivePermissions.allowAI) {
        try {
          await analyzePhoto(newPhoto.id, true, language);
          await refreshPhotos();
        } catch (e) {
          console.error('Auto-analysis failed:', e);
          await refreshPhotos();
          toast.error(t('analysisFailedVisible'));
        }
      }
    }
  }, [capturePhoto, isOnline, effectivePermissions.allowAI, language, t, refreshPhotos, selectedRoom]);

   const handleQuickCapture = useCallback(async (blob: Blob, room: string) => {
     const newPhoto = await capturePhoto(blob, room);
     if (newPhoto) {
       toast.success(t('photoSaved'));
       
       if (isOnline && newPhoto && effectivePermissions.allowAI) {
        try {
          await analyzePhoto(newPhoto.id, true, language);
          await refreshPhotos();
        } catch (e) {
          console.error('Auto-analysis failed:', e);
          await refreshPhotos();
          toast.error(t('analysisFailedVisible'));
        }
       }
     }
   }, [capturePhoto, isOnline, effectivePermissions.allowAI, language, t, refreshPhotos]);

  const handleSelectPhoto = useCallback((photo: PhotoRecord) => {
    setSelectedPhoto(photo);
  }, []);

  const handleUpdatePhoto = useCallback(async (photoId: string, updates: Partial<PhotoRecord>) => {
    await updatePhoto(photoId, updates);
    const updated = (photos ?? []).find(p => p.id === photoId);
    if (updated) {
      setSelectedPhoto({ ...updated, ...updates });
    }
    toast.success(t('photoSaved'));
  }, [updatePhoto, photos, t]);

  const handleDeletePhoto = useCallback(async (photoId: string) => {
    await deletePhoto(photoId);
    toast.success(t('photoDeleted'));
  }, [deletePhoto, t]);

  const handleAnalyzePhoto = useCallback(async (photoId: string) => {
    if (!effectivePermissions.allowAI) {
      toast.error(t('licenseTierBlocked'));
      return;
    }
    
    try {
      const current = (photos ?? []).find(p => p.id === photoId);
      if (current?.aiStatus === 'failed') {
        await retryFailedAnalysis(photoId, language, async (id, lang) => {
          await analyzePhoto(id, true, lang);
        });
      } else {
        await analyzePhoto(photoId, true, language);
      }
      await refreshPhotos();
      const refreshed = await getPhoto(photoId);
      if (refreshed) setSelectedPhoto(refreshed);
    } catch (e) {
      await refreshPhotos();
      const refreshed = await getPhoto(photoId);
      if (refreshed) setSelectedPhoto(refreshed);
      toast.error(t('analysisFailedVisible'));
    }
  }, [effectivePermissions.allowAI, language, refreshPhotos, photos, t]);

  const handleAnalyzeAllPending = useCallback(async () => {
    if (!isOnline || isAnalyzingAll) return;
    if (!effectivePermissions.allowAI) {
      toast.error(t('licenseTierBlocked'));
      return;
    }
    
    setIsAnalyzingAll(true);
    setShowMenu(false);
    
    try {
      const result = await analyzeAllPending(photos, (completed, total) => {
        toast.info(`${t('aiAnalyzing')} ${completed}/${total}...`);
      }, language);
      await refreshPhotos();
      if (result.failed > 0) {
        toast.error(t('analysisFailedVisible'));
      } else {
        toast.success(t('allPhotosAnalyzed'));
      }
    } catch (e) {
      await refreshPhotos();
      toast.error(t('analysisFailedVisible'));
    }
    
    setIsAnalyzingAll(false);
  }, [isOnline, isAnalyzingAll, effectivePermissions.allowAI, language, photos, refreshPhotos, t]);

  const handleNewInspection = useCallback(() => {
    if (!effectivePermissions.allowCreateNew) {
      toast.error(t('licenseTierBlocked'));
      return;
    }
    setShowMenu(false);
    setShowNewInspectionForm(true);
  }, [effectivePermissions.allowCreateNew, t]);

  const handleFinish = useCallback(async () => {
    await finishInspection();
    setShowMenu(false);
    setShowReport(true);
  }, [finishInspection]);

   const handleStartInspection = useCallback(async (
     address: string,
     inspectorName?: string,
     clientName?: string,
     inspectionType?: InspectionType
   ) => {
     return startInspection(address, inspectorName, clientName, inspectionType);
   }, [startInspection]);

  const handleFilesSelected = useCallback(async (files: File[]) => {
    if (!inspection) {
      toast.error(t('pleaseCreateInspectionFirst'));
      return;
    }
    
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const blob = new Blob([file], { type: file.type });
        await handleCapture(blob);
      }
    }
  }, [inspection, handleCapture, t]);

  const handlePageChange = useCallback((page: Page) => {
    if (page === 'reports') {
      setShowReport(true);
    } else {
      setCurrentPage(page);
    }
  }, []);

  const handleLoadDemo = useCallback(async () => {
    try {
      const { inspection: demoInspection } = await loadDemoInspection();
      await loadInspection(demoInspection.id);
      setShowNewInspectionForm(false);
      setCurrentPage('inspection');
      setShowReport(true); // Open report builder to show the demo
      toast.success(t('demoLoaded'));
    } catch (e) {
      console.error('Failed to load demo:', e);
      toast.error(t('failedToLoadDemo'));
    }
  }, [loadInspection]);

  // Loading state
  if (!isLoaded || isLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <ConfigWarningBanner />
        <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">{t('loading')}</p>
          <p className="text-xs text-muted-foreground mt-4">isLoaded: {String(isLoaded)}, isLoading: {String(isLoading)}</p>
        </div>
        </div>
      </div>
    );
  }

  // Welcome/License activation screen for first-time users
  if (showWelcome) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <ConfigWarningBanner />
        <div className="flex-1">
      <WelcomePage 
        onComplete={() => setShowWelcome(false)} 
        t={t} 
      />
        </div>
      </div>
    );
  }

  // New Inspection Form Modal
  const renderNewInspectionModal = () => {
    if (!showNewInspectionForm) return null;
    
    return (
      <div className="fixed inset-0 z-50 bg-background">
        <NewInspectionForm 
          onStart={async (address, inspectorName, clientName, inspectionType) => {
            await handleStartInspection(address, inspectorName, clientName, inspectionType);
            setShowNewInspectionForm(false);
            setCurrentPage('inspection');
          }}
          onLoadDemo={handleLoadDemo}
          onClose={() => setShowNewInspectionForm(false)}
          t={t} 
        />
      </div>
    );
  };


  // Main inspection view
  return (
    <div className="h-screen flex flex-col bg-background overflow-hidden">
      <ConfigWarningBanner />
      <div className="flex-1 flex overflow-hidden">
      {/* Sidebar */}
      <AppSidebar
        currentPage={currentPage}
        onPageChange={handlePageChange}
        onNewInspection={handleNewInspection}
        inspectionActive={!!inspection}
        inspection={inspection}
        t={t}
      />

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <StatusBar 
          isOnline={isOnline}
          photoCount={photos.length}
          language={language}
          onToggleLanguage={toggleLanguage}
          onGoToDashboard={() => setCurrentPage('dashboard')}
          t={t}
        />

        {/* Page Content */}
        <div className="flex-1 overflow-auto">
          {currentPage === 'dashboard' && (
            <DashboardHub
              photoCount={(photos ?? []).length}
              inspection={inspection}
              onCreateInspection={() => setCurrentPage('inspection')}
              onFilesSelected={handleFilesSelected}
              onViewPhotos={() => setCurrentPage('inspection')}
              onViewReports={() => setShowReport(true)}
              onImportComplete={async (inspectionId) => {
                await loadInspection(inspectionId);
                setCurrentPage('inspection');
              }}
              t={t}
            />
          )}

          {currentPage === 'inspection' && (
            <div className="flex flex-col h-full">
              <InspectionHeader 
                inspection={inspection}
                onGenerateReport={() => setShowReport(true)}
                onMenu={() => setShowMenu(true)}
                t={t}
              />

              {/* Room Selector - Always Visible */}
              <div className="bg-card/80 backdrop-blur border-b border-border px-4 py-3 relative z-50">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">
                    {t('room')}:
                  </span>
                  <RoomSelector 
                    value={selectedRoom} 
                    onChange={setSelectedRoom} 
                    t={t} 
                    compact 
                  />
                </div>
              </div>

              <CameraCapture 
                onCapture={handleCapture} 
                t={t}
                language={language}
                onDictation={handleDictation}
                currentRoom={selectedRoom}
                roomNotes={inspection?.roomNotes || {}}
                onClearRoomNotes={handleClearRoomNotes}
              />

              <div className="bg-card border-t border-border">
                <div className="flex items-center justify-between px-4 py-2 border-b border-border">
                  <span className="text-sm font-medium text-muted-foreground">
                    {(photos ?? []).filter(p => p.room === selectedRoom).length} {t('photos')}
                  </span>
                  <button
                    onClick={() => setShowQuickCapture(true)}
                    className="text-xs text-primary font-medium hover:underline"
                  >
                    {t('quickCapture')} ⚡
                  </button>
                </div>
                <PhotoGallery 
                  photos={(photos ?? []).filter(p => p.room === selectedRoom)}
                  selectedPhotoId={selectedPhoto?.id || null}
                  onSelectPhoto={handleSelectPhoto}
                  t={t}
                />
              </div>
            </div>
          )}

          {currentPage === 'settings' && (
            <div className="p-4 md:p-8 max-w-2xl">
              <h2 className="text-2xl font-bold text-foreground mb-6">{t('settings')}</h2>
              <CompanyProfileSettings />
            </div>
          )}
        </div>

        {/* Panels and Modals */}
        <PhotoDetailPanel
          photo={selectedPhoto}
          onClose={() => setSelectedPhoto(null)}
          onUpdate={handleUpdatePhoto}
          onDelete={handleDeletePhoto}
          onAnalyze={effectivePermissions.allowAI ? handleAnalyzePhoto : undefined}
          language={language}
          t={t}
          isOnline={isOnline}
        />

        <ReportBuilder
          isOpen={false}
          onClose={() => {}}
          inspection={inspection}
          photos={photos}
          language={language}
          t={t}
        />

        <ReportReviewScreen
          isOpen={showReport}
          onClose={() => setShowReport(false)}
          inspection={inspection}
          photos={photos}
          language={language}
          t={t}
          onUpdateRoomNotes={updateRoomNotes}
          onUpdatePhoto={handleUpdatePhoto}
          onRetryAnalysis={effectivePermissions.allowAI ? handleAnalyzePhoto : undefined}
        />

        <SideMenu
          isOpen={showMenu}
          onClose={() => setShowMenu(false)}
          inspection={inspection}
          pendingCount={effectivePermissions.allowAI ? pendingCount : 0}
          onNewInspection={handleNewInspection}
          onAnalyzePending={handleAnalyzeAllPending}
          onFinish={handleFinish}
          onOpenSettings={() => {
            setShowMenu(false);
            setShowSettings(true);
          }}
          t={t}
          isOnline={isOnline}
        />

        {/* Settings Modal */}
        {showSettings && (
          <div className="fixed inset-0 z-50 bg-background flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card">
              <h1 className="font-semibold">{t('settings')}</h1>
              <button 
                onClick={() => setShowSettings(false)}
                className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-muted"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <CompanyProfileSettings />
            </div>
          </div>
        )}

        {showQuickCapture && (
          <QuickCaptureMode
            onCapture={handleQuickCapture}
            onClose={() => setShowQuickCapture(false)}
            t={t}
            language={language}
            onDictation={(text) => handleDictation(text, selectedRoom)}
            currentRoom={selectedRoom}
            roomNotes={inspection?.roomNotes || {}}
            onClearRoomNotes={handleClearRoomNotes}
          />
        )}

        {/* New Inspection Modal */}
        {renderNewInspectionModal()}
      </div>
      </div>
    </div>
  );
}
