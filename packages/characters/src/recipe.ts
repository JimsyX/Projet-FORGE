/**
 * La recette d'un personnage : ses réglages, quelques centaines d'octets. C'est elle que Forge garde ; le fichier 3D
 * est refait à partir d'elle, toujours le même pour les mêmes réglages.
 */
import type { Slider } from './library.ts';

export interface Recipe {
  /** De féminine (0) à masculine (1). */
  shape: number;
  /** Adulte, de jeune (0) à âgé (1). Il n'y a pas d'enfant dans la bibliothèque. */
  age: number;
  muscle: number;
  weight: number;
  height: number;
  /** Origine des traits, à mélanger : Europe, Asie, Afrique. */
  traits: [number, number, number];
  /** Teint, de clair (0) à foncé (1). */
  tone: number;
  /** Réglages fins, de -1 à 1. */
  fine: Record<string, number>;
  hair: string;
  brow: string;
  lash: string;
  hat: string;
  outfit: string;
  topWear: string;
  bottomWear: string;
  shoes: string;
  eyes: string;
  hairColor: string;
  topColor: string;
  bottomColor: string;
  /** La peau en détail, de 0 à 1. `lines` : ses rides ; au milieu, celles de son âge. */
  lines: number;
  veins: number;
  freckles: number;
  blush: number;
  /** Les poils des bras et des jambes, et du torse pour une silhouette masculine. */
  fuzz: number;
  beard: string;
  /** La couleur des ongles ; vide : naturelle. */
  nails: string;
  /** Sourcils, cils et lèvres ; vide : la couleur d'origine (sourcils assortis aux cheveux). */
  browColor: string;
  lashColor: string;
  lipColor: string;
}

/** Ce que l'on peut choisir. L'ordre est celui de l'écran. */
export const HAIR = { crepus: 'Crépus', boucles: 'Bouclés', long01: 'Longs', ponytail01: 'Queue de cheval', braid01: 'Tresse', bob01: 'Carré long', bob02: 'Carré', short03: 'Courts, mèche', short01: 'Ras', short02: 'Courts', short04: 'Plaqués', '': 'Sans' } as const;
export const OUTFITS = {
  female_casualsuit01: 'T-shirt cintré, jean',
  male_casualsuit04: 'T-shirt, jean',
  male_casualsuit02: 'Pull, jean',
  male_casualsuit06: 'Haut à capuche, jean',
  male_casualsuit03: 'Chemise rayée, jean',
  male_casualsuit01: 'Chemise, pantalon',
  male_casualsuit05: 'Veste à poches',
  female_casualsuit02: 'T-shirt, short',
  female_sportsuit01: 'Haut court, legging',
  female_elegantsuit01: 'Chemisier, jupe',
  male_elegantsuit01: 'Costume',
  male_worksuit01: 'Salopette',
  soldat1944: 'Soldat américain, 1944',
  ajustee: 'Tenue de sport ajustée',
  short: 'Short seul',
  bikini: 'Bikini',
  slip: 'Slip de bain',
  '': 'Sans vêtement',
} as const;
type OutfitId = keyof typeof OUTFITS;
export const SHOES = { shoes05: 'Baskets claires', shoes06: 'Baskets bleues', shoes01: 'Cuir brun', shoes04: 'Cuir noir', shoes03: 'Bottines', shoes02: 'Randonnée', brodequins1944: 'Brodequins, 1944', '': 'Pieds nus' } as const;
export const BROWS = { eyebrow001: 'Naturels', eyebrow004: 'Nets', eyebrow007: 'Fins', eyebrow009: 'Épais' } as const;
export const LASHES = { eyelashes01: 'Courts', eyelashes04: 'Longs' } as const;
/** Une barbe dessinée sur la peau, de la couleur des cheveux. */
export const BEARDS = { '': 'Sans', ombre: 'Rasé de près', jours: 'Trois jours', courte: 'Courte', pleine: 'Pleine', longue: 'Longue', moustache: 'Moustache', bouc: 'Bouc' } as const;
export const HATS = { '': 'Sans chapeau', fedora01: 'Chapeau', casque1944: 'Casque, 1944' } as const;
export const EYES = { brownlight: 'Noisette', brown: 'Marron', darkbrown: 'Bruns', blue: 'Bleus', green: 'Verts', grey: 'Gris' } as const;

/** Une tenue complète : la choisir met aussi ce qui va avec. Chaque morceau se change ensuite. */
export const SETS: Readonly<Record<string, Partial<Recipe>>> = {
  soldat1944: { hat: 'casque1944', shoes: 'brodequins1944', topColor: '#6f7257', bottomColor: '#a08a62' },
};

/** Ce qui change quand on choisit une tenue. Quitter une tenue complète retire aussi son chapeau. */
export function dressed(recipe: Recipe, outfit: string): Partial<Recipe> {
  const [left, taken] = [SETS[recipe.outfit], SETS[outfit]];
  return { outfit, topWear: outfit, bottomWear: outfit, ...(left?.hat && left.hat === recipe.hat ? { hat: '' } : {}), ...taken };
}

/** Les couleurs proposées ; toute autre couleur est acceptée. */
export const HAIR_COLORS = { '#17120f': 'Noir', '#4a2c1c': 'Brun', '#7a4a2a': 'Châtain', '#a3532a': 'Roux', '#c79a5b': 'Blond foncé', '#e3cf9d': 'Blond clair', '#d8d4cc': 'Blanc', '#2f7f8c': 'Turquoise', '#a3357a': 'Magenta', '#8a8a8a': 'Gris', '#6b2a1f': 'Auburn', '#d98aa8': 'Rose', '#3a5fb0': 'Bleu', '#4f9a5a': 'Vert', '#6a3fa0': 'Violet' } as const;
/** Teintes de sourcils, de cils et de lèvres ; vide : l'origine. */
export const BROW_COLORS = { '': 'Assortis', '#17120f': 'Noir', '#4a2c1c': 'Brun', '#7a4a2a': 'Châtain', '#c79a5b': 'Blond', '#8a8a8a': 'Gris' } as const;
export const LASH_COLORS = { '': 'Noirs', '#4a2c1c': 'Bruns', '#2b3a67': 'Nuit', '#7d1f3f': 'Prune' } as const;
export const LIP_COLORS = { '': 'Naturelles', '#b3202c': 'Rouge', '#d9738f': 'Rose', '#7d1f3f': 'Prune', '#e2683a': 'Corail', '#8c4a3a': 'Nude', '#17161a': 'Noir' } as const;
export const NAIL_COLORS = { '': 'Naturels', '#b3202c': 'Rouge', '#d9738f': 'Rose', '#7d1f3f': 'Prune', '#e2683a': 'Corail', '#1f8f8f': 'Turquoise', '#2b3a67': 'Nuit', '#17161a': 'Noir', '#efe6dc': 'Ivoire', '#c9a24b': 'Doré' } as const;
export const CLOTH_COLORS = { '#f1efe9': 'Blanc', '#26292f': 'Noir', '#8c939c': 'Gris', '#3f5f86': 'Bleu jean', '#2c6db3': 'Bleu', '#2f8f7f': 'Vert d’eau', '#6e7b5a': 'Kaki', '#6f7257': 'Olive', '#a08a62': 'Brun kaki', '#d9a42e': 'Moutarde', '#e2683a': 'Orange', '#8f3f55': 'Bordeaux', '#7a4a86': 'Violet' } as const;

/** Le torse nu, pour une silhouette masculine seulement ; les autres portent la même tenue avec un haut. */
export const BARE_CHEST: Readonly<Record<string, OutfitId>> = { short: 'ajustee', slip: 'bikini' };
export const BARE_CHEST_FROM = 0.8;
/** Les tenues taillées dans la peau elle-même : elles n'ont pas leur propre image. */
export const FITTED: ReadonlySet<string> = new Set(['ajustee', 'short', 'bikini', 'slip']);
/** Ce que porte un personnage quand sa tenue n'est pas reconnue ; « Sans vêtement » reste un choix explicite valide. */
export const LEAST = 'ajustee';

export function wornOutfit(recipe: Recipe): string {
  const outfit = recipe.topWear === recipe.bottomWear ? recipe.topWear : recipe.outfit;
  if (!Object.hasOwn(OUTFITS, outfit)) return LEAST;
  return (recipe.shape < BARE_CHEST_FROM && Object.hasOwn(BARE_CHEST, outfit) && BARE_CHEST[outfit]) || outfit;
}

export const BASE: Recipe = {
  shape: 0, age: 0.05, muscle: 0.55, weight: 0.42, height: 0.52, traits: [0.5, 0.15, 0.35], tone: 0.42, fine: {},
  hair: 'long01', brow: 'eyebrow001', lash: 'eyelashes01', hat: '', outfit: 'female_casualsuit01', shoes: 'shoes05', eyes: 'green',
  topWear: 'female_casualsuit01', bottomWear: 'female_casualsuit01',
  hairColor: '#4a2c1c', topColor: '#e2683a', bottomColor: '#3f5f86',
  lines: 0.5, veins: 0.2, freckles: 0, blush: 0.4, fuzz: 0, beard: '', nails: '', browColor: '', lashColor: '', lipColor: '',
};

/** Des départs tout prêts, très différents les uns des autres. */
export const PRESETS: readonly { name: string; recipe: Recipe }[] = [
  { name: 'Inès', recipe: BASE },
  { name: 'Omar', recipe: { ...BASE, shape: 1, age: 0.1, muscle: 0.72, weight: 0.5, height: 0.55, traits: [0, 0, 1], tone: 1, fine: { 'head-square': 0.5, 'chin-width': 0.4 }, hair: 'crepus', brow: 'eyebrow004', outfit: 'male_elegantsuit01', topWear: 'male_elegantsuit01', bottomWear: 'male_elegantsuit01', shoes: 'shoes04', eyes: 'darkbrown', hairColor: '#17120f', topColor: '#26292f', bottomColor: '#26292f', beard: 'pleine', fuzz: 0.3, veins: 0.4 } },
  { name: 'Rose', recipe: { ...BASE, age: 0.95, muscle: 0.3, weight: 0.72, height: 0.38, traits: [1, 0, 0], tone: 0.05, fine: { 'head-round': 0.5, 'nose-point-up': 0.4 }, hair: 'short03', outfit: 'female_elegantsuit01', topWear: 'female_elegantsuit01', bottomWear: 'female_elegantsuit01', shoes: 'shoes03', eyes: 'blue', hairColor: '#d8d4cc', topColor: '#8f3f55', bottomColor: '#26292f' } },
  { name: 'Tom', recipe: { ...BASE, shape: 1, age: 0.15, muscle: 0.4, weight: 0.9, height: 0.52, traits: [1, 0, 0], tone: 0.08, fine: { 'head-round': 0.7, 'ear-wing': 0.7 }, hair: 'short01', outfit: 'male_worksuit01', topWear: 'male_worksuit01', bottomWear: 'male_worksuit01', shoes: 'shoes02', eyes: 'blue', hairColor: '#a3532a', topColor: '#3f5f86', bottomColor: '#3f5f86', beard: 'longue', freckles: 0.45, blush: 0.6, fuzz: 0.5 } },
  { name: 'Ken', recipe: { ...BASE, shape: 1, weight: 0.38, height: 0.5, traits: [0, 1, 0], tone: 0.3, fine: { 'head-oval': 0.5 }, hair: 'short02', brow: 'eyebrow007', outfit: 'male_casualsuit05', topWear: 'male_casualsuit05', bottomWear: 'male_casualsuit05', shoes: 'shoes06', eyes: 'darkbrown', hairColor: '#17120f', topColor: '#6e7b5a', bottomColor: '#3f5f86' } },
  { name: 'Awa', recipe: { ...BASE, muscle: 0.5, weight: 0.55, height: 0.55, traits: [0, 0, 1], tone: 0.92, fine: { 'mouth-scale-horiz': 0.3, 'cheek-bones': 0.4 }, hair: 'crepus', outfit: 'female_casualsuit02', topWear: 'female_casualsuit02', bottomWear: 'female_casualsuit02', shoes: 'shoes06', eyes: 'darkbrown', hairColor: '#17120f', topColor: '#d9a42e', bottomColor: '#7a4a86', nails: '#e2683a' } },
  { name: 'Jack', recipe: { ...BASE, shape: 1, age: 0.12, muscle: 0.62, weight: 0.45, height: 0.56, traits: [1, 0, 0], tone: 0.12, fine: { 'chin-width': 0.3, 'head-square': 0.3 }, hair: 'short02', brow: 'eyebrow009', outfit: 'soldat1944', topWear: 'soldat1944', bottomWear: 'soldat1944', eyes: 'blue', hairColor: '#4a2c1c', beard: 'jours', lines: 0.6, veins: 0.4, fuzz: 0.4, ...SETS.soldat1944 } },
];

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Deux chiffres après la virgule : assez fin pour l'œil, et la même recette partout. */
const tidy = (v: number) => Math.round(v * 100) / 100 || 0;

/** Relit une recette venue d'un fichier ou de l'appareil : ce qui est faux reprend la valeur de départ. */
export function checkRecipe(raw: unknown, sliders?: readonly Slider[]): Recipe {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const part = (key: 'shape' | 'age' | 'muscle' | 'weight' | 'height' | 'tone' | 'lines' | 'veins' | 'freckles' | 'blush' | 'fuzz') => {
    const v = from[key];
    return typeof v === 'number' && Number.isFinite(v) ? tidy(clamp(v, 0, 1)) : BASE[key];
  };
  const choice = (key: 'hair' | 'brow' | 'lash' | 'hat' | 'outfit' | 'shoes' | 'eyes' | 'beard', list: object) => {
    const v = from[key];
    return typeof v === 'string' && Object.hasOwn(list, v) ? v : BASE[key];
  };
  const color = (key: 'hairColor' | 'topColor' | 'bottomColor' | 'nails' | 'browColor' | 'lashColor' | 'lipColor') => {
    const v = from[key];
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : BASE[key];
  };
  const traits = (Array.isArray(from.traits) ? from.traits : []).map((v) => (typeof v === 'number' && Number.isFinite(v) ? tidy(clamp(v, 0, 1)) : 0));
  const known = sliders && new Map(sliders.map((s) => [s.id, s]));
  const fine: Record<string, number> = {};
  const given = from.fine && typeof from.fine === 'object' && !Array.isArray(from.fine) ? Object.entries(from.fine) : [];
  for (const [id, v] of given.slice(0, 200)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || !/^[a-z0-9-]{1,40}$/.test(id) || (known && !known.has(id))) continue;
    const kept = tidy(clamp(v, known && !known.get(id)!.both ? 0 : -1, 1));
    if (kept) fine[id] = kept;
  }
  const shape = part('shape');
  const legacyEmpty = from.outfit === '' && !Object.hasOwn(from, 'topWear') && !Object.hasOwn(from, 'bottomWear');
  const outfit = !legacyEmpty && typeof from.outfit === 'string' && Object.hasOwn(OUTFITS, from.outfit) ? from.outfit : LEAST;
  const fallbackWear = wornOutfit({ ...BASE, shape, outfit, topWear: outfit, bottomWear: outfit });
  const wear = (key: 'topWear' | 'bottomWear') => {
    const value = from[key];
    return typeof value === 'string' && Object.hasOwn(OUTFITS, value) ? value : fallbackWear;
  };
  return {
    shape, age: part('age'), muscle: part('muscle'), weight: part('weight'), height: part('height'),
    traits: traits.length === 3 && traits.some((v) => v > 0) ? [traits[0]!, traits[1]!, traits[2]!] : [...BASE.traits],
    tone: part('tone'),
    fine: Object.fromEntries(Object.entries(fine).sort(([a], [b]) => (a < b ? -1 : 1))),
    hair: choice('hair', HAIR), brow: choice('brow', BROWS), lash: choice('lash', LASHES), hat: choice('hat', HATS),
    // Une ancienne recette reste habillée ; une recette récente peut choisir le haut et le bas séparément.
    outfit, topWear: wear('topWear'), bottomWear: wear('bottomWear'),
    shoes: choice('shoes', SHOES), eyes: choice('eyes', EYES),
    hairColor: color('hairColor'), topColor: color('topColor'), bottomColor: color('bottomColor'),
    lines: part('lines'), veins: part('veins'), freckles: part('freckles'), blush: part('blush'), fuzz: part('fuzz'),
    beard: choice('beard', BEARDS), nails: color('nails'), browColor: color('browColor'), lashColor: color('lashColor'), lipColor: color('lipColor'),
  };
}

/** La version des formes et des images : elle augmente quand les mêmes réglages donnent un autre personnage. */
const LOOKS = 7;

/** L'empreinte d'une recette : deux recettes qui ont la même donnent le même personnage. */
export function printOf(recipe: Recipe): string {
  let hash = 0x811c9dc5;
  for (const c of JSON.stringify(checkRecipe(recipe))) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return `${LOOKS}-${hash.toString(16).padStart(8, '0')}`;
}

/** Un personnage au hasard, vraisemblable : ni géant, ni caricature. `random` : de 0 à 1. */
export function randomRecipe(sliders: readonly Slider[], random: () => number = Math.random): Recipe {
  const one = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
  const near = (low: number, high: number) => low + ((random() + random()) / 2) * (high - low);
  const names = (list: object) => Object.keys(list).filter(Boolean);
  const man = random() < 0.5;
  const traits: [number, number, number] = [random() ** 3, random() ** 3, random() ** 3];
  const all = traits[0] + traits[1] + traits[2] || 1;
  const fine: Record<string, number> = {};
  for (const s of sliders) if (s.both && !['buste', 'hanches', 'jambes'].includes(s.zone) && random() < 0.5) fine[s.id] = (random() - random()) * 0.45;
  const shapes = sliders.filter((s) => s.zone === 'visage');
  if (shapes.length) fine[one(shapes).id] = random() * 0.7;
  const outfits = names(OUTFITS).filter((id) => !FITTED.has(id) && !SETS[id]);
  const tone = (traits[1] * 0.4 + traits[2]) / all + (random() - 0.5) * 0.2;
  return checkRecipe({
    shape: man ? near(0.85, 1) : near(0, 0.15), age: random() ** 2, muscle: near(0.25, 0.8), weight: near(0.25, 0.85), height: near(0.3, 0.7),
    traits, tone, fine,
    lines: near(0.3, 0.7), veins: random() * 0.5, freckles: random() < (tone < 0.3 ? 0.35 : 0.05) ? near(0.3, 1) : 0, blush: near(0.1, 0.8), fuzz: man ? near(0, 0.9) : 0,
    beard: man && random() < 0.6 ? one(names(BEARDS)) : '', nails: !man && random() < 0.35 ? one(names(NAIL_COLORS)) : '', lipColor: !man && random() < 0.4 ? one(names(LIP_COLORS)) : '',
    hair: one(names(HAIR)), brow: one(names(BROWS)), lash: man ? 'eyelashes01' : one(names(LASHES)), hat: random() < 0.08 ? 'fedora01' : '',
    outfit: one(outfits), shoes: one(names(SHOES).filter((id) => id !== 'brodequins1944')), eyes: one(names(EYES)),
    hairColor: one(Object.keys(HAIR_COLORS).slice(0, 7)), topColor: one(Object.keys(CLOTH_COLORS)), bottomColor: one(Object.keys(CLOTH_COLORS).slice(1, 7)),
  }, sliders);
}

/** Un prénom qui va avec, pour ne pas laisser « Sans nom ». */
export function randomName(recipe: Recipe, random: () => number = Math.random): string {
  const list = recipe.shape > 0.5 ? ['Hugo', 'Malo', 'Idris', 'Noé', 'Sami', 'Jean', 'Karim', 'Paul'] : ['Zoé', 'Lina', 'Maya', 'Jade', 'Nour', 'Anne', 'Fatou', 'Mei'];
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
}
