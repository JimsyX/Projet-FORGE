/** Tout ce que les bases d'un projet peuvent garder. */
export const BASES_LIMIT = 50 * 1024 * 1024;
/** Et en combien de bases. */
export const MAX_BASES = 50;

/** Le poids d'une valeur gardée dans une base, à peu près, en octets. */
export function weigh(value: unknown): number {
  let total = 0;
  const seen = new Set<object>();
  const left: unknown[] = [value];
  while (left.length) {
    const v = left.pop();
    total += 8;
    if (typeof v === 'string') total += v.length * 2;
    if (typeof v !== 'object' || v === null || seen.has(v)) continue;
    seen.add(v);
    if (v instanceof ArrayBuffer) total += v.byteLength;
    // Un morceau de mémoire est gardé avec toute la mémoire dont il vient.
    else if (ArrayBuffer.isView(v)) left.push(v.buffer);
    else if (v instanceof Blob) total += v.size;
    else if (v instanceof Map) for (const pair of v) left.push(...pair);
    else if (v instanceof Set) for (const item of v) left.push(item);
    else if (Array.isArray(v)) for (const item of v) left.push(item);
    else for (const [name, item] of Object.entries(v)) left.push(name, item);
  }
  return total;
}
