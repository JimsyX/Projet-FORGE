import { isPage, isScript, isStyle, extensionOf } from './address.ts';

/**
 * Le bilan d'un projet web : les technologies reconnues, et ce qui ne marchera pas dans la boîte.
 *
 * En clair : avant même de lancer le jeu, on dit ce qui manquera, avec des mots simples. Le bilan regarde
 * le code du projet, sans l'exécuter et sans rien envoyer. Il peut se tromper dans le doute : il prévient,
 * il ne bloque pas.
 */
export interface CompatibilityNote {
  /** `missing` : le projet ne démarrera sans doute pas. `limited` : une partie ne marchera pas. `info` : bon à savoir. */
  level: 'missing' | 'limited' | 'info';
  text: string;
}

export interface Compatibility {
  technologies: string[];
  notes: CompatibilityNote[];
}

/** Les outils de création dont on reconnaît la version web, puis les bibliothèques qu'AI Studio et les autres emploient. */
const LIBRARIES: [name: string, sign: RegExp][] = [
  ['Unity', /createUnityInstance|UnityLoader\.instantiate/],
  ['Godot', /GODOT_CONFIG/],
  ['GameMaker', /GameMaker_Init/],
  ['Construct', /C3_CreateRuntimeInterface|C3_RegisterSW|cr_createRuntime|cr\.plugins_/],
  ['GDevelop', /gdjs\.RuntimeGame/],
  ['RPG Maker', /rmmz_core|rpg_core/],
  ['Twine', /<tw-storydata/],
  ['Scratch', /new Scaffolding\.Scaffolding\(/],
  ['React', /react\.(?:transitional\.)?element/],
  ['Three.js', /__THREE__|THREE\.WebGLRenderer/],
  ['Phaser', /Phaser v\d|Phaser\.(?:Game|Scene)/],
  ['PixiJS', /PixiJS|__PIXI_/],
  ['Babylon.js', /BABYLON\.|babylonjs/i],
  ['p5.js', /p5\.prototype|p5\.js/],
  ['Vue', /__VUE__|__vue_app__/],
  ['Svelte', /__svelte/],
  ['Tailwind CSS', /--tw-[a-z]/],
  ['Motion', /framer-motion|projectionNode|motionValue/],
  ['Tone.js', /Tone\.js|__TONE/],
  ['Howler', /_howls|HowlerGlobal/],
  ['Recharts', /recharts-/],
  ['Rapier', /rapier_wasm|RAPIER/],
  ['Canvas 2D', /getContext\(["'`]2d["'`]/],
];

/** Tailwind pris en ligne, comme dans beaucoup de projets d'AI Studio : construire le projet ne l'emporte pas. */
const TAILWIND_ONLINE = /^(?:https?:)?\/\/(?:cdn\.tailwindcss\.com|[^/]+\/(?:npm\/)?@tailwindcss\/browser)/i;

const outside = (tag: string) => /\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\/([^/"'\s>]+)/i.exec(tag)?.[1]?.toLowerCase();

export function inspect(codes: ReadonlyMap<string, string>, paths: readonly string[], entry: string, hadKey: boolean): Compatibility {
  const scripts = [...codes].filter(([p]) => isScript(p) && !/(?:^|\/)(?:sw|service-worker|workbox-[\w-]+|registerSW)\.js$/.test(p)).map(([, code]) => code);
  const pages = [...codes].filter(([p]) => isPage(p)).map(([, code]) => code.replace(/<!--[\s\S]*?-->/g, ''));
  const styles = [...codes].filter(([p]) => isStyle(p)).map(([, code]) => code);
  const all = [...scripts, ...pages, ...styles];
  const programs = [...scripts, ...pages];
  const some = (sign: RegExp, where: readonly string[] = programs) => where.some((code) => sign.test(code));

  const technologies = LIBRARIES.filter(([, sign]) => some(sign, all)).map(([name]) => name);
  if (paths.some((p) => extensionOf(p) === 'wasm') || some(/data:application\/wasm/)) technologies.push('WebAssembly');
  if (some(/new (?:Shared)?Worker\(/)) technologies.push('Workers');

  const notes: CompatibilityNote[] = [];
  const add = (level: CompatibilityNote['level'], text: string) => notes.push({ level, text });

  // Des programmes appelés chez quelqu'un d'autre (« CDN ») : sans Internet, la page n'a pas son moteur.
  const home = codes.get(entry)?.replace(/<!--[\s\S]*?-->/g, '') ?? '';
  const far = new Set<string>();
  let unstyled = false;
  for (const tag of home.match(/<script\b[^>]*>/gi) ?? []) {
    if (TAILWIND_ONLINE.test(/\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? '')) unstyled = true;
    else if (outside(tag)) far.add(outside(tag)!);
  }
  // AI Studio laisse dans la page une liste « ce nom est à cette adresse », devenue inutile une fois le projet
  // construit : seuls comptent les noms que ses programmes demandent encore.
  const map = /<script\b[^>]*\btype\s*=\s*["']?importmap\b[^>]*>([\s\S]*?)<\/script/i.exec(home)?.[1] ?? '';
  for (const [, name, host] of [...map.matchAll(/"([^"]+)"\s*:\s*"https?:\/\/([^/"\s]+)/g)].slice(0, 100)) {
    const asked = new RegExp(`\\b(?:from|import)\\s*\\(?\\s*["'\`]${name!.replace(/[^\w/@-]/g, '\\$&')}${name!.endsWith('/') ? '' : '["\'`]'}`);
    if (some(asked)) far.add(host!.toLowerCase());
  }
  if (/GODOT_THREADS_ENABLED\s*=\s*true/.test(home)) add('missing', 'Ce jeu Godot a été exporté avec les « threads », que la boîte ne peut pas donner. Dans Godot : « Projet > Exporter > Web », décoche « Thread Support », puis exporte-le à nouveau.');
  if (far.size) add('missing', `Ce projet va chercher des morceaux de son programme sur Internet (${[...far].join(', ')}), et la boîte n’a pas Internet. Demande à l’outil qui l’a fait : « Installe ces bibliothèques dans le projet, au lieu de les charger en ligne », puis construis-le à nouveau.`);
  if (unstyled) add('limited', 'Sa mise en forme vient d’Internet (Tailwind chargé en ligne) : il s’affichera sans ses couleurs ni sa mise en page. Demande à l’outil qui l’a fait : « Installe Tailwind avec Vite, au lieu de le charger en ligne », puis construis-le à nouveau.');

  if (hadKey) add('info', 'Une clé d’accès était écrite en clair dans le projet. Elle a été retirée de cette copie. Pense à la remplacer chez le service qui te l’a donnée : elle est lisible dans l’original.');
  if (some(/generativelanguage\.googleapis\.com|GoogleGenAI/)) add('limited', 'Les réponses de Gemini ne viendront pas : elles demandent Internet et une clé. Le reste du projet peut marcher.');
  if (some(/firebaseio\.com|firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|\.supabase\.(?:co|in)/)) add('limited', 'Les comptes et les données gardés sur Internet (Firebase, Supabase) ne marcheront pas.');
  if (some(/new WebSocket\(|new RTCPeerConnection\(/)) add('limited', 'Jouer à plusieurs en ligne ne marchera pas : cela demande un serveur. Jouer seul reste possible si le jeu le propose.');
  if (some(/getUserMedia\(/)) add('limited', 'La caméra et le micro ne sont pas donnés au projet.');
  if (some(/geolocation\.(?:getCurrentPosition|watchPosition)\(/)) add('limited', 'La position de l’appareil n’est pas donnée au projet.');
  if (some(/new SharedArrayBuffer\(/)) add('limited', 'Une partie du projet demande un partage de mémoire (SharedArrayBuffer) que la boîte ne donne pas.');
  if (some(/fonts\.(?:googleapis|gstatic)\.com/, all)) add('info', 'Ses polices d’écriture viennent de Google : elles sont remplacées par celles de l’appareil.');
  return { technologies, notes };
}
