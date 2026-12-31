import { describe, expect, it } from 'vitest';
import { isNewer, matchesManifest, parseManifest, systemOf } from '../src/self-update.ts';

const commit = 'a'.repeat(40);
const good = { system: 'ubuntu', version: '0.0.42', build: 42, commit, file: 'forge-ubuntu.deb', sha256: 'b'.repeat(64), bytes: 1234 };

describe('mise à jour de Forge sans GitHub', () => {
  it('lit une fiche valable', () => {
    expect(parseManifest(JSON.stringify(good))).toEqual(good);
  });

  it('refuse une fiche incohérente en entier', () => {
    for (const bad of [{ ...good, version: '0.0.41' }, { ...good, commit: 'xyz' }, { ...good, sha256: 'b'.repeat(63) }, { ...good, file: '../forge.deb' }, { ...good, system: 'windows' }, { ...good, bytes: 0 }]) {
      expect(() => parseManifest(JSON.stringify(bad))).toThrow();
    }
    expect(() => parseManifest('pas du json')).toThrow();
    expect(() => parseManifest('null')).toThrow();
  });

  it('ne propose pas deux fois la même construction', () => {
    const m = parseManifest(JSON.stringify(good));
    expect(isNewer(m, commit)).toBe(false);
    expect(isNewer(m, 'c'.repeat(40))).toBe(true);
    expect(isNewer(m, '')).toBe(true);
  });

  it('ne prend un installateur que si son empreinte et sa taille sont celles de la fiche', () => {
    const m = parseManifest(JSON.stringify(good));
    expect(matchesManifest(m, { digest: 'B'.repeat(64), bytes: 1234 })).toBe(true);
    expect(matchesManifest(m, { digest: 'c'.repeat(64), bytes: 1234 })).toBe(false);
    expect(matchesManifest(m, { digest: 'b'.repeat(64), bytes: 1 })).toBe(false);
  });

  it('reconnaît les systèmes qui ont un installateur', () => {
    expect(systemOf('Mozilla/5.0 (Linux; Android 14)')).toBe('android');
    expect(systemOf('Mozilla/5.0 (X11; Linux x86_64)')).toBe('ubuntu');
    expect(systemOf('Mozilla/5.0 (Windows NT 10.0; Win64)')).toBeNull();
  });
});
