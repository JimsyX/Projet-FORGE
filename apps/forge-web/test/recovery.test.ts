import { describe, expect, it, vi } from 'vitest';
import { isChunkError, reloadOnce } from '../src/recovery.ts';

const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('reprise après une mise à jour', () => {
  it('reconnaît un fichier de page introuvable, dans les trois navigateurs', () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Docs-ab12.js'))).toBe(true);
    expect(isChunkError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkError(new TypeError('Cannot read properties of undefined'))).toBe(false);
  });

  it('recharge une fois, puis dit qu’il ne le refera pas avant une minute', () => {
    const store = memory();
    const reload = vi.fn();
    expect(reloadOnce(store, 1_000_000, reload)).toBe(true);
    expect(reloadOnce(store, 1_030_000, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnce(store, 1_061_000, reload)).toBe(true);
  });

  it('ne recharge pas s’il ne peut pas se souvenir de l’avoir fait (aucune boucle)', () => {
    const reload = vi.fn();
    const broken = { getItem: () => null, setItem: () => { throw new Error('plein'); } };
    expect(reloadOnce(broken, 5_000_000, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
