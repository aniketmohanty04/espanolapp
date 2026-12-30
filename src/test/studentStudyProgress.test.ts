import { describe, expect, it } from 'vitest';
import { buildCanonicalStarterProgress, validateAndReconcileServerProgress } from '../../api/player';
import { getLevelById } from '../data/citiesData';
import { questionsFor } from '../data/spanishPractice/bank';
import type { AssignmentItem, AssignmentSubmission } from '../services/assignmentsService';
import { assignmentMistakes, mergeAssignmentMistakes, practiceMistake } from '../utils/assignmentReview';
import { checkpointAfterAnswer, lessonCheckpoint } from '../utils/lessonCheckpoint';

const lesson = getLevelById('madrid', 'madrid-1')!;
const player = buildCanonicalStarterProgress('student', 'student@example.com', 'Student');

describe('lesson checkpoints', () => {
  it('saves a retry without giving first-try credit or opening another level', () => {
    const retry = checkpointAfterAnswer(lesson, 2, 1, false, true);
    const data = { ...player, lessonCheckpoints: { [lesson.id]: retry } };
    const saved = validateAndReconcileServerProgress(player, data);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.progress.completedLevels).toEqual({});
    expect(saved.progress.unlockedCityIds).toEqual(['madrid']);
    const restored = lessonCheckpoint(lesson, saved.progress)!;
    expect(restored).toMatchObject({ answered: 2, retry: true, firstTries: 1 });
    expect(checkpointAfterAnswer(lesson, restored.answered, restored.firstTries, true, !restored.retry))
      .toMatchObject({ answered: 3, retry: false, firstTries: 1 });
    const cleared = validateAndReconcileServerProgress(saved.progress, { ...data, lessonCheckpoints: {} });
    expect(cleared.ok && cleared.progress.lessonCheckpoints).toEqual({});
  });

  it('ignores saved positions after a question reorder and rejects invalid scores and locked cities', () => {
    const checkpoint = checkpointAfterAnswer(lesson, 0, 0, true, true);
    const lessonCheckpoints = { [lesson.id]: checkpoint };
    expect(lessonCheckpoint({ ...lesson, questions: [...lesson.questions].reverse() }, { lessonCheckpoints })).toBeUndefined();
    const invalid = validateAndReconcileServerProgress(player, {
      ...player, lessonCheckpoints: {
        [lesson.id]: { ...checkpoint, firstTries: 8 },
        'madrid-2': { ...checkpoint, answered: 100000 },
        'sevilla-1': checkpoint
      }
    });
    expect(invalid.ok && invalid.progress.lessonCheckpoints).toEqual({});
  });
});

describe('assignment review', () => {
  const assignment: AssignmentItem = {
    id: 'quiz', title: 'Colours', type: 'surprise-test', description: '', createdAt: '', startDate: '', deadline: '',
    questions: [
      { id: 'red', type: 'mcq', prompt: 'Red', options: ['verde', 'rojo'] },
      { id: 'blue', type: 'fill', prompt: 'Blue' },
      { id: 'black', type: 'fill', prompt: 'Black' },
      { id: 'essay', type: 'written', prompt: 'Describe your room.' }
    ]
  };
  const submission: AssignmentSubmission = {
    assignmentId: 'quiz', submittedAt: '2026-10-01', answers: {},
    questionResults: {
      red: { isCorrect: false, answer: 'verde', expectedAnswer: 'rojo' },
      blue: { isCorrect: false, answer: 'rojo', expectedAnswer: 'azul' },
      black: { isCorrect: true, answer: 'negro', expectedAnswer: 'negro' },
      essay: { isCorrect: null, answer: 'Private response' }
    }
  };
  it('keeps only wrong graded questions and allows review from a saved submission', () => {
    const mistakes = assignmentMistakes(assignment, submission);
    expect(mistakes.map(m => m.assignment?.correctAnswer)).toEqual(['rojo', 'azul']);
    expect(mistakes[0].assignment?.options).toEqual(['verde', 'rojo']);
    expect(mistakes[1].assignment?.options).toBeUndefined();
    expect(JSON.stringify(mistakes)).not.toContain('Private response');
    const incorrectQuestions = mergeAssignmentMistakes({}, mistakes);
    const saved = validateAndReconcileServerProgress(player, { ...player, incorrectQuestions });
    expect(saved.ok && saved.progress.incorrectQuestions).toEqual(incorrectQuestions);
    expect(assignmentMistakes(assignment, { ...submission, assignmentId: 'other' })).toEqual([]);
  });

  it('keeps corrected questions fixed on sync, with separate IDs for each assignment', () => {
    const mistakes = assignmentMistakes(assignment, submission);
    const existing = mergeAssignmentMistakes({}, mistakes);
    existing[mistakes[0].questionId] = { ...mistakes[0], mastered: true };
    expect(mergeAssignmentMistakes(existing, mistakes)).toBe(existing);
    const other = assignmentMistakes({ ...assignment, id: 'other' }, { ...submission, assignmentId: 'other' });
    expect(Object.keys(mergeAssignmentMistakes(existing, other))).toHaveLength(4);
  });

  it('records a fresh incorrect practice attempt once without duplicating the question', () => {
    const item = questionsFor()[0];
    const mistake = practiceMistake(item, 1);
    const updated = mergeAssignmentMistakes({ [mistake.questionId]: { ...mistake, mastered: true } }, [mistake], true);
    expect(Object.keys(updated)).toHaveLength(1);
    expect(updated[mistake.questionId]).toMatchObject({
      failCount: 2, mastered: false, assignment: { correctAnswer: item.choices[item.correct] }
    });
  });
});
