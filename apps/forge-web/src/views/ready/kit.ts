/**
 * Ce que les jeux prêts à modifier (14p) ont en commun : prendre une forme de la Conception 3D, poser des
 * objets, ranger un son. Rien de plus que ce que Forge propose à l'écran.
 */
import { build, defaultLibrary, familyPlan, toGlb, type Plan } from '@eco/architect';
import { contentKey, type EditorObject, type GameAsset } from '@eco/engine';
import { glbName } from '../conception/scene-link.ts';

export interface Shape {
  key: string;
  size: [number, number, number];
}

export type Look = { name: string; params?: Record<string, number>; colors?: Record<string, string> };

/** Une forme de la Conception 3D, avec ses réglages : le modèle à ranger dans le jeu, et sa vraie taille. */
export function shape(assets: GameAsset[], family: string, { name, params = {}, colors = {} }: Look): Shape {
  const library = defaultLibrary();
  const base = familyPlan(library, family)!;
  const materials = Object.fromEntries(Object.entries(base.materials).map(([role, m]) => [role, { ...m, color: colors[role] ?? m.color }]));
  const plan: Plan = { ...base, name, params: { ...base.params, ...params }, materials };
  const model = build(plan, library);
  const bytes = toGlb(model);
  const key = contentKey(bytes);
  assets.push({ key, kind: 'model', files: [{ name: glbName(plan), bytes }], plan });
  return { key, size: model.size.map((cm) => Math.round(cm * 10)) as [number, number, number] };
}

/** Un son du jeu : sa clé, pour les règles. */
export function sound(assets: GameAsset[], name: string, bytes: Uint8Array): string {
  const key = contentKey(bytes);
  assets.push({ key, kind: 'sound', files: [{ name: `${name}.wav`, bytes }] });
  return key;
}

export type Part = Partial<Pick<EditorObject, 'group' | 'body' | 'yaw' | 'color' | 'matter'>> & { y?: number };

/** Un niveau en train de se faire : les objets reçoivent leur numéro dans l'ordre. */
export class Level {
  readonly objects: EditorObject[] = [];
  /** Un objet à cette place (`x` et `z` : le milieu de sa base). */
  protected add(name: string, kind: EditorObject['kind'], [x, z]: readonly [number, number], size: [number, number, number], { y = 0, yaw = 0, color = '#ffffff', ...rest }: Part, asset?: string): number {
    const id = this.objects.length + 1;
    this.objects.push({ id, name, kind, position: [x, y, z], yaw, size, color, ...(asset ? { asset } : {}), ...rest });
    return id;
  }
  model(name: string, what: Shape, at: readonly [number, number], part: Part = {}, scale = 1): number {
    return this.add(name, 'asset', at, what.size.map((mm) => Math.round(mm * scale)) as [number, number, number], part, what.key);
  }
  block(name: string, at: readonly [number, number], size: [number, number, number], color: string, part: Part = {}, kind: 'cube' | 'sphere' | 'cylinder' = 'cube'): number {
    return this.add(name, kind, at, size, { color, ...part });
  }
}
