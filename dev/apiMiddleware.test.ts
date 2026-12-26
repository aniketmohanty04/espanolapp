import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { apiMiddleware } from './apiMiddleware';
import session from '../api/admin/session';

const email = 'teacher@example.test';

it('serves the actual session handler and JSON routes through the local Connect adapter', async () => {
  const server = createServer(apiMiddleware({
    '/api/admin/session': session,
    '/api/admin/login': (req, res) => res.status(201).json({ body: req.body, query: req.query }),
    '/api/failed': () => { throw new Error('private details'); }
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    const base = 'http://127.0.0.1:' + address.port;
    const portal = await fetch(base + '/admin/session?check=portal');
    expect(await portal.json()).toEqual({ portalUnlocked: false });
    expect((await fetch(base + '/admin/session')).status).toBe(401);
    expect((await fetch(base + '/admin/session/missing')).status).toBe(404);
    const send = (body: string) => fetch(base + '/admin/login?a=b', { method: 'POST', body });
    const created = await send(JSON.stringify({ email }));
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ body: { email }, query: { a: 'b' } });
    expect((await send('{')).status).toBe(400);
    expect((await send('a'.repeat(65537))).status).toBe(413);
    const failed = await fetch(base + '/failed');
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('private details');
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
