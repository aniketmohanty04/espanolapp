import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Trophy, Info, Lock, Play, Star } from 'lucide-react';
import { useGame } from '../context/GameContext';
import type { City } from '../types';
import { LevelDetailsModal } from './LevelDetailsModal';
import { lessonCheckpoint } from '../utils/lessonCheckpoint';
import { ExamPractice } from './ExamPractice';
import { playableBoss, playableLevel } from '../data/spanishPractice/bank';
import { bossKey, bossAnswers } from '../data/spanishPractice/bossProgress';
import { ALL_CITIES } from '../data/citiesData';
import { canPlayLevel, lessonsComplete } from '../utils/courseProgress';

interface CityScreenProps {
  city: City;
  onBackToMap: () => void;
  onOpenLevel: (levelId: string) => void;
  onOpenBoss: () => void;
}

const postcards: Record<string, string> = {
  madrid: 'postcard-madrid',
  sevilla: 'postcard-sevilla',
  barcelona: 'postcard-barcelona',
};

export const CityScreen: React.FC<CityScreenProps> = ({
  city, onBackToMap, onOpenLevel, onOpenBoss
}) => {
  const { progress, currentUserEmail } = useGame();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = city.levels.find(level => level.id === previewId);
  const completed = city.levels.filter(level => progress.completedLevels[level.id]).length;
  const next = city.levels.find(level => !progress.completedLevels[level.id]);
  const nextCheckpoint = next && lessonCheckpoint(playableLevel(next), progress);
  const boss = city.bossMission && playableBoss(city.bossMission);
  const bossRecord = progress.completedBosses[city.id];
  const bossReady = lessonsComplete(city, progress) || bossRecord?.passed;
  const saved = bossReady && boss
    ? bossAnswers(progress, boss, bossKey(currentUserEmail || progress.profile?.email || '', boss)).length : 0;
  const bossAction = saved ? 'Resume' : bossRecord?.passed ? 'Retry' : 'Start';

  if (!progress.unlockedCityIds.includes(city.id)) {
    return (
      <div className="city-locked">
        <Lock aria-hidden size={28} />
        <h1>{city.name} aún no está desbloqueada</h1>
        <p>Para explorar {city.name}, completa las misiones y derrota al jefe de la ciudad anterior.</p>
        <button className="aventura-primary" onClick={onBackToMap}>Back to Spain Map</button>
      </div>
    );
  }

  return (
    <div className="city-study">
      <button className="city-back" onClick={onBackToMap}>
        <ArrowLeft size={17} aria-hidden /> Back to Spain Map
      </button>
      <header className="city-postcard">
        <div className="city-art">
          {postcards[city.id] ? (
            <img
              src={`/game-art/${postcards[city.id]}-800.webp`}
              srcSet={`/game-art/${postcards[city.id]}-512.webp 512w, /game-art/${postcards[city.id]}-800.webp 800w`}
              sizes="(max-width: 800px) 152px, 340px"
              width={800} height={642} decoding="async" alt=""
            />
          ) : (
            <img src="/game-art/spain-sunset.webp" width={1024} height={576} decoding="async" alt="" />
          )}
        </div>
        <div className="city-caption">
          <p className="course-label">Module {city.moduleIndex} · City {city.number} of {ALL_CITIES.length}</p>
          <h1>{city.name}</h1>
          <p className="city-story">{city.description}</p>
          <div className="city-tally">
            <span>{completed} of {city.levels.length} lessons complete</span>
            {bossRecord?.passed && <span>Boss passed</span>}
          </div>
          <progress aria-label="City lessons completed" value={completed} max={city.levels.length || 1} />
          {boss && bossReady && !next && (
            <button className="city-resume" onClick={onOpenBoss}>
              {bossAction} boss mission <Trophy size={16} aria-hidden />
            </button>
          )}
          {next && (completed > 0 || nextCheckpoint) && (
            <button className="city-resume" onClick={() => onOpenLevel(next.id)}>
              Continue with lesson {next.levelNumber} <ArrowRight size={16} aria-hidden />
            </button>
          )}
        </div>
      </header>

      <section className="city-route" aria-labelledby="city-path-title">
        <div className="city-path-title">
          <h2 id="city-path-title">Learning path</h2>
        </div>
        <ol>
          {city.levels.map(level => {
            const record = progress.completedLevels[level.id];
            const unlocked = canPlayLevel(city, level.id, progress);
            const current = next === level;
            const lesson = playableLevel(level);
            const total = lesson.questions.length;
            const checkpoint = lessonCheckpoint(lesson, progress);
            return (
              <li key={level.id} className={record ? 'passed' : current ? 'current' : ''}
                aria-current={current ? 'step' : undefined}>
                <span className="path-node" aria-hidden>{level.levelNumber}</span>
                <div className="path-stop">
                  <div className="path-details">
                    <h3>{unlocked ? (
                      <button onClick={() => setPreviewId(level.id)} aria-label={'Lesson details for ' + level.title}>
                        {level.title} <Info aria-hidden size={14} />
                      </button>
                    ) : level.title}</h3>
                    <div className="path-meta">
                      <span>{checkpoint ? `${checkpoint.answered} of ${total} answered` : `${total} ${total === 1 ? 'question' : 'questions'}`}</span>
                      {record && (
                        <span className="path-score" aria-label={record.stars + ' out of 3 stars'}>
                          {[1, 2, 3].map(star => <Star key={star} size={13} aria-hidden
                            fill={record.stars >= star ? 'currentColor' : 'none'} />)}
                        </span>
                      )}
                    </div>
                  </div>
                  {unlocked ? (
                    <button className="path-open" onClick={() => onOpenLevel(level.id)}
                      aria-label={(checkpoint ? 'Resume' : record ? 'Review' : 'Start') + ' lesson ' + level.levelNumber}>
                      {checkpoint ? <>Resume <ChevronRight aria-hidden size={16} /></>
                        : record ? <>Review <ChevronRight aria-hidden size={16} /></>
                        : <>Start <Play aria-hidden size={13} fill="currentColor" /></>}
                    </button>
                  ) : <Lock aria-label="Locked" className="path-lock" size={17} />}
                </div>
              </li>
            );
          })}
          {boss && (
            <li className="final-stop">
              <span className="path-node" aria-hidden>{bossRecord?.passed ? <Check size={18} /> : <Trophy size={17} />}</span>
              <div className="boss-card">
                <div className="path-details">
                  <p className="course-label"><Trophy size={15} aria-hidden /> Boss mission</p>
                  <h3>{boss.title}</h3>
                  <p>{boss.questions.length} questions · {bossRecord?.passed ? 'Passed with ' + bossRecord.scorePercent + '%' : '80% to pass'}</p>
                  {saved > 0 && <p>{saved} of {boss.questions.length} answered</p>}
                </div>
                {bossReady ? (
                  <button className="path-open" onClick={onOpenBoss} aria-label={bossAction + ' boss mission in ' + city.name}>
                    {bossAction} <ChevronRight aria-hidden size={16} />
                  </button>
                ) : <span className="boss-lock"><Lock size={14} aria-hidden /> Complete all lessons to unlock</span>}
              </div>
            </li>
          )}
        </ol>
      </section>

      <ExamPractice cityId={city.id} />
      {preview && (
        <LevelDetailsModal
          level={playableLevel(preview)}
          cityName={city.name}
          onClose={() => setPreviewId(null)}
          onStartLevel={() => {
            setPreviewId(null);
            onOpenLevel(preview.id);
          }}
        />
      )}
    </div>
  );
};
