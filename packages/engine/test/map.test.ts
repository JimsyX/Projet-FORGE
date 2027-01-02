import { describe, expect, it } from 'vitest';
import { checkMap, GAME_VERSION, GAME_VERSION_PLAIN, mapBox, mapExtent, mapFromBytes, mapToBytes, MAX_MAP_BYTES, readGame, readScene, writeGame, writeSceneFile, type EditorObject } from '../src/index.ts';
import { readZip } from '../src/zip.ts';

/** « Une pièce » (engine-map, `tests/cartes.rs`) : les mêmes octets des deux côtés. */
const ROOM = mapFromBytes(Uint8Array.from('464d41500100000000010100150000004e2036112d1d9c9ace3a38a083020e9e4750a46800'.match(/../g)!, (h) => parseInt(h, 16)));
const CUBE: EditorObject = { id: 1, name: 'Cube', kind: 'cube', position: [0, 0, 0], yaw: 0, size: [1000, 1000, 1000], color: '#ff0000' };

describe('la carte dans une scène', () => {
  it('voyage telle quelle, en version 14, et une scène sans carte garde la sienne', () => {
    const text = writeSceneFile([CUBE], undefined, undefined, undefined, ROOM);
    expect(readScene(text)).toEqual({ objects: [CUBE], version: 14, map: ROOM });
    expect(readScene(writeSceneFile([CUBE])).version).toBe(1);
    expect(mapFromBytes(mapToBytes(ROOM))).toBe(ROOM);
    // La pièce la plus simple, portes et fenêtres comprises.
    expect(ROOM.length).toBeLessThan(60);
  });

  it('une carte abîmée est refusée, même dans un brouillon : elle ne se perd jamais en silence', () => {
    for (const map of ['', 'bonjour', 'AAAA', 42, null, `${ROOM}=`, `${ROOM.slice(0, -4)}====`, mapFromBytes(new Uint8Array(MAX_MAP_BYTES + 3).fill(70))]) {
      expect(checkMap(map)).toBeNull();
      const text = JSON.stringify({ format: 'forge-scene', version: 14, objects: [], map });
      expect(() => readScene(text, { strict: false })).toThrow(/carte illisible/);
    }
    expect(() => readScene(JSON.stringify({ format: 'forge-scene', version: 13, objects: [], map: ROOM }))).toThrow(/une carte dans un fichier de version 13/);
  });

  it('les ensembles d’objets viennent avec la version 14', () => {
    const text = writeSceneFile([{ ...CUBE, set: 3 }]);
    expect(readScene(text)).toEqual({ objects: [{ ...CUBE, set: 3 }], version: 14 });
    expect(() => readScene(text.replace('"version": 14', '"version": 13'))).toThrow();
    expect(() => readScene(text.replace('"set": 3', '"set": 0'))).toThrow();
  });
});

describe('la carte dans un jeu', () => {
  const game = (map?: string) => ({ name: 'Essai', version: '1.0.0', entry: 'main', scenes: [{ id: 'main', name: 'Salle', objects: [CUBE], ...(map ? { map } : {}) }], assets: [] });
  const versionOf = (bytes: Uint8Array) => (JSON.parse(new TextDecoder().decode(readZip(bytes, { maxEntries: 20, maxTotalBytes: 1 << 20, maxPathChars: 180 }).find((e) => e.path === 'game.json')!.bytes)) as { version: number }).version;

  it('part avec lui, et n’alourdit pas ceux qui n’en ont pas', () => {
    const bytes = writeGame(game(ROOM));
    expect(versionOf(bytes)).toBe(GAME_VERSION);
    expect(readGame(bytes).scenes[0]!.map).toBe(ROOM);
    expect(versionOf(writeGame(game()))).toBe(GAME_VERSION_PLAIN);
    expect(() => writeGame(game('AAAA'))).toThrow(/la carte de la scène « Salle » est illisible/);
  });
});

it('le cadrage compte toute la carte', () => {
  const plan = { side: 64, height: 2500, bounds: [30, 31, 35, 33] as [number, number, number, number] };
  expect(mapExtent(plan)).toEqual({ min: [-2, 0, -1], max: [4, 2.5, 2] });
  expect(mapBox(plan)).toMatchObject({ position: [1000, 0, 500], size: [6000, 2500, 3000] });
});
