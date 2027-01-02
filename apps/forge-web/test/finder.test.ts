import { existsSync, readFileSync } from 'node:fs';
import { MemoryStorage, namespaced } from '@eco/core';
import { Evolution, MemoryRepository } from '@eco/evolution';
import { CodeWorkspace } from '@eco/code-studio';
import { Conductor, readEcosystem, searchWords } from '@eco/ai-conductor';
import { createForge } from '@eco/forge';
import { beforeEach, describe, expect, it } from 'vitest';
import { forgeAbilities } from '../src/abilities.ts';
import { choicesFor, MEMBERS } from '../src/choices.ts';
import { findInProjects, wordsOf, type FileIndex } from '../src/finder.ts';
import { KEYS, SPACES } from '../src/project-spaces.ts';

const allow = { require: async () => undefined } as never;
const root = new URL('../../../', import.meta.url);

describe('La carte de Prisme (PRISME_ECOSYSTEM.md)', () => {
  it('dit le vrai : chaque chemin existe, et chaque application de Prisme a sa fiche', () => {
    expect(MEMBERS.map((m) => m.name)).toEqual(['Prisme', 'Shield', 'Forge', 'BoréalFX', 'Hope', 'Strain Chronicles']);
    for (const m of MEMBERS) {
      expect(m.entries.length, m.name).toBeGreaterThan(0);
      for (const path of m.entries.filter((p) => !p.startsWith('JimsyX/'))) expect(existsSync(new URL(path, root)), path).toBe(true);
    }
  });

  it('reste assez courte pour être lue en entier par un petit modèle', () => {
    expect(readFileSync(new URL('PRISME_ECOSYSTEM.md', root), 'utf8').length).toBeLessThan(4000);
  });

  it('refuse une fiche incomplète', () => {
    expect(() => readEcosystem('## Rien\n- **Rôle** : vide.\n')).toThrow('« État » manque pour Rien');
  });
});

describe('Comprendre une recherche', () => {
  it.each([
    ['Cherche couleur dans mes projets', 'couleur'],
    ['recherche « Mur rouge »', 'Mur rouge'],
    ['Où est le score dans mon jeu ?', 'score'],
    ['trouve les hérissons dans le code', 'hérissons'],
    ['trouve une idée de jeu', null],
    ['où est la gare ?', null],
    ['cherche', null],
    ['Crée un jeu', null],
  ])('%s', (said, words) => expect(searchWords(said)).toBe(words));
});

describe('Chercher dans tous les projets', () => {
  let storage: MemoryStorage;
  const projects = [{ id: 'p1', name: 'Mon jeu' }, { id: 'p2', name: 'Mon site' }];
  beforeEach(async () => {
    storage = new MemoryStorage();
    const save = async (id: string, files: Record<string, string>) => {
      const repo = new MemoryRepository(namespaced(storage, SPACES.evolution(id)));
      const commit = await repo.commit({ tree: files, parent: null, title: 'début', author: 'test', at: '2027-01-01T00:00:00.000Z' } as never);
      await repo.setRef('main', commit, null);
    };
    await save('p1', { 'jeu.md': 'un\ndeux\nLa couleur du hérisson', 'cle.ts': 'const couleur = "AKIAIOSFODNN7EXAMPLE";\nconst token = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"' });
    await save('p2', { 'site.md': 'Accueil' });
  });
  it('dans un navigateur : trouve sans accents ni pluriel, jamais un fichier qui contient une clé', async () => {
    const found = await findInProjects('Couleurs herissons', { storage, projects });
    expect(found).toEqual([{ source: 'p1', name: 'Mon jeu', path: 'jeu.md', line: 3, text: 'La couleur du hérisson', open: '#/projet/p1' }]);
  });

  it('trouve aussi Prisme lui-même, et rien quand il n’y a rien', async () => {
    expect((await findInProjects('calendrier épicerie', { storage, projects }))[0]).toMatchObject({ name: 'Prisme', path: 'PRISME_ECOSYSTEM.md' });
    expect(await findInProjects('introuvable', { storage, projects })).toEqual([]);
    expect(await findInProjects('?!', { storage, projects })).toEqual([]);
  });

  it('lit le brouillon tel que le Code Studio l’écrit', async () => {
    const evolution = new Evolution({ repo: new MemoryRepository(namespaced(storage, SPACES.evolution('p2'))), gate: allow, target: 'p2' });
    const code = await CodeWorkspace.open({ storage: namespaced(storage, SPACES.code('p2')), evolution });
    await code.write('site.md', 'Accueil\nNos horaires');
    expect(await namespaced(storage, SPACES.code('p2')).get(KEYS.draft)).toBeTruthy();
    expect(await findInProjects('horaires', { storage, projects })).toMatchObject([{ path: 'site.md', line: 2, text: 'Nos horaires' }]);
  });

  it('trouve un projet jamais ouvert, dont l’historique n’existe pas encore', async () => {
    const found = await findInProjects('licorne', { storage, projects: [...projects, { id: 'p3', name: 'Neuf', first: { 'forge.blueprint.json': '{\n  "name": "La licorne"\n}' } }] });
    expect(found).toMatchObject([{ source: 'p3', line: 2 }]);
  });

  it('dans l’application : n’indexe que ce qui a changé, oublie les projets supprimés, ne montre que du vrai', async () => {
    const puts: string[] = [];
    const dropped: string[] = [];
    const kept: Record<string, string> = { ancien: '1' };
    const files: Record<string, { path: string; text: string }[]> = {};
    const index: FileIndex = {
      versions: async () => ({ ...kept }),
      put: async (s, v, f) => { puts.push(s); kept[s] = v; files[s] = f; },
      drop: async (s) => { dropped.push(s); delete kept[s]; },
      search: async () => [{ source: 'p1', path: 'jeu.md', line: 1 }, { source: 'p1', path: 'disparu.md', line: 1 }, { source: 'ancien', path: 'x', line: 1 }],
    };
    const found = await findInProjects('hérisson', { storage, projects, index });
    expect(found).toMatchObject([{ path: 'jeu.md', line: 3 }]);
    expect(puts).toEqual(['prisme', 'p1', 'p2', 'forge.self']);
    expect(files['p1']!.map((f) => f.path)).toEqual(['jeu.md']);
    expect(dropped).toEqual(['ancien']);
    await findInProjects('hérisson', { storage, projects, index });
    expect(puts).toHaveLength(4);
  });

  it('retire le pluriel, pas les mots courts', () => expect(wordsOf('Les couleurs du bus, noix')).toEqual(['les', 'couleur', 'du', 'bus', 'noi']));
});

describe('Une demande courte donne deux ou trois choix', () => {
  const scope = { projects: [{ id: 'a', name: 'Le grand saut' }] };
  it.each(['jeu', 'Un jeu', 'je veux un jeu', 'site web', 'un personnage', 'mise à jour', 'Hope', 'ouvre Shield', 'boreal', 'la ludothèque', 'Prisme', 'strain', 'Le grand saut'])('%s', (said) => {
    const c = choicesFor(said, scope);
    expect(c, said).not.toBeNull();
    expect(c!.list.length).toBeGreaterThanOrEqual(2);
    expect(c!.list.length).toBeLessThanOrEqual(3);
  });

  it.each(['Comment faire un jeu ?', 'bonjour', 'merci', 'Un jeu où un hérisson saute sur des nuages', ''])('« %s » reste une conversation', (said) => {
    expect(choicesFor(said, scope)).toBeNull();
  });

  it('chaque phrase proposée est comprise : un plan, ou une recherche', async () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
    const forge = createForge({ logLevel: 'silent', storage: new MemoryStorage() });
    await forge.start();
    const conductor = new Conductor({ abilities: forgeAbilities(() => forge.core()), storage: new MemoryStorage() });
    const all = ['jeu', 'site', 'objet', 'maj', 'Le grand saut', ...MEMBERS.map((m) => m.name)].flatMap((s) => choicesFor(s, scope)!.list);
    for (const c of all) {
      expect(!!c.say !== !!c.open, c.label).toBe(true);
      if (!c.say) continue;
      const read = await conductor.read(c.say, scope);
      expect((read && 'plan' in read) || (!read && !!searchWords(c.say)), c.say).toBe(true);
    }
  });
});
