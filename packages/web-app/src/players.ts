import { typeOf } from './address.ts';
import { slipInto } from './archive.ts';
import type { WebApp, WebFile } from './web-app.ts';

/**
 * Les lecteurs des jeux qui ne sont pas des pages : Ruffle pour Flash (`.swf`), love.js pour LÖVE (`.love`),
 * TurboWarp pour Scratch (`.sb3`).
 *
 * En clair : ces trois programmes libres savent jouer ces jeux dans un navigateur. Ils sont rangés une seule
 * fois, à côté de l'application (vite.ts), et lus quand un tel jeu s'ouvre. Ils entrent alors dans la boîte
 * avec le jeu, comme s'ils faisaient partie de ses fichiers : eux non plus n'ont ni Internet, ni les données de
 * l'application.
 */
export type PlayerKind = 'flash' | 'love' | 'scratch';

/** La page qui montre le jeu, fabriquée ici à chaque ouverture. Une nouvelle version de l'application la refait. */
export const PLAYER_PAGE = 'lecteur.html';
/** Où l'application range les lecteurs. */
export const PLAYERS_FOLDER = 'lecteurs';
/** Où le jeu les voit, dans la boîte. */
const INSIDE = 'lecteur';

/** Ce que Ruffle appelle son programme : le nom change à chaque version, on le lit dans `ruffle.js`. */
export const RUFFLE_WASM = /"\.\/(ruffle_web_bg\.\w+\.wasm)"/;

/**
 * Le minuscule programme d'essai de ce que Ruffle demande au navigateur (cinq ajouts à WebAssembly, chez tous
 * depuis 2023). Sans eux, Ruffle demanderait une seconde version de lui-même, aussi lourde, que nous n'emportons pas.
 */
// prettier-ignore
const RECENT = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1, 10, 36, 1, 34, 0,
  65, 0, 65, 0, 65, 0, 252, 10, 0, 0, // memory.copy
  208, 112, 26, // ref.null
  67, 0, 0, 0, 0, 252, 0, 26, // i32.trunc_sat_f32_s
  65, 0, 192, 26, // i32.extend8_s
  65, 0, 253, 15, 253, 98, 26, // i8x16.popcnt
  11,
]);
export const isRecent = (): boolean => WebAssembly.validate(RECENT);

const STYLE = 'html,body{margin:0;height:100%;overflow:hidden;background:#000;color:#ccc;font:16px/1.5 system-ui,sans-serif}';
const json = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
const page = (style: string, body: string) => `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Jeu</title><style>${STYLE}${style}</style></head><body>${body}</body></html>`;

/** Les réglages de Ruffle. La manette joue le rôle du clavier : ces jeux ne connaissent que lui. */
const RUFFLE = {
  publicPath: INSIDE,
  polyfills: false,
  autoplay: 'on',
  splashScreen: false,
  unmuteOverlay: 'hidden',
  letterbox: 'on',
  allowFullscreen: true,
  contextMenu: 'rightClickOnly',
  openUrlMode: 'deny',
  gamepadButtonMapping: { 'dpad-up': 38, 'dpad-down': 40, 'dpad-left': 37, 'dpad-right': 39, south: 32, east: 88, west: 90, north: 67, start: 13, select: 27 },
};

const flashPage = (file: string) =>
  page(
    'ruffle-player{display:block;width:100%;height:100%}',
    `<script>window.RufflePlayer={config:${json(RUFFLE)}}</script><script src="${INSIDE}/ruffle.js"></script><script>
const player = RufflePlayer.newest().createPlayer();
// Son avis sur la carte graphique cacherait le jeu, et son lien n'irait nulle part.
player.shadowRoot.getElementById('hardware-acceleration-modal')?.remove();
document.body.append(player);
// Une carte graphique qui refuse sa façon de dessiner l'arrête net, et pour de bon. La page se recharge alors avec
// « canvas », qui se passe d'elle (« name » est la seule chose que la page retrouve ensuite). Pas « webgl », entre les
// deux : sur l'émulateur Android, il ne dessine que le fond, sans rien dire.
let drawn = false;
addEventListener('error', () => {
  if (drawn || name) return;
  name = 'canvas';
  location.reload();
});
player.ruffle().load({ url: ${json(encodeURIComponent(file))}, preferredRenderer: name || null }).then(() => {
  drawn = true;
  // Avant un geste du joueur, Safari refuse de donner le clavier à Ruffle, et d'autres le son. Une touche est un geste,
  // mais Ruffle n'attend qu'un clic : la première touche lui apporte les deux, et compte dans le jeu.
  const inside = player.shadowRoot.getElementById('container');
  inside.focus();
  addEventListener('keydown', () => {
    inside.focus();
    inside.click();
  }, { capture: true, once: true });
});
</script>`,
  );

/**
 * LÖVE dessine dans une image de la taille que le jeu a choisie : la page l'agrandit sans la déformer.
 *
 * Il ne garde la partie qu'en quittant la page, ce qu'un téléphone ne fait pas toujours : on lui demande aussi de
 * le faire de temps en temps, et quand la page passe derrière. Quand le jeu s'arrête (il l'a voulu, ou il n'a pas
 * pu continuer), LÖVE laisse sa dernière image, ou du noir : la page le dit, avec ses derniers mots.
 */
const lovePage = (file: string) =>
  page(
    'canvas{position:fixed;inset:0;margin:auto;touch-action:none;outline:0;width:min(100vw,100vh*var(--l,4)/var(--h,3))!important;height:auto!important;aspect-ratio:var(--l,4)/var(--h,3)}section{position:fixed;inset:0;display:grid;place-content:center;justify-items:center;gap:12px;padding:16px;text-align:center;overflow-wrap:anywhere;background:#000b}section[hidden]{display:none}p{margin:0}small{color:#999;white-space:pre-line}button{font:inherit;min-height:44px;padding:0 20px;border:0;border-radius:22px;background:#fff;color:#000;cursor:pointer}',
    `<p style="position:fixed;inset:0;margin:auto;height:1.5em;text-align:center">Le jeu démarre…</p><canvas id="canvas" width="800" height="600" tabindex="0"></canvas><section hidden><p>Le jeu s’est arrêté.</p><small></small><button>Rejouer</button></section><script src="${INSIDE}/love.js"></script><script>
const canvas = document.getElementById('canvas');
const over = document.querySelector('section');
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.querySelector('button').addEventListener('click', () => location.reload());
new MutationObserver(() => {
  document.querySelector('body > p')?.remove();
  canvas.style.setProperty('--l', canvas.width);
  canvas.style.setProperty('--h', canvas.height);
}).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
const stopped = (why) => {
  document.querySelector('small').textContent = why.slice(0, 600);
  over.hidden = false;
};
// Avant sa première image, LÖVE ouvre une alerte, en anglais, à chaque erreur, même rattrapée. Celles du jeu restent.
const show = window.alert;
window.alert = (text) => /^An error occurred before the game window/.test(text) || show.call(window, text);
fetch(${json(file)}).then((answer) => answer.arrayBuffer()).then((game) => {
  let keep = () => {};
  const listen = window.addEventListener;
  window.addEventListener = function (type, act, ...rest) {
    if (type === 'beforeunload') keep = act;
    return listen.call(this, type, act, ...rest);
  };
  let last = '', said = [], turns = 0, again = false;
  const print = (text) => {
    said.push(String(text));
    console.log(text);
    if (String(text).trim()) last = String(text);
  };
  const love = {
    canvas,
    arguments: [${json(`./${file}`)}],
    locateFile: (name) => ${json(`${INSIDE}/`)} + name,
    print,
    printErr: print,
    onAbort: (why) => stopped(String(why)),
    preMainLoop: () => {
      turns++;
      said = [];
    },
    preRun: () => {
      love.FS_createDataFile('/', ${json(file)}, new Uint8Array(game), true, true, true);
      // Lu par conf.lua : la dernière erreur annoncée par LÖVE.
      love.FS_createPath('/', 'dit', true, true);
      // En une seule ligne, courte : LÖVE la lit d'un coup.
      let rest;
      love.FS_createDevice('/dit', 'erreur', () => (rest ??= [...new TextEncoder().encode(last.slice(0, 300).replaceAll('\\n', '\\r') + '\\n')].reverse()).pop() ?? (rest = null), null);
      love.FS_createDevice('/dit', 'encore', null, () => { again = true; });
    },
  };
  Love(love);
  window.addEventListener = listen;
  let before = 0, still = 0;
  setInterval(() => {
    if (document.hidden || !turns) return;
    still = turns === before ? still + 1 : 0;
    before = turns;
    if (still === 3) {
      keep();
      if (again) return location.reload();
      stopped(said.join('\\n'));
    } else if (!still) over.hidden = true;
  }, 500);
  setInterval(() => document.hidden || still || keep(), 10000);
  document.addEventListener('visibilitychange', () => document.hidden && keep());
});
</script>`,
  );

/** Les boutons d'une manette, dans l'ordre du navigateur, et la touche que chacun remplace (les mêmes que pour Flash). */
const PAD_KEYS = { 0: ' ', 1: 'x', 2: 'z', 3: 'c', 9: 'Enter', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };

/**
 * TurboWarp fait tout, sauf ce qui entoure la scène : le drapeau vert (ici, le jeu part tout seul, et « Rejouer »
 * vient quand plus rien ne bouge), les variables que Scratch garde en ligne (ici, sur l'appareil), et la manette.
 * Deux choses lui manquent dans WebKit (Safari, iPhone) : attendre ses dessins, et montrer le dernier (ADR-152).
 *
 * Une extension absente du fichier ferait refuser tout le projet : le jeu s'ouvre sans elle.
 */
const scratchPage = (file: string) =>
  page(
    'main{height:100%;touch-action:none}p{position:fixed;inset:0;margin:auto;height:fit-content;padding:0 16px;text-align:center;overflow-wrap:anywhere;white-space:pre-line}button.rejouer{position:fixed;right:10px;top:10px;font:inherit;min-height:44px;padding:0 18px;border:0;border-radius:22px;background:#fffd;color:#000;cursor:pointer}[hidden]{display:none!important}',
    `<main></main><p>Le jeu démarre…</p><button class="rejouer" hidden>↻ Rejouer</button><script src="${INSIDE}/scratch.js"></script><script>
const said = document.querySelector('p');
const again = document.querySelector('button');
const game = new Scaffolding.Scaffolding();
game.usePackagedRuntime = true;
game.shouldConnectPeripherals = false;
game.setup();
game.appendTo(document.querySelector('main'));
game.setUsername('joueur');
game.setExtensionSecurityManager({ getSandboxMode: 'unsandboxed', canLoadExtensionFromProject: (url) => /^data:/i.test(url), canOpenWindow: false, canRedirect: false });
game.addCloudProvider(new Scaffolding.CloudVariables.LocalStorageProvider('scratch'));
const load = game.vm._loadExtensions;
game.vm._loadExtensions = (ids, urls) => Promise.all([...ids].map((id) => load.call(game.vm, [id], urls).catch((why) => console.warn(String(why)))));
// WebKit garde parfois à l'écran l'image d'avant la dernière. Quand plus rien ne bouge, la dernière est donc
// dessinée une fois de plus ; un jeu qui bouge n'en dessine pas davantage.
const screen = game.vm.renderer;
const draw = screen.draw;
let still;
screen.draw = () => {
  if (!screen.dirty) return;
  draw.call(screen);
  clearTimeout(still);
  still = setTimeout(() => requestAnimationFrame(() => {
    screen.dirty = true;
    draw.call(screen);
  }), 100);
};
// Le projet est chargé, mais ses dessins pas toujours : parti sans eux, le jeu en tamponnerait de vides. Un dessin
// abîmé ne viendra jamais, et rien ne retient le jeu plus de dix secondes.
const late = ({ _svgImage: image, _svgImageLoaded: ready, size }) => image && !ready && size[0] && size[1] && !(image.complete && !image.naturalWidth);
const drawings = async () => {
  for (let i = 0; i < 400 && screen._allSkins.some((skin) => skin && late(skin)); i++) await new Promise((next) => setTimeout(next, 25));
};
// Un jeu qui attend une touche ne fait rien, puis repart : « Rejouer » ne vient que s'il reste arrêté.
let rest;
game.addEventListener('PROJECT_RUN_START', () => {
  clearTimeout(rest);
  again.hidden = true;
});
game.addEventListener('PROJECT_RUN_STOP', () => {
  clearTimeout(rest);
  rest = setTimeout(() => (again.hidden = false), 1500);
});
again.addEventListener('click', () => {
  // Le clavier revient au jeu.
  again.blur();
  again.hidden = true;
  game.greenFlag();
});
fetch(${json(file)}).then((answer) => answer.arrayBuffer()).then((project) => game.loadProject(project)).then(drawings).then(() => {
  said.remove();
  game.greenFlag();
}, (why) => {
  said.textContent = 'Ce projet Scratch ne s’ouvre pas.\\n' + String(why?.message ?? why).slice(0, 300);
});
const keys = ${json(PAD_KEYS)};
let held = new Set();
let looking = 0;
const look = () => {
  const now = new Set();
  const pads = [...navigator.getGamepads()].filter(Boolean);
  for (const pad of pads) {
    pad.buttons.forEach((button, i) => button.pressed && keys[i] && now.add(keys[i]));
    const [x = 0, y = 0] = pad.axes;
    if (x < -0.5) now.add('ArrowLeft');
    if (x > 0.5) now.add('ArrowRight');
    if (y < -0.5) now.add('ArrowUp');
    if (y > 0.5) now.add('ArrowDown');
  }
  for (const key of new Set([...held, ...now])) if (held.has(key) !== now.has(key)) game.vm.postIOData('keyboard', { key, isDown: now.has(key) });
  held = now;
  looking = pads.length && requestAnimationFrame(look);
};
// Sans manette, rien ne tourne pour elle.
addEventListener('gamepadconnected', () => looking || look());
</script>`,
  );

/** Ce qu'il faut de chaque lecteur pour jouer. */
const NEEDED = { flash: ['ruffle.js', 'ruffle.wasm'], love: ['love.js', 'love.wasm', 'conf.lua'], scratch: ['scratch.js'] } as const satisfies Record<PlayerKind, readonly string[]>;
/** Où prendre un fichier d'un lecteur. */
export type PlayerSource = (kind: PlayerKind, name: string) => Promise<Blob>;

/** À côté de l'application, là où vite.ts les range. `from` : l'adresse de l'application. */
const beside =
  (from: URL): PlayerSource =>
  async (kind, name) => {
    const answer = await fetch(new URL(`${PLAYERS_FOLDER}/${kind}/${name}`, from)).catch(() => undefined);
    // Un hébergeur qui n'a pas ce fichier peut répondre par sa page d'accueil.
    if (!answer?.ok || /html/.test(answer.headers.get('content-type') ?? '')) throw new Error('Son lecteur ne se charge pas : vérifie ta connexion, puis réessaie.');
    return new Blob([await answer.arrayBuffer()], { type: typeOf(name) });
  };

/**
 * Un lecteur entier, pour le confier à une page qui ne peut rien charger elle-même : la fenêtre à part d'un jeu, dans
 * Forge installé (window.ts). Par nom de fichier.
 */
export async function playerFiles(kind: PlayerKind, from: URL): Promise<Record<string, Blob>> {
  return Object.fromEntries(await Promise.all(NEEDED[kind].map(async (name) => [name, await beside(from)(kind, name)] as const)));
}

/** Les fichiers d'un jeu, avec son lecteur et la page qui le montre. `from` : l'adresse de l'application, ou d'où viennent les lecteurs. */
export async function withPlayer(files: readonly WebFile[], { kind, file }: NonNullable<WebApp['player']>, from: URL | PlayerSource): Promise<WebFile[]> {
  if (kind === 'flash' && !isRecent()) throw new Error('Ce navigateur est trop ancien pour les jeux Flash : mets-le à jour.');
  const source = from instanceof URL ? beside(from) : from;
  const load = (name: string) => source(kind, name);
  const put = (path: string, blob: Blob): WebFile => ({ path, type: blob.type, blob });
  const page = (html: string) => put(PLAYER_PAGE, new Blob([html], { type: 'text/html' }));
  if (kind === 'love') {
    const [program, wasm, conf] = await Promise.all(NEEDED.love.map(load));
    const start = new Uint8Array(await conf!.arrayBuffer());
    return [
      ...(await Promise.all(files.map(async (f) => (f.path === file ? { ...f, blob: await slipInto(f.blob, 'conf.lua', 'jeu0.lua', start) } : f)))),
      put(`${INSIDE}/love.js`, program!),
      put(`${INSIDE}/love.wasm`, wasm!),
      page(lovePage(file)),
    ];
  }
  if (kind === 'scratch') return [...files, put(`${INSIDE}/scratch.js`, await load('scratch.js')), page(scratchPage(file))];
  const [program, wasm] = await Promise.all(NEEDED.flash.map(load));
  const name = RUFFLE_WASM.exec(await program!.text())?.[1];
  if (!name) throw new Error('Son lecteur n’est pas complet.');
  return [...files, put(`${INSIDE}/ruffle.js`, program!), put(`${INSIDE}/${name}`, wasm!), page(flashPage(file))];
}
