/**
 * Deux appareils, branchés comme l'application : Forge (1), Control (2), Evolution (4),
 * Code Studio (7), politique de l'IA (6) et Forge Sync (10) avec les vraies sources de Forge
 * (apps/forge-web/src/sync-sources.ts). Rien ne se perd, rien ne s'écrase sans votre choix.
 */
import { describe, expect, it } from 'vitest';
import { GateRefusedError } from '@eco/core';
import { BLUEPRINT_FILE } from '@eco/evolution';
import { PasswordRequiredError, SyncRefusedError } from '@eco/sync';
import { device, HUMAN_AUTHOR, newGame, type Device } from './device.ts';
import type { Project } from '@eco/forge';
import { conversationsIn } from '@eco/forge-app/src/project-spaces.ts';

const NOW = '2026-12-28T10:00:00.000Z';
const PASSWORD = 'une phrase de passe assez longue';

async function integrate(d: Device, project: Project, path: string, content: string, title: string) {
  const ws = await d.workspaceFor(project);
  await ws.create(path, content);
  const { change, report } = await ws.propose(title, HUMAN_AUTHOR);
  expect(report.ok, JSON.stringify(report.checks)).toBe(true);
  await (await d.evolutionFor(project)).integrate(change);
}

/** Envoie tout ce qui peut l'être de `from` vers `to`, avec les choix donnés en cas de conflit. */
async function send(from: Device, to: Device, choices: Record<string, 'local' | 'remote'> = {}) {
  const { text } = await from.sync.exportPackage();
  const plan = await to.sync.plan(await to.sync.readPackage(text));
  return { plan, report: await to.sync.apply(plan, choices) };
}

describe('synchronisation entre deux appareils', () => {
  it('un projet passe d’un appareil à l’autre avec son historique et son brouillon, chiffré', async () => {
    const a = await device('Ordinateur');
    const b = await device('Téléphone');
    const project = await newGame(a, 'Luciole');
    await integrate(a, project, 'logique/moteur.ts', 'export const vitesse = 2;\n', 'Moteur du jeu');
    const wsA = await a.workspaceFor(project);
    await wsA.create('notes.md', '# À faire\n\n- sauter plus haut\n'); // brouillon en cours, pas encore proposé
    // Une conversation sur ce projet : elle reste sur son appareil (ADR-169).
    await conversationsIn(a.storage).save({ id: 'c1', title: 'Causerie privée', projectId: project.id, createdAt: NOW, updatedAt: NOW, messages: [{ id: 'm1', role: 'user', at: NOW, text: 'Causerie privée' }] });

    const exported = await a.sync.exportPackage({ password: PASSWORD });
    expect(exported.count).toBe(3); // projet, historique, brouillon
    expect(exported.text).not.toContain('Luciole'); // chiffré : rien de lisible
    expect(exported.text).not.toContain('vitesse');

    await expect(b.sync.readPackage(exported.text)).rejects.toBeInstanceOf(PasswordRequiredError);
    await expect(b.sync.readPackage(exported.text, 'mauvais mot de passe')).rejects.toThrow();
    const pkg = await b.sync.readPackage(exported.text, PASSWORD);
    const plan = await b.sync.plan(pkg);
    expect(plan.entries.map((e) => `${e.kind}:${e.action}`).sort()).toEqual(['draft:receive', 'history:receive', 'project:receive']);
    expect(await b.forge.core().projects.list()).toEqual([]); // le plan ne change rien

    const report = await b.sync.apply(plan);
    expect(report).toMatchObject({ received: 3, refused: 0 });
    expect(b.human.asked.map((r) => r.kind)).toEqual(['data.migrate']); // une seule demande, sur l'appareil qui reçoit

    // Le téléphone a maintenant le même projet, la même version stable et le même brouillon.
    const received = await b.forge.core().projects.get(project.id);
    expect(received?.name).toBe('Luciole');
    const evoA = await a.evolutionFor(project);
    const evoB = await b.evolutionFor(received!);
    expect((await evoB.current()).commit).toBe((await evoA.current()).commit);
    expect((await evoB.history()).map((c) => c.message)).toEqual(['Moteur du jeu', 'Version initiale']);
    const wsB = await b.workspaceFor(received!);
    expect(wsB.read('notes.md')).toBe('# À faire\n\n- sauter plus haut\n');
    expect(wsB.status('notes.md')).toBe('added');
    expect(wsB.read('logique/moteur.ts')).toBe('export const vitesse = 2;\n');

    // Jamais synchronisés : le journal de Control, la politique de l'IA, les journaux d'exécution.
    const plain = JSON.stringify(pkg);
    for (const never of ['eco:forge:control', 'ai.policy', 'eco:forge:runtime', 'requested', 'allowed', 'eco:forge:chat', 'Causerie privée']) expect(plain).not.toContain(never);
    expect(b.control.audit.list().some((e) => e.note?.includes('Moteur du jeu'))).toBe(false);
    expect(b.control.audit.verify()).toMatchObject({ ok: true });

    // Le téléphone continue le travail : proposer depuis le brouillon reçu fonctionne.
    const { change, report: check } = await wsB.propose('Notes de jeu', HUMAN_AUTHOR);
    expect(check.ok).toBe(true);
    await evoB.integrate(change);
    expect((await evoB.current()).tree['notes.md']).toBeDefined();
    expect(JSON.parse((await evoB.current()).tree[BLUEPRINT_FILE]!).version).toBe('0.1.2');

    // Retour vers l'ordinateur : ses versions avancent sans conflit (le téléphone a continué l'histoire).
    a.forget(project.id);
    const back = await send(b, a);
    expect(back.plan.entries.find((e) => e.kind === 'history')?.action).toBe('receive');
    const evoA2 = await a.evolutionFor(project);
    expect((await evoA2.current()).commit).toBe((await evoB.current()).commit);
  });

  it('modifié des deux côtés : rien n’est écrasé sans votre choix, et la dernière réception s’annule', async () => {
    const a = await device('Ordinateur');
    const b = await device('Portable');
    const project = await newGame(a, 'Comète');
    await a.workspaceFor(project);
    await send(a, b);
    const onB = (await b.forge.core().projects.get(project.id))!;

    // Chacun fait évoluer le projet de son côté.
    await integrate(a, project, 'logique/a.ts', 'export const a = 1;\n', 'Travail sur l’ordinateur');
    await integrate(b, onB, 'logique/b.ts', 'export const b = 2;\n', 'Travail sur le portable');
    await a.forge.core().projects.update(project.id, { name: 'Comète (ordinateur)' });
    await b.forge.core().projects.update(project.id, { name: 'Comète (portable)' });
    const mineBefore = (await (await a.evolutionFor(project)).current()).commit;

    const { text } = await b.sync.exportPackage();
    const plan = await a.sync.plan(await a.sync.readPackage(text));
    const actions = Object.fromEntries(plan.entries.map((e) => [e.kind, e.action]));
    expect(actions).toMatchObject({ project: 'conflict', history: 'conflict' });

    // Sans choix : refusé, rien n'a bougé.
    await expect(a.sync.apply(plan)).rejects.toBeInstanceOf(SyncRefusedError);
    expect((await a.forge.core().projects.get(project.id))?.name).toBe('Comète (ordinateur)');

    // Choix : garder le nom d'ici, prendre l'historique du portable (celui d'ici reste en sauvegarde).
    const ids = Object.fromEntries(plan.entries.map((e) => [e.kind, e.id]));
    a.human.answer = () => 'approve';
    await a.sync.apply(plan, { [ids.project!]: 'local', [ids.history!]: 'remote' });
    a.forget(project.id);
    const evo = await a.evolutionFor(project);
    const now = await evo.current();
    expect(Object.keys(now.tree)).toContain('logique/b.ts');
    expect(Object.keys(now.tree)).not.toContain('logique/a.ts');
    expect(Object.values(await evo.backups())).toContain(mineBefore); // le travail d'ici est gardé
    expect((await a.forge.core().projects.get(project.id))?.name).toBe('Comète (ordinateur)');

    // Annuler la dernière synchronisation : l'historique d'ici revient (avec approbation).
    const undo = await a.sync.undoLast();
    expect(undo.restored).toBe(1);
    a.forget(project.id);
    expect((await (await a.evolutionFor(project)).current()).commit).toBe(mineBefore);
    expect(a.human.asked.filter((r) => r.kind === 'data.migrate').length).toBe(2);
  });

  it('un projet confidentiel ne part qu’avec votre accord ; un secret, jamais', async () => {
    const a = await device('Ordinateur');
    const ouvert = await newGame(a, 'Ouvert');
    const prive = await newGame(a, 'Journal intime');
    const fuite = await newGame(a, 'Fuite');
    // La sensibilité se règle dans la politique de l'IA (phase 6) et s'applique à la synchronisation (phase 10).
    await a.policy.set({ dataSensitivity: 'confidential' }, prive.id);
    await a.forge.core().projects.update(fuite.id, { content: { note: 'clé : sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD' } });

    const preview = await a.sync.preview();
    expect(preview.included.map((i) => i.id)).toEqual([`project:${ouvert.id}`]);
    expect(preview.confidential.map((i) => i.id)).toEqual([`project:${prive.id}`]);
    expect(preview.excluded.map((i) => i.id)).toEqual([`project:${fuite.id}`]);

    // Par défaut : ni le confidentiel, ni le secret, et rien n'est demandé.
    const plain = await a.sync.exportPackage();
    expect(plain.count).toBe(1);
    expect(plain.text).not.toContain('Journal intime');
    expect(plain.text).not.toContain('sk-proj-');
    expect(a.human.asked).toEqual([]);

    // Avec le confidentiel : Control demande ; refusé, aucun paquet.
    a.human.answer = () => 'reject';
    await expect(a.sync.exportPackage({ includeConfidential: true, password: PASSWORD })).rejects.toBeInstanceOf(GateRefusedError);
    a.human.answer = () => 'approve';
    const withPrivate = await a.sync.exportPackage({ includeConfidential: true, password: PASSWORD });
    expect(withPrivate.count).toBe(2);
    expect(a.human.asked.map((r) => r.kind)).toEqual(['data.migrate', 'data.migrate']);
    expect(a.human.asked[1]?.details).toMatchObject({ chiffré: 'oui' });

    // Le paquet porte la sensibilité : l'autre appareil la connaît.
    const b = await device('Téléphone');
    const pkg = await b.sync.readPackage(withPrivate.text, PASSWORD);
    expect(pkg.items.find((i) => i.id === `project:${prive.id}`)?.sensitivity).toBe('confidential');
    expect(JSON.stringify(pkg)).not.toContain('sk-proj-');
  });

  it('un paquet trafiqué est refusé élément par élément, sans rien écrire', async () => {
    const a = await device('Ordinateur');
    const b = await device('Téléphone');
    const project = await newGame(a, 'Rivière');
    await a.workspaceFor(project);
    const pkg = JSON.parse((await a.sync.exportPackage()).text) as { items: { id: string; content: unknown; kind: string }[] };
    // Le contenu de l'historique est remplacé sans mettre à jour l'empreinte.
    const history = pkg.items.find((i) => i.kind === 'history')!;
    (history.content as { refs: Record<string, string> }).refs.main = 'f'.repeat(64);
    const plan = await b.sync.plan(await b.sync.readPackage(JSON.stringify(pkg)));
    expect(plan.entries.find((e) => e.kind === 'history')).toMatchObject({ action: 'refused' });
    await b.sync.apply(plan);
    expect(b.human.asked.map((r) => r.kind)).toEqual(['data.migrate']); // seul le projet est reçu
    const keys = await b.storage.keys();
    expect(keys.some((k) => k.startsWith(`eco:forge:evolution:${project.id}`))).toBe(false);
  });
});
