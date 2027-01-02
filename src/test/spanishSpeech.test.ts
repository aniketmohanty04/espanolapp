import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CaminoReplay,
  cleanSpanishTextForSpeech,
  formatSpanishWithWordPauses,
  getBestSpanishVoice,
  getSpanishPhoneticGuide,
  getSpanishAudioUrl,
  prepareCaminoAudio,
  speakSpanish,
  stopSpanishSpeech
} from '../services/spanishSpeechService';

describe('Spanish Speech Service & Text Sanitization', () => {
  describe('cleanSpanishTextForSpeech', () => {
    it('strips leading inverted exclamation marks (¡) so the first word is a clean dictionary word', () => {
      const raw = '¡Buenos días!';
      expect(cleanSpanishTextForSpeech(raw)).toBe('Buenos días!');
    });

    it('strips leading inverted question marks (¿) so the first word is not treated as a symbol', () => {
      const raw = '¿Dónde está la estación de tren?';
      expect(cleanSpanishTextForSpeech(raw)).toBe('Dónde está la estación de tren?');
    });

    it('removes parenthesized English translations and notes', () => {
      const raw = '¡Buenos días! (Morning)   ¡Buenas tardes! (Afternoon)   ¡Hola, buenas! (Casual greeting)';
      const cleaned = cleanSpanishTextForSpeech(raw);
      expect(cleaned).not.toContain('(Morning)');
      expect(cleaned).not.toContain('(Afternoon)');
      expect(cleaned).not.toContain('¡');
      expect(cleaned.startsWith('Buenos días!')).toBe(true);
    });

    it('takes the primary Spanish phrase and discards newline example lines', () => {
      const raw = 'El tenedor\nEjemplo: ¿Me trae un tenedor limpio, por favor?';
      expect(cleanSpanishTextForSpeech(raw)).toBe('El tenedor');
    });

    it('removes inline example phrases when on the same line', () => {
      const raw = 'El cuchillo Ejemplo: Un cuchillo para cortar la carne.';
      expect(cleanSpanishTextForSpeech(raw)).toBe('El cuchillo');
    });

    it('takes only the first phrase when options are separated by slashes', () => {
      const raw = '¿Dónde está la estación de tren? / ¿Cuánto cuesta un billete a Barcelona?';
      expect(cleanSpanishTextForSpeech(raw)).toBe('Dónde está la estación de tren?');
    });

    it('strips markdown syntax like bold, italic, and backticks', () => {
      const raw = '**¡Buen provecho!**';
      expect(cleanSpanishTextForSpeech(raw)).toBe('Buen provecho!');
    });

    it('strips emojis and special symbols', () => {
      const raw = '🥘 ¡La gran paella gigante de Valencia!';
      expect(cleanSpanishTextForSpeech(raw)).toBe('La gran paella gigante de Valencia!');
    });

    it('strips bullet points, dashes, and leading whitespace', () => {
      const raw = '• - ¡Hola a todos!';
      expect(cleanSpanishTextForSpeech(raw)).toBe('Hola a todos!');
    });

    it('handles empty or whitespace strings gracefully', () => {
      expect(cleanSpanishTextForSpeech('')).toBe('');
      expect(cleanSpanishTextForSpeech('   ')).toBe('');
      expect(cleanSpanishTextForSpeech(null as unknown as string)).toBe('');
    });

    it('formats Spanish text with gentle pauses between words for clear learner cadence', () => {
      const raw = '¡Buenos días, ¿cómo estás?!';
      const paused = formatSpanishWithWordPauses(raw);
      expect(paused).toBe('Buenos, días, cómo, estás?!');
    });

    it('handles single word strings without trailing commas', () => {
      expect(formatSpanishWithWordPauses('¡Hola!')).toBe('Hola!');
      expect(formatSpanishWithWordPauses('')).toBe('');
    });
  });

  describe('Speech Synthesis Execution', () => {
    let mockCancel: ReturnType<typeof vi.fn>;
    let mockSpeak: ReturnType<typeof vi.fn>;
    let mockGetVoices: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      vi.useFakeTimers();
      mockCancel = vi.fn();
      mockSpeak = vi.fn();
      mockGetVoices = vi.fn().mockReturnValue([
        { name: 'Microsoft David Desktop', lang: 'en-US', default: true },
        { name: 'Google español', lang: 'es-ES', default: false },
        { name: 'Microsoft Helena', lang: 'es-ES', default: false }
      ]);

      (globalThis as any).window = {
        speechSynthesis: {
          cancel: mockCancel,
          speak: mockSpeak,
          getVoices: mockGetVoices
        }
      };

      class MockSpeechSynthesisUtterance {
        text: string;
        lang = '';
        voice: any = null;
        rate = 1;
        pitch = 1;
        volume = 1;
        onstart: any = null;
        onend: any = null;
        onerror: any = null;
        constructor(text: string) {
          this.text = text;
        }
      }

      (globalThis as any).SpeechSynthesisUtterance = MockSpeechSynthesisUtterance;
    });

    afterEach(() => {
      stopSpanishSpeech();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('reads every Camino grammar point including verb examples and alternatives', () => {
      const reply = [
        '• **Verbos en -ar** (hablar)',
        '• Verbos en -er (comer)',
        '• Verbos en -ir (vivir)',
        '• Verbos ser y estar (ser / estar)'
      ].join('\r\n');
      expect(speakSpanish(reply, { readFullReply: true })).toBe(true);
      vi.advanceTimersByTime(60);
      expect(mockSpeak.mock.calls[0][0].text).toBe(
        ', Verbos en ar, hablar. Verbos en er, comer. Verbos en ir, vivir. Verbos ser y estar, ser, estar.'
      );
    });

    it('keeps inline bullets, numbered points, examples and actual numbers in a reply', () => {
      speakSpanish('1. ¡Hola! • Adiós\n2. Tengo 15 años.\nEjemplo: ¿Qué tal?', { readFullReply: true });
      vi.advanceTimersByTime(60);
      expect(mockSpeak.mock.calls[0][0].text).toBe(', Hola! Adiós. Tengo 15 años. Ejemplo: Qué tal?');
    });

    it('reads all the Spanish words but skips embedded English glosses', () => {
      speakSpanish('• Hablar (To speak)\n• Comer (To eat)\n• Vivir (To live)\n• Agua (Water)\n• Verbos en -ir (vivir)', {
        readFullReply: true, englishText: 'To speak, to eat, to live, water'
      });
      vi.advanceTimersByTime(60);
      expect(mockSpeak.mock.calls[0][0].text).toBe(', Hablar. Comer. Vivir. Agua. Verbos en ir, vivir.');
    });

    function stream() {
      const audio = {
        src: '', currentTime: 0, readyState: 4, load: vi.fn(), removeAttribute: vi.fn(),
        setAttribute: vi.fn(), play: vi.fn(), pause: vi.fn(),
        onplaying: vi.fn(), onended: vi.fn(), onerror: vi.fn()
      };
      vi.stubGlobal('document', { createElement: () => audio });
      return audio;
    }

    it('rewinds the original recording after completion and Stop without requesting it again', () => {
      const audio = stream();
      const replay = new CaminoReplay();
      const opts = { readFullReply: true, replay };
      speakSpanish('¿Dónde está la estación?', opts);
      audio.onplaying();
      audio.currentTime = 3;
      audio.onended();
      const createElement = vi.fn();
      vi.stubGlobal('document', { createElement });
      speakSpanish('¿Dónde está la estación?', opts);
      expect(audio.currentTime).toBe(0);
      audio.onplaying();
      audio.currentTime = 1;
      stopSpanishSpeech();
      speakSpanish('¿Dónde está la estación?', opts);
      expect(audio.currentTime).toBe(0);
      audio.onplaying();
      audio.onended();
      expect(createElement).not.toHaveBeenCalled();
      expect(audio.play).toHaveBeenCalledTimes(3);
      expect(audio.load).not.toHaveBeenCalled();
      replay.clear();
      expect(audio.load).toHaveBeenCalledOnce();
    });

    it('automatically recovers after two errors and cancels delayed retries on Stop', () => {
      const audio = stream();
      const opts = { readFullReply: true, replay: new CaminoReplay(), onError: vi.fn(), onEnd: vi.fn() };
      speakSpanish('Gracias', opts);
      audio.onerror();
      audio.onerror();
      vi.advanceTimersByTime(400);
      expect(audio.src).toContain('&retry=2');
      audio.onplaying();
      audio.onended();
      expect(opts.onEnd).toHaveBeenCalledOnce();
      expect(opts.onError).not.toHaveBeenCalled();
      speakSpanish('Hola', opts);
      audio.onerror();
      audio.onerror();
      stopSpanishSpeech();
      vi.advanceTimersByTime(15000);
      expect(audio.play).toHaveBeenCalledTimes(5);
    });

    it('plays the prepared first clip without resetting its download, even before it is ready', () => {
      const audio = stream();
      let audioUrl = '';
      const src = vi.fn((url: string) => { audioUrl = url; });
      Object.defineProperty(audio, 'src', { get: () => audioUrl, set: src });
      Object.assign(audio, { getAttribute: () => audio.src, readyState: 0 });
      const reply = 'Hablar (To speak)\nComer (To eat)\nVivir (To live)';
      const preparedAudio = prepareCaminoAudio(reply)!;
      expect(preparedAudio.preload).toBe('auto');
      expect(decodeURIComponent(audio.src)).toContain('Hablar. Comer. Vivir.');
      expect(audio.play).not.toHaveBeenCalled();
      const createElement = vi.fn();
      vi.stubGlobal('document', { createElement });
      speakSpanish(reply, { readFullReply: true, preparedAudio });
      expect(createElement).not.toHaveBeenCalled();
      expect(src).toHaveBeenCalledOnce();
      expect(audio.play).toHaveBeenCalledOnce();
    });

    it('counts a stalled preload toward the timeout and gives the final retry time to recover', () => {
      const audio = stream();
      Object.assign(audio, { getAttribute: () => audio.src, readyState: 0, networkState: 2, NETWORK_LOADING: 2 });
      const preparedAudio = prepareCaminoAudio('Hola')!;
      vi.advanceTimersByTime(4000);
      const onRetry = vi.fn(), onError = vi.fn(), onEnd = vi.fn();
      speakSpanish('Hola', { preparedAudio, readFullReply: true, onRetry, onError, onEnd });
      vi.advanceTimersByTime(500);
      expect(onRetry).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(4500);
      audio.onplaying();
      audio.onended();
      expect(onError).not.toHaveBeenCalled();
      expect(onEnd).toHaveBeenCalledOnce();
    });

    it('discards a stale preparation instead of reading the previous answer', () => {
      const first = stream();
      Object.assign(first, { getAttribute: () => first.src, removeAttribute: vi.fn(), load: vi.fn() });
      const preparedAudio = prepareCaminoAudio('Hola')!;
      const second = stream();
      speakSpanish('Gracias', { readFullReply: true, preparedAudio });
      expect(preparedAudio.load).toHaveBeenCalledOnce();
      expect(first.play).not.toHaveBeenCalled();
      expect(second.src).toContain('Gracias');
      expect(second.play).toHaveBeenCalledOnce();
    });

    it('skips speculative downloads for hidden pages, data saving, and local voices', () => {
      const createElement = vi.fn();
      vi.stubGlobal('document', { hidden: true, createElement });
      expect(prepareCaminoAudio('Hola')).toBeNull();
      vi.stubGlobal('document', { hidden: false, createElement });
      vi.stubGlobal('navigator', { connection: { saveData: true } });
      expect(prepareCaminoAudio('Hola')).toBeNull();
      vi.stubGlobal('navigator', {});
      mockGetVoices.mockReturnValue([{ name: 'Local', lang: 'es-ES', localService: true }]);
      expect(prepareCaminoAudio('Hola')).toBeNull();
      expect(createElement).not.toHaveBeenCalled();
    });

    it('waits for actual playback and recovers a silent first request only once', () => {
      const audio = stream();
      const onStart = vi.fn(), onRetry = vi.fn(), onEnd = vi.fn();
      speakSpanish('¿Dónde está la estación de tren?', { readFullReply: true, onStart, onRetry, onEnd });
      const latePlay = audio.onplaying, lateEnd = audio.onended;
      vi.advanceTimersByTime(3500);
      expect(onRetry).toHaveBeenCalledOnce();
      expect(audio.src).toMatch(/^\/api\/spanish-tts\?.*&retry=1$/);
      expect(audio.play).toHaveBeenCalledTimes(2);
      latePlay();
      lateEnd();
      expect(onStart).not.toHaveBeenCalled();
      expect(onEnd).not.toHaveBeenCalled();
      audio.onplaying();
      expect(onStart).toHaveBeenCalledOnce();
      audio.currentTime = 3;
      vi.advanceTimersByTime(3500);
      audio.onended();
      vi.advanceTimersByTime(10000);
      expect(onEnd).toHaveBeenCalledOnce();
      expect(audio.play).toHaveBeenCalledTimes(2);
    });

    it('does not restart a slow stream that starts just before the initial deadline', () => {
      const audio = stream();
      const onRetry = vi.fn(), onEnd = vi.fn();
      speakSpanish('Hablar. Comer. Vivir.', { readFullReply: true, onRetry, onEnd });
      vi.advanceTimersByTime(3380);
      audio.onplaying();
      vi.advanceTimersByTime(300);
      expect(onRetry).not.toHaveBeenCalled();
      audio.currentTime = 2;
      vi.advanceTimersByTime(3200);
      audio.onended();
      expect(onEnd).toHaveBeenCalledOnce();
      expect(audio.play).toHaveBeenCalledOnce();
    });

    it('offers another manual attempt after a bounded retry and cancels on Stop', () => {
      const audio = stream();
      const onError = vi.fn(), onCancel = vi.fn();
      speakSpanish('Estación', { onError });
      vi.advanceTimersByTime(15000);
      expect(onError).toHaveBeenCalledOnce();
      expect(audio.play).toHaveBeenCalledTimes(2);
      speakSpanish('Hola', { onCancel });
      stopSpanishSpeech();
      vi.advanceTimersByTime(10000);
      expect(onCancel).toHaveBeenCalledOnce();
      expect(audio.play).toHaveBeenCalledTimes(3);
    });

    it('starts an installed matching voice locally and uses streaming if the voice stalls', () => {
      const audio = stream();
      mockGetVoices.mockReturnValue([
        { name: 'Google Español', lang: 'es-ES', localService: false },
        { name: 'Offline', lang: 'es-ES', localService: true }
      ]);
      speakSpanish('Hola');
      vi.advanceTimersByTime(60);
      expect(mockSpeak.mock.calls[0][0].voice.name).toBe('Offline');
      expect(audio.play).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1500);
      expect(audio.play).toHaveBeenCalledOnce();
      expect(audio.src).toContain('lang=es-ES');
      speakSpanish('Hola', { lang: 'es-MX' });
      expect(audio.src).toContain('lang=es-MX');
    });

    it('plays long replies in order, then ends once, with one media element', () => {
      const audio = {
        src: '', setAttribute: vi.fn(), play: vi.fn(), pause: vi.fn(),
        onended: vi.fn(), onplaying: vi.fn()
      };
      const createElement = vi.fn(() => audio);
      vi.stubGlobal('document', { createElement });
      vi.stubGlobal('Audio', class {});
      const onEnd = vi.fn();
      const onStart = vi.fn();
      const sentences = Array.from({ length: 22 }, (_, i) => 'El ejemplo número ' + (i + 1) + ' tiene una frase.');
      speakSpanish(sentences.join('\n'), { readFullReply: true, onStart, onEnd });
      const parts: string[] = [];
      while (!onEnd.mock.calls.length && parts.length < sentences.length) {
        const part = new URL(audio.src, 'https://example.invalid').searchParams.get('text')!;
        expect(part.length).toBeLessThanOrEqual(180);
        parts.push(part);
        audio.onplaying();
        audio.onended();
      }
      expect(parts.join(' ')).toBe(sentences.join(' '));
      expect(createElement).toHaveBeenCalledTimes(1);
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it('does not restart after Stop when a stale stream ends or fails', async () => {
      const audio = {
        src: '', setAttribute: vi.fn(), pause: vi.fn(),
        play: vi.fn(() => Promise.reject(new Error('interrupted'))),
        onended: vi.fn(), onerror: vi.fn()
      };
      vi.stubGlobal('document', { createElement: () => audio });
      vi.stubGlobal('Audio', class {});
      const onEnd = vi.fn();
      speakSpanish('Un ejemplo de gramática. '.repeat(20), { readFullReply: true, onEnd });
      stopSpanishSpeech();
      audio.onended();
      audio.onerror();
      await Promise.resolve();
      expect(audio.play).toHaveBeenCalledTimes(1);
      expect(audio.pause).toHaveBeenCalledTimes(1);
      expect(onEnd).not.toHaveBeenCalled();
    });

    it('prepares only the next part during playback and releases it after use', async () => {
      const audio = {
        src: '', setAttribute: vi.fn(), play: vi.fn(), pause: vi.fn(),
        onplaying: vi.fn(), onended: vi.fn()
      };
      vi.stubGlobal('document', { createElement: () => audio });
      vi.stubGlobal('Audio', class {});
      const fetchNext = vi.fn(async () => new Response('sample', { headers: { 'Content-Type': 'audio/mpeg' } }));
      vi.stubGlobal('fetch', fetchNext);
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample');
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      try {
        const onEnd = vi.fn();
        speakSpanish('Una frase corta. '.repeat(10) + 'Último ejemplo.', { readFullReply: true, onEnd });
        expect(fetchNext).not.toHaveBeenCalled();
        audio.onplaying();
        // Resolve the prefetch without advancing through the playback watchdog.
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchNext).toHaveBeenCalledTimes(1);
        audio.onended();
        expect(audio.src).toBe('blob:sample');
        expect(onEnd).not.toHaveBeenCalled();
        audio.onplaying();
        audio.onended();
        expect(fetchNext).toHaveBeenCalledTimes(1);
        expect(revoke).toHaveBeenCalledWith('blob:sample');
        expect(onEnd).toHaveBeenCalledTimes(1);
      } finally {
        create.mockRestore();
        revoke.mockRestore();
      }
    });

    it('cancels an in-flight next section when the learner presses Stop', () => {
      const audio = {
        src: '', setAttribute: vi.fn(), play: vi.fn(), pause: vi.fn(), onplaying: vi.fn()
      };
      vi.stubGlobal('document', { createElement: () => audio });
      vi.stubGlobal('Audio', class {});
      const request = vi.fn((_url: string, _opts: RequestInit) => Promise.resolve(new Response(null)));
      vi.stubGlobal('fetch', request);
      speakSpanish('Hay otro ejemplo. '.repeat(24), { readFullReply: true, lang: 'es-MX' });
      audio.onplaying();
      const [url, options] = request.mock.calls[0];
      expect(url).toContain('lang=es-MX');
      expect(options.signal?.aborted).toBe(false);
      stopSpanishSpeech();
      expect(options.signal?.aborted).toBe(true);
    });

    it('selects the authentic Spanish voice over the default English system voice', () => {
      const voice = getBestSpanishVoice();
      expect(voice).toBeDefined();
      expect(voice?.lang).toBe('es-ES');
      expect(voice?.name).toContain('español');
    });

    it('prepends lead-in comma pause to prime audio hardware and cancel previous speech', () => {
      const success = speakSpanish('¡Buenos días!');
      expect(success).toBe(true);
      expect(mockCancel).toHaveBeenCalled();

      // Utterance is queued after the 60ms audio buffer reset delay
      vi.advanceTimersByTime(60);

      expect(mockSpeak).toHaveBeenCalledTimes(1);
      const callArg = mockSpeak.mock.calls[0][0];
      // Lead-in comma pause primes the audio hardware buffer so 'Buenos' is never clipped
      expect(callArg.text).toBe(', Buenos días!');
      expect(callArg.lang).toBe('es-ES');
    });

    it('allows stopping active Spanish speech immediately', () => {
      speakSpanish('¡Hola!');
      stopSpanishSpeech();
      expect(mockCancel).toHaveBeenCalled();
    });

    it('applies inter-word micro-pauses and learner-friendly cadence when pauseBetweenWords is true', () => {
      speakSpanish('Buenos días', { pauseBetweenWords: true });
      vi.advanceTimersByTime(60);
      expect(mockSpeak).toHaveBeenCalled();
      const callArg = mockSpeak.mock.calls[0][0];
      expect(callArg.text).toBe(', Buenos, días');
      expect(callArg.rate).toBeLessThanOrEqual(0.75);
    });

    it('generates authentic Spanish phonetic guide for target phrases', () => {
      expect(getSpanishPhoneticGuide('María es profesora')).toBe('mah-REE-ah ess proh-feh-SOH-rah');
      expect(getSpanishPhoneticGuide('¡Buenos días!')).toBe('BWEH-nohs DEE-ahs');
      expect(getSpanishPhoneticGuide('¿Dónde está el tren?')).toBe('DOHN-deh ehs-TAH ehl trehn');
    });

    it('generates streaming native Spanish audio URL for guaranteed authentic pronunciation', () => {
      const urlEs = getSpanishAudioUrl('María es profesora', 'es-ES');
      expect(urlEs).toContain('tl=es-ES');
      expect(urlEs).toContain('translate.google.com');
      expect(urlEs).toContain('Mar%C3%ADa%20es%20profesora');

      const urlMx = getSpanishAudioUrl('Hola amigo', 'es-MX');
      expect(urlMx).toContain('tl=es-MX');
    });

    it('respects Mexican Spanish locale when es-MX is requested', () => {
      mockGetVoices.mockReturnValue([
        { name: 'Microsoft David Desktop', lang: 'en-US', default: true },
        { name: 'Microsoft Sabina', lang: 'es-MX', default: false },
        { name: 'Google español', lang: 'es-ES', default: false }
      ]);
      const voice = getBestSpanishVoice('es-MX');
      expect(voice).toBeDefined();
      expect(voice?.lang).toBe('es-MX');
      expect(voice?.name).toContain('Sabina');
    });

    it('formatSpanishWithWordPauses avoids inserting commas after connector words like "es"', () => {
      const paused = formatSpanishWithWordPauses('María es profesora');
      expect(paused).not.toContain('es,');
      expect(paused).not.toContain('es ,');
      expect(paused).toBe('María, es profesora');
    });
  });
});
