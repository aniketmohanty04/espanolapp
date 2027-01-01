import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from '../../api/spanish-tts';

function startSpeech() {
  vi.stubEnv('SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('ENFORCE_DB_RATE_LIMIT', '');
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { source = controller; } });
  const upstream = vi.fn((_url: string, _options: RequestInit) =>
    Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'audio/mpeg' } })));
  vi.stubGlobal('fetch', upstream);
  const res = Object.assign(new EventEmitter(), {
    statusCode: 0, headersSent: false, setHeader: vi.fn(), end: vi.fn(), destroy: vi.fn(),
    write: vi.fn(function (this: { headersSent: boolean }, _data: Uint8Array) {
      this.headersSent = true;
      return true;
    })
  });
  const done = handler({ method: 'GET', url: '/api/spanish-tts?text=Hola', headers: {} }, res);
  return { source, res, done, upstream };
}

describe('Spanish audio streaming', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('delivers the start before the provider finishes, with all bytes in order', async () => {
    const { source, res, done } = startSpeech();
    source.enqueue(Uint8Array.of(1, 2));
    await vi.waitFor(() => expect(res.write).toHaveBeenCalledTimes(1));
    expect(res.end).not.toHaveBeenCalled();
    source.enqueue(Uint8Array.of(3, 4));
    source.close();
    await done;
    expect(res.write.mock.calls.map(([bytes]) => [...bytes])).toEqual([[1, 2], [3, 4]]);
    expect(res.statusCode).toBe(200);
    expect(res.end).toHaveBeenCalledOnce();
    expect(res.listenerCount('close')).toBe(0);
  });

  it('rejects empty audio before sending successful headers', async () => {
    const { source, res, done } = startSpeech();
    source.close();
    await done;
    expect(res.statusCode).toBe(502);
    expect(res.write).not.toHaveBeenCalled();
  });

  it('cancels the provider on disconnect and never appends JSON to a partial MP3', async () => {
    const { source, res, done, upstream } = startSpeech();
    source.enqueue(Uint8Array.of(1));
    await vi.waitFor(() => expect(res.headersSent).toBe(true));
    res.emit('close');
    expect(upstream.mock.calls[0][1].signal?.aborted).toBe(true);
    source.error(new Error('connection closed'));
    await done;
    expect(res.destroy).toHaveBeenCalledOnce();
    expect(res.end).not.toHaveBeenCalled();
  });
});
