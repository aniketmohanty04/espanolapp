import { useDialogFocus } from '../hooks/useDialogFocus';
import React, { useState, useMemo } from 'react';
import { useGame } from '../context/GameContext';
import { getQuestionById, getCityById } from '../data/citiesData';
import type { ReviewQuestion } from '../utils/assignmentReview';
import { shuffleArray } from '../utils/shuffle';
import { 
  X, 
  BookOpen, 
  CheckCircle2, 
  RotateCcw, 
  Check, 
  AlertCircle
} from 'lucide-react';

interface ReviewNotebookModalProps {
  onClose: () => void;
}

export const ReviewNotebookModal: React.FC<ReviewNotebookModalProps> = ({ onClose }) => {
  const panel = useDialogFocus(true);
  const { progress, markMistakeMastered } = useGame();
  const [filter, setFilter] = useState<'pending' | 'mastered' | 'all'>('pending');
  const [activePracticeQuestion, setActivePracticeQuestion] = useState<ReviewQuestion | null>(null);
  const [practiceAnswer, setPracticeAnswer] = useState<string>('');
  const [practiceFeedback, setPracticeFeedback] = useState<{ isCorrect: boolean; show: boolean }>({
    isCorrect: false,
    show: false
  });

  const shuffledPracticeOptions = useMemo(() => {
    return activePracticeQuestion?.options ? shuffleArray(activePracticeQuestion.options) : [];
  }, [activePracticeQuestion]);

  const mistakesList = Object.values(progress.incorrectQuestions);
  const pendingMistakes = mistakesList.filter(m => !m.mastered);
  const masteredMistakes = mistakesList.filter(m => m.mastered);

  const filters = [
    { id: 'pending', es: 'Por repasar', en: 'To review', count: pendingMistakes.length },
    { id: 'mastered', es: 'Corregidas', en: 'Fixed', count: masteredMistakes.length },
    { id: 'all', es: 'Todas', en: 'All', count: mistakesList.length }
  ] as const;
  const empty = {
    pending: ['¡Todo al día!', 'All caught up!'],
    mastered: ['Aún no hay respuestas corregidas.', 'No answers fixed yet.'],
    all: ['Aquí verás tus errores.', 'Your mistakes will appear here.']
  }[filter];

  const displayedList = filter === 'pending'
    ? pendingMistakes
    : filter === 'mastered'
    ? masteredMistakes
    : mistakesList;

  const handleStartPractice = (q: ReviewQuestion) => {
    setActivePracticeQuestion(q);
    setPracticeAnswer('');
    setPracticeFeedback({ isCorrect: false, show: false });
  };

  const handleCheckPractice = () => {
    if (!activePracticeQuestion || !practiceAnswer) return;

    let correct = false;
    if (Array.isArray(activePracticeQuestion.correctAnswer)) {
      correct = activePracticeQuestion.correctAnswer.some(
        ans => ans.toLowerCase().trim() === practiceAnswer.toLowerCase().trim()
      );
    } else {
      correct = activePracticeQuestion.correctAnswer.toLowerCase().trim() === practiceAnswer.toLowerCase().trim();
    }

    setPracticeFeedback({ isCorrect: correct, show: true });

    if (correct) {
      markMistakeMastered(activePracticeQuestion.id);
    }
  };

  return (
    <div ref={panel} role="dialog" aria-label="Review notebook" aria-modal="true" className="study-dialog fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-3xl bg-[#FAF7F2] border-2 border-[#EADFCF] rounded-3xl shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col text-[#24140E]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#EADFCF] flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-300">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-serif text-[#24140E]">
                <span lang="es">Repaso</span> / Review
              </h2>
              <p className="text-sm text-[#7A6B60] font-medium">
                <span lang="es" className="block">Corrige un error y gana 25 XP.</span>
                Fix a mistake and earn 25 XP.
              </p>
            </div>
          </div>

          <button
            data-dismiss aria-label="Cerrar / Close review notebook"
            onClick={onClose}
            className="p-2 rounded-xl bg-[#FAF7F2] text-[#6B584D] hover:text-[#24140E] hover:bg-[#F2ECE1] border border-[#EADFCF] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="review-tabs px-6 py-2.5 bg-[#F5EDE2] border-b border-[#EADFCF] grid grid-cols-3 gap-1.5 shrink-0">
          {filters.map(tab => (
            <button
              key={tab.id}
              aria-pressed={filter === tab.id}
              onClick={() => {
                setActivePracticeQuestion(null);
                setFilter(tab.id);
              }}
              className={`rounded-xl text-sm font-bold transition-colors ${
                filter === tab.id ? 'bg-[#24140E] text-white' : 'bg-white text-[#24140E] hover:bg-[#FAF7F2]'
              }`}
            >
              <span lang="es" className="block">{tab.es}</span>
              <span className="font-medium">{tab.en} ({tab.count})</span>
            </button>
          ))}
        </div>

        {/* Start each exercise at the top, even when opened deep in a long list. */}
        <div key={activePracticeQuestion?.id ?? filter} className="p-5 sm:p-6 overflow-y-auto space-y-4 grow [@media(max-height:440px)]:py-2">
          {/* Active Practice Interactive Card */}
          {activePracticeQuestion ? (
            <div className="p-5 sm:p-6 rounded-3xl bg-white border-2 border-amber-400 shadow-md space-y-4 animate-fadeIn">
              <div className="flex flex-wrap gap-2 items-center justify-between">
                <span className="text-sm font-bold"><span lang="es">Práctica</span> / Practice</span>
                <button
                  onClick={() => setActivePracticeQuestion(null)}
                  className="min-h-10 text-sm text-[#7A6B60] hover:text-[#24140E] font-bold"
                >
                  <span lang="es">Cerrar</span> / Close
                </button>
              </div>

              <div className="flex items-start justify-between gap-3">
                <p className="text-base font-black text-[#24140E] font-serif leading-relaxed whitespace-pre-line">
                  {activePracticeQuestion.prompt}
                </p>
              </div>

              {/* Multiple Choice Options or Text Input */}
              {activePracticeQuestion.options ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {shuffledPracticeOptions.map((opt, i) => (
                    <button
                      key={i}
                      disabled={practiceFeedback.show && practiceFeedback.isCorrect}
                      onClick={() => setPracticeAnswer(opt)}
                      className={`p-3.5 rounded-2xl border-2 text-left text-xs sm:text-sm font-semibold transition-all ${
                        practiceAnswer === opt
                          ? 'bg-amber-50/80 border-[#E05615] text-[#24140E] font-bold shadow-xs'
                          : 'bg-[#FAF7F2] hover:bg-[#F2ECE1] border-[#E0D5C7] text-[#24140E]'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              ) : (
                <input
                  type="text"
                  disabled={practiceFeedback.show && practiceFeedback.isCorrect}
                  value={practiceAnswer}
                  onChange={e => setPracticeAnswer(e.target.value)}
                  aria-label="Tu respuesta / Your answer"
                  placeholder="Tu respuesta / Your answer"
                  className="w-full p-4 rounded-2xl bg-white border-2 border-[#E8DFD5] text-[#24140E] text-base focus:outline-none focus:border-[#E05615] font-semibold"
                />
              )}

              {/* Feedback box */}
              {practiceFeedback.show && (
                <div className={`p-4 rounded-2xl border text-xs sm:text-sm ${
                  practiceFeedback.isCorrect
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-rose-50 border-rose-300 text-rose-950'
                }`}>
                  <div className="font-black flex items-center space-x-1.5 mb-1">
                    {practiceFeedback.isCorrect ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600" />
                        <span><span lang="es">¡Correcto!</span> / Correct!</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-4 h-4 text-rose-600" />
                        <span><span lang="es">Inténtalo otra vez.</span> / Try again.</span>
                      </>
                    )}
                  </div>
                  <p className="text-[#4A3B32] text-xs font-medium">{activePracticeQuestion.explanation}</p>
                </div>
              )}

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={handleCheckPractice}
                  disabled={!practiceAnswer.trim() || (practiceFeedback.show && practiceFeedback.isCorrect)}
                  className="px-5 py-3 rounded-xl bg-[#24140E] text-white font-bold text-sm disabled:opacity-50"
                >
                  <span lang="es">Comprobar</span> / Check
                </button>
              </div>
            </div>
          ) : displayedList.length === 0 ? (
            <div className="py-8 sm:py-12 [@media(max-height:440px)]:py-1 text-center space-y-2" role="status">
              {filter === 'pending' ? (
                <CheckCircle2 size={32} className="mx-auto text-emerald-700 mb-4" />
              ) : (
                <BookOpen size={32} className="mx-auto text-[#7A6B60] mb-4" />
              )}
              <h3 lang="es" className="text-lg font-serif text-[#24140E]">{empty[0]}</h3>
              <p className="text-sm text-[#7A6B60]">{empty[1]}</p>
            </div>
          ) : (
            displayedList.map(item => {
              const city = getCityById(item.cityId);
              const liveQuestion = item.assignment ? {
                id: item.questionId, prompt: item.prompt, options: item.assignment.options,
                correctAnswer: item.assignment.correctAnswer,
                explanation: item.explanation || 'Respuesta / Answer · ' + item.assignment.correctAnswer
              } : getQuestionById(item.questionId);
              const promptText = liveQuestion?.prompt || item.prompt;
              const explanationText = item.assignment ? item.explanation : liveQuestion?.explanation || item.explanation;
              return (
                <div
                  key={item.questionId}
                  className={`p-4 sm:p-5 rounded-2xl border-2 transition-all text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs ${
                    item.mastered
                      ? 'bg-emerald-50/20 border-emerald-200'
                      : 'bg-white border-[#E8DFD5] hover:border-amber-400'
                  }`}
                >
                  <div className="space-y-1 max-w-lg">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-black text-[#B45309]">
                        {item.assignment?.title || city?.name || 'España'}
                      </span>
                      <span className="text-xs text-[#8C7A6B]">•</span>
                      <span className="text-xs text-[#7A6B60] font-medium">
                        <span lang="es">{item.failCount} {item.failCount === 1 ? 'error' : 'errores'}</span>
                        {' / '}{item.failCount} {item.failCount === 1 ? 'mistake' : 'mistakes'}
                      </span>
                      {item.mastered && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-extrabold flex items-center space-x-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span><span lang="es">Corregida</span> / Fixed</span>
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-black text-[#24140E] font-serif leading-relaxed">
                      {promptText}
                    </p>
                    {explanationText && <p className="text-xs text-[#6B584D] line-clamp-2 font-medium">
                      {explanationText}
                    </p>}
                  </div>

                  {liveQuestion ? (
                    <button
                      onClick={() => handleStartPractice(liveQuestion)}
                      className="px-4 py-3 rounded-xl bg-[#24140E] text-white font-bold text-sm shrink-0 flex items-center justify-center gap-1 self-start sm:self-center"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span lang="es">{item.mastered ? 'Repetir' : 'Practicar'}</span>
                      <span>/ {item.mastered ? 'Repeat' : 'Practice'}</span>
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 rounded-full bg-stone-100 border border-stone-200 text-stone-500 text-xs font-bold self-start sm:self-center shrink-0">
                      <span lang="es">No disponible</span> / Unavailable
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
