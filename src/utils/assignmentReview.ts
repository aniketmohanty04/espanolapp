import type { IncorrectQuestionRecord, Question } from '../types';
import type { AssignmentItem, AssignmentSubmission } from '../services/assignmentsService';
import type { PaperQuestion } from '../data/spanishPractice/bank';
import passages from '../data/spanishPractice/passages.json';

export type ReviewQuestion = Pick<Question, 'id' | 'prompt' | 'options' | 'correctAnswer' | 'explanation'>;

// Keep just the graded prompt, not the student's submission or written work.
export function assignmentMistakes(
  assignment: AssignmentItem, submission: AssignmentSubmission
): IncorrectQuestionRecord[] {
  if (assignment.id !== submission.assignmentId) return [];
  const mistakes: IncorrectQuestionRecord[] = [];
  for (const question of assignment.questions) {
    if (question.type !== 'mcq' && question.type !== 'fill') continue;
    const result = submission.questionResults?.[question.id];
    const answer = result?.expectedAnswer || question.correctAnswer;
    if (result?.isCorrect !== false || typeof answer !== 'string' || !answer.trim()) continue;
    const options = question.type === 'mcq' && question.options?.some(
      option => option.trim().toLowerCase() === answer.trim().toLowerCase()
    ) ? question.options : undefined;
    mistakes.push({
      questionId: 'assignment:' + JSON.stringify([assignment.id, question.id]),
      cityId: '', levelId: assignment.id, prompt: question.prompt, explanation: '',
      lastFailedAt: submission.submittedAt, failCount: 1, mastered: false,
      assignment: { title: assignment.title, options, correctAnswer: answer }
    });
  }
  return mistakes;
}

export function practiceMistake(item: PaperQuestion, count: number): IncorrectQuestionRecord {
  const passage = item.passage && (passages as Record<string, string>)[item.passage];
  return {
    questionId: 'practice:' + item.id, cityId: item.city, levelId: item.topic,
    prompt: [passage, item.skill, item.prompt].filter(Boolean).join('\n\n'),
    explanation: item.tip || '', lastFailedAt: new Date().toISOString(),
    failCount: count, mastered: false,
    assignment: { title: 'Práctica / Practice', options: item.choices, correctAnswer: item.choices[item.correct] }
  };
}

export function mergeAssignmentMistakes(
  existing: Record<string, IncorrectQuestionRecord>, mistakes: IncorrectQuestionRecord[], newAttempt = false
) {
  let updated = existing;
  for (const mistake of mistakes) {
    const previous = updated[mistake.questionId];
    // Polls and reloads must never reopen a corrected mistake.
    if (previous && !newAttempt) continue;
    if (updated === existing) updated = { ...existing };
    updated[mistake.questionId] = previous
      ? { ...mistake, failCount: Math.max(previous.failCount + 1, mistake.failCount) }
      : mistake;
  }
  return updated;
}
