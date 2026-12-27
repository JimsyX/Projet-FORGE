import { isMood, motionClip, type AssetInfo, type AssetRig, type EditorMotion, type EditorObject } from '@eco/engine';

/** Un choix de la liste « Mouvements » (14q). La valeur vide : immobile. */
export interface MotionChoice {
  value: '' | EditorMotion;
  label: string;
}

/** Ce qui peut faire bouger ce personnage : tout seul, Forge (un corps humain), ou un mouvement de son fichier. */
export function motionChoices(rig: AssetRig): { usual: MotionChoice[]; clips: MotionChoice[] } {
  return {
    usual: [
      { value: 'auto', label: 'Automatique (conseillé)' },
      ...(rig.human ? [{ value: 'forge', label: 'Ceux de Forge : marche, course, gestes' } as const] : []),
      { value: '', label: 'Immobile' },
    ],
    clips: rig.clips.map((c) => ({ value: `clip:${c.name}` as const, label: `${c.name} (${c.seconds.toFixed(1).replace('.', ',')} s)` })),
  };
}

/** Ce que veut dire le choix fait, en une phrase. */
export function motionHint(rig: AssetRig, motion: EditorMotion | undefined): string {
  const clip = motionClip(motion);
  if (clip !== undefined) return rig.clips.some((c) => c.name === clip) ? `Dans le jeu, « ${clip} » se répète tout le temps.` : `Le mouvement « ${clip} » n’est pas dans ce fichier : il restera debout.`;
  if (motion === undefined) return 'Il garde la pose de son fichier, sans bouger.';
  if (motion === 'forge') return 'Forge le fait marcher, courir, sauter et faire les gestes des règles.';
  if (rig.walks) return 'Il marche et court avec les mouvements de son fichier, au rythme du chemin parcouru.';
  return rig.human ? 'Son fichier ne sait pas marcher : Forge s’en charge (marche, course, saut, gestes).' : 'Son fichier n’a pas de marche, et Forge ne sait faire marcher que les corps humains : choisis un de ses mouvements.';
}

/** Le même objet, avec ce choix. Immobile, il n'a plus de visage non plus (14q-2). */
export function withMotion(object: EditorObject, value: string): EditorObject {
  const { motion: _gone, mood, alive, ...rest } = object;
  return value === '' ? rest : { ...rest, motion: value as EditorMotion, ...(mood ? { mood } : {}), ...(alive ? { alive } : {}) };
}

/** Le même objet, avec cette expression au départ (14q-2) ; vide : calme. */
export function withMood(object: EditorObject, value: string): EditorObject {
  const { mood: _gone, ...rest } = object;
  return isMood(value) ? { ...rest, mood: value } : rest;
}

/** Le même objet, dont le visage vit tout seul (14q-2), ou pas. */
export function withAlive(object: EditorObject, alive: boolean): EditorObject {
  const { alive: _gone, ...rest } = object;
  return alive ? { ...rest, alive } : rest;
}

/** Le squelette d'un modèle, en quelques mots ; rien s'il n'en a pas. */
export function rigSummary({ rig, stiff, face }: Pick<AssetInfo, 'rig' | 'stiff' | 'face'>): string | undefined {
  if (stiff) return `squelette que Forge ne sait pas faire bouger (${stiff})`;
  if (!rig) return undefined;
  const clips = rig.clips.length;
  return `squelette de ${rig.bones} os${rig.human ? ', corps humain' : ''} · ${clips === 0 ? 'aucun mouvement dans le fichier' : `${clips} mouvement${clips > 1 ? 's' : ''}`}${face ? ' · visage expressif' : ''}`;
}
