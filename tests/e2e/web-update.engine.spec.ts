import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { zipFile } from './web-app.ts';

// « Mettre à jour le jeu » (16-2) dans Forge pour Android. Le backend est remplacé par un faux, qui joue GitHub et le
// jeu installé ; ce que fait le vrai est vérifié en Rust (src/game_update.rs) et sur un téléphone émulé.
test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/150.0.0.0 Mobile Safari/537.36' });

const RECIPE = { sex: 1, hair: 'short02' };
const game = (version: string) =>
  packZip({
    'index.html': '<title>Escouade</title><p></p><script type="module" src="/a.js"></script>',
    'a.js': `// ${version}`,
    'jeu.json': JSON.stringify({ format: 'forge-jeu', version: 1, id: 'escouade', build: 1, update: { github: 'Studio/Escouade', tag: 'derniere', file: 'escouade.zip' }, android: 'com.studio.escouade' }),
    'rendu.json': JSON.stringify({ format: 'forge-rendu', version: 1, settings: { sun: 50, style: 100 } }),
    'personnages.json': JSON.stringify({ format: 'forge-personnages', version: 1, slots: [{ id: 'eva', name: 'Eva', recipe: RECIPE }] }),
  });

interface Backend {
  key: boolean;
  released: number[];
  digest: string;
  answer: 'done' | 'refused' | 'absent';
  parcel: string[];
  sent: { app: string; zip: string }[];
  looked: unknown[];
}
const backend = <T>(page: Page, look: (b: Backend) => T) => page.evaluate(`(${String(look)})(window.backend)`) as Promise<T>;

async function insideAndroid(page: Page, released: Uint8Array) {
  await page.addInitScript(
    ({ released, digest }) => {
      const b: Backend = { key: false, released, digest, answer: 'absent', parcel: [], sent: [], looked: [] };
      const store = (key: string) => `base:${key}`;
      const commands: Record<string, (args: any, headers: Record<string, string>) => unknown> = {
        storage_get: ({ key }) => localStorage.getItem(store(key)),
        storage_set: ({ key, value }) => localStorage.setItem(store(key), value),
        storage_delete: ({ key }) => localStorage.removeItem(store(key)),
        storage_keys: ({ prefix }) => Object.keys(localStorage).filter((k) => k.startsWith(store(prefix))).map((k) => k.slice(5)),
        control_authorize: () => null,
        control_grant: ({ request }) => ({ token: `pour ${request.target}` }),
        app_ready: () => null,
        ai_cloud_list: () => [],
        secret_set: ({ reference, value }) => void (b.key = reference === 'secret://forge/jeux/github' && value === 'github_pat_essai'),
        game_update_look: (args) => (b.looked.push(args), b.key ? { state: 'found', digest: b.digest, bytes: b.released.length } : { state: 'closed', key: false }),
        game_update_get: () => new Uint8Array(b.released).buffer,
        parcel_add: ({ first, part }) => void (b.parcel = first ? [part] : [...b.parcel, part]),
        game_update_send: (_, headers) => (b.sent.push({ app: headers['x-forge-app']!, zip: b.parcel.join('') }), b.answer),
      };
      const invoke = async (command: string, args: unknown, options?: { headers?: Record<string, string> }) => {
        if (args instanceof Uint8Array) throw { code: 'invalid', message: 'Android ne transmet pas les octets bruts' };
        if (!commands[command]) throw { code: 'invalid', message: `commande inconnue : ${command}` };
        return commands[command](args ?? {}, options?.headers ?? {});
      };
      Object.assign(window, { backend: b, __TAURI_INTERNALS__: { invoke } });
    },
    { released: Array.from(released), digest: createHash('sha256').update(released).digest('hex') },
  );
}

test('prend la dernière version, garde la lumière et les personnages, et met à jour le jeu installé (16-2)', async ({ page }) => {
  test.setTimeout(90_000);
  await insideAndroid(page, game('nouvelle'));
  await page.goto('/#/creer');
  await page.getByTestId('web-game-file').setInputFiles(zipFile(game('ancienne'), 'escouade.zip'));
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  const note = page.getByTestId('game-update-note');

  // La lumière du jeu se règle, et un de ses personnages, fait par Forge, se reprend dans l'atelier.
  await page.getByLabel('Soleil et lune').fill('80');
  await page.getByRole('button', { name: 'Garder ces réglages' }).click();
  await expect(page.getByTestId('web-game-note')).toContainText('Lumière et textures réglées. Le jeu passe en version 0.2.0');
  const project = page.url();
  await page.getByRole('button', { name: 'Modifier Eva' }).click();
  await expect(page).toHaveURL(/personnages\/.+/, { timeout: 30_000 });
  await page.goto(project);
  await expect(page.getByLabel('Eva', { exact: true })).not.toHaveValue('');

  // Le dépôt est privé : la clé se donne une fois, puis tout s'enchaîne.
  await page.getByTestId('game-update').click();
  await expect(page.getByTestId('game-key')).toContainText('Studio/Escouade est privé');
  await backend(page, (b) => void (b.answer = 'done'));
  await page.getByLabel('Clé de lecture GitHub').fill('github_pat_essai');
  await page.getByRole('button', { name: 'Garder la clé et mettre à jour' }).click();
  await expect(note.first()).toContainText('Nouvelle version prise : le projet passe en version 0.4.0');
  await expect(note.nth(1)).toContainText('Le jeu installé sur ce téléphone est à jour');
  await expect(page.getByTestId('game-key')).toHaveCount(0);
  expect(await backend(page, (b) => b.looked.at(-1))).toMatchObject({ token: 'pour github.com/Studio/Escouade', source: { github: 'Studio/Escouade', tag: 'derniere', file: 'escouade.zip' } });

  // Ce que le jeu installé a reçu : les nouveaux fichiers, avec ce qui a été choisi ici.
  const [sent] = await backend(page, (b) => b.sent);
  expect(sent!.app).toBe('com.studio.escouade');
  const { readWebApp, gameLook, characterSlots } = await import('../../packages/web-app/src/index.ts');
  const app = await readWebApp(new Blob([Buffer.from(sent!.zip, 'base64')]));
  expect(await app.files.find((f) => f.path === 'a.js')!.blob.text()).toBe('// nouvelle');
  expect(await gameLook(app)).toEqual({ sun: 80, style: 100 });
  expect((await characterSlots(app))[0]!.character?.name).toBe('Eva');

  // Une deuxième fois : rien à prendre, et un refus du jeu se dit.
  await backend(page, (b) => void (b.answer = 'refused'));
  await page.getByTestId('game-update').click();
  await expect(note.first()).toContainText('Forge a déjà la dernière version');
  await expect(note.nth(1)).toContainText('n’a pas changé');
  await backend(page, (b) => void (b.answer = 'absent'));
  await page.getByTestId('game-send').click();
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('installe une fois son dernier APK');
});
