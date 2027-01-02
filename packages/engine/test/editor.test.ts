import { describe, expect, it } from 'vitest';
import { APPEAR_OBJECTS, APPEAR_PLAY } from './appear.ts';
import { FACE_OBJECTS, FACE_PLAY } from './faces.ts';
import { HUMAN_OBJECTS, HUMAN_PLAY } from './human.ts';
import { GAIT_OBJECTS, GAIT_PLAY } from './gait.ts';
import { LIVELY_OBJECTS, LIVELY_PLAY } from './lively.ts';
import { SIDE_OBJECTS, SIDE_PLAY } from './side.ts';
import { COIN_OBJECTS, COIN_PLAY, SOUND_PLAY } from './coins.ts';
import { PHYSICS_OBJECTS, PHYSICS_PLAY } from './physics.ts';
import { applyLook, motionClip, checkMatter, checkObject, isMatterId, matterLabel, MATTERS, usualMatter, EDITOR_LIMITS, loadLocalSceneData, lookLabel, lookOf, readScene, sceneFileVersion, EditorError, EditorGestures, loadLocalScene, PLAY_MOODS, projectSceneKey, readSceneFile, saveLocalScene, sceneModelKeys, SCENE_STORAGE_KEY, TAP_SLOP_PX, toEditorError, writeSceneFile, type EditorObject, type EditorTool, type GestureTarget, type NdcPoint, type PlaySetup } from '../src/index.ts';

const cube = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({
  id,
  name: 'Cube',
  kind: 'cube',
  position: [0, 0, 0],
  yaw: 0,
  size: [1000, 1000, 1000],
  color: '#e07a5f',
  ...extra,
});

describe('fichier de scène v2 (14i) : groupes et règles', () => {
  it('une scène sans groupe ni règle s’écrit toujours en version 1', () => {
    expect(sceneFileVersion([cube(1)])).toBe(1);
    expect(sceneFileVersion([cube(1)], { counters: [], rules: [] })).toBe(1);
    expect(JSON.parse(writeSceneFile([cube(1)], { counters: [], rules: [] }))).toEqual({ format: 'forge-scene', version: 1, objects: [cube(1)] });
  });

  it('les groupes et les règles passent en version 2, et se relisent à l’identique', () => {
    expect(sceneFileVersion(COIN_OBJECTS)).toBe(2);
    const text = writeSceneFile(COIN_OBJECTS, COIN_PLAY);
    expect(JSON.parse(text)).toMatchObject({ version: 2, play: COIN_PLAY });
    const back = readScene(text);
    expect(back).toEqual({ objects: COIN_OBJECTS, play: COIN_PLAY, version: 2 });
    expect(writeSceneFile(back.objects, back.play)).toBe(text);
    expect(readSceneFile(text)).toEqual(COIN_OBJECTS);
    expect(readScene(writeSceneFile([cube(1, { group: 'Mur' })]))).toEqual({ objects: [cube(1, { group: 'Mur' })], version: 2 });
  });

  it('la scène gardée sur l’appareil garde aussi ses règles', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    expect(saveLocalScene(COIN_OBJECTS, storage, 'k', COIN_PLAY)).toBe(true);
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: COIN_OBJECTS, play: COIN_PLAY });
    expect(loadLocalScene(storage, 'k')).toEqual(COIN_OBJECTS);
    expect(saveLocalScene([], storage, 'k')).toBe(true);
    expect(store.has('k')).toBe(false);
    store.set('k', '{abîmé');
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: [] });
    // Une pièce supprimée alors qu'une règle la vise : la scène gardée revient quand même, règles comprises.
    const draft: typeof COIN_PLAY = { ...COIN_PLAY, rules: [...COIN_PLAY.rules, { when: { kind: 'tap', target: { kind: 'object', id: 3 } }, actions: [{ kind: 'restart' }] }] };
    const left = COIN_OBJECTS.filter((o) => o.id !== 3);
    expect(saveLocalScene(left, storage, 'k', draft)).toBe(true);
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: left, play: draft });
    expect(() => readScene(store.get('k')!)).toThrow(/Cet objet n’est plus dans la scène/);
    expect(readScene(store.get('k')!, { strict: false }).play).toEqual(draft);
  });

  it('refuse un groupe ou des règles dans un fichier de version 1, et des règles fausses', () => {
    const v1 = (objects: unknown, extra = {}) => JSON.stringify({ format: 'forge-scene', version: 1, objects, ...extra });
    expect(() => readScene(v1([cube(1, { group: 'Mur' })]))).toThrow(/objet n°1 invalide/);
    expect(() => readScene(v1([cube(1)], { play: { counters: [], rules: [] } }))).toThrow(/version 1/);
    const bad = JSON.parse(writeSceneFile(COIN_OBJECTS, COIN_PLAY));
    bad.play.rules[0].when.b.name = 'Clé';
    expect(() => readScene(JSON.stringify(bad))).toThrow(/Règle 1 : Aucun objet de la scène n’est dans ce groupe/);
    for (const group of ['', ' Mur', 'a'.repeat(41), 'a\tb', 3]) {
      expect(checkObject({ ...cube(1), group })).toBeNull();
    }
    expect(checkObject({ ...cube(1), group: 'Pièce d’or' })).toMatchObject({ group: 'Pièce d’or' });
  });
});

describe('fichier de scène v3 (14j) : la physique', () => {
  it('le corps, le rebond ou la gravité passent en version 3, et se relisent à l’identique', () => {
    expect(sceneFileVersion([cube(1, { body: 'mobile' })])).toBe(3);
    expect(sceneFileVersion([cube(1, { bounce: 20 })])).toBe(3);
    expect(sceneFileVersion([cube(1)], { physics: { gravity: 0 }, counters: [], rules: [] })).toBe(3);
    expect(sceneFileVersion(COIN_OBJECTS, COIN_PLAY)).toBe(2);
    const text = writeSceneFile(PHYSICS_OBJECTS, PHYSICS_PLAY);
    expect(JSON.parse(text)).toMatchObject({ version: 3, play: PHYSICS_PLAY });
    const back = readScene(text);
    expect(back).toEqual({ objects: PHYSICS_OBJECTS, play: PHYSICS_PLAY, version: 3 });
    expect(writeSceneFile(back.objects, back.play)).toBe(text);
    // La physique seule (sans règle) est gardée.
    const alone = { physics: { gravity: 1620 }, counters: [], rules: [] };
    expect(readScene(writeSceneFile([cube(1)], alone))).toEqual({ objects: [cube(1)], play: alone, version: 3 });
  });

  it('« fixe » et « sans rebond » ne s’écrivent pas ; un corps ou un rebond faux est refusé', () => {
    expect(checkObject({ ...cube(1), body: 'fixed', bounce: 0 })).toEqual(cube(1));
    expect(checkObject({ ...cube(1), body: 'ghost', bounce: 100 })).toEqual(cube(1, { body: 'ghost', bounce: 100 }));
    for (const bad of [{ body: 'liquide' }, { body: 1 }, { bounce: 101 }, { bounce: -1 }, { bounce: 0.5 }, { bounce: '10' }]) {
      expect(checkObject({ ...cube(1), ...bad })).toBeNull();
    }
    const v2 = (objects: unknown, extra = {}) => JSON.stringify({ format: 'forge-scene', version: 2, objects, ...extra });
    expect(() => readScene(v2([cube(1, { body: 'mobile' })]))).toThrow(/objet n°1 invalide/);
    expect(() => readScene(v2([cube(1, { bounce: 50 })]))).toThrow(/objet n°1 invalide/);
    expect(() => readScene(v2([cube(1)], { play: { physics: { gravity: 9810 }, counters: [], rules: [] } }))).toThrow(/version 2/);
  });

  it('sauter, jouer un son ou une musique passent aussi en version 3, refusés dans une version 2', () => {
    expect(sceneFileVersion(COIN_OBJECTS, SOUND_PLAY)).toBe(3);
    const text = writeSceneFile(COIN_OBJECTS, SOUND_PLAY);
    expect(readScene(text)).toEqual({ objects: COIN_OBJECTS, play: SOUND_PLAY, version: 3 });
    const jump = { ...COIN_PLAY, rules: [{ when: { kind: 'button' }, actions: [{ kind: 'jump', target: { kind: 'hero' }, height: 500 }] }] } as const;
    expect(sceneFileVersion(COIN_OBJECTS, jump as never)).toBe(3);
    const v2 = JSON.parse(text);
    v2.version = 2;
    expect(() => readScene(JSON.stringify(v2))).toThrow(/version 2/);
  });
});

describe('fichier de scène v4 (14k-2) : le style graphique', () => {
  const look = { style: 'crayonne', intensity: 80 } as const;

  it('un style passe en version 4 et se relit à l’identique, avec ou sans règles', () => {
    expect(sceneFileVersion([cube(1)], undefined, look)).toBe(4);
    const text = writeSceneFile(PHYSICS_OBJECTS, PHYSICS_PLAY, look);
    expect(JSON.parse(text)).toMatchObject({ version: 4, look });
    expect(readScene(text)).toEqual({ objects: PHYSICS_OBJECTS, play: PHYSICS_PLAY, look, version: 4 });
    expect(readScene(writeSceneFile([cube(1)], undefined, look))).toEqual({ objects: [cube(1)], look, version: 4 });
  });

  it('sans style, une scène s’écrit exactement comme avant', () => {
    expect(JSON.parse(writeSceneFile([cube(1)]))).toEqual({ format: 'forge-scene', version: 1, objects: [cube(1)] });
    expect(JSON.parse(writeSceneFile(COIN_OBJECTS, COIN_PLAY))).not.toHaveProperty('look');
    expect(readScene(writeSceneFile(COIN_OBJECTS, COIN_PLAY))).not.toHaveProperty('look');
  });

  it('refuse un style faux, ou un style dans une version qui n’en a pas ; l’éditeur, lui, ouvre la scène', () => {
    const file = (extra: object, version = 4) => JSON.stringify({ format: 'forge-scene', version, objects: [cube(1)], ...extra });
    for (const bad of [null, [], 'comics', { style: 'aucun', intensity: 50 }, { style: 'neon', intensity: 50 }, { style: 'comics' }, { style: 'comics', intensity: 0 }, { style: 'comics', intensity: 101 }, { style: 'comics', intensity: 0.5 }, { ...look, code: 'x' }]) {
      expect(() => readScene(file({ look: bad })), JSON.stringify(bad)).toThrow(/style graphique invalide/);
      expect(readScene(file({ look: bad }), { strict: false })).toEqual({ objects: [cube(1)], version: 4 });
    }
    for (const version of [1, 2, 3]) expect(() => readScene(file({ look }, version))).toThrow(`version ${version}`);
  });

  it('le style est gardé sur l’appareil avec la scène, même encore vide', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    expect(saveLocalScene([], storage, 'k', undefined, look)).toBe(true);
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: [], look });
    saveLocalScene([cube(1)], storage, 'k', undefined, undefined);
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: [cube(1)] });
    saveLocalScene([], storage, 'k');
    expect(store.size).toBe(0);
  });

  it('le choix de l’écran devient un style gardé, et le moteur le reçoit', () => {
    expect(lookOf('comics', 80)).toEqual({ style: 'comics', intensity: 80 });
    expect(lookOf('comics', 150)).toEqual({ style: 'comics', intensity: 100 });
    expect(lookOf('comics', 0)).toBeUndefined();
    expect(lookOf('comics', Number.NaN)).toBeUndefined();
    expect(lookOf('aucun', 80)).toBeUndefined();
    expect(lookLabel(look)).toBe('Crayonné 80 %');
    const calls: [string, number][] = [];
    const engine = { setEffect: (id: string, amount: number) => void calls.push([id, amount]) };
    applyLook(engine, look);
    applyLook(engine, undefined);
    expect(calls).toEqual([['crayonne', 0.8], ['aucun', 1]]);
  });
});

describe('fichier de scène v5 (14k-3) : les matières vivantes', () => {
  const lava = { kind: 'lava', settings: [55, 40, 50] } as const;
  const hot = cube(1, { matter: { kind: 'lava', settings: [55, 40, 50] } });

  it('une matière passe en version 5 et se relit à l’identique, avec un style et des règles', () => {
    const look = { style: 'comics', intensity: 80 } as const;
    expect(sceneFileVersion([hot])).toBe(5);
    const objects = [...PHYSICS_OBJECTS.map((o, n) => (n === 0 ? { ...o, matter: usualMatter('metal') } : o))];
    expect(readScene(writeSceneFile(objects, PHYSICS_PLAY, look))).toEqual({ objects, play: PHYSICS_PLAY, look, version: 5 });
    expect(readScene(writeSceneFile([hot]))).toEqual({ objects: [hot], version: 5 });
  });

  it('sans matière, une scène s’écrit exactement comme avant', () => {
    expect(JSON.parse(writeSceneFile([cube(1)]))).toEqual({ format: 'forge-scene', version: 1, objects: [cube(1)] });
    expect(sceneFileVersion(PHYSICS_OBJECTS, PHYSICS_PLAY)).toBe(3);
  });

  it('refuse une matière fausse, ou une matière dans une version qui n’en a pas', () => {
    const file = (matter: unknown, version = 5) => JSON.stringify({ format: 'forge-scene', version, objects: [{ ...cube(1), matter }] });
    expect(readScene(file(lava)).objects).toEqual([hot]);
    const bads = [null, [], 'lava', { kind: 'fire', settings: [1, 2, 3] }, { kind: 'lava' }, { kind: 'lava', settings: [1, 2] }, { kind: 'lava', settings: [1, 2, 101] }, { kind: 'lava', settings: [1, -1, 3] }, { kind: 'lava', settings: [1, 2.5, 3] }, { kind: 'lava', settings: ['1', 2, 3] }, { ...lava, code: 'x' }];
    for (const bad of bads) expect(() => readScene(file(bad)), JSON.stringify(bad)).toThrow(EditorError);
    for (const version of [1, 2, 3, 4]) expect(() => readScene(file(lava, version)), `version ${version}`).toThrow(EditorError);
  });

  it('la liste des matières est complète et ses réglages de départ sont justes', () => {
    expect(MATTERS.map((m) => m.id)).toEqual(['water', 'lava', 'hologram', 'metal']);
    for (const m of MATTERS) {
      expect(checkMatter(usualMatter(m.id))).toEqual({ kind: m.id, settings: m.usual });
      expect(m.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    // Une copie à chaque fois : régler un objet ne change pas les réglages de départ.
    usualMatter('water').settings[0] = 1;
    expect(usualMatter('water').settings[0]).toBe(50);
    // Un tableau à trous n'est pas une matière.
    expect(checkMatter({ kind: 'water', settings: new Array(3) })).toBeNull();
    expect(matterLabel(usualMatter('hologram'))).toBe('Hologramme');
    expect(isMatterId('toString')).toBe(false);
  });
});

describe('fichier de scène v7 (14p) : se conduire tout seul', () => {
  const guard = cube(50, { group: 'Gardien' });
  const objects = [...COIN_OBJECTS, guard];
  const chased: PlaySetup = { ...COIN_PLAY, rules: [...COIN_PLAY.rules, { when: { kind: 'start' }, actions: [{ kind: 'chase', target: { kind: 'group', name: 'Gardien' }, goal: { kind: 'hero' }, speed: 1500, turn: true }] }] };

  it('poursuivre passe en version 7 et se relit à l’identique, avec un style et une matière', () => {
    const look = { style: 'anime' as const, intensity: 80 };
    const lava = objects.map((o) => (o.id === 50 ? { ...o, matter: usualMatter('lava') } : o));
    const text = writeSceneFile(lava, chased, look);
    expect(JSON.parse(text).version).toBe(7);
    expect(readScene(text)).toEqual({ objects: lava, play: chased, look, version: 7 });
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, hero: { ...COIN_PLAY.hero!, turn: true } })).toBe(7);
  });

  it('sans ces actions, une scène garde sa version ; elles sont refusées dans une version plus ancienne', () => {
    expect(sceneFileVersion(COIN_OBJECTS, COIN_PLAY)).toBe(2);
    const old = { ...JSON.parse(writeSceneFile(objects, chased)), version: 6 };
    expect(() => readScene(JSON.stringify(old))).toThrow(/actions de la version 7 dans un fichier de version 6/);
  });
});

describe('fichier de scène v8 (14p-2) : apparitions et hasard', () => {
  it('faire apparaître, « seulement si », un temps au hasard ou un tirage fixe passent en version 8 et se relisent à l’identique', () => {
    const text = writeSceneFile(APPEAR_OBJECTS, APPEAR_PLAY);
    expect(JSON.parse(text).version).toBe(8);
    expect(readScene(text)).toEqual({ objects: APPEAR_OBJECTS, play: APPEAR_PLAY, version: 8 });
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, seed: 0 })).toBe(8);
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, view: 'scene' })).toBe(8);
    const every = (when: object, more: object = {}) => sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, rules: [{ when, actions: [{ kind: 'restart' }], ...more }] } as PlaySetup);
    expect(every({ kind: 'every', ms: 500, to: 900 })).toBe(8);
    expect(every({ kind: 'button' }, { if: [{ kind: 'chance', of: 2 }] })).toBe(8);
    expect(every({ kind: 'every', ms: 500 })).toBe(2);
  });

  it('elles sont refusées dans une version plus ancienne', () => {
    const old = { ...JSON.parse(writeSceneFile(APPEAR_OBJECTS, APPEAR_PLAY)), version: 7 };
    expect(() => readScene(JSON.stringify(old))).toThrow(/actions de la version 8 dans un fichier de version 7/);
  });
});

describe('fichier de scène v9 (14p-3) : de côté, de dessus, tomber sur, reprendre d’ici', () => {
  it('chacune de ces nouveautés passe en version 9 et se relit à l’identique', () => {
    const text = writeSceneFile(SIDE_OBJECTS, SIDE_PLAY);
    expect(JSON.parse(text).version).toBe(9);
    expect(readScene(text)).toEqual({ objects: SIDE_OBJECTS, play: SIDE_PLAY, version: 9 });
    const { angle: _angle, around: _around, ...slant } = SIDE_PLAY;
    expect(sceneFileVersion(SIDE_OBJECTS, slant)).toBe(9);
    const plain = { ...slant, rules: slant.rules.filter((r) => r.when.kind !== 'land' && r.actions.every((a) => a.kind !== 'resume')) };
    expect(sceneFileVersion(SIDE_OBJECTS, plain)).toBe(8);
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, angle: 'top' })).toBe(9);
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, around: 8000 })).toBe(9);
    // Choisir la vue suffit à en faire un jeu : le choix ne se perd pas avant la première règle.
    const viewed = { counters: [], rules: [], angle: 'side' } as const;
    expect(readScene(writeSceneFile(COIN_OBJECTS, viewed as unknown as PlaySetup)).play).toEqual(viewed);
  });

  it('elles sont refusées dans une version plus ancienne', () => {
    const old = { ...JSON.parse(writeSceneFile(SIDE_OBJECTS, SIDE_PLAY)), version: 8 };
    expect(() => readScene(JSON.stringify(old))).toThrow(/version 9 dans un fichier de version 8/);
  });
});

describe('fichier de scène v10 (14p-4) : les personnages bougent, faire un geste', () => {
  it('chacune de ces nouveautés passe en version 10 et se relit à l’identique', () => {
    const text = writeSceneFile(LIVELY_OBJECTS, LIVELY_PLAY);
    expect(JSON.parse(text).version).toBe(10);
    expect(readScene(text)).toEqual({ objects: LIVELY_OBJECTS, play: LIVELY_PLAY, version: 10 });
    const { lively: _lively, ...gliding } = LIVELY_PLAY;
    expect(sceneFileVersion(LIVELY_OBJECTS, gliding)).toBe(10);
    const rules = gliding.rules.map((r) => ({ ...r, actions: r.actions.filter((a) => a.kind !== 'gesture') }));
    expect(sceneFileVersion(LIVELY_OBJECTS, { ...gliding, rules })).toBe(8);
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, lively: true })).toBe(10);
  });

  it('elles sont refusées dans une version plus ancienne', () => {
    const old = { ...JSON.parse(writeSceneFile(LIVELY_OBJECTS, LIVELY_PLAY)), version: 9 };
    expect(() => readScene(JSON.stringify(old))).toThrow(/version 10 dans un fichier de version 9/);
  });

  it('l’interrupteur seul n’en fait pas un jeu', () => {
    const text = writeSceneFile(COIN_OBJECTS, { counters: [], rules: [], lively: true });
    expect(text).toBe(writeSceneFile(COIN_OBJECTS));
  });
});

describe('fichier de scène v13 (14q-4) : marcher juste, la pente et l’escalier', () => {
  it('chacune de ces nouveautés passe en version 13 et se relit à l’identique', () => {
    const text = writeSceneFile(GAIT_OBJECTS, GAIT_PLAY);
    expect(JSON.parse(text).version).toBe(13);
    expect(readScene(text)).toEqual({ objects: GAIT_OBJECTS, play: GAIT_PLAY, version: 13 });
    const { gait: _gait, ...before } = GAIT_PLAY;
    expect(sceneFileVersion(GAIT_OBJECTS, before)).toBe(13);
    const flat = GAIT_OBJECTS.filter((o) => o.kind !== 'ramp' && o.kind !== 'stairs');
    expect(sceneFileVersion(flat, GAIT_PLAY)).toBe(13);
    expect(sceneFileVersion(flat, before)).toBe(11);
    expect(sceneFileVersion(COIN_OBJECTS, { ...COIN_PLAY, gait: 'quick' })).toBe(13);
  });

  it('elles sont refusées dans une version plus ancienne', () => {
    const file = JSON.parse(writeSceneFile(GAIT_OBJECTS, GAIT_PLAY));
    expect(() => readScene(JSON.stringify({ ...file, version: 12 }))).toThrow(EditorError);
    expect(() => readScene(JSON.stringify({ ...file, version: 12, objects: file.objects.filter((o: { kind: string }) => o.kind !== 'ramp' && o.kind !== 'stairs') }))).toThrow(/version 13 dans un fichier de version 12/);
  });

  it('le choix seul n’en fait pas un jeu', () => {
    expect(writeSceneFile(COIN_OBJECTS, { counters: [], rules: [], lively: true, gait: 'smooth' })).toBe(writeSceneFile(COIN_OBJECTS));
  });
});

describe('fichier de scène v11 (14q) : les personnages à squelette', () => {
  it('ce qui les fait bouger passe en version 11 et se relit à l’identique', () => {
    const text = writeSceneFile(HUMAN_OBJECTS, HUMAN_PLAY);
    expect(JSON.parse(text).version).toBe(11);
    expect(readScene(text)).toEqual({ objects: HUMAN_OBJECTS, play: HUMAN_PLAY, version: 11 });
    // Même sans règle : le choix ne se perd pas.
    expect(sceneFileVersion(HUMAN_OBJECTS)).toBe(11);
    // Immobiles, c'est la version d'avant : une application plus ancienne les lit.
    const still = HUMAN_OBJECTS.map(({ motion: _motion, ...o }) => o);
    expect(sceneFileVersion(still, HUMAN_PLAY)).toBe(10);
    expect(sceneFileVersion(LIVELY_OBJECTS, LIVELY_PLAY)).toBe(10);
  });

  it('un choix illisible, ou dans une version plus ancienne, est refusé', () => {
    const file = JSON.parse(writeSceneFile(HUMAN_OBJECTS, HUMAN_PLAY));
    expect(() => readScene(JSON.stringify({ ...file, version: 10 }))).toThrow(/objet n°1 invalide/);
    const model = HUMAN_OBJECTS[0]!;
    for (const motion of ['', 'danse', 'clip:', 'clip:a\nb', `clip:${'x'.repeat(101)}`, 3, null, { clip: 'Danse' }]) expect(checkObject({ ...model, motion })).toBeNull();
    for (const motion of ['auto', 'forge', 'clip:Armature|Walk', `clip:${'é'.repeat(100)}`]) expect(checkObject({ ...model, motion })).toEqual({ ...model, motion });
    // Un cube n'a pas de squelette.
    expect(checkObject(cube(1, { motion: 'auto' }))).toBeNull();
    expect([motionClip('clip:Danse'), motionClip('auto'), motionClip(undefined)]).toEqual(['Danse', undefined, undefined]);
  });
});

describe('fichier de scène v12 (14q-2) : les visages', () => {
  it('ce qu’ils expriment et disent passe en version 12 et se relit à l’identique', () => {
    const text = writeSceneFile(FACE_OBJECTS, FACE_PLAY);
    expect(JSON.parse(text).version).toBe(12);
    expect(readScene(text)).toEqual({ objects: FACE_OBJECTS, play: FACE_PLAY, version: 12 });
    // Une seule chose suffit : une expression au départ, un visage qui vit, ou une règle.
    const plain = FACE_OBJECTS.map(({ mood: _mood, alive: _alive, ...o }) => o);
    const one = (extra: Partial<EditorObject>) => plain.map((o, i) => (i === 0 ? { ...o, ...extra } : o));
    expect([sceneFileVersion(plain, HUMAN_PLAY), sceneFileVersion(one({ mood: 'joy' })), sceneFileVersion(one({ alive: true })), sceneFileVersion(plain, FACE_PLAY)]).toEqual([11, 12, 12, 12]);
    // Un personnage d'un jeu déjà fait garde sa version : une application plus ancienne le lit.
    expect(sceneFileVersion(HUMAN_OBJECTS, HUMAN_PLAY)).toBe(11);
  });

  it('un visage illisible, sans squelette, ou dans une version plus ancienne, est refusé', () => {
    const file = JSON.parse(writeSceneFile(FACE_OBJECTS, FACE_PLAY));
    expect(() => readScene(JSON.stringify({ ...file, version: 11 }))).toThrow(/objet n°1 invalide/);
    const plain = file.objects.map(({ mood: _mood, alive: _alive, ...o }: EditorObject) => o);
    expect(() => readScene(JSON.stringify({ ...file, version: 11, objects: plain }))).toThrow(/visages de la version 12/);
    const { motion: _motion, alive: _alive, ...still } = FACE_OBJECTS[0]!;
    const model: EditorObject = { ...still, motion: 'auto' };
    for (const mood of ['', 'calm', 'content', 3, null]) expect(checkObject({ ...model, mood }), String(mood)).toBeNull();
    for (const { id } of PLAY_MOODS) expect(checkObject({ ...model, mood: id })).toEqual({ ...model, mood: id });
    for (const alive of ['oui', 1, null]) expect(checkObject({ ...model, alive }), String(alive)).toBeNull();
    expect(checkObject({ ...model, alive: false })).toEqual(model);
    // Immobile, ou un cube : il n'a pas de visage.
    for (const o of [still, cube(1)]) for (const extra of [{ mood: 'joy' }, { alive: true }]) expect(checkObject({ ...o, ...extra })).toBeNull();
  });
});

describe('fichier de scène', () => {
  it('s’écrit et se relit à l’identique, rangé par numéro', () => {
    const objects = [cube(4, { name: 'Table', position: [1200, 0, -300] }), cube(1), { ...cube(2), kind: 'asset' as const, asset: '00ff-12', color: '#FFFFFF' }];
    const text = writeSceneFile(objects);
    const back = readSceneFile(text);
    expect(back.map((o) => o.id)).toEqual([1, 2, 4]);
    expect(back[1]).toMatchObject({ kind: 'asset', asset: '00ff-12', color: '#ffffff' });
    expect(writeSceneFile(back)).toBe(writeSceneFile([...back].reverse()));
    expect(JSON.parse(text)).toMatchObject({ format: 'forge-scene', version: 1 });
  });

  it('refuse tout fichier abîmé, sans rien prendre', () => {
    const wrap = (objects: unknown) => JSON.stringify({ format: 'forge-scene', version: 1, objects });
    const refused = (text: string) => {
      try {
        readSceneFile(text);
        return 'accepté';
      } catch (e) {
        expect(e).toBeInstanceOf(EditorError);
        return (e as EditorError).code;
      }
    };
    expect(refused('{')).toBe('bad-file');
    expect(refused(JSON.stringify({ format: 'autre', version: 1, objects: [] }))).toBe('bad-file');
    expect(refused(JSON.stringify({ format: 'forge-scene', version: 15, objects: [] }))).toBe('bad-file');
    expect(refused(wrap([cube(1), cube(1)]))).toBe('duplicate-id');
    expect(refused(wrap(Array.from({ length: EDITOR_LIMITS.maxObjects + 1 }, (_, i) => cube(i))))).toBe('too-many-objects');
    for (const bad of [
      { ...cube(1), position: [0, 0.5, 0] },
      { ...cube(1), position: [EDITOR_LIMITS.maxPositionMm + 1, 0, 0] },
      { ...cube(1), size: [9, 1000, 1000] },
      { ...cube(1), yaw: 360 },
      { ...cube(1), name: '' },
      { ...cube(1), name: 'a\nb' },
      { ...cube(1), name: 'é'.repeat(61) },
      { ...cube(1), color: 'red' },
      { ...cube(1), kind: 'teapot' },
      { ...cube(1), kind: 'asset' },
      { ...cube(1), kind: 'asset', asset: '../secret' },
      { ...cube(1), asset: 'abc' },
      { ...cube(-1) },
      'texte',
    ]) {
      expect(refused(wrap([bad])), JSON.stringify(bad)).toBe('bad-file');
    }
    expect(refused(' '.repeat(3 * 1024 * 1024))).toBe('bad-file');
    expect(checkObject({ ...cube(1), name: 'é'.repeat(60) })).not.toBeNull();
  });

  it('est gardé sur l’appareil, et une scène abîmée est ignorée', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    expect(loadLocalScene(storage)).toEqual([]);
    expect(saveLocalScene([cube(3)], storage)).toBe(true);
    expect(loadLocalScene(storage)).toEqual([cube(3)]);
    store.set(SCENE_STORAGE_KEY, '{abîmé');
    expect(loadLocalScene(storage)).toEqual([]);
    expect(saveLocalScene([], storage)).toBe(true);
    expect(store.has(SCENE_STORAGE_KEY)).toBe(false);
    const full = { ...storage, setItem: () => { throw new Error('plein'); } };
    expect(saveLocalScene([cube(1)], full)).toBe(false);
  });

  it('garde une scène par projet, et sait quels modèles toutes les scènes utilisent (14g)', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    };
    const model = (id: number, asset: string) => cube(id, { kind: 'asset', asset });
    expect(projectSceneKey('prj_a')).toBe(`${SCENE_STORAGE_KEY}:prj_a`);
    expect(saveLocalScene([cube(1), model(2, 'aa-1')], storage)).toBe(true);
    expect(saveLocalScene([model(1, 'bb-2')], storage, projectSceneKey('prj_a'))).toBe(true);
    expect(saveLocalScene([model(1, 'cc-3'), model(2, 'aa-1')], storage, projectSceneKey('prj_b'))).toBe(true);
    // Chaque scène reste à sa place.
    expect(loadLocalScene(storage, projectSceneKey('prj_a'))).toEqual([model(1, 'bb-2')]);
    expect(loadLocalScene(storage)).toHaveLength(2);
    // Une autre donnée de l'appareil n'ajoute rien.
    store.set('forge.engine.scene.v1x', JSON.stringify({ objects: [model(1, 'zz-9')] }));
    expect([...sceneModelKeys(storage)].sort()).toEqual(['aa-1', 'bb-2', 'cc-3']);
    expect(sceneModelKeys(undefined).size).toBe(0);
    // Une scène abîmée : on ne sait plus ce qu'elle utilise, la liste n'est pas donnée.
    store.set(projectSceneKey('prj_c'), '{abîmé');
    expect(() => sceneModelKeys(storage)).toThrow(EditorError);
  });

  it('traduit les erreurs du moteur en français', () => {
    expect(toEditorError(new Error('invalid-size: …')).message).toContain('1 cm à 100 m');
    expect(toEditorError(new Error('quelque-chose: détail')).message).toBe('détail');
    expect(toEditorError('bizarre').code).toBe('failed');
  });
});

/** Un faux moteur qui note les ordres ; un objet (n°3) occupe la moitié gauche de l'écran. */
function fakeTarget() {
  const log: string[] = [];
  let selection: number | null = null;
  const fmt = (p: NdcPoint) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  const target: GestureTarget = {
    pick: (p) => (p.x < 0 ? 3 : null),
    select: (id) => {
      selection = id;
      log.push(`select ${id}`);
    },
    selection: () => selection,
    begin: (id, tool, p) => {
      selection = id;
      log.push(`begin ${id} ${tool} ${fmt(p)}`);
      return true;
    },
    drag: (p) => void log.push(`drag ${fmt(p)}`),
    resizeBy: (f) => void log.push(`resize ${f.toFixed(2)}`),
    end: () => void log.push('end'),
    cancel: () => void log.push('cancel'),
    orbit: (dx, dy) => void log.push(`orbit ${dx},${dy}`),
    zoom: (f) => void log.push(`zoom ${f.toFixed(2)}`),
  };
  let tool: EditorTool = 'move';
  const gestures = new EditorGestures(target, () => ({ width: 200, height: 100 }), () => tool);
  return { gestures, log, setTool: (t: EditorTool) => (tool = t) };
}

describe('traducteur de gestes', () => {
  it('convertit les pixels en coordonnées normalisées (Y vers le haut)', () => {
    const { gestures } = fakeTarget();
    expect(gestures.ndc({ x: 0, y: 0 })).toEqual({ x: -1, y: 1 });
    expect(gestures.ndc({ x: 200, y: 100 })).toEqual({ x: 1, y: -1 });
    expect(gestures.ndc({ x: 100, y: 50 })).toEqual({ x: 0, y: 0 });
  });

  it('un toucher choisit l’objet, un toucher sur le vide ne choisit plus rien', () => {
    const { gestures, log } = fakeTarget();
    gestures.down({ id: 1, x: 40, y: 50 });
    gestures.move({ id: 1, x: 40 + TAP_SLOP_PX - 1, y: 50 }); // tremblement du doigt
    gestures.up({ id: 1, x: 40, y: 50 });
    gestures.down({ id: 1, x: 150, y: 50 });
    gestures.up({ id: 1, x: 150, y: 50 });
    expect(log).toEqual(['select 3', 'select null']);
    expect(gestures.phase).toBe('idle');
  });

  it('glisser un objet le modifie avec l’outil choisi, en une seule étape', () => {
    const { gestures, log, setTool } = fakeTarget();
    setTool('turn');
    gestures.down({ id: 1, x: 50, y: 50 });
    gestures.move({ id: 1, x: 70, y: 50 });
    gestures.move({ id: 1, x: 90, y: 40 });
    gestures.up({ id: 1, x: 90, y: 40 });
    expect(log).toEqual(['begin 3 turn -0.50,0.00', 'drag -0.30,0.00', 'drag -0.10,0.20', 'end']);
  });

  it('glisser sur le vide tourne la caméra ; le bouton droit aussi, même sur un objet', () => {
    const { gestures, log } = fakeTarget();
    gestures.down({ id: 1, x: 150, y: 50 });
    gestures.move({ id: 1, x: 170, y: 50 });
    gestures.move({ id: 1, x: 175, y: 45 });
    gestures.up({ id: 1, x: 175, y: 45 });
    gestures.down({ id: 2, x: 50, y: 50, button: 2 });
    gestures.move({ id: 2, x: 30, y: 50, button: 2 });
    gestures.up({ id: 2, x: 30, y: 50, button: 2 });
    expect(log).toEqual(['orbit 20,0', 'orbit 5,-5', 'orbit -20,0']);
  });

  it('pincer sur un objet change sa taille ; sur le vide, zoome', () => {
    const { gestures, log } = fakeTarget();
    gestures.down({ id: 1, x: 40, y: 50 });
    gestures.down({ id: 2, x: 60, y: 50 });
    gestures.move({ id: 2, x: 80, y: 50 }); // écart 20 → 40 : ×2
    gestures.up({ id: 2, x: 80, y: 50 });
    gestures.move({ id: 1, x: 10, y: 10 }); // le doigt qui reste ne fait rien
    gestures.up({ id: 1, x: 10, y: 10 });
    expect(log).toEqual(['begin 3 resize -0.60,0.00', 'resize 2.00', 'end']);
    log.length = 0;
    gestures.down({ id: 1, x: 120, y: 50 });
    gestures.down({ id: 2, x: 160, y: 50 });
    gestures.move({ id: 2, x: 200, y: 50 }); // écart 40 → 80 : on se rapproche (×0,5)
    gestures.up({ id: 1, x: 120, y: 50 });
    gestures.up({ id: 2, x: 200, y: 50 });
    expect(log).toEqual(['zoom 0.50']);
    expect(gestures.phase).toBe('idle');
  });

  it('un deuxième doigt pendant un déplacement l’annule et passe au pincement', () => {
    const { gestures, log } = fakeTarget();
    gestures.down({ id: 1, x: 40, y: 50 });
    gestures.move({ id: 1, x: 60, y: 50 });
    gestures.down({ id: 2, x: 80, y: 50 });
    gestures.move({ id: 2, x: 100, y: 50 });
    gestures.up({ id: 2, x: 100, y: 50 });
    gestures.up({ id: 1, x: 60, y: 50 });
    expect(log).toEqual(['begin 3 move -0.60,0.00', 'drag -0.40,0.00', 'cancel', 'begin 3 resize -0.20,0.00', 'resize 2.00', 'end']);
  });

  it('un geste interrompu par le système est annulé', () => {
    const { gestures, log } = fakeTarget();
    gestures.down({ id: 1, x: 40, y: 50 });
    gestures.move({ id: 1, x: 60, y: 50 });
    gestures.cancel({ id: 1, x: 60, y: 50 });
    expect(log.at(-1)).toBe('cancel');
    expect(gestures.phase).toBe('idle');
    // Des valeurs invalides sont ignorées.
    gestures.down({ id: 1, x: Number.NaN, y: 0 });
    gestures.move({ id: 9, x: 1, y: 1 });
    gestures.up({ id: 9, x: 1, y: 1 });
    expect(gestures.phase).toBe('idle');
  });

  it('la molette zoome ; avec Maj, elle change la taille de l’objet choisi, un cran à la fois', () => {
    const { gestures, log } = fakeTarget();
    expect(gestures.wheel(100, true)).toBe(true); // rien de choisi : zoom
    gestures.down({ id: 1, x: 40, y: 50 });
    gestures.up({ id: 1, x: 40, y: 50 });
    log.length = 0;
    gestures.wheel(-100, true);
    gestures.wheel(100, true);
    expect(log).toEqual(['begin 3 resize 0.00,0.00', 'resize 1.10', 'end', 'begin 3 resize 0.00,0.00', 'resize 0.91', 'end']);
    expect(gestures.wheel(0, false)).toBe(false);
  });
});
