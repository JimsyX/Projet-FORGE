/**
 * « La pluie de fruits » (14p-2) : attraper ce qui tombe, sans se faire avoir par les bombes.
 *
 * Un seul niveau, qui ne finit pas : on joue tant qu'il reste des vies, et l'on garde son meilleur score.
 * Les fruits et les bombes sont des **modèles**, rangés devant le jardin : la partie en fait tomber des
 * copies, tirées au sort, quelque part le long de la branche. Le jeu accélère avec le score, avec des règles
 * qui ne servent que « seulement si » l'on a assez de points.
 *
 * Le jardin est tourné comme la caméra du jeu : gauche et droite suivent le couloir, et rien ne se cache
 * derrière autre chose. Les cotes sont en millimètres, le sol est à la hauteur 0.
 */
import type { EditorObject, Game, GameAsset, PlayAction, PlayRule, PlaySetup } from '@eco/engine';
import { Level, shape, sound, type Part, type Shape } from './kit.ts';
import { SOUNDS } from './sounds.ts';

const HERO = 1;
const POINTS = 1;
const LIVES = 2;
/** Le jardin fait face à la caméra du jeu (degrés). */
const FACING = 33;
/** Le couloir, à l'intérieur des haies : à peine plus profond que le panier. */
const [WIDTH, DEPTH] = [7_000, 900];
const HEDGE = 200;
/** D'où tombent les fruits. */
const BRANCH = 4_200;
/** Les premières bombes : on a eu le temps de comprendre. */
export const FIRST_BOMBS = 3;
/** Le jeu accélère à partir de tant de points. */
export const STAGES = [15, 40, 80] as const;

class Orchard extends Level {
  /** Tout se pose comme si le jardin était droit ; il est tourné ici. */
  protected override add(name: string, kind: EditorObject['kind'], [x, z]: readonly [number, number], size: [number, number, number], part: Part, asset?: string): number {
    const [sin, cos] = [Math.sin((FACING * Math.PI) / 180), Math.cos((FACING * Math.PI) / 180)];
    return super.add(name, kind, [Math.round(x * cos + z * sin), Math.round(z * cos - x * sin)], size, { ...part, yaw: FACING }, asset);
  }
}

/** « La pluie de fruits », toujours la même au bit près. */
export function fruitRain(): Game {
  const assets: GameAsset[] = [];
  const basket = shape(assets, 'jeu-panier', { name: 'Panier' });
  const apple = shape(assets, 'jeu-fruit', { name: 'Pomme' });
  const pear = shape(assets, 'jeu-fruit', { name: 'Poire', params: { poire: 1 } });
  const orange = shape(assets, 'jeu-fruit', { name: 'Orange', params: { hauteur: 56 }, colors: { peau: '#ff9426' } });
  const golden = shape(assets, 'jeu-fruit', { name: 'Fruit d’or', colors: { peau: '#ffd21f', feuille: '#fff0a0', queue: '#c98a17' } });
  const bomb = shape(assets, 'jeu-bombe', { name: 'Bombe' });

  const ding = sound(assets, 'Pièce', SOUNDS.piece());
  const ouch = sound(assets, 'Boum', SOUNDS.boum());
  const bravo = sound(assets, 'Gagné', SOUNDS.gagne());

  const yard = new Orchard();
  yard.model('Panier', basket, [0, 0], {}, 1.25);
  const ground = yard.block('Sol', [0, 0], [WIDTH + 2 * HEDGE, 200, DEPTH + 2 * HEDGE], '#7cbf5a', { y: -200 });
  const [x, z] = [(WIDTH + HEDGE) / 2, (DEPTH + HEDGE) / 2];
  yard.block('Haie du fond', [0, -z], [WIDTH + 2 * HEDGE, 500, HEDGE], '#3f8a3a', { group: 'Haie' });
  yard.block('Haie de devant', [0, z], [WIDTH + 2 * HEDGE, 160, HEDGE], '#4a9943', { group: 'Haie' });
  for (const [side, at] of [['gauche', -x], ['droite', x]] as const) {
    yard.block(`Haie de ${side}`, [at, 0], [HEDGE, 330, DEPTH], '#3f8a3a', { group: 'Haie' });
    yard.block(`Tronc de ${side}`, [at, -z - 250], [330, BRANCH + 200, 330], '#7a5233', { group: 'Arbre' }, 'cylinder');
  }
  // La branche se cache dans les feuilles : les fruits en sortent.
  const branch = yard.block('Branche', [0, 0], [WIDTH, 200, 700], '#7a5233', { y: BRANCH, body: 'ghost' });
  const leaves = ['#3f8a3a', '#57a84b', '#4a9943', '#5fb352', '#46923f'];
  leaves.forEach((color, i) => yard.block(`Feuilles ${i + 1}`, [(i - 2) * 1_450, -100], [2_050, i % 2 ? 1_250 : 1_450, 1_500], color, { y: BRANCH - (i % 2 ? 150 : 300), group: 'Arbre', body: 'ghost' }, 'sphere'));
  // Les modèles, rangés devant le jardin : on ne voit que leurs copies pendant la partie.
  const model = (name: string, what: Shape, place: number, group: string, scale: number) => yard.model(name, what, [(place - 2) * 1_100, 1_700], { group, body: 'ghost' }, scale);
  model('Pomme', apple, 0, 'Fruit', 1.05);
  model('Poire', pear, 1, 'Fruit', 1.05);
  model('Orange', orange, 2, 'Fruit', 1.05);
  model('Fruit d’or', golden, 3, 'Fruit d’or', 1.1);
  model('Bombe', bomb, 4, 'Bombe', 1);

  const group = (name: string) => ({ kind: 'group', name }) as const;
  const fall = (what: string, speed: number): PlayAction => ({ kind: 'spawn', what: group(what), at: { kind: 'object', id: branch }, spread: true, velocity: [0, -speed, 0], most: 12 });
  const often = (ms: number, to: number, what: string, speed: number, from?: number): PlayRule => ({
    when: { kind: 'every', ms, to },
    ...(from === undefined ? {} : { if: [{ kind: 'counter', counter: POINTS, cmp: 'atLeast', value: from }] }),
    actions: [fall(what, speed)],
  });
  const caught = (what: string, actions: PlayAction[]): PlayRule => ({ when: { kind: 'touch', a: { kind: 'hero' }, b: group(what) }, actions: [{ kind: 'hide', target: { kind: 'it' } }, ...actions] });
  const points = (value: number): PlayAction => ({ kind: 'count', counter: POINTS, op: 'add', value });
  const play: PlaySetup = {
    hero: { object: HERO, speed: 4_500 },
    physics: { gravity: 9_810 },
    // Le panier bouge, pas l'image : on voit tout ce qui tombe.
    view: 'scene',
    counters: [
      { id: POINTS, name: 'Points', start: 0, shown: true },
      { id: LIVES, name: 'Vies', start: 3, shown: true },
    ],
    rules: [
      { when: { kind: 'start' }, actions: [{ kind: 'say', text: 'Attrape les fruits, évite les bombes !', ms: 3_500 }] },
      // Ce qui tombe, de plus en plus vite.
      often(900, 1_600, 'Fruit', 1_900),
      often(3_000, 5_000, 'Bombe', 1_900, FIRST_BOMBS),
      often(1_600, 2_600, 'Fruit', 2_400, STAGES[0]),
      often(3_000, 5_000, 'Bombe', 2_400, STAGES[0]),
      often(1_600, 2_600, 'Fruit', 3_000, STAGES[1]),
      often(2_500, 4_500, 'Bombe', 3_000, STAGES[1]),
      often(2_000, 3_500, 'Bombe', 3_600, STAGES[2]),
      { when: { kind: 'every', ms: 4_000 }, if: [{ kind: 'chance', of: 3 }], actions: [fall('Fruit d’or', 3_600)] },
      // Ce qu'on attrape.
      caught('Fruit', [points(1), { kind: 'sound', sound: ding }]),
      caught('Fruit d’or', [points(5), { kind: 'sound', sound: bravo }, { kind: 'say', text: 'Fruit d’or : 5 points !', ms: 1_500 }]),
      caught('Bombe', [{ kind: 'count', counter: LIVES, op: 'add', value: -1 }, { kind: 'sound', sound: ouch }, { kind: 'say', text: 'Boum !', ms: 1_200 }, { kind: 'hide', target: group('Bombe') }]),
      // Ce qui arrive par terre s'en va.
      ...['Fruit', 'Fruit d’or', 'Bombe'].map((what): PlayRule => ({ when: { kind: 'touch', a: { kind: 'object', id: ground }, b: group(what) }, actions: [{ kind: 'hide', target: { kind: 'it' } }] })),
      ...STAGES.map((value): PlayRule => ({ when: { kind: 'counter', counter: POINTS, cmp: 'atLeast', value }, actions: [{ kind: 'say', text: `${value} points : ça accélère !`, ms: 2_000 }] })),
      { when: { kind: 'counter', counter: LIVES, cmp: 'atMost', value: 0 }, actions: [{ kind: 'end', win: false, text: 'Plus de vies ! Tu feras mieux la prochaine fois.' }] },
    ],
  };

  return {
    name: 'La pluie de fruits',
    version: '0.1.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name: 'Le jardin', objects: yard.objects, play }],
    record: { counter: 'Points', best: 'high' },
    assets,
  };
}
