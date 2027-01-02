import { expect, type Page } from '@playwright/test';

/** Crée un projet de jeu 3D (comme un débutant : l'idée, puis les choix proposés) ; renvoie son numéro et son nom. */
export async function createGameProject(page: Page) {
  await page.goto('/#/creer');
  await page.getByLabel('Ton idée').fill('Un jeu 3D à jouer sur mon cellulaire Android');
  await page.keyboard.press('Enter');
  while (await page.getByText(/Question \d sur 3 au plus/).isVisible()) {
    const question = page.locator('.question');
    const go = question.getByRole('button', { name: /Continuer/ });
    if (await go.count()) {
      if (await go.isDisabled()) await question.locator('.choice').first().click();
      await go.click();
    } else await question.locator('.choice').first().click();
  }
  await page.getByRole('button', { name: /^Forger/ }).click();
  await page.getByRole('link', { name: /Ouvrir mon projet/ }).click();
  await expect(page.locator('.project-head .eyebrow')).toContainText('Jeu vidéo');
  const id = decodeURIComponent(/#\/projet\/([^/]+)/.exec(page.url())![1]!);
  const name = (await page.locator('.project-head h1').innerText()).replace(/\s*v\d.*$/s, '').trim();
  return { id, name };
}

/** Tous les modèles de la scène sont là : l'éditeur a fini de les charger, et n'en cherche plus aucun. */
export async function modelsReady(page: Page) {
  await expect(page.getByTestId('editor-loading')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('editor-missing')).toHaveCount(0);
}

/** Ce que Forge a gardé pour les projets (14n-1) : le carnet de chacun, et une scène par niveau (`<projet>/<niveau>`). */
export const keptLevels = (page: Page): Promise<Record<string, any>> =>
  page.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const open = indexedDB.open('forge-engine-scenes');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all: Record<string, unknown> = {};
          const cursor = db.transaction('items').objectStore('items').openCursor();
          cursor.onerror = () => reject(cursor.error);
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at) return db.close(), resolve(all);
            all[String(at.key)] = JSON.parse(at.value as string);
            at.continue();
          };
        };
      }),
  );
