import type { LessonCheckpoint, Level, PlayerProgress } from '../types';

// Never carry a position across a changed lesson or a different question order.
export function lessonCheckpoint(level: Level, progress: Pick<PlayerProgress, 'lessonCheckpoints'>) {
  const saved = progress.lessonCheckpoints?.[level.id];
  if (!saved || !Array.isArray(saved.questionIds) || !level.questions.length ||
      saved.questionIds.length !== level.questions.length ||
      !level.questions.every((q, index) => q.id === saved.questionIds[index]) ||
      !Number.isInteger(saved.answered) || saved.answered < 0 || saved.answered > level.questions.length ||
      !Number.isInteger(saved.firstTries) || saved.firstTries < 0 || saved.firstTries > saved.answered ||
      typeof saved.retry !== 'boolean' || (saved.retry && saved.answered === level.questions.length)) return;
  return saved;
}

export function checkpointAfterAnswer(
  level: Level, index: number, firstTries: number, correct: boolean, firstAttempt: boolean
): LessonCheckpoint {
  return {
    questionIds: level.questions.map(q => q.id),
    answered: index + Number(correct),
    firstTries: firstTries + Number(correct && firstAttempt),
    retry: !correct
  };
}
