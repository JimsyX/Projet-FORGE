/**
 * Le **plan** d'un objet : tout ce qu'il faut pour le reconstruire à l'identique — la famille,
 * ses cotes en centimètres et la matière de chaque partie. C'est ce qu'on garde sur l'appareil
 * (la collection), ce qu'on range dans le fichier .glb, et ce qu'on corrige avec les réglages.
 *
 * makePlan applique, dans l'ordre : les valeurs par défaut, les réglages appris de la famille,
 * la variante (« table basse »), les adjectifs (« petite »), les tailles dites (« 90 cm de
 * haut »), les nombres et les options, puis ramène chaque cote dans ses limites en le disant.
 */

import type { Axis, CheckedFamily, Library, ParamDef } from './library.ts';
import { isHexColor, materialById, MATERIAL_IDS } from './materials.ts';
import type { Understanding } from './understand.ts';

export const PLAN_FORMAT = 'forge-plan';
export const PLAN_VERSION = 1;

export interface RoleMaterial {
  material: string;
  /** Couleur sRGB `#rrggbb`. */
  color: string;
}

export interface Plan {
  format: typeof PLAN_FORMAT;
  version: typeof PLAN_VERSION;
  family: string;
  variant: string | null;
  name: string;
  /** Les cotes, en centimètres (et les nombres, et les options à 0 ou 1). */
  params: Record<string, number>;
  /** La matière de chaque partie. */
  materials: Record<string, RoleMaterial>;
  /** La phrase d'origine. */
  phrase: string;
}

/** Ce qu'une famille a appris : de nouveaux réglages par défaut. */
export interface FamilyPrefs {
  params?: Readonly<Record<string, number>>;
  materials?: Readonly<Record<string, Partial<RoleMaterial>>>;
}

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanError';
  }
}

const AXIS_LABELS: Record<Axis, string> = { hauteur: 'la hauteur', largeur: 'la largeur', longueur: 'la longueur', profondeur: 'la profondeur', diametre: 'le diamètre' };

/** Arrondi au millimètre pour une longueur, à l'unité pour un nombre ou une option. */
function settle(p: ParamDef, v: number): number {
  const clamped = Math.min(p.max, Math.max(p.min, v));
  if (p.kind === 'length') return Math.round(clamped * 10) / 10;
  if (p.kind === 'toggle') return clamped >= 0.5 ? 1 : 0;
  return Math.round(clamped);
}

const cm = (v: number) => `${Math.round(v * 10) / 10} cm`;
const lower = (s: string) => s.charAt(0).toLocaleLowerCase('fr') + s.slice(1);

/** Les matières par défaut d'une famille. */
export function defaultMaterials(family: CheckedFamily): Record<string, RoleMaterial> {
  const out: Record<string, RoleMaterial> = {};
  for (const r of family.def.roles) out[r.id] = { material: r.material, color: r.color ?? materialById(r.material)!.color };
  return out;
}

/** Les cotes par défaut d'une famille. */
export function defaultParams(family: CheckedFamily): Record<string, number> {
  return Object.fromEntries(family.def.params.map((p) => [p.id, p.default]));
}

/** Change une matière ; sa couleur devient celle de la matière, sauf couleur donnée. */
function setMaterial(target: Record<string, RoleMaterial>, role: string, choice: Partial<RoleMaterial>): void {
  const current = target[role];
  if (!current) return;
  const material = choice.material !== undefined && MATERIAL_IDS.has(choice.material) ? choice.material : current.material;
  const color = choice.color !== undefined && isHexColor(choice.color) ? choice.color : choice.material !== undefined ? materialById(material)!.color : current.color;
  target[role] = { material, color };
}

export interface PlanResult {
  plan: Plan | null;
  /** Ce qu'on a changé ou pas compris, en français simple. */
  notes: string[];
}

/** Transforme une phrase comprise en plan d'objet. */
export function makePlan(u: Understanding, library: Library, prefs: Readonly<Record<string, FamilyPrefs>> = {}): PlanResult {
  const notes: string[] = [];
  const family = u.family ? library.family(u.family) : undefined;
  if (!family) {
    const names = u.suggestions.map((id) => library.family(id)?.def.name.toLocaleLowerCase('fr')).filter(Boolean);
    notes.push(
      u.newWord !== null || u.unknown.length
        ? `Je ne connais pas encore « ${u.newWord ?? u.unknown[0]} ».${names.length ? ` Est-ce : ${names.join(', ')} ?` : ' Choisis l’objet le plus proche : je retiendrai ce mot.'}`
        : 'Dis-moi quel objet dessiner, par exemple « une chaise en bois ».',
    );
    return { plan: null, notes };
  }
  const name = lower(family.def.name);
  const params = defaultParams(family);
  const materials = defaultMaterials(family);

  // Réglages appris, puis variante.
  const pref = prefs[family.def.id];
  for (const [id, v] of Object.entries(pref?.params ?? {})) {
    const p = family.param(id);
    if (p && Number.isFinite(v)) params[id] = settle(p, v);
  }
  for (const [role, choice] of Object.entries(pref?.materials ?? {})) setMaterial(materials, role, choice);
  const variant = u.variant ? family.variants.find((v) => v.def.name === u.variant)?.def : undefined;
  for (const [id, v] of Object.entries(variant?.params ?? {})) params[id] = v;
  for (const [role, material] of Object.entries(variant?.materials ?? {})) setMaterial(materials, role, { material });

  const followers = (id: string) => family.def.params.filter((p) => p.follows === id);
  const scaleParam = (id: string, factor: number, keep: ReadonlySet<string>) => {
    const p = family.param(id);
    if (!p || p.kind !== 'length') return;
    params[id] = settle(p, params[id]! * factor);
    for (const f of followers(id)) if (!keep.has(f.id)) params[f.id] = settle(f, params[f.id]! * factor);
  };

  // Adjectifs : « petite » change toutes les longueurs, « basse » la hauteur.
  for (const s of u.scales) {
    if (s.axis === '*') {
      for (const p of family.def.params) if (p.kind === 'length' && !p.steady) params[p.id] = settle(p, params[p.id]! * s.factor);
      continue;
    }
    const id = family.def.axes[s.axis];
    if (id) scaleParam(id, s.factor, new Set());
    else notes.push(`« ${s.said} » : pour cet objet, ${AXIS_LABELS[s.axis]} ne se règle pas directement.`);
  }

  // Tailles dites.
  const said = new Set<string>();
  for (const s of u.sizes) {
    const axis = s.axis ?? family.def.main;
    const id = family.def.axes[axis];
    const p = id ? family.param(id) : undefined;
    if (!id || !p) {
      notes.push(`« ${s.said} » : pour cet objet, ${AXIS_LABELS[axis]} ne se règle pas directement.`);
      continue;
    }
    if (said.has(id)) continue;
    said.add(id);
    const before = params[id]!;
    const value = settle(p, s.value);
    if (value !== Math.round(s.value * 10) / 10) {
      notes.push(`${p.label} : ${cm(s.value)} ${s.value > p.max ? `dépasse le maximum (${cm(p.max)})` : `est sous le minimum (${cm(p.min)})`} ; j’ai mis ${cm(value)}.`);
    }
    params[id] = value;
    if (before > 0) for (const f of followers(id)) if (!said.has(f.id)) params[f.id] = settle(f, params[f.id]! * (value / before));
  }

  // Nombres et options.
  for (const s of [...u.counts, ...u.toggles]) {
    const p = family.param(s.param);
    if (!p) continue;
    const value = settle(p, s.value);
    if (p.kind === 'count' && value !== s.value) notes.push(`${p.label} : ${s.value}, ce n’est pas possible ici (de ${p.min} à ${p.max}) ; j’ai mis ${value}.`);
    params[p.id] = value;
  }

  // Matières : d'abord pour les parties principales, puis partie par partie.
  // « en verre et métal » : la première matière va à la première partie principale (le plateau),
  // la seconde aux autres (les pieds).
  const mainRoles = family.def.roles.filter((r) => r.main).map((r) => r.id);
  const general: Partial<RoleMaterial> = {};
  const others: Partial<RoleMaterial> = {};
  const specific = new Map<string, Partial<RoleMaterial>>();
  let paired = false;
  for (const m of u.materials) {
    if (m.role === null && m.also && mainRoles.length > 1) paired = true;
    const target = m.role === null ? (m.also && mainRoles.length > 1 ? others : general) : (specific.get(m.role) ?? specific.set(m.role, {}).get(m.role)!);
    if (m.material !== undefined) {
      target.material = m.material;
      delete target.color;
    }
    if (m.color !== undefined) target.color = m.color;
  }
  if (general.material !== undefined || general.color !== undefined) for (const role of mainRoles) setMaterial(materials, role, general);
  if (paired) for (const role of mainRoles.slice(1)) setMaterial(materials, role, others);
  for (const [role, choice] of specific) setMaterial(materials, role, choice);

  if (u.guessed) notes.push(`J’ai compris « ${name} » pour « ${u.guessed.word} ».`);
  if (u.quantity > 1) notes.push(`Je dessine un objet à la fois : tu pourras le dupliquer dans ta scène.`);
  if (u.unknown.length) notes.push(`Je n’ai pas compris : ${u.unknown.map((w) => `« ${w} »`).join(', ')}.`);

  return {
    plan: {
      format: PLAN_FORMAT,
      version: PLAN_VERSION,
      family: family.def.id,
      variant: variant?.name ?? null,
      name: variant?.name ?? family.def.name,
      params,
      materials,
      phrase: u.phrase,
    },
    notes,
  };
}

export interface FamilyPlanOptions {
  variant?: string | null;
  prefs?: Readonly<Record<string, FamilyPrefs>>;
  phrase?: string;
}

/**
 * Le plan par défaut d'une famille (et de l'une de ses variantes), avec les réglages appris s'il
 * y en a : celui qu'on obtiendrait en la nommant sans rien préciser. `null` si la famille manque.
 */
export function familyPlan(library: Library, family: string, options: FamilyPlanOptions = {}): Plan | null {
  const f = library.family(family);
  if (!f) return null;
  const variant = options.variant && f.variants.some((v) => v.def.name === options.variant) ? options.variant : null;
  const u: Understanding = {
    phrase: (options.phrase ?? '').slice(0, 300),
    family: f.def.id,
    variant,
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
  return makePlan(u, library, options.prefs).plan;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

/**
 * Relit un plan gardé (collection, fichier .glb) : la famille doit exister ; une cote manquante
 * reprend sa valeur par défaut, une cote hors limites y est ramenée, une matière inconnue est
 * remplacée par celle d'origine.
 */
export function checkPlan(raw: unknown, library: Library): Plan {
  if (!isObject(raw) || raw.format !== PLAN_FORMAT) throw new PlanError('ce n’est pas un plan d’objet de Forge');
  if (raw.version !== PLAN_VERSION) throw new PlanError(`version de plan ${String(raw.version)} non prise en charge`);
  const family = typeof raw.family === 'string' ? library.family(raw.family) : undefined;
  if (!family) throw new PlanError(`famille d’objets inconnue « ${String(raw.family).slice(0, 40)} »`);
  const params = defaultParams(family);
  if (isObject(raw.params)) {
    for (const p of family.def.params) {
      const v = raw.params[p.id];
      if (typeof v === 'number' && Number.isFinite(v)) params[p.id] = settle(p, v);
    }
  }
  const materials = defaultMaterials(family);
  if (isObject(raw.materials)) {
    for (const role of Object.keys(materials)) {
      const m = raw.materials[role];
      if (isObject(m) && typeof m.material === 'string' && MATERIAL_IDS.has(m.material)) {
        materials[role] = { material: m.material, color: isHexColor(m.color) ? m.color : materialById(m.material)!.color };
      }
    }
  }
  const variant = typeof raw.variant === 'string' && family.variants.some((v) => v.def.name === raw.variant) ? raw.variant : null;
  const name = isText(raw.name, 60) && raw.name.trim() ? raw.name.trim() : (variant ?? family.def.name);
  return {
    format: PLAN_FORMAT,
    version: PLAN_VERSION,
    family: family.def.id,
    variant,
    name,
    params,
    materials,
    phrase: isText(raw.phrase, 300) ? raw.phrase : '',
  };
}
