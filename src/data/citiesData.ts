import { City, Level, Question, PlayerProgress } from '../types';
import { playableBoss, playableLevel } from './spanishPractice/bank';
import { MODULE1_CITIES } from './cities/module1Cities';
import { MODULE2_CITIES } from './cities/module2Cities';
import { MODULE3_CITIES } from './cities/module3Cities';
import { MODULE4_CITIES } from './cities/module4Cities';
import { MODULE5_CITIES } from './cities/module5Cities';

function initCurriculum(): City[] {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = window.localStorage.getItem('aventura_custom_curriculum_v1');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.cities && Array.isArray(parsed.cities) && parsed.cities.length > 0) {
          return parsed.cities;
        }
      }
    } catch {
      // fallback
    }
  }
  return [
    ...MODULE1_CITIES,
    ...MODULE2_CITIES,
    ...MODULE3_CITIES,
    ...MODULE4_CITIES,
    ...MODULE5_CITIES,
  ];
}

export const ALL_CITIES: City[] = initCurriculum();

export function getCityById(cityId: string): City | undefined {
  return ALL_CITIES.find(c => c.id === cityId);
}

export function getCityByNumber(number: number): City | undefined {
  return ALL_CITIES.find(c => c.number === number);
}

export function getLevelById(cityId: string, levelId: string): Level | undefined {
  const city = getCityById(cityId);
  if (!city) return undefined;
  const level = city.levels.find(l => l.id === levelId);
  return level && playableLevel(level);
}

export function getNextCity(currentCityId: string): City | undefined {
  const currentCity = getCityById(currentCityId);
  if (!currentCity) return undefined;
  return ALL_CITIES.find(c => c.number === currentCity.number + 1);
}

export function getAllQuestions(): Question[] {
  const questions: Question[] = [];
  for (const city of ALL_CITIES) {
    for (const level of city.levels) {
      questions.push(...playableLevel(level).questions);
    }
    if (city.bossMission) {
      questions.push(...playableBoss(city.bossMission).questions);
    }
  }
  return questions;
}

export function getQuestionById(questionId: string): Question | undefined {
  for (const city of ALL_CITIES) {
    for (const level of city.levels) {
      const q = playableLevel(level).questions.find(item => item.id === questionId);
      if (q) return q;
    }
    if (city.bossMission) {
      const bq = playableBoss(city.bossMission).questions.find(item => item.id === questionId);
      if (bq) return bq;
    }
  }
  return undefined;
}

/**
 * Reconciles and self-heals unlocked city IDs based on defeated bosses and existing unlocks.
 * Guarantees that:
 * 1. Madrid ('madrid') is always unlocked.
 * 2. Whenever a city's boss is passed (>=80%), the next city is automatically unlocked.
 * 3. Module boundaries (e.g. Salamanca -> Segovia for Module 2) properly unlock.
 * 4. Deduplicates and preserves chronological city progression ordering.
 */
export function reconcileProgression(progress: PlayerProgress): PlayerProgress {
  if (!progress) return progress;

  const hasValidStats = Boolean(progress.stats && typeof progress.stats === 'object' && typeof progress.stats.lastActiveDate === 'string');
  const hasValidMaps = Boolean(
    progress.completedLevels &&
    progress.completedBosses &&
    progress.incorrectQuestions &&
    progress.achievements &&
    progress.profile
  );

  const unlocked = new Set<string>(
    progress.unlockedCityIds && progress.unlockedCityIds.length > 0
      ? progress.unlockedCityIds
      : ['madrid']
  );
  unlocked.add('madrid');

  for (let i = 0; i < ALL_CITIES.length - 1; i++) {
    const currentCity = ALL_CITIES[i];
    const nextCity = ALL_CITIES[i + 1];

    const bossPassed = Boolean(progress.completedBosses?.[currentCity.id]?.passed);
    if (bossPassed && nextCity) {
      unlocked.add(nextCity.id);
    }
  }

  // Preserve the canonical sequential order of ALL_CITIES
  const sortedUnlocked = ALL_CITIES
    .filter(c => unlocked.has(c.id))
    .map(c => c.id);

  const prevList = progress.unlockedCityIds || [];
  const isDifferent =
    sortedUnlocked.length !== prevList.length ||
    sortedUnlocked.some((id, idx) => id !== prevList[idx]);

  if (!hasValidStats || !hasValidMaps) {
    const todayStr = new Date().toISOString().split('T')[0];
    return {
      ...progress,
      stats: {
        coins: 250,
        xp: 0,
        level: 1,
        streak: 1,
        lastActiveDate: todayStr,
        lives: 3,
        maxLives: 3,
        ...(progress.stats && typeof progress.stats === 'object' ? progress.stats : {})
      },
      profile: {
        id: '',
        email: '',
        displayName: 'Aventurero',
        character: {
          name: 'Aventurero',
          avatarStyle: 'adventurer',
          skinTone: 'medium',
          hairStyle: 'short',
          hairColor: 'brown',
          outfit: 'traveler',
          accessory: 'backpack'
        },
        createdAt: new Date().toISOString(),
        isGuest: false,
        tutorialCompleted: true,
        onboardingStep: 5,
        ...(progress.profile && typeof progress.profile === 'object' ? progress.profile : {})
      },
      unlockedCityIds: sortedUnlocked,
      completedLevels: progress.completedLevels || {},
      completedBosses: progress.completedBosses || {},
      purchasedTranslations: Array.isArray(progress.purchasedTranslations) ? progress.purchasedTranslations : [],
      purchasedVocabHints: Array.isArray(progress.purchasedVocabHints) ? progress.purchasedVocabHints : [],
      incorrectQuestions: progress.incorrectQuestions || {},
      achievements: progress.achievements || {},
      completedStudyDays: Array.isArray(progress.completedStudyDays) ? progress.completedStudyDays : [],
      festivalVisitedStalls: Array.isArray(progress.festivalVisitedStalls) ? progress.festivalVisitedStalls : [],
      unlockedCosmetics: Array.isArray(progress.unlockedCosmetics) ? progress.unlockedCosmetics : []
    };
  }

  if (isDifferent) {
    return {
      ...progress,
      unlockedCityIds: sortedUnlocked
    };
  }

  return progress;
}
