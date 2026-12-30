// Bank prompts include their passage for speech. Teacher edits may only contain the question.
export function visibleQuestionPrompt(prompt: string, passage?: string) {
  return passage && prompt.startsWith(passage) ? prompt.slice(passage.length).trim() || prompt : prompt;
}
