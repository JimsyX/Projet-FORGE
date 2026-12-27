/**
 * La clé de contenu d'un fichier (modèle ou son) : la même que le moteur lui donne en le chargeant
 * (engine-assets : hash.rs). Elle permet de préparer une scène sans démarrer le moteur (14p). Ce n'est pas
 * une empreinte de sécurité : le jeu `.forgejeu` vérifie ses fichiers avec SHA-256.
 */
const MASK = (1n << 64n) - 1n;
const K = 0x9e3779b97f4a7c15n;
const SEED = 0x6a09e667f3bcc908n;

const mix = (h: bigint, word: bigint): bigint => {
  const x = ((h ^ word) * K) & MASK;
  return x ^ (x >> 29n);
};

/** La clé d'un fichier seul (un `.glb`, un `.wav`). */
export function contentKey(bytes: Uint8Array): string {
  const whole = Math.floor(bytes.length / 8) * 8;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let h = SEED;
  for (let i = 0; i < whole; i += 8) h = mix(h, view.getBigUint64(i, true));
  const last = new Uint8Array(8);
  last.set(bytes.subarray(whole));
  h = mix(h, new DataView(last.buffer).getBigUint64(0, true));
  h = mix(h, BigInt(bytes.length));
  return `${h.toString(16).padStart(16, '0')}-${bytes.length.toString(16)}`;
}
