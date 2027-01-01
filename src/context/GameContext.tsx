import { resetCaminoKnowledgeSession } from '../utils/caminoCardHeading';
import type { BossCheckpoint, IncorrectQuestionRecord } from '../types';
import { mergeAssignmentMistakes } from '../utils/assignmentReview';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { PlayerProgress, PlayerCharacter, PlayerProfile, GameScreen, Question, LessonCheckpoint } from '../types';
import { storageService, INITIAL_PROGRESS, DEFAULT_PROFILE } from '../services/storageService';
import { authDatabaseService } from '../services/authDatabaseService';
import { clearLocalAssignmentsCache } from '../services/assignmentsService';
import { resetLocalCurriculumCache } from '../services/adminCurriculumService';
import { supabaseService } from '../services/supabaseClient';
import { soundService } from '../services/soundService';
import { getCityById, getNextCity, findCoreOrBankQuestionById, reconcileProgression } from '../data/citiesCore';
import { getQuestionVocabHints } from '../utils/vocabHintHelper';
import confetti from 'canvas-confetti';

export const REWARD_CONFIG = {
  FIRST_ATTEMPT_CORRECT_COINS: 100,
  COMPLETED_DIALOGUE_COINS: 250,
  CITY_COMPLETION_BONUS_COINS: 500,
  BOSS_COMPLETION_XP: 200,
  ENGLISH_TRANSLATION_COST_COINS: 1000,
  VOCAB_HINT_COST_COINS: 500,
  BOSS_MASTERY_THRESHOLD_PERCENT: 80
};

export interface ActiveQuizState {
  isActive: boolean;
  isAnswered: boolean;
  cityId?: string;
  cityName?: string;
  levelId?: string;
  levelTitle?: string;
  syllabusTopic?: string;
  questionPrompt?: string;
  submittedAnswer?: string;
  correctAnswer?: string;
  isCorrect?: boolean;
  explanation?: string;
  autoAskNonce?: number;
}

interface GameContextType {
  progress: PlayerProgress;
  currentScreen: GameScreen;
  activeCityId: string | null;
  activeLevelId: string | null;
  activeBossCityId: string | null;
  isFestivalOpen: boolean;
  soundMuted: boolean;
  activeQuizState: ActiveQuizState | null;
  setActiveQuizState: React.Dispatch<React.SetStateAction<ActiveQuizState | null>>;
  isChatbotOpen: boolean;
  setIsChatbotOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentScreen: (screen: GameScreen) => void;
  setActiveCityId: (id: string | null) => void;
  setActiveLevelId: (id: string | null) => void;
  setActiveBossCityId: (id: string | null) => void;
  setIsFestivalOpen: (open: boolean) => void;
  toggleSound: () => void;
  // Profile & onboarding
  updateProfile: (profile: Partial<PlayerProfile>) => void;
  updateCharacter: (character: PlayerCharacter) => void;
  completeOnboarding: () => void;
  startAsGuest: (name: string) => void;
  // Gameplay
  recordQuestionResult: (
    question: Question,
    cityId: string,
    levelId: string,
    isCorrect: boolean,
    isFirstAttempt: boolean,
    checkpoint: LessonCheckpoint
  ) => { coinsAwarded: number; isDuplicate: boolean };
  recordDialogueCompleted: (dialogueId: string) => { coinsAwarded: number; isDuplicate: boolean };
  purchaseTranslation: (questionId: string) => { success: boolean; reason?: string };
  purchaseVocabHint: (questionId: string) => { success: boolean; reason?: string; alreadyOwned?: boolean };
  recordLevelCompleted: (
    cityId: string,
    levelId: string,
    scorePercent: number,
    perfectFirstTry: boolean
  ) => void;
  recordBossAnswer: (cityId: string, checkpoint: BossCheckpoint, question: Question, correct: boolean) => void;
  recordBossCompleted: (
    cityId: string,
    scorePercent: number
  ) => { passed: boolean; unlockedNextCityId?: string; bonusCoins: number };
  markMistakeMastered: (questionId: string) => void;
  recordAssignmentMistakes: (mistakes: IncorrectQuestionRecord[], newAttempt?: boolean) => void;
  visitFestivalStall: (stallId: string, rewardCoins?: number) => void;
  recordFinalAssessment: (scorePercent: number) => { passed: boolean; certificateId: string };
  completeStudyDay: (dayNumber: number) => void;
  resetAllProgress: () => void;
  exportSaveFile: () => void;
  importSaveFile: (file: File) => Promise<void>;
  // Life System (3 max lives, 500 coins refill, 15m regen)
  loseLife: () => number;
  refillLivesWithCoins: () => { success: boolean; error?: string };
  secondsUntilNextLife: number | null;
  awardCoins: (amount: number) => void;
  awardLife: () => void;
  // Database Auth & Progress
  loginUser: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  registerUser: (email: string, password: string, name: string) => Promise<{ success: boolean; error?: string }>;
  logoutUser: () => void;
  currentUserEmail: string | null;
  isRemoteSyncReady: boolean;
  sessionUnavailable: boolean;
  retrySession: () => void;
  remoteStudyRevision: number;
}

export const LIFE_REFILL_COIN_COST = 500;
export const LIFE_REGEN_INTERVAL_SECONDS = 15 * 60; // 900 seconds (15 minutes)

export function calculateSecondsUntilNextLife(
  lives: number | undefined,
  lastLifeLostAt: string | undefined
): number | null {
  const currentLives = typeof lives === 'number' ? Math.min(3, lives) : 3;
  if (currentLives >= 3) return null;
  const now = Date.now();
  const lostAtMs = lastLifeLostAt ? new Date(lastLifeLostAt).getTime() : now;
  const safeLostAtMs = isNaN(lostAtMs) ? now : lostAtMs;
  const elapsedSeconds = Math.max(0, Math.floor((now - safeLostAtMs) / 1000));
  return Math.max(0, LIFE_REGEN_INTERVAL_SECONDS - (elapsedSeconds % LIFE_REGEN_INTERVAL_SECONDS));
}

const GameContext = createContext<GameContextType | undefined>(undefined);

export const GameProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(() => {
    return authDatabaseService.getCurrentSessionEmail();
  });

  useEffect(() => {
    resetCaminoKnowledgeSession();
  }, [currentUserEmail]);

  const [progress, setProgress] = useState<PlayerProgress>(() => {
    const sessionEmail = authDatabaseService.getCurrentSessionEmail();
    if (sessionEmail) {
      const userProg = authDatabaseService.loadUserProgress(sessionEmail);
      if (userProg) return reconcileProgression(userProg);
    }
    return reconcileProgression(storageService.loadProgress());
  });
  
  const remoteSnapshot = useRef<PlayerProgress | null>(null);
  const progressRef = useRef<PlayerProgress>(progress);
  progressRef.current = progress;
  
  // Track whether remote authoritative progress / server session check has finished
  const [isRemoteSyncReady, setIsRemoteSyncReady] = useState<boolean>(() => {
    if (!supabaseService.getConfig().isConfigured) return true;
    return false;
  });

  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [remoteStudyRevision, setRemoteStudyRevision] = useState(0);
  const retrySession = useCallback(() => {
    setSessionUnavailable(false);
    setRestoreAttempt(n => n + 1);
  }, []);

  // Verify HttpOnly server session and load authoritative progress on mount (never trusts localStorage email)
  useEffect(() => {
    authDatabaseService.init().catch(err => console.warn('Auth DB init error:', err));

    if (supabaseService.getConfig().isConfigured) {
      storageService.purgeLocalProgress();
    }

    const isAtAdminRoute = typeof window !== 'undefined' && (
      window.location.pathname.startsWith('/admin') ||
      window.location.search.includes('admin=') ||
      window.location.hash === '#admin'
    );

    if (isAtAdminRoute) {
      setIsRemoteSyncReady(true);
      return;
    }

    if (supabaseService.getConfig().isConfigured) {
      const controller = new AbortController();
      authDatabaseService.restoreServerSession(controller.signal).then(restored => {
        if (controller.signal.aborted) return;
        if (restored) {
          setCurrentUserEmail(restored.email);
          remoteSnapshot.current = reconcileProgression(restored.progress);
          setProgress(remoteSnapshot.current);
          if (!isAtAdminRoute) {
            setCurrentScreen('world-map');
          }
        } else {
          setCurrentUserEmail(null);
          if (!isAtAdminRoute) {
            setCurrentScreen('auth');
          }
        }
        setIsRemoteSyncReady(true);
      }).catch(() => {
        if (!controller.signal.aborted) setSessionUnavailable(true);
      });
      return () => controller.abort();
    } else {
      const sessionEmail = authDatabaseService.getCurrentSessionEmail();
      setIsRemoteSyncReady(true);
      if (!sessionEmail && !isAtAdminRoute) {
        setCurrentScreen('auth');
      }
    }
  }, [restoreAttempt]);

  // Determine initial screen: if client is not logged in, the 1st screen is Login ('auth')
  const getInitialScreen = (): GameScreen => {
    if (typeof window !== 'undefined') {
      const pathname = window.location.pathname;
      const urlParams = new URLSearchParams(window.location.search);
      if (pathname === '/admin/dashboard') {
        return 'admin-dashboard';
      }
      if (
        pathname === '/admin/login' ||
        pathname === '/admin' ||
        pathname.startsWith('/admin/') ||
        urlParams.get('admin') === 'true' ||
        urlParams.get('admin') === '1' ||
        window.location.hash === '#admin'
      ) {
        return 'admin-login';
      }
    }
    const sessionEmail = authDatabaseService.getCurrentSessionEmail();
    if (!sessionEmail) return 'auth';
    return 'world-map';
  };
  
  const [currentScreen, setCurrentScreen] = useState<GameScreen>(getInitialScreen);

  // Synchronize browser popstate navigation between /admin routes and app routes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const pathname = window.location.pathname;
      if (pathname === '/admin/dashboard') {
        setCurrentScreen('admin-dashboard');
      } else if (pathname === '/admin/login' || pathname === '/admin' || pathname.startsWith('/admin/')) {
        setCurrentScreen('admin-login');
      } else {
        setCurrentScreen(currentUserEmail ? 'world-map' : 'auth');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentUserEmail]);
  const [activeCityId, setActiveCityId] = useState<string | null>(null);
  const [activeLevelId, setActiveLevelId] = useState<string | null>(null);
  const [activeBossCityId, setActiveBossCityId] = useState<string | null>(null);
  const [isFestivalOpen, setIsFestivalOpen] = useState<boolean>(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(soundService.getIsMuted());
  const [activeQuizState, setActiveQuizState] = useState<ActiveQuizState | null>(null);
  const [isChatbotOpen, setIsChatbotOpen] = useState<boolean>(false);

  // Life Management Constants (3 max lives, 500 coins to refill, 15 minutes per free life)
  const secondsUntilNextLife = calculateSecondsUntilNextLife(
    progress.stats.lives,
    progress.stats.lastLifeLostAt
  );

  // Passive 15-Minute Life Regeneration Check (runs every 15s, re-renders ONLY when a life is actually awarded)
  useEffect(() => {
    const checkAndRegen = () => {
      const currentLives = typeof progress.stats.lives === 'number' ? Math.min(3, progress.stats.lives) : 3;
      if (currentLives >= 3) {
        return;
      }

      const now = Date.now();
      const lostAtMs = progress.stats.lastLifeLostAt ? new Date(progress.stats.lastLifeLostAt).getTime() : now;
      const safeLostAtMs = isNaN(lostAtMs) ? now : lostAtMs;
      const elapsedSeconds = Math.max(0, Math.floor((now - safeLostAtMs) / 1000));
      const earnedLives = Math.floor(elapsedSeconds / LIFE_REGEN_INTERVAL_SECONDS);

      if (earnedLives > 0) {
        const newLives = Math.min(3, currentLives + earnedLives);
        const remainderSeconds = elapsedSeconds % LIFE_REGEN_INTERVAL_SECONDS;
        const newLostAt = newLives >= 3 ? undefined : new Date(now - remainderSeconds * 1000).toISOString();

        setProgress(prev => ({
          ...prev,
          stats: {
            ...prev.stats,
            lives: newLives,
            maxLives: 3,
            lastLifeLostAt: newLostAt
          }
        }));
      }
    };

    checkAndRegen();
    const interval = setInterval(checkAndRegen, 15000);
    return () => clearInterval(interval);
  }, [progress.stats.lives, progress.stats.lastLifeLostAt]);

  // Deduct 1 life when a question is answered incorrectly
  const loseLife = useCallback((): number => {
    let remaining = 0;
    setProgress(prev => {
      const current = typeof prev.stats.lives === 'number' ? Math.min(3, prev.stats.lives) : 3;
      const updated = Math.max(0, current - 1);
      remaining = updated;
      const nowIso = new Date().toISOString();
      return {
        ...prev,
        stats: {
          ...prev.stats,
          lives: updated,
          maxLives: 3,
          lastLifeLostAt: prev.stats.lastLifeLostAt || nowIso
        }
      };
    });
    return remaining;
  }, []);

  // Spend 500 coins to get 1 life immediately (up to max 3)
  const refillLivesWithCoins = useCallback((): { success: boolean; error?: string } => {
    const snap = progressRef.current;
    const currentLives = typeof snap.stats.lives === 'number' ? snap.stats.lives : 3;
    if (currentLives >= 3) {
      return {
        success: false,
        error: 'Ya tienes el máximo de vidas (3/3 ❤️).'
      };
    }

    if (snap.stats.coins < LIFE_REFILL_COIN_COST) {
      return {
        success: false,
        error: `No tienes suficientes monedas (necesitas ${LIFE_REFILL_COIN_COST} 🪙, tienes ${snap.stats.coins} 🪙).`
      };
    }

    setProgress(prev => {
      const cur = typeof prev.stats.lives === 'number' ? prev.stats.lives : 3;
      if (cur >= 3 || prev.stats.coins < LIFE_REFILL_COIN_COST) {
        return prev;
      }
      const nextLives = Math.min(3, cur + 1);
      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: Math.max(0, prev.stats.coins - LIFE_REFILL_COIN_COST),
          lives: nextLives,
          maxLives: 3,
          lastLifeLostAt: nextLives >= 3 ? undefined : prev.stats.lastLifeLostAt
        }
      };
    });

    soundService.playLevelComplete();
    return { success: true };
  }, []);

  // Save answers immediately. Debounce less time-sensitive changes.
  const lastLocalWriteAtRef = useRef(0);
  const progressQueue = useRef(Promise.resolve(true));
  const lastStudyState = useRef(progress);
  const pendingSave = useRef<{ email: string; snapshot: PlayerProgress } | null>(null);

  const enqueueProgress = useCallback((email: string, snapshot: PlayerProgress) => {
    const entry = { email, snapshot };
    pendingSave.current = entry;
    const write = async () => {
      if (pendingSave.current !== entry) return true;
      const saved = await authDatabaseService.saveUserProgress(email, snapshot);
      if (saved && pendingSave.current === entry) {
        remoteSnapshot.current = snapshot;
        pendingSave.current = null;
      }
      return saved;
    };
    progressQueue.current = progressQueue.current.then(write, write).catch(() => false);
    return progressQueue.current;
  }, []);

  useEffect(() => {
    // CRITICAL: Do NOT write uninitialized local progress to database while remote load is still in flight!
    if (!isRemoteSyncReady) {
      return;
    }

    storageService.saveProgress(progress);
    const studyChanged = lastStudyState.current.lessonCheckpoints !== progress.lessonCheckpoints ||
      lastStudyState.current.bossCheckpoints !== progress.bossCheckpoints ||
      lastStudyState.current.completedBosses !== progress.completedBosses ||
      lastStudyState.current.incorrectQuestions !== progress.incorrectQuestions;
    lastStudyState.current = progress;
    if (remoteSnapshot.current === progress) return;
    lastLocalWriteAtRef.current = Date.now();
    const emailToSave = currentUserEmail;
    if (emailToSave) {
      if (studyChanged) {
        void enqueueProgress(emailToSave, progress);
        return;
      }
      const saveTimer = setTimeout(() => {
        void enqueueProgress(emailToSave, progress);
      }, 800);
      return () => clearTimeout(saveTimer);
    }
  }, [progress, currentUserEmail, isRemoteSyncReady, enqueueProgress]);

  // 30-second periodic cloud progress sync (+ tab focus/visibility) when authenticated
  useEffect(() => {
    if (typeof window === 'undefined' || !currentUserEmail || !isRemoteSyncReady) return;
    if (!supabaseService.getConfig().isConfigured) return;

    let active = true;
    let isSyncing = false;
    const syncRemoteProgress = async () => {
      if (isSyncing) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (Date.now() - lastLocalWriteAtRef.current < 2000) return;
      isSyncing = true;
      try {
        const before = progressRef.current;
        const pending = pendingSave.current;
        if (pending?.email === currentUserEmail) {
          // Retry only the current snapshot, never a failed save from a previous account.
          await progressQueue.current;
          if (active && pendingSave.current === pending && before === pending.snapshot && progressRef.current === before) {
            await enqueueProgress(currentUserEmail, before);
          }
          return;
        }
        const remote = await authDatabaseService.readRemoteProgress(currentUserEmail);
        if (active && remote && progressRef.current === before && !pendingSave.current &&
            JSON.stringify(remote) !== JSON.stringify(before)) {
          // Only reinitialize the open exercise if this exercise changed on another device.
          // Database JSON may reorder object keys, even for our own last save.
          const levelPosition = (entry?: LessonCheckpoint) => entry &&
            JSON.stringify([entry.answered, entry.firstTries, entry.retry, entry.questionIds]);
          const bossPosition = (entry?: BossCheckpoint) => entry &&
            JSON.stringify([entry.missionId, entry.answers.map(a => [a.id, a.answer])]);
          const levelChanged = activeLevelId && levelPosition(before.lessonCheckpoints?.[activeLevelId])
            !== levelPosition(remote.lessonCheckpoints?.[activeLevelId]);
          const bossChanged = activeBossCityId && bossPosition(before.bossCheckpoints?.[activeBossCityId])
            !== bossPosition(remote.bossCheckpoints?.[activeBossCityId]);
          if (levelChanged || bossChanged) setRemoteStudyRevision(n => n + 1);
          remoteSnapshot.current = remote;
          setProgress(previous => previous === before ? remote : previous);
        }
      } catch {
        // Silent background sync failure; local progress remains intact
      } finally {
        isSyncing = false;
      }
    };

    const intervalId = window.setInterval(syncRemoteProgress, 30_000);
    window.addEventListener('focus', syncRemoteProgress);
    window.addEventListener('online', syncRemoteProgress);
    window.addEventListener('pageshow', syncRemoteProgress);
    document.addEventListener('visibilitychange', syncRemoteProgress);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncRemoteProgress);
      window.removeEventListener('online', syncRemoteProgress);
      window.removeEventListener('pageshow', syncRemoteProgress);
      document.removeEventListener('visibilitychange', syncRemoteProgress);
    };
  }, [currentUserEmail, isRemoteSyncReady, enqueueProgress, activeLevelId, activeBossCityId]);

  // Update streak if a new day has arrived
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    if (progress.stats.lastActiveDate !== today) {
      setProgress(prev => {
        const lastDate = new Date(prev.stats.lastActiveDate);
        const currentDate = new Date(today);
        const diffDays = Math.round((currentDate.getTime() - lastDate.getTime()) / (1000 * 3600 * 24));
        const newStreak = diffDays === 1 ? prev.stats.streak + 1 : (diffDays === 0 ? prev.stats.streak : 1);
        return {
          ...prev,
          stats: {
            ...prev.stats,
            streak: newStreak,
            lastActiveDate: today
          }
        };
      });
    }
  }, [progress.stats.lastActiveDate]);

  const toggleSound = useCallback(() => {
    setSoundMuted(prev => {
      const next = !prev;
      soundService.setMuted(next);
      return next;
    });
  }, []);

  // Profile & Onboarding
  const updateProfile = useCallback((updates: Partial<PlayerProfile>) => {
    setProgress(prev => ({
      ...prev,
      profile: { ...prev.profile, ...updates }
    }));
  }, []);

  const updateCharacter = useCallback((character: PlayerCharacter) => {
    setProgress(prev => ({
      ...prev,
      profile: { ...prev.profile, character }
    }));
  }, []);

  const completeOnboarding = useCallback(() => {
    setProgress(prev => {
      const updated: PlayerProgress = {
        ...prev,
        profile: {
          ...prev.profile,
          onboardingStep: 5,
          tutorialCompleted: true
        }
      };
      if (currentUserEmail) {
        void enqueueProgress(currentUserEmail, updated);
      }
      return updated;
    });
    setCurrentScreen('world-map');
  }, [currentUserEmail, enqueueProgress]);

  const startAsGuest = useCallback((name: string) => {
    const guestId = `guest_${Date.now().toString(36)}`;
    setProgress(prev => ({
      ...prev,
      profile: {
        ...prev.profile,
        id: guestId,
        displayName: name || 'Viajero',
        isGuest: true,
        createdAt: new Date().toISOString(),
        onboardingStep: 2 // Moves to character creator
      }
    }));
  }, []);

  // Database Auth: Login existing user and restore their exact saved progress from Supabase
  const loginUser = useCallback(async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { user, progress: loadedProgress } = await authDatabaseService.login(email, password);
      setIsRemoteSyncReady(true);
      setCurrentUserEmail(user.email);
      // From the 2nd login onward, never show the first-time guide again.
      const nextProgress = loadedProgress.profile.tutorialCompleted === false
        ? {
            ...loadedProgress,
            profile: { ...loadedProgress.profile, onboardingStep: 5, tutorialCompleted: true }
          }
        : loadedProgress;
      remoteSnapshot.current = loadedProgress;
      setProgress(nextProgress);

      // Direct user straight to their progress where they left off
      setCurrentScreen('world-map');
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error al iniciar sesión.' };
    }
  }, []);

  // Database Auth: Register new user account and persist their initial progress directly to Supabase
  const registerUser = useCallback(async (email: string, password: string, name: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { user, progress: registeredProgress } = await authDatabaseService.register(
        email, 
        password, 
        name,
        progress.profile.isGuest ? progress : undefined
      );
      setIsRemoteSyncReady(true);
      setCurrentUserEmail(user.email);
      setProgress(registeredProgress);
      // Show the guided tour once for brand-new registrations only.
      setCurrentScreen(registeredProgress.profile.tutorialCompleted ? 'world-map' : 'tutorial');
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error al registrar la cuenta.' };
    }
  }, [progress]);

  // Database Auth: Log out user, save their current progress to Supabase, and return to 1st screen (Login page)
  const logoutUser = useCallback(() => {
    if (currentUserEmail) {
      pendingSave.current = null;
      if (progress !== remoteSnapshot.current) void authDatabaseService.saveUserProgress(currentUserEmail, progress);
    }
    authDatabaseService.logout();
    setCurrentUserEmail(null);
    storageService.purgeLocalProgress();
    clearLocalAssignmentsCache('student', currentUserEmail || undefined);
    resetLocalCurriculumCache();
    const guestProgress: PlayerProgress = {
      ...INITIAL_PROGRESS,
      profile: {
        ...DEFAULT_PROFILE,
        id: '',
        displayName: 'Viajero',
        isGuest: false,
        createdAt: new Date().toISOString(),
        onboardingStep: 5,
        tutorialCompleted: true
      }
    };
    setProgress(guestProgress);
    setCurrentScreen('auth');
  }, [currentUserEmail, progress]);

  // Record single question attempt with anti-duplication safeguards
  const recordQuestionResult = useCallback((
    question: Question,
    cityId: string,
    levelId: string,
    isCorrect: boolean,
    isFirstAttempt: boolean,
    checkpoint: LessonCheckpoint
  ): { coinsAwarded: number; isDuplicate: boolean } => {
    let coinsAwarded = 0;
    let isDuplicate = false;

    setProgress(prev => {
      let newCoins = prev.stats.coins;
      let newXp = prev.stats.xp;
      const rewardedList = [...prev.rewardedQuestionFirstTries];
      const incorrectMap = { ...prev.incorrectQuestions };

      if (isCorrect) {
        newXp += 15;
        // Check if first-attempt reward was already claimed for this question ID
        if (isFirstAttempt) {
          if (!rewardedList.includes(question.id)) {
            coinsAwarded = REWARD_CONFIG.FIRST_ATTEMPT_CORRECT_COINS;
            newCoins += coinsAwarded;
            rewardedList.push(question.id);
          } else {
            isDuplicate = true;
          }
        }
        // If question was in mistakes list, mark mastered
        if (incorrectMap[question.id]) {
          incorrectMap[question.id] = {
            ...incorrectMap[question.id],
            mastered: true
          };
        }
      } else {
        // Track incorrect attempt for Spaced Review Notebook
        const existing = incorrectMap[question.id];
        incorrectMap[question.id] = {
          questionId: question.id,
          cityId,
          levelId,
          prompt: question.prompt,
          explanation: question.explanation,
          lastFailedAt: new Date().toISOString(),
          failCount: existing ? existing.failCount + 1 : 1,
          mastered: false
        };
      }

      // Manage lives deduction on wrong answer
      let currentLives = typeof prev.stats.lives === 'number' ? Math.min(3, prev.stats.lives) : 3;
      let newLastLifeLostAt = prev.stats.lastLifeLostAt;

      if (!isCorrect) {
        currentLives = Math.max(0, currentLives - 1);
        if (!newLastLifeLostAt) {
          newLastLifeLostAt = new Date().toISOString();
        }
      }

      // Check level-up from XP
      const newLevel = Math.floor(newXp / 300) + 1;

      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: newCoins,
          xp: newXp,
          level: newLevel,
          lives: currentLives,
          maxLives: 3,
          lastLifeLostAt: currentLives < 3 ? newLastLifeLostAt : undefined
        },
        rewardedQuestionFirstTries: rewardedList,
        lessonCheckpoints: { ...prev.lessonCheckpoints, [levelId]: checkpoint },
        incorrectQuestions: incorrectMap
      };
    });

    if (coinsAwarded > 0) {
      soundService.playCoinReward();
    }

    return { coinsAwarded, isDuplicate };
  }, []);

  // Record dialogue completed with 250 coins and anti-duplication
  const recordDialogueCompleted = useCallback((dialogueId: string): { coinsAwarded: number; isDuplicate: boolean } => {
    let coinsAwarded = 0;
    let isDuplicate = false;

    setProgress(prev => {
      if (prev.rewardedDialogueIds.includes(dialogueId)) {
        isDuplicate = true;
        return prev;
      }

      coinsAwarded = REWARD_CONFIG.COMPLETED_DIALOGUE_COINS;
      const newCoins = prev.stats.coins + coinsAwarded;
      const newXp = prev.stats.xp + 40;
      const newLevel = Math.floor(newXp / 300) + 1;

      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: newCoins,
          xp: newXp,
          level: newLevel
        },
        rewardedDialogueIds: [...prev.rewardedDialogueIds, dialogueId]
      };
    });

    if (coinsAwarded > 0) {
      soundService.playCoinReward();
    }

    return { coinsAwarded, isDuplicate };
  }, []);

  // Purchase English translation with balance check and anti-duplication
  const purchaseTranslation = useCallback((questionId: string): { success: boolean; reason?: string } => {
    let success = false;
    let reason: string | undefined;

    setProgress(prev => {
      // Already purchased?
      if (prev.purchasedTranslations.includes(questionId)) {
        success = true;
        return prev; // Already unlocked, no charge
      }

      // Sufficient balance?
      if (prev.stats.coins < REWARD_CONFIG.ENGLISH_TRANSLATION_COST_COINS) {
        reason = `Not enough coins. You need ${REWARD_CONFIG.ENGLISH_TRANSLATION_COST_COINS} coins, but you have ${prev.stats.coins}.`;
        return prev;
      }

      // Deduct coins safely
      success = true;
      const newCoins = prev.stats.coins - REWARD_CONFIG.ENGLISH_TRANSLATION_COST_COINS;

      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: newCoins
        },
        purchasedTranslations: [...prev.purchasedTranslations, questionId]
      };
    });

    return { success, reason };
  }, []);

  // Purchase vocabulary hint ("Pista de vocabulario") for 500 coins with anti-duplication
  const purchaseVocabHint = useCallback((questionId: string): { success: boolean; reason?: string; alreadyOwned?: boolean } => {
    const targetQuestion = findCoreOrBankQuestionById(questionId);
    if (targetQuestion && getQuestionVocabHints(targetQuestion).length === 0) {
      return {
        success: false,
        reason: 'No keyword provided by teacher — no coins deducted.'
      };
    }

    const currentProg = progressRef.current;
    const existingHints = currentProg.purchasedVocabHints || [];

    // Already purchased? Show hint for free
    if (existingHints.includes(questionId)) {
      return { success: true, alreadyOwned: true };
    }

    // Sufficient balance?
    if (currentProg.stats.coins < REWARD_CONFIG.VOCAB_HINT_COST_COINS) {
      return {
        success: false,
        reason: `¡No tienes suficientes monedas! Necesitas ${REWARD_CONFIG.VOCAB_HINT_COST_COINS} 🪙, pero tienes ${currentProg.stats.coins} 🪙.`
      };
    }

    // Deduct coins safely
    setProgress(prev => {
      const existing = prev.purchasedVocabHints || [];
      if (existing.includes(questionId)) return prev;
      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: prev.stats.coins - REWARD_CONFIG.VOCAB_HINT_COST_COINS
        },
        purchasedVocabHints: [...existing, questionId]
      };
    });

    return { success: true };
  }, []);

  // Record level completed
  const recordLevelCompleted = useCallback((
    cityId: string,
    levelId: string,
    scorePercent: number,
    perfectFirstTry: boolean
  ) => {
    setProgress(prev => {
      const existing = prev.completedLevels[levelId];
      const lessonCheckpoints = { ...prev.lessonCheckpoints };
      delete lessonCheckpoints[levelId];
      const stars = scorePercent >= 90 ? 3 : scorePercent >= 70 ? 2 : 1;

      const completedLevels = {
        ...prev.completedLevels,
        [levelId]: {
          stars: Math.max(stars, existing ? existing.stars : 0),
          scorePercent: Math.max(scorePercent, existing ? existing.scorePercent : 0),
          firstTryPerfect: Boolean(perfectFirstTry || existing?.firstTryPerfect),
          completedAt: new Date().toISOString()
        }
      };

      const newXp = prev.stats.xp + 50;
      const newLevel = Math.floor(newXp / 300) + 1;

      const unlockedCityIds = [...prev.unlockedCityIds];
      const cityObj = getCityById(cityId);
      const isBossPassed = Boolean(prev.completedBosses[cityId]?.passed);
      if (cityObj && isBossPassed) {
        const cityCompletedCount = cityObj.levels.filter(l => Boolean(completedLevels[l.id])).length;
        if (cityObj.levels.length > 0 && cityCompletedCount >= cityObj.levels.length) {
          const nextCity = getNextCity(cityId);
          if (nextCity && !unlockedCityIds.includes(nextCity.id)) {
            unlockedCityIds.push(nextCity.id);
          }
        }
      }

      return reconcileProgression({
        ...prev,
        stats: {
          ...prev.stats,
          xp: newXp,
          level: newLevel
        },
        completedLevels,
        lessonCheckpoints,
        unlockedCityIds
      });
    });
  }, []);

  const recordBossAnswer = useCallback((
    cityId: string, checkpoint: BossCheckpoint, question: Question, correct: boolean
  ) => {
    const failedAt = new Date().toISOString();
    setProgress(prev => {
      const existing = prev.incorrectQuestions[question.id];
      const incorrectQuestions = { ...prev.incorrectQuestions };
      if (!correct) {
        incorrectQuestions[question.id] = {
          questionId: question.id, cityId, levelId: checkpoint.missionId,
          prompt: question.prompt, explanation: question.explanation,
          failCount: (existing?.failCount ?? 0) + 1, lastFailedAt: failedAt, mastered: false
        };
      } else if (existing) {
        incorrectQuestions[question.id] = { ...existing, mastered: true };
      }
      return { ...prev, incorrectQuestions, bossCheckpoints: { ...prev.bossCheckpoints, [cityId]: checkpoint } };
    });
  }, []);

  const recordBossCompleted = useCallback((
    cityId: string,
    scorePercent: number
  ): { passed: boolean; unlockedNextCityId?: string; bonusCoins: number } => {
    const passed = scorePercent >= REWARD_CONFIG.BOSS_MASTERY_THRESHOLD_PERCENT;
    const snap = progressRef.current;
    let unlockedNextCityId: string | undefined;
    let bonusCoins = 0;

    if (passed) {
      const cityObj = getCityById(cityId);
      const cityCompletedCount = cityObj ? cityObj.levels.filter(l => Boolean(snap.completedLevels[l.id])).length : 0;
      const requiredLevelsCount = cityObj && cityObj.levels.length > 0 ? cityObj.levels.length : 10;
      const previouslyPassed = Boolean(snap.completedBosses[cityId]?.passed);

      if (cityCompletedCount >= requiredLevelsCount || previouslyPassed) {
        const nextCity = getNextCity(cityId);
        if (nextCity && !snap.unlockedCityIds.includes(nextCity.id)) {
          unlockedNextCityId = nextCity.id;
        }
        if (!snap.rewardedCityCompletionIds.includes(cityId)) {
          bonusCoins = REWARD_CONFIG.CITY_COMPLETION_BONUS_COINS;
        }
      }
    }

    setProgress(prev => {
      const bossCheckpoints = { ...prev.bossCheckpoints };
      delete bossCheckpoints[cityId];
      const completedBosses = {
        ...prev.completedBosses,
        [cityId]: {
          scorePercent: Math.max(prev.completedBosses[cityId]?.scorePercent ?? 0, scorePercent),
          passed: passed || Boolean(prev.completedBosses[cityId]?.passed),
          completedAt: new Date().toISOString()
        }
      };

      const unlockedCityIds = [...prev.unlockedCityIds];
      const rewardedCities = [...prev.rewardedCityCompletionIds];
      let newCoins = prev.stats.coins;
      let newXp = prev.stats.xp;

      if (passed) {
        const cityObj = getCityById(cityId);
        const cityCompletedCount = cityObj ? cityObj.levels.filter(l => Boolean(prev.completedLevels[l.id])).length : 0;
        const requiredLevelsCount = cityObj && cityObj.levels.length > 0 ? cityObj.levels.length : 10;
        const previouslyPassed = Boolean(prev.completedBosses[cityId]?.passed);

        if (cityCompletedCount >= requiredLevelsCount || previouslyPassed) {
          const nextCity = getNextCity(cityId);
          if (nextCity && !unlockedCityIds.includes(nextCity.id)) {
            unlockedCityIds.push(nextCity.id);
          }

          if (!rewardedCities.includes(cityId)) {
            newCoins += REWARD_CONFIG.CITY_COMPLETION_BONUS_COINS;
            rewardedCities.push(cityId);
          }

          newXp += REWARD_CONFIG.BOSS_COMPLETION_XP;
        }
      }

      const achievements = { ...prev.achievements };
      if (passed) {
        achievements[`boss_${cityId}`] = new Date().toISOString();
        if (cityId === 'madrid') achievements.first_boss = new Date().toISOString();
        if (cityId === 'salamanca') achievements.module1_graduate = new Date().toISOString();
        if (cityId === 'granada') achievements.module2_graduate = new Date().toISOString();
        if (cityId === 'cadiz') achievements.module3_graduate = new Date().toISOString();
        if (cityId === 'zaragoza') achievements.module4_graduate = new Date().toISOString();
        if (cityId === 'santiago') achievements.camino_conqueror = new Date().toISOString();
      }

      const newLevel = Math.floor(newXp / 300) + 1;

      return reconcileProgression({
        ...prev,
        stats: {
          ...prev.stats,
          coins: newCoins,
          xp: newXp,
          level: newLevel
        },
        unlockedCityIds,
        completedBosses,
        bossCheckpoints,
        rewardedCityCompletionIds: rewardedCities,
        achievements
      });
    });

    if (passed) {
      soundService.playVictoryFanfare();
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 }
        });
      } catch {
        // ignore if confetti unavailable in environment
      }
    }

    return { passed, unlockedNextCityId, bonusCoins };
  }, []);

  const recordAssignmentMistakes = useCallback((mistakes: IncorrectQuestionRecord[], newAttempt = false) => {
    if (!currentUserEmail || !mistakes.length) return;
    setProgress(prev => {
      if (prev.profile.email?.trim().toLowerCase() !== currentUserEmail.trim().toLowerCase()) return prev;
      const incorrectQuestions = mergeAssignmentMistakes(prev.incorrectQuestions, mistakes, newAttempt);
      return incorrectQuestions === prev.incorrectQuestions ? prev : { ...prev, incorrectQuestions };
    });
  }, [currentUserEmail]);

  // Mark mistake as mastered in spaced review notebook (awards +25 XP only once per mistake)
  const markMistakeMastered = useCallback((questionId: string) => {
    let newlyMastered = false;
    setProgress(prev => {
      const existing = prev.incorrectQuestions[questionId];
      if (!existing || existing.mastered) {
        return prev;
      }
      newlyMastered = true;
      const incorrectMap = {
        ...prev.incorrectQuestions,
        [questionId]: {
          ...existing,
          mastered: true
        }
      };
      return {
        ...prev,
        stats: {
          ...prev.stats,
          xp: prev.stats.xp + 25
        },
        incorrectQuestions: incorrectMap
      };
    });
    if (newlyMastered || !progressRef.current.incorrectQuestions[questionId]?.mastered) {
      soundService.playCorrect();
    }
  }, []);

  // Visit festival stall
  const visitFestivalStall = useCallback((stallId: string, rewardCoins: number = 200) => {
    setProgress(prev => {
      if (prev.festivalVisitedStalls.includes(stallId)) return prev;
      return {
        ...prev,
        stats: {
          ...prev.stats,
          coins: prev.stats.coins + rewardCoins,
          xp: prev.stats.xp + 50
        },
        festivalVisitedStalls: [...prev.festivalVisitedStalls, stallId]
      };
    });
    soundService.playCoinReward();
  }, []);

  // Award custom coins (e.g. from festival games, fortune wheel, tomatina)
  const awardCoins = useCallback((amount: number) => {
    setProgress(prev => ({
      ...prev,
      stats: {
        ...prev.stats,
        coins: Math.max(0, prev.stats.coins + amount)
      }
    }));
  }, []);

  // Award 1 life up to max 3
  const awardLife = useCallback(() => {
    setProgress(prev => {
      const current = typeof prev.stats.lives === 'number' ? prev.stats.lives : 3;
      const updated = Math.min(3, current + 1);
      return {
        ...prev,
        stats: {
          ...prev.stats,
          lives: updated,
          maxLives: 3,
          lastLifeLostAt: updated >= 3 ? undefined : prev.stats.lastLifeLostAt
        }
      };
    });
  }, []);

  // Record cumulative final assessment
  const recordFinalAssessment = useCallback((scorePercent: number): { passed: boolean; certificateId: string } => {
    const passed = scorePercent >= 70;
    const certificateId = `AE-A1-${Date.now().toString(36).toUpperCase()}`;

    setProgress(prev => {
      const achievements = { ...prev.achievements };
      if (passed) {
        achievements.fiesta_legend = new Date().toISOString();
      }
      return {
        ...prev,
        stats: {
          ...prev.stats,
          xp: prev.stats.xp + (passed ? 500 : 100),
          coins: prev.stats.coins + (passed ? 1000 : 100)
        },
        finalAssessmentCompleted: {
          scorePercent,
          passed,
          completedAt: new Date().toISOString(),
          certificateId
        },
        achievements
      };
    });

    if (passed) {
      soundService.playVictoryFanfare();
      try {
        confetti({
          particleCount: 150,
          spread: 100,
          origin: { y: 0.5 }
        });
      } catch {
        // ignore
      }
    }

    return { passed, certificateId };
  }, []);

  // Mark study schedule day as completed
  const completeStudyDay = useCallback((dayNumber: number) => {
    setProgress(prev => {
      if (prev.completedStudyDays.includes(dayNumber)) return prev;
      return {
        ...prev,
        completedStudyDays: [...prev.completedStudyDays, dayNumber],
        stats: {
          ...prev.stats,
          coins: prev.stats.coins + 50,
          xp: prev.stats.xp + 30
        }
      };
    });
  }, []);

  // Reset all progress while preserving authenticated student identity
  const resetAllProgress = useCallback(() => {
    const fresh = storageService.resetProgress();
    const prevProfile = progressRef.current?.profile;
    const preserved = currentUserEmail
      ? {
          ...fresh,
          profile: {
            ...fresh.profile,
            id: prevProfile?.id || '',
            email: currentUserEmail,
            displayName: prevProfile?.displayName || currentUserEmail.split('@')[0] || 'Viajero',
            isGuest: false,
            tutorialCompleted: true,
            onboardingStep: 5
          }
        }
      : fresh;
    setProgress(reconcileProgression(preserved));
    setCurrentScreen(currentUserEmail ? 'world-map' : 'welcome');
    setActiveCityId(null);
    setActiveLevelId(null);
    setActiveBossCityId(null);
    setIsFestivalOpen(false);
  }, [currentUserEmail]);

  // Export progress
  const exportSaveFile = useCallback(() => {
    storageService.exportProgress(progress);
  }, [progress]);

  // Import progress
  const importSaveFile = useCallback(async (file: File) => {
    const loaded = await storageService.importProgress(file);
    setProgress(reconcileProgression(loaded));
  }, []);

  return (
    <GameContext.Provider
      value={{
        progress,
        currentScreen,
        activeCityId,
        activeLevelId,
        activeBossCityId,
        isFestivalOpen,
        soundMuted,
        activeQuizState,
        setActiveQuizState,
        isChatbotOpen,
        setIsChatbotOpen,
        setCurrentScreen,
        setActiveCityId,
        setActiveLevelId,
        setActiveBossCityId,
        setIsFestivalOpen,
        toggleSound,
        updateProfile,
        updateCharacter,
        completeOnboarding,
        startAsGuest,
        recordQuestionResult,
        recordDialogueCompleted,
        purchaseTranslation,
        purchaseVocabHint,
        recordLevelCompleted,
        recordBossAnswer,
        recordBossCompleted,
        markMistakeMastered,
        recordAssignmentMistakes,
        visitFestivalStall,
        recordFinalAssessment,
        completeStudyDay,
        resetAllProgress,
        exportSaveFile,
        importSaveFile,
        loseLife,
        refillLivesWithCoins,
        secondsUntilNextLife,
        awardCoins,
        awardLife,
        loginUser,
        registerUser,
        logoutUser,
        currentUserEmail,
        isRemoteSyncReady,
        sessionUnavailable,
        retrySession,
        remoteStudyRevision
      }}
    >
      {children}
    </GameContext.Provider>
  );
};

export const useGame = () => {
  const context = useContext(GameContext);
  if (!context) {
    throw new Error('useGame must be used within a GameProvider');
  }
  return context;
};

/**
 * Localized hook for components needing a 1-second live countdown timer (e.g. Navbar, OutOfLivesModal).
 * Confines 1-second re-renders strictly to the mounting component without re-rendering the whole app tree.
 */
export function useLifeCountdown(): number | null {
  const { progress } = useGame();
  const [remaining, setRemaining] = useState<number | null>(() =>
    calculateSecondsUntilNextLife(progress.stats.lives, progress.stats.lastLifeLostAt)
  );

  useEffect(() => {
    const update = () => {
      setRemaining(calculateSecondsUntilNextLife(progress.stats.lives, progress.stats.lastLifeLostAt));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [progress.stats.lives, progress.stats.lastLifeLostAt]);

  return remaining;
}

