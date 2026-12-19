/**
 * Comprendre une phrase en français : « une chaise en bois de 90 cm de haut avec un dossier
 * rouge ». Tout est fait par des règles, sur l'appareil, sans réseau.
 *
 * On cherche, dans l'ordre :
 * 1. l'objet (la famille, et une variante comme « table basse ») : le premier nommé l'emporte ;
 * 2. les tailles (« 80 cm de haut », « haute de 1m20 », « 120 x 80 x 75 cm », « de 50 cm ») ;
 * 3. les nombres de choses (« 5 tablettes », « à 2 étages ») et les options (« avec accoudoirs »,
 *    « sans cheminée », « ronde ») ;
 * 4. les matières et les couleurs, rattachées à la partie nommée juste avant (« un dossier
 *    rouge ») ou, sinon, aux parties principales (« une chaise en bois ») ;
 * 5. les adjectifs de taille (« petite », « très grand », « basse »).
 */

import type { Axis, CheckedFamily, Library } from './library.ts';
import { COLORS, materialById, MATERIALS, SHADES, shade } from './materials.ts';
import { distance, normalize, readNumber, sameWord, stem, stemPhrase, STOP_WORDS, words } from './text.ts';

/** Mots appris : expression (normalisée, au singulier) → famille. */
export type LearnedWords = Readonly<Record<string, string>>;

/** La plus longue expression qu'on retient (caractères). */
export const MAX_LEARNED_CHARS = 40;

export interface SizeSaid {
  /** `null` : la mesure principale de l'objet (« une lampe de 50 cm »). */
  axis: Axis | null;
  /** En centimètres. */
  value: number;
  said: string;
}

export interface ScaleSaid {
  /** `*` : toutes les longueurs. */
  axis: Axis | '*';
  factor: number;
  said: string;
}

export interface SettingSaid {
  param: string;
  value: number;
  said: string;
}

export interface MaterialSaid {
  /** La partie nommée, ou `null` pour les parties principales. */
  role: string | null;
  material?: string;
  color?: string;
  /** Deuxième matière d'une liste (« en verre et métal ») : elle va aux autres parties principales. */
  also?: boolean;
  said: string;
}

export interface Understanding {
  phrase: string;
  family: string | null;
  variant: string | null;
  /** Un mot de la famille reconnu malgré une faute. */
  guessed: { word: string; as: string } | null;
  /** « deux chaises » : on n'en dessine qu'une. */
  quantity: number;
  sizes: SizeSaid[];
  scales: ScaleSaid[];
  counts: SettingSaid[];
  toggles: SettingSaid[];
  materials: MaterialSaid[];
  /** Les mots qu'on n'a pas compris (tels qu'écrits, sans accents). */
  unknown: string[];
  /** Les familles les plus proches, quand aucune n'est reconnue. */
  suggestions: string[];
  /**
   * Quand aucune famille n'est reconnue : le mot qu'on retiendra si la personne choisit l'objet
   * (« pouf » dans « un pouf en cuir »), au singulier ; `null` s'il n'y en a pas.
   */
  newWord: string | null;
}

interface Token {
  raw: string;
  /** Au singulier. */
  s: string;
  used: boolean;
  /** Pris par le nom de l'objet : ne sert plus d'ancre de partie. */
  family: boolean;
}

/* ------------------------------------------------------------------------------------------ */
/* Lexique                                                                                     */
/* ------------------------------------------------------------------------------------------ */

const UNITS: Readonly<Record<string, number>> = { mm: 0.1, millimetre: 0.1, cm: 1, centimetre: 1, m: 100, metre: 100 };

const AXIS_WORDS: Readonly<Record<string, Axis>> = lexicon({
  haut: 'hauteur',
  haute: 'hauteur',
  hauteur: 'hauteur',
  large: 'largeur',
  largeur: 'largeur',
  long: 'longueur',
  longue: 'longueur',
  longueur: 'longueur',
  profond: 'profondeur',
  profonde: 'profondeur',
  profondeur: 'profondeur',
  diametre: 'diametre',
});

const SIZE_WORDS: Readonly<Record<string, readonly [Axis | '*', number]>> = lexicon({
  petit: ['*', 0.75],
  petite: ['*', 0.75],
  grand: ['*', 1.3],
  grande: ['*', 1.3],
  gros: ['*', 1.3],
  grosse: ['*', 1.3],
  mini: ['*', 0.5],
  minuscule: ['*', 0.5],
  miniature: ['*', 0.5],
  enorme: ['*', 2],
  geant: ['*', 2],
  geante: ['*', 2],
  immense: ['*', 2],
  haut: ['hauteur', 1.3],
  haute: ['hauteur', 1.3],
  bas: ['hauteur', 0.7],
  basse: ['hauteur', 0.7],
  large: ['largeur', 1.3],
  etroit: ['largeur', 0.75],
  etroite: ['largeur', 0.75],
  long: ['longueur', 1.3],
  longue: ['longueur', 1.3],
  court: ['longueur', 0.75],
  courte: ['longueur', 0.75],
  profond: ['profondeur', 1.3],
  profonde: ['profondeur', 1.3],
});

const INTENSIFIERS = new Set(['tres', 'super', 'vraiment', 'extra', 'hyper']);
const CLAUSE_BREAKS = new Set([',', 'et', 'avec', 'mais', 'ou', 'sans', 'puis']);
const NEGATIONS = new Set(['sans', 'pas', 'aucun', 'aucune']);
/** Petits mots permis entre un nombre et sa mesure (« 80 cm de haut », « haute d'environ 80 cm »). */
const FILLERS = new Set(['de', 'd', 'du', 'en', 'environ', 'mesurant', 'mesure', 'faisant', 'fait', 'qui', 'une', 'un', 'sur']);
const DIMENSION_SEPARATORS = new Set(['x', 'sur', 'par']);
/** Les mots qui annoncent une taille sans unité (« une lampe de 50 »). */
const SIZE_LEADS = new Set(['de', 'd', 'mesurant', 'mesure', 'fait', 'faisant', 'environ']);

const MATERIAL_WORDS = new Map<string, string>();
for (const m of MATERIALS) for (const w of m.words) MATERIAL_WORDS.set(stem(w), m.id);
const COLOR_WORDS = new Map<string, string>();
for (const c of COLORS) for (const w of c.words) COLOR_WORDS.set(stem(w), c.color);
const SHADE_WORDS = new Map<string, number>(Object.entries(SHADES).map(([w, v]) => [stem(w), v]));

/** Un petit lexique dont les clés sont mises au singulier comme les mots lus. */
function lexicon<T>(entries: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(entries).map(([k, v]) => [stem(k), v]));
}

const lookup = <T>(table: Readonly<Record<string, T>>, word: string): T | undefined => (Object.hasOwn(table, word) ? table[word] : undefined);

/** Une matière ou une couleur, avec une faute permise sur les mots assez longs. */
function fuzzyLookup(table: ReadonlyMap<string, string>, word: string, known: (w: string) => boolean): string | undefined {
  const exact = table.get(word);
  if (exact !== undefined || word.length < 5 || known(word)) return exact;
  for (const [w, v] of table) if (sameWord(word, w)) return v;
  return undefined;
}

/* ------------------------------------------------------------------------------------------ */
/* Lecture                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Sépare « 80cm », « 1m20 » et « 80x40x75 » en morceaux lisibles. */
function expand(raw: string): string[] {
  const unit = /^(\d+(?:\.\d+)?)(mm|cm|m)$/.exec(raw);
  if (unit) return [unit[1]!, unit[2]!];
  const metres = /^(\d+)m(\d{1,2})$/.exec(raw);
  if (metres) return [`${metres[1]}.${metres[2]}`, 'm'];
  if (/^\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)+(?:mm|cm|m)?$/.test(raw)) {
    return raw.split('x').flatMap((part, i) => (i === 0 ? expand(part) : ['x', ...expand(part)]));
  }
  return [raw];
}

const isNumber = (t: Token | undefined): boolean => t !== undefined && /^\d+(\.\d+)?$/.test(t.raw);

/** Comprend une phrase avec une bibliothèque de formes et, si on en a, des mots appris. */
export function understand(text: string, library: Library, learned: LearnedWords = {}): Understanding {
  const norm = normalize(text);
  const tokens: Token[] = words(norm)
    .flatMap(expand)
    .map((raw) => ({ raw, s: stem(raw), used: false, family: false }));
  const out: Understanding = {
    phrase: text.trim().slice(0, 300),
    family: null,
    variant: null,
    guessed: null,
    quantity: 1,
    sizes: [],
    scales: [],
    counts: [],
    toggles: [],
    materials: [],
    unknown: [],
    suggestions: [],
    newWord: null,
  };

  // Tous les mots connus d'un lexique : on ne leur cherche pas de faute de frappe.
  const knownWords = new Set<string>([
    ...STOP_WORDS,
    ...Object.keys(UNITS),
    ...Object.keys(AXIS_WORDS),
    ...Object.keys(SIZE_WORDS),
    ...INTENSIFIERS,
    ...FILLERS,
    ...[...CLAUSE_BREAKS, ...NEGATIONS, 'ni'].map(stem),
    ...MATERIAL_WORDS.keys(),
    ...COLOR_WORDS.keys(),
    ...SHADE_WORDS.keys(),
  ]);
  for (const f of library.families) {
    for (const phrase of f.words) for (const w of phrase.split(' ')) knownWords.add(w);
    for (const v of f.variants) for (const phrase of v.words) for (const w of phrase.split(' ')) knownWords.add(w);
    for (const p of f.def.params) for (const w of p.words ?? []) knownWords.add(stem(stemPhrase(w)));
    for (const r of f.def.roles) for (const w of r.words) knownWords.add(stem(stemPhrase(w)));
  }
  const known = (w: string) => knownWords.has(w);

  const family = findFamily(tokens, library, learned, known, out);
  if (!family) {
    out.unknown = significant(tokens).filter((w) => !/^\d/.test(w));
    // Le nom de l'objet est le premier mot qu'aucun lexique ne connaît (pas « cuir », ni « rouge »).
    const fresh = out.unknown.map(stem).filter((w) => !known(w) && w.length >= 2 && w.length <= MAX_LEARNED_CHARS);
    out.newWord = fresh[0] ?? null;
    out.suggestions = suggest(fresh.length ? fresh : out.unknown, library);
    return out;
  }

  readSettings(tokens, family, out);
  readSizes(tokens, out);
  readMaterials(tokens, family, known, out);
  readAdjectives(tokens, out);
  out.unknown = significant(tokens);
  return out;
}

const GRAMMAR = new Set([...STOP_WORDS, ...FILLERS, ...CLAUSE_BREAKS, ...NEGATIONS, ...INTENSIFIERS, ...Object.keys(UNITS), 'ni']);

/** Les mots restants qui n'ont servi à rien (hors petits mots de grammaire). */
function significant(tokens: readonly Token[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    if (t.used || GRAMMAR.has(t.raw) || GRAMMAR.has(t.s)) continue;
    if (!out.includes(t.raw)) out.push(t.raw);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ */
/* L'objet                                                                                     */
/* ------------------------------------------------------------------------------------------ */

interface Candidate {
  family: CheckedFamily;
  variant: string | null;
  start: number;
  length: number;
  guessed: { word: string; as: string } | null;
}

function findFamily(tokens: Token[], library: Library, learned: LearnedWords, known: (w: string) => boolean, out: Understanding): CheckedFamily | null {
  const candidates: Candidate[] = [];
  const phraseAt = (phrase: string[], start: number) => phrase.every((w, k) => tokens[start + k] !== undefined && sameWord(tokens[start + k]!.s, w));

  for (const family of library.families) {
    for (const v of family.variants) {
      for (const phrase of v.words) {
        const parts = phrase.split(' ');
        for (let k = 0; k + parts.length <= tokens.length; k++) {
          if (phraseAt(parts, k)) candidates.push({ family, variant: v.def.name, start: k, length: parts.length, guessed: null });
        }
      }
    }
    // Le nom d'une famille en plusieurs mots (« tabouret de bar » dans une bibliothèque modifiée).
    for (const phrase of family.words) {
      const parts = phrase.split(' ');
      if (parts.length < 2) continue;
      for (let k = 0; k + parts.length <= tokens.length; k++) {
        if (phraseAt(parts, k)) candidates.push({ family, variant: null, start: k, length: parts.length, guessed: null });
      }
    }
    for (const [k, t] of tokens.entries()) {
      if (family.words.includes(t.s)) candidates.push({ family, variant: null, start: k, length: 1, guessed: null });
      else if (!known(t.s)) {
        const near = family.words.find((w) => sameWord(t.s, w));
        if (near) candidates.push({ family, variant: null, start: k, length: 1, guessed: { word: t.raw, as: near } });
      }
    }
  }
  for (const [phrase, id] of Object.entries(learned)) {
    const family = library.family(id);
    const parts = stemPhrase(phrase).split(' ').filter(Boolean);
    if (!family || parts.length === 0) continue;
    for (let k = 0; k + parts.length <= tokens.length; k++) {
      if (parts.every((w, j) => tokens[k + j]!.s === w)) candidates.push({ family, variant: null, start: k, length: parts.length, guessed: null });
    }
  }
  if (candidates.length === 0) return null;

  // Les expressions les plus longues d'abord (« lampe de bureau » avant « bureau »), sans chevauchement.
  candidates.sort((a, b) => b.length - a.length || Number(a.guessed !== null) - Number(b.guessed !== null) || a.start - b.start);
  const taken: Candidate[] = [];
  for (const c of candidates) {
    const overlaps = taken.some((t) => c.start < t.start + t.length && t.start < c.start + c.length);
    if (!overlaps) taken.push(c);
  }
  // Le premier objet nommé est celui qu'on dessine.
  taken.sort((a, b) => a.start - b.start);
  const first = taken[0]!;
  const chosen = first.family;
  const variant = taken.find((c) => c.family === chosen && c.variant !== null);
  for (const c of taken) {
    if (c.family !== chosen) continue;
    for (let k = c.start; k < c.start + c.length; k++) Object.assign(tokens[k]!, { used: true, family: true });
  }
  out.family = chosen.def.id;
  out.variant = variant?.variant ?? null;
  out.guessed = first.guessed;
  // « deux chaises » : un nombre juste avant le nom de l'objet.
  const before = tokens[first.start - 1];
  const n = before && !before.used ? readNumber(before.raw) : null;
  if (n !== null && n > 1 && Number.isInteger(n)) {
    out.quantity = n;
    before!.used = true;
  }
  return chosen;
}

/** Les familles proches d'un mot inconnu (fautes, début du mot). */
function suggest(unknown: readonly string[], library: Library): string[] {
  const scored: { id: string; score: number; order: number }[] = [];
  for (const [order, f] of library.families.entries()) {
    let best = Infinity;
    const names = [...f.words, ...f.variants.flatMap((v) => v.words)];
    for (const raw of unknown) {
      const w = stem(raw);
      if (w.length < 3) continue;
      for (const name of names) {
        const d = distance(w, name);
        const prefix = name.startsWith(w.slice(0, 4)) && w.length >= 4 ? 1 : Infinity;
        best = Math.min(best, d, prefix);
      }
    }
    const limit = 2;
    if (best <= limit) scored.push({ id: f.def.id, score: best, order });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, 4)
    .map((s) => s.id);
}

/* ------------------------------------------------------------------------------------------ */
/* Tailles                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function readSizes(tokens: Token[], out: Understanding): void {
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.used || !isNumber(t)) continue;

    // « 120 x 80 x 75 cm » ou « 120 sur 80 cm ».
    const values: { value: number; unit: number | null }[] = [];
    let j = k;
    for (;;) {
      const v = tokens[j];
      if (!v || v.used || !isNumber(v)) break;
      const u = tokens[j + 1] ? lookup(UNITS, tokens[j + 1]!.s) : undefined;
      values.push({ value: Number(v.raw), unit: u ?? null });
      const sep = tokens[j + (u === undefined ? 1 : 2)];
      if (sep && DIMENSION_SEPARATORS.has(sep.raw) && isNumber(tokens[j + (u === undefined ? 2 : 3)])) {
        j += u === undefined ? 2 : 3;
        continue;
      }
      j += u === undefined ? 1 : 2;
      break;
    }
    if (values.length >= 2) {
      const unit = values[values.length - 1]!.unit ?? 1;
      const cm = values.map((v) => v.value * (v.unit ?? unit));
      const said = tokens
        .slice(k, j)
        .map((x) => x.raw)
        .join(' ');
      const axes: Axis[] = cm.length >= 3 ? ['longueur', 'profondeur', 'hauteur'] : ['longueur', 'profondeur'];
      for (const [n, value] of cm.slice(0, 3).entries()) out.sizes.push({ axis: axes[n]!, value, said });
      for (let x = k; x < j; x++) tokens[x]!.used = true;
      k = j - 1;
      continue;
    }

    // Une seule mesure : « 80 cm », suivie ou précédée de la mesure dont on parle.
    const unitToken = tokens[k + 1];
    const unit = unitToken && !unitToken.used ? lookup(UNITS, unitToken.s) : undefined;
    let end = k + (unit === undefined ? 1 : 2);
    let axis: Axis | undefined;
    // Après : « 80 cm de haut ».
    let a = end;
    while (tokens[a] && !tokens[a]!.used && (tokens[a]!.raw === 'de' || tokens[a]!.raw === 'd' || tokens[a]!.raw === 'en')) a++;
    const after = tokens[a];
    if (after && !after.used && lookup(AXIS_WORDS, after.s)) {
      axis = lookup(AXIS_WORDS, after.s);
      end = a + 1;
    }
    // Avant : « haute de 80 cm », « d'une hauteur de 80 cm ».
    let start = k;
    if (!axis) {
      let b = k - 1;
      while (b >= 0 && b >= k - 4 && !tokens[b]!.used && FILLERS.has(tokens[b]!.raw)) b--;
      const before = tokens[b];
      if (b >= 0 && before && !before.used && lookup(AXIS_WORDS, before.s)) {
        axis = lookup(AXIS_WORDS, before.s);
        start = b;
      }
    }
    // Ni unité ni mesure nommée : on accepte « une lampe de 50 » (en cm), pas un nombre seul.
    const lead = tokens[k - 1];
    if (unit === undefined && !axis && !(lead && !lead.used && SIZE_LEADS.has(lead.raw))) continue;
    const said = tokens
      .slice(start, end)
      .map((x) => x.raw)
      .join(' ');
    out.sizes.push({ axis: axis ?? null, value: Number(t.raw) * (unit ?? 1), said });
    for (let x = start; x < end; x++) tokens[x]!.used = true;
    k = end - 1;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Nombres et options                                                                          */
/* ------------------------------------------------------------------------------------------ */

function readSettings(tokens: Token[], family: CheckedFamily, out: Understanding): void {
  const settings = family.def.params
    .filter((p) => (p.kind === 'count' || p.kind === 'toggle') && p.words?.length)
    .map((p) => ({ def: p, words: (p.words ?? []).map((w) => stem(stemPhrase(w))) }));
  const matches = (t: Token | undefined, s: (typeof settings)[number]) => t !== undefined && s.words.some((w) => sameWord(t.s, w));

  for (const [k, t] of tokens.entries()) {
    if (t.family) continue;
    for (const s of settings) {
      if (!matches(t, s)) continue;
      // Un nombre juste avant (un adjectif permis entre les deux : « 3 grands tiroirs »).
      let n: number | null = null;
      let from = k;
      for (const back of [1, 2]) {
        const prev = tokens[k - back];
        if (!prev || prev.used) break;
        const value = readNumber(prev.raw);
        if (value !== null) {
          n = value;
          from = k - back;
          break;
        }
        if (!lookup(SIZE_WORDS, prev.s)) break;
      }
      const negated = clauseBefore(tokens, k, 3).some((x) => NEGATIONS.has(x.raw));
      const said = tokens
        .slice(from, k + 1)
        .map((x) => x.raw)
        .join(' ');
      if (s.def.kind === 'count') {
        if (n !== null) out.counts.push({ param: s.def.id, value: n, said });
        else if (negated) out.counts.push({ param: s.def.id, value: 0, said: `sans ${t.raw}` });
        else continue;
      } else {
        out.toggles.push({ param: s.def.id, value: negated ? 0 : 1, said: negated ? `sans ${t.raw}` : t.raw });
      }
      for (let x = from; x <= k; x++) tokens[x]!.used = true;
      break;
    }
  }
}

/** Les mots avant la position `k`, sans dépasser le début du morceau de phrase (`sans` compris). */
function clauseBefore(tokens: readonly Token[], k: number, max: number): Token[] {
  const out: Token[] = [];
  for (let b = k - 1; b >= 0 && out.length < max; b--) {
    const t = tokens[b]!;
    out.push(t);
    if (CLAUSE_BREAKS.has(t.raw)) break;
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ */
/* Matières et couleurs                                                                        */
/* ------------------------------------------------------------------------------------------ */

function readMaterials(tokens: Token[], family: CheckedFamily, known: (w: string) => boolean, out: Understanding): void {
  const roles = family.def.roles.map((r) => ({ id: r.id, words: r.words.map((w) => stem(stemPhrase(w))) }));
  let role: string | null = null;
  let last: MaterialSaid | null = null;
  // La dernière matière dite pour les parties principales, et si un « et » la suit.
  let listed: MaterialSaid | null = null;
  let joined = false;
  for (const t of tokens) {
    if (CLAUSE_BREAKS.has(t.raw)) {
      joined = listed !== null && (t.raw === 'et' || t.raw === ',');
      if (!joined) listed = null;
      role = null;
      last = null;
      continue;
    }
    if (t.family) continue;
    const r = roles.find((x) => x.words.some((w) => sameWord(t.s, w)));
    if (r) {
      role = r.id;
      last = null;
      t.used = true;
      continue;
    }
    if (t.used) continue;
    const material = fuzzyLookup(MATERIAL_WORDS, t.s, (w) => known(w) && !MATERIAL_WORDS.has(w));
    if (material) {
      last = { role, material, said: t.raw };
      if (role === null && joined) last.also = true;
      listed = role === null && !joined ? last : null;
      joined = false;
      out.materials.push(last);
      t.used = true;
      continue;
    }
    const color = fuzzyLookup(COLOR_WORDS, t.s, (w) => known(w) && !COLOR_WORDS.has(w));
    if (color) {
      last = { role, color, said: t.raw };
      out.materials.push(last);
      t.used = true;
      continue;
    }
    const amount = SHADE_WORDS.get(t.s);
    if (amount !== undefined && last) {
      const base = last.color ?? (last.material ? materialById(last.material)?.color : undefined);
      if (base) {
        last.color = shade(base, amount);
        last.said += ` ${t.raw}`;
        t.used = true;
      }
    }
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Adjectifs de taille                                                                         */
/* ------------------------------------------------------------------------------------------ */

function readAdjectives(tokens: Token[], out: Understanding): void {
  for (const [k, t] of tokens.entries()) {
    if (t.used) continue;
    const size = lookup(SIZE_WORDS, t.s);
    if (!size) continue;
    const prev = tokens[k - 1];
    const strong = prev !== undefined && !prev.used && INTENSIFIERS.has(prev.raw);
    const [axis, factor] = size;
    out.scales.push({ axis, factor: strong ? factor * factor : factor, said: strong ? `${prev.raw} ${t.raw}` : t.raw });
    t.used = true;
    if (strong) prev.used = true;
  }
}
