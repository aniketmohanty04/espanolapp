import { useEffect, useRef, useState } from 'react';
import { Bot, Check, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { SYLLABUS_MODULES } from '../data/syllabusData';
import cities from '../data/spanishPractice/cities.json';
import { questionsFor, type PaperQuestion as Question } from '../data/spanishPractice/bank';
import { roundSize as size, type Attempts } from '../data/spanishPractice/progress';
import assignments from '../data/spanishPractice/assignments.json';
import passages from '../data/spanishPractice/passages.json';

type Assignment = (typeof assignments)[number];
type Entry = Question | Assignment;
const topics = new Map(SYLLABUS_MODULES.flatMap(m => m.topics.map(t => [t.id, t.title] as const)));
const cityNames = new Map(cities.map(c => [c.id, c.name]));
const readingTexts: Record<string, string> = passages;

function WritingDesk({ task, owner }: { task: Assignment; owner: string }) {
  const key = owner && owner !== 'guest' ? 'aventura_practice_v1::' + owner + '::' + task.id : '';
  const [saved, setSaved] = useState(true);
  const [text, setText] = useState(() => {
    try { return key ? localStorage.getItem(key) || '' : ''; }
    catch { return ''; }
  });
  function update(value: string) {
    setText(value);
    if (!key) return;
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      setSaved(true);
    } catch { setSaved(false); }
  }
  const count = text.trim() ? text.trim().split(/\s+/).length : 0;
  return <>
    <h3 lang="es">{task.title}</h3>
    <p>{task.prompt}</p>
    {task.image && <img className="exam-illustration" src={'/practice/' + task.image + '.webp'} alt={task.title} loading="lazy" decoding="async" />}
    <label className="exam-editor">Your draft
      <textarea lang={task.prompt.startsWith('Translate into English') ? 'en' : 'es'}
        rows={6} value={text} placeholder="Write here…" onChange={e => update(e.target.value)} />
    </label>
    <div className="exam-note">
      <span>{count} {count === 1 ? 'word' : 'words'}</span>
      <span role="status">{!key ? 'Sign in to save drafts.' : !saved ? 'Couldn’t save. Copy your draft before leaving.'
        : text ? 'Saved on this device only' : 'Drafts save on this device only'}</span>
    </div>
    <details>
      <summary>Self-review checklist</summary>
      <ul>
        <li>Have I answered every part and met the requested length?</li>
        <li>{task.category === 'Translation' ? 'Did I keep the meaning, names, times and details?' :
          task.image ? 'Did I describe the objects and their positions in complete sentences?' :
          'Have I used the requested vocabulary and verb forms?'}</li>
        <li>Check subject and verb agreement, spelling, accents and punctuation.</li>
      </ul>
    </details>
  </>;
}

function QuestionCard({ item, answer, onAnswer, onAskCamino }: {
  item: Question; answer?: number; onAnswer: (index: number | undefined) => void; onAskCamino?: () => void;
}) {
  const answered = answer !== undefined;
  const wrong = answered && answer !== item.correct;
  return <>
    {item.passage && <blockquote lang="es">{readingTexts[item.passage]}</blockquote>}
    <h3>{item.prompt}</h3>
    <div className="exam-options">
      {item.choices.map((choice, i) => {
        const right = answered && i === item.correct;
        const isWrongChoice = answer === i && !right;
        return <button type="button" key={i} aria-disabled={answered} aria-pressed={answer === i}
          className={right ? 'right' : isWrongChoice ? 'wrong' : ''}
          onClick={() => { if (!answered) onAnswer(i); }}>
          <span>{String.fromCharCode(65 + i)}</span>{choice}
          {right ? <Check size={18} /> : isWrongChoice ? <X size={18} /> : null}
        </button>;
      })}
    </div>
    <div aria-live="polite">
      {answered && <div className="exam-feedback">
        <strong>{answer === item.correct ? 'Correct!' : 'Correct answer · ' + item.choices[item.correct]}</strong>
        {item.tip && <p>{item.tip}</p>}
        <div className="exam-feedback-actions">
          <button type="button" onClick={() => onAnswer(undefined)}><RotateCcw size={14} /> Retry question</button>
          {wrong && onAskCamino && (
            <button type="button" className="exam-ask-camino" onClick={onAskCamino}>
              <Bot size={14} aria-hidden="true" /> Ask Camino why
            </button>
          )}
        </div>
      </div>}
    </div>
  </>;
}

export interface PracticeReviewContext {
  isAnswered: boolean;
  cityId: string;
  cityName?: string;
  syllabusTopic: string;
  questionPrompt?: string;
  submittedAnswer?: string;
  correctAnswer?: string;
  isCorrect?: boolean;
  explanation?: string;
}

interface PracticeProps {
  owner: string;
  cityId?: string;
  attempts: Attempts;
  onAnswer: (ids: string[], choice?: number, correct?: number) => void;
  onReviewChange?: (review: PracticeReviewContext | null) => void;
  onAskCamino?: (review: PracticeReviewContext) => void;
}

export function PracticeBook({ owner, cityId, attempts, onAnswer, onReviewChange, onAskCamino }: PracticeProps) {
  const questions = questionsFor();
  const [writing, setWriting] = useState(Boolean(cityId));
  const [scope, setScope] = useState('');
  const [filter, setFilter] = useState('');
  const [position, setPosition] = useState(() =>
    cityId ? 0 : Math.max(0, questions.findIndex(q => attempts[q.id]?.choice === undefined)));
  const card = useRef<HTMLElement>(null);
  const inScope = (item: Entry) => !scope || item.city === scope || item.topic.startsWith(scope + '-');
  const mcqs = questions.filter(inScope);
  const tasks = assignments.filter(i => cityId ? i.city === cityId : inScope(i));
  const list: Entry[] = writing ? tasks : mcqs;
  const group = (item: Entry) => 'category' in item ? item.category : item.topic;
  const groups = new Map<string, number>();
  for (const item of list) groups.set(group(item), (groups.get(group(item)) || 0) + 1);
  const visible = filter ? list.filter(i => group(i) === filter) : list;
  const item = visible[position];
  const currentChoice = !writing && item && 'correct' in item ? attempts[item.id]?.choice : undefined;
  const currentReview: PracticeReviewContext | null =
    !writing && item && 'correct' in item
      ? currentChoice !== undefined
        ? {
            isAnswered: true,
            cityId: cityId || item.city,
            cityName: cityNames.get(cityId || item.city),
            syllabusTopic: topics.get(item.topic) || item.skill,
            questionPrompt: [item.passage ? readingTexts[item.passage] : '', item.prompt].filter(Boolean).join('\n\n'),
            submittedAnswer: item.choices[currentChoice],
            correctAnswer: item.choices[item.correct],
            isCorrect: currentChoice === item.correct,
            explanation: item.tip || `Correct answer: ${item.choices[item.correct]}`
          }
        : {
            isAnswered: false,
            cityId: cityId || item.city,
            cityName: cityNames.get(cityId || item.city),
            syllabusTopic: topics.get(item.topic) || item.skill
          }
      : null;
  const reviewKey = currentReview
    ? currentReview.isAnswered
      ? `${item.id}:${currentChoice}:${currentReview.isCorrect}`
      : `${item.id}:unanswered`
    : '';
  const currentReviewRef = useRef(currentReview);
  currentReviewRef.current = currentReview;

  useEffect(() => {
    onReviewChange?.(currentReviewRef.current);
  }, [reviewKey, onReviewChange]);

  useEffect(() => () => {
    onReviewChange?.(null);
  }, [onReviewChange]);

  const setStart = Math.floor(position / size) * size;
  const set = visible.slice(setStart, setStart + size);
  const answered = set.filter(i => attempts[i.id]?.choice !== undefined).length;
  const missed = set.filter(i => 'correct' in i && attempts[i.id]?.choice !== undefined && attempts[i.id].choice !== i.correct);
  const correct = answered - missed.length;
  const completed = visible.filter(i => attempts[i.id]?.choice !== undefined).length;

  function move(index: number) {
    setPosition(index);
    requestAnimationFrame(() => {
      card.current?.focus({ preventScroll: true });
      card.current?.scrollIntoView({ block: 'start' });
    });
  }
  function resetView() {
    setFilter('');
    setPosition(0);
  }

  function retryMissed() {
    onAnswer(missed.map(q => q.id));
    move(setStart + set.indexOf(missed[0]));
  }

  return <div className="exam-book" data-writing={writing}>
    {!cityId && <div className="exam-toggle">
      <button type="button" aria-pressed={!writing} onClick={() => { setWriting(false); resetView(); }}>MCQs ({mcqs.length})</button>
      <button type="button" aria-pressed={writing} onClick={() => { setWriting(true); resetView(); }}>Writing ({tasks.length})</button>
    </div>}
    <div className="exam-filters">
      {!cityId && <label>Module or city
        <select value={scope} onChange={e => { setScope(e.target.value); resetView(); }}>
          <option value="">All cities</option>
          {SYLLABUS_MODULES.map(m => <optgroup key={m.moduleNumber} label={'Module ' + m.moduleNumber}>
            <option value={'M' + m.moduleNumber}>Module {m.moduleNumber} · All cities</option>
            {cities.filter(c => c.module === m.moduleNumber).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </optgroup>)}
        </select>
      </label>}
      <label>{writing ? 'Assignment type' : 'Topic'}
        <select value={filter} onChange={e => { setFilter(e.target.value); setPosition(0); }}>
          <option value="">{writing ? 'All types' : 'All topics'}</option>
          {[...groups].map(([key, count]) => <option key={key} value={key}>{topics.get(key) || key} ({count})</option>)}
        </select>
      </label>
    </div>
    <div className="exam-note">
      {writing ? <span>Private practice · No teacher submission</span> :
        <span>Set score · {correct}/{set.length} correct · {answered} answered</span>}
      {writing ? <select aria-label="Choose assignment" value={position} onChange={e => move(Number(e.target.value))}>
        {visible.map((i, n) => <option key={i.id} value={n}>{n + 1}. {'title' in i && i.title}</option>)}
      </select> : <select aria-label="Choose question set" value={setStart} onChange={e => move(Number(e.target.value))}>
        {Array.from({ length: Math.ceil(visible.length / size) }, (_, n) =>
          <option key={n} value={n * size}>Set {n + 1} · {n * size + 1}–{Math.min((n + 1) * size, visible.length)}</option>)}
      </select>}
    </div>
    <article ref={card} tabIndex={-1} className="exam-card">
      <div className="exam-location">Module {item.topic[1]} · {cityNames.get(cityId || item.city)} · {'category' in item ? item.category : item.skill}</div>
      {'category' in item ? <WritingDesk key={item.id} task={item} owner={owner} /> :
        <QuestionCard key={item.id} item={item} answer={attempts[item.id]?.choice}
          onAnswer={value => onAnswer([item.id], value, item.correct)}
          onAskCamino={onAskCamino && currentReview?.isAnswered ? () => onAskCamino(currentReview) : undefined} />}
      {!writing && answered === set.length && <div className="exam-result" role="status">
        <strong>Set complete · {correct} / {set.length} correct</strong>
        {missed.length > 0 && <button type="button" onClick={retryMissed}>
          <RotateCcw size={14} /> Retry missed ({missed.length})
        </button>}
      </div>}
      {!writing && <div className="exam-note exam-tracking">
        <span>{completed}/{visible.length} answered{completed === visible.length && ' · Complete'}</span>
        <span>{attempts[item.id]?.count ?? 0} attempts · {owner && owner !== 'guest' ? 'This device' : 'This session'}</span>
      </div>}
    </article>
    <nav aria-label="Practice pages">
      <button type="button" disabled={position === 0} onClick={() => move(position - 1)}><ChevronLeft size={16} /> Back</button>
      <span aria-live="polite">{position + 1} / {visible.length}</span>
      {position + 1 < visible.length
        ? <button type="button" onClick={() => move(position + 1)}>Next <ChevronRight size={16} /></button>
        : <button type="button" disabled={position === 0} onClick={() => move(0)}>First</button>}
    </nav>
  </div>;
}
