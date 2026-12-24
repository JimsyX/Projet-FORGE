import type { WebAppState } from './play.ts';

/** Ce que la boîte a à dire à celui qui joue, en une phrase par sujet. */
export function remarks(state: Pick<WebAppState, 'missing' | 'refused'>, keepFailed = false): string[] {
  const out: string[] = [];
  if (state.missing.length) out.push(`Des fichiers manquent dans ce jeu : ${state.missing.slice(0, 3).join(', ')}${state.missing.length > 3 ? '…' : ''}.`);
  if (state.refused.length) out.push(`Il a voulu aller sur Internet (${state.refused.join(', ')}). C’est refusé : ce jeu reste sur ton appareil.`);
  if (keepFailed) out.push('Sa progression n’a pas pu être gardée : il n’y a plus de place sur cet appareil.');
  return out;
}

/** L'erreur montrée sous le jeu, s'il y en a une. */
export function problem(state: WebAppState): string | undefined {
  if (state.stage === 'failed') return `Ce jeu ne peut pas être ouvert. ${state.error ?? ''}`.trim();
  return state.error && `Le jeu a rencontré une erreur (${state.error}). S’il s’arrête, essaie de le rouvrir.`;
}
