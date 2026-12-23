/**
 * Une page web qui contient tout un jeu (14l-1).
 *
 * En clair : « Publier en page web » prend une page modèle (le lecteur, sans jeu ni moteur) et y
 * range trois choses : le nom du jeu, le moteur graphique et le jeu. Le résultat est **un seul
 * fichier** `.html`, qui s'ouvre sans installation et sans Internet.
 *
 * Le moteur et le jeu sont compressés (gzip, que tous les navigateurs récents savent lire), puis
 * écrits en lettres (base64), car une page web est un texte. Ils sont rangés comme des **données** :
 * le navigateur ne les exécute pas, et la page modèle garde sa politique de sécurité, qui n'autorise
 * que son propre programme et **aucun accès au réseau**.
 */
import { GAME_LIMITS } from './game.ts';
import { sha256Hex } from './sha256.ts';
import { writeZip } from './zip.ts';

const MIB = 1024 * 1024;

export const WEB_PAGE_EXTENSION = '.html';
/** Une page entière, au plus (la limite d'enregistrement de Forge). */
export const WEB_PAGE_MAX_BYTES = 64 * MIB;

/** Les emplacements de la page modèle ; chacun s'y trouve une seule fois. */
const SLOTS = ['NOM', 'ICONE', 'SAUVEGARDE', 'MOTEUR', 'JEU'] as const;
type Slot = (typeof SLOTS)[number];

/** Un refus expliqué : la phrase est faite pour l'utilisateur. */
export class WebPageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebPageError';
  }
}

// ---------------------------------------------------------------- Des octets écrits en lettres

export function bytesToBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function base64ToBytes(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const isGzip = (bytes: Uint8Array) => bytes[0] === 0x1f && bytes[1] === 0x8b;

const through = async (bytes: Uint8Array, change: ReadableWritablePair<BufferSource, BufferSource>) =>
  new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(change as unknown as ReadableWritablePair<Uint8Array, BufferSource>)).arrayBuffer());

/** Des octets prêts à ranger dans une page : compressés si cela les allège, puis écrits en lettres. */
export async function packBytes(bytes: Uint8Array): Promise<string> {
  // Sans compression possible ici (appareil ancien), les octets partent tels quels : la page est plus lourde, et marche.
  const small = typeof CompressionStream === 'undefined' ? undefined : await through(bytes, new CompressionStream('gzip') as never);
  return bytesToBase64(small && small.length < bytes.length ? small : bytes);
}

/** L'inverse de {@link packBytes} : les premiers octets disent s'ils sont compressés. */
export async function unpackBytes(text: string): Promise<Uint8Array> {
  const bytes = base64ToBytes(text.trim());
  if (!isGzip(bytes)) return bytes;
  if (typeof DecompressionStream === 'undefined') throw new WebPageError('Ce navigateur est trop ancien pour lancer ce jeu. Mets-le à jour, ou essaie avec un autre.');
  return through(bytes, new DecompressionStream('gzip') as never);
}

// ---------------------------------------------------------------- La page

export interface WebPageParts {
  /** Le nom du jeu (l'onglet du navigateur). */
  name: string;
  /** Le nom de sa sauvegarde ({@link webPageSaveId}). */
  saveId: string;
  /** Le moteur graphique (WebAssembly). */
  engine: Uint8Array;
  /** Le jeu, en `.forgejeu`. */
  game: Uint8Array;
  /** La petite image de l'onglet (PNG). */
  icon?: Uint8Array;
}

/**
 * La sauvegarde d'un jeu publié en page web. Elle vient du projet, pas du nom : une nouvelle version
 * retrouve la partie en cours, et deux jeux ouverts depuis le même dossier (ou le même site) ne se
 * mélangent pas. C'est une empreinte : elle ne dit rien du projet.
 */
export const webPageSaveId = (projectId: string): string => sha256Hex(new TextEncoder().encode(`page-web:${projectId}`)).slice(0, 16);

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Le contenu d'un emplacement ne peut pas en faire apparaître un autre : la page modèle n'est lue qu'une fois. */
export function fillWebPage(model: string, contents: Record<Slot, string>): string {
  const parts = model.split(/__FORGE_([A-Z]+)__/);
  const found = parts.filter((_, i) => i % 2 === 1);
  if (found.length !== SLOTS.length || !SLOTS.every((slot) => found.includes(slot))) throw new WebPageError('Le lecteur web rangé dans Forge n’est pas complet. Mets Forge à jour, puis recommence.');
  return parts.map((part, i) => (i % 2 === 1 ? contents[part as Slot] : part)).join('');
}

/** La page web d'un jeu, prête à enregistrer. `model` : la page modèle (`lecteur/lecteur-web.txt`). */
export async function makeWebPage(model: string, { name, saveId, engine, game, icon }: WebPageParts): Promise<Uint8Array> {
  if (!/^[0-9a-f]{16}$/.test(saveId)) throw new WebPageError('Le nom de la sauvegarde n’est pas valable.');
  const page = fillWebPage(model, {
    NOM: escapeHtml(name),
    // Sans image, une adresse vide : le navigateur n'en cherche pas une ailleurs.
    ICONE: icon ? `data:image/png;base64,${bytesToBase64(icon)}` : 'data:,',
    SAUVEGARDE: saveId,
    MOTEUR: await packBytes(engine),
    JEU: await packBytes(game),
  });
  const bytes = new TextEncoder().encode(page);
  if (bytes.length > WEB_PAGE_MAX_BYTES) {
    throw new WebPageError(`Ce jeu est trop lourd pour tenir dans une page web : elle ferait ${Math.ceil(bytes.length / MIB)} Mo (${WEB_PAGE_MAX_BYTES / MIB} Mo au plus). Allège ses modèles ou ses sons, ou exporte-le en « .forgejeu ».`);
  }
  return bytes;
}

/** La même page dans un ZIP, sous le nom `index.html` que cherchent les sites (itch.io, hébergeurs…). */
export function webPageZip(page: Uint8Array): Uint8Array {
  return writeZip([{ path: 'index.html', bytes: page }], { maxEntries: 1, maxTotalBytes: WEB_PAGE_MAX_BYTES + 1024, maxPathChars: GAME_LIMITS.maxPathChars });
}
