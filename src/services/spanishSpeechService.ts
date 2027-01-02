/**
 * Spanish Speech Service
 * High-fidelity Web Speech API synthesizer for authentic Spanish language learning.
 *
 * Resolves critical browser and OS audio synthesis quirks:
 * 1. Windows / Chromium First-Word Clipping Bug:
 *    When audio hardware or the speech pipeline awakens from an idle state, the first 150-250ms
 *    of audio are often muted or dropped. Prepending a soft lead-in pause (', ') primes the
 *    hardware buffer so 100% of the first word is clearly spoken.
 * 2. Inverted Punctuation Mark Spelling Glitch (¡ and ¿):
 *    In written Spanish, ¡ and ¿ are visual punctuation. When speech synthesizers encounter
 *    leading ¡ or ¿ without separation, they treat the first word as an invalid token or symbol,
 *    causing the engine to spell out the letters (e.g. 'B-U-E-N-O-S') or skip the word entirely.
 * 3. Authentic Spanish Voice Discovery:
 *    On Windows, the default system voice is typically English (Microsoft David), which mangles
 *    Spanish or spells out accented words. This service actively discovers native Spanish voices
 *    (Google español, Microsoft Helena, Microsoft Laura, Microsoft Sabina, etc.).
 * 4. Cancellation Race Condition:
 *    Calling window.speechSynthesis.speak() immediately after cancel() drops utterances in Chrome.
 *    A 60ms decoupling timer allows the browser's audio pipeline to reset cleanly.
 */

function normalizeSpanish(raw: string): string {
  return raw.normalize('NFC').replace(/ı[\u0301\u02CA\u00B4]|ı/g, 'í').replace(/i[\u0301\u02CA\u00B4]/g, 'í');
}

export function cleanSpanishTextForSpeech(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  // 0. Normalize Unicode (NFC) and repair any decomposed/dotless accented letters (e.g. 'Mar ı ˊ a' -> 'María')
  let text = normalizeSpanish(raw);

  // 1. Take primary sentence before newlines
  text = text.split('\n')[0].trim();

  // 2. Remove inline example markers like 'Ejemplo: ...' or 'Example: ...'
  text = text.replace(/(?:Ejemplo|Example|Ex)\s*:\s*.*$/i, '').trim();

  // 3. If there are alternative options separated by ' / ', take the primary phrase
  if (text.includes(' / ')) {
    text = text.split(' / ')[0].trim();
  }

  // 4. Remove parenthesized English translations/notes like '(Morning)', '(de agua / de zumo)'
  text = text.replace(/\([^)]*\)/g, ' ').trim();

  // 5. Remove bracketed text like '[palabra]'
  text = text.replace(/\[[^\]]*\]/g, ' ').trim();

  // 6. Strip emojis (e.g. 🇪🇸, 🥘, 🔍, 🤖, etc.)
  text = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim();

  // 7. Strip markdown bold, italic, code, hashtags (*, _, `, #, ~)
  text = text.replace(/[*_#`~]/g, '').trim();

  // 8. Strip quotation marks
  text = text.replace(/["«»“”]/g, '').trim();

  // 9. CRITICAL FIX: Strip inverted Spanish punctuation marks (¡ and ¿)
  // In spoken Spanish, ¡ and ¿ are silent visual markers. In Chromium/Windows TTS,
  // prepended ¡ or ¿ makes the tokenizer treat the first word as an invalid token or acronym,
  // causing it to spell the first word letter-by-letter or choke!
  text = text.replace(/[¡¿]/g, '').trim();

  // 10. Strip leading non-alphabetical characters (bullets, numbers, dashes, spaces)
  text = text.replace(/^[-•*–—\d.)\s]+/, '').trim();

  // 11. Normalize multiple spaces
  text = text.replace(/\s+/g, ' ').trim();

  return text;
}

// Camino's Spanish field contains the whole explanation, including examples
// and alternatives. Leave the short vocabulary/lesson cleaner above intact.
function replyChunks(raw: string, englishText = ''): string[] {
  // Older cards sometimes repeat the English meaning inside the Spanish field.
  // Match whole glosses so examples such as "(hablar)" and "(ser / estar)" survive.
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const translations = new Set(englishText.split(/[\n•,;|/()]+/).map(normalize).filter(Boolean));
  const isTranslation = (s: string) => translations.has(normalize(s))
    || /^(?:to\s+[a-z]|the\s+|an\s+|english\s*:|meaning\s*:|i (?:am|have|want|like)\b)/i.test(s.trim());
  const lines = normalizeSpanish(raw)
    .replace(/[\u{1F1E6}-\u{1FAFF}\u2600-\u27BF]|\uFE0F|\u200D/gu, ' ')
    .replace(/[*_#\x60~"«»“”¡¿]/g, '')
    .replace(/\(([^()\n]+)\)|\[([^\]\n]+)\]/g, (match, parens, brackets) =>
      isTranslation(parens ?? brackets) ? '' : match)
    .split(/[\r\n•●▪‣⁃∙]+|\s+(?=\d+[.)]\s)/)
    .map(line => line.trim()
      .replace(/\s+(?:[–—=-]|:)\s+(.+)$/, (match, gloss) => isTranslation(gloss) ? '' : match)
      .replace(/^(?:[-–—]|\d+[.)])\s+/, '')
      .replace(/(?:^|\s)-(ar|er|ir)\b/gi, ' $1')
      .replace(/\s*[([/]\s*/g, ', ')
      .replace(/[)\]]/g, ' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/\s+/g, ' ').replace(/^,\s*/, '').trim())
    .filter(line => /[\p{L}\p{N}]/u.test(line));

  // Keep short lists in a single request. Split longer answers well below
  // the proxy's 300-character cap, preferring sentence and word boundaries.
  const chunks: string[] = [];
  let remaining = lines.map(line => /[.?!;:]$/.test(line) ? line : line + '.').join(' ');
  while (remaining.length > 180) {
    const prefix = remaining.slice(0, 181);
    const sentence = prefix.search(/[.!?;] [^.!?;]*$/);
    let end = sentence >= 0 ? sentence + 1 : prefix.lastIndexOf(' ');
    if (end <= 0) end = /[\uD800-\uDBFF]/.test(remaining[179]) ? 179 : 180;
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

/**
 * Formats Spanish text to insert gentle, natural micro-pauses between words
 * so language learners hear each word distinctly without words slurring together.
 */
export function formatSpanishWithWordPauses(raw: string): string {
  return insertWordPauses(cleanSpanishTextForSpeech(raw));
}

function insertWordPauses(cleaned: string): string {
  if (!cleaned) return '';

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return cleaned;

  return tokens
    .map((word, i) => {
      if (i === tokens.length - 1) return word;
      // If word already ends in sentence punctuation, preserve it
      if (/[,.:;!?¡¿]$/.test(word)) return word;
      // Never insert comma after 1-2 letter connector words to avoid acronym spelling
      if (/^(es|el|la|un|de|en|y|a|al|o|se|te|me|su|mi)$/i.test(word)) return word;
      // Insert soft pause separator
      return `${word},`;
    })
    .join(' ');
}

export function getBestSpanishVoice(preferredLang?: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;

    const isMexico = preferredLang?.toLowerCase().startsWith('es-mx');
    const installed = voices.find(v => v.localService &&
      v.lang.replace('_', '-').toLowerCase() === (isMexico ? 'es-mx' : 'es-es'));
    if (installed) return installed;

    // 1. If Mexico is preferred, search for Mexican Spanish voices
    if (isMexico) {
      const esMx = voices.find(v => {
        const lang = v.lang.toLowerCase().replace('_', '-');
        const name = v.name.toLowerCase();
        return (
          lang === 'es-mx' ||
          (lang.startsWith('es') && (name.includes('mexic') || name.includes('sabina') || name.includes('raul') || name.includes('dalia')))
        );
      });
      if (esMx) return esMx;
    }

    // 2. High priority: European Spanish voices (es-ES, Microsoft Helena, Microsoft Laura, Jorge, Mónica, Álvaro, Elvira)
    const esSpain = voices.find(v => {
      const lang = v.lang.toLowerCase().replace('_', '-');
      const name = v.name.toLowerCase();
      return (
        lang === 'es-es' ||
        (lang.startsWith('es') &&
          (name.includes('helena') ||
            name.includes('laura') ||
            name.includes('alvaro') ||
            name.includes('álvaro') ||
            name.includes('elvira') ||
            name.includes('spain') ||
            name.includes('españa') ||
            name.includes('castilian')))
      );
    });
    if (!isMexico && esSpain) return esSpain;

    // 3. High priority: Google Español / Google Spanish (exceptional clarity in Chrome)
    const googleEs = voices.find(v => {
      const lang = v.lang.toLowerCase().replace('_', '-');
      const name = v.name.toLowerCase();
      return (lang.startsWith('es') || name.includes('spanish') || name.includes('español')) &&
        (name.includes('google') || name.includes('natural'));
    });
    if (googleEs) return googleEs;

    // 4. Return European voice if available
    if (esSpain) return esSpain;

    // 5. Priority: Any native Spanish voice (es-MX, es-US, es-419, Microsoft Sabina, Microsoft Raul, Paulina)
    const anyEs = voices.find(v => {
      const lang = v.lang.toLowerCase().replace('_', '-');
      const name = v.name.toLowerCase();
      return lang.startsWith('es') || name.includes('spanish') || name.includes('español');
    });
    if (anyEs) return anyEs;

    return null;
  } catch {
    return null;
  }
}

// Common Spanish word phonetic dictionary for 100% accurate human-grade guides
const COMMON_SPANISH_PHONETICS: Record<string, string> = {
  'maria': 'mah-REE-ah',
  'maría': 'mah-REE-ah',
  'es': 'ess',
  'profesora': 'proh-feh-SOH-rah',
  'profesor': 'proh-feh-SOHR',
  'buenos': 'BWEH-nohs',
  'días': 'DEE-ahs',
  'dias': 'DEE-ahs',
  'buenas': 'BWEH-nahs',
  'tardes': 'TAHR-dehs',
  'noches': 'NOH-chehs',
  'hola': 'OH-lah',
  'gracias': 'GRAH-syahs',
  'muchas': 'MOO-chahs',
  'por': 'por',
  'favor': 'fah-BOHR',
  'hasta': 'AHS-tah',
  'luego': 'LWEH-goh',
  'pronto': 'PROHN-toh',
  'mañana': 'mah-NYAH-nah',
  'manana': 'mah-NYAH-nah',
  'adios': 'ah-DYOHS',
  'adiós': 'ah-DYOHS',
  'como': 'KOH-moh',
  'cómo': 'KOH-moh',
  'estas': 'ehs-TAHS',
  'estás': 'ehs-TAHS',
  'muy': 'mwee',
  'bien': 'byen',
  'yo': 'yoh',
  'el': 'ehl',
  'la': 'lah',
  'un': 'oon',
  'una': 'OO-nah',
  'soy': 'soy',
  'estoy': 'ehs-TOY',
  'donde': 'DOHN-deh',
  'dónde': 'DOHN-deh',
  'esta': 'ehs-TAH',
  'está': 'ehs-TAH',
  'tren': 'trehn',
  'estacion': 'ehs-tah-SYOHN',
  'estación': 'ehs-tah-SYOHN',
  'madrid': 'mah-DREED',
  'toledo': 'toh-LEH-doh',
  'espana': 'ehs-PAH-nyah',
  'españa': 'ehs-PAH-nyah',
  'billete': 'bee-YEH-teh',
  'cafe': 'kah-FEH',
  'café': 'kah-FEH',
  'con': 'kohn',
  'leche': 'LEH-cheh',
  'agua': 'AH-gwah',
  'si': 'see',
  'sí': 'see',
  'no': 'noh'
};

/**
 * Generates an intuitive phonetic guide for Spanish text (e.g. "María es profesora" -> "mah-REE-ah ess proh-feh-SOH-rah")
 */
export function getSpanishPhoneticGuide(text: string): string {
  if (!text || typeof text !== 'string') return '';
  const clean = text.replace(/^[¡¿"\s]+|[!?"\s]+$/g, '').trim();
  if (!clean) return '';

  const words = clean.split(/\s+/);
  return words
    .map(word => {
      const punctMatch = word.match(/([.,;:!?]+)$/);
      const punct = punctMatch ? punctMatch[1] : '';
      const rawWord = word.replace(/[.,;:!?¡¿"']/g, '').toLowerCase();

      if (COMMON_SPANISH_PHONETICS[rawWord]) {
        return COMMON_SPANISH_PHONETICS[rawWord] + punct;
      }

      // Algorithmic phonetic approximation for Spanish
      const p = rawWord
        .replace(/ch/g, 'ch')
        .replace(/ll/g, 'y')
        .replace(/rr/g, 'rr')
        .replace(/ñ/g, 'ny')
        .replace(/qu([ei])/g, 'k$1')
        .replace(/gu([ei])/g, 'g$1')
        .replace(/c([ei])/g, 'th$1')
        .replace(/z/g, 'th')
        .replace(/j/g, 'kh')
        .replace(/ge/g, 'khe')
        .replace(/gi/g, 'khi')
        .replace(/v/g, 'b')
        .replace(/^h/g, '')
        .replace(/y$/g, 'ee');

      return p + punct;
    })
    .join(' ');
}

/**
 * Returns a direct streamable native Spanish audio URL for guaranteed authentic pronunciation
 */
export function getSpanishAudioUrl(text: string, lang: string = 'es-ES'): string {
  const cleaned = cleanSpanishTextForSpeech(text);
  const tl = lang.toLowerCase().startsWith('es-mx') ? 'es-MX' : 'es-ES';
  return `https://translate.google.com/translate_tts?ie=UTF-8&tl=${tl}&client=tw-ob&q=${encodeURIComponent(cleaned)}`;
}

// Keep active reference to prevent Chromium garbage collection from abruptly cutting speech
let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeAudio: HTMLAudioElement | null = null;
let cancelPlayback: (() => void) | null = null;
let speechTimeoutId: ReturnType<typeof setTimeout> | null = null;

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    window.speechSynthesis.onvoiceschanged = () => {
      // Warm-up voice cache as soon as the browser loads them asynchronously
      getBestSpanishVoice();
    };
  } catch {
    // Ignore in non-browser environments
  }
}

export interface SpeakSpanishOptions {
  readFullReply?: boolean; // Read every Spanish line of a Camino reply.
  englishText?: string; // Matching translations are for display only.
  preparedAudio?: HTMLAudioElement;
  replay?: CaminoReplay;
  rate?: number;
  pitch?: number;
  volume?: number;
  lang?: string; // e.g. 'es-ES' or 'es-MX'
  pauseBetweenWords?: boolean; // When true, inserts slight micro-pauses between words for distinct clarity
  preferNativeAudio?: boolean; // Force the streamed recording, even when an offline voice is available.
  onStart?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  onEnd?: () => void;
  onError?: (err?: unknown) => void;
}

function speechEndpoint(text: string, lang: string): string {
  return `/api/spanish-tts?text=${encodeURIComponent(text)}&lang=${lang}`;
}

const STREAM_WAIT_MS = 3500;
const CAMINO_RETRY_WAIT_MS = 6000;
const VOICE_WAIT_MS = 1500;
const preparationTimes = new WeakMap<HTMLAudioElement, number>();

// Owned by one reply, never persisted or shared between accounts.
export class CaminoReplay {
  private first?: { url: string; audio: HTMLAudioElement };
  readonly later = new Map<string, Blob>();

  keep(url: string, audio: HTMLAudioElement) {
    audio.onplaying = audio.onended = audio.onerror = null;
    this.first = { url, audio };
  }

  take(url: string) {
    const first = this.first;
    if (!first) return;
    if (first.url !== url || first.audio.error) {
      this.clear();
      return;
    }
    this.first = undefined;
    return first.audio;
  }

  clear() {
    this.first?.audio.removeAttribute('src');
    this.first?.audio.load();
    this.first = undefined;
    this.later.clear();
  }
}

function matchesOfflineVoice(voice: SpeechSynthesisVoice | null, lang: string) {
  return voice?.localService && voice.lang.replace('_', '-').toLowerCase() === lang.toLowerCase();
}

// Prepare only the first clip. Keeping the same media element lets a tap
// continue an in-flight download synchronously, including on mobile Safari.
export function prepareCaminoAudio(text: string, englishText?: string): HTMLAudioElement | null {
  if (typeof document === 'undefined' || document.hidden ||
      (globalThis.navigator as Navigator & { connection?: { saveData?: boolean } })?.connection?.saveData ||
      matchesOfflineVoice(getBestSpanishVoice('es-ES'), 'es-ES')) return null;
  const [first] = replyChunks(text, englishText);
  if (!first) return null;
  const audio = document.createElement('audio');
  audio.preload = 'auto';
  preparationTimes.set(audio, performance.now());
  audio.src = speechEndpoint(first, 'es-ES');
  return audio;
}

export function speakSpanish(text: string, options: SpeakSpanishOptions = {}): boolean {
  if (typeof window === 'undefined' || !text) return false;
  const chunks = options.readFullReply ? replyChunks(text, options.englishText) : [cleanSpanishTextForSpeech(text)];
  if (!chunks[0]) return false;

  stopSpanishSpeech();
  const lang = options.lang?.toLowerCase() === 'es-mx' ? 'es-MX' : 'es-ES';
  const voice = getBestSpanishVoice(lang);
  // Use an installed, matching Spanish voice without a round trip. Remote
  // browser voices and other dialects should not replace the requested accent.
  const local = !options.preferNativeAudio && matchesOfflineVoice(voice, lang);
  const firstUrl = speechEndpoint(chunks[0], lang);
  const replay = options.replay;
  const saved = !local && replay?.take(firstUrl);
  const warm = saved || options.preparedAudio;
  const reuse = saved || (!local && warm && !warm.error && warm.getAttribute('src') === firstUrl);
  if (warm && !reuse) {
    warm.removeAttribute('src');
    warm.load();
  }
  let audio = reuse ? warm : typeof document !== 'undefined' ? document.createElement('audio') : null;
  if (!audio && !voice) return false;
  audio?.setAttribute('referrerpolicy', 'no-referrer');

  let stopped = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let preparing: AbortController | undefined;
  let prepared: Blob | undefined;
  let objectUrl: string | undefined;
  let firstPlaying = false;

  function saveFirstClip() {
    if (!replay || !firstPlaying || !audio || audio !== activeAudio || audio.error) return;
    if (audio.readyState < 2 && !audio.ended) return;
    audio.pause();
    replay.keep(firstUrl, audio);
    activeAudio = null;
    firstPlaying = false;
    audio = null;
  }

  function clearAttempt() {
    attempt++;
    clearTimeout(timer);
    clearTimeout(speechTimeoutId ?? undefined);
    speechTimeoutId = null;
    if (activeUtterance) {
      activeUtterance = null;
      window.speechSynthesis.cancel();
    }
    if (audio && activeAudio === audio) {
      activeAudio = null;
      audio.pause();
      audio.removeAttribute?.('src');
      audio.load?.();
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  }

  function finish() {
    stopped = true;
    cancelPlayback = null;
    preparing?.abort();
    clearAttempt();
  }

  cancelPlayback = () => {
    saveFirstClip();
    finish();
    options.onCancel?.();
  };

  function playChunk(index: number, buffered?: Blob) {
    const part = chunks[index];
    const next = chunks[index + 1];
    let announced = false;
    let retries = 0;

    function start() {
      const id = ++attempt;
      const retried = retries > 0;
      const current = () => !stopped && id === attempt;
      const useVoice = voice && (!audio || (local && !retried));
      const failed = (error?: unknown) => {
        if (!current()) return;
        if (retries >= (replay ? 2 : 1) || !audio || (error instanceof Error && error.name === 'NotAllowedError')) {
          finish();
          options.onError?.(error);
          return;
        }
        clearAttempt();
        firstPlaying = false;
        retries++;
        options.onRetry?.();
        if (retries === 1) start();
        else timer = setTimeout(start, 400);
      };
      const ended = () => {
        if (!current()) return;
        if (index === 0) saveFirstClip();
        if (!next) {
          finish();
          options.onEnd?.();
          return;
        }
        const ready = prepared;
        preparing?.abort();
        preparing = undefined;
        prepared = undefined;
        clearAttempt();
        if (!audio && replay) audio = document.createElement('audio');
        playChunk(index + 1, ready);
      };
      const playing = () => {
        if (!current() || announced) return;
        announced = true;
        firstPlaying = index === 0 && !useVoice;
        if (index === 0 || retried) options.onStart?.();
        if (!current() || !next || useVoice || preparing) return;
        // Keep just one following clip ready, only after playback begins.
        const nextUrl = speechEndpoint(next, lang);
        prepared = replay?.later.get(nextUrl);
        if (prepared) return;
        const controller = new AbortController();
        preparing = controller;
        void fetch(nextUrl, { signal: controller.signal })
          .then(res => res.ok && res.headers.get('content-type')?.startsWith('audio/') ? res.blob() : null)
          .then(blob => {
            if (!blob?.size || controller.signal.aborted) return;
            prepared = blob;
            if (replay && replay.later.size < 12) replay.later.set(nextUrl, blob);
          })
          .catch(() => { /* The normal request will run if preparation failed. */ });
      };

      announced = false;
      if (useVoice && voice) {
        // Chromium can drop an utterance sent immediately after cancel().
        window.speechSynthesis.cancel();
        speechTimeoutId = setTimeout(() => {
          if (!current()) return;
          speechTimeoutId = null;
          try {
            const words = options.pauseBetweenWords ? insertWordPauses(part) : part;
            const utterance = new SpeechSynthesisUtterance(`, ${words}`);
            activeUtterance = utterance;
            utterance.voice = voice;
            utterance.lang = voice.lang;
            utterance.rate = options.rate ?? (options.pauseBetweenWords ? 0.74 : 0.80);
            utterance.pitch = options.pitch ?? 1;
            utterance.volume = options.volume ?? 1;
            utterance.onstart = () => {
              if (!current()) return;
              clearTimeout(timer);
              timer = setTimeout(failed, Math.max(10000, part.length * 300));
              playing();
            };
            utterance.onend = ended;
            utterance.onerror = failed;
            timer = setTimeout(failed, VOICE_WAIT_MS);
            window.speechSynthesis.speak(utterance);
          } catch (error) { failed(error); }
        }, 60);
        return;
      }
      if (!audio) return failed();

      // A request may stay pending forever without firing error or rejecting
      // play(). Watch actual playhead progress, including stalls after startup.
      let position = 0;
      const checkProgress = () => {
        if (!current() || !audio) return;
        if (audio.currentTime > position) {
          position = audio.currentTime;
          timer = setTimeout(checkProgress, STREAM_WAIT_MS);
        } else {
          failed();
        }
      };
      try {
        activeAudio = audio;
        if (buffered && !retried) objectUrl = URL.createObjectURL(buffered);
        audio.onplaying = () => {
          if (!current() || announced) return;
          // A slow download can finish just before the startup deadline.
          // Give the playhead a full interval to advance after audio starts.
          clearTimeout(timer);
          timer = setTimeout(checkProgress, STREAM_WAIT_MS);
          playing();
        };
        audio.onended = ended;
        audio.onerror = failed;
        let startupWait = retried && options.readFullReply ? CAMINO_RETRY_WAIT_MS : STREAM_WAIT_MS;
        if (reuse && index === 0 && !retried) {
          if (saved) audio.currentTime = 0;
          // Count time already spent waiting for a stalled preload. A browser
          // that deferred loading until the tap still gets the full window.
          const since = preparationTimes.get(audio);
          if (since !== undefined && audio.readyState === 0 && audio.networkState === audio.NETWORK_LOADING) {
            startupWait = Math.max(500, STREAM_WAIT_MS - (performance.now() - since));
          }
        } else {
          // Some browsers block third-party media. Retry Camino through
          // our own endpoint, with a distinct URL for a stalled download.
          const retryStream = retried && !local && !buffered;
          if (retryStream && !options.readFullReply) {
            audio.src = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${lang}&client=tw-ob&q=${encodeURIComponent(part)}`;
          } else {
            audio.src = objectUrl || speechEndpoint(part, lang) + (retryStream ? '&retry=' + retries : '');
          }
        }
        audio.playbackRate = options.rate ?? 1;
        timer = setTimeout(checkProgress, startupWait);
        audio.play()?.catch(failed);
      } catch (error) { failed(error); }
    }

    start();
  }

  playChunk(0);
  return true;
}

export function stopSpanishSpeech(): void {
  cancelPlayback?.();
}

export function isSpanishSpeechActive(): boolean {
  return Boolean(cancelPlayback);
}
