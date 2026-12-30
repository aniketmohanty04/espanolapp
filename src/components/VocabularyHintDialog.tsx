import { useId } from 'react';
import { ArrowLeft, Coins, Lightbulb, X } from 'lucide-react';
import { REWARD_CONFIG } from '../context/GameContext';
import { useDialogFocus } from '../hooks/useDialogFocus';
import type { Question, VocabularyHint } from '../types';
import { formatVocabHintTranslation } from '../utils/vocabHintHelper';
import './lessonDialogs.css';

interface VocabularyHintDialogProps {
  question: Question;
  hints: VocabularyHint[];
  coins: number;
  unlocked: boolean;
  purchasing: boolean;
  error: string | null;
  onPurchase: () => void;
  onClose: () => void;
}

export function VocabularyHintDialog({
  question, hints, coins, unlocked, purchasing, error, onPurchase, onClose
}: VocabularyHintDialogProps) {
  const title = useId();
  const panel = useDialogFocus(true);
  const cost = REWARD_CONFIG.VOCAB_HINT_COST_COINS;
  const needsUnlock = hints.length > 0 && !unlocked;
  const shortfall = cost - coins;

  return (
    <div className="lesson-overlay">
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={title} className="lesson-dialog" lang="es">
        <header>
          <span className="vocab-symbol"><Lightbulb size={22} /></span>
          <h3 id={title}>Pista de vocabulario</h3>
          <button type="button" data-dismiss aria-label="Cerrar pista" onClick={onClose}><X size={19} /></button>
        </header>

        {hints.length === 0 ? (
          <p lang="en">No keyword provided by teacher. No coins deducted.</p>
        ) : needsUnlock ? (
          <>
            <p>Consulta el significado en inglés de las palabras clave de esta pregunta.</p>
            <div className="vocab-balance">
              Tu saldo <span><Coins size={17} /> {coins.toLocaleString()} monedas</span>
            </div>
            {shortfall > 0 ? (
              <p>La pista cuesta {cost} monedas. Te {shortfall === 1 ? 'falta 1 moneda' : `faltan ${shortfall} monedas`}.</p>
            ) : error && <p role="alert">{error}</p>}
          </>
        ) : (
          <table aria-labelledby={title}>
            <thead><tr><th scope="col">Español</th><th scope="col">Inglés</th></tr></thead>
            <tbody>
              {hints.map((hint, index) => (
                <tr key={index}>
                  <th scope="row">{hint.word}</th>
                  <td lang="en">{formatVocabHintTranslation(question, hint)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {needsUnlock && shortfall <= 0 ? (
          <button className="vocab-buy" type="button" disabled={purchasing} onClick={() => {
            // Keep keyboard focus inside the dialog when the purchase button disappears.
            panel.current?.querySelector<HTMLButtonElement>('[data-dismiss]')?.focus({ preventScroll: true });
            onPurchase();
          }}>
            Desbloquear por {cost} monedas
          </button>
        ) : (
          <button className="vocab-back" type="button" onClick={onClose}>
            <ArrowLeft size={17} /> Volver a la pregunta
          </button>
        )}
      </div>
    </div>
  );
}
