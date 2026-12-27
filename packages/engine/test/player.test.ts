import { describe, expect, it } from 'vitest';
import { EditorGestures, FRAME_MARGIN, frameScene, KEPT_WIDTH, neededWidth, sceneCorners, sceneMiddle, viewOnly, waitForModels, type AssetInfo, type EditorObject } from '../src/index.ts';

const object = (extra: Partial<EditorObject> = {}): EditorObject => ({ id: 1, name: 'Cube', kind: 'cube', position: [0, 0, 0], yaw: 0, size: [1000, 1000, 1000], color: '#e07a5f', ...extra });

/** Une caméra imitée : elle regarde le point (0 ; 0,3 ; 0) depuis l'axe Z, à `distance` mètres, dans ses limites. */
function camera(distance = 8, limits: [number, number] = [2, 32], aspect = 16 / 9) {
  const tan = Math.tan((45 * Math.PI) / 360);
  const cam = {
    distance,
    zooms: [] as number[],
    project(x: number, y: number, z: number) {
      const depth = cam.distance - z;
      if (depth <= 0.01) return null;
      return { x: x / depth / (tan * aspect), y: (y - 0.3) / depth / tan };
    },
    zoom(factor: number) {
      cam.zooms.push(factor);
      cam.distance = Math.min(limits[1], Math.max(limits[0], cam.distance * factor));
    },
  };
  return cam;
}
const fitsIn = (cam: ReturnType<typeof camera>, objects: EditorObject[], margin = FRAME_MARGIN) =>
  sceneCorners(objects).every(([x, y, z]) => {
    const p = cam.project(x, y, z);
    return p !== null && Math.abs(p.x) <= margin && Math.abs(p.y) <= margin;
  });

describe('lecteur universel (14g)', () => {
  it('les gestes du lecteur ne bougent que la caméra : rien ne se choisit ni ne se déplace', () => {
    const calls: string[] = [];
    const target = viewOnly({ orbit: (dx, dy) => calls.push(`orbit ${dx} ${dy}`), zoom: (f) => calls.push(`zoom ${f}`) });
    const gestures = new EditorGestures(target, () => ({ width: 400, height: 300 }), () => 'move');
    // Un toucher : rien n'est choisi.
    gestures.down({ id: 1, x: 200, y: 150 });
    gestures.up({ id: 1, x: 200, y: 150 });
    expect(target.selection()).toBeNull();
    // Glisser : la caméra tourne.
    gestures.down({ id: 1, x: 200, y: 150 });
    gestures.move({ id: 1, x: 240, y: 150 });
    gestures.up({ id: 1, x: 240, y: 150 });
    // Pincer : elle se rapproche ; la molette, même avec Maj, ne change que le zoom.
    gestures.down({ id: 1, x: 200, y: 150 });
    gestures.down({ id: 2, x: 200, y: 110 });
    gestures.move({ id: 2, x: 200, y: 90 });
    gestures.up({ id: 2, x: 200, y: 90 });
    gestures.up({ id: 1, x: 200, y: 150 });
    gestures.wheel(100, true);
    expect(calls[0]).toBe('orbit 40 0');
    expect(calls.filter((c) => c.startsWith('zoom'))).toHaveLength(2);
    expect(calls.every((c) => c.startsWith('orbit') || c.startsWith('zoom'))).toBe(true);
    expect(target.begin(1, 'move', { x: 0, y: 0 })).toBe(false);
  });

  it('prend la boîte de chaque objet, posé sur sa base, quelle que soit sa rotation', () => {
    const corners = sceneCorners([object({ position: [2000, 500, 0], size: [2000, 1000, 0], yaw: 45 })]);
    expect(corners).toHaveLength(8);
    expect(Math.min(...corners.map((c) => c[1]))).toBeCloseTo(0.5);
    expect(Math.max(...corners.map((c) => c[1]))).toBeCloseTo(1.5);
    expect(Math.max(...corners.map((c) => c[0]))).toBeCloseTo(3);
    expect(sceneCorners([])).toEqual([]);
  });

  it('cadre la scène : recule tant qu’elle dépasse, s’approche tant qu’elle tient', () => {
    // Une grande scène : la caméra recule, et tout tient.
    const wide = [object({ position: [-6000, 0, 0] }), object({ id: 2, position: [6000, 0, 0] })];
    const far = camera();
    const steps = frameScene(far, wide);
    expect(steps).toBeGreaterThan(0);
    expect(far.zooms.every((f) => f > 1)).toBe(true);
    expect(fitsIn(far, wide)).toBe(true);
    // Une petite chaise : la caméra s'approche, sans rien couper.
    const chair = [object({ size: [450, 900, 450] })];
    const near = camera();
    frameScene(near, chair);
    expect(near.distance).toBeLessThan(8);
    expect(fitsIn(near, chair)).toBe(true);
    // Toujours la même vue pour la même scène.
    const again = camera();
    frameScene(again, chair);
    expect(again.distance).toBe(near.distance);
    // Rien à cadrer, ou une scène plus grande que le recul permis : on s'arrête.
    expect(frameScene(camera(), [])).toBe(0);
    const huge = camera(8, [2, 10]);
    expect(frameScene(huge, [object({ position: [-90_000, 0, 0] }), object({ id: 2, position: [90_000, 0, 0] })])).toBe(24);
    expect(huge.distance).toBe(10);
  });

  it('attend les modèles du jeu, et dit ceux que l’appareil n’a pas pu lire', async () => {
    const status: Record<number, AssetInfo['status']> = { 1: 'loading', 2: 'loading' };
    let waits = 0;
    const engine = {
      stopped: false,
      assetInfo: (id: number) => (id in status ? ({ id, status: status[id] } as AssetInfo) : null),
    };
    const report = await waitForModels(engine, [{ id: 1, name: 'maison.glb' }, { id: 2, name: 'abime.glb' }, { id: 3, name: 'perdu.glb' }], 10_000, async () => {
      waits++;
      if (waits === 2) status[1] = 'ready';
      if (waits === 3) status[2] = 'failed';
    });
    expect(waits).toBe(3);
    expect(report).toEqual({ ready: 1, failed: ['abime.glb', 'perdu.glb'] });
    // Trop long : on n'attend plus.
    const slow = await waitForModels({ stopped: false, assetInfo: (id) => ({ id, status: 'loading' }) as AssetInfo }, [{ id: 1, name: 'lent.glb' }], -1, async () => undefined);
    expect(slow).toEqual({ ready: 0, failed: ['lent.glb'] });
  });

  it('mesure la largeur dont la scène a besoin (14o) : d’un carré à toute l’image 16:9', () => {
    const width = (objects: EditorObject[]) => {
      const cam = camera();
      frameScene(cam, objects);
      return { cam, needed: neededWidth(cam, objects) };
    };
    // Un seul cube au milieu : un carré suffit. Une longue rangée : toute la largeur.
    expect(width([object()]).needed).toBe(KEPT_WIDTH.min);
    const row = [-6, -3, 0, 3, 6].map((x, i) => object({ id: i + 1, position: [x * 1000, 0, 0] }));
    const { cam, needed } = width(row);
    expect(needed).toBeGreaterThan(1.3);
    expect(needed).toBeLessThanOrEqual(KEPT_WIDTH.max);
    // Sur un écran de cette forme, les objets du bord arrivent juste à la marge.
    const edge = Math.max(...row.flatMap((o) => [-500, 500].map((d) => Math.abs(cam.project((o.position[0] + d) / 1000, 0, 0.5)!.x))));
    expect((edge * KEPT_WIDTH.max) / needed).toBeCloseTo(FRAME_MARGIN);
  });

  it('une caméra fixe (14p-2) vise le milieu de ce qu’on voit, mesuré comme c’est posé', () => {
    expect(sceneMiddle([])).toEqual([0, 0, 0]);
    const tall = object({ position: [2000, 1000, -3000], size: [1000, 4000, 1000] });
    expect(sceneMiddle([tall])).toEqual([2, 3, -3]);
    // Un long mur tourné de 45° : son milieu ne bouge pas, et il compte pour ce qu'il occupe.
    const wall = object({ id: 2, position: [0, 0, 0], size: [10000, 1000, 200], yaw: 45 });
    const [x, y, z] = sceneMiddle([wall]);
    expect([x, z].map((n) => Math.abs(n) < 1e-9)).toEqual([true, true]);
    expect(y).toBe(0.5);
  });

  it('la largeur gardée suit la rotation de chaque objet, et reste prudente si un objet est derrière la caméra', () => {
    // Un long mur vu par le bout prend peu de place ; tourné d'un quart de tour, il la prend toute.
    const wall = object({ size: [12000, 500, 200] });
    const cam = camera(10);
    expect(neededWidth(cam, [{ ...wall, yaw: 90 }])).toBe(KEPT_WIDTH.min);
    expect(neededWidth(cam, [wall])).toBeGreaterThan(1.5);
    expect(neededWidth(cam, [object(), object({ id: 2, position: [0, 0, 20000] })])).toBe(KEPT_WIDTH.max);
    expect(neededWidth(cam, [object({ position: [90000, 0, 0] })])).toBe(KEPT_WIDTH.max);
  });
});
