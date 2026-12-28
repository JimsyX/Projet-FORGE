import { isPage } from './address.ts';
import { openArchive, WEB_APP_LIMITS } from './archive.ts';
import { loveFolder } from './love.ts';
import { scratchSheet } from './scratch.ts';

/**
 * Reconnaître un fichier de jeu, d'après ce qu'il contient : son nom peut mentir (« jeu.zip » pour un
 * `.forgejeu` renommé par le téléphone). Ce qui ne peut pas s'ouvrir est nommé, avec la raison.
 */
export type FileKind =
  /** Une page seule (`.html`). */
  | 'page'
  /** Un `.zip` ordinaire : un projet web, peut-être. */
  | 'zip'
  /** Un jeu de Forge (`.forgejeu`). */
  | 'forge'
  | 'json'
  | 'android'
  | 'iphone'
  /** Un programme d'ordinateur, seul ou dans un `.zip`. */
  | 'program'
  | 'programs'
  | 'flash'
  | 'love'
  | 'scratch'
  /** Un projet de Scratch 1.4 (`.sb`, avant 2013) : pas un `.zip`. */
  | 'old-scratch'
  /** Un autre genre d'archive (`.7z`, `.rar`, `.tar.gz`). */
  | 'packed'
  | 'unknown';

/** Les genres qui sont des `.zip` : un projet web peut être rangé dedans, même dans une application Android. */
const ZIPPED: ReadonlySet<FileKind> = new Set(['zip', 'forge', 'android', 'iphone', 'programs', 'love', 'scratch']);
export const isZipped = (kind: FileKind): boolean => ZIPPED.has(kind);

const SIGNS: [kind: FileKind, sign: RegExp][] = [
  ['program', /^(?:MZ|\x7fELF|\xcf\xfa\xed\xfe|\xca\xfe\xba\xbe)/],
  ['flash', /^[FCZ]WS/],
  ['old-scratch', /^ScratchV0/],
  ['packed', /^(?:7z\xbc\xaf|Rar!|\x1f\x8b)/],
  ['json', /^(?:\xef\xbb\xbf)?\s*\{/],
  ['page', /^(?:\xef\xbb\xbf)?\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body|meta|title|script|style|canvas)\b/i],
];

/** Dans un `.zip`, les fichiers qui disent ce que c'est. */
const INSIDE: [kind: FileKind, sign: RegExp][] = [
  ['android', /(?:^|\/)AndroidManifest\.xml$/],
  ['iphone', /^Payload\/[^/]+\.app\//],
  ['forge', /^game\.json$/],
  ['programs', /\.(?:exe|msi|dll|x86_64|AppImage)$|\.app\/Contents\//i],
];

export async function whatIs(file: Blob, name = ''): Promise<FileKind> {
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 2048).arrayBuffer()));
  if (!head.startsWith('PK')) return SIGNS.find(([, sign]) => sign.test(head))?.[0] ?? (/\.html?$/i.test(name) ? 'page' : 'unknown');
  let paths: string[];
  try {
    paths = (await openArchive(file, WEB_APP_LIMITS)).map((f) => f.path);
  } catch {
    // Abîmé ou trop lourd : sa lecture dira pourquoi.
    return 'zip';
  }
  if (loveFolder(paths, isPage) === '') return 'love';
  if (scratchSheet(paths, isPage)) return 'scratch';
  const kind = INSIDE.find(([, sign]) => paths.some((path) => sign.test(path)))?.[0] ?? 'zip';
  // « game.json » est aussi un nom ordinaire, à côté d'une page.
  return kind === 'forge' && paths.some(isPage) ? 'zip' : kind;
}

const WEB_VERSION = 'Demande à son auteur sa version web (un .zip avec une page .html), ou exporte-le « pour le web » si c’est ton jeu.';

/** Pourquoi ce fichier ne s'ouvre pas ; `undefined` si son genre n'est pas en cause. Flash, LÖVE et Scratch : pour qui n'a pas leurs lecteurs. */
export function refusalOf(kind: FileKind): string | undefined {
  switch (kind) {
    case 'android':
      return `C’est une application Android : elle s’installe sur le téléphone, elle ne s’ouvre pas ici. ${WEB_VERSION}`;
    case 'iphone':
      return `C’est une application pour iPhone : elle ne s’ouvre pas ici. ${WEB_VERSION}`;
    case 'program':
    case 'programs':
      return `C’est un programme pour ordinateur (Windows, Mac ou Linux) : il ne s’ouvre pas ici. ${WEB_VERSION}`;
    case 'flash':
      return 'C’est un jeu Flash (.swf), pas un projet web : ajoute-le à la ludothèque BoréalFX pour y jouer.';
    case 'love':
      return 'C’est un jeu LÖVE (.love), pas un projet web : ajoute-le à la ludothèque BoréalFX pour y jouer.';
    case 'scratch':
    case 'old-scratch':
      return 'C’est un jeu Scratch (.sb3), pas un projet web : ajoute-le à la ludothèque BoréalFX pour y jouer.';
    case 'packed':
      return 'Ce fichier est compressé autrement qu’en .zip (.7z, .rar ou .gz). Décompresse-le, puis refais un .zip avec ce qu’il contient.';
    case 'forge':
      return 'C’est un jeu fait avec Forge (.forgejeu), pas un projet web : ajoute-le à la ludothèque BoréalFX pour y jouer.';
    case 'json':
    case 'unknown':
      return 'Ce fichier ne peut pas être ouvert : ce n’est ni un .zip, ni une page .html.';
  }
  return undefined;
}
