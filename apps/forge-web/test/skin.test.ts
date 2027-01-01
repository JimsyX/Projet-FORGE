import { PRESETS, type Recipe } from '@boreal/characters-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MadeSkin, SkinJob } from '../src/views/characters/skin-maker.ts';
import { createSkinService, type SkinWorker } from '../src/views/characters/skin-service.ts';
import type { SkinRequest } from '../src/views/characters/skin.worker.ts';
import { adviseQuality, measureSkin } from '../src/views/characters/skin-speed.ts';

const recipe = Object.values(PRESETS)[0] as unknown as { recipe?: Recipe };
const RECIPE = (recipe.recipe ?? recipe) as Recipe;
const JOB: SkinJob = { recipe: RECIPE, size: 8, jpeg: 0.8 };
const made = (n: number): MadeSkin => ({ color: new Uint8Array([n]), relief: new Uint8Array([n]), paint: 1, encode: 2 });

/** Un faux worker : garde ce qu'on lui demande, et répond quand on le dit. */
class FakeWorker implements SkinWorker {
  onmessage: SkinWorker['onmessage'] = null;
  onerror: SkinWorker['onerror'] = null;
  asked: SkinRequest[] = [];
  closed = false;
  postMessage(r: SkinRequest) {
    this.asked.push(r);
  }
  terminate() {
    this.closed = true;
  }
}

function service() {
  const workers: FakeWorker[] = [];
  const page = vi.fn(async () => made(9));
  const s = createSkinService(
    async (name) => new TextEncoder().encode(name),
    () => (workers.push(new FakeWorker()), workers.at(-1)!),
    () => page,
  );
  return { s, workers, page };
}
const soon = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.useRealTimers());

describe('La peau, calculée à côté de l’écran', () => {
  it('chaque image n’est envoyée au worker qu’une fois ; les réponses retrouvent leur demande', async () => {
    const { s, workers, page } = service();
    expect(s.place).toBeNull();
    const [a, b] = [s.make(JOB), s.make(JOB)];
    await soon();
    const [w] = workers as [FakeWorker];
    expect(w.asked.map((r) => r.files.length > 0)).toEqual([true, false]);
    w.onmessage!({ data: { id: w.asked[1]!.id, made: made(2) } });
    w.onmessage!({ data: { id: w.asked[0]!.id, made: made(1) } });
    expect([(await a).color[0], (await b).color[0]]).toEqual([1, 2]);
    expect(s.place).toBe('worker');
    expect(page).not.toHaveBeenCalled();
  });

  it('un worker qui ne sait pas dessiner, ou qui tombe : la page prend la suite, sans rien perdre', async () => {
    for (const fail of [(w: FakeWorker) => w.onmessage!({ data: { id: w.asked[0]!.id, problem: 'pas de dessin' } }), (w: FakeWorker) => w.onerror!(new Error('arrêt'))]) {
      const { s, workers, page } = service();
      const both = Promise.all([s.make(JOB), s.make(JOB)]);
      await soon();
      fail(workers[0]!);
      expect((await both).map((m) => m.color[0])).toEqual([9, 9]);
      expect(workers[0]!.closed).toBe(true);
      expect(s.place).toBe('page');
      await s.make(JOB);
      expect(workers).toHaveLength(1);
      expect(page).toHaveBeenCalledTimes(3);
    }
  });

  it('aucun worker sur cet appareil : la page fait le calcul', async () => {
    const s = createSkinService(async () => new Uint8Array(1), () => null, () => async () => made(9));
    expect((await s.make(JOB)).color[0]).toBe(9);
  });

  it('un worker muet n’attend pas pour toujours', async () => {
    vi.useFakeTimers();
    const { s, workers } = service();
    const waiting = s.make(JOB);
    await vi.advanceTimersByTimeAsync(20_001);
    expect((await waiting).color[0]).toBe(9);
    expect(workers[0]!.closed).toBe(true);
  });

  it('quitter l’écran rend la mémoire ; en revenant, un worker neuf reçoit de nouveau les images', async () => {
    const { s, workers, page } = service();
    const lost = s.make(JOB);
    await soon();
    s.close();
    await expect(lost).rejects.toThrow('fermé');
    expect(page).not.toHaveBeenCalled();
    expect(workers[0]!.closed).toBe(true);
    void s.make(JOB);
    await soon();
    expect(workers[1]!.asked[0]!.files.length).toBeGreaterThan(0);
  });
});

describe('Mesurer la peau sur l’appareil', () => {
  it('la première fois, qui ouvre les photos, ne compte pas ; on garde la valeur du milieu', async () => {
    let clock = 0;
    const costs = [900, 100, 400, 120, 5000, 700, 600, 650];
    const speeds = await measureSkin(async () => ((clock += costs.shift()!), made(1)), RECIPE, () => clock);
    expect(speeds.map((s) => [s.quality, s.ms])).toEqual([['leger', 120], ['standard', 650]]);
  });

  it('conseille la plus belle qualité qui reste agréable', () => {
    const speeds = (leger: number, standard: number) => [{ quality: 'leger' as const, ms: leger, paint: 0, encode: 0 }, { quality: 'standard' as const, ms: standard, paint: 0, encode: 0 }];
    expect(adviseQuality(speeds(60, 300))).toBe('standard');
    expect(adviseQuality(speeds(200, 900))).toBe('leger');
    expect(adviseQuality(speeds(900, 3000))).toBe('leger');
  });
});
