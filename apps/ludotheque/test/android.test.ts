import { describe, expect, it } from 'vitest';
import { parseEdges } from '../src/android.ts';

describe('bords cachés par l’appareil (14o-2)', () => {
  it('lit « haut droite bas gauche », comme MainActivity.java l’écrit', () => {
    expect(parseEdges('0.0 0.0 24.0 49.5')).toEqual([0, 0, 24, 49.5]);
  });

  it('un lecteur plus ancien, ou un texte abîmé, ne cache rien', () => {
    expect(parseEdges(undefined)).toEqual([0, 0, 0, 0]);
    expect(parseEdges('')).toEqual([0, 0, 0, 0]);
    expect(parseEdges('NaN -4 Infinity')).toEqual([0, 0, 0, 0]);
  });
});
