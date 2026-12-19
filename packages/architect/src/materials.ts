/**
 * Les matières et les couleurs que l'IA architecte connaît. Une matière donne une couleur (sRGB,
 * `#rrggbb`), un aspect métallique, une rugosité (0 : lisse et brillant, 1 : mat) et, pour le
 * verre, une transparence.
 */

export interface Material {
  id: string;
  label: string;
  /** Mots qui la désignent (normalisés, au singulier). */
  words: readonly string[];
  color: string;
  metallic: number;
  roughness: number;
  /** 1 : opaque. */
  alpha?: number;
  /** Une matière qui éclaire (ampoule). */
  glow?: boolean;
}

export const MATERIALS: readonly Material[] = [
  { id: 'bois', label: 'bois', words: ['bois', 'boise', 'boisee'], color: '#a87444', metallic: 0, roughness: 0.75 },
  { id: 'chene', label: 'chêne', words: ['chene'], color: '#b48a57', metallic: 0, roughness: 0.75 },
  { id: 'pin', label: 'pin', words: ['pin'], color: '#d8b98a', metallic: 0, roughness: 0.75 },
  { id: 'hetre', label: 'hêtre', words: ['hetre'], color: '#c9a27a', metallic: 0, roughness: 0.75 },
  { id: 'noyer', label: 'noyer', words: ['noyer'], color: '#6b4a32', metallic: 0, roughness: 0.7 },
  { id: 'acajou', label: 'acajou', words: ['acajou', 'merisier'], color: '#7a3b2a', metallic: 0, roughness: 0.7 },
  { id: 'bambou', label: 'bambou', words: ['bambou', 'rotin', 'osier'], color: '#d8c27a', metallic: 0, roughness: 0.8 },
  { id: 'metal', label: 'métal', words: ['metal', 'metallique', 'fer', 'acier', 'fonte'], color: '#8f959c', metallic: 0.9, roughness: 0.4 },
  { id: 'inox', label: 'inox', words: ['inox', 'aluminium', 'alu', 'chrome'], color: '#c8ccd0', metallic: 1, roughness: 0.25 },
  { id: 'laiton', label: 'laiton', words: ['laiton', 'bronze'], color: '#c9a44c', metallic: 1, roughness: 0.35 },
  { id: 'cuivre', label: 'cuivre', words: ['cuivre'], color: '#b87333', metallic: 1, roughness: 0.35 },
  { id: 'or', label: 'or', words: ['or'], color: '#d4af37', metallic: 1, roughness: 0.25 },
  { id: 'verre', label: 'verre', words: ['verre', 'vitre', 'transparent', 'transparente'], color: '#cfe8f0', metallic: 0, roughness: 0.05, alpha: 0.35 },
  { id: 'plastique', label: 'plastique', words: ['plastique', 'resine', 'pvc'], color: '#e6e6e6', metallic: 0, roughness: 0.45 },
  { id: 'tissu', label: 'tissu', words: ['tissu', 'textile', 'coton', 'laine', 'velours', 'lin', 'toile'], color: '#8a8f99', metallic: 0, roughness: 0.95 },
  { id: 'cuir', label: 'cuir', words: ['cuir', 'simili'], color: '#6b3e26', metallic: 0, roughness: 0.55 },
  { id: 'pierre', label: 'pierre', words: ['pierre', 'granit', 'roche'], color: '#9b9b94', metallic: 0, roughness: 0.9 },
  { id: 'marbre', label: 'marbre', words: ['marbre'], color: '#e7e4df', metallic: 0, roughness: 0.25 },
  { id: 'brique', label: 'brique', words: ['brique'], color: '#a4553c', metallic: 0, roughness: 0.9 },
  { id: 'beton', label: 'béton', words: ['beton', 'ciment'], color: '#a7a6a1', metallic: 0, roughness: 0.95 },
  { id: 'enduit', label: 'enduit', words: ['enduit', 'crepi', 'platre'], color: '#e8dcc4', metallic: 0, roughness: 0.95 },
  { id: 'tuile', label: 'tuiles', words: ['tuile'], color: '#a6482e', metallic: 0, roughness: 0.85 },
  { id: 'ardoise', label: 'ardoise', words: ['ardoise'], color: '#4a4f57', metallic: 0, roughness: 0.8 },
  { id: 'ceramique', label: 'céramique', words: ['ceramique', 'porcelaine', 'faience'], color: '#f2f0eb', metallic: 0, roughness: 0.3 },
  { id: 'feuillage', label: 'feuillage', words: ['feuillage', 'feuille'], color: '#3f8a3a', metallic: 0, roughness: 0.9 },
  { id: 'lumiere', label: 'lumière', words: ['lumiere', 'ampoule'], color: '#fff3c4', metallic: 0, roughness: 0.5, glow: true },
];

export const MATERIAL_IDS: ReadonlySet<string> = new Set(MATERIALS.map((m) => m.id));
export const materialById = (id: string): Material | undefined => MATERIALS.find((m) => m.id === id);

export interface NamedColor {
  id: string;
  label: string;
  words: readonly string[];
  color: string;
}

export const COLORS: readonly NamedColor[] = [
  { id: 'rouge', label: 'rouge', words: ['rouge'], color: '#c0392b' },
  { id: 'bordeaux', label: 'bordeaux', words: ['bordeaux'], color: '#6d1a2a' },
  { id: 'orange', label: 'orange', words: ['orange', 'orangee'], color: '#e8792b' },
  { id: 'jaune', label: 'jaune', words: ['jaune'], color: '#f2c230' },
  { id: 'vert', label: 'vert', words: ['vert', 'verte'], color: '#2f9e44' },
  { id: 'kaki', label: 'kaki', words: ['kaki', 'olive'], color: '#6b6b3a' },
  { id: 'turquoise', label: 'turquoise', words: ['turquoise', 'cyan'], color: '#2bb3a8' },
  { id: 'bleu', label: 'bleu', words: ['bleu', 'bleue'], color: '#2e6fd1' },
  { id: 'marine', label: 'bleu marine', words: ['marine'], color: '#1f2f57' },
  { id: 'violet', label: 'violet', words: ['violet', 'violette', 'mauve'], color: '#7d4bb8' },
  { id: 'rose', label: 'rose', words: ['rose'], color: '#e88aa8' },
  { id: 'marron', label: 'marron', words: ['marron', 'brun', 'brune', 'chocolat'], color: '#6b4a32' },
  { id: 'beige', label: 'beige', words: ['beige', 'sable'], color: '#d9c7a3' },
  { id: 'creme', label: 'crème', words: ['creme', 'ivoire'], color: '#efe6cf' },
  { id: 'blanc', label: 'blanc', words: ['blanc', 'blanche'], color: '#f4f4f2' },
  { id: 'gris', label: 'gris', words: ['gris', 'grise', 'anthracite'], color: '#8d9095' },
  { id: 'noir', label: 'noir', words: ['noir', 'noire'], color: '#1f1f22' },
  { id: 'dore', label: 'doré', words: ['dore', 'doree'], color: '#d4af37' },
  { id: 'argente', label: 'argenté', words: ['argente', 'argentee'], color: '#c0c4c8' },
];

/** « clair » et « foncé » changent la dernière couleur dite. */
export const SHADES: Readonly<Record<string, number>> = { clair: 0.35, claire: 0.35, pale: 0.45, fonce: -0.35, foncee: -0.35, sombre: -0.45 };

const HEX = /^#[0-9a-f]{6}$/;
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

/** Éclaircit (`amount` > 0) ou assombrit (`amount` < 0) une couleur `#rrggbb`. */
export function shade(hex: string, amount: number): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const out = c.map((v) => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount)));
  return '#' + out.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
}

/** Une composante sRGB (0 à 255) en valeur linéaire (0 à 1), comme l'attend le format glTF. */
export function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToLinear(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16))) as [number, number, number];
}
