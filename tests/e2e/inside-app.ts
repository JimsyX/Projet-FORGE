import type { Page } from '@playwright/test';

// Forge « dans l'application », pour les essais de publication : le backend Rust est remplacé par un faux, qui
// note ce qu'on lui demande. Ce que le vrai fait des clés et des fichiers est vérifié en Rust
// (src/publication.rs, forge-apk), puis par les outils officiels de Google et sur un téléphone Android émulé
// (.github/workflows/android.yml).

export interface FakePhone {
  /** Le modèle proposé. */
  name: string;
  /** Déjà téléchargé. */
  ready?: boolean;
  /** Pourquoi ce téléphone ne peut pas l'avoir. */
  problem?: string;
  /** Ce que donne l'essai de la puce graphique. */
  gpu?: 'rapide' | 'fausse';
}

export interface Asked {
  command: string;
  args: Record<string, unknown>;
  headers: Record<string, string>;
  body: number[];
}

/**
 * Met la page dans l'application : mêmes commandes que le backend, réponses d'essai. Avec `model`, un moteur
 * local répond mot à mot, par le même canal que le vrai (src/ai.rs). Avec `phone`, c'est Forge sur Android
 * (src/phone.rs) : l'IA est dans le téléphone, et son modèle reste à télécharger.
 */
export async function insideTheApp(page: Page, { model, phone }: { model?: string; phone?: FakePhone } = {}) {
  await page.addInitScript(({ model, phone }) => {
    const print = (letter: string) => letter.repeat(64);
    let status: { exists: boolean; owner: string | null; created: number | null; fingerprint: string | null; google: { created: number; fingerprint: string } | null } = { exists: false, owner: null, created: null, fingerprint: null, google: null };
    const asked: unknown[] = [];
    const store = (key: string) => `base:${key}`;
    const published = (letter: string, bytes: number, saved: string) => ({ appId: `app.forge.jeu.${letter}0123456789abcdef`, versionCode: 1002003, bytes, sha256: print('c'), saved });
    // L'IA : l'interrupteur de l'IA distante est gardé ici, pas dans la page ; `systemAnswer` joue la fenêtre du système.
    const callbacks = new Map<number, (message: unknown) => void>();
    const stopped = new Set<string>();
    const system = { systemAnswer: true };
    const speed = (times: number) => ({ loadMs: 1500, firstMs: 900, readPerSecond: 220 * times, writePerSecond: 17 * times, memoryMb: 1900, heat: 0, shortAnswer: 12 / times });
    const kept = localStorage.getItem('essai:telephone');
    const mine = phone && (kept ? JSON.parse(kept) : { ready: !!phone.ready, received: 0, tuning: { gpu: false } });
    const keep = () => localStorage.setItem('essai:telephone', JSON.stringify(mine));
    const local = ({ engine, path }: { engine: string; path: string }) => {
      if (phone && engine === 'telephone') {
        const models = mine.ready ? [{ name: phone.name, details: { parameter_size: '2B', context_length: 4096 } }] : [];
        return { status: 200, text: path === '/api/tags' ? JSON.stringify({ models }) : '{"version":"litert-lm"}' };
      }
      if (!model || engine !== 'ollama') throw { code: 'network', message: 'moteur absent' };
      if (path === '/api/tags') return { status: 200, text: JSON.stringify({ models: [{ name: model, details: { parameter_size: '4.2B' } }] }) };
      return { status: 200, text: '{"version":"0.40.0"}' };
    };
    const stream = async ({ request, onLine }: { request: { id: string }; onLine: { id: number } }) => {
      const words = 'Voici une réponse qui arrive mot à mot, par le backend de l’application. '.repeat(6).trim().split(/(?<=\s)/);
      let lines = 0;
      const send = (body: unknown) => callbacks.get(onLine.id)?.({ index: lines++, message: JSON.stringify(body) });
      for (const word of words) {
        if (stopped.has(request.id)) throw { code: 'cancelled', message: 'arrêté' };
        send({ message: { content: word }, done: false });
        await new Promise((r) => setTimeout(r, 40));
      }
      send({ message: { content: '' }, done: true, done_reason: 'stop', eval_count: words.length });
      return { status: 200, text: '', lines };
    };
    const install = async ({ request, onLine }: { request: { id: string; model: string }; onLine: { id: number } }) => {
      let lines = 0;
      const send = (body: unknown) => callbacks.get(onLine.id)?.({ index: lines++, message: JSON.stringify(body) });
      for (const total = 2_500_000_000; mine.received < total; mine.received += total / 10) {
        send({ status: 'pulling', digest: request.model, total, completed: mine.received });
        await new Promise((r) => setTimeout(r, 200));
        if (stopped.has(request.id)) throw (keep(), { code: 'rejected', message: 'arrêté' });
      }
      Object.assign(mine, { ready: true, received: 0 });
      keep();
      send({ status: 'success' });
      return { status: 200, text: '', lines };
    };
    const measure = async ({ request }: { request: { id: string; gpu: boolean } }) => {
      await new Promise((r) => setTimeout(r, 300));
      if (stopped.has(request.id)) throw { code: 'rejected', message: 'arrêté' };
      if (!request.gpu) mine.tuning.cpuSpeed = speed(1);
      else if (phone!.gpu === 'fausse') mine.tuning.gpuProblem = 'Elle a répondu faux à un calcul simple.';
      else Object.assign(mine.tuning, { gpu: true, gpuSpeed: speed(2) });
      keep();
      return mine.tuning;
    };
    const commands: Record<string, (args: any) => unknown> = {
      ...(phone && {
        ai_model_install: install,
        ai_phone_state: () => ({ device: 'Google Pixel 6 · Android 16', freeGb: 60, models: [{ name: phone.name, ...mine, ...(phone.problem && { problem: phone.problem }) }] }),
        ai_phone_measure: measure,
        ai_phone_remove: () => (Object.assign(mine, { ready: false, received: 0, tuning: { gpu: false } }), keep()),
      }),
      ai_local: local,
      ai_local_stream: stream,
      ai_local_stop: ({ id }) => void (id && stopped.add(id)),
      ai_cloud_enabled: () => localStorage.getItem('essai:distante') === 'oui',
      ai_cloud_enable: ({ on }) => {
        if (on && !system.systemAnswer) throw { code: 'rejected', message: 'Refusé dans la fenêtre du système' };
        localStorage.setItem('essai:distante', on ? 'oui' : 'non');
      },
      storage_get: ({ key }) => localStorage.getItem(store(key)),
      storage_set: ({ key, value }) => localStorage.setItem(store(key), value),
      storage_delete: ({ key }) => localStorage.removeItem(store(key)),
      storage_keys: ({ prefix }) => Object.keys(localStorage).filter((k) => k.startsWith(store(prefix))).map((k) => k.slice(5)),
      control_authorize: () => null,
      control_grant: () => {
        if (!system.systemAnswer) throw { code: 'rejected', message: 'Refusé dans la fenêtre du système' };
        return { token: 'essai' };
      },
      app_ready: () => false,
      ai_cloud_list: () => [],
      publish_key_status: () => status,
      publish_key_create: ({ owner }) => (status = { ...status, exists: true, owner, created: 1_797_770_096, fingerprint: print('a') }),
      publish_google_key_create: () => (status = { ...status, google: { created: 1_797_770_096, fingerprint: print('b') } }),
      publish_key_backup: () => 'Clé de publication Forge.forgecle',
      publish_key_restore: () => (status = { exists: true, owner: 'Camille', created: 1_797_770_096, fingerprint: print('a'), google: { created: 1_797_770_096, fingerprint: print('b') } }),
      publish_apk: () => published('p', 2_300_000, 'Aventure 1.2.3.apk'),
      publish_google: () => published('g', 2_300_000, 'Aventure 1.2.3.aab'),
    };
    Object.assign(window, {
      askedToBackend: asked,
      system,
      __TAURI_INTERNALS__: {
        transformCallback: (callback: (message: unknown) => void) => {
          const id = callbacks.size + 1;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        invoke: async (command: string, args: unknown, options?: { headers?: Record<string, string> }) => {
          const raw = args instanceof Uint8Array;
          if (/^(publish_|ai_|control_grant)/.test(command)) asked.push({ command, args: raw ? {} : args, headers: options?.headers ?? {}, body: raw ? Array.from(args) : [] });
          if (!commands[command]) throw { code: 'invalid', message: `commande inconnue : ${command}` };
          return commands[command](args ?? {});
        },
      },
    });
  }, { model, phone });
}

export const asked = async (page: Page, command: string): Promise<Asked | undefined> =>
  (await page.evaluate(() => (window as unknown as { askedToBackend: Asked[] }).askedToBackend)).filter((a) => a.command === command).at(-1);
