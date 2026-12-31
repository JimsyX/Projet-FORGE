import { mobileDevice } from '../../engine.ts';

/** Le niveau de détail des images de la peau : léger pour les appareils sans GPU puissant, détaillé pour les autres. */
export const QUALITIES = {
  leger: { label: 'Léger', size: 512, rough: 256, jpeg: 0.82 },
  standard: { label: 'Standard', size: 1024, rough: 512, jpeg: 0.9 },
  detaille: { label: 'Détaillé', size: 1024, rough: 512, jpeg: 0.97 },
} as const;
export type Quality = keyof typeof QUALITIES;

const KEY = 'forge.characters.quality';

/** Sans choix de l'utilisateur : léger sur mobile ou machine modeste, standard ailleurs. */
export function automaticQuality(): Quality {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number });
  const modest = (nav?.hardwareConcurrency ?? 8) <= 4 || (nav?.deviceMemory ?? 8) <= 4;
  return mobileDevice || modest ? 'leger' : 'standard';
}

export function currentQuality(): Quality {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    if (saved && Object.hasOwn(QUALITIES, saved)) return saved as Quality;
  } catch {
    /* stockage indisponible : le choix automatique suffit */
  }
  return automaticQuality();
}

export function saveQuality(quality: Quality): void {
  try {
    globalThis.localStorage?.setItem(KEY, quality);
  } catch {
    /* ignoré : le choix vaut pour cette session seulement */
  }
  current = quality;
}
let current: Quality | null = null;
export const qualityNow = (): Quality => (current ??= currentQuality());
