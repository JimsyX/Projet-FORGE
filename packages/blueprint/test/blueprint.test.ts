import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@eco/core';
import { createForge, fromBlueprintV1, livePlan, READY_TYPES, toBlueprintV1, type Project } from '@eco/forge';
import { checkCode, memoryProbe, migrateFormat, validateBlueprint, type FormatMigration } from '../src/index.ts';
import { nodeProbe } from '../src/node.ts';

const ROOT = join(import.meta.dirname, '../../..');

const minimal = () => ({
  $blueprint: '1.0.0',
  identity: { id: 'p1', slug: 'luciole', name: 'Luciole', brand: 'boreal', kind: 'game' },
  version: '0.1.0',
  goals: [{ id: 'g.fun', text: 'Une minute de jeu amusante' }],
  provenance: { createdBy: 'human', updatedBy: 'human', updatedAt: '2026-12-15T00:00:00Z' },
});

const codes = (input: unknown) => {
  const r = validateBlueprint(input);
  return r.errors.map((e) => `${e.code}@${e.path}`);
};

describe('niveau 1 — structure', () => {
  it('accepte un Blueprint minimal', () => {
    expect(validateBlueprint(minimal()).ok).toBe(true);
  });
  it('signale chaque problème avec son emplacement', () => {
    const bp = { ...minimal(), version: 'un', goals: [], identity: { ...minimal().identity, slug: 'Mon Projet' } };
    const paths = validateBlueprint(bp).errors.map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['version', 'goals', 'identity.slug']));
  });
  it('refuse les champs inconnus mais accepte les extensions « x- »', () => {
    expect(codes({ ...minimal(), autre: 1 })).toEqual(['structure.custom@autre']);
    expect(validateBlueprint({ ...minimal(), 'x-studio': { couleur: 'bleu' } }).ok).toBe(true);
  });
  it('n’accepte que des références de secrets, jamais de valeur', () => {
    const bp = { ...minimal(), configurations: { default: {}, secrets: [{ ref: 'ma-cle', purpose: 'x' }] } };
    expect(validateBlueprint(bp).ok).toBe(false);
  });
});

describe('niveau 2 — cohérence interne', () => {
  it('détecte doublons, références inconnues et références du mauvais type', () => {
    const bp = {
      ...minimal(),
      goals: [{ id: 'g.fun', text: 'a' }, { id: 'g.fun', text: 'b' }],
      features: [{ id: 'f.jump', name: 'Saut', status: 'planned', goals: ['g.absent'], modules: ['m.physics'] }],
      relations: [{ from: 'f.jump', to: 'c.nulle-part', kind: 'uses' }],
    };
    expect(codes(bp)).toEqual(
      expect.arrayContaining(['id.duplicate@goals.1.id', 'ref.unknown@features.0.goals.0', 'ref.unknown@features.0.modules.0', 'ref.unknown@relations.0.to']),
    );
  });
  it('détecte une dépendance circulaire', () => {
    const bp = {
      ...minimal(),
      architecture: {
        style: 'couches',
        layers: [],
        components: [{ id: 'c.a', name: 'A' }, { id: 'c.b', name: 'B' }, { id: 'c.c', name: 'C' }],
      },
      relations: [
        { from: 'c.a', to: 'c.b', kind: 'depends-on' },
        { from: 'c.b', to: 'c.c', kind: 'depends-on' },
        { from: 'c.c', to: 'c.a', kind: 'depends-on' },
      ],
    };
    const r = validateBlueprint(bp);
    expect(r.errors[0]?.code).toBe('relations.cycle');
    expect(r.errors[0]?.message).toContain('c.a → c.b → c.c → c.a');
  });
  it('refuse un secret écrit en clair, où qu’il soit', () => {
    const bp = { ...minimal(), configurations: { default: { api: { cle: 'AIzaSyA1234567890abcdefghijklmnopqrstuv' } } } };
    expect(codes(bp)).toEqual(['secret.inline@configurations.default.api.cle']);
  });
  it('isole les marques : pas de secret d’une autre marque', () => {
    const bp = { ...minimal(), configurations: { default: {}, secrets: [{ ref: 'secret://hope/app/cle', purpose: 'x' }] } };
    expect(codes(bp)).toEqual(['brand.isolation@configurations.secrets.0.ref']);
  });
  it('donne des conseils non bloquants', () => {
    const r = validateBlueprint(minimal());
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toEqual(['advice.features', 'advice.tests']);
  });
});

describe('niveau 3 — cohérence avec le code', () => {
  const bp = validateBlueprint({
    ...minimal(),
    architecture: { style: 'ecs', layers: [], components: [{ id: 'c.player', name: 'Joueur', paths: ['src/player/**'] }] },
    modules: [{ id: 'm.physics', ref: 'forge.physics', version: '^0.2.0' }],
    dependencies: [
      { name: 'react', kind: 'npm', version: '^19.0.0', purpose: 'interface' },
      { name: 'rapier', kind: 'npm', version: '^0.14.0', purpose: 'physique' },
      { name: 'serde', kind: 'cargo', version: '1.0', purpose: 'sérialisation', manifest: 'src-tauri/Cargo.toml' },
    ],
    tests: { strategy: 'unit', suites: [{ id: 't.player', kind: 'unit', paths: ['tests/player.test.ts'] }] },
  }).blueprint!;

  it('vérifie chemins, manifestes et versions installées', async () => {
    const probe = memoryProbe({
      'src/player/index.ts': '',
      'src/level.ts': '',
      'package.json': JSON.stringify({ dependencies: { react: '^19.2.4' } }),
      'src-tauri/Cargo.toml': '[package]\nname="x"\n\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\n',
    });
    const r = await checkCode(bp, probe, { installedModules: { 'forge.physics': '0.3.0' }, sourceRoots: ['src'] });
    expect(r.errors.map((e) => `${e.code}@${e.path}`)).toEqual([
      'code.missing@tests.suites.0.paths.0',
      'code.dependency.version@dependencies.0.version',
      'code.dependency.absent@dependencies.1',
      'code.module.version@modules.0.version',
    ]);
    expect(r.warnings[0]?.message).toContain('src/level.ts');
  });

  it('le Blueprint du dépôt lui-même correspond au code réel (niveaux 1, 2 et 3)', async () => {
    const raw = JSON.parse(readFileSync(join(ROOT, 'forge.blueprint.json'), 'utf8')) as unknown;
    const r = validateBlueprint(raw);
    expect(r.errors).toEqual([]);
    const forge = createForge({ storage: new MemoryStorage() });
    const installed = Object.fromEntries(forge.kernel.registry.list().map((m) => [m.manifest.id, m.manifest.version]));
    const code = await checkCode(r.blueprint!, nodeProbe(ROOT), {
      installedModules: installed,
      sourceRoots: ['core/src', 'packages/contracts/src', 'packages/control/src', 'packages/blueprint/src', 'packages/evolution/src', 'intelligence/hub/src', 'intelligence/providers/src', 'intelligence/agents/src', 'studio/code/src', 'studio/visual/src', 'runtime/host/src', 'sync/src', 'brands/boreal/apps/boreal-home/src', 'apps/forge-desktop/src-tauri/src'],
    });
    expect(code.errors).toEqual([]);
    expect(code.warnings).toEqual([]);
  });
});

describe('migrations du format', () => {
  it('refuse un format plus récent ou absent', () => {
    expect(migrateFormat({ ...minimal(), $blueprint: '2.0.0' })).toMatchObject({ ok: false });
    expect(migrateFormat({ identity: {} })).toMatchObject({ ok: false });
  });
  it('enchaîne les migrations sans modifier l’original', () => {
    const steps: FormatMigration[] = [
      { from: '0.8.0', to: '0.9.0', note: 'renomme title', migrate: ({ title, ...rest }) => ({ ...rest, name: title }) },
      { from: '0.9.0', to: '1.0.0', note: 'range name dans identity', migrate: ({ name, ...rest }) => ({ ...rest, identity: { ...(rest.identity as object), name } }) },
    ];
    const old = { ...minimal(), $blueprint: '0.8.0', title: 'Ancien', identity: { id: 'p1', slug: 'ancien', brand: 'forge', kind: 'app' } };
    const r = migrateFormat(old, steps);
    expect(r.ok && r.applied.map((s) => s.to)).toEqual(['0.9.0', '1.0.0']);
    expect(r.ok && validateBlueprint(r.value).ok).toBe(true);
    expect(old.title).toBe('Ancien');
  });
});

describe('Forge → Blueprint v1', () => {
  it('chaque type de projet produit un Blueprint valide, converti sans perte', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start();
    const core = forge.core();
    expect(READY_TYPES.length).toBe(3);
    for (const type of READY_TYPES) {
      const plan = core.blueprint({ type: type.id, pitch: `Un projet ${type.name}`, goal: 'learn', platforms: ['web', 'windows'] });
      const project = await core.projects.create(`Projet ${type.name}`, plan);
      const v1 = toBlueprintV1(project);
      const r = validateBlueprint(JSON.parse(JSON.stringify(v1)));
      expect(r.errors, type.id).toEqual([]);
      // Aller-retour : le plan reconstruit est identique à l'original.
      expect(fromBlueprintV1(r.blueprint!, core.catalogs)).toEqual(JSON.parse(JSON.stringify(plan)));
      // La question des plateformes ne concerne que les jeux.
      if (type.id === 'game') expect(v1.platforms).toEqual(['web', 'windows']);
    }
  });

  it('un projet créé avant le nettoyage (ADR-168) donne toujours un Blueprint valide, relu sans les outils retirés', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start();
    const { catalogs } = forge.core();
    const before = JSON.parse(readFileSync(join(ROOT, 'packages/forge-domain/test/fixtures/projects-before-cleanup.json'), 'utf8')) as Project[];
    expect(before.map((p) => p.blueprint.projectType)).toEqual(['podcast', 'app-mobile', 'game', 'engine']);
    for (const project of before) {
      const r = validateBlueprint(JSON.parse(JSON.stringify(toBlueprintV1(project))));
      expect(r.errors, project.name).toEqual([]);
      const back = fromBlueprintV1(r.blueprint!, catalogs);
      expect(back.projectType).toBe(project.blueprint.projectType);
      expect(back.answers).toEqual(project.blueprint.answers);
      const known = new Set(back.tools.map((t) => t.item.id));
      for (const t of livePlan(project.blueprint).tools) expect(known.has(t.item.id), t.item.id).toBe(true);
    }
  });
});
