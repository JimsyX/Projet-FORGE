export const MANIFEST_VERSION = 1;

export type QualityProfileName = 'mobile-low' | 'balanced' | 'high';
export type RendererChoice = 'auto' | 'three' | 'wgpu';
export type WasmMode = boolean | 'auto';

export interface LodEntry {
  level: number;
  path: string;
  maxTriangles: number;
}

export interface ProfileSettings {
  lod: number;
  wasm: WasmMode;
  hairStrands: boolean | 'budget';
  hairCards?: boolean;
  ssao: boolean;
  sss: boolean;
  textures?: 'compressed' | 'full';
}

export interface LicenseEntry {
  asset: string;
  spdx: string;
  source: string;
  attributionRequired: boolean;
  commercialSafe: boolean;
}

export interface CharacterManifest {
  schemaVersion: typeof MANIFEST_VERSION;
  id: string;
  name: string;
  adult: true;
  recipe?: { base: string; sliders?: Record<string, number> };
  renderer: RendererChoice;
  gltf: {
    lods: LodEntry[];
    textures: { format: 'ktx2' | 'webp' | 'png'; fallback?: 'webp' | 'png' };
  };
  profile: QualityProfileName;
  profiles: Record<QualityProfileName, ProfileSettings>;
  blendshapes?: { standard: 'arkit-52'; source: string };
  simulation?: { wasm: { module: string; simd: boolean; disableOnLowEnd: boolean } };
  /** Couche anatomique optionnelle (CC BY-SA) : seulement dans un build `BOREAL_ANATOMY=1`. */
  anatomyOverlay: { path: string; spdx: string } | null;
  budgets: { cpuMsPerFrame: number; effortEstimatorMs: number };
  licenses: LicenseEntry[];
}

/** Licences qu'un build de jeu ou d'export standard peut embarquer. */
export const COMMERCIAL_SAFE_SPDX: readonly string[] = ['CC0-1.0', 'MIT', 'Apache-2.0', 'LicenseRef-Forge-Original'];

const assetPattern = (pattern: string) => new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);

/** Fichiers sans licence déclarée, et entrées qui ne couvrent aucun fichier (un motif qui ne sert plus). */
export function licenseCoverage(entries: readonly LicenseEntry[], files: readonly string[]): { uncovered: string[]; unused: string[] } {
  const patterns = entries.map((e) => [e.asset, assetPattern(e.asset)] as const);
  return {
    uncovered: files.filter((f) => !patterns.some(([, re]) => re.test(f))),
    unused: patterns.filter(([, re]) => !files.some((f) => re.test(f))).map(([asset]) => asset),
  };
}

const PROFILES: readonly QualityProfileName[] = ['mobile-low', 'balanced', 'high'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Un chemin relatif au manifeste : ni absolu, ni `..`, ni URL. */
const safePath = (v: unknown): v is string => isStr(v) && !/^([a-z]+:|\/|\\)/i.test(v) && !v.split(/[\\/]/).includes('..');

export type Validation = { ok: true; manifest: CharacterManifest } | { ok: false; errors: string[] };

export interface ValidateOptions {
  /** Build de jeu/export standard : refuse toute licence hors liste et tout overlay anatomique. */
  standardBuild?: boolean;
}

export function validateManifest(input: unknown, options: ValidateOptions = {}): Validation {
  const errors: string[] = [];
  const bad = (m: string) => errors.push(m);
  if (!isObj(input)) return { ok: false, errors: ['le manifeste doit être un objet'] };
  if (input.schemaVersion !== MANIFEST_VERSION) bad(`schemaVersion doit valoir ${MANIFEST_VERSION}`);
  if (!isStr(input.id) || !/^[a-z0-9][a-z0-9-]*$/.test(input.id)) bad('id : minuscules, chiffres et tirets');
  if (!isStr(input.name)) bad('name manquant');
  if (input.adult !== true) bad('adult doit valoir true (adultes seulement)');
  if (!['auto', 'three', 'wgpu'].includes(input.renderer as string)) bad('renderer : auto, three ou wgpu');
  if (!PROFILES.includes(input.profile as QualityProfileName)) bad('profile : mobile-low, balanced ou high');

  const gltf = input.gltf;
  if (!isObj(gltf) || !Array.isArray(gltf.lods) || gltf.lods.length === 0) bad('gltf.lods : au moins un niveau');
  else {
    const levels = new Set<number>();
    for (const [i, l] of gltf.lods.entries()) {
      if (!isObj(l) || !isNum(l.level) || !safePath(l.path) || !isNum(l.maxTriangles)) bad(`gltf.lods[${i}] invalide`);
      else if (!/\.glb$/i.test(l.path)) bad(`gltf.lods[${i}].path doit finir par .glb`);
      else if (levels.has(l.level)) bad(`gltf.lods[${i}] : niveau ${l.level} en double`);
      else levels.add(l.level);
    }
  }
  if (!isObj(gltf) || !isObj(gltf.textures) || !['ktx2', 'webp', 'png'].includes(gltf.textures.format as string)) bad('gltf.textures.format invalide');

  if (!isObj(input.profiles)) bad('profiles manquant');
  else
    for (const p of PROFILES) {
      const s = input.profiles[p];
      if (!isObj(s) || !isNum(s.lod) || typeof s.ssao !== 'boolean' || typeof s.sss !== 'boolean') bad(`profiles.${p} invalide`);
      else if (!(s.wasm === true || s.wasm === false || s.wasm === 'auto')) bad(`profiles.${p}.wasm invalide`);
      else if (p === 'mobile-low' && (s.wasm !== false || s.hairStrands !== false)) bad('mobile-low : ni WASM ni brins GPU');
      else if (s.hairStrands !== false && s.hairStrands !== true && s.hairStrands !== 'budget') bad(`profiles.${p}.hairStrands invalide`);
    }

  if (input.simulation !== undefined && (!isObj(input.simulation) || !isObj(input.simulation.wasm) || !safePath(input.simulation.wasm.module))) bad('simulation.wasm.module invalide');
  if (!isObj(input.budgets) || !isNum(input.budgets.cpuMsPerFrame) || !isNum(input.budgets.effortEstimatorMs)) bad('budgets invalides');
  else if (input.budgets.effortEstimatorMs > 0.2) bad('budgets.effortEstimatorMs dépasse 0,2 ms');

  const overlay = input.anatomyOverlay;
  if (overlay !== null) {
    if (!isObj(overlay) || !safePath(overlay.path) || !isStr(overlay.spdx)) bad('anatomyOverlay invalide (null ou { path, spdx })');
    else if (options.standardBuild) bad('anatomyOverlay interdit dans un build standard (CC BY-SA isolée)');
  }

  if (!Array.isArray(input.licenses) || input.licenses.length === 0) bad('licenses : au moins une entrée');
  else
    for (const [i, l] of input.licenses.entries()) {
      if (!isObj(l) || !isStr(l.asset) || !isStr(l.spdx) || !isStr(l.source) || typeof l.attributionRequired !== 'boolean' || typeof l.commercialSafe !== 'boolean') bad(`licenses[${i}] invalide`);
      else if (options.standardBuild && (!l.commercialSafe || !COMMERCIAL_SAFE_SPDX.includes(l.spdx))) bad(`licenses[${i}] « ${l.asset} » : ${l.spdx} refusée dans un build standard`);
    }

  return errors.length ? { ok: false, errors } : { ok: true, manifest: input as unknown as CharacterManifest };
}
