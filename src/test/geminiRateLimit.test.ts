import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkGeminiRateLimit, getRateLimitUserId, askCaminoGemini } from '../services/geminiService';
import { supabaseService } from '../services/supabaseClient';
import { authDatabaseService } from '../services/authDatabaseService';

describe('Gemini Rate Limiter Service (Server-Enforced & Fail-Closed)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    authDatabaseService.setCurrentSession(null);
  });

  it('generates or returns a valid identifier for telemetry without overriding server limits', () => {
    authDatabaseService.setCurrentSession('student@example.com');
    expect(getRateLimitUserId()).toBe('student@example.com');

    authDatabaseService.setCurrentSession(null);
    const anonId = getRateLimitUserId();
    expect(anonId).toBeTruthy();
    expect(typeof anonId).toBe('string');
  });

  it('fails closed when backend / Supabase rate-limit store is unavailable', async () => {
    vi.spyOn(supabaseService, 'getClient').mockResolvedValue(null);

    const status = await checkGeminiRateLimit();
    expect(status.allowed).toBe(false);
    expect(status.remaining).toBe(0);
    expect(status.resetInSeconds).toBeGreaterThan(0);
  });

  it('askCaminoGemini returns friendly rate limit notice when backend returns HTTP 429', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Too many AI tutor requests.', resetInSeconds: 42 })
    }));

    const response = await askCaminoGemini('¿Cómo estás?');
    expect(response.source).toBe('fallback');
    expect(response.text).toContain('límite de 20 preguntas por minuto');
    expect(response.text).toContain('42 segundos');
  });

  it('askCaminoGemini fails closed and falls back cleanly when server returns HTTP 503', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Rate limit verification unavailable.' })
    }));

    const response = await askCaminoGemini('¿Cómo estás?');
    expect(response.source).toBe('fallback');
    expect(response.text.toLowerCase()).toContain('rate limit');
  });
});
