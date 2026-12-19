import { build, checkPlan, toGlb, type Library, type Plan } from '@eco/architect';

/**
 * Le lien entre la Conception 3D et l'éditeur de scène (14e), sur cet appareil.
 *
 * - « Placer dans ma scène » laisse le plan en attente, puis ouvre le Laboratoire moteur : l'éditeur
 *   le reconstruit et le pose **à sa vraie taille**.
 * - L'éditeur désigne un modèle par l'empreinte de son contenu. Le fichier .glb d'un plan étant
 *   toujours le même, on retient « empreinte → plan » : à la réouverture de la scène, l'objet est
 *   reconstruit au lieu de rester une boîte grise.
 */
export const PLACE_KEY = 'forge.conception.place.v1';
export const SCENE_MODELS_KEY = 'forge.conception.scene-models.v1';
/** Modèles retenus au plus (les plus anciens cèdent leur place). */
export const MAX_SCENE_MODELS = 200;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;

const read = (storage: Store, key: string): unknown => {
  try {
    const text = storage?.getItem(key);
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
};
const write = (storage: Store, key: string, value: unknown): boolean => {
  try {
    storage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

/** Un nom de fichier sûr, tiré du nom de l'objet (« Chaise d'enfant » → « Chaise d'enfant.glb »). */
export function glbName(plan: Plan): string {
  const clean = plan.name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${clean || 'Objet'}.glb`;
}

/** Le fichier .glb d'un plan (le même octet pour octet, à chaque fois). */
export function glbFile(plan: Plan, library: Library): { name: string; bytes: Uint8Array } {
  return { name: glbName(plan), bytes: toGlb(build(plan, library)) };
}

/** Met un plan en attente de placement dans la scène. */
export function queuePlacement(plan: Plan, storage: Store = globalThis.localStorage): boolean {
  return write(storage, PLACE_KEY, plan);
}

/** Un plan attend-il d'être placé ? (sans le prendre) */
export function hasPlacement(storage: Store = globalThis.localStorage): boolean {
  try {
    return Boolean(storage?.getItem(PLACE_KEY));
  } catch {
    return false;
  }
}

/** Prend le plan en attente (une seule fois) ; `null` s'il n'y en a pas ou s'il est illisible. */
export function takePlacement(library: Library, storage: Store = globalThis.localStorage): Plan | null {
  const raw = read(storage, PLACE_KEY);
  try {
    storage?.removeItem(PLACE_KEY);
  } catch {
    // Le stockage refuse : le plan sera repris la prochaine fois, sans dommage.
  }
  if (raw === null) return null;
  try {
    return checkPlan(raw, library);
  } catch {
    return null;
  }
}

type SceneModels = { key: string; plan: unknown }[];

function sceneModels(storage: Store): SceneModels {
  const raw = read(storage, SCENE_MODELS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is { key: string; plan: unknown } => typeof e === 'object' && e !== null && typeof (e as { key?: unknown }).key === 'string').slice(0, MAX_SCENE_MODELS);
}

/** Retient le plan d'un modèle placé dans la scène (le plus récent en tête). */
export function rememberSceneModel(key: string, plan: Plan, storage: Store = globalThis.localStorage): boolean {
  if (!key || key.length > 80) return false;
  const rest = sceneModels(storage).filter((e) => e.key !== key);
  return write(storage, SCENE_MODELS_KEY, [{ key, plan }, ...rest].slice(0, MAX_SCENE_MODELS));
}

/** Le plan retenu pour cette empreinte, revérifié ; `null` si on ne le connaît pas. */
export function sceneModelPlan(key: string, library: Library, storage: Store = globalThis.localStorage): Plan | null {
  const entry = sceneModels(storage).find((e) => e.key === key);
  if (!entry) return null;
  try {
    return checkPlan(entry.plan, library);
  } catch {
    return null;
  }
}
