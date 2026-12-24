/** Ce que se disent l'application (Forge, Boreal) et la boîte. Rien d'autre ne passe. */
import type { Root } from '../address.ts';

/** Présent dans chaque premier message : « ceci vient de la boîte » (ou de l'application). */
export const MARK = 'eco-boite';

/** boîte → application, à chaque ouverture (et quand le projet se recharge lui-même). */
export interface ReadyMessage {
  mark: typeof MARK;
  kind: 'ready';
}

/** application → boîte : le projet à ouvrir, avec le port par lequel la boîte répondra. */
export interface OpenMessage {
  mark: typeof MARK;
  kind: 'open';
  root: Root;
  entry: string;
  files: { path: string; blob: Blob }[];
  /** Les programmes, récrits pour la boîte (voir modules.ts). */
  modules: { path: string; code: string; uses: string[] }[];
  /** Les feuilles de style et les pages, en texte. */
  texts: { path: string; text: string }[];
  /** Ce que le projet avait gardé (`localStorage`). */
  kept: [key: string, value: string][];
}

/** boîte → application, par le port. */
export type BoxNote =
  | { kind: 'loaded' }
  | { kind: 'keep'; key: string; value: string | null }
  | { kind: 'clear' }
  | { kind: 'missing'; path: string }
  | { kind: 'refused'; where: string }
  | { kind: 'error'; text: string }
  | { kind: 'page'; path: string }
  /** Le projet quitte sa page : il se recharge, ou part vers une autre adresse. */
  | { kind: 'gone' }
  /** Le projet a eu le temps de garder sa partie. */
  | { kind: 'left' };

/** application → boîte, par le port : on ferme. */
export const LEAVING = 'leaving';

/** Ce qu'un projet peut garder, comme dans un navigateur : 5 millions de caractères. */
export const KEEP_LIMIT = 5 * 1024 * 1024;

/** Où un worker trouve ses fichiers (voir worker.ts). */
export interface WorkerSetup {
  root: Root;
  /** Pour les lire. */
  files: Record<string, string>;
  /** Pour les exécuter. */
  programs: Record<string, string>;
}
