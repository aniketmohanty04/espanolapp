import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, RotateCcw, Volume2 } from 'lucide-react';
import { speakSpanish, stopSpanishSpeech } from '../services/spanishSpeechService';

const labels = {
  idle: 'Escuchar',
  loading: 'Cargando...',
  playing: 'Reproduciendo...',
  retrying: 'Reintentando...',
  failed: 'Reintentar'
};

type Props = { text: string; englishText?: string; compact?: boolean };

export function CaminoListenButton({ text, englishText, compact }: Props) {
  const [state, setState] = useState<keyof typeof labels>('idle');
  const ownsPlayer = useRef(false);
  const loading = state === 'loading' || state === 'retrying';
  const active = loading || state === 'playing';
  const Icon = loading ? LoaderCircle : state === 'failed' ? RotateCcw : Volume2;

  useEffect(() => () => {
    if (ownsPlayer.current) stopSpanishSpeech();
  }, []);

  function toggle() {
    if (ownsPlayer.current) {
      stopSpanishSpeech();
      return;
    }
    const reset = (next: 'idle' | 'failed') => {
      ownsPlayer.current = false;
      setState(next);
    };
    ownsPlayer.current = true;
    setState('loading');
    const started = speakSpanish(text, {
      readFullReply: true, englishText,
      onStart: () => setState('playing'),
      onRetry: () => setState('retrying'),
      onEnd: () => reset('idle'),
      onCancel: () => reset('idle'),
      onError: () => reset('failed')
    });
    if (!started) reset('failed');
  }

  const title = active ? 'Detener pronunciación' : state === 'failed' ? 'Reintentar pronunciación'
    : compact ? 'Escuchar pronunciación en español' : 'Escuchar en español (Listen in Spanish)';
  return (
    <button type="button" onClick={toggle} title={title} aria-busy={loading}
      aria-label={compact ? title : undefined} aria-live="polite"
      className={compact
        ? 'p-1.5 rounded-lg bg-white hover:bg-amber-100 text-[#C2410C] shadow-xs transition hover:scale-110 cursor-pointer'
        : `inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all shadow-2xs cursor-pointer ${
          active ? 'bg-[#E05615] text-white ring-2 ring-orange-300 scale-105 shadow-md'
            : 'bg-white hover:bg-orange-50 active:scale-95 border border-orange-200 text-[#C9470C] hover:scale-105'
        }`}>
      <Icon className={`w-3.5 h-3.5 ${loading ? 'motion-safe:animate-spin' : active ? 'motion-safe:animate-pulse' : ''}`} />
      {!compact && <span>{labels[state]}</span>}
    </button>
  );
}
