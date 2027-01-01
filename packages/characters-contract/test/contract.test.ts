import { describe, expect, it } from 'vitest';
import { chooseBackend, licenseCoverage, effectiveProfile, loadRenderer, pickLod, validateManifest, type CharacterManifest } from '../src/index.ts';

const profile = { wasm: 'auto', hairStrands: false, ssao: false, sss: false } as const;
const manifest = (): CharacterManifest => ({
  schemaVersion: 1,
  id: 'lea',
  name: 'Léa',
  adult: true,
  renderer: 'auto',
  gltf: {
    lods: [
      { level: 0, path: 'lea.lod0.glb', maxTriangles: 40000 },
      { level: 2, path: 'lea.lod2.glb', maxTriangles: 4000 },
    ],
    textures: { format: 'ktx2', fallback: 'webp' },
  },
  profile: 'high',
  profiles: {
    'mobile-low': { ...profile, lod: 2, wasm: false },
    balanced: { ...profile, lod: 1, hairCards: true },
    high: { ...profile, lod: 0, hairStrands: 'budget', ssao: true, sss: true },
  },
  anatomyOverlay: null,
  budgets: { cpuMsPerFrame: 2, effortEstimatorMs: 0.2 },
  licenses: [{ asset: 'corps.bin', spdx: 'CC0-1.0', source: 'makehuman', attributionRequired: false, commercialSafe: true }],
});
const errors = (m: unknown, o?: { standardBuild?: boolean }) => {
  const v = validateManifest(m, o);
  return v.ok ? [] : v.errors;
};

describe('character.manifest.json', () => {
  it('accepte un manifeste complet', () => expect(errors(manifest())).toEqual([]));

  it('refuse les chemins qui sortent du dossier et les non-GLB', () => {
    const m = manifest();
    m.gltf.lods[0]!.path = '../x.glb';
    m.gltf.lods[1]!.path = 'x.gltf';
    expect(errors(m)).toHaveLength(2);
  });

  it('mobile-low n\'autorise ni WASM ni brins GPU', () => {
    const m = manifest();
    m.profiles['mobile-low'].wasm = 'auto';
    expect(errors(m).join()).toMatch(/mobile-low/);
  });

  it('plafonne l\'estimateur d\'effort à 0,2 ms', () => {
    const m = manifest();
    m.budgets.effortEstimatorMs = 0.5;
    expect(errors(m).join()).toMatch(/0,2 ms/);
  });

  it('un build standard refuse l\'overlay anatomique et les licences non sûres', () => {
    const m = manifest();
    m.anatomyOverlay = { path: 'anatomy/muscles.glb', spdx: 'CC-BY-SA-4.0' };
    m.licenses.push({ asset: 'muscles.glb', spdx: 'CC-BY-SA-4.0', source: 'z-anatomy', attributionRequired: true, commercialSafe: false });
    expect(errors(m)).toEqual([]);
    expect(errors(m, { standardBuild: true })).toHaveLength(2);
  });

  it('refuse un personnage non adulte', () => expect(errors({ ...manifest(), adult: false }).join()).toMatch(/adult/));
});

describe('choix du moteur et du niveau', () => {
  it('auto : Three.js sans GPU, wgpu avec GPU ; le choix explicite prime', () => {
    expect(chooseBackend('auto', { hasGpu: false, lowEnd: false })).toBe('three');
    expect(chooseBackend('auto', { hasGpu: true, lowEnd: false })).toBe('wgpu');
    expect(chooseBackend('auto', { hasGpu: true, lowEnd: true })).toBe('three');
    expect(chooseBackend('wgpu', { hasGpu: false, lowEnd: true })).toBe('wgpu');
  });

  it('un appareil modeste est ramené à mobile-low', () => {
    expect(effectiveProfile(manifest(), { hasGpu: false, lowEnd: true }).name).toBe('mobile-low');
    expect(effectiveProfile(manifest(), { hasGpu: true, lowEnd: false }).name).toBe('high');
  });

  it('pickLod prend le niveau le plus proche', () => {
    expect(pickLod(manifest(), 1)).toBe('lea.lod2.glb');
    expect(pickLod(manifest(), 0)).toBe('lea.lod0.glb');
  });

  it('ne charge que le moteur choisi, et échoue clairement s\'il manque', async () => {
    let loaded = '';
    const fake = (name: string) => async () => {
      loaded += name;
      return async () => ({ backend: name }) as never;
    };
    await loadRenderer('three', { hasGpu: true, lowEnd: false }, { three: fake('three'), wgpu: fake('wgpu') }, {} as never);
    expect(loaded).toBe('three');
    await expect(loadRenderer('wgpu', { hasGpu: true, lowEnd: false }, { three: fake('three') }, {} as never)).rejects.toThrow(/wgpu/);
  });
});

describe('couverture des licences', () => {
  const entry = (asset: string) => ({ asset, spdx: 'CC0-1.0', source: 'x', attributionRequired: false, commercialSafe: true });
  it('signale un fichier sans licence et un motif inutile', () => {
    const got = licenseCoverage([entry('data/images/peau-*'), entry('ready/*.glb')], ['data/images/peau-a.jpg', 'data/images/nouveau.png', 'data/x/peau-b.jpg']);
    expect(got).toEqual({ uncovered: ['data/images/nouveau.png', 'data/x/peau-b.jpg'], unused: ['ready/*.glb'] });
  });
});
