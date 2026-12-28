/**
 * S'arrête dès que l'un de ces signaux s'arrête, pour la même raison.
 * C'est `AbortSignal.any`, que des téléphones n'ont pas encore : il est arrivé dans Chrome 116, et le composant
 * web d'Android y est parfois plus ancien.
 */
export function anySignal(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal?.aborted) controller.abort(signal.reason);
    if (controller.signal.aborted) break;
    signal?.addEventListener('abort', () => controller.abort(signal.reason), { once: true, signal: controller.signal });
  }
  return controller.signal;
}
