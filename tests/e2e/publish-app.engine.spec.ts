import { crc32 } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/index.ts';
import { withoutWebgpu } from './android.ts';
import { adventure, openPublish } from './web-page.ts';

// « 🚀 Publier » dans l'application Forge (14h, 14l-3) : les écrans des clés, des APK et de Google Play.
// Le backend Rust est remplacé ici par un faux, qui note ce qu'on lui demande : ce que le vrai fait des
// clés et des fichiers est vérifié en Rust (src/publication.rs, forge-apk), puis par les outils officiels
// de Google et sur un téléphone Android émulé (.github/workflows/android.yml).

interface Asked {
  command: string;
  args: Record<string, unknown>;
  headers: Record<string, string>;
  body: number[];
}

/** Met la page dans l'application : mêmes commandes que le backend, réponses d'essai. */
async function insideTheApp(page: Page) {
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

const asked = async (page: Page, command: string): Promise<Asked | undefined> =>
  (await page.evaluate(() => (window as unknown as { askedToBackend: Asked[] }).askedToBackend)).filter((a) => a.command === command).at(-1);

/** Ce qui part vers le backend : une icône PNG carrée de 288 points, puis le jeu, entier. */
function checkSent({ headers, body }: Asked, project: { id: string; name: string }) {
  const size = Number(headers['x-forge-icon-bytes']);
  const icon = Buffer.from(body.slice(0, size));
  expect(icon.subarray(1, 4).toString()).toBe('PNG');
  expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([288, 288]);
  expect(icon.readUInt32BE(29)).toBe(crc32(icon.subarray(12, 29)));
  const game = readGame(new Uint8Array(body.slice(size)));
  expect(game.name).toBe(project.name);
  expect(game.version).toBe('1.2.3');
  expect(decodeURIComponent(headers['x-forge-project']!)).toBe(project.id);
  expect(decodeURIComponent(headers['x-forge-name']!)).toBe(project.name);
  expect(headers['x-forge-version']).toBe('1.2.3');
}

test('14l-3 · dans l’application : les deux clés, la copie de secours, puis l’APK et le fichier Google Play avec l’icône du jeu', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  await insideTheApp(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const project = await openPublish(page, adventure());

  // Google Play sans aucune clé : d'abord la clé d'auteur, la même que pour les APK.
  await page.getByTestId('publish-to-google').click();
  const panel = page.getByTestId('publish-google');
  await expect(panel).toContainText('ta signature d’auteur');
  await expect(page.getByTestId('publish-create')).toBeDisabled();
  await page.getByTestId('publish-owner').fill('  Camille Aurore ');
  await page.getByTestId('publish-create').click();
  await expect(page.getByTestId('publish-note')).toContainText('la copie de secours prendra les deux');
  expect((await asked(page, 'publish_key_create'))!.args.owner).toBe('Camille Aurore');

  // Puis celle que demande Google. Rien ne se prépare avant.
  await expect(panel).toContainText('deuxième clé');
  await expect(page.getByTestId('publish-google-go')).toHaveCount(0);
  await page.getByTestId('publish-google-create').click();
  await expect(page.getByTestId('publish-note')).toContainText('Refais maintenant ta copie de secours');
  await expect(page.getByTestId('publish-key')).toContainText('Clé Google Play de Camille Aurore');

  // La copie de secours contient maintenant les deux clés ; deux mots de passe différents sont refusés.
  await panel.getByRole('button', { name: 'Copie de secours de mes deux clés' }).click();
  await panel.getByLabel('Mot de passe').fill('un long mot de passe');
  await panel.getByLabel('Encore une fois').fill('un autre mot de passe');
  await panel.getByRole('button', { name: 'Enregistrer la copie de secours' }).click();
  await expect(page.getByTestId('publish-note')).toContainText('ne sont pas les mêmes');
  await panel.getByLabel('Encore une fois').fill('un long mot de passe');
  await panel.getByRole('button', { name: 'Enregistrer la copie de secours' }).click();
  await expect(page.getByTestId('publish-note')).toContainText('Copie de secours enregistrée');

  // Une version mal écrite est refusée avant d'aller plus loin ; ensuite, le fichier est préparé.
  await page.getByTestId('publish-version').fill('1.2');
  await page.getByTestId('publish-google-go').click();
  await expect(page.getByTestId('publish-note')).toContainText('x.y.z');
  expect(await asked(page, 'publish_google')).toBeUndefined();
  await page.getByTestId('publish-version').fill('1.2.3');
  await page.getByTestId('publish-google-go').click();
  await expect(page.getByTestId('publish-note')).toContainText('Rien n’a été envoyé à Google');
  await expect(page.getByTestId('publish-google-done')).toContainText('app.forge.jeu.g0123456789abcdef');
  checkSent((await asked(page, 'publish_google'))!, project);
  await page.getByTestId('publish-google-rule').locator('summary').click();
  await expect(page.getByTestId('publish-google-rule')).toContainText('Ni par mois, ni par année, ni par jeu');
  await expect(page.getByTestId('publish-google-rule')).toContainText('BB:BB:BB');

  // L'APK : la première clé, un autre identifiant, la même icône.
  await page.getByTestId('publish-to-apk').click();
  await expect(page.getByTestId('publish-key')).toContainText('Clé de publication de Camille Aurore');
  await page.getByTestId('publish-version').fill('1.2.3');
  await page.getByTestId('publish-go').click();
  await expect(page.getByTestId('publish-done')).toContainText('app.forge.jeu.p0123456789abcdef');
  checkSent((await asked(page, 'publish_apk'))!, project);
  expect(errors).toEqual([]);
});

test('14l-3 · sur un nouvel appareil : une copie de secours rend les deux clés d’un coup', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  await insideTheApp(page);
  await openPublish(page, adventure());
  await page.getByTestId('publish-to-google').click();
  const panel = page.getByTestId('publish-google');
  await panel.getByRole('tab', { name: /J’ai déjà une clé/ }).click();
  await panel.locator('input[type=file]').setInputFiles({ name: 'cles.forgecle', mimeType: 'application/octet-stream', buffer: Buffer.from('copie d’essai') });
  await panel.getByLabel('Mot de passe de la copie').fill('un long mot de passe');
  await panel.getByRole('button', { name: 'Reprendre ma clé' }).click();
  await expect(page.getByTestId('publish-note')).toContainText('tes deux clés (APK et Google Play) sont sur cet appareil');
  await expect(page.getByTestId('publish-google-go')).toBeVisible();
});
