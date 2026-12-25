/**
 * « Tout de suite, mais à part » : la base de données de la boîte (bases.ts) avance d'une tâche à la fois.
 *
 * Remplace, dans la page de la boîte (voir vite.ts), ce que `fake-indexeddb` emploie : Safari et l'application
 * Linux n'ont que `setTimeout`, qui attend 4 ms à chaque fois (mille écritures y prendraient quatre secondes),
 * et qu'un jeu peut remplacer par le sien (pour se mettre en pause, par exemple).
 */
const waiting: (() => void)[] = [];
const { port1, port2 } = new MessageChannel();
port1.onmessage = () => waiting.shift()?.();

export function queueTask(work: () => void): void {
  waiting.push(work);
  port2.postMessage(0);
}
