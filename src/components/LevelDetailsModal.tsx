import { useDialogFocus } from '../hooks/useDialogFocus';
import { lessonCheckpoint } from '../utils/lessonCheckpoint';
import React from 'react';
import { Level, DifficultyTier } from '../types';
import { useGame } from '../context/GameContext';
import { X, Star, Coins, Play, Heart, ChartNoAxesColumn, ListChecks, RotateCcw } from 'lucide-react';
import './lessonDialogs.css';

const difficulty: Record<DifficultyTier, string> = {
  easy: 'Fácil',
  medium: 'Fácil a medio',
  tough: 'Medio',
  hard: 'Medio a difícil',
  hot: 'Difícil'
};

interface LevelDetailsModalProps {
  level: Level;
  cityName: string;
  onClose: () => void;
  onStartLevel: () => void;
}

export const LevelDetailsModal: React.FC<LevelDetailsModalProps> = ({
  level,
  cityName,
  onClose,
  onStartLevel
}) => {
  const panel = useDialogFocus(true);
  const { progress } = useGame();
  const record = progress.completedLevels[level.id];
  const hasLives = (progress.stats.lives ?? 3) > 0;
  const count = level.questions.length;
  const checkpoint = lessonCheckpoint(level, progress);

  return (
    <div className="lesson-overlay">
      <div ref={panel} role="dialog" aria-label="Mission details" aria-modal="true" className="lesson-dialog level-preview">
        <header>
          <span>{cityName} · Nivel {level.levelNumber}</span>
          {record && (
            <span className="level-stars" role="img" aria-label={record.stars + ' de 3 estrellas'}>
              {[1, 2, 3].map(star => (
                <Star key={star} size={16} fill={record.stars >= star ? 'currentColor' : 'none'} />
              ))}
            </span>
          )}
          <button type="button" data-dismiss aria-label="Close mission details" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        <h2>{level.title}</h2>
        <p>{level.subtitle || level.syllabusTopic}</p>
        <div className="level-info">
          <span><ChartNoAxesColumn size={17} /> {difficulty[level.tier]}</span>
          <span><ListChecks size={17} /> {checkpoint ? `${checkpoint.answered} de ${count}` : count} {count === 1 ? 'ejercicio' : 'ejercicios'}</span>
        </div>
        <div className="level-rewards">
          <span>Recompensas</span>
          <span><Coins size={17} /> +{level.coinReward} monedas</span>
          <span>+{level.xpReward} XP</span>
        </div>

        <button type="button" className="level-start" onClick={() => {
          onClose();
          onStartLevel();
        }}>
          {!hasLives ? <><Heart size={18} /> Recargar vidas (0/3)</>
            : checkpoint ? <><Play size={17} fill="currentColor" /> Continuar nivel</>
            : record ? <><RotateCcw size={17} /> Repasar Nivel</>
            : <><Play size={17} fill="currentColor" /> Comenzar Nivel</>}
        </button>
      </div>
    </div>
  );
};
