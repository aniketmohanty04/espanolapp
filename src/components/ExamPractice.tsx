import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpenCheck, ChevronRight, NotebookPen, X } from 'lucide-react';
import { useGame } from '../context/GameContext';
import { practiceMistake } from '../utils/assignmentReview';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { questionsFor } from '../data/spanishPractice/bank';
import cities from '../data/spanishPractice/cities.json';
import { progressKey, readAttempts, recordChoice } from '../data/spanishPractice/progress';
import './examPractice.css';

import type { PracticeReviewContext } from './PracticeBook';

type PracticeModule = typeof import('./PracticeBook');


export function ExamPractice({ cityId }: { cityId?: string }) {
  const { currentUserEmail, progress } = useGame();
  const owner = (currentUserEmail || progress?.profile?.email || '').trim().toLowerCase();
  const storageKey = progressKey(owner, cityId);
  if (cityId && !cities.some(c => c.id === cityId)) return null;
  return <PracticeLauncher key={storageKey || cityId} owner={owner} storageKey={storageKey} cityId={cityId} />;
}

function PracticeLauncher({ owner, storageKey, cityId }: { owner: string; storageKey: string; cityId?: string }) {
  const { recordAssignmentMistakes, setActiveQuizState, setIsChatbotOpen } = useGame();
  const [open, setOpen] = useState(false);

  const handleReviewChange = useCallback((review: PracticeReviewContext | null) => {
    if (!review) {
      setActiveQuizState(null);
      return;
    }
    setActiveQuizState(
      review.isAnswered
        ? {
            isActive: true,
            isAnswered: true,
            cityId: review.cityId,
            cityName: review.cityName,
            levelTitle: 'Spanish I practice',
            syllabusTopic: review.syllabusTopic,
            questionPrompt: review.questionPrompt,
            submittedAnswer: review.submittedAnswer,
            correctAnswer: review.correctAnswer,
            isCorrect: review.isCorrect,
            explanation: review.explanation
          }
        : {
            isActive: true,
            isAnswered: false,
            cityId: review.cityId,
            cityName: review.cityName,
            levelTitle: 'Spanish I practice',
            syllabusTopic: review.syllabusTopic
          }
    );
  }, [setActiveQuizState]);

  const handleAskCamino = useCallback((review: PracticeReviewContext) => {
    if (!review.isAnswered) return;
    setActiveQuizState({
      isActive: true,
      isAnswered: true,
      cityId: review.cityId,
      cityName: review.cityName,
      levelTitle: 'Spanish I practice',
      syllabusTopic: review.syllabusTopic,
      questionPrompt: review.questionPrompt,
      submittedAnswer: review.submittedAnswer,
      correctAnswer: review.correctAnswer,
      isCorrect: review.isCorrect,
      explanation: review.explanation,
      autoAskNonce: Date.now()
    });
    setIsChatbotOpen(true);
  }, [setActiveQuizState, setIsChatbotOpen]);
  const [book, setBook] = useState<PracticeModule>();
  const [error, setError] = useState(false);
  const [attempts, setAttempts] = useState(() => readAttempts(storageKey));
  const [saveFailed, setSaveFailed] = useState(false);
  const panel = useDialogFocus(open);
  const city = cities.find(c => c.id === cityId);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      setActiveQuizState(null);
    };
  }, [open, setActiveQuizState]);

  useEffect(() => {
    if (!storageKey) return;
    // Import older, still-incorrect self-study answers once per student.
    if (!cityId) {
      const saved = readAttempts(storageKey);
      recordAssignmentMistakes(questionsFor().flatMap(question => {
        const attempt = saved[question.id];
        return attempt?.choice !== undefined && !attempt.right
          ? [practiceMistake(question, attempt.count)] : [];
      }));
    }
    const refresh = (e: StorageEvent) => {
      if (e.key === storageKey) setAttempts(readAttempts(storageKey));
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [storageKey, cityId, recordAssignmentMistakes]);

  function answer(ids: string[], choice?: number, correct?: number) {
    const previous = storageKey && !saveFailed ? readAttempts(storageKey) : attempts;
    const updated = recordChoice(previous, ids, choice, correct);
    setAttempts(updated);
    if (!storageKey) return;
    if (choice !== undefined && choice !== correct && updated[ids[0]] !== previous[ids[0]]) {
      const question = questionsFor().find(q => q.id === ids[0]);
      if (question) recordAssignmentMistakes([practiceMistake(question, updated[question.id].count)], true);
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  }

  useEffect(() => {
    if (!open || book || error) return;
    const timer = window.setTimeout(() => setError(true), 15000);
    return () => window.clearTimeout(timer);
  }, [open, book, error]);

  function start() {
    setOpen(true);
    setError(false);
    if (!book) import('./PracticeBook').then(module => {
      setBook(module);
      setError(false);
    }).catch(() => setError(true));
  }

  const mcq = questionsFor().length;
  const drafts = city?.written ?? cities.reduce((n, c) => n + c.written, 0);
  const title = city ? city.name + ' writing' : 'Spanish I practice';
  const done = city ? 0 : questionsFor().filter(q => attempts[q.id]?.choice !== undefined).length;
  return <>
    <section aria-label={title}>
      <button type="button" onClick={start} className="exam-invite" aria-haspopup="dialog">
        {city ? <NotebookPen aria-hidden size={27} /> : <BookOpenCheck aria-hidden size={26} />}
        <span>
          <strong>{city ? 'Writing practice' : title}</strong>
          <small>{!city && mcq.toLocaleString('en-US') + ' MCQs · '}{drafts} written {drafts === 1 ? 'assignment' : 'assignments'} · {!city && done ? done === mcq ? 'Complete' : done + ' answered' : 'Self-study'}</small>
        </span>
        <ChevronRight aria-hidden="true" size={22} />
      </button>
    </section>
    {open && createPortal(
      <div className="exam-shade">
        <div ref={panel} className="exam-dialog" role="dialog" aria-modal="true" aria-labelledby="exam-title">
          <header>
            <h2 id="exam-title">{title}</h2>
            <button type="button" aria-label="Close practice" data-dismiss onClick={() => setOpen(false)}><X size={20} /></button>
          </header>
          {saveFailed && <p role="alert">Couldn’t save your answers on this device.</p>}
          {error ? <p role="alert">Couldn’t open practice. <button onClick={() => window.location.reload()}>Reload page</button></p>
            : book ? <book.PracticeBook owner={owner} cityId={cityId} attempts={attempts} onAnswer={answer}
                onReviewChange={handleReviewChange} onAskCamino={handleAskCamino} />
            : <p role="status">Opening your practice book…</p>}
        </div>
      </div>, document.body)}
  </>;
}
