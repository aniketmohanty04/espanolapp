import { broadcastCurriculumSyncSignal } from './cloudSync';
export { broadcastCurriculumSyncSignal, getCurriculumSyncTabId, type SyncSignalKind } from './cloudSync';
import { uniqueIds, validQuestionList } from '../utils/curriculumChecks';
/**
 * Admin Curriculum & Content Service
 * 
 * Provides dynamic curriculum management for ¡Aventura Española!:
 * 1. Add, edit, and delete questions and answer sets across all 15 cities and levels.
 * 2. Add, edit, and delete levels within any city.
 * 3. Update Boss Mission questions and objectives.
 * 4. In-place live sync with ALL_CITIES so changes immediately reflect in the active gameplay.
 * 5. 100% REVERSIBILITY: Reset to Factory Defaults with one click.
 * 6. Export and import full curriculum backups as JSON with schema validation.
 * 7. Strict input sanitization and XSS prevention for all text inputs.
 */

import { City, Level, Question, QuestionType, DifficultyTier } from '../types';
import { ALL_CITIES } from '../data/citiesCore';
import { MODULE1_CITIES } from '../data/cities/module1Cities';
import { MODULE2_CITIES } from '../data/cities/module2Cities';
import { MODULE3_CITIES } from '../data/cities/module3Cities';
import { MODULE4_CITIES } from '../data/cities/module4Cities';
import { MODULE5_CITIES } from '../data/cities/module5Cities';
import { sanitizeText as cleanSecureText } from '../utils/securitySanitizer';

const curriculumKey = 'aventura_custom_curriculum_v1';
let storageKey = curriculumKey + '::guest';
let pendingCurriculumEdit = false;

function selectCurriculumOwner(scope: 'admin' | 'student', email: string) {
  const next = curriculumKey + '::' + scope + '::' + email.trim().toLowerCase();
  if (next === storageKey) return;
  storageKey = next;
  localCurriculumMutationEpoch += 1;
  lastLoadedCloudUpdatedAt = null;
  pendingCurriculumEdit = false;
  activeCustomCities = null;
  syncWithGameCities(getFactoryDefaultCities());
  notifyCurriculumUpdated();
}

export interface CurriculumSnapshot {
  version: number;
  lastModified: number;
  modifiedBy: string;
  cities: City[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Returns a clean, deep copy of the original factory default cities.
 */
export function getFactoryDefaultCities(): City[] {
  return JSON.parse(
    JSON.stringify([
      ...MODULE1_CITIES,
      ...MODULE2_CITIES,
      ...MODULE3_CITIES,
      ...MODULE4_CITIES,
      ...MODULE5_CITIES
    ])
  );
}

/**
 * Sanitizes input text: strips HTML/script tags, control characters, and trims excessive whitespace.
 */
export function sanitizeText(input: string): string {
  if (typeof input !== 'string') return '';
  return cleanSecureText(input, 5000);
}

/**
 * Sanitizes and trims a Question object before persisting.
 */
export function sanitizeQuestion(q: Question): Question {
  const cleanVocabHints = Array.isArray(q.vocabularyHints)
    ? q.vocabularyHints
        .map(h => ({
          word: sanitizeText(String(h?.word || '')).trim(),
          translation: sanitizeText(String(h?.translation || '')).trim()
        }))
        .filter(h => h.word.length > 0)
    : undefined;

  const cleaned: Question = {
    ...q,
    id: sanitizeText(q.id).trim(),
    prompt: sanitizeText(q.prompt).trim(),
    englishPrompt: q.englishPrompt ? sanitizeText(q.englishPrompt).trim() : undefined,
    audioText: q.audioText ? sanitizeText(q.audioText).trim() : undefined,
    options: q.options ? q.options.map(opt => sanitizeText(opt).trim()) : undefined,
    correctAnswer: Array.isArray(q.correctAnswer)
      ? q.correctAnswer.map(ans => sanitizeText(ans).trim())
      : sanitizeText(q.correctAnswer).trim(),
    explanation: sanitizeText(q.explanation).trim(),
    englishExplanation: q.englishExplanation ? sanitizeText(q.englishExplanation).trim() : undefined,
    hints: q.hints ? q.hints.map(h => sanitizeText(h).trim()) : [],
    vocabularyHints: cleanVocabHints,
    vocabHintsSource: q.vocabHintsSource === 'teacher' ? 'teacher' : q.vocabHintsSource === 'auto' ? 'auto' : undefined
  };

  // Drop stale modal-specific fields if question type changed (e.g., dialogue -> multiple-choice)
  if (cleaned.type !== 'dialogue') {
    cleaned.dialogue = undefined;
  }
  if (cleaned.type !== 'word-order') {
    cleaned.sentencePieces = undefined;
  }

  return cleaned;
}

/**
 * Normalizes loaded curriculum snapshots so stale modal sub-objects
 * (e.g. a leftover `dialogue` on a question converted to multiple-choice)
 * can never override a teacher's published prompt.
 */
function normalizeCurriculumCities(cities: City[]): City[] {
  return cities.map(city => ({
    ...city,
    levels: Array.isArray(city.levels)
      ? city.levels.map(lvl => ({
          ...lvl,
          questions: Array.isArray(lvl.questions)
            ? lvl.questions.map(q => ({
                ...q,
                dialogue: q.type === 'dialogue' ? q.dialogue : undefined,
                sentencePieces: q.type === 'word-order' ? q.sentencePieces : undefined
              }))
            : []
        }))
      : [],
    bossMission: city.bossMission
      ? {
          ...city.bossMission,
          questions: Array.isArray(city.bossMission.questions)
            ? city.bossMission.questions.map(q => ({
                ...q,
                dialogue: q.type === 'dialogue' ? q.dialogue : undefined,
                sentencePieces: q.type === 'word-order' ? q.sentencePieces : undefined
              }))
            : []
        }
      : city.bossMission
  }));
}

/**
 * Sanitizes and trims a Level object before persisting.
 */
export function sanitizeLevel(lvl: Level): Level {
  return {
    ...lvl,
    id: sanitizeText(lvl.id).trim(),
    cityId: sanitizeText(lvl.cityId).trim(),
    title: sanitizeText(lvl.title).trim(),
    subtitle: sanitizeText(lvl.subtitle).trim(),
    syllabusTopic: sanitizeText(lvl.syllabusTopic).trim(),
    description: sanitizeText(lvl.description).trim()
  };
}

/**
 * Validates a Question structure against strict security and schema criteria.
 */
export function validateQuestion(q: Partial<Question>): ValidationResult {
  const errors: string[] = [];

  if (!q.id || !q.id.trim()) {
    errors.push('El ID de la pregunta es obligatorio.');
  }

  const validTypes: QuestionType[] = [
    'multiple-choice',
    'fill-blank',
    'matching',
    'word-order',
    'dialogue',
    'listening',
    'speaking',
    'true-false'
  ];

  if (!q.type || !validTypes.includes(q.type)) {
    errors.push(`Tipo de pregunta no válido. Debe ser uno de: ${validTypes.join(', ')}`);
  }

  if (!q.prompt || !q.prompt.trim()) {
    errors.push('El enunciado en español (prompt) es obligatorio.');
  } else if (q.prompt.length > 500) {
    errors.push('El enunciado en español no puede exceder los 500 caracteres.');
  }

  if (!q.explanation || !q.explanation.trim()) {
    errors.push('La explicación pedagógica es obligatoria.');
  }

  if (q.type === 'multiple-choice') {
    if (!q.options || !Array.isArray(q.options) || q.options.length < 2) {
      errors.push('Las preguntas de opción múltiple deben tener al menos 2 opciones.');
    } else if (q.options.length > 6) {
      errors.push('Las preguntas de opción múltiple no pueden tener más de 6 opciones.');
    } else {
      const emptyOption = q.options.some(opt => !opt || !opt.trim());
      if (emptyOption) {
        errors.push('Todas las opciones de respuesta deben tener texto.');
      } else if (q.correctAnswer) {
        const trimmedOpts = new Set(q.options.map(o => o.trim()));
        const answers = Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
        if (answers.some(a => !trimmedOpts.has(String(a || '').trim()))) {
          errors.push('La respuesta correcta debe coincidir con una de las opciones.');
        }
      }
    }
  }

  if (!q.correctAnswer) {
    errors.push('La respuesta correcta es obligatoria.');
  } else if (Array.isArray(q.correctAnswer)) {
    if (q.correctAnswer.length === 0 || q.correctAnswer.some(a => !a || !a.trim())) {
      errors.push('El conjunto de respuestas correctas no puede estar vacío.');
    }
  } else if (typeof q.correctAnswer === 'string' && !q.correctAnswer.trim()) {
    errors.push('La respuesta correcta no puede ser una cadena vacía.');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validates a Level structure.
 */
export function validateLevel(lvl: Partial<Level>): ValidationResult {
  const errors: string[] = [];

  if (!lvl.id || !lvl.id.trim()) {
    errors.push('El ID del nivel es obligatorio.');
  }
  if (!lvl.cityId || !lvl.cityId.trim()) {
    errors.push('La ciudad asociada (cityId) es obligatoria.');
  }
  if (!lvl.title || !lvl.title.trim()) {
    errors.push('El título del nivel es obligatorio.');
  }
  if (typeof lvl.levelNumber !== 'number' || lvl.levelNumber < 1) {
    errors.push('El número de nivel debe ser un entero positivo (>= 1).');
  }

  const validTiers: DifficultyTier[] = ['easy', 'medium', 'tough', 'hard', 'hot'];
  if (!lvl.tier || !validTiers.includes(lvl.tier)) {
    errors.push(`Nivel de dificultad (tier) no válido. Opciones: ${validTiers.join(', ')}`);
  }

  if (!lvl.syllabusTopic || !lvl.syllabusTopic.trim()) {
    errors.push('El tema del sílabo A1 es obligatorio.');
  }

  if (typeof lvl.xpReward !== 'number' || lvl.xpReward < 10 || lvl.xpReward > 1000) {
    errors.push('La recompensa de XP debe estar entre 10 y 1000.');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

// In-memory cache for fast lookups
let activeCustomCities: City[] | null = null;
let localCurriculumMutationEpoch = 0;
let latestCurriculumRead = 0;

/**
 * Checks whether custom curriculum overrides are currently active.
 */
export function isCustomCurriculumActive(): boolean {
  if (activeCustomCities !== null) {
    return true;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    return Boolean(window.localStorage.getItem(storageKey));
  }
  return false;
}

/**
 * Loads custom curriculum from storage and syncs it into ALL_CITIES.
 * Returns the currently active cities list.
 */
export async function loadAdminOwnCurriculum(
  email = '', canApply: () => boolean = () => true
): Promise<City[] | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  if (!canApply()) return null;
  selectCurriculumOwner('admin', email);
  if (pendingCurriculumEdit) return null;
  const startEpoch = localCurriculumMutationEpoch;
  const readId = ++latestCurriculumRead;
  try {
    const res = await fetch('/api/admin/curriculum?mode=admin', {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (readId !== latestCurriculumRead || localCurriculumMutationEpoch !== startEpoch || !canApply()) {
      // A newer local admin edit happened while this GET was in flight; never clobber it.
      return null;
    }
    if (data?.success === true && Array.isArray(data.cities) && data.cities.length > 0) {
      const normalized = normalizeCurriculumCities(data.cities);
      activeCustomCities = normalized;
      syncWithGameCities(activeCustomCities);
      if (window.localStorage) {
        try {
          window.localStorage.setItem(
            storageKey,
            JSON.stringify({
              version: data.version || 1,
              lastModified: Date.parse(data.updatedAt) || 0,
              modifiedBy: 'admin',
              cities: activeCustomCities
            })
          );
        } catch {
          // ignore
        }
      }
      return activeCustomCities;
    } else if (data?.success === true && data.cities === null) {
      const defaults = getFactoryDefaultCities();
      activeCustomCities = null;
      syncWithGameCities(defaults);
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      return defaults;
    }
  } catch {
    // ignore
  }
  return null;
}

export function getActiveCurriculum(): City[] {
  if (activeCustomCities) {
    return activeCustomCities;
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored) {
        const parsed: CurriculumSnapshot = JSON.parse(stored);
        if (parsed && Array.isArray(parsed.cities) && parsed.cities.length > 0) {
          activeCustomCities = normalizeCurriculumCities(parsed.cities);
          syncWithGameCities(activeCustomCities);
          return activeCustomCities;
        }
      }
    } catch {
      // fallback
    }
  }

  return ALL_CITIES;
}

/**
 * Syncs custom cities array in-place into ALL_CITIES so all imports throughout the game
 * immediately update without breaking reference equality.
 */
function syncWithGameCities(newCities: City[]): void {
  ALL_CITIES.splice(0, ALL_CITIES.length, ...newCities);
}

function notifyCurriculumUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('aventura-curriculum-updated'));
  }
}

/**
 * Clears cached custom curriculum state on account logout/switch without deleting server records.
 */
export function resetLocalCurriculumCache(): void {
  localCurriculumMutationEpoch += 1;
  lastLoadedCloudUpdatedAt = null;
  pendingCurriculumEdit = false;
  lastLoadedStudentEmail = null;
  lastCloudFetchAt = 0;
  activeCustomCities = null;
  const defaults = getFactoryDefaultCities();
  syncWithGameCities(defaults);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(storageKey);
      window.localStorage.removeItem(curriculumKey);
    } catch {
      // ignore
    }
  }
  storageKey = curriculumKey + '::guest';
  notifyCurriculumUpdated();
}

export async function syncCurriculumToCloud(cities: City[]): Promise<{ success: boolean; error?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Browser fetch unavailable' };
  }
  try {
    const epoch = localCurriculumMutationEpoch;
    const res = await fetch('/api/admin/curriculum', {
      method: 'PUT',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ cities })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true) {
      if (epoch === localCurriculumMutationEpoch) pendingCurriculumEdit = false;
      broadcastCurriculumSyncSignal('curriculum');
      return { success: true };
    }
    return { success: false, error: data?.message || data?.error || 'Curriculum save was not confirmed.' };
  } catch {
    return { success: false, error: 'Network error syncing curriculum to cloud' };
  }
}

let lastLoadedCloudUpdatedAt: string | null = null;
let lastLoadedStudentEmail: string | null = null;
let lastCloudFetchAt = 0;

export async function loadCloudCurriculum(force = false, studentEmail?: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return false;
  }
  // Never overwrite active admin edits while inside the Admin Portal
  if (window.location?.pathname?.startsWith('/admin')) {
    return false;
  }
  const cleanEmail = (studentEmail || '').trim().toLowerCase();
  selectCurriculumOwner('student', cleanEmail || 'guest');
  if (!cleanEmail || cleanEmail === 'guest') return false;
  const emailChanged = cleanEmail !== (lastLoadedStudentEmail || '');
  // Rate-limit client polling to at most once every 5 seconds unless forced or user changed
  const now = Date.now();
  if (!force && !emailChanged && now - lastCloudFetchAt < 5000) {
    return false;
  }
  lastCloudFetchAt = now;
  lastLoadedStudentEmail = cleanEmail;
  const startEpoch = localCurriculumMutationEpoch;
  const readId = ++latestCurriculumRead;

  const query = `?studentEmail=${encodeURIComponent(cleanEmail)}`;

  try {
    const res = await fetch(`/api/admin/curriculum${query}`, {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return false;

    const rawText = await res.text();
    if (readId !== latestCurriculumRead || startEpoch !== localCurriculumMutationEpoch ||
        window.location?.pathname?.startsWith('/admin')) return false;
    const data = JSON.parse(rawText, (key, value) =>
      key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
    );

    if (
      data?.success === true &&
      Array.isArray(data.cities) &&
      data.cities.length > 0 &&
      data.cities.every(
        (c: any) => c && typeof c === 'object' && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.levels)
      )
    ) {
      // Skip redundant re-renders if cloud version hasn't changed for this student
      const versionKey = `${cleanEmail}::${data.updatedAt || ''}`;
      if (!emailChanged && data.updatedAt && versionKey === lastLoadedCloudUpdatedAt) {
        return false;
      }
      lastLoadedCloudUpdatedAt = versionKey;
      activeCustomCities = normalizeCurriculumCities(data.cities);
      syncWithGameCities(activeCustomCities!);
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            version: data.version || 1,
            lastModified: Date.parse(data.updatedAt) || 0,
            modifiedBy: 'cloud',
            cities: activeCustomCities
          })
        );
      } catch {
        // ignore storage quota errors
      }
      notifyCurriculumUpdated();
      return true;
    } else if (
      data?.success === true &&
      data.cities === null &&
      (isCustomCurriculumActive() || !areJsonValuesEqual(ALL_CITIES, getFactoryDefaultCities()))
    ) {
      // Cloud curriculum was reset to factory defaults by admin (or unrostered user)
      lastLoadedCloudUpdatedAt = null;
      activeCustomCities = null;
      syncWithGameCities(getFactoryDefaultCities());
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      notifyCurriculumUpdated();
      return true;
    }
  } catch {
    // offline or backend unavailable; keep local/factory curriculum
  }
  return false;
}

/**
 * Persists the modified curriculum and immediately updates ALL_CITIES + live cloud.
 */
export function saveCustomCurriculum(
  cities: City[],
  modifiedBy = 'admin@aventura.es',
  options?: { skipAutoSync?: boolean }
): void {
  localCurriculumMutationEpoch += 1;
  pendingCurriculumEdit = true;
  activeCustomCities = normalizeCurriculumCities(JSON.parse(JSON.stringify(cities)));
  syncWithGameCities(activeCustomCities!);

  const snapshot: CurriculumSnapshot = {
    version: 1,
    lastModified: Date.now(),
    modifiedBy,
    cities: activeCustomCities!
  };

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(snapshot));
    } catch {
      // fallback
    }
  }

  notifyCurriculumUpdated();
  if (!options?.skipAutoSync) {
    void syncCurriculumToCloud(activeCustomCities!);
  }
}

/**
 * 100% REVERSIBILITY: Resets the entire curriculum back to factory defaults (local + cloud).
 */
export function resetCurriculumToDefault(options?: { skipAutoSync?: boolean }): void {
  if (!options?.skipAutoSync && typeof window !== 'undefined' && typeof fetch === 'function') {
    void resetCurriculumToDefaultCloud();
    return;
  }
  localCurriculumMutationEpoch += 1;
  lastLoadedCloudUpdatedAt = null;
  lastCloudFetchAt = 0;
  activeCustomCities = null;
  pendingCurriculumEdit = false;
  const factoryCities = getFactoryDefaultCities();
  syncWithGameCities(factoryCities);

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // fallback
    }
  }

  notifyCurriculumUpdated();

}

export async function resetCurriculumToDefaultCloud(): Promise<{ success: boolean; error?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Browser fetch unavailable' };
  }
  const epoch = localCurriculumMutationEpoch;
  try {
    const res = await fetch('/api/admin/curriculum', { method: 'DELETE', credentials: 'include', signal: AbortSignal.timeout(20000) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true) {
      if (epoch === localCurriculumMutationEpoch) resetCurriculumToDefault({ skipAutoSync: true });
      broadcastCurriculumSyncSignal('curriculum');
      return { success: true };
    }
    return { success: false, error: data?.message || data?.error || 'Curriculum reset was not confirmed.' };
  } catch {
    return { success: false, error: 'Network error resetting cloud curriculum' };
  }
}

/**
 * Exports the active curriculum as a formatted JSON string for backup and version control.
 */
export function exportCurriculumJson(): string {
  const cities = getActiveCurriculum();
  const snapshot: CurriculumSnapshot = {
    version: 1,
    lastModified: Date.now(),
    modifiedBy: 'admin',
    cities
  };
  return JSON.stringify(snapshot, null, 2);
}

/**
 * Imports a curriculum snapshot JSON string with strict structural and schema verification.
 */
export function importCurriculumJson(
  jsonString: string,
  options?: { skipAutoSync?: boolean }
): { success: boolean; error?: string } {
  try {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== 'object') {
      return { success: false, error: 'El archivo JSON no tiene un formato válido.' };
    }

    const cities = Array.isArray(parsed) ? parsed : parsed.cities;
    if (!Array.isArray(cities) || cities.length === 0 || cities.length > 30 || !uniqueIds(cities)) {
      return { success: false, error: 'El archivo no contiene un catálogo de ciudades válido.' };
    }

    for (const c of cities) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id.trim() || typeof c.name !== 'string' || !c.name.trim() || !Array.isArray(c.levels) || c.levels.length > 25 || !uniqueIds(c.levels)) {
        return { success: false, error: 'La estructura de ciudades y niveles no coincide con el esquema de ¡Aventura Española!.' };
      }
      for (const lvl of c.levels) {
        if (!lvl || typeof lvl !== 'object' || typeof lvl.id !== 'string' || !lvl.id.trim() || typeof lvl.title !== 'string' || !validQuestionList(lvl.questions)) {
          return { success: false, error: `Estructura de nivel no válida en ${c.name}.` };
        }
      }
    }

    saveCustomCurriculum(cities, 'imported_json', options);
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error desconocido al procesar el archivo.';
    return { success: false, error: `Error de parseo JSON: ${message}` };
  }
}

function prepareQuestionForAdminSave(cleanQuestion: Question, existing?: Question): Question {
  const next: Question = { ...cleanQuestion };
  // Never discard teacher-authored keywords even when prompt/options are subsequently edited
  if (next.vocabHintsSource === 'teacher') {
    next.vocabularyHints = Array.isArray(cleanQuestion.vocabularyHints) ? cleanQuestion.vocabularyHints : [];
    return next;
  }

  if (!existing) {
    next.vocabHintsSource = 'teacher';
    next.vocabularyHints = Array.isArray(cleanQuestion.vocabularyHints) ? cleanQuestion.vocabularyHints : [];
    return next;
  }

  const contentChanged =
    existing.type !== next.type ||
    existing.prompt !== next.prompt ||
    (existing.dialogue?.prompt || '') !== (next.dialogue?.prompt || '') ||
    !areJsonValuesEqual(existing.options || [], next.options || []) ||
    !areJsonValuesEqual(existing.correctAnswer, next.correctAnswer);

  if (contentChanged) {
    next.vocabularyHints = [];
    next.vocabHintsSource = 'teacher';
  }

  return next;
}

/**
 * Updates an existing question or adds it if not present.
 */
export function saveQuestion(
  cityId: string,
  levelId: string,
  question: Question,
  options?: { skipAutoSync?: boolean }
): ValidationResult {
  const cleanQuestion = sanitizeQuestion(question);
  const validation = validateQuestion(cleanQuestion);
  if (!validation.valid) {
    return validation;
  }

  const cities = JSON.parse(JSON.stringify(getActiveCurriculum())) as City[];
  const city = cities.find(c => c.id === cityId);
  if (!city) {
    return { valid: false, errors: [`No se encontró la ciudad con ID: ${cityId}`] };
  }

  // Check if it belongs to a level
  const level = city.levels.find(l => l.id === levelId);
  if (level) {
    const existingIndex = level.questions.findIndex(q => q.id === cleanQuestion.id);
    const prepared = prepareQuestionForAdminSave(
      cleanQuestion,
      existingIndex >= 0 ? level.questions[existingIndex] : undefined
    );
    if (existingIndex >= 0) {
      level.questions[existingIndex] = prepared;
    } else {
      level.questions.push(prepared);
    }
    saveCustomCurriculum(cities, 'admin@aventura.es', options);
    return { valid: true, errors: [] };
  }

  // Check if it belongs to a boss mission
  if (city.bossMission && (levelId === 'boss' || levelId === city.bossMission.id)) {
    const existingIndex = city.bossMission.questions.findIndex(q => q.id === cleanQuestion.id);
    const prepared = prepareQuestionForAdminSave(
      cleanQuestion,
      existingIndex >= 0 ? city.bossMission.questions[existingIndex] : undefined
    );
    if (existingIndex >= 0) {
      city.bossMission.questions[existingIndex] = prepared;
    } else {
      city.bossMission.questions.push(prepared);
    }
    saveCustomCurriculum(cities, 'admin@aventura.es', options);
    return { valid: true, errors: [] };
  }

  return { valid: false, errors: [`No se encontró el nivel o misión de jefe con ID: ${levelId}`] };
}

/**
 * Deletes a question by ID from a level or boss mission.
 */
export function deleteQuestion(
  cityId: string,
  levelId: string,
  questionId: string,
  options?: { skipAutoSync?: boolean }
): boolean {
  const cities = JSON.parse(JSON.stringify(getActiveCurriculum())) as City[];
  const city = cities.find(c => c.id === cityId);
  if (!city) return false;

  const level = city.levels.find(l => l.id === levelId);
  if (level) {
    const initialLen = level.questions.length;
    level.questions = level.questions.filter(q => q.id !== questionId);
    if (level.questions.length !== initialLen) {
      saveCustomCurriculum(cities, 'admin@aventura.es', options);
      return true;
    }
  }

  if (city.bossMission && (levelId === 'boss' || levelId === city.bossMission.id)) {
    const initialLen = city.bossMission.questions.length;
    city.bossMission.questions = city.bossMission.questions.filter(q => q.id !== questionId);
    if (city.bossMission.questions.length !== initialLen) {
      saveCustomCurriculum(cities, 'admin@aventura.es', options);
      return true;
    }
  }

  return false;
}

/**
 * Saves (adds or updates) a Level within a City.
 */
export function saveLevel(
  cityId: string,
  level: Level,
  options?: { skipAutoSync?: boolean }
): ValidationResult {
  const cleanLevel = sanitizeLevel(level);
  const validation = validateLevel(cleanLevel);
  if (!validation.valid) {
    return validation;
  }

  const cities = JSON.parse(JSON.stringify(getActiveCurriculum())) as City[];
  const city = cities.find(c => c.id === cityId);
  if (!city) {
    return { valid: false, errors: [`No se encontró la ciudad con ID: ${cityId}`] };
  }

  const existingIdx = city.levels.findIndex(l => l.id === cleanLevel.id);
  if (existingIdx >= 0) {
    // Preserve existing questions if not provided
    if (!cleanLevel.questions || cleanLevel.questions.length === 0) {
      cleanLevel.questions = city.levels[existingIdx].questions;
    }
    city.levels[existingIdx] = cleanLevel;
  } else {
    // New level
    if (!cleanLevel.questions) cleanLevel.questions = [];
    city.levels.push(cleanLevel);
  }

  // Ensure levels are sorted by levelNumber
  city.levels.sort((a, b) => a.levelNumber - b.levelNumber);

  saveCustomCurriculum(cities, 'admin@aventura.es', options);
  return { valid: true, errors: [] };
}

/**
 * Deletes a Level by ID from a City.
 */
export function deleteLevel(
  cityId: string,
  levelId: string,
  options?: { skipAutoSync?: boolean }
): boolean {
  const cities = JSON.parse(JSON.stringify(getActiveCurriculum())) as City[];
  const city = cities.find(c => c.id === cityId);
  if (!city) return false;

  const initialLen = city.levels.length;
  city.levels = city.levels.filter(l => l.id !== levelId);

  if (city.levels.length !== initialLen) {
    saveCustomCurriculum(cities, 'admin@aventura.es', options);
    return true;
  }

  return false;
}

/**
 * Key-order-independent JSON equality check (handles PostgreSQL jsonb key reordering and omitted undefined fields).
 */
export function areJsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areJsonValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter(k => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter(k => objB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, k) || objB[k] === undefined) return false;
    if (!areJsonValuesEqual(objA[k], objB[k])) return false;
  }
  return true;
}
