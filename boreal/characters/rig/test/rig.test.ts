import { describe, expect, it } from 'vitest';
import { RigController, isPlanted, newGait, solveLeg, stepGait, type Skeleton } from '../src/index.ts';

const leg = { hipOffset: [0.09, 0, 0] as const, thigh: 0.43, shin: 0.42, footHeight: 0.08 };
const skeleton: Skeleton = { left: { ...leg, hipOffset: [-0.09, 0, 0] }, right: leg };
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('IK des jambes', () => {
  it('atteint la cible avec les bonnes longueurs d\'os', () => {
    const hip = [0, 0.9, 0] as const;
    const s = solveLeg(hip, [0.1, 0.1, 0.2], 0.43, 0.42, [0, 0, 1]);
    expect(s.stretched).toBe(false);
    expect(dist(s.foot, [0.1, 0.1, 0.2])).toBeLessThan(1e-6);
    expect(dist(hip, s.knee)).toBeCloseTo(0.43, 5);
    expect(dist(s.knee, s.foot)).toBeCloseTo(0.42, 5);
    expect(s.knee[2]).toBeGreaterThan(0.1);
  });
  it('jambe tendue, jamais plus longue que l\'os', () => {
    const s = solveLeg([0, 1, 0], [0, -2, 0], 0.43, 0.42, [0, 0, 1]);
    expect(s.stretched).toBe(true);
    expect(dist([0, 1, 0], s.foot)).toBeLessThanOrEqual(0.85);
  });
});

describe('foulée', () => {
  it('marche → course sans saut, à vitesse croissante', () => {
    let g = newGait();
    let prev = 0;
    for (let i = 0; i < 300; i++) {
      g = stepGait(g, 1 / 60, 4, 0.85);
      expect(g.run - prev).toBeLessThan(0.08);
      prev = g.run;
    }
    expect(g.run).toBeCloseTo(1, 1);
  });
  it('un pied porte plus longtemps en marchant qu\'en courant', () => {
    const count = (run: number) => Array.from({ length: 100 }, (_, i) => isPlanted(i / 100, 0, run)).filter(Boolean).length;
    expect(count(0)).toBeGreaterThan(count(1));
  });
});

describe('RigController', () => {
  it('un pied qui porte ne glisse pas (sol plat, personnage arrêté)', () => {
    const rig = new RigController(skeleton, () => 0);
    for (let i = 0; i < 30; i++) rig.step(1 / 60, [0, 0, 0], [0, 1], 0);
    const a = rig.anchor('left')!;
    for (let i = 0; i < 60; i++) rig.step(1 / 60, [0, 0, 0], [0, 1], 0);
    expect(dist(rig.anchor('left')!, a)).toBe(0);
  });
  it('les deux pieds restent sur le sol dans un escalier, et le bassin monte', () => {
    const stairs = (_x: number, z: number) => Math.max(0, Math.floor(z / 0.3) * 0.15);
    const rig = new RigController(skeleton, stairs);
    let last = rig.step(1 / 60, [0, 0, 0], [0, 1], 1.2);
    const startY = last.pelvis[1];
    let stretched = 0;
    for (let i = 0; i < 300; i++) {
      last = rig.step(1 / 60, [0, 0, i * 0.02], [0, 1], 1.2);
      if (last.legs.left.stretched || last.legs.right.stretched) stretched++;
    }
    expect(last.pelvis[1]).toBeGreaterThan(startY + 0.3);
    expect(stretched).toBe(0);
  });
  it('dans un tour, les deux pieds ne portent jamais ensemble en courant', () => {
    const rig = new RigController(skeleton, () => 0);
    let both = 0;
    for (let i = 0; i < 600; i++) {
      const f = rig.step(1 / 60, [0, 0, i * 0.05], [0, 1], 4);
      if (i > 240 && f.planted.left && f.planted.right) both++;
    }
    expect(both).toBe(0);
  });
});
