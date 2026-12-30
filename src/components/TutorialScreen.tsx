import React, { useState, useCallback, useEffect } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Coins,
  Compass,
  Crown,
  Languages,
  Lightbulb,
  MapPin,
  Star,
  Trophy,
  X,
} from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import './tutorial.css';

interface TutorialScreenProps {
  onComplete: () => void;
  onSkip: () => void;
}

interface TutorialStep {
  title: string;
  message: string;
  visual: React.ReactNode;
}

const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'Welcome to Aventura Española',
    message:
      'I am Sofía, your course guide across 15 Spanish cities. Each stop combines short A1 lessons, audio pronunciation, and real-world travel situations so you build confidence step by step.',
    visual: (
      <div className="tour-row">
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="accent">
            <Compass size={18} strokeWidth={1.6} />
          </div>
          <strong>5 modules</strong>
          <span>A1 syllabus</span>
        </div>
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="sea">
            <MapPin size={18} strokeWidth={1.6} />
          </div>
          <strong>15 cities</strong>
          <span>Spain route</span>
        </div>
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="teal">
            <Award size={18} strokeWidth={1.6} />
          </div>
          <strong>Finale</strong>
          <span>Boss badges</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Earn coins for hints',
    message:
      'Answer questions correctly to collect coins along your trip. Save them to unlock vocabulary keyword hints whenever a question includes teacher-assigned clues.',
    visual: (
      <div className="tour-row">
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="gold">
            <Coins size={18} strokeWidth={1.6} />
          </div>
          <strong>+100 coins</strong>
          <span>Lesson reward</span>
        </div>
        <ArrowRight size={16} strokeWidth={1.6} className="tour-arrow" aria-hidden="true" />
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="sea">
            <Lightbulb size={18} strokeWidth={1.6} />
          </div>
          <strong>Key hints</strong>
          <span>Help when stuck</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Track mastery with stars',
    message:
      'Every lesson awards 1 to 3 stars based on your accuracy. Score 80% to pass, 90% for 2 stars, and 100% for all 3 stars. Replay any mission anytime to improve.',
    visual: (
      <div className="tour-row">
        {[
          { label: '1 star', pct: '80%' },
          { label: '2 stars', pct: '90%' },
          { label: '3 stars', pct: '100%' },
        ].map(({ label, pct }) => (
          <div key={label} className="tour-tile">
            <div className="tour-tile-icon" data-tone="gold">
              <Star size={18} strokeWidth={1.6} />
            </div>
            <strong>{pct}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    title: 'Unlock cities across Spain',
    message:
      'Begin in Madrid and complete every lesson in a city to challenge its boss mission. Defeating the boss opens the next city and moves you through all five modules.',
    visual: (
      <div className="tour-row">
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="accent">
            <MapPin size={18} strokeWidth={1.6} />
          </div>
          <strong>Madrid</strong>
          <span>Start here</span>
        </div>
        <ArrowRight size={16} strokeWidth={1.6} className="tour-arrow" aria-hidden="true" />
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="sea">
            <MapPin size={18} strokeWidth={1.6} />
          </div>
          <strong>Toledo</strong>
          <span>Next stop</span>
        </div>
        <ArrowRight size={16} strokeWidth={1.6} className="tour-arrow" aria-hidden="true" />
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="teal">
            <MapPin size={18} strokeWidth={1.6} />
          </div>
          <strong>Salamanca</strong>
          <span>Module finale</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Practice in multiple formats',
    message:
      'Questions rotate between multiple choice, fill in the blank, and word order so you practice reading, recall, and sentence structure together with spoken audio.',
    visual: (
      <div className="tour-stack">
        <div className="tour-list-row">
          <BookOpen size={16} strokeWidth={1.6} aria-hidden="true" />
          <strong>Multiple choice</strong>
          <span>Recognize the right phrase</span>
        </div>
        <div className="tour-list-row">
          <Languages size={16} strokeWidth={1.6} aria-hidden="true" />
          <strong>Fill in the blank</strong>
          <span>Recall verbs and nouns</span>
        </div>
        <div className="tour-list-row">
          <Compass size={16} strokeWidth={1.6} aria-hidden="true" />
          <strong>Word order</strong>
          <span>Build natural sentences</span>
        </div>
      </div>
    ),
  },
  {
    title: 'Ready to begin in Madrid',
    message:
      'This guide only appears once after you register. You can replay it anytime from Settings, check assignments in the top menu, and ask Camino AI whenever you want grammar help.',
    visual: (
      <div className="tour-row">
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="sea">
            <BookOpen size={18} strokeWidth={1.6} />
          </div>
          <strong>Practice</strong>
          <span>Daily lessons</span>
        </div>
        <ArrowRight size={16} strokeWidth={1.6} className="tour-arrow" aria-hidden="true" />
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="gold">
            <Crown size={18} strokeWidth={1.6} />
          </div>
          <strong>City boss</strong>
          <span>80% to pass</span>
        </div>
        <ArrowRight size={16} strokeWidth={1.6} className="tour-arrow" aria-hidden="true" />
        <div className="tour-tile">
          <div className="tour-tile-icon" data-tone="teal">
            <Trophy size={18} strokeWidth={1.6} />
          </div>
          <strong>Progress</strong>
          <span>Saved to cloud</span>
        </div>
      </div>
    ),
  },
];

export const TutorialScreen: React.FC<TutorialScreenProps> = ({ onComplete, onSkip }) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const dialogRef = useDialogFocus(true);

  const isFirstStep = currentStep === 0;
  const isLastStep = currentStep === TUTORIAL_STEPS.length - 1;
  const step = TUTORIAL_STEPS[currentStep];
  const progressScale = (currentStep + 1) / TUTORIAL_STEPS.length;

  const goToStep = useCallback(
    (next: number) => {
      if (next === currentStep || next < 0 || next >= TUTORIAL_STEPS.length) return;
      setDirection(next > currentStep ? 'next' : 'prev');
      setCurrentStep(next);
    },
    [currentStep]
  );

  const handleNext = useCallback(() => {
    if (isLastStep) {
      onComplete();
      return;
    }
    goToStep(currentStep + 1);
  }, [currentStep, isLastStep, onComplete, goToStep]);

  const handlePrev = useCallback(() => {
    if (isFirstStep) return;
    goToStep(currentStep - 1);
  }, [currentStep, isFirstStep, goToStep]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') handleNext();
      if (e.key === 'ArrowLeft') handlePrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev]);

  return (
    <div className="tour-overlay">
      <div className="tour-backdrop" onClick={onSkip} aria-hidden="true" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-step-title"
        className="tour-sheet"
      >
        <div className="tour-track" aria-hidden="true">
          <div style={{ transform: `scaleX(${progressScale})` }} />
        </div>

        <div className="tour-layout">
          <aside className="tour-portrait">
            <img src="/game-art/sofia.webp" width="768" height="768" alt="Sofía, your Spanish course guide" />
            <div className="tour-portrait-scrim">
              <div className="tour-guide-name">
                <span>Sofía</span>
                <span className="tour-guide-dot" aria-hidden="true" />
              </div>
              <p className="tour-guide-role">Your guide across Spain</p>
            </div>
          </aside>

          <div>
            <div className="tour-portrait-mobile">
              <img src="/game-art/sofia.webp" width="60" height="60" alt="Sofía, your Spanish course guide" />
              <div className="min-w-0">
                <div className="tour-guide-name">
                  <span>Sofía</span>
                  <span className="tour-guide-dot" aria-hidden="true" />
                </div>
                <p className="tour-guide-role">Your guide across Spain</p>
              </div>
            </div>

            <div className="tour-body">
              <div className="tour-top">
                <span className="tour-counter">
                  Step {currentStep + 1} of {TUTORIAL_STEPS.length}
                </span>
                <button
                  type="button"
                  data-dismiss
                  onClick={onSkip}
                  className="tour-skip"
                >
                  <X size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>Skip guide</span>
                </button>
              </div>

              <div key={currentStep} data-dir={direction} className="tour-stage">
                <h2 id="guide-step-title" className="tour-heading">
                  {step.title}
                </h2>
                <p className="tour-speech">{step.message}</p>
                <div className="tour-visual">{step.visual}</div>
              </div>

              <div className="tour-footer">
                <div className="tour-dots" role="group" aria-label="Guide steps">
                  {TUTORIAL_STEPS.map((item, idx) => (
                    <button
                      key={item.title}
                      type="button"
                      className="tour-dot"
                      data-state={idx < currentStep ? 'done' : 'idle'}
                      aria-current={idx === currentStep ? 'step' : undefined}
                      aria-label={`Go to step ${idx + 1}: ${item.title}`}
                      onClick={() => goToStep(idx)}
                    />
                  ))}
                </div>

                <div className="tour-actions">
                  <button
                    type="button"
                    onClick={handlePrev}
                    disabled={isFirstStep}
                    className={`tour-btn-secondary ${isFirstStep ? 'invisible pointer-events-none' : ''}`}
                  >
                    <ChevronLeft size={16} strokeWidth={1.7} aria-hidden="true" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleNext}
                    className="tour-btn-primary"
                  >
                    <span>{isLastStep ? 'Start learning' : 'Next'}</span>
                    <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TutorialScreen;
