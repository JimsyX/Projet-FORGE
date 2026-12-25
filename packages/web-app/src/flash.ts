import type { CompatibilityNote } from './compatibility.ts';

/**
 * Lire ce qu'un fichier Flash (`.swf`) dit de lui-même, avant de le donner à son lecteur (Ruffle, voir
 * players.ts). Rien n'est exécuté ici.
 */

/** « FWS » : tel quel ; « CWS » : compressé comme un `.zip` ; « ZWS » : compressé autrement (LZMA). */
const SIGN = /^[FCZ]WS$/;
/** Ce qu'il faut lire, une fois décompressé, pour trouver la première fiche du jeu. */
const HEAD = 64;

export interface SwfFacts {
  /** Son poids, une fois décompressé. */
  size: number;
  /** Écrit avec le dernier langage de Flash (ActionScript 3, dès 2006). `undefined` : on ne sait pas. */
  modern?: boolean;
}

/** `undefined` : ce n'est pas un `.swf`, ou il est abîmé. */
export async function readSwf(file: Blob): Promise<SwfFacts | undefined> {
  const head = new DataView(await file.slice(0, 8).arrayBuffer());
  if (head.byteLength < 8 || file.size < 20) return undefined;
  const sign = String.fromCharCode(head.getUint8(0), head.getUint8(1), head.getUint8(2));
  if (!SIGN.test(sign)) return undefined;
  const size = head.getUint32(4, true);
  if (sign === 'FWS' && size > file.size) return undefined;
  // Le navigateur ne sait pas ouvrir un « ZWS » ; le lecteur, si.
  const body = sign === 'ZWS' ? undefined : sign === 'FWS' ? new Uint8Array(await file.slice(8, 8 + HEAD).arrayBuffer()) : await inflateHead(file.slice(8));
  if (sign === 'CWS' && !body) return undefined;
  const modern = body && isModern(body);
  return { size, ...(modern === undefined ? {} : { modern }) };
}

/** Les premiers octets d'un contenu compressé ; `undefined` s'il est abîmé. */
async function inflateHead(packed: Blob): Promise<Uint8Array | undefined> {
  const reader = packed.stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out = new Uint8Array(HEAD);
  let at = 0;
  try {
    while (at < HEAD) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, HEAD - at);
      out.set(part, at);
      at += part.length;
    }
  } catch {
    return undefined;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return out.subarray(0, at);
}

/** La fiche « FileAttributes », toujours la première depuis Flash 8, dit quel langage le jeu parle. */
function isModern(body: Uint8Array): boolean | undefined {
  // La taille de l'image (cinq bits disent combien en prend chaque côté), la cadence, le nombre d'images.
  const at = Math.ceil((5 + 4 * (body[0]! >> 3)) / 8) + 4;
  if (at + 7 > body.length) return undefined;
  const head = body[at]! | (body[at + 1]! << 8);
  // Une fiche dit sa longueur dans son en-tête, ou juste après (63).
  return head >> 6 === 69 ? Boolean(body[at + ((head & 63) === 63 ? 6 : 2)]! & 0x08) : false;
}

/**
 * Le jeu Flash caché dans un programme Windows : Flash savait en faire un `.exe`, avec le `.swf` à la fin,
 * puis une marque et sa longueur.
 */
export async function flashInProgram(program: Blob): Promise<Blob | undefined> {
  if (program.size < 16) return undefined;
  const end = new DataView(await program.slice(-8).arrayBuffer());
  const length = end.getUint32(4, true);
  if (end.getUint32(0, true) !== 0xfa123456 || length + 8 > program.size) return undefined;
  const game = program.slice(program.size - 8 - length, program.size - 8);
  return (await readSwf(game)) && game;
}

const EMBEDS = /(?:<embed\b[^>]*?\bsrc\s*=|<object\b[^>]*?\bdata\s*=|<param\b[^>]*?\bvalue\s*=|\bembedSWF\s*\(|new\s+SWFObject\s*\()\s*["']?(?:\.\/)?([^"'?#>]+?\.swf)\b/gi;

/** Le jeu Flash que montre une page d'autrefois. Une page qui apporte son propre lecteur, ou un jeu HTML5, reste une page. */
export function flashInPage(html: string, has: (path: string) => boolean): string | undefined {
  if (/ruffle|<canvas\b/i.test(html)) return undefined;
  return [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(EMBEDS)].map(([, path]) => path!).find(has);
}

/** Le `.swf` à ouvrir d'abord, parmi plusieurs : le plus près de la racine, puis celui qui a un nom d'accueil, puis le plus lourd. */
export function mainSwf(files: readonly { path: string; size: number }[]): string | undefined {
  const depth = (path: string) => path.split('/').length;
  const first = (path: string) => Number(/(?:^|\/)(?:index|main|game|jeu|start|loader|preloader)\.swf$/i.test(path));
  return files
    .filter((f) => /\.swf$/i.test(f.path))
    .sort((a, b) => depth(a.path) - depth(b.path) || first(b.path) - first(a.path) || b.size - a.size)[0]?.path;
}

export function flashNotes({ modern }: SwfFacts): CompatibilityNote[] {
  if (!modern) return [];
  return [{ level: 'info', text: 'Ce jeu parle le dernier langage de Flash (ActionScript 3), que son lecteur ne connaît pas encore en entier : quelques-uns de ces jeux s’arrêtent en route.' }];
}
