import type { Question } from '../types/index.js';

export function searchQuestions(questions: Question[], input: string) {
  const query = input.trim().toLowerCase();
  if (!query) return questions;
  return questions.filter(item => [
    item.prompt, item.englishPrompt, item.explanation, item.englishExplanation,
    ...(Array.isArray(item.correctAnswer) ? item.correctAnswer : [item.correctAnswer])
  ].some(value => typeof value === 'string' && value.toLowerCase().includes(query)));
}

export function emptyQuestionMessage(hasQuestions: boolean) {
  return hasQuestions
    ? ['No hay preguntas que coincidan con tu búsqueda.', 'Prueba con otra palabra o borra la búsqueda.']
    : ['No hay preguntas en este nivel.', 'Pulsa en "Añadir Pregunta" para crear la primera.'];
}

// IDs are used to select a city, level or question within its parent.
export function uniqueIds(entries: unknown[]): boolean {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !('id' in entry) || typeof entry.id !== 'string') return false;
    const id = entry.id.trim();
    if (!id || ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

export function validQuestionList(entries: unknown): boolean {
  if (!Array.isArray(entries) || !uniqueIds(entries)) return false;
  const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
  return entries.every(q => typeof q.prompt === 'string' &&
    (q.explanation === undefined || typeof q.explanation === 'string') &&
    (q.correctAnswer === undefined || typeof q.correctAnswer === 'string' || strings(q.correctAnswer)) &&
    (q.options === undefined || strings(q.options)) && (q.hints === undefined || strings(q.hints)));
}

export function nextLevelNumber(cityId: string, levels: { id: string }[]) {
  let next = levels.length + 1;
  const ids = new Set(levels.map(level => level.id));
  while (ids.has(cityId + '-lvl-' + next)) next += 1;
  return next;
}
