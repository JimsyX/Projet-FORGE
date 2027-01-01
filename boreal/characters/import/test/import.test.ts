import { describe, expect, it } from 'vitest';
import { ARKIT_52, arkitCoverage, ictToArkit, ictWeightsToArkit, planImport, SOURCES } from '../src/index.ts';

describe('ARKit 52', () => {
  it('compte 52 formes sans doublon', () => expect(new Set(ARKIT_52).size).toBe(52));

  it('traduit les noms d\'ICT-FaceKit', () => {
    expect(ictToArkit('eyeBlink_L')).toBe('eyeBlinkLeft');
    expect(ictToArkit('mouthSmile_R')).toBe('mouthSmileRight');
    expect(ictToArkit('jawOpen')).toBe('jawOpen');
    expect(ictToArkit('browInnerUp_L')).toBe('browInnerUp');
    expect(ictToArkit('cheekPuff_R')).toBe('cheekPuff');
    expect(ictToArkit('inconnu_L')).toBeUndefined();
  });

  it('rend compte des formes manquantes, écartées et fusionnées', () => {
    const got = arkitCoverage(['browInnerUp_L', 'browInnerUp_R', 'jawOpen', 'machin']);
    expect(got.merged).toEqual(['browInnerUp']);
    expect(got.dropped).toEqual(['machin']);
    expect(got.missing).toHaveLength(50);
  });

  it('fusionne les poids par le maximum, bornés à [0, 1]', () => {
    expect(ictWeightsToArkit({ browInnerUp_L: 0.2, browInnerUp_R: 0.6, jawOpen: 3, eyeBlink_L: -1 })).toEqual({ browInnerUp: 0.6, jawOpen: 1, eyeBlinkLeft: 0 });
  });
});

describe('porte de licence de l\'import', () => {
  const req = (source: string, input: string) => ({ source, input, asset: 'data/x' });

  it('accepte une source CC0 ou MIT vérifiée', () => {
    expect(planImport(req('makehuman', 'corps.glb'))).toMatchObject({ ok: true, license: { spdx: 'CC0-1.0', attributionRequired: false } });
    expect(planImport(req('ict-facekit', 'face.obj'))).toMatchObject({ ok: true, license: { spdx: 'MIT', attributionRequired: true } });
  });

  it('refuse GNM tant qu\'il n\'a pas été vérifié, et le format inconnu', () => {
    expect(planImport(req('gnm-head', 'gnm_head.npz'))).toMatchObject({ ok: false, reason: expect.stringContaining('non relue') });
    expect(planImport(req('mpfb2', 'script.py'))).toMatchObject({ ok: false, reason: expect.stringContaining('format') });
    expect(planImport(req('z-anatomy', 'muscles.glb'))).toMatchObject({ ok: false });
  });

  it('aucune source n\'est en CC BY-SA ni copyleft côté données', () => {
    for (const s of SOURCES) expect(['CC0-1.0', 'MIT', 'Apache-2.0'], s.id).toContain(s.assetSpdx);
  });
});
