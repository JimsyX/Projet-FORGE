/**
 * Le record d'un jeu et sa sauvegarde (14n-2).
 *
 * En clair : le créateur choisit **un compteur** (le score, le temps, les essais…) et dit si le
 * meilleur est **le plus grand** ou **le plus petit**. Le reste se déduit du jeu, quel qu'il soit :
 * - ce compteur continue d'un niveau à l'autre (ou il n'y a qu'un niveau) : un record pour tout le jeu ;
 * - il repart à chaque niveau (des mini-jeux) : un record par niveau.
 *
 * Le lecteur ne sait pas où la sauvegarde est rangée : il parle à une {@link PlayerSave}, que lui donne
 * la page (Boreal, un jeu seul dans son application, Forge). Sans elle, rien n'est gardé.
 */
import type { RunProgress } from './flow.ts';
import { cleanName, PLAY_LIMITS } from './play.ts';

export type RecordGoal = 'high' | 'low';

export const RECORD_GOALS: readonly { id: RecordGoal; label: string }[] = [
  { id: 'high', label: 'le plus grand' },
  { id: 'low', label: 'le plus petit' },
];

/** Le réglage du créateur. */
export interface GameRecord {
  /** Le nom du compteur (le même dans chaque niveau qui le compte). */
  counter: string;
  best: RecordGoal;
}

/** Vérifie un réglage de record (venu d'un fichier ou de l'éditeur) : une copie propre, ou `null` s'il est faux. */
export function checkRecord(value: unknown): GameRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { counter, best, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !cleanName(counter, PLAY_LIMITS.maxCounterNameChars) || !RECORD_GOALS.some((g) => g.id === best)) return null;
  return { counter, best: best as RecordGoal };
}

/** Un résultat gardé. */
export interface RecordEntry {
  name: string;
  goal: RecordGoal;
  value: number;
  /** Le nom du niveau, si chacun a son record. */
  place?: string;
}

/**
 * Où le lecteur garde la partie et les records ; la « SaveSlot » de `@eco/core` en est une. Il lit tout
 * de suite, et n'attend jamais une écriture.
 */
export interface PlayerSave {
  /** La partie à reprendre, déjà vérifiée ; `null` : au début. */
  readonly progress: RunProgress | null;
  keep(progress: RunProgress): unknown;
  best(key: string): RecordEntry | null;
  /** Garde ce résultat s'il est le meilleur ; `true` s'il l'est. */
  offer(key: string, result: RecordEntry): boolean;
  /** Efface la partie et les records. */
  erase(): unknown;
}

const amount = (e: Pick<RecordEntry, 'name' | 'value'>) => `${e.name} : ${e.value.toLocaleString('fr-FR')}`;

/** Le record, sur la carte d'un jeu ou à l'ouverture : « 🏆 Record · Score : 12 ». */
export const recordLabel = (best: Pick<RecordEntry, 'name' | 'value'>): string => `🏆 Record · ${amount(best)}`;

export interface RecordLine {
  text: string;
  /** Un ancien record vient d'être battu. */
  beaten: boolean;
}

/**
 * La phrase de fin de partie. `result` : le résultat de cette partie (`null` : il ne compte pas) ;
 * `before` : le record d'avant ; `kept` : ce résultat est devenu le record.
 */
export function recordLine(result: RecordEntry | null, before: RecordEntry | null, kept: boolean): RecordLine | null {
  if (result && kept) return before ? { text: `🏆 Nouveau record ! ${amount(result)}`, beaten: true } : { text: `🏆 Record à battre · ${amount(result)}`, beaten: false };
  if (!before) return null;
  return { text: result ? `${amount(result)} · 🏆 Record : ${before.value.toLocaleString('fr-FR')}` : recordLabel(before), beaten: false };
}
