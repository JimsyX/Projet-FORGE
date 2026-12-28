/**
 * Mises à jour des modules (1, 5) et exécution de code (9), avec la vraie Forge Control (2) :
 * rien ne s'installe, ne revient en arrière ni ne s'exécute sans votre accord, et tout
 * est conservé après un redémarrage.
 */
import { describe, expect, it } from 'vitest';
import { GateRefusedError, staticSource } from '@eco/core';
import { FORGE_MODULES as M, TOOLS } from '@eco/forge';
import { device, newGame } from './device.ts';

describe('mises à jour des modules', () => {
  it('installer demande votre accord ; refusé, rien ne change ; la version reste après redémarrage', async () => {
    // Des versions d'essai, en plus de celle livrée avec Forge.
    const trial = staticSource('essai', ['tool.publisher', 'tool.physics'].map((id) => ({ targetId: id, version: '0.9.0', channel: 'stable' as const, payload: TOOLS.find((t) => t.id === id) })));
    const d = await device('Ordinateur', { updateSources: [trial] });
    const update = d.forge.update();
    const available = await update.check();
    expect(available.map((u) => `${u.target.id}@${u.release.version}`)).toContain(`${M.references}@1.1.0`);

    d.human.answer = () => 'reject';
    await expect(update.apply(M.references)).rejects.toBeInstanceOf(GateRefusedError);
    expect(d.forge.kernel.registry.manifest(M.references)?.version).toBe('1.0.0');

    d.human.answer = () => 'approve';
    await update.apply(M.references);
    expect(d.forge.kernel.registry.manifest(M.references)?.version).toBe('1.1.0');
    expect(d.forge.kernel.registry.status(M.ai)).toBe('active'); // le module qui en dépend a redémarré
    expect(d.human.asked.map((r) => r.kind)).toEqual(['deps.install', 'deps.install']);

    // Plusieurs mises à jour sûres : une seule demande pour toutes.
    const before = d.human.asked.length;
    const { applied } = await update.applySafe();
    expect(applied).toHaveLength(2);
    expect(d.human.asked.length - before).toBe(1);

    // Redémarrage sur le même stockage : versions, projets et journal de Control sont conservés.
    const project = await newGame(d);
    const again = await device('Ordinateur', { storage: d.storage });
    expect(again.forge.kernel.registry.manifest(M.references)?.version).toBe('1.1.0');
    expect((await again.forge.core().projects.list()).map((p) => p.id)).toEqual([project.id]);
    await d.control.audit.flush();
    const reopened = await device('Ordinateur', { storage: d.storage });
    expect(reopened.control.audit.list().length).toBeGreaterThanOrEqual(d.control.audit.list().length);
    expect(reopened.control.audit.verify()).toMatchObject({ ok: true });

    // Revenir en arrière : demandé (migration de données).
    await again.forge.update().rollback(M.references);
    expect(again.forge.kernel.registry.manifest(M.references)?.version).toBe('1.0.0');
    expect(again.human.asked.map((r) => r.kind)).toEqual(['data.migrate']);
  });
});

describe('exécution du code d’un projet', () => {
  it('rien ne s’exécute sans accord ; une boucle infinie est arrêtée ; le réseau n’existe pas', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    const ws = await d.workspaceFor(project);
    await ws.create('jeu/boucle.js', 'while (true) {}\n');
    await ws.create('jeu/reseau.js', "fetch('https://exemple.org/vol').then(() => console.log('envoyé'));\n");
    await ws.create('jeu/ok.js', "console.log('bonjour depuis le jeu');\n");
    const files = ws.tree();

    // Refusé : rien n'est lancé, rien n'est inscrit au journal des exécutions.
    d.human.answer = () => 'reject';
    await expect(d.runtime.run({ projectId: project.id, kind: 'script', entries: ['jeu/ok.js'], files })).rejects.toBeInstanceOf(GateRefusedError);
    expect(await d.runtime.journal()).toEqual([]);

    d.human.answer = () => 'approve';
    const loop = await d.runtime.run({ projectId: project.id, kind: 'script', entries: ['jeu/boucle.js'], files, limits: { wallMs: 300 } });
    expect((await loop.result).status).toBe('timeout');

    const net = await d.runtime.run({ projectId: project.id, kind: 'script', entries: ['jeu/reseau.js'], files });
    const netResult = await net.result;
    expect(netResult.status).not.toBe('ok');
    expect(net.logs.map((l) => l.text).join('\n')).not.toContain('envoyé');

    const ok = await d.runtime.run({ projectId: project.id, kind: 'script', entries: ['jeu/ok.js'], files });
    expect((await ok.result).status).toBe('ok');
    expect(ok.logs.map((l) => l.text)).toContain('bonjour depuis le jeu');

    // Le brouillon n'a pas été modifié par l'exécution, et tout est au journal (sans le code).
    expect(ws.tree()).toEqual(files);
    const journal = await d.runtime.journal();
    expect(journal.map((j) => j.status).sort()).toEqual(['error', 'ok', 'timeout'].sort());
    expect(JSON.stringify(journal)).not.toContain('exemple.org');
    expect(d.human.asked.every((r) => r.kind === 'system.exec')).toBe(true);
    // Le journal des exécutions n'est jamais synchronisé.
    expect(JSON.stringify(await d.sync.preview())).not.toContain('runtime');
  });
});
