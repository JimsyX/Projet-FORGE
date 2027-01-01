import { describe, expect, it } from 'vitest';
import { EffortEstimator, MuscleOverlay, RigController, type Skeleton } from '../src/index.ts';

const leg = { hipOffset: [0.09, 0, 0] as const, thigh: 0.43, shin: 0.42, footHeight: 0.08 };
const skeleton: Skeleton = { left: { ...leg, hipOffset: [-0.09, 0, 0] }, right: leg };

function run(speed: number, frames: number, onFrame?: () => void) {
  const rig = new RigController(skeleton, () => 0);
  const est = new EffortEstimator({ mass: 70 });
  let last = est.step(1 / 60, rig.step(1 / 60, [0, 0, 0], [0, 1], speed), { left: [-0.09, 0.9, 0], right: [0.09, 0.9, 0] });
  for (let i = 1; i < frames; i++) {
    const f = rig.step(1 / 60, [0, 0, i * speed / 60], [0, 1], speed);
    const hips = { left: [-0.09, f.pelvis[1], f.pelvis[2]] as const, right: [0.09, f.pelvis[1], f.pelvis[2]] as const };
    onFrame?.();
    last = est.step(1 / 60, f, hips);
  }
  return last;
}

describe('estimateur d\'effort', () => {
  it('reste entre 0 et 1, et les correctifs de volume suivent l\'effort', () => {
    const f = run(4, 300);
    for (const side of ['left', 'right'] as const)
      for (const m of ['glutes', 'quadriceps', 'hamstrings', 'calves'] as const) {
        expect(f.effort[side][m]).toBeGreaterThanOrEqual(0);
        expect(f.effort[side][m]).toBeLessThanOrEqual(1);
        expect(f.volume[side][m]).toBeCloseTo(f.effort[side][m] * 0.12, 6);
      }
  });
  it('travaille plus en courant qu\'à l\'arrêt', () => {
    const total = (f: ReturnType<typeof run>) => Object.values(f.effort.left).reduce((a, b) => a + b, 0) + Object.values(f.effort.right).reduce((a, b) => a + b, 0);
    expect(total(run(4, 300))).toBeGreaterThan(total(run(0, 300)));
  });
  it('tient le budget de 0,2 ms par image', () => {
    const rig = new RigController(skeleton, () => 0);
    const est = new EffortEstimator({ mass: 70 });
    const frames = Array.from({ length: 2000 }, (_, i) => rig.step(1 / 60, [0, 0, i * 0.05], [0, 1], 3));
    const hips = { left: [-0.09, 0.9, 0] as const, right: [0.09, 0.9, 0] as const };
    for (let i = 0; i < 200; i++) est.step(1 / 60, frames[i]!, hips);
    const start = performance.now();
    for (const f of frames) est.step(1 / 60, f, hips);
    expect((performance.now() - start) / frames.length).toBeLessThan(0.2);
  });
  it('l\'affichage Muscles/Os est éteint par défaut', () => {
    const overlay = new MuscleOverlay();
    const f = run(1, 10);
    expect(overlay.read(f)).toBeNull();
    overlay.enabled = true;
    expect(overlay.read(f)).toBe(f);
  });
});
