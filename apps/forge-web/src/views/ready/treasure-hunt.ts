/**
 * « La chasse au trésor » (14p) : le premier jeu prêt à modifier.
 *
 * Trois niveaux, chacun avec une idée de plus :
 * 1. « La clairière » : des fantômes font des allers-retours, il suffit de bien choisir son moment ;
 * 2. « La forêt » : un fantôme en colère poursuit le héros dès qu'il approche ; les arbres l'arrêtent ;
 * 3. « Les ruines » : deux poursuivants, des murs où se cacher, et un coffre qui s'enfuit.
 *
 * Tout vient de Forge : les formes de la Conception 3D (leur plan part avec elles), des cubes, des règles en
 * phrases, trois petits sons calculés. Les cotes sont en millimètres, le sol est à la hauteur 0.
 */
import type { Game, GameAsset, GameScene, PlayAction, PlayRule, PlaySetup } from '@eco/engine';
import { Level, shape, sound } from './kit.ts';
import { SOUNDS } from './sounds.ts';

const HERO = 1;
const COINS = 1;
const LIVES = 2;
const TIME = 3;
/** Le jardin, à l'intérieur des haies : assez petit pour que tout se voie sur un téléphone. */
const [WIDTH, DEPTH] = [8_400, 7_200];
const HEDGE = 300;

/** Un niveau, avec son jardin. */
class Garden extends Level {
  /**
   * Le sol, et une haie tout autour : on ne peut pas en sortir. Elle est en morceaux : on peut en retirer un
   * pour ouvrir un passage, et le jeu se cadre de plus près (il fait tenir chaque objet dans l'image).
   */
  garden(ground: string, [hedge, leaf]: readonly [string, string]): void {
    this.block('Sol', [0, 0], [WIDTH + 2 * HEDGE, 200, DEPTH + 2 * HEDGE], ground, { y: -200 });
    const [x, z] = [(WIDTH + HEDGE) / 2, (DEPTH + HEDGE) / 2];
    let count = 0;
    const bush = (at: [number, number], [w, h, d]: [number, number, number]) => {
      const light = count++ % 2 === 1;
      this.block(`Haie ${count}`, at, [w, light ? h - 60 : h, d], light ? leaf : hedge, { group: 'Haie' });
    };
    const [wide, deep] = [(WIDTH + 2 * HEDGE) / 4, DEPTH / 3];
    // Plus basse devant : elle ne cache pas le héros.
    for (const [side, height] of [[-z, 700], [z, 400]] as const) for (let i = 0; i < 4; i++) bush([wide * (i - 1.5), side], [wide, height, HEDGE]);
    for (const side of [-x, x]) for (let i = 0; i < 3; i++) bush([side, deep * (i - 1)], [HEDGE, 550, deep]);
  }
}

/** « La chasse au trésor », toujours la même au bit près. */
export function treasureHunt(): Game {
  const assets: GameAsset[] = [];
  const hero = shape(assets, 'jeu-heros', { name: 'Héros' });
  const ghost = shape(assets, 'jeu-fantome', { name: 'Fantôme' });
  const angry = shape(assets, 'jeu-fantome', { name: 'Fantôme en colère', params: { colere: 1 }, colors: { voile: '#ff6b5e' } });
  const coin = shape(assets, 'jeu-piece', { name: 'Pièce d’or' });
  const chest = shape(assets, 'jeu-coffre', { name: 'Coffre au trésor' });
  const rock = shape(assets, 'jeu-rocher', { name: 'Rocher' });
  const mushroom = shape(assets, 'jeu-champignon', { name: 'Champignon' });
  const fir = shape(assets, 'sapin', { name: 'Sapin', params: { hauteur: 230, largeur: 130, tronc: 18 } });

  const ding = sound(assets, 'Pièce', SOUNDS.piece());
  const ouch = sound(assets, 'Aïe', SOUNDS.aie());
  const bravo = sound(assets, 'Gagné', SOUNDS.gagne());

  /** Les règles communes : ramasser, se faire attraper, gagner, perdre, compter le temps. */
  const rules = (treasures: number, hint: string, start: PlayAction[], more: PlayRule[] = []): PlaySetup => {
    const list: PlayRule[] = [
      { when: { kind: 'start' }, actions: [{ kind: 'say', text: hint, ms: 4000 }, { kind: 'spin', target: { kind: 'group', name: 'Pièce' }, speed: 120 }, ...start] },
      {
        when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } },
        actions: [{ kind: 'hide', target: { kind: 'it' } }, { kind: 'count', counter: COINS, op: 'add', value: 1 }, { kind: 'sound', sound: ding }],
      },
      ...more,
      {
        when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Fantôme' } },
        actions: [
          { kind: 'count', counter: LIVES, op: 'add', value: -1 },
          { kind: 'sound', sound: ouch },
          { kind: 'say', text: 'Attrapé !', ms: 1500 },
          { kind: 'return', target: { kind: 'hero' } },
          { kind: 'return', target: { kind: 'group', name: 'Fantôme' } },
        ],
      },
      { when: { kind: 'counter', counter: COINS, cmp: 'atLeast', value: treasures }, actions: [{ kind: 'gesture', target: { kind: 'hero' }, gesture: 'cheer' }, { kind: 'sound', sound: bravo }, { kind: 'end', win: true, text: 'Tous les trésors sont à toi !' }] },
      { when: { kind: 'counter', counter: LIVES, cmp: 'atMost', value: 0 }, actions: [{ kind: 'gesture', target: { kind: 'hero' }, gesture: 'fall' }, { kind: 'end', win: false, text: 'Les fantômes ont gagné…' }] },
      { when: { kind: 'every', ms: 1000 }, actions: [{ kind: 'count', counter: TIME, op: 'add', value: 1 }] },
    ];
    return {
      hero: { object: HERO, speed: 2800, turn: true },
      physics: { gravity: 9810 },
      counters: [
        { id: COINS, name: 'Trésors', start: 0, shown: true },
        { id: LIVES, name: 'Vies', start: 3, shown: true },
        { id: TIME, name: 'Secondes', start: 0, shown: true },
      ],
      rules: list,
      // Il marche, saute de joie, et les fantômes ondulent (14p-4).
      lively: true,
      // Il prend son élan et s'arrête en douceur (14q-4).
      gait: 'smooth',
    };
  };
  /** Le héros en premier (il est le numéro 1), puis le jardin, puis les pièces, qui tournent en l'air. */
  const begin = (at: readonly [number, number], ground: string, hedge: readonly [string, string], coins: readonly (readonly [number, number])[]): Garden => {
    const level = new Garden();
    level.model('Héros', hero, at, { yaw: 33 }, 1.2);
    level.garden(ground, hedge);
    coins.forEach((place, i) => level.model(`Pièce ${i + 1}`, coin, place, { y: 300, body: 'ghost', group: 'Pièce' }, 1.2));
    return level;
  };
  const patrol = (id: number, by: [number, number, number], speed: number): PlayAction => ({ kind: 'patrol', target: { kind: 'object', id }, by, speed, turn: true });
  const chase = (id: number, speed: number, range: number): PlayAction => ({ kind: 'chase', target: { kind: 'object', id }, goal: { kind: 'hero' }, speed, range, turn: true });

  // 1. La clairière : apprendre à bouger, et à attendre le bon moment.
  const glade = begin([-3400, 2800], '#7cbf5a', ['#3f8a3a', '#4a9943'], [[-3500, -2800], [0, -2900], [3500, -2800], [3500, 2700], [600, 300]]);
  glade.model('Rocher 1', rock, [-1700, -200], { group: 'Décor', yaw: 20 }, 0.9);
  glade.model('Rocher 2', rock, [2000, 500], { group: 'Décor', yaw: 200 }, 0.9);
  glade.model('Sapin 1', fir, [-2600, 700], { group: 'Décor' }, 0.85);
  glade.model('Sapin 2', fir, [2300, -700], { group: 'Décor' }, 0.75);
  glade.model('Champignon 1', mushroom, [-700, 3000], { group: 'Décor' });
  glade.model('Champignon 2', mushroom, [-200, 3250], { group: 'Décor' }, 0.6);
  const glade1 = glade.model('Fantôme 1', ghost, [-2400, -1600], { group: 'Fantôme' });
  const glade2 = glade.model('Fantôme 2', ghost, [2800, 1700], { group: 'Fantôme' });

  // 2. La forêt : un fantôme poursuit le héros dès qu'il approche ; les arbres l'arrêtent.
  const forest = begin([-3400, 2800], '#4f9a5b', ['#2c6b3a', '#357a45'], [[-3500, -900], [-1200, -2900], [1100, 300], [3500, -2800], [3400, 900], [800, 2800]]);
  ([[-2200, 600], [-2100, -1700], [-300, -1200], [0, 1600], [2100, -1900], [2300, 2200]] as const).forEach((at, i) => forest.model(`Sapin ${i + 1}`, fir, at, { group: 'Décor' }, i % 2 ? 0.88 : 0.8));
  forest.model('Champignon 1', mushroom, [2100, -300], { group: 'Décor' }, 1.1);
  forest.model('Champignon 2', mushroom, [-1300, 3000], { group: 'Décor' });
  const forest1 = forest.model('Fantôme', ghost, [-3500, -2900], { group: 'Fantôme' });
  const forest2 = forest.model('Fantôme en colère', angry, [3200, -900], { group: 'Fantôme', yaw: 270 });

  // 3. Les ruines : deux poursuivants, des murs où se mettre à l'abri, un coffre qui s'enfuit.
  const ruins = begin([-3500, 2900], '#d9c08a', ['#a58d5c', '#b39a68'], [[-3500, -2900], [-400, 200], [3500, -2900], [3500, 2800], [200, -2900]]);
  const wall = (name: string, at: readonly [number, number], long: number, along: 'x' | 'z') => ruins.block(name, at, along === 'x' ? [long, 700, 350] : [350, 700, long], '#b9b2a3', { group: 'Mur' });
  wall('Mur 1', [-1700, -1300], 1600, 'x');
  wall('Mur 2', [-2200, 1200], 2000, 'z');
  wall('Mur 3', [1000, 1300], 2200, 'x');
  wall('Mur 4', [1800, -1200], 1800, 'z');
  ruins.model('Rocher', rock, [100, -1600], { group: 'Décor', yaw: 70 }, 0.7);
  const ruins1 = ruins.model('Fantôme en colère 1', angry, [2900, -2200], { group: 'Fantôme', yaw: 270 });
  const ruins2 = ruins.model('Fantôme en colère 2', angry, [-3200, -2300], { group: 'Fantôme' });
  const ruins3 = ruins.model('Fantôme', ghost, [-1200, 2300], { group: 'Fantôme' });
  const runaway = ruins.model('Coffre qui s’enfuit', chest, [2700, 300], {}, 0.9);

  const scene = (id: string, name: string, level: Garden, play: PlaySetup): GameScene => ({ id, name, objects: level.objects, play });
  return {
    name: 'La chasse au trésor',
    version: '0.1.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [
      scene('main', 'La clairière', glade, rules(5, 'Ramasse les 5 pièces. Les fantômes vont et viennent : passe derrière eux !', [patrol(glade1, [4800, 0, 0], 1300), patrol(glade2, [-4700, 0, 0], 1100)])),
      scene('niveau-2', 'La forêt', forest, rules(6, 'Le fantôme rouge te poursuit si tu approches. Cache-toi derrière les arbres !', [patrol(forest1, [0, 0, 4200], 1300), chase(forest2, 1500, 3500)])),
      scene(
        'niveau-3',
        'Les ruines',
        ruins,
        rules(
          6,
          'Attrape aussi le coffre… il court !',
          [chase(ruins1, 1300, 2600), chase(ruins2, 1200, 2200), patrol(ruins3, [3400, 0, 0], 1200), { kind: 'flee', target: { kind: 'object', id: runaway }, goal: { kind: 'hero' }, speed: 1300, range: 2000, turn: true }],
          [
            {
              when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'object', id: runaway } },
              actions: [{ kind: 'hide', target: { kind: 'it' } }, { kind: 'count', counter: COINS, op: 'add', value: 1 }, { kind: 'sound', sound: ding }, { kind: 'say', text: 'Le coffre est à toi !', ms: 1500 }],
            },
          ],
        ),
      ),
    ],
    flow: { order: 'win', carry: ['Secondes'] },
    record: { counter: 'Secondes', best: 'low' },
    assets,
  };
}
