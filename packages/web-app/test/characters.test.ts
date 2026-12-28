import { describe, expect, it } from 'vitest';
import { characterSlots, keepCharacters, packWebApp, readWebApp, unpackWebApp, withCharacter } from '../src/index.ts';
import { packZip } from './zip.ts';

const SHEET = { format: 'forge-personnages', version: 1, slots: [{ id: 'eva', name: 'Eva' }, { id: 'frank', name: 'Frank', rang: 2 }] };
const read = (sheet: unknown = SHEET, code = '1') =>
  readWebApp(new Blob([packZip({ 'index.html': '<title>Jeu</title><script src="./a.js"></script>', 'a.js': code, ...(sheet === undefined ? {} : { 'personnages.json': typeof sheet === 'string' ? sheet : JSON.stringify(sheet) }) }) as BlobPart]), 'x.zip');
const INES = { character: { id: 'ines-1', name: 'Inès', print: 'p1' }, model: new Uint8Array([1, 2, 3]) };
const text = (app: Awaited<ReturnType<typeof read>>, path: string) => app.files.find((f) => f.path === path)?.blob.text();

describe('les personnages d’un jeu web (16-1)', () => {
  it('lit la liste du jeu ; sans fiche, ou avec une fiche abîmée, il n’y en a pas', async () => {
    expect(await characterSlots(await read())).toEqual([{ id: 'eva', name: 'Eva' }, { id: 'frank', name: 'Frank' }]);
    expect(await characterSlots(await readWebApp(new Blob([packZip({ 'index.html': '<title>x</title>' }) as BlobPart])))).toEqual([]);
    for (const bad of ['{', 'null', '{"format":"autre","slots":[]}', '{"format":"forge-personnages","slots":3}']) expect(await characterSlots(await read(bad))).toEqual([]);
    const odd = { ...SHEET, slots: [null, { id: '../x' }, { id: 'eva' }, { id: 'eva', name: 'Encore' }, { id: 'megan', name: 'Megan', file: 'personnages/megan.glb', character: { id: 'a', name: 'A', print: 'b' } }] };
    // Inscrit, mais son modèle n'est pas là : c'est celui du jeu.
    expect(await characterSlots(await read(odd))).toEqual([{ id: 'eva', name: 'eva' }, { id: 'megan', name: 'Megan' }]);
  });

  it('met un personnage, le remplace, puis rend celui du jeu à l’identique', async () => {
    const before = await read();
    const one = await withCharacter(before, 'frank', INES);
    expect(await characterSlots(one)).toEqual([{ id: 'eva', name: 'Eva' }, { id: 'frank', name: 'Frank', character: INES.character }]);
    expect(JSON.parse((await text(one, 'personnages.json'))!).slots[1]).toEqual({ id: 'frank', name: 'Frank', rang: 2, file: 'personnages/frank.glb', character: INES.character });
    expect(one.files.filter((f) => f.path === 'personnages/frank.glb')).toHaveLength(1);
    expect(one.print).not.toBe(before.print);
    expect(one.bytes).toBe(one.files.reduce((n, f) => n + f.blob.size, 0));
    expect(await characterSlots(before)).toEqual([{ id: 'eva', name: 'Eva' }, { id: 'frank', name: 'Frank' }]);

    const two = await withCharacter(one, 'frank', { character: { ...INES.character, print: 'p2' }, model: new Uint8Array([4]) });
    expect(two.files.filter((f) => f.path === 'personnages/frank.glb').map((f) => f.blob.size)).toEqual([1]);

    const back = await withCharacter(two, 'frank');
    expect(back.files.map((f) => f.path)).toEqual(before.files.map((f) => f.path));
    expect(JSON.parse((await text(back, 'personnages.json'))!)).toEqual(SHEET);
    await expect(withCharacter(before, 'inconnu', INES)).rejects.toThrow('n’a pas ce personnage');
  });

  it('une nouvelle version du jeu garde les personnages choisis, et l’application publiée les contient', async () => {
    const before = await withCharacter(await withCharacter(await read(), 'eva', INES), 'frank', INES);
    const next = await keepCharacters(before, await read({ ...SHEET, slots: [{ id: 'eva', name: 'Eva Prime' }] }, '2'));
    expect(await characterSlots(next)).toEqual([{ id: 'eva', name: 'Eva Prime', character: INES.character }]);
    expect(await text(next, 'a.js')).toBe('2');
    expect(await keepCharacters(undefined, next)).toBe(next);

    const published = await unpackWebApp(new Blob([(await packWebApp(next)) as BlobPart]));
    expect(await characterSlots(published)).toEqual(await characterSlots(next));
  });
});
