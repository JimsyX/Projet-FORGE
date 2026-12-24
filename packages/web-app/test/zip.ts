import { crc32, deflateRawSync } from 'node:zlib';

/** Fabrique un `.zip` d'essai, compressé ou non, et volontairement faux si on le demande. */
export interface Quirks {
  method?: number;
  size?: number;
  crc?: number;
  flags?: number;
}
type Content = string | Uint8Array;

export function packZip(files: Record<string, Content> | [path: string, content: Content, quirks?: Quirks][], options: { deflate?: boolean } = {}): Uint8Array {
  const list = Array.isArray(files) ? files : Object.entries(files).map(([path, content]) => [path, content] as [string, Content, Quirks?]);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [path, content, quirks = {}] of list) {
    const name = Buffer.from(path);
    const raw = Buffer.from(content as Uint8Array);
    const deflate = Boolean(options.deflate) && quirks.method === undefined;
    const data = deflate ? deflateRawSync(raw) : raw;
    const fields = { method: quirks.method ?? (deflate ? 8 : 0), size: quirks.size ?? raw.length, crc: quirks.crc ?? crc32(raw), flags: (quirks.flags ?? 0) | 0x0800 };
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(fields.flags, 2);
    common.writeUInt16LE(fields.method, 4);
    common.writeUInt32LE(fields.crc, 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(fields.size, 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, name, data]);
    const central = Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, Buffer.alloc(14), name]);
    central.writeUInt32LE(at, 42);
    locals.push(local);
    centrals.push(central);
    at += local.length;
  }
  const size = centrals.reduce((n, c) => n + c.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, ...centrals, end]));
}
