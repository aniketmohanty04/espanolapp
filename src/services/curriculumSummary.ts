import type { City, Question } from '../types';
import { playableBoss, playableLevel } from '../data/spanishPractice/bank';
import { areJsonValuesEqual } from './adminCurriculumService';

// Compare only what the teacher saved. The built-in bank is added separately
// when computing the totals visible in the player and in the question editor.
function countChanges(saved: Question[], original: Question[]) {
  const remaining = new Map(original.map(q => [q.id, q]));
  let changed = 0;
  for (const question of saved) {
    if (!areJsonValuesEqual(question, remaining.get(question.id))) changed++;
    remaining.delete(question.id);
  }
  return changed + remaining.size;
}

export function summarizeCurriculum(saved: City[], defaults: City[]) {
  const factory = new Map(defaults.map(city => [city.id, city]));
  let editedCount = 0;
  const cities = saved.filter(city => city?.id && Array.isArray(city.levels)).map(city => {
    const original = factory.get(city.id);
    const remaining = new Map(original?.levels.map(level => [level.id, level]));
    let changedQuestions = 0;
    const lessons = city.levels.filter(level => level?.id).map(level => {
      const questions = Array.isArray(level.questions) ? level.questions.filter(Boolean) : [];
      changedQuestions += countChanges(questions, remaining.get(level.id)?.questions ?? []);
      remaining.delete(level.id);
      return {
        id: level.id,
        number: level.levelNumber,
        count: playableLevel({ ...level, questions }).questions.length
      };
    });
    for (const removed of remaining.values()) changedQuestions += removed.questions.length;
    const boss = city.bossMission;
    const questions = Array.isArray(boss?.questions) ? boss.questions.filter(Boolean) : [];
    changedQuestions += countChanges(questions, original?.bossMission?.questions ?? []);
    if (!areJsonValuesEqual(city, original)) editedCount++;
    return {
      id: city.id, name: city.name, lessons, changedQuestions,
      lessonCount: lessons.reduce((total, lesson) => total + lesson.count, 0),
      bossCount: boss ? playableBoss({ ...boss, questions }).questions.length : 0
    };
  });
  return { cities, editedCount };
}
