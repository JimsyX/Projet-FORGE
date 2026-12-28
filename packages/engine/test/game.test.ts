import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { APPEAR_OBJECTS, APPEAR_PLAY } from './appear.ts';
import { FACE_OBJECTS, FACE_PLAY } from './faces.ts';
import { HUMAN_OBJECTS, HUMAN_PLAY } from './human.ts';
import { GAIT_OBJECTS, GAIT_PLAY } from './gait.ts';
import { LIVELY_OBJECTS, LIVELY_PLAY } from './lively.ts';
import { SIDE_OBJECTS, SIDE_PLAY } from './side.ts';
import { COIN_OBJECTS, COIN_PLAY, SOUND_PLAY } from './coins.ts';
import { PHYSICS_OBJECTS, PHYSICS_PLAY } from './physics.ts';
import { GAME_LIMITS, gameFileName, gameVersion, GameFileError, missingAssets, missingSounds, readGame, sha256Hex, writeGame, type EditorObject, type Game, type PlaySetup } from '../src/index.ts';
import { crc32, isSafePath, readZip, writeZip, ZipError } from '../src/zip.ts';

const LIMITS = { maxEntries: 10, maxTotalBytes: 1024 * 1024, maxPathChars: 100 };
const enc = new TextEncoder();
const dec = new TextDecoder();

describe('empreinte SHA-256', () => {
  it('donne la même empreinte que Node, quelle que soit la longueur', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 70_000]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 0xff);
      expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
    expect(sha256Hex(enc.encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('boîte ZIP sans compression', () => {
  const entries = [
    { path: 'game.json', bytes: enc.encode('{"a":1}') },
    { path: 'assets/k1/Chaise d’enfant.glb', bytes: new Uint8Array([1, 2, 3]) },
    { path: 'vide.txt', bytes: new Uint8Array() },
  ];

  it('s’écrit et se relit à l’identique, octet pour octet à chaque fois', () => {
    const zip = writeZip(entries, LIMITS);
    expect(writeZip(entries, LIMITS)).toEqual(zip);
    const back = readZip(zip, LIMITS);
    expect(back.map((e) => e.path)).toEqual(entries.map((e) => e.path));
    expect(dec.decode(back[0]!.bytes)).toBe('{"a":1}');
    expect([...back[1]!.bytes]).toEqual([1, 2, 3]);
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
  });

  it('refuse les chemins dangereux', () => {
    for (const bad of ['../x', '/x', 'a//b', 'a/./b', 'a\\b', 'c:x', 'a/ b', 'a\u0000b', '']) expect(isSafePath(bad, 100)).toBe(false);
    expect(isSafePath('assets/k/Maison en briques.glb', 100)).toBe(true);
    expect(() => writeZip([{ path: '../evil', bytes: new Uint8Array() }], LIMITS)).toThrow(ZipError);
    expect(() => writeZip([entries[0]!, entries[0]!], LIMITS)).toThrow(/double/);
  });

  it('refuse une boîte abîmée, compressée, trop lourde ou trop remplie', () => {
    const zip = writeZip(entries, LIMITS);
    // Un octet du contenu change : le CRC ne correspond plus.
    const flipped = zip.slice();
    flipped[30 + 'game.json'.length] = flipped[30 + 'game.json'.length]! ^ 0xff;
    expect(() => readZip(flipped, LIMITS)).toThrow(/CRC/);
    // Méthode 8 (« deflate ») annoncée dans le sommaire.
    const packed = zip.slice();
    const view = new DataView(packed.buffer);
    const cd = view.getUint32(packed.length - 22 + 16, true);
    view.setUint16(cd + 10, 8, true);
    expect(() => readZip(packed, LIMITS)).toThrow(/compress/);
    expect(() => readZip(zip.subarray(0, zip.length - 5), LIMITS)).toThrow(ZipError);
    expect(() => readZip(new Uint8Array(30), LIMITS)).toThrow(/ZIP/);
    expect(() => readZip(zip, { ...LIMITS, maxEntries: 2 })).toThrow(/trop de fichiers/);
    expect(() => readZip(zip, { ...LIMITS, maxTotalBytes: 100 })).toThrow(/trop lourd/);
  });

  it('résiste à des octets au hasard (jamais d’autre erreur que ZipError)', () => {
    const zip = writeZip(entries, LIMITS);
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 300; i++) {
      const copy = zip.slice();
      for (let k = 0; k < 3; k++) copy[Math.floor(rnd() * copy.length)] = Math.floor(rnd() * 256);
      try {
        readZip(copy, LIMITS);
      } catch (e) {
        expect(e).toBeInstanceOf(ZipError);
      }
    }
  });
});

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const object = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Objet ${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#e07a5f', ...extra });
const GAME: Game = {
  name: 'BoréalFX',
  version: '0.1.0',
  madeWith: 'Forge 0.22.0',
  entry: 'main',
  scenes: [{ id: 'main', name: 'Scène principale', objects: [object(1), object(2, { kind: 'asset', asset: '00ab-12', name: 'Chaise' })] }],
  assets: [
    { key: '00ab-12', kind: 'model', files: [{ name: 'Chaise d’enfant.glb', bytes: new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0]) }], plan: { format: 'forge-plan', family: 'chaise' } },
    { key: 'ff-1', kind: 'model', files: [{ name: 'arbre.gltf', bytes: enc.encode('{}') }, { name: 'arbre.bin', bytes: new Uint8Array(16) }, { name: 'écorce.png', bytes: PNG_BYTES }] },
  ],
  cover: PNG_BYTES,
};

describe('jeu .forgejeu (format v2)', () => {
  it('s’écrit et se relit à l’identique ; le même jeu donne le même fichier', () => {
    const bytes = writeGame(GAME);
    expect(writeGame(GAME)).toEqual(bytes);
    const back = readGame(bytes);
    expect(back).toEqual({ ...GAME, assets: [...GAME.assets].sort((a, b) => a.key.localeCompare(b.key)) });
    const manifest = JSON.parse(dec.decode(readZip(bytes, { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 })[0]!.bytes));
    expect(manifest).toMatchObject({ format: 'forge-game', version: 2, name: 'BoréalFX', gameVersion: '0.1.0', entry: 'main' });
    expect(gameFileName('Boréal/FX : 1')).toBe('Boréal FX 1.forgejeu');
  });

  it('refuse d’enregistrer un jeu dont un modèle manque, en le disant', () => {
    const incomplete = { ...GAME, assets: GAME.assets.filter((a) => a.key !== '00ab-12') };
    expect(missingAssets(incomplete.scenes, incomplete.assets)).toEqual(['00ab-12']);
    expect(() => writeGame(incomplete)).toThrow(expect.objectContaining({ code: 'incomplete' }));
    expect(() => writeGame({ ...GAME, entry: 'autre' })).toThrow(/scène de départ/);
    expect(() => writeGame({ ...GAME, version: 'v1' })).toThrow(/version/);
    expect(() => writeGame({ ...GAME, assets: [{ ...GAME.assets[1]!, kind: 'sound' }, GAME.assets[0]!] })).toThrow(/sorte/);
  });

  it('refuse un fichier modifié, incomplet ou qui cache quelque chose', () => {
    const bytes = writeGame(GAME);
    const entries = readZip(bytes, { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 });
    const rezip = (list: typeof entries) => writeZip(list, { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 });
    const swap = (path: string, content: Uint8Array) => rezip(entries.map((e) => (e.path === path ? { path, bytes: content } : e)));
    const editManifest = (change: (m: Record<string, unknown>) => void) => {
      const m = JSON.parse(dec.decode(entries[0]!.bytes)) as Record<string, unknown>;
      change(m);
      return swap('game.json', enc.encode(JSON.stringify(m)));
    };

    // Un modèle remplacé (même taille) : l'empreinte ne correspond plus.
    expect(() => readGame(swap('assets/00ab-12/Chaise d’enfant.glb', new Uint8Array(8)))).toThrow(/empreinte/);
    // Un fichier en plus, non annoncé.
    expect(() => readGame(rezip([...entries, { path: 'script.js', bytes: enc.encode('alert(1)') }]))).toThrow(/inattendu/);
    // Un fichier annoncé mais absent.
    expect(() => readGame(rezip(entries.filter((e) => e.path !== 'cover.png')))).toThrow(/introuvable/);
    // Un champ inconnu dans la fiche, une autre version, un autre format.
    expect(() => readGame(editManifest((m) => (m.run = 'code')))).toThrow(/champ inconnu/);
    expect(() => readGame(editManifest((m) => (m.version = 17)))).toThrow(/format 17/);
    expect(() => readGame(editManifest((m) => (m.format = 'autre')))).toThrow(/format inconnu/);
    // Un objet de la scène désigne un modèle qui n'est pas dans le jeu.
    const scene = JSON.parse(dec.decode(entries.find((e) => e.path === 'scenes/main.forge-scene.json')!.bytes));
    scene.objects[1].asset = '99-9';
    expect(() => readGame(swap('scenes/main.forge-scene.json', enc.encode(JSON.stringify(scene))))).toThrow(expect.objectContaining({ code: 'incomplete' }));
    // Un chemin qui sort de son dossier.
    expect(() => readGame(editManifest((m) => ((m.assets as { files: { path: string }[] }[])[0]!.files[0]!.path = 'cover.png')))).toThrow(GameFileError);
    // Autre chose qu'une boîte.
    expect(() => readGame(enc.encode('{"format":"forge-game"}'))).toThrow(/pas un jeu de Forge/);
  });

  it('résiste à des octets au hasard (jamais d’autre erreur que GameFileError)', () => {
    const bytes = writeGame(GAME);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 200; i++) {
      const copy = bytes.slice();
      for (let k = 0; k < 2; k++) copy[Math.floor(rnd() * copy.length)] = Math.floor(rnd() * 256);
      try {
        readGame(copy);
      } catch (e) {
        expect(e).toBeInstanceOf(GameFileError);
      }
    }
  });
});

describe('jeu .forgejeu v3 (14i) : les règles voyagent avec le jeu', () => {
  const COINS: Game = { name: 'Pièces', version: '1.0.0', entry: 'main', scenes: [{ id: 'main', name: 'Le parc', objects: COIN_OBJECTS, play: COIN_PLAY }], assets: [] };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 })[0]!.bytes));

  it('un jeu avec des règles s’écrit en version 3 et se relit à l’identique', () => {
    const bytes = writeGame(COINS);
    expect(manifestOf(bytes).version).toBe(3);
    expect(readGame(bytes)).toEqual(COINS);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
  });

  it('un jeu sans règle reste en version 2 (lisible par un Boreal plus ancien)', () => {
    expect(manifestOf(writeGame(GAME)).version).toBe(2);
    expect(manifestOf(writeGame({ ...COINS, scenes: [{ ...COINS.scenes[0]!, objects: [object(1)], play: { counters: [], rules: [] } }] })).version).toBe(2);
  });

  it('refuse des règles fausses à l’écriture, et une scène v2 dans un jeu v2', () => {
    expect(() => writeGame({ ...COINS, scenes: [{ ...COINS.scenes[0]!, objects: [object(1)] }] })).toThrow(/les règles de la scène « Le parc »/);
    const entries = readZip(writeGame(COINS), { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 });
    const m = JSON.parse(dec.decode(entries[0]!.bytes));
    m.version = 2;
    const swapped = writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1)], { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 });
    expect(() => readGame(swapped)).toThrow(/trop récente/);
  });
});

describe('jeu .forgejeu v4 (14j) : la physique voyage avec le jeu', () => {
  const PHYSICS: Game = { name: 'Physique', version: '1.0.0', entry: 'main', scenes: [{ id: 'main', name: 'La cour', objects: PHYSICS_OBJECTS, play: PHYSICS_PLAY }], assets: [] };
  const COINS: Game = { name: 'Pièces', version: '1.0.0', entry: 'main', scenes: [{ id: 'main', name: 'Le parc', objects: COIN_OBJECTS, play: COIN_PLAY }], assets: [] };
  const zipLimits = { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));

  it('un jeu avec de la physique s’écrit en version 4 et se relit à l’identique', () => {
    const bytes = writeGame(PHYSICS);
    expect(manifestOf(bytes).version).toBe(4);
    expect(readGame(bytes)).toEqual(PHYSICS);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
    expect(gameVersion(COINS.scenes)).toBe(3);
    expect(gameVersion([{ objects: [object(1)] }])).toBe(2);
  });

  it('les versions 2 et 3 sont toujours lues ; une scène avec de la physique dans un jeu v3 est refusée', () => {
    expect(readGame(writeGame(COINS))).toEqual(COINS);
    expect(readGame(writeGame(GAME))).toEqual(GAME);
    const entries = readZip(writeGame(PHYSICS), zipLimits);
    const m = JSON.parse(dec.decode(entries[0]!.bytes));
    m.version = 3;
    const swapped = writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1)], zipLimits);
    expect(() => readGame(swapped)).toThrow(/trop récente/);
  });

  it('refuse un saut sans gravité à l’écriture', () => {
    const { physics: _physics, ...noGravity } = PHYSICS_PLAY;
    expect(() => writeGame({ ...PHYSICS, scenes: [{ ...PHYSICS.scenes[0]!, play: noGravity }] })).toThrow(/« Sauter » et « tomber sur » demandent la gravité/);
  });
});

describe('jeu .forgejeu v5 (14k-2) : le style graphique voyage avec le jeu', () => {
  const zipLimits = { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 };
  const versionOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes)).version;
  const STYLED: Game = { ...GAME, scenes: GAME.scenes.map((s) => ({ ...s, look: { style: 'comics' as const, intensity: 70 } })) };

  it('un jeu avec un style s’écrit en version 5 et se relit à l’identique', () => {
    const bytes = writeGame(STYLED);
    expect(versionOf(bytes)).toBe(5);
    expect(readGame(bytes)).toEqual(STYLED);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
  });

  it('sans style, un jeu garde sa version ; un style dans un jeu v4, ou un style faux, est refusé', () => {
    expect(versionOf(writeGame(GAME))).toBe(2);
    const entries = readZip(writeGame(STYLED), zipLimits);
    const m = JSON.parse(dec.decode(entries[0]!.bytes));
    m.version = 4;
    expect(() => readGame(writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1)], zipLimits))).toThrow(/trop récente/);
    m.version = 17;
    expect(() => readGame(writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1)], zipLimits))).toThrow(/attendu de 2 à 16/);
    const wrong = { style: 'neon', intensity: 70 } as never;
    expect(() => writeGame({ ...STYLED, scenes: STYLED.scenes.map((s) => ({ ...s, look: wrong })) })).toThrow(/style de la scène/);
  });
});

describe('jeu .forgejeu v6 (14k-3) : les matières vivantes voyagent avec le jeu', () => {
  const zipLimits = { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 };
  const versionOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes)).version;
  const WET: Game = { ...GAME, scenes: GAME.scenes.map((s) => ({ ...s, objects: s.objects.map((o, n) => (n === 0 ? { ...o, matter: { kind: 'water' as const, settings: [20, 70, 0] as [number, number, number] } } : o)) })) };

  it('un jeu avec une matière s’écrit en version 6 et se relit à l’identique', () => {
    const bytes = writeGame(WET);
    expect(versionOf(bytes)).toBe(6);
    expect(readGame(bytes)).toEqual(WET);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
    expect(versionOf(writeGame(GAME))).toBe(2);
  });

  it('une matière dans un jeu v5 est refusée', () => {
    const entries = readZip(writeGame(WET), zipLimits);
    const m = JSON.parse(dec.decode(entries[0]!.bytes));
    m.version = 5;
    expect(() => readGame(writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1)], zipLimits))).toThrow(/trop récente/);
  });
});

describe('jeu .forgejeu v4 (14j) : les sons voyagent avec le jeu', () => {
  const sound = (key: string, name: string) => ({ key, kind: 'sound' as const, files: [{ name, bytes: enc.encode(`son ${key}`) }] });
  const SOUNDS: Game = {
    name: 'Pièces sonores',
    version: '1.0.0',
    entry: 'main',
    scenes: [{ id: 'main', name: 'Le parc', objects: COIN_OBJECTS, play: SOUND_PLAY }],
    assets: [sound('air-0a1b', 'Air du parc.ogg'), sound('ding', 'ding.wav'), sound('fanfare', 'fanfare.WAV')],
  };
  const zipLimits = { maxEntries: 50, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: 180 };

  it('un jeu qui joue des sons s’écrit en version 4, avec ses sons, et se relit à l’identique', () => {
    const bytes = writeGame(SOUNDS);
    const entries = readZip(bytes, zipLimits);
    expect(JSON.parse(dec.decode(entries[0]!.bytes)).version).toBe(4);
    expect(entries.map((e) => e.path)).toContain('assets/ding/ding.wav');
    expect(readGame(bytes)).toEqual(SOUNDS);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
  });

  it('refuse d’enregistrer ou de lire un jeu dont un son des règles manque', () => {
    const silent = { ...SOUNDS, assets: SOUNDS.assets.filter((a) => a.key !== 'ding') };
    expect(missingSounds(silent.scenes, silent.assets)).toEqual(['ding']);
    expect(missingSounds(SOUNDS.scenes, SOUNDS.assets)).toEqual([]);
    // Une image sous la bonne clé ne compte pas pour un son.
    expect(missingSounds(SOUNDS.scenes, [...silent.assets, { key: 'ding', kind: 'image' }])).toEqual(['ding']);
    expect(() => writeGame(silent)).toThrow(/un son des règles est introuvable/);
    expect(() => writeGame({ ...SOUNDS, assets: [] })).toThrow(/3 sons des règles sont introuvables/);
    // Un fichier où l'on a retiré un son : refusé, rien n'est pris.
    const entries = readZip(writeGame(SOUNDS), zipLimits);
    const m = JSON.parse(dec.decode(entries[0]!.bytes));
    m.assets = m.assets.filter((a: { key: string }) => a.key !== 'ding');
    const cut = writeZip([{ path: 'game.json', bytes: enc.encode(JSON.stringify(m)) }, ...entries.slice(1).filter((e) => !e.path.startsWith('assets/ding/'))], zipLimits);
    expect(() => readGame(cut)).toThrow(expect.objectContaining({ code: 'incomplete', message: expect.stringMatching(/1 son\(s\) des règles/) }));
  });
});

describe('jeux à plusieurs niveaux (14n-1, version 8)', () => {
  const COINS = { name: 'Le parc', objects: COIN_OBJECTS, play: COIN_PLAY };
  const VISIT = { name: 'Le musée', objects: [object(1)] };
  // L'ordre des niveaux n'est pas celui de leurs numéros.
  const LEVELS: Game = { name: 'Aventure', version: '1.0.0', entry: 'z-intro', scenes: [{ id: 'z-intro', ...VISIT }, { id: 'b', ...COINS }, { id: 'a', ...COINS, name: 'La cave' }], flow: { order: 'chain', carry: ['Score'] }, assets: [] };
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const withFlow = (flow: unknown) => writeZip(readZip(writeGame(LEVELS), zipLimits).flatMap((e) => (e.path !== 'flow.json' ? [e] : flow === undefined ? [] : [{ path: e.path, bytes: enc.encode(JSON.stringify(flow)) }])), zipLimits);
  const withVersion = (version: number, extra = {}) =>
    writeZip(readZip(writeGame(LEVELS), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...JSON.parse(dec.decode(e.bytes)), version, ...extra })) } : e)), zipLimits);

  it('garde l’ordre des niveaux et ce qui ouvre le suivant, et se réécrit à l’identique', () => {
    const bytes = writeGame(LEVELS);
    expect(manifestOf(bytes)).toMatchObject({ version: 8, entry: 'z-intro' });
    const game = readGame(bytes);
    expect(game).toEqual(LEVELS);
    expect(game.scenes.map((s) => s.id)).toEqual(['z-intro', 'b', 'a']);
    expect(writeGame(game)).toEqual(bytes);
  });

  it('un jeu d’un seul niveau ne change pas : les versions d’avant le lisent encore', () => {
    const one: Game = { ...LEVELS, entry: 'b', scenes: [LEVELS.scenes[1]!] };
    expect(manifestOf(writeGame(one)).version).toBe(3);
    expect(readZip(writeGame(one), zipLimits).map((e) => e.path)).not.toContain('flow.json');
    expect(readGame(writeGame(one))).not.toHaveProperty('flow');
  });

  it('sans déroulement, gagner ouvre le suivant', () => {
    const { flow: _flow, ...plain } = LEVELS;
    expect(readGame(writeGame(plain)).flow).toEqual({ order: 'win', carry: [] });
  });

  it('refuse un déroulement faux, absent, ou dans un jeu d’une version plus ancienne', () => {
    expect(() => writeGame({ ...LEVELS, flow: { order: 'hasard' as never, carry: [] } })).toThrow(/déroulement/);
    for (const flow of [undefined, { order: 'win' }, { order: 'win', carry: ['Score', 'Score'] }, { order: 'win', carry: [''] }, { order: 'win', carry: [], cache: 1 }]) {
      expect(() => readGame(withFlow(flow))).toThrow(/déroulement/);
    }
    expect(() => readGame(withVersion(7))).toThrow(/fichier inattendu : flow\.json/);
    // Un format à venir le dit clairement, même avec des champs encore inconnus.
    expect(() => readGame(withVersion(17, { nouveau: 1 }))).toThrow(/attendu de 2 à 16\) : il vient d’une version plus récente, mets l’application à jour/);
  });
});

describe('un jeu avec un record (14n-2, version 9)', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const PARC = { id: 'parc', name: 'Le parc', objects: COIN_OBJECTS, play: COIN_PLAY };
  const ONE: Game = { name: 'Record', version: '1.0.0', entry: 'parc', scenes: [PARC], record: { counter: COIN_PLAY.counters[0]!.name, best: 'high' }, assets: [] };
  /** Le même jeu, sa fiche changée. */
  const edited = (change: Record<string, unknown>) =>
    writeZip(readZip(writeGame(ONE), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(ONE)), ...change })) } : e)), zipLimits);

  it('se relit, avec un ou plusieurs niveaux ; sans record, le fichier ne change pas', () => {
    const bytes = writeGame(ONE);
    expect(manifestOf(bytes)).toMatchObject({ version: 9, record: ONE.record });
    expect(readGame(bytes)).toEqual(ONE);
    expect(writeGame(readGame(bytes))).toEqual(bytes);
    const several: Game = { ...ONE, scenes: [{ id: 'salle', name: 'La salle', objects: [object(1)] }, PARC], entry: 'salle', flow: { order: 'chain', carry: ['Score'] } };
    expect(readGame(writeGame(several))).toEqual(several);
    const { record: _record, ...plain } = ONE;
    expect(manifestOf(writeGame(plain))).toMatchObject({ version: 3 });
    expect(manifestOf(writeGame(plain))).not.toHaveProperty('record');
  });

  it('refuse un record sans compteur, abîmé, ou glissé dans une version qui n’en a pas', () => {
    expect(() => writeGame({ ...ONE, record: { counter: 'Temps', best: 'low' } })).toThrow(/le record parle d’un compteur qui n’existe pas/);
    expect(() => readGame(edited({ record: { counter: 'Temps', best: 'low' } }))).toThrow(/le record parle d’un compteur qui n’existe pas/);
    for (const record of [undefined, null, { counter: 'Score' }, { ...ONE.record, best: 'moyen' }, { ...ONE.record, plus: 1 }]) expect(() => readGame(edited({ record }))).toThrow(/record invalide/);
    expect(() => readGame(edited({ version: 7 }))).toThrow(/champ inconnu « record »/);
  });
});

describe('jeu .forgejeu v10 (14p) : des objets se conduisent tout seuls', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const CHASED: PlaySetup = {
    ...COIN_PLAY,
    hero: { ...COIN_PLAY.hero!, turn: true },
    rules: [...COIN_PLAY.rules, { when: { kind: 'start' }, actions: [{ kind: 'patrol', target: { kind: 'object', id: 50 }, by: [3000, 0, 0], speed: 1000, turn: true }] }],
  };
  const FOREST = { id: 'foret', name: 'La forêt', objects: [...COIN_OBJECTS, object(50)], play: CHASED };
  const ONE: Game = { name: 'Trésors', version: '1.0.0', entry: 'foret', scenes: [FOREST], assets: [] };
  const RECORD = { counter: COIN_PLAY.counters[0]!.name, best: 'high' as const };
  const SEVERAL: Game = { ...ONE, scenes: [FOREST, { id: 'parc', name: 'Le parc', objects: COIN_OBJECTS, play: COIN_PLAY }], flow: { order: 'win', carry: [] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, SEVERAL, { ...SEVERAL, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(10);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
  });

  it('un jeu sans ces actions garde sa version ; elles sont refusées dans un jeu plus ancien', () => {
    expect(gameVersion([SEVERAL.scenes[1]!])).toBe(3);
    expect(gameVersion([SEVERAL.scenes[1]!], RECORD)).toBe(9);
    expect(gameVersion([SEVERAL.scenes[1]!, SEVERAL.scenes[1]!])).toBe(8);
    const older = (game: Game, version: number) => writeZip(readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version })) } : e)), zipLimits);
    expect(() => readGame(older({ ...ONE, record: RECORD }, 9))).toThrow(/trop récente/);
    expect(() => readGame(older(SEVERAL, 8))).toThrow(/trop récente/);
    expect(() => readGame(older(ONE, 7))).toThrow(/trop récente/);
  });
});

describe('jeu .forgejeu v11 (14p-2) : apparitions et hasard', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const GARDEN = { id: 'verger', name: 'Le verger', objects: APPEAR_OBJECTS, play: APPEAR_PLAY };
  const ONE: Game = { name: 'Attrape', version: '1.0.0', entry: 'verger', scenes: [GARDEN], assets: [] };
  const RECORD = { counter: 'Attrapés', best: 'high' as const };
  const SEVERAL: Game = { ...ONE, scenes: [GARDEN, { ...GARDEN, id: 'parc', name: 'Le parc' }], flow: { order: 'win', carry: ['Attrapés'] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, SEVERAL, { ...SEVERAL, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(11);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
  });

  it('un jeu v10 qui en aurait est refusé', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, SEVERAL]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 10 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
  });
});

describe('jeu .forgejeu v12 (14p-3) : vues de côté et de dessus', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const LANE = { id: 'chemin', name: 'Le chemin', objects: SIDE_OBJECTS, play: SIDE_PLAY };
  const GARDEN = { id: 'verger', name: 'Le verger', objects: APPEAR_OBJECTS, play: APPEAR_PLAY };
  const ONE: Game = { name: 'Traversée', version: '1.0.0', entry: 'chemin', scenes: [LANE], assets: [] };
  const RECORD = { counter: 'Rebonds', best: 'high' as const };
  // Un niveau de côté, un autre de biais : chacun garde sa vue.
  const MIXED: Game = { ...ONE, scenes: [LANE, GARDEN], flow: { order: 'win', carry: [] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED, { ...MIXED, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(12);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
    // Les jeux d'avant ne changent pas de version.
    expect(manifestOf(writeGame({ ...ONE, entry: 'verger', scenes: [GARDEN] })).version).toBe(11);
  });

  it('un jeu v11 qui en aurait est refusé', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 11 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
  });
});

describe('jeu .forgejeu v13 (14p-4) : les personnages bougent', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  // Les mêmes, en cubes : ce jeu n'a pas besoin de modèles.
  const objects = LIVELY_OBJECTS.map(({ asset: _asset, ...o }) => ({ ...o, kind: o.kind === 'asset' ? ('cube' as const) : o.kind }));
  const PARADE = { id: 'parade', name: 'La parade', objects, play: LIVELY_PLAY };
  const LANE = { id: 'chemin', name: 'Le chemin', objects: SIDE_OBJECTS, play: SIDE_PLAY };
  const ONE: Game = { name: 'Parade', version: '1.0.0', entry: 'parade', scenes: [PARADE], assets: [] };
  const RECORD = { counter: 'Sauts', best: 'high' as const };
  // Un niveau où ils bougent, un autre où ils glissent : chacun garde son choix.
  const MIXED: Game = { ...ONE, scenes: [PARADE, LANE], flow: { order: 'win', carry: [] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED, { ...MIXED, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(13);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
    // Les jeux d'avant ne changent pas de version.
    expect(manifestOf(writeGame({ ...ONE, entry: 'chemin', scenes: [LANE] })).version).toBe(12);
  });

  it('un jeu v12 qui en aurait est refusé', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 12 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
  });
});

describe('jeu .forgejeu v14 (14q) : les personnages à squelette', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const model = (key: string) => ({ key, kind: 'model' as const, files: [{ name: `${key}.glb`, bytes: new Uint8Array([1, 2, 3]) }] });
  const STROLL = { id: 'balade', name: 'La balade', objects: HUMAN_OBJECTS, play: HUMAN_PLAY };
  const LANE = { id: 'chemin', name: 'Le chemin', objects: SIDE_OBJECTS, play: SIDE_PLAY };
  const ONE: Game = { name: 'Balade', version: '1.0.0', entry: 'balade', scenes: [STROLL], assets: [model('lea'), model('mannequin')] };
  const RECORD = { counter: 'Sauts', best: 'high' as const };
  const MIXED: Game = { ...ONE, scenes: [STROLL, LANE], flow: { order: 'win', carry: [] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED, { ...MIXED, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(14);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
    // Immobiles, ou sans squelette, un jeu garde la version d'avant.
    const still = HUMAN_OBJECTS.map(({ motion: _motion, ...o }) => o);
    expect(manifestOf(writeGame({ ...ONE, scenes: [{ ...STROLL, objects: still }] })).version).toBe(13);
  });

  it('un jeu v13 qui en aurait est refusé', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 13 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
  });
});

describe('jeu .forgejeu v15 (14q-2) : les visages', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const file = (key: string, kind: 'model' | 'sound', name: string) => ({ key, kind, files: [{ name, bytes: new Uint8Array([1, 2, 3]) }] });
  const MEETING = { id: 'rencontre', name: 'La rencontre', objects: FACE_OBJECTS, play: FACE_PLAY };
  const STROLL = { id: 'balade', name: 'La balade', objects: HUMAN_OBJECTS, play: HUMAN_PLAY };
  const ONE: Game = { name: 'Rencontre', version: '1.0.0', entry: 'rencontre', scenes: [MEETING], assets: [file('lea', 'model', 'lea.glb'), file('malik', 'model', 'malik.glb'), file('voix', 'sound', 'voix.wav')] };
  const RECORD = { counter: 'Rires', best: 'high' as const };
  const MIXED: Game = { ...ONE, scenes: [MEETING, STROLL], assets: [...ONE.assets.slice(0, 2), file('mannequin', 'model', 'mannequin.glb'), ONE.assets[2]!], flow: { order: 'win', carry: [] } };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED, { ...MIXED, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(15);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
    // Sans visage, un jeu garde la version d'avant.
    expect(manifestOf(writeGame({ ...MIXED, entry: 'balade', scenes: [STROLL] })).version).toBe(14);
  });

  it('un jeu v14 qui en aurait est refusé, comme un jeu à qui il manque la voix', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 14 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
    expect(() => writeGame({ ...ONE, assets: ONE.assets.slice(0, 2) })).toThrow(/un son des règles est introuvable/);
  });
});

describe('jeu .forgejeu v16 (14q-4) : marcher juste', () => {
  const zipLimits = { maxEntries: 600, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 180 };
  const manifestOf = (bytes: Uint8Array) => JSON.parse(dec.decode(readZip(bytes, zipLimits)[0]!.bytes));
  const file = (key: string) => ({ key, kind: 'model' as const, files: [{ name: `${key}.glb`, bytes: new Uint8Array([1, 2, 3]) }] });
  const CLIMB = { id: 'montee', name: 'La montée', objects: GAIT_OBJECTS, play: GAIT_PLAY };
  const STROLL = { id: 'balade', name: 'La balade', objects: HUMAN_OBJECTS, play: HUMAN_PLAY };
  const ONE: Game = { name: 'Montée', version: '1.0.0', entry: 'montee', scenes: [CLIMB], assets: [file('lea'), file('mannequin')] };
  const MIXED: Game = { ...ONE, scenes: [CLIMB, STROLL], flow: { order: 'win', carry: [] } };
  const RECORD = { counter: 'Sauts', best: 'high' as const };

  it('se relit à l’identique, avec ou sans record, avec un ou plusieurs niveaux', () => {
    for (const game of [ONE, { ...ONE, record: RECORD }, MIXED, { ...MIXED, record: RECORD }]) {
      const bytes = writeGame(game);
      expect(manifestOf(bytes).version).toBe(16);
      expect(readGame(bytes)).toEqual(game);
      expect(writeGame(readGame(bytes))).toEqual(bytes);
    }
    // Sans cela, un jeu garde la version d'avant : une application plus ancienne le lit encore.
    expect(manifestOf(writeGame({ ...MIXED, entry: 'balade', scenes: [STROLL] })).version).toBe(14);
  });

  it('un jeu v15 qui en aurait est refusé', () => {
    for (const game of [ONE, MIXED]) {
      const entries = readZip(writeGame(game), zipLimits).map((e) => (e.path === 'game.json' ? { path: e.path, bytes: enc.encode(JSON.stringify({ ...manifestOf(writeGame(game)), version: 15 })) } : e));
      expect(() => readGame(writeZip(entries, zipLimits))).toThrow(/trop récente/);
    }
  });
});
