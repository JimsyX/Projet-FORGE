import type { LicenseEntry } from '@eco/characters-contract';

export type SourceId = 'makehuman' | 'mpfb2' | 'ict-facekit' | 'gnm-head' | 'gnm-body';

export interface ImportSource {
  id: SourceId;
  label: string;
  url: string;
  /** Licence des DONNÉES importées (pas du code du projet). */
  assetSpdx: string;
  /** Licence du code du projet : ce code n'est jamais embarqué ni importé par BoréalFX. */
  codeSpdx: string;
  /** Date où le texte officiel a été relu (AAAA-MM-JJ), ou `null` : source non vérifiée, donc refusée. */
  verifiedOn: string | null;
  /** Ce que l'import lit : jamais un format qui exécute du code. */
  formats: readonly string[];
  /** Activée sans demande explicite ? Les sources à vérifier à l'usage ne le sont pas. */
  enabledByDefault: boolean;
  notes: string;
}

/** Les sources acceptées. Une source absente de cette liste ne peut pas être importée. */
export const SOURCES: readonly ImportSource[] = [
  { id: 'makehuman', label: 'MakeHuman (données de base)', url: 'https://github.com/makehumancommunity/makehuman', assetSpdx: 'CC0-1.0', codeSpdx: 'AGPL-3.0', verifiedOn: '2026-12-27', formats: ['glb', 'obj', 'mhclo'], enabledByDefault: true, notes: 'Licence relue partie C ; déjà la base de @boreal/characters-core. Aucune contribution de la communauté (licences propres).' },
  { id: 'mpfb2', label: 'MPFB2 (corps, mains, pieds exportés)', url: 'https://github.com/makehumancommunity/mpfb2', assetSpdx: 'CC0-1.0', codeSpdx: 'GPL-3.0', verifiedOn: '2027-01-01', formats: ['glb', 'obj'], enabledByDefault: true, notes: 'Seulement les ASSETS exportés en glb/obj ; le code Python de l\'extension Blender est GPLv3 et n\'est jamais repris.' },
  { id: 'ict-facekit', label: 'ICT-FaceKit (ICT Face Model Light)', url: 'https://github.com/ICT-VGL/ICT-FaceKit', assetSpdx: 'MIT', codeSpdx: 'MIT', verifiedOn: '2027-01-01', formats: ['obj', 'npy'], enabledByDefault: true, notes: 'MIT : conserver l\'avis de copyright (USC Institute for Creative Technologies) dans les crédits. Seule la version « Light » est MIT ; le « Full » aura une licence USC à part : refusé.' },
  { id: 'gnm-head', label: 'Google GNM Head', url: 'https://github.com/google/GNM', assetSpdx: 'Apache-2.0', codeSpdx: 'Apache-2.0', verifiedOn: null, formats: ['npz'], enabledByDefault: false, notes: 'Code et poids annoncés Apache-2.0, mais les poids sont hébergés sur Hugging Face / Kaggle : relire la fiche du modèle avant import (verifiedOn), conserver NOTICE.' },
  { id: 'gnm-body', label: 'Google GNM Body (aperçu)', url: 'https://github.com/google/GNM', assetSpdx: 'Apache-2.0', codeSpdx: 'Apache-2.0', verifiedOn: null, formats: ['npz'], enabledByDefault: false, notes: 'Version « Preview » : format susceptible de changer. Même vérification que GNM Head.' },
];

export const sourceById = (id: string): ImportSource | undefined => SOURCES.find((s) => s.id === id);

export const licenseEntryFor = (source: ImportSource, asset: string): LicenseEntry => ({
  asset,
  spdx: source.assetSpdx,
  source: source.id,
  attributionRequired: source.assetSpdx !== 'CC0-1.0',
  commercialSafe: true,
});
