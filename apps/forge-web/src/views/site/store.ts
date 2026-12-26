import { deviceStore, type DeviceStore } from '@eco/engine';
import type { Project } from '@eco/forge';
import { isNewerSite, newSite, readSite, sitePhotos, type Site } from '@eco/site';
import { forge } from '../../forge.ts';

/**
 * Où vit le site d'un projet (15-3a).
 *
 * - **Le site** (ses textes, ses blocs, son thème) est dans le projet : il suit la synchronisation, et
 *   chaque version peut revenir.
 * - **Le brouillon** : chaque geste est noté tout de suite sur l'appareil. En quittant l'éditeur, il
 *   devient une nouvelle version du projet : une par séance, pas une par lettre.
 * - **Les photos**, lourdes, restent sur l'appareil, rangées sous le numéro du projet.
 *
 * Si le projet a changé ailleurs entre-temps (synchronisation, retour à une ancienne version), rien
 * n'est écrasé : le brouillon est mis de côté, et l'éditeur demande lequel garder.
 */
export const SITE_NOTE = 'forge.site.v1:';
const ASIDE_NOTE = 'forge.site.autre.v1:';
export const SITE_PHOTOS_DB = 'forge-site-photos';

/** L'image d'une photo, telle que la page la montrera. */
export interface KeptPhoto {
  type: string;
  bytes: Uint8Array;
}

let shelf: DeviceStore<KeptPhoto> | undefined;
const photos = (): DeviceStore<KeptPhoto> => (shelf ??= deviceStore<KeptPhoto>(SITE_PHOTOS_DB));
const photoKey = (projectId: string, photoId: string) => `${projectId}/${photoId}`;

/** Le projet est-il un site ? */
export const isSiteProject = (project: Pick<Project, 'blueprint'>): boolean => project.blueprint.projectType === 'website';

/** Ce site a-t-il été fait avec une version plus récente de Forge ? On n'y touche pas : on perdrait ce qu'elle seule connaît. */
export const isNewer = (project: Pick<Project, 'content'>): boolean => isNewerSite(project.content?.site);

/** Le site enregistré dans un projet. */
export const savedSite = (project: Pick<Project, 'content'>): Site | undefined => readSite(project.content?.site);

/** L'état d'un site, en court : deux sites pareils ont le même (relu, chaque site est rangé dans le même ordre). */
const mark = (site: Site | undefined): string => (site ? brief(readSite(site)) : '');

function brief(value: unknown): string {
  let h = 0x811c9dc5;
  const text = JSON.stringify(value);
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}-${text.length}`;
}

/**
 * L'état du site enregistré dans le projet. Un site d'avant les pages (15-3a) garde l'état que Forge lui
 * donnait alors : un brouillon commencé avant la mise à jour continue le même site, sans rien demander.
 */
function savedMark(project: Pick<Project, 'content'>): string {
  const site = savedSite(project);
  const old = site && (project.content?.site as { format?: unknown }).format === 1;
  return old ? brief({ format: 1, theme: site.theme, blocks: site.pages[0]!.blocks }) : mark(site);
}

interface Note {
  site: Site;
  /** L'état enregistré dans le projet quand ce brouillon a commencé. */
  from: string;
}

function read(key: string): unknown {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    if (value === undefined) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function readNote(projectId: string): Note | undefined {
  const { site, from } = (read(SITE_NOTE + projectId) ?? {}) as { site?: unknown; from?: unknown };
  const found = readSite(site);
  return found && typeof from === 'string' ? { site: found, from } : undefined;
}

/** Les brouillons mis de côté, du plus ancien au plus récent : aucun n'en chasse un autre. */
function asides(projectId: string): Site[] {
  const all = read(ASIDE_NOTE + projectId);
  return Array.isArray(all) ? all.flatMap((s) => readSite(s) ?? []) : [];
}

/** Le site tel qu'on le voit ici : le brouillon s'il continue celui du projet, sinon celui du projet. */
export function currentSite(project: Project): Site | undefined {
  const note = readNote(project.id);
  return note?.from === savedMark(project) ? note.site : savedSite(project);
}

/** Ouvre le site d'un projet dans l'éditeur. `aside` : un brouillon d'ici, que le projet a dépassé. */
export function openSite(project: Project): { site: Site; aside: Site | undefined } {
  const saved = savedSite(project);
  const note = readNote(project.id);
  if (note && note.from !== savedMark(project) && mark(note.site) !== mark(saved) && write(ASIDE_NOTE + project.id, [...asides(project.id), note.site])) write(SITE_NOTE + project.id, undefined);
  const kind = project.blueprint.answers.site_kind;
  return { site: currentSite(project) ?? newSite(project.name, typeof kind === 'string' ? kind : undefined), aside: asides(project.id).at(-1) };
}

/** Oublie le dernier brouillon mis de côté (il a été repris, ou refusé) ; rend celui d'avant, s'il y en a un. */
export function dropAside(projectId: string): Site | undefined {
  const left = asides(projectId).slice(0, -1);
  write(ASIDE_NOTE + projectId, left.length ? left : undefined);
  return left.at(-1);
}

/** Note le brouillon, tout de suite ; `false` : cet appareil n'a pas pu (stockage plein ou refusé). */
export function keepDraft(project: Project, site: Site): boolean {
  return write(SITE_NOTE + project.id, mark(site) === mark(savedSite(project)) ? undefined : { site, from: savedMark(project) });
}

/**
 * Le brouillon devient une version du projet ; sans changement, rien ne se passe. Une version arrivée
 * d'ailleurs pendant ce temps n'est pas remplacée : le brouillon attend, et l'éditeur le dira.
 */
export async function saveSite(projectId: string): Promise<Project | undefined> {
  const { projects } = forge.core();
  const project = await projects.get(projectId);
  const note = readNote(projectId);
  if (!project || !note || note.from !== savedMark(project)) return project;
  const next = await projects.update(projectId, { content: { ...project.content, site: note.site } }, { bump: savedSite(project) ? 'patch' : 'minor', note: 'Site modifié' });
  // Un geste a pu s'ajouter pendant l'enregistrement : il reste noté, à la suite de cette version.
  const late = readNote(projectId);
  if (late) keepDraft(next, late.site);
  await tidyPhotos(next).catch((e: unknown) => console.warn('Photos du site pas rangées :', e));
  return next;
}

/* ------------------------------------------------------------------------------------------ */
/* Les photos, sur l'appareil                                                                 */
/* ------------------------------------------------------------------------------------------ */

export const putPhoto = (projectId: string, photoId: string, photo: KeptPhoto): Promise<void> => photos().put(photoKey(projectId, photoId), photo);
export const getPhoto = (projectId: string, photoId: string): Promise<KeptPhoto | undefined> => photos().get(photoKey(projectId, photoId));

/** Les photos du site présentes sur l'appareil. */
export async function photosHere(projectId: string): Promise<Set<string>> {
  const own = photoKey(projectId, '');
  return new Set((await photos().keys()).filter((k) => k.startsWith(own)).map((k) => k.slice(own.length)));
}

/** Retire les photos que plus rien ne montre : ni le site, ni son brouillon, ni une version où l'on peut revenir. */
async function tidyPhotos(project: Project): Promise<void> {
  const earlier = forge.core().projects.history(project.id).map((h) => savedSite((h.snapshot ?? {}) as Project));
  const sites = [savedSite(project), readNote(project.id)?.site, ...asides(project.id), ...earlier];
  const used = new Set(sites.flatMap((s) => (s ? sitePhotos(s).map((p) => p.id) : [])));
  for (const id of await photosHere(project.id)) if (!used.has(id)) await photos().delete(photoKey(project.id, id));
}

/** Un projet supprimé emporte son brouillon et ses photos. */
export async function removeSite(projectId: string): Promise<void> {
  write(SITE_NOTE + projectId, undefined);
  write(ASIDE_NOTE + projectId, undefined);
  for (const id of await photosHere(projectId)) await photos().delete(photoKey(projectId, id));
}
