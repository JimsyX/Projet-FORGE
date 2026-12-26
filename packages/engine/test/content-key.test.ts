import { describe, expect, it } from 'vitest';
import { contentKey } from '../src/index.ts';

describe('la clé de contenu (14p)', () => {
  it('est la même que dans le moteur', () => {
    // Le même exemple est vérifié en Rust (engine-assets : hash.rs).
    expect(contentKey(new TextEncoder().encode('bonjour'))).toBe('d8ae06f8843879a9-7');
    expect(contentKey(new Uint8Array(16))).toBe('75ab5f6ca1f5be90-10');
  });

  it('ne dépend que du contenu', () => {
    const inside = new Uint8Array(40).fill(9);
    inside.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 5);
    expect(contentKey(inside.subarray(5, 16))).toBe(contentKey(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11)));
    expect(contentKey(new Uint8Array(0))).not.toBe(contentKey(new Uint8Array(1)));
    expect(contentKey(new Uint8Array(8))).toMatch(/^[0-9a-f]{16}-8$/);
  });
});
