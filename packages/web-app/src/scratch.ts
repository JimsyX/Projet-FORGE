import type { CompatibilityNote } from './compatibility.ts';

/**
 * Lire ce qu'un projet Scratch (`.sb3`, et `.sb2` d'avant 2019 : un `.zip` avec une fiche « project.json ») dit de
 * lui-même, avant de le donner à son lecteur (TurboWarp, voir players.ts). Rien n'est exécuté ici.
 */

const SHEET = /^(?:[^/]+\/)?project\.json$/;

/** La fiche du projet parmi ces fichiers : à la racine, ou dans un seul dossier (c'est là que son lecteur la cherche). */
export function scratchSheet(paths: readonly string[], isPage: (path: string) => boolean): string | undefined {
  // « project.json » est aussi un nom ordinaire, à côté d'une page.
  return paths.some(isPage) ? undefined : (paths.find((path) => path === 'project.json') ?? paths.find((path) => SHEET.test(path)));
}

export interface ScratchFacts {
  /** L'image d'un de ses costumes, telle qu'elle est rangée. */
  icon?: string;
  notes: CompatibilityNote[];
}

/** Le décor blanc que Scratch met dans chaque nouveau projet. */
const EMPTY_STAGE = 'cd21514d0531fdffb22204e0ec5ed84a.svg';

/** Les extensions que le lecteur a déjà, et qui marchent sans rien d'autre. */
const READY = new Set(['pen', 'music', 'makeymakey', 'tw', 'coreExample']);
const CAMERA = new Set(['videoSensing', 'faceSensing']);
const DEVICES: Record<string, string> = { microbit: 'micro:bit', ev3: 'LEGO EV3', boost: 'LEGO BOOST', wedo2: 'LEGO WeDo 2.0', gdxfor: 'capteur Go Direct' };

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const field = (of: unknown, name: string): unknown => (of && typeof of === 'object' ? (of as Record<string, unknown>)[name] : undefined);

/** `sheet` : le texte de « project.json » ; `files` : les noms des fichiers rangés avec lui. `undefined` : ce n'est pas un projet Scratch. */
export function readScratch(sheet: string, files: ReadonlySet<string>): ScratchFacts | undefined {
  let project: unknown;
  try {
    project = JSON.parse(sheet);
  } catch {
    // Un vieux projet peut contenir des nombres que JSON n'a pas (« Infinity ») : son lecteur, lui, sait les lire.
    return /"(?:targets|objName)"\s*:/.test(sheet) ? { notes: [] } : undefined;
  }
  const targets = list(field(project, 'targets'));
  if (!targets.some((t) => field(t, 'isStage') === true)) return field(project, 'objName') === undefined ? undefined : { notes: [] };

  /** Le nom du fichier d'un costume ou d'un son. */
  const fileOf = (asset: unknown) => String(field(asset, 'md5ext') ?? `${String(field(asset, 'assetId'))}.${String(field(asset, 'dataFormat'))}`);
  const costume = (target: unknown) => {
    const all = list(field(target, 'costumes'));
    const file = fileOf(all[Number(field(target, 'currentCostume')) || 0] ?? all[0]);
    return file !== EMPTY_STAGE && files.has(file) ? file : undefined;
  };
  // Son décor, ou son premier personnage s'il n'a que le décor blanc.
  const icon = targets.map(costume).find(Boolean);
  const lost = new Set(targets.flatMap((t) => [...list(field(t, 'costumes')), ...list(field(t, 'sounds'))]).map(fileOf).filter((file) => !files.has(file)));

  const notes: CompatibilityNote[] = [];
  const add = (level: CompatibilityNote['level'], text: string) => notes.push({ level, text });
  const urls = field(project, 'extensionURLs');
  const used = list(field(project, 'extensions')).filter((id): id is string => typeof id === 'string');
  // Une extension peut être rangée dans le projet même (« data: ») : elle marche alors.
  const absent = used.filter((id) => !READY.has(id) && !CAMERA.has(id) && !DEVICES[id] && id !== 'text2speech' && id !== 'translate' && !/^data:/i.test(String(field(urls, id))));
  const devices = used.flatMap((id) => DEVICES[id] ?? []);
  if (lost.size) add('limited', `Il manque des images ou des sons dans ce fichier (${lost.size}) : le jeu s’ouvrira sans eux. Dans Scratch, « Sauvegarder sur votre ordinateur » les garde tous.`);
  if (absent.length) add('limited', `Ce jeu se sert d’extensions ajoutées à Scratch qui ne sont pas dans son fichier (${absent.slice(0, 4).join(', ').slice(0, 80)}) : ce qu’elles font manquera.`);
  if (devices.length) add('limited', `Ce jeu se commande avec un appareil à brancher (${devices.join(', ')}) : il ne le trouvera pas ici.`);
  if (used.some((id) => CAMERA.has(id))) add('limited', 'Ce jeu regarde par la caméra : elle reste fermée ici.');
  if (used.includes('text2speech')) add('limited', 'Ses phrases dites à voix haute resteront muettes : cette voix vient d’Internet.');
  if (used.includes('translate')) add('limited', 'Ses textes ne seront pas traduits : la traduction vient d’Internet.');
  // « ☁ » : une variable que Scratch garde en ligne, pour tous les joueurs.
  if (targets.some((t) => Object.values(field(t, 'variables') ?? {}).some((v) => list(v)[2] === true))) add('info', 'Ce que ce jeu garde en ligne sur Scratch (un record, souvent) sera gardé sur cet appareil, pour toi seul.');
  return { ...(icon ? { icon } : {}), notes };
}
