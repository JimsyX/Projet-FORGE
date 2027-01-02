import { expect, test, type Page } from '@playwright/test';
import { asked, insideTheApp } from './inside-app.ts';
import { fakeOllama, LOCAL_AI } from './ollama.ts';
import { createGameProject } from './project.ts';

// Forge AI (ADR-169) : une conversation gardée sur l'appareil. Rien ne part sur Internet sans accord, rien ne
// se télécharge sans accord, et l'indicateur dit toujours où partirait le prochain message.

const box = (page: Page) => page.getByLabel('Ton message');
const answers = (page: Page) => page.getByRole('article', { name: 'Réponse de Forge AI' });
const where = (page: Page) => page.locator('.where');

async function say(page: Page, text: string) {
  await box(page).fill(text);
  await page.getByRole('button', { name: 'Envoyer' }).click();
}

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Tout ce que la page demande ailleurs que chez elle ou au moteur de l'appareil.
  page.on('request', (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith('http') && !['localhost', '127.0.0.1', 'tauri.localhost', 'ipc.localhost'].includes(hostname)) errors.push(`envoi vers ${r.url()}`);
  });
  return errors;
}

test('sans IA : Forge répond avec ce qu’il sait, et explique comment en avoir une', async ({ page }) => {
  const errors = watch(page);
  await page.route(LOCAL_AI, (route) => route.abort('connectionrefused'));
  const { name } = await createGameProject(page);
  await page.goto('/#/');
  await expect(where(page)).toContainText('Sans IA');
  await page.getByRole('link', { name: 'Ajouter une IA' }).click();
  await expect(page.getByRole('link', { name: 'ollama.com' }).first()).toHaveAttribute('href', 'https://ollama.com/download');
  await page.goBack();
  await page.getByText('Plus d’idées').click();

  await page.getByRole('button', { name: 'Conception 3D', exact: true }).click();
  await expect(answers(page)).toContainText('Forge, sans IA');
  await expect(answers(page)).toContainText('une phrase en français');

  // Une question d'idées demande une IA : dit simplement, et la question n'est pas perdue.
  await say(page, 'Invente une histoire de dragon qui a peur du feu et qui voudrait devenir pompier');
  await expect(answers(page).last()).toContainText('Pas de réponse.');
  await expect(answers(page).last()).toContainText('Ollama');
  await expect(page.locator('.bubble-me').last()).toContainText('dragon');

  // À propos d'un projet : ses propres réponses, toujours sans IA.
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await page.getByText('Plus d’idées').click();
  await page.getByLabel('Projet concerné').selectOption({ label: name });
  await page.getByRole('button', { name: 'Combien de temps ?' }).click();
  await expect(answers(page)).toContainText('Effort estimé');
  await expect(page.locator('.composer')).toContainText(`À propos de : ${name}`);
  expect(errors).toEqual([]);
});

test('ouverte depuis Internet, la page ne cherche rien sur cet ordinateur : elle le dit (ADR-187)', async ({ page }) => {
  const errors = watch(page);
  const searched: string[] = [];
  page.on('request', (r) => LOCAL_AI.test(r.url()) && searched.push(r.url()));
  const site = 'http://forge.localhost:4173';
  await page.goto(`${site}/#/ia`);
  await expect(where(page)).toContainText('Sans IA');
  await expect(page.getByText('Cette page vient d’Internet')).toBeVisible();
  await page.goto(`${site}/#/`);
  await expect(where(page)).toContainText('Sans IA');
  expect(searched).toEqual([]);
  expect(errors.filter((e) => !e.startsWith(`envoi vers ${site}/`))).toEqual([]);
});

test('un modèle ne se télécharge qu’avec ton accord, en annonçant son poids', async ({ page }) => {
  const errors = watch(page);
  const engine = await fakeOllama(page, () => 'Bonjour', { models: [] });
  await page.goto('/#/ia');
  await expect(where(page)).toContainText('Sans IA');
  const list = page.getByRole('list', { name: 'Modèles proposés' });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list).toContainText('Téléchargement : 3,3 Go · mémoire utilisée : 4 Go · licence Apache 2.0, usage commercial permis');
  await expect(list.getByRole('listitem').filter({ hasText: 'Qwen 2.5 Coder · 14 milliards' })).toContainText('Téléchargement : 9 Go · mémoire utilisée : 11 Go · licence Apache 2.0, usage commercial permis');
  await expect(list.getByRole('listitem').filter({ hasText: 'Qwen 3 Coder · 30 milliards' })).toContainText('Téléchargement : 19 Go · mémoire utilisée : 22 Go · licence Apache 2.0, usage commercial permis');

  const button = list.getByRole('button', { name: 'Télécharger (1,4 Go)' });
  const dialog = page.getByRole('alertdialog');
  await button.click();
  await expect(dialog).toContainText('1,4 Go');
  await dialog.getByRole('button', { name: 'Refuser' }).click();
  await expect(page.getByText('Refusé : rien n’a été téléchargé.')).toBeVisible();
  expect(engine.pulled).toEqual([]);

  await button.click();
  await dialog.getByRole('button', { name: 'Approuver' }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(where(page)).toContainText('Sur ton appareil');
  await expect(where(page)).toContainText('qwen3:1.7b');
  expect(engine.pulled).toEqual(['qwen3:1.7b']);
  expect(errors).toEqual([]);
});

test('Forge propose Ollama quand seul un autre moteur local répond', async ({ page }) => {
  await page.route('http://127.0.0.1:11434/**', (route) => route.abort('connectionrefused'));
  await page.route('http://127.0.0.1:8080/**', (route) => route.fulfill({
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ data: [{ id: 'qwen3.5:4b' }] }),
  }));
  await page.goto('/#/forge');
  const suggestion = page.getByTestId('suggestion-engine');
  await expect(suggestion).toContainText('Un autre moteur local répond');
  await expect(suggestion.getByRole('link', { name: 'Voir comment l’installer' })).toBeVisible();
  await expect(page.getByTestId('suggestion-model-balanced')).toHaveCount(0);
});

test('Forge actualise ses propositions au début et à la fin du téléchargement, pas à chaque progrès', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'deviceMemory', { value: 8, configurable: true }));
  await fakeOllama(page, () => 'Bonjour', { models: [] });
  await page.goto('/#/forge');
  const light = page.getByTestId('suggestion-model-light');
  await expect(light).toBeVisible();
  const probes: string[] = [];
  page.on('request', (request) => {
    if (request.url() === 'http://127.0.0.1:11434/api/version') probes.push(request.url());
  });
  await light.getByRole('button', { name: 'Télécharger' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  await expect(page.getByTestId('suggestion-model-balanced')).toBeVisible();
  expect(probes.length).toBeLessThanOrEqual(3);
});

test('une conversation : au fil de l’eau, « Arrêter », gardée sur l’appareil, effacée sur demande', async ({ page }) => {
  // Comme sur un téléphone dont le composant web d'Android date un peu (vu sur l'émulateur, en version 113).
  await page.addInitScript(() => Reflect.deleteProperty(AbortSignal, 'any'));
  const errors = watch(page);
  const long = 'Un petit mot après l’autre. '.repeat(40);
  const engine = await fakeOllama(page, (b) => (b.messages.at(-1)!.content.includes('longue') ? long : 'Trois idées :\n\n*   **Un labyrinthe**\n\n*   Une course\n'), { wait: 25, models: ['qwen2.5:7b', 'qwen2.5:3b'] });
  await page.goto('/#/assistant');
  await expect(where(page)).toContainText('Sur ton appareil');
  await page.getByText('Plus d’idées').click();
  await page.getByRole('button', { name: 'Trouve trois idées de petits jeux faciles à faire' }).click();
  await expect(answers(page).locator('li')).toHaveCount(2);
  await expect(answers(page).locator('strong')).toHaveText('Un labyrinthe');
  await expect(answers(page)).toContainText('qwen2.5:7b');

  // La réponse se lit pendant qu'elle s'écrit, même en revenant d'une autre page ; l'ambiance laisse le processeur à l'IA.
  await say(page, 'Raconte une histoire longue sur le deuxième jeu, avec des détails');
  const writing = page.getByRole('article', { name: 'Réponse en cours' });
  await expect(writing).toContainText('Un petit mot');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'still');
  await page.goto('/#/projets');
  await page.goto('/#/assistant');
  await expect(writing).toContainText('Un petit mot');
  await page.getByRole('button', { name: 'Arrêter' }).click();
  await expect(answers(page).last()).toContainText('Arrêtée à ta demande.');
  await expect(answers(page).last()).toContainText('Un petit mot');
  await expect.poll(() => engine.stopped).toBe(1);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'live');
  // L'IA a relu le début de la conversation.
  const sent = engine.seen.at(-1)!;
  expect(sent.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(sent.messages[0]!.content).toContain('Forge');

  // Un mot de passe ne part jamais, même vers l'IA de l'appareil.
  const before = engine.seen.length;
  await say(page, `Voici ma clé, garde-la : AIza${'x'.repeat(35)}`);
  await expect(page.getByRole('alert')).toContainText('ne l’envoie pas et ne le garde pas');
  expect(engine.seen).toHaveLength(before);

  // Gardée sur l'appareil, puis effacée pour de bon.
  await page.reload();
  await expect(page.locator('.bubble-me')).toHaveCount(2);
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await expect(page.getByRole('heading', { name: 'Que veux-tu créer ?' })).toBeVisible();
  await page.getByText('Plus d’idées').click();
  await page.getByRole('button', { name: 'Conception 3D', exact: true }).click();
  await expect(answers(page)).toContainText('Forge, sans IA');
  const menu = page.getByRole('navigation', { name: 'Menu de Forge' });
  await page.getByRole('button', { name: 'Ouvrir le menu' }).click();
  await expect(menu.locator('.menu-talks li')).toHaveCount(2);
  page.once('dialog', (d) => void d.dismiss());
  await menu.getByRole('button', { name: 'Tout effacer' }).click();
  await expect(menu.locator('.menu-talks li')).toHaveCount(2);
  await menu.getByRole('link', { name: /^Trouve/ }).click();
  await expect(page).toHaveURL(/#\/assistant\/.+/);
  await expect(page.locator('.bubble-me')).toHaveCount(2);
  await page.getByRole('button', { name: 'Ouvrir le menu' }).click();
  page.once('dialog', (d) => void d.accept());
  await menu.getByRole('button', { name: /^Effacer « Trouve/ }).click();
  await expect(menu.locator('.menu-talks li')).toHaveCount(1);
  page.once('dialog', (d) => void d.accept());
  await menu.getByRole('button', { name: /^Effacer «/ }).click();
  await expect(menu.locator('.menu-talks li')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.bubble-me')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Que veux-tu créer ?' })).toBeVisible();

  // Les réglages : le modèle qui répond se choisit, et le journal ne garde jamais ce qui est écrit.
  await page.goto('/#/ia');
  await expect(page.getByRole('table', { name: 'Modèles disponibles' })).toContainText('pas pour un projet à vendre');
  await page.getByLabel('Modèle pour la conversation').selectOption('qwen2.5:3b');
  await expect(where(page)).toContainText('qwen2.5:3b');
  await page.goto('/#/');
  await say(page, 'Un petit texte pour mon écran de victoire, plein de joie');
  await expect(answers(page)).toContainText('qwen2.5:3b');
  await page.goto('/#/ia');
  const journal = page.getByRole('table', { name: 'Journal de l’IA' });
  await expect(journal).toContainText('Conversation');
  await expect(journal).not.toContainText('victoire');
  // Dans un navigateur, l'IA distante n'existe pas : pas de réglage pour l'allumer.
  await expect(page.getByLabel('Mode de l’IA')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('au téléphone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('l’indicateur et le bouton restent à l’écran, le texte ne passe pas dessous et rien ne dépasse', async ({ page }) => {
    await fakeOllama(page, () => Array.from({ length: 25 }, (_, i) => `Paragraphe ${i + 1}, assez long pour passer à la ligne sur un téléphone.`).join('\n\n'));
    await page.goto('/#/assistant');
    await say(page, 'Une question');
    await expect(answers(page)).toContainText('Paragraphe 25');
    const foot = answers(page).locator('.bubble-foot');
    // Tout en bas : la fin de la réponse est lisible, juste au-dessus de la zone d'écriture.
    await expect.poll(async () => (await page.locator('.composer').boundingBox())!.y - ((await foot.boundingBox())!.y + (await foot.boundingBox())!.height)).toBeGreaterThan(0);
    await page.evaluate(() => window.scrollBy(0, -700));
    for (const part of [where(page), page.getByRole('button', { name: 'Envoyer' })]) await expect(part).toBeInViewport({ ratio: 1 });
    const composer = (await page.locator('.composer').boundingBox())!;
    expect(composer.y + composer.height).toBeLessThanOrEqual(845);
    // Rien ne dépasse sur le côté, réglages et journal ouverts compris (innerWidth, lui, s'élargirait avec la page).
    await page.goto('/#/ia');
    await expect(page.getByRole('table', { name: 'Journal de l’IA' }).getByRole('row')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test('dans l’application : l’IA distante est éteinte, et seule la fenêtre du système peut l’allumer', async ({ page }) => {
  const errors = watch(page);
  await insideTheApp(page, { model: 'qwen3.5:4b' });
  await page.goto('/#/assistant');
  await expect(where(page)).toContainText('Sur ton appareil');

  // La réponse passe par le backend, mot à mot ; « Arrêter » la coupe là-bas aussi.
  await say(page, 'Raconte-moi une histoire assez longue pour mon jeu');
  await expect(page.getByRole('article', { name: 'Réponse en cours' })).toContainText('Voici une réponse');
  await page.getByRole('button', { name: 'Arrêter' }).click();
  await expect(answers(page)).toContainText('Arrêtée à ta demande.');
  const started = (await asked(page, 'ai_local_stream'))!.args as { request: { id: string; engine: string; path: string } };
  expect(started.request).toMatchObject({ engine: 'ollama', path: '/api/chat' });
  expect((await asked(page, 'ai_local_stop'))!.args).toEqual({ id: started.request.id });
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(answers(page)).toContainText('Copier');
  await expect(answers(page)).not.toContainText('Arrêtée');

  await page.goto('/#/ia');
  const mode = page.getByLabel('Mode de l’IA');
  await expect(mode).toHaveValue('local-only');
  await page.evaluate(() => ((window as unknown as { system: { systemAnswer: boolean } }).system.systemAnswer = false));
  await mode.selectOption('auto');
  await expect(page.getByText('Refusé : rien n’a été modifié.')).toBeVisible();
  await expect(mode).toHaveValue('local-only');

  await page.evaluate(() => ((window as unknown as { system: { systemAnswer: boolean } }).system.systemAnswer = true));
  await mode.selectOption('auto');
  await expect(mode).toHaveValue('auto');
  // L'IA de l'appareil reste la première, même quand la distante est permise.
  await expect(where(page)).toContainText('Sur ton appareil');
  await mode.selectOption('local-only');
  expect((await asked(page, 'ai_cloud_enable'))!.args).toMatchObject({ on: false });
  expect(errors).toEqual([]);
});

test('une action : le plan d’abord, puis l’accord ; tout est noté et s’annule (ADR-186)', async ({ page }) => {
  const errors = watch(page);
  await page.route(LOCAL_AI, (route) => route.abort('connectionrefused'));
  await page.goto('/#/assistant');
  const plan = page.getByRole('article', { name: 'Plan proposé' });
  const report = page.getByRole('article', { name: 'Ce que l’IA a fait' });

  // Refusé : rien n'est créé.
  await say(page, 'Crée un site pour mon restaurant');
  await expect(plan.getByRole('listitem')).toHaveCount(1);
  await plan.getByRole('button', { name: 'Non merci' }).click();
  await expect(plan).toHaveCount(0);
  await page.goto('/#/projets');
  await expect(page.getByText('Chez Élise')).toHaveCount(0);

  // Accepté : trois modules travaillent à la suite.
  await page.goto('/#/assistant');
  await say(page, 'Crée un jeu de plateforme, puis renomme-le en Le grand saut et joue');
  await expect(plan.getByRole('listitem')).toHaveCount(3);
  await plan.getByRole('button', { name: 'D’accord, fais-le' }).click();
  await expect(report).toContainText('s’appelle maintenant « Le grand saut »');
  await report.getByRole('button', { name: 'Annuler' }).click();
  await expect(report).toContainText('Annulé.');
  await report.getByRole('link', { name: 'Y aller' }).click();
  await expect(page).toHaveURL(/#\/jouer\/prj/);

  // Le journal reste, même après avoir rouvert Forge.
  await page.goto('/#/assistant');
  await page.reload();
  await page.goto('/#/ia');
  const log = page.getByRole('list', { name: 'Journal de l’IA' });
  await expect(log.getByRole('listitem')).toHaveCount(3);
  await expect(log).toContainText('annulé');
  expect(errors).toEqual([]);
});

test('une demande courte donne des choix, et « cherche » lit les fichiers de l’appareil (ADR-188)', async ({ page }, info) => {
  const errors = watch(page);
  await page.route(LOCAL_AI, (route) => route.abort('connectionrefused'));
  const { name } = await createGameProject(page);
  await page.goto('/#/');
  const offer = page.getByRole('article', { name: 'Choix proposés' });
  const plan = page.getByRole('article', { name: 'Plan proposé' });
  const findings = page.getByRole('article', { name: 'Résultats de la recherche' });

  // « un jeu » : trois choix, le recommandé d'abord. Écrire « 1 » suffit, et rien n'est fait sans ton accord.
  await say(page, 'Un jeu');
  await expect(offer.getByRole('listitem')).toHaveCount(3);
  await expect(offer.getByRole('listitem').first()).toContainText('Recommandé');
  await info.attach('choix', { body: await page.screenshot(), contentType: 'image/png' });
  await say(page, '1');
  await expect(plan.getByRole('listitem')).toHaveCount(1);
  await expect(offer).toHaveCount(0);
  await plan.getByRole('button', { name: 'Non merci' }).click();

  // Le nom d'un projet, ou d'une application de Prisme.
  await say(page, name);
  await offer.getByRole('button', { name: /L’ouvrir/ }).click();
  await expect(plan).toContainText(name);
  await plan.getByRole('button', { name: 'Non merci' }).click();
  await say(page, 'Hope');
  await expect(offer).toContainText('calendrier');

  // Chercher : dans le projet et dans la carte de Prisme, avec la ligne, sans rien envoyer.
  await offer.getByRole('button', { name: /Chercher « Hope »/ }).click();
  await expect(findings).toContainText('PRISME_ECOSYSTEM.md, ligne');
  await say(page, `cherche ${name}`);
  await expect(findings.getByRole('link', { name }).first()).toHaveAttribute('href', /#\/projet\/prj/);
  await info.attach('recherche', { body: await page.screenshot(), contentType: 'image/png' });
  await say(page, 'cherche zzqqxx');
  await expect(findings).toContainText('Je n’ai rien trouvé');
  await findings.getByRole('button', { name: 'Demander plutôt à Forge AI' }).click();
  await expect(answers(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});
