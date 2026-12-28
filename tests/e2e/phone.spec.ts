import { expect, test, type Page } from '@playwright/test';
import { asked, insideTheApp } from './inside-app.ts';

// L'IA du téléphone (ADR-170), dans Forge pour Android : la page, avec un faux backend. Ce que fait le vrai est
// vérifié en Rust (src/phone.rs), puis sur un téléphone Android émulé, avec le vrai moteur (emulator.sh).

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
});

const NAME = 'gemma-4-e2b';
const answers = (page: Page) => page.getByRole('article', { name: 'Réponse de Forge AI' });
const where = (page: Page) => page.locator('.where');
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith('http') && hostname !== 'localhost') errors.push(`envoi vers ${r.url()}`);
  });
  return errors;
}

test('de « sans IA » à une conversation dans le téléphone : accord, coupure, reprise, arrêt', async ({ page }) => {
  const errors = watch(page);
  await insideTheApp(page, { phone: { name: NAME } });
  await page.goto('/#/assistant');
  await expect(where(page)).toContainText('Sans IA');
  const list = page.getByRole('list', { name: 'Modèles proposés' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('Téléchargement : 2,5 Go');
  await expect(page.getByText('Mets-toi en Wi-Fi')).toBeVisible();
  await expect(page.getByText('Ollama')).toHaveCount(0);
  await fits(page);

  // L'accord se donne dans une fenêtre du système, qui dit la taille : la page ne peut pas répondre à ta place.
  const system = (yes: boolean) => page.evaluate((yes) => void ((window as unknown as { system: { systemAnswer: boolean } }).system.systemAnswer = yes), yes);
  await system(false);
  await list.getByRole('button', { name: 'Télécharger (2,5 Go)' }).click();
  await expect(page.getByText('Refusé : rien n’a été téléchargé.')).toBeVisible();
  expect(await asked(page, 'ai_model_install')).toBeUndefined();
  expect(JSON.stringify((await asked(page, 'control_grant'))!.args)).toContain('avec LiteRT-LM (2,5 Go, licence Apache 2.0)');

  // Coupé en route, puis repris : même après avoir fermé Forge.
  await system(true);
  await list.getByRole('button', { name: 'Télécharger (2,5 Go)' }).click();
  await expect(page.locator('.models-progress')).toContainText(/[2-6]0 %/);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(list.getByRole('button', { name: /^Reprendre \(\d(,\d)? Go sur 2,5 Go\)$/ })).toBeVisible();
  await page.reload();
  await list.getByRole('button', { name: /^Reprendre/ }).click();
  await expect(where(page)).toContainText('Sur ton appareil');
  await expect(where(page)).toContainText(NAME);

  await page.getByLabel('Ton message').fill('Raconte-moi une histoire assez longue pour mon jeu');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByRole('article', { name: 'Réponse en cours' })).toContainText('Voici une réponse');
  await page.getByRole('button', { name: 'Arrêter' }).click();
  await expect(answers(page)).toContainText('Arrêtée à ta demande.');
  const { request } = (await asked(page, 'ai_local_stream'))!.args as { request: { engine: string; body: { messages: { role: string }[] } } };
  expect(request.engine).toBe('telephone');
  expect(request.body.messages.map((m) => m.role)).toEqual(['system', 'user']);
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(answers(page)).toContainText(`💻 Sur ton appareil ${NAME}`);
  expect(errors).toEqual([]);
});

test('mesurer la vitesse, essayer la puce graphique, supprimer le modèle', async ({ page }) => {
  const errors = watch(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await insideTheApp(page, { phone: { name: NAME, ready: true, gpu: 'rapide' } });
  await page.goto('/#/assistant');
  await expect(where(page)).toContainText(NAME);
  await page.getByText('Réglages de l’IA').click();
  const card = page.getByRole('region', { name: `Vitesse de ${NAME}` });
  await expect(card.getByRole('button', { name: 'Essayer la puce graphique' })).toHaveCount(0);

  await card.getByRole('button', { name: 'Mesurer la vitesse' }).click();
  await expect(card.getByRole('status')).toContainText('Mesure en cours');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'still');
  await card.getByRole('button', { name: 'Annuler' }).click();
  await expect(card.getByRole('button', { name: 'Mesurer la vitesse' })).toBeVisible();

  await card.getByRole('button', { name: 'Mesurer la vitesse' }).click();
  await expect(card).toContainText('Une réponse courte prend environ 12 s avec le processeur');
  await expect(card).toContainText('lit 220 jetons par seconde · en écrit 17 · premier mot après 0,9 s · chargement 1,5 s · mémoire de Forge 1,9 Go · température normale');
  await expect(card).toContainText('l’essai ferme Forge');
  const { request } = (await asked(page, 'ai_phone_measure'))!.args as { request: { gpu: boolean; system: string } };
  expect(request.gpu).toBe(false);
  expect(request.system).toContain('Forge');

  await card.getByRole('button', { name: 'Essayer la puce graphique' }).click();
  await expect(card).toContainText('Une réponse courte prend environ 6 s avec la puce graphique');
  await fits(page);
  await card.getByRole('button', { name: 'Copier' }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Google Pixel 6 · Android 16 · gemma-4-e2b');
  expect(copied.split('\n')).toHaveLength(4);

  await card.getByRole('button', { name: 'Supprimer le modèle (2,5 Go)' }).click();
  await expect(where(page)).toContainText('Sans IA');
  expect((await asked(page, 'ai_phone_remove'))!.args).toMatchObject({ model: NAME });
  await expect(page.getByRole('button', { name: 'Télécharger (2,5 Go)' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('une puce graphique qui se trompe n’est plus proposée ; un téléphone trop juste le sait avant de télécharger', async ({ page, browser }) => {
  await insideTheApp(page, { phone: { name: NAME, ready: true, gpu: 'fausse' } });
  await page.goto('/#/assistant');
  await page.getByText('Réglages de l’IA').click();
  const card = page.getByRole('region', { name: `Vitesse de ${NAME}` });
  await card.getByRole('button', { name: 'Mesurer la vitesse' }).click();
  await card.getByRole('button', { name: 'Essayer la puce graphique' }).click();
  await expect(card).toContainText('Puce graphique : pas utilisée. Elle a répondu faux à un calcul simple. Le processeur répond.');
  await expect(card.getByRole('button', { name: 'Essayer la puce graphique' })).toHaveCount(0);

  const small = await browser.newPage({ userAgent: await page.evaluate(() => navigator.userAgent) });
  await insideTheApp(small, { phone: { name: NAME, problem: 'Ce modèle demande un téléphone avec 8 Go de mémoire ou plus.' } });
  await small.goto('/#/assistant');
  await expect(small.getByText('Ce modèle demande un téléphone avec 8 Go')).toBeVisible();
  await expect(small.getByRole('button', { name: /Télécharger/ })).toHaveCount(0);
  await small.getByRole('button', { name: 'Conception 3D', exact: true }).click();
  await expect(answers(small)).toContainText('Forge, sans IA');
  await small.close();
});

test('dans un navigateur de téléphone : l’IA est dans l’application, et Forge le dit', async ({ page }) => {
  await page.goto('/#/assistant');
  await expect(page.getByText('dans l’application Forge pour Android')).toBeVisible();
  await expect(page.getByRole('button', { name: /Télécharger/ })).toHaveCount(0);
});

test('Mises à jour : rien ne dépasse de l’écran d’un téléphone', async ({ page }) => {
  await page.goto('/#/mises-a-jour');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await fits(page);
});
