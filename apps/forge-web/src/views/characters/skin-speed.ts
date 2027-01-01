/** La vitesse de la peau, mesurée sur l'appareil de l'utilisateur : le seul endroit où elle compte. */
import type { Recipe } from '@boreal/characters-core';
import type { MadeSkin, SkinJob } from './skin-maker.ts';
import { QUALITIES, type Quality } from './quality.ts';

export interface SkinSpeed {
  quality: Quality;
  /** Millisecondes, une fois les photos ouvertes : ce que coûte un réglage. */
  ms: number;
  paint: number;
  encode: number;
}

const TURNS = 3;
/** Au-delà, on attend sa peau après chaque réglage. */
export const COMFORT_MS = 500;
const MEASURED = ['leger', 'standard'] as const satisfies readonly Quality[];

const middle = (values: number[]): number => Math.round([...values].sort((a, b) => a - b)[values.length >> 1]!);

/** Mesure chaque qualité trois fois, après une première fois qui ouvre les photos. */
export async function measureSkin(make: (job: SkinJob) => Promise<MadeSkin>, recipe: Recipe, now: () => number = () => performance.now()): Promise<SkinSpeed[]> {
  const speeds: SkinSpeed[] = [];
  for (const quality of MEASURED) {
    const { size, jpeg } = QUALITIES[quality];
    const seen: { ms: number; made: MadeSkin }[] = [];
    for (let turn = 0; turn <= TURNS; turn++) {
      const start = now();
      const made = await make({ recipe, size, jpeg });
      if (turn) seen.push({ ms: now() - start, made });
    }
    speeds.push({ quality, ms: middle(seen.map((s) => s.ms)), paint: middle(seen.map((s) => s.made.paint)), encode: middle(seen.map((s) => s.made.encode)) });
  }
  return speeds;
}

/** La plus belle qualité qui reste agréable ici. */
export const adviseQuality = (speeds: readonly SkinSpeed[]): Quality => [...speeds].reverse().find((s) => s.ms <= COMFORT_MS)?.quality ?? 'leger';

/** La plus longue pause de l'écran pendant un travail (millisecondes) ; 0 si l'écran est caché. */
export async function longestPause(work: () => Promise<unknown>): Promise<number> {
  let [last, longest, running] = [0, 0, true];
  const frame = (at: number) => {
    if (last) longest = Math.max(longest, at - last);
    last = at;
    if (running) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  try {
    await work();
  } finally {
    running = false;
  }
  return Math.round(longest);
}
