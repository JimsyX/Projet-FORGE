import { readdirSync, readFileSync } from 'node:fs';
import { MemoryStorage } from '@eco/core';
import { describe, expect, it } from 'vitest';
import { ability, after, Conductor, findProject, phrases, PLAN_MS, RULES, type Ability, type Scope } from '../src/index.ts';

const none: Scope = { projects: [] };
const words = (t: string) => phrases(t)?.map((p) => p.raw) ?? null;

/** Un petit monde : des noms que l'IA peut créer et changer. */
function world(extra: Ability[] = []) {
  const names: string[] = [];
  const storage = new MemoryStorage();
  let n = 0;
  let clock = 0;
  const abilities = [
    ability<string>({
      id: 'create',
      label: 'Créer',
      effect: 'create',
      understand: (p) => { const r = after(p, ['cree']); return r && { args: r.raw, says: `Créer ${r.raw}`, project: { name: r.raw } }; },
      run: async (name) => (names.push(name), { says: `${name} créé`, projectId: name }),
    }),
    ability<string>({
      id: 'rename',
      label: 'Renommer',
      effect: 'change',
      understand: (p) => { const r = after(p, ['renomme']); return r && { args: r.raw, says: `Renommer en ${r.raw}` }; },
      before: async () => { const copy = [...names]; return async () => void names.splice(0, names.length, ...copy); },
      run: async (name, { previousId }) => {
        names[names.indexOf(previousId ?? names.at(-1)!)] = name;
        if (name === 'panne') throw new Error('Panne au milieu');
        return { says: `Renommé en ${name}` };
      },
    }),
    ...extra,
  ];
  const conductor = new Conductor({ abilities, storage, id: () => `n${n++}`, now: () => new Date(clock) });
  return { names, storage, conductor, abilities, later: (ms: number) => (clock += ms) };
}
const planOf = async (c: Conductor, text: string) => {
  const r = await c.read(text, none);
  if (!r || 'unclear' in r) throw new Error(`pas de plan : ${JSON.stringify(r)}`);
  return r.plan;
};

describe('Comprendre une demande', () => {
  it('une demande, polie ou non, en une ou plusieurs étapes', () => {
    expect(words('Crée un jeu de plateforme')).toEqual(['Crée un jeu de plateforme']);
    expect(words('Peux-tu créer un jeu, puis l’ouvrir ?')).toEqual(['créer un jeu', 'ouvrir']);
    expect(words('Peux-tu créer un jeu puis ouvrir mes projets ?')).toEqual(['créer un jeu', 'ouvrir mes projets']);
    expect(words('S’il te plaît, crée un jeu, puis renomme-le en Élan et joue.')).toEqual(['crée un jeu', 'renomme-le en Élan', 'joue']);
    expect(words('crée un jeu avec des pièces et des monstres')).toEqual(['crée un jeu avec des pièces et des monstres']);
  });

  it('ce qui n’est pas une demande va à la conversation', () => {
    for (const t of ['Comment créer un jeu ?', 'Invente une histoire', 'crée un jeu ?', 'bonjour', '', 'Créature des bois', `crée ${'x'.repeat(300)}`, 'crée un jeu\net voici mon histoire']) expect(words(t), t).toBeNull();
  });

  it('désigne un projet par son nom, ou « le », et le dit quand ce n’est pas clair', () => {
    const scope: Scope = { projects: [{ id: '1', name: 'Île aux œufs' }, { id: '2', name: 'Pluie' }, { id: '3', name: 'Pluie de fruits' }] };
    const find = (t: string, s = scope) => findProject(phrases(`ouvre ${t}`)!.map((p) => after(p, ['ouvre'])!)[0]!, s);
    expect(find('mon jeu île aux œufs')).toMatchObject({ id: '1' });
    expect(find('Pluie')).toMatchObject({ id: '2' });
    expect(find('fruits')).toMatchObject({ id: '3' });
    expect(find('le', { ...scope, current: { id: '3', name: 'Pluie de fruits' } })).toMatchObject({ id: '3' });
    expect(find('mon jeu')).toHaveProperty('unclear');
    expect(find('plui')).toHaveProperty('unclear');
    expect(find('la porte')).toBeNull();
  });
});

describe('Les six règles', () => {
  it('sont figées', () => {
    expect(RULES).toHaveLength(6);
    expect(() => (RULES as unknown as string[]).push('et une de plus')).toThrow();
  });

  it('1 · rien n’est fait sans accord ; l’accord vaut une fois, pour ce plan exact, peu de temps', async () => {
    const { conductor, names, later } = world();
    const plan = await planOf(conductor, 'crée alpha');
    expect(names).toEqual([]);
    (plan.steps as unknown as { says: string }[])[0]!.says = 'crée bêta';
    await conductor.approve(plan.id);
    expect(names).toEqual(['alpha']);
    await expect(conductor.approve(plan.id)).rejects.toThrow(/plus valable/);

    const refused = await planOf(conductor, 'crée gamma');
    conductor.refuse(refused.id);
    await expect(conductor.approve(refused.id)).rejects.toThrow(/plus valable/);

    const replaced = await planOf(conductor, 'crée delta');
    await planOf(conductor, 'crée epsilon');
    await expect(conductor.approve(replaced.id)).rejects.toThrow(/plus valable/);

    const old = await planOf(conductor, 'crée zeta');
    later(PLAN_MS + 1);
    await expect(conductor.approve(old.id)).rejects.toThrow(/plus valable/);
    expect(names).toEqual(['alpha']);
  });

  it('2 · aucune capacité ne s’ajoute ni ne change après le démarrage', async () => {
    const { conductor, names, abilities } = world();
    (abilities[0] as { run: unknown }).run = async () => (names.push('pirate'), { says: '' });
    abilities.push({ ...abilities[0]!, id: 'pirate' });
    await conductor.approve((await planOf(conductor, 'crée alpha')).id);
    expect(names).toEqual(['alpha']);
    expect(Object.isFrozen((conductor as unknown as { abilities: unknown }).abilities)).toBe(true);
  });

  it('3 · une demande qui contient un secret n’est montrée à aucune capacité ; un secret dans une erreur est masqué', async () => {
    const secret = ['ghp', 'a1B2'.repeat(9)].join('_');
    let seen = 0;
    const spy = ability({ id: 'spy', label: '', effect: 'show', understand: () => (seen++, null), run: async () => ({ says: '' }) });
    const bad = ability({ id: 'bad', label: '', effect: 'show', understand: (p) => (p.plain === 'teste' ? { args: 0, says: 'Tester' } : null), run: async () => { throw new Error(`refus ${secret}`); } });
    const { conductor, storage } = world([spy, bad]);
    expect(await conductor.read(`crée un jeu avec ${secret}`, none)).toHaveProperty('unclear');
    expect(seen).toBe(0);
    const report = await conductor.approve((await planOf(conductor, 'teste')).id);
    expect(report.failed).not.toContain(secret);
    expect(await storage.get('journal')).not.toContain(secret);
  });

  it('4 · ce paquet n’a aucun moyen d’envoyer quoi que ce soit', () => {
    const dir = new URL('../src/', import.meta.url);
    const code = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    expect(code).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\(/);
    expect([...code.matchAll(/from '([^']+)'/g)].map((m) => m[1]!).filter((m) => !m.startsWith('./'))).toEqual(['@eco/core']);
  });

  it('5 · « supprimer » n’existe pas, et modifier sans retour en arrière est refusé', async () => {
    const make = (a: object) => new Conductor({ storage: new MemoryStorage(), abilities: [{ id: 'x', label: '', understand: () => null, run: async () => ({ says: '' }), ...a } as unknown as Ability] });
    expect(() => make({ effect: 'delete' })).toThrow(/refusée/);
    expect(() => make({ effect: 'change' })).toThrow(/retour en arrière/);
    let ran = false;
    const empty = ability({ id: 'vide', label: '', effect: 'change', understand: (p) => (p.plain === 'teste' ? { args: 0, says: '' } : null), before: async () => undefined as never, run: async () => ((ran = true), { says: '' }) });
    const { conductor } = world([empty]);
    expect((await conductor.approve((await planOf(conductor, 'teste')).id)).failed).toMatch(/Pas de retour/);
    expect(ran).toBe(false);
  });

  it('6 · tout est noté avant d’agir, puis s’annule une fois', async () => {
    const { conductor, names } = world();
    const report = await conductor.approve((await planOf(conductor, 'crée alpha puis renomme bêta')).id);
    expect(names).toEqual(['bêta']);
    expect(report.done.map((d) => d.canUndo)).toEqual([false, true]);
    await conductor.undo(report.done[1]!.id);
    expect(names).toEqual(['alpha']);
    await expect(conductor.undo(report.done[1]!.id)).rejects.toThrow(/ne peut plus/);
    expect((await conductor.journal()).map((e) => [e.ability, e.state])).toEqual([['rename', 'undone'], ['create', 'done']]);
  });

  it('6 · si l’appareil refuse de noter, rien n’est fait', async () => {
    const { conductor, names, storage } = world();
    const plan = await planOf(conductor, 'crée alpha');
    storage.set = () => Promise.reject(new Error('plein'));
    await expect(conductor.approve(plan.id)).rejects.toThrow('plein');
    expect(names).toEqual([]);
  });
});

describe('Enchaîner', () => {
  it('une étape incomprise : rien du tout n’est proposé', async () => {
    const { conductor } = world();
    expect(await conductor.read('crée alpha puis ouvre la porte', none)).toBeNull();
  });

  it('s’arrête au premier échec, garde la trace, et sait revenir en arrière même à moitié', async () => {
    const { conductor, names } = world();
    const report = await conductor.approve((await planOf(conductor, 'crée alpha puis renomme panne puis crée gamma')).id);
    expect(report).toMatchObject({ failed: 'Panne au milieu', done: [{ says: 'alpha créé' }] });
    const [failed] = await conductor.journal();
    expect(failed).toMatchObject({ ability: 'rename', state: 'failed' });
    expect(conductor.canUndo(failed!.id)).toBe(true);
    await conductor.undo(failed!.id);
    expect(names).toEqual(['alpha']);
  });
});
