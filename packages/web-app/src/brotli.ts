/// <reference path="./wasm.d.ts" />
/**
 * Le décodeur Brotli (les « .br » de Unity), chargé à la première demande : 208 Ko de WebAssembly.
 *
 * Démarré d'un coup (`initSync`, quelques millisecondes) et non par `WebAssembly.compile` ou `instantiate` : un
 * WebKit sans carte graphique (celui de la CI), occupé à redessiner sans arrêt le fond animé et flou de Boreal, ne
 * rend jamais leur réponse, et l'ajout d'un jeu Unity restait muet. Mesuré le 25/12/2026 : rien en 20 s ; le fond
 * en pause, moins d'une milliseconde. Un vieux navigateur refuse un démarrage d'un coup de cette taille : alors,
 * l'autre façon.
 */
let opened: Promise<typeof import('brotli-dec-wasm/web')> | undefined;

export function openBrotli(): Promise<typeof import('brotli-dec-wasm/web')> {
  opened ??= (async () => {
    const [brotli, { default: address }] = await Promise.all([import('brotli-dec-wasm/web'), import('brotli-dec-wasm/web/bg.wasm?url')]);
    const program = await fetch(address);
    if (!program.ok) throw new Error(`le décodeur Brotli manque (${program.status})`);
    const bytes = await program.arrayBuffer();
    try {
      brotli.initSync({ module: bytes });
    } catch {
      await brotli.default({ module_or_path: bytes });
    }
    return brotli;
  })();
  // Une panne passagère ne doit pas durer : la prochaine demande recommence.
  opened.catch(() => (opened = undefined));
  return opened;
}
