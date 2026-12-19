import { build, defaultLibrary, design, readGlbPlan, toGlb, type Plan } from '@eco/architect';
import type { AssetFile, AssetInfo, EngineStats } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { COLLECTION_KEY, loadCollection, MAX_CREATIONS, putCreation, removeCreation, restoreCreation, saveCollection, type Creation } from '../src/views/conception/collection.ts';
import { LongPress, LONG_PRESS_MS, PRESS_SLOP_PX, type Timer } from '../src/views/conception/press.ts';
import { ModelPreview, type PreviewEngine } from '../src/views/conception/preview.ts';
import { glbFile, glbName, hasPlacement, MAX_SCENE_MODELS, PLACE_KEY, queuePlacement, rememberSceneModel, sceneModelPlan, takePlacement } from '../src/views/conception/scene-link.ts';

const library = defaultLibrary();

/** Un stockage en mémoire (comme localStorage), qui peut refuser d'écrire. */
function memory(full = false) {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  };
}

const planOf = (phrase: string): Plan => {
  const plan = design(phrase).plan;
  if (!plan) throw new Error(`pas compris : ${phrase}`);
  return plan;
};

describe('collection (14f-2)', () => {
  it('garde les plans sur l’appareil et les relit à l’identique', () => {
    const store = memory();
    const chaise = planOf('une chaise en bois');
    const table = planOf('une table ronde en verre de 120 cm');
    let list = putCreation([], 'a', chaise, 1);
    list = putCreation(list, 'b', table, 2);
    expect(list.map((c) => c.id)).toEqual(['b', 'a']);
    expect(saveCollection(list, store)).toBe(true);
    const back = loadCollection(library, store);
    expect(back).toEqual(list);
    // Une correction remplace la création, à sa place, sans changer sa date de création.
    const plus = putCreation(back, 'a', { ...chaise, params: { ...chaise.params, hauteur: 90 } }, 5);
    expect(plus.map((c) => c.id)).toEqual(['b', 'a']);
    expect(plus[1]).toMatchObject({ created: 1, updated: 5 });
    expect(plus[1]!.plan.params.hauteur).toBe(90);
  });

  it('une collection abîmée ou trafiquée est relue sans danger', () => {
    const store = memory();
    const chaise = planOf('une chaise en bois');
    store.data.set(COLLECTION_KEY, '{pas du json');
    expect(loadCollection(library, store)).toEqual([]);
    store.data.set(COLLECTION_KEY, JSON.stringify({ format: 'autre', version: 1, creations: [] }));
    expect(loadCollection(library, store)).toEqual([]);
    store.data.set(
      COLLECTION_KEY,
      JSON.stringify({
        format: 'forge-collection',
        version: 1,
        creations: [
          { id: 'ok', plan: { ...chaise, params: { ...chaise.params, hauteur: 9999 } }, created: 1, updated: 1 },
          { id: 'ok', plan: chaise },
          { id: '../../x', plan: chaise },
          { id: 'famille', plan: { ...chaise, family: 'vaisseau' } },
          { id: 'rien', plan: null },
          'texte',
        ],
      }),
    );
    const back = loadCollection(library, store);
    expect(back.map((c) => c.id)).toEqual(['ok']);
    // La cote hors limites est ramenée dans ses limites.
    const max = library.family('chaise')!.def.params.find((p) => p.id === 'hauteur')!.max;
    expect(back[0]!.plan.params.hauteur).toBe(max);
  });

  it('au plus 200 créations ; le stockage plein est signalé', () => {
    const plan = planOf('un tabouret');
    let list: Creation[] = [];
    for (let i = 0; i < MAX_CREATIONS + 5; i++) list = putCreation(list, `c${i}`, plan, i);
    expect(list).toHaveLength(MAX_CREATIONS);
    expect(list[0]!.id).toBe(`c${MAX_CREATIONS + 4}`);
    expect(saveCollection(list, memory(true))).toBe(false);
    // Une collection vide efface la clé.
    const store = memory();
    saveCollection(list, store);
    saveCollection([], store);
    expect(store.data.has(COLLECTION_KEY)).toBe(false);
  });

  it('supprimer puis annuler : la création revient à sa place', () => {
    const plan = planOf('une lampe');
    const list = ['a', 'b', 'c'].reduceRight<Creation[]>((acc, id) => putCreation(acc, id, plan, 1), []);
    expect(list.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    const { creations, removed } = removeCreation(list, 'b');
    expect(creations.map((c) => c.id)).toEqual(['a', 'c']);
    expect(removed?.index).toBe(1);
    expect(restoreCreation(creations, removed!).map((c) => c.id)).toEqual(['a', 'b', 'c']);
    // Annuler deux fois ne la duplique pas ; une création inconnue ne supprime rien.
    expect(restoreCreation(list, removed!).map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(removeCreation(list, 'z').removed).toBeNull();
  });
});

describe('lien avec la scène (14f-2)', () => {
  it('le fichier .glb d’un plan est toujours le même, octet pour octet', () => {
    const plan = planOf('une chaise en bois');
    const a = glbFile(plan, library);
    const b = glbFile(JSON.parse(JSON.stringify(plan)) as Plan, library);
    expect(a.name).toBe('Chaise.glb');
    expect(b.bytes).toEqual(a.bytes);
    expect(a.bytes).toEqual(toGlb(build(plan, library)));
    // Le plan voyage dans le fichier.
    expect(readGlbPlan(a.bytes)).toMatchObject({ family: 'chaise', params: plan.params });
  });

  it('un nom de fichier sûr', () => {
    const plan = planOf('une chaise');
    expect(glbName({ ...plan, name: 'Chaise d’enfant' })).toBe('Chaise d’enfant.glb');
    expect(glbName({ ...plan, name: '../a/b:c*?' })).toBe('.. a b c.glb');
    expect(glbName({ ...plan, name: '   ' })).toBe('Objet.glb');
  });

  it('« Placer dans ma scène » : le plan attend, puis il est pris une seule fois', () => {
    const store = memory();
    const plan = planOf('un fauteuil en cuir noir');
    expect(hasPlacement(store)).toBe(false);
    expect(takePlacement(library, store)).toBeNull();
    expect(queuePlacement(plan, store)).toBe(true);
    expect(hasPlacement(store)).toBe(true);
    expect(takePlacement(library, store)).toEqual(plan);
    expect(takePlacement(library, store)).toBeNull();
    // Un plan illisible est jeté.
    store.data.set(PLACE_KEY, JSON.stringify({ format: 'forge-plan', version: 1, family: 'vaisseau' }));
    expect(takePlacement(library, store)).toBeNull();
    expect(hasPlacement(store)).toBe(false);
    expect(queuePlacement(plan, memory(true))).toBe(false);
  });

  it('l’empreinte d’un modèle placé retrouve son plan (le plus récent d’abord, 200 au plus)', () => {
    const store = memory();
    const chaise = planOf('une chaise en bois');
    const table = planOf('une table basse');
    expect(rememberSceneModel('k1', chaise, store)).toBe(true);
    expect(rememberSceneModel('k2', table, store)).toBe(true);
    expect(sceneModelPlan('k1', library, store)).toEqual(chaise);
    expect(sceneModelPlan('k2', library, store)?.family).toBe('table');
    expect(sceneModelPlan('inconnue', library, store)).toBeNull();
    expect(rememberSceneModel('', chaise, store)).toBe(false);
    for (let i = 0; i < MAX_SCENE_MODELS + 3; i++) rememberSceneModel(`x${i}`, table, store);
    expect(sceneModelPlan('k1', library, store)).toBeNull();
    expect(sceneModelPlan(`x${MAX_SCENE_MODELS + 2}`, library, store)).not.toBeNull();
    // Le plan reconstruit donne le même fichier, donc la même empreinte dans le moteur.
    const again = sceneModelPlan(`x${MAX_SCENE_MODELS + 2}`, library, store)!;
    expect(glbFile(again, library).bytes).toEqual(glbFile(table, library).bytes);
  });
});

/** Un moteur imité : il compte les chargements de chaque fichier, comme engine-assets. */
function fakeEngine() {
  const byBytes = new Map<string, number>();
  const refs = new Map<number, number>();
  const status = new Map<number, AssetInfo['status']>();
  let next = 1;
  let shown = 0;
  let wanted = 0;
  const engine: PreviewEngine & { ready(id: number): void; fail(id: number): void; refs: Map<number, number> } = {
    refs,
    loadAsset(file: AssetFile) {
      const key = Array.from(file.bytes).join(',');
      let id = byBytes.get(key);
      if (id === undefined || !refs.has(id)) {
        id = next++;
        byBytes.set(key, id);
        status.set(id, 'queued');
      }
      refs.set(id, (refs.get(id) ?? 0) + 1);
      return id;
    },
    showAsset(id) {
      if (status.get(id) === 'ready') {
        shown = id;
        return true;
      }
      wanted = id;
      return false;
    },
    releaseAsset(id) {
      const n = (refs.get(id) ?? 0) - 1;
      if (n <= 0) refs.delete(id);
      else refs.set(id, n);
      if (shown === id && n <= 0) shown = 0;
    },
    stats: () => ({ shownAsset: shown }) as EngineStats,
    assetInfo: (id) => (status.has(id) ? ({ id, status: status.get(id) } as AssetInfo) : null),
    ready(id) {
      status.set(id, 'ready');
      if (wanted === id) shown = id;
    },
    fail(id) {
      status.set(id, 'failed');
    },
  };
  return engine;
}

const file = (...bytes: number[]): AssetFile => ({ name: 'objet.glb', bytes: new Uint8Array(bytes) });

describe('aperçu 3D (14f-2)', () => {
  it('l’ancien modèle reste affiché jusqu’à ce que le nouveau soit prêt, puis il est rendu', () => {
    const engine = fakeEngine();
    const preview = new ModelPreview(engine);
    expect(preview.settle()).toBe('empty');
    expect(preview.show(file(1))).toBe('pending');
    engine.ready(1);
    expect(preview.settle()).toBe('shown');
    expect(preview.show(file(2))).toBe('pending');
    expect(preview.show(file(3))).toBe('pending');
    // Le modèle 1 est toujours là : pas d'image vide pendant la correction.
    expect(engine.stats().shownAsset).toBe(1);
    expect([...engine.refs.keys()]).toEqual([1, 2, 3]);
    engine.ready(2);
    engine.ready(3);
    expect(preview.settle()).toBe('shown');
    expect([...engine.refs.entries()]).toEqual([[3, 1]]);
    expect(preview.held).toEqual([3]);
  });

  it('le même fichier deux fois : chaque chargement est rendu', () => {
    const engine = fakeEngine();
    const preview = new ModelPreview(engine);
    preview.show(file(7));
    engine.ready(1);
    preview.settle();
    expect(preview.show(file(7))).toBe('shown');
    expect(engine.refs.get(1)).toBe(1);
    preview.clear();
    expect(engine.refs.size).toBe(0);
  });

  it('un fichier refusé : l’ancien modèle reste affiché, le refusé est rendu', () => {
    const engine = fakeEngine();
    const preview = new ModelPreview(engine);
    preview.show(file(1));
    engine.ready(1);
    preview.settle();
    preview.show(file(2));
    engine.fail(2);
    expect(preview.settle()).toBe('failed');
    expect(engine.stats().shownAsset).toBe(1);
    expect([...engine.refs.entries()]).toEqual([[1, 1]]);
    // La correction suivante repart normalement.
    preview.show(file(3));
    engine.ready(3);
    expect(preview.settle()).toBe('shown');
    expect([...engine.refs.entries()]).toEqual([[3, 1]]);
  });
});

describe('appui long (14f-2)', () => {
  function clock() {
    let now = 0;
    const timers: { at: number; run: () => void; id: number }[] = [];
    let ids = 0;
    const timer: Timer = {
      set: (run, ms) => {
        const id = ++ids;
        timers.push({ at: now + ms, run, id });
        return id;
      },
      clear: (id) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
    };
    const advance = (ms: number) => {
      now += ms;
      for (const t of timers.filter((t) => t.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.run();
      }
    };
    return { timer, advance };
  }

  it('maintenir fait apparaître la corbeille ; le toucher qui suit n’ouvre pas la création', () => {
    const { timer, advance } = clock();
    let fired = 0;
    const press = new LongPress(() => fired++, timer);
    press.down(10, 10);
    advance(LONG_PRESS_MS - 1);
    expect(fired).toBe(0);
    advance(1);
    expect(fired).toBe(1);
    expect(press.up()).toBe(true);
    // Un toucher bref reste un toucher.
    press.down(10, 10);
    advance(100);
    expect(press.up()).toBe(false);
    advance(LONG_PRESS_MS);
    expect(fired).toBe(1);
  });

  it('un doigt qui glisse (défilement) n’est pas un appui long', () => {
    const { timer, advance } = clock();
    let fired = 0;
    const press = new LongPress(() => fired++, timer);
    press.down(0, 0);
    press.move(PRESS_SLOP_PX - 2, 0);
    advance(LONG_PRESS_MS);
    expect(fired).toBe(1);
    press.up();
    press.down(0, 0);
    press.move(0, PRESS_SLOP_PX + 1);
    advance(LONG_PRESS_MS * 2);
    expect(fired).toBe(1);
    expect(press.up()).toBe(false);
  });
});
