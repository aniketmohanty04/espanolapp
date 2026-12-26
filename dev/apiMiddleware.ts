import type { IncomingMessage, ServerResponse } from 'node:http';
import { parse } from 'node:querystring';

type ApiRequest = IncomingMessage & { query: ReturnType<typeof parse>; body?: unknown };
type ApiResponse = ServerResponse & {
  status(code: number): ApiResponse;
  json(data: unknown): void;
};
type Handler = (req: ApiRequest, res: ApiResponse) => unknown;

// Connect strips the mount path. Restore it for the same handlers used by Vercel.
export function apiMiddleware(routes: Record<string, Handler>) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const req = request as ApiRequest;
    const res = response as ApiResponse;
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control', 'no-store');
    try {
      req.url = '/api' + (req.url || '/');
      const [path, search] = req.url.split(/\?(.*)/s);
      const route = path.replace(/\/$/, '');
      if (!Object.hasOwn(routes, route)) {
        return res.status(404).json({ error: 'API route not found' });
      }
      req.query = parse(search || '');
      // Chat already consumes the native Node request stream.
      if (['POST', 'PUT', 'PATCH'].includes(req.method || '') && route !== '/api/camino-chat') {
        const limit = route === '/api/admin/login' ? 64 * 1024 : 4_500_000;
        const parts: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length;
          if (bytes > limit) {
            req.resume();
            return res.status(413).json({ error: 'Payload too large' });
          }
          parts.push(chunk);
        }
        const raw = Buffer.concat(parts).toString('utf8');
        try {
          req.body = raw.trim() ? JSON.parse(raw, (key, value) =>
            ['__proto__', 'constructor', 'prototype'].includes(key) ? undefined : value
          ) : {};
        } catch {
          return res.status(400).json({ error: 'Invalid JSON payload' });
        }
      }
      await routes[route](req, res);
    } catch {
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Internal server error' });
      else if (!res.writableEnded) res.end();
    }
  };
}
