// Supabase Edge Function: assess-pronunciation
// Evaluates Spanish pronunciation using Azure AI Speech Pronunciation Assessment REST API.
// Runs on Deno / Supabase Edge Functions with verified session auth, shared DB rate limiting,
// explicit origin CORS allowlist, and sanitized error handling.

const ALLOWED_LOCALES = new Set(["es-ES", "es-MX"]);
const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB maximum audio size
const MIN_AUDIO_BYTES = 200; // Minimum audio byte length
const MAX_TEXT_LENGTH = 500;
const TIMEOUT_MS = 12000;
const RATE_LIMIT_WINDOW_SECONDS = 60;
const MAX_REQUESTS_PER_WINDOW = 15;
const MAX_REQUESTS_PER_IP = 30;

export interface EdgeEnvProvider {
  get(key: string): string | undefined;
}

function getDefaultEnvProvider(): EdgeEnvProvider {
  const denoEnv = (globalThis as { Deno?: { env?: EdgeEnvProvider } })?.Deno?.env;
  if (denoEnv && typeof denoEnv.get === "function") return denoEnv;
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })?.process?.env;
  return {
    get: (k: string) => procEnv?.[k],
  };
}

export function getTrustedEdgeOrigins(env: EdgeEnvProvider = getDefaultEnvProvider()): Set<string> {
  const allowed = new Set<string>([
    "https://espanolapp.vercel.app",
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
  const extra = env.get("ALLOWED_ORIGINS") || "";
  for (const raw of extra.split(",")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore invalid origin
    }
  }
  return allowed;
}

export function buildCorsHeaders(
  req: Request,
  env: EdgeEnvProvider = getDefaultEnvProvider(),
): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const base: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, content-type, accept",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (!origin) return base;
  try {
    const parsed = new URL(origin);
    if (getTrustedEdgeOrigins(env).has(parsed.origin)) {
      base["Access-Control-Allow-Origin"] = parsed.origin;
      base["Access-Control-Allow-Credentials"] = "true";
    }
  } catch {
    // Untrusted/invalid origin omits Allow-Origin
  }
  return base;
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256Bytes(keyBytes: Uint8Array, data: string): Promise<Uint8Array> {
  const keyBuf = keyBytes.slice().buffer as ArrayBuffer;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBuf,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

function extractCookiesMap(req: Request): Record<string, string> {
  const map: Record<string, string> = {};
  const cookieHeader = req.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

export async function verifyEdgeSession(
  req: Request,
  env: EdgeEnvProvider = getDefaultEnvProvider(),
): Promise<{ email: string; role: "player" | "admin" } | null> {
  const cookies = extractCookiesMap(req);
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  const playerToken = cookies["aventura_player_token"] || (bearer.startsWith("v1.") ? bearer : "");
  const playerSecretRaw = (env.get("PLAYER_SESSION_SECRET") || env.get("ADMIN_JWT_SECRET") || "").trim();

  if (playerToken && playerSecretRaw.length >= 16) {
    const parts = playerToken.split(".");
    if (parts.length === 3 && parts[0] === "v1" && parts[1] && parts[2]) {
      try {
        const derivedKey = await hmacSha256Bytes(
          new TextEncoder().encode(playerSecretRaw),
          "aventura-player-session-v1",
        );
        const expectedSig = await hmacSha256Bytes(derivedKey, `v1.${parts[1]}`);
        const providedSig = base64UrlToBytes(parts[2]);
        if (constantTimeBytesEqual(expectedSig, providedSig)) {
          const decodedJson = new TextDecoder().decode(base64UrlToBytes(parts[1]));
          const payload = JSON.parse(decodedJson);
          if (
            payload?.kind === "player-session" &&
            typeof payload?.email === "string" &&
            payload.email.includes("@") &&
            typeof payload?.expiresAt === "number" &&
            Number.isFinite(payload.expiresAt) &&
            Date.now() <= payload.expiresAt
          ) {
            return { email: payload.email.trim().toLowerCase(), role: "player" };
          }
        }
      } catch {
        // Ignore invalid token
      }
    }
  }

  const adminToken = cookies["aventura_admin_token"] || (!bearer.startsWith("v1.") ? bearer : "");
  const adminSecretRaw = (env.get("ADMIN_JWT_SECRET") || "").trim();

  if (adminToken && adminSecretRaw.length >= 16) {
    const parts = adminToken.split(".");
    if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
      try {
        const expectedSig = await hmacSha256Bytes(
          new TextEncoder().encode(adminSecretRaw),
          `${parts[0]}.${parts[1]}`,
        );
        const providedSig = base64UrlToBytes(parts[2]);
        if (constantTimeBytesEqual(expectedSig, providedSig)) {
          const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
          const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
          if (
            header?.alg === "HS256" &&
            header?.typ === "JWT" &&
            payload?.role === "admin" &&
            typeof payload?.email === "string" &&
            typeof payload?.expiresAt === "number" &&
            Number.isFinite(payload.expiresAt) &&
            Date.now() <= payload.expiresAt
          ) {
            return { email: payload.email.trim().toLowerCase(), role: "admin" };
          }
        }
      } catch {
        // Ignore invalid token
      }
    }
  }

  return null;
}

function getTrustedClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp && /^[a-fA-F0-9:.]+$/.test(cfIp.trim())) return cfIp.trim();

  const realIp = req.headers.get("x-real-ip");
  if (realIp && /^[a-fA-F0-9:.]+$/.test(realIp.trim())) return realIp.trim();

  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const firstIp = forwarded.split(",")[0].trim();
    if (/^[a-fA-F0-9:.]+$/.test(firstIp)) return firstIp;
  }

  return "unknown_ip";
}

async function checkEdgeDbRateLimit(
  env: EdgeEnvProvider,
  bucketKey: string,
  apiName: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<{ ok: boolean; allowed: boolean; resetInSeconds: number }> {
  const supabaseUrl = (env.get("SUPABASE_URL") || "").trim().replace(/\/+$/, "");
  const serviceKey = (env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, allowed: false, resetInSeconds: windowSeconds };
  }
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/check_action_rate_limit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": serviceKey,
        "Authorization": `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        p_bucket_key: bucketKey,
        p_api_name: apiName,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds,
      }),
    });
    if (!res.ok) {
      return { ok: false, allowed: false, resetInSeconds: windowSeconds };
    }
    const data = await res.json().catch(() => null);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") {
      return { ok: false, allowed: false, resetInSeconds: windowSeconds };
    }
    return {
      ok: true,
      allowed: row.allowed,
      resetInSeconds: Math.max(1, Number(row.reset_in_seconds ?? windowSeconds)),
    };
  } catch {
    return { ok: false, allowed: false, resetInSeconds: windowSeconds };
  }
}

export interface AzurePronunciationWord {
  word: string;
  accuracyScore: number;
  errorType: "None" | "Mispronunciation" | "Omission" | "Insertion" | string;
  phonemes?: Array<{ phoneme: string; accuracyScore: number }>;
  syllables?: Array<{ syllable: string; accuracyScore: number }>;
}

export interface AssessmentResponse {
  success: boolean;
  provider: "azure";
  locale: "es-ES" | "es-MX";
  recognitionStatus: string;
  displayText?: string;
  scores?: {
    pronunciationScore: number;
    accuracyScore: number;
    fluencyScore: number;
    completenessScore: number;
  };
  words?: AzurePronunciationWord[];
  error?: string;
  errorCode?: string;
  guidance?: string;
}

export interface WavValidationResult {
  isValid: boolean;
  error?: string;
  errorCode?: string;
  numChannels?: number;
  sampleRate?: number;
  bitsPerSample?: number;
  audioFormat?: number;
  dataSize?: number;
}

/**
 * Validates the binary RIFF/WAVE header and all sub-chunks of incoming audio bytes.
 * Strictly verifies uncompressed PCM (format 1), mono (1 channel), 16000 Hz, 16-bit depth,
 * and rejects truncated or malformed chunks before declaring genuine PCM WAV.
 */
export function validateWavHeader(bytes: Uint8Array): WavValidationResult {
  if (bytes.byteLength < 44) {
    return {
      isValid: false,
      error: "El archivo WAV está incompleto o truncado (menos de 44 bytes).",
      errorCode: "TRUNCATED_WAV_HEADER"
    };
  }

  const readAscii = (offset: number, length: number): string => {
    let str = "";
    for (let i = 0; i < length; i++) {
      str += String.fromCharCode(bytes[offset + i]);
    }
    return str;
  };

  const riff = readAscii(0, 4);
  const wave = readAscii(8, 4);
  if (riff !== "RIFF" || wave !== "WAVE") {
    return {
      isValid: false,
      error: "Encabezado RIFF/WAVE no válido.",
      errorCode: "INVALID_WAV_CONTAINER"
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffLength = view.getUint32(4, true);
  if (bytes.byteLength < riffLength + 8) {
    return {
      isValid: false,
      error: `Archivo WAV truncado: el contenedor RIFF declara ${riffLength + 8} bytes pero solo se recibieron ${bytes.byteLength} bytes.`,
      errorCode: "TRUNCATED_WAV_FILE"
    };
  }

  let offset = 12;
  let hasFmt = false;
  let isPcm = false;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let hasData = false;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);

    if (offset + 8 + chunkSize > bytes.byteLength) {
      return {
        isValid: false,
        error: `Archivo WAV truncado: el subfragmento "${chunkId}" declara ${chunkSize} bytes pero solo quedan ${bytes.byteLength - offset - 8} bytes.`,
        errorCode: "TRUNCATED_WAV_CHUNK"
      };
    }

    if (chunkId === "fmt ") {
      hasFmt = true;
      if (chunkSize < 16) {
        return {
          isValid: false,
          error: 'Subfragmento "fmt " de WAV demasiado corto (menos de 16 bytes).',
          errorCode: "MALFORMED_WAV_HEADER"
        };
      }
      const audioFormat = view.getUint16(offset + 8, true);
      isPcm = audioFormat === 1; // 1 = WAVE_FORMAT_PCM
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);

      if (!isPcm) {
        return {
          isValid: false,
          error: `Formato de audio WAV no compatible (etiqueta: ${audioFormat}). Azure Pronunciation Assessment requiere PCM lineal (formato 1).`,
          errorCode: "UNSUPPORTED_WAV_ENCODING",
          audioFormat,
          numChannels,
          sampleRate,
          bitsPerSample
        };
      }

      if (numChannels !== 1) {
        return {
          isValid: false,
          error: `Número de canales WAV no admitido (${numChannels}). Azure Pronunciation Assessment requiere audio mono (1 canal).`,
          errorCode: "UNSUPPORTED_CHANNEL_COUNT",
          numChannels,
          sampleRate,
          bitsPerSample
        };
      }

      if (sampleRate !== 16000) {
        return {
          isValid: false,
          error: `Frecuencia de muestreo WAV no admitida (${sampleRate} Hz). Azure Pronunciation Assessment requiere exactamente 16000 Hz.`,
          errorCode: "UNSUPPORTED_SAMPLE_RATE",
          numChannels,
          sampleRate,
          bitsPerSample
        };
      }

      if (bitsPerSample !== 16) {
        return {
          isValid: false,
          error: `Profundidad de bits WAV no admitida (${bitsPerSample}-bit). Azure Pronunciation Assessment requiere exactamente PCM de 16 bits.`,
          errorCode: "UNSUPPORTED_BIT_DEPTH",
          numChannels,
          sampleRate,
          bitsPerSample
        };
      }
    } else if (chunkId === "data") {
      hasData = true;
      dataSize = chunkSize;

      if (dataSize <= 0) {
        return {
          isValid: false,
          error: "El subfragmento de datos WAV está vacío (0 muestras de audio).",
          errorCode: "EMPTY_AUDIO"
        };
      }

      if (bitsPerSample === 16 && dataSize % 2 !== 0) {
        return {
          isValid: false,
          error: "Tamaño de subfragmento de datos WAV incongruente para audio de 16 bits (número impar de bytes).",
          errorCode: "MALFORMED_WAV_DATA"
        };
      }
    }

    offset += 8 + chunkSize;
    if (chunkSize % 2 !== 0) {
      offset += 1; // 16-bit word alignment
    }
  }

  if (!hasFmt || !hasData) {
    return {
      isValid: false,
      error: 'Estructura WAV incompleta: falta el subfragmento "fmt " o "data".',
      errorCode: "MALFORMED_WAV_HEADER"
    };
  }

  return {
    isValid: true,
    numChannels,
    sampleRate,
    bitsPerSample,
    dataSize
  };
}

export async function handlePronunciationRequest(
  req: Request,
  env: EdgeEnvProvider = getDefaultEnvProvider(),
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(req, env);

  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin");
    if (origin && !corsHeaders["Access-Control-Allow-Origin"]) {
      return new Response(null, { status: 403, headers: corsHeaders });
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ success: false, error: "Method not allowed. Use POST.", errorCode: "METHOD_NOT_ALLOWED" }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  // Require cryptographically verified session (never trust unverified Bearer strings)
  const verifiedUser = await verifyEdgeSession(req, env);
  if (!verifiedUser) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Authentication required for pronunciation assessment.",
        errorCode: "UNAUTHENTICATED"
      }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  // Early content-length check to prevent buffer overflow attacks
  const rawContentLength = req.headers.get("content-length");
  if (rawContentLength) {
    const contentLength = parseInt(rawContentLength, 10);
    if (!isNaN(contentLength) && contentLength > MAX_AUDIO_BYTES + 8192) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Request payload (${(contentLength / 1024 / 1024).toFixed(1)}MB) exceeds limit of ${MAX_AUDIO_BYTES / 1024 / 1024}MB.`,
          errorCode: "PAYLOAD_TOO_LARGE"
        }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
  }

  // Enforce atomic database-backed per-user and per-IP rate limiting (fail closed if unavailable)
  const clientIp = getTrustedClientIp(req);
  const [userRl, ipRl] = await Promise.all([
    checkEdgeDbRateLimit(
      env,
      `pron_user:${verifiedUser.email}`,
      "pronunciation_user",
      MAX_REQUESTS_PER_WINDOW,
      RATE_LIMIT_WINDOW_SECONDS,
    ),
    checkEdgeDbRateLimit(
      env,
      `pron_ip:${clientIp}`,
      "pronunciation_ip",
      MAX_REQUESTS_PER_IP,
      RATE_LIMIT_WINDOW_SECONDS,
    ),
  ]);

  if (!userRl.ok || !ipRl.ok) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Rate limit service temporarily unavailable.",
        errorCode: "RATE_LIMIT_UNAVAILABLE"
      }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (!userRl.allowed || !ipRl.allowed) {
    const resetSec = Math.max(userRl.resetInSeconds, ipRl.resetInSeconds);
    return new Response(
      JSON.stringify({
        success: false,
        error: "Rate limit exceeded. Please wait a minute before retrying.",
        errorCode: "RATE_LIMITED",
        guidance: "Has realizado demasiadas solicitudes seguidas. Espera un momento antes de volver a intentarlo."
      }),
      {
        status: 429,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
          "Retry-After": String(resetSec),
        },
      }
    );
  }

  // Check Azure server-side configuration
  const azureKey = env.get("AZURE_SPEECH_KEY");
  const azureRegion = env.get("AZURE_SPEECH_REGION") || "eastus";

  if (!azureKey) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Azure Speech credentials are not configured on the server.",
        errorCode: "AZURE_NOT_CONFIGURED",
        guidance: "El servicio de evaluación Azure Speech no está configurado en el servidor. Usa el modo local aproximado."
      }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Invalid Content-Type. Expected multipart/form-data.",
          errorCode: "INVALID_CONTENT_TYPE"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Stream request body with strict size enforcement before full buffering
    let totalBytes = 0;
    const bodyChunks: Uint8Array[] = [];
    if (req.body) {
      const reader = req.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_AUDIO_BYTES + 8192) {
            reader.cancel();
            return new Response(
              JSON.stringify({
                success: false,
                error: `Request stream exceeded maximum size limit of ${MAX_AUDIO_BYTES / 1024 / 1024}MB.`,
                errorCode: "PAYLOAD_TOO_LARGE"
              }),
              { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
          bodyChunks.push(value);
        }
      }
    }

    const totalBuffer = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of bodyChunks) {
      totalBuffer.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const bufferedReq = new Request(req.url, {
      method: "POST",
      headers: req.headers,
      body: totalBuffer
    });

    const formData = await bufferedReq.formData();
    const audioEntry = formData.get("audio") as unknown as { arrayBuffer?: () => Promise<ArrayBuffer> } | string | null;
    const referenceTextRaw = formData.get("referenceText");
    const localeRaw = formData.get("locale");

    if (!audioEntry || typeof audioEntry === "string" || typeof audioEntry.arrayBuffer !== "function") {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Missing or invalid 'audio' file in form data.",
          errorCode: "MISSING_AUDIO"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!referenceTextRaw || typeof referenceTextRaw !== "string" || referenceTextRaw.trim().length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Missing or empty 'referenceText' parameter.",
          errorCode: "MISSING_REFERENCE_TEXT"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const referenceText = referenceTextRaw.trim();
    if (referenceText.length > MAX_TEXT_LENGTH) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Reference text exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`,
          errorCode: "TEXT_TOO_LONG"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const locale = (typeof localeRaw === "string" ? localeRaw.trim() : "es-ES") as "es-ES" | "es-MX";
    if (!ALLOWED_LOCALES.has(locale)) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Unsupported locale '${locale}'. Supported Spanish locales are 'es-ES' and 'es-MX'.`,
          errorCode: "INVALID_LOCALE"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const audioBytes = new Uint8Array(await audioEntry.arrayBuffer());
    if (audioBytes.byteLength < MIN_AUDIO_BYTES) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Audio recording is empty or too short to contain speech.",
          errorCode: "EMPTY_AUDIO",
          guidance: "El micrófono no capturó audio suficiente. Asegúrate de hablar claramente cerca del micrófono."
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (audioBytes.byteLength > MAX_AUDIO_BYTES) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Audio file size (${(audioBytes.byteLength / 1024 / 1024).toFixed(1)}MB) exceeds limit of ${MAX_AUDIO_BYTES / 1024 / 1024}MB.`,
          errorCode: "AUDIO_TOO_LARGE"
        }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Inspect magic bytes to strictly verify audio container
    // Never claim audio is WAV if it is not genuine RIFF WAV!
    const isRiffWav = audioBytes.byteLength >= 12 &&
      audioBytes[0] === 0x52 && audioBytes[1] === 0x49 && audioBytes[2] === 0x46 && audioBytes[3] === 0x46 && // 'RIFF'
      audioBytes[8] === 0x57 && audioBytes[9] === 0x41 && audioBytes[10] === 0x56 && audioBytes[11] === 0x45;  // 'WAVE'

    const isOggOpus = audioBytes.byteLength >= 4 &&
      audioBytes[0] === 0x4f && audioBytes[1] === 0x67 && audioBytes[2] === 0x67 && audioBytes[3] === 0x53; // 'OggS'

    const isWebm = audioBytes.byteLength >= 4 &&
      audioBytes[0] === 0x1a && audioBytes[1] === 0x45 && audioBytes[2] === 0xdf && audioBytes[3] === 0xa3; // EBML / WebM

    let audioContentType = "";
    if (isRiffWav) {
      const wavValidation = validateWavHeader(audioBytes);
      if (!wavValidation.isValid) {
        return new Response(
          JSON.stringify({
            success: false,
            error: wavValidation.error || "Archivo WAV no compatible o malformado.",
            errorCode: wavValidation.errorCode || "INVALID_WAV_FORMAT",
            guidance: "El archivo WAV debe ser PCM lineal de 16-bit, 16000 Hz y mono (1 canal)."
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      // Documented content type for genuine 16 kHz, mono, 16-bit PCM WAV
      audioContentType = "audio/wav; codecs=audio/pcm; samplerate=16000";
    } else if (isOggOpus) {
      audioContentType = "audio/ogg; codecs=opus";
    } else if (isWebm) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "El formato WebM directo no es admitido por la API REST de Azure Speech. Debe convertirse a WAV 16kHz mono.",
          errorCode: "UNSUPPORTED_AUDIO_FORMAT",
          guidance: "Formato de audio no compatible. Asegúrate de que el conversor a WAV esté activo en tu navegador."
        }),
        { status: 415, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } else {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Formato de audio no reconocido o dañado. Se requiere WAV PCM o OGG Opus genuino.",
          errorCode: "INVALID_AUDIO_FORMAT"
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Build official Azure Pronunciation Assessment configuration
    // (ScenarioId omitted as required by official documentation unless valid GUID is supplied)
    const assessmentConfig = {
      ReferenceText: referenceText,
      GradingSystem: "HundredMark",
      Granularity: "Phoneme",
      Dimension: "Comprehensive",
      EnableMiscue: true
    };

    // Base64 encode JSON configuration for header
    const configJson = JSON.stringify(assessmentConfig);
    const configBase64 = btoa(unescape(encodeURIComponent(configJson)));

    // Azure Speech Pronunciation Assessment REST endpoint with format=detailed
    const azureEndpoint = `https://${azureRegion}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${locale}&format=detailed`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

    let azureRes: Response;
    try {
      azureRes = await fetch(azureEndpoint, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": azureKey,
          "Pronunciation-Assessment": configBase64,
          "Content-Type": audioContentType,
          "Accept": "application/json",
        },
        body: audioBytes,
        signal: controller.signal,
      });
    } catch (fetchErr: unknown) {
      clearTimeout(timeoutId);
      const isAbort = (fetchErr as { name?: string })?.name === "AbortError";
      return new Response(
        JSON.stringify({
          success: false,
          error: isAbort ? "Azure Speech request timed out." : "Network failure contacting Azure Speech service.",
          errorCode: isAbort ? "TIMEOUT" : "PROVIDER_NETWORK_ERROR",
          guidance: "Tiempo de espera agotado o error de conexión con Azure. Prueba de nuevo en unos segundos."
        }),
        { status: isAbort ? 504 : 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } finally {
      clearTimeout(timeoutId);
    }

    // Handle provider status errors (never expose raw upstream Azure error payloads)
    if (!azureRes.ok) {
      let errorCode = "AZURE_ERROR";
      let errorMsg = `Azure Speech returned HTTP ${azureRes.status}`;
      let guidance = "Ocurrió un error en el proveedor de evaluación de voz.";

      if (azureRes.status === 401) {
        errorCode = "AZURE_UNAUTHORIZED";
        errorMsg = "Azure Speech service authentication failed.";
        guidance = "Error de autenticación con el servicio de voz.";
      } else if (azureRes.status === 403) {
        errorCode = "AZURE_QUOTA_EXCEEDED";
        errorMsg = "Azure Speech resource limit or quota exceeded.";
        guidance = "Límite de cuota del servicio Azure alcanzado temporalmente.";
      } else if (azureRes.status === 429) {
        errorCode = "AZURE_RATE_LIMITED";
        errorMsg = "Azure Speech rate limit exceeded.";
        guidance = "Demasiadas peticiones simultáneas a Azure. Espera un momento.";
      } else if (azureRes.status === 400) {
        errorCode = "AZURE_BAD_AUDIO";
        errorMsg = "Azure rejected the submitted audio payload.";
        guidance = "Formato de audio no reconocido por Azure. Habla claro y prueba grabar de nuevo.";
      }

      return new Response(
        JSON.stringify({
          success: false,
          error: errorMsg,
          errorCode,
          guidance,
          providerStatus: azureRes.status
        }),
        { status: azureRes.status >= 500 ? 502 : azureRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const azureData = await azureRes.json();
    const recognitionStatus = azureData.RecognitionStatus || "Unknown";

    // Handle non-success recognition status
    if (recognitionStatus === "InitialSilenceTimeout" || recognitionStatus === "NoMatch" || recognitionStatus === "BabbleTimeout") {
      const isSilence = recognitionStatus === "InitialSilenceTimeout";
      const guidance = isSilence
        ? "No se detectó voz al inicio de la grabación. Pulsa el botón y habla inmediatamente."
        : "Se detectó ruido o voz poco clara. Acércate al micrófono en un lugar silencioso e inténtalo de nuevo.";

      return new Response(
        JSON.stringify({
          success: false,
          provider: "azure",
          locale,
          recognitionStatus,
          error: isSilence ? "No speech detected (silence timeout)." : "No speech recognized (unclear audio).",
          errorCode: isSilence ? "INITIAL_SILENCE_TIMEOUT" : "NO_SPEECH_DETECTED",
          guidance,
          words: []
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Process NBest[0] assessment result from detailed format
    const bestResult = azureData.NBest?.[0];
    const assessment = bestResult?.PronunciationAssessment;

    if (!assessment) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Azure recognized speech but did not return pronunciation assessment metrics.",
          errorCode: "NO_ASSESSMENT_METRICS",
          recognitionStatus,
          displayText: azureData.DisplayText
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const words: AzurePronunciationWord[] = (bestResult.Words || []).map((w: any) => {
      const wAssessment = w.PronunciationAssessment || {};
      const phonemes = (w.Phonemes || []).map((p: any) => ({
        phoneme: p.Phoneme,
        accuracyScore: Math.round(p.PronunciationAssessment?.AccuracyScore ?? 0)
      }));
      const syllables = (w.Syllables || []).map((s: any) => ({
        syllable: s.Syllable,
        accuracyScore: Math.round(s.PronunciationAssessment?.AccuracyScore ?? 0)
      }));

      return {
        word: w.Word,
        accuracyScore: Math.round(wAssessment.AccuracyScore ?? 0),
        errorType: wAssessment.ErrorType || "None",
        phonemes: phonemes.length > 0 ? phonemes : undefined,
        syllables: syllables.length > 0 ? syllables : undefined
      };
    });

    const responsePayload: AssessmentResponse = {
      success: true,
      provider: "azure",
      locale,
      recognitionStatus,
      displayText: bestResult.Display || azureData.DisplayText,
      scores: {
        pronunciationScore: Math.round(assessment.PronScore ?? 0),
        accuracyScore: Math.round(assessment.AccuracyScore ?? 0),
        fluencyScore: Math.round(assessment.FluencyScore ?? 0),
        completenessScore: Math.round(assessment.CompletenessScore ?? 0)
      },
      words
    };

    return new Response(
      JSON.stringify(responsePayload),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Unable to process pronunciation assessment request.",
        errorCode: "INTERNAL_SERVER_ERROR"
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response> | Response) => void } }).Deno;
if (denoRuntime && typeof denoRuntime.serve === "function") {
  denoRuntime.serve((req: Request) => handlePronunciationRequest(req));
}
