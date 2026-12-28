import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MemoryStorage } from '@eco/core';
import { Hub, PolicyStore } from '@eco/ai-hub';
import { fetchTransport, llamaCpp, ollama, openAICompatible, ProviderError, type HttpRequest, type HttpTransport } from '../src/index.ts';

/** Moteur simulé : répond selon le chemin et retient les requêtes. */
function fake(routes: Record<string, (body: unknown) => { status?: number; json: unknown }>): HttpTransport & { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  const t = (async (req: HttpRequest) => {
    calls.push(req);
    const handler = routes[`${req.method} ${req.path}`];
    if (!handler) return { status: 404, text: '{"error":"inconnu"}' };
    const out = handler(req.body);
    return { status: out.status ?? 200, text: JSON.stringify(out.json) };
  }) as HttpTransport & { calls: HttpRequest[] };
  t.calls = calls;
  return t;
}

describe('Ollama', () => {
  const transport = fake({
    'GET /api/version': () => ({ json: { version: '0.40.22' } }),
    'GET /api/tags': () => ({
      json: { models: [{ name: 'qwen2.5:0.5b', details: { parameter_size: '494.03M', context_length: 32768 }, capabilities: ['completion', 'tools'] }] },
    }),
    'POST /api/chat': () => ({ json: { message: { role: 'assistant', content: 'Bonjour' }, prompt_eval_count: 12, eval_count: 3 } }),
  });
  const p = ollama({ transport });

  it('liste les modèles avec leurs caractéristiques', async () => {
    expect(await p.available()).toBe(true);
    const [m] = await p.listModels();
    expect(m).toMatchObject({ id: 'ollama:qwen2.5:0.5b', name: 'qwen2.5:0.5b', location: 'local', quality: 1, contextTokens: 8192 });
    expect(m?.capabilities).toEqual(expect.arrayContaining(['chat', 'json', 'tools']));
  });

  it('un modèle qui calcule sur Internet n’est pas « sur ton appareil » : il n’est pas montré', async () => {
    const models = [
      { name: 'qwen3:1.7b' },
      { name: 'gpt-oss:120b-cloud' },
      { name: 'kimi:cloud' },
      { name: 'mon-raccourci', remote_model: 'gpt-oss:120b', remote_host: 'https://ollama.com:443' },
    ];
    const here = await ollama({ transport: fake({ 'GET /api/tags': () => ({ json: { models } }) }) }).listModels();
    expect(here.map((m) => m.name)).toEqual(['qwen3:1.7b']);
  });

  it('envoie une conversation et lit la réponse', async () => {
    const r = await p.complete({ model: 'qwen2.5:0.5b', messages: [{ role: 'user', content: 'Salut' }], json: true, maxTokens: 50 });
    expect(r).toEqual({ text: 'Bonjour', inputTokens: 12, outputTokens: 3 });
    expect(transport.calls.at(-1)?.body).toMatchObject({ stream: false, think: false, format: 'json', options: { num_predict: 50, num_ctx: 8192 } });
  });

  it('erreurs lisibles ; indisponible sans lever d’erreur', async () => {
    const down = ollama({ transport: async () => Promise.reject(new Error('ECONNREFUSED')) });
    expect(await down.available()).toBe(false);
    await expect(down.complete({ model: 'x', messages: [] })).rejects.toThrow(/injoignable/);
    const missing = ollama({ transport: fake({ 'POST /api/chat': () => ({ status: 404, json: { error: 'model "x" not found' } }) }) });
    await expect(missing.complete({ model: 'x', messages: [] })).rejects.toThrow('le moteur a répondu 404 : model "x" not found');
  });
});

describe('Compatible OpenAI (llama.cpp, distants)', () => {
  it('llama.cpp : modèles et réponse', async () => {
    const transport = fake({
      'GET /v1/models': () => ({ json: { data: [{ id: 'smollm2-1.7b-instruct' }] } }),
      'POST /v1/chat/completions': () => ({ json: { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 7, completion_tokens: 4 } } }),
    });
    const p = llamaCpp({ transport });
    expect(p.id).toBe('llamacpp');
    expect((await p.listModels())[0]).toMatchObject({ id: 'llamacpp:smollm2-1.7b-instruct', location: 'local', quality: 2 });
    expect(await p.complete({ model: 'm', messages: [], json: true })).toEqual({ text: '{"ok":true}', inputTokens: 7, outputTokens: 4 });
    expect(transport.calls.at(-1)?.body).toMatchObject({ response_format: { type: 'json_object' } });
  });

  it('un moteur distant ne peut pas être branché directement depuis la page (clé)', () => {
    expect(() => openAICompatible({ id: 'x', label: 'X', location: 'cloud', baseUrl: 'https://api.example.com' })).toThrow(/backend/);
  });

  it('le jeton d’autorisation et la sensibilité vont au backend', async () => {
    const transport = fake({ 'POST /v1/chat/completions': () => ({ json: { choices: [{ message: { content: 'ok' } }] } }) });
    const p = openAICompatible({ id: 'cloud', label: 'Cloud', location: 'cloud', transport, models: [] });
    await p.complete({ model: 'm', messages: [], grant: 'g1', sensitivity: 'confidential' });
    expect(transport.calls[0]).toMatchObject({ grant: 'g1', sensitivity: 'confidential' });
  });
});

describe('Transport fetch', () => {
  it('un moteur « local » doit être sur cette machine', () => {
    expect(() => fetchTransport('http://192.168.1.20:11434')).toThrow(ProviderError);
    expect(() => fetchTransport('http://ollama.example.com')).toThrow(/localhost/);
    expect(() => fetchTransport('http://127.0.0.1:11434')).not.toThrow();
    expect(() => fetchTransport('http://localhost:8080')).not.toThrow();
  });

  it('dialogue avec un vrai serveur HTTP local (simulé)', async () => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/version') return res.end('{"version":"test"}');
        if (req.url === '/api/tags') return res.end('{"models":[{"name":"simule:1b"}]}');
        if (req.url === '/api/chat') {
          const q = JSON.parse(body) as { messages: { content: string }[] };
          return res.end(JSON.stringify({ message: { content: `écho : ${q.messages.at(-1)?.content}` } }));
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    try {
      const store = await PolicyStore.open(new MemoryStorage(), { authorize: async () => {} });
      const hub = new Hub({ brand: 'forge', providers: [ollama({ baseUrl: `http://127.0.0.1:${port}` })], policy: store, gate: { authorize: async () => {} } });
      const r = await hub.run({ agent: 'assistant', parts: [{ text: 'bonjour' }] });
      expect(r.text).toBe('écho : bonjour');
      expect(r.model.id).toBe('ollama:simule:1b');
    } finally {
      server.close();
    }
  });
});

/** Un vrai petit serveur HTTP local, qui écrit ses morceaux un par un et note quand on raccroche. */
async function live(type: string, write: (path: string, body: { stream?: boolean }, send: (text: string) => void) => Promise<void> | void) {
  const state = { hungUp: 0, bodies: [] as { stream?: boolean }[] };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    res.on('close', () => res.writableFinished || state.hungUp++);
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}') as { stream?: boolean };
      state.bodies.push(parsed);
      res.setHeader('content-type', type);
      void Promise.resolve(write(req.url!, parsed, (t) => res.write(t))).then(() => res.end());
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const said = (content: string, extra: object = {}) => `${JSON.stringify({ message: { role: 'assistant', content }, done: false, ...extra })}\n`;

describe('Au fil de l’eau', () => {
  const ask = { model: 'm', messages: [{ role: 'user' as const, content: 'Salut' }] };

  it('Ollama : mot à mot, même quand un « é » arrive coupé en deux', async () => {
    const e = await live('application/x-ndjson', async (_path, _body, send) => {
      send(said('', { message: { content: '', thinking: 'réflexion à cacher' } }));
      const bytes = Buffer.from(said('Été'));
      const cut = bytes.indexOf(0xc3) + 1;
      (send as (b: unknown) => void)(bytes.subarray(0, cut));
      await pause(20);
      (send as (b: unknown) => void)(bytes.subarray(cut));
      send(said(' chaud'));
      send(said('', { done: true, done_reason: 'length', prompt_eval_count: 9, eval_count: 2 }));
    });
    try {
      const seen: string[] = [];
      const r = await ollama({ baseUrl: e.url }).complete(ask, undefined, (d) => seen.push(d));
      expect(r).toEqual({ text: 'Été chaud', inputTokens: 9, outputTokens: 2, finish: 'length' });
      expect(seen).toEqual(['', 'Été', ' chaud', '']);
      expect(e.state.bodies[0]).toMatchObject({ stream: true, think: false });
    } finally {
      e.close();
    }
  });

  it('arrêter raccroche tout de suite : le moteur cesse de calculer', async () => {
    const e = await live('application/x-ndjson', async (_path, _body, send) => {
      send(said('Il était '));
      await pause(5000);
    });
    try {
      const stop = new AbortController();
      const started = Date.now();
      await expect(ollama({ baseUrl: e.url }).complete(ask, stop.signal, () => stop.abort())).rejects.toMatchObject({ name: 'AbortError' });
      await pause(50);
      expect(e.state.hungUp).toBe(1);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      e.close();
    }
  });

  it('une réponse coupée, une erreur en route ou une ligne illisible sont dites', async () => {
    const cases: [string, RegExp][] = [
      [said('Il était'), /interrompue/],
      [`${said('Il')}{"error":"mémoire insuffisante"}\n`, /mémoire insuffisante/],
      ['pas du JSON\n', /inattendue/],
    ];
    for (const [text, message] of cases) {
      const e = await live('application/x-ndjson', (_path, _body, send) => send(text));
      await expect(ollama({ baseUrl: e.url }).complete(ask, undefined, () => {})).rejects.toThrow(message);
      e.close();
    }
  });

  it('llama.cpp : protocole « data: », sans réflexion', async () => {
    const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    const e = await live('text/event-stream', (_path, _body, send) => {
      send(': début\n\n');
      send(chunk({ role: 'assistant', content: null }) + chunk({ content: 'Bon' }) + chunk({ content: 'jour' }) + chunk({}, 'stop'));
      send('data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\ndata: [DONE]\n\n');
    });
    try {
      const seen: string[] = [];
      const r = await llamaCpp({ baseUrl: e.url }).complete(ask, undefined, (d) => seen.push(d));
      expect(r).toEqual({ text: 'Bonjour', inputTokens: 4, outputTokens: 2, finish: 'stop' });
      expect(seen.join('')).toBe('Bonjour');
      expect(e.state.bodies[0]).toMatchObject({ stream: true, chat_template_kwargs: { enable_thinking: false } });
    } finally {
      e.close();
    }
  });

  it('une IA distante répond d’un bloc : le backend relit la réponse entière', async () => {
    const transport = fake({ 'POST /v1/chat/completions': () => ({ json: { choices: [{ message: { content: 'ok' } }] } }) });
    const seen: string[] = [];
    await openAICompatible({ id: 'cloud', label: 'Cloud', location: 'cloud', transport, models: [] }).complete(ask, undefined, (d) => seen.push(d));
    expect(seen).toEqual(['ok']);
    expect(transport.calls[0]?.body).toMatchObject({ stream: false });
    expect(transport.calls[0]?.body).not.toHaveProperty('chat_template_kwargs');
  });

  it('télécharger un modèle : avancement additionné, échec expliqué, jamais « fini » à tort', async () => {
    const lines = (...l: object[]) => l.map((x) => JSON.stringify(x)).join('\n');
    const big = { status: 'pulling a', digest: 'a', total: 100 };
    const ok = lines({ status: 'pulling manifest' }, { ...big, completed: 40 }, { ...big, completed: 100 }, { status: 'pulling b', digest: 'b', total: 20, completed: 20 }, { status: 'success' });
    const via = (text: string) => ollama({ transport: async (r) => (r.path === '/api/pull' ? { status: 200, text } : { status: 404, text: '' }) });
    const seen: string[] = [];
    await via(ok).install!('qwen3:1.7b', { onProgress: (p) => seen.push(`${p.done}/${p.total}`) });
    expect(seen).toEqual(['40/100', '100/100', '120/120']);
    await expect(via(lines({ error: 'plus de place' })).install!('m', {})).rejects.toThrow('plus de place');
    await expect(via(lines({ ...big, completed: 40 })).install!('m', {})).rejects.toThrow('interrompu');
  });
});

// Test avec un vrai modèle local : lancé seulement si OLLAMA_TEST_URL est défini
// (ex. OLLAMA_TEST_URL=http://127.0.0.1:11434 pnpm test). Aucun accès Internet.
const REAL = process.env.OLLAMA_TEST_URL;
describe.skipIf(!REAL)('Avec un vrai modèle local (Ollama)', () => {
  it('le Hub répond hors ligne avec le modèle local, via les deux protocoles', { timeout: 120_000 }, async () => {
    const store = await PolicyStore.open(new MemoryStorage(), { authorize: async () => {} });
    const viaOllama = ollama({ baseUrl: REAL });
    const viaOpenAI = openAICompatible({ id: 'ollama-v1', label: 'Ollama (protocole OpenAI)', location: 'local', baseUrl: REAL, extra: { reasoning_effort: 'none' } });
    const models = await viaOllama.listModels();
    expect(models.length).toBeGreaterThan(0);

    const hub = new Hub({ brand: 'forge', providers: [viaOllama], policy: store, gate: { authorize: async () => {} } });
    const r = await hub.run({ agent: 'assistant', parts: [{ text: 'Réponds seulement par le mot : bonjour' }], maxTokens: 20, complexity: 'simple' });
    expect(r.model.location).toBe('local');
    expect(r.text.trim().length).toBeGreaterThan(0);

    const json = await viaOpenAI.complete({ model: models[0]!.name, messages: [{ role: 'user', content: 'Donne un objet JSON {"ok": true}' }], json: true, maxTokens: 30 });
    expect(() => JSON.parse(json.text)).not.toThrow();

    // Au fil de l'eau, avec la mémoire de la conversation, puis un vrai arrêt en cours de route.
    let words = 0;
    const next = await hub.run(
      { agent: 'assistant', history: [{ role: 'user', text: 'Mon chat s’appelle Biscuit.' }, { role: 'assistant', text: 'Joli nom !' }], parts: [{ text: 'Comment s’appelle mon chat ? Réponds en un mot.' }], maxTokens: 30 },
      undefined,
      (d) => d && words++,
    );
    expect(next.text).toContain('Biscuit');
    expect(words).toBeGreaterThan(0);
    const stop = new AbortController();
    const started = Date.now();
    const long = hub.run({ agent: 'assistant', parts: [{ text: 'Raconte une très longue histoire.' }], maxTokens: 2000 }, stop.signal, (d) => d && stop.abort());
    await expect(long).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});
