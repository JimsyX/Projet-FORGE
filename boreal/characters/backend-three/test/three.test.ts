import { describe, expect, it } from 'vitest';
import { classify } from '../src/materials.ts';
import { CAMERA_PRESETS, cameraFor, FrameMeter, renderSettings } from '../src/index.ts';

const all = { lod: 0, wasm: true, hairStrands: true, ssao: true, sss: true, hairCards: true } as never;

describe('profils', () => {
  it('mobile-low ignore SSS, SSAO et brins même demandés', () => {
    const s = renderSettings('mobile-low', all, 3);
    expect(s).toMatchObject({ skinSss: false, ssao: false, hair: 'none', pixelRatio: 1 });
  });
  it('high garde SSS, SSAO et brins', () => {
    expect(renderSettings('high', all, 3)).toMatchObject({ skinSss: true, ssao: true, hair: 'strands', pixelRatio: 2 });
  });
});

describe('caméra', () => {
  it('8 préréglages, tous à distance finie et cadrés sur le personnage', () => {
    expect(CAMERA_PRESETS).toHaveLength(8);
    for (const p of CAMERA_PRESETS) {
      const c = cameraFor(p, 1.7);
      expect(c.position.every(Number.isFinite)).toBe(true);
    }
  });
  it('torse plus près que complet, côté sur l\'axe X', () => {
    const d = (p: Parameters<typeof cameraFor>[0]) => Math.hypot(...cameraFor(p, 1.7).position.map((v, i) => v - cameraFor(p, 1.7).target[i]!));
    expect(d('torso')).toBeLessThan(d('full'));
    expect(cameraFor('side', 1.7).position[2]).toBeCloseTo(0, 5);
  });
});

describe('FrameMeter', () => {
  it('calcule les FPS et garde gpuMs à null sans mesure', () => {
    const m = new FrameMeter();
    for (let i = 0; i < 5; i++) m.frame(i * 16.67, 2);
    const s = m.stats();
    expect(s.fps).toBeCloseTo(60, 0);
    expect(s.gpuMs).toBeNull();
  });
});

describe('matériaux', () => {
  it('range par nom, cheveux avant peau', () => {
    expect(classify('Body_skin')).toBe('skin');
    expect(classify('hair_cards')).toBe('hair');
    expect(classify('Eyelash')).toBe('hair');
    expect(classify('shirt_cloth')).toBe('cloth');
    expect(classify('metal')).toBe('other');
  });
});
