import { canPlayLevel, nextCityToStudy } from './utils/courseProgress';
import { subscribeCloudSync } from './services/cloudSync';
import React, { useState, useEffect, useRef } from 'react';
import { GameProvider, useGame } from './context/GameContext';
import { AuthScreen } from './components/AuthScreen';
import { Navbar } from './components/Navbar';
import { JourneyHub } from './components/JourneyHub';
import { OutOfLivesModal } from './components/OutOfLivesModal';
import { isAdminAuthenticated } from './services/adminAuthService';
import { createPortalEntryCheck } from './services/portalEntry';
import { loadCloudCurriculum } from './services/adminCurriculumService';
import { getCityById, ALL_CITIES } from './data/citiesCore';

// Reveal each screen as soon as its module is ready. Keep the current page mounted
// while loading a lesson, and allow another fetch if a connection drops.
function onDemand<P extends object>(load: () => Promise<React.ComponentType<P>>) {
  let cached: React.ComponentType<P> | undefined;
  return function OnDemandScreen(props: P) {
    const [Screen, setScreen] = useState(() => cached);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Screen) return;
      let active = true;
      load().then(component => {
        cached = component;
        if (active) setScreen(() => component);
      }).catch(() => { if (active) setFailed(true); });
      return () => { active = false; };
    }, [Screen]);

    if (Screen) return <Screen {...props} />;
    if (failed) return (
      <div role="alert" className="fixed inset-0 z-50 grid place-content-center gap-4 bg-white p-6">
        <p>We couldn’t open this screen. Check your connection and reload.</p>
        <button className="aventura-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
    return <div role="status" className="fixed inset-0 z-50 grid place-content-center bg-white/90">Loading…</div>;
  };
}

const AdminScreen = onDemand(() => import('./components/AdminScreen').then(m => m.AdminScreen));
const SuperAdminScreen = onDemand(() => import('./components/SuperAdminScreen').then(m => m.SuperAdminScreen));
const NotFoundScreen = onDemand(() => import('./components/NotFoundScreen').then(m => m.NotFoundScreen));
const TutorialScreen = onDemand(() => import('./components/TutorialScreen').then(m => m.TutorialScreen));
const WorldMap = onDemand(() => import('./components/WorldMap').then(m => m.WorldMap));
const CityScreen = onDemand(() => import('./components/CityScreen').then(m => m.CityScreen));
const CityUnlockModal = onDemand(() => import('./components/CityUnlockModal').then(m => m.CityUnlockModal));
const AssignmentsPage = onDemand(() => import('./components/AssignmentsPage').then(m => m.AssignmentsPage));
const ReviewNotebookModal = onDemand(() => import('./components/ReviewNotebookModal').then(m => m.ReviewNotebookModal));
const StudyPlanModal = onDemand(() => import('./components/StudyPlanModal').then(m => m.StudyPlanModal));
const SyllabusCoverageModal = onDemand(() => import('./components/SyllabusCoverageModal').then(m => m.SyllabusCoverageModal));
const AchievementsModal = onDemand(() => import('./components/AchievementsModal').then(m => m.AchievementsModal));
const SettingsModal = onDemand(() => import('./components/SettingsModal').then(m => m.SettingsModal));
const FinalAssessmentModal = onDemand(() => import('./components/FinalAssessmentModal').then(m => m.FinalAssessmentModal));
const LevelModal = onDemand(() => import('./components/LevelModal').then(m => m.LevelModal));
const BossMissionModal = onDemand(() => import('./components/BossMissionModal').then(m => m.BossMissionModal));

let cachedFloatingChatbot: React.ComponentType | undefined;
const LazyFloatingChatbot: React.FC = () => {
  const { isChatbotOpen } = useGame();
  const [Chatbot, setChatbot] = useState<React.ComponentType | undefined>(() => cachedFloatingChatbot);

  useEffect(() => {
    if (Chatbot) return;
    let active = true;
    const load = () => {
      import('./components/FloatingChatbot')
        .then(m => {
          cachedFloatingChatbot = m.FloatingChatbot;
          if (active) setChatbot(() => m.FloatingChatbot);
        })
        .catch(() => {});
    };
    if (isChatbotOpen) {
      load();
      return () => { active = false; };
    }
    const timer = window.setTimeout(load, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [Chatbot, isChatbotOpen]);

  return Chatbot ? <Chatbot /> : null;
};

const PAGE_TITLES: Record<string, string> = {
  '/': '¡Aventura Española! — Interactive Spanish A1 Learning Game',
  '/learn': 'Start Learning Spanish A1 — ¡Aventura Española!',
  '/map': 'Interactive Spain Map (15 A1 Cities) — ¡Aventura Española!',
  '/verbs': 'Spanish Verb Conjugation & Study Plan — ¡Aventura Española!',
  '/vocabulary': 'Spanish A1 Vocabulary & Review Notebook — ¡Aventura Española!',
  '/quiz': 'Spanish A1 Quizzes, Worksheets & Assignments — ¡Aventura Española!',
  '/settings': 'Account Settings — ¡Aventura Española!',
  '/syllabus': 'A1 Syllabus — ¡Aventura Española!',
};
const KNOWN_STANDARD_PATHS = new Set(Object.keys(PAGE_TITLES));

const GameMain: React.FC = () => {
  const { 
    progress, 
    currentScreen,
    setCurrentScreen,
    currentUserEmail,
    logoutUser,
    setIsChatbotOpen,
    isRemoteSyncReady, sessionUnavailable, retrySession, remoteStudyRevision,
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
  // In-app history changes do not load the destination HTML head.
  useEffect(() => {
    if (!KNOWN_STANDARD_PATHS.has(currentPathname)) return;
    const page = showSyllabus ? '/syllabus' : currentPathname;
    document.title = PAGE_TITLES[page];
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', 'https://espanolapp.vercel.app' + page);
    document.querySelector('meta[name="robots"]')?.setAttribute('content', page === '/settings' ? 'noindex, follow' : 'index, follow');
  }, [currentPathname, showSyllabus]);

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

  const pushCleanRoute = (path: string) => {
    if (typeof window === 'undefined') return;
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== path) {
      window.history.pushState(null, '', path);
    }
    const nextPath = (path.split('?')[0] || '/').replace(/\/+$/, '') || '/';
    setCurrentPathname(nextPath);
  };

  const dismissLesson = () => {
    setActiveLevelId(null);
    // Refreshing a paused /learn session should return to the city.
    if (window.location.pathname.replace(/\/+$/, '') === '/learn' && activeCityId) {
      window.history.replaceState(null, '', `/map?city=${encodeURIComponent(activeCityId)}`);
      setCurrentPathname('/map');
    }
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
    setShowTutorialModal(false);
    setUnlockedCityInfo(null);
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
    if (typeof window === 'undefined' || !currentUserEmail || !isRemoteSyncReady) return;

    const syncFromLocation = () => {
      const p = window.location.pathname.replace(/\/+$/, '') || '/';
      setCurrentPathname(p);
      const params = new URLSearchParams(window.location.search);
      const cityParam = params.get('city');
      const unlockedIds = unlockedCityIdsRef.current || [];

      // Reset all modal overlays and active quiz/festival states before applying route state
      closeAllSubpages();
      setActiveCityId(null);
      setHomeViewMode('journey-hub');

      if (p === '/learn' && params.get('view') === 'syllabus') {
        setShowSyllabus(true);
      } else if (p === '/learn') {
        setActiveCityId(nextCityToStudy(ALL_CITIES, progressRef.current)?.id ?? null);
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
  }, [currentUserEmail, isRemoteSyncReady]);

  // City unlock celebration state
  const [unlockedCityInfo, setUnlockedCityInfo] = useState<{
    completedCityName: string;
    nextCityId?: string;
  } | null>(null);

  // Auth screen mode: login or register
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Leave a public deep link intact for visitors, but always take an
  // explicit student sign-out to the login form, including from Settings.
  const signOut = () => {
    closeAllSubpages();
    setIsChatbotOpen(false);
    setActiveCityId(null);
    setHomeViewMode('journey-hub');
    setAuthMode('login');
    window.history.replaceState(null, '', '/');
    setCurrentPathname('/');
    logoutUser();
    window.scrollTo(0, 0);
  };

  // Live cloud curriculum sync revision (re-renders active city/level views when updated)
  const [, setCurriculumRevision] = useState<number>(0);

  // Authoritative server checks for direct /admin URL loads:
  // Layer 1 (?key= validated server-side against ADMIN_ACCESS_KEY) cloaks /admin with 404 unless unlocked;
  // Layer 2 verifies individual Teacher session cookie via /api/admin/session.
  const isDirectAdminRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');
  const [adminServerVerified, setAdminServerVerified] = useState<boolean | null>(null);
  const [adminPortalUnlocked, setAdminPortalUnlocked] = useState<boolean | null>(null);
  const [checkPortalEntry] = useState(createPortalEntryCheck);

  useEffect(() => {
    if (!isDirectAdminRoute && currentScreen !== 'admin' && currentScreen !== 'admin-login' && currentScreen !== 'admin-dashboard') {
      return;
    }
    let mounted = true;
    checkPortalEntry().then(({ session, unlocked }) => {
      if (mounted) {
        setAdminServerVerified(session);
        setAdminPortalUnlocked(unlocked);
      }
    });

    return () => {
      mounted = false;
    };
  }, [isDirectAdminRoute, currentScreen, checkPortalEntry]);

  const studentRoute = KNOWN_STANDARD_PATHS.has(currentPathname);
  const lastForcedCurriculumKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!studentRoute || !isRemoteSyncReady) return;
    const onUpdated = () => setCurriculumRevision(prev => prev + 1);
    const refresh = () => loadCloudCurriculum(true, currentUserEmail || undefined);
    window.addEventListener('aventura-curriculum-updated', onUpdated);
    const stop = subscribeCloudSync(refresh, ['curriculum', 'roster', 'subadmin']);
    lastForcedCurriculumKeyRef.current = `${currentUserEmail || ''}:${studentRoute}`;
    void refresh();
    return () => {
      stop();
      window.removeEventListener('aventura-curriculum-updated', onUpdated);
    };
  }, [currentUserEmail, studentRoute, isRemoteSyncReady]);

  // Keep cloud curriculum fresh as the student moves between pages and subpages
  const curriculumRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUserEmail || !studentRoute || !isRemoteSyncReady) return;
    const routeKey = `${currentUserEmail}:${activeCityId || ''}:${activeLevelId || ''}:${activeBossCityId || ''}:${isFestivalOpen}:${homeViewMode}`;
    if (curriculumRouteRef.current === null && lastForcedCurriculumKeyRef.current === `${currentUserEmail}:${studentRoute}`) {
      curriculumRouteRef.current = routeKey;
      return;
    }
    if (curriculumRouteRef.current === routeKey) return;
    curriculumRouteRef.current = routeKey;
    void loadCloudCurriculum(false, currentUserEmail);
  }, [
    currentUserEmail,
    studentRoute,
    isRemoteSyncReady,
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
  const activeLevel = activeCity && activeLevelId && canPlayLevel(activeCity, activeLevelId, progress)
    ? activeCity.levels.find(l => l.id === activeLevelId) ?? null : null;
  const activeBossCity = activeBossCityId && progress.unlockedCityIds.includes(activeBossCityId) ? getCityById(activeBossCityId) : null;

  // Secret Super-Admin path check (verified strictly server-side via SUPER_ADMIN_PATH; zero path string in client JS)
  const normalizedPathname = currentPathname;
  const isCandidateSuperAdminPath =
    typeof window !== 'undefined' &&
    !KNOWN_STANDARD_PATHS.has(normalizedPathname) &&
    !normalizedPathname.startsWith('/admin') &&
    normalizedPathname !== '/superadmin';

  const [pathCheck, setPathCheck] = useState<{ path: string; authorized: boolean } | null>(null);
  const superAdminPathVerified = pathCheck?.path === normalizedPathname ? pathCheck.authorized : null;

  useEffect(() => {
    if (!isCandidateSuperAdminPath) {
      setPathCheck(null);
      return;
    }
    let mounted = true;
    fetch(`/api/admin/superadmin?action=check-path&path=${encodeURIComponent(normalizedPathname)}`, {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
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
          setPathCheck({ path: normalizedPathname, authorized });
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
        <SuperAdminScreen
          onExit={() => {
            setPathCheck(null);
            navigateHomeFromOverlay();
          }}
        />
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
  if (!isRemoteSyncReady) {
    return (
      <main className="learner min-h-screen grid place-items-center">
        {sessionUnavailable ? (
          <div className="max-w-sm p-6 text-center space-y-4">
            <h1 className="font-serif text-2xl">We couldn’t load your progress</h1>
            <p role="alert">Check your connection and try again.</p>
            <button className="aventura-primary" onClick={retrySession}>Try again</button>
          </div>
        ) : <p role="status" className="font-semibold">Loading your adventure…</p>}
      </main>
    );
  }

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
     MAIN ADVENTURE APP SHELL (WORLD MAP / CITY / FESTIVAL)
     Where logged in clients resume their progress; first-time
     registrations display the Sofía guide as an overlay above it.
     ======================================================== */
  return (
    <div className="learner min-h-screen flex flex-col font-sans selection:bg-[#E05615] selection:text-white">
      {/* Top Navbar */}
      <Navbar
        onSignOut={signOut}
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
          pushCleanRoute('/learn?view=syllabus');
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
              if (!canPlayLevel(activeCity, levelId, progress)) return;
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
            key={currentUserEmail}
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
              if (!targetCity || !progress.unlockedCityIds.includes(cityId)) return;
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
              const city = getCityById(cityId);
              if (!city || !canPlayLevel(city, levelId, progress)) return;
              setActiveCityId(cityId);
              setActiveLevelId(levelId);
              pushCleanRoute(`/map?city=${encodeURIComponent(cityId)}`);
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
              pushCleanRoute('/learn?view=syllabus');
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
          key={activeLevel.id + ':' + remoteStudyRevision}
          level={activeLevel}
          cityId={activeCity.id}
          onClose={dismissLesson}
          onCompleteLevel={dismissLesson}
          onOpenBoss={(cId) => {
            setActiveLevelId(null);
            setActiveBossCityId(cId);
          }}
        />
      )}

      {/* Boss Mission Modal */}
      {activeBossCity?.bossMission && (
        <BossMissionModal
          key={currentUserEmail + ':' + activeBossCity.id + ':' + remoteStudyRevision}
          bossMission={activeBossCity.bossMission}
          cityName={activeBossCity.name}
          totalCityLevels={activeBossCity.levels.length}
          levelIds={activeBossCity.levels.map(l => l.id)}
          onClose={() => {
            setActiveBossCityId(null);
            dismissLesson();
          }}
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
              pushCleanRoute(`/map?city=${encodeURIComponent(nextId)}`);
            } else {
              returnToHomepage();
            }
          }}
        />
      )}

      {/* First-Time Registration Guide or Replayable Tutorial Modal (from Settings) */}
      {(currentScreen === 'tutorial' || showTutorialModal) && (
        <TutorialScreen
          onComplete={() => {
            if (currentScreen === 'tutorial') {
              completeOnboarding();
            } else {
              setShowTutorialModal(false);
            }
          }}
          onSkip={() => {
            if (currentScreen === 'tutorial') {
              completeOnboarding();
            } else {
              setShowTutorialModal(false);
            }
          }}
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
          onSignOut={signOut}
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
      <LazyFloatingChatbot key={currentUserEmail} />

      {/* Footer */}
      <footer className="border-t border-[#EADFCF] bg-[#FAF7F2] py-4 px-6 text-center text-xs text-[#7A6B60] space-y-2">
        <nav aria-label="Footer Navigation" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-bold">
          <a href="/" onClick={(e) => { e.preventDefault(); returnToHomepage(); }} className="hover:text-[#E05615]">Home</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/faq">FAQ</a>
          <a href="/cookies">Cookies</a>
          <a href="/terms">Terms</a>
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
