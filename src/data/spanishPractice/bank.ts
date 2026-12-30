import type { BossMission, DifficultyTier, Level, Question } from '../../types';
import questions from './questions.json';
import bossQuestions from './bossQuestions.json';
import cityLevels from './cityQuestions.json';
import lessonDirections from './lessonDirections.json';
import passages from './passages.json';

export type PaperQuestion = (typeof questions)[number];
const texts: Record<string, string> = passages;
// Review questions keep their original stems and answers. The directions
// connect them to the spelling, dialogue or grammar focus of their lesson.
const directions: Record<string, string> = lessonDirections;
// Retain the original source references, but never offer a retired variant
// as practice simply because it was removed from a lesson or mission.
const active = questions.filter(q => !q.duplicateOf);
const byId = new Map(active.map(q => [q.id, q]));
const cityBanks = new Map<string, PaperQuestion[]>();
const lessons = new Map<string, PaperQuestion[]>();
const allocated = new Set<string>();

// Keep the paper ID (including in the review notebook). The original syllabus
// city on each record is independent of the lesson where it is used for review.
for (const [city, levels] of Object.entries(cityLevels)) {
  const items: PaperQuestion[] = [];
  for (const [level, ids] of Object.entries(levels)) {
    const list = ids.map(id => byId.get(id)!);
    lessons.set(level, list);
    items.push(...list);
    ids.forEach(id => allocated.add(id));
  }
  cityBanks.set(city, items);
}

// The original boss exercises count toward the 50-question limit and
// the equal five-tier quotas. Each added ID belongs to its syllabus city.
const bossBanks = new Map<string, PaperQuestion[]>();
const bossTiers = new Map<string, DifficultyTier>();
for (const [city, tiers] of Object.entries(bossQuestions)) {
  const rows: PaperQuestion[] = [];
  for (const [tier, ids] of Object.entries(tiers)) {
    for (const id of ids) {
      rows.push(byId.get(id)!);
      bossTiers.set(id, tier as DifficultyTier);
      allocated.add(id);
    }
  }
  bossBanks.set(city, rows);
}

const practice = active.filter(q => !allocated.has(q.id));

export function questionsFor(cityId?: string): readonly PaperQuestion[] {
  return cityId ? cityBanks.get(cityId) ?? [] : practice;
}

const instructions: Record<string, string> = {
  'Choose the Spanish translation': '¿Cómo se dice en español?',
  'Choose a suitable reply': 'Elige la respuesta adecuada.',
  'Choose the best answer': 'Elige la opción correcta.',
  'Definite article': 'Elige el artículo determinado.',
  'Indefinite article': 'Elige el artículo indeterminado.',
  'Choose the plural form': 'Elige la forma plural.',
  'Change masculine to feminine or vice versa': 'Cambia el género.',
  'Feminine nationality': 'Elige la nacionalidad en femenino.',
  'Masculine nationality': 'Elige la nacionalidad en masculino.',
  'Country': '¿De qué país son?',
  'Choose the number in words': '¿Cómo se escribe este número?',
  'Complete the sequence': 'Completa la serie.',
  'Solve and choose the Spanish number': '¿Cuál es el resultado?',
  '¿Qué hora es?': '¿Qué hora es?',
  'Reading comprehension': 'Según el texto, elige la respuesta.',
  'Subject pronouns': 'Elige el pronombre personal.',
  'Demonstrative agreement': 'Elige el demostrativo correcto.',
  'Possessive': 'Elige el posesivo correcto.',
  'Muy or mucho': '¿Muy o mucho? Elige la forma correcta.',
  'Near future': 'Completa con la forma de ir.',
  'Present continuous': 'Completa la acción en curso.',
  'Existence': 'Completa la frase con haber.',
  'Complete with gustar': 'Completa la frase con gustar.',
};

function instructionFor(skill: string) {
  const [task, word] = skill.split(' · ');
  if (task === 'Present tense' || task === 'Reflexive verbs' || task === 'Weather') return 'Completa con la forma de ' + word + '.';
  if (task === 'Adjective agreement') return 'Elige la forma correcta de «' + word + '».';
  if (task.startsWith('Why is ')) return '¿Por qué se usa ' + task.split(' ')[2] + '?';
  return instructions[task] ?? 'Elige la opción correcta.';
}

const compiled = new WeakMap<Level | BossMission, Question[]>();

function additions(target: Level | BossMission) {
  const cached = compiled.get(target);
  if (cached) return cached;
  const rows = ('tier' in target ? lessons.get(target.id) : bossBanks.get(target.cityId)) ?? [];
  const extras = rows.map((item): Question => {
    const instruction = directions[item.id] ?? instructionFor(item.skill);
    const correct = item.choices[item.correct];
    const text = item.passage ? texts[item.passage] : undefined;
    const prompt = [text, instruction + ' ' + item.prompt].filter(Boolean).join('\n\n');
    return {
      id: item.id, type: 'multiple-choice', prompt,
      readingPassage: text,
      englishPrompt: item.skill + ' — ' + item.prompt,
      options: item.choices,
      correctAnswer: correct,
      explanation: item.tip || 'Respuesta correcta · ' + correct,
      hints: [item.skill],
      syllabusRef: item.topic,
      difficulty: 'tier' in target ? target.tier : bossTiers.get(item.id)!,
    };
  });
  compiled.set(target, extras);
  return extras;
}

// Compose the playable lesson at read time. Never write the extra questions
// back into the teacher's editable curriculum or Supabase snapshots.
function withQuestions<T extends Level | BossMission>(target: T): T {
  const bank = additions(target);
  if (!bank.length) return target;

  // Edits are saved as sparse overrides. Keep each one in its original slot so
  // editing a later question does not change what a returning learner sees next.
  const bankIds = new Set(bank.map(q => q.id));
  const originals = target.questions.filter(q => !bankIds.has(q.id));
  if (originals.length === target.questions.length) {
    return { ...target, questions: [...originals, ...bank] };
  }
  const saved = new Map(target.questions.map(q => [q.id, q]));
  // Reserve space for teacher edits if new core questions push a boss past the cap.
  let freeSlots = 'tier' in target ? Infinity : Math.max(0, 50 - target.questions.length);
  for (const question of bank) {
    const override = saved.get(question.id);
    if (override) originals.push(override);
    else if (freeSlots > 0) {
      originals.push(question);
      freeSlots--;
    }
  }
  if (originals.length === target.questions.length &&
      originals.every((question, index) => question === target.questions[index])) return target;
  return { ...target, questions: originals };
}

export function playableLevel(level: Level): Level {
  return withQuestions(level);
}

export function playableBoss(boss: BossMission): BossMission {
  const combined = withQuestions(boss);
  if (combined.questions.length <= 50) return combined;
  // An edited mission can have more originals than the factory version.
  // Limit the playable copy only. The teacher's saved content stays intact.
  return { ...combined, questions: combined.questions.slice(0, 50) };
}

export function paperCount(level: Level) {
  return lessons.get(level.id)?.length ?? 0;
}

export function paperQuestionIds(target: Level | BossMission): Set<string> {
  const rows = ('tier' in target ? lessons.get(target.id) : bossBanks.get(target.cityId)) ?? [];
  return new Set(rows.map(item => item.id));
}
