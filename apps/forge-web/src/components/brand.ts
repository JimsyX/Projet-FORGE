/**
 * La marque de Forge (identité visuelle choisie le 19/12/2026) : l'enclume « Vif, de haut en bas »,
 * sur une tuile noire. La braise en haut (l'étincelle orange), l'acier trempé en bas (le socle
 * turquoise) ; le dégradé passe par l'or et un vert clair pour rester lumineux.
 *
 * Ce dessin est la seule source de la marque : l'icône de l'onglet (`public/favicon.svg`) et les
 * sources des icônes de l'application (`apps/forge-desktop/src-tauri/icons/source/`) le reprennent
 * à l'identique, ce que vérifie `apps/forge-web/test/brand.test.ts`.
 */

/** Le dessin, dans un carré de 64 × 64 : la table, le corps, le socle, puis l'étincelle. */
export const ANVIL_PATH =
  'M6 18H50Q56 18 56 24V26H20Q12 26 6 18Z M24 26H40V32Q40 36 46 38V42H18V38Q24 36 24 32Z M16.5 44H47.5Q50 44 50 46.5V49.5Q50 52 47.5 52H16.5Q14 52 14 49.5V46.5Q14 44 16.5 44Z M44 3 Q45.2 7.8 50 9 Q45.2 10.2 44 15 Q42.8 10.2 38 9 Q42.8 7.8 44 3Z';

/** Le dégradé, de haut (y = 14) en bas (y = 52) : l'étincelle, au-dessus, reste orange. */
export const ANVIL_GRADIENT = { y1: 14, y2: 52 } as const;
export const ANVIL_STOPS: ReadonlyArray<readonly [offset: number, color: string]> = [
  [0, '#FF7A1A'],
  [0.3, '#FF8C1A'],
  [0.5, '#FFB020'],
  [0.62, '#E8D23A'],
  [0.78, '#9EDB6A'],
  [1, '#40C4AA'],
];

/** La tuile : un noir plus profond que le fond de Forge, pour que l'enclume ressorte partout. */
export const TILE_COLOR = '#050506';
/** La part de la tuile qu'occupe le dessin de 64 × 64. */
export const ANVIL_SCALE = 0.64;
