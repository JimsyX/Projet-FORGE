import { build, checkPlan, DEFAULT_LIBRARY_FILE, defaultLibrary, design, LibraryError, readGlbPlan, toGlb, type Plan } from '@eco/architect';
import type { AssetFile, AssetInfo, EngineStats } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { COLLECTION_KEY, countFamilyCreations, loadCollection, MAX_CREATIONS, purgeFamilyCreations, putCreation, removeCreation, restoreCreation, saveCollection, type Creation } from '../src/views/conception/collection.ts';
import { checkFamily, conceptionLibrary, duplicateFamily, familyId, importLibrary, LIBRARY_KEY, libraryFile, loadMyFamilies, MAX_IMPORT_BYTES, mergeLibrary, saveMyFamilies, takenIds, tidyFamily, wordClashes } from '../src/views/conception/library.ts';
import { EMPTY_MEMORY, forgetFamily, forgetWord, isFamilyDefault, keepPrefs, learnWord, loadMemory, MAX_LEARNED, MEMORY_KEY, prefsFromPlan, resetPrefs, saveMemory, usable } from '../src/views/conception/memory.ts';
import { autoFrame, backgroundColor, clampFrame, mainColors, MIN_FRAME, planFromPhoto, readPhoto, roleZones, type Pixels } from '../src/views/conception/photo.ts';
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

describe('apprentissage (14f-3)', () => {
  it('un mot nouveau est retenu, puis compris directement', () => {
    const store = memory();
    const first = design('un pouf en cuir', { library });
    expect(first.plan).toBeNull();
    expect(first.understanding.newWord).toBe('pouf');
    let mem = learnWord(EMPTY_MEMORY, 'pouf', 'tabouret');
    expect(saveMemory(mem, store)).toBe(true);
    mem = loadMemory(store);
    expect(mem.words).toEqual({ pouf: 'tabouret' });
    const again = design('des poufs en cuir', { library, ...usable(mem, library) });
    expect(again.plan?.family).toBe('tabouret');
    expect(again.plan?.materials.assise?.material).toBe('cuir');
    // Réappris : le plus récent passe en dernier ; oublié : il disparaît.
    mem = learnWord(learnWord(mem, 'bidule', 'lampe'), 'pouf', 'banc');
    expect(Object.entries(mem.words)).toEqual([
      ['bidule', 'lampe'],
      ['pouf', 'banc'],
    ]);
    mem = forgetWord(mem, 'bidule');
    expect(mem.words).toEqual({ pouf: 'banc' });
    expect(saveMemory(EMPTY_MEMORY, store)).toBe(true);
    expect(store.data.has(MEMORY_KEY)).toBe(false);
  });

  it('on ne retient que des mots propres, et 300 au plus', () => {
    expect(learnWord(EMPTY_MEMORY, 'Pouf', 'tabouret')).toBe(EMPTY_MEMORY);
    expect(learnWord(EMPTY_MEMORY, 'poufs', 'tabouret')).toBe(EMPTY_MEMORY);
    expect(learnWord(EMPTY_MEMORY, '80', 'tabouret')).toBe(EMPTY_MEMORY);
    expect(learnWord(EMPTY_MEMORY, 'x'.repeat(41), 'tabouret')).toBe(EMPTY_MEMORY);
    expect(learnWord(EMPTY_MEMORY, 'pouf', 'Pas-Une-Famille')).toBe(EMPTY_MEMORY);
    let mem = EMPTY_MEMORY;
    for (let n = 0; n < MAX_LEARNED + 5; n++) mem = learnWord(mem, `mot${String.fromCharCode(97 + (n % 26))}${n}`, 'chaise');
    expect(Object.keys(mem.words)).toHaveLength(MAX_LEARNED);
    expect(Object.keys(mem.words)[0]).toBe('motf5');
  });

  it('une mémoire abîmée ou trafiquée est relue sans danger', () => {
    const store = memory();
    for (const text of ['{', 'null', '[]', JSON.stringify({ format: 'autre' }), JSON.stringify({ format: 'forge-conception-memory', version: 9 })]) {
      store.data.set(MEMORY_KEY, text);
      expect(loadMemory(store)).toEqual(EMPTY_MEMORY);
    }
    store.data.set(
      MEMORY_KEY,
      JSON.stringify({
        format: 'forge-conception-memory',
        version: 1,
        words: { pouf: 'tabouret', 'Mot Sale': 'chaise', lit: 42, trone: '../chaise', banquette: 'famille-supprimee' },
        prefs: { chaise: { params: { hauteur: 95, largeur: 'x', __proto__x: 1, bad: Infinity }, materials: { assise: { material: 'lave', color: '#123456' }, dossier: { material: 'diamant' } } }, 'Mauvais id': { params: { a: 1 } }, vide: {} },
      }),
    );
    const mem = loadMemory(store);
    expect(mem.words).toEqual({ pouf: 'tabouret', banquette: 'famille-supprimee' });
    expect(mem.prefs).toEqual({ chaise: { params: { hauteur: 95 }, materials: { assise: { color: '#123456' } } } });
    // Une famille absente de la bibliothèque est gardée, mais ne sert pas.
    expect(usable(mem, library).learned).toEqual({ pouf: 'tabouret' });
    expect(saveMemory(mem, memory(true))).toBe(false);
  });

  it('« Garder ces réglages » : les prochaines chaises commencent avec, la phrase garde le dernier mot', () => {
    const plan = planOf('une chaise en bois');
    let mem = EMPTY_MEMORY;
    expect(isFamilyDefault(plan, mem, library)).toBe(true);
    const edited = checkPlan({ ...plan, params: { ...plan.params, hauteur: 95 }, materials: { ...plan.materials, assise: { material: 'tissu', color: '#336699' } } }, library);
    expect(isFamilyDefault(edited, mem, library)).toBe(false);
    expect(prefsFromPlan(edited, library)).toEqual({ params: { hauteur: 95 }, materials: { assise: { material: 'tissu', color: '#336699' } } });
    mem = keepPrefs(mem, edited, library);
    expect(isFamilyDefault(edited, mem, library)).toBe(true);
    const next = design('une chaise', { library, ...usable(mem, library) }).plan!;
    expect(next.params.hauteur).toBe(95);
    expect(next.materials.assise).toEqual({ material: 'tissu', color: '#336699' });
    expect(design('une chaise de 80 cm en métal', { library, ...usable(mem, library) }).plan!.params.hauteur).toBe(80);
    // Garder les réglages d'origine efface les tiens ; « Réglages d'origine » aussi.
    expect(keepPrefs(mem, plan, library).prefs).toEqual({});
    expect(resetPrefs(mem, 'chaise').prefs).toEqual({});
    // Une variante : on ne garde que ce qui diffère de la variante.
    const fauteuil = planOf('un fauteuil');
    expect(prefsFromPlan(fauteuil, library)).toBeNull();
    expect(prefsFromPlan({ ...fauteuil, params: { ...fauteuil.params, hauteur: 100 } }, library)).toEqual({ params: { hauteur: 100 }, materials: {} });
  });

  it('oublier une famille oublie ses mots et ses réglages', () => {
    let mem = learnWord(learnWord(EMPTY_MEMORY, 'pouf', 'tabouret'), 'trone', 'chaise');
    mem = keepPrefs(mem, checkPlan({ ...planOf('une chaise'), params: { ...planOf('une chaise').params, hauteur: 99 } }, library), library);
    mem = forgetFamily(mem, 'chaise');
    expect(mem).toEqual({ words: { pouf: 'tabouret' }, prefs: {} });
  });
});

describe('bibliothèque de formes (14f-3)', () => {
  const chaise = () => structuredClone(DEFAULT_LIBRARY_FILE.families.find((f) => f.id === 'chaise')!);

  it('dupliquer une famille : un nom libre, le nom sert de mot, les variantes restent à l’originale', () => {
    const taken = takenIds([]);
    const copy = duplicateFamily(chaise(), '  Chaises de comptoir ', taken);
    expect(copy).toMatchObject({ id: 'chaises-de-comptoir', name: 'Chaises de comptoir', words: ['chaise de comptoir'] });
    expect(copy.variants).toBeUndefined();
    expect(checkFamily(copy)).toEqual([]);
    expect(duplicateFamily(chaise(), 'Chaise', taken).id).toBe('chaise-2');
    expect(familyId('123 !', taken)).toBe('famille-123');
    expect(familyId('🪑', taken)).toBe('famille');
    // Le mot « chaise » est déjà celui de la Chaise : on le signale.
    expect(wordClashes({ ...copy, words: ['chaise', 'comptoir'] }, library)).toEqual([{ word: 'chaise', family: 'Chaise' }]);
    expect(wordClashes({ ...copy, words: ['fauteuil'] }, library)).toEqual([{ word: 'fauteuil', family: 'Chaise' }]);
    expect(wordClashes(copy, library)).toEqual([]);
  });

  it('tes familles sont gardées sur l’appareil et rejoignent la bibliothèque', () => {
    const store = memory();
    const copy = duplicateFamily(chaise(), 'Chaise de comptoir', takenIds([]));
    copy.params.find((p) => p.id === 'hauteur')!.default = 105;
    expect(saveMyFamilies([{ def: copy, issues: [] }], store)).toBe(true);
    const mine = loadMyFamilies(store);
    expect(mine).toEqual([{ def: copy, issues: [] }]);
    const merged = mergeLibrary(mine);
    expect(merged.families).toHaveLength(13);
    const plan = design('une chaise de comptoir en métal', { library: merged }).plan!;
    expect(plan.family).toBe('chaise-de-comptoir');
    expect(plan.params.hauteur).toBe(105);
    expect(plan.materials.assise!.material).toBe('metal');
    // La chaise de départ ne change pas.
    expect(design('une chaise', { library: merged }).plan!.params.hauteur).toBe(85);
    expect(conceptionLibrary(store).family('chaise-de-comptoir')).toBeDefined();
    expect(saveMyFamilies([], store)).toBe(true);
    expect(store.data.has(LIBRARY_KEY)).toBe(false);
    expect(saveMyFamilies([{ def: copy, issues: [] }], memory(true))).toBe(false);
  });

  it('une famille refusée est gardée telle quelle, avec ce qui ne va pas', () => {
    const store = memory();
    const bad = { ...duplicateFamily(chaise(), 'Bancale', takenIds([])), parts: [{ name: 'Pied', shape: 'box', role: 'structure', at: [0, 'inconnue', 0], size: [1, 1, 1] }] };
    const evil = { ...duplicateFamily(chaise(), 'Piège', takenIds([])), parts: [{ name: 'Pied', shape: 'box', role: 'structure', at: [0, 'constructor.constructor("alert(1)")()', 0], size: [1, 1, 1] }] };
    store.data.set(LIBRARY_KEY, JSON.stringify({ format: 'forge-shape-library', version: 1, families: [bad, evil, { ...chaise() }, 'pas une famille', bad] }));
    const mine = loadMyFamilies(store);
    expect(mine.map((f) => f.def.id)).toEqual(['bancale', 'piege', 'chaise']);
    expect(mine[0]!.issues.join(' ')).toMatch(/« inconnue » n’est pas une cote connue/);
    expect(mine[1]!.issues.length).toBeGreaterThan(0);
    expect(mine[2]!.issues).toEqual(['porte le nom d’une famille de départ']);
    // Seules les familles acceptées servent ; les autres restent gardées.
    expect(mergeLibrary(mine).families).toHaveLength(12);
    expect(saveMyFamilies(mine, store)).toBe(true);
    expect(loadMyFamilies(store)).toHaveLength(3);
    for (const text of ['{', '[]', JSON.stringify({ format: 'autre', version: 1, families: [] })]) {
      store.data.set(LIBRARY_KEY, text);
      expect(loadMyFamilies(store)).toEqual([]);
    }
  });

  it('importer un fichier : vérifié en entier, les noms pris sont changés', () => {
    const copy = duplicateFamily(chaise(), 'Chaise de comptoir', takenIds([]));
    const text = JSON.stringify(libraryFile([copy, { ...chaise(), variants: [] }]));
    const { families, notes } = importLibrary(text, [{ def: copy, issues: [] }]);
    expect(families.map((f) => f.id)).toEqual(['chaise-de-comptoir-2', 'chaise-2']);
    expect(notes).toHaveLength(2);
    expect(() => importLibrary('{', [])).toThrow(LibraryError);
    expect(() => importLibrary(JSON.stringify({ format: 'forge-shape-library', version: 1, families: [{ ...copy, parts: [] }] }), [])).toThrow(/pièces attendues/);
    expect(() => importLibrary(' '.repeat(MAX_IMPORT_BYTES + 1), [])).toThrow(/trop gros/);
    // L'export se relit à l'identique.
    expect(importLibrary(JSON.stringify(libraryFile([copy])), []).families).toEqual([tidyFamily(copy)]);
  });

  it('les formules qui ne sont qu’un nombre redeviennent des nombres', () => {
    const def = chaise();
    def.parts[1]!.at = ['0', 'hauteurAssise - epaisseur / 2', ' 12.5 '];
    def.parts[1]!.when = '1';
    expect(tidyFamily(def).parts[1]).toMatchObject({ at: [0, 'hauteurAssise - epaisseur / 2', 12.5], when: 1 });
  });

  it('une création dont la famille manque est gardée, jusqu’à la suppression de la famille', () => {
    const store = memory();
    const copy = duplicateFamily(chaise(), 'Chaise de comptoir', takenIds([]));
    const withCopy = mergeLibrary([{ def: copy, issues: [] }]);
    const plan = design('une chaise de comptoir', { library: withCopy }).plan!;
    let list = putCreation([], 'a', plan, 1);
    list = putCreation(list, 'b', planOf('une table'), 2);
    expect(saveCollection(list, store, withCopy)).toBe(true);
    // La famille est refusée (bibliothèque abîmée) : la création n'est pas montrée, mais gardée.
    const shown = loadCollection(library, store);
    expect(shown.map((c) => c.id)).toEqual(['b']);
    expect(saveCollection(shown, store, library)).toBe(true);
    expect(countFamilyCreations('chaise-de-comptoir', store)).toBe(1);
    expect(loadCollection(withCopy, store).map((c) => c.id)).toEqual(['b', 'a']);
    // Sans la bibliothèque, on garde la liste telle quelle (comportement de 14f-2).
    expect(saveCollection(shown, store)).toBe(true);
    expect(countFamilyCreations('chaise-de-comptoir', store)).toBe(0);
    expect(saveCollection([...shown, { id: 'a', plan, created: 1, updated: 1 }], store, withCopy)).toBe(true);
    // Supprimer la famille efface ses créations, pour de bon.
    expect(purgeFamilyCreations('chaise-de-comptoir', store)).toBe(true);
    expect(countFamilyCreations('chaise-de-comptoir', store)).toBe(0);
    expect(loadCollection(withCopy, store).map((c) => c.id)).toEqual(['b']);
  });
});

describe('photo simple (14f-3)', () => {
  type Rect = { x: number; y: number; w: number; h: number; color: [number, number, number] };
  /** Une image unie, avec des rectangles peints (en pixels). */
  function paint(width: number, height: number, bg: [number, number, number], rects: Rect[]): Pixels {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const r = [...rects].reverse().find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
        data.set([...(r?.color ?? bg), 255], (y * width + x) * 4);
      }
    return { width, height, data };
  }
  const near = (hex: string, rgb: [number, number, number]) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return Math.hypot(v[0]! - rgb[0], v[1]! - rgb[1], v[2]! - rgb[2]) < 30;
  };
  const WHITE: [number, number, number] = [245, 245, 240];
  const RED: [number, number, number] = [200, 30, 40];
  const BLUE: [number, number, number] = [30, 60, 200];
  const BLACK: [number, number, number] = [25, 25, 25];

  it('le cadre proposé entoure l’objet, et le fond est reconnu', () => {
    const img = paint(200, 200, WHITE, [{ x: 50, y: 20, w: 50, h: 160, color: RED }]);
    expect(backgroundColor(img)).toEqual(WHITE);
    const f = autoFrame(img);
    expect(f.x).toBeCloseTo(0.25, 2);
    expect(f.y).toBeCloseTo(0.1, 2);
    expect(f.w).toBeCloseTo(0.25, 2);
    expect(f.h).toBeCloseTo(0.8, 2);
    // Une photo unie : le cadre couvre le milieu.
    expect(autoFrame(paint(50, 50, WHITE, []))).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
    expect(clampFrame({ x: -1, y: 0.9, w: 3, h: 0.001 })).toEqual({ x: 0, y: 0.9, w: 1, h: MIN_FRAME });
    expect(clampFrame({ x: 0.99, y: 0.99, w: 0.5, h: 0.5 })).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    const colors = mainColors(img, f);
    expect(colors).toHaveLength(1);
    expect(near(colors[0]!.color, RED)).toBe(true);
  });

  it('une chaise photographiée : ses proportions, et la couleur de chaque partie', () => {
    // On dessine la photo d'une chaise de 60 cm de large : assise rouge, dossier bleu, structure noire.
    const wide = checkPlan({ ...planOf('une chaise'), params: { ...planOf('une chaise').params, largeur: 60 } }, library);
    const model = build(wide, library);
    const [W, H] = [120, Math.round((120 * model.size[1]) / model.size[0])];
    const colorOf: Record<string, [number, number, number]> = { assise: RED, dossier: BLUE, structure: BLACK };
    const rects: Rect[] = [];
    for (const [role, zones] of roleZones(model)) for (const z of zones) rects.push({ x: Math.round(40 + z.x * W), y: Math.round(30 + z.y * H), w: Math.max(1, Math.round(z.w * W)), h: Math.max(1, Math.round(z.h * H)), color: colorOf[role]! });
    // Le dossier passe devant la structure, l'assise devant tout (comme vu de face).
    rects.sort((a, b) => [BLACK, BLUE, RED].indexOf(a.color) - [BLACK, BLUE, RED].indexOf(b.color));
    const img = paint(W + 80, H + 60, WHITE, rects);
    const frame = autoFrame(img);
    const reading = readPhoto(img, frame);
    expect(reading.aspect).toBeCloseTo(model.size[0] / model.size[1], 1);
    const result = planFromPhoto(library, 'chaise', reading)!;
    const built = build(result.plan, library);
    expect(built.size[1]).toBeCloseTo(85, 0);
    expect(built.size[0]).toBeGreaterThan(55);
    expect(built.size[0]).toBeLessThan(65);
    // La profondeur ne se voit pas : elle garde sa valeur.
    expect(result.plan.params.profondeur).toBe(44);
    expect(near(result.plan.materials.assise!.color, RED)).toBe(true);
    expect(near(result.plan.materials.dossier!.color, BLUE)).toBe(true);
    expect(near(result.plan.materials.structure!.color, BLACK)).toBe(true);
    expect(result.plan.materials.assise!.material).toBe('bois');
    expect(result.plan.phrase).toBe('D’après une photo');
    expect(result.notes.join(' ')).toMatch(/profondeur/);
  });

  it('la vraie hauteur donnée est respectée ; l’impossible est dit', () => {
    const img = paint(100, 200, WHITE, [{ x: 25, y: 0, w: 50, h: 200, color: RED }]);
    const reading = readPhoto(img, { x: 0.25, y: 0, w: 0.5, h: 1 });
    const tall = planFromPhoto(library, 'chaise', reading, { height: 100 })!;
    expect(tall.plan.params.hauteur).toBeCloseTo(100, 0);
    expect(tall.plan.params.hauteurAssise).toBeCloseTo((45 * 100) / 85, 0);
    const huge = planFromPhoto(library, 'chaise', reading, { height: 500 })!;
    expect(huge.plan.params.hauteur).toBe(140);
    expect(huge.notes.join(' ')).toMatch(/n’est pas possible/);
    const flat = planFromPhoto(library, 'chaise', readPhoto(img, { x: 0, y: 0.45, w: 1, h: 0.05 }))!;
    expect(flat.plan.params.largeur).toBe(90);
    expect(flat.notes.join(' ')).toMatch(/proportions/);
    // Pas de couleur nette dans le cadre : l'objet garde les siennes.
    const plain = planFromPhoto(library, 'chaise', readPhoto(paint(40, 40, WHITE, []), { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }))!;
    expect(plain.plan.materials).toEqual(planOf('une chaise').materials);
    expect(plain.notes.join(' ')).toMatch(/pas trouvé de couleur/);
    expect(planFromPhoto(library, 'licorne', reading)).toBeNull();
  });

  it('chaque famille se lit d’une photo sans planter', () => {
    const img = paint(60, 60, WHITE, [{ x: 10, y: 5, w: 40, h: 50, color: BLUE }]);
    const reading = readPhoto(img, autoFrame(img));
    for (const f of library.families) {
      const r = planFromPhoto(library, f.def.id, reading);
      expect(r, f.def.id).not.toBeNull();
      expect(build(r!.plan, library).parts.length).toBeGreaterThan(0);
    }
  });
});
