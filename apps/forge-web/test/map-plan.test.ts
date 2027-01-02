import { MAP_BLOCK, MAP_SIDE } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { around, cellAt, cellMiddle, isWall, startCell, START_WINDOW, toPlan, wallNear, within, zoomed } from '../src/views/map/plan.ts';

/** Deux pièces côte à côte (10..13 et 14..17), et un bloc dans la première. */
const cells = new Uint8Array(MAP_SIDE * MAP_SIDE);
for (let z = 10; z < 14; z++) for (let x = 10; x < 18; x++) cells[z * MAP_SIDE + x] = x < 14 ? 1 : 2;
cells[11 * MAP_SIDE + 11] = MAP_BLOCK;

describe('le plan au doigt', () => {
  it('du dessin aux cases, sans jamais sortir du plan', () => {
    expect(toPlan({ x: 20, z: 30, span: 10 }, 0.5, 0.25)).toEqual({ x: 25, z: 32.5 });
    expect(cellAt({ x: 25.9, z: 32.5 })).toEqual([25, 32]);
    expect(cellAt({ x: -3, z: 900 })).toEqual([0, 63]);
    expect(within({ x: -5, z: 60, span: 20 })).toEqual({ x: 0, z: 44, span: 20 });
  });

  it('le zoom garde le milieu et s’arrête au plan entier', () => {
    expect(zoomed(START_WINDOW, -1)).toEqual({ x: 26, z: 26, span: 12 });
    expect(zoomed(zoomed(START_WINDOW, -1), -1).span).toBe(12);
    expect(zoomed({ x: 30, z: 0, span: 32 }, 1)).toEqual({ x: 0, z: 0, span: 64 });
  });

  it('« Toute la carte » la montre en entier', () => {
    expect(around(undefined)).toEqual(START_WINDOW);
    const w = around([10, 10, 17, 13]);
    expect(w.x).toBeLessThan(10);
    expect(w.x + w.span).toBeGreaterThan(18);
    expect(around([0, 0, 63, 63])).toEqual({ x: 0, z: 0, span: 64 });
  });

  it('trouve le mur touché, même un peu à côté, jamais un bloc ni le milieu d’une pièce', () => {
    expect(wallNear(cells, { x: 14.2, z: 12.5 })).toEqual({ upright: true, x: 14, z: 12 });
    expect(wallNear(cells, { x: 12.5, z: 9.6 })).toEqual({ upright: false, x: 12, z: 10 });
    expect(wallNear(cells, { x: 16.5, z: 14.3 })).toEqual({ upright: false, x: 16, z: 14 });
    expect(wallNear(cells, { x: 16, z: 12 })).toBeNull();
    expect(isWall(cells, { upright: true, x: 11, z: 11 })).toBe(false);
    expect(wallNear(new Uint8Array(MAP_SIDE * MAP_SIDE), { x: 5, z: 5 })).toBeNull();
  });

  it('pose le héros dans la première pièce, jamais dans un bloc', () => {
    const cell = startCell({ cells })!;
    expect(cells[cell[1] * MAP_SIDE + cell[0]]).toBe(1);
    expect(startCell({ cells: new Uint8Array(MAP_SIDE * MAP_SIDE) })).toBeNull();
    expect(cellMiddle([32, 31])).toEqual([500, 0, -500]);
  });
});
