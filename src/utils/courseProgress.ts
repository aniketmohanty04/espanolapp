import type { City, PlayerProgress } from '../types';

type Progress = Pick<PlayerProgress, 'completedLevels' | 'completedBosses' | 'unlockedCityIds'>;

export function lessonsComplete(city: City, progress: Progress) {
  return city.levels.length > 0 && city.levels.every(level => Boolean(progress.completedLevels[level.id]));
}

export function cityComplete(city: City, progress: Progress) {
  // Saved boss passes remain valid when a teacher later adds lessons.
  return Boolean(progress.completedBosses[city.id]?.passed);
}

export function canPlayLevel(city: City, levelId: string, progress: Progress) {
  const index = city.levels.findIndex(level => level.id === levelId);
  return progress.unlockedCityIds.includes(city.id) && index >= 0 &&
    (index === 0 || Boolean(progress.completedLevels[city.levels[index - 1].id]));
}

export function nextCityToStudy(cities: City[], progress: Progress) {
  const unlocked = cities.filter(city => progress.unlockedCityIds.includes(city.id));
  return unlocked.find(city => city.levels.length > 0 && (!lessonsComplete(city, progress) || !cityComplete(city, progress)))
    ?? unlocked[unlocked.length - 1];
}
