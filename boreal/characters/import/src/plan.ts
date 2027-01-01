import { COMMERCIAL_SAFE_SPDX, type LicenseEntry } from '@eco/characters-contract';
import { licenseEntryFor, sourceById, type ImportSource } from './sources.ts';

export interface ImportRequest {
  source: string;
  /** Fichier d'entrée (chemin sur le disque de l'auteur) et sa place dans le paquet. */
  input: string;
  asset: string;
  /** Autorise une source `enabledByDefault: false` que l'auteur a vérifiée lui-même. */
  allowUnlisted?: boolean;
}

export type ImportPlan = { ok: true; source: ImportSource; license: LicenseEntry } | { ok: false; reason: string };

/** La porte de licence de l'import : rien n'entre dans le paquet sans source connue, vérifiée et sûre. */
export function planImport(request: ImportRequest): ImportPlan {
  const source = sourceById(request.source);
  if (!source) return { ok: false, reason: `source inconnue : « ${request.source} »` };
  if (!COMMERCIAL_SAFE_SPDX.includes(source.assetSpdx)) return { ok: false, reason: `${source.id} : ${source.assetSpdx} n'est pas sûre pour un jeu vendu` };
  const extension = request.input.slice(request.input.lastIndexOf('.') + 1).toLowerCase();
  if (!source.formats.includes(extension)) return { ok: false, reason: `${source.id} : format « .${extension} » non accepté (${source.formats.join(', ')})` };
  if (!source.verifiedOn) return { ok: false, reason: `${source.id} : licence des données non relue (verifiedOn manquant)` };
  if (!source.enabledByDefault && !request.allowUnlisted) return { ok: false, reason: `${source.id} : désactivée par défaut, à activer explicitement` };
  return { ok: true, source, license: licenseEntryFor(source, request.asset) };
}
