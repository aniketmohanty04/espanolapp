import React, { useState, useEffect } from 'react';
import { GameProvider, useGame } from './context/GameContext';
import { AuthScreen } from './components/AuthScreen';
import { TutorialScreen } from './components/TutorialScreen';
import { Navbar } from './components/Navbar';
import { WorldMap } from './components/WorldMap';
import { CityScreen } from './components/CityScreen';
import { LevelModal } from './components/LevelModal';
import { BossMissionModal } from './components/BossMissionModal';
import { CityUnlockModal } from './components/CityUnlockModal';
import { AssignmentsPage } from './components/AssignmentsPage';
import { ReviewNotebookModal } from './components/ReviewNotebookModal';
import { StudyPlanModal } from './components/StudyPlanModal';
import { SyllabusCoverageModal } from './components/SyllabusCoverageModal';
import { AchievementsModal } from './components/AchievementsModal';
import { SettingsModal } from './components/SettingsModal';
import { FinalAssessmentModal } from './components/FinalAssessmentModal';
import { JourneyHub } from './components/JourneyHub';
import { OutOfLivesModal } from './components/OutOfLivesModal';
import { FloatingChatbot } from './components/FloatingChatbot';
import { AdminScreen } from './components/AdminScreen';
import { SuperAdminScreen } from './components/SuperAdminScreen';
import { NotFoundScreen } from './components/NotFoundScreen';
import { hasAdminPortalAccess, isAdminAuthenticated } from './services/adminAuthService';
import { loadCloudCurriculum } from './services/adminCurriculumService';
import { getCityById, getLevelById, getNextCity, ALL_CITIES } from './data/citiesData';
import { Level } from './types';

const GameMain: React.FC = () => {
  const { 
    progress, 
    currentScreen,
    setCurrentScreen,
    currentUserEmail,
    activeCityId, 
    setActiveCityId,
    activeLevelId,
    setActiveLevelId,
    activeBossCityId,
    setActiveBossCityId,
    isFestivalOpen,
    setIsFestivalOpen,
    completeOnboarding
  } = useGame();

  // Modals state
  const [showNotebook, setShowNotebook] = useState<boolean>(false);
  const [showStudyPlan, setShowStudyPlan] = useState<boolean>(false);
  const [showSyllabus, setShowSyllabus] = useState<boolean>(false);
  const [showAchievements, setShowAchievements] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showFinalAssessment, setShowFinalAssessment] = useState<boolean>(false);
  const [showTutorialModal, setShowTutorialModal] = useState<boolean>(false);
  const [showOutOfLivesModal, setShowOutOfLivesModal] = useState<boolean>(false);

  // Home view mode: editorial Journey Hub or Spain World Map
  const [homeViewMode, setHomeViewMode] = useState<'journey-hub' | 'world-map'>('journey-hub');

  // City unlock celebration state
  const [unlockedCityInfo, setUnlockedCityInfo] = useState<{
    completedCityName: string;
    nextCityId?: string;
  } | null>(null);

  // Auth screen mode: login, register, or forgot-password
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'forgot-password'>('login');

  // Live cloud curriculum sync revision (re-renders active city/level views when updated)
  const [, setCurriculumRevision] = useState<number>(0);

  useEffect(() => {
    void loadCloudCurriculum(true, currentUserEmail || undefined);
    const onUpdated = () => setCurriculumRevision(prev => prev + 1);
    const onFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadCloudCurriculum(false, currentUserEmail || undefined);
    };
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadCloudCurriculum(false, currentUserEmail || undefined);
    }, 30_000);

    window.addEventListener('aventura-curriculum-updated', onUpdated);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('aventura-curriculum-updated', onUpdated);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [currentUserEmail]);

  const activeCity = activeCityId ? getCityById(activeCityId) : null;
  const activeLevel = (activeCityId && activeLevelId) ? getLevelById(activeCityId, activeLevelId) : null;
  const activeBossCity = activeBossCityId ? getCityById(activeBossCityId) : null;

  /* ========================================================
     SCREEN: ADMIN PORTAL (SECURE CONTENT & CURRICULUM MANAGEMENT)
     Protected by cryptographic authentication, RLS, and Route Cloaking
     Dedicated Routes: /admin/login and /admin/dashboard
     ======================================================== */
  /* ========================================================
     SCREEN: SECRET SUPER-ADMIN DASHBOARD
     Access ONLY via the secret path below — no link anywhere in the app.
     Any other URL (including /superadmin alone) → hard 404.
     ======================================================== */
  const SECRET_SUPERADMIN_PATH = '/xT9mK2pQ7rA4vN8w';  // change this to rotate access
  const normalizedPathname = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') || '/' : '/';

  if (normalizedPathname === SECRET_SUPERADMIN_PATH) {
    return (
      <SuperAdminScreen
        onExit={() => {
          if (typeof window !== 'undefined') window.history.pushState(null, '', '/');
          setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
        }}
      />
    );
  }

  // /superadmin and any other probing path → hard 404 (no hint a secret page exists)
  if (normalizedPathname === '/superadmin') {
    return (
      <NotFoundScreen
        onBackToHome={() => {
          if (typeof window !== 'undefined') window.history.pushState(null, '', '/');
          setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
        }}
      />
    );
  }

  const isDirectAdminUrl = typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');

  if (currentScreen === 'admin' || currentScreen === 'admin-login' || currentScreen === 'admin-dashboard' || isDirectAdminUrl) {
    const isRevokedRedirect =
      typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1';

    // ROUTE CLOAKING: If unauthenticated user tries to probe /admin without access token, cloak with 404
    if (!isAdminAuthenticated() && !hasAdminPortalAccess() && !isRevokedRedirect) {
      return (
        <NotFoundScreen
          onBackToHome={() => {
            if (typeof window !== 'undefined') {
              window.history.pushState(null, '', '/');
            }
            setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
          }}
        />
      );
    }

    const adminInitial = currentScreen === 'admin-dashboard' || (typeof window !== 'undefined' && window.location.pathname === '/admin/dashboard')
      ? 'admin-dashboard'
      : 'admin-login';

    return (
      <AdminScreen
        initialScreen={adminInitial}
        onBackToGame={() => {
          if (typeof window !== 'undefined') {
            window.history.pushState(null, '', '/');
          }
          setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
        }}
      />
    );
  }

  /* ========================================================
     SCREEN 1: AUTH SCREEN (LOGIN / REGISTER / FORGOT PASSWORD)
     Enforces Login Page as 1st page if not logged in
     ======================================================== */
  if (currentScreen === 'auth' || !currentUserEmail) {
    return (
      <AuthScreen
        mode={authMode}
        onSwitchMode={(newMode) => setAuthMode(newMode)}
      />
    );
  }

  /* ========================================================
     SCREEN 2: WELCOME & CHARACTER CREATOR REDIRECT
     Bypasses personalization so players go straight to progress
     ======================================================== */
  if (currentScreen === 'welcome' || currentScreen === 'character-creator') {
    setCurrentScreen('world-map');
    return null;
  }

  /* ========================================================
     SCREEN 3: INTERACTIVE TUTORIAL SCREEN
     ======================================================== */
  if (currentScreen === 'tutorial') {
    return (
      <TutorialScreen
        onComplete={() => {
          completeOnboarding();
          setCurrentScreen('world-map');
        }}
        onSkip={() => {
          completeOnboarding();
          setCurrentScreen('world-map');
        }}
      />
    );
  }

  /* ========================================================
     MAIN ADVENTURE APP SHELL (WORLD MAP / CITY / FESTIVAL)
     Where logged in clients resume their progress
     ======================================================== */
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col font-sans selection:bg-[#E05615] selection:text-white">
      {/* Top Navbar */}
      <Navbar
        onOpenHub={() => {
          setActiveCityId(null);
          setIsFestivalOpen(false);
          setHomeViewMode('journey-hub');
        }}
        onOpenMap={() => {
          setActiveCityId(null);
          setIsFestivalOpen(false);
          setHomeViewMode('world-map');
        }}
        onOpenNotebook={() => setShowNotebook(true)}
        onOpenStudyPlan={() => setShowStudyPlan(true)}
        onOpenSyllabus={() => setShowSyllabus(true)}
        onOpenAchievements={() => setShowAchievements(true)}
        onOpenSettings={() => setShowSettings(true)}
        onOpenFestival={() => {
          setIsFestivalOpen(true);
          setActiveCityId(null);
        }}
        onOpenLivesModal={() => setShowOutOfLivesModal(true)}
      />

      {/* Main Screen Router */}
      <main className="grow">
        {isFestivalOpen ? (
          <AssignmentsPage onBackToHome={() => setIsFestivalOpen(false)} />
        ) : activeCity ? (
          <CityScreen
            city={activeCity}
            onBackToMap={() => setActiveCityId(null)}
            onOpenLevel={(levelId) => {
              if ((progress.stats.lives ?? 3) <= 0) {
                setShowOutOfLivesModal(true);
                return;
              }
              const lvlIdx = activeCity.levels.findIndex(l => l.id === levelId);
              if (lvlIdx > 0) {
                const prevLevel = activeCity.levels[lvlIdx - 1];
                if (!progress.completedLevels[prevLevel.id]) {
                  return; // Cannot unlock next level before completing smaller level!
                }
              }
              setActiveLevelId(levelId);
            }}
            onOpenBoss={() => {
              const completedCount = activeCity.levels.filter(l => Boolean(progress.completedLevels[l.id])).length;
              const isBossPassed = Boolean(progress.completedBosses[activeCity.id]?.passed);
              if (completedCount >= 10 || isBossPassed) {
                setActiveBossCityId(activeCity.id);
              }
            }}
          />
        ) : homeViewMode === 'world-map' ? (
          <div className="flex flex-col">
            <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-4 pb-2 w-full flex items-center justify-between">
              <button
                onClick={() => setHomeViewMode('journey-hub')}
                className="px-4 py-2 rounded-full bg-white hover:bg-[#F2ECE1] border border-[#E0D5C7] text-[#24140E] font-bold text-xs sm:text-sm shadow-xs flex items-center space-x-1.5 transition-all hover:scale-105 cursor-pointer"
              >
                <span>← Back to Journey Hub</span>
              </button>
            </div>
            <WorldMap
              onSelectCity={(cityId) => setActiveCityId(cityId)}
              onOpenFestival={() => setIsFestivalOpen(true)}
            />
          </div>
        ) : (
          <JourneyHub
            onStartJourney={() => {
              if ((progress.stats.lives ?? 3) <= 0) {
                setShowOutOfLivesModal(true);
                return;
              }
              const unlockedIds = progress.unlockedCityIds || ['madrid'];
              const currentCityId = unlockedIds[unlockedIds.length - 1] || 'madrid';
              const currentCity = getCityById(currentCityId) || ALL_CITIES[0];

              const unfinished = currentCity.levels.find(l => !progress.completedLevels[l.id]);
              if (unfinished) {
                const unfinishedIdx = currentCity.levels.findIndex(l => l.id === unfinished.id);
                if (unfinishedIdx > 0 && !progress.completedLevels[currentCity.levels[unfinishedIdx - 1].id]) {
                  return;
                }
                setActiveCityId(currentCity.id);
                setActiveLevelId(unfinished.id);
                return;
              }

              // All 10 levels completed! Check boss
              const isBossDone = Boolean(progress.completedBosses[currentCity.id]?.passed);
              if (!isBossDone && currentCity.bossMission) {
                setActiveBossCityId(currentCity.id);
                return;
              }

              // If boss is done, check if next city is unlocked
              const nextCity = getNextCity(currentCity.id);
              if (nextCity && progress.unlockedCityIds.includes(nextCity.id)) {
                const nextUnfinished = nextCity.levels.find((l: Level) => !progress.completedLevels[l.id]) || nextCity.levels[0];
                setActiveCityId(nextCity.id);
                setActiveLevelId(nextUnfinished.id);
                return;
              }

              setActiveCityId(currentCity.id);
              setActiveLevelId(currentCity.levels[0].id);
            }}
            onOpenMap={() => setHomeViewMode('world-map')}
            onSelectCityPath={(cityId) => {
              if (progress.unlockedCityIds.includes(cityId)) {
                setActiveCityId(cityId);
              }
            }}
            onOpenBoss={(cityId) => {
              const targetCity = getCityById(cityId);
              if (!targetCity) return;
              const completedCount = targetCity.levels.filter(l => Boolean(progress.completedLevels[l.id])).length;
              const isBossPassed = Boolean(progress.completedBosses[targetCity.id]?.passed);
              if (completedCount >= 10 || isBossPassed) {
                setActiveBossCityId(targetCity.id);
              }
            }}
            onPlayLevel={(cityId, levelId) => {
              if ((progress.stats.lives ?? 3) <= 0) {
                setShowOutOfLivesModal(true);
                return;
              }
              if (progress.unlockedCityIds.includes(cityId)) {
                const targetCity = getCityById(cityId);
                if (targetCity) {
                  const lvlIdx = targetCity.levels.findIndex(l => l.id === levelId);
                  if (lvlIdx > 0) {
                    const prevLevel = targetCity.levels[lvlIdx - 1];
                    if (!progress.completedLevels[prevLevel.id]) {
                      return; // Cannot unlock next level before completing smaller level!
                    }
                  }
                }
                setActiveCityId(cityId);
                setActiveLevelId(levelId);
              }
            }}
            onOpenFestival={() => {
              setIsFestivalOpen(true);
              setActiveCityId(null);
            }}
            onOpenNotebook={() => setShowNotebook(true)}
            onOpenStudyPlan={() => setShowStudyPlan(true)}
            onOpenSyllabus={() => setShowSyllabus(true)}
            onOpenAchievements={() => setShowAchievements(true)}
            onOpenSettings={() => setShowSettings(true)}
          />
        )}
      </main>

      {/* Level Modal (Question Engine) */}
      {activeCity && activeLevel && (
        <LevelModal
          level={activeLevel}
          cityId={activeCity.id}
          onClose={() => setActiveLevelId(null)}
          onCompleteLevel={() => setActiveLevelId(null)}
          onOpenBoss={(cId) => {
            setActiveLevelId(null);
            setActiveBossCityId(cId);
          }}
        />
      )}

      {/* Boss Mission Modal */}
      {activeBossCity && (
        <BossMissionModal
          bossMission={activeBossCity.bossMission}
          cityName={activeBossCity.name}
          onClose={() => setActiveBossCityId(null)}
          onSuccess={(unlockedNextCityId) => {
            const completedName = activeBossCity.name;
            setActiveBossCityId(null);
            // Open City Unlock celebration screen!
            setUnlockedCityInfo({
              completedCityName: completedName,
              nextCityId: unlockedNextCityId
            });
          }}
        />
      )}

      {/* City Unlock Celebration Modal */}
      {unlockedCityInfo && (
        <CityUnlockModal
          completedCityName={unlockedCityInfo.completedCityName}
          nextCityId={unlockedCityInfo.nextCityId}
          onContinue={() => {
            const nextId = unlockedCityInfo.nextCityId;
            setUnlockedCityInfo(null);
            if (nextId) {
              setActiveCityId(nextId);
            } else {
              setActiveCityId(null);
            }
          }}
        />
      )}

      {/* Replayable Tutorial Modal (from Settings) */}
      {showTutorialModal && (
        <TutorialScreen
          onComplete={() => setShowTutorialModal(false)}
          onSkip={() => setShowTutorialModal(false)}
        />
      )}

      {/* Spaced Review Mistakes Notebook Modal */}
      {showNotebook && (
        <ReviewNotebookModal onClose={() => setShowNotebook(false)} />
      )}

      {/* 35-Day Study Plan Modal */}
      {showStudyPlan && (
        <StudyPlanModal
          onClose={() => setShowStudyPlan(false)}
          onGoToCity={(cityId) => {
            setActiveCityId(cityId);
            setIsFestivalOpen(false);
          }}
          onGoToFestival={() => {
            setIsFestivalOpen(true);
            setActiveCityId(null);
          }}
        />
      )}

      {/* Syllabus Coverage Modal */}
      {showSyllabus && (
        <SyllabusCoverageModal
          onClose={() => setShowSyllabus(false)}
          onGoToCity={(cityId) => {
            setActiveCityId(cityId);
            setIsFestivalOpen(false);
          }}
        />
      )}

      {/* Achievements Modal */}
      {showAchievements && (
        <AchievementsModal onClose={() => setShowAchievements(false)} />
      )}

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal 
          onClose={() => setShowSettings(false)}
          onReplayTutorial={() => setShowTutorialModal(true)}
        />
      )}

      {/* Cumulative Final Assessment Modal */}
      {showFinalAssessment && (
        <FinalAssessmentModal onClose={() => setShowFinalAssessment(false)} />
      )}

      {/* Out Of Lives & Regeneration Modal */}
      <OutOfLivesModal
        isOpen={showOutOfLivesModal}
        onClose={() => setShowOutOfLivesModal(false)}
      />

      {/* Floating Spanish Tutor AI Chatbot (Accessible across all active game pages) */}
      <FloatingChatbot />

      {/* Footer */}
      <footer className="border-t border-[#EADFCF] bg-[#FAF7F2] py-4 px-6 text-center text-xs text-[#7A6B60]">
        <p>
          ¡Aventura Española! • Based on the official <strong>BAESP101 Spanish Level I</strong> syllabus &amp; <strong>Nuevo Español sin Fronteras ESF 1</strong>.
        </p>
      </footer>
    </div>
  );
};

export function App() {
  return (
    <GameProvider>
      <GameMain />
    </GameProvider>
  );
}

export default App;
