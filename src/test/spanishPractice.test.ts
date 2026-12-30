/// <reference types="node" />
import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { summarizeCurriculum } from '../services/curriculumSummary';
import { visibleQuestionPrompt } from '../utils/visibleQuestionPrompt';
import { ALL_CITIES, getAllQuestions, getLevelById, getQuestionById } from '../data/citiesData';
import { SYLLABUS_MODULES } from '../data/syllabusData';
import cities from '../data/spanishPractice/cities.json';
import questions from '../data/spanishPractice/questions.json';
import assignments from '../data/spanishPractice/assignments.json';
import passages from '../data/spanishPractice/passages.json';
import papers from '../data/spanishPractice/papers.json';
import bossRoutes from '../data/spanishPractice/bossQuestions.json';
import routes from '../data/spanishPractice/cityQuestions.json';
import directions from '../data/spanishPractice/lessonDirections.json';
import { paperCount, paperQuestionIds, playableBoss, playableLevel, questionsFor } from '../data/spanishPractice/bank';
import { progressKey, recordChoice } from '../data/spanishPractice/progress';
import { bossKey, readBossAnswers, saveBossAnswers } from '../data/spanishPractice/bossProgress';

const bank = [...questions, ...assignments];
const bossQuestions = Object.values(bossRoutes).flatMap(tiers => Object.values(tiers).flat());
const bossSet = new Set(bossQuestions);
const retired = questions.filter(q => q.duplicateOf);
const outsideLessons = [...questionsFor(), ...questions.filter(q => bossSet.has(q.id)), ...retired];

describe('Spanish I paper practice', () => {
  it('keeps unique IDs and valid paper/page references for all 42 sources', () => {
    expect(new Set(bank.map(i => i.id)).size).toBe(bank.length);
    expect(papers).toHaveLength(42);
    const references = new Set(bank.flatMap(i => i.sources));
    expect(references.size).toBe(113);
    for (const source of references) {
      expect(source).toMatch(/^\d+\.[1-9]\d*$/);
      expect(papers[Number(source.split('.')[0])]).toMatch(/\.pdf$/);
    }
    expect(new Set([...references].map(s => s.split('.')[0])).size).toBe(papers.length);
  });

  it('preserves the original syllabus metadata and writing assignments', () => {
    const curriculum = new Map(SYLLABUS_MODULES.flatMap(m => m.topics.map(t => [t.id, t.coveredInCityIds] as const)));
    expect(cities.map(c => c.id)).toEqual(ALL_CITIES.map(c => c.id));
    for (const city of cities) {
      expect(city.module).toBe(ALL_CITIES.find(c => c.id === city.id)?.moduleIndex);
      expect(questionsFor().filter(q => q.city === city.id)).toHaveLength(city.practiceMcq);
      expect(assignments.filter(a => a.city === city.id)).toHaveLength(city.written);
      expect(Math.min(city.practiceMcq, city.written)).toBeGreaterThan(0);
    }
    for (const item of bank) {
      expect(curriculum.get(item.topic), item.id).toContain(item.city);
      expect(item.topic.startsWith('M' + cities.find(c => c.id === item.city)?.module + '-')).toBe(true);
    }
  });

  it('allocates every active question exactly once and keeps retired variants out of all three sets', () => {
    const ids = Object.values(routes).flatMap(levels => Object.values(levels).flat());
    expect(questions).toHaveLength(2280);
    expect(new Set(questions.map(q => JSON.stringify([q.skill, q.prompt, q.passage]))).size).toBe(2280);
    expect(ids).toHaveLength(1140);
    expect(new Set(ids).size).toBe(1140);
    expect(questionsFor()).toHaveLength(482);
    expect(retired).toHaveLength(135);
    expect(bossQuestions).toHaveLength(523);
    const union = [...ids, ...bossQuestions, ...questionsFor().map(q => q.id)];
    expect(union.sort()).toEqual(questions.filter(q => !q.duplicateOf).map(q => q.id).sort());
    const playable = new Set(getAllQuestions().map(q => q.id));
    for (const q of retired) expect(playable.has(q.duplicateOf!), q.id).toBe(true);
    expect(questionsFor('unknown')).toEqual([]);
  });

  it('avoids repeated stems with the same answer, including across reading passages', () => {
    const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const seen = new Set<string>();
    for (const q of questions.filter(q => !q.duplicateOf)) {
      const key = [normalize(q.prompt), normalize(q.choices[q.correct])].join('|');
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('keeps number targets unique across spelling, arithmetic, sequences and original city questions', () => {
    const answers = new Set<string>();
    const times = new Set(['13:15', '13:00', '04:00', '02:30', '06:45', '08:45']);
    for (const city of ALL_CITIES) {
      for (const unit of [...city.levels, city.bossMission]) {
        for (const q of unit.questions) {
          if (q.syllabusRef !== 'M1-NUM1' || typeof q.correctAnswer !== 'string') continue;
          const answer = q.correctAnswer.toLowerCase().trim();
          expect(answers.has(answer), q.id).toBe(false);
          answers.add(answer);
        }
      }
    }
    for (const q of questions.filter(q => !q.duplicateOf)) {
      if (q.topic === 'M1-NUM1') {
        const answer = q.choices[q.correct].toLowerCase().trim();
        expect(answers.has(answer), q.prompt + ' → ' + answer).toBe(false);
        answers.add(answer);
      }
      if (q.topic === 'M3-HORA') {
        expect(times.has(q.prompt), q.prompt).toBe(false);
        times.add(q.prompt);
      }
    }
    const numbers = getLevelById('madrid', 'madrid-4')!.questions;
    expect(numbers.filter(q => q.correctAnswer === 'quince')).toHaveLength(1);
  });

  it('plays all 76 MCQs inside each city’s ten lessons and leaves original exercises intact', () => {
    const byId = new Map(questions.map(q => [q.id, q]));
    const all = getAllQuestions();
    const originalCount = ALL_CITIES.reduce((sum, city) => sum + (city.bossMission?.questions.length ?? 0)
      + city.levels.reduce((n, l) => n + l.questions.length, 0), 0);
    expect(all).toHaveLength(originalCount + 1663);
    expect(new Set(all.filter(q => byId.has(q.id)).map(q => q.id)).size).toBe(1663);
    for (const city of ALL_CITIES) {
      const lessons: Record<string, string[]> = routes[city.id as keyof typeof routes];
      expect(Object.keys(lessons)).toEqual(city.levels.map(l => l.id));
      expect(city.levels.map(paperCount).sort()).toEqual([7, 7, 7, 7, 8, 8, 8, 8, 8, 8]);
      for (const level of city.levels) {
        const original = [...level.questions];
        const lesson = getLevelById(city.id, level.id)!;
        expect(level.questions).toEqual(original);
        expect(lesson.questions.slice(0, original.length)).toEqual(original);
        expect(playableLevel(lesson)).toBe(lesson);
        const extra = lesson.questions.slice(original.length);
        expect(extra.map(q => q.id)).toEqual(lessons[level.id]);
        expect(getQuestionById(extra[0].id)).toEqual(extra[0]);
        for (const q of extra) {
          const source = byId.get(q.id)!;
          expect(q.type).toBe('multiple-choice');
          expect(q.options).toEqual(source.choices);
          expect(q.correctAnswer).toBe(source.choices[source.correct]);
          expect(q.difficulty).toBe(level.tier);
          expect(q.syllabusRef).toBe(source.topic);
          if (source.passage) {
            expect(q.readingPassage).toBe(passages[source.passage as keyof typeof passages]);
            expect(q.prompt).toContain(q.readingPassage);
          }
        }
      }
    }
  });

  it('caps bosses at 50 including originals, with equal difficulty tiers and city-specific questions', () => {
    const lessonIds = new Set(Object.values(routes).flatMap(levels => Object.values(levels).flat()));
    const bossIds: string[] = [];
    for (const city of ALL_CITIES) {
      const source = city.bossMission;
      const originals = [...source.questions];
      const boss = playableBoss(source);
      const added = boss.questions.slice(originals.length);
      const expected = added.map(q => questions.find(item => item.id === q.id)!);
      expect(expected.every(q => q.city === city.id)).toBe(true);
      expect(added).toHaveLength(cities.find(c => c.id === city.id)!.bossMcq);
      expect(boss.questions.length).toBeLessThanOrEqual(50);
      for (const tier of ['easy', 'medium', 'tough', 'hard', 'hot']) {
        expect(boss.questions.filter(q => q.difficulty === tier), city.id).toHaveLength(boss.questions.length / 5);
      }
      expect(source.questions).toEqual(originals);
      expect(boss.questions.slice(0, originals.length)).toEqual(originals);
      expect(playableBoss(boss)).toBe(boss);
      expect(getQuestionById(added[0].id)).toEqual(added[0]);
      added.forEach((q, i) => {
        expect(q.correctAnswer).toBe(expected[i].choices[expected[i].correct]);
        if (expected[i].passage) expect(q.readingPassage).toBeTruthy();
        bossIds.push(q.id);
      });
    }
    expect(bossIds.sort()).toEqual([...bossQuestions].sort());
    expect(new Set([...bossIds, ...lessonIds]).size).toBe(1663);
  });

  it('caps the playable copy after a teacher adds questions without modifying the original', () => {
    const original = ALL_CITIES[0].bossMission;
    const edited = { ...original, questions: [...original.questions, { ...original.questions[0], id: 'new-id' }] };
    const result = playableBoss(edited);
    expect(result.questions).toHaveLength(50);
    expect(result.questions.slice(0, edited.questions.length)).toEqual(edited.questions);
    expect(edited.questions).toHaveLength(original.questions.length + 1);
  });

  it('isolates unfinished boss missions and rejects incompatible or completed drafts', () => {
    const mission = playableBoss(ALL_CITIES[0].bossMission);
    const records = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => records.get(key),
      setItem: (key: string, value: string) => records.set(key, value),
      removeItem: (key: string) => records.delete(key),
    });
    try {
      const key = bossKey('Student@school.test', mission);
      expect(key).toBe(bossKey(' student@school.test ', mission));
      const draft = [{ id: mission.questions[0].id, answer: 'A' }];
      expect(saveBossAnswers(key, draft)).toBe(true);
      expect(readBossAnswers(key, mission)).toEqual(draft);
      expect(readBossAnswers(bossKey('other@school.test', mission), mission)).toEqual([]);
      expect(readBossAnswers(key, { ...mission, questions: mission.questions.slice(1) })).toEqual([]);
      expect(readBossAnswers(key, { ...mission, questions: mission.questions.slice(0, 1) })).toEqual([]);
      expect(saveBossAnswers(bossKey('guest', mission), draft)).toBe(false);
      saveBossAnswers(key, []);
      expect(readBossAnswers(key, mission)).toEqual([]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('keeps teacher edits on refresh without publishing paper questions into the source', () => {
    const first = ALL_CITIES[0].levels[0];
    const edited = { ...first, questions: [{ ...first.questions[0], prompt: 'Custom teacher prompt' }] };
    const result = playableLevel(edited);
    expect(result.questions[0]).toBe(edited.questions[0]);
    expect(result.questions).toHaveLength(1 + paperCount(first));
    expect(edited.questions).toHaveLength(1);
    expect(playableLevel({ ...edited, id: 'custom-level' }).questions).toBe(edited.questions);
  });

  it('exposes paperQuestionIds for Admin parity and deduplicates teacher overrides cleanly', () => {
    const madrid = ALL_CITIES[0];
    const lvl1 = madrid.levels[0];
    const lvlPaperIds = paperQuestionIds(lvl1);
    expect(lvlPaperIds.size).toBe(paperCount(lvl1));
    expect(paperQuestionIds(madrid.bossMission).size).toBe(46);

    const samplePaperId = [...lvlPaperIds][0];
    const overridden = {
      ...lvl1,
      questions: [
        ...lvl1.questions,
        {
          id: samplePaperId,
          type: 'multiple-choice' as const,
          prompt: 'Teacher override prompt',
          options: ['Sí', 'No'],
          correctAnswer: 'Sí',
          explanation: 'Override explanation',
          hints: [''],
          syllabusRef: 'M1-SALUDOS',
          difficulty: 'easy' as const
        }
      ]
    };
    const composed = playableLevel(overridden);
    expect(composed.questions).toHaveLength(lvl1.questions.length + paperCount(lvl1));
    expect(composed.questions.filter(q => q.id === samplePaperId)).toHaveLength(1);
    expect(composed.questions.find(q => q.id === samplePaperId)?.prompt).toBe('Teacher override prompt');
  });

  it('matches Master Admin totals to every playable lesson and boss, with no edits for bank items', () => {
    const report = summarizeCurriculum(JSON.parse(JSON.stringify(ALL_CITIES)), ALL_CITIES);
    expect(report.editedCount).toBe(0);
    expect(report.cities).toHaveLength(15);
    for (const [index, city] of ALL_CITIES.entries()) {
      const row = report.cities[index];
      expect(row.changedQuestions).toBe(0);
      expect(row.lessons.map(item => item.count)).toEqual(
        city.levels.map(level => getLevelById(city.id, level.id)?.questions.length)
      );
      expect(row.bossCount).toBe(playableBoss(city.bossMission).questions.length);
    }
    expect(report.cities[0].lessons[0].count).toBe(11);
    expect(report.cities[0].bossCount).toBe(50);
  });

  it('keeps teacher edits in the same slot and only counts each edit once', () => {
    const city = structuredClone(ALL_CITIES[0]);
    const level = city.levels[0];
    const boss = city.bossMission;
    const lessonBefore = playableLevel(level).questions;
    const bossBefore = playableBoss(boss).questions;
    level.questions.push({ ...lessonBefore[9], prompt: 'New lesson prompt' });
    boss.questions.push({ ...bossBefore[49], prompt: 'New boss prompt' });
    const saved = structuredClone(city);
    const lessonAfter = playableLevel(city.levels[0]).questions;
    const bossAfter = playableBoss(boss).questions;
    expect(lessonAfter.map(q => q.id)).toEqual(lessonBefore.map(q => q.id));
    expect(bossAfter.map(q => q.id)).toEqual(bossBefore.map(q => q.id));
    expect(lessonAfter[9].prompt).toBe('New lesson prompt');
    expect(bossAfter[49].prompt).toBe('New boss prompt');
    const report = summarizeCurriculum([city], ALL_CITIES);
    expect(report.editedCount).toBe(1);
    expect(report.cities[0]).toMatchObject({ changedQuestions: 2, bossCount: 50 });
    expect(city).toEqual(saved);
    boss.questions.unshift({ ...boss.questions[0], id: 'extra-core' });
    const capped = playableBoss(boss).questions;
    expect(capped).toHaveLength(50);
    expect(capped[49].prompt).toBe('New boss prompt');
  });

  it('only strips a reading passage if it is still present in the edited prompt', () => {
    expect(visibleQuestionPrompt('La playa.\n\n¿Dónde?', 'La playa.')).toBe('¿Dónde?');
    expect(visibleQuestionPrompt('¿Dónde?', 'La playa.')).toBe('¿Dónde?');
  });

  it('links review questions to lesson contexts without replacing their paper stems', () => {
    const active = new Map(getAllQuestions().map(q => [q.id, q.prompt]));
    const original = new Map(questions.map(q => [q.id, q.prompt]));
    for (const [id, cue] of Object.entries(directions)) {
      expect(active.get(id), id).toContain(cue + ' ' + original.get(id));
    }
    for (const id of routes.madrid['madrid-2']) expect(active.get(id)).toContain('Deletrea');
  });

  it('places topic-specific questions with their matching skills across all five modules', () => {
    const bankIds = new Set(questions.map(q => q.id));
    const anchors: [string, number, string, number][] = [
      ['madrid', 1, 'M1-SALUDOS', 8], ['madrid', 4, 'M1-NUM1', 8],
      ['toledo', 2, 'M1-NUM1', 8], ['salamanca', 1, 'M1-NUM1', 8],
      ['segovia', 2, 'M2-COLORES', 3], ['sevilla', 3, 'M2-TENER', 7],
      ['granada', 3, 'M2-REG-VERBS', 8], ['cordoba', 2, 'M3-HORA', 8],
      ['malaga', 4, 'M3-CLIMA', 4], ['cadiz', 1, 'M3-GUSTOS', 8],
      ['valencia', 2, 'M4-REFLEX', 8], ['barcelona', 1, 'M4-HORARIOS', 6],
      ['zaragoza', 1, 'M4-AMIGOS', 3], ['bilbao', 6, 'M5-IR', 6],
      ['san-sebastian', 3, 'M5-RESTAURANTE', 4], ['santiago', 2, 'M5-PODER', 3],
    ];
    for (const [city, number, topic, count] of anchors) {
      const id = city + '-' + number;
      const extra = getLevelById(city, id)!.questions.filter(q => q.syllabusRef === topic && bankIds.has(q.id));
      expect(extra.length, id).toBeGreaterThanOrEqual(count);
    }
  });

  it('keeps lesson quotas balanced against the complete source bank, with no future modules', () => {
    expect(Object.keys(routes)).toEqual(cities.map(c => c.id));
    const challenges = cities.flatMap(city => {
      const list = questionsFor(city.id);
      expect(city.cityMcq).toBe(76);
      expect(list).toHaveLength(city.cityMcq);
      const sourceTopics = new Set(questions.filter(q => q.city === city.id).map(q => q.topic));
      expect(new Set(list.filter(q => q.city === city.id).map(q => q.topic))).toEqual(sourceTopics);
      expect(list.every(q => Number(q.topic[1]) <= city.module)).toBe(true);
      return list;
    });
    for (const key of new Set(questions.flatMap(q => [q.topic, q.topic.slice(0, 3)]))) {
      const fromTopic = (q: typeof questions[number]) => q.topic.startsWith(key);
      expect(Math.abs(challenges.filter(fromTopic).length - outsideLessons.filter(fromTopic).length), key).toBeLessThanOrEqual(1);
    }
    const attempts = new Set(challenges.map(q => q.id));
    expect(questionsFor().some(q => attempts.has(q.id))).toBe(false);
  });

  it('isolates saved attempts and reopens only the questions requested for retry', () => {
    expect(progressKey('a','madrid')).not.toBe(progressKey('b','madrid'));
    expect(progressKey('a','madrid')).not.toBe(progressKey('a'));
    expect(progressKey('guest')).toBe('');
    const [a,b] = questionsFor('madrid');
    const first = recordChoice({}, [a.id], a.correct, a.correct);
    const both = recordChoice(first, [b.id], (b.correct + 1) % b.choices.length, b.correct);
    expect(recordChoice(both, [b.id], b.correct, b.correct)).toEqual(both);
    const retry = recordChoice(both, [b.id]);
    expect(retry[a.id]).toEqual(first[a.id]);
    expect(retry[b.id].choice).toBeUndefined();
    expect(recordChoice(retry, [b.id], b.correct, b.correct)[b.id]).toEqual({ count: 2, right: true, choice: b.correct });
  });

  it('provides distinct options, a valid key and all reading or picture context', () => {
    for (const q of questions) {
      expect(q.choices.length).toBeGreaterThanOrEqual(2);
      expect(new Set(q.choices.map(c => c.trim().toLowerCase())).size).toBe(q.choices.length);
      expect(q.choices[q.correct]?.trim(), q.id).toBeTruthy();
      if (q.skill === 'Reading comprehension') expect(passages).toHaveProperty(q.passage!);
    }
    for (const task of assignments) {
      expect(task.prompt.trim()).toBeTruthy();
      if (task.category === 'Picture description') expect(existsSync('public/practice/' + task.image + '.webp')).toBe(true);
    }
  });

  it('checks representative answer keys across the modules', () => {
    for (const [city, prompt, expected] of [
      ['salamanca', 'un lápiz', 'unos lápices'],
      ['granada', 'Madrid ___ en España', 'está'],
      ['cordoba', '13:15', 'Es la una y cuarto de la tarde.'],
      ['valencia', 'Yo ___ a las seis', 'me levanto'],
      ['bilbao', 'Nosotros ___ a la universidad en autobús', 'vamos'],
    ]) {
      const q = questions.find(q => q.city === city && q.prompt === prompt);
      expect(q?.choices[q.correct], prompt).toBe(expected);
    }
  });
});
