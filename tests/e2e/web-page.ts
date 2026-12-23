import { expect, type BrowserContext, type Page } from '@playwright/test';
import { levelsGame } from '../android/levels-game.ts';
import { withoutWebgpu } from './android.ts';
import { createEngineProject } from './project.ts';

/** Le jeu des essais : une introduction, puis deux niveaux à gagner ; le meilleur score est gardé. */
export const adventure = () => levelsGame('aventure', { record: { counter: 'Score', best: 'high' } });

/** Dans Forge : un projet neuf, dont la scène devient ce jeu, et le panneau « 🚀 Publier » ouvert. */
export async function openPublish(page: Page, game: Uint8Array) {
  const project = await createEngineProject(page);
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(project.id)}`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('editor-open-input').setInputFiles({ name: 'jeu.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(game) });
  await expect(page.getByTestId('editor-publish')).toBeEnabled();
  await page.getByTestId('editor-publish').click();
  return project;
}

/** Enregistre la page web (ou son ZIP) avec le vrai bouton ; renvoie son nom proposé. */
export async function savePage(page: Page, form: 'go' | 'zip', to: string): Promise<string> {
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId(`publish-page-${form}`).click();
  const file = await download;
  await file.saveAs(to);
  await expect(page.getByTestId('publish-page-note')).toContainText('est enregistré');
  return file.suggestedFilename();
}

/** Ouvre une page publiée et note tout ce qui n'irait pas : erreurs, refus de la politique de sécurité, demandes au réseau. */
export async function openGame(context: BrowserContext, url: string) {
  const page = await context.newPage();
  // Chromium sans écran ne montre pas un canvas WebGPU (voir engine.spec.ts) : le moteur dessine en WebGL2.
  await withoutWebgpu(page);
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => r.url() !== url && !/^(data|blob):/.test(r.url()) && problems.push(`demande au réseau : ${r.url()}`));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`refusé : ${e.violatedDirective} ${e.blockedURI}`)));
  await page.goto(url);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  return { page, problems };
}

/** Tient la flèche droite : le héros ramasse la pièce, et le niveau est gagné. */
export async function win(page: Page) {
  await page.keyboard.down('ArrowRight');
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.up('ArrowRight');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true');
}

/** Le jeu fermé juste après un niveau gagné se reprend au suivant, avec son score et son record. */
export async function resumes(page: Page) {
  await expect(page.getByTestId('opening-title')).toHaveText('Te revoilà !');
  await expect(page.getByTestId('opening-where')).toHaveText('Niveau 3/3 : La cave · Score : 1');
  await expect(page.getByTestId('opening-record')).toHaveText('🏆 Record · Score : 1');
}
