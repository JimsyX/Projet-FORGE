import type { ModuleDefinition } from '@eco/core';
import { hasTag } from '../blueprint.ts';
import { MANIFESTS } from '../manifests.ts';
import type { Blueprint } from '../types.ts';

export type FieldType = 'texte' | 'nombre' | 'booléen' | 'date' | 'email' | 'lien' | 'choix' | 'liste' | 'référence' | 'image' | 'audio';

export interface Field {
  id: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Valeurs possibles d'un champ « choix ». */
  options?: string[];
  /** Collection visée par un champ « référence ». */
  ref?: string;
  min?: number;
  max?: number;
}

export interface Collection {
  id: string;
  name: string;
  fields: Field[];
}

export interface DataModel {
  collections: Collection[];
}

export interface FieldError {
  field: string;
  message: string;
}

export interface ForgeDataAPI {
  /** Modèle de données proposé à partir du plan du projet. */
  suggest(bp: Blueprint): DataModel;
  validate(collection: Collection, record: Record<string, unknown>): FieldError[];
  checkModel(model: DataModel): string[];
  toJSONSchema(collection: Collection): Record<string, unknown>;
}

const f = (id: string, label: string, type: FieldType, extra: Partial<Field> = {}): Field => ({ id, label, type, ...extra });

export function suggest(bp: Blueprint): DataModel {
  const t = (tag: string) => hasTag(bp, tag);
  const cols: Collection[] = [];
  if (t('auth')) cols.push({ id: 'users', name: 'Utilisateurs', fields: [f('name', 'Nom', 'texte', { required: true }), f('email', 'E-mail', 'email', { required: true }), f('avatar', 'Avatar', 'image'), f('createdAt', 'Inscription', 'date')] });
  if (t('payments')) cols.push({ id: 'orders', name: 'Commandes', fields: [f('user', 'Client', 'référence', { ref: 'users' }), f('total', 'Total', 'nombre', { required: true, min: 0 }), f('status', 'Statut', 'choix', { options: ['en attente', 'payée', 'remboursée'], required: true }), f('date', 'Date', 'date')] });
  if (t('media-upload')) cols.push({ id: 'media', name: 'Médias', fields: [f('file', 'Fichier', 'image', { required: true }), f('caption', 'Légende', 'texte'), f('owner', 'Auteur', 'référence', { ref: t('auth') ? 'users' : undefined })] });
  if (t('map')) cols.push({ id: 'places', name: 'Lieux', fields: [f('name', 'Nom', 'texte', { required: true }), f('lat', 'Latitude', 'nombre', { min: -90, max: 90 }), f('lng', 'Longitude', 'nombre', { min: -180, max: 180 })] });
  if (t('app') && !cols.length) cols.push({ id: 'items', name: 'Éléments', fields: [f('title', 'Titre', 'texte', { required: true }), f('notes', 'Notes', 'texte'), f('done', 'Terminé', 'booléen'), f('date', 'Date', 'date')] });
  // Nettoie les références vers des collections absentes.
  const ids = new Set(cols.map((c) => c.id));
  for (const c of cols) c.fields = c.fields.map((x) => (x.type === 'référence' && (!x.ref || !ids.has(x.ref)) ? { ...x, type: 'texte' as const, ref: undefined } : x));
  return { collections: cols };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validate(collection: Collection, record: Record<string, unknown>): FieldError[] {
  const errors: FieldError[] = [];
  for (const field of collection.fields) {
    const v = record[field.id];
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (field.required) errors.push({ field: field.id, message: `${field.label} est obligatoire` });
      continue;
    }
    const bad = (message: string) => errors.push({ field: field.id, message: `${field.label} : ${message}` });
    switch (field.type) {
      case 'nombre':
        if (typeof v !== 'number' || Number.isNaN(v)) bad('nombre attendu');
        else if (field.min !== undefined && v < field.min) bad(`minimum ${field.min}`);
        else if (field.max !== undefined && v > field.max) bad(`maximum ${field.max}`);
        break;
      case 'booléen':
        if (typeof v !== 'boolean') bad('oui/non attendu');
        break;
      case 'date':
        if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) bad('date invalide');
        break;
      case 'email':
        if (typeof v !== 'string' || !EMAIL.test(v)) bad('adresse invalide');
        break;
      case 'lien':
        if (typeof v !== 'string' || !/^https?:\/\//.test(v)) bad('lien http(s) attendu');
        break;
      case 'choix':
        if (!field.options?.includes(String(v))) bad(`choisir parmi ${field.options?.join(', ')}`);
        break;
      case 'liste':
        if (!Array.isArray(v)) bad('liste attendue');
        break;
      default:
        if (typeof v !== 'string') bad('texte attendu');
    }
  }
  return errors;
}

export function checkModel(model: DataModel): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const c of model.collections) {
    if (ids.has(c.id)) problems.push(`Collection en double : ${c.id}`);
    ids.add(c.id);
    const fids = new Set<string>();
    for (const x of c.fields) {
      if (fids.has(x.id)) problems.push(`${c.name} : champ en double « ${x.id} »`);
      fids.add(x.id);
      if (x.type === 'choix' && !x.options?.length) problems.push(`${c.name}.${x.label} : aucune option`);
    }
  }
  for (const c of model.collections)
    for (const x of c.fields)
      if (x.type === 'référence' && (!x.ref || !ids.has(x.ref))) problems.push(`${c.name}.${x.label} : référence vers une collection inconnue`);
  return problems;
}

const JSON_TYPE: Record<FieldType, Record<string, unknown>> = {
  texte: { type: 'string' },
  nombre: { type: 'number' },
  booléen: { type: 'boolean' },
  date: { type: 'string', format: 'date-time' },
  email: { type: 'string', format: 'email' },
  lien: { type: 'string', format: 'uri' },
  choix: { type: 'string' },
  liste: { type: 'array' },
  référence: { type: 'string' },
  image: { type: 'string', contentMediaType: 'image/*' },
  audio: { type: 'string', contentMediaType: 'audio/*' },
};

export function toJSONSchema(c: Collection): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const x of c.fields) {
    const p: Record<string, unknown> = { title: x.label, ...JSON_TYPE[x.type] };
    if (x.options) p.enum = x.options;
    if (x.min !== undefined) p.minimum = x.min;
    if (x.max !== undefined) p.maximum = x.max;
    properties[x.id] = p;
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: c.name,
    type: 'object',
    properties,
    required: c.fields.filter((x) => x.required).map((x) => x.id),
  };
}

const definition: ModuleDefinition<ForgeDataAPI> = {
  manifest: MANIFESTS.data,
  setup: () => ({ suggest, validate, checkModel, toJSONSchema }),
};

export default definition;
