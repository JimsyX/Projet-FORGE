/// <reference path="./wasm.d.ts" />
/**
 * Le décodeur Brotli (les « .br » de Unity), chargé à la première demande : 208 Ko de WebAssembly.
 *
 * Son propre chargeur compile « au fil de l'eau » (`instantiateStreaming`) : dans le WebKit de nos essais (la
 * famille de Safari), l'ouverture d'un jeu Unity ne finissait jamais. Lu en entier d'abord, il démarre partout.
 */
let opened: Promise<typeof import('brotli-dec-wasm/web')> | undefined;

export function openBrotli(): Promise<typeof import('brotli-dec-wasm/web')> {
  opened ??= (async () => {
    const [brotli, { default: address }] = await Promise.all([import('brotli-dec-wasm/web'), import('brotli-dec-wasm/web/bg.wasm?url')]);
    const program = await fetch(address);
    if (!program.ok) throw new Error(`le décodeur Brotli manque (${program.status})`);
    await brotli.default({ module_or_path: await program.arrayBuffer() });
    return brotli;
  })();
  // Une panne passagère ne doit pas durer : la prochaine demande recommence.
  opened.catch(() => (opened = undefined));
  return opened;
}
