import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryStorage } from '@eco/core';
import { describe, expect, it } from 'vitest';
import { answerLabels, createForge, FORGE_MODULES as M, FORGE_RULES, isReadyType, livePlan, PUBLISH_TARGETS, READY_TYPES, TOOLS, validateProject, type Project } from '../src/index.ts';
import { RETIRED_TARGETS, RETIRED_TOOLS } from '../src/live.ts';

/**
 * Forge ne garde que ce qui marche (ADR-168). Ces quatre projets ont été créés avec la version d'avant,
 * et enregistrés tels quels : ils doivent rester ouvrables, exportables, et ne jamais être modifiés.
 */
const BEFORE = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/projects-before-cleanup.json'), 'utf8')) as Project[];

async function started(storage = new MemoryStorage()) {
  const forge = createForge({ storage });
  await forge.start();
  return forge;
}

describe('Forge ne propose que ce qui marche (ADR-168)', () => {
  it('aucun outil « prévu », aucun nom à la fois présent et retiré', () => {
    expect(TOOLS.filter((t) => t.maturity === 'prévu')).toEqual([]);
    expect(TOOLS.filter((t) => RETIRED_TOOLS.has(t.id))).toEqual([]);
    expect(PUBLISH_TARGETS.filter((t) => RETIRED_TARGETS.has(t.id))).toEqual([]);
  });

  it('aucune règle ne cite un outil, une technologie ou une destination qui n’existe plus', async () => {
    const { catalogs } = (await started()).core();
    for (const rule of FORGE_RULES) {
      for (const r of typeof rule.then === 'function' ? [] : rule.then) {
        if (r.kind === 'tool') expect(catalogs.tools.get(r.id), r.id).toBeDefined();
        if (r.kind === 'tech') expect(catalogs.technologies.get(r.id), r.id).toBeDefined();
        if (r.kind === 'publish') expect(catalogs.publishTargets.get(r.id), r.id).toBeDefined();
      }
    }
  });

  it('un nouveau plan est montré en entier : rien n’y est caché', async () => {
    const core = (await started()).core();
    for (const type of READY_TYPES) {
      const s = core.startQuestionnaire({ type: type.id });
      for (let q = s.current(); q; q = s.current()) {
        const all = q.options?.map((o) => o.value) ?? [];
        s.answer(q.id, q.kind === 'multi' ? all : q.kind === 'boolean' ? true : (all[0] ?? ''));
      }
      const bp = core.blueprint({ ...s.getAnswers() });
      expect(livePlan(bp), type.id).toEqual(bp);
    }
  });
});

describe('les projets créés avant le nettoyage', () => {
  it.each(BEFORE.map((p) => [p.name, p] as const))('« %s » s’ouvre, se lit et s’exporte sans être modifié', async (_name, project) => {
    const storage = new MemoryStorage();
    const forge = await started(storage);
    expect(validateProject(project)).toBeNull();
    const original = structuredClone(project);
    await forge.core().projects.adopt(project, { note: 'reçu' });

    // Après un redémarrage, il est toujours là, à l'identique.
    const again = await started(storage);
    const kept = (await again.core().projects.get(project.id))!;
    expect(kept).toEqual(original);

    const dossier = again.ai().dossier(kept.name, kept.blueprint);
    const plan = again.builder().plan(kept.blueprint);
    const publish = again.network().publishPlan(kept.blueprint);
    expect(plan.length).toBeGreaterThan(1);
    expect(dossier.tests.length).toBeGreaterThan(0);

    // Rien de ce qui a quitté Forge n'est montré, dans aucun de ces textes.
    const gone = kept.blueprint.tools.filter((t) => RETIRED_TOOLS.has(t.item.id)).map((t) => t.item.name);
    expect(gone.length).toBeGreaterThan(0);
    const shown = JSON.stringify({ plan, publish, prototype: dossier.prototype, analysis: dossier.analysis });
    for (const name of gone) expect(shown, name).not.toContain(name);
    expect(livePlan(kept.blueprint).tools.every((t) => TOOLS.some((x) => x.id === t.item.id))).toBe(true);
    expect(publish.every((p) => PUBLISH_TARGETS.some((t) => t.id === p.target.id))).toBe(true);

    // L'archive contient le plan complet, comme avant.
    const manifest = JSON.parse(again.builder().scaffold(kept).find((f) => f.path === 'forge.json')!.content) as { modules: Record<string, string> };
    expect(manifest.modules[M.core]).toBe('1.0.0');
    // Et le projet gardé n'a pas bougé.
    expect(await again.core().projects.get(project.id)).toEqual(original);
    // Il peut toujours être supprimé.
    await again.core().projects.remove(project.id);
    expect(await again.core().projects.get(project.id)).toBeUndefined();
  });

  it('un type qui n’est plus proposé garde son nom et des réponses lisibles', async () => {
    const { catalogs } = (await started()).core();
    const names = BEFORE.map((p) => catalogs.projectTypes.get(p.blueprint.projectType)?.name);
    expect(names.every(Boolean)).toBe(true);
    expect(BEFORE.map((p) => isReadyType(p.blueprint.projectType))).toEqual([false, false, true, false]);
    // Les réponses que Forge affiche (page du projet, vision, documentation) se lisent toujours en français.
    const unread = BEFORE.flatMap((p) =>
      ['type', 'goal', 'platforms', 'app_features'].flatMap((id) => {
        const raw = [p.blueprint.answers[id]].flat().map(String);
        return answerLabels(p.blueprint, id).filter((label) => raw.includes(label));
      }),
    );
    expect(unread).toEqual([]);
  });

  it('l’audit de sécurité d’une ancienne application rappelle toujours la confidentialité', async () => {
    const findings = (await started()).security().audit(BEFORE.find((p) => p.name === 'Mon suivi')!);
    expect(findings.some((f) => f.title.includes('confidentialité'))).toBe(true);
  });

  it('un outil retiré qui était suivi par les mises à jour ne l’est plus, et rien ne casse', async () => {
    const storage = new MemoryStorage();
    const first = await started(storage);
    await first.kernel.updates.track({ id: 'tool.data-studio', kind: 'tool', name: 'Studio de données', version: '0.2.0' });
    expect(first.update().list().map((t) => t.id)).toContain('tool.data-studio');
    const again = await started(storage);
    expect(again.update().list().map((t) => t.id)).not.toContain('tool.data-studio');
    expect(again.kernel.registry.list((m) => m.apps?.includes('forge') ?? false).every((m) => m.status === 'active')).toBe(true);
  });
});
