import type { Project } from '@eco/forge';
import type { WebApp, WebScreen } from '@eco/web-app';

/**
 * Ce qu'un projet dit de son jeu web (15-1) : gardé dans le projet lui-même, donc synchronisé et
 * versionné. Les fichiers du jeu, lourds, restent sur l'appareil (voir shelf.ts).
 */
export interface WebGameAbout {
  /** L'empreinte des fichiers : ceux de l'appareil sont-ils bien ceux du projet ? */
  print: string;
  bytes: number;
  files: number;
  technologies: string[];
  notes: { level: string; text: string }[];
}

export const aboutOf = (app: WebApp): WebGameAbout => ({ print: app.print, bytes: app.bytes, files: app.files.length, ...app.compatibility });

const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);

/** Le jeu web d'un projet ; `undefined` : un projet comme les autres. Relu avec prudence (il a pu venir d'ailleurs). */
export function webGameOf(project: Pick<Project, 'content'> | undefined): WebGameAbout | undefined {
  const web = project?.content?.webGame as Partial<WebGameAbout> | undefined;
  if (typeof web?.print !== 'string') return undefined;
  const notes = (Array.isArray(web.notes) ? web.notes : []).filter((n) => typeof n?.text === 'string').map((n) => ({ level: String(n.level), text: n.text }));
  return { print: web.print, bytes: Number(web.bytes) || 0, files: Number(web.files) || 0, technologies: strings(web.technologies), notes };
}

const SCREENS: readonly WebScreen[] = ['landscape', 'portrait', 'any'];
/** Comment le jeu se tient sur un téléphone, si l'auteur l'a choisi (15-2). Rangé à part : de nouveaux fichiers ne l'effacent pas. */
export const webScreenOf = (project: Pick<Project, 'content'>): WebScreen | undefined => SCREENS.find((s) => s === project.content?.webScreen);

/** La version publiée dont viennent les fichiers (« Mettre à jour le jeu », 16-2) ; vide s'ils ont été donnés à la main. */
export const webReleaseOf = (project: Pick<Project, 'content'>): string | undefined => (typeof project.content?.webRelease === 'string' ? project.content.webRelease : undefined);

/** « 41 Mo », « 620 ko ». */
export const weight = (bytes: number) => (bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} ko`);
