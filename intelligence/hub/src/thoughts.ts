/**
 * Certains modèles écrivent leur réflexion en tête de réponse (« <think>…</think> »), même quand on leur
 * demande de ne pas réfléchir. Elle n'est ni montrée, ni gardée.
 */
const OPEN = '<think>';
const CLOSE = '</think>';

export const withoutThoughts = (text: string): string => {
  const start = text.trimStart();
  if (!start.startsWith(OPEN)) return text;
  const end = start.indexOf(CLOSE);
  // Jamais refermée : le modèle n'a fait que réfléchir, il n'y a pas de réponse.
  return end < 0 ? '' : start.slice(end + CLOSE.length).trimStart();
};

/** La même chose au fil de l'eau : renvoie ce qui peut être montré, au fur et à mesure. */
export class ThoughtFilter {
  private held = '';
  private state: 'start' | 'thinking' | 'answer' = 'start';

  push(delta: string): string {
    if (this.state === 'answer') return delta;
    this.held += delta;
    if (this.state === 'start') {
      const start = this.held.trimStart();
      // Pas encore assez de lettres pour savoir : on attend.
      if (start.length < OPEN.length && OPEN.startsWith(start)) return '';
      if (!start.startsWith(OPEN)) {
        this.state = 'answer';
        return this.held;
      }
      this.state = 'thinking';
    }
    const end = this.held.indexOf(CLOSE);
    if (end < 0) return '';
    const after = this.held.slice(end + CLOSE.length).trimStart();
    // Les retours à la ligne qui suivent la réflexion ne font pas partie de la réponse.
    if (!after) return '';
    this.state = 'answer';
    return after;
  }
}
