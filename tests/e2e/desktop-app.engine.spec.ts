import { existsSync, mkdirSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { gameFileName } from '../../packages/engine/src/game.ts';
import { withoutWebgpu } from './android.ts';
import { adventure, openPublish } from './web-page.ts';

// Publier pour Windows et Linux (14l-2), avec les vrais boutons de Forge. En CI, les fichiers obtenus
// partent ensuite sur un vrai Windows et un vrai Linux, où le jeu est lancé (tests/desktop/play.ts).

const READERS = join(import.meta.dirname, '../../apps/forge-web/public/lecteur');
const missing = ['windows', 'linux'].filter((s) => !existsSync(join(READERS, `lecteur-${s}.bin`)));

async function save(page: Page, system: 'windows' | 'linux', to: string): Promise<string> {
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId(`publish-${system}`).click();
  const file = await download;
  await file.saveAs(to);
  await expect(page.getByTestId('publish-desktop-note')).toContainText('est enregistré');
  return file.suggestedFilename();
}

test('14l-2 · un jeu devient une application Windows et une application Linux, sans clé ni Internet', async ({ page, context }, info) => {
  // Les lecteurs sont construits par GitHub. Sur un poste sans eux, le test est sauté et le dit ; en CI, il échoue.
  test.skip(!process.env.CI && missing.length > 0, `lecteur pas construit ici : ${missing.join(', ')} (apps/player-desktop/README.md)`);
  await withoutWebgpu(page);
  const { name } = await openPublish(page, adventure());
  await page.getByTestId('publish-to-desktop').click();
  // Le lecteur, le moteur et le jeu viennent tous de Forge : aucune autre adresse n'est demandée.
  const outside: string[] = [];
  context.on('request', (r) => !/^(http:\/\/localhost:4173\/|data:|blob:)/.test(r.url()) && outside.push(r.url()));

  const windows = info.outputPath('jeu.exe');
  expect(await save(page, 'windows', windows)).toBe(gameFileName(name, '.exe'));
  await expect(page.getByTestId('publish-desktop-note')).toContainText('avertissement');
  const exe = await readFile(windows);
  expect(exe.subarray(0, 2).toString()).toBe('MZ');
  // Son nom, son icône (en quatre tailles, et en grand) et la page du jeu.
  expect(exe.includes(Buffer.from(`ProductName\0`, 'utf16le'))).toBe(true);
  expect(exe.includes(Buffer.from(`${name}\0`, 'utf16le'))).toBe(true);
  expect(exe.includes(Buffer.from([0, 0, 1, 0, 5, 0, 16, 16]))).toBe(true);
  expect(exe.includes(`<title>${name}</title>`)).toBe(true);

  const linux = info.outputPath('jeu.tar.gz');
  expect(await save(page, 'linux', linux)).toBe(gameFileName(`${name} - Linux`, '.tar.gz'));
  expect((await readFile(linux)).subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
  expect(outside).toEqual([]);

  // Ce que Windows risque de dire est expliqué avant que le joueur ne le voie.
  await page.getByTestId('publish-windows-rule').locator('summary').click();
  await expect(page.getByTestId('publish-windows-rule')).toContainText('Exécuter quand même');

  const out = process.env.FORGE_APPS_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    await copyFile(windows, join(out, gameFileName(name, '.exe')));
    await copyFile(linux, join(out, gameFileName(`${name} - Linux`, '.tar.gz')));
    await writeFile(join(out, 'jeu.json'), JSON.stringify({ name, version: '0.1.0' }));
  }
});

test('14l-2 : une version de Forge sans lecteur le dit, et n’enregistre rien', async ({ page }) => {
  await withoutWebgpu(page);
  await page.route('**/lecteur/lecteur-windows.bin', (route) => route.fulfill({ status: 404 }));
  await openPublish(page, adventure());
  await page.getByTestId('publish-to-desktop').click();
  let saved = false;
  page.on('download', () => (saved = true));
  await page.getByTestId('publish-windows').click();
  await expect(page.getByTestId('publish-desktop-note')).toHaveText('⚠ Le lecteur Windows n’est pas rangé dans cette version de Forge.');
  await expect(page.getByTestId('publish-windows')).toBeEnabled();
  expect(saved).toBe(false);
});
