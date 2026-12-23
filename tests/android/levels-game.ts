import { writeGame } from '../../packages/engine/src/game.ts';
import type { EditorObject, GameRecord, GameScene, PlaySetup } from '../../packages/engine/src/index.ts';
import { COINS_CAMERA_YAW_DEG } from './coins-game.ts';

/**
 * Les jeux de référence de 14n-1 : trois façons d'avancer, avec les mêmes briques.
 *
 * « aventure » : une introduction à regarder, puis deux niveaux. Dans chacun, « droite » ramasse la
 * pièce (Score +1, gagné) et « gauche » touche le piège (perdu). Seul un niveau gagné ouvre le suivant ;
 * le score continue, les vies repartent.
 * « minijeux » : les deux mêmes niveaux, à la suite : on continue, gagné ou perdu.
 * « musee » : trois salles sans règle, chacune d'une couleur, toutes ouvertes dès le départ.
 *
 * 14n-2 : avec un record (`record`), et des compteurs qui continuent ou non (`carry`).
 */
const yaw = (COINS_CAMERA_YAW_DEG * Math.PI) / 180;
/** Un point à tant de millimètres du milieu, vers la droite de l'écran (vue de départ du lecteur). */
const right = (mm: number): [number, number, number] => [Math.round(Math.cos(yaw) * mm), 100, Math.round(-Math.sin(yaw) * mm)];
const cube = (id: number, name: string, position: [number, number, number], color: string, size = 500): EditorObject => ({ id, name, kind: 'cube', position, yaw: 0, size: [size, size, size], color });

const PLAY: PlaySetup = {
  hero: { object: 1, speed: 2500 },
  counters: [
    { id: 1, name: 'Score', start: 0, shown: true },
    { id: 2, name: 'Vies', start: 3, shown: true },
  ],
  rules: [
    {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'object', id: 2 } },
      actions: [
        { kind: 'hide', target: { kind: 'it' } },
        { kind: 'count', counter: 1, op: 'add', value: 1 },
        { kind: 'end', win: true, text: 'Trouvé !' },
      ],
    },
    {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'object', id: 3 } },
      actions: [
        { kind: 'count', counter: 2, op: 'add', value: -1 },
        { kind: 'end', win: false, text: 'Aïe !' },
      ],
    },
  ],
};
const level = (id: string, name: string, hero: string): GameScene => ({
  id,
  name,
  objects: [cube(1, 'Héros', [0, 0, 0], hero, 600), cube(2, 'Pièce', right(1800), '#f2c14e'), cube(3, 'Piège', right(-1800), '#7a1f1f')],
  play: PLAY,
});
const room = (id: string, name: string, color: string): GameScene => ({ id, name, objects: [cube(1, name, [0, 0, 0], color, 1500)] });

export const LEVELS_GAMES = {
  aventure: { name: 'La grande aventure', scenes: [room('intro', 'Introduction', '#3a86ff'), level('parc', 'Le parc', '#e04a3a'), level('cave', 'La cave', '#8a4ae0')], flow: { order: 'win', carry: ['Score'] } },
  minijeux: { name: 'Mini-jeux', scenes: [level('un', 'Premier jeu', '#e04a3a'), level('deux', 'Deuxième jeu', '#8a4ae0')], flow: { order: 'chain', carry: ['Score'] } },
  musee: { name: 'Le musée', scenes: [room('rouge', 'Salle rouge', '#ff2020'), room('verte', 'Salle verte', '#20ff20'), room('bleue', 'Salle bleue', '#2020ff')], flow: { order: 'free', carry: [] } },
} as const;

export function levelsGame(kind: keyof typeof LEVELS_GAMES, { record, carry }: { record?: GameRecord; carry?: string[] } = {}): Uint8Array {
  const { name, scenes, flow } = LEVELS_GAMES[kind];
  return writeGame({ name, version: '1.0.0', madeWith: 'Forge', entry: scenes[0].id, scenes: [...scenes], flow: { order: flow.order, carry: carry ?? [...flow.carry] }, ...(record ? { record } : {}), assets: [] });
}
