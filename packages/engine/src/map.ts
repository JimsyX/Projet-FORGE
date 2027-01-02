/**
 * La carte d'une scène (étape 2 du créateur de cartes) : des pièces et des arènes dessinées au doigt.
 *
 * En clair : la page dessine un plan et envoie des rectangles de cases d'un mètre ; le moteur en tire les murs,
 * les portes et les fenêtres, et revérifie tout. Dans une scène, la carte est un petit texte (quelques dizaines
 * d'octets en base 64) : la page la garde et la rend telle quelle, sans jamais la modifier elle-même.
 */

/** Une carte rangée (`engine-map`), en base 64. */
export type MapData = string;
/** La même limite que le moteur (engine-map : MAX_FILE_BYTES). */
export const MAX_MAP_BYTES = 32 * 1024;

/** Une case du plan, de 0 à 63 : d'ouest en est, puis du nord au sud. */
export type MapCell = readonly [x: number, z: number];
/** Le côté du plan, en cases d'un mètre ; la case 32 commence au centre de la scène. */
export const MAP_SIDE = 64;
/** Ce que vaut une case : vide, le numéro d'une pièce (1 à 62) ou un bloc plein. */
export const MAP_EMPTY = 0;
export const MAP_BLOCK = 63;

export type MapOpening = 'door' | 'window' | 'gap';
export const MAP_OPENINGS: readonly { id: MapOpening; label: string; hint: string }[] = [
  { id: 'door', label: 'Porte', hint: 'Touche un mur : on y passe debout.' },
  { id: 'window', label: 'Fenêtre', hint: 'Touche un mur : on voit à travers, on ne passe pas.' },
  { id: 'gap', label: 'Passage', hint: 'Touche un mur : il disparaît à cet endroit.' },
];

export type MapStarter = 'room' | 'home' | 'arena' | 'halls';
export const MAP_STARTERS: readonly { id: MapStarter; label: string; hint: string }[] = [
  { id: 'room', label: 'Une pièce', hint: 'Une porte, deux fenêtres.' },
  { id: 'home', label: 'Un logement', hint: 'Plusieurs pièces reliées.' },
  { id: 'arena', label: 'Une arène', hint: 'Une grande salle et des abris.' },
  { id: 'halls', label: 'Des couloirs', hint: 'Un petit labyrinthe.' },
];

/** La hauteur des murs, en millimètres. */
export const MAP_HEIGHT = { min: 500, max: 6000, step: 100 } as const;

/** Le bord d'une case : `upright`, le mur à l'ouest de la case (x, z) ; sinon, celui au nord. */
export interface MapEdge {
  upright: boolean;
  x: number;
  z: number;
}

/** Un ordre sur la carte. Les rectangles vont d'une case à l'autre, bouts compris. */
export type MapOp =
  | { kind: 'room' | 'block' | 'erase'; from: MapCell; to: MapCell }
  | ({ kind: 'open'; opening?: MapOpening } & MapEdge)
  | { kind: 'paint'; room: number; floor: string; wall: string }
  | { kind: 'height'; height: number };

/** Le plan à dessiner. */
export interface MapPlan {
  side: number;
  /** La hauteur des murs (mm). */
  height: number;
  /** `side × side` cases, ligne par ligne. */
  cells: Uint8Array;
  /** Les couleurs de chaque pièce ; la pièce n° 1 est la première. */
  rooms: { floor: string; wall: string }[];
  openings: ({ opening: MapOpening } & MapEdge)[];
  /** Les cases occupées, bouts compris : ouest, nord, est, sud. */
  bounds: [number, number, number, number];
}

const MAGIC = 'FMAP';

/** Une carte qui peut en être une (le moteur vérifie le reste en l'ouvrant) ; `null` sinon. */
export function checkMap(value: unknown): MapData | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > Math.ceil(MAX_MAP_BYTES / 3) * 4) return null;
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = atob(value);
  // Une seule écriture possible : le même texte une fois relu.
  return bytes.startsWith(MAGIC) && bytes.length <= MAX_MAP_BYTES && btoa(bytes) === value ? value : null;
}

export const mapToBytes = (map: MapData): Uint8Array => Uint8Array.from(atob(map), (c) => c.charCodeAt(0));
export const mapFromBytes = (bytes: Uint8Array): MapData => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

/** La place qu'occupe une carte, en mètres dans la scène : sert à cadrer l'image. */
export function mapExtent({ bounds: [x0, z0, x1, z1], height, side }: Pick<MapPlan, 'bounds' | 'height' | 'side'>): { min: [number, number, number]; max: [number, number, number] } {
  const half = side / 2;
  return { min: [x0 - half, 0, z0 - half], max: [x1 + 1 - half, height / 1000, z1 + 1 - half] };
}

/** Les ordres que l'éditeur envoie. Chacun est une étape à annuler. */
export interface MapApi {
  /** Trace un ordre. `more` : le doigt n'est pas levé, le prochain ordre remplacera celui-ci. `false` : rien n'a changé. */
  draw(op: MapOp, more?: boolean): boolean;
  /** Abandonne le tracé en cours. */
  cancel(): void;
  /** Remplace la carte par une carte prête ; `null` : plus de carte. */
  starter(id: MapStarter | null): boolean;
  /** Tous les murs coupés, pour voir dedans. */
  lowWalls(low: boolean): void;
  plan(): MapPlan | null;
}
