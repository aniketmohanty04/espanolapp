import { Level, Question } from '../types';
import { playableBoss, playableLevel } from './spanishPractice/bank';
import {
  ALL_CITIES,
  getCityById,
  registerQuestionBankLookup
} from './citiesCore';

export {
  ALL_CITIES,
  getCityById,
  getCityByNumber,
  getNextCity,
  reconcileProgression
} from './citiesCore';

export function getLevelById(cityId: string, levelId: string): Level | undefined {
  const city = getCityById(cityId);
  if (!city) return undefined;
  const level = city.levels.find(l => l.id === levelId);
  return level && playableLevel(level);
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

registerQuestionBankLookup(getQuestionById);
