/**
 * Le style graphique d'une image (14k-1) et celui d'une scène de jeu (14k-2).
 *
 * En clair : le style change la façon de dessiner, jamais les objets ni la partie. Gardé avec la
 * scène, il suit le jeu partout : l'éditeur, « ▶ Jouer », Boreal et l'application Android.
 */

/** Les effets d'image (engine-render : PostEffect) : le noir et blanc (14c) et les styles graphiques (14k-1). */
export type EffectId = 'aucun' | 'anime' | 'crayonne' | 'comics' | 'realiste' | 'noir-et-blanc';
export const EFFECTS: readonly { id: EffectId; label: string; hint: string }[] = [
  { id: 'aucun', label: 'Aucun', hint: 'L’image normale du moteur.' },
  { id: 'anime', label: 'Animé', hint: 'Lumière en aplats, couleurs franches et trait fin, comme un dessin animé.' },
  { id: 'crayonne', label: 'Crayonné', hint: 'Sur du papier : crayon de couleur, hachures dans l’ombre, contour repassé à la mine.' },
  { id: 'comics', label: 'Comics', hint: 'Couleurs vives, trame de points dans l’ombre et trait épais, comme une bande dessinée.' },
  { id: 'realiste', label: 'Réaliste', hint: 'Ombres du soleil, reflets selon la matière, lumière du ciel et creux plus sombres.' },
  { id: 'noir-et-blanc', label: 'Noir et blanc', hint: 'Toutes les couleurs deviennent des gris.' },
];
export const isEffectId = (id: string): id is EffectId => EFFECTS.some((e) => e.id === id);

/** Le style d'une scène. Une scène sans style n'en a pas du tout : elle s'écrit comme avant 14k-2. */
export interface SceneLook {
  style: Exclude<EffectId, 'aucun'>;
  /** En pour cent, entier, de 1 à 100 (à 0 %, il n'y a pas de style). */
  intensity: number;
}

/** Le style choisi et son intensité en pour cent → ce que la scène garde (rien sans style ou à 0 %). */
export function lookOf(style: EffectId, percent: number): SceneLook | undefined {
  const intensity = Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0;
  return style === 'aucun' || intensity === 0 ? undefined : { style, intensity };
}

/** Vérifie le style lu dans un fichier : exactement un style connu et une intensité, sinon `null`. */
export function checkLook(value: unknown): SceneLook | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { style, intensity, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof style !== 'string' || !isEffectId(style) || style === 'aucun') return null;
  if (typeof intensity !== 'number' || !Number.isInteger(intensity) || intensity < 1 || intensity > 100) return null;
  return { style, intensity };
}

/** « Comics 80 % », pour l'écran et le journal. */
export const lookLabel = (look: SceneLook): string => `${EFFECTS.find((e) => e.id === look.style)?.label ?? look.style} ${look.intensity} %`;

/** Donne au moteur le style d'une scène (ou l'image normale, sans style). */
export function applyLook(engine: { setEffect(id: EffectId, intensity: number): void }, look: SceneLook | undefined): void {
  if (look) engine.setEffect(look.style, look.intensity / 100);
  else engine.setEffect('aucun', 1);
}
