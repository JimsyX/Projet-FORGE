import type { Page } from '@playwright/test';

// Forge « dans l'application », pour les essais de publication : le backend Rust est remplacé par un faux, qui
// note ce qu'on lui demande. Ce que le vrai fait des clés et des fichiers est vérifié en Rust
// (src/publication.rs, forge-apk), puis par les outils officiels de Google et sur un téléphone Android émulé
// (.github/workflows/android.yml).

export interface Asked {
  command: string;
  args: Record<string, unknown>;
  headers: Record<string, string>;
  body: number[];
}

/** Met la page dans l'application : mêmes commandes que le backend, réponses d'essai. */
export async function insideTheApp(page: Page) {
  await page.addInitScript(() => {
    const print = (letter: string) => letter.repeat(64);
    let status: { exists: boolean; owner: string | null; created: number | null; fingerprint: string | null; google: { created: number; fingerprint: string } | null } = { exists: false, owner: null, created: null, fingerprint: null, google: null };
    const asked: unknown[] = [];
    const store = (key: string) => `base:${key}`;
    const published = (letter: string, bytes: number, saved: string) => ({ appId: `app.forge.jeu.${letter}0123456789abcdef`, versionCode: 1002003, bytes, sha256: print('c'), saved });
    const commands: Record<string, (args: any) => unknown> = {
      storage_get: ({ key }) => localStorage.getItem(store(key)),
      storage_set: ({ key, value }) => localStorage.setItem(store(key), value),
      storage_delete: ({ key }) => localStorage.removeItem(store(key)),
      storage_keys: ({ prefix }) => Object.keys(localStorage).filter((k) => k.startsWith(store(prefix))).map((k) => k.slice(5)),
      control_authorize: () => null,
      control_grant: () => ({ token: 'essai' }),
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
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args: unknown, options?: { headers?: Record<string, string> }) => {
          const raw = args instanceof Uint8Array;
          if (command.startsWith('publish_')) asked.push({ command, args: raw ? {} : args, headers: options?.headers ?? {}, body: raw ? Array.from(args) : [] });
          if (!commands[command]) throw { code: 'invalid', message: `commande inconnue : ${command}` };
          return commands[command](args ?? {});
        },
      },
    });
  });
}

export const asked = async (page: Page, command: string): Promise<Asked | undefined> =>
  (await page.evaluate(() => (window as unknown as { askedToBackend: Asked[] }).askedToBackend)).filter((a) => a.command === command).at(-1);
