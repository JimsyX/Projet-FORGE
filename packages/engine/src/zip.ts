/**
 * Un ZIP « rangé sans compression » (méthode 0), lu et écrit ici, sans bibliothèque (14g).
 *
 * En clair : un fichier `.forgejeu` est une boîte qui contient d'autres fichiers (la fiche du jeu,
 * les scènes, les modèles, les images, les sons), à la manière d'un dossier compressé. Les modèles,
 * images et sons sont déjà compressés : les recompresser ne gagnerait presque rien, et lire une
 * boîte sans compression est simple, rapide (même sur téléphone) et facile à vérifier.
 *
 * La lecture est stricte : tout est vérifié (signatures, tailles, noms, CRC) ou rien n'est pris.
 * Ce qui n'est pas prévu ici (compression, chiffrement, ZIP64, fichiers en plusieurs morceaux…)
 * est refusé. L'écriture est déterministe : les mêmes fichiers donnent les mêmes octets.
 */

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  /** Chemin dans la boîte, avec des « / » (ex. `scenes/main.forge-scene.json`). */
  path: string;
  bytes: Uint8Array;
}

export interface ZipLimits {
  maxEntries: number;
  maxTotalBytes: number;
  maxPathChars: number;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
/** 1er janvier 1980, 00:00 : la date la plus ancienne d'un ZIP (pas de date réelle : octets reproductibles). */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Le CRC-32 d'un contenu (celui des ZIP). */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Un chemin acceptable : des morceaux séparés par « / », sans « . » ni « .. », sans « \ », sans
 * caractère de contrôle, ni « : », ni chemin absolu. Les accents sont permis (noms de fichiers).
 */
export function isSafePath(path: string, maxChars: number): boolean {
  if (!path || [...path].length > maxChars) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\\:*?"<>|]/.test(path)) return false;
  return path.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..' && part.trim() === part);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Écrit une boîte ZIP sans compression. Les entrées gardent l'ordre donné. */
export function writeZip(entries: readonly ZipEntry[], limits: ZipLimits): Uint8Array {
  if (entries.length > limits.maxEntries) throw new ZipError(`trop de fichiers (${entries.length}, ${limits.maxEntries} au plus)`);
  const seen = new Set<string>();
  const items = entries.map((e) => {
    if (!isSafePath(e.path, limits.maxPathChars)) throw new ZipError(`nom de fichier refusé : ${e.path}`);
    if (seen.has(e.path)) throw new ZipError(`fichier en double : ${e.path}`);
    seen.add(e.path);
    return { name: encoder.encode(e.path), bytes: e.bytes, crc: crc32(e.bytes) };
  });
  const local = items.reduce((n, it) => n + 30 + it.name.length + it.bytes.length, 0);
  const central = items.reduce((n, it) => n + 46 + it.name.length, 0);
  const total = local + central + 22;
  if (total > limits.maxTotalBytes) throw new ZipError(`la boîte dépasserait ${Math.round(limits.maxTotalBytes / 1024 / 1024)} Mo`);

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let at = 0;
  const offsets: number[] = [];
  for (const it of items) {
    offsets.push(at);
    view.setUint32(at, LOCAL, true);
    view.setUint16(at + 4, 20, true);
    view.setUint16(at + 6, UTF8, true);
    view.setUint16(at + 8, 0, true);
    view.setUint16(at + 10, DOS_TIME, true);
    view.setUint16(at + 12, DOS_DATE, true);
    view.setUint32(at + 14, it.crc, true);
    view.setUint32(at + 18, it.bytes.length, true);
    view.setUint32(at + 22, it.bytes.length, true);
    view.setUint16(at + 26, it.name.length, true);
    view.setUint16(at + 28, 0, true);
    out.set(it.name, at + 30);
    out.set(it.bytes, at + 30 + it.name.length);
    at += 30 + it.name.length + it.bytes.length;
  }
  const cdStart = at;
  items.forEach((it, i) => {
    view.setUint32(at, CENTRAL, true);
    view.setUint16(at + 4, 20, true);
    view.setUint16(at + 6, 20, true);
    view.setUint16(at + 8, UTF8, true);
    view.setUint16(at + 10, 0, true);
    view.setUint16(at + 12, DOS_TIME, true);
    view.setUint16(at + 14, DOS_DATE, true);
    view.setUint32(at + 16, it.crc, true);
    view.setUint32(at + 20, it.bytes.length, true);
    view.setUint32(at + 24, it.bytes.length, true);
    view.setUint16(at + 28, it.name.length, true);
    // Champ supplémentaire, commentaire, disque, attributs : vides.
    view.setUint32(at + 42, offsets[i]!, true);
    out.set(it.name, at + 46);
    at += 46 + it.name.length;
  });
  view.setUint32(at, END, true);
  view.setUint16(at + 8, items.length, true);
  view.setUint16(at + 10, items.length, true);
  view.setUint32(at + 12, at - cdStart, true);
  view.setUint32(at + 16, cdStart, true);
  return out;
}

/** Lit une boîte ZIP sans compression ; tout est vérifié, ou {@link ZipError} est levée. */
export function readZip(bytes: Uint8Array, limits: ZipLimits): ZipEntry[] {
  if (bytes.length > limits.maxTotalBytes) throw new ZipError(`fichier trop lourd (${Math.round(limits.maxTotalBytes / 1024 / 1024)} Mo au plus)`);
  if (bytes.length < 22) throw new ZipError('fichier trop court');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);

  // La fin de la boîte : un commentaire éventuel la suit (65 535 octets au plus).
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(at) === END && at + 22 + u16(at + 20) === bytes.length) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipError('ce n’est pas une boîte ZIP');
  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== u16(end + 10)) throw new ZipError('boîte en plusieurs morceaux');
  const count = u16(end + 10);
  const cdSize = u32(end + 12);
  const cdStart = u32(end + 16);
  if (count > limits.maxEntries) throw new ZipError(`trop de fichiers (${limits.maxEntries} au plus)`);
  if (cdStart === 0xffffffff || cdSize === 0xffffffff || count === 0xffff) throw new ZipError('format ZIP64 non pris en charge');
  if (cdStart + cdSize > end) throw new ZipError('sommaire hors de la boîte');

  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  const ranges: [number, number][] = [];
  let at = cdStart;
  for (let i = 0; i < count; i++) {
    if (at + 46 > cdStart + cdSize || u32(at) !== CENTRAL) throw new ZipError(`sommaire abîmé (fichier n°${i + 1})`);
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const crc = u32(at + 16);
    const packed = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const extraLength = u16(at + 30);
    const commentLength = u16(at + 32);
    const offset = u32(at + 42);
    if (flags & 0x0001) throw new ZipError('fichier chiffré');
    if (flags & 0x0008) throw new ZipError('fichier écrit en plusieurs temps');
    if (method !== 0 || packed !== size) throw new ZipError('fichier compressé : seuls les fichiers rangés sans compression sont acceptés');
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > cdStart + cdSize) throw new ZipError('sommaire abîmé');
    let path: string;
    try {
      path = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    } catch {
      throw new ZipError('nom de fichier illisible');
    }
    if (!isSafePath(path, limits.maxPathChars)) throw new ZipError(`nom de fichier refusé : ${path.slice(0, 80)}`);
    if (seen.has(path)) throw new ZipError(`fichier en double : ${path}`);
    seen.add(path);

    // L'en-tête local doit dire la même chose que le sommaire.
    if (offset + 30 > cdStart || u32(offset) !== LOCAL) throw new ZipError(`en-tête abîmé : ${path}`);
    if (u16(offset + 8) !== 0 || u32(offset + 18) !== size || u32(offset + 22) !== size || u16(offset + 26) !== nameLength) throw new ZipError(`en-tête incohérent : ${path}`);
    const start = offset + 30 + nameLength + u16(offset + 28);
    const stop = start + size;
    if (stop > cdStart) throw new ZipError(`contenu hors de la boîte : ${path}`);
    for (const [a, b] of ranges) if (offset < b && a < stop) throw new ZipError(`contenus qui se chevauchent : ${path}`);
    ranges.push([offset, stop]);
    const content = bytes.subarray(start, stop);
    if (crc32(content) !== crc) throw new ZipError(`contenu abîmé (CRC) : ${path}`);
    entries.push({ path, bytes: content });
    at = next;
  }
  return entries;
}
