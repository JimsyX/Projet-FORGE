/**
 * La **bibliothèque de formes** : chaque famille d'objets (chaise, table, maison…) est décrite
 * par des données, jamais par du code :
 *
 * - ses **cotes** (en cm), avec une valeur par défaut et des limites réalistes ;
 * - ses **parties** (structure, assise…), chacune avec une matière par défaut ;
 * - ses **pièces** : une forme simple (boîte, cylindre, sphère, cône, prisme), placée et
 *   dimensionnée par de petites formules lues par notre calculateur (voir formula.ts).
 *
 * Le repère d'un objet : le milieu du sol sous l'objet est à (0, 0, 0), Y monte, et l'avant de
 * l'objet regarde vers +Z. Une position de pièce est celle de son **centre**.
 */

import { compileFormula, FormulaError, type Formula } from './formula.ts';
import { isHexColor, MATERIAL_IDS } from './materials.ts';
import { stem, stemPhrase } from './text.ts';

export const LIBRARY_FORMAT = 'forge-shape-library';
export const LIBRARY_VERSION = 1;

/** Les formes de base : toutes tiennent dans un cube d'un mètre centré (elles sont ensuite étirées). */
export const SHAPES = ['box', 'cylinder', 'sphere', 'cone', 'prism'] as const;
export type ShapeId = (typeof SHAPES)[number];
export const SHAPE_LABELS: Record<ShapeId, string> = { box: 'Boîte', cylinder: 'Cylindre', sphere: 'Sphère', cone: 'Cône', prism: 'Prisme (toit)' };

/** Les mesures dont on peut parler dans une phrase (« 80 cm de haut »). */
export const AXES = ['hauteur', 'largeur', 'longueur', 'profondeur', 'diametre'] as const;
export type Axis = (typeof AXES)[number];

export type ParamKind = 'length' | 'count' | 'toggle';

/** Une donnée de formule : un nombre, ou une formule écrite. */
export type FormulaSource = string | number;

export interface ParamDef {
  id: string;
  label: string;
  kind: ParamKind;
  default: number;
  min: number;
  max: number;
  /** Mots qui désignent ce nombre ou cette option (« tablettes », « accoudoirs », « ronde »). */
  words?: string[];
  /** Cette cote suit une autre : si l'autre est donnée dans la phrase, celle-ci change dans la même proportion. */
  follows?: string;
  /** Cote d'usage (hauteur d'une table) : « petit » et « grand » ne la changent pas. */
  steady?: boolean;
}

export interface LetDef {
  id: string;
  expr: FormulaSource;
}

export interface RoleDef {
  id: string;
  label: string;
  /** Mots qui désignent cette partie (« assise », « pieds »). */
  words: string[];
  material: string;
  color?: string;
  /** Une matière dite sans préciser la partie (« une chaise en bois ») s'applique aux parties principales. */
  main?: boolean;
}

export interface PartDef {
  name: string;
  shape: ShapeId;
  role: string;
  at: [FormulaSource, FormulaSource, FormulaSource];
  size: [FormulaSource, FormulaSource, FormulaSource];
  /** Rotation en degrés autour de X, Y et Z (appliquée Y, puis X, puis Z). */
  rotate?: [FormulaSource, FormulaSource, FormulaSource];
  /** Copie symétrique : de l'autre côté en X, en Z, ou les quatre coins. */
  mirror?: 'x' | 'z' | 'xz';
  /** Nombre de copies (0 à 50) ; la formule `i` vaut 0, 1, 2… pour chaque copie. */
  repeat?: FormulaSource;
  /** La pièce n'existe que si cette formule est plus grande que 0. */
  when?: FormulaSource;
  /**
   * Comment elle bouge quand l'objet avance, saute ou fait un geste (14p-4) ; absent : le moteur reconnaît
   * les pièces des personnages de jeu à leur nom (« Jambe », « Bras »…), et le reste ne bouge pas.
   */
  move?: PartMove;
}

/** Ce qui bouge dans un objet (engine-assets : limbs.rs). `none` : jamais, même avec un nom reconnu. */
export type PartMove = (typeof PART_MOVES)[number]['id'];
export const PART_MOVES = [
  { id: 'leg', label: 'Jambe ou patte' },
  { id: 'shin', label: 'Bas de la jambe : se plie au genou' },
  { id: 'arm', label: 'Bras' },
  { id: 'forearm', label: 'Avant-bras : se plie au coude' },
  { id: 'wing', label: 'Aile' },
  { id: 'tail', label: 'Queue' },
  { id: 'wheel', label: 'Roue' },
  { id: 'veil', label: 'Voile qui ondule' },
  { id: 'shadow', label: 'Ombre : reste au sol' },
  { id: 'none', label: 'Ne bouge pas' },
] as const;

export interface VariantDef {
  /** Expressions qui désignent la variante (« table basse », « lampadaire »). */
  words: string[];
  name: string;
  params?: Record<string, number>;
  materials?: Record<string, string>;
}

export interface FamilyDef {
  id: string;
  name: string;
  icon?: string;
  words: string[];
  /** Quelle cote correspond à « haut », « large », « long »… */
  axes: Partial<Record<Axis, string>>;
  /** La mesure comprise quand la phrase donne une taille sans préciser (« une lampe de 50 cm »). */
  main: Axis;
  params: ParamDef[];
  lets?: LetDef[];
  roles: RoleDef[];
  parts: PartDef[];
  variants?: VariantDef[];
}

export interface ShapeLibraryFile {
  format: typeof LIBRARY_FORMAT;
  version: typeof LIBRARY_VERSION;
  families: FamilyDef[];
}

/* ------------------------------------------------------------------------------------------ */
/* Bibliothèque vérifiée                                                                       */
/* ------------------------------------------------------------------------------------------ */

export interface CheckedPart {
  def: PartDef;
  at: [Formula, Formula, Formula];
  size: [Formula, Formula, Formula];
  rotate: [Formula, Formula, Formula] | null;
  repeat: Formula | null;
  when: Formula | null;
}

export interface CheckedFamily {
  def: FamilyDef;
  /** Mots de la famille, normalisés et au singulier. */
  words: string[];
  variants: { def: VariantDef; words: string[] }[];
  lets: { id: string; formula: Formula }[];
  parts: CheckedPart[];
  param(id: string): ParamDef | undefined;
  role(id: string): RoleDef | undefined;
}

export interface Library {
  readonly file: ShapeLibraryFile;
  readonly families: readonly CheckedFamily[];
  family(id: string): CheckedFamily | undefined;
}

/** Limites d'une bibliothèque. */
export const LIBRARY_LIMITS = {
  families: 200,
  params: 30,
  lets: 30,
  roles: 12,
  parts: 100,
  variants: 20,
  words: 40,
  repeat: 50,
  /** Une cote : de 0 à 50 m. */
  maxLength: 5000,
} as const;

export class LibraryError extends Error {
  constructor(readonly issues: string[]) {
    super(`Bibliothèque de formes refusée : ${issues.slice(0, 5).join(' ; ')}${issues.length > 5 ? ` (et ${issues.length - 5} autre(s))` : ''}`);
    this.name = 'LibraryError';
  }
}

const ID = /^[a-z][a-zA-Z0-9]{0,39}$/;
const FAMILY_ID = /^[a-z][a-z0-9-]{0,39}$/;
const RESERVED = new Set(['i', 'min', 'max', 'abs', 'round', 'floor', 'sin', 'cos', 'si']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max = 60): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const isWords = (v: unknown): v is string[] => Array.isArray(v) && v.length <= LIBRARY_LIMITS.words && v.every((w) => isText(w, 40));

/** Vérifie une bibliothèque (fichier JSON lu, ou bibliothèque intégrée) et prépare ses formules. */
export function checkLibrary(raw: unknown): Library {
  const issues: string[] = [];
  const bad = (where: string, what: string) => void issues.push(`${where} : ${what}`);
  if (!isObject(raw) || raw.format !== LIBRARY_FORMAT) throw new LibraryError(['ce n’est pas une bibliothèque de formes de Forge']);
  if (raw.version !== LIBRARY_VERSION) throw new LibraryError([`version ${String(raw.version)} non prise en charge`]);
  if (!Array.isArray(raw.families) || raw.families.length === 0) throw new LibraryError(['aucune famille']);
  if (raw.families.length > LIBRARY_LIMITS.families) throw new LibraryError([`plus de ${LIBRARY_LIMITS.families} familles`]);

  const families: CheckedFamily[] = [];
  const seen = new Set<string>();
  for (const [index, f] of (raw.families as unknown[]).entries()) {
    const where = isObject(f) && typeof f.id === 'string' ? `famille « ${f.id.slice(0, 40)} »` : `famille n°${index + 1}`;
    const checked = checkFamily(f, where, bad);
    if (!checked) continue;
    if (seen.has(checked.def.id)) bad(where, 'nom en double');
    seen.add(checked.def.id);
    families.push(checked);
  }
  if (issues.length) throw new LibraryError(issues);
  return {
    file: raw as unknown as ShapeLibraryFile,
    families,
    family: (id) => families.find((f) => f.def.id === id),
  };
}

function checkFamily(f: unknown, where: string, bad: (where: string, what: string) => void): CheckedFamily | null {
  const before = { count: 0 };
  const fail = (what: string) => {
    before.count++;
    bad(where, what);
  };
  if (!isObject(f)) return fail('n’est pas un objet'), null;
  if (typeof f.id !== 'string' || !FAMILY_ID.test(f.id)) fail('identifiant invalide (lettres minuscules, chiffres et tirets)');
  if (!isText(f.name)) fail('nom invalide');
  if (f.icon !== undefined && !isText(f.icon, 8)) fail('icône invalide');
  if (!isWords(f.words) || f.words.length === 0) fail('mots de la famille manquants');
  if (!Array.isArray(f.params) || f.params.length > LIBRARY_LIMITS.params) fail(`cotes manquantes ou plus de ${LIBRARY_LIMITS.params}`);
  if (!Array.isArray(f.roles) || f.roles.length === 0 || f.roles.length > LIBRARY_LIMITS.roles) fail(`de 1 à ${LIBRARY_LIMITS.roles} parties attendues`);
  if (!Array.isArray(f.parts) || f.parts.length === 0 || f.parts.length > LIBRARY_LIMITS.parts) fail(`de 1 à ${LIBRARY_LIMITS.parts} pièces attendues`);
  if (before.count) return null;
  const def = f as unknown as FamilyDef;

  // Cotes.
  const names = new Set<string>();
  const params = new Map<string, ParamDef>();
  for (const p of def.params as unknown[]) {
    if (!isObject(p) || typeof p.id !== 'string' || !ID.test(p.id) || RESERVED.has(p.id)) {
      fail(`cote invalide ${isObject(p) ? `« ${String(p.id).slice(0, 40)} »` : ''}`);
      continue;
    }
    const at = `cote « ${p.id} »`;
    if (names.has(p.id)) fail(`${at} en double`);
    if (!isText(p.label)) fail(`${at} : libellé invalide`);
    if (p.kind !== 'length' && p.kind !== 'count' && p.kind !== 'toggle') fail(`${at} : sorte inconnue`);
    const nums = [p.default, p.min, p.max];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) fail(`${at} : valeurs invalides`);
    else {
      const [d, lo, hi] = nums as number[];
      if (!(lo! <= d! && d! <= hi!)) fail(`${at} : la valeur par défaut doit être entre le minimum et le maximum`);
      if (p.kind === 'length' && (lo! <= 0 || hi! > LIBRARY_LIMITS.maxLength)) fail(`${at} : une longueur va de plus de 0 à ${LIBRARY_LIMITS.maxLength} cm`);
      if (p.kind === 'count' && (!Number.isInteger(lo) || !Number.isInteger(hi) || lo! < 0 || hi! > LIBRARY_LIMITS.repeat)) fail(`${at} : un nombre va de 0 à ${LIBRARY_LIMITS.repeat}`);
      if (p.kind === 'toggle' && (lo !== 0 || hi !== 1 || (d !== 0 && d !== 1))) fail(`${at} : une option vaut 0 ou 1`);
    }
    if (p.words !== undefined && !isWords(p.words)) fail(`${at} : mots invalides`);
    if (p.steady !== undefined && typeof p.steady !== 'boolean') fail(`${at} : « steady » vaut true ou false`);
    names.add(p.id);
    params.set(p.id, p as unknown as ParamDef);
  }
  for (const p of params.values()) {
    if (p.follows !== undefined && (!params.has(p.follows) || p.follows === p.id)) fail(`cote « ${p.id} » : suit une cote inconnue`);
  }

  // Valeurs calculées.
  const lets: { id: string; formula: Formula }[] = [];
  if (def.lets !== undefined && (!Array.isArray(def.lets) || def.lets.length > LIBRARY_LIMITS.lets)) fail('valeurs calculées invalides');
  for (const l of (Array.isArray(def.lets) ? def.lets : []) as unknown[]) {
    if (!isObject(l) || typeof l.id !== 'string' || !ID.test(l.id) || RESERVED.has(l.id)) {
      fail('valeur calculée invalide');
      continue;
    }
    if (names.has(l.id)) fail(`« ${l.id} » en double`);
    const formula = formulaOf(l.expr, `valeur « ${l.id} »`, names, false, fail);
    names.add(l.id);
    if (formula) lets.push({ id: l.id, formula });
  }

  // Parties (rôles).
  const roles = new Map<string, RoleDef>();
  for (const r of def.roles as unknown[]) {
    if (!isObject(r) || typeof r.id !== 'string' || !ID.test(r.id)) {
      fail('partie invalide');
      continue;
    }
    const at = `partie « ${r.id} »`;
    if (roles.has(r.id)) fail(`${at} en double`);
    if (!isText(r.label)) fail(`${at} : libellé invalide`);
    if (!isWords(r.words)) fail(`${at} : mots invalides`);
    if (typeof r.material !== 'string' || !MATERIAL_IDS.has(r.material)) fail(`${at} : matière inconnue`);
    if (r.color !== undefined && !isHexColor(r.color)) fail(`${at} : couleur invalide (#rrggbb)`);
    roles.set(r.id, r as unknown as RoleDef);
  }
  if (![...roles.values()].some((r) => r.main)) fail('au moins une partie principale (« main ») attendue');

  // Axes.
  if (!isObject(def.axes)) fail('axes manquants');
  else {
    for (const [axis, param] of Object.entries(def.axes)) {
      if (!(AXES as readonly string[]).includes(axis)) fail(`axe inconnu « ${axis} »`);
      const p = typeof param === 'string' ? params.get(param) : undefined;
      if (!p || p.kind !== 'length') fail(`axe « ${axis} » : cote de longueur inconnue`);
    }
    if (!(AXES as readonly string[]).includes(def.main) || !(def.axes as Record<string, unknown>)[def.main]) fail('mesure principale (« main ») invalide');
  }

  // Pièces.
  const parts: CheckedPart[] = [];
  for (const [n, p] of (def.parts as unknown[]).entries()) {
    const at = `pièce n°${n + 1}${isObject(p) && typeof p.name === 'string' ? ` « ${p.name.slice(0, 40)} »` : ''}`;
    if (!isObject(p)) {
      fail(`${at} invalide`);
      continue;
    }
    if (!isText(p.name)) fail(`${at} : nom invalide`);
    if (!(SHAPES as readonly unknown[]).includes(p.shape)) fail(`${at} : forme inconnue`);
    if (typeof p.role !== 'string' || !roles.has(p.role)) fail(`${at} : partie inconnue`);
    if (p.mirror !== undefined && p.mirror !== 'x' && p.mirror !== 'z' && p.mirror !== 'xz') fail(`${at} : symétrie inconnue`);
    if (p.move !== undefined && !PART_MOVES.some((m) => m.id === p.move)) fail(`${at} : mouvement inconnu`);
    const withIndex = p.repeat !== undefined;
    const triple = (v: unknown, what: string) => {
      if (!Array.isArray(v) || v.length !== 3) {
        fail(`${at} : ${what} attend trois formules`);
        return null;
      }
      const out = v.map((e) => formulaOf(e, `${at}, ${what}`, names, withIndex, fail));
      return out.every(Boolean) ? (out as [Formula, Formula, Formula]) : null;
    };
    const position = triple(p.at, 'position');
    const size = triple(p.size, 'taille');
    const rotate = p.rotate === undefined ? null : triple(p.rotate, 'rotation');
    const repeat = p.repeat === undefined ? null : formulaOf(p.repeat, `${at}, copies`, names, false, fail);
    const when = p.when === undefined ? null : formulaOf(p.when, `${at}, condition`, names, false, fail);
    if (position && size) parts.push({ def: p as unknown as PartDef, at: position, size, rotate, repeat, when });
  }

  // Variantes.
  const variants: CheckedFamily['variants'] = [];
  if (def.variants !== undefined && (!Array.isArray(def.variants) || def.variants.length > LIBRARY_LIMITS.variants)) fail('variantes invalides');
  for (const v of (Array.isArray(def.variants) ? def.variants : []) as unknown[]) {
    if (!isObject(v) || !isWords(v.words) || v.words.length === 0 || !isText(v.name)) {
      fail('variante invalide');
      continue;
    }
    const at = `variante « ${v.name} »`;
    if (v.params !== undefined) {
      if (!isObject(v.params)) fail(`${at} : cotes invalides`);
      else
        for (const [k, n] of Object.entries(v.params)) {
          const p = params.get(k);
          if (!p || typeof n !== 'number' || n < p.min || n > p.max) fail(`${at} : cote « ${k} » inconnue ou hors limites`);
        }
    }
    if (v.materials !== undefined) {
      if (!isObject(v.materials)) fail(`${at} : matières invalides`);
      else
        for (const [k, m] of Object.entries(v.materials)) {
          if (!roles.has(k) || typeof m !== 'string' || !MATERIAL_IDS.has(m)) fail(`${at} : matière de « ${k} » invalide`);
        }
    }
    variants.push({ def: v as unknown as VariantDef, words: (v.words as string[]).map(stemPhrase) });
  }

  if (before.count) return null;
  return {
    def,
    words: def.words.map((w) => stem(stemPhrase(w))),
    variants: variants.sort((a, b) => Math.max(...b.words.map((w) => w.length)) - Math.max(...a.words.map((w) => w.length))),
    lets,
    parts,
    param: (id) => params.get(id),
    role: (id) => roles.get(id),
  };
}

function formulaOf(source: unknown, where: string, names: ReadonlySet<string>, withIndex: boolean, fail: (what: string) => void): Formula | null {
  if (typeof source !== 'string' && typeof source !== 'number') {
    fail(`${where} : formule manquante`);
    return null;
  }
  try {
    const formula = compileFormula(source);
    for (const ref of formula.refs) {
      if (!names.has(ref) && !(withIndex && ref === 'i')) fail(`${where} : « ${ref} » n’est pas une cote connue à cet endroit`);
    }
    return formula;
  } catch (e) {
    fail(`${where} : ${e instanceof FormulaError ? e.message : String(e)}`);
    return null;
  }
}
