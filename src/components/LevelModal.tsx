import { getCityById } from '../data/citiesData';
import React, { useState, useEffect, useMemo } from 'react';
import { useGame, useLifeCountdown } from '../context/GameContext';
import { shuffleArray } from '../utils/shuffle';
import { Level, Question, DialogueChoice } from '../types';
import { formatVocabHintTranslation, getQuestionVocabHints } from '../utils/vocabHintHelper';
import { 
  SpanishWaiterIllustration, 
  SpanishGuideIllustration, 
  TravelerVictoryIllustration 
} from './GameCharacters';
import { 
  X, 
  CheckCircle, 
  AlertCircle, 
  RotateCcw, 
  Coins, 
  Sparkles, 
  Star,
  Heart,
  Lightbulb,
  Pause,
  ArrowRight,
  MessageCircle,
  Clock,
  Bot,
  Lock,
  Languages,
  Volume2
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { formatLifeTimer } from './OutOfLivesModal';
import { getEnglishGrammarExplanation } from '../utils/grammarExplanationService';
import { speakSpanish, stopSpanishSpeech } from '../services/spanishSpeechService';
import { SpanishPronunciationModal } from './SpanishPronunciationModal';

interface LevelModalProps {
  level: Level;
  cityId: string;
  onClose: () => void;
  onCompleteLevel: () => void;
  onOpenBoss?: (cityId: string) => void;
}

export const LevelModal: React.FC<LevelModalProps> = ({
  level,
  cityId,
  onClose,
  onCompleteLevel,
  onOpenBoss
}) => {
  const { 
    progress, 
    recordQuestionResult, 
    recordDialogueCompleted, 
    purchaseVocabHint,
    recordLevelCompleted,
    refillLivesWithCoins,
    setActiveQuizState,
    setIsChatbotOpen
  } = useGame();
  const secondsUntilNextLife = useLifeCountdown();

  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const lessonScroller = React.useRef<HTMLDivElement>(null);
  const lessonActions = React.useRef<HTMLDivElement>(null);
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [fillBlankInput, setFillBlankInput] = useState<string>('');
  const [constructedWords, setConstructedWords] = useState<string[]>([]);
  const [availableWords, setAvailableWords] = useState<string[]>([]);
  
  // Dialogue state
  const [dialogueChosenChoice, setDialogueChosenChoice] = useState<DialogueChoice | null>(null);

  // Status and feedback
  const [hasSubmitted, setHasSubmitted] = useState<boolean>(false);
  const [isCorrect, setIsCorrect] = useState<boolean>(false);
  const [attemptCount, setAttemptCount] = useState<number>(0);
  const [translationUnlocked, setTranslationUnlocked] = useState<boolean>(false);
  // Vocab hint state
  const [vocabHintUnlocked, setVocabHintUnlocked] = useState<boolean>(false);
  const [showVocabHintModal, setShowVocabHintModal] = useState<boolean>(false);
  const [vocabHintError, setVocabHintError] = useState<string | null>(null);
  const [isPurchasingHint, setIsPurchasingHint] = useState<boolean>(false);
  useEffect(() => {
    if (!isPurchasingHint) return;
    const timer = setTimeout(() => setIsPurchasingHint(false), 600);
    return () => clearTimeout(timer);
  }, [isPurchasingHint]); // Double-click guard

  // Post-answer Full Question Translation state (0 coins, accessible after answer submission)
  const [showFullTranslation, setShowFullTranslation] = useState<boolean>(false);

  // Spanish TTS speaker state (es-ES / es-MX) — speaker only, no user mic recognition
  const [spanishVariant, setSpanishVariant] = useState<'es-ES' | 'es-MX'>('es-ES');
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [showPronunciationModal, setShowPronunciationModal] = useState<boolean>(false);

  // Lives / hearts synchronized with game state (max 3)
  const lives = typeof progress.stats.lives === 'number' ? progress.stats.lives : 3;

  // Level completion
  const [correctFirstTries, setCorrectFirstTries] = useState<number>(0);
  const [isLevelFinished, setIsLevelFinished] = useState<boolean>(false);
  const [finalStars, setFinalStars] = useState<number>(3);

  const cityLevels = getCityById(cityId)?.levels ?? [];
  const cityFinished = cityLevels.length > 0 && cityLevels.every(item => progress.completedLevels[item.id]);
  const safeIndex = level.questions.length > 0 ? Math.min(currentIndex, level.questions.length - 1) : 0;
  const currentQuestion: Question | undefined = level.questions[safeIndex];
  const activeQuestionPrompt = currentQuestion
    ? ((currentQuestion.type === 'dialogue' ? currentQuestion.dialogue?.prompt : undefined) || currentQuestion.prompt)
    : '';
  const currentVocabHints = useMemo(
    () => (currentQuestion ? getQuestionVocabHints(currentQuestion) : []),
    [currentQuestion]
  );

  // Decide which character illustration to show
  const isFoodOrCafe = level.syllabusTopic.includes('Comida') || 
                       level.syllabusTopic.includes('Bebidas') || 
                       level.description.toLowerCase().includes('café') || 
                       level.description.toLowerCase().includes('tapas') || 
                       currentQuestion?.type === 'dialogue';

  useEffect(() => {
    if (hasSubmitted && window.innerWidth <= 640) {
      lessonActions.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [hasSubmitted]);

  // Initialize question state on index or question-content sync change
  useEffect(() => {
    if (lessonScroller.current) lessonScroller.current.scrollTop = 0;
    setSelectedOption('');
    setFillBlankInput('');
    setHasSubmitted(false);
    setIsCorrect(false);
    setAttemptCount(0);
    setDialogueChosenChoice(null);
    setShowVocabHintModal(false);
    setVocabHintError(null);
    setIsPurchasingHint(false);
    setShowFullTranslation(false);
    setShowPronunciationModal(false);
    stopSpanishSpeech();
    setIsSpeaking(false);

    if (!currentQuestion) return;

    const alreadyPurchased = progress.purchasedTranslations.includes(currentQuestion.id);
    setTranslationUnlocked(alreadyPurchased);

    // Check if vocab hint was already purchased for this question
    const vocabAlreadyPurchased = (progress.purchasedVocabHints || []).includes(currentQuestion.id);
    setVocabHintUnlocked(vocabAlreadyPurchased);

    if (currentQuestion.type === 'word-order' && currentQuestion.sentencePieces) {
      setConstructedWords([]);
      setAvailableWords([...currentQuestion.sentencePieces]);
    }
  }, [safeIndex, currentQuestion?.id, activeQuestionPrompt, currentQuestion?.type]);

  // Keep options / sentence pieces synced if admin edits the active question live before student submits
  useEffect(() => {
    if (hasSubmitted || !currentQuestion) return;
    if (currentQuestion.type === 'word-order' && currentQuestion.sentencePieces) {
      setConstructedWords([]);
      setAvailableWords([...currentQuestion.sentencePieces]);
    }
    if (selectedOption && Array.isArray(currentQuestion.options) && !currentQuestion.options.includes(selectedOption)) {
      setSelectedOption('');
    }
  }, [currentQuestion?.options, currentQuestion?.sentencePieces, currentQuestion?.correctAnswer, hasSubmitted, selectedOption, currentQuestion?.type]);

  // Synchronize active quiz state for tutor lock (strictly locked while unanswered)
  useEffect(() => {
    if (!currentQuestion) return;
    setActiveQuizState({
      isActive: true,
      isAnswered: false,
      cityId,
      levelId: level.id,
      levelTitle: level.title,
      syllabusTopic: level.syllabusTopic
    });
  }, [safeIndex, currentQuestion?.id, activeQuestionPrompt, currentQuestion?.type, cityId, level.id, level.title, level.syllabusTopic, setActiveQuizState]);

  // Clamp index safely if live sync removes trailing questions
  useEffect(() => {
    if (level.questions.length > 0 && currentIndex >= level.questions.length) {
      setCurrentIndex(level.questions.length - 1);
    }
  }, [level.questions.length, currentIndex]);

  // Clear quiz state and close chatbot on unmount
  useEffect(() => {
    return () => {
      setActiveQuizState(null);
      setIsChatbotOpen(false);
    };
  }, [setActiveQuizState, setIsChatbotOpen]);

  // Word order handlers
  const addWordToConstructed = (word: string, index: number) => {
    if (hasSubmitted) return;
    setConstructedWords(prev => [...prev, word]);
    setAvailableWords(prev => prev.filter((_, i) => i !== index));
  };

  const removeWordFromConstructed = (word: string, index: number) => {
    if (hasSubmitted) return;
    setConstructedWords(prev => prev.filter((_, i) => i !== index));
    setAvailableWords(prev => [...prev, word]);
  };

  // Spanish accent keyboard insertion
  const insertAccent = (char: string) => {
    setFillBlankInput(prev => prev + char);
  };

  // Submit Answer Check
  const handleCheckAnswer = () => {
    if (hasSubmitted) return;

    let userVal = '';
    if (currentQuestion.type === 'multiple-choice') {
      userVal = selectedOption;
    } else if (currentQuestion.type === 'fill-blank') {
      userVal = fillBlankInput.trim();
    } else if (currentQuestion.type === 'word-order') {
      userVal = constructedWords.join(' ').trim();
    } else if (currentQuestion.type === 'dialogue') {
      userVal = dialogueChosenChoice?.text || selectedOption;
    }

    if (!userVal) return;

    let correct = false;
    if (Array.isArray(currentQuestion.correctAnswer)) {
      correct = currentQuestion.correctAnswer.some(
        a => a.toLowerCase().trim() === userVal.toLowerCase().trim()
      );
    } else {
      correct = currentQuestion.correctAnswer.toLowerCase().trim() === userVal.toLowerCase().trim();
    }

    setHasSubmitted(true);
    setIsCorrect(correct);
    const isFirstTry = attemptCount === 0;

    // Transition tutor to Review Mode (unlocked for questions/feedback on this specific submitted question)
    setActiveQuizState({
      isActive: true,
      isAnswered: true,
      cityId,
      levelId: level.id,
      levelTitle: level.title,
      syllabusTopic: level.syllabusTopic,
      questionPrompt: activeQuestionPrompt,
      submittedAnswer: userVal,
      isCorrect: correct,
      explanation: currentQuestion.explanation
    });

    recordQuestionResult(currentQuestion, cityId, level.id, correct, isFirstTry);

    if (correct) {
      if (isFirstTry) {
        setCorrectFirstTries(prev => prev + 1);
      }
      if (currentQuestion.type === 'dialogue') {
        recordDialogueCompleted(currentQuestion.id);
      }
    } else {
      setAttemptCount(prev => prev + 1);
    }
  };

  // Move to next question or complete level
  const handleNextQuestion = () => {
    // Immediately close/minimize chat window and re-lock for the new question
    setIsChatbotOpen(false);
    setShowFullTranslation(false);

    if (safeIndex + 1 < level.questions.length) {
      // Immediately re-lock tutor for the new question
      setActiveQuizState({
        isActive: true,
        isAnswered: false,
        cityId,
        levelId: level.id,
        levelTitle: level.title,
        syllabusTopic: level.syllabusTopic
      });
      setCurrentIndex(safeIndex + 1);
    } else {
      setActiveQuizState(null);
      // Level Finished! (Panel 11)
      const totalQ = level.questions.length;
      const scorePercent = Math.round((correctFirstTries / totalQ) * 100);
      const stars = scorePercent >= 90 ? 3 : scorePercent >= 70 ? 2 : 1;
      setFinalStars(stars);
      setIsLevelFinished(true);

      recordLevelCompleted(cityId, level.id, scorePercent, scorePercent === 100);

      try {
        confetti({
          particleCount: 100,
          spread: 80,
          origin: { y: 0.6 }
        });
      } catch {
        // Safe fallback
      }
    }
  };

  // Purchase Vocabulary Hint ("Pista de vocabulario") — 500 coins, with double-click guard
  const handlePurchaseVocabHint = () => {
    if (isPurchasingHint || currentVocabHints.length === 0) return; // Never charge when no keywords assigned
    setIsPurchasingHint(true);
    setVocabHintError(null);

    const res = purchaseVocabHint(currentQuestion.id);
    if (res.success) {
      setVocabHintUnlocked(true);
      setVocabHintError(null);
    } else {
      setVocabHintError(res.reason || '¡No tienes suficientes monedas!');
    }

    // Re-enable after a brief delay to prevent rapid re-clicks
  };

  // Extract English Translation of the question prompt / instructions
  const questionEnglishText = useMemo(() => {
    if (!currentQuestion) return '';
    if (currentQuestion.type === 'dialogue' && currentQuestion.dialogue?.englishPrompt) {
      return currentQuestion.dialogue.englishPrompt;
    }
    if (currentQuestion.englishPrompt) {
      return currentQuestion.englishPrompt;
    }
    return currentQuestion.dialogue?.englishPrompt || currentQuestion.prompt;
  }, [currentQuestion]);

  // Toggle post-answer full question translation (0 coins, strictly blocked before submission)
  const handleToggleFullTranslation = () => {
    if (!hasSubmitted) return;
    setShowFullTranslation(prev => !prev);
  };

  // Shuffled multiple-choice options so the correct answer is not always Option A
  const shuffledOptions = useMemo(() => {
    return currentQuestion ? shuffleArray(currentQuestion.options) : [];
  }, [currentQuestion?.id, currentQuestion?.options]);

  // Shuffled dialogue choices so Option A is not always the correct one
  const shuffledDialogueChoices = useMemo(() => {
    if (!currentQuestion) return [];
    const isMatch = (candidate: string, expected: string | string[]): boolean => {
      const norm = candidate.toLowerCase().trim();
      return Array.isArray(expected)
        ? expected.some(ans => ans.toLowerCase().trim() === norm)
        : expected.toLowerCase().trim() === norm;
    };
    const rawChoices = currentQuestion.dialogue?.choices || (currentQuestion.options ? currentQuestion.options.map((opt, i): DialogueChoice => ({
      id: `choice-${i}`,
      text: opt,
      isCorrect: isMatch(opt, currentQuestion.correctAnswer),
      npcResponse: isMatch(opt, currentQuestion.correctAnswer) ? '¡Excelente!' : 'Respuesta incorrecta.',
      explanation: currentQuestion.explanation
    })) : []);
    return shuffleArray(rawChoices);
  }, [currentQuestion?.id, currentQuestion?.dialogue?.choices, currentQuestion?.options, currentQuestion?.correctAnswer, currentQuestion?.explanation]);

  // Fill in the blank word bank options
  const wordBankOptions = useMemo(() => {
    return shuffleArray(currentQuestion?.options || ['en', 'a', 'de', 'con']);
  }, [currentQuestion?.id, currentQuestion?.options]);

  if (!currentQuestion) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
        <div className="max-w-md w-full bg-[#FAF7F2] border-2 border-[#EADFCF] rounded-3xl p-6 text-center space-y-4">
          <p className="text-sm font-bold text-[#24140E]">No questions available in this level right now.</p>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#E05615] text-white text-xs font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={lessonScroller} className="lesson-layer fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto">
      
      {/* ========================================================
          LEVEL FINISHED SCREEN (PANEL 11)
          ======================================================== */}
      {isLevelFinished ? (
        <div className="relative w-full max-w-xl bg-[#FAF7F2] border-4 border-amber-400 rounded-3xl shadow-2xl p-6 sm:p-8 text-center my-auto overflow-hidden animate-slideUp text-[#24140E]">
          
          {/* Fireworks Glow Background */}
          <div className="absolute top-0 inset-x-0 h-40 bg-gradient-to-b from-rose-500/10 via-amber-500/10 to-transparent pointer-events-none" />
          <div className="absolute top-10 left-10 w-40 h-40 bg-amber-400/15 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute top-10 right-10 w-40 h-40 bg-rose-500/15 rounded-full blur-3xl pointer-events-none" />

          {/* Top Red Banner Ribbon: ¡Nivel Completado! (Panel 11) */}
          <div className="relative inline-block mb-3">
            <div className="px-8 py-2.5 rounded-2xl bg-gradient-to-r from-red-600 via-rose-500 to-red-600 text-white font-black text-lg sm:text-2xl shadow-xl border-2 border-amber-300 uppercase tracking-wider glow-gold flex items-center space-x-2">
              <Sparkles className="w-5 h-5 text-amber-300" />
              <span>{cityFinished ? `¡${cityLevels.length}/${cityLevels.length} Niveles Completados!` : '¡Nivel Completado!'}</span>
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
          </div>

          <p className="text-xs sm:text-sm text-[#6B584D] font-bold mb-4">
            {level.title} • {level.subtitle}
          </p>

          {cityFinished && (
            <div className="my-3 p-3.5 rounded-2xl bg-amber-500/15 border-2 border-amber-400 text-amber-900 text-xs sm:text-sm font-bold animate-pulse">
              <div className="flex items-center justify-center space-x-2 text-amber-700 font-black text-sm mb-1 uppercase tracking-wider">
                <span>👑</span>
                <span>¡Desafío del Jefe Desbloqueado!</span>
                <span>👑</span>
              </div>
              <p className="text-[#6B584D]">
                Has superado los {cityLevels.length} niveles de esta ciudad. Supera el Desafío del Jefe con un 80% de aciertos para desbloquear la siguiente ciudad.
              </p>
            </div>
          )}

          {/* Center Area: Cheering Traveler Hero + 3 Gold Stars (Panel 11) */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 my-2">
            
            {/* Victory Traveler Hero Illustration */}
            <TravelerVictoryIllustration 
              character={progress.profile?.character}
              size={180}
              className="hover:scale-105 transition-transform"
            />

            {/* 3 Large Golden Stars Display (Panel 11) */}
            <div className="flex flex-col items-center space-y-3">
              <div className="flex items-center space-x-2">
                {[1, 2, 3].map(s => (
                  <div key={s} className="relative">
                    <Star
                      className={`w-12 h-12 sm:w-14 sm:h-14 transition-all duration-500 ${
                        s <= finalStars
                          ? 'text-amber-400 fill-amber-400 drop-shadow-[0_0_12px_rgba(255,196,0,0.8)] scale-110'
                          : 'text-stone-300 fill-stone-200'
                      }`}
                    />
                  </div>
                ))}
              </div>

              {/* Reward Golden Card (Panel 11) */}
              <div className="p-4 rounded-2xl bg-white border-2 border-amber-400/80 shadow-md min-w-[200px] space-y-2">
                <div className="flex items-center justify-center space-x-2 text-base font-black text-[#B45309]">
                  <Coins className="w-5 h-5 text-[#E05615] fill-amber-400" />
                  <span>+{level.coinReward} Monedas</span>
                </div>
                <div className="flex items-center justify-center space-x-2 text-sm font-bold text-sky-800">
                  <Sparkles className="w-4 h-4 text-sky-600" />
                  <span>+{level.xpReward} XP</span>
                </div>
              </div>
            </div>

          </div>

          {/* Green Continue Button / Boss Challenge CTA (Panel 11) */}
          <div className="mt-6 pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            {cityFinished && onOpenBoss && (
              <button
                onClick={() => {
                  onCompleteLevel();
                  onOpenBoss(cityId);
                }}
                className="w-full sm:w-auto py-4 px-8 rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-[#E05615] hover:from-amber-400 hover:to-orange-500 text-white font-black text-base sm:text-lg shadow-xl hover:scale-105 active:scale-95 transition-all border-2 border-amber-300 glow-gold flex items-center justify-center space-x-2 cursor-pointer"
              >
                <span>👑 Enfrentar al Jefe</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            )}
            <button
              onClick={() => {
                onCompleteLevel();
                onClose();
              }}
              className="w-full sm:w-auto py-4 px-8 rounded-full bg-gradient-to-r from-emerald-600 via-green-600 to-emerald-700 hover:from-emerald-500 hover:to-green-500 text-white font-black text-base sm:text-lg shadow-xl hover:scale-105 active:scale-95 transition-all border-2 border-emerald-400 glow-gold flex items-center justify-center space-x-2 cursor-pointer"
            >
              <span>Continue</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>

        </div>
      ) : (
        /* ========================================================
            GAMEPLAY SCREENS: CONVERSATION MCQ & FILL-IN-THE-BLANK (PANELS 8 & 9)
            ======================================================== */
        <div className="relative w-full max-w-4xl border-4 border-amber-300 rounded-3xl shadow-2xl overflow-hidden my-auto flex flex-col bg-[#FAF7F2] text-[#24140E]" style={{ backgroundImage: 'linear-gradient(180deg, rgba(255,248,238,0.92), rgba(250,247,242,0.96)), url(/game-art/spanish-cafe.webp)', backgroundSize: 'cover', backgroundPosition: 'center' }}>
          
          {/* Top Game HUD Bar (Panels 8 & 9) */}
          <div className="lesson-hud px-4 sm:px-6 py-3 bg-white/95 border-b-2 border-[#EADFCF] flex items-center justify-between backdrop-blur-md">
            
            {/* Left: 3 Red Hearts / Lives (Panels 8 & 9) */}
            <div className="flex items-center space-x-1.5" title="Vidas restantes">
              {[1, 2, 3].map(h => (
                <Heart
                  key={h}
                  className={`w-6 h-6 transition-all ${
                    h <= lives
                      ? 'text-red-500 fill-red-500 drop-shadow-[0_0_6px_rgba(239,68,68,0.7)] animate-pulse'
                      : 'text-stone-300 fill-stone-200'
                  }`}
                />
              ))}
            </div>

            {/* Question Progress Pill */}
            <div className="px-3.5 py-1 rounded-full bg-[#FFF8EE] border border-amber-300 text-xs font-black text-[#B45309]">
              Pregunta {currentIndex + 1} de {level.questions.length}
            </div>

            {/* Right: Coins Counter & Pause Button (Panels 8 & 9) */}
            <div className="flex items-center space-x-2.5">
              <div className="flex items-center space-x-1.5 px-3.5 py-1 rounded-full bg-white border border-[#EADFCF] text-[#B45309] font-black text-xs sm:text-sm shadow-xs">
                <Coins className="w-4 h-4 text-[#E05615] fill-amber-400/30" />
                <span>{progress.stats.coins.toLocaleString()}</span>
              </div>

              {/* Pause / Close */}
              <button
                onClick={onClose}
                className="p-2 rounded-xl bg-white hover:bg-[#F2ECE1] text-[#6B584D] hover:text-[#24140E] border border-[#E0D5C7] transition-colors"
                title="Pausar o salir"
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Progress Bar under HUD */}
          <div className="w-full bg-[#EADFCF] h-1.5 overflow-hidden">
            <div 
              className="h-full bg-gradient-to-r from-[#E05615] to-[#F3B33D] transition-all duration-300"
              style={{ width: `${((currentIndex + 1) / level.questions.length) * 100}%` }}
            />
          </div>

          {currentQuestion.readingPassage && (
            <blockquote lang="es" className="mx-4 mt-5 rounded-xl border-l-4 border-sky-600 bg-white p-4 text-sm leading-relaxed text-slate-800 sm:mx-6">
              {currentQuestion.readingPassage}
            </blockquote>
          )}

          {/* Main Gameplay Arena: Character on Left, Interactive Question on Right */}
          <div className="lesson-arena p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            
            {/* LEFT SIDE: Authentic Illustrated Spanish Character (Panels 8 & 9) */}
            <div className="md:col-span-5 flex flex-col items-center justify-center relative">
              
              {/* Comic Speech Bubble (Panels 8 & 9) */}
              <div className="lesson-bubble relative mb-3 max-w-[260px] p-3.5 rounded-2xl bg-white text-[#24140E] font-black text-sm sm:text-base shadow-md border-2 border-[#EADFCF] text-center animate-fadeIn">
                <div className="flex items-center justify-center space-x-1.5 mb-1">
                  <span className="text-[11px] font-black text-[#B45309] uppercase tracking-wider">
                    {currentQuestion.dialogue?.npcName || (isFoodOrCafe ? 'Camarero Español' : 'Guía Sofía')}
                  </span>
                </div>

                <p className="leading-snug">
                  "{currentQuestion.readingPassage ? activeQuestionPrompt.slice(currentQuestion.readingPassage.length).trim() : activeQuestionPrompt}"
                </p>

                {/* Spanish TTS Speaker + ES/MX Variant Switcher */}
                <div className="mt-2.5 pt-2 border-t border-[#EFE5D8] flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      speakSpanish(activeQuestionPrompt, {
                        lang: spanishVariant,
                        rate: 0.88,
                        onStart: () => setIsSpeaking(true),
                        onEnd: () => setIsSpeaking(false),
                        onError: () => setIsSpeaking(false)
                      });
                    }}
                    className={`inline-flex items-center space-x-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                      isSpeaking
                        ? 'bg-[#E05615] text-white border-[#C2410C] animate-pulse'
                        : 'bg-[#FAF7F2] hover:bg-amber-50 text-[#B45309] border-[#E0D5C7]'
                    }`}
                    title={`Escuchar en español (${spanishVariant})`}
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{isSpeaking ? 'Escuchando…' : 'Escuchar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpanishVariant('es-ES')}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                      spanishVariant === 'es-ES'
                        ? 'bg-[#E05615] text-white border-[#C2410C]'
                        : 'bg-white text-[#7A6B60] border-[#E0D5C7] hover:bg-[#FAF7F2]'
                    }`}
                    title="Español de España (es-ES)"
                  >
                    ES España
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpanishVariant('es-MX')}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                      spanishVariant === 'es-MX'
                        ? 'bg-[#E05615] text-white border-[#C2410C]'
                        : 'bg-white text-[#7A6B60] border-[#E0D5C7] hover:bg-[#FAF7F2]'
                    }`}
                    title="Español de México (es-MX)"
                  >
                    MX México
                  </button>
                </div>

                {/* Speech Bubble Arrow pointing to character */}
                <div className="hidden md:block absolute -bottom-2 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[8px] border-l-transparent border-r-[8px] border-r-transparent border-t-[8px] border-t-white" />
              </div>

              {/* Character Illustration */}
              <div className="hidden md:block">
                {isFoodOrCafe ? <SpanishWaiterIllustration size={230} /> : <SpanishGuideIllustration size={230} />}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                {/* Pista de vocabulario (500 🪙, or free notice when teacher provided no keywords) */}
                <button
                  onClick={() => {
                    setShowVocabHintModal(true);
                    setVocabHintError(null);
                  }}
                  className={
                    currentVocabHints.length === 0
                      ? 'flex items-center space-x-1.5 px-4 py-1.5 rounded-full bg-stone-200 hover:bg-stone-300 text-stone-700 text-xs font-bold border border-stone-300 transition-all shadow-xs cursor-pointer'
                      : 'flex items-center space-x-1.5 px-4 py-1.5 rounded-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 text-slate-950 text-xs font-black border border-amber-300 transition-all hover:scale-105 shadow-md cursor-pointer'
                  }
                  title={
                    currentVocabHints.length === 0
                      ? 'No keyword provided by teacher — No coins deducted'
                      : 'Comprar pista de vocabulario por 500 monedas'
                  }
                >
                  <Lightbulb
                    className={`w-4 h-4 ${
                      currentVocabHints.length === 0 ? 'text-stone-500' : 'text-slate-950 fill-amber-300'
                    }`}
                  />
                  <span>
                    {currentVocabHints.length === 0
                      ? 'No keyword provided by teacher (No coins deducted)'
                      : 'Vocab Hint (Pista de vocabulario • 500 🪙)'}
                  </span>
                </button>

                {/* Pronunciación Button (hear any word/option/sentence in ES or MX) */}
                <button
                  type="button"
                  onClick={() => setShowPronunciationModal(true)}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-black border transition-all shadow-md bg-[#FFF5D6] hover:bg-[#FDE68A] text-[#B45309] border-[#F3B33D] hover:scale-105 active:scale-95 cursor-pointer"
                  title="Escuchar pronunciación de cualquier palabra u opción (ES / MX)"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Pronunciación</span>
                </button>

                {/* Tutor IA Chatbot Button */}
                <button
                  type="button"
                  data-testid="quiz-tutor-btn"
                  onClick={() => {
                    if (hasSubmitted) {
                      setIsChatbotOpen(prev => !prev);
                    }
                  }}
                  disabled={!hasSubmitted}
                  className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-black border transition-all shadow-md ${
                    !hasSubmitted
                      ? 'bg-amber-100/90 text-amber-900 border-amber-300 opacity-75 cursor-not-allowed'
                      : 'bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-500 hover:to-teal-600 text-white border-emerald-300 hover:scale-105 active:scale-95 shadow-emerald-500/20 cursor-pointer animate-pulse'
                  }`}
                  title={
                    !hasSubmitted
                      ? '🔒 Consulta al tutor bloqueada durante la pregunta activa. Responde para desbloquear.'
                      : 'Preguntar a Camino (Tutor IA) sobre esta pregunta'
                  }
                >
                  {!hasSubmitted ? (
                    <Lock className="w-3.5 h-3.5 text-amber-700" />
                  ) : (
                    <Bot className="w-3.5 h-3.5 text-white" />
                  )}
                  <span>{hasSubmitted ? 'Preguntar al Tutor IA' : 'Tutor (Bloqueado)'}</span>
                </button>

                {/* Full Question Translation Button ("Traducir pregunta al inglés") */}
                <button
                  type="button"
                  data-testid="full-translation-btn"
                  onClick={handleToggleFullTranslation}
                  disabled={!hasSubmitted}
                  className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-full text-xs font-black border transition-all shadow-md ${
                    !hasSubmitted
                      ? 'bg-slate-100 text-slate-500 border-slate-300 opacity-70 cursor-not-allowed'
                      : showFullTranslation
                      ? 'bg-gradient-to-r from-orange-600 to-amber-600 text-white border-amber-400 hover:scale-105 active:scale-95 cursor-pointer shadow-amber-500/20'
                      : 'bg-gradient-to-r from-sky-600 via-blue-600 to-indigo-600 hover:from-sky-500 hover:to-blue-600 text-white border-sky-300 hover:scale-105 active:scale-95 cursor-pointer shadow-blue-500/20'
                  }`}
                  title={
                    !hasSubmitted
                      ? '🔒 Traducción bloqueada durante la pregunta activa. Responde para desbloquear (0 monedas).'
                      : showFullTranslation
                      ? 'Ocultar traducción al inglés'
                      : 'Traducir pregunta al inglés (0 monedas)'
                  }
                >
                  {!hasSubmitted ? (
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <Languages className="w-3.5 h-3.5 text-white" />
                  )}
                  <span>
                    {!hasSubmitted
                      ? 'Traducir pregunta al inglés'
                      : showFullTranslation
                      ? 'Hide translation (Ocultar)'
                      : 'Translate question (Traducir)'}
                  </span>
                </button>
              </div>
            </div>

            {/* RIGHT SIDE: Interactive Question Area (Panels 8 & 9) */}
            <div className="md:col-span-7 flex flex-col justify-between space-y-4">
              
              {/* Question Modality 1: Multiple Choice (Panel 8) */}
              {currentQuestion.type === 'multiple-choice' && currentQuestion.options && (
                <div className="space-y-3">
                  {shuffledOptions.map((option, idx) => {
                    const letter = String.fromCharCode(65 + idx); // A, B, C, D
                    const isSelected = selectedOption === option;
                    const isAnswer =
                      hasSubmitted &&
                      (Array.isArray(currentQuestion.correctAnswer)
                        ? currentQuestion.correctAnswer.some(
                            ans => ans.toLowerCase().trim() === option.toLowerCase().trim()
                          )
                        : currentQuestion.correctAnswer.toLowerCase().trim() === option.toLowerCase().trim());
                    const isWrongSelection = hasSubmitted && isSelected && !isCorrect;

                    return (
                      <div key={idx} className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          disabled={hasSubmitted}
                          onClick={() => setSelectedOption(option)}
                          className={`min-w-0 flex-1 p-3 sm:p-4 rounded-2xl [overflow-wrap:anywhere] border-2 text-left font-bold text-sm sm:text-base transition-all flex items-center justify-between shadow-xs active:scale-98 ${
                            isAnswer
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-black shadow-xs'
                              : isWrongSelection
                              ? 'bg-rose-50 border-rose-500 text-rose-950'
                              : isSelected
                              ? 'bg-amber-50/80 border-[#E05615] text-[#24140E] shadow-xs font-bold'
                              : 'bg-white hover:bg-[#FFFDF9] border-[#E8DFD5] hover:border-amber-400 text-[#24140E]'
                          }`}
                        >
                          <div className="min-w-0 flex items-center space-x-3.5">
                            {/* Circular Letter Badge */}
                            <div className={`w-9 h-9 rounded-full font-black text-sm flex items-center justify-center shrink-0 shadow-xs ${
                              isAnswer
                                ? 'bg-emerald-600 text-white'
                                : isSelected
                                ? 'bg-[#E05615] text-white'
                                : 'bg-[#FAF7F2] text-[#B45309] border border-[#E0D5C7]'
                            }`}>
                              {letter}
                            </div>
                            <span className="leading-tight">{option}</span>
                          </div>

                          <div className="flex items-center space-x-2 shrink-0">
                            {/* Green checkmark on correct */}
                            {isAnswer && (
                              <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow font-black text-base shrink-0">
                                ✓
                              </div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => speakSpanish(option, { lang: spanishVariant, rate: 0.88 })}
                          aria-label={`Escuchar "${option}" (${spanishVariant})`}
                          title="Escuchar"
                          className="shrink-0 p-2.5 rounded-full bg-white text-[#92400E] border border-[#E0D5C7] hover:bg-amber-50"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Question Modality 2: Fill in the Blank (Panel 9) */}
              {currentQuestion.type === 'fill-blank' && (
                <div className="space-y-4">
                  {/* Sentence Card with Highlighted Blank (Panel 9) */}
                  <div className="p-5 rounded-2xl bg-white border-2 border-[#EADFCF] shadow-xs text-center">
                    <span className="text-xs font-black text-[#7A6B60] uppercase tracking-wider block mb-2">
                      Completa la frase seleccionando o escribiendo:
                    </span>
                    <div className="text-lg sm:text-xl font-black text-[#24140E] flex flex-wrap items-center justify-center gap-2">
                      {(() => {
                        const blankMatch = currentQuestion.prompt.match(/^(.*?)_{2,}(.*)$/s);
                        if (blankMatch) {
                          return (
                            <>
                              {blankMatch[1] && <span>{blankMatch[1]}</span>}
                              <span className="px-4 py-1 rounded-xl bg-[#FFF8EE] border-2 border-amber-400 text-[#B45309] font-mono text-lg min-w-[90px] inline-block shadow-inner">
                                {fillBlankInput || '_____'}
                              </span>
                              {blankMatch[2] && <span>{blankMatch[2]}</span>}
                            </>
                          );
                        }
                        return (
                          <>
                            <span>{currentQuestion.prompt}</span>
                            <span className="px-4 py-1 rounded-xl bg-[#FFF8EE] border-2 border-amber-400 text-[#B45309] font-mono text-lg min-w-[90px] inline-block shadow-inner">
                              {fillBlankInput || '_____'}
                            </span>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Word Bank Chips (Panel 9: [ en ] [ a ] [ de ] [ con ]) */}
                  {!hasSubmitted && (
                    <div className="space-y-2">
                      <span className="text-xs font-black text-[#B45309] uppercase tracking-wider">
                        Banco de Palabras (toca una opción):
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {wordBankOptions.map((word, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setFillBlankInput(word)}
                            className={`px-5 py-2.5 rounded-xl font-black text-sm transition-all shadow-xs active:scale-95 border-2 ${
                              fillBlankInput === word
                                ? 'bg-[#F3B33D] text-[#24140E] border-[#E05615]'
                                : 'bg-white hover:bg-[#F2ECE1] text-[#24140E] border-[#E0D5C7]'
                            }`}
                          >
                            {word}
                          </button>
                        ))}
                      </div>

                      {/* Spanish Accent Bar */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-2">
                        <span className="text-xs text-[#7A6B60] mr-1 font-semibold">Tildes:</span>
                        {['á', 'é', 'í', 'ó', 'ú', 'ñ', '¿', '¡'].map(char => (
                          <button
                            key={char}
                            type="button"
                            onClick={() => insertAccent(char)}
                            className="w-8 h-8 rounded-lg bg-white hover:bg-[#F2ECE1] text-[#24140E] font-bold text-xs border border-[#E0D5C7] transition-all shadow-xs"
                          >
                            {char}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Question Modality 3: Word Ordering */}
              {currentQuestion.type === 'word-order' && (
                <div className="space-y-3">
                  <div className="min-h-[70px] p-4 rounded-2xl bg-white border-2 border-dashed border-[#EADFCF] flex flex-wrap items-center gap-2">
                    {constructedWords.length === 0 ? (
                      <span className="text-xs text-[#7A6B60] italic">
                        Pulsa sobre las palabras para ordenar la frase...
                      </span>
                    ) : (
                      constructedWords.map((word, idx) => (
                        <button
                          key={`c-${idx}`}
                          disabled={hasSubmitted}
                          onClick={() => removeWordFromConstructed(word, idx)}
                          className="px-3.5 py-1.5 rounded-xl bg-[#F3B33D] text-[#24140E] font-black text-sm shadow hover:bg-[#F5BA31] transition-colors"
                        >
                          {word} ✕
                        </button>
                      ))
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {availableWords.map((word, idx) => (
                      <button
                        key={`a-${idx}`}
                        disabled={hasSubmitted}
                        onClick={() => addWordToConstructed(word, idx)}
                        className="px-4 py-2 rounded-xl bg-white hover:bg-[#F2ECE1] text-[#24140E] font-bold text-sm border border-[#E0D5C7] shadow-xs active:scale-95 transition-all"
                      >
                        {word}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Question Modality 4: Interactive Dialogue Choices */}
              {currentQuestion.type === 'dialogue' && (
                <div className="space-y-3">
                  <div className="flex items-center space-x-2">
                    <MessageCircle className="w-4 h-4 text-[#E05615]" />
                    <span className="text-xs font-black uppercase tracking-wider text-[#B45309]">
                      Elige tu respuesta en español:
                    </span>
                  </div>

                  {/* Dialogue Choices list */}
                  <div className="space-y-2.5">
                    {shuffledDialogueChoices.map((choice, idx) => {
                      const letter = String.fromCharCode(65 + idx);
                      const isSelected = selectedOption === choice.text || dialogueChosenChoice?.id === choice.id;
                      const isAnswer = hasSubmitted && choice.isCorrect;
                      const isWrongSelection = hasSubmitted && isSelected && !choice.isCorrect;

                      return (
                        <button
                          key={choice.id || idx}
                          disabled={hasSubmitted}
                          onClick={() => {
                            setDialogueChosenChoice(choice);
                            setSelectedOption(choice.text);
                          }}
                          className={`w-full p-4 rounded-2xl border-2 text-left font-bold text-sm sm:text-base transition-all flex items-center justify-between shadow-xs active:scale-98 ${
                            isAnswer
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-black shadow-xs'
                              : isWrongSelection
                              ? 'bg-rose-50 border-rose-500 text-rose-950'
                              : isSelected
                              ? 'bg-amber-50/80 border-[#E05615] text-[#24140E] shadow-xs font-bold'
                              : 'bg-white hover:bg-[#FFFDF9] border-[#E8DFD5] hover:border-amber-400 text-[#24140E]'
                          }`}
                        >
                          <div className="flex items-center space-x-3.5">
                            <div className={`w-9 h-9 rounded-full font-black text-sm flex items-center justify-center shrink-0 shadow-xs ${
                              isAnswer
                                ? 'bg-emerald-600 text-white'
                                : isSelected
                                ? 'bg-[#E05615] text-white'
                                : 'bg-[#FAF7F2] text-[#B45309] border border-[#E0D5C7]'
                            }`}>
                              {letter}
                            </div>
                            <div>
                              <span className="leading-tight block">{choice.text}</span>
                              {(translationUnlocked || (hasSubmitted && showFullTranslation)) && choice.englishHint && (
                                <span className="text-xs text-[#7A6B60] italic font-normal block mt-0.5">
                                  "{choice.englishHint}"
                                </span>
                              )}
                            </div>
                          </div>

                          {isAnswer && (
                            <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow font-black text-base shrink-0">
                              ✓
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Interactive NPC Reply when submitted */}
                  {hasSubmitted && dialogueChosenChoice?.npcResponse && (
                    <div className="p-3.5 rounded-2xl bg-[#FFF8EE] border border-amber-300 text-xs sm:text-sm animate-fadeIn flex items-start space-x-3 shadow-xs">
                      <div className="w-7 h-7 rounded-full bg-amber-500/15 text-[#B45309] border border-amber-300 flex items-center justify-center shrink-0 text-sm">
                        💬
                      </div>
                      <div>
                        <span className="font-black text-[#B45309] block mb-0.5 text-xs">
                          Respuesta de {currentQuestion.dialogue?.npcName || (isFoodOrCafe ? 'Camarero' : 'Guía')}:
                        </span>
                        <p className="text-[#524136] italic font-medium">
                          "{dialogueChosenChoice.npcResponse}"
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Feedback and Grammar Explanation */}
              {hasSubmitted && (
                <div className={`p-4 rounded-2xl border text-xs sm:text-sm animate-fadeIn ${
                  isCorrect
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-rose-50 border-rose-300 text-rose-950'
                }`}>
                  <p className="font-black text-sm sm:text-base flex items-center space-x-1.5">
                    {isCorrect ? (
                      <>
                        <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>Correct! (¡Correcto!)</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                        <span>Respuesta incorrecta. {lives > 0 ? '¡Inténtalo de nuevo!' : 'Te has quedado sin vidas.'}</span>
                      </>
                    )}
                  </p>
                  <p className="mt-1 text-[#4A3B32] leading-relaxed">
                    {currentQuestion.explanation}
                  </p>

                  {/* Quick Translation Toggle in Feedback */}
                  <div className="mt-3 pt-2.5 border-t border-black/10 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      data-testid="quiz-feedback-translate-btn"
                      onClick={handleToggleFullTranslation}
                      className="inline-flex items-center space-x-1.5 text-xs font-bold text-amber-950 bg-amber-100/90 hover:bg-amber-200 px-3.5 py-1.5 rounded-full border border-amber-300 transition-colors cursor-pointer shadow-xs active:scale-95"
                    >
                      <Languages className="w-3.5 h-3.5 text-[#E05615]" />
                      <span>{showFullTranslation ? 'Ocultar traducción y reglas' : 'Traducir pregunta y ver reglas en inglés'}</span>
                    </button>
                    <span className="text-[11px] font-semibold text-[#7A6B60]">0 🪙 (Gratuito tras responder)</span>
                  </div>
                </div>
              )}

              {/* Full English Translation Card (Panel) */}
              {hasSubmitted && showFullTranslation && (
                <div 
                  data-testid="full-translation-panel"
                  className="p-4 rounded-2xl bg-amber-50/95 border-2 border-amber-300 text-[#24140E] shadow-sm animate-fadeIn space-y-3"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-amber-200/80">
                    <div className="flex items-center space-x-2 text-amber-950 font-black text-xs sm:text-sm">
                      <Languages className="w-4 h-4 text-[#E05615]" />
                      <span>Traducción y Reglas en Inglés (English Translation & Rules):</span>
                    </div>
                    <button
                      type="button"
                      data-testid="hide-translation-btn"
                      onClick={() => setShowFullTranslation(false)}
                      className="text-xs font-bold text-amber-800 hover:text-amber-950 px-2 py-0.5 rounded-lg hover:bg-amber-200/60 transition cursor-pointer"
                    >
                      Ocultar traducción
                    </button>
                  </div>

                  <div>
                    <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wide block mb-0.5">
                      Pregunta en inglés (Question in English):
                    </span>
                    <p className="text-sm sm:text-base font-bold text-[#24140E] leading-relaxed">
                      "{questionEnglishText}"
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-amber-100/70 border border-amber-300">
                    <span className="text-[11px] font-bold text-amber-900 uppercase tracking-wide flex items-center space-x-1 mb-1">
                      <Sparkles className="w-3.5 h-3.5 text-[#E05615] fill-amber-400" />
                      <span>Regla Gramatical Oficial (Grammar Rule):</span>
                    </span>
                    <p className="text-xs sm:text-sm font-semibold text-[#24140E] leading-relaxed">
                      {getEnglishGrammarExplanation(currentQuestion)}
                    </p>
                  </div>

                  <div className="pt-1 text-[11px] text-[#7A6B60] font-medium flex items-center justify-between border-t border-amber-200/60">
                    <span>💡 Explicación completa con reglas para principiantes.</span>
                    <span className="text-emerald-700 font-bold">✓ Costo: 0 monedas</span>
                  </div>
                </div>
              )}

              {/* Action Buttons: Check / Continue (Panels 8 & 9) */}
              <div ref={lessonActions} className="lesson-actions pt-2 flex items-center justify-end space-x-3">
                {!hasSubmitted ? (
                  <button
                    onClick={handleCheckAnswer}
                    disabled={
                      (currentQuestion.type === 'multiple-choice' && !selectedOption) ||
                      (currentQuestion.type === 'fill-blank' && !fillBlankInput.trim()) ||
                      (currentQuestion.type === 'word-order' && constructedWords.length === 0) ||
                      (currentQuestion.type === 'dialogue' && !dialogueChosenChoice && !selectedOption)
                    }
                    className="w-full sm:w-auto px-8 py-3.5 rounded-full bg-gradient-to-r from-[#E05615] via-[#EA580C] to-[#F3B33D] hover:from-[#C2410C] hover:to-[#E05615] disabled:opacity-40 text-white font-black text-base shadow-md active:scale-95 transition-all"
                  >
                    Comprobar (Check)
                  </button>
                ) : isCorrect ? (
                  <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full sm:w-auto">
                    <button
                      type="button"
                      data-testid="quiz-action-tutor-btn"
                      onClick={() => setIsChatbotOpen(prev => !prev)}
                      className="w-full sm:w-auto px-5 py-3.5 rounded-full bg-gradient-to-r from-amber-500 via-amber-600 to-[#E05615] hover:from-amber-400 hover:to-[#C2410C] text-white font-black text-sm shadow-md active:scale-95 transition-all flex items-center justify-center space-x-2 cursor-pointer animate-pulse"
                      title="Preguntar a Camino (Tutor IA) sobre esta respuesta y repasar gramática"
                    >
                      <Bot className="w-5 h-5 text-white" />
                      <span>Preguntar al Tutor</span>
                    </button>
                    <button
                      onClick={handleNextQuestion}
                      className="w-full sm:w-auto px-8 py-3.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-black text-base shadow-md active:scale-95 transition-all flex items-center justify-center space-x-2"
                    >
                      <span>Next</span>
                      <ArrowRight className="w-5 h-5" />
                    </button>
                  </div>
                ) : lives > 0 ? (
                  <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full sm:w-auto">
                    <button
                      type="button"
                      data-testid="quiz-action-tutor-btn"
                      onClick={() => setIsChatbotOpen(prev => !prev)}
                      className="w-full sm:w-auto px-5 py-3.5 rounded-full bg-gradient-to-r from-amber-500 via-amber-600 to-[#E05615] hover:from-amber-400 hover:to-[#C2410C] text-white font-black text-sm shadow-md active:scale-95 transition-all flex items-center justify-center space-x-2 cursor-pointer animate-pulse"
                      title="Preguntar a Camino (Tutor IA) por qué la respuesta fue incorrecta"
                    >
                      <Bot className="w-5 h-5 text-white" />
                      <span>Preguntar al Tutor</span>
                    </button>
                    <button
                      onClick={() => {
                        setHasSubmitted(false);
                        setIsCorrect(false);
                        setIsChatbotOpen(false);
                        setShowFullTranslation(false);
                        setActiveQuizState({
                          isActive: true,
                          isAnswered: false,
                          cityId,
                          levelId: level.id,
                          levelTitle: level.title,
                          syllabusTopic: level.syllabusTopic
                        });
                      }}
                      className="w-full sm:w-auto px-8 py-3.5 rounded-full bg-[#F3B33D] hover:bg-[#F5BA31] text-[#24140E] font-black text-base shadow-md active:scale-95 transition-all flex items-center justify-center space-x-2"
                    >
                      <RotateCcw className="w-5 h-5" />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full sm:w-auto">
                    {/* Wait 15m Timer Pill */}
                    <div className="px-3.5 py-2 rounded-2xl bg-sky-50 border border-sky-300 text-sky-900 text-xs font-bold flex items-center space-x-1.5 shadow-xs">
                      <Clock className="w-4 h-4 text-sky-600 animate-pulse" />
                      <span>1 Vida gratis en:</span>
                      <span className="font-mono font-black text-rose-600">{formatLifeTimer(secondsUntilNextLife)}</span>
                    </div>

                    {/* Spend 500 Coins for 1 Life */}
                    {progress.stats.coins >= 500 ? (
                      <button
                        onClick={() => {
                          const res = refillLivesWithCoins();
                          if (res.success) {
                            setHasSubmitted(false);
                            setIsCorrect(false);
                            setIsChatbotOpen(false);
                            setShowFullTranslation(false);
                            setActiveQuizState({
                              isActive: true,
                              isAnswered: false,
                              cityId,
                              levelId: level.id,
                              levelTitle: level.title,
                              syllabusTopic: level.syllabusTopic
                            });
                          }
                        }}
                        className="px-5 py-3 rounded-full bg-gradient-to-r from-[#E05615] via-[#EA580C] to-[#F3B33D] hover:from-[#C2410C] text-white font-black text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center space-x-1.5 cursor-pointer"
                        title="Gastar 500 monedas para obtener 1 vida"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>Comprar 1 Vida (500 🪙)</span>
                      </button>
                    ) : (
                      <div className="px-4 py-2.5 rounded-full bg-stone-100 border border-stone-300 text-stone-500 font-bold text-xs" title="Monedas insuficientes">
                        <span>Faltan {500 - progress.stats.coins} 🪙 para 1 vida</span>
                      </div>
                    )}

                    {/* Return to Map Button */}
                    <button
                      onClick={onClose}
                      className="px-4 py-2.5 rounded-full bg-white hover:bg-[#F2ECE1] border border-[#E0D5C7] text-[#524136] font-bold text-xs transition-colors cursor-pointer"
                    >
                      Exit to Map
                    </button>
                  </div>
                )}
              </div>

            </div>

          </div>

        </div>
      )}

      {/* ========================================================
          PISTA DE VOCABULARIO MODAL (PAID VOCABULARY HINT - 500 COINS)
          ======================================================== */}
      {showVocabHintModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="relative w-full max-w-md bg-[#FFFBEB] border-4 border-amber-400 rounded-3xl shadow-2xl p-6 sm:p-7 text-center space-y-4 text-slate-900 animate-slideUp">
            
            {/* Close */}
            <button
              onClick={() => {
                setShowVocabHintModal(false);
                setVocabHintError(null);
              }}
              className="absolute top-4 right-4 p-1.5 rounded-full bg-amber-200/60 hover:bg-amber-300 text-amber-900 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Lightbulb Icon */}
            <div className="w-16 h-16 rounded-full bg-amber-400/30 border-2 border-amber-400 mx-auto flex items-center justify-center text-3xl shadow-inner">
              💡
            </div>

            <div>
              <h3 className="text-xl sm:text-2xl font-black text-slate-950 font-serif">
                Pista de vocabulario
              </h3>
              <p className="text-xs text-slate-700 mt-1 font-medium">
                Descubre el significado de palabras clave esenciales en inglés para resolver la pregunta tú mismo.
              </p>
            </div>

            {/* Coin balance & Cost preview */}
            <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-amber-100/80 border border-amber-300 text-xs font-bold text-slate-800">
              <span>Tu saldo actual:</span>
              <span className="flex items-center space-x-1 font-mono font-black text-[#B45309]">
                <Coins className="w-4 h-4 text-[#E05615] fill-amber-400" />
                <span>{progress.stats.coins.toLocaleString()} 🪙</span>
              </span>
            </div>

            {/* Hint Actions */}
            {currentVocabHints.length === 0 ? (
              <div className="space-y-3 text-left">
                <div className="p-4 rounded-2xl bg-white border-2 border-amber-300/80 shadow-xs space-y-2 text-center">
                  <span className="text-[11px] font-black text-[#B45309] uppercase tracking-wider block">
                    Palabras clave (Keywords):
                  </span>
                  <p className="text-sm font-bold text-[#24140E] py-2">
                    No keyword provided by teacher.
                  </p>
                  <p className="text-[11px] text-emerald-700 font-bold">
                    No coins will be deducted for this question (0 🪙).
                  </p>
                </div>
              </div>
            ) : !vocabHintUnlocked ? (
              <div className="space-y-3 pt-1">
                <button
                  disabled={isPurchasingHint}
                  onClick={handlePurchaseVocabHint}
                  className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-500 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 disabled:opacity-50 text-slate-950 font-black text-base shadow-lg border-2 border-amber-500 flex items-center justify-center space-x-2 transition-transform hover:scale-102 active:scale-98 cursor-pointer"
                >
                  <Coins className="w-5 h-5 text-amber-950 fill-amber-400" />
                  <span>Desbloquear Pista (500 🪙)</span>
                </button>

                {vocabHintError && (
                  <div className="p-3 rounded-xl bg-rose-100 border border-rose-300 text-rose-800 text-xs font-bold animate-fadeIn">
                    ⚠️ {vocabHintError}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 text-left">
                {/* Active unlocked banner */}
                <div className="p-3 rounded-2xl bg-emerald-100/90 border border-emerald-400 text-emerald-950 text-xs font-bold flex items-center justify-between">
                  <span className="flex items-center space-x-1.5">
                    <span>✓</span>
                    <span>¡Pista de vocabulario activa!</span>
                  </span>
                  <span className="text-[11px] font-mono text-emerald-900 bg-emerald-200/60 px-2 py-0.5 rounded-lg">
                    Saldo: {progress.stats.coins.toLocaleString()} 🪙
                  </span>
                </div>

                {/* Keywords list: ONLY keywords, NEVER complete sentence or answer */}
                <div className="p-4 rounded-2xl bg-white border-2 border-amber-300/80 shadow-xs space-y-2">
                  <span className="text-[11px] font-black text-[#B45309] uppercase tracking-wider block">
                    Palabras clave (Keywords):
                  </span>
                  <ul className="divide-y divide-amber-100 text-sm">
                    {currentVocabHints.map((hint, idx) => {
                      const cleanTranslation = formatVocabHintTranslation(currentQuestion, hint);
                      return (
                        <li key={idx} className="py-2 flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-950 font-mono text-base">{hint.word}</span>
                          {cleanTranslation && (
                            <span className="text-slate-600 font-medium italic text-sm">= {cleanTranslation}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <p className="text-[11px] text-slate-500 text-center italic">
                  Las pistas revelan términos clave sin mostrar la respuesta correcta. ¡A resolverla!
                </p>
              </div>
            )}

            <div className="pt-2">
              <button
                onClick={() => {
                  setShowVocabHintModal(false);
                  setVocabHintError(null);
                }}
                className="text-xs font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
              >
                Close & Back to Question
              </button>
            </div>

          </div>
        </div>
      )}

      <SpanishPronunciationModal
        isOpen={showPronunciationModal}
        onClose={() => setShowPronunciationModal(false)}
        promptText={activeQuestionPrompt}
        choices={
          shuffledOptions.length > 0
            ? shuffledOptions
            : currentQuestion.dialogue?.choices?.map((c) => c.text) || currentQuestion.options || []
        }
        initialVariant={spanishVariant}
      />

    </div>
  );
};
