import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { packZip } from './zip.ts';

/**
 * Trois petits jeux d'essai faits ici, sans rien emprunter à personne : en Flash (`.swf`), en LÖVE (`.love`) et en
 * Scratch (`.sb3`). Ils font la même chose, sur une image de 400 × 300 : un carré orange dit combien de fois le jeu a
 * été lancé (sa partie est donc gardée), une touche et un clic en ajoutent chacun un autre.
 */
export const TRIAL = {
  background: [0x20, 0x30, 0x40],
  square: [0xff, 0x99, 0x00],
  width: 400,
  height: 300,
  /** Le milieu du carré que l'on attend au n-ième lancement, puis après une touche, puis après un clic. */
  started: (times: number): [x: number, y: number] => [times * 50 + 20, 40],
  key: (times: number): [x: number, y: number] => [times * 50 + 20, 120],
  click: (times: number): [x: number, y: number] => [times * 50 + 20, 200],
} as const;

export const loveFiles = {
  'conf.lua': "function love.conf(t)\n  t.identity = 'essai'\n  t.window.title = 'Carrés LÖVE'\n  t.window.icon = 'images/icone.png'\n  t.window.width = 400\n  t.window.height = 300\nend\n",
  'main.lua': `local compte = require('src.compte')
local carres = {}
function love.load()
  love.graphics.setBackgroundColor(0x20 / 255, 0x30 / 255, 0x40 / 255)
  compte.plus()
  carres = { 20 }
end
function love.keypressed(touche) if touche == 'space' then carres[#carres + 1] = 100 end end
-- Le clic doit tomber dans le jeu, là où on l'a fait, même agrandi.
function love.mousepressed(x, y) if x < 200 and y > 150 then carres[#carres + 1] = 180 end end
function love.draw()
  love.graphics.setColor(1, 0.6, 0)
  for _, y in ipairs(carres) do love.graphics.rectangle('fill', compte.n * 50, y, 40, 40) end
end
`,
  'src/compte.lua': `local compte = { n = 0 }
function compte.plus()
  compte.n = (tonumber(love.filesystem.read('n.txt') or '0') or 0) + 1
  love.filesystem.write('n.txt', tostring(compte.n))
end
return compte
`,
  // Un carré orange de 16 points.
  'images/icone.png': new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGP4P5OBJESa6lENoxqGlAYA5q+YEDuXkncAAAAASUVORK5CYII=', 'base64')),
};
export const loveGame = (): Uint8Array => packZip(loveFiles, { deflate: true });

/** Un programme Windows fait par LÖVE : « love.exe » suivi du jeu. */
export const loveProgram = (): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000, 7), loveGame()]));

/**
 * Un jeu LÖVE qui essaie ce que conf.lua (players/love) apporte au lecteur, dit ce qui ne va pas (« RATÉ : … »), puis
 * s'arrête de lui-même. Fait pour LÖVE 0.10, avec un programme enregistré par le Bloc-notes et un travail à part.
 */
export const loveTrials = (): Uint8Array =>
  packZip({
    'conf.lua': "function love.conf(t) t.version = '0.10.2' t.window.title = 'Essais LÖVE' end",
    'marque.lua': '\ufeffreturn 12',
    'travail.lua': `local recu, rendu = love.thread.getChannel('recu'), love.thread.getChannel('rendu')
while true do
  local n = recu:pop()
  if n == 'fin' then return end
  if n then rendu:push(n * 2) end
end`,
    'main.lua': `local rates = {}
local function essai(nom, f)
  local ok, dit = pcall(f)
  if not ok or not dit then rates[#rates + 1] = nom .. ' (' .. tostring(dit) .. ')' end
end
local function refuse(f, ...)
  local ok, dit = pcall(f, ...)
  return not ok and type(dit) == 'string' and #dit > 5
end
local panne
function love.threaderror(fil, dit) panne = dit end
function love.load()
  local fs, g = love.filesystem, love.graphics
  local function vide(...) local a, b = ... return a == nil and type(b) == 'string' and b:find('absent') ~= nil end
  essai('lire un fichier absent', function() return vide(fs.read('absent.txt')) end)
  essai('ouvrir un fichier absent', function() return vide(fs.newFile('absent.txt'):open('r')) end)
  essai('charger un programme absent', function() return vide(fs.load('absent.lua')) end)
  essai('une image absente', function() return refuse(g.newImage, 'absent.png') end)
  essai('un son absent', function() return refuse(love.audio.newSource, 'absent.ogg', 'static') end)
  essai('un effet faux', function() return refuse(g.newShader, 'vec4 effect(vec4 c, Image t, vec2 a, vec2 b) { return oups; }') end)
  essai('un effet juste', function() return g.newShader('vec4 effect(vec4 c, Image t, vec2 a, vec2 b) { return c; }') end)
  essai('des données abîmées', function() return refuse(love.data.decompress, 'string', 'zlib', 'abc') end)
  essai('écrire, puis relire', function() return fs.write('a.txt', 'bonjour') and fs.read('a.txt') == 'bonjour' end)
  essai('Bloc-notes', function() return require('marque') == 12 end)
  essai('bit', function() local b = require('bit') return b.band(255, 15) == 15 and b.bxor(5, 1) == 4 and b.lshift(1, 31) == -2147483648 and b.rshift(-1, 28) == 15 and b.arshift(-16, 2) == -4 and b.tohex(255) == '000000ff' and b.bswap(0x12345678) == 0x78563412 end)
  essai('format', function() return string.format('%s %d%% %s', true, 5, nil) == 'true 5% nil' end)
  essai('xpcall', function() local _, n = xpcall(function(a, b) return a + b end, print, 2, 3) return n == 5 end)
  essai('load', function() return load('return ...')(7) == 7 end)
  essai('couleurs', function() g.setColor(255, 0, 51) local r, _, b = g.getColor() return math.abs(r - 255) < 0.01 and math.abs(b - 51) < 0.01 end)
  essai('travail à part', function()
    local fil = love.thread.newThread('travail.lua')
    fil:start()
    local recu, rendu = love.thread.getChannel('recu'), love.thread.getChannel('rendu')
    recu:push(21)
    local n = rendu:demand()
    recu:push('fin')
    fil:wait()
    return n == 42 and not fil:isRunning() and not fil:getError()
  end)
  essai('attendre pour rien', function() return love.thread.getChannel('vide'):demand() == nil end)
  love.thread.newThread('error("panne")\\n'):start()
end
local images = 0
function love.draw()
  images = images + 1
  if images < 10 then return end
  essai('panne à part', function() return panne and panne:find('panne') end)
  print(#rates == 0 and 'TOUT VA BIEN' or 'RATÉ : ' .. table.concat(rates, ' ; '))
  love.event.quit()
end`,
  });

// ---------------------------------------------------------------------- Scratch, blocs écrits à la main

type Block = { opcode: string; inputs?: Record<string, unknown>; fields?: Record<string, unknown> };
/** Une pile de blocs, du premier (« quand… ») au dernier. Un bloc posé dans un autre est rangé à part, comme Scratch le fait. */
function pile(name: string, list: Block[], within: Record<string, Block> = {}) {
  const id = (i: number) => (i >= 0 && i < list.length ? `${name}${i}` : null);
  const full = (block: Block, more: object) => ({ inputs: {}, fields: {}, shadow: false, topLevel: false, next: null, parent: null, ...block, ...more });
  return Object.fromEntries([
    ...list.map((block, i) => [id(i), full(block, { next: id(i + 1), parent: id(i - 1), ...(i ? {} : { topLevel: true, x: 0, y: 0 }) })]),
    ...Object.entries(within).map(([key, block]) => [key, full(block, { parent: id(0) })]),
  ]);
}
const number = (value: number) => [1, [4, String(value)]];
const TIMES = [12, '☁ n', 'n'];

/** `more` : ce qu'on change ou ajoute à sa fiche. */
export function scratchFiles(more: Record<string, unknown> = {}): Record<string, string> {
  const hex = (color: readonly number[]) => `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  // La scène de Scratch a 480 × 360 points : ceux de TRIAL, agrandis de 1,2. Son milieu est (0, 0), et le haut est positif.
  const drawing = (width: number, height: number, color: readonly number[], frame = '') => `<svg version="1.1" width="${width}" height="${height}"${frame} xmlns="http://www.w3.org/2000/svg"><rect width="${width}" height="${height}" fill="${hex(color)}"/></svg>`;
  const costume = (name: string, image: string, width: number, height: number) => {
    const assetId = createHash('md5').update(image).digest('hex');
    return { name, bitmapResolution: 1, dataFormat: 'svg', assetId, md5ext: `${assetId}.svg`, rotationCenterX: width / 2, rotationCenterY: height / 2 };
  };
  const back = drawing(480, 360, TRIAL.background, ' viewBox="0 0 480 360"');
  // Sans « viewBox », comme les dessins d'avant 2019 : le lecteur doit le mesurer.
  const square = drawing(48, 48, TRIAL.square);
  const [backdrop, look] = [costume('fond', back, 480, 360), costume('carré', square, 48, 48)];
  const target = { variables: {}, lists: {}, broadcasts: {}, comments: {}, currentCostume: 0, sounds: [], volume: 100 };
  const stamp = { opcode: 'pen_stamp' };
  const project = {
    targets: [
      {
        ...target, isStage: true, name: 'Stage', variables: { n: ['☁ n', 0, true] }, broadcasts: { clic: 'clic' }, costumes: [backdrop], layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null,
        // Le clic doit tomber dans le jeu, là où on l'a fait, même agrandi.
        blocks: pile('clic', [{ opcode: 'event_whenstageclicked' }, { opcode: 'control_if', inputs: { CONDITION: [2, 'gauche'], SUBSTACK: [2, 'dire'] } }], {
          gauche: { opcode: 'operator_and', inputs: { OPERAND1: [2, 'x'], OPERAND2: [2, 'y'] } },
          x: { opcode: 'operator_lt', inputs: { OPERAND1: [3, 'sourisX', [10, '']], OPERAND2: [1, [10, '0']] } },
          y: { opcode: 'operator_lt', inputs: { OPERAND1: [3, 'sourisY', [10, '']], OPERAND2: [1, [10, '0']] } },
          sourisX: { opcode: 'sensing_mousex' },
          sourisY: { opcode: 'sensing_mousey' },
          dire: { opcode: 'event_broadcast', inputs: { BROADCAST_INPUT: [1, [11, 'clic', 'clic']] } },
        }),
      },
      {
        ...target, isStage: false, name: 'Carré', costumes: [look], layerOrder: 1, visible: true, x: -216, y: 132, size: 100, direction: 90, draggable: false, rotationStyle: 'all around',
        blocks: {
          ...pile('drapeau', [
            { opcode: 'event_whenflagclicked' },
            { opcode: 'pen_clear' },
            { opcode: 'data_changevariableby', inputs: { VALUE: number(1) }, fields: { VARIABLE: ['☁ n', 'n'] } },
            { opcode: 'motion_setx', inputs: { X: [3, 'place', [4, '0']] } },
            { opcode: 'motion_sety', inputs: { Y: number(132) } },
            stamp,
          ], {
            place: { opcode: 'operator_subtract', inputs: { NUM1: [3, 'fois', [4, '']], NUM2: number(216) } },
            fois: { opcode: 'operator_multiply', inputs: { NUM1: [3, TIMES, [4, '']], NUM2: number(60) } },
          }),
          ...pile('touche', [{ opcode: 'event_whenkeypressed', fields: { KEY_OPTION: ['space', null] } }, { opcode: 'motion_sety', inputs: { Y: number(36) } }, stamp]),
          ...pile('recu', [{ opcode: 'event_whenbroadcastreceived', fields: { BROADCAST_OPTION: ['clic', 'clic'] } }, { opcode: 'motion_sety', inputs: { Y: number(-60) } }, stamp]),
        },
      },
    ],
    monitors: [],
    extensions: ['pen'],
    meta: { semver: '3.0.0', vm: '2.3.4', agent: '' },
    ...more,
  };
  return { 'project.json': JSON.stringify(project), [backdrop.md5ext]: back, [look.md5ext]: square };
}
export const scratchGame = (more?: Record<string, unknown>): Uint8Array => packZip(scratchFiles(more), { deflate: true });

// ---------------------------------------------------------------------- Flash, écrit octet par octet (ActionScript 2)

type Code = number[];
const text = (value: string): Code => [...Buffer.from(value), 0];
const op = (code: number, body: Code): Code => [code, body.length & 255, body.length >> 8, ...body];
const push = (value: string | number): Code => op(0x96, typeof value === 'string' ? [0, ...text(value)] : [7, value & 255, (value >> 8) & 255, (value >> 16) & 255, value >>> 24]);
const get = (name: string): Code => [...push(name), 0x1c];
const field = (of: Code, name: string): Code => [...of, ...push(name), 0x4e];
const put = (of: Code, name: string, value: Code): Code => [...of, ...push(name), ...value, 0x4f];
const call = (of: Code, name: string, ...args: (Code | string | number)[]): Code => [...args.reverse().flatMap((a) => (Array.isArray(a) ? a : push(a))), ...push(args.length), ...of, ...push(name), 0x52];
const drop: Code = [0x17];
const routine = (body: Code): Code => [...op(0x9b, [0, 0, 0, body.length & 255, body.length >> 8]), ...body];

const root = get('_root');
const kept = field(get('partie'), 'data');
const square = (y: number): Code => {
  const x = (more: number): Code => [...push(50), ...get('n'), 0x0c, ...push(more), 0x47];
  const corner = (name: string, more: number, down: number) => [...call(root, name, x(more), y + down), ...drop];
  return [...call(root, 'beginFill', 0xff9900, 100), ...drop, ...corner('moveTo', 0, 0), ...corner('lineTo', 40, 0), ...corner('lineTo', 40, 40), ...corner('lineTo', 0, 40), ...corner('lineTo', 0, 0), ...call(root, 'endFill'), ...drop];
};
const game: Code = [
  ...push('partie'), ...call(get('SharedObject'), 'getLocal', 'partie'), 0x1d,
  // « + 1 », une fois remis en nombre : la première fois, il n'y a rien.
  ...push('n'), ...field(kept, 'n'), 0x18, ...push(1), 0x47, 0x1d,
  ...put(kept, 'n', get('n')),
  ...call(get('partie'), 'flush'), ...drop,
  ...square(20),
  ...put(root, 'onKeyDown', routine(square(100))),
  ...call(get('Key'), 'addListener', root), ...drop,
  ...put(root, 'onMouseDown', routine(square(180))),
];

/** `sign` : tel quel (« F ») ou compressé (« C »). `modern` : se dit écrit en ActionScript 3. */
export function flashGame({ sign = 'C', modern = false }: { sign?: 'F' | 'C'; modern?: boolean } = {}): Uint8Array {
  const tag = (code: number, body: Code): Code => [((code << 6) | 63) & 255, (code << 6) >> 8, body.length & 255, (body.length >> 8) & 255, 0, 0, ...body];
  // La taille de l'image, en vingtièmes de point : 14 bits par côté.
  const bits = [14, 0, TRIAL.width * 20, 0, TRIAL.height * 20].map((n, i) => n.toString(2).padStart(i ? 14 : 5, '0')).join('').padEnd(64, '0');
  const size = bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2));
  const body = Buffer.from([...size, 0, 12, 1, 0, ...tag(69, [modern ? 8 : 0, 0, 0, 0]), ...tag(9, [...TRIAL.background]), ...(modern ? [] : tag(12, [...game, 0])), ...tag(1, []), 0, 0]);
  const head = Buffer.from([sign.charCodeAt(0), 0x57, 0x53, modern ? 9 : 8, 0, 0, 0, 0]);
  head.writeUInt32LE(8 + body.length, 4);
  return new Uint8Array(Buffer.concat([head, sign === 'C' ? deflateSync(body) : body]));
}

/** Un programme Windows fait par Flash (« projecteur ») : le lecteur, le jeu, une marque et sa longueur. */
export function flashProgram(): Uint8Array {
  const swf = flashGame();
  const end = Buffer.alloc(8);
  end.writeUInt32LE(0xfa123456, 0);
  end.writeUInt32LE(swf.length, 4);
  return new Uint8Array(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(3000, 7), swf, end]));
}
