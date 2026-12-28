import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { createGameProject } from './project.ts';

// Parcours complet de Forge : il garantit qu'aucune fonctionnalité n'est perdue
// lors des évolutions (réorganisation, mises à jour de dépendances…).

// Moteurs d'IA locaux que Forge cherche sur la machine (absents pendant les tests, sauf simulation).
const LOCAL_AI = /^http:\/\/127\.0\.0\.1:(11434|8080)\//;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    // Le navigateur signale toujours une connexion refusée : c'est attendu quand aucun moteur n'est lancé.
    if (m.type() !== 'error' || (m.text().startsWith('Failed to load resource') && LOCAL_AI.test(m.location().url))) return;
    errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Quatre projets faits avec la version d'avant ADR-168 : podcast, application, jeu multijoueur, moteur graphique. */
const BEFORE = JSON.parse(readFileSync(new URL('../../packages/forge-domain/test/fixtures/projects-before-cleanup.json', import.meta.url), 'utf8')) as { id: string; name: string }[];

const click = (page: Page, label: string) => page.getByRole('button', { name: label, exact: false }).first().click();

/** Répond à la fenêtre d'approbation de Forge Control. */
async function decide(page: Page, verdict: 'Approuver' | 'Refuser', expected: RegExp) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(expected);
  await dialog.getByRole('button', { name: verdict }).click();
  await expect(dialog).toBeHidden();
}

/** Espace de chaque section d'un projet (phase 13c). */
const SPACE_OF: Record<string, string> = {
  Étapes: 'Créer', 'Plan détaillé': 'Créer', Visuel: 'Créer', Code: 'Créer', Agents: 'Créer', Prototype: 'Créer',
  Vérifications: 'Tester', Sécurité: 'Tester', Analyse: 'Tester',
  Diffuser: 'Publier', Versions: 'Publier', Documentation: 'Publier',
  Blueprint: 'Avancé', Architecture: 'Avancé', Vision: 'Avancé', Références: 'Avancé',
};

/** Ouvre une section d'un projet : d'abord son espace, puis la section (mode Expert). */
async function openSection(page: Page, label: string) {
  const space = SPACE_OF[label];
  if (!space) throw new Error(`Section inconnue : ${label}`);
  const spaces = page.getByRole('navigation', { name: 'Espaces du projet' });
  await expect(spaces).toBeVisible();
  // En mode Débutant, « Voir tout » passe en mode Expert.
  const more = spaces.getByRole('button', { name: /Voir tout/ });
  if (await more.count()) await more.click();
  await page.getByRole('navigation', { name: 'Espaces du projet' }).getByRole('link', { name: new RegExp(`^${space}`) }).click();
  // L'essentiel d'un espace n'a pas d'onglets ; les autres sections, oui (mode Expert).
  const essential = ['Étapes', 'Vérifications', 'Diffuser'].includes(label);
  if (!essential) await page.getByRole('navigation', { name: 'Sections de l’espace' }).getByRole('link', { name: label, exact: true }).click();
}

/** Passe en mode Expert (toutes les sections du projet), mémorisé sur l'appareil. */
async function expertMode(page: Page) {
  if (!page.url().startsWith('http')) await page.goto('/');
  await page.evaluate(() => localStorage.setItem('forge.mode', 'expert'));
  await page.reload();
}

/** Crée le projet « Luciole » via le questionnaire complet (« Toutes les questions »), en mode Expert. */
async function createProject(page: Page) {
  await expertMode(page);
  await page.goto('/#/questions');
  await click(page, 'Jeu vidéo');
  await page.locator('textarea').fill('Un jeu de plateforme où une luciole éclaire la forêt');
  await click(page, 'Continuer');
  for (const a of ['Pour le vendre', 'Débutant', '3D', 'Plateforme']) await click(page, a);
  for (const p of ['Navigateur', 'Android', 'Windows']) await page.getByRole('button', { name: p }).click();
  await click(page, 'Continuer');
  for (const a of ['Le grand public', 'Oui', 'Seul', 'Gratuit uniquement', 'Un mois']) await click(page, a);
  await page.getByPlaceholder('Mon projet').fill('Luciole');
  await click(page, 'Créer le projet');
  await expect(page.getByRole('heading', { name: /Luciole/ })).toBeVisible();
}

/**
 * Gèle `Object.prototype` comme Tauri sur ordinateur (freezePrototype). Le script ne s'applique
 * qu'au chargement d'une page : on recharge, puis on vérifie que le gel est bien actif.
 */
async function freezeLikeDesktop(page: Page) {
  await page.addInitScript(() => Object.freeze(Object.prototype));
  await page.reload();
  expect(await page.evaluate(() => Object.isFrozen(Object.prototype))).toBe(true);
}

test.beforeEach(async ({ page }) => {
  // Chaque test part d'un stockage vide.
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
});

test('les Coulisses montrent les 17 modules actifs', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/coulisses');
  await expect(page.getByRole('heading', { name: 'Coulisses' })).toBeVisible();
  await expect(page.locator('.stat').first()).toContainText('17/17');
  expect(errors).toEqual([]);
});

test('module créé avec Forge : désactivé, activé seulement avec ton accord, puis réactivé au démarrage', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/coulisses');
  const card = page.locator('[data-module="builder.exemple"]');
  await expect(card).toContainText('désactivé');
  // Un refus n'active rien.
  await card.getByRole('button', { name: /Activer/ }).click();
  await decide(page, 'Refuser', /Activer un module créé avec Forge[\s\S]*builder\.exemple@0\.1\.0#[0-9a-f]{64}/);
  await expect(page.getByRole('alert')).toContainText(/refus/i);
  await expect(card).toContainText('désactivé');
  await card.getByRole('button', { name: /Activer/ }).click();
  await decide(page, 'Approuver', /ni réseau, ni fichiers/);
  await expect(card).toContainText('actif');
  // Au prochain démarrage, son contenu n'ayant pas changé, il est réactivé sans redemander.
  await page.reload();
  await expect(page.locator('[data-module="builder.exemple"]')).toContainText('actif');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.locator('[data-module="builder.exemple"]').getByRole('button', { name: 'Désactiver' }).click();
  await expect(page.locator('[data-module="builder.exemple"]')).toContainText('désactivé');
  expect(errors).toEqual([]);
});

test('questionnaire → projet → versions → retour arrière → export', async ({ page }) => {
  const errors = watchErrors(page);
  await createProject(page);

  // Chaque section de chaque espace s'affiche sans texte cassé (sauf les studios, testés à part).
  const sections = ['Étapes', 'Plan détaillé', 'Prototype', 'Vérifications', 'Sécurité', 'Analyse', 'Diffuser', 'Versions', 'Documentation', 'Architecture', 'Vision', 'Références'];
  for (const t of sections) {
    await openSection(page, t);
    await expect(page.locator('.content')).not.toContainText(/introuvable|undefined|NaN/);
  }

  // Blueprint v1 : valide, téléchargeable, conserve les réponses au questionnaire.
  await openSection(page, 'Blueprint');
  await expect(page.getByText('Valide', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Contenu du Blueprint')).toContainText('"$blueprint": "1.0.0"');
  await expect(page.getByLabel('Contenu du Blueprint')).toContainText('Un jeu de plateforme où une luciole éclaire la forêt');
  const bpFile = page.waitForEvent('download');
  await click(page, 'Télécharger forge.blueprint.json');
  expect((await bpFile).suggestedFilename()).toBe('forge.blueprint.json');

  // Nouvelle version puis retour arrière.
  await openSection(page, 'Versions');
  await page.getByRole('radio', { name: 'Nouvelle fonction' }).click();
  await page.getByPlaceholder('Qu’est-ce qui change ?').fill('Ajout du niveau 2');
  await click(page, 'Enregistrer la version');
  await expect(page.locator('h1 .badge')).toHaveText('v0.2.0');
  // Le retour arrière demande une approbation : refusée, rien ne change ; approuvée, il a lieu.
  await click(page, 'Revenir à la version précédente');
  await decide(page, 'Refuser', /Migrer ou restaurer/);
  await expect(page.locator('h1 .badge')).toHaveText('v0.2.0');
  await click(page, 'Revenir à la version précédente');
  await decide(page, 'Approuver', /Revenir à la version 0\.1\.0/);
  await expect(page.locator('h1 .badge')).toHaveText('v0.1.0');

  // Export de l'archive.
  await openSection(page, 'Diffuser');
  const download = page.waitForEvent('download');
  await click(page, 'Télécharger l’archive');
  expect((await download).suggestedFilename()).toBe('luciole-v0.1.0.forge.json');
  expect(errors).toEqual([]);
});

test('Evolution : préparer → vérifier → intégrer → revenir en arrière', async ({ page }) => {
  const errors = watchErrors(page);
  await createProject(page);
  await openSection(page, 'Blueprint');
  const content = page.getByLabel('Contenu du Blueprint');
  await expect(content).toContainText('"version": "0.1.0"');

  // 1. Préparer : la version stable ne bouge pas.
  await click(page, 'Modifier le Blueprint');
  const editor = page.getByLabel('Blueprint proposé');
  await editor.fill((await editor.inputValue()).replace('"version": "0.1.0"', '"version": "0.2.0"').replace('"name": "Luciole"', '"name": "Luciole HD"'));
  await page.getByLabel('Titre de la modification').fill('Passage en HD');
  await click(page, 'Préparer la modification');
  await expect(content).toContainText('"version": "0.1.0"');

  // 2. Vérifier : contrôles réussis, différences visibles.
  const proposal = page.locator('.card', { hasText: 'Proposition : Passage en HD' });
  await expect(proposal.getByText('Vérifiée')).toBeVisible();
  await expect(proposal.getByLabel('Différences dans forge.blueprint.json')).toContainText('+   "name": "Luciole HD"');

  // 3. Intégrer : modification ordinaire par toi → autorisée d'office et journalisée.
  await proposal.getByRole('button', { name: 'Intégrer' }).click();
  await expect(content).toContainText('"version": "0.2.0"');
  await expect(proposal).toBeHidden();

  // Une proposition qui échoue aux contrôles ne peut pas être intégrée.
  await click(page, 'Modifier le Blueprint');
  await editor.fill((await editor.inputValue()).replace('"name": "Luciole HD"', '"name": "Luciole 4K"'));
  await page.getByLabel('Titre de la modification').fill('Oubli de version');
  await click(page, 'Préparer la modification');
  const blocked = page.locator('.card', { hasText: 'Proposition : Oubli de version' });
  await expect(blocked.getByText('Bloquée')).toBeVisible();
  await expect(blocked).toContainText('doit augmenter');
  await expect(blocked.getByRole('button', { name: 'Intégrer' })).toBeDisabled();
  await blocked.getByRole('button', { name: 'Abandonner' }).click();
  await expect(blocked).toBeHidden();

  // 4. Revenir en arrière : approbation obligatoire ; un refus ne change rien.
  const history = page.getByLabel('Historique du Blueprint');
  await history.getByRole('button', { name: 'Revenir à cette version' }).click();
  await decide(page, 'Refuser', /Revenir à la version « Version initiale »/);
  await expect(page.getByRole('alert')).toContainText('Refusé');
  await expect(content).toContainText('"version": "0.2.0"');
  await history.getByRole('button', { name: 'Revenir à cette version' }).first().click();
  await decide(page, 'Approuver', /Migrer ou restaurer/);
  await expect(content).toContainText('"version": "0.1.0"');

  // L'historique est conservé, y compris après rechargement.
  await page.reload();
  await expect(history.locator('li')).toHaveCount(3);
  await expect(history).toContainText('Retour à « Version initiale »');
  expect(errors).toEqual([]);
});

test('mises à jour appliquées et conservées après rechargement', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/mises-a-jour');
  await expect(page.getByRole('heading', { name: 'Mises à jour' })).toBeVisible();
  await click(page, 'Tout mettre à jour');
  // Une seule approbation pour l'ensemble, avec le détail de chaque élément.
  await decide(page, 'Approuver', /Références : v1\.0\.0 → v1\.1\.0/);
  await expect(page.locator('[role=status]')).toContainText('1 mise(s) à jour appliquée(s)');
  await page.reload();
  const row = page.locator('tr', { hasText: 'forge.ai.references' });
  await expect(row.locator('.badge').first()).toHaveText('v1.1.0');
  expect(errors).toEqual([]);
});

test('l’assistant répond sans erreur', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/assistant');
  await page.getByRole('button', { name: 'Quels outils utiliser ?' }).click();
  await page.getByRole('button', { name: 'WebGPU' }).click();
  await page.getByLabel('Question').fill('Comment trouver un nom accrocheur ?');
  await click(page, 'Demander');
  await page.goto('/#/documentation');
  await page.getByPlaceholder('Rechercher…').fill('mises à jour');
  expect(errors).toEqual([]);
});

test('création rapide : une phrase, trois questions au plus, projet prêt', async ({ page }) => {
  const errors = watchErrors(page);
  let clicks = 0;
  const tap = async (name: string | RegExp) => {
    clicks++;
    await page.getByRole('button', { name }).first().click();
  };
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Que veux-tu forger/ })).toBeVisible();
  const started = Date.now();
  await page.getByLabel('Ton idée').fill('un site pour présenter mes photos de voyage');
  await page.keyboard.press('Enter');

  // Forge montre ce qu'il a compris, et chaque élément se corrige.
  const understood = page.getByRole('region', { name: 'Forge a compris' });
  await expect(understood.getByRole('button', { name: /Site web/ })).toBeVisible();
  await expect(understood.getByRole('button', { name: /^Portfolio/ })).toBeVisible();

  // Au plus trois questions, une par écran.
  let asked = 0;
  while (await page.getByText(/Question \d sur 3 au plus/).isVisible()) {
    asked++;
    expect(asked).toBeLessThanOrEqual(3);
    const question = page.locator('.question');
    const multi = await question.getByRole('button', { name: /Continuer/ }).count();
    if (multi) {
      if (await question.getByRole('button', { name: /Continuer/ }).isDisabled()) {
        clicks++;
        await question.locator('.choice').first().click();
      }
      clicks++;
      await question.getByRole('button', { name: /Continuer/ }).click();
    } else {
      clicks++;
      await question.locator('.choice').first().click();
    }
  }
  expect(asked).toBeGreaterThan(0);

  // Nom proposé à partir de l'idée, réglages par défaut visibles.
  await expect(page.getByLabel('Nom du projet')).toHaveValue('Mes photos de voyage');
  await expect(page.getByText(/Choisi pour toi/)).toBeVisible();
  await tap(/^Forger/);
  await expect(page.getByRole('heading', { name: 'Ton projet est prêt' })).toBeVisible({ timeout: 5_000 });
  for (const step of ['Idée comprise', 'Outils choisis', 'Plan préparé', 'Contrôles', 'Projet enregistré']) await expect(page.getByText(step, { exact: true })).toBeVisible();
  clicks++;
  await page.getByRole('link', { name: /Ouvrir mon projet/ }).click();
  await expect(page.getByRole('heading', { name: /Mes photos de voyage/ })).toBeVisible();

  // Moins d'une minute, et peu de gestes : la phrase, au plus 6 clics de questions, Forger, Ouvrir.
  expect(Date.now() - started).toBeLessThan(60_000);
  expect(clicks).toBeLessThanOrEqual(8);
  expect(errors).toEqual([]);
});

test('création rapide : un modèle, puis correction d’un choix', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Vitrine élégante/ }).click();
  // Un modèle ne pose aucune question : on arrive directement au nom.
  await expect(page.getByLabel('Nom du projet')).toHaveValue('Ma vitrine');
  // Corriger un élément compris : passer la vitrine en blog.
  await page.getByRole('region', { name: 'Forge a compris' }).getByRole('button', { name: /^Vitrine/ }).click();
  await page.locator('.question').getByRole('button', { name: 'Blog' }).click();
  await expect(page.getByRole('region', { name: 'Forge a compris' }).getByRole('button', { name: /^Blog/ })).toBeVisible();
  await page.getByLabel('Nom du projet').fill('Carnet de braise');
  await page.getByRole('button', { name: /^Forger/ }).click();
  await page.getByRole('link', { name: /Ouvrir mon projet/ }).click();
  await expect(page.getByRole('heading', { name: /Carnet de braise/ })).toBeVisible();
  // Le projet apparaît ensuite dans « Reprendre ».
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Reprendre' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Carnet de braise/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('création rapide : idée non reconnue, puis « Toutes les questions » reprend ce qui est compris', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByLabel('Ton idée').fill('un truc sympa');
  await page.getByRole('button', { name: /^Forger/ }).click();
  // Le type n'a pas été compris : c'est la première question.
  await expect(page.getByRole('heading', { name: 'Que veux-tu créer ?' })).toBeVisible();
  // Trois types seulement : ceux qui vont jusqu'à un résultat (ADR-168).
  await expect(page.locator('.question .choice strong')).toHaveText(['Jeu vidéo', 'Site web', 'Conception 3D']);
  await page.locator('.question').getByRole('button', { name: /Site web/ }).click();
  await page.getByRole('button', { name: 'Toutes les questions' }).click();
  await expect(page.getByRole('heading', { name: 'Toutes les questions' })).toBeVisible();
  // Le questionnaire complet ne repose pas la question du type.
  await expect(page.getByRole('heading', { name: 'Que veux-tu créer ?' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Créer', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  expect(errors).toEqual([]);
});

test('projet simplifié : mode Débutant, prochaine étape, progression gardée, mode Expert', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Vitrine élégante/ }).click();
  await page.getByRole('button', { name: /^Forger/ }).click();
  await page.getByRole('link', { name: /Ouvrir mon projet/ }).click();
  await expect(page.getByRole('heading', { name: /Ma vitrine/ })).toBeVisible();
  const id = decodeURIComponent(new URL(page.url()).hash.split('/')[2]!);

  // Débutant par défaut : trois espaces, l'essentiel seulement.
  const spaces = page.getByRole('navigation', { name: 'Espaces du projet' });
  await expect(spaces.getByRole('link')).toHaveText([/^Créer/, /^Tester/, /^Publier/]);
  await expect(page.getByRole('navigation', { name: 'Sections de l’espace' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Débutant' })).toHaveAttribute('aria-checked', 'true');

  // La prochaine étape, cochée d'un geste : l'avancement monte.
  const ring = page.locator('.project-head .ring');
  const before = Number((await ring.getAttribute('aria-label'))!.match(/(\d+) %/)![1]);
  const next = page.locator('.next-title');
  const first = await next.textContent();
  await page.getByRole('button', { name: /C’est fait/ }).click();
  await expect(next).not.toHaveText(first!);
  const after = Number((await ring.getAttribute('aria-label'))!.match(/(\d+) %/)![1]);
  expect(after).toBeGreaterThan(before);

  // Tester : une vérification cochée reste cochée après rechargement, sans créer de version.
  await spaces.getByRole('link', { name: /^Tester/ }).click();
  await expect(page.getByText(/vérifications? sur \d+/)).toBeVisible();
  const check = page.locator('.checklist input[type="checkbox"]').first();
  await check.check();
  await page.reload();
  await expect(page.locator('.checklist input[type="checkbox"]').first()).toBeChecked();
  await expect(page.locator('h1 .badge')).toHaveText('v0.1.0');

  // Publier : l'essentiel (où publier, version, archive).
  await spaces.getByRole('link', { name: /^Publier/ }).click();
  await expect(page.getByRole('heading', { name: 'Enregistrer une version' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Télécharger l’archive/ })).toBeVisible();

  // Une ancienne adresse de section Expert s'ouvre quand même, avec une note.
  await page.goto(`/#/projet/${encodeURIComponent(id)}/blueprint`);
  await expect(page.getByRole('note')).toContainText('mode Expert');
  await expect(page.getByLabel('Contenu du Blueprint')).toBeVisible();
  await page.getByRole('note').getByRole('button', { name: 'Passer en mode Expert' }).click();
  await expect(spaces.getByRole('link')).toHaveText([/^Créer/, /^Tester/, /^Publier/, /^Avancé/]);
  await expect(page.getByRole('navigation', { name: 'Sections de l’espace' }).getByRole('link', { name: 'Blueprint', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('note')).toHaveCount(0);

  // Le réglage vaut pour toute l'application et se retrouve dans les Coulisses.
  await page.goto('/#/coulisses');
  await expect(page.getByRole('radio', { name: 'Expert' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Débutant' }).click();

  // « Reprendre » montre l'avancement et la prochaine étape.
  await page.goto('/');
  const row = page.getByRole('link', { name: /Ma vitrine/ });
  await expect(row).toContainText('Prochaine étape');
  await expect(row.getByRole('img', { name: /avancement \d+ %/ })).toBeVisible();

  // Sur téléphone, rien ne dépasse.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/projet/${encodeURIComponent(id)}`);
  await expect(page.getByRole('heading', { name: /Ma vitrine/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('une idée que Forge ne sait pas encore mener au bout : il le dit, et propose ce qui marche', async ({ page }) => {
  const errors = watchErrors(page);
  const say = async (text: string) => {
    await page.goto('/');
    await page.getByLabel('Ton idée').fill(text);
    await page.keyboard.press('Enter');
  };
  await say('un podcast hebdomadaire');
  const notYet = page.getByTestId('idea-not-yet');
  await expect(notYet).toContainText('Forge ne sait pas encore créer des podcasts jusqu’au bout');
  await expect(page.locator('.question .choice strong')).toHaveText(['Jeu vidéo', 'Site web', 'Conception 3D']);
  await expect(page.getByRole('region', { name: 'Forge a compris' })).toHaveCount(0);
  // Le lien mène aux prochaines sorties : trois, dans l'ordre prévu, sans date.
  await notYet.getByRole('link', { name: 'Voir les prochaines sorties' }).click();
  await expect(page.getByRole('heading', { name: 'Prochaines sorties' })).toBeVisible();
  await expect(page.locator('.upcoming h2')).toHaveText([/1\. BoréalFX/, /2\. Forge AI/, /3\. Première application/]);
  await expect(page.locator('.content')).not.toContainText(/20\d\d|undefined/);

  // « Moteur graphique » : BoréalFX existe déjà, et un jeu s'en sert.
  await say('Créer un moteur de jeu 3D sur des jeux en version mobiles sur cellulaire Android');
  await expect(notYet.getByRole('link', { name: 'l’ouvrir' })).toHaveAttribute('href', '#/moteur');
  await page.locator('.question').getByRole('button', { name: /Jeu vidéo/ }).click();
  await expect(notYet).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Forge a compris' })).toContainText('Jeu vidéo');

  // Une partie de l'idée seulement : elle est annoncée, et le reste continue.
  await say('un site pour présenter mes photos de voyage, avec une carte');
  await expect(page.getByTestId('idea-missing')).toContainText('Pas encore dans Forge : la carte géographique dans la page. Ton projet se fera sans.');
  await expect(page.getByRole('region', { name: 'Forge a compris' })).toContainText('Site web');
  expect(errors).toEqual([]);
});

test('les projets créés avant le nettoyage s’ouvrent toujours, sur ordinateur comme sur téléphone', async ({ page }) => {
  const errors = watchErrors(page);
  // Rangés dans l'appareil comme la version d'avant les gardait.
  await page.evaluate((before) => {
    localStorage.setItem('eco:forge:mod:forge.core:projects', JSON.stringify({ v: 1, d: Object.fromEntries(before.map((p) => [p.id, p])) }));
  }, BEFORE);
  await page.reload();
  await page.goto('/#/projets');
  for (const p of BEFORE) await expect(page.getByRole('link', { name: new RegExp(p.name) })).toBeVisible();

  const gone = /Enregistreur|Studio podcast|Constructeur d’interface|Studio de données|Atelier 3D|Temps réel & multijoueur|introuvable|undefined|NaN/;
  for (const [id, name, kept] of [
    ['prj_avantpodcast', 'Mon podcast', 'Forge ne sait pas encore mener ce type de projet jusqu’au bout'],
    ['prj_avantappli', 'Mon suivi', 'Forge ne sait pas encore mener ce type de projet jusqu’au bout'],
    ['prj_avantmoteur', 'Mon moteur', 'ton moteur graphique, c’est BoréalFX'],
    ['prj_avantjeu', 'Mon jeu en ligne', ''],
  ] as const) {
    // Les 17 anciennes adresses mènent toutes quelque part, même celles des trois sections retirées.
    for (const tab of ['', 'plan', 'prototype', 'tests', 'securite', 'analyse', 'publication', 'rendu', 'versions', 'documentation', 'architecture', 'donnees', 'vision', 'references', 'blueprint', 'agents']) {
      await page.goto(`/#/projet/${id}/${tab}`);
      await expect(page.locator('.project-head h1')).toContainText(name);
      await expect(page.locator('.content .card').first()).toBeVisible();
      // L'onglet Blueprint montre le fichier complet, tel qu'il est gardé.
      if (tab !== 'blueprint') await expect(page.locator('.content')).not.toContainText(gone);
    }
    if (kept) await expect(page.getByTestId('project-kept')).toContainText(kept);
    else await expect(page.getByTestId('project-kept')).toHaveCount(0);
    // Il s'exporte, et l'archive garde son plan complet.
    await page.goto(`/#/projet/${id}/publication`);
    await expect(page.getByRole('navigation', { name: 'Espaces du projet' }).locator('[aria-current]')).toContainText('Publier');
    const download = page.waitForEvent('download');
    await click(page, 'Télécharger l’archive');
    expect(readFileSync((await (await download).path())!, 'utf8')).toContain('tool.publisher');
  }

  // Rien n'a été réécrit : les projets gardés sont exactement ceux d'avant.
  const kept = await page.evaluate(() => (JSON.parse(localStorage.getItem('eco:forge:mod:forge.core:projects')!) as { d: Record<string, unknown> }).d);
  expect(kept).toEqual(Object.fromEntries(BEFORE.map((p) => [p.id, p])));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/projet/prj_avantappli');
  await expect(page.getByTestId('project-kept')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('projet de jeu sur téléphone : chaque prochaine étape mène quelque part, rien ne bloque', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const { name } = await createGameProject(page);

  // 1. Valider le plan et la vision : tout est là, préparé sur l'appareil, sans IA externe.
  const card = page.locator('.next-step');
  const title = card.locator('.next-title');
  await expect(title).toHaveText('Valider le plan et la vision');
  await expect(card).not.toContainText('Avec Forge AI');
  await card.getByText('Voir le plan et la vision').click();
  const review = card.getByTestId('next-review');
  await expect(review.locator('blockquote')).toContainText('jeu 3D');
  await expect(review.locator('ol li')).toHaveText([/^Préparation/, /^Création/, /^Assemblage/, /^Vérification/, /^Livraison/]);

  // 2. Chaque étape suivante a un titre court et un bouton qui ouvre l'outil, jusqu'à la dernière.
  const seen: string[] = [];
  const doneButton = card.getByRole('button', { name: /C’est fait/ });
  for (let i = 0; i < 20 && (await doneButton.count()); i++) {
    const step = await title.innerText();
    if (i > 0 && step !== 'Relier les éléments du projet') {
      seen.push(step);
      await expect(card.getByRole('link', { name: /^Ouvrir/ }), step).toHaveAttribute('href', /^#\/(moteur|conception|projet)/);
    }
    if (step === 'Éditeur de scène') {
      // L'éditeur s'ouvre directement sur la scène du projet (14g : une scène par projet).
      await card.getByRole('link', { name: 'Ouvrir la scène du projet' }).click();
      await expect(page).toHaveURL(/#\/moteur\/editeur\/[^/]+$/);
      await expect(page.getByTestId('engine-project').locator('h1')).toHaveText(/^Scène du projet « .+ »$/);
      await expect(page.getByTestId('engine-scene')).toHaveValue('editeur');
      await page.goBack();
      await expect(title).toHaveText(step);
    }
    await doneButton.click();
    await expect(title.filter({ hasText: step })).toHaveCount(0);
  }
  expect(seen).toEqual(expect.arrayContaining(['Éditeur de scène', 'Logique visuelle', 'Application Android']));
  await expect(page.getByText('Toutes les étapes sont faites 🎉')).toBeVisible();

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto('/');
  await expect(page.locator('a.project', { hasText: name }).locator('small').first()).toContainText('Plan terminé');
  expect(errors).toEqual([]);
});

test('affichage mobile : onglets en bas et feuille « Plus »', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Que veux-tu forger/ })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Navigation (téléphone)' });
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeHidden();
  // La barre d'onglets reste collée en bas de l'écran.
  const box = await tabs.boundingBox();
  expect(box && Math.round(box.y + box.height)).toBe(844);
  await tabs.getByRole('link', { name: 'Projets' }).click();
  await expect(page.getByRole('heading', { name: 'Projets' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Projets' })).toHaveAttribute('aria-current', 'page');
  const plus = tabs.getByRole('button', { name: 'Plus' });
  await plus.click();
  const sheet = page.getByRole('navigation', { name: 'Plus' });
  // Échap referme la feuille et rend le focus au bouton « Plus ».
  await expect(sheet.getByRole('button', { name: 'Fermer' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(plus).toBeFocused();
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
  await plus.click();
  await sheet.getByRole('link', { name: /Coulisses/ }).click();
  await expect(page.getByRole('heading', { name: 'Coulisses' })).toBeVisible();
  await expect(sheet).toBeHidden();
  // Aucun élément ne dépasse en largeur (pas de défilement horizontal).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('démarrage rapide, même sur un téléphone lent', async ({ browser }) => {
  // Budget (ADR-101) : JavaScript chargé au démarrage et accueil visible sur un processeur 4 fois plus lent.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Que veux-tu forger/ })).toBeVisible();
  const shown = Date.now() - t0;
  const scripts = await page.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((r) => r.name.endsWith('.js')).map((r) => ({ name: r.name.split('/').pop()!, size: r.decodedBodySize })));
  const total = scripts.reduce((a, r) => a + r.size, 0);
  // Les éditeurs lourds ne se chargent qu'à leur ouverture.
  expect(scripts.filter((r) => /monaco|codemirror|worker|CodeStudio|VisualStudio/i.test(r.name))).toEqual([]);
  expect(total, `JavaScript au démarrage : ${Math.round(total / 1024)} Ko`).toBeLessThan(650 * 1024);
  expect(shown, `accueil visible en ${shown} ms`).toBeLessThan(4000);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('palette d’actions (Ctrl K) et polices intégrées', async ({ page }) => {
  const errors = watchErrors(page);
  const external: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http')) external.push(r.url());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Que veux-tu forger/ })).toBeVisible();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Palette d’actions' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('mjr');
  await expect(palette.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Mises à jour' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  // Les polices viennent de l'application elle-même, jamais d'Internet.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('Contrôle : un refus n’installe rien, et tout est journalisé', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/mises-a-jour');
  await click(page, 'Tout mettre à jour');
  await decide(page, 'Refuser', /Installer ou mettre à jour/);
  await expect(page.locator('[role=status]')).toContainText('Refusé');
  await page.reload();
  const row = page.locator('tr', { hasText: 'forge.ai.references' });
  await expect(row.locator('.badge').first()).toHaveText('v1.0.0');

  await page.goto('/#/controle');
  await expect(page.getByRole('heading', { name: 'Contrôle' })).toBeVisible();
  await expect(page.getByText('Intégrité vérifiée')).toBeVisible();
  const journal = page.locator('table.audit');
  await expect(journal).toContainText('Demande d’approbation');
  await expect(journal).toContainText('Refusé');

  // Une règle peut assouplir une action ordinaire, mais jamais la publication.
  await expect(page.getByLabel('Décision pour « Publier ou déployer »').locator('option[value=allow]')).toBeDisabled();
  await page.getByLabel('Décision pour « Installer ou mettre à jour »').selectOption('allow');
  await expect(journal).toContainText('Règle modifiée');
  await page.goto('/#/mises-a-jour');
  await click(page, 'Tout mettre à jour');
  await expect(page.locator('[role=status]')).toContainText('1 mise(s) à jour appliquée(s)');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Ollama simulé sur la machine locale (aucun vrai modèle pendant les tests). */
async function fakeOllama(page: Page, answer: (body: { format?: string; messages: { content: string }[] }) => string) {
  const seen: { messages: { content: string }[] }[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' };
  await page.route('http://127.0.0.1:8080/**', (route) => route.abort('connectionrefused'));
  await page.route('http://127.0.0.1:11434/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (path === '/api/version') return json({ version: '0.40.0' });
    if (path === '/api/tags') return json({ models: [{ name: 'qwen2.5:7b', details: { parameter_size: '7.6B' } }] });
    if (path === '/api/chat') {
      const body = req.postDataJSON() as { format?: string; messages: { content: string }[] };
      seen.push(body);
      return json({ message: { role: 'assistant', content: answer(body) }, done: true, prompt_eval_count: 20, eval_count: 10 });
    }
    return route.fulfill({ status: 404, headers: cors, body: '{}' });
  });
  return seen;
}

test('Agents : l’Analyste lit, l’Architecte propose, tu décides', async ({ page }) => {
  const errors = watchErrors(page);
  // Aucun moteur d'IA sur la machine.
  await page.route(LOCAL_AI, (route) => route.abort('connectionrefused'));
  await createProject(page);
  await openSection(page, 'Agents');
  await expect(page.getByText('ils n’intègrent jamais')).toBeVisible();
  await click(page, 'Analyser le projet');
  const report = page.getByLabel('Rapport de l’Analyste');
  await expect(report).toContainText('objectif(s)');
  // Sans moteur d'IA : le rapport reste complet, avec une explication.
  await click(page, 'Analyser avec un résumé de l’IA');
  await expect(report).toContainText('Pas de résumé');

  await page.getByRole('button', { name: 'Préparer' }).first().click();
  await expect(page.locator('.notice[role=status]')).toContainText('Proposition préparée');
  await page.getByRole('link', { name: 'ouvre l’onglet Blueprint' }).click();
  await expect(page.getByText('Proposée par un agent')).toBeVisible();
  // Rien n'est intégré tant que tu ne l'as pas décidé.
  await expect(page.getByText(/version stable/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('Intelligence Hub : un modèle local répond, et l’Architecte propose à partir d’un objectif', async ({ page }) => {
  const errors = watchErrors(page);
  const seen = await fakeOllama(page, (body) =>
    body.format === 'json' && body.messages.some((m) => m.content.includes('Modification demandée'))
      ? JSON.stringify({ summary: 'Une fonction pour vider la liste, dans un nouveau fichier.', files: [{ path: 'src/vider.ts', content: 'export const vider = (liste: string[]) => liste.splice(0);\n' }] })
      : body.format === 'json'
      ? JSON.stringify({ title: 'Lucioles cachées', explanation: 'Donner envie d’explorer.', features: [{ name: 'Lucioles à collectionner', description: 'Des lucioles cachées dans chaque niveau' }] })
      : 'Une luciole veille, la forêt s’éclaire doucement.',
  );
  await page.goto('/#/assistant');
  await expect(page.getByRole('table', { name: 'Modèles disponibles' })).toContainText('qwen2.5:7b');
  await page.getByLabel('Autoriser l’IA en dernier recours').check();
  await page.getByLabel('Question').fill('Écris un court poème sur une luciole');
  await click(page, 'Demander');
  await expect(page.getByText('Une luciole veille')).toBeVisible();
  await expect(page.locator('.route')).toContainText('💻 Local');
  await expect(page.locator('.route')).toContainText('qwen2.5:7b');
  await expect(page.getByRole('table', { name: 'Journal de l’IA' })).toContainText('Réponse');
  // Le journal ne garde jamais le contenu.
  await expect(page.getByRole('table', { name: 'Journal de l’IA' })).not.toContainText('poème');

  // Mode « local uniquement » : quitter ce mode demanderait ton accord.
  await page.getByLabel('Mode de l’IA').selectOption('local-only');
  await page.getByLabel('Mode de l’IA').selectOption('auto');
  await decide(page, 'Refuser', /IA distante/);
  await expect(page.getByLabel('Mode de l’IA')).toHaveValue('local-only');

  await createProject(page);
  await openSection(page, 'Agents');
  await page.getByLabel('Objectif pour l’Architecte').fill('Donner envie d’explorer chaque niveau');
  await click(page, 'Demander à l’Architecte');
  await expect(page.locator('.notice[role=status]')).toContainText('Lucioles cachées');
  expect(seen.at(-1)!.messages.map((m) => m.content).join('\n')).toContain('Donner envie d’explorer');
  await page.getByRole('link', { name: 'ouvre l’onglet Blueprint' }).click();
  await expect(page.getByText('Proposition : Architecte : Lucioles cachées')).toBeVisible();

  // Le Développeur (12e) : il propose, tu relis, et rien ne va dans le brouillon sans ton clic.
  await openSection(page, 'Code');
  await page.getByLabel('Nouveau fichier').fill('src/liste.ts');
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.locator('.studio-bar')).toContainText('src/liste.ts');
  await openSection(page, 'Agents');
  await page.getByLabel('Modification demandée').fill('Ajouter une fonction pour vider la liste');
  await page.getByLabel('Chercher un fichier à montrer au Développeur').fill('liste');
  await page.getByRole('checkbox', { name: /src\/liste\.ts/ }).check();
  await click(page, 'Demander au Développeur');
  const proposal = page.getByRole('region', { name: 'Proposition du Développeur' });
  await expect(proposal).toContainText('Vérifiée');
  await expect(proposal.getByLabel('Différences dans src/vider.ts')).toContainText('+ export const vider');
  expect(seen.at(-1)!.messages.map((m) => m.content).join('\n')).toContain('--- src/liste.ts');
  await click(page, 'Mettre dans le brouillon');
  await expect(page.getByText('1 fichier(s) dans le brouillon')).toBeVisible();
  expect(errors).toEqual([]);
});

/** Ouvre l'onglet Code d'un projet et attend l'éditeur. */
async function openCode(page: Page, engine: 'monaco' | 'codemirror' = 'monaco') {
  await openSection(page, 'Code');
  await expect(page.locator(engine === 'monaco' ? '.monaco-editor' : '.cm-editor')).toBeVisible({ timeout: 20_000 });
}

/** Saisit du texte dans l'éditeur (sans fermeture automatique des guillemets). */
async function typeInEditor(page: Page, text: string, replace = false) {
  await page.locator('.studio-editor').click();
  if (replace) await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(text);
}

test('Code Studio : ouvrir, modifier, comparer, vérifier, proposer, intégrer', async ({ page }) => {
  test.setTimeout(120_000);
  // Comme dans l'application pour ordinateur (Tauri « freezePrototype ») : Monaco doit fonctionner.
  await freezeLikeDesktop(page);
  const errors = watchErrors(page);
  await createProject(page);
  await openCode(page);
  await expect(page.locator('.studio-bar')).toContainText('forge.blueprint.json');

  // Créer un fichier et l'écrire.
  await page.getByLabel('Nouveau fichier').fill('src/jeu.ts');
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.locator('.studio-bar')).toContainText('src/jeu.ts');
  await typeInEditor(page, 'export const vitesse = ;\n');
  // L'éditeur signale l'erreur de syntaxe (analyse dans un « worker » local).
  await page.getByRole('link', { name: 'Vérifier' }).click();
  await expect(page.getByLabel('Erreurs de syntaxe')).toContainText('src/jeu.ts:1', { timeout: 20_000 });
  await typeInEditor(page, 'export const vitesse = 2;\n', true);
  await expect(page.getByLabel('Erreurs de syntaxe')).toHaveCount(0, { timeout: 20_000 });

  // Le brouillon survit à un rechargement.
  await page.reload();
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 20_000 });
  await page.locator('.file-list button', { hasText: 'jeu.ts' }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('vitesse = 2');

  // Comparer.
  await expect(page.getByRole('link', { name: 'Modifications (1)' })).toBeVisible();
  await expect(page.getByLabel('Différences dans src/jeu.ts')).toContainText('+ export const vitesse = 2;');

  // Rechercher.
  await page.getByRole('link', { name: 'Rechercher' }).click();
  await page.getByLabel('Rechercher dans le code').fill('vitesse');
  await expect(page.getByLabel('Résultats de recherche')).toContainText('src/jeu.ts:1');

  // Vérifier : un secret dans un fichier bloque la proposition.
  await page.getByLabel('Nouveau fichier').fill('src/api.ts');
  await page.getByRole('button', { name: 'Créer' }).click();
  await typeInEditor(page, `const cle = "sk-proj-${'A'.repeat(30)}";\n`);
  await page.getByRole('link', { name: 'Vérifier' }).click();
  await click(page, 'Vérifier le brouillon');
  await expect(page.getByLabel('Contrôles du brouillon')).toContainText('À corriger');
  await expect(page.getByLabel('Contrôles du brouillon')).toContainText('ressemble à un secret');
  // Le bouton du fichier, pas la corbeille du projet.
  await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
  await click(page, 'Vérifier le brouillon');
  await expect(page.getByLabel('Contrôles du brouillon')).toContainText('Prêt à proposer');

  // Proposer, puis intégrer depuis l'onglet Blueprint.
  await page.getByLabel('Titre de la proposition').fill('Vitesse du jeu');
  await page.getByRole('button', { name: 'Proposer' }).click();
  await expect(page.locator('.notice[role=status]')).toContainText('Proposition préparée : Vitesse du jeu');
  await expect(page.getByRole('link', { name: 'Modifications (0)' })).toBeVisible();
  await page.getByRole('link', { name: 'Ouvre l’onglet Blueprint' }).click();
  const card = page.locator('.card', { hasText: 'Proposition : Vitesse du jeu' });
  await expect(card).toContainText('src/jeu.ts');
  await card.getByRole('button', { name: 'Intégrer' }).click();
  await expect(page.getByText('Proposition : Vitesse du jeu')).toHaveCount(0);
  await expect(page.getByLabel('Historique du Blueprint')).toContainText('Vitesse du jeu');

  // La version stable contient maintenant le fichier.
  await openCode(page);
  await page.locator('.file-list button', { hasText: 'jeu.ts' }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('vitesse = 2');
  await expect(page.locator('.file-list .file-status')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Code Studio sur écran tactile : CodeMirror', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await createProject(page);
  await openCode(page, 'codemirror');
  await expect(page.getByLabel('Éditeur', { exact: true })).toHaveValue('codemirror');
  await page.getByLabel('Nouveau fichier').fill('notes.md');
  await page.getByRole('button', { name: 'Créer' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('# Idées\n');
  await expect(page.getByRole('link', { name: 'Modifications (1)' })).toBeVisible();
  await expect(page.getByLabel('Différences dans notes.md')).toContainText('+ # Idées');
  expect(errors).toEqual([]);
  await context.close();
});

test('Code Studio sur un téléphone à stylet, qui se dit précis comme une souris : CodeMirror', async ({ browser }) => {
  // Sans « hasTouch » ni « isMobile », ce navigateur annonce une souris : ce que disent ces téléphones (ADR-153, ADR-154).
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/113.0.0.0 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await createProject(page);
  expect(await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches)).toBe(false);
  await openCode(page, 'codemirror');
  await expect(page.getByLabel('Éditeur', { exact: true })).toHaveValue('codemirror');
  await context.close();
  expect(errors).toEqual([]);
});

/** Crée un fichier dans le Code Studio et y écrit du texte. */
async function writeFile(page: Page, path: string, text: string) {
  await page.getByLabel('Nouveau fichier').fill(path);
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.locator('.studio-bar')).toContainText(path);
  await typeInEditor(page, text);
}

/**
 * Sert le worker du Runtime avec la CSP exacte de l'application pour ordinateur (tauri.conf.json),
 * comme le ferait un moteur Chromium (WebView2 sous Windows) : WebAssembly doit y rester permis.
 */
async function desktopCspForRuntimeWorker(page: Page) {
  const conf = JSON.parse(readFileSync('apps/forge-desktop/src-tauri/tauri.conf.json', 'utf8')) as { app: { security: { csp: Record<string, string> } } };
  const csp = Object.entries(conf.app.security.csp).map(([k, v]) => `${k} ${v}`).join('; ');
  await page.route(/sandbox\.worker/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
  });
}

test('Supprimer un projet : le doigt maintenu montre la corbeille, un refus garde tout, un accord ne laisse rien', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const errors = watchErrors(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const idOf = () => decodeURIComponent(/#\/projet\/([^/]+)/.exec(page.url())![1]!);
  /** Les tiroirs de l'appareil qui portent le numéro du projet, ou qui gardent son code. */
  const kept = (id: string) => page.evaluate((p) => Object.keys(localStorage).filter((k) => k.includes(p) || (k === 'forge.progress.v1' && localStorage[k].includes(p)) || localStorage[k].includes('Idées de')), id);

  // Un projet qui a servi : un historique, un brouillon de code, une case cochée.
  await createProject(page);
  const id = idOf();
  await openCode(page, 'codemirror');
  await page.getByLabel('Nouveau fichier').fill('notes.md');
  await page.getByRole('button', { name: 'Créer' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('# Idées de jeu\n');
  await expect(page.getByRole('link', { name: 'Modifications (1)' })).toBeVisible();
  await page.evaluate((p) => localStorage.setItem('forge.progress.v1', JSON.stringify({ [p]: ['vision'] })), id);
  await page.reload();
  await expect.poll(async () => (await kept(id)).length).toBeGreaterThanOrEqual(4);

  await page.goto('/#/projets');
  const row = page.locator('a.project');
  const trash = page.getByTestId('project-trash');
  const dialog = page.getByRole('alertdialog');
  await expect(row).toHaveCount(1);
  const name = await row.locator('strong').innerText();
  const middle = async () => {
    const b = (await row.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  // Faire défiler la liste n'est pas un appui long.
  let at = await middle();
  await touch('touchStart', [at]);
  await touch('touchMove', [{ x: at.x, y: at.y - 40 }]);
  await page.waitForTimeout(900);
  await touch('touchEnd', []);
  await expect(trash).toHaveCount(0);
  // Maintenir le doigt montre la corbeille, sans ouvrir le projet.
  const hold = async () => {
    at = await middle();
    await touch('touchStart', [at]);
    await page.waitForTimeout(900);
    await touch('touchEnd', []);
    await expect(trash).toHaveAccessibleName(`Supprimer « ${name} »`);
    expect(page.url()).toMatch(/#\/projets$/);
  };
  await hold();
  // Toucher ailleurs la range.
  await page.getByRole('heading', { name: 'Projets' }).tap();
  await expect(trash).toHaveCount(0);

  // Non : rien n'a changé, et le doigt retrouve le projet.
  const before = (await kept(id)).sort();
  await hold();
  await trash.tap();
  await expect(dialog).toContainText(`Supprimer définitivement le projet « ${name} »`);
  await expect(dialog.getByRole('button', { name: 'Refuser' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Refuser' }).tap();
  await expect(trash).toHaveCount(0);
  await expect(row).toBeFocused();
  expect((await kept(id)).sort()).toEqual(before);

  // Oui : il quitte la liste, et ne laisse rien derrière lui, même après un rechargement.
  await hold();
  await trash.tap();
  await dialog.getByRole('button', { name: 'Approuver' }).tap();
  await expect(page.getByText('Aucun projet pour l’instant.')).toBeVisible();
  await expect.poll(() => kept(id)).toEqual([]);
  await page.reload();
  await expect(page.getByText('Aucun projet pour l’instant.')).toBeVisible();

  // Depuis l'accueil (« Reprendre »), au clavier : il quitte la liste sans recharger la page.
  await createProject(page);
  await page.goto('/#/');
  await expect(row).toHaveCount(1);
  await row.focus();
  await page.keyboard.press('Delete');
  await expect(trash).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Approuver' }).tap();
  await expect(row).toHaveCount(0);

  // Sur la page d'un projet : une corbeille aussi, avec la même question.
  await createProject(page);
  const second = idOf();
  const pageTrash = page.getByTestId('project-page-trash');
  await expect(pageTrash).toHaveAccessibleName(`Supprimer le projet « ${name} »`);
  await pageTrash.tap();
  await dialog.getByRole('button', { name: 'Refuser' }).tap();
  await expect(pageTrash).toBeFocused();
  await pageTrash.tap();
  await dialog.getByRole('button', { name: 'Approuver' }).tap();
  await expect(page).toHaveURL(/#\/projets$/);
  await expect(page.getByText('Aucun projet pour l’instant.')).toBeVisible();
  await expect.poll(() => kept(second)).toEqual([]);
  // Rien ne dépasse de l'écran du téléphone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  expect(errors).toEqual([]);
  await context.close();
});

test('Runtime : tests exécutés hors de la page, avec approbation ; réseau absent, boucle infinie arrêtée', async ({ page }) => {
  test.setTimeout(120_000);
  await freezeLikeDesktop(page);
  await desktopCspForRuntimeWorker(page);
  const errors = watchErrors(page);
  await createProject(page);
  await openCode(page);
  await writeFile(page, 'src/calcul.ts', 'export const double = (n: number): number => n * 2;\n');
  await writeFile(page, 'src/calcul.test.ts', [
    "import { describe, it, expect } from 'vitest';",
    "import { double } from './calcul.ts';",
    "describe('double', () => {",
    "  it('double un nombre', () => { expect(double(2)).toBe(4); });",
    "  it('se trompe exprès', () => { expect(double(2)).toBe(5); });",
    '});',
    '',
  ].join('\n'));
  await page.getByRole('link', { name: '▶ Exécuter' }).click();
  const panel = page.getByLabel('Exécution isolée');

  // Un refus n'exécute rien.
  await click(page, 'Lancer les tests (1)');
  await decide(page, 'Refuser', /Runtime isolé/);
  await expect(panel.getByRole('alert')).toContainText('Rien n’a été exécuté');
  await expect(page.getByLabel('Journal d’exécution')).toHaveCount(0);

  // Approuvé : les tests tournent dans le worker isolé, avec la syntaxe de Vitest.
  await click(page, 'Lancer les tests (1)');
  await decide(page, 'Approuver', /Runtime isolé/);
  const results = page.getByLabel('Résultats des tests');
  await expect(results).toContainText('double › double un nombre', { timeout: 20_000 });
  await expect(results).toContainText('attendu 5, obtenu 4');
  await expect(panel).toContainText('Tests en échec');

  // Évasion : aucune API du navigateur dans le moteur ; une boucle infinie est arrêtée par la limite de temps.
  await page.locator('.file-list button', { hasText: 'calcul.ts' }).first().click();
  await writeFile(page, 'src/evasion.ts', [
    "console.log([typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof localStorage, typeof indexedDB, typeof document, typeof process, typeof setTimeout, typeof Worker].join(' '));",
    'while (true) {}',
    '',
  ].join('\n'));
  await click(page, 'Exécuter ce fichier');
  await decide(page, 'Approuver', /src\/evasion\.ts/);
  const log = page.getByLabel('Journal d’exécution');
  await expect(log).toContainText(Array(9).fill('undefined').join(' '), { timeout: 20_000 });
  await expect(panel).toContainText('Temps dépassé', { timeout: 20_000 });
  // La page reste réactive pendant et après l'exécution.
  await expect(page.locator('.studio-bar')).toContainText('src/evasion.ts');

  // Arrêt forcé à la demande.
  await click(page, 'Exécuter ce fichier');
  await decide(page, 'Approuver', /src\/evasion\.ts/);
  await expect(panel.getByRole('button', { name: 'Arrêter' })).toBeVisible();
  await panel.getByRole('button', { name: 'Arrêter' }).click();
  await expect(panel).toContainText('Arrêt forcé à ta demande');

  // Le journal garde trace des exécutions (sans le code ni la sortie).
  await panel.getByText(/Historique des exécutions/).click();
  const history = page.getByLabel('Historique des exécutions');
  await expect(history.locator('li')).toHaveCount(3);
  await expect(history).not.toContainText('undefined undefined');
  expect(errors).toEqual([]);
});

/** Crée le paquet de synchronisation et renvoie son texte (téléchargement). */
async function exportPackage(page: Page, password?: string): Promise<string> {
  await page.goto('/#/synchronisation');
  await expect(page.getByLabel('Contenu du paquet')).toBeVisible();
  const protect = page.getByLabel(/Protéger le paquet/);
  if (password) {
    await protect.check();
    await page.getByLabel('Mot de passe du paquet', { exact: true }).fill(password);
    await page.getByLabel('Confirmer le mot de passe').fill(password);
  } else await protect.uncheck();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Créer le paquet' }).click();
  const file = await download;
  await expect(page.getByRole('status').first()).toContainText('Paquet créé');
  return readFileSync(await file.path(), 'utf8');
}

/** Ouvre un paquet reçu sur la page Synchronisation (sans l'appliquer). */
async function openPackage(page: Page, text: string, password?: string) {
  await page.goto('/#/synchronisation');
  await page.getByLabel('Paquet de synchronisation').setInputFiles({ name: 'forge-sync.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  if (password) {
    await page.getByLabel('Mot de passe du paquet reçu').fill(password);
    await page.getByRole('button', { name: 'Ouvrir' }).click();
  }
  await expect(page.getByLabel('Plan de synchronisation')).toBeVisible({ timeout: 20_000 });
}

test('Synchronisation entre deux appareils : paquet chiffré, conflit tranché par l’humain, annulation, secrets jamais transmis', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errorsA = watchErrors(a);
  const errorsB = watchErrors(b);

  // Appareil A : un projet, et un fichier dans le brouillon du Code Studio.
  await createProject(a);
  await openCode(a);
  await writeFile(a, 'src/a.ts', 'export const a = 1;\n');
  const PASSWORD = 'luciole des bois 2026';
  const encrypted = await exportPackage(a, PASSWORD);
  await expect(a.getByLabel('Contenu du paquet')).toContainText('Projet « Luciole »');
  await expect(a.getByLabel('Contenu du paquet')).toContainText('Historique de « Luciole »');
  await expect(a.getByLabel('Contenu du paquet')).toContainText('Brouillon du Code Studio de « Luciole »');
  expect(encrypted).not.toContain('Luciole');
  expect(encrypted).toContain('"encrypted":true');

  // Appareil B : il reçoit tout, après le mot de passe et une approbation.
  await b.goto('/#/synchronisation');
  await b.getByLabel('Nom de cet appareil').fill('Portable');
  await b.getByRole('button', { name: 'Renommer' }).click();
  await openPackage(b, encrypted, PASSWORD);
  const plan = b.getByLabel('Plan de synchronisation');
  await expect(plan).toContainText('3 À recevoir');
  await b.getByRole('button', { name: 'Appliquer la synchronisation' }).click();
  await decide(b, 'Approuver', /Recevoir des données de « Navigateur »/);
  await expect(b.getByRole('status').filter({ hasText: 'Synchronisation appliquée' })).toContainText('3 reçu(s)');
  await b.goto('/#/projets');
  await b.getByText('Luciole').first().click();
  await openCode(b);
  await b.locator('.file-list button', { hasText: 'a.ts' }).click();
  await expect(b.locator('.monaco-editor .view-lines')).toContainText('export const a = 1;');

  // Les deux appareils modifient le même brouillon : conflit, rien n'est écrasé sans choix.
  await writeFile(b, 'src/b.ts', 'export const b = 2;\n');
  await a.goto('/#/projets');
  await a.getByText('Luciole').first().click();
  await openCode(a);
  await writeFile(a, 'src/c.ts', 'export const c = 3;\n');
  const fromB = await exportPackage(b);
  await openPackage(a, fromB);
  const planA = a.getByLabel('Plan de synchronisation');
  await expect(planA).toContainText('Conflits : choisis');
  await expect(planA).toContainText('Brouillon du Code Studio de « Luciole »');
  await expect(a.getByRole('button', { name: 'Appliquer la synchronisation' })).toBeDisabled();
  await planA.getByLabel('Prendre celle de « Portable »').check();
  await a.getByRole('button', { name: 'Appliquer la synchronisation' }).click();
  await decide(a, 'Approuver', /Recevoir des données de « Portable »/);
  await expect(a.getByRole('status').filter({ hasText: 'Synchronisation appliquée' })).toContainText('1 conflit(s) résolu(s)');
  await a.goto('/#/projets');
  await a.getByText('Luciole').first().click();
  await openCode(a);
  await expect(a.locator('.file-list')).toContainText('b.ts');
  await expect(a.locator('.file-list')).not.toContainText('c.ts');

  // Annuler : la version d'avant (c.ts) revient.
  await a.goto('/#/synchronisation');
  await a.getByRole('button', { name: 'Annuler la dernière synchronisation' }).click();
  await decide(a, 'Approuver', /Annuler la synchronisation reçue de « Portable »/);
  await expect(a.getByRole('status').filter({ hasText: 'Synchronisation annulée' })).toContainText('1 élément(s) remis');
  await expect(a.getByLabel('Journal de synchronisation')).toContainText('Synchronisation annulée');
  await a.goto('/#/projets');
  await a.getByText('Luciole').first().click();
  await openCode(a);
  await expect(a.locator('.file-list')).toContainText('c.ts');
  await expect(a.locator('.file-list')).not.toContainText('b.ts');

  // Un secret dans le brouillon : le brouillon reste sur l'appareil, le paquet ne contient pas la clé.
  const KEY = `sk-proj-${'Z'.repeat(32)}`;
  await writeFile(a, 'src/api.ts', `const cle = "${KEY}";\n`);
  const withSecret = await exportPackage(a);
  await expect(a.getByLabel('Exclus du paquet')).toContainText('ressemble à un secret');
  expect(withSecret).not.toContain(KEY);
  expect(withSecret).not.toContain('src/api.ts');

  // Un mauvais mot de passe n'ouvre rien.
  await b.goto('/#/synchronisation');
  await b.getByLabel('Paquet de synchronisation').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(encrypted) });
  await b.getByLabel('Mot de passe du paquet reçu').fill('pas le bon');
  await b.getByRole('button', { name: 'Ouvrir' }).click();
  await expect(b.getByRole('status').filter({ hasText: 'Mot de passe incorrect' })).toBeVisible();
  await expect(b.getByLabel('Plan de synchronisation')).toHaveCount(0);

  expect(errorsA).toEqual([]);
  expect(errorsB).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

/** Ouvre l'onglet Visuel d'un projet et attend le graphe. */
async function openVisual(page: Page) {
  await openSection(page, 'Visuel');
  await expect(page.locator('.vs-canvas .react-flow')).toBeVisible({ timeout: 20_000 });
}

/** Glisse un nœud du graphe jusqu'au titre d'une bande (couche). */
async function dragTo(page: Page, node: string, lane: string) {
  await page.locator('.vs-canvas').scrollIntoViewIfNeeded();
  const from = (await page.locator('.vs-node', { hasText: node }).boundingBox())!;
  const to = (await page.locator('.vs-lane-title', { hasText: lane }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + to.height + 30, { steps: 12 });
  await page.mouse.up();
}

test('Visual Studio : graphe ↔ Blueprint ↔ code, vérifié par le validateur, puis intégré', async ({ page }) => {
  test.setTimeout(120_000);
  // Comme dans l'application pour ordinateur (Tauri « freezePrototype ») : le graphe doit fonctionner.
  await freezeLikeDesktop(page);
  const errors = watchErrors(page);
  await createProject(page);
  await openVisual(page);
  const status = page.locator('.vs-side [role=status]');
  const validator = page.getByLabel('Validateur du Blueprint');

  // Le graphe vient du Blueprint : les modules choisis par le questionnaire y sont (masqués par défaut).
  await expect(page.locator('.vs-lane-title', { hasText: 'Modules Forge' })).toHaveCount(0);
  await page.getByLabel(/Tous les modules/).check();
  await expect(page.locator('.vs-lane-title', { hasText: 'Modules Forge' })).toBeVisible();
  expect(await page.locator('.vs-module').count()).toBeGreaterThan(5);
  await page.getByLabel(/Tous les modules/).uncheck();

  // Couches et composants (avec un fichier de départ, pour que le code suive le plan).
  for (const layer of ['Jeu', 'Moteur']) {
    await page.getByLabel('Nom de la nouvelle couche').fill(layer);
    await click(page, 'Ajouter la couche');
    await expect(page.locator('.vs-lane-title', { hasText: layer })).toBeVisible();
  }
  await page.getByLabel('Nom du composant').fill('Moteur physique');
  await page.getByLabel('Couche du composant').selectOption({ label: 'Moteur' });
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(status).toContainText('fichier de départ src/moteur-physique/index.ts');
  await expect(page.locator('.vs-node', { hasText: 'Moteur physique' })).toBeVisible();
  await page.getByLabel('Élément sélectionné').selectOption('');
  await page.getByLabel('Nom du composant').fill('Joueur');
  await page.getByLabel('Couche du composant').selectOption({ label: 'Jeu' });
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.locator('.vs-node', { hasText: 'Joueur' })).toBeVisible();

  // Relier depuis l'inspecteur : « Joueur dépend de Moteur physique ».
  await page.getByLabel('Type de relation').selectOption('depends-on');
  await page.getByLabel('Relier à').selectOption('c.moteur-physique');
  await click(page, 'Relier');
  await expect(page.locator('.react-flow__edge[aria-label="c.joueur dépend de c.moteur-physique"]')).toHaveCount(1);
  await expect(page.getByLabel('Relations de l’élément')).toContainText('dépend de Moteur physique');
  // La relation inverse ferait un cycle : refusée, avec une explication.
  await page.getByLabel('Élément sélectionné').selectOption('c.moteur-physique');
  await page.getByLabel('Type de relation').selectOption('depends-on');
  await page.getByLabel('Relier à').selectOption('c.joueur');
  await click(page, 'Relier');
  await expect(status).toContainText('Dépendance circulaire');
  await expect(validator).toContainText('Blueprint valide et cohérent avec les fichiers du brouillon');

  // Glisser « Joueur » dans la bande « Moteur » change sa couche dans le Blueprint.
  await page.getByLabel('Élément sélectionné').selectOption('');
  await dragTo(page, 'Joueur', 'Moteur');
  await expect(status).toContainText('« Joueur » déplacé dans « Moteur »');
  await page.getByLabel('Élément sélectionné').selectOption('c.joueur');
  await expect(page.getByLabel('Couche', { exact: true })).toHaveValue('l.moteur');

  // Tracer une relation à la souris, d'un point de connexion à l'autre (type choisi : « émet vers »).
  await page.getByLabel('Élément sélectionné').selectOption('');
  await page.getByLabel('Type des nouvelles relations').selectOption('emits');
  await page.locator('.vs-canvas').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400); // fin du recadrage animé
  const source = (await page.locator('.react-flow__node', { hasText: 'Moteur physique' }).locator('.react-flow__handle.source').boundingBox())!;
  const target = (await page.locator('.react-flow__node', { hasText: 'Joueur' }).locator('.react-flow__handle.target').boundingBox())!;
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge[aria-label="c.moteur-physique émet vers c.joueur"]')).toHaveCount(1);

  // Un chemin de code vide est signalé par le validateur, sur le bon composant ; « Annuler » le retire.
  await page.getByLabel('Élément sélectionné').selectOption('');
  await page.getByLabel('Nom du composant').fill('Audio');
  await page.getByLabel('Chemins du code').fill('src/audio/**');
  await page.getByLabel('Créer un fichier de départ si le chemin est vide').uncheck();
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(validator).toContainText('aucun fichier ne correspond à « src/audio/** »');
  await expect(page.locator('.vs-node.vs-error', { hasText: 'Audio' })).toBeVisible();
  await click(page, 'Annuler');
  await expect(page.locator('.vs-node', { hasText: 'Audio' })).toHaveCount(0);
  await expect(validator).toContainText('Blueprint valide et cohérent');

  // Le même brouillon dans l'onglet Code : Blueprint modifié et fichiers de départ ajoutés.
  await openCode(page);
  await expect(page.getByRole('link', { name: 'Modifications (3)' })).toBeVisible(); // Blueprint + 2 fichiers de départ
  await expect(page.getByLabel('Différences dans forge.blueprint.json')).toContainText('"name": "Moteur physique"');
  await expect(page.locator('.file-list button', { hasText: 'src/moteur-physique' })).toContainText('index.ts');
  await expect(page.locator('.file-list button', { hasText: 'src/joueur' })).toContainText('index.ts');

  // Proposer depuis le Visual Studio, intégrer dans l'onglet Blueprint : la version stable a le graphe.
  await openVisual(page);
  await page.getByLabel('Titre de la proposition').fill('Architecture du jeu');
  await page.getByRole('button', { name: 'Proposer' }).click();
  await expect(page.locator('.notice[role=status]')).toContainText('Proposition préparée : Architecture du jeu');
  await page.getByRole('link', { name: 'Ouvre l’onglet Blueprint' }).click();
  const card = page.locator('.card', { hasText: 'Proposition : Architecture du jeu' });
  await expect(card).toContainText('src/moteur-physique/index.ts');
  await card.getByRole('button', { name: 'Intégrer' }).click();
  await expect(page.getByLabel('Historique du Blueprint')).toContainText('Architecture du jeu');
  await openVisual(page);
  await expect(page.locator('.vs-node', { hasText: 'Moteur physique' })).toBeVisible();
  await expect(page.getByText('Le brouillon est identique à la version stable.')).toBeVisible();
  await expect(validator).toContainText('Blueprint valide et cohérent');
  expect(errors).toEqual([]);
});

/** Un faux GitHub pour le dépôt de Forge : commit, arbre complet et fichiers, avec les vraies empreintes Git. */
async function fakeForgeRepo(page: Page) {
  const { createHash } = await import('node:crypto');
  const REPO = 'JimsyX/Projet-FORGE';
  const COMMIT = '1'.repeat(40);
  const TREE = '2'.repeat(40);
  const files: Record<string, string> = {
    'apps/forge-web/src/views/Projects.tsx': 'export const titre = "Projets";\n',
    'core/src/kernel.ts': 'export const noyau = 1;\n',
    'forge.blueprint.json': readFileSync('forge.blueprint.json', 'utf8'),
    'forge.zones.json': readFileSync('forge.zones.json', 'utf8'),
    'studio/code/logo.png': 'png',
  };
  const sha = (t: string) => {
    const b = Buffer.from(t);
    return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${b.byteLength}\0`), b])).digest('hex');
  };
  const requested: string[] = [];
  await page.route(/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//, async (route) => {
    const url = route.request().url();
    requested.push(url);
    if (url === `https://api.github.com/repos/${REPO}/commits/main`) {
      return route.fulfill({ json: { sha: COMMIT, commit: { message: 'Forge 0.0.1', committer: { date: '2026-12-18T10:00:00Z' }, tree: { sha: TREE } } } });
    }
    if (url === `https://api.github.com/repos/${REPO}/git/trees/${TREE}?recursive=1`) {
      const tree = Object.entries(files).map(([path, t]) => ({ path, mode: '100644', type: 'blob', sha: sha(t), size: Buffer.byteLength(t) }));
      return route.fulfill({ json: { truncated: false, tree } });
    }
    const path = Object.keys(files).find((p) => url === `https://raw.githubusercontent.com/${REPO}/${COMMIT}/${p.split('/').map(encodeURIComponent).join('/')}`);
    return path ? route.fulfill({ body: files[path]!, contentType: 'text/plain; charset=utf-8' }) : route.fulfill({ status: 404, body: '' });
  });
  return requested;
}

test('Améliorer Forge : le code de Forge s’ouvre dans Forge, Builder modifiable, Core verrouillé, puis Forge Lab', async ({ page }) => {
  test.setTimeout(120_000);
  await freezeLikeDesktop(page);
  const errors = watchErrors(page);
  const requested = await fakeForgeRepo(page);
  await page.goto('/#/forge');
  await expect(page.getByRole('heading', { name: 'Améliorer Forge' })).toBeVisible();

  // Refusé : rien n'est téléchargé.
  await click(page, 'Télécharger depuis GitHub');
  await decide(page, 'Refuser', /Télécharger le code de Forge/);
  await expect(page.getByRole('alert')).toBeVisible();
  expect(requested).toEqual([]);

  // Accepté : seuls Builder et le contexte sont copiés, chacun vérifié.
  await click(page, 'Télécharger depuis GitHub');
  await decide(page, 'Approuver', /Télécharger le code de Forge/);
  await expect(page.getByText('3 fichiers copiés')).toBeVisible();
  await expect(page.getByText('1 fichier(s) ignoré(s)')).toBeVisible();
  expect(requested.some((u) => u.includes('kernel'))).toBe(false);
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('link', { name: '▶ Exécuter' })).toHaveCount(0);

  // Forge Core : lecture seule (pas de renommage ni de suppression, et l'éditeur refuse la saisie).
  await page.locator('.file-list button', { hasText: 'forge.zones.json' }).click();
  await expect(page.locator('.studio-bar')).toContainText('🔒 Forge Core : lecture seule');
  await expect(page.locator('.studio-bar').getByRole('button', { name: 'Renommer' })).toHaveCount(0);
  await typeInEditor(page, 'ajout interdit');
  await expect(page.locator('.monaco-editor .view-lines')).not.toContainText('ajout interdit');
  await expect(page.getByRole('link', { name: 'Modifications (0)' })).toBeVisible();

  // Créer un fichier dans le Core : refusé.
  await page.getByLabel('Nouveau fichier').fill('core/src/porte.ts');
  await page.getByRole('button', { name: 'Créer' }).click();
  await expect(page.getByText(/fait partie de Forge Core : lecture seule/)).toBeVisible();

  // Forge Builder : modifiable, vérifié, proposé.
  await page.locator('.file-list button', { hasText: 'Projects.tsx' }).click();
  await expect(page.locator('.studio-bar')).not.toContainText('lecture seule');
  await typeInEditor(page, 'export const titre = "Mes projets";\n', true);
  await expect(page.getByRole('link', { name: 'Modifications (1)' })).toBeVisible();
  await page.getByRole('link', { name: 'Vérifier' }).click();
  await click(page, 'Vérifier le brouillon');
  await expect(page.getByLabel('Contrôles du brouillon')).toContainText('Prêt à proposer');
  await expect(page.getByLabel('Contrôles du brouillon')).toContainText('Zones (noyau protégé)');
  await page.getByLabel('Titre de la proposition').fill('Titre de la page Projets');
  await page.getByRole('button', { name: 'Proposer' }).click();
  await expect(page.getByText(/Elle apparaît dans Forge Lab/)).toBeVisible();

  // Forge Lab : les six étapes, puis ta décision.
  const proposal = page.getByRole('region', { name: 'Proposition : Titre de la page Projets' });
  await proposal.getByRole('button', { name: 'Éprouver dans Forge Lab' }).click();
  const report = proposal.getByLabel('Rapport de Forge Lab');
  await expect(report).toContainText('1. Copie de travail');
  await expect(report).toContainText('3. Contrôles');
  await expect(report).toContainText('Prête pour ton autorisation');
  await expect(report).toContainText('6. Ton autorisation');

  // Refusé : aucun fichier.
  await proposal.getByRole('button', { name: 'Autoriser et exporter le .patch' }).click();
  await decide(page, 'Refuser', /Autoriser l’amélioration « Titre de la page Projets »/);
  await expect(page.getByText(/Refusé : Autoriser l’amélioration/)).toBeVisible();
  await expect(proposal.getByLabel('Contenu du patch')).toHaveCount(0);

  // Autorisé : la demande montre les fichiers, puis le .patch est enregistré et vérifiable.
  await proposal.getByRole('button', { name: 'Autoriser et exporter le .patch' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Approuver une amélioration de Forge');
  await expect(dialog.getByLabel('Fichiers concernés')).toContainText('modified apps/forge-web/src/views/Projects.tsx');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Approuver' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^forge-lab-\d{4}-\d{2}-\d{2}-titre-de-la-page-projets\.patch$/);
  const patch = readFileSync(await file.path(), 'utf8');
  const { verifyPatch } = await import('../../packages/lab/src/patch.ts');
  const checked = await verifyPatch(patch, (p) => p.startsWith('apps/forge-web/src/views/'));
  expect(checked).toMatchObject({ ok: true, paths: ['apps/forge-web/src/views/Projects.tsx'], header: { base: '1'.repeat(40) } });
  expect(patch).toContain('+export const titre = "Mes projets";');
  await expect(proposal).toContainText('Autorisée');
  // Dans le navigateur : pas d'envoi direct sur GitHub (le jeton doit rester dans le trousseau d'un ordinateur).
  await expect(proposal.getByRole('button', { name: 'Envoyer sur GitHub' })).toHaveCount(0);
  await expect(page.getByText(/L’envoi direct sur GitHub \(niveau 2\) est disponible dans Forge pour ordinateur/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /GitHub \(Forge Lab, niveau 2\)/ })).toHaveCount(0);

  // Après un rechargement : le code, la version téléchargée et le rapport sont toujours là.
  await page.reload();
  await expect(page.getByText('3 fichiers copiés')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mettre à jour depuis GitHub' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Proposition : Titre de la page Projets' }).getByLabel('Rapport de Forge Lab')).toContainText('Prête');

  // Assistant « Nouveau module » (12e) : les fichiers du module arrivent dans le brouillon, rien n'est activé.
  await page.getByLabel('Nom du dossier').fill('minuteur');
  await page.getByLabel('Titre', { exact: true }).fill('Minuteur de concentration');
  await page.getByLabel('Ce qu’il fait').fill('Compte le temps passé sur un projet.');
  await click(page, 'Préparer le module');
  await expect(page.getByRole('status').filter({ hasText: 'Ajouté au brouillon' })).toContainText('modules/minuteur/module.json');
  // Le Développeur est là aussi, pour Forge lui-même.
  await expect(page.getByRole('heading', { name: '🛠️ Développeur' })).toBeVisible();
  expect(errors).toEqual([]);
});
