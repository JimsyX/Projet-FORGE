import { describe, expect, it } from 'vitest';
import { fromEdge, isNarrow } from '../src/screen-kit.ts';

const screen = (clientWidth: number, clientHeight: number) => ({ clientWidth, clientHeight });

describe('écrans de jeu (14o)', () => {
  it('reconnaît un écran étroit et assez haut', () => {
    // Un téléphone ou une tablette tenus droits, un écran partagé : le milieu se dégage des coins.
    for (const [w, h] of [[360, 740], [600, 960], [457, 412]] as const) expect(isNarrow(screen(w, h))).toBe(true);
    // Un téléphone couché, un pliable ouvert, un ordinateur, le petit aperçu d'une page : comme avant.
    for (const [w, h] of [[915, 412], [640, 640], [1280, 720], [366, 206]] as const) expect(isNarrow(screen(w, h))).toBe(false);
  });

  it('compte les distances depuis ce que l’appareil laisse visible', () => {
    expect(fromEdge('left', 16)).toBe('calc(16px + var(--game-left, 0px))');
  });
});
