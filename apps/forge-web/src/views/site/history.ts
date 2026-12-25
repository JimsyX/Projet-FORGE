import type { Site } from '@eco/site';

/** Le site et ses états d'avant (15-3a) : annuler reprend le précédent, refaire le suivant. */
export interface History {
  past: readonly Site[];
  now: Site;
  next: readonly Site[];
  /** Le texte que l'on est en train d'écrire : une phrase s'annule d'un coup, pas lettre par lettre. */
  typing?: Typing & { erasing: boolean };
}

/** Un geste d'écriture : dans quel texte, quand, et la longueur obtenue. */
export interface Typing {
  path: string;
  at: number;
  size: number;
}

const MAX = 100;
/** Au-delà de cette pause, ce que l'on écrit ensuite s'annule à part. */
export const TYPING_PAUSE_MS = 1_500;

export const start = (now: Site): History => ({ past: [], now, next: [] });

/**
 * Un nouvel état. `typing` : le texte modifié, à la même place que le précédent s'il est encore en cours
 * d'écriture. Se mettre à effacer ouvre toujours un nouvel état : ce qui vient d'être écrit peut revenir.
 */
export function record(h: History, site: Site, typing?: Typing): History {
  if (site === h.now) return h;
  const last = h.typing;
  const going = typing && last?.path === typing.path && typing.at - last.at < TYPING_PAUSE_MS && h.past.length > 0;
  const erasing = !!going && typing.size < last!.size;
  const same = going && (!erasing || last!.erasing);
  return { past: same ? h.past : [...h.past, h.now].slice(-MAX), now: site, next: [], ...(typing ? { typing: { ...typing, erasing } } : {}) };
}

export function undo(h: History): History {
  const before = h.past.at(-1);
  return before ? { past: h.past.slice(0, -1), now: before, next: [h.now, ...h.next] } : h;
}

export function redo(h: History): History {
  const [after, ...rest] = h.next;
  return after ? { past: [...h.past, h.now], now: after, next: rest } : h;
}
