import { openBrotli } from './brotli.ts';

/**
 * Lire un `.zip` fait ailleurs (l'ordinateur, le téléphone, GitHub), avec ses fichiers compressés.
 *
 * Le `.forgejeu` a son propre lecteur, plus strict (packages/engine/src/zip.ts) : c'est Forge qui l'écrit.
 * Ici, le fichier vient de n'importe où : tout est vérifié (tailles, noms, contenu), et rien n'est pris
 * si quelque chose cloche. Les fichiers sont lus un par un, sans garder tout le `.zip` en mémoire.
 */
export class ArchiveError extends Error {
  override name = 'ArchiveError';
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

/** La somme de contrôle des ZIP. Écrite ici : la boîte est protégée (Core), elle ne s'appuie sur rien que Forge puisse changer lui-même. */
function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

export interface ArchiveLimits {
  maxBytes: number;
  maxFiles: number;
  /** Le poids de tous les fichiers, une fois décompressés. */
  maxUnpacked: number;
}

export interface ArchiveFile {
  path: string;
  /** Sa taille, une fois décompressé. */
  size: number;
  /** Lit et vérifie ce fichier. */
  read(): Promise<Uint8Array>;
}

const MIB = 1024 * 1024;
/** Ce qu'un projet web peut peser. */
export const WEB_APP_LIMITS: ArchiveLimits = { maxBytes: 150 * MIB, maxFiles: 5000, maxUnpacked: 250 * MIB };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

const megabytes = (bytes: number) => `${Math.round(bytes / MIB)} Mo`;

/** Un nom sûr, avec des « / » ; refuse ce qui sortirait du dossier. */
function safePath(raw: string): string {
  const path = raw.replaceAll('\\', '/');
  // eslint-disable-next-line no-control-regex
  if (!path || path.length > 400 || path.startsWith('/') || /[\u0000-\u001f\u007f]/.test(path) || /^[A-Za-z]:/.test(path) || path.split('/').some((part) => part === '..' || part === '.')) {
    throw new ArchiveError(`nom de fichier refusé : ${raw.slice(0, 80)}`);
  }
  return path;
}

async function inflate(packed: Blob, size: number, path: string, format: CompressionFormat = 'deflate-raw'): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new ArchiveError('cet appareil ne sait pas décompresser un .zip : mets à jour son navigateur');
  const out = new Uint8Array(size);
  let at = 0;
  const reader = packed.stream().pipeThrough(new DecompressionStream(format)).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Un fichier qui grossit plus que prévu (« bombe ») est arrêté là.
      if (at + value.length > size) throw new ArchiveError(`fichier plus gros qu’annoncé : ${path}`);
      out.set(value, at);
      at += value.length;
    }
  } catch (e) {
    void reader.cancel().catch(() => undefined);
    throw e instanceof ArchiveError ? e : new ArchiveError(`fichier abîmé : ${path}`);
  }
  if (at !== size) throw new ArchiveError(`fichier incomplet : ${path}`);
  return out;
}

/**
 * Un fichier déjà compressé pour l'hébergeur (« jeu.wasm.br », « jeu.data.gz »), rendu tel que le navigateur le
 * recevrait : l'hébergeur annonce la compression, et le navigateur la défait. Ici, personne n'est là pour l'annoncer.
 */
export async function unpackServed(bytes: Uint8Array, path: string, max: number): Promise<Uint8Array> {
  const tooBig = () => new ArchiveError(`trop lourd une fois ouvert (${megabytes(WEB_APP_LIMITS.maxUnpacked)} au plus)`);
  if (/\.gz$/i.test(path)) {
    // Les quatre derniers octets d'un « .gz » disent sa taille.
    const size = bytes.length < 18 ? 0 : new DataView(bytes.buffer, bytes.byteOffset).getUint32(bytes.length - 4, true);
    if (size > max) throw tooBig();
    return inflate(new Blob([bytes as BlobPart]), size, path, 'gzip');
  }
  const { DecompressStream, BrotliStreamResultCode: Code } = await openBrotli();
  // Un « .br » ne dit pas sa taille : on l'ouvre morceau par morceau, et on s'arrête s'il grossit sans fin.
  const broken = () => new ArchiveError(`fichier abîmé : ${path}`);
  const stream = new DecompressStream();
  const parts: Uint8Array[] = [];
  let size = 0;
  let at = 0;
  try {
    for (;;) {
      const step = stream.decompress(bytes.subarray(at, at + MIB), MIB);
      const { buf, code } = step;
      at += step.input_offset;
      step.free();
      size += buf.length;
      if (size > max) throw tooBig();
      parts.push(buf);
      if (code === Code.ResultSuccess) break;
      if (code === Code.NeedsMoreInput && at >= bytes.length) throw broken();
    }
  } catch (e) {
    throw e instanceof ArchiveError ? e : broken();
  } finally {
    stream.free();
  }
  const out = new Uint8Array(size);
  let to = 0;
  for (const part of parts) {
    out.set(part, to);
    to += part.length;
  }
  return out;
}

/** La fin d'un `.zip`, qui dit où est son sommaire ; un commentaire peut la suivre (65 535 octets au plus). */
async function findEnd(zip: Blob): Promise<{ tail: DataView; end: number; tailStart: number } | undefined> {
  const tailStart = Math.max(0, zip.size - 22 - 0xffff);
  const tail = new DataView(await zip.slice(tailStart).arrayBuffer());
  for (let end = tail.byteLength - 22; end >= 0; end--) {
    if (tail.getUint32(end, true) === END && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength) return { tail, end, tailStart };
  }
  return undefined;
}

/** Le `.zip` collé à la fin d'un programme : c'est ainsi que LÖVE fait un `.exe` d'un jeu. */
export async function zipInProgram(program: Blob): Promise<Blob | undefined> {
  const found = await findEnd(program);
  if (!found) return undefined;
  const { tail, end, tailStart } = found;
  // Ses adresses comptent depuis son début à lui, sauf si un outil les a corrigées.
  const before = tailStart + end - tail.getUint32(end + 12, true) - tail.getUint32(end + 16, true);
  return before < 0 ? undefined : program.slice(before);
}

/** Le sommaire d'un `.zip` : ses fichiers (sans les dossiers), chacun prêt à être lu. */
export async function openArchive(zip: Blob, limits: ArchiveLimits): Promise<ArchiveFile[]> {
  if (zip.size > limits.maxBytes) throw new ArchiveError(`fichier trop lourd (${megabytes(limits.maxBytes)} au plus)`);
  const bytesAt = async (start: number, end: number) => new DataView(await zip.slice(start, end).arrayBuffer());

  const found = await findEnd(zip);
  if (!found) throw new ArchiveError('ce n’est pas un .zip');
  const { tail, end, tailStart } = found;
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) !== 0 || tail.getUint16(end + 8, true) !== count) throw new ArchiveError('.zip en plusieurs morceaux');
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) throw new ArchiveError('.zip d’un format trop grand (ZIP64)');
  if (count > limits.maxFiles) throw new ArchiveError(`trop de fichiers (${count}, ${limits.maxFiles} au plus)`);
  if (start + size > tailStart + end) throw new ArchiveError('sommaire abîmé');

  const list = await bytesAt(start, start + size);
  const files: ArchiveFile[] = [];
  const seen = new Set<string>();
  let unpacked = 0;
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > list.byteLength || list.getUint32(at, true) !== CENTRAL) throw new ArchiveError('sommaire abîmé');
    const flags = list.getUint16(at + 8, true);
    const method = list.getUint16(at + 10, true);
    const crc = list.getUint32(at + 16, true);
    const packed = list.getUint32(at + 20, true);
    const full = list.getUint32(at + 24, true);
    const nameLength = list.getUint16(at + 28, true);
    const offset = list.getUint32(at + 42, true);
    const next = at + 46 + nameLength + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > list.byteLength) throw new ArchiveError('sommaire abîmé');
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
    at = next;
    if (/[\\/]$/.test(name)) continue;
    const path = safePath(name);
    if (flags & 1) throw new ArchiveError(`fichier protégé par un mot de passe : ${path}`);
    if (method !== 0 && method !== 8) throw new ArchiveError(`compression inconnue : ${path}`);
    if (method === 0 && packed !== full) throw new ArchiveError(`fichier abîmé : ${path}`);
    if (seen.has(path)) throw new ArchiveError(`fichier en double : ${path}`);
    seen.add(path);
    unpacked += full;
    if (unpacked > limits.maxUnpacked) throw new ArchiveError(`trop lourd une fois ouvert (${megabytes(limits.maxUnpacked)} au plus)`);
    files.push({
      path,
      size: full,
      read: async () => {
        const head = await bytesAt(offset, offset + 30);
        if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new ArchiveError(`fichier abîmé : ${path}`);
        const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const content = zip.slice(from, from + packed);
        if (content.size !== packed) throw new ArchiveError(`fichier incomplet : ${path}`);
        const bytes = method === 8 ? await inflate(content, full, path) : new Uint8Array(await content.arrayBuffer());
        if (crc32(bytes) !== crc) throw new ArchiveError(`fichier abîmé : ${path}`);
        return bytes;
      },
    });
  }
  return files;
}

/** Le même contenu en plus petit, ou `undefined` si l'appareil ne sait pas compresser ou n'y gagne rien. */
async function deflate(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  if (typeof CompressionStream === 'undefined') return undefined;
  try {
    const packed = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return packed.length < bytes.length ? packed : undefined;
  } catch {
    // Un navigateur qui connaît la compression, mais pas cette forme-là.
    return undefined;
  }
}

/**
 * Glisse un fichier dans un `.zip` sans relire ni recopier les autres. S'il y en avait déjà un de ce nom, il prend
 * le nom `aside`, aussi long : seul le sommaire change.
 */
export async function slipInto(zip: Blob, path: string, aside: string, bytes: Uint8Array): Promise<Blob> {
  const found = await findEnd(zip);
  if (!found || aside.length !== path.length) throw new ArchiveError('ce n’est pas un .zip');
  const { tail, end } = found;
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const list = new Uint8Array(await zip.slice(start, start + size).arrayBuffer());
  const view = new DataView(list.buffer);
  for (let at = 0; at + 46 <= size; at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)) {
    const name = list.subarray(at + 46, at + 46 + view.getUint16(at + 28, true));
    if (new TextDecoder().decode(name) === path) name.set(new TextEncoder().encode(aside));
  }
  const added = await writeArchive([{ path, bytes }]);
  const near = new DataView(added.buffer);
  const its = added.length - 22;
  const [itsSize, itsStart] = [near.getUint32(its + 12, true), near.getUint32(its + 16, true)];
  near.setUint32(itsStart + 42, start, true);
  const count = tail.getUint16(end + 10, true) + 1;
  near.setUint16(its + 8, count, true);
  near.setUint16(its + 10, count, true);
  near.setUint32(its + 12, size + itsSize, true);
  near.setUint32(its + 16, start + itsStart, true);
  return new Blob([zip.slice(0, start), added.subarray(0, itsStart), list, added.subarray(itsStart)] as BlobPart[]);
}

/** Écrit un `.zip`, dans l'ordre donné. Sans date : les mêmes fichiers donnent les mêmes octets. */
export async function writeArchive(files: readonly { path: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let at = 0;
  for (const { path, bytes } of files) {
    const name = new TextEncoder().encode(safePath(path));
    const packed = await deflate(bytes);
    const data = packed ?? bytes;
    // Ce que les deux fiches d'un fichier (devant lui, et dans le sommaire) ont en commun.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x0800, true);
    common.setUint16(4, packed ? 8 : 0, true);
    common.setUint16(8, (1 << 5) | 1, true);
    common.setUint32(10, crc32(bytes), true);
    common.setUint32(14, data.length, true);
    common.setUint32(18, bytes.length, true);
    common.setUint16(22, name.length, true);
    const local = new Uint8Array(30 + name.length);
    new DataView(local.buffer).setUint32(0, LOCAL, true);
    local.set(new Uint8Array(common.buffer), 4);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const view = new DataView(central.buffer);
    view.setUint32(0, CENTRAL, true);
    view.setUint16(4, 20, true);
    central.set(new Uint8Array(common.buffer), 6);
    view.setUint32(42, at, true);
    central.set(name, 46);
    locals.push(local, data);
    centrals.push(central);
    at += local.length + data.length;
  }
  const size = centrals.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let to = 0;
  for (const part of [...locals, ...centrals, new Uint8Array(end.buffer)]) {
    out.set(part, to);
    to += part.length;
  }
  return out;
}
