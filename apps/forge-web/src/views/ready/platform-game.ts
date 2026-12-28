/**
 * « Cap sur le drapeau » (14p-3) : le jeu de plateforme prêt à modifier, vu de côté.
 *
 * Trois niveaux, chacun avec une idée de plus :
 * 1. « La prairie » : courir, sauter par-dessus l'eau, retomber sur un monstre ;
 * 2. « Les îles » : des planches qui bougent et emmènent le héros, des champignons qui font sauter haut ;
 * 3. « La montagne » : il faut grimper, et les monstres à piquants ne se laissent pas sauter dessus.
 *
 * Tout se passe dans le même plan (`z` = 0), le chemin du héros ; les arbres et les rochers sont derrière.
 * Comme les autres jeux prêts : des objets, des formes de la Conception 3D, des règles en phrases. Les
 * cotes sont en millimètres ; la hauteur 0 est ici celle de la première île.
 */
import { customMatter, type EditorObject, type Game, type GameAsset, type GameScene, type PlayAction, type PlayRule, type PlaySetup, type PlayTarget, type Recipe } from '@eco/engine';
import { Level, shape, sound, type Part, type Shape } from './kit.ts';
import { SOUNDS } from './sounds.ts';

const HERO = 1;
const POINTS = 1;
const LIVES = 2;
/** Ce que l'on gagne : une pièce, un monstre. */
export const [COIN_POINTS, MONSTER_POINTS] = [1, 2];
export const SPEED = 4_000;
/** Un saut, le rebond sur un monstre, et le bond que donne un champignon. */
export const [JUMP, BOUNCE, SPRING] = [1_800, 1_200, 3_900];
/** On retombe plus vite qu'en vrai : le héros répond mieux. */
export const GRAVITY = 18_000;
/** Les îles sont plus profondes que le chemin : de la place pour les arbres, derrière. */
const [FRONT, BACK] = [700, -2_600];
/** Le niveau de l'eau, sous la première île. */
export const WATER = -1_300;
/** Le tout est posé un peu plus haut que zéro : l'eau passe au-dessus du sol quadrillé de l'éditeur. */
export const LIFT = 1_400;

/**
 * Le ciel : une matière faite soi-même, qui éclaire d'elle-même. Sa couleur est celle de l'objet, telle
 * quelle : sans cela, il serait éclairé comme un mur, et toujours un peu gris.
 */
export const SKY: Recipe = {
  id: 1,
  name: 'Ciel lumineux',
  nodes: [
    { id: 1, kind: 'output', at: [300, 40], values: [0x000000, 0x000000, 0, 100, 0, 0, 100], links: [null, 2, null, null, null, null, null] },
    { id: 2, kind: 'tint', at: [0, 60], values: [], links: [] },
  ],
};

type Trip = { id: number; by: [number, number, number]; speed: number; turn?: true };

interface Shapes {
  hero: Shape;
  monster: Shape;
  spiky: Shape;
  coin: Shape;
  mushroom: Shape;
  finish: Shape;
  lowered: Shape;
  raised: Shape;
  fir: Shape;
  tree: Shape;
  rock: Shape;
  cloud: Shape;
}
interface Colors {
  sky: string;
  grass: string;
  earth: string;
  plank: string;
  hills: readonly [string, string];
}

/** Un niveau, en long : les abscisses partent de 0, à gauche, et vont jusqu'à `length`. */
class Path extends Level {
  readonly trips: Trip[] = [];
  private count: Record<string, number> = {};
  constructor(
    private readonly shapes: Shapes,
    private readonly colors: Colors,
    private readonly length: number,
  ) {
    super();
  }

  /** La scène est centrée : le milieu du niveau est au milieu de l'éditeur. */
  protected override add(name: string, kind: EditorObject['kind'], [x, z]: readonly [number, number], size: [number, number, number], part: Part, asset?: string): number {
    return super.add(name, kind, [Math.round(x - this.length / 2), Math.round(z)], size.map(Math.round) as [number, number, number], { ...part, y: (part.y ?? 0) + LIFT }, asset);
  }
  private next(name: string): string {
    this.count[name] = (this.count[name] ?? 0) + 1;
    return `${name} ${this.count[name]}`;
  }

  hero(x: number): void {
    this.model('Héros', this.shapes.hero, [x, 0], { yaw: 90 });
  }
  /** Une île, de `from` à `to` : la terre, et l'herbe dont le dessus est à la hauteur `top`. */
  island(from: number, to: number, top = 0): void {
    const [x, z] = [(from + to) / 2, (FRONT + BACK) / 2];
    const n = this.next('Île').slice(4);
    this.block(`Herbe ${n}`, [x, z], [to - from, 260, FRONT - BACK], this.colors.grass, { y: top - 260, group: 'Sol' });
    this.block(`Terre ${n}`, [x, z], [to - from - 160, top - 260 - WATER + 900, FRONT - BACK - 160], this.colors.earth, { y: WATER - 900, group: 'Sol' });
  }
  /** Le bord du monde : une butte trop haute pour sauter par-dessus. Le drapeau levé y attend de servir. */
  start(): void {
    this.block('Butte', [-600, (FRONT + BACK) / 2], [1_200, 2_940 - WATER, FRONT - BACK], this.colors.earth, { y: WATER - 900, group: 'Sol' });
    this.block('Dessus de la butte', [-600, (FRONT + BACK) / 2], [1_300, 260, FRONT - BACK + 100], this.colors.grass, { y: 2_040, group: 'Sol' });
    this.raised = this.model('Drapeau levé', this.shapes.raised, [-600, 0], { y: 2_300, body: 'ghost' });
  }
  raised = 0;

  plank(from: number, to: number, top: number, trip?: Omit<Trip, 'id'>): void {
    const id = this.block(this.next(trip ? 'Planche mobile' : 'Planche'), [(from + to) / 2, 0], [to - from, 220, 1_200], this.colors.plank, { y: top - 220, group: 'Planche' });
    if (trip) this.trips.push({ id, ...trip });
  }
  /** Des pièces, à cette hauteur au-dessus du zéro. */
  coins(...places: readonly (readonly [number, number])[]): void {
    for (const [x, y] of places) this.model(this.next('Pièce'), this.shapes.coin, [x, 0], { y, group: 'Pièce', body: 'ghost' });
  }
  /** Un monstre qui va et vient entre ces deux endroits. */
  monster(from: number, to: number, top: number, speed: number, spiky = false): void {
    const [what, name] = spiky ? [this.shapes.spiky, 'Piquant'] : [this.shapes.monster, 'Monstre'];
    const id = this.model(this.next(name), what, [from, 0], { y: top, yaw: to > from ? 90 : 270, group: name, body: 'ghost' });
    this.trips.push({ id, by: [to - from, 0, 0], speed, turn: true });
  }
  spring(x: number, top: number): void {
    this.model(this.next('Champignon'), this.shapes.mushroom, [x, 0], { y: top, group: 'Ressort' }, 1.25);
  }
  checkpoint(x: number, top: number): void {
    this.model(this.next('Drapeau de reprise'), this.shapes.lowered, [x, -250], { y: top, group: 'Reprise', body: 'ghost' });
  }
  finish(x: number, top: number): number {
    return this.model('Drapeau d’arrivée', this.shapes.finish, [x, -200], { y: top, body: 'ghost' });
  }
  /** L'eau et le ciel, d'un bout à l'autre, et ce que l'on voit au loin. */
  world(far: readonly (readonly [number, number, number])[], clouds: readonly (readonly [number, number, number])[]): number {
    const middle = this.length / 2;
    const water = this.block('Eau', [middle, -6_000], [100_000, 800, 30_000], '#2f8fd8', { y: WATER - 800, body: 'ghost', matter: { kind: 'water', settings: [35, 35, 40] } });
    this.block('Ciel', [middle, -20_000], [100_000, 60_000, 200], this.colors.sky, { y: -20_000, group: 'Décor', matter: customMatter(SKY.id) });
    far.forEach(([x, wide, high], i) => this.block(`Colline ${i + 1}`, [x, -12_500 - (i % 2) * 2_500], [wide, high * 2, 4_000], this.colors.hills[i % 2]!, { y: WATER - high, group: 'Décor' }, 'sphere'));
    clouds.forEach(([x, y, scale], i) => {
      const id = this.model(`Nuage ${i + 1}`, this.shapes.cloud, [x, -9_000 - (i % 3) * 1_500], { y, group: 'Nuage', body: 'ghost' }, scale);
      this.trips.push({ id, by: [i % 2 ? -2_500 : 2_500, 0, 0], speed: 150 });
    });
    return water;
  }
  /** Des arbres et des rochers sur les îles, derrière le chemin. */
  behind(what: 'fir' | 'tree' | 'rock' | 'mushroom', x: number, top: number, scale: number, z = -1_750): void {
    const name = { fir: 'Sapin', tree: 'Arbre', rock: 'Rocher', mushroom: 'Petit champignon' }[what];
    this.model(this.next(name), this.shapes[what], [x, z], { y: top, group: 'Décor', yaw: (Math.round(x) * 7) % 360 }, scale);
  }
}

/** « Cap sur le drapeau », toujours le même au bit près. */
export function platformGame(): Game {
  const assets: GameAsset[] = [];
  const shapes: Shapes = {
    hero: shape(assets, 'jeu-heros', { name: 'Héros' }),
    monster: shape(assets, 'jeu-monstre', { name: 'Monstre', params: { hauteur: 72 } }),
    spiky: shape(assets, 'jeu-monstre', { name: 'Monstre à piquants', params: { hauteur: 56, piquants: 1 }, colors: { corps: '#e0483e', ventre: '#ffd0b0', pieds: '#7a2620' } }),
    coin: shape(assets, 'jeu-piece', { name: 'Pièce d’or' }),
    mushroom: shape(assets, 'jeu-champignon', { name: 'Champignon' }),
    finish: shape(assets, 'jeu-drapeau', { name: 'Drapeau d’arrivée', params: { hauteur: 260, toile: 115 } }),
    lowered: shape(assets, 'jeu-drapeau', { name: 'Drapeau baissé', params: { hauteur: 170, toile: 70, leve: 0 }, colors: { toile: '#9aa3b5', bande: '#c9d0dc' } }),
    raised: shape(assets, 'jeu-drapeau', { name: 'Drapeau levé', params: { hauteur: 170, toile: 70 }, colors: { toile: '#22c5b5', bande: '#d6fff8' } }),
    fir: shape(assets, 'sapin', { name: 'Sapin', params: { hauteur: 230, largeur: 130, tronc: 18 } }),
    tree: shape(assets, 'arbre', { name: 'Arbre', params: { hauteur: 300, feuillage: 210, tronc: 28 } }),
    rock: shape(assets, 'jeu-rocher', { name: 'Rocher' }),
    cloud: shape(assets, 'jeu-nuage', { name: 'Nuage' }),
  };
  const ding = sound(assets, 'Pièce', SOUNDS.piece());
  const ouch = sound(assets, 'Aïe', SOUNDS.aie());
  const bravo = sound(assets, 'Gagné', SOUNDS.gagne());
  const boing = sound(assets, 'Rebond', SOUNDS.rebond());

  const hero: PlayTarget = { kind: 'hero' };
  const it: PlayTarget = { kind: 'it' };
  const group = (name: string): PlayTarget => ({ kind: 'group', name });
  const points = (value: number): PlayAction => ({ kind: 'count', counter: POINTS, op: 'add', value });
  const play = (noise: string): PlayAction => ({ kind: 'sound', sound: noise });
  const jump = (height: number): PlayAction => ({ kind: 'jump', target: hero, height });
  /** Une vie de moins, et retour au dernier drapeau. */
  const hurt = (b: PlayTarget, text: string): PlayRule => ({
    when: { kind: 'touch', a: hero, b },
    actions: [{ kind: 'count', counter: LIVES, op: 'add', value: -1 }, play(ouch), { kind: 'say', text, ms: 1_500 }, { kind: 'return', target: hero }],
  });
  /** Les règles, les mêmes dans les trois niveaux : seuls changent les allers-retours. */
  const rules = (path: Path, water: number, flag: number, hint: string): PlaySetup => {
    const has = (name: string) => path.objects.some((o) => o.group === name);
    const trips = path.trips.map(({ id, by, speed, turn }): PlayAction => ({ kind: 'patrol', target: { kind: 'object', id }, by, speed, ...(turn ? { turn } : {}) }));
    const list: PlayRule[] = [
      { when: { kind: 'start' }, actions: [{ kind: 'say', text: hint, ms: 5_000 }, { kind: 'spin', target: group('Pièce'), speed: 120 }] },
      { when: { kind: 'button' }, actions: [jump(JUMP)] },
      { when: { kind: 'touch', a: hero, b: group('Pièce') }, actions: [{ kind: 'hide', target: it }, points(COIN_POINTS), play(ding)] },
      { when: { kind: 'land', target: group('Monstre') }, actions: [{ kind: 'hide', target: it }, points(MONSTER_POINTS), play(boing), jump(BOUNCE)] },
      ...(has('Monstre') ? [hurt(group('Monstre'), 'Aïe ! Saute plutôt dessus.')] : []),
      ...(has('Piquant') ? [hurt(group('Piquant'), 'Ouille, ça pique !')] : []),
      ...(has('Ressort') ? [{ when: { kind: 'land', target: group('Ressort') }, actions: [play(boing), jump(SPRING)] } satisfies PlayRule] : []),
      hurt({ kind: 'object', id: water }, 'Plouf !'),
      {
        when: { kind: 'touch', a: hero, b: group('Reprise') },
        actions: [{ kind: 'resume', target: hero, at: it }, { kind: 'spawn', what: { kind: 'object', id: path.raised }, at: it, velocity: [0, 0, 0], most: 5 }, { kind: 'hide', target: it }, play(bravo), { kind: 'say', text: 'Si tu tombes, tu reprendras d’ici.', ms: 2_500 }],
      },
      { when: { kind: 'touch', a: hero, b: { kind: 'object', id: flag } }, actions: [{ kind: 'gesture', target: hero, gesture: 'cheer' }, play(bravo), { kind: 'end', win: true, text: 'Drapeau atteint !' }] },
      { when: { kind: 'counter', counter: LIVES, cmp: 'atMost', value: 0 }, actions: [{ kind: 'gesture', target: hero, gesture: 'fall' }, { kind: 'end', win: false, text: 'Plus de vies… On recommence ?' }] },
      // Ce qui bouge tout seul : les monstres, les planches, les nuages. Une règle en porte huit au plus.
      ...Array.from({ length: Math.ceil(trips.length / 8) }, (_, i): PlayRule => ({ when: { kind: 'start' }, actions: trips.slice(i * 8, i * 8 + 8) })),
    ];
    return {
      hero: { object: HERO, speed: SPEED, turn: true },
      physics: { gravity: GRAVITY },
      counters: [
        { id: POINTS, name: 'Points', start: 0, shown: true },
        { id: LIVES, name: 'Vies', start: 3, shown: true },
      ],
      rules: list,
      angle: 'side',
      around: 10_000,
      // Le héros court et saute de joie, les monstres se dandinent (14p-4).
      lively: true,
      // Il répond au doigt près, et ses pieds se posent vraiment (14q-4).
      gait: 'quick',
    };
  };

  // 1. La prairie : courir, sauter par-dessus l'eau, et retomber sur un monstre.
  const meadow = new Path(shapes, { sky: '#5fa8e8', grass: '#7ccb4f', earth: '#9a6a42', plank: '#dba463', hills: ['#5fae6a', '#7cc07c'] }, 41_000);
  meadow.hero(1_600);
  meadow.start();
  meadow.island(0, 9_000);
  meadow.island(10_800, 19_200);
  meadow.island(21_200, 26_600, 600);
  meadow.island(26_600, 32_000, 1_500);
  meadow.island(34_000, 41_000, 300);
  meadow.plank(12_000, 14_200, 1_500);
  meadow.coins([4_600, 450], [5_600, 450], [6_600, 450], [9_900, 1_500], [12_600, 1_950], [13_600, 1_950], [20_200, 1_700], [24_000, 1_050], [25_000, 1_050], [28_400, 1_950], [29_400, 1_950], [33_000, 2_900], [35_600, 750], [36_600, 750]);
  meadow.monster(18_300, 15_400, 0, 1_100);
  meadow.monster(31_000, 28_200, 1_500, 1_200);
  meadow.checkpoint(22_200, 600);
  const flag1 = meadow.finish(38_800, 300);
  meadow.behind('tree', 3_200, 0, 1);
  meadow.behind('fir', 7_400, 0, 0.9, -2_000);
  meadow.behind('rock', 11_700, 0, 0.8, -1_300);
  meadow.behind('fir', 17_200, 0, 1.05);
  meadow.behind('tree', 24_600, 600, 0.85, -1_900);
  meadow.behind('mushroom', 27_600, 1_500, 0.7, -900);
  meadow.behind('fir', 30_200, 1_500, 0.95);
  meadow.behind('fir', 35_000, 300, 1.1);
  meadow.behind('tree', 40_200, 300, 1);
  const water1 = meadow.world([[-6_000, 22_000, 5_000], [10_000, 26_000, 4_200], [25_000, 24_000, 6_000], [43_000, 26_000, 4_600]], [[1_000, 4_600, 1.5], [10_000, 6_200, 1.9], [20_000, 5_200, 1.4], [30_000, 6_800, 2], [40_000, 5_600, 1.6]]);

  // 2. Les îles : des planches qui emmènent le héros, et des champignons qui le font sauter haut.
  const islands = new Path(shapes, { sky: '#74c0d8', grass: '#58b887', earth: '#b98a5e', plank: '#e6b877', hills: ['#4fa39a', '#7bc4b4'] }, 52_000);
  islands.hero(1_600);
  islands.start();
  islands.island(0, 6_000);
  islands.plank(6_400, 8_800, 0, { by: [3_800, 0, 0], speed: 1_100 });
  islands.island(13_000, 20_600, 400);
  islands.plank(21_800, 24_800, 3_300);
  islands.island(22_600, 27_400, 400);
  islands.plank(27_800, 29_800, 300, { by: [0, 2_500, 0], speed: 900 });
  islands.island(30_200, 37_200, 2_800);
  islands.plank(38_400, 40_200, 2_000);
  islands.plank(41_400, 43_000, 1_200);
  islands.island(44_200, 52_000, 400);
  islands.coins([3_800, 450], [4_800, 450], [8_800, 1_500], [10_600, 1_500], [15_200, 850], [22_500, 3_750], [23_300, 3_750], [24_100, 3_750], [24_600, 850], [28_800, 3_900], [33_400, 3_250], [34_400, 3_250], [39_300, 2_450], [42_200, 1_650], [45_600, 850]);
  islands.monster(18_300, 16_300, 400, 1_000);
  islands.monster(26_600, 24_200, 400, 1_100);
  islands.monster(36_400, 33_600, 2_800, 1_200);
  islands.monster(49_000, 46_800, 400, 1_200);
  islands.spring(19_800, 400);
  islands.checkpoint(13_800, 400);
  islands.checkpoint(31_000, 2_800);
  const flag2 = islands.finish(50_600, 400);
  islands.behind('tree', 2_800, 0, 0.9);
  islands.behind('fir', 5_200, 0, 0.8, -2_000);
  islands.behind('tree', 15_600, 400, 0.85, -1_900);
  islands.behind('rock', 25_800, 400, 0.9, -1_400);
  islands.behind('fir', 23_600, 400, 0.85);
  islands.behind('fir', 35_600, 2_800, 1);
  islands.behind('rock', 32_600, 2_800, 0.7, -1_300);
  islands.behind('tree', 47_600, 400, 0.9);
  islands.behind('mushroom', 45_200, 400, 0.8, -900);
  const water2 = islands.world([[0, 20_000, 3_600], [17_000, 24_000, 5_200], [36_000, 22_000, 4_000], [54_000, 26_000, 5_600]], [[4_000, 5_600, 1.8], [13_000, 4_400, 1.3], [25_000, 6_600, 2], [37_000, 7_200, 1.6], [48_000, 5_400, 1.9]]);

  // 3. La montagne : grimper, et ne pas sauter sur les piquants.
  const mountain = new Path(shapes, { sky: '#e39a62', grass: '#c9a24a', earth: '#7d5a52', plank: '#b98050', hills: ['#a8687a', '#c98a86'] }, 49_000);
  mountain.hero(1_600);
  mountain.start();
  mountain.island(0, 5_600);
  mountain.island(7_000, 14_000, 900);
  mountain.plank(15_100, 16_900, 2_000);
  mountain.plank(18_100, 19_900, 3_100);
  mountain.island(21_100, 28_500, 3_100);
  mountain.plank(28_900, 31_200, 3_100, { by: [3_900, 0, 0], speed: 1_400 });
  mountain.island(35_500, 39_800, 2_400);
  mountain.island(39_800, 49_000, 5_400);
  mountain.coins([3_800, 450], [4_800, 450], [6_300, 1_700], [8_600, 1_350], [10_800, 2_400], [16_000, 2_450], [19_000, 3_550], [24_600, 3_550], [25_600, 3_550], [31_200, 4_700], [33_000, 4_700], [37_400, 2_850], [38_900, 6_200], [42_200, 5_850], [43_200, 5_850]);
  mountain.monster(11_700, 9_800, 900, 600, true);
  mountain.monster(27_600, 24_600, 3_100, 1_300);
  mountain.monster(46_200, 44_000, 5_400, 1_100, true);
  mountain.spring(38_900, 2_400);
  mountain.checkpoint(22_000, 3_100);
  mountain.checkpoint(36_400, 2_400);
  const flag3 = mountain.finish(47_700, 5_400);
  mountain.behind('rock', 2_600, 0, 1.3, -1_600);
  mountain.behind('fir', 4_600, 0, 0.9);
  mountain.behind('fir', 8_200, 900, 1.05);
  mountain.behind('rock', 12_600, 900, 1.1, -1_500);
  mountain.behind('fir', 23_400, 3_100, 1.1);
  mountain.behind('rock', 26_600, 3_100, 1.4, -1_600);
  mountain.behind('fir', 37_800, 2_400, 0.9);
  mountain.behind('rock', 42_000, 5_400, 1.2, -1_600);
  mountain.behind('fir', 44_600, 5_400, 1.05);
  const water3 = mountain.world([[-4_000, 20_000, 7_000], [12_000, 22_000, 10_000], [28_000, 24_000, 8_000], [47_000, 24_000, 13_000]], [[2_000, 5_600, 1.4], [13_000, 7_600, 1.8], [24_000, 9_000, 1.5], [34_000, 8_200, 1.9], [45_000, 11_000, 1.6]]);

  const scene = (id: string, name: string, path: Path, water: number, flag: number, hint: string): GameScene => ({ id, name, matters: [SKY], objects: path.objects, play: rules(path, water, flag, hint) });
  return {
    name: 'Cap sur le drapeau',
    version: '0.1.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [
      scene('main', 'La prairie', meadow, water1, flag1, 'Cours jusqu’au drapeau orange ! Le bouton A fait sauter.'),
      scene('niveau-2', 'Les îles', islands, water2, flag2, 'Les planches t’emmènent, et les champignons font sauter très haut !'),
      scene('niveau-3', 'La montagne', mountain, water3, flag3, 'Attention aux monstres à piquants : passe par-dessus, sans les toucher !'),
    ],
    flow: { order: 'win', carry: ['Points'] },
    record: { counter: 'Points', best: 'high' },
    assets,
  };
}
