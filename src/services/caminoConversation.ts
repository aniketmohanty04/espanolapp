import type { CaminoChatMessage } from './geminiService';

interface Turn {
  sender: 'user' | 'tutor' | 'camino';
  text: string;
  spanishText?: string;
  englishText?: string;
  failed?: boolean;
}

// The proxy appends the current prompt separately. Only send completed pairs,
// excluding welcome cards, errors and the questions that failed.
export function caminoHistory(messages: Turn[]): CaminoChatMessage[] {
  const history: CaminoChatMessage[] = [];
  for (let i = messages.length - 1; i > 0 && history.length < 6; i--) {
    const question = messages[i - 1];
    const answer = messages[i];
    if (question.sender !== 'user' || answer.sender === 'user' || answer.failed) continue;
    history.unshift(
      { role: 'user', text: question.text },
      { role: 'model', text: [answer.text, answer.spanishText, answer.englishText].filter(Boolean).join('\n') }
    );
  }
  return history;
}

// null means a different intent. An empty string means the phrase is missing.
export function translationTarget(input: string): string | null {
  const q = input.trim().replace(/^[¿¡]/, '').replace(/[.!?]+$/, '').trim();
  const match = q.match(/^(?:(?:please|tell me|can you|could you|por favor)\s+)*(?:translate|traduce|traducir|traducci[oó]n de|how (?:do (?:you|i)|can i|to) say|c[oó]mo (?:se dice|digo))\b\s*[:,-]?\s*(.*)$/iu)
    ?? q.match(/^what(?: is|'s) (.+\s+(?:in|en) (?:spanish|espa[nñ]ol|english|ingl[eé]s))$/iu);
  if (!match) return null;
  return match[1]
    .replace(/^(?:in|into|to|en|al|a) (?:spanish|espa[nñ]ol|english|ingl[eé]s)[,:]?(?:\s+|$)/iu, '')
    .replace(/\s+(?:in|into|to|en|al|a) (?:spanish|espa[nñ]ol|english|ingl[eé]s)$/iu, '')
    .trim().replace(/^["'“‘«](.*)["'”’»]$/u, '$1').trim();
}

export function referencesPreviousTurn(target: string) {
  return /^(?:it|that|this|those|that one|the last (?:one|sentence)|eso|esto|lo anterior)$/i.test(target);
}
