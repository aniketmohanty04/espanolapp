import { translationTarget } from '../services/caminoConversation';

export const CAMINO_KNOWLEDGE_STORAGE_KEY = 'aventura_camino_trained_knowledge_v5';

// Lets GameContext reset Camino's in-memory session cache without pulling
// caminoKnowledgeService (and its seeded knowledge table) into the main bundle.
let resetHook: (() => void) | null = null;

export function registerCaminoKnowledgeReset(fn: () => void): void {
  resetHook = fn;
}

export function resetCaminoKnowledgeSession(): void {
  if (resetHook) {
    resetHook();
    return;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CAMINO_KNOWLEDGE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Returns dynamic card header badge based on student query and pedagogical intent:
 * - "TU FRASE EN ESPAÑOL" for sentence generation and feeling descriptions
 * - "TRADUCCIÓN EN ESPAÑOL" for translation requests
 * - "EXPLICACIÓN DE GRAMÁTICA" for grammar rules, conjugations, ser vs estar
 * - "VOCABULARIO EN ESPAÑOL" for vocabulary lists or adjective/verb catalogues
 * - "RESPUESTA EN ESPAÑOL" for general tutor queries
 */
export function getSpanishCardHeading(
  query?: string,
  spanishText?: string,
  englishText?: string
): { title: string; icon: string } {
  const q = (query || '').toLowerCase();
  const s = (spanishText || '').toLowerCase();
  const e = (englishText || '').toLowerCase();

  if (translationTarget(q) !== null) {
    return { title: /\b(english|ingl[eé]s)\b/i.test(q) ? 'Frase original' : 'Traducción en Español', icon: '🌐' };
  }

  // 1. Sentence generation / feeling descriptions
  if (
    q.includes('sentence') ||
    q.includes('frase') ||
    q.includes('write a') ||
    q.includes('writing a') ||
    q.includes('make a sentence') ||
    q.includes('feeling') ||
    q.includes('feel') ||
    q.includes('how you are feeling') ||
    q.includes('me siento') ||
    q.includes('estoy feliz') ||
    q.includes('muy bien') ||
    q.includes('bad') ||
    q.includes('mal')
  ) {
    return { title: 'Tu Frase en Español', icon: '✍️' };
  }

  // 2. Translation requests
  if (
    q.includes('translate') ||
    q.includes('translation') ||
    q.includes('how to say') ||
    q.includes('how do you say') ||
    q.includes('como se dice') ||
    q.includes('traduce') ||
    q.includes('traducción')
  ) {
    return { title: 'Traducción en Español', icon: '🌐' };
  }

  // 3. Grammar explanations / conjugation rules
  if (
    q.includes('grammar') ||
    q.includes('gramática') ||
    q.includes('conjugat') ||
    q.includes('rule') ||
    q.includes('regla') ||
    q.includes('ser vs estar') ||
    q.includes('por que') ||
    q.includes('why') ||
    q.includes('explain') ||
    q.includes('difference between') ||
    s.includes('regla') ||
    s.includes('conjugación')
  ) {
    return { title: 'Explicación de Gramática', icon: '📚' };
  }

  // 4. Vocabulary / lists / adjectives / verbs
  if (
    q.includes('list') ||
    q.includes('lista') ||
    q.includes('adjective') ||
    q.includes('verb') ||
    q.includes('vocabulary') ||
    q.includes('vocabulario') ||
    q.includes('gender') ||
    s.includes('adjetivos') ||
    s.includes('verbos') ||
    e.includes('list of')
  ) {
    return { title: 'Vocabulario en Español', icon: '📖' };
  }

  // 5. Default
  return { title: 'Respuesta en Español', icon: '🇪🇸' };
}
