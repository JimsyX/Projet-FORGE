/**
 * Parcours complet d'un projet, à travers les phases :
 * questionnaire (1) → Blueprint v1 (3) → Visual Studio (8) → Code Studio (7) → Evolution (4)
 * → Runtime (9) → retour en arrière, chaque étape sensible passant par Forge Control (2).
 */
import { conversationsIn } from '@eco/forge-app/src/project-spaces.ts';
import { describe, expect, it } from 'vitest';
import { validateBlueprint } from '@eco/blueprint';
import { matchesPath, unitTestPatterns } from '@eco/code-studio';
import { GateRefusedError } from '@eco/core';
import { BLUEPRINT_FILE } from '@eco/evolution';
import { testFiles } from '@eco/runtime';
import { analyseDraft, applyToDraft, blueprintToGraph, readDraftBlueprint, undoStep } from '@eco/visual-studio';
import { device, HUMAN_AUTHOR, newGame } from './device.ts';

const MOTEUR = [
  'export interface Joueur { x: number; y: number; vitesse: number }',
  'export function avancer(j: Joueur, secondes: number): Joueur {',
  '  return { ...j, x: j.x + j.vitesse * secondes };',
  '}',
  'export function sauter(j: Joueur, hauteur = 3): Joueur {',
  '  return { ...j, y: j.y + hauteur };',
  '}',
  '',
].join('\n');

const TESTS = [
  "import { describe, it, expect } from 'vitest';",
  "import { avancer, sauter } from './moteur';",
  "describe('moteur', () => {",
  "  it('avance selon la vitesse', () => { expect(avancer({ x: 0, y: 0, vitesse: 2 }, 3).x).toBe(6); });",
  "  it('saute', () => { expect(sauter({ x: 0, y: 1, vitesse: 0 }).y).toBe(4); });",
  '});',
  '',
].join('\n');

const NOW = '2026-12-28T10:00:00.000Z';

describe('cycle de vie d’un projet, de la création au retour en arrière', () => {
  it('chaque phase s’enchaîne, et la version stable ne bouge qu’avec votre accord', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);

    // Phase 3 : le Blueprint produit à partir du questionnaire est valable.
    const ws = await d.workspaceFor(project);
    const evolution = await d.evolutionFor(project);
    const initial = JSON.parse(ws.read(BLUEPRINT_FILE)!) as unknown;
    expect(validateBlueprint(initial).ok).toBe(true);
    expect(ws.files()).toEqual([BLUEPRINT_FILE]);
    const { commit: stable0, tree: tree0 } = await evolution.current();

    // Phase 8 : modifications visuelles, sur le brouillon seulement.
    const layer = await applyToDraft(ws, { op: 'add-layer', name: 'Logique du jeu' });
    expect(layer.ok).toBe(true);
    const layerId = layer.ok ? layer.created! : '';
    const component = await applyToDraft(ws, { op: 'add-component', name: 'Moteur', layer: layerId, paths: ['logique/moteur.ts'] }, { starter: true });
    expect(component.ok).toBe(true);
    const componentId = component.ok ? component.created! : '';
    expect(ws.files()).toContain('logique/moteur.ts'); // fichier de départ créé
    const relation = await applyToDraft(ws, { op: 'connect', from: componentId, to: 'm.tool.game-logic', kind: 'uses' });
    expect(relation.ok).toBe(true);
    // Annuler la dernière étape, puis la refaire : rien d'autre ne change.
    if (relation.ok) expect((await undoStep(ws, relation.step)).ok).toBe(true);
    expect(readDraftBlueprint(ws).blueprint?.relations?.some((r) => r.from === componentId)).toBeFalsy();
    expect((await applyToDraft(ws, { op: 'connect', from: componentId, to: 'm.tool.game-logic', kind: 'uses' })).ok).toBe(true);

    // Le graphe du Visual Studio montre ce que le brouillon contient.
    const graph = blueprintToGraph(readDraftBlueprint(ws).blueprint!);
    expect(graph.nodes.find((n) => n.id === componentId)).toMatchObject({ kind: 'component' });
    expect(graph.edges.some((e) => e.from === componentId && e.to === 'm.tool.game-logic')).toBe(true);

    // Phase 7 : le code s'écrit dans le Code Studio, sur le même brouillon.
    await ws.write('logique/moteur.ts', MOTEUR);
    await ws.create('logique/moteur.test.ts', TESTS);
    expect((await analyseDraft(ws.tree())).issues.filter((i) => i.level === 'error')).toEqual([]);
    expect((await evolution.current()).commit).toBe(stable0); // rien n'est encore intégré

    // Phase 9 : les tests du brouillon tournent dans le moteur isolé, après approbation.
    const files = ws.tree();
    const entries = testFiles(files, unitTestPatterns(files[BLUEPRINT_FILE]), matchesPath);
    expect(entries).toEqual(['logique/moteur.test.ts']);
    const run = await d.runtime.run({ projectId: project.id, kind: 'tests', entries, files, label: 'Tests du brouillon' });
    const result = await run.result;
    expect(result.status).toBe('passed');
    expect(result.tests.map((t) => t.status)).toEqual(['passed', 'passed']);
    expect(d.human.asked.map((r) => r.kind)).toEqual(['system.exec']);
    const [journal] = await d.runtime.journal();
    expect(journal).toMatchObject({ projectId: project.id, status: 'passed', tests: { passed: 2, failed: 0 } });
    expect(JSON.stringify(journal)).not.toContain('avancer'); // jamais le code dans le journal

    // Phase 4 : proposer (branche à part), vérifier, intégrer.
    const { change, report } = await ws.propose('Moteur du jeu', HUMAN_AUTHOR);
    expect(report.ok).toBe(true);
    expect(report.kinds).toEqual(['project.edit']);
    expect(ws.dirty).toBe(false);
    expect((await evolution.current()).commit).toBe(stable0);
    await evolution.integrate(change);
    const stable1 = await evolution.current();
    expect(stable1.tree['logique/moteur.ts']).toBe(MOTEUR);
    expect(JSON.parse(stable1.tree[BLUEPRINT_FILE]!).version).toBe('0.1.1'); // version augmentée
    expect(validateBlueprint(JSON.parse(stable1.tree[BLUEPRINT_FILE]!)).ok).toBe(true);
    // Le brouillon suit la nouvelle version stable.
    expect((await ws.refresh()).conflicts).toEqual([]);
    expect(ws.read('logique/moteur.ts')).toBe(MOTEUR);

    // Retour en arrière : toujours demandé. Refusé une fois : rien ne change.
    d.human.answer = (r) => (r.kind === 'data.migrate' ? 'reject' : 'approve');
    await expect(evolution.rollback(HUMAN_AUTHOR)).rejects.toBeInstanceOf(GateRefusedError);
    expect((await evolution.current()).commit).toBe(stable1.commit);
    // Accepté : une nouvelle version reprend l'ancien contenu, l'historique est gardé.
    d.human.answer = () => 'approve';
    const back = await evolution.rollback(HUMAN_AUTHOR);
    const stable2 = await evolution.current();
    expect(stable2.commit).toBe(back.id);
    expect(stable2.tree).toEqual(tree0);
    expect((await evolution.history()).map((c) => c.message)).toEqual(['Retour à « Version initiale »', 'Moteur du jeu', 'Version initiale']);
    expect(Object.keys(await evolution.backups()).length).toBe(2);

    // Forge Control a tout journalisé, dans une chaîne intacte, sans contenu de fichier.
    expect(d.human.asked.map((r) => r.kind)).toEqual(['system.exec', 'data.migrate', 'data.migrate']);
    const audit = d.control.audit.list();
    expect(audit.map((e) => `${e.type}:${e.kind ?? ''}`)).toEqual(
      expect.arrayContaining(['requested:system.exec', 'approved:system.exec', 'grant.used:system.exec', 'allowed:project.edit', 'rejected:data.migrate', 'approved:data.migrate']),
    );
    expect(d.control.audit.verify()).toMatchObject({ ok: true });
    expect(JSON.stringify(audit)).not.toContain('vitesse');
  });

  it('une modification invalide est arrêtée avant l’intégration, sans rien demander', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    const ws = await d.workspaceFor(project);
    const evolution = await d.evolutionFor(project);
    const stable = (await evolution.current()).commit;

    // Un composant décrit avant son code : simple avertissement (voulu, ADR de la phase 7).
    expect((await applyToDraft(ws, { op: 'add-component', name: 'Fantôme', paths: ['logique/absent.ts'] })).ok).toBe(true);
    // Un fichier de données illisible : erreur bloquante.
    await ws.create('donnees/niveaux.json', '{ "niveau": 1, }');
    const { change, report } = await ws.propose('Proposition cassée', HUMAN_AUTHOR);
    expect(report.ok).toBe(false);
    const byName = Object.fromEntries(report.checks.map((c) => [c.name, c]));
    expect(byName['Syntaxe des fichiers']?.ok).toBe(false);
    expect(byName['Cohérence Blueprint ↔ fichiers']?.issues.some((i) => i.level === 'warning' && i.message.includes('logique/absent.ts'))).toBe(true);
    await expect(evolution.integrate(change)).rejects.toThrow(/Vérification non réussie/);
    expect((await evolution.current()).commit).toBe(stable);
    expect(d.human.asked).toEqual([]);
    // La proposition refusée reste visible, puis peut être abandonnée.
    expect((await evolution.staged()).map((c) => c.title)).toEqual(['Proposition cassée']);
    await evolution.discard(change);
    expect(await evolution.staged()).toEqual([]);
  });

  it('un secret écrit dans le code ne peut pas entrer dans la version stable', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    const ws = await d.workspaceFor(project);
    const evolution = await d.evolutionFor(project);
    await ws.create('config.ts', "export const API_KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD';\n");
    const { change, report } = await ws.propose('Configuration', HUMAN_AUTHOR);
    expect(report.ok).toBe(false);
    await expect(evolution.integrate(change)).rejects.toThrow();
    expect(Object.keys((await evolution.current()).tree)).toEqual([BLUEPRINT_FILE]);
  });

  it('un projet supprimé part en entier, avec ton accord seulement, et ne touche pas à son voisin', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d, 'Luciole');
    const neighbour = await newGame(d, 'Phare');
    for (const p of [project, neighbour]) {
      await (await d.workspaceFor(p)).create('notes.md', `secret de ${p.name}`);
      await d.policy.set({ dataSensitivity: 'secret' }, p.id);
      // Une conversation qui parle de lui (ADR-169).
      await conversationsIn(d.storage).save({ id: `causerie-${p.id}`, title: p.name, projectId: p.id, createdAt: NOW, updatedAt: NOW, messages: [{ id: 'm1', role: 'user', at: NOW, text: `secret de ${p.name}` }] });
    }
    const kept = async (id: string) => (await d.storage.keys()).filter((k) => k.includes(id));
    const before = (await kept(neighbour.id)).sort();
    expect((await kept(project.id)).length).toBe(4); // une version, les références, le brouillon, la conversation

    // Non : rien ne bouge.
    d.human.answer = () => 'reject';
    const all = (await kept(project.id)).sort();
    await expect(d.forge.core().projects.remove(project.id)).rejects.toBeInstanceOf(GateRefusedError);
    expect((await kept(project.id)).sort()).toEqual(all);
    expect(await d.forge.core().projects.get(project.id)).toBeDefined();

    // Oui : la question dit le nom et ce qui part ; ensuite il ne reste rien, nulle part.
    d.human.answer = () => 'approve';
    await d.forge.core().projects.remove(project.id);
    await d.drop(project.id);
    expect(d.human.asked.at(-1)).toMatchObject({ kind: 'fs.delete', reason: expect.stringMatching(/définitivement .*« Luciole ».*historique/) });
    expect(await d.forge.core().projects.get(project.id)).toBeUndefined();
    expect(await kept(project.id)).toEqual([]);
    for (const key of await d.storage.keys()) expect(await d.storage.get(key), key).not.toContain('secret de Luciole');

    // Le voisin est intact, et le réglage de confidentialité reste si le projet revient d'ailleurs.
    expect((await kept(neighbour.id)).sort()).toEqual(before);
    expect(d.policy.get(project.id).dataSensitivity).toBe('secret');
  });
});
