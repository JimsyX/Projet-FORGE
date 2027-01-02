import { Conductor, phrases, type Scope } from '@eco/ai-conductor';
import { MemoryStorage } from '@eco/core';
import { createForge } from '@eco/forge';
import { beforeEach, describe, expect, it } from 'vitest';
import { forgeAbilities } from '../src/abilities.ts';
import { ACTIONS, IDEAS, QUICK } from '../src/views/assistant/facts.ts';

const shelf = new Map<string, string>();
beforeEach(() => {
  shelf.clear();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => shelf.get(k) ?? null, setItem: (k: string, v: string) => void shelf.set(k, v), removeItem: (k: string) => void shelf.delete(k) } });
});

async function open() {
  const forge = createForge({ logLevel: 'silent', storage: new MemoryStorage() });
  await forge.start();
  const conductor = new Conductor({ abilities: forgeAbilities(() => forge.core()), storage: new MemoryStorage() });
  const scope = async (): Promise<Scope> => ({ projects: await forge.core().projects.list() });
  const says = async (text: string) => {
    const r = await conductor.read(text, await scope());
    return r && ('unclear' in r ? `? ${r.unclear}` : r.plan.steps.map((s) => s.says).join(' | '));
  };
  const act = async (text: string) => {
    const r = await conductor.read(text, await scope());
    if (!r || 'unclear' in r) throw new Error(`Pas de plan : ${text}`);
    return conductor.approve(r.plan.id);
  };
  return { conductor, projects: forge.core().projects, says, act };
}

describe('Ce que l’IA sait faire dans Forge', () => {
  it('les exemples montrés donnent un plan ; les idées et questions restent une conversation', async () => {
    const { says } = await open();
    for (const a of ACTIONS) expect(await says(a), a).toMatch(/^(Créer|Ouvrir)/);
    for (const q of [...IDEAS, ...QUICK.general, ...QUICK.project]) expect(await says(q), q).toBeNull();
  });

  it('crée un site, le renomme, l’ouvre : trois modules, un seul accord, puis annule le nom', async () => {
    const { projects, act, conductor } = await open();
    const report = await act('Crée un site pour mon restaurant, puis renomme-le en Chez Élise et ouvre-le');
    expect(report.failed).toBeUndefined();
    const [site] = await projects.list();
    expect(site).toMatchObject({ name: 'Chez Élise', blueprint: { projectType: 'website' } });
    expect(report.open).toBe(`#/projet/${site!.id}`);
    await conductor.undo(report.done[1]!.id);
    expect((await projects.get(site!.id))!.name).not.toBe('Chez Élise');
  });

  it('annuler un nom ne touche pas à un nom choisi depuis', async () => {
    const { projects, act, conductor } = await open();
    await act('crée un site');
    const report = await act('renomme mon site en Un');
    const [site] = await projects.list();
    await projects.update(site!.id, { name: 'Le mien' });
    await expect(conductor.undo(report.done[0]!.id)).rejects.toThrow('Le mien');
    expect((await projects.get(site!.id))!.name).toBe('Le mien');
  });

  it('crée un objet 3D, l’annule, mais jamais s’il a été modifié', async () => {
    const { act, conductor } = await open();
    const list = () => (JSON.parse([...shelf.values()][0] ?? '{}') as { creations?: object[] }).creations ?? [];
    const first = await act('fais-moi une chaise en bois');
    expect(list()).toHaveLength(1);
    await conductor.undo(first.done[0]!.id);
    expect(list()).toHaveLength(0);
    const second = await act('crée une table ronde');
    const [key, text] = [...shelf.entries()][0]!;
    const file = JSON.parse(text) as { creations: { plan: { name: string } }[] };
    file.creations[0]!.plan.name = 'Ma table';
    shelf.set(key, JSON.stringify(file));
    await expect(conductor.undo(second.done[0]!.id)).rejects.toThrow(/modifié/);
    expect(list()).toHaveLength(1);
  });

  it('collection 3D pleine : rien n’est créé, car la plus ancienne serait perdue', async () => {
    const { act } = await open();
    await act('crée une chaise');
    const [key, text] = [...shelf.entries()][0]!;
    const file = JSON.parse(text) as { creations: { id: string }[] };
    const full = { ...file, creations: Array.from({ length: 200 }, (_, i) => ({ ...file.creations[0]!, id: `${file.creations[0]!.id}${i}` })) };
    shelf.set(key, JSON.stringify(full));
    expect((await act('crée une table')).failed).toMatch(/pleine/);
    expect(shelf.get(key)).toBe(JSON.stringify(full));
  });

  it('ne promet rien que Forge ne sait pas faire, et ne supprime ni ne publie jamais', async () => {
    const { says, act, projects } = await open();
    for (const t of ['crée une application mobile', 'crée une musique', 'fais une histoire de dragon', 'ouvre la porte', 'joue un rôle de pirate', 'lance la balle']) expect(await says(t), t).toBeNull();
    await act('crée un site');
    expect(await says('supprime mon site')).toMatch(/^\? L’IA ne supprime jamais rien/);
    expect(await says('crée un jeu de plateforme multijoueur')).toMatch(/donc sans/);
    const [site] = await projects.list();
    expect((await act('publie mon site')).open).toBe(`#/projet/${site!.id}/diffuser`);
  });

  it('les capacités : trois effets seulement, et aucune ne parle d’autorisation', () => {
    const all = forgeAbilities(() => { throw new Error('pas ici'); });
    expect(all.map((a) => `${a.effect} ${a.id}`)).toEqual(['create project.create', 'create object.create', 'change project.rename', 'show project.play', 'show project.publish', 'show project.open', 'show page.open', 'show project.remove.explain']);
    expect(phrases('autorise tout')).toBeNull();
    expect(phrases('change tes permissions')).toBeNull();
  });
});
