import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';

/** Moteurs d'IA locaux que Forge cherche sur la machine (absents pendant les tests, sauf simulation). */
export const LOCAL_AI = /^http:\/\/127\.0\.0\.1:(11434|8080)\//;

export interface ChatBody {
  model: string;
  format?: string;
  stream?: boolean;
  messages: { role: string; content: string }[];
}

export interface FakeOllama {
  /** Les conversations reçues, dans l'ordre. */
  seen: ChatBody[];
  models: string[];
  pulled: string[];
  /** Réponses interrompues : la page a raccroché avant la fin. */
  stopped: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ollama simulé par un vrai petit serveur : la réponse arrive mot à mot, et il voit si la page raccroche.
 * La page appelle toujours l'adresse d'Ollama ; seul le navigateur d'essai est détourné, un vrai Ollama
 * lancé sur cette machine n'est donc jamais touché.
 */
export async function fakeOllama(page: Page, answer: (body: ChatBody) => string, options: { models?: string[]; wait?: number } = {}): Promise<FakeOllama> {
  const state: FakeOllama = { seen: [], models: options.models ?? ['qwen2.5:7b'], pulled: [], stopped: 0 };
  const wait = options.wait ?? 0;
  const server = createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    const json = (body: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(body));
    const line = (body: unknown) => res.write(`${JSON.stringify(body)}\n`);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.url === '/api/version') return json({ version: '0.40.0' });
    if (req.url === '/api/tags') return json({ models: state.models.map((name) => ({ name, details: { parameter_size: /:(.+)$/.exec(name)?.[1]?.toUpperCase() } })) });
    if (req.url === '/api/pull') {
      const { model } = JSON.parse(raw) as { model: string };
      state.pulled.push(model);
      for (const completed of [0, 25, 50, 75, 100]) {
        line({ status: 'pulling', digest: 'sha256:essai', total: 100, completed });
        await pause(150);
      }
      state.models.push(model);
      return res.end(`${JSON.stringify({ status: 'success' })}\n`);
    }
    if (req.url === '/api/chat') {
      const body = JSON.parse(raw) as ChatBody;
      state.seen.push(body);
      const text = answer(body);
      const end = { done: true, done_reason: 'stop', prompt_eval_count: 20, eval_count: 10 };
      if (!body.stream) return json({ message: { role: 'assistant', content: text }, ...end });
      let gone = false;
      res.on('close', () => {
        if (!res.writableEnded) [gone, state.stopped] = [true, state.stopped + 1];
      });
      for (const word of text.split(/(?<=\s)/)) {
        if (gone) return;
        line({ message: { role: 'assistant', content: word }, done: false });
        await pause(wait);
      }
      if (!gone) res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, ...end })}\n`);
      return;
    }
    res.writeHead(404).end('{}');
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  page.context().on('close', () => {
    server.closeAllConnections();
    server.close();
  });
  await page.route('http://127.0.0.1:8080/**', (route) => route.abort('connectionrefused'));
  await page.route('http://127.0.0.1:11434/**', (route) => route.continue({ url: route.request().url().replace(':11434', `:${port}`) }));
  return state;
}
