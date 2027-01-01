// Serverless Function: /api/spanish-tts
// High-fidelity native Spanish text-to-speech audio endpoint.
// Proxies upstream neural Spanish audio with strict CORS allowlist and shared DB rate limiting.

import { applyAdminCors, checkActionRateLimitDb, extractTokenFromRequest, verifyAdminToken } from './admin/requireAdmin.js';
import { extractPlayerSession, getClientIp, getSupabaseServerEnv } from './player.js';

declare const process: any;

const TTS_MAX_PER_IP = 40;
const TTS_MAX_PER_USER = 60;
const TTS_WINDOW_SECONDS = 60;

async function enforceTtsRateLimit(req: any): Promise<
  | { status: 'allowed'; resetInSeconds: number }
  | { status: 'limited'; resetInSeconds: number }
  | { status: 'unavailable' }
> {
  const { url, serviceKey } = getSupabaseServerEnv();
  if (!url || !serviceKey) {
    if (typeof process !== 'undefined' && process.env?.VITEST && !process.env?.ENFORCE_DB_RATE_LIMIT) {
      return { status: 'allowed', resetInSeconds: TTS_WINDOW_SECONDS };
    }
    return { status: 'unavailable' };
  }

  const clientIp = getClientIp(req);
  const ipRl = await checkActionRateLimitDb({
    supabaseUrl: url,
    serviceKey,
    bucketKey: `tts_ip:${clientIp}`,
    apiName: 'spanish_tts_ip',
    maxRequests: TTS_MAX_PER_IP,
    windowSeconds: TTS_WINDOW_SECONDS
  });
  if (!ipRl.ok) return { status: 'unavailable' };
  if (!ipRl.allowed) return { status: 'limited', resetInSeconds: ipRl.resetInSeconds };

  const playerSession = extractPlayerSession(req);
  let verifiedEmail = playerSession?.email || '';
  if (!verifiedEmail) {
    try {
      const admTok = extractTokenFromRequest(req);
      const adm = admTok ? verifyAdminToken(admTok) : null;
      if (adm?.email) verifiedEmail = adm.email.toLowerCase();
    } catch {
      // ignore if ADMIN_JWT_SECRET unconfigured
    }
  }

  if (verifiedEmail) {
    const userRl = await checkActionRateLimitDb({
      supabaseUrl: url,
      serviceKey,
      bucketKey: `tts_user:${verifiedEmail}`,
      apiName: 'spanish_tts_user',
      maxRequests: TTS_MAX_PER_USER,
      windowSeconds: TTS_WINDOW_SECONDS
    });
    if (!userRl.ok) return { status: 'unavailable' };
    if (!userRl.allowed) return { status: 'limited', resetInSeconds: userRl.resetInSeconds };
  }

  return { status: 'allowed', resetInSeconds: TTS_WINDOW_SECONDS };
}

export default async function handler(req: any, res: any) {
  applyAdminCors(req, res, 'GET, HEAD, OPTIONS');

  // Support CORS preflight
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // Support HEAD requests for media player pre-checks
  if (req.method === 'HEAD') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed. Use GET or HEAD.' }));
    return;
  }

  const rl = await enforceTtsRateLimit(req);
  if (rl.status === 'unavailable') {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'TTS rate-limit service temporarily unavailable.' }));
    return;
  }
  if (rl.status === 'limited') {
    res.statusCode = 429;
    res.setHeader('Retry-After', String(rl.resetInSeconds));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Too many text-to-speech requests. Please wait briefly.' }));
    return;
  }

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const textParam = urlObj.searchParams.get('text') || '';
    const langParam = urlObj.searchParams.get('lang') || 'es-ES';

    const cleanedText = textParam.trim().replace(/^["']|["']$/g, '').slice(0, 300);
    if (!cleanedText) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Text query parameter is required.' }));
      return;
    }

    const locale = langParam.toLowerCase().startsWith('es-mx') ? 'es-MX' : 'es-ES';

    // Fetch upstream Google Translate TTS without browser Referer header, bounded by timeout
    const googleTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${locale}&client=tw-ob&q=${encodeURIComponent(cleanedText)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const onClose = () => controller.abort();
    res.once('close', onClose);

    try {
      const upstreamRes = await fetch(googleTtsUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'audio/mpeg, audio/*;q=0.9, */*;q=0.8'
        }
      });

      if (!upstreamRes.ok || !upstreamRes.body) {
        throw new Error(`Upstream TTS status ${upstreamRes.status}`);
      }

      // Start playback as soon as audio arrives. Wait for the first bytes
      // before sending success so an empty response can still return 502.
      const reader = upstreamRes.body.getReader();
      const first = await reader.read();
      if (first.done) throw new Error('No speech audio received');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.write(first.value);
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        res.write(chunk.value);
      }
      res.end();
    } finally {
      res.off('close', onClose);
      clearTimeout(timeoutId);
    }
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) {
      // Never append JSON to a partial MP3 or cache it as a finished file.
      res.destroy();
      return;
    }
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Failed to synthesize Spanish speech' }));
  }
}
