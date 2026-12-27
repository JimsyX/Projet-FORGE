/**
 * D'où l'éditeur regarde la scène (14p-3) : de biais, de côté ou de dessus, comme le jeu. De côté et de
 * dessus, la vue ne tourne pas : glisser sur le vide la fait glisser, et les objets se posent dans l'image.
 */
import type { EditorApi, EditorObject, PlaySetup, ViewAngle } from '@eco/engine';
import { DEFAULT_AROUND } from './rules.ts';

export const EDITOR_VIEWS: readonly { id: ViewAngle; label: string; icon: string; hint: string }[] = [
  { id: 'slant', label: 'De biais', icon: '🧊', hint: 'Glisser sur le vide tourne autour de la scène.' },
  { id: 'side', label: 'De côté', icon: '↔️', hint: 'Glisser un objet le déplace à droite, à gauche, en haut et en bas ; glisser sur le vide fait glisser la vue.' },
  { id: 'top', label: 'De dessus', icon: '🗺️', hint: 'Glisser un objet le déplace sur le sol ; glisser sur le vide fait glisser la vue.' },
];

/** On voit un peu plus large dans l'éditeur que dans le jeu : la suite du niveau. */
const ROOM = 1.4;

/**
 * Où regarder en changeant de vue (en mètres), et combien de large : l'objet choisi, sinon le héros. De
 * côté, à la profondeur du héros : c'est là que les nouveaux objets se posent.
 */
export function editorAim(objects: readonly EditorObject[], play: PlaySetup, selection: number | null): { at: [number, number, number]; width: number } {
  const hero = objects.find((o) => o.id === play.hero?.object);
  const near = objects.find((o) => o.id === selection) ?? hero ?? objects[0];
  const middle = (o: EditorObject): [number, number, number] => [o.position[0] / 1000, (o.position[1] + o.size[1] / 2) / 1000, o.position[2] / 1000];
  const at: [number, number, number] = near ? middle(near) : [0, 0.5, 0];
  if (hero) at[2] = middle(hero)[2];
  return { at, width: Math.min(40, ((play.around ?? DEFAULT_AROUND) / 1000) * ROOM) };
}

/**
 * Cet objet déborde-t-il de l'image des deux côtés ? Un ciel, un grand sol : de côté ou de dessus, il
 * remplit le fond, et glisser dessus ferait bouger le décor sans le vouloir. On le choisit d'abord.
 */
export function fillsView(camera: Pick<EditorApi, 'project'>, object: EditorObject): boolean {
  const [x, y, z] = object.position.map((mm) => mm / 1000) as [number, number, number];
  // Quelle que soit sa rotation, il fait au moins ça de large.
  const half = (object.yaw % 180 === 0 ? object.size[0] : Math.min(object.size[0], object.size[2])) / 2000;
  const left = camera.project(x - half, y + object.size[1] / 2000, z);
  const right = camera.project(x + half, y + object.size[1] / 2000, z);
  return left !== null && right !== null && left.x <= -1 && right.x >= 1;
}
