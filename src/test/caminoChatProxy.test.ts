import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import handler from '../../api/camino-chat';

declare const process: any;

describe('Serverless /api/camino-chat Proxy Endpoint', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  function createMockRes() {
    const res: any = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader: (key: string, val: string) => {
        res.headers[key.toLowerCase()] = val;
      },
      end: vi.fn(),
      jsonBody: null as any
    };
    res.end.mockImplementation((data?: any) => {
      if (data) {
        try {
          res.jsonBody = JSON.parse(data);
        } catch {
          res.jsonBody = data;
        }
      }
    });
    return res;
  }

  it('handles OPTIONS preflight with 204 status and CORS headers', async () => {
    const req = { method: 'OPTIONS' };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://espanolapp.vercel.app');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
  });

  it('rejects non-POST methods with 405 Method Not Allowed', async () => {
    const req = { method: 'GET' };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(405);
    expect(res.jsonBody?.error).toContain('Method not allowed');
  });

  it('returns 500 error if no Gemini API key is configured on server', async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.VITE_GEMINI_API_KEY;

    const req = {
      method: 'POST',
      body: { prompt: '¿Cómo estás?' }
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(500);
    expect(res.jsonBody?.error).toContain('Gemini API key is not configured');
  });

  it('returns 400 error if prompt is missing in chat action', async () => {
    process.env.GEMINI_API_KEY = 'mock-key';

    const req = {
      method: 'POST',
      body: { action: 'chat' }
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.jsonBody?.error).toContain('prompt is required');
  });

  it('proxies chat query to Google Gemini and returns structured response', async () => {
    process.env.GEMINI_API_KEY = 'mock-secret-server-key';

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    text: '¡Hola! En español decimos buenas noches.',
                    spanishText: 'Buenas noches',
                    englishText: 'Good evening / good night'
                  })
                }
              ]
            }
          }
        ]
      })
    }));

    const req = {
      method: 'POST',
      body: { prompt: 'How to say good night?' }
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.jsonBody?.spanishText).toBe('Buenas noches');
    expect(res.jsonBody?.englishText).toBe('Good evening / good night');
    expect(res.jsonBody?.source).toBe('gemini');
  });

  it('stops retrying a stalled response body before the browser timeout', async () => {
    vi.useFakeTimers();
    try {
      process.env.GEMINI_API_KEY = crypto.randomUUID();
      const upstream = vi.fn(async (_url: string, init: RequestInit) => ({
        ok: true,
        json: () => new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new Error('timeout')));
        })
      }));
      vi.stubGlobal('fetch', upstream);
      const res = createMockRes();
      const pending = handler({ method: 'POST', body: { prompt: 'Hola' } }, res);
      await vi.advanceTimersByTimeAsync(25_000);
      await pending;
      expect(res.statusCode).toBe(502);
      expect(upstream).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('handles audio transcription action successfully', async () => {
    process.env.GEMINI_API_KEY = 'mock-secret-server-key';

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    transcript: 'por favor',
                    confidence: 0.98
                  })
                }
              ]
            }
          }
        ]
      })
    }));

    const req = {
      method: 'POST',
      body: {
        action: 'transcribe',
        audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
        mimeType: 'audio/wav'
      }
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.jsonBody?.transcript).toBe('por favor');
    expect(res.jsonBody?.confidence).toBe(0.98);
  });

  it('allows requests 1..20 and blocks request 21 with HTTP 429 via shared DB RPC (ignores spoofed userId)', async () => {
    process.env.GEMINI_API_KEY = 'mock-secret-server-key';
    process.env.SUPABASE_URL = 'https://mockproj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
    process.env.ENFORCE_DB_RATE_LIMIT = '1';

    let dbCount = 0;
    const rpcPayloads: any[] = [];

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      if (url.includes('/rest/v1/rpc/check_gemini_rate_limit')) {
        const body = JSON.parse(init?.body || '{}');
        rpcPayloads.push(body);
        dbCount += 1;
        const allowed = dbCount <= 20;
        return {
          ok: true,
          json: async () => [
            {
              allowed,
              current_count: allowed ? dbCount : 20,
              remaining_calls: allowed ? 20 - dbCount : 0,
              reset_in_seconds: 55
            }
          ]
        } as any;
      }

      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ text: 'Hola.', spanishText: 'Hola.' }) }]
              }
            }
          ]
        })
      } as any;
    }));

    // Simulate 20 requests even with client attempting to send spoofed userId in body
    for (let i = 1; i <= 20; i++) {
      const req = {
        method: 'POST',
        headers: { 'x-real-ip': '203.0.113.42' },
        body: { prompt: 'Hola', userId: `spoofed-user-${i}` }
      };
      const res = createMockRes();
      await handler(req, res);
      expect(res.statusCode).toBe(200);
    }

    // Request 21 from same IP is blocked with HTTP 429
    const req21 = {
      method: 'POST',
      headers: { 'x-real-ip': '203.0.113.42' },
      body: { prompt: 'Hola', userId: 'spoofed-user-21' }
    };
    const res21 = createMockRes();
    await handler(req21, res21);
    expect(res21.statusCode).toBe(429);
    expect(res21.headers['retry-after']).toBe('55');

    // Verify DB RPC was never called with client's spoofed userId
    expect(rpcPayloads.every((p) => p.p_user_id === 'ip:203.0.113.42')).toBe(true);
  });

  it('fails closed (503) when the rate-limit database is unavailable or returns an error', async () => {
    process.env.GEMINI_API_KEY = 'mock-secret-server-key';
    process.env.SUPABASE_URL = 'https://mockproj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
    process.env.ENFORCE_DB_RATE_LIMIT = '1';

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/rest/v1/rpc/check_gemini_rate_limit')) {
        return { ok: false, status: 500 } as any;
      }
      throw new Error('Gemini should never be called when rate limiter fails closed');
    }));

    const req = {
      method: 'POST',
      headers: { 'x-real-ip': '198.51.100.7' },
      body: { prompt: 'Hola' }
    };
    const res = createMockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(503);
    expect(res.jsonBody?.error).toContain('Rate limit verification unavailable');
  });
});
