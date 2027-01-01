/** Les 52 formes du visage d'ARKit : la norme que BoréalFX expose (`manifest.blendshapes.standard = 'arkit-52'`). */
export const ARKIT_52 = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
] as const;
export type ArkitShape = (typeof ARKIT_52)[number];

/** ICT-FaceKit sépare en « _L » et « _R » deux formes qu'ARKit garde d'un seul bloc. */
const MERGED = new Set(['browInnerUp', 'cheekPuff']);

/** Le nom ARKit d'une forme d'ICT-FaceKit (`eyeBlink_L` → `eyeBlinkLeft`), ou `undefined` si elle n'existe pas dans ARKit. */
export function ictToArkit(name: string): ArkitShape | undefined {
  const side = /^(.+)_([LR])$/.exec(name);
  const base = side ? side[1]! : name;
  const candidate = side && !MERGED.has(base) ? `${base}${side[2] === 'L' ? 'Left' : 'Right'}` : base;
  return (ARKIT_52 as readonly string[]).includes(candidate) ? (candidate as ArkitShape) : undefined;
}

export interface ArkitCoverage {
  /** Formes ARKit qu'aucune forme de la source ne fournit. */
  missing: ArkitShape[];
  /** Formes de la source sans équivalent ARKit : écartées de l'export. */
  dropped: string[];
  /** Formes ARKit fournies par plusieurs formes de la source (fusionnées). */
  merged: ArkitShape[];
}

export function arkitCoverage(sourceNames: readonly string[]): ArkitCoverage {
  const seen = new Map<ArkitShape, number>();
  const dropped: string[] = [];
  for (const name of sourceNames) {
    const arkit = ictToArkit(name);
    if (arkit) seen.set(arkit, (seen.get(arkit) ?? 0) + 1);
    else dropped.push(name);
  }
  return { missing: ARKIT_52.filter((n) => !seen.has(n)), dropped, merged: [...seen].filter(([, n]) => n > 1).map(([n]) => n) };
}

/** Poids ARKit d'un jeu de poids ICT : les formes fusionnées prennent la plus forte des deux moitiés. */
export function ictWeightsToArkit(weights: Readonly<Record<string, number>>): Partial<Record<ArkitShape, number>> {
  const out: Partial<Record<ArkitShape, number>> = {};
  for (const [name, w] of Object.entries(weights)) {
    const arkit = ictToArkit(name);
    if (arkit) out[arkit] = Math.max(out[arkit] ?? 0, Math.min(1, Math.max(0, w)));
  }
  return out;
}
