import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { openArchive, slipInto, WEB_APP_LIMITS } from '../src/archive.ts';
import { isRecent, PLAYER_PAGE, RUFFLE_WASM } from '../src/players.ts';
import { readWebApp } from '../src/web-app.ts';
import { flashGame, flashProgram, loveFiles, loveGame, loveProgram } from './played.ts';
import { packZip } from './zip.ts';

type Files = Parameters<typeof packZip>[0];
const blob = (bytes: Uint8Array | string) => new Blob([bytes as BlobPart]);
const zip = (files: Files) => blob(packZip(files, { deflate: true }));
const read = (file: Blob, name: string) => readWebApp(file, name, { players: true });
const names = (app: Awaited<ReturnType<typeof read>>) => app.files.map((f) => f.path).sort();
const under = (folder: string, files: Record<string, string | Uint8Array>) => Object.fromEntries(Object.entries(files).map(([path, content]) => [folder + path, content]));
const texts = (app: Awaited<ReturnType<typeof read>>) => app.compatibility.notes.map((n) => n.text).join('\n');

describe('les jeux LÖVE (B2)', () => {
  it('un .love, avec son titre et son image', async () => {
    const app = await read(blob(loveGame()), 'carres.love');
    expect(app).toMatchObject({ name: 'Carrés LÖVE', entry: PLAYER_PAGE, icon: 'icone.png', player: { kind: 'love', file: 'jeu.love' }, compatibility: { technologies: ['LÖVE'], notes: [] } });
    // Le lecteur n'est pas copié avec le jeu : il est déjà dans l'application.
    expect(names(app)).toEqual(['icone.png', 'jeu.love']);
  });

  it('le même jeu dans un dossier, dans un .zip, ou collé à la fin d’un programme Windows', async () => {
    const folder = await read(zip({ ...under('carres-main/', loveFiles), 'lisez-moi.html': '<p>Merci' }), 'carres-main.zip');
    expect(folder).toMatchObject({ name: 'Carrés LÖVE', player: { kind: 'love' } });
    const inside = await openArchive(folder.files.find((f) => f.path === 'jeu.love')!.blob, WEB_APP_LIMITS);
    expect(inside.map((f) => f.path).sort()).toEqual(Object.keys(loveFiles).sort());
    for (const [file, name] of [
      [blob(loveProgram()), 'Carres.exe'],
      [zip({ 'Carres/Carres.exe': loveProgram(), 'Carres/love.dll': 'MZ', 'Carres/license.txt': 'x' }), 'carres-win64.zip'],
      [zip({ 'carres.love': loveGame(), 'lisez-moi.txt': 'x' }), 'carres.zip'],
    ] as const) {
      expect(await read(file, name), name).toMatchObject({ name: 'Carrés LÖVE', player: { kind: 'love' } });
    }
  });

  it('dit d’avance ce qui risque de manquer', async () => {
    const say = async (files: Record<string, string>) => texts(await read(zip(files), 'jeu.love'));
    const main = 'function love.draw() end';
    expect(await say({ 'main.lua': `-- require("ffi") love.thread\n${main}` })).toBe('');
    expect(await say({ 'main.lua': `require("ffi")\n${main}` })).toContain('FFI');
    expect(await say({ 'main.lua': `for i = 1, 3 do goto suite ::suite:: end ${main}` })).toContain('goto');
    expect(await say({ 'main.lua': `local http = require 'socket.http' ${main}` })).toContain('en ligne');
    expect(await say({ 'main.lua': main, 'conf.lua': 'function love.conf(t) t.version = "0.9.2" end' })).toContain('plus ancienne de LÖVE (0.9)');
    expect(await say({ 'main.lua': '\u001bLJ\u0002 love' })).toContain('LuaJIT');
  });

  it('un « main.lua » d’un autre outil, ou à côté d’une page, n’en fait pas un jeu LÖVE', async () => {
    await expect(read(zip({ 'main.lua': 'print("bonjour")' }), 'x.zip')).rejects.toThrow();
    expect((await read(zip({ 'index.html': '<title>Page</title><script>1</script>', 'main.lua': loveFiles['main.lua'] }), 'x.zip')).player).toBeUndefined();
  });

  it('le fichier qui complète le lecteur se glisse dans le jeu, sans toucher au reste', async () => {
    const guard = new TextEncoder().encode('-- à nous');
    const look = async (game: Uint8Array) => {
      const files = await openArchive(await slipInto(blob(game), 'conf.lua', 'jeu0.lua', guard), WEB_APP_LIMITS);
      return Object.fromEntries(await Promise.all(files.map(async (f) => [f.path, new TextDecoder().decode(await f.read())] as const)));
    };
    const { 'conf.lua': its, 'main.lua': main } = loveFiles;
    expect(await look(packZip({ 'main.lua': main, 'conf.lua': its }, { deflate: true }))).toEqual({ 'main.lua': main, 'jeu0.lua': its, 'conf.lua': '-- à nous' });
    // Une fiche à lui, plus loin, garde son nom.
    expect(await look(packZip({ 'main.lua': main, 'lib/conf.lua': its }))).toEqual({ 'main.lua': main, 'lib/conf.lua': its, 'conf.lua': '-- à nous' });
  });
});

describe('les jeux Flash (B2)', () => {
  it('un .swf, compressé ou non, et ce que dit son langage', async () => {
    for (const sign of ['C', 'F'] as const) {
      const app = await read(blob(flashGame({ sign })), 'mes-carres.swf');
      expect(app).toMatchObject({ name: 'mes carres', entry: PLAYER_PAGE, player: { kind: 'flash', file: 'jeu.swf' }, compatibility: { technologies: ['Flash'], notes: [] } });
      expect(names(app)).toEqual(['jeu.swf']);
    }
    expect(texts(await read(blob(flashGame({ modern: true })), 'x.swf'))).toContain('ActionScript 3');
    await expect(read(blob('CWS\u0008'), 'x.swf')).rejects.toThrow('abîmé');
  });

  it('un programme Windows fait par Flash, un jeu en plusieurs fichiers, une page d’autrefois', async () => {
    expect(await read(blob(flashProgram()), 'Carres.exe')).toMatchObject({ name: 'Carres', player: { kind: 'flash' } });
    const parts = await read(zip({ 'jeu/index.swf': flashGame(), 'jeu/niveau1.swf': flashGame(), 'jeu/niveaux.xml': '<a/>', 'jeu/Lire.exe': 'MZ' }), 'mon-jeu.zip');
    expect(parts).toMatchObject({ name: 'mon jeu', player: { kind: 'flash', file: 'index.swf' } });
    expect(names(parts)).toEqual(['index.swf', 'niveau1.swf', 'niveaux.xml']);
    const page = '<title>Vieux jeu</title><object data="a.swf"><embed src="./a.swf?v=2"></object>';
    expect(await read(zip({ 'index.html': page, 'a.swf': flashGame() }), 'x.zip')).toMatchObject({ name: 'Vieux jeu', player: { kind: 'flash', file: 'a.swf' } });
    // Une page qui apporte son propre lecteur reste une page.
    expect((await read(zip({ 'index.html': '<script src="ruffle.js"></script><embed src="a.swf">', 'ruffle.js': '1', 'a.swf': flashGame() }), 'x.zip')).player).toBeUndefined();
  });

  it('Ruffle : on trouve son programme, et ce qu’il demande au navigateur', () => {
    const { resolve } = createRequire(import.meta.url);
    const wasm = RUFFLE_WASM.exec(readFileSync(resolve('@ruffle-rs/ruffle/ruffle.js'), 'utf8'))?.[1];
    expect(WebAssembly.validate(readFileSync(resolve(`@ruffle-rs/ruffle/${wasm}`)))).toBe(true);
    expect(isRecent()).toBe(true);
  });
});
