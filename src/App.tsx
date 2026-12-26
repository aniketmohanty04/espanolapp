import React, { useState, useEffect, useRef } from 'react';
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
import { NotFoundScreen } from './components/NotFoundScreen';

const SuperAdminScreen = React.lazy(() =>
  import('./components/SuperAdminScreen').then((m) => ({ default: m.SuperAdminScreen }))
);

const KNOWN_STANDARD_PATHS = new Set([
  '/',
  '/learn',
  '/map',
  '/verbs',
  '/vocabulary',
  '/quiz',
  '/syllabus',
  '/settings'
]);
import {
  isAdminAuthenticated,
  verifyAdminSessionServer,
  verifyAdminPortalServer,
  loginAdminWithKeyServer
} from './services/adminAuthService';
import { loadCloudCurriculum } from './services/adminCurriculumService';
import { getCityById, getLevelById, getNextCity, ALL_CITIES } from './data/citiesData';
import { Level } from './types';

// Deduplicate initial URL ?key= verification across React StrictMode double-mounts
let pendingUrlPortalKey: string | null = null;
let pendingUrlPortalPromise: Promise<boolean> | null = null;

function verifyUrlPortalKeyOnce(rawKey: string): Promise<boolean> {
  if (!pendingUrlPortalPromise || (rawKey && pendingUrlPortalKey !== rawKey)) {
    pendingUrlPortalKey = rawKey;
    pendingUrlPortalPromise = loginAdminWithKeyServer(rawKey)
      .then((res) => Boolean(res.success && res.portalUnlocked))
      .catch(() => false);
  }
  return pendingUrlPortalPromise;
}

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

  // Track active pathname reactively so 404 / Admin / SuperAdmin "Return Home" and popstate always re-render cleanly
  const [currentPathname, setCurrentPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') || '/' : '/'
  );
  const unlockedCityIdsRef = useRef<string[]>(progress.unlockedCityIds);
  unlockedCityIdsRef.current = progress.unlockedCityIds;
  const progressRef = useRef(progress);
  progressRef.current = progress;

  // Home view mode: editorial Journey Hub or Spain World Map
  const [homeViewMode, setHomeViewMode] = useState<'journey-hub' | 'world-map'>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === '/map') {
      return 'world-map';
    }
    return 'journey-hub';
  });

  const openNextLearnTarget = () => {
    const p = progressRef.current;
    if ((p.stats.lives ?? 3) <= 0) {
      setShowOutOfLivesModal(true);
      return;
    }
    const unlockedSet = new Set(p.unlockedCityIds || ['madrid']);
    const unlockedCitiesInOrder = ALL_CITIES.filter(c => unlockedSet.has(c.id));
    const fallbackCity = unlockedCitiesInOrder[unlockedCitiesInOrder.length - 1] || ALL_CITIES[0];

    for (const city of unlockedCitiesInOrder) {
      const unfinished = city.levels.find(l => !p.completedLevels[l.id]);
      if (unfinished) {
        setActiveCityId(city.id);
        setActiveLevelId(unfinished.id);
        return;
      }
      const isBossDone = Boolean(p.completedBosses[city.id]?.passed);
      if (!isBossDone && city.bossMission) {
        setActiveCityId(city.id);
        setActiveBossCityId(city.id);
        return;
      }
    }

    setActiveCityId(fallbackCity.id);
    setActiveLevelId(null);
  };

  const pushCleanRoute = (path: string) => {
    if (typeof window === 'undefined') return;
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== path) {
      window.history.pushState(null, '', path);
    }
    const nextPath = (path.split('?')[0] || '/').replace(/\/+$/, '') || '/';
    setCurrentPathname(nextPath);
  };

  const navigateHomeFromOverlay = () => {
    closeAllSubpages();
    setActiveCityId(null);
    setHomeViewMode('journey-hub');
    pushCleanRoute('/');
    setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
  };

  const closeAllSubpages = () => {
    setShowNotebook(false);
    setShowStudyPlan(false);
    setShowSyllabus(false);
    setShowAchievements(false);
    setShowSettings(false);
    setShowFinalAssessment(false);
    setShowOutOfLivesModal(false);
    setIsFestivalOpen(false);
    setActiveLevelId(null);
    setActiveBossCityId(null);
  };

  const returnToHomepage = () => {
    closeAllSubpages();
    setActiveCityId(null);
    setHomeViewMode('journey-hub');
    pushCleanRoute('/');
  };

  // Sync MPA page path (/learn, /map, /verbs, /vocabulary, /quiz, /syllabus, /settings) and browser Back/Forward
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAnyPopState = () => {
      setCurrentPathname(window.location.pathname.replace(/\/+$/, '') || '/');
    };
    window.addEventListener('popstate', handleAnyPopState);
    return () => window.removeEventListener('popstate', handleAnyPopState);
  }, []);

  // Redirect deprecated welcome/character-creator screens via effect (never setState during render)
  useEffect(() => {
    if (currentUserEmail && (currentScreen === 'welcome' || currentScreen === 'character-creator')) {
      setCurrentScreen('world-map');
    }
  }, [currentUserEmail, currentScreen, setCurrentScreen]);

  useEffect(() => {
    if (typeof window === 'undefined' || !currentUserEmail) return;

    const syncFromLocation = () => {
      const p = window.location.pathname.replace(/\/+$/, '') || '/';
      setCurrentPathname(p);
      const params = new URLSearchParams(window.location.search);
      const cityParam = params.get('city');
      const unlockedIds = unlockedCityIdsRef.current || [];

      // Reset all modal overlays and active quiz/festival states before applying route state
      closeAllSubpages();

      if (p === '/learn') {
        openNextLearnTarget();
      } else if (p === '/map') {
        setHomeViewMode('world-map');
        if (cityParam && unlockedIds.includes(cityParam)) {
          setActiveCityId(cityParam);
        } else {
          setActiveCityId(null);
        }
      } else if (p === '/verbs') {
        setShowStudyPlan(true);
      } else if (p === '/vocabulary') {
        setShowNotebook(true);
      } else if (p === '/quiz') {
        setIsFestivalOpen(true);
        setActiveCityId(null);
      } else if (p === '/syllabus') {
        setShowSyllabus(true);
      } else if (p === '/settings') {
        setShowSettings(true);
      } else {
        if (cityParam && unlockedIds.includes(cityParam)) {
          setActiveCityId(cityParam);
        } else {
          setActiveCityId(null);
          setHomeViewMode('journey-hub');
        }
      }
    };

    syncFromLocation();
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserEmail]);

  // City unlock celebration state
  const [unlockedCityInfo, setUnlockedCityInfo] = useState<{
    completedCityName: string;
    nextCityId?: string;
  } | null>(null);

  // Auth screen mode: login or register
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Live cloud curriculum sync revision (re-renders active city/level views when updated)
  const [, setCurriculumRevision] = useState<number>(0);

  // Authoritative server checks for direct /admin URL loads:
  // Layer 1 (?key= validated server-side against ADMIN_ACCESS_KEY) cloaks /admin with 404 unless unlocked;
  // Layer 2 verifies individual Teacher session cookie via /api/admin/session.
  const isDirectAdminRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');
  const [adminServerVerified, setAdminServerVerified] = useState<boolean | null>(null);
  const [adminPortalUnlocked, setAdminPortalUnlocked] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isDirectAdminRoute && currentScreen !== 'admin' && currentScreen !== 'admin-login' && currentScreen !== 'admin-dashboard') {
      return;
    }
    const searchStr = typeof window !== 'undefined' ? window.location.search : '';
    const params = new URLSearchParams(searchStr);
    const urlKey = params.has('key') ? (params.get('key') || '') : null;

    // Strip any ?key= query parameter from browser URL immediately
    if (typeof window !== 'undefined' && params.has('key')) {
      window.history.replaceState(null, '', window.location.pathname || '/admin/login');
    }
    if (isAdminAuthenticated()) {
      setAdminServerVerified(true);
      setAdminPortalUnlocked(true);
      return;
    }

    let mounted = true;
    (async () => {
      const sessionOk = await verifyAdminSessionServer();
      if (!mounted) return;
      if (sessionOk) {
        setAdminServerVerified(true);
        setAdminPortalUnlocked(true);
        return;
      }
      setAdminServerVerified(false);
      if ((urlKey !== null && urlKey.trim().length > 0) || pendingUrlPortalPromise) {
        const unlocked = await verifyUrlPortalKeyOnce((urlKey || pendingUrlPortalKey || '').trim());
        if (!mounted) return;
        setAdminPortalUnlocked(unlocked);
        return;
      }
      const portalOk = await verifyAdminPortalServer();
      if (mounted) {
        setAdminPortalUnlocked(portalOk);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [isDirectAdminRoute, currentScreen]);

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

    let syncChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        syncChannel = new BroadcastChannel('aventura_curriculum_sync');
        syncChannel.onmessage = (evt) => {
          const kind = evt?.data?.kind;
          if (kind === 'curriculum') {
            void loadCloudCurriculum(true, currentUserEmail || undefined);
          } else if (kind === 'assignments') {
            window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail: { sync: true } }));
          } else if (kind === 'roster' || kind === 'subadmin') {
            void loadCloudCurriculum(true, currentUserEmail || undefined);
            window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail: { sync: true } }));
          }
        };
      } catch {
        // ignore
      }
    }

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === 'aventura_custom_curriculum_v1') {
        void loadCloudCurriculum(true, currentUserEmail || undefined);
      } else if (
        e.key === 'aventura_assignments_v1' ||
        Boolean(e.key?.startsWith('aventura_assignments_v1::'))
      ) {
        window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail: { sync: true } }));
      } else if (e.key?.startsWith('aventura_admin_roster_v1_')) {
        void loadCloudCurriculum(true, currentUserEmail || undefined);
        window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail: { sync: true } }));
      }
    };

    window.addEventListener('aventura-curriculum-updated', onUpdated);
    window.addEventListener('storage', onStorageSync);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(intervalId);
      if (syncChannel) syncChannel.close();
      window.removeEventListener('aventura-curriculum-updated', onUpdated);
      window.removeEventListener('storage', onStorageSync);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [currentUserEmail]);

  // Keep cloud curriculum fresh as the student moves between pages and subpages
  useEffect(() => {
    if (!currentUserEmail) return;
    void loadCloudCurriculum(false, currentUserEmail);
  }, [
    currentUserEmail,
    activeCityId,
    activeLevelId,
    activeBossCityId,
    isFestivalOpen,
    homeViewMode,
    showNotebook,
    showStudyPlan,
    showSyllabus
  ]);

  const activeCity = activeCityId ? getCityById(activeCityId) : null;
  const activeLevel = (activeCityId && activeLevelId) ? getLevelById(activeCityId, activeLevelId) : null;
  const activeBossCity = activeBossCityId ? getCityById(activeBossCityId) : null;

  // Secret Super-Admin path check (verified strictly server-side via SUPER_ADMIN_PATH; zero path string in client JS)
  const normalizedPathname = currentPathname;
  const isCandidateSuperAdminPath =
    typeof window !== 'undefined' &&
    !KNOWN_STANDARD_PATHS.has(normalizedPathname) &&
    !normalizedPathname.startsWith('/admin') &&
    normalizedPathname !== '/superadmin';

  const [superAdminPathVerified, setSuperAdminPathVerified] = useState<boolean | null>(() =>
    isCandidateSuperAdminPath ? null : false
  );

  useEffect(() => {
    if (!isCandidateSuperAdminPath) {
      setSuperAdminPathVerified(false);
      return;
    }
    let mounted = true;
    fetch(`/api/admin/superadmin?action=check-path&path=${encodeURIComponent(normalizedPathname)}`, {
      method: 'GET',
      credentials: 'include'
    })
      .then(async (res) => {
        if (!res.ok) return false;
        const data = await res.json().catch(() => null);
        return data?.authorized === true;
      })
      .catch(() => false)
      .then((authorized) => {
        if (mounted) {
          setSuperAdminPathVerified(Boolean(authorized));
        }
      });
    return () => {
      mounted = false;
    };
  }, [isCandidateSuperAdminPath, normalizedPathname]);

  /* ========================================================
     SCREEN: ADMIN PORTAL & SECRET SUPER-ADMIN CONSOLE
     ======================================================== */
  if (normalizedPathname === '/superadmin') {
    return <NotFoundScreen onBackToHome={navigateHomeFromOverlay} />;
  }

  if (isCandidateSuperAdminPath) {
    if (superAdminPathVerified === null) {
      return null;
    }
    if (superAdminPathVerified) {
      return (
        <React.Suspense fallback={null}>
          <SuperAdminScreen
            onExit={() => {
              setSuperAdminPathVerified(false);
              navigateHomeFromOverlay();
            }}
          />
        </React.Suspense>
      );
    }
    return <NotFoundScreen onBackToHome={navigateHomeFromOverlay} />;
  }

  const isDirectAdminUrl = currentPathname.startsWith('/admin');

  if (currentScreen === 'admin' || currentScreen === 'admin-login' || currentScreen === 'admin-dashboard' || isDirectAdminUrl) {
    const isRevokedRedirect =
      typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1';

    const allowedAdminPaths = new Set(['/admin', '/admin/login', '/admin/dashboard']);
    if (isDirectAdminUrl && !allowedAdminPaths.has(normalizedPathname)) {
      return <NotFoundScreen onBackToHome={navigateHomeFromOverlay} />;
    }

    // Wait briefly for server Layer-1 (?key=) / Layer-2 session check before rendering 404 or login UI
    if (
      !isAdminAuthenticated() &&
      !isRevokedRedirect &&
      (adminServerVerified === null || (!adminServerVerified && adminPortalUnlocked === null))
    ) {
      return null;
    }

    const hasServerAuth = Boolean(adminServerVerified || isAdminAuthenticated());

    // Route Cloaking: return 404 unless Teacher session is active or URL ?key= / portal cookie verified on server
    if (!hasServerAuth && !adminPortalUnlocked && !isRevokedRedirect) {
      return <NotFoundScreen onBackToHome={navigateHomeFromOverlay} />;
    }

    const adminInitial = !isRevokedRedirect && hasServerAuth ? 'admin-dashboard' : 'admin-login';

    return (
      <AdminScreen
        initialScreen={adminInitial}
        onPortalLocked={() => {
          pendingUrlPortalKey = null;
          pendingUrlPortalPromise = null;
          setAdminServerVerified(false);
          setAdminPortalUnlocked(false);
        }}
        onBackToGame={() => {
          setCurriculumRevision(prev => prev + 1);
          void loadCloudCurriculum(true, currentUserEmail || undefined);
          navigateHomeFromOverlay();
        }}
      />
    );
  }

  /* ========================================================
     SCREEN 1: PUBLIC MPA VIEWS OR AUTH SCREEN
     When not logged in, /map, /verbs, /vocabulary, /quiz still render their
     own dedicated view instead of showing the login homepage.
     ======================================================== */
  if (currentScreen === 'auth' || !currentUserEmail) {
    if (normalizedPathname === '/map' || normalizedPathname === '/verbs' || normalizedPathname === '/vocabulary' || normalizedPathname === '/quiz') {
      return (
        <div className="learner min-h-screen flex flex-col">
          <header className="trip-nav sticky top-0 z-30">
            <div className="max-w-7xl mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
              <a href="/" className="aventura-brand" translate="no">
                <img src="/favicon.svg" width="40" height="38" alt="" />
                Aventura Española
              </a>
              <nav aria-label="Public Navigation" className="trip-nav-links hidden lg:flex items-center">
                <a href="/map" className="hover:text-[#E05615]">Map</a>
                <a href="/verbs" className="hover:text-[#E05615]">Verbs</a>
                <a href="/vocabulary" className="hover:text-[#E05615]">Vocabulary</a>
                <a href="/quiz" className="hover:text-[#E05615]">Quizzes</a>
                <a href="/syllabus" className="hover:text-[#E05615]">Syllabus</a>
              </nav>
              <a
                href="/"
                className="trip-login"
              >
                Sign in / Register
              </a>
            </div>
          </header>

          <main className="flex-1">
            {normalizedPathname === '/map' && (
              <WorldMap
                onSelectCity={() => {
                  window.location.href = '/';
                }}
                onOpenFestival={() => {
                  window.location.href = '/quiz';
                }}
              />
            )}
            {normalizedPathname === '/verbs' && (
              <StudyPlanModal
                onClose={() => { window.location.href = '/'; }}
                onGoToCity={() => { window.location.href = '/'; }}
                onGoToFestival={() => { window.location.href = '/quiz'; }}
              />
            )}
            {normalizedPathname === '/vocabulary' && (
              <ReviewNotebookModal
                onClose={() => { window.location.href = '/'; }}
              />
            )}
            {normalizedPathname === '/quiz' && (
              <AssignmentsPage
                onBackToHome={() => { window.location.href = '/'; }}
              />
            )}
          </main>
        </div>
      );
    }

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
    <div className="learner min-h-screen flex flex-col font-sans selection:bg-[#E05615] selection:text-white">
      {/* Top Navbar */}
      <Navbar
        onOpenHub={() => {
          closeAllSubpages();
          setActiveCityId(null);
          setHomeViewMode('journey-hub');
          pushCleanRoute('/');
        }}
        onOpenMap={() => {
          closeAllSubpages();
          setActiveCityId(null);
          setHomeViewMode('world-map');
          pushCleanRoute('/map');
        }}
        onOpenNotebook={() => {
          closeAllSubpages();
          setShowNotebook(true);
          pushCleanRoute('/vocabulary');
        }}
        onOpenStudyPlan={() => {
          closeAllSubpages();
          setShowStudyPlan(true);
          pushCleanRoute('/verbs');
        }}
        onOpenSyllabus={() => {
          closeAllSubpages();
          setShowSyllabus(true);
          pushCleanRoute('/syllabus');
        }}
        onOpenAchievements={() => {
          closeAllSubpages();
          setShowAchievements(true);
        }}
        onOpenSettings={() => {
          closeAllSubpages();
          setShowSettings(true);
          pushCleanRoute('/settings');
        }}
        onOpenFestival={() => {
          closeAllSubpages();
          setIsFestivalOpen(true);
          setActiveCityId(null);
          pushCleanRoute('/quiz');
        }}
        onOpenLivesModal={() => setShowOutOfLivesModal(true)}
      />

      {/* Main Screen Router */}
      <main className="grow">
        {isFestivalOpen ? (
          <AssignmentsPage onBackToHome={returnToHomepage} />
        ) : activeCity ? (
          <CityScreen
            city={activeCity}
            onBackToMap={() => {
              setActiveCityId(null);
              setHomeViewMode('world-map');
              pushCleanRoute('/map');
            }}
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
              if ((activeCity.levels.length > 0 && completedCount >= activeCity.levels.length) || isBossPassed) {
                setActiveBossCityId(activeCity.id);
              }
            }}
          />
        ) : homeViewMode === 'world-map' ? (
          <div className="flex flex-col">
            <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-4 pb-2 w-full flex items-center justify-between">
              <button
                onClick={() => {
                  setHomeViewMode('journey-hub');
                  pushCleanRoute('/');
                }}
                className="px-4 py-2 rounded-full bg-white hover:bg-[#F2ECE1] border border-[#E0D5C7] text-[#24140E] font-bold text-xs sm:text-sm shadow-xs flex items-center space-x-1.5 transition-all hover:scale-105 cursor-pointer"
              >
                <span>← Back to Journey Hub</span>
              </button>
            </div>
            <WorldMap
              onSelectCity={(cityId) => {
                if (!progress.unlockedCityIds.includes(cityId)) return;
                setActiveCityId(cityId);
                pushCleanRoute(`/map?city=${encodeURIComponent(cityId)}`);
              }}
              onOpenFestival={() => {
                closeAllSubpages();
                setIsFestivalOpen(true);
                setActiveCityId(null);
                pushCleanRoute('/quiz');
              }}
            />
          </div>
        ) : (
          <JourneyHub
            onStartJourney={openNextLearnTarget}
            onOpenMap={() => {
              closeAllSubpages();
              setActiveCityId(null);
              setHomeViewMode('world-map');
              pushCleanRoute('/map');
            }}
            onSelectCityPath={(cityId) => {
              if (progress.unlockedCityIds.includes(cityId)) {
                setActiveCityId(cityId);
                pushCleanRoute(`/map?city=${encodeURIComponent(cityId)}`);
              }
            }}
            onOpenBoss={(cityId) => {
              const targetCity = getCityById(cityId);
              if (!targetCity) return;
              const completedCount = targetCity.levels.filter(l => Boolean(progress.completedLevels[l.id])).length;
              const isBossPassed = Boolean(progress.completedBosses[targetCity.id]?.passed);
              if ((targetCity.levels.length > 0 && completedCount >= targetCity.levels.length) || isBossPassed) {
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
              closeAllSubpages();
              setIsFestivalOpen(true);
              setActiveCityId(null);
              pushCleanRoute('/quiz');
            }}
            onOpenNotebook={() => {
              closeAllSubpages();
              setShowNotebook(true);
              pushCleanRoute('/vocabulary');
            }}
            onOpenStudyPlan={() => {
              closeAllSubpages();
              setShowStudyPlan(true);
              pushCleanRoute('/verbs');
            }}
            onOpenSyllabus={() => {
              closeAllSubpages();
              setShowSyllabus(true);
              pushCleanRoute('/syllabus');
            }}
            onOpenAchievements={() => {
              closeAllSubpages();
              setShowAchievements(true);
            }}
            onOpenSettings={() => {
              closeAllSubpages();
              setShowSettings(true);
              pushCleanRoute('/settings');
            }}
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
          totalCityLevels={activeBossCity.levels.length}
          levelIds={activeBossCity.levels.map(l => l.id)}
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
        <ReviewNotebookModal onClose={returnToHomepage} />
      )}

      {/* Module Study Plan Modal */}
      {showStudyPlan && (
        <StudyPlanModal
          onClose={returnToHomepage}
          onGoToCity={(cityId) => {
            if (!progress.unlockedCityIds.includes(cityId)) return;
            setShowStudyPlan(false);
            setActiveCityId(cityId);
            setIsFestivalOpen(false);
            pushCleanRoute(`/map?city=${encodeURIComponent(cityId)}`);
          }}
          onGoToFestival={() => {
            setShowStudyPlan(false);
            setIsFestivalOpen(true);
            setActiveCityId(null);
            pushCleanRoute('/quiz');
          }}
        />
      )}

      {/* Syllabus Coverage Modal */}
      {showSyllabus && (
        <SyllabusCoverageModal
          onClose={returnToHomepage}
          onGoToCity={(cityId) => {
            if (!progress.unlockedCityIds.includes(cityId)) return;
            setShowSyllabus(false);
            setActiveCityId(cityId);
            setIsFestivalOpen(false);
            pushCleanRoute(`/map?city=${encodeURIComponent(cityId)}`);
          }}
        />
      )}

      {/* Achievements Modal */}
      {showAchievements && (
        <AchievementsModal onClose={returnToHomepage} />
      )}

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          onClose={returnToHomepage}
          onReplayTutorial={() => setShowTutorialModal(true)}
        />
      )}

      {/* Cumulative Final Assessment Modal */}
      {showFinalAssessment && (
        <FinalAssessmentModal onClose={returnToHomepage} />
      )}

      {/* Out Of Lives & Regeneration Modal */}
      <OutOfLivesModal
        isOpen={showOutOfLivesModal}
        onClose={() => setShowOutOfLivesModal(false)}
      />

      {/* Floating Spanish Tutor AI Chatbot (Accessible across all active game pages) */}
      <FloatingChatbot />

      {/* Footer */}
      <footer className="border-t border-[#EADFCF] bg-[#FAF7F2] py-4 px-6 text-center text-xs text-[#7A6B60] space-y-2">
        <nav aria-label="Footer Navigation" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-bold">
          <a href="/" onClick={(e) => { e.preventDefault(); returnToHomepage(); }} className="hover:text-[#E05615]">Home</a>
          <a href="/learn" onClick={(e) => { e.preventDefault(); closeAllSubpages(); openNextLearnTarget(); pushCleanRoute('/learn'); }} className="hover:text-[#E05615]">Start Learning</a>
          <a href="/map" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setActiveCityId(null); setHomeViewMode('world-map'); pushCleanRoute('/map'); }} className="hover:text-[#E05615]">Spain Map</a>
          <a href="/verbs" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setShowStudyPlan(true); pushCleanRoute('/verbs'); }} className="hover:text-[#E05615]">Verbs</a>
          <a href="/vocabulary" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setShowNotebook(true); pushCleanRoute('/vocabulary'); }} className="hover:text-[#E05615]">Vocabulary</a>
          <a href="/quiz" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setIsFestivalOpen(true); setActiveCityId(null); pushCleanRoute('/quiz'); }} className="hover:text-[#E05615]">Quizzes</a>
          <a href="/syllabus" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setShowSyllabus(true); pushCleanRoute('/syllabus'); }} className="hover:text-[#E05615]">Syllabus</a>
          <a href="/about" className="hover:text-[#E05615]">About</a>
          <a href="/guide" className="hover:text-[#E05615]">Study Guide</a>
          <a href="/faq" className="hover:text-[#E05615]">FAQ</a>
          <a href="/settings" onClick={(e) => { e.preventDefault(); closeAllSubpages(); setShowSettings(true); pushCleanRoute('/settings'); }} className="hover:text-[#E05615]">Settings</a>
        </nav>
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
