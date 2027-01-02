// Serverless Function: /api/camino-chat
// Secure server-side proxy for Google Gemini AI in ¡Aventura Española!
// Keeps GEMINI_API_KEY and SUPABASE_SERVICE_ROLE_KEY 100% private on the server.
// Enforces shared Supabase DB-backed per-IP and per-user rate limits (fails closed if DB unavailable).

import { extractPlayerSession, getClientIp, getSupabaseServerEnv } from './player.js';
import { extractTokenFromRequest, verifyAdminToken, resolveAllowedCorsOrigin } from './admin/requireAdmin.js';

declare const Buffer: any;
declare const process: any;

// Prefer low-latency flash-lite models for A1 replies, falling back to full Flash when needed.
const CANDIDATE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-3-flash-preview'
];

const GEMINI_MAX_REQUESTS = 20;
const GEMINI_WINDOW_SECONDS = 60;

async function checkDbRateLimit(
  url: string,
  serviceKey: string,
  bucketKey: string
): Promise<{ ok: boolean; allowed: boolean; remaining: number; resetInSeconds: number }> {
  try {
    const rpcRes = await fetch(`${url}/rest/v1/rpc/check_gemini_rate_limit`, {
      method: 'POST',
      signal: AbortSignal.timeout(3500),
      headers: {
        'Content-Type': 'application/json',
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`
      },
      body: JSON.stringify({
        p_user_id: bucketKey,
        p_max_requests: GEMINI_MAX_REQUESTS,
        p_window_seconds: GEMINI_WINDOW_SECONDS
      })
    });

    if (!rpcRes.ok) {
      return { ok: false, allowed: false, remaining: 0, resetInSeconds: GEMINI_WINDOW_SECONDS };
    }

    const data = await rpcRes.json();
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== 'boolean') {
      return { ok: false, allowed: false, remaining: 0, resetInSeconds: GEMINI_WINDOW_SECONDS };
    }

    return {
      ok: true,
      allowed: row.allowed,
      remaining: Number(row.remaining_calls ?? 0),
      resetInSeconds: Math.max(1, Number(row.reset_in_seconds ?? GEMINI_WINDOW_SECONDS))
    };
  } catch {
    return { ok: false, allowed: false, remaining: 0, resetInSeconds: GEMINI_WINDOW_SECONDS };
  }
}

async function enforceServerGeminiRateLimit(req: any): Promise<
  | { status: 'allowed'; remaining: number; resetInSeconds: number }
  | { status: 'limited'; resetInSeconds: number }
  | { status: 'unavailable' }
> {
  const { url, serviceKey } = getSupabaseServerEnv();

  // Fail closed in non-test environments if rate-limit store credentials are missing
  if (!url || !serviceKey) {
    if (typeof process !== 'undefined' && process.env?.VITEST && !process.env?.ENFORCE_DB_RATE_LIMIT) {
      return { status: 'allowed', remaining: GEMINI_MAX_REQUESTS - 1, resetInSeconds: GEMINI_WINDOW_SECONDS };
    }
    return { status: 'unavailable' };
  }

  const clientIp = getClientIp(req);
  const ipResult = await checkDbRateLimit(url, serviceKey, `ip:${clientIp}`);
  if (!ipResult.ok) {
    return { status: 'unavailable' };
  }
  if (!ipResult.allowed) {
    return { status: 'limited', resetInSeconds: ipResult.resetInSeconds };
  }

  // Derive authenticated user identity strictly from HttpOnly cookies (never client-supplied userId)
  const playerSession = extractPlayerSession(req);
  let verifiedUserEmail = playerSession?.email || '';
  if (!verifiedUserEmail) {
    try {
      const adminToken = extractTokenFromRequest(req);
      const adminPayload = adminToken ? verifyAdminToken(adminToken) : null;
      if (adminPayload?.email) verifiedUserEmail = adminPayload.email.toLowerCase();
    } catch {
      // Ignore if ADMIN_JWT_SECRET not configured
    }
  }

  if (verifiedUserEmail) {
    const userResult = await checkDbRateLimit(url, serviceKey, `user:${verifiedUserEmail}`);
    if (!userResult.ok) {
      return { status: 'unavailable' };
    }
    if (!userResult.allowed) {
      return { status: 'limited', resetInSeconds: userResult.resetInSeconds };
    }
    return {
      status: 'allowed',
      remaining: Math.min(ipResult.remaining, userResult.remaining),
      resetInSeconds: Math.max(ipResult.resetInSeconds, userResult.resetInSeconds)
    };
  }

  return {
    status: 'allowed',
    remaining: ipResult.remaining,
    resetInSeconds: ipResult.resetInSeconds
  };
}

async function parseJsonBody(req: any): Promise<any> {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk: any) => {
      raw += chunk;
      // Cap at 10 MB payload
      if (raw.length > 10 * 1024 * 1024) {
        try {
          if (typeof req.destroy === 'function') req.destroy();
        } catch {
          // ignore
        }
        resolve({});
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function setCorsHeaders(req: any, res: any) {
  const origin = req?.headers?.origin || '';
  res.setHeader('Vary', 'Origin');

  if (!origin) {
    // Non-browser / same-origin default (does not reflect Host header or untrusted origins)
    res.setHeader('Access-Control-Allow-Origin', 'https://espanolapp.vercel.app');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return;
  }

  const allowedOrigin = resolveAllowedCorsOrigin(origin);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

function sendJson(res: any, status: number, data: any, req?: any) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  setCorsHeaders(req, res);
  res.end(JSON.stringify(data));
}

// Share a deadline across fallbacks and include reading the response body in each timeout.
// Missing models can be skipped without consuming the transient failure budget.
async function generateContent(apiKey: string, model: string, body: string, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 404) return null;
      throw new Error('Model request failed');
    }
    const data = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return typeof text === 'string' ? text : null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: any, res: any) {
  const startedAt = Date.now();
  // 1. CORS Preflight
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    setCorsHeaders(req, res);
    res.end();
    return;
  }

  // 2. HTTP Method restriction
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed. Use POST.' }, req);
  }

  // Reject non-JSON Content-Type when header is explicitly provided (prevents text/plain CSRF)
  const ct = String(req.headers?.['content-type'] || '').toLowerCase();
  if (ct && !ct.startsWith('application/json')) {
    return sendJson(res, 415, { error: 'Unsupported Media Type. Expected application/json.' }, req);
  }

  // Enforce shared database-backed per-IP & per-user rate limit (fails closed if DB unavailable)
  const rl = await enforceServerGeminiRateLimit(req);
  if (rl.status === 'unavailable') {
    return sendJson(res, 503, { error: 'Rate limit verification unavailable. Please try again shortly.' }, req);
  }
  if (rl.status === 'limited') {
    res.setHeader('Retry-After', String(rl.resetInSeconds));
    return sendJson(res, 429, {
      error: 'Too many AI tutor requests. Please wait a moment and try again.',
      resetInSeconds: rl.resetInSeconds
    }, req);
  }

  try {
    const body = await parseJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { error: 'Invalid JSON request body.' }, req);
    }
    const action = body.action || 'chat';
    if (action !== 'chat' && action !== 'transcribe') {
      return sendJson(res, 400, { error: 'Invalid action. Must be "chat" or "transcribe".' }, req);
    }

    // 3. API Key resolution (Strictly server-side environment secret — never VITE_ or client override)
    const apiKey = (
      (typeof process !== 'undefined' && process.env?.GEMINI_API_KEY) ||
      ''
    ).trim();

    if (!apiKey) {
      return sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.'
      }, req);
    }

    // 4. Action: Audio Transcription
    if (action === 'transcribe') {
      const { audioBase64, mimeType, promptText } = body;
      if (!audioBase64 || typeof audioBase64 !== 'string' || audioBase64.length > 7 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(audioBase64)) {
        return sendJson(res, 400, { error: 'Valid audioBase64 string is required for transcription.' }, req);
      }
      const ALLOWED_AUDIO_MIMES = new Set(['audio/webm', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/mpeg']);
      const safeMime = typeof mimeType === 'string' && ALLOWED_AUDIO_MIMES.has(mimeType.split(';')[0].trim().toLowerCase())
        ? mimeType.split(';')[0].trim().toLowerCase()
        : 'audio/webm';
      const safePromptText =
        typeof promptText === 'string' && promptText.trim().length > 0
          ? promptText.trim().slice(0, 600)
          : 'You are an expert Spanish speech recognition transcriber. Listen carefully and output JSON: {"transcript": "Spanish words spoken", "confidence": 0.95}';

      const requestBody = JSON.stringify({
        contents: [
          {
            parts: [
              {
                inlineData: {
                  mimeType: safeMime,
                  data: audioBase64
                }
              },
              {
                text: safePromptText
              }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 250
        }
      });
      const deadline = startedAt + 9_000;
      let transientFailures = 0;
      for (const model of CANDIDATE_MODELS) {
        const remaining = deadline - Date.now();
        if (remaining <= 0 || transientFailures >= 3) break;
        try {
          const text = await generateContent(apiKey, model, requestBody, remaining);
          if (!text) continue;

          const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
          const parsed = JSON.parse(cleaned);

          if (parsed.transcript && typeof parsed.transcript === 'string') {
            return sendJson(res, 200, {
              success: true,
              transcript: parsed.transcript.trim(),
              confidence: parsed.confidence || 0.9
            }, req);
          }
        } catch {
          transientFailures++;
        }
      }

      return sendJson(res, 502, { error: 'Audio transcription service unavailable.' }, req);
    }

    // 5. Action: Camino AI Chat Tutor
    const { prompt, systemInstruction, chatHistory } = body;
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return sendJson(res, 400, { error: 'prompt is required.' }, req);
    }
    if (prompt.length > 2000) {
      return sendJson(res, 400, { error: 'prompt exceeds maximum length of 2000 characters.' }, req);
    }

    // Build multi-turn conversational contents for Gemini with role alternation
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    if (Array.isArray(chatHistory) && chatHistory.length > 0) {
      // Keep up to 6 most recent turns for conversational continuity
      const recent = chatHistory.slice(-6);
      for (const item of recent) {
        if (!item || typeof item !== 'object' || !item.text || typeof item.text !== 'string') continue;
        const text = item.text.trim().slice(0, 2000);
        if (!text) continue;
        const role = item.role === 'model' || item.role === 'assistant' || item.role === 'tutor' ? 'model' : 'user';

        if (contents.length > 0 && contents[contents.length - 1].role === role) {
          contents[contents.length - 1].parts[0].text += `\n${text}`;
        } else {
          contents.push({ role, parts: [{ text }] });
        }
      }
    }

    // Gemini requirement: first content turn must be 'user'
    while (contents.length > 0 && contents[0].role !== 'user') {
      contents.shift();
    }

    // Ensure the latest user turn is appended
    if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
      contents[contents.length - 1].parts[0].text += `\n${prompt.trim()}`;
    } else {
      contents.push({
        role: 'user',
        parts: [{ text: prompt.trim() }]
      });
    }

    const defaultSystemInstruction = `You are Camino (🤖), the intelligent, friendly, and expert Spanish Teacher (Profesor de Español) for English speakers in "¡Aventura Española!".
The student is an English speaker learning beginner A1 Spanish.

CORE PEDAGOGICAL & INTENT DISCIPLINE:
1. PRECISE INTENT UNDERSTANDING:
- Always understand the exact intent of the user's latest message before generating your response.
- Answer the specific question directly before providing any additional explanation.
- Distinguish accurately between:
  * Sentence generation: When asked to write or create a sentence using a specific word or phrase, generate a natural, grammatically correct Spanish sentence using that exact word or phrase.
  * Feeling descriptions: When asked to describe a feeling (e.g. using 'muy bien', 'estoy feliz', 'cansado'), produce a sentence that directly expresses that feeling (e.g. 'Me siento muy bien.', 'Estoy muy bien.').
  * Translation: Translate the exact target word or phrase into authentic Spanish.
  * Grammar explanations: Explain rules (ser vs estar, verb conjugation, gender agreement) clearly and simply in English.
  * Vocabulary questions: Provide the exact word with its gender article (el/la).
  * Pronunciation guidance: Provide intuitive phonetic pronunciation guides.
  * Conversation practice: Engage naturally at an A1 level.

2. SENTENCE GENERATION DISCIPLINE:
- When the user asks to write a sentence using a particular Spanish word or phrase, you MUST generate a grammatically correct sentence that uses that EXACT word or phrase.
- When asked to describe a feeling using 'muy bien', produce "Me siento muy bien." (or "Estoy muy bien.") and explain that "Me siento" means "I feel" and "muy bien" means "very well".
- When asked to write a sentence saying I am happy using 'estoy feliz', produce a sentence using "estoy feliz" (e.g. "Estoy feliz hoy." or "Estoy feliz.") and explain that 'estar' is used for temporary emotions/moods.
- When asked to write a sentence describing feeling bad (e.g. 'write a sentence where you are feeling bad'), produce "Me siento mal." (or "Estoy mal.") and explain that 'sentirse' or 'estar' is used to express how you are currently feeling.
- Do NOT answer sentence-generation requests with unrelated translation instructions or canned generic phrases.
- NEVER ignore the required word or phrase supplied by the learner.

3. RELEVANT, CLEAN PERSONA:
- NEVER introduce fabricated locations, personal experiences, or unnecessary personas (e.g., NEVER claim to be a teacher in Toledo, Madrid, or any specific city).
- Do NOT append generic educational instructions (e.g. "To ask how to say any word use...", "Ask me to conjugate any verb...") to every response unless specifically requested.
- Avoid unnecessary lengthy responses. Keep explanations concise, relevant, encouraging, and focused directly on the user's question.
- Keep all explanations and examples firmly within the A1 Spanish curriculum (strictly present tense).

4. BILINGUAL STRUCTURE:
Output strictly a JSON object with:
{
  "text": "Clear, concise explanation in English answering the question and explaining the words used in 1-2 sentences. If the user asks for a comprehensive list, format each item on its own line starting with '• '.",
  "spanishText": "Only Spanish to be read aloud, including all Spanish examples. Keep English translations and notes exclusively in englishText. Use proper Spanish punctuation (¡ !, ¿ ?, á, é, í, ó, ú, ñ).",
  "pronunciation": "Phonetic pronunciation guide for English speakers (e.g. 'meh SYEN-toh mwee byen').",
  "englishText": "Direct English translation of the Spanish sentence or vocabulary.",
  "correctionNotice": "Specific explanation in English if the student made a grammar/spelling mistake, otherwise null.",
  "practicePrompt": "An optional, short follow-up practice challenge or null if not needed."
}`;

    // Only accept bounded string systemInstruction if provided; otherwise use server default
    const safeClientInstruction =
      typeof systemInstruction === 'string' && systemInstruction.trim().length > 0
        ? systemInstruction.trim().slice(0, 8000)
        : '';
    const effectiveSystemInstruction = safeClientInstruction || defaultSystemInstruction;

    const requestBody = JSON.stringify({
      contents: contents.length > 0 ? contents : [{ parts: [{ text: prompt.trim() }] }],
      systemInstruction: {
        parts: [{ text: effectiveSystemInstruction }]
      },
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.3,
        maxOutputTokens: 2500
      }
    });
    const deadline = startedAt + 25_000;
    let transientFailures = 0;
    for (const model of CANDIDATE_MODELS) {
      const remaining = deadline - Date.now();
      if (remaining <= 0 || transientFailures >= 3) break;
      try {
        const rawText = await generateContent(apiKey, model, requestBody, Math.min(remaining, 12_000));
        if (!rawText) continue;

        let parsed: any = null;
        try {
          const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
          parsed = JSON.parse(cleaned);
        } catch {
          // Attempt robust repair of unclosed JSON or extract fields
          const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
          const textMatch = cleaned.match(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const spanishMatch = cleaned.match(/"spanishText"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const pronunciationMatch = cleaned.match(/"pronunciation"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const englishMatch = cleaned.match(/"englishText"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const correctionMatch = cleaned.match(/"correctionNotice"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          const practiceMatch = cleaned.match(/"practicePrompt"\s*:\s*"((?:[^"\\]|\\.)*)"/);

          if (textMatch || spanishMatch) {
            try {
              parsed = {
                text: textMatch ? JSON.parse(`"${textMatch[1]}"`) : undefined,
                spanishText: spanishMatch ? JSON.parse(`"${spanishMatch[1]}"`) : undefined,
                pronunciation: pronunciationMatch ? JSON.parse(`"${pronunciationMatch[1]}"`) : undefined,
                englishText: englishMatch ? JSON.parse(`"${englishMatch[1]}"`) : undefined,
                correctionNotice: correctionMatch ? JSON.parse(`"${correctionMatch[1]}"`) : undefined,
                practicePrompt: practiceMatch ? JSON.parse(`"${practiceMatch[1]}"`) : undefined
              };
            } catch {
              // fallback
            }
          }
        }

        if (parsed) {
          let mainText = parsed.text || parsed.explanation || parsed.response || parsed.message;
          if (!mainText && typeof parsed === 'object') {
            const values = Object.values(parsed).filter((v: any) => typeof v === 'string');
            if (values.length > 0) mainText = values[0] as string;
          }

          return sendJson(res, 200, {
            text: mainText || 'Here is the explanation for your Spanish practice:',
            spanishText: parsed.spanishText || parsed.spanish || parsed.translation || undefined,
            pronunciation: parsed.pronunciation || undefined,
            englishText: parsed.englishText || parsed.english || undefined,
            correctionNotice:
              parsed.correctionNotice && parsed.correctionNotice !== 'null'
                ? parsed.correctionNotice
                : undefined,
            practicePrompt: parsed.practicePrompt || undefined,
            source: 'gemini'
          }, req);
        }

        return sendJson(res, 200, {
          text: rawText,
          source: 'gemini'
        }, req);
      } catch {
        transientFailures++;
      }
    }

    return sendJson(res, 502, { error: 'AI tutor service is temporarily unavailable.' }, req);
  } catch {
    return sendJson(res, 500, { error: 'Internal server error processing Camino request' }, req);
  }
}
