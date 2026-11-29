import React, { useState, useEffect } from 'react';
import { Volume2, X, Sparkles, Gauge } from 'lucide-react';
import { speakSpanish, stopSpanishSpeech } from '../services/spanishSpeechService';

interface SpanishPronunciationModalProps {
  isOpen: boolean;
  onClose: () => void;
  promptText: string;
  choices?: string[];
  initialVariant?: 'es-ES' | 'es-MX';
}

export const SpanishPronunciationModal: React.FC<SpanishPronunciationModalProps> = ({
  isOpen,
  onClose,
  promptText,
  choices = [],
  initialVariant = 'es-ES'
}) => {
  const [selectedText, setSelectedText] = useState<string>(promptText);
  const [customText, setCustomText] = useState<string>('');
  const [variant, setVariant] = useState<'es-ES' | 'es-MX'>(initialVariant);
  const [slowMode, setSlowMode] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedText(promptText);
      setCustomText('');
      setVariant(initialVariant);
    } else {
      stopSpanishSpeech();
      setIsSpeaking(false);
    }
    return () => {
      stopSpanishSpeech();
    };
  }, [isOpen, promptText, initialVariant]);

  if (!isOpen) return null;

  const playSpanish = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setSelectedText(clean);
    speakSpanish(clean, {
      lang: variant,
      rate: slowMode ? 0.65 : 0.88,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false)
    });
  };

  const uniqueChoices = Array.from(new Set(choices.map((c) => c.trim()).filter(Boolean)));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 font-sans"
      onClick={onClose}
    >
      <div
        className="max-w-lg w-full bg-[#FFFDF9] rounded-3xl border-2 border-[#EADFCF] shadow-2xl p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2 text-[#B45309]">
            <Sparkles className="w-4 h-4 text-[#E05615]" />
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">
              Pronunciación en Español
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopSpanishSpeech();
              onClose();
            }}
            className="p-1.5 rounded-full hover:bg-[#FAF7F2] text-[#7A6B60] hover:text-[#24140E] transition cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Selected Phrase Card */}
        <div className="p-4 rounded-2xl bg-[#FAF7F2] border-2 border-[#F3B33D]/50 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-black uppercase tracking-wider text-[#B45309] mb-1">
              Frase Seleccionada (Selected Phrase)
            </div>
            <p className="font-serif font-black text-base sm:text-lg text-[#24140E] break-words">
              &ldquo;{selectedText}&rdquo;
            </p>
          </div>
          <div className="flex flex-col items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => playSpanish(selectedText)}
              className={`w-12 h-12 rounded-2xl border-2 flex items-center justify-center transition cursor-pointer shadow-sm ${
                isSpeaking
                  ? 'bg-[#E05615] text-white border-[#C2410C] animate-pulse'
                  : 'bg-[#FFF5D6] hover:bg-[#FDE68A] text-[#B45309] border-[#F3B33D]'
              }`}
              title={`Escuchar en español (${variant})`}
            >
              <Volume2 className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => setSlowMode((s) => !s)}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center space-x-1 transition cursor-pointer ${
                slowMode
                  ? 'bg-[#E05615] text-white border-[#C2410C]'
                  : 'bg-white text-[#7A6B60] border-[#E0D5C7] hover:bg-[#FAF7F2]'
              }`}
              title="Cambiar velocidad (Normal / Lento)"
            >
              <Gauge className="w-3 h-3" />
              <span>{slowMode ? 'Lento' : 'Normal'}</span>
            </button>
          </div>
        </div>

        {/* Select from Question / Options */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold text-[#7A6B60] uppercase tracking-wider">
            Selecciona una palabra u oración para escuchar:
          </div>
          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
            <button
              type="button"
              onClick={() => playSpanish(promptText)}
              className={`w-full px-3 py-2 rounded-xl border text-left text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                selectedText === promptText
                  ? 'bg-amber-50 border-[#E05615] text-[#24140E]'
                  : 'bg-white hover:bg-[#FAF7F2] border-[#E0D5C7] text-[#4A3B32]'
              }`}
            >
              <span className="truncate">
                <span className="text-[10px] uppercase text-[#B45309] mr-1.5">Pregunta:</span>
                {promptText}
              </span>
              <Volume2 className="w-3.5 h-3.5 text-[#E05615] shrink-0" />
            </button>

            {uniqueChoices.map((choice, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => playSpanish(choice)}
                className={`w-full px-3 py-2 rounded-xl border text-left text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                  selectedText === choice
                    ? 'bg-amber-50 border-[#E05615] text-[#24140E]'
                    : 'bg-white hover:bg-[#FAF7F2] border-[#E0D5C7] text-[#4A3B32]'
                }`}
              >
                <span className="truncate">{choice}</span>
                <Volume2 className="w-3.5 h-3.5 text-[#E05615] shrink-0" />
              </button>
            ))}
          </div>
        </div>

        {/* Custom Word or Sentence Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (customText.trim()) playSpanish(customText);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            placeholder="Escribe cualquier palabra u oración en español..."
            className="flex-1 px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
          />
          <button
            type="submit"
            disabled={!customText.trim()}
            className="px-3 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold inline-flex items-center space-x-1 transition cursor-pointer disabled:opacity-40"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Escuchar</span>
          </button>
        </form>

        {/* Spanish Variant Footer (es-ES / es-MX) */}
        <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#EADFCF] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#4A3B32]">Variante de Español:</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setVariant('es-ES')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                variant === 'es-ES'
                  ? 'bg-[#E05615] text-white border-[#C2410C] shadow-xs'
                  : 'bg-white text-[#4A3B32] border-[#E0D5C7] hover:bg-amber-50'
              }`}
            >
              ES España (es-ES)
            </button>
            <button
              type="button"
              onClick={() => setVariant('es-MX')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                variant === 'es-MX'
                  ? 'bg-[#E05615] text-white border-[#C2410C] shadow-xs'
                  : 'bg-white text-[#4A3B32] border-[#E0D5C7] hover:bg-amber-50'
              }`}
            >
              MX México (es-MX)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SpanishPronunciationModal;
