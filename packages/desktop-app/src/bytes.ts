/** Un refus expliqué : la phrase est faite pour l'utilisateur. */
export class DesktopAppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopAppError';
  }
}

export const utf8 = (text: string) => new TextEncoder().encode(text);

export function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

export const u16 = (...values: number[]) => {
  const bytes = new Uint8Array(values.length * 2);
  values.forEach((v, i) => new DataView(bytes.buffer).setUint16(i * 2, v, true));
  return bytes;
};
export const u32 = (...values: number[]) => {
  const bytes = new Uint8Array(values.length * 4);
  values.forEach((v, i) => new DataView(bytes.buffer).setUint32(i * 4, v, true));
  return bytes;
};

export const alignUp = (n: number, to: number) => Math.ceil(n / to) * to;
/** Les mêmes octets, complétés par des zéros jusqu'à un multiple de `to`. */
export const padded = (bytes: Uint8Array, to: number) => concat(bytes, new Uint8Array(alignUp(bytes.length, to) - bytes.length));
