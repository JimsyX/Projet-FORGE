import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { arrange, guessKeys } from '../src/guess.ts';
import { KEY_NAMES, keyNamed, MAX_BUTTONS, MOVES } from '../src/keys.ts';
import { readWebApp } from '../src/web-app.ts';
import { flashGame, loveFiles, loveGame, scratchGame } from './played.ts';
import { packZip } from './zip.ts';

const guess = async (file: Uint8Array | string, name: string) => guessKeys(await readWebApp(new Blob([file as BlobPart]), name, { players: true }));
const page = (code: string) => guess(`<title>Jeu</title><script>${code}</script>`, 'jeu.html');
const USUAL = { move: 'arrows', buttons: ['Space', 'Enter'] };

describe('les touches d’un jeu, lues sans l’ouvrir (B4)', () => {
  it('Scratch : exactement celles de ses blocs, d’aujourd’hui ou d’avant 2019', async () => {
    expect(await guess(scratchGame(), 'carres.sb3')).toEqual({ use: 'needed', keys: { move: null, buttons: ['Space'] } });
    const today = (...names: string[]) => scratchGame({ extra: names.map((name) => ({ opcode: 'sensing_keyoptions', fields: { KEY_OPTION: [name, null] } })) });
    expect((await guess(today('left arrow', 'right arrow', 'x', '1', 'enter'), 'a.sb3')).keys).toEqual({ move: 'arrows', buttons: ['Space', 'Enter', 'X', '1'] });
    const before = (...scripts: unknown[]) => packZip({ 'project.json': JSON.stringify({ objName: 'Stage', children: [{ objName: 'Chat', scripts }] }) });
    expect(await guess(before([0, 0, [['whenKeyPressed', 'up arrow'], ['doIf', ['keyPressed:', 'w']]]]), 'a.sb2')).toEqual({ use: 'needed', keys: { move: 'arrows', buttons: ['W'] } });
    expect(await guess(before([0, 0, [['whenKeyPressed', 'any']]]), 'a.sb2')).toEqual({ use: 'needed', keys: { move: null, buttons: ['Space'] } });
    // À la souris seulement.
    expect(await guess(before([0, 0, [['whenClicked']]]), 'a.sb2')).toMatchObject({ use: 'none' });
  });

  it('LÖVE : dans ses programmes, sauf les lignes en commentaire', async () => {
    expect(await guess(loveGame(), 'carres.love')).toEqual({ use: 'needed', keys: { move: null, buttons: ['Space'] } });
    const lua = (code: string) => guess(packZip({ ...loveFiles, 'src/compte.lua': 'return {}', 'main.lua': `function love.draw() end\n${code}` }), 'jeu.love');
    expect((await lua(`if love.keyboard.isDown('left', "a") or love.keyboard.isScancodeDown('lshift') then end
      function love.keypressed(k) if k == "return" then end end -- if k == 'z' then
      local align = 'right'`)).keys).toEqual({ move: 'arrows', buttons: ['Enter', 'Shift', 'A'] });
    expect((await lua("local touches = { gauche = { 'key:q' }, haut = { 'key:z' }, bas = { 'key:s' }, droite = { 'key:d' }, tir = { 'sc:x' } }")).keys).toEqual({ move: 'zqsd', buttons: ['X'] });
    expect(await lua('function love.mousepressed() end')).toMatchObject({ use: 'none' });
    // Il écoute le clavier sans que l'on trouve quoi : les plus courantes.
    expect(await lua('function love.keypressed(k) actions[k]() end')).toEqual({ use: 'maybe', keys: USUAL });
  });

  it('Flash : les noms qui restent dans un jeu compressé', async () => {
    const swf = (names: string[]) => {
      const body = Buffer.concat([Buffer.alloc(40), Buffer.from(names.map((name) => String.fromCharCode(name.length) + name).join(''), 'latin1')]);
      const head = Buffer.from([0x43, 0x57, 0x53, 9, 0, 0, 0, 0]);
      head.writeUInt32LE(8 + body.length, 4);
      return new Uint8Array(Buffer.concat([head, deflateSync(body)]));
    };
    expect(await guess(swf(['Key', 'isDown', 'LEFT', 'RIGHT', 'SPACE']), 'a.swf')).toEqual({ use: 'needed', keys: { move: 'arrows', buttons: ['Space'] } });
    // Le texte « LEFT » ne suffit pas, s'il n'écoute pas le clavier.
    expect(await guess(swf(['LEFT', 'x']), 'a.swf')).toEqual({ use: 'maybe', keys: USUAL });
    expect(await guess(flashGame(), 'a.swf')).toEqual({ use: 'maybe', keys: USUAL });
  });

  it('une page web : la plupart des façons d’écrire une touche', async () => {
    expect(await page("onkeydown = (e) => { if (e.code === 'KeyE' || e.key === 'ArrowUp') go(); }")).toEqual({ use: 'needed', keys: { move: 'arrows', buttons: ['E'] } });
    expect((await page("addEventListener('keydown',e=>{keys[e.key]=1});if(keys['w']||keys['a']||keys['d']||\" \"===e.key)go()")).keys).toEqual({ move: 'wasd', buttons: ['Space'] });
    expect((await page("addEventListener('keyup',e=>{37===e.keyCode||e.which==88&&go()})")).keys).toEqual({ move: 'arrows', buttons: ['X'] });
    // Il se joue aussi au doigt : on ne lui impose rien.
    expect(await page("addEventListener('keydown', e => e.code === 'Space' && go()); addEventListener('pointerdown', go)")).toMatchObject({ use: 'maybe', keys: { move: null, buttons: ['Space'] } });
    expect(await page("addEventListener('click', go)")).toMatchObject({ use: 'none' });
    // Un outil qui connaît tout le clavier ne dit rien du jeu.
    expect(await page(`addEventListener('keydown', go); const all = [${[...'ABCDEFGHIJKLMNOPQRST'].map((c) => `'Key${c}'`).join()}]`)).toEqual({ use: 'maybe', keys: USUAL });
  });

  it('un fichier illisible n’empêche pas de jouer', async () => {
    const app = await readWebApp(new Blob([loveGame() as BlobPart]), 'a.love', { players: true });
    app.files.find((f) => f.path === 'jeu.love')!.blob = new Blob(['abîmé']);
    expect(await guessKeys(app)).toEqual({ use: 'maybe', keys: USUAL });
  });

  it('range : les flèches d’abord, ZQSD sinon, et jamais plus de touches que l’écran n’en porte', () => {
    expect(arrange(new Set(['Left', 'W', 'A', 'S', 'D', 'R']))).toEqual({ move: 'arrows', buttons: ['R'] });
    expect(arrange(new Set(['Z', 'X']))).toEqual({ move: null, buttons: ['X', 'Z'] });
    expect(arrange(new Set(KEY_NAMES)).buttons).toHaveLength(MAX_BUTTONS);
  });
});

it('chaque touche proposée a son nom, sa place et son nombre, comme sur un clavier', () => {
  for (const name of KEY_NAMES) expect(keyNamed(name), name).toMatchObject({ key: expect.any(String), code: expect.any(String), keyCode: expect.any(Number), label: expect.any(String) });
  expect(keyNamed('Q')).toEqual({ key: 'q', code: 'KeyQ', keyCode: 81, label: 'Q' });
  expect(keyNamed('constructor')).toBeUndefined();
  // Sur un clavier français, « Z » est à la place du « W » américain.
  expect(MOVES.zqsd[0]).toMatchObject({ key: 'z', code: 'KeyW', keyCode: 90 });
});
