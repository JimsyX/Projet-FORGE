import { describe, expect, it } from 'vitest';
import { gameLook, gameSheet, keepLook, readWebApp, withLook, zipWebApp } from '../src/index.ts';
import { packZip } from './zip.ts';

const read = (files: Record<string, unknown> = {}) =>
  readWebApp(new Blob([packZip({ 'index.html': '<title>Jeu</title><p>é</p>', ...Object.fromEntries(Object.entries(files).map(([path, sheet]) => [path, typeof sheet === 'string' ? sheet : JSON.stringify(sheet)])) }) as BlobPart]), 'x.zip');

const GAME = { format: 'forge-jeu', version: 1, id: 'mon-jeu', build: 12, update: { github: 'Studio/Mon-Jeu', tag: 'derniere', file: 'jeu.zip' }, android: 'com.studio.jeu' };
const LOOK = { format: 'forge-rendu', version: 1, settings: { sun: 50, fog: 50, propre: 'au jeu' } };

describe('la fiche d’un jeu web (16-2)', () => {
  it('dit d’où viennent ses mises à jour, et où il est installé', async () => {
    const { format: _f, version: _v, ...sheet } = GAME;
    expect(await gameSheet(await read({ 'jeu.json': GAME }))).toEqual(sheet);
  });

  it('ne garde que ce qui est bien écrit', async () => {
    for (const bad of ['{', 'null', '[]', { ...GAME, format: 'autre' }, { ...GAME, id: '../x' }]) expect(await gameSheet(await read({ 'jeu.json': bad }))).toBeUndefined();
    expect(await gameSheet(await read())).toBeUndefined();
    const odd = { ...GAME, build: 'x', update: { ...GAME.update, tag: '../../user' }, android: 'com.jeu/.Ecran' };
    expect(await gameSheet(await read({ 'jeu.json': odd }))).toEqual({ id: 'mon-jeu', build: 0 });
  });

  it('le .zip envoyé au jeu installé se rouvre à l’identique', async () => {
    const app = await read({ 'jeu.json': GAME, 'sons/é.txt': 'x' });
    expect((await readWebApp(new Blob([(await zipWebApp(app)) as BlobPart]))).print).toBe(app.print);
    await expect(zipWebApp({ ...app, entry: 'jeu/index.html' })).rejects.toThrow('index.html');
  });
});

describe('la lumière et les textures d’un jeu web (16-2)', () => {
  it('se lisent et se changent, sans toucher à ce que Forge ne connaît pas', async () => {
    const app = await read({ 'rendu.json': LOOK });
    expect(await gameLook(app)).toEqual({ sun: 50, fog: 50 });
    const bright = await withLook(app, { sun: 80, wet: 10 });
    expect(await gameLook(bright)).toEqual({ sun: 80, fog: 50 });
    expect(bright.print).not.toBe(app.print);
    expect(JSON.parse(await bright.files.find((f) => f.path === 'rendu.json')!.blob.text()).settings.propre).toBe('au jeu');
    expect(await gameLook(await read())).toBeUndefined();
    await expect(withLook(await read(), {})).rejects.toThrow('ne laisse pas');
  });

  it('une nouvelle version garde la lumière choisie, ou apporte la sienne', async () => {
    const old = await read({ 'rendu.json': LOOK });
    const next = await read({ 'rendu.json': { ...LOOK, settings: { sun: 60, lamps: 50 } } });
    expect(await keepLook(old, next)).toBe(next);
    expect(await keepLook(undefined, next)).toBe(next);
    expect(await gameLook(await keepLook(await withLook(old, { sun: 80 }), next))).toEqual({ sun: 80, lamps: 50 });
  });
});
