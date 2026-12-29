import { afterEach, describe, expect, it, vi } from 'vitest';
import { caminoHistory, translationTarget } from '../services/caminoConversation';
import { askCaminoGemini } from '../services/geminiService';
import { findTrainedCaminoResponse, recordCaminoLearnedResponse, resetCaminoKnowledge } from '../services/caminoKnowledgeService';
import { canPlayLevel, cityComplete, lessonsComplete, nextCityToStudy } from '../utils/courseProgress';
import { ALL_CITIES } from '../data/citiesData';
import { INITIAL_PROGRESS } from '../services/storageService';

afterEach(() => {
  vi.unstubAllGlobals();
  resetCaminoKnowledge();
});

describe('Camino conversation boundaries', () => {
  it('keeps names out of prompts and discards a reply that arrives after an account change', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text: 'A private answer' }));
    vi.stubGlobal('fetch', fetcher);
    const pending = askCaminoGemini('Explain the phrase en la biblioteca', { playerName: 'Private Name' });
    resetCaminoKnowledge();
    await pending;
    expect(fetcher.mock.calls[0][1].body).not.toContain('Private Name');
    expect(findTrainedCaminoResponse('Explain the phrase en la biblioteca')).toBeNull();
  });

  it('uses three recent completed pairs from either chat, excluding greetings, failures and pending inputs', () => {
    const turns = caminoHistory([
      { sender: 'tutor', text: 'Welcome' },
      { sender: 'user', text: 'Old request' }, { sender: 'tutor', text: 'Old answer' },
      { sender: 'user', text: 'First' }, { sender: 'camino', text: 'One' },
      { sender: 'user', text: 'Second' }, { sender: 'tutor', text: 'Two' },
      { sender: 'user', text: 'Third' }, { sender: 'tutor', text: 'Three', spanishText: 'Tres', englishText: '3' },
      { sender: 'user', text: 'Failed' }, { sender: 'tutor', text: 'Try again', failed: true },
      { sender: 'user', text: 'Pending' }
    ]);
    expect(turns.map(t => t.text)).toEqual(['First', 'One', 'Second', 'Two', 'Third', 'Three\nTres\n3']);
    expect(turns.map(t => t.role)).toEqual(['user', 'model', 'user', 'model', 'user', 'model']);
  });

  it.each([
    ['¿Cómo se dice “I am hungry” en español?', 'I am hungry'],
    ['Traduce al inglés: ¿Dónde está el baño?', '¿Dónde está el baño'],
    ['Translate "I speak in English at home" into Spanish', 'I speak in English at home'],
    ['How do you say summer in espanol?', 'summer'],
    ['How do I conjugate hablar in Spanish?', null],
    ['Hola Camino', null]
  ])('recognizes the intent of %s', (query, target) => {
    expect(translationTarget(query)).toBe(target);
  });

  it('omits past content on independent translations and keeps it on explicit follow-ups', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text: 'A reply' }));
    vi.stubGlobal('fetch', fetcher);
    const chatHistory = caminoHistory([{ sender: 'user', text: 'Old phrase' }, { sender: 'tutor', text: 'Prior explanation' }]);
    await askCaminoGemini('Translate “I am thirsty” into Spanish', { chatHistory });
    await askCaminoGemini('Translate that', { chatHistory });
    const bodies = fetcher.mock.calls.map(call => JSON.parse(String(call[1].body)));
    expect(bodies[0].prompt).toBe('Translate “I am thirsty” into Spanish');
    expect(bodies[0].chatHistory).toBeUndefined();
    expect(bodies[0].systemInstruction).not.toContain('Prior explanation');
    expect(bodies[1].chatHistory).toEqual(chatHistory);
  });

  it('asks for missing translation text without sending a request', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const q of ['Translate this', 'Translate to Spanish', 'Traduce']) {
      expect((await askCaminoGemini(q)).text).toContain('Which word');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('avoids unrelated learned answers sharing a few words', () => {
    recordCaminoLearnedResponse('translate my red book', { text: 'First answer', source: 'gemini' });
    expect(findTrainedCaminoResponse('translate my red car')).toBeNull();
  });

  it('preserves negation offline and declines a partial sentence match', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')));
    expect((await askCaminoGemini('Translate I am not hungry')).spanishText).toBe('No tengo hambre.');
    expect((await askCaminoGemini('Traduce "tengo hambre" al inglés')).englishText).toBe('I am hungry');
    const unsupported = await askCaminoGemini('Translate my student has an apple and a red book');
    expect(unsupported.spanishText).toBeUndefined();
    expect(unsupported.retryable).toBe(true);
  });

  it('offers retry when a follow-up has no online reply or matching offline example', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 502 }));
    const chatHistory = caminoHistory([{ sender: 'user', text: 'Two blue umbrellas' }, { sender: 'tutor', text: 'Dos paraguas azules.' }]);
    const reply = await askCaminoGemini('Change that sentence to just one red umbrella.', { chatHistory });
    expect(reply.retryable).toBe(true);
    expect(reply.text).toContain('live reply');
  });

  it('does not render malformed API fields as React children', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ text: 'Explanation', englishText: {}, pronunciation: ['invalid'] }));
    const result = await askCaminoGemini('Buenos días');
    expect(result.text).toBe('Explanation');
    expect(result.pronunciation).toBeUndefined();
    expect(result.englishText).toBeUndefined();
  });
});

describe('Course navigation', () => {
  const [first, second] = ALL_CITIES;
  const record = { completedAt: '2026-01-01', stars: 2, firstTryPerfect: false, scorePercent: 80 };
  const done = Object.fromEntries(first.levels.map(level => [level.id, record]));
  const progress = { ...INITIAL_PROGRESS, unlockedCityIds: [first.id], completedLevels: {}, completedBosses: {} };

  it('rejects locked cities, missing IDs and skipped lessons', () => {
    expect(canPlayLevel(first, first.levels[0].id, progress)).toBe(true);
    expect(canPlayLevel(first, first.levels[1].id, progress)).toBe(false);
    expect(canPlayLevel(first, 'retired', progress)).toBe(false);
    expect(canPlayLevel(second, second.levels[0].id, progress)).toBe(false);
  });

  it('uses actual curriculum length and keeps the pending boss ahead of the next city', () => {
    const p = { ...progress, unlockedCityIds: [first.id, second.id], completedLevels: done };
    expect(lessonsComplete(first, p)).toBe(true);
    expect(lessonsComplete({ ...first, levels: [] }, p)).toBe(false);
    expect(cityComplete(first, p)).toBe(false);
    expect(nextCityToStudy([first, second], p)).toBe(first);
    const passed = { ...p, completedBosses: { [first.id]: { ...record, passed: true } } };
    expect(nextCityToStudy([first, second], passed)).toBe(second);
    expect(nextCityToStudy([first], passed)).toBe(first);
  });
});
