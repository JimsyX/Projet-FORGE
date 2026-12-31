/**
 * Mettre à jour Forge depuis Forge, sans ouvrir GitHub.
 *
 * Le dépôt publie, pour chaque système, l'installateur ET une fiche `forge-update.json` qui le décrit. La
 * publication n'a lieu que lorsque la branche principale est au vert (voir `.github/workflows/android.yml`) :
 * une fiche qui existe est donc une version acceptée. Ici, on lit la fiche, on la compare à la version
 * installée, puis on ne prend l'installateur que si son empreinte est celle de la fiche.
 */
export const FORGE_REPO = 'JimsyX/Projet-FORGE';
export const MANIFEST_FILE = 'forge-update.json';

export type ForgeSystem = 'ubuntu' | 'android';

/** Les publications de chaque système : le nom de la publication et celui de l'installateur. */
export const FORGE_RELEASES: Readonly<Record<ForgeSystem, { tag: string; file: string }>> = {
  ubuntu: { tag: 'ubuntu-latest', file: 'forge-ubuntu.deb' },
  android: { tag: 'android-latest', file: 'forge-android.apk' },
};

export interface ForgeManifest {
  system: ForgeSystem;
  /** « 0.0.N » : le numéro de construction. */
  version: string;
  build: number;
  /** Le commit de `main` d'où vient cet installateur. */
  commit: string;
  file: string;
  sha256: string;
  bytes: number;
}

const SYSTEMS: readonly string[] = Object.keys(FORGE_RELEASES);

/** Lit une fiche ; toute fiche incohérente est refusée en entier. */
export function parseManifest(text: string): ForgeManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('La fiche de mise à jour est illisible.');
  }
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m !== 'object') throw new Error('La fiche de mise à jour est illisible.');
  const { system, version, build, commit, file, sha256, bytes } = m;
  const ok =
    typeof system === 'string' && SYSTEMS.includes(system) &&
    typeof build === 'number' && Number.isInteger(build) && build > 0 &&
    version === `0.0.${build}` &&
    typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) &&
    typeof file === 'string' && file === FORGE_RELEASES[system as ForgeSystem].file &&
    typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256) &&
    typeof bytes === 'number' && Number.isInteger(bytes) && bytes > 0;
  if (!ok) throw new Error('La fiche de mise à jour n’a pas la forme attendue : rien n’est pris.');
  return { system: system as ForgeSystem, version, build, commit, file, sha256, bytes };
}

/** Le système de cet appareil pour lequel Forge publie un installateur ; `null` sinon (Windows, macOS, navigateur). */
export function systemOf(userAgent: string): ForgeSystem | null {
  if (/Android/i.test(userAgent)) return 'android';
  if (/Linux|X11/i.test(userAgent) && !/iPhone|iPad/i.test(userAgent)) return 'ubuntu';
  return null;
}

/**
 * Une version plus récente est-elle publiée ? Le commit installé fait foi s'il est connu : la même construction
 * n'est pas proposée deux fois ; sans lui, on propose la publication.
 */
export function isNewer(manifest: ForgeManifest, installedCommit: string): boolean {
  return !installedCommit || manifest.commit !== installedCommit;
}

/** L'installateur reçu est-il bien celui que la fiche annonce ? */
export function matchesManifest(manifest: ForgeManifest, announced: { digest: string; bytes: number }): boolean {
  return announced.digest.toLowerCase() === manifest.sha256 && announced.bytes === manifest.bytes;
}
