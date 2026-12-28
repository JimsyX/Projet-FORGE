import { MemoryStorage, staticSource, type AIProvider, type UpdateSource } from '@eco/core';
import { describe, expect, it, vi } from 'vitest';
import { createForge, FORGE_MODULES as M, FORGE_QUESTIONNAIRE, FORGE_RULES, TOOLS, validateProject, type Forge } from '../src/index.ts';

const GAME = {
  type: 'game',
  goal: 'commercial',
  experience: 'beginner',
  game_dimension: '3d',
  game_genre: 'platformer',
  platforms: ['web', 'windows', 'android'],
  audience: 'public',
  publish: true,
  team: 'solo',
  budget: 'free',
  timeline: 'weekend',
};

async function started(storage = new MemoryStorage(), updateSources: UpdateSource[] = []): Promise<Forge> {
  const forge = createForge({ storage, updateSources });
  await forge.start();
  return forge;
}

describe('Forge — démarrage', () => {
  it('active les 17 modules sans problème de dépendances', async () => {
    const forge = await started();
    const forgeModules = forge.kernel.registry.list((m) => m.apps?.includes('forge') ?? false);
    expect(forgeModules).toHaveLength(17);
    expect(forgeModules.every((m) => m.status === 'active')).toBe(true);
    expect(forge.kernel.registry.validate()).toEqual([]);
    expect(forge.kernel.registry.children(M.ai)).toHaveLength(8);
  });

  it('ne charge que les modules demandés (et leurs dépendances)', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start([M.security]);
    const active = forge.kernel.registry.list().filter((m) => m.status === 'active').map((m) => m.manifest.id);
    expect(active.sort()).toEqual([M.core, M.security].sort());
  });

  it('les règles et le questionnaire sont cohérents avec les catalogues', async () => {
    const forge = await started();
    const { catalogs } = forge.core();
    for (const rule of FORGE_RULES) {
      const recs = typeof rule.then === 'function' ? [] : rule.then;
      for (const r of recs) {
        if (r.kind === 'tool') expect(catalogs.tools.get(r.id), r.id).toBeDefined();
        if (r.kind === 'tech') expect(catalogs.technologies.get(r.id), r.id).toBeDefined();
        if (r.kind === 'publish') expect(catalogs.publishTargets.get(r.id), r.id).toBeDefined();
      }
    }
    for (const tool of catalogs.tools.all()) for (const t of tool.technologies) expect(catalogs.technologies.get(t), t).toBeDefined();
    const ids = FORGE_QUESTIONNAIRE.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('Forge — du questionnaire au projet', () => {
  it('chaque type de projet produit un plan cohérent', async () => {
    const forge = await started();
    const core = forge.core();
    for (const type of core.catalogs.projectTypes.all().filter((t) => t.ready)) {
      // Répond automatiquement : premier choix de chaque question visible.
      const s = core.startQuestionnaire({ type: type.id });
      for (let q = s.current(); q; q = s.current()) {
        const first = q.options?.[0]?.value ?? '';
        s.answer(q.id, q.kind === 'multi' ? [first] : q.kind === 'boolean' ? true : first);
      }
      const bp = core.blueprint({ ...s.getAnswers() });
      expect(bp.projectType).toBe(type.id);
      expect(bp.tools.length, type.id).toBeGreaterThan(2);
      expect(bp.modules.some((m) => m.item === M.core)).toBe(true);
      const dossier = forge.ai().dossier('Test', bp);
      expect(dossier.readme).toContain('# Test');
      expect(dossier.architecture.layers.length).toBeGreaterThan(1);
      expect(dossier.prototype.steps.length).toBeGreaterThan(2);
    }
  });

  it('un jeu 3D entraîne physique, Conception 3D, alertes et publication', async () => {
    const forge = await started();
    const bp = forge.core().blueprint(GAME);
    const tools = bp.tools.map((t) => t.item.id);
    const techs = bp.technologies.map((t) => t.item.id);
    expect(tools).toEqual(expect.arrayContaining(['tool.scene-editor', 'tool.physics', 'tool.architect', 'tool.packager-mobile', 'tool.packager-desktop']));
    expect(techs).toEqual(expect.arrayContaining(['rapier', 'wgpu', 'tauri']));
    expect(bp.publishTargets.map((t) => t.item.id)).toEqual(expect.arrayContaining(['web-link', 'play-store', 'pc-stores', 'download']));
    expect(bp.warnings.length).toBeGreaterThanOrEqual(3);
    // Rien d'annoncé : chaque outil cité existe et s'ouvre (ADR-168).
    expect(bp.tools.filter((t) => t.item.maturity === 'prévu')).toEqual([]);
    // Chaque recommandation est justifiée.
    expect(bp.tools.every((t) => t.reasons.length > 0)).toBe(true);

    const a = forge.ai().dossier('Mon jeu', bp).analysis;
    expect(a.feasibility).toBe('irréaliste');
    expect(a.risks[0]?.level).toBe('élevé');
  });

  it('les jeux et les objets 3D s’appuient sur BoréalFX, pas sur un autre', async () => {
    const core = (await started()).core();
    const others = ['threejs', 'babylonjs', 'pixijs'];
    const projects: Record<string, string | string[]>[] = [
      { type: 'game', game_dimension: '3d' },
      { type: 'game', game_dimension: '2d' },
      { type: 'model3d', model_usage: ['viz'] },
    ];
    for (const answers of projects) {
      const bp = core.blueprint(answers);
      const techs = bp.technologies.map((t) => t.item.id);
      const used = [...techs, ...bp.tools.flatMap((t) => t.item.technologies)];
      expect(used, JSON.stringify(answers)).toEqual(expect.arrayContaining(['webgpu', 'webgl2', 'wasm']));
      expect(used.filter((id) => others.includes(id)), JSON.stringify(answers)).toEqual([]);
    }
    // Les fiches restent : les projets créés avant ce choix affichent encore ce qu'ils citent.
    for (const id of others) expect(core.catalogs.technologies.get(id)?.name, id).toBeTruthy();
  });

  it('crée, modifie, versionne et restaure un projet', async () => {
    const storage = new MemoryStorage();
    const forge = await started(storage);
    const core = forge.core();
    const p = await core.projects.create('Mon jeu', core.blueprint(GAME));
    expect(p.version).toBe('0.1.0');

    const p2 = await core.projects.update(p.id, { content: { scene: 'niveau-1' } }, { note: 'Premier niveau' });
    expect(p2.version).toBe('0.1.1');
    const p3 = await core.projects.update(p.id, { name: 'Mon super jeu' }, { bump: 'minor' });
    expect(p3.version).toBe('0.2.0');
    expect(core.projects.history(p.id)).toHaveLength(2);

    // Après redémarrage, l'historique est toujours là et le retour arrière fonctionne.
    const again = await started(storage);
    const back = await again.core().projects.rollback(p.id);
    expect(back).toMatchObject({ version: '0.1.1', name: 'Mon jeu', content: { scene: 'niveau-1' } });
    const back2 = await again.core().projects.rollback(p.id);
    expect(back2.version).toBe('0.1.0');
    expect(back2.content).toEqual({});
  });

  it('reçoit un projet d’un autre appareil (Sync) : vérifié, et l’ancienne version reste restaurable', async () => {
    const a = (await started()).core();
    const b = (await started()).core();
    const p = await a.projects.create('Luciole', a.blueprint(GAME));
    expect(validateProject(p)).toBeNull();
    expect(await b.projects.adopt(p, { note: 'reçu' })).toEqual(p);
    const changed = await a.projects.update(p.id, { name: 'Luciole 2' });
    await b.projects.adopt(changed, { note: 'Synchronisation' });
    expect((await b.projects.get(p.id))?.name).toBe('Luciole 2');
    expect((await b.projects.rollback(p.id)).name).toBe('Luciole');
    // Données extérieures : rien n'est accepté sans vérification.
    expect(validateProject({ ...p, id: '../x' })).toMatch(/identifiant/);
    expect(validateProject({ ...p, version: 'abc' })).toMatch(/version/);
    expect(validateProject({ ...p, blueprint: { ...p.blueprint, projectType: 'inconnu' } })).toMatch(/type de projet/);
    expect(validateProject(p, 'prj_autre')).toMatch(/différent/);
    await expect(b.projects.adopt({ ...p, name: '' }, { note: 'x' })).rejects.toThrow(/Projet refusé/);
  });

  it('génère un squelette portable et un audit de sécurité', async () => {
    const forge = await started();
    const core = forge.core();
    const bp = core.blueprint(GAME);
    const project = await core.projects.create('Luciole', bp);
    const files = forge.builder().scaffold(project);
    const manifest = JSON.parse(files.find((f) => f.path === 'forge.json')!.content);
    expect(manifest.modules[M.core]).toBe('1.0.0');
    expect(forge.data().checkModel(forge.data().suggest(bp))).toEqual([]);

    const leaky = { ...project, content: { note: 'clé: sk_live_abcdefghijklmnop1234' } };
    const findings = forge.security().audit(leaky);
    expect(findings[0]).toMatchObject({ severity: 'critique' });
    expect(JSON.stringify(findings)).not.toContain('sk_live_abcdefghijklmnop1234');
  });
});

describe('Forge — mises à jour', () => {
  /** Deux versions d'essai d'outils : Forge ne livre plus de mise à jour qui ne change qu'un texte (ADR-168). */
  const tool = (id: string) => TOOLS.find((t) => t.id === id)!;
  const TRIAL = staticSource('essai', [
    { targetId: 'tool.publisher', version: '0.4.0', channel: 'stable', payload: tool('tool.publisher') },
    { targetId: 'tool.physics', version: '9.0.0-beta.1', channel: 'beta', payload: tool('tool.physics') },
  ]);

  it('Forge ne livre que des mises à jour qui apportent quelque chose', async () => {
    const available = await (await started()).update().check();
    expect(available.map((u) => `${u.target.id}@${u.release.version}`)).toEqual([`${M.references}@1.1.0`]);
  });

  it('met à jour un module à chaud, le garde après redémarrage, et revient en arrière', async () => {
    const storage = new MemoryStorage();
    const forge = await started(storage, [TRIAL]);
    const before = forge.kernel.registry.api<{ all(): { id: string }[] }>(M.references).all().length;

    const available = await forge.update().check();
    const ids = available.map((u) => `${u.target.id}@${u.release.version}`);
    expect(ids).toEqual(expect.arrayContaining([`${M.references}@1.1.0`, 'tool.publisher@0.4.0']));
    expect(ids).not.toContain('tool.physics@9.0.0-beta.1'); // canal bêta non suivi

    const { applied } = await forge.update().applySafe();
    expect(applied.map((t) => t.id)).toEqual(expect.arrayContaining([M.references, 'tool.publisher']));
    expect(forge.kernel.registry.manifest(M.references)?.version).toBe('1.1.0');
    // Forge AI (qui dépend de Références) a été redémarré et fonctionne toujours.
    expect(forge.kernel.registry.status(M.ai)).toBe('active');
    const after = forge.kernel.registry.api<{ all(): { id: string }[] }>(M.references).all().length;
    expect(after).toBe(before + 4);
    expect(forge.core().catalogs.tools.get('tool.publisher')?.version).toBe('0.4.0');

    const again = await started(storage, [TRIAL]);
    expect(again.kernel.registry.manifest(M.references)?.version).toBe('1.1.0');
    expect(again.core().catalogs.tools.get('tool.publisher')?.version).toBe('0.4.0');

    await again.update().rollback(M.references);
    await again.update().rollback('tool.publisher');
    expect(again.kernel.registry.manifest(M.references)?.version).toBe('1.0.0');
    expect(again.core().catalogs.tools.get('tool.publisher')?.version).toBe('0.3.0');

    await again.update().setChannel('tool.physics', 'beta');
    await again.update().apply('tool.physics');
    expect(again.core().catalogs.tools.get('tool.physics')?.version).toBe('9.0.0-beta.1');
  });
});

describe('Forge AI — IA en dernier recours', () => {
  it('répond par règles, puis connaissances, et n’appelle l’IA que si autorisée', async () => {
    const complete = vi.fn(async () => 'Réponse générée');
    const provider: AIProvider = { id: 'test', label: 'IA de test', complete };
    const forge = createForge({ storage: new MemoryStorage(), aiProvider: provider });
    await forge.start();
    const ai = forge.ai();
    const blueprint = forge.core().blueprint(GAME);

    expect((await ai.ask('Quels outils utiliser ?', { blueprint }))?.tier).toBe('rules');
    expect((await ai.ask('three.js'))?.tier).toBe('knowledge');
    expect(await ai.ask('Comment trouver un nom accrocheur ?')).toBeNull();
    expect(complete).not.toHaveBeenCalled();

    await ai.setSettings({ allowAI: true });
    expect((await ai.ask('Comment trouver un nom accrocheur ?'))?.tier).toBe('ai');
    expect((await ai.ask('Quels outils utiliser ?', { blueprint }))?.tier).toBe('rules');
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe('Forge Render', () => {
  it('exécute les tâches par priorité', async () => {
    const forge = await started();
    const order: string[] = [];
    const q = forge.render().queue;
    const job = (name: string) => async () => {
      order.push(name);
    };
    const blocker = q.add('bloquant-1', () => new Promise((r) => setTimeout(r, 5)));
    const blocker2 = q.add('bloquant-2', () => new Promise((r) => setTimeout(r, 5)));
    const low = q.add('basse', job('basse'), 0);
    const high = q.add('haute', job('haute'), 10);
    const cancelled = q.add('annulée', job('annulée'), 5);
    q.cancel(cancelled.id);
    await Promise.all([blocker.done, blocker2.done, low.done, high.done]);
    expect(order).toEqual(['haute', 'basse']);
    await expect(cancelled.done).rejects.toThrow(/annulée/);
  });
});
