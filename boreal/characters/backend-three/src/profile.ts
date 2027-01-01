import type { ProfileSettings, QualityProfileName } from '@eco/characters-contract';

export interface RenderSettings {
  lod: number;
  pixelRatio: number;
  shadowMapSize: number;
  anisotropy: number;
  skinSss: boolean;
  ssao: boolean;
  hair: 'none' | 'cards' | 'strands';
}

const BY_PROFILE = {
  'mobile-low': { maxPixelRatio: 1, shadowMapSize: 512, anisotropy: 1 },
  balanced: { maxPixelRatio: 1.5, shadowMapSize: 1024, anisotropy: 4 },
  high: { maxPixelRatio: 2, shadowMapSize: 2048, anisotropy: 8 },
} as const;

/** Ce que le rendu applique pour un profil. `mobile-low` n'a jamais ni SSS, ni SSAO, ni brins, même si le manifeste le demande. */
export function renderSettings(name: QualityProfileName, profile: ProfileSettings, devicePixelRatio = 1): RenderSettings {
  const base = BY_PROFILE[name];
  const low = name === 'mobile-low';
  return {
    lod: profile.lod,
    pixelRatio: Math.max(0.5, Math.min(devicePixelRatio, base.maxPixelRatio)),
    shadowMapSize: base.shadowMapSize,
    anisotropy: base.anisotropy,
    skinSss: !low && profile.sss,
    ssao: !low && profile.ssao,
    hair: low ? 'none' : profile.hairStrands ? 'strands' : profile.hairCards ? 'cards' : 'none',
  };
}
